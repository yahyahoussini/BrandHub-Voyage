// The lists of documents travellers owe: the agency's defaults per kind of booking, and a departure's own list,
// which replaces the defaults for that departure as soon as it has one line.
import { BOOKING_KINDS, PERSON_DOCUMENT_KINDS } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { AppError, badRequest, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { byDeparture, ensureChecks, pruneChecks, type TravellerFilter, UNTOUCHED_CHECK_SQL } from './checklist';
import { changedKeys, loadDeparture, sent } from './shared';

export const APPLIES_TO = ['all', 'adult', 'minor', 'woman', 'man'] as const;

// Codes are compared as typed by people: stored in small letters so 'CIN' and 'cin' cannot both exist in one list.
const zCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.-]{0,39}$/, 'A code is letters, digits, dot, dash or underscore (40 at most)');

const fields = {
  code: zCode,
  label: z.string().trim().min(1).max(200),
  label_ar: zOptText,
  document_kind: z.enum(PERSON_DOCUMENT_KINDS).nullish(),
  applies_to: z.enum(APPLIES_TO),
  is_mandatory: z.boolean(),
  min_validity_months: z.number().int().min(0).max(120).nullish(),
  sort_order: z.number().int().min(0).max(10_000),
};

const createBody = z.strictObject({
  departure_id: zId.nullish(),
  booking_kind: z.enum(BOOKING_KINDS).nullish(),
  code: fields.code,
  label: fields.label,
  label_ar: fields.label_ar,
  document_kind: fields.document_kind,
  applies_to: fields.applies_to.default('all'),
  is_mandatory: fields.is_mandatory.default(true),
  min_validity_months: fields.min_validity_months,
  sort_order: fields.sort_order.optional(),
});

const patchBody = z.strictObject(fields).partial();

const listQuery = zListQuery.extend({ departure_id: zId.optional(), booking_kind: z.enum(BOOKING_KINDS).optional() });

const ORDER = 'ORDER BY booking_kind NULLS LAST, sort_order, label, id';

export interface EffectiveRequirements {
  /** `departure`: the departure's own list applies. `defaults`: it has none, the agency's defaults for its kind apply. */
  source: 'departure' | 'defaults';
  items: Row[];
}

/** The list that applies to a departure's travellers. */
export async function effectiveRequirements(db: Db, departure: Row): Promise<EffectiveRequirements> {
  const own = await db.query(`SELECT * FROM document_requirement WHERE departure_id = $1 ${ORDER}`, [departure.id]);
  if (own.length > 0) return { source: 'departure', items: own };
  return { source: 'defaults', items: await db.query(`SELECT * FROM document_requirement WHERE departure_id IS NULL AND booking_kind = $1 ${ORDER}`, [departure.kind]) };
}

function assertDepartureOpenForChanges(departure: Row): void {
  if (departure.status === 'completed' || departure.status === 'cancelled') {
    throw ruleViolation('departure_locked', `This departure is ${departure.status}: its list of documents can no longer be changed.`, { status: departure.status });
  }
}

async function assertCodeFree(db: Db, code: string, departureId: string | null, bookingKind: string | null, exceptId: string | null): Promise<void> {
  const taken = await db.maybeOne(
    `SELECT 1 FROM document_requirement
     WHERE code = $1 AND id IS DISTINCT FROM $2
       AND (($3::uuid IS NOT NULL AND departure_id = $3) OR ($3::uuid IS NULL AND departure_id IS NULL AND booking_kind = $4))
     LIMIT 1`,
    [code, exceptId, departureId, bookingKind],
  );
  if (taken) throw new AppError(409, 'duplicate', 'This list already has a requirement with this code', { field: 'code' });
}

function assertValidityHasDocument(requirement: Row): void {
  if (requirement.min_validity_months !== null && requirement.min_validity_months !== undefined && !requirement.document_kind) {
    throw badRequest('min_validity_months needs document_kind: validity is read from a document on file');
  }
}

/** The travellers a requirement can concern: those of its departure, or — for a default — of files of its kind whose trip is not over. */
async function scopeOf(ctx: Ctx, requirement: Row): Promise<TravellerFilter> {
  if (requirement.departure_id) return byDeparture(requirement.departure_id);
  return {
    where: `b.kind = $1 AND (coalesce(d.returns_on, b.travel_end) IS NULL OR coalesce(d.returns_on, b.travel_end) >= $2::date)`,
    params: [requirement.booking_kind, await agencyToday(ctx.db, ctx.agencyId)],
  };
}

