// Partners: the people and companies who bring customers (mandoub, reseller agency, referrer, corporate account,
// member of staff), with their default commission and their statement.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PARTNER_KINDS } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zDate, zId, zIdParams, zListQuery, zMoney, zOptText, zQueryBool } from '../../core/http';
import { likePattern, mustExist, seesCommissions } from './shared';

const zName = z.string().trim().min(1).max(200);
const zShort = z
  .string()
  .trim()
  .max(120)
  .nullish()
  .transform((v) => (v === '' ? null : v));
const zRateBp = z.number().int().min(0).max(10_000);

const createBody = z.strictObject({
  kind: z.enum(PARTNER_KINDS),
  name: zName,
  person_id: zId.nullish(),
  organisation_id: zId.nullish(),
  user_id: zId.nullish(),
  phone: zShort,
  city: zShort,
  default_rate_bp: zRateBp.nullish(),
  default_fixed_minor: zMoney.nullish(),
  notes: zOptText,
});

const patchBody = z.strictObject({
  kind: z.enum(PARTNER_KINDS).optional(),
  name: zName.optional(),
  person_id: zId.nullable().optional(),
  organisation_id: zId.nullable().optional(),
  user_id: zId.nullable().optional(),
  phone: zShort,
  city: zShort,
  default_rate_bp: zRateBp.nullable().optional(),
  default_fixed_minor: zMoney.nullable().optional(),
  notes: zOptText,
});

const PARTNER_SELECT = `SELECT p.*, nullif(trim(concat_ws(' ', pe.first_name, pe.last_name)), '') AS person_name, o.name AS organisation_name, u.full_name AS user_name
  FROM partner p
  LEFT JOIN person pe ON pe.id = p.person_id
  LEFT JOIN organisation o ON o.id = p.organisation_id
  LEFT JOIN app_user u ON u.id = p.user_id`;

/** Someone who only picks a partner on a booking sees who they are, not what they earn. */
function shown(ctx: Ctx, partner: Row): Row {
  if (seesCommissions(ctx)) return partner;
  const { default_rate_bp: _rate, default_fixed_minor: _fixed, notes: _notes, ...identity } = partner;
  return identity;
}

async function partnerView(ctx: Ctx, id: string): Promise<Row> {
  return shown(ctx, await ctx.db.one(`${PARTNER_SELECT} WHERE p.id = $1`, [id], 'Partner'));
}

async function assertLinks(ctx: Ctx, partner: Row): Promise<void> {
  await mustExist(ctx.db, 'person', partner.person_id, 'Person');
  await mustExist(ctx.db, 'organisation', partner.organisation_id, 'Organisation');
  await mustExist(ctx.db, 'app_user', partner.user_id, 'User');
  const rate = partner.default_rate_bp ?? null;
  const fixed = partner.default_fixed_minor ?? null;
  if (rate !== null && fixed !== null) {
    throw badRequest('Invalid body', { issues: [{ path: 'default_fixed_minor', message: 'A partner has a default rate or a default fixed amount, not both' }] });
  }
}

async function assertNameFree(ctx: Ctx, kind: string, name: string, exceptId: string | null): Promise<void> {
  const twin = await ctx.db.maybeOne(
    `SELECT id FROM partner WHERE kind = $1 AND lower(name) = lower($2) AND is_active AND ($3::uuid IS NULL OR id <> $3::uuid) LIMIT 1`,
    [kind, name, exceptId],
  );
  if (twin) throw ruleViolation('duplicate_partner', 'An active partner of this kind already has this name', { partner_id: twin.id });
}

async function setActive(ctx: Ctx, id: string, active: boolean): Promise<Row> {
  const partner = await ctx.db.one('SELECT * FROM partner WHERE id = $1 FOR UPDATE', [id], 'Partner');
  if (partner.is_active !== active) {
    if (active) await assertNameFree(ctx, partner.kind, partner.name, partner.id);
    await ctx.db.update('partner', partner.id, { is_active: active }, 'Partner');
    await ctx.audit(active ? 'partner.restored' : 'partner.archived', 'partner', partner.id, `Partenaire « ${partner.name} » ${active ? 'réactivé' : 'archivé'}`);
  }
  return partnerView(ctx, partner.id);
}

interface StatementTotals {
  currency: string;
  files: number;
  sales_minor: number;
  commission_pending_minor: number;
  commission_earned_minor: number;
  commission_settled_minor: number;
  to_deduct_minor: number;
  deducted_minor: number;
  commission_due_minor: number;
  customers_balance_minor: number;
}

