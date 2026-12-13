// Subscription periods. One row per period an agency is on a plan; an agency has at most one open period at
// any date. Nothing here suspends an agency: a period past its end date only reads `expired`, a person decides the rest.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { zCurrency, zDate, zId, zIdParams, zListQuery, zMoney, zOptText } from '../../core/http';
import { OPEN_STATUSES, SUBSCRIPTION_SELECT, adminRoute, agencyJournal, effectiveStatus, isOpen, likeEscape, platformToday } from './shared';

const STORED_STATUSES = ['trial', 'active', 'past_due', 'cancelled', 'expired'] as const;
// `expired` is never written by hand: a period reads expired once its end date has passed.
const WRITABLE_STATUSES = ['trial', 'active', 'past_due', 'cancelled'] as const;

const createBody = z.strictObject({
  plan_id: zId,
  starts_on: zDate,
  ends_on: zDate.nullish(),
  price_minor: zMoney.optional(),
  currency: zCurrency.optional(),
  status: z.enum(['trial', 'active']).default('active'),
  notes: zOptText,
});

const patchBody = z.strictObject({
  starts_on: zDate.optional(),
  ends_on: zDate.nullish(),
  price_minor: zMoney.optional(),
  currency: zCurrency.optional(),
  status: z.enum(WRITABLE_STATUSES).optional(),
  notes: zOptText,
});

async function subscriptionRow(db: Db, id: string): Promise<Row> {
  return db.one(`${SUBSCRIPTION_SELECT} WHERE s.id = $1`, [id], 'Subscription');
}

function assertPeriod(startsOn: string, endsOn: string | null): void {
  // 'YYYY-MM-DD' strings compare like dates.
  if (endsOn !== null && endsOn < startsOn) throw ruleViolation('bad_period', 'The end date is before the start date', { starts_on: startsOn, ends_on: endsOn });
}

const isOpenStatus = (status: string): boolean => (OPEN_STATUSES as readonly string[]).includes(status);

