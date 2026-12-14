// /branches: the agency's points of sale. A branch is never deleted (bookings, receipts and cash desks point to it): it is deactivated.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { assertPlanSeat } from '../../domain/plan-limits';
import { likeEscape, optText } from './common';

const zCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,11}$/, 'Expected 1 to 12 characters among A-Z, 0-9, - and _');

const branchCreate = z.strictObject({
  code: zCode,
  name: z.string().trim().min(1).max(120),
  city: optText(100),
  address: optText(300),
  phone: optText(40),
});

const branchPatch = z.strictObject({
  code: zCode.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  city: optText(100),
  address: optText(300),
  phone: optText(40),
  // The head office moves by naming the new one; it cannot be left without one.
  is_head_office: z.literal(true).optional(),
});

const BRANCH_SQL = `
  SELECT b.*,
         (SELECT count(*)::int FROM app_user u WHERE u.branch_id = b.id AND u.is_active) AS active_user_count
  FROM branch b`;

function readBranch(db: Db, id: string) {
  return db.one(`${BRANCH_SQL} WHERE b.id = $1`, [id], 'Branch');
}

export function registerBranchRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/branches',
    permission: ['settings.manage', 'users.manage'],
    query: zListQuery.extend({ is_active: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        where += ` AND (lower(b.name) LIKE $${params.length} OR lower(b.code) LIKE $${params.length} OR lower(coalesce(b.city, '')) LIKE $${params.length})`;
      }
      if (query.is_active !== undefined) {
        params.push(query.is_active);
        where += ` AND b.is_active = $${params.length}`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM branch b ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${BRANCH_SQL} ${where} ORDER BY b.is_head_office DESC, b.name, b.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'POST',
    url: '/branches',
    permission: 'settings.manage',
    body: branchCreate,
    handler: async (ctx, { body }) => {
      await assertPlanSeat(ctx.db, 'branch');
      const row = await ctx.db.insert('branch', body);
      await ctx.audit('branch.created', 'branch', row.id, `${row.code} · ${row.name}`);
      return readBranch(ctx.db, row.id);
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/branches/:id',
    permission: 'settings.manage',
    params: zIdParams,
    body: branchPatch,
    handler: async (ctx, { params, body }) => {
      const current = await ctx.db.get('branch', params.id, 'Branch');
      if (body.is_head_office && !current.is_head_office) {
        if (!current.is_active) throw ruleViolation('branch_inactive', 'An inactive branch cannot become the head office');
        await ctx.db.exec('UPDATE branch SET is_head_office = false WHERE is_head_office AND id <> $1', [params.id]);
      }
      const row = await ctx.db.update('branch', params.id, body, 'Branch');
      const changed = Object.keys(body).filter((key) => (body as Record<string, unknown>)[key] !== undefined && (body as Record<string, unknown>)[key] !== current[key]);
      if (changed.length > 0) await ctx.audit('branch.updated', 'branch', row.id, `${row.code} · ${row.name}`, { changed });
      return readBranch(ctx.db, row.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/branches/:id/deactivate',
    permission: 'settings.manage',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      // Two deactivations at once must not each believe the other branch stays open.
      const branches = await ctx.db.query('SELECT id, code, name, is_active, is_head_office FROM branch ORDER BY id FOR UPDATE');
      const branch = branches.find((b) => b.id === params.id);
      if (!branch) throw notFound('Branch');
      if (!branch.is_active) return readBranch(ctx.db, params.id);

      if (!branches.some((b) => b.is_active && b.id !== params.id)) {
        throw ruleViolation('last_active_branch', 'The agency must keep at least one active branch');
      }
      if (branch.is_head_office) {
        throw ruleViolation('head_office', 'Make another branch the head office before deactivating this one');
      }
      const users = await ctx.db.query(
        `SELECT u.id, u.full_name, u.email,
                (u.branch_id = $1) AS home_branch,
                EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = u.id AND ur.branch_id = $1) AS role_limited_here
         FROM app_user u
         WHERE u.is_active
           AND (u.branch_id = $1 OR EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = u.id AND ur.branch_id = $1))
         ORDER BY u.full_name`,
        [params.id],
      );
      if (users.length > 0) {
        throw ruleViolation('branch_has_users', `Move these users to another branch first: ${users.map((u) => u.full_name).join(', ')}`, { users });
      }
      await ctx.db.update('branch', params.id, { is_active: false }, 'Branch');
      await ctx.audit('branch.deactivated', 'branch', params.id, `${branch.code} · ${branch.name}`);
      return readBranch(ctx.db, params.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/branches/:id/activate',
    permission: 'settings.manage',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const branch = await ctx.db.get('branch', params.id, 'Branch');
      if (!branch.is_active) {
        await assertPlanSeat(ctx.db, 'branch');
        await ctx.db.update('branch', params.id, { is_active: true }, 'Branch');
        await ctx.audit('branch.activated', 'branch', params.id, `${branch.code} · ${branch.name}`);
      }
      return readBranch(ctx.db, params.id);
    },
  });
}
