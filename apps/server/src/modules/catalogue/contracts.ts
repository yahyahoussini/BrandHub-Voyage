// Contracts with suppliers. The one that matters most is `nusuk_agent`: the season contract with a Saudi Umrah
// company, without which the agency cannot request Umrah visas.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUPPLIER_CONTRACT_KINDS } from '@voyage/shared';
import type { Row } from '../../core/db';
import { AppError, ruleViolation } from '../../core/errors';
import { route, zCurrency, zId, zIdParams, zListQuery, zLongText, zMoney, zOptText } from '../../core/http';
import { changedKeys, Filters, mustExist, sent, usableSupplier, zDay } from './shared';

const CONTRACT_STATUSES = ['draft', 'active', 'expired', 'terminated'] as const;
type ContractStatus = (typeof CONTRACT_STATUSES)[number];

// An expired contract may be extended (dates changed, active again); a terminated one is final.
const NEXT_STATUS: Record<ContractStatus, ContractStatus[]> = {
  draft: ['active', 'terminated'],
  active: ['expired', 'terminated'],
  expired: ['active'],
  terminated: [],
};

const contractFields = {
  kind: z.enum(SUPPLIER_CONTRACT_KINDS),
  reference: zOptText,
  season_label: zOptText,
  starts_on: zDay.nullish(),
  ends_on: zDay.nullish(),
  currency: zCurrency.optional(),
  total_minor: zMoney.nullish(),
  deposit_minor: zMoney.nullish(),
  release_date: zDay.nullish(),
  status: z.enum(CONTRACT_STATUSES).optional(),
  terms: zLongText.nullish().transform((v) => (v === '' ? null : v)),
  attachment_id: zId.nullish(),
  notes: zOptText,
};
const createBody = z.strictObject({ supplier_id: zId, ...contractFields });
const patchBody = z.strictObject(contractFields).partial();

const listQuery = zListQuery.extend({
  supplier_id: zId.optional(),
  kind: z.enum(SUPPLIER_CONTRACT_KINDS).optional(),
  status: z.enum(CONTRACT_STATUSES).optional(),
  valid_on: zDay.optional(),
});

// is_valid_today: active and today inside its dates, by the agency's own calendar.
const SELECT_CONTRACT = `
  SELECT c.*, s.name AS supplier_name, s.kind AS supplier_kind,
         (c.status = 'active'
          AND (c.starts_on IS NULL OR c.starts_on <= (now() AT TIME ZONE a.timezone)::date)
          AND (c.ends_on IS NULL OR c.ends_on >= (now() AT TIME ZONE a.timezone)::date)) AS is_valid_today
  FROM supplier_contract c
  JOIN supplier s ON s.id = c.supplier_id
  JOIN agency a ON a.id = c.agency_id`;

/** The rules a contract must satisfy as a whole, whatever was sent in this request. */
function checkContract(contract: Row, supplier: Row): void {
  if (contract.starts_on && contract.ends_on && contract.ends_on < contract.starts_on) {
    throw ruleViolation('bad_dates', 'The contract ends before it starts.');
  }
  if (contract.total_minor != null && contract.deposit_minor != null && contract.deposit_minor > contract.total_minor) {
    throw ruleViolation('deposit_over_total', 'The deposit is larger than the contract total.');
  }
  if (contract.kind === 'nusuk_agent') {
    if (supplier.kind !== 'saudi_umrah_company') {
      throw ruleViolation('nusuk_needs_saudi_company', 'A Nusuk contract is signed with a Saudi Umrah company. Choose a supplier of that kind.');
    }
    // Validity on the travel dates is what lets a departure request visas: an active Nusuk contract without dates would be valid forever.
    if (contract.status === 'active' && (!contract.starts_on || !contract.ends_on)) {
      throw ruleViolation('nusuk_needs_dates', 'An active Nusuk contract needs its start and end dates.');
    }
  }
}

