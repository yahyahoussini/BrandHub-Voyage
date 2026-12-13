// The agency's price list of single services: a visa, a transfer, an insurance, a ticketing fee…
// Bookings and departure extras copy the default price, cost and VAT regime from here; later changes never reach them.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SERVICE_KINDS, VAT_REGIMES } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { AppError, ruleViolation } from '../../core/errors';
import { type Ctx, route, zCurrency, zId, zIdParams, zListQuery, zMoney, zQueryBool } from '../../core/http';
import { changedKeys, deleteOrArchive, Filters, sent, usableSupplier, zName } from './shared';

const zOptCode = z
  .string()
  .trim()
  .regex(/^([A-Za-z0-9][A-Za-z0-9._/-]{0,39})?$/, 'A code is letters, digits, dot, dash, underscore or slash (40 at most)')
  .nullish()
  .transform((v) => (v ? v.toUpperCase() : v === '' ? null : v));

const serviceBody = z.strictObject({
  kind: z.enum(SERVICE_KINDS),
  code: zOptCode,
  name: zName,
  default_price_minor: zMoney.nullish(),
  default_cost_minor: zMoney.nullish(),
  currency: zCurrency.optional(),
  vat_regime: z.enum(VAT_REGIMES).optional(),
  vat_rate_bp: z.number().int().min(0).max(10_000).optional(),
  supplier_id: zId.nullish(),
});

const listQuery = zListQuery.extend({
  kind: z.enum(SERVICE_KINDS).optional(),
  supplier_id: zId.optional(),
  active: zQueryBool.optional(),
});

const SELECT_SERVICE = 'SELECT sc.*, s.name AS supplier_name FROM service_catalog sc LEFT JOIN supplier s ON s.id = sc.supplier_id';
const NO_VAT_REGIMES = ['exempt', 'out_of_scope'];

/**
 * VAT rate that goes with the regime. Exempt and out-of-scope services carry no rate; the others default to the agency's rate.
 * `sentRate` is what this request asked for, `currentRate` what is stored (PATCH).
 */
function vatRate(ctx: Ctx, regime: string, sentRate: number | undefined, currentRate: number | undefined): number {
  if (NO_VAT_REGIMES.includes(regime)) {
    if (sentRate) throw ruleViolation('vat_rate_not_allowed', `A service under the ${regime} regime carries no VAT rate.`);
    return 0;
  }
  return sentRate ?? currentRate ?? ctx.settings.margin_vat_rate_bp;
}

/** Two services with the same code would make the price list ambiguous; the schema leaves this to the application. */
async function assertCodeFree(db: Db, code: string | null | undefined, exceptId: string | null): Promise<void> {
  if (!code) return;
  // No unique index backs this check, so two requests saving the same code at once must wait for each other.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`service_catalog.code:${db.agencyId}:${code}`]);
  const taken = await db.maybeOne('SELECT 1 FROM service_catalog WHERE upper(code) = $1 AND id IS DISTINCT FROM $2 LIMIT 1', [code, exceptId]);
  if (taken) throw new AppError(409, 'duplicate', `Another service already uses the code ${code}.`, { field: 'code' });
}

export function registerServiceRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/services', permission: 'catalogue.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const f = new Filters();
      f.search(query.q, ['sc.name', 'sc.code']);
      if (query.kind) f.add(query.kind, (p) => `sc.kind = ${p}`);
      if (query.supplier_id) f.add(query.supplier_id, (p) => `sc.supplier_id = ${p}`);
      if (query.active !== undefined) f.add(query.active, (p) => `sc.is_active = ${p}`);
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM service_catalog sc ${f.where}`, f.params);
      const items = await ctx.db.query(`${SELECT_SERVICE} ${f.where} ORDER BY sc.kind, lower(sc.name), sc.id ${f.page(query.limit, query.offset)}`, f.params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/services/:id', permission: 'catalogue.read', params: zIdParams,
    handler: async (ctx, { params }) => ctx.db.one(`${SELECT_SERVICE} WHERE sc.id = $1`, [params.id], 'Service'),
  });

  route(app, {
    method: 'POST', url: '/services', permission: 'catalogue.write', body: serviceBody,
    handler: async (ctx, { body }) => {
      if (body.supplier_id) await usableSupplier(ctx.db, body.supplier_id);
      await assertCodeFree(ctx.db, body.code, null);
      const regime = body.vat_regime ?? 'margin';
      const row = await ctx.db.insert('service_catalog', {
        ...body,
        currency: body.currency ?? ctx.agency.default_currency,
        vat_regime: regime,
        vat_rate_bp: vatRate(ctx, regime, body.vat_rate_bp, undefined),
      });
      await ctx.audit('service.created', 'service_catalog', row.id, row.name, { kind: row.kind, code: row.code });
      return ctx.db.one(`${SELECT_SERVICE} WHERE sc.id = $1`, [row.id], 'Service');
    },
  });

  route(app, {
    method: 'PATCH', url: '/services/:id', permission: 'catalogue.write', params: zIdParams, body: serviceBody.partial(),
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.get('service_catalog', params.id, 'Service');
      const patch: Row = sent(body);
      if (patch.vat_regime !== undefined || patch.vat_rate_bp !== undefined) {
        patch.vat_rate_bp = vatRate(ctx, patch.vat_regime ?? before.vat_regime, body.vat_rate_bp, NO_VAT_REGIMES.includes(before.vat_regime) ? undefined : before.vat_rate_bp);
      }
      const changed = changedKeys(before, patch);
      if (changed.length > 0) {
        if (patch.supplier_id && patch.supplier_id !== before.supplier_id) await usableSupplier(ctx.db, patch.supplier_id);
        if (changed.includes('code')) await assertCodeFree(ctx.db, patch.code, params.id);
        const row = await ctx.db.update('service_catalog', params.id, patch, 'Service');
        await ctx.audit('service.updated', 'service_catalog', row.id, row.name, { changed });
      }
      return ctx.db.one(`${SELECT_SERVICE} WHERE sc.id = $1`, [params.id], 'Service');
    },
  });

  for (const [verb, isActive] of [['archive', false], ['restore', true]] as const) {
    route(app, {
      method: 'POST', url: `/services/:id/${verb}`, permission: 'catalogue.write', params: zIdParams,
      handler: async (ctx, { params }) => {
        const before = await ctx.db.get('service_catalog', params.id, 'Service');
        if (before.is_active !== isActive) {
          await ctx.db.update('service_catalog', params.id, { is_active: isActive }, 'Service');
          await ctx.audit(isActive ? 'service.restored' : 'service.archived', 'service_catalog', before.id, before.name);
        }
        return ctx.db.one(`${SELECT_SERVICE} WHERE sc.id = $1`, [params.id], 'Service');
      },
    });
  }

  route(app, {
    method: 'DELETE', url: '/services/:id', permission: 'catalogue.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { row, deleted } = await deleteOrArchive(ctx, 'service_catalog', params.id, 'Service');
      await ctx.audit(deleted ? 'service.deleted' : 'service.archived', 'service_catalog', row.id, row.name, deleted ? {} : { reason: 'still referenced' });
      return { ok: true, deleted, archived: !deleted };
    },
  });
}
