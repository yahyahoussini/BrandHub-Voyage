// The departure itself: the list with head-count and seats left, create, read, change, delete.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEPARTURE_KINDS, DEPARTURE_STATUSES } from '@voyage/shared';
import type { Row } from '../../core/db';
import { AppError, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zCurrency, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { assertStillSellable, bedsHeld, departureDetail, SUMMARY_COLUMNS, SUMMARY_JOINS } from './read';
import { bookingCount, changedKeys, editableDeparture, loadDeparture, mustExist, pick, sent, zCode, zDay, zName, zOptCountry, zOptLongText } from './shared';

const zPolicyStep = z.strictObject({ days_before: z.number().int().min(0).max(730), percent: z.number().int().min(0).max(100) });

const departureFields = {
  kind: z.enum(DEPARTURE_KINDS),
  code: zCode,
  title: zName,
  title_ar: zOptText,
  branch_id: zId.nullish(),
  destination_country: zOptCountry,
  destination_label: zOptText,
  season_label: zOptText,
  departs_on: zDay,
  returns_on: zDay,
  capacity: z.number().int().min(0).max(10_000).nullish(),
  min_pax: z.number().int().min(0).max(10_000).nullish(),
  currency: zCurrency.optional(),
  deposit_percent: z.number().int().min(0).max(100).optional(),
  balance_due_days_before: z.number().int().min(0).max(365).optional(),
  cancellation_policy: z.array(zPolicyStep).max(12).optional(),
  saudi_company_id: zId.nullish(),
  nusuk_contract_id: zId.nullish(),
  visa_deadline: zDay.nullish(),
  documents_deadline: zDay.nullish(),
  description: zOptLongText,
  inclusions: zOptLongText,
  exclusions: zOptLongText,
  meeting_point: zOptText,
  notes: zOptText,
};
const createBody = z.strictObject(departureFields);
const patchBody = z.strictObject(departureFields).partial();

const zStatusList = z
  .string()
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(z.enum(DEPARTURE_STATUSES)).min(1));

const listQuery = zListQuery.extend({
  kind: z.enum(DEPARTURE_KINDS).optional(),
  status: zStatusList.optional(),
  from: zDay.optional(),
  to: zDay.optional(),
  branch_id: zId.optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});

/** The scale as the bookings module reads it: one step per number of days, furthest from the departure first. */
function normalisePolicy(steps: { days_before: number; percent: number }[]): { days_before: number; percent: number }[] {
  const days = new Set(steps.map((s) => s.days_before));
  if (days.size !== steps.length) throw ruleViolation('bad_cancellation_policy', 'Two steps of the cancellation scale have the same number of days.');
  return [...steps].sort((a, b) => b.days_before - a.days_before);
}

/**
 * The Saudi company and the Nusuk contract of an Umrah departure, kept consistent with each other:
 * choosing a contract chooses its company; changing the company drops a contract that is not its own.
 */
async function umrahLinks(ctx: Ctx, kind: string, body: Row, before: Row | null): Promise<Row> {
  const companySent = body.saudi_company_id !== undefined;
  const contractSent = body.nusuk_contract_id !== undefined;
  let companyId: string | null = companySent ? body.saudi_company_id : (before?.saudi_company_id ?? null);
  let contractId: string | null = contractSent ? body.nusuk_contract_id : (before?.nusuk_contract_id ?? null);
  if (kind !== 'umrah') {
    if ((companySent && companyId) || (contractSent && contractId)) {
      throw ruleViolation('umrah_only', 'Only an Umrah departure has a Saudi company and a Nusuk contract.');
    }
    return { saudi_company_id: null, nusuk_contract_id: null };
  }
  if (contractId) {
    const contract = await mustExist(ctx.db, 'supplier_contract', contractId, 'Nusuk contract');
    if (contract.kind !== 'nusuk_agent') throw ruleViolation('not_nusuk_contract', 'This contract is not a Nusuk contract.', { contract_kind: contract.kind });
    if (contractSent && !companySent) companyId = contract.supplier_id;
    else if (contract.supplier_id !== companyId) {
      if (contractSent) throw ruleViolation('contract_other_company', 'This Nusuk contract belongs to another Saudi company.', { supplier_id: contract.supplier_id });
      contractId = null;
    }
  }
  if (companyId && companyId !== (before?.saudi_company_id ?? null)) {
    const company = await mustExist(ctx.db, 'supplier', companyId, 'Saudi company');
    if (company.kind !== 'saudi_umrah_company') throw ruleViolation('not_saudi_company', `${company.name} is not a Saudi Umrah company.`, { supplier_kind: company.kind });
    if (!company.is_active) throw ruleViolation('supplier_archived', `${company.name} is archived. Restore it before linking it.`);
  }
  return { saudi_company_id: companyId, nusuk_contract_id: contractId };
}

