// The devices a user works on while the internet is down. A device is one browser on one computer or phone, for one
// user: it gets a short code that starts every provisional receipt number printed on it, and a random key the browser
// needs to read what it keeps on the disk. Signing out revokes it, and the browser forgets everything it kept.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { AppError, notFound, ruleViolation } from '../../core/errors';
import { deviceKey } from '../../core/vault';
import { type Ctx, route, zDateTime, zIdParams, zQueryBool } from '../../core/http';

/** No 0/O, 1/I/L: a code is read off a paper receipt and typed into a search box. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
/** A device not seen for this long is revoked when its user registers a new one: nothing it kept could be sent anyway. */
export const STALE_DAYS = 45;
/** Active devices of one user. The oldest goes when a new one comes past this. */
export const MAX_ACTIVE_PER_USER = 10;

function newCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
  return code;
}

const DEVICE_COLUMNS = `d.id, d.user_id, d.code, d.label, d.created_at, d.last_seen_at, d.last_offline_at, d.revoked_at, d.revoked_by, d.revoke_reason`;

async function readDevice(ctx: Ctx, id: string): Promise<Row> {
  const row = await ctx.db.maybeOne(
    `SELECT ${DEVICE_COLUMNS}, u.full_name AS user_name, r.full_name AS revoked_by_name,
            (SELECT count(*)::int FROM payment p WHERE p.offline_device_id = d.id) AS offline_receipts
     FROM offline_device d JOIN app_user u ON u.id = d.user_id LEFT JOIN app_user r ON r.id = d.revoked_by
     WHERE d.id = $1`,
    [id],
  );
  if (!row) throw notFound('Device');
  return row;
}

/** Own device, or any device of the agency for whoever manages its users. Another user's device is "not found". */
async function deviceForCaller(ctx: Ctx, id: string): Promise<Row> {
  const row = await ctx.db.maybeOne('SELECT * FROM offline_device WHERE id = $1 FOR UPDATE', [id]);
  if (!row || (row.user_id !== ctx.userId && !ctx.can('users.manage'))) throw notFound('Device');
  return row;
}

const registerBody = z.strictObject({ label: z.string().trim().min(1).max(120) });
const revokeBody = z.strictObject({ reason: z.string().trim().max(300).nullish() });
const discardBody = z.strictObject({
  kind: z.enum(['customer', 'customer_edit', 'booking', 'booking_edit', 'payment']),
  /** What the person saw in the list on the device, e.g. "Receipt 2 000,00 MAD — Imane Bennani". */
  label: z.string().trim().min(1).max(300),
  offline_receipt_no: z.string().regex(/^[A-HJ-NP-Z2-9]{5}-[1-9]\d{0,6}$/).nullish(),
  /** Why it was not sent: the server's refusal, a conflict decided against it, or the person's own words. */
  reason: z.string().trim().min(1).max(500),
  refusal_code: z.string().trim().max(80).nullish(),
  taken_at: zDateTime,
});