/** After a list changed: travellers get the rows they now owe and lose the untouched rows they no longer owe. */
async function realign(ctx: Ctx, requirement: Row): Promise<void> {
  const scope = await scopeOf(ctx, requirement);
  await ensureChecks(ctx.db, scope);
  await pruneChecks(ctx.db, scope);
}

async function loadRequirement(ctx: Ctx, id: string): Promise<{ requirement: Row; departure: Row | null }> {
  const requirement = await ctx.db.get('document_requirement', id, 'Document requirement');
  // A departure's list follows the departure's branch: 404 for a user who does not work there.
  const departure = requirement.departure_id ? await loadDeparture(ctx, requirement.departure_id) : null;
  return { requirement, departure };
}

export function registerRequirementRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/document-requirements', permission: 'visa.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where: string;
      let source: EffectiveRequirements['source'] | null = null;
      if (query.departure_id) {
        const departure = await loadDeparture(ctx, query.departure_id);
        source = (await effectiveRequirements(ctx.db, departure)).source;
        if (source === 'departure') {
          params.push(departure.id);
          where = `WHERE departure_id = $1`;
        } else {
          params.push(departure.kind);
          where = `WHERE departure_id IS NULL AND booking_kind = $1`;
        }
      } else {
        where = 'WHERE departure_id IS NULL';
      }
      if (query.booking_kind) { params.push(query.booking_kind); where += ` AND booking_kind = $${params.length}`; }
      if (query.q) { params.push(`%${query.q.toLowerCase()}%`); where += ` AND (lower(code) LIKE $${params.length} OR lower(label) LIKE $${params.length} OR coalesce(label_ar, '') LIKE $${params.length})`; }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM document_requirement ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`SELECT * FROM document_requirement ${where} ${ORDER} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return source ? { items, total, source } : { items, total };
    },
  });

  route(app, {
    method: 'POST', url: '/document-requirements', permission: 'visa.write', body: createBody,
    handler: async (ctx, { body }) => {
      let bookingKind: string;
      let departure: Row | null = null;
      if (body.departure_id) {
        departure = await loadDeparture(ctx, body.departure_id);
        assertDepartureOpenForChanges(departure);
        if (body.booking_kind && body.booking_kind !== departure.kind) throw badRequest(`booking_kind must be the departure's kind (${departure.kind}) or left out`);
        bookingKind = departure.kind;
      } else {
        if (!body.booking_kind) throw badRequest('booking_kind is required for an agency default (no departure_id)');
        bookingKind = body.booking_kind;
      }
      assertValidityHasDocument(body);
      await assertCodeFree(ctx.db, body.code, departure?.id ?? null, bookingKind, null);
      const sortOrder =
        body.sort_order ??
        ((await ctx.db.scalar<number>(
          `SELECT coalesce(max(sort_order), -1) + 1 FROM document_requirement
           WHERE ($1::uuid IS NOT NULL AND departure_id = $1) OR ($1::uuid IS NULL AND departure_id IS NULL AND booking_kind = $2)`,
          [departure?.id ?? null, bookingKind],
        )) as number);
      const row = await ctx.db.insert('document_requirement', {
        departure_id: departure?.id ?? null,
        booking_kind: bookingKind,
        code: body.code,
        label: body.label,
        label_ar: body.label_ar ?? null,
        document_kind: body.document_kind ?? null,
        applies_to: body.applies_to,
        is_mandatory: body.is_mandatory,
        min_validity_months: body.min_validity_months ?? null,
        sort_order: sortOrder,
      });
      await realign(ctx, row);
      await ctx.audit('document_requirement.created', 'document_requirement', row.id, departure ? `${departure.code} : document demandé « ${row.label} »` : `Document demandé par défaut (${bookingKind}) « ${row.label} »`, {
        departure_id: row.departure_id,
        booking_kind: row.booking_kind,
        code: row.code,
      });
      return row;
    },
  });

  route(app, {
    method: 'PATCH', url: '/document-requirements/:id', permission: 'visa.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const { requirement: before, departure } = await loadRequirement(ctx, params.id);
      if (departure) assertDepartureOpenForChanges(departure);
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return before;
      assertValidityHasDocument({ ...before, ...patch });
      if (changed.includes('code')) await assertCodeFree(ctx.db, patch.code, before.departure_id, before.booking_kind, before.id);
      const row = await ctx.db.update('document_requirement', before.id, Object.fromEntries(changed.map((k) => [k, patch[k]])), 'Document requirement');
      if (changed.includes('applies_to')) await realign(ctx, row);
      await ctx.audit('document_requirement.updated', 'document_requirement', row.id, `Document demandé « ${row.label} » modifié`, { changed });
      return row;
    },
  });

  route(app, {
    method: 'DELETE', url: '/document-requirements/:id', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { requirement, departure } = await loadRequirement(ctx, params.id);
      if (departure) assertDepartureOpenForChanges(departure);
      // Deleting the line deletes its checks with it: what people recorded against it must not vanish that way.
      const used = await ctx.db.scalar<number>(`SELECT count(*)::int FROM document_check dc WHERE dc.requirement_id = $1 AND NOT (${UNTOUCHED_CHECK_SQL})`, [requirement.id]);
      if (used && used > 0) {
        throw ruleViolation('requirement_in_use', 'Documents were already recorded against this requirement. Make it optional instead of deleting it.', { checks: used });
      }
      await ctx.db.remove('document_requirement', requirement.id, 'Document requirement');
      // A departure that just lost its last own line falls back on the defaults: its travellers get those rows.
      await realign(ctx, requirement);
      await ctx.audit('document_requirement.deleted', 'document_requirement', requirement.id, `Document demandé « ${requirement.label} » supprimé`, {
        departure_id: requirement.departure_id,
        booking_kind: requirement.booking_kind,
        code: requirement.code,
      });
      return { ok: true };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/document-requirements/copy-defaults', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      assertDepartureOpenForChanges(departure);
      // Two people customising the same departure at once must not copy the defaults twice.
      await ctx.db.query('SELECT id FROM departure WHERE id = $1 FOR NO KEY UPDATE', [departure.id]);
      const own = await ctx.db.query<{ code: string }>('SELECT code FROM document_requirement WHERE departure_id = $1', [departure.id]);
      const ownCodes = new Set(own.map((r) => r.code));
      const defaults = await ctx.db.query(`SELECT * FROM document_requirement WHERE departure_id IS NULL AND booking_kind = $1 ${ORDER}`, [departure.kind]);
      const from: string[] = [];
      const to: string[] = [];
      for (const d of defaults) {
        if (ownCodes.has(d.code)) continue;
        const copy = await ctx.db.insert('document_requirement', {
          departure_id: departure.id,
          booking_kind: departure.kind,
          code: d.code,
          label: d.label,
          label_ar: d.label_ar,
          document_kind: d.document_kind,
          applies_to: d.applies_to,
          is_mandatory: d.is_mandatory,
          min_validity_months: d.min_validity_months,
          sort_order: d.sort_order,
        });
        from.push(d.id);
        to.push(copy.id);
      }
      // Until now the defaults applied to this departure: what was already recorded against them follows to the copies,
      // so nobody's verified passport turns back into "missing".
      if (own.length === 0 && from.length > 0) {
        await ctx.db.exec(
          `UPDATE document_check dc SET requirement_id = m.new_id
           FROM unnest($1::uuid[], $2::uuid[]) AS m(old_id, new_id), booking_traveller bt, booking b
           WHERE dc.requirement_id = m.old_id AND bt.id = dc.booking_traveller_id AND b.id = bt.booking_id AND b.departure_id = $3`,
          [from, to, departure.id],
        );
      }
      const scope = byDeparture(departure.id);
      await ensureChecks(ctx.db, scope);
      await pruneChecks(ctx.db, scope);
      if (to.length > 0) {
        await ctx.audit('departure.document_requirements_copied', 'departure', departure.id, `${departure.code} : ${to.length} document(s) demandé(s) copié(s) depuis la liste par défaut`, { copied: to.length });
      }
      const list = await effectiveRequirements(ctx.db, departure);
      return { items: list.items, total: list.items.length, source: list.source, copied: to.length };
    },
  });
}