export function registerSubscriptionRoutes(app: FastifyInstance): void {
  adminRoute(app, {
    method: 'GET',
    url: '/subscriptions',
    query: zListQuery.extend({
      status: z.enum(STORED_STATUSES).optional(),
      ending_before: zDate.optional(),
      agency_id: zId.optional(),
      plan_id: zId.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        const n = `$${params.length}`;
        where += ` AND (a.slug LIKE ${n} OR lower(a.trade_name) LIKE ${n} OR lower(a.legal_name) LIKE ${n} OR p.code LIKE ${n} OR lower(p.name) LIKE ${n})`;
      }
      if (query.status) {
        // The status as shown: `expired` includes periods whose end date has passed, `active` leaves them out.
        params.push(query.status);
        where += ` AND ${effectiveStatus('s')} = $${params.length}`;
      }
      if (query.ending_before) {
        params.push(query.ending_before);
        where += ` AND s.ends_on < $${params.length}::date`;
      }
      if (query.agency_id) {
        params.push(query.agency_id);
        where += ` AND s.agency_id = $${params.length}`;
      }
      if (query.plan_id) {
        params.push(query.plan_id);
        where += ` AND s.plan_id = $${params.length}`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM agency_subscription s JOIN plan p ON p.id = s.plan_id JOIN agency a ON a.id = s.agency_id ${where}`, params);
      // Looking for what ends soon: soonest first. Otherwise the most recent periods first.
      const order = query.ending_before ? 's.ends_on ASC, s.starts_on DESC, s.id' : 's.starts_on DESC, s.created_at DESC, s.id';
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${SUBSCRIPTION_SELECT} ${where} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total: total ?? 0 };
    },
  });

  adminRoute(app, {
    method: 'GET',
    url: '/subscriptions/:id',
    params: zIdParams,
    handler: async (ctx, { params }) => subscriptionRow(ctx.db, params.id),
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies/:id/subscriptions',
    params: zIdParams,
    body: createBody,
    handler: async (ctx, { params, body }) => {
      // The agency row is the lock: two periods for one agency are never written at the same moment.
      const agency = await ctx.db.one('SELECT id, status FROM agency WHERE id = $1 FOR NO KEY UPDATE', [params.id], 'Agency');
      if (agency.status === 'closed') throw ruleViolation('agency_closed', 'This agency account is closed: it can no longer be changed');
      const plan = await ctx.db.maybeOne('SELECT id, code, price_minor, currency, is_active FROM plan WHERE id = $1', [body.plan_id]);
      if (!plan) throw notFound('Plan');
      if (!plan.is_active) throw ruleViolation('plan_inactive', 'This plan is no longer offered');
      const endsOn = body.ends_on ?? null;
      assertPeriod(body.starts_on, endsOn);

      // The open periods this one meets. One that is already running ends the day before. One that starts the same
      // day never ran: it is replaced. One that starts later, inside the new period, is the administrator's to sort out first.
      const inTheWay = await ctx.db.maybeOne(
        `SELECT s.id, s.starts_on, s.ends_on FROM agency_subscription s
         WHERE s.agency_id = $1 AND ${isOpen('s')} AND s.starts_on > $2::date AND ($3::date IS NULL OR s.starts_on <= $3::date)
         ORDER BY s.starts_on LIMIT 1`,
        [params.id, body.starts_on, endsOn],
      );
      if (inTheWay) {
        throw ruleViolation('period_overlap', 'Another open period of this agency starts during this one. Change or cancel it first.', {
          subscription_id: inTheWay.id,
          starts_on: inTheWay.starts_on,
          ends_on: inTheWay.ends_on,
        });
      }
      const closed = await ctx.db.query(
        `UPDATE agency_subscription s SET ends_on = $2::date - 1
         WHERE s.agency_id = $1 AND ${isOpen('s')} AND s.starts_on < $2::date AND (s.ends_on IS NULL OR s.ends_on >= $2::date)
         RETURNING s.id`,
        [params.id, body.starts_on],
      );
      const replaced = await ctx.db.query(
        `UPDATE agency_subscription s SET status = 'cancelled'
         WHERE s.agency_id = $1 AND ${isOpen('s')} AND s.starts_on = $2::date
         RETURNING s.id`,
        [params.id, body.starts_on],
      );

      const row = await ctx.db.insert('agency_subscription', {
        agency_id: params.id,
        plan_id: plan.id,
        status: body.status,
        starts_on: body.starts_on,
        ends_on: endsOn,
        price_minor: body.price_minor ?? plan.price_minor,
        currency: body.currency ?? plan.currency,
        notes: body.notes ?? null,
      });
      const closedIds = closed.map((r) => r.id as string);
      const replacedIds = replaced.map((r) => r.id as string);
      await ctx.audit('subscription.created', 'agency_subscription', row.id, {
        agency_id: params.id,
        plan_code: plan.code,
        status: row.status,
        starts_on: row.starts_on,
        ends_on: row.ends_on,
        price_minor: row.price_minor,
        currency: row.currency,
        closed_subscription_ids: closedIds,
        replaced_subscription_ids: replacedIds,
      });

      // Recording a paid period that has started is the decision that ends a trial. One that starts later leaves the
      // account on trial: POST /agencies/:id/activate ends it when the time comes.
      let agencyActivated = false;
      if (agency.status === 'trial' && body.status === 'active' && body.starts_on <= (await platformToday(ctx.db))) {
        await ctx.db.exec(`UPDATE agency SET status = 'active' WHERE id = $1`, [params.id]);
        await ctx.audit('agency.activated', 'agency', params.id, { previous_status: 'trial', subscription_id: row.id });
        await agencyJournal(ctx.db, params.id, 'platform.account_activated', 'Trial ended: account made active by BrandHub');
        agencyActivated = true;
      }
      return { ...(await subscriptionRow(ctx.db, row.id)), closed_subscription_ids: closedIds, replaced_subscription_ids: replacedIds, agency_activated: agencyActivated };
    },
  });

  adminRoute(app, {
    method: 'PATCH',
    url: '/subscriptions/:id',
    params: zIdParams,
    body: patchBody,
    handler: async (ctx, { params, body }) => {
      const found = await ctx.db.one('SELECT agency_id FROM agency_subscription WHERE id = $1', [params.id], 'Subscription');
      const agency = await ctx.db.one('SELECT id, status FROM agency WHERE id = $1 FOR NO KEY UPDATE', [found.agency_id], 'Agency');
      if (agency.status === 'closed') throw ruleViolation('agency_closed', 'This agency account is closed: it can no longer be changed');
      const before = await ctx.db.one('SELECT * FROM agency_subscription WHERE id = $1 FOR UPDATE', [params.id], 'Subscription');

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const patch: Row = {};
      for (const [key, value] of Object.entries(body)) {
        if (value === undefined || before[key] === value) continue;
        patch[key] = value;
        changes[key] = { from: before[key], to: value };
      }
      if (Object.keys(patch).length === 0) return subscriptionRow(ctx.db, params.id);

      const after = { ...before, ...patch };
      assertPeriod(after.starts_on, after.ends_on ?? null);
      if (isOpenStatus(after.status)) {
        const other = await ctx.db.maybeOne(
          `SELECT s.id, s.starts_on, s.ends_on FROM agency_subscription s
           WHERE s.agency_id = $1 AND s.id <> $2 AND ${isOpen('s')}
             AND s.starts_on <= coalesce($4::date, 'infinity'::date) AND coalesce(s.ends_on, 'infinity'::date) >= $3::date
           ORDER BY s.starts_on LIMIT 1`,
          [before.agency_id, params.id, after.starts_on, after.ends_on ?? null],
        );
        if (other) {
          throw ruleViolation('period_overlap', 'These dates overlap another open period of this agency', {
            subscription_id: other.id,
            starts_on: other.starts_on,
            ends_on: other.ends_on,
          });
        }
      }
      await ctx.db.update('agency_subscription', params.id, patch, 'Subscription');
      await ctx.audit('subscription.updated', 'agency_subscription', params.id, { agency_id: before.agency_id, changes });
      return subscriptionRow(ctx.db, params.id);
    },
  });
}