export function registerContractRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/supplier-contracts', permission: 'catalogue.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const f = new Filters();
      f.search(query.q, ['c.reference', 'c.season_label', 's.name']);
      if (query.supplier_id) f.add(query.supplier_id, (p) => `c.supplier_id = ${p}`);
      if (query.kind) f.add(query.kind, (p) => `c.kind = ${p}`);
      if (query.status) f.add(query.status, (p) => `c.status = ${p}`);
      if (query.valid_on) {
        f.add(query.valid_on, (p) => `(c.status = 'active' AND (c.starts_on IS NULL OR c.starts_on <= ${p}::date) AND (c.ends_on IS NULL OR c.ends_on >= ${p}::date))`);
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM supplier_contract c JOIN supplier s ON s.id = c.supplier_id ${f.where}`, f.params);
      const items = await ctx.db.query(`${SELECT_CONTRACT} ${f.where} ORDER BY c.starts_on DESC NULLS LAST, c.created_at DESC, c.id ${f.page(query.limit, query.offset)}`, f.params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/supplier-contracts/:id', permission: 'catalogue.read', params: zIdParams,
    handler: async (ctx, { params }) => ctx.db.one(`${SELECT_CONTRACT} WHERE c.id = $1`, [params.id], 'Contract'),
  });

  route(app, {
    method: 'POST', url: '/supplier-contracts', permission: 'catalogue.write', body: createBody,
    handler: async (ctx, { body }) => {
      const supplier = await usableSupplier(ctx.db, body.supplier_id);
      if (body.attachment_id) await mustExist(ctx.db, 'attachment', body.attachment_id, 'Attachment');
      const values = { ...body, status: body.status ?? 'draft', currency: body.currency ?? supplier.default_currency };
      checkContract(values, supplier);
      const row = await ctx.db.insert('supplier_contract', values);
      await ctx.audit('supplier_contract.created', 'supplier_contract', row.id, `${supplier.name} · ${row.kind}${row.reference ? ` · ${row.reference}` : ''}`, { supplier_id: supplier.id, status: row.status });
      return ctx.db.one(`${SELECT_CONTRACT} WHERE c.id = $1`, [row.id], 'Contract');
    },
  });

  route(app, {
    method: 'PATCH', url: '/supplier-contracts/:id', permission: 'catalogue.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.one('SELECT * FROM supplier_contract WHERE id = $1 FOR UPDATE', [params.id], 'Contract');
      const changed = changedKeys(before, body);
      if (changed.length > 0) {
        if (body.status && body.status !== before.status && !NEXT_STATUS[before.status as ContractStatus].includes(body.status)) {
          throw ruleViolation('bad_status', `A contract cannot go from ${before.status} to ${body.status}.`, { from: before.status, to: body.status });
        }
        if (body.kind && body.kind !== before.kind && before.kind === 'nusuk_agent') {
          const used = await ctx.db.maybeOne('SELECT 1 FROM departure WHERE nusuk_contract_id = $1 LIMIT 1', [params.id]);
          if (used) throw ruleViolation('contract_in_use', 'Departures request their visas under this Nusuk contract: its kind cannot change.');
        }
        if (body.attachment_id) await mustExist(ctx.db, 'attachment', body.attachment_id, 'Attachment');
        const supplier = await mustExist(ctx.db, 'supplier', before.supplier_id, 'Supplier');
        checkContract({ ...before, ...sent(body) }, supplier);
        const row = await ctx.db.update('supplier_contract', params.id, body, 'Contract');
        await ctx.audit('supplier_contract.updated', 'supplier_contract', row.id, `${supplier.name} · ${row.kind}${row.reference ? ` · ${row.reference}` : ''}`, {
          changed,
          ...(changed.includes('status') ? { from: before.status, to: row.status } : {}),
        });
      }
      return ctx.db.one(`${SELECT_CONTRACT} WHERE c.id = $1`, [params.id], 'Contract');
    },
  });

  route(app, {
    method: 'DELETE', url: '/supplier-contracts/:id', permission: 'catalogue.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const before = await ctx.db.get('supplier_contract', params.id, 'Contract');
      try {
        await ctx.db.remove('supplier_contract', params.id, 'Contract');
      } catch (err) {
        // A departure or a room allotment still points at it: the record of what was agreed must stay.
        if (err instanceof AppError && err.code === 'still_referenced') {
          throw ruleViolation('contract_in_use', 'This contract is used by a departure or a room allotment. Set its status to terminated instead of deleting it.');
        }
        throw err;
      }
      await ctx.audit('supplier_contract.deleted', 'supplier_contract', before.id, `${before.kind}${before.reference ? ` · ${before.reference}` : ''}`, { supplier_id: before.supplier_id });
      return { ok: true };
    },
  });
}
