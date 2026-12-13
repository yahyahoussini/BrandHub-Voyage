// Exchange rates: one rate per currency and day, "1 unit = rate MAD". The dirham itself is always 1.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, notFound, ruleViolation } from '../../core/errors';
import { route, zCurrency, zDate, zIdParams, zListQuery, zOptText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { latestRate, likePattern, zRate } from './shared';

const rateBody = z.strictObject({
  currency: zCurrency,
  rate_to_mad: zRate,
  valid_on: zDate.optional(),
  source: zOptText,
});

export function registerFxRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/fx-rates', permission: 'finance.read',
    query: zListQuery.extend({ currency: zCurrency.optional(), from: zDate.optional(), to: zDate.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) { params.push(likePattern(query.q)); where += ` AND (lower(currency) LIKE $${params.length} OR lower(coalesce(source, '')) LIKE $${params.length})`; }
      if (query.from && query.to && query.from > query.to) throw badRequest('"from" is after "to"');
      if (query.currency) { params.push(query.currency); where += ` AND currency = $${params.length}`; }
      if (query.from) { params.push(query.from); where += ` AND valid_on >= $${params.length}::date`; }
      if (query.to) { params.push(query.to); where += ` AND valid_on <= $${params.length}::date`; }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM fx_rate ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`SELECT * FROM fx_rate ${where} ORDER BY valid_on DESC, currency LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/fx-rates/latest', permission: 'finance.read',
    query: z.object({ currency: zCurrency, on: zDate.optional() }),
    handler: async (ctx, { query }) => {
      const on = query.on ?? await agencyToday(ctx.db, ctx.agencyId);
      const rate = await latestRate(ctx.db, query.currency, on);
      if (!rate) throw notFound('Exchange rate');
      return { ...rate, on };
    },
  });

  // Same currency and day again replaces the rate: a correction, not a second row.
  route(app, {
    method: 'POST', url: '/fx-rates', permission: 'finance.write', body: rateBody,
    handler: async (ctx, { body }) => {
      if (body.currency === 'MAD') throw ruleViolation('mad_rate_fixed', 'The dirham is always 1: it has no exchange rate');
      const validOn = body.valid_on ?? await agencyToday(ctx.db, ctx.agencyId);
      const row = await ctx.db.one(
        `INSERT INTO fx_rate (agency_id, currency, rate_to_mad, valid_on, source) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (agency_id, currency, valid_on) DO UPDATE SET rate_to_mad = EXCLUDED.rate_to_mad, source = EXCLUDED.source
         RETURNING *`,
        [ctx.agencyId, body.currency, body.rate_to_mad, validOn, body.source ?? null],
      );
      await ctx.audit('fx_rate.set', 'fx_rate', row.id, `1 ${row.currency} = ${row.rate_to_mad} MAD (${row.valid_on})`, { currency: row.currency, rate_to_mad: row.rate_to_mad, valid_on: row.valid_on });
      return row;
    },
  });

  // Harmless: every document keeps the rate it was booked at.
  route(app, {
    method: 'DELETE', url: '/fx-rates/:id', permission: 'finance.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const row = await ctx.db.get('fx_rate', params.id, 'Exchange rate');
      await ctx.db.remove('fx_rate', params.id, 'Exchange rate');
      await ctx.audit('fx_rate.deleted', 'fx_rate', params.id, `${row.currency} ${row.valid_on}`, { currency: row.currency, rate_to_mad: row.rate_to_mad, valid_on: row.valid_on });
      return { ok: true };
    },
  });
}