export function registerDeviceRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/offline/devices', permission: null, body: registerBody,
    handler: async (ctx, { body }) => {
      // Devices nobody has used for weeks, and the oldest beyond the limit, make room for the new one.
      const stale = await ctx.db.query<{ id: string; code: string }>(
        `UPDATE offline_device SET revoked_at = $2, revoke_reason = 'not used for ${STALE_DAYS} days'
         WHERE user_id = $1 AND revoked_at IS NULL AND coalesce(last_seen_at, created_at) < $2::timestamptz - interval '${STALE_DAYS} days'
         RETURNING id, code`,
        [ctx.userId, ctx.now],
      );
      const active = await ctx.db.query<{ id: string; code: string }>(
        `SELECT id, code FROM offline_device WHERE user_id = $1 AND revoked_at IS NULL ORDER BY coalesce(last_seen_at, created_at) DESC, created_at DESC`,
        [ctx.userId],
      );
      const overflow = active.slice(MAX_ACTIVE_PER_USER - 1);
      for (const old of overflow) {
        await ctx.db.exec(`UPDATE offline_device SET revoked_at = $2, revoke_reason = 'replaced by a newer device' WHERE id = $1`, [old.id, ctx.now]);
      }
      for (const old of [...stale, ...overflow]) {
        await ctx.audit('offline_device.revoked', 'offline_device', old.id, `Appareil ${old.code} retiré (inutilisé)`, { code: old.code, automatic: true });
      }

      // On the server's disk the key is itself sealed, with the server's data key.
      const id = randomUUID();
      const key = randomBytes(32);
      let device: Row | null = null;
      for (let attempt = 0; attempt < 20 && !device; attempt += 1) {
        device = await ctx.db.maybeOne(
          `INSERT INTO offline_device (id, agency_id, user_id, code, label, data_key) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (agency_id, code) DO NOTHING RETURNING id, code`,
          [id, ctx.agencyId, ctx.userId, newCode(), body.label, deviceKey.seal(id, key)],
        );
      }
      if (!device) throw new AppError(503, 'no_device_code', 'No free device code was found. Try again.');
      await ctx.audit('offline_device.registered', 'offline_device', device.id, `Appareil ${device.code} — ${body.label}`, { code: device.code, label: body.label });
      return { ...(await readDevice(ctx, device.id)), data_key: key.toString('base64') };
    },
  });

  // The key is asked for each time the application starts on the device: a revoked device gets nothing, so what it
  // kept on the disk stays unreadable.
  route(app, {
    method: 'GET', url: '/offline/devices/:id/key', permission: null, params: zIdParams,
    handler: async (ctx, { params }) => {
      const row = await ctx.db.maybeOne<{ id: string; code: string; user_id: string; revoked_at: Date | null; data_key: Buffer }>(
        'SELECT id, code, user_id, revoked_at, data_key FROM offline_device WHERE id = $1',
        [params.id],
      );
      // Only the user who registered it: a colleague signed in on the same computer cannot read what the device kept.
      if (!row || row.user_id !== ctx.userId) throw notFound('Device');
      if (row.revoked_at) throw new AppError(403, 'device_revoked', 'This device was revoked');
      await ctx.db.exec('UPDATE offline_device SET last_seen_at = $2 WHERE id = $1', [row.id, ctx.now]);
      return { id: row.id, code: row.code, data_key: deviceKey.open(row.id, row.data_key).toString('base64') };
    },
  });

  route(app, {
    method: 'GET', url: '/offline/devices', permission: null, query: z.object({ all: zQueryBool.optional(), active: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (!(query.all && ctx.can('users.manage'))) {
        params.push(ctx.userId);
        where += ` AND d.user_id = $${params.length}`;
      }
      if (query.active === true) where += ' AND d.revoked_at IS NULL';
      if (query.active === false) where += ' AND d.revoked_at IS NOT NULL';
      const items = await ctx.db.query(
        `SELECT ${DEVICE_COLUMNS}, u.full_name AS user_name, r.full_name AS revoked_by_name,
                (SELECT count(*)::int FROM payment p WHERE p.offline_device_id = d.id) AS offline_receipts
         FROM offline_device d JOIN app_user u ON u.id = d.user_id LEFT JOIN app_user r ON r.id = d.revoked_by
         ${where} ORDER BY d.revoked_at IS NOT NULL, coalesce(d.last_seen_at, d.created_at) DESC LIMIT 500`,
        params,
      );
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST', url: '/offline/devices/:id/revoke', permission: null, params: zIdParams, body: revokeBody,
    handler: async (ctx, { params, body }) => {
      const row = await deviceForCaller(ctx, params.id);
      if (row.revoked_at) throw ruleViolation('device_already_revoked', 'This device is already revoked');
      await ctx.db.exec('UPDATE offline_device SET revoked_at = $2, revoked_by = $3, revoke_reason = $4 WHERE id = $1', [row.id, ctx.now, ctx.userId, body.reason ?? null]);
      await ctx.audit('offline_device.revoked', 'offline_device', row.id, `Appareil ${row.code} retiré`, {
        code: row.code, reason: body.reason ?? null, owner_id: row.user_id,
      });
      return readDevice(ctx, row.id);
    },
  });

  // Something done offline that will never reach the server (refused, or a conflict decided against it) leaves a line
  // in the journal all the same: a provisional receipt handed to a customer must not vanish without a trace.
  route(app, {
    method: 'POST', url: '/offline/discarded', permission: null, body: discardBody,
    handler: async (ctx, { body }) => {
      if (!ctx.offline) throw ruleViolation('offline_device_required', 'Only a registered device reports what it did not send');
      if (body.offline_receipt_no && !body.offline_receipt_no.startsWith(`${ctx.offline.code}-`)) {
        throw ruleViolation('offline_receipt_other_device', 'This provisional number belongs to another device', { device: ctx.offline.code });
      }
      if (body.kind === 'payment' && !body.offline_receipt_no) throw ruleViolation('offline_receipt_required', 'A receipt taken offline is reported with its provisional number');
      await ctx.audit('offline.discarded', 'offline_device', ctx.offline.deviceId, `Non envoyé — ${body.label}`, {
        kind: body.kind, label: body.label, offline_receipt_no: body.offline_receipt_no ?? null, reason: body.reason, refusal_code: body.refusal_code ?? null, taken_at: body.taken_at,
      });
      return { ok: true };
    },
  });
}
