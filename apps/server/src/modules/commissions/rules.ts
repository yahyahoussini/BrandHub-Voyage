// Commission rules: who earns what on which sales. Payable rules are for a partner, for a user who sells, or for
// any partner sale (nobody named); receivable rules are for a supplier who pays the agency a commission.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BOOKING_KINDS, BOOKING_LINE_KINDS, COMMISSION_BASES } from '@voyage/shared';
import type { Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { type Ctx, route, zDate, zId, zIdParams, zListQuery, zMoney, zQueryBool } from '../../core/http';
import { likePattern, mustExist } from './shared';

/** Kinds of line a rule may be limited to: everything a customer buys. Penalties and discounts earn nothing by themselves. */
export const RULE_LINE_KINDS = BOOKING_LINE_KINDS.filter((kind) => kind !== 'penalty' && kind !== 'discount');

const zName = z.string().trim().min(1).max(200);
const zRateBp = z.number().int().min(0).max(10_000);
const zPriority = z.number().int().min(-1000).max(1000);

const fields = {
  name: zName,
  direction: z.enum(['payable', 'receivable']),
  partner_id: zId.nullable(),
  user_id: zId.nullable(),
  supplier_id: zId.nullable(),
  booking_kind: z.enum(BOOKING_KINDS).nullable(),
  departure_id: zId.nullable(),
  line_kind: z.enum(RULE_LINE_KINDS as [string, ...string[]]).nullable(),
  basis: z.enum(COMMISSION_BASES),
  rate_bp: zRateBp.nullable(),
  fixed_minor: zMoney.nullable(),
  priority: zPriority,
  valid_from: zDate.nullable(),
  valid_to: zDate.nullable(),
  is_active: z.boolean(),
};

const createBody = z.strictObject({
  name: fields.name,
  direction: fields.direction.default('payable'),
  partner_id: fields.partner_id.optional(),
  user_id: fields.user_id.optional(),
  supplier_id: fields.supplier_id.optional(),
  booking_kind: fields.booking_kind.optional(),
  departure_id: fields.departure_id.optional(),
  line_kind: fields.line_kind.optional(),
  basis: fields.basis,
  rate_bp: fields.rate_bp.optional(),
  fixed_minor: fields.fixed_minor.optional(),
  priority: fields.priority.default(0),
  valid_from: fields.valid_from.optional(),
  valid_to: fields.valid_to.optional(),
  is_active: fields.is_active.default(true),
});

const patchBody = z.strictObject({
  name: fields.name.optional(),
  direction: fields.direction.optional(),
  partner_id: fields.partner_id.optional(),
  user_id: fields.user_id.optional(),
  supplier_id: fields.supplier_id.optional(),
  booking_kind: fields.booking_kind.optional(),
  departure_id: fields.departure_id.optional(),
  line_kind: fields.line_kind.optional(),
  basis: fields.basis.optional(),
  rate_bp: fields.rate_bp.optional(),
  fixed_minor: fields.fixed_minor.optional(),
  priority: fields.priority.optional(),
  valid_from: fields.valid_from.optional(),
  valid_to: fields.valid_to.optional(),
  is_active: fields.is_active.optional(),
});

const RULE_SELECT = `SELECT r.*, p.name AS partner_name, u.full_name AS user_name, s.name AS supplier_name, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar
  FROM commission_rule r
  LEFT JOIN partner p ON p.id = r.partner_id
  LEFT JOIN app_user u ON u.id = r.user_id
  LEFT JOIN supplier s ON s.id = r.supplier_id
  LEFT JOIN departure d ON d.id = r.departure_id`;

async function ruleView(ctx: Ctx, id: string): Promise<Row> {
  return ctx.db.one(`${RULE_SELECT} WHERE r.id = $1`, [id], 'Commission rule');
}

/**
 * The rule as it will be stored, checked as a whole: who it is for fits its direction, its basis has its value
 * (and only that one), its dates are in order and its scope does not contradict itself.
 */
async function checked(ctx: Ctx, rule: Row): Promise<Row> {
  if (rule.direction === 'payable') {
    if (rule.supplier_id) throw ruleViolation('rule_earner', 'A commission the agency pays goes to a partner or a user, not to a supplier');
    if (rule.partner_id && rule.user_id) throw ruleViolation('rule_earner', 'A rule is for a partner or for a user, not both');
  } else {
    if (!rule.supplier_id) throw ruleViolation('rule_earner', 'A commission the agency receives needs the supplier who pays it');
    if (rule.partner_id || rule.user_id) throw ruleViolation('rule_earner', 'A commission the agency receives comes from a supplier only');
  }
  await mustExist(ctx.db, 'partner', rule.partner_id, 'Partner');
  await mustExist(ctx.db, 'app_user', rule.user_id, 'User');
  await mustExist(ctx.db, 'supplier', rule.supplier_id, 'Supplier');

  const percent = String(rule.basis).startsWith('percent');
  if (percent && (rule.rate_bp === null || rule.rate_bp === undefined)) {
    throw ruleViolation('rule_basis', 'A percentage rule needs its rate', { basis: rule.basis, missing: 'rate_bp' });
  }
  if (!percent && (rule.fixed_minor === null || rule.fixed_minor === undefined)) {
    throw ruleViolation('rule_basis', 'A fixed rule needs its amount', { basis: rule.basis, missing: 'fixed_minor' });
  }
  if (rule.valid_from && rule.valid_to && rule.valid_from > rule.valid_to) {
    throw ruleViolation('rule_validity', 'The rule ends before it starts', { valid_from: rule.valid_from, valid_to: rule.valid_to });
  }
  if (rule.departure_id) {
    const departure = await ctx.db.get('departure', rule.departure_id, 'Departure');
    if (rule.booking_kind && rule.booking_kind !== departure.kind) {
      throw ruleViolation('rule_scope', `This departure sells ${departure.kind} files, not ${rule.booking_kind}`, { departure_kind: departure.kind, booking_kind: rule.booking_kind });
    }
  }
  return { ...rule, rate_bp: percent ? rule.rate_bp : null, fixed_minor: percent ? null : rule.fixed_minor };
}

const STORED = ['name', 'direction', 'partner_id', 'user_id', 'supplier_id', 'booking_kind', 'departure_id', 'line_kind', 'basis', 'rate_bp', 'fixed_minor', 'priority', 'valid_from', 'valid_to', 'is_active'] as const;

function stored(rule: Row): Row {
  const out: Row = {};
  for (const key of STORED) out[key] = rule[key] ?? null;
  return out;
}

export function registerRuleRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/commission-rules', permission: ['commissions.read', 'commissions.manage'],
    query: zListQuery.extend({
      direction: fields.direction.optional(),
      partner_id: zId.optional(),
      user_id: zId.optional(),
      supplier_id: zId.optional(),
      booking_kind: z.enum(BOOKING_KINDS).optional(),
      departure_id: zId.optional(),
      active: zQueryBool.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      const eq = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      eq('r.direction', query.direction);
      eq('r.partner_id', query.partner_id);
      eq('r.user_id', query.user_id);
      eq('r.supplier_id', query.supplier_id);
      eq('r.booking_kind', query.booking_kind);
      eq('r.departure_id', query.departure_id);
      eq('r.is_active', query.active);
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND lower(r.name) LIKE $${params.length}`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM commission_rule r ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `${RULE_SELECT} ${where} ORDER BY r.is_active DESC, r.priority DESC, r.name, r.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/commission-rules/:id', permission: ['commissions.read', 'commissions.manage'], params: zIdParams,
    handler: async (ctx, { params }) => ruleView(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/commission-rules', permission: 'commissions.manage', body: createBody,
    handler: async (ctx, { body }) => {
      const rule = await ctx.db.insert('commission_rule', stored(await checked(ctx, { ...body })));
      await ctx.audit('commission_rule.created', 'commission_rule', rule.id, `Règle de commission « ${rule.name} »`, stored(rule));
      return ruleView(ctx, rule.id);
    },
  });

  route(app, {
    method: 'PATCH', url: '/commission-rules/:id', permission: 'commissions.manage', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.one('SELECT * FROM commission_rule WHERE id = $1 FOR UPDATE', [params.id], 'Commission rule');
      const after = stored(await checked(ctx, { ...before, ...body }));
      const changes: Row = {};
      for (const key of STORED) if (after[key] !== (before[key] ?? null)) changes[key] = after[key];
      if (Object.keys(changes).length > 0) {
        await ctx.db.update('commission_rule', before.id, changes, 'Commission rule');
        await ctx.audit('commission_rule.updated', 'commission_rule', before.id, `Règle de commission « ${after.name} » modifiée`, { changes });
      }
      return ruleView(ctx, before.id);
    },
  });

  route(app, {
    method: 'DELETE', url: '/commission-rules/:id', permission: 'commissions.manage', params: zIdParams,
    handler: async (ctx, { params }) => {
      const rule = await ctx.db.one('SELECT * FROM commission_rule WHERE id = $1 FOR UPDATE', [params.id], 'Commission rule');
      // A rule that already produced commissions stays as their explanation: it is switched off instead of removed.
      const used = await ctx.db.scalar<number>('SELECT count(*)::int FROM commission_entry WHERE rule_id = $1', [rule.id]);
      if (used) {
        if (rule.is_active) {
          await ctx.db.update('commission_rule', rule.id, { is_active: false }, 'Commission rule');
          await ctx.audit('commission_rule.deactivated', 'commission_rule', rule.id, `Règle de commission « ${rule.name} » désactivée`, { entries: used });
        }
        return { ok: true, deleted: false, deactivated: true };
      }
      await ctx.db.remove('commission_rule', rule.id, 'Commission rule');
      await ctx.audit('commission_rule.deleted', 'commission_rule', rule.id, `Règle de commission « ${rule.name} » supprimée`, stored(rule));
      return { ok: true, deleted: true, deactivated: false };
    },
  });
}
