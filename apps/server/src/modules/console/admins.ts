// BrandHub's own administrators. Every administrator has the same rights; what protects the back office is
// that nobody can lock everyone out, nobody acts on their own account here, and a password or authenticator
// handed over by a colleague has to be replaced before any work.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { consoleRoute, createPlatformAdmin } from '../../core/console';
import type { Db, Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { hashPassword, temporaryPassword } from '../../core/security';
import { ADMIN_STATE_COLUMNS, adminRoute, likeEscape, zEmail, zPersonName } from './shared';

// Never the password hashes nor the authenticator secret.
const ADMIN_COLUMNS = `
  a.id, a.email, a.full_name, a.totp_enabled, a.is_active, a.last_login_at, a.created_at, a.updated_at, ${ADMIN_STATE_COLUMNS}`;

async function adminRow(db: Db, id: string): Promise<Row> {
  return db.one(`SELECT ${ADMIN_COLUMNS} FROM platform_admin a WHERE a.id = $1`, [id], 'Administrator');
}

async function revokeAdminSessions(db: Db, adminId: string): Promise<number> {
  return db.exec('UPDATE platform_session SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL', [adminId]);
}

function assertNotSelf(targetId: string, actorId: string, message: string): void {
  if (targetId === actorId) throw ruleViolation('not_yourself', message);
}

/**
 * Switches an administrator off and signs them out. Never the caller, and never the last one who can still sign in:
 * two administrators switching each other off at the same moment are taken one after the other, and when nobody
 * else is active the second is refused.
 */
export async function deactivateAdmin(db: Db, targetId: string, actorId: string): Promise<{ sessions_revoked: number }> {
  assertNotSelf(targetId, actorId, 'You cannot deactivate your own account');
  // Same lock order for everyone, so concurrent calls queue instead of deadlocking. NO KEY UPDATE: enough to keep two
  // of these apart, and it does not wait for journal lines being written under an administrator's id.
  await db.query('SELECT id FROM platform_admin ORDER BY id FOR NO KEY UPDATE');
  const target = await db.one('SELECT id, is_active FROM platform_admin WHERE id = $1', [targetId], 'Administrator');
  if (!target.is_active) throw ruleViolation('bad_status', 'This administrator is already deactivated');
  const others = await db.scalar<number>('SELECT count(*)::int FROM platform_admin WHERE is_active AND id <> $1', [targetId]);
  if ((others ?? 0) === 0) throw ruleViolation('last_admin', 'The last active administrator cannot be deactivated');
  await db.exec('UPDATE platform_admin SET is_active = false WHERE id = $1', [targetId]);
  return { sessions_revoked: await revokeAdminSessions(db, targetId) };
}

async function activeTarget(db: Db, id: string): Promise<Row> {
  const target = await db.one('SELECT id, email, is_active, totp_enabled FROM platform_admin WHERE id = $1 FOR NO KEY UPDATE', [id], 'Administrator');
  if (!target.is_active) throw ruleViolation('admin_inactive', 'This administrator is deactivated: reactivate the account first');
  return target;
}

export function registerAdminRoutes(app: FastifyInstance): void {
  // The caller's own account. The one endpoint of this module that answers while a temporary password or a missing
  // authenticator holds the administrator back: it is how the screen learns which of the two to put right.
  consoleRoute(app, {
    method: 'GET',
    url: '/admins/me',
    handler: async (ctx) => adminRow(ctx.db, ctx.admin.id),
  });

  adminRoute(app, {
    method: 'GET',
    url: '/admins',
    query: zListQuery.extend({ is_active: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        where += ` AND (a.email LIKE $${params.length} OR lower(a.full_name) LIKE $${params.length})`;
      }
      if (query.is_active !== undefined) {
        params.push(query.is_active);
        where += ` AND a.is_active = $${params.length}`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM platform_admin a ${where}`, params);
      params.push(ctx.admin.id, query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT ${ADMIN_COLUMNS}, (a.id = $${params.length - 2}::uuid) AS is_self FROM platform_admin a ${where}
         ORDER BY a.is_active DESC, a.full_name, a.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total: total ?? 0 };
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/admins',
    body: z.strictObject({ email: zEmail, full_name: zPersonName }),
    handler: async (ctx, { body }) => {
      const password = temporaryPassword();
      const id = await createPlatformAdmin(ctx.db, { email: body.email, full_name: body.full_name, password });
      // The creator has seen this password: the new administrator must choose their own before doing anything.
      await ctx.db.exec('UPDATE platform_admin SET temporary_password_hash = password_hash WHERE id = $1', [id]);
      await ctx.audit('admin.created', 'platform_admin', id, { email: body.email, full_name: body.full_name });
      return { ...(await adminRow(ctx.db, id)), temporary_password: password };
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/admins/:id/deactivate',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const result = await deactivateAdmin(ctx.db, params.id, ctx.admin.id);
      const row = await adminRow(ctx.db, params.id);
      await ctx.audit('admin.deactivated', 'platform_admin', params.id, { email: row.email, sessions_revoked: result.sessions_revoked });
      return row;
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/admins/:id/reactivate',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const target = await ctx.db.one('SELECT id, email, is_active FROM platform_admin WHERE id = $1 FOR NO KEY UPDATE', [params.id], 'Administrator');
      if (target.is_active) throw ruleViolation('bad_status', 'This administrator is already active');
      await ctx.db.exec('UPDATE platform_admin SET is_active = true WHERE id = $1', [params.id]);
      await ctx.audit('admin.reactivated', 'platform_admin', params.id, { email: target.email });
      return adminRow(ctx.db, params.id);
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/admins/:id/reset-totp',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      // Someone who still holds their authenticator needs no reset; someone who lost it cannot be signed in. So: a colleague does it.
      assertNotSelf(params.id, ctx.admin.id, 'Another administrator has to reset your authenticator');
      const target = await activeTarget(ctx.db, params.id);
      await ctx.db.exec('UPDATE platform_admin SET totp_secret = NULL, totp_enabled = false, must_enrol_totp = true WHERE id = $1', [params.id]);
      const sessionsRevoked = await revokeAdminSessions(ctx.db, params.id);
      await ctx.audit('admin.totp_reset', 'platform_admin', params.id, { email: target.email, was_enabled: target.totp_enabled, sessions_revoked: sessionsRevoked });
      return adminRow(ctx.db, params.id);
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/admins/:id/reset-password',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      assertNotSelf(params.id, ctx.admin.id, 'Change your own password from your account');
      const target = await activeTarget(ctx.db, params.id);
      const password = temporaryPassword();
      const hash = await hashPassword(password);
      await ctx.db.exec('UPDATE platform_admin SET password_hash = $2, temporary_password_hash = $2 WHERE id = $1', [params.id, hash]);
      const sessionsRevoked = await revokeAdminSessions(ctx.db, params.id);
      await ctx.audit('admin.password_reset', 'platform_admin', params.id, { email: target.email, sessions_revoked: sessionsRevoked });
      return { ...(await adminRow(ctx.db, params.id)), temporary_password: password };
    },
  });
}