/** The rules a departure must satisfy as a whole. `changed` is null on create. */
async function checkDeparture(ctx: Ctx, next: Row, before: Row | null, changed: string[] | null): Promise<void> {
  const touches = (key: string): boolean => changed === null || changed.includes(key);

  if (next.returns_on < next.departs_on) throw ruleViolation('bad_dates', 'The return date is before the departure date.');
  if (next.capacity != null && next.min_pax != null && next.min_pax > next.capacity) {
    throw ruleViolation('min_pax_over_capacity', 'The minimum number of travellers is larger than the capacity.');
  }
  for (const field of ['visa_deadline', 'documents_deadline']) {
    if (next[field] && next[field] > next.departs_on) {
      throw ruleViolation('deadline_after_departure', `${field === 'visa_deadline' ? 'The visa deadline' : 'The documents deadline'} is after the departure date.`, { field });
    }
  }
  if (touches('branch_id') && next.branch_id) {
    await mustExist(ctx.db, 'branch', next.branch_id, 'Branch');
    if (ctx.branchIds && !ctx.branchIds.includes(next.branch_id)) {
      throw ruleViolation('branch_not_allowed', 'You do not work in this branch: you cannot file a departure under it.');
    }
  }
  if (!before || !changed) return;

  if (changed.includes('kind') || changed.includes('currency')) {
    // Files copy the kind and are priced in the currency: both are fixed once anything was sold or quoted.
    const files = await bookingCount(ctx.db, before.id);
    if (files > 0) throw ruleViolation('has_bookings', 'This departure has booking files: its kind and its currency can no longer change.', { bookings: files });
  }
  if (changed.includes('capacity') && next.capacity != null) {
    const held = await bedsHeld(ctx.db, before.id);
    if (next.capacity < held) {
      throw ruleViolation('capacity_below_sold', `${held} places are already held by confirmed files and options: the capacity cannot go below that.`, { held, capacity: next.capacity });
    }
  }
  if (changed.includes('departs_on') || changed.includes('returns_on')) {
    const outside = await ctx.db.query('SELECT id, city, check_in, check_out FROM departure_stay WHERE departure_id = $1 AND (check_in < $2::date OR check_out > $3::date) ORDER BY check_in', [
      before.id,
      next.departs_on,
      next.returns_on,
    ]);
    if (outside.length > 0) {
      throw ruleViolation('stay_outside_trip', 'Some stays would fall outside the new travel dates. Move them first, or move the whole trip with /reschedule.', { stays: outside });
    }
  }
}

