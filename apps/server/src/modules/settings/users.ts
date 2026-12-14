// /users: who may sign in to the agency, with which roles and in which branches.
// A user is never deleted (the journal, bookings and receipts name them): the account is deactivated.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { LOCALES, type Permission, isPermission } from '@voyage/shared';
import type { Db } from '../../core/db';
import { AppError, badRequest, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { hashPassword, temporaryPassword } from '../../core/security';
import { assertPlanSeat } from '../../domain/plan-limits';
import { likeEscape, optText, zEmail } from './common';

const zRoleAssignments = z.array(z.strictObject({ role_id: zId, branch_id: zId.nullable().default(null) })).max(100);

const userCreate = z.strictObject({
  email: zEmail,
  full_name: z.string().trim().min(2).max(120),
  phone: optText(40),
  locale: z.enum(LOCALES).optional(),
  branch_id: zId.nullable().optional(),
  roles: zRoleAssignments.optional(),
});

const userPatch = z.strictObject({
  email: zEmail.optional(),
  full_name: z.string().trim().min(2).max(120).optional(),
  phone: optText(40),
  locale: z.enum(LOCALES).optional(),
  branch_id: zId.nullable().optional(),
  is_active: z.boolean().optional(),
});

// Never password_hash: the hash stays in the database.
const USER_SQL = `
  SELECT u.id, u.agency_id, u.branch_id, u.email, u.full_name, u.phone, u.locale, u.is_active, u.must_change_password,
         u.failed_logins, u.locked_until, u.last_login_at, u.created_at, u.updated_at,
         coalesce((SELECT json_agg(json_build_object('role_id', r.id, 'code', r.code, 'name', r.name, 'is_system', r.is_system, 'branch_id', ur.branch_id)
                                   ORDER BY r.name, ur.branch_id NULLS FIRST)
                   FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = u.id), '[]'::json) AS roles,
         (SELECT count(*)::int FROM user_session s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS active_session_count
  FROM app_user u`;

function readUser(db: Db, id: string) {
  return db.one(`${USER_SQL} WHERE u.id = $1`, [id], 'User');
}

/** The address may belong to another agency: say that it is taken, never where. */
function emailTaken(err: unknown): unknown {
  if (err instanceof AppError && err.code === 'duplicate') return new AppError(409, 'duplicate', 'This e-mail address already signs in to an account', { field: 'email' });
  return err;
}

/** The answer of these endpoints carries a one-time password: a stored copy for replay would keep it in clear. */
function refuseIdempotencyKey(req: FastifyRequest): void {
  if (req.headers['idempotency-key'] !== undefined) throw badRequest('This endpoint answers a one-time password and does not accept Idempotency-Key');
}

async function assertUsableBranch(db: Db, branchId: string): Promise<void> {
  const branch = await db.maybeOne('SELECT is_active FROM branch WHERE id = $1', [branchId]);
  if (!branch) throw notFound('Branch');
  if (!branch.is_active) throw ruleViolation('branch_inactive', 'This branch is not active');
}

async function permissionsOf(db: Db, userId: string): Promise<Permission[]> {
  const rows = await db.query<{ p: string }>(
    `SELECT DISTINCT p FROM user_role ur JOIN role r ON r.id = ur.role_id CROSS JOIN LATERAL unnest(r.permissions) AS p WHERE ur.user_id = $1`,
    [userId],
  );
  return rows.map((r) => r.p).filter(isPermission);
}

/** Managing users must not be a way to obtain rights: nobody resets, disables or re-roles an account that holds more than they do. */
async function assertNotOutranked(ctx: Ctx, targetUserId: string): Promise<void> {
  if (targetUserId === ctx.userId) return;
  const missing = (await permissionsOf(ctx.db, targetUserId)).filter((p) => !ctx.can(p));
  if (missing.length > 0) throw ruleViolation('user_outranks_you', 'This user holds rights you do not have. Ask an owner.', { missing });
}

/** Serialises the changes that could remove the last owner, so two of them at once cannot both pass the check. */
async function lockOwnerRole(db: Db): Promise<void> {
  await db.query(`SELECT id FROM role WHERE is_system AND code = 'owner' FOR UPDATE`);
}

async function holdsOwnerRole(db: Db, userId: string): Promise<boolean> {
  return (await db.maybeOne(`SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = $1 AND r.is_system AND r.code = 'owner'`, [userId])) !== null;
}

async function assertOwnerRemains(db: Db): Promise<void> {
  const owners = await db.scalar<number>(
    `SELECT count(DISTINCT u.id)::int FROM app_user u JOIN user_role ur ON ur.user_id = u.id JOIN role r ON r.id = ur.role_id
     WHERE u.is_active AND r.is_system AND r.code = 'owner'`,
  );
  if (!owners) throw ruleViolation('last_owner', 'The agency must keep at least one active user with the owner role');
}

async function revokeSessions(db: Db, userId: string): Promise<number> {
  return db.exec('UPDATE user_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}

/** Replaces every role of a user after checking each one. Returns what was written, for the journal. */
async function replaceRoles(ctx: Ctx, userId: string, assignments: z.infer<typeof zRoleAssignments>): Promise<{ role: string; branch_id: string | null }[]> {
  const roleIds = [...new Set(assignments.map((a) => a.role_id))];
  const roles = await ctx.db.query<{ id: string; code: string; name: string; permissions: string[]; is_system: boolean }>(
    'SELECT id, code, name, permissions, is_system FROM role WHERE id = ANY($1::uuid[])',
    [roleIds],
  );
  if (roles.length !== roleIds.length) throw notFound('Role');
  const roleById = new Map(roles.map((r) => [r.id, r]));

  const branchIds = [...new Set(assignments.map((a) => a.branch_id).filter((id): id is string => id !== null))];
  const branches = await ctx.db.query<{ id: string; is_active: boolean }>('SELECT id, is_active FROM branch WHERE id = ANY($1::uuid[])', [branchIds]);
  if (branches.length !== branchIds.length) throw notFound('Branch');
  if (branches.some((b) => !b.is_active)) throw ruleViolation('branch_inactive', 'A role cannot be limited to a branch that is not active');

  const seen = new Set<string>();
  for (const a of assignments) {
    const key = `${a.role_id}:${a.branch_id ?? ''}`;
    if (seen.has(key)) throw badRequest('The same role is listed twice for the same branch');
    seen.add(key);
    const role = roleById.get(a.role_id) as (typeof roles)[number];
    if (role.is_system && role.code === 'owner' && a.branch_id !== null) {
      throw ruleViolation('owner_all_branches', 'The owner role is always held for every branch');
    }
    const missing = role.permissions.filter(isPermission).filter((p) => !ctx.can(p));
    if (missing.length > 0) {
      throw ruleViolation('role_beyond_own_rights', `You cannot give the role "${role.name}": it holds rights you do not have`, { role_id: role.id, missing });
    }
  }

  await ctx.db.exec('DELETE FROM user_role WHERE user_id = $1', [userId]);
  for (const a of assignments) await ctx.db.insert('user_role', { user_id: userId, role_id: a.role_id, branch_id: a.branch_id });
  return assignments.map((a) => ({ role: (roleById.get(a.role_id) as (typeof roles)[number]).code, branch_id: a.branch_id }));
}

export function registerUserRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/users',
    permission: 'users.manage',
    query: zListQuery.extend({ is_active: zQueryBool.optional(), branch_id: zId.optional(), role_id: zId.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        where += ` AND (lower(u.full_name) LIKE $${params.length} OR u.email LIKE $${params.length})`;
      }
      if (query.is_active !== undefined) {
        params.push(query.is_active);
        where += ` AND u.is_active = $${params.length}`;
      }
      if (query.branch_id) {
        params.push(query.branch_id);
        where += ` AND (u.branch_id = $${params.length} OR EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = u.id AND ur.branch_id = $${params.length}))`;
      }
      if (query.role_id) {
        params.push(query.role_id);
        where += ` AND EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = u.id AND ur.role_id = $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM app_user u ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${USER_SQL} ${where} ORDER BY u.is_active DESC, u.full_name, u.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  // Names for pickers (assign a lead, choose the seller of a booking): open to every signed-in user, and nothing but names.
  route(app, {
    method: 'GET',
    url: '/users/directory',
    permission: null,
    query: z.object({ include_inactive: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const items = await ctx.db.query(
        `SELECT id, full_name, branch_id, is_active FROM app_user WHERE is_active OR $1::boolean ORDER BY full_name, id`,
        [query.include_inactive ?? false],
      );
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'GET',
    url: '/users/:id',
    permission: 'users.manage',
    params: zIdParams,
    handler: async (ctx, { params }) => readUser(ctx.db, params.id),
  });

  route(app, {
    method: 'POST',
    url: '/users',
    permission: 'users.manage',
    body: userCreate,
    handler: async (ctx, { body }, { req }) => {
      refuseIdempotencyKey(req);
      if (body.branch_id) await assertUsableBranch(ctx.db, body.branch_id);
      await assertPlanSeat(ctx.db, 'user');
      const password = temporaryPassword();
      let userId: string;
      try {
        const row = await ctx.db.insert('app_user', {
          email: body.email,
          full_name: body.full_name,
          phone: body.phone,
          locale: body.locale ?? ctx.agency.default_locale,
          branch_id: body.branch_id ?? null,
          password_hash: await hashPassword(password),
          must_change_password: true,
        });
        userId = row.id as string;
      } catch (err) {
        throw emailTaken(err);
      }
      const roles = await replaceRoles(ctx, userId, body.roles ?? []);
      await ctx.audit('user.created', 'app_user', userId, `${body.full_name} <${body.email}>`, { roles });
      return { ...(await readUser(ctx.db, userId)), temporary_password: password };
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/users/:id',
    permission: 'users.manage',
    params: zIdParams,
    body: userPatch,
    handler: async (ctx, { params, body }) => {
      const current = await ctx.db.get('app_user', params.id, 'User');
      const deactivating = body.is_active === false && current.is_active === true;
      const activating = body.is_active === true && current.is_active === false;

      // The address is what the person signs in with: changing it for someone who holds more rights would lock them out.
      const readdressing = body.email !== undefined && body.email !== current.email;

      if (deactivating && params.id === ctx.userId) throw ruleViolation('cannot_deactivate_self', 'You cannot deactivate your own account');
      if (deactivating || activating || readdressing) await assertNotOutranked(ctx, params.id);
      if (deactivating) await lockOwnerRole(ctx.db);
      if (activating) await assertPlanSeat(ctx.db, 'user');
      if (body.branch_id && body.branch_id !== current.branch_id) await assertUsableBranch(ctx.db, body.branch_id);

      try {
        await ctx.db.update('app_user', params.id, body, 'User');
      } catch (err) {
        throw emailTaken(err);
      }

      if (readdressing) {
        // The password stays; the next sign-in uses the new address. Both addresses are kept in the journal.
        await ctx.audit('user.email_changed', 'app_user', params.id, `${current.full_name} : ${current.email} → ${body.email}`, { from: current.email, to: body.email });
      }

      if (deactivating) {
        await revokeSessions(ctx.db, params.id);
        await assertOwnerRemains(ctx.db);
        await ctx.audit('user.deactivated', 'app_user', params.id, current.full_name);
      }
      if (activating) {
        await ctx.audit('user.activated', 'app_user', params.id, current.full_name);
      }
      const changed = (['full_name', 'phone', 'locale', 'branch_id'] as const).filter((key) => body[key] !== undefined && body[key] !== current[key]);
      if (changed.length > 0) await ctx.audit('user.updated', 'app_user', params.id, body.full_name ?? current.full_name, { changed });
      return readUser(ctx.db, params.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/users/:id/reset-password',
    permission: 'users.manage',
    params: zIdParams,
    handler: async (ctx, { params }, { req }) => {
      refuseIdempotencyKey(req);
      if (params.id === ctx.userId) throw ruleViolation('own_password', 'Change your own password from your profile');
      const user = await ctx.db.get('app_user', params.id, 'User');
      await assertNotOutranked(ctx, params.id);
      const password = temporaryPassword();
      await ctx.db.exec('UPDATE app_user SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL WHERE id = $1', [
        params.id,
        await hashPassword(password),
      ]);
      const revoked = await revokeSessions(ctx.db, params.id);
      await ctx.audit('user.password_reset', 'app_user', params.id, user.full_name, { sessions_revoked: revoked });
      return { ok: true, id: user.id, email: user.email, temporary_password: password, sessions_revoked: revoked };
    },
  });

  route(app, {
    method: 'PUT',
    url: '/users/:id/roles',
    permission: 'users.manage',
    params: zIdParams,
    body: z.strictObject({ roles: zRoleAssignments }),
    handler: async (ctx, { params, body }) => {
      const user = await ctx.db.get('app_user', params.id, 'User');
      await assertNotOutranked(ctx, params.id);
      await lockOwnerRole(ctx.db);
      const wasOwner = await holdsOwnerRole(ctx.db, params.id);
      const roles = await replaceRoles(ctx, params.id, body.roles);
      if (wasOwner && !(await holdsOwnerRole(ctx.db, params.id))) {
        if (params.id === ctx.userId) throw ruleViolation('own_owner_role', 'You cannot remove your own owner role');
        await assertOwnerRemains(ctx.db);
      }
      await ctx.audit('user.roles_replaced', 'app_user', params.id, user.full_name, { roles });
      return readUser(ctx.db, params.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/users/:id/revoke-sessions',
    permission: 'users.manage',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const user = await ctx.db.get('app_user', params.id, 'User');
      await assertNotOutranked(ctx, params.id);
      const revoked = await revokeSessions(ctx.db, params.id);
      await ctx.audit('user.sessions_revoked', 'app_user', params.id, user.full_name, { sessions_revoked: revoked });
      return { ok: true, revoked };
    },
  });
}