export function registerPartnerRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/partners', permission: ['commissions.read', 'commissions.manage', 'bookings.read'],
    query: zListQuery.extend({ kind: z.enum(PARTNER_KINDS).optional(), active: zQueryBool.optional(), user_id: zId.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.kind) {
        params.push(query.kind);
        where += ` AND p.kind = $${params.length}`;
      }
      if (query.active !== undefined) {
        params.push(query.active);
        where += ` AND p.is_active = $${params.length}`;
      }
      if (query.user_id) {
        params.push(query.user_id);
        where += ` AND p.user_id = $${params.length}`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(p.name) LIKE $${params.length} OR lower(coalesce(p.phone, '')) LIKE $${params.length} OR lower(coalesce(p.city, '')) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM partner p ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${PARTNER_SELECT} ${where} ORDER BY p.is_active DESC, lower(p.name), p.created_at LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items: items.map((partner) => shown(ctx, partner)), total };
    },
  });

  route(app, {
    method: 'GET', url: '/partners/:id', permission: ['commissions.read', 'commissions.manage', 'bookings.read'], params: zIdParams,
    handler: async (ctx, { params }) => partnerView(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/partners', permission: 'commissions.manage', body: createBody,
    handler: async (ctx, { body }) => {
      await assertLinks(ctx, body);
      await assertNameFree(ctx, body.kind, body.name, null);
      const partner = await ctx.db.insert('partner', {
        kind: body.kind,
        name: body.name,
        person_id: body.person_id ?? null,
        organisation_id: body.organisation_id ?? null,
        user_id: body.user_id ?? null,
        phone: body.phone ?? null,
        city: body.city ?? null,
        default_rate_bp: body.default_rate_bp ?? null,
        default_fixed_minor: body.default_fixed_minor ?? null,
        notes: body.notes ?? null,
      });
      await ctx.audit('partner.created', 'partner', partner.id, `Partenaire « ${partner.name} »`, {
        kind: partner.kind, default_rate_bp: partner.default_rate_bp, default_fixed_minor: partner.default_fixed_minor,
      });
      return partnerView(ctx, partner.id);
    },
  });

  route(app, {
    method: 'PATCH', url: '/partners/:id', permission: 'commissions.manage', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.one('SELECT * FROM partner WHERE id = $1 FOR UPDATE', [params.id], 'Partner');
      const changes: Row = {};
      for (const [key, value] of Object.entries(body)) if (value !== undefined && value !== (before[key] ?? null)) changes[key] = value;
      if (Object.keys(changes).length > 0) {
        const after = { ...before, ...changes };
        await assertLinks(ctx, after);
        if (after.is_active && (changes.name !== undefined || changes.kind !== undefined)) await assertNameFree(ctx, after.kind, after.name, before.id);
        await ctx.db.update('partner', before.id, changes, 'Partner');
        await ctx.audit('partner.updated', 'partner', before.id, `Partenaire « ${after.name} » modifié`, { changes });
      }
      return partnerView(ctx, before.id);
    },
  });

  route(app, {
    method: 'POST', url: '/partners/:id/archive', permission: 'commissions.manage', params: zIdParams,
    handler: async (ctx, { params }) => setActive(ctx, params.id, false),
  });

  route(app, {
    method: 'POST', url: '/partners/:id/restore', permission: 'commissions.manage', params: zIdParams,
    handler: async (ctx, { params }) => setActive(ctx, params.id, true),
  });

  route(app, {
    method: 'DELETE', url: '/partners/:id', permission: 'commissions.manage', params: zIdParams,
    handler: async (ctx, { params }) => {
      const partner = await ctx.db.one('SELECT * FROM partner WHERE id = $1 FOR UPDATE', [params.id], 'Partner');
      // A partner who already brought a file, has a rule, a commission or a statement stays on record: archived, not removed.
      const used = await ctx.db.scalar<boolean>(
        `SELECT EXISTS (SELECT 1 FROM booking WHERE partner_id = $1) OR EXISTS (SELECT 1 FROM commission_rule WHERE partner_id = $1)
             OR EXISTS (SELECT 1 FROM commission_entry WHERE partner_id = $1) OR EXISTS (SELECT 1 FROM commission_settlement WHERE partner_id = $1)`,
        [partner.id],
      );
      if (used) {
        if (partner.is_active) {
          await ctx.db.update('partner', partner.id, { is_active: false }, 'Partner');
          await ctx.audit('partner.archived', 'partner', partner.id, `Partenaire « ${partner.name} » archivé`);
        }
        return { ok: true, deleted: false, archived: true };
      }
      await ctx.db.remove('partner', partner.id, 'Partner');
      await ctx.audit('partner.deleted', 'partner', partner.id, `Partenaire « ${partner.name} » supprimé`, { kind: partner.kind });
      return { ok: true, deleted: true, archived: false };
    },
  });

  route(app, {
    method: 'GET', url: '/partners/:id/statement', permission: ['commissions.read', 'commissions.manage'], params: zIdParams,
    query: z.object({ from: zDate.optional(), to: zDate.optional() }),
    handler: async (ctx, { params, query }) => {
      if (query.from && query.to && query.from > query.to) throw badRequest('Invalid query', { issues: [{ path: 'from', message: 'The period ends before it starts' }] });
      const partner = await ctx.db.one(`${PARTNER_SELECT} WHERE p.id = $1`, [params.id], 'Partner');

      // Files this partner brought (or once earned on), confirmed in the period. Quotes and options are not sales yet.
      const args: unknown[] = [partner.id, query.from ?? null, query.to ?? null];
      const files = await ctx.db.query(
        `SELECT b.id AS booking_id, b.ref, b.kind, b.status, b.currency, b.travel_start, b.travel_end,
                to_char((b.confirmed_at AT TIME ZONE a.timezone)::date, 'YYYY-MM-DD') AS confirmed_on,
                nullif(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name, c.phone AS customer_phone,
                d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar,
                (SELECT count(*)::int FROM booking_traveller t WHERE t.booking_id = b.id AND t.status = 'active') AS pax,
                b.total_minor, vb.paid_minor, vb.refunded_minor, vb.balance_minor,
                coalesce(e.pending_minor, 0)::bigint AS commission_pending_minor,
                coalesce(e.earned_minor, 0)::bigint AS commission_earned_minor,
                coalesce(e.settled_minor, 0)::bigint AS commission_settled_minor,
                coalesce(e.to_deduct_minor, 0)::bigint AS to_deduct_minor,
                coalesce(e.deducted_minor, 0)::bigint AS deducted_minor
         FROM booking b
         JOIN agency a ON a.id = b.agency_id
         JOIN v_booking_balance vb ON vb.booking_id = b.id
         LEFT JOIN person c ON c.id = b.customer_person_id
         LEFT JOIN departure d ON d.id = b.departure_id
         LEFT JOIN LATERAL (
           SELECT sum(ce.amount_minor) FILTER (WHERE ce.status = 'pending') AS pending_minor,
                  sum(ce.amount_minor) FILTER (WHERE ce.status = 'earned') AS earned_minor,
                  sum(ce.amount_minor) FILTER (WHERE ce.status = 'settled') AS settled_minor,
                  sum(ce.amount_minor) FILTER (WHERE ce.is_deduction AND st.status IS DISTINCT FROM 'paid') AS to_deduct_minor,
                  sum(ce.amount_minor) FILTER (WHERE ce.is_deduction AND st.status = 'paid') AS deducted_minor,
                  count(*) AS entries
           FROM commission_entry ce LEFT JOIN commission_settlement st ON st.id = ce.settlement_id
           WHERE ce.booking_id = b.id AND ce.partner_id = $1
         ) e ON true
         WHERE (b.partner_id = $1 OR e.entries > 0)
           AND b.status IN ('confirmed', 'completed', 'cancelled') AND b.confirmed_at IS NOT NULL
           AND ($2::date IS NULL OR (b.confirmed_at AT TIME ZONE a.timezone)::date >= $2::date)
           AND ($3::date IS NULL OR (b.confirmed_at AT TIME ZONE a.timezone)::date <= $3::date)${branchClause(ctx, 'b.branch_id', args)}
         ORDER BY b.confirmed_at DESC, b.ref DESC`,
        args,
      );

      const byCurrency = new Map<string, StatementTotals>();
      for (const file of files) {
        const currency = file.currency as string;
        const totals = byCurrency.get(currency) ?? {
          currency, files: 0, sales_minor: 0, commission_pending_minor: 0, commission_earned_minor: 0, commission_settled_minor: 0,
          to_deduct_minor: 0, deducted_minor: 0, commission_due_minor: 0, customers_balance_minor: 0,
        };
        const live = file.status !== 'cancelled';
        if (live) {
          totals.files += 1;
          totals.sales_minor += file.total_minor as number;
        }
        totals.commission_pending_minor += file.commission_pending_minor as number;
        totals.commission_earned_minor += file.commission_earned_minor as number;
        totals.commission_settled_minor += file.commission_settled_minor as number;
        totals.to_deduct_minor += file.to_deduct_minor as number;
        totals.deducted_minor += file.deducted_minor as number;
        // What a customer still owes: a live file's balance, or the fee kept on a cancelled one.
        totals.customers_balance_minor += Math.max(file.balance_minor as number, 0);
        totals.commission_due_minor = totals.commission_earned_minor - totals.to_deduct_minor;
        byCurrency.set(currency, totals);
      }

      const settlements = await ctx.db.query(
        `SELECT s.id, s.number, s.status, s.direction, s.period_from, s.period_to, s.total_minor, s.paid_on, s.method, s.reference, s.created_at
         FROM commission_settlement s WHERE s.partner_id = $1 AND s.status <> 'void' ORDER BY s.created_at DESC LIMIT 50`,
        [partner.id],
      );
      return { partner, from: query.from ?? null, to: query.to ?? null, files, totals: [...byCurrency.values()].sort((x, y) => x.currency.localeCompare(y.currency)), settlements };
    },
  });
}
