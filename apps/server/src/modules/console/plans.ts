// Plans: what BrandHub sells. A plan an agency has ever been on is kept (switched off), never deleted,
// so subscription history always has its plan.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { conflict, ruleViolation } from '../../core/errors';
import { zCurrency, zIdParams, zListQuery, zMoney, zQueryBool } from '../../core/http';
import { adminRoute, coversToday, likeEscape } from './shared';

const zCode = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, 'Use 2 to 40 lowercase letters, digits, hyphens or underscores');
const zName = z.string().trim().min(1).max(120);
const zBilling = z.enum(['month', 'year']);
/** A limit is a whole number from 1; null means "no limit". */
const zLimit = z.number().int().min(1).max(1_000_000).nullable();
const zFeatures = z.record(z.string().min(1).max(60), z.json()).refine((v) => JSON.stringify(v).length <= 10_000, 'features is too large');
const zSort = z.number().int().min(0).max(100_000);

const createBody = z.strictObject({
  code: zCode,
  name: zName,
  price_minor: zMoney,
  currency: zCurrency.default('MAD'),
  billing_period: zBilling.default('month'),
  max_users: zLimit.optional(),
  max_branches: zLimit.optional(),
  max_bookings_per_month: zLimit.optional(),
  features: zFeatures.default({}),
  is_active: z.boolean().default(true),
  sort_order: zSort.default(0),
});

// No defaults here: a field that is absent from a PATCH must stay as it is.
const patchBody = z.strictObject({
  code: zCode.optional(),
  name: zName.optional(),
  price_minor: zMoney.optional(),
  currency: zCurrency.optional(),
  billing_period: zBilling.optional(),
  max_users: zLimit.optional(),
  max_branches: zLimit.optional(),
  max_bookings_per_month: zLimit.optional(),
  features: zFeatures.optional(),
  is_active: z.boolean().optional(),
  sort_order: zSort.optional(),
});

const PLAN_SELECT = `
  SELECT p.*,
         (CASE WHEN p.billing_period = 'year' THEN round(p.price_minor / 12.0) ELSE p.price_minor END)::bigint AS monthly_price_minor,
         (SELECT count(*)::int FROM agency_subscription s WHERE s.plan_id = p.id) AS subscriptions_count,
         (SELECT count(DISTINCT s.agency_id)::int FROM agency_subscription s WHERE s.plan_id = p.id AND ${coversToday('s')}) AS agencies_count
  FROM plan p`;

async function planRow(db: Db, id: string): Promise<Row> {
  return db.one(`${PLAN_SELECT} WHERE p.id = $1`, [id], 'Plan');
}

async function assertCodeFree(db: Db, code: string, exceptId: string | null): Promise<void> {
  if (await db.maybeOne('SELECT 1 FROM plan WHERE code = $1 AND ($2::uuid IS NULL OR id <> $2::uuid)', [code, exceptId])) {
    throw conflict('A plan with this code already exists', { field: 'code' });
  }
}

export function registerPlanRoutes(app: FastifyInstance): void {
  adminRoute(app, {
    method: 'GET',
    url: '/plans',
    query: zListQuery.extend({ is_active: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        where += ` AND (p.code LIKE $${params.length} OR lower(p.name) LIKE $${params.length})`;
      }
      if (query.is_active !== undefined) {
        params.push(query.is_active);
        where += ` AND p.is_active = $${params.length}`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM plan p ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${PLAN_SELECT} ${where} ORDER BY p.sort_order, p.name, p.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total: total ?? 0 };
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/plans',
    body: createBody,
    handler: async (ctx, { body }) => {
      await assertCodeFree(ctx.db, body.code, null);
      const row = await ctx.db.insert('plan', body);
      await ctx.audit('plan.created', 'plan', row.id, { code: row.code, name: row.name, price_minor: row.price_minor, currency: row.currency, billing_period: row.billing_period });
      return planRow(ctx.db, row.id);
    },
  });

  adminRoute(app, {
    method: 'GET',
    url: '/plans/:id',
    params: zIdParams,
    handler: async (ctx, { params }) => planRow(ctx.db, params.id),
  });

  adminRoute(app, {
    method: 'PATCH',
    url: '/plans/:id',
    params: zIdParams,
    body: patchBody,
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.one('SELECT * FROM plan WHERE id = $1 FOR NO KEY UPDATE', [params.id], 'Plan');
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const patch: Row = {};
      for (const [key, value] of Object.entries(body)) {
        if (value === undefined) continue;
        const same = key === 'features' ? JSON.stringify(before[key]) === JSON.stringify(value) : before[key] === value;
        if (same) continue;
        patch[key] = value;
        changes[key] = { from: before[key], to: value };
      }
      if (Object.keys(patch).length === 0) return planRow(ctx.db, params.id);
      if (patch.code) await assertCodeFree(ctx.db, patch.code, params.id);
      // A period's price is per month or per year according to its plan: switching would silently reprice every period sold.
      if (patch.billing_period && (await ctx.db.maybeOne('SELECT 1 FROM agency_subscription WHERE plan_id = $1 LIMIT 1', [params.id]))) {
        throw ruleViolation('plan_in_use', 'Agencies are or were on this plan: its billing period can no longer change. Create a new plan instead.');
      }
      await ctx.db.update('plan', params.id, patch, 'Plan');
      await ctx.audit('plan.updated', 'plan', params.id, { code: before.code, changes });
      return planRow(ctx.db, params.id);
    },
  });

  adminRoute(app, {
    method: 'DELETE',
    url: '/plans/:id',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const plan = await ctx.db.one('SELECT id, code, is_active FROM plan WHERE id = $1 FOR UPDATE', [params.id], 'Plan');
      const inUse = await ctx.db.maybeOne('SELECT 1 FROM agency_subscription WHERE plan_id = $1 LIMIT 1', [params.id]);
      if (inUse) {
        if (plan.is_active) {
          await ctx.db.exec('UPDATE plan SET is_active = false WHERE id = $1', [params.id]);
          await ctx.audit('plan.deactivated', 'plan', params.id, { code: plan.code, reason: 'in_use' });
        }
        return { ok: true, outcome: 'deactivated' };
      }
      await ctx.db.remove('plan', params.id, 'Plan');
      await ctx.audit('plan.deleted', 'plan', params.id, { code: plan.code });
      return { ok: true, outcome: 'deleted' };
    },
  });
}
