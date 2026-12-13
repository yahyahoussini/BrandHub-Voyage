// Suppliers: airlines, hotels, the Saudi Umrah company, ground agents, visa services, insurers, guides…
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUPPLIER_KINDS } from '@voyage/shared';
import { ruleViolation } from '../../core/errors';
import { route, zCurrency, zIdParams, zListQuery, zOptText, zQueryBool } from '../../core/http';
import { changedKeys, deleteOrArchive, Filters, zName, zOptCountry, zOptEmail, zOptPhone } from './shared';

const zOptIata = z
  .string()
  .trim()
  .regex(/^([A-Za-z0-9]{2,8})?$/, 'Expected an IATA code')
  .nullish()
  .transform((v) => (v ? v.toUpperCase() : v === '' ? null : v));

const supplierBody = z.strictObject({
  kind: z.enum(SUPPLIER_KINDS),
  name: zName,
  legal_name: zOptText,
  country: zOptCountry,
  city: zOptText,
  contact_name: zOptText,
  phone: zOptPhone,
  email: zOptEmail,
  iata_code: zOptIata,
  licence_no: zOptText,
  default_currency: zCurrency.optional(),
  payment_terms: zOptText,
  bank_details: zOptText,
  notes: zOptText,
});

const listQuery = zListQuery.extend({
  kind: z.enum(SUPPLIER_KINDS).optional(),
  active: zQueryBool.optional(),
});

export function registerSupplierRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/suppliers', permission: 'catalogue.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const f = new Filters();
      f.search(query.q, ['s.name', 's.legal_name', 's.city', 's.contact_name', 's.iata_code']);
      if (query.kind) f.add(query.kind, (p) => `s.kind = ${p}`);
      if (query.active !== undefined) f.add(query.active, (p) => `s.is_active = ${p}`);
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM supplier s ${f.where}`, f.params);
      const items = await ctx.db.query(`SELECT s.* FROM supplier s ${f.where} ORDER BY lower(s.name), s.id ${f.page(query.limit, query.offset)}`, f.params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/suppliers/:id', permission: 'catalogue.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const supplier = await ctx.db.get('supplier', params.id, 'Supplier');
      const contracts = await ctx.db.query('SELECT * FROM supplier_contract WHERE supplier_id = $1 ORDER BY starts_on DESC NULLS LAST, created_at DESC', [params.id]);
      return { ...supplier, contracts };
    },
  });

  route(app, {
    method: 'POST', url: '/suppliers', permission: 'catalogue.write', body: supplierBody,
    handler: async (ctx, { body }) => {
      const row = await ctx.db.insert('supplier', { ...body, default_currency: body.default_currency ?? ctx.agency.default_currency });
      await ctx.audit('supplier.created', 'supplier', row.id, row.name, { kind: row.kind });
      return row;
    },
  });

  route(app, {
    method: 'PATCH', url: '/suppliers/:id', permission: 'catalogue.write', params: zIdParams, body: supplierBody.partial(),
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.get('supplier', params.id, 'Supplier');
      if (body.kind && body.kind !== before.kind && before.kind === 'saudi_umrah_company') {
        // Its Nusuk contracts and the departures filed under it only make sense for a Saudi Umrah company.
        const used = await ctx.db.maybeOne(
          `SELECT 1 FROM supplier_contract WHERE supplier_id = $1 AND kind = 'nusuk_agent'
           UNION ALL SELECT 1 FROM departure WHERE saudi_company_id = $1 LIMIT 1`,
          [params.id],
        );
        if (used) throw ruleViolation('kind_in_use', 'This Saudi Umrah company has Nusuk contracts or departures: its kind cannot change.');
      }
      const changed = changedKeys(before, body);
      if (changed.length === 0) return before;
      const row = await ctx.db.update('supplier', params.id, body, 'Supplier');
      await ctx.audit('supplier.updated', 'supplier', row.id, row.name, { changed });
      return row;
    },
  });

  for (const [verb, isActive] of [['archive', false], ['restore', true]] as const) {
    route(app, {
      method: 'POST', url: `/suppliers/:id/${verb}`, permission: 'catalogue.write', params: zIdParams,
      handler: async (ctx, { params }) => {
        const before = await ctx.db.get('supplier', params.id, 'Supplier');
        if (before.is_active === isActive) return before;
        const row = await ctx.db.update('supplier', params.id, { is_active: isActive }, 'Supplier');
        await ctx.audit(isActive ? 'supplier.restored' : 'supplier.archived', 'supplier', row.id, row.name);
        return row;
      },
    });
  }

  route(app, {
    method: 'DELETE', url: '/suppliers/:id', permission: 'catalogue.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { row, deleted } = await deleteOrArchive(ctx, 'supplier', params.id, 'Supplier', ['SELECT 1 FROM supplier_review WHERE supplier_id = $1 LIMIT 1']);
      await ctx.audit(deleted ? 'supplier.deleted' : 'supplier.archived', 'supplier', row.id, row.name, deleted ? {} : { reason: 'still referenced' });
      return { ok: true, deleted, archived: !deleted };
    },
  });
}