export function registerDepartureRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures', permission: 'departures.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'd.branch_id', params)}`;
      const add = (value: unknown, sql: (p: string) => string): void => {
        params.push(value);
        where += ` AND ${sql(`$${params.length}`)}`;
      };
      if (query.q) add(`%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, (p) => `(d.code ILIKE ${p} OR d.title ILIKE ${p} OR d.title_ar ILIKE ${p})`);
      if (query.kind) add(query.kind, (p) => `d.kind = ${p}`);
      if (query.status) add(query.status, (p) => `d.status = ANY(${p}::text[])`);
      if (query.from) add(query.from, (p) => `d.departs_on >= ${p}::date`);
      if (query.to) add(query.to, (p) => `d.departs_on <= ${p}::date`);
      if (query.branch_id) add(query.branch_id, (p) => `d.branch_id = ${p}`);
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM departure d ${where}`, params);
      const order = `d.departs_on ${query.order === 'asc' ? 'ASC' : 'DESC'}, d.code`;
      params.push(query.limit, query.offset);
      // The page is cut first, so head-counts are computed for the rows shown and not for the whole table.
      const items = await ctx.db.query(
        `SELECT d.*, ${SUMMARY_COLUMNS}, pf.price_from_minor, t.tier_count
         FROM (SELECT d.* FROM departure d ${where} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}) d
         ${SUMMARY_JOINS}
         CROSS JOIN LATERAL (SELECT min(p.price_minor) AS price_from_minor FROM departure_price p WHERE p.departure_id = d.id AND p.pax_type = 'adult') pf
         CROSS JOIN LATERAL (SELECT count(*)::int AS tier_count FROM departure_tier dt WHERE dt.departure_id = d.id) t
         ORDER BY ${order}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/departures/:id', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => departureDetail(ctx, await loadDeparture(ctx, params.id)),
  });

  route(app, {
    method: 'POST', url: '/departures', permission: 'departures.write', body: createBody,
    handler: async (ctx, { body }) => {
      const values: Row = {
        ...body,
        ...(await umrahLinks(ctx, body.kind, body, null)),
        currency: body.currency ?? ctx.agency.default_currency,
        deposit_percent: body.deposit_percent ?? ctx.settings.deposit_percent,
        balance_due_days_before: body.balance_due_days_before ?? ctx.settings.balance_due_days_before,
        cancellation_policy: normalisePolicy(body.cancellation_policy ?? []),
        status: 'draft',
        created_by: ctx.userId,
      };
      await checkDeparture(ctx, values, null, null);
      const row = await ctx.db.insert('departure', values);
      await ctx.audit('departure.created', 'departure', row.id, `${row.code} · ${row.title}`, { kind: row.kind, departs_on: row.departs_on, returns_on: row.returns_on });
      return departureDetail(ctx, row);
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id', permission: 'departures.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const before = await editableDeparture(ctx, params.id);
      const patch: Row = sent(body);
      if (patch.cancellation_policy) patch.cancellation_policy = normalisePolicy(patch.cancellation_policy);
      if (patch.kind !== undefined || patch.saudi_company_id !== undefined || patch.nusuk_contract_id !== undefined) {
        Object.assign(patch, await umrahLinks(ctx, patch.kind ?? before.kind, body, before));
      }
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return departureDetail(ctx, before);
      await checkDeparture(ctx, { ...before, ...patch }, before, changed);
      const row = await ctx.db.update('departure', params.id, pick(patch, changed), 'Departure');
      await assertStillSellable(ctx.db, row);
      await ctx.audit('departure.updated', 'departure', row.id, `${row.code} · ${row.title}`, { changed });
      return departureDetail(ctx, row);
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id', permission: 'departures.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id, 'exclusive');
      if (departure.status !== 'draft') {
        throw ruleViolation('bad_status', `Only a draft can be deleted. This departure is ${departure.status}: cancel it instead.`, { status: departure.status });
      }
      const files = await bookingCount(ctx.db, departure.id);
      if (files > 0) throw ruleViolation('has_bookings', 'This departure has booking files: it cannot be deleted. Cancel it instead.', { bookings: files });
      try {
        await ctx.db.remove('departure', departure.id, 'Departure');
      } catch (err) {
        // A lead, a supplier invoice, an expense… still names it.
        if (err instanceof AppError && err.code === 'still_referenced') {
          throw ruleViolation('departure_in_use', 'Other records (leads, supplier invoices, expenses…) refer to this departure: it cannot be deleted. Cancel it instead.');
        }
        throw err;
      }
      await ctx.audit('departure.deleted', 'departure', departure.id, `${departure.code} · ${departure.title}`, { departs_on: departure.departs_on });
      return { ok: true };
    },
  });
}
