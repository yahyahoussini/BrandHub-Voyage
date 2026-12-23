// Visa cases: one request per traveller and kind of visa, from "not started" to the decision.
// The list, the board of a departure, corrections, and the moves from one state to the next with what each one demands.
import { VISA_STATUSES, type VisaStatus } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { AppError, badRequest, notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zCurrency, zDate, zId, zIdParams, zListQuery, zMoney, zOptText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { resolveWorkItems } from '../../domain/work-items';
import { applyAlerts, CASE_FROM, type CaseWarning, caseWarnings, NOT_SUBMITTED_STATUSES } from './alerts';
import { type Chain, departureChain, describeGaps, supplierChain } from './chain';
import { byDeparture, byTraveller, type Completeness, completeness, groupByTraveller, loadChecklist } from './checklist';
import { fileOut } from './stored';
import { changedKeys, daysBetween, displayName, inBranches, isLiveTraveller, LIVE_TRAVELLER_SQL, loadDeparture, mustExist, newestDocumentSql, parseEnumList, sent } from './shared';
import { VISA_KINDS, VISA_TO_CANCEL } from './sync';

export const CASE_SELECT = `SELECT vc.*,
       bt.person_id, bt.booking_id, bt.pax_type, bt.status AS traveller_status,
       b.ref AS booking_ref, b.kind AS booking_kind, b.status AS booking_status, b.branch_id,
       p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.sex, p.birth_date, p.nationality, p.phone,
       d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, d.kind AS departure_kind, d.status AS departure_status, d.visa_deadline,
       coalesce(d.departs_on, b.travel_start) AS travel_start, coalesce(d.returns_on, b.travel_end) AS travel_end,
       s.name AS supplier_name, pass.number AS passport_no, pass.expires_on AS passport_expires_on,
       ev.id AS evisa_file_id, ev.file_name AS evisa_file_name, ev.mime_type AS evisa_file_mime, ev.size_bytes AS evisa_file_size, ev.created_at AS evisa_file_at
     ${CASE_FROM}
     LEFT JOIN supplier s ON s.id = vc.supplier_id
     LEFT JOIN attachment ev ON ev.id = vc.evisa_attachment_id
     LEFT JOIN LATERAL (${newestDocumentSql('bt.person_id', `'passport'`)}) pass ON true`;

/** A visa case as the API answers it: the case, its traveller, its trip and what deserves attention. */
export function caseOut(c: Row, today: string) {
  return {
    id: c.id as string,
    booking_traveller_id: c.booking_traveller_id as string,
    departure_id: c.departure_id as string | null,
    kind: c.kind as string,
    destination_country: c.destination_country as string | null,
    status: c.status as VisaStatus,
    supplier_id: c.supplier_id as string | null,
    supplier_name: c.supplier_name as string | null,
    application_ref: c.application_ref as string | null,
    submitted_on: c.submitted_on as string | null,
    decided_on: c.decided_on as string | null,
    visa_no: c.visa_no as string | null,
    issued_on: c.issued_on as string | null,
    enter_by: c.enter_by as string | null,
    max_stay_days: c.max_stay_days as number | null,
    entered_on: c.entered_on as string | null,
    exited_on: c.exited_on as string | null,
    rejection_reason: c.rejection_reason as string | null,
    fee_minor: c.fee_minor as number | null,
    fee_currency: c.fee_currency as string,
    notes: c.notes as string | null,
    cancelled_at: c.cancelled_at as Date | null,
    cancelled_by: c.cancelled_by as string | null,
    cancel_reason: c.cancel_reason as string | null,
    cancel_source: c.cancel_source as string | null,
    created_at: c.created_at as Date,
    updated_at: c.updated_at as Date,
    travel_start: c.travel_start as string | null,
    travel_end: c.travel_end as string | null,
    departure: c.departure_id ? { id: c.departure_id, code: c.departure_code, title: c.departure_title, title_ar: c.departure_title_ar, kind: c.departure_kind, status: c.departure_status, visa_deadline: c.visa_deadline } : null,
    traveller: {
      id: c.booking_traveller_id,
      person_id: c.person_id,
      booking_id: c.booking_id,
      booking_ref: c.booking_ref,
      pax_type: c.pax_type,
      is_live: isLiveTraveller(c.traveller_status, c.booking_status),
      first_name: c.first_name,
      last_name: c.last_name,
      first_name_ar: c.first_name_ar,
      last_name_ar: c.last_name_ar,
      sex: c.sex,
      birth_date: c.birth_date,
      nationality: c.nationality,
      phone: c.phone,
      passport_no: c.passport_no,
      passport_expires_on: c.passport_expires_on,
    },
    /** The e-visa the issuer sent, kept on the case: download it with GET /visa-cases/:id/evisa. */
    evisa: fileOut(c, 'evisa_file_'),
    warnings: caseWarnings(c, today),
  };
}

/** One case with everything `caseOut` and the rules read. With `lock`, the row is held until the request ends. */
export async function loadCase(ctx: Ctx, id: string, lock = false): Promise<Row> {
  if (lock && !(await ctx.db.maybeOne('SELECT id FROM visa_case WHERE id = $1 FOR UPDATE', [id]))) throw notFound('Visa case');
  const row = await ctx.db.maybeOne(`${CASE_SELECT} WHERE vc.id = $1`, [id]);
  if (!row || !inBranches(ctx, row.branch_id)) throw notFound('Visa case');
  return row;
}

export function notInFuture(field: string, value: string | null | undefined, today: string): void {
  if (value && value > today) throw ruleViolation('date_in_future', `${field} cannot be after today (${today}).`, { field, value, today });
}

// ── The machine ──
// Forward one step at a time. Two steps back exist because real files need them: a document found wrong after the
// file was called ready, and a refused request that is prepared again. A closed case can be opened again by a person.
const NEXT: Record<VisaStatus, readonly VisaStatus[]> = {
  not_started: ['documents_pending', 'cancelled'],
  documents_pending: ['ready_to_submit', 'cancelled'],
  ready_to_submit: ['submitted', 'documents_pending', 'cancelled'],
  submitted: ['approved', 'rejected', 'cancelled'],
  approved: ['cancelled'],
  rejected: ['documents_pending', 'cancelled'],
  cancelled: ['not_started'],
};

const zVisaText = z.string().trim().max(100).nullish().transform((v) => (v === '' ? null : v));
// What a batch may share. The number of a visa is the one thing that is never shared.
const sharedTransitionFields = {
  reason: zOptText,
  application_ref: zVisaText,
  submitted_on: zDate.nullish(),
  issued_on: zDate.nullish(),
  decided_on: zDate.nullish(),
  enter_by: zDate.nullish(),
  max_stay_days: z.number().int().min(1).max(3650).nullish(),
};
const transitionFields = { ...sharedTransitionFields, visa_no: zVisaText };
type TransitionInput = { [K in keyof typeof transitionFields]?: z.infer<(typeof transitionFields)[K]> };

// What each move accepts. Anything else in the request is a mistake of the caller, not something to ignore.
const FIELDS_FOR: Record<VisaStatus, readonly (keyof TransitionInput)[]> = {
  not_started: [],
  documents_pending: [],
  ready_to_submit: [],
  submitted: ['application_ref', 'submitted_on'],
  approved: ['visa_no', 'issued_on', 'decided_on', 'enter_by', 'max_stay_days'],
  rejected: ['reason', 'decided_on'],
  cancelled: ['reason'],
};

function assertFieldsFit(to: VisaStatus, input: Row): void {
  const extra = Object.keys(input).filter((k) => input[k] !== undefined && !(FIELDS_FOR[to] as readonly string[]).includes(k));
  if (extra.length > 0) throw badRequest(`Not accepted when moving to ${to}: ${extra.join(', ')}`, { fields: extra });
}

/** What "ready" rests on, read once per request however many cases move. */
interface Readiness {
  documents(c: Row): Promise<Completeness>;
  chain(c: Row): Promise<Chain>;
}

function readiness(ctx: Ctx, today: string, known?: Map<string, Completeness>): Readiness {
  const documents = known ?? new Map<string, Completeness>();
  const chains = new Map<string, Chain>();
  return {
    async documents(c) {
      let done = documents.get(c.booking_traveller_id);
      if (!done) {
        done = completeness(await loadChecklist(ctx.db, ctx.settings, byTraveller(c.booking_traveller_id), true));
        documents.set(c.booking_traveller_id, done);
      }
      return done;
    },
    async chain(c) {
      const viaDeparture = c.departure_id !== null && c.departure_kind === 'umrah';
      const start: string = c.travel_start ?? today;
      const end: string = c.travel_end ?? start;
      const key = viaDeparture ? `departure:${c.departure_id}` : `supplier:${c.supplier_id}:${start}:${end}`;
      let chain = chains.get(key);
      if (!chain) {
        chain = viaDeparture ? await departureChain(ctx.db, await ctx.db.get('departure', c.departure_id, 'Departure')) : await supplierChain(ctx.db, c.supplier_id, start, end);
        chains.set(key, chain);
      }
      return chain;
    },
  };
}

async function assertReady(c: Row, ready: Readiness): Promise<void> {
  const done = await ready.documents(c);
  if (!done.complete) {
    throw ruleViolation('documents_incomplete', `${displayName(c)}: ${done.blocking.length} mandatory document(s) are not verified or waived yet.`, {
      visa_case_id: c.id,
      booking_traveller_id: c.booking_traveller_id,
      missing: done.blocking,
    });
  }
  if (c.kind !== 'umrah') return;
  const chain = await ready.chain(c);
  if (!chain.ok) {
    throw ruleViolation('chain_incomplete', `The Umrah visa chain is incomplete: ${describeGaps(chain.missing)}.`, {
      visa_case_id: c.id,
      missing: chain.missing,
      saudi_company: chain.saudi_company,
      nusuk_contract: chain.nusuk_contract,
    });
  }
}

// A request prepared again starts from a clean sheet: what was said of the previous one stays in the journal.
const NEW_REQUEST = { application_ref: null, submitted_on: null, decided_on: null, rejection_reason: null };
const NEW_CASE = { ...NEW_REQUEST, visa_no: null, issued_on: null, enter_by: null, max_stay_days: null, entered_on: null, exited_on: null, cancelled_at: null, cancelled_by: null, cancel_reason: null, cancel_source: null };

/** Checks one move and answers what it writes. Reads only: a refusal leaves nothing behind. */
async function transitionPatch(ctx: Ctx, c: Row, to: VisaStatus, input: TransitionInput, today: string, ready: Readiness): Promise<Row> {
  const from = c.status as VisaStatus;
  if (!NEXT[from].includes(to)) throw ruleViolation('bad_status', `A visa case cannot go from ${from} to ${to}.`, { visa_case_id: c.id, from, to, allowed: NEXT[from] });
  if (to !== 'cancelled' && !isLiveTraveller(c.traveller_status, c.booking_status)) {
    throw ruleViolation('not_travelling', `${displayName(c)} no longer travels: the visa case can only be cancelled.`, { visa_case_id: c.id });
  }
  switch (to) {
    case 'not_started':
      return NEW_CASE;
    case 'documents_pending':
      return from === 'rejected' ? NEW_REQUEST : {};
    case 'ready_to_submit':
      await assertReady(c, ready);
      return {};
    case 'submitted': {
      // What made the file ready must still hold on the day it is sent.
      await assertReady(c, ready);
      const applicationRef = input.application_ref ?? c.application_ref;
      const submittedOn = input.submitted_on ?? c.submitted_on;
      if (!applicationRef && !submittedOn) {
        throw ruleViolation('submission_details_required', 'Give the application reference or the day the request was submitted.', { visa_case_id: c.id, missing: ['application_ref', 'submitted_on'] });
      }
      notInFuture('submitted_on', submittedOn, today);
      return { application_ref: applicationRef, submitted_on: submittedOn ?? today };
    }
    case 'approved': {
      const visaNo = input.visa_no ?? c.visa_no;
      const issuedOn = input.issued_on ?? c.issued_on;
      const missing = [...(visaNo ? [] : ['visa_no']), ...(issuedOn ? [] : ['issued_on'])];
      if (missing.length > 0) throw ruleViolation('approval_details_required', `An approved visa needs its number and the day it was issued (missing: ${missing.join(', ')}).`, { visa_case_id: c.id, missing });
      const decidedOn = input.decided_on ?? c.decided_on ?? issuedOn;
      notInFuture('issued_on', issuedOn, today);
      notInFuture('decided_on', decidedOn, today);
      // The entry window and the length of stay are written as the issuer gave them: they are facts, not rules.
      return { visa_no: visaNo, issued_on: issuedOn, decided_on: decidedOn, enter_by: input.enter_by !== undefined ? input.enter_by : c.enter_by, max_stay_days: input.max_stay_days !== undefined ? input.max_stay_days : c.max_stay_days };
    }
    case 'rejected': {
      if (!input.reason) throw ruleViolation('reason_required', 'Say why the visa was refused.', { visa_case_id: c.id });
      const decidedOn = input.decided_on ?? today;
      notInFuture('decided_on', decidedOn, today);
      return { rejection_reason: input.reason, decided_on: decidedOn };
    }
    case 'cancelled':
      return { cancelled_at: ctx.now, cancelled_by: ctx.userId, cancel_reason: input.reason ?? null, cancel_source: 'user' };
  }
}

async function writeTransition(ctx: Ctx, c: Row, to: VisaStatus, patch: Row): Promise<void> {
  await ctx.db.update('visa_case', c.id, { ...patch, status: to }, 'Visa case');
  // Closing the case is what the "visa to cancel" to-do was waiting for.
  if (to === 'cancelled') await resolveWorkItems(ctx.db, VISA_TO_CANCEL, c.id, ctx.userId);
  const said = Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== null && !['cancelled_at', 'cancelled_by', 'cancel_source'].includes(k)));
  await ctx.audit('visa_case.status_changed', 'visa_case', c.id, `Visa ${c.kind} de ${displayName(c)} (${c.booking_ref}) : ${c.status} → ${to}`, {
    from: c.status,
    to,
    booking_traveller_id: c.booking_traveller_id,
    ...said,
  });
}

// ── Requests ──
const listQuery = zListQuery.extend({
  departure_id: zId.optional(),
  // The same filter under the name the screens of a departure use.
  departure: zId.optional(),
  booking_id: zId.optional(),
  traveller_id: zId.optional(),
  status: z.string().max(200).optional(),
  kind: z.enum(VISA_KINDS).optional(),
});

const patchBody = z.strictObject({
  application_ref: zVisaText,
  submitted_on: zDate.nullish(),
  decided_on: zDate.nullish(),
  visa_no: zVisaText,
  issued_on: zDate.nullish(),
  enter_by: zDate.nullish(),
  max_stay_days: z.number().int().min(1).max(3650).nullish(),
  fee_minor: zMoney.nullish(),
  fee_currency: zCurrency.optional(),
  notes: zOptText,
  supplier_id: zId.nullish(),
  destination_country: z.string().trim().regex(/^[A-Za-z]{2}$/).transform((v) => v.toUpperCase()).nullish(),
});

const statusBody = z.strictObject({ to: z.enum(VISA_STATUSES), ...transitionFields });

const bulkBody = z.strictObject({
  ids: z.array(zId).min(1).max(500),
  to: z.enum(VISA_STATUSES),
  ...sharedTransitionFields,
  /** Approving: the number of each visa, by case id. */
  visa_numbers: z.record(zId, z.string().trim().min(1).max(100)).optional(),
  /** Submitting: the reference of each request, by case id, where they differ from the shared `application_ref`. */
  application_refs: z.record(zId, z.string().trim().min(1).max(100)).optional(),
});

const BOARD_WARNINGS: CaseWarning['code'][] = ['enter_by_before_departure', 'stay_exceeds_visa', 'visa_deadline_near', 'evisa_missing'];

function boardWarningText(code: CaseWarning['code'], count: number, departure: Row, today: string): string {
  if (code === 'enter_by_before_departure') return `${count} visa(s) must be used before the departure date.`;
  if (code === 'stay_exceeds_visa') return `${count} traveller(s) stay longer than their visa allows.`;
  if (code === 'evisa_missing') return `${count} approved visa(s) have no e-visa file yet.`;
  const days = daysBetween(today, departure.visa_deadline);
  return days < 0 ? `The visa deadline (${departure.visa_deadline}) has passed: ${count} request(s) are not submitted.` : `The visa deadline (${departure.visa_deadline}) is in ${days} day(s): ${count} request(s) are not submitted.`;
}

export function registerCaseRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/visa-cases', permission: 'visa.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'true';
      where += branchClause(ctx, 'b.branch_id', params);
      const add = (value: unknown, sql: (p: string) => string) => {
        params.push(value);
        where += ` AND ${sql(`$${params.length}`)}`;
      };
      const departureId = query.departure_id ?? query.departure;
      if (departureId) add(departureId, (p) => `vc.departure_id = ${p}`);
      if (query.booking_id) add(query.booking_id, (p) => `bt.booking_id = ${p}`);
      if (query.traveller_id) add(query.traveller_id, (p) => `vc.booking_traveller_id = ${p}`);
      const statuses = parseEnumList(query.status, VISA_STATUSES, 'status');
      if (statuses) add(statuses, (p) => `vc.status = ANY(${p}::text[])`);
      if (query.kind) add(query.kind, (p) => `vc.kind = ${p}`);
      if (query.q) {
        add(
          `%${query.q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`,
          (p) => `(p.search_text LIKE ${p} OR lower(b.ref) LIKE ${p} OR lower(coalesce(vc.application_ref, '')) LIKE ${p} OR lower(coalesce(vc.visa_no, '')) LIKE ${p}
                 OR EXISTS (SELECT 1 FROM person_document pd WHERE pd.person_id = p.id AND pd.kind = 'passport' AND lower(pd.number) LIKE ${p}))`,
        );
      }
      const total = (await ctx.db.scalar<number>(`SELECT count(*)::int ${CASE_FROM} WHERE ${where}`, params)) ?? 0;
      const rows = await ctx.db.query(
        `${CASE_SELECT} WHERE ${where}
         ORDER BY coalesce(d.departs_on, b.travel_start) NULLS LAST, p.last_name, p.first_name, vc.kind, vc.id
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      );
      const today = await agencyToday(ctx.db, ctx.agencyId);
      return { items: rows.map((c) => caseOut(c, today)), total };
    },
  });

  route(app, {
    method: 'GET', url: '/visa-cases/:id', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => caseOut(await loadCase(ctx, params.id), await agencyToday(ctx.db, ctx.agencyId)),
  });

  route(app, {
    method: 'GET', url: '/departures/:id/visas', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const rows = await ctx.db.query(`${CASE_SELECT} WHERE vc.departure_id = $1 ORDER BY p.last_name, p.first_name, vc.kind, vc.id`, [departure.id]);
      const items = rows.map((c) => caseOut(c, today));
      const counts = Object.fromEntries(VISA_STATUSES.map((s) => [s, 0])) as Record<VisaStatus, number>;
      for (const item of items) counts[item.status] += 1;
      const warnings = BOARD_WARNINGS.map((code) => ({ code, ids: items.filter((i) => i.warnings.some((w) => w.code === code)).map((i) => i.id) }))
        .filter((w) => w.ids.length > 0)
        .map((w) => ({ code: w.code, message: boardWarningText(w.code, w.ids.length, departure, today), count: w.ids.length, visa_case_ids: w.ids }));
      // Travellers of an Umrah group the sync has not given a case yet (it runs when a file is confirmed, and on demand).
      const withoutCase =
        departure.kind === 'umrah'
          ? ((await ctx.db.scalar<number>(
              `SELECT count(*)::int FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
               WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
                 AND NOT EXISTS (SELECT 1 FROM visa_case vc WHERE vc.booking_traveller_id = bt.id AND vc.kind = 'umrah')`,
              [departure.id],
            )) ?? 0)
          : 0;
      return {
        departure: {
          id: departure.id,
          code: departure.code,
          title: departure.title,
          title_ar: departure.title_ar,
          kind: departure.kind,
          status: departure.status,
          departs_on: departure.departs_on,
          returns_on: departure.returns_on,
          visa_deadline: departure.visa_deadline,
          days_to_visa_deadline: departure.visa_deadline ? daysBetween(today, departure.visa_deadline) : null,
        },
        chain: departure.kind === 'umrah' ? await departureChain(ctx.db, departure) : null,
        counts,
        total: items.length,
        not_submitted: items.filter((i) => (NOT_SUBMITTED_STATUSES as readonly string[]).includes(i.status)).length,
        travellers_without_case: withoutCase,
        warnings,
        items,
      };
    },
  });

  route(app, {
    method: 'PATCH', url: '/visa-cases/:id', permission: 'visa.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const c = await loadCase(ctx, params.id, true);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const patch = sent(body);
      const changed = changedKeys(c, patch);
      if (changed.length === 0) return caseOut(c, today);

      if (c.status === 'cancelled' && changed.some((k) => k !== 'notes')) throw ruleViolation('case_closed', 'A cancelled visa case only accepts notes. Reopen it to work on it again.');
      const after = { ...c, ...patch };
      // What the state of the case rests on can be corrected, not emptied.
      if (['submitted', 'approved'].includes(c.status) && !after.application_ref && !after.submitted_on) {
        throw ruleViolation('submission_details_required', 'A submitted request keeps its application reference or its submission day.', { visa_case_id: c.id, missing: ['application_ref', 'submitted_on'] });
      }
      if (c.status === 'approved') {
        const missing = [...(after.visa_no ? [] : ['visa_no']), ...(after.issued_on ? [] : ['issued_on'])];
        if (missing.length > 0) throw ruleViolation('approval_details_required', `An approved visa keeps its number and its issue day (missing: ${missing.join(', ')}).`, { visa_case_id: c.id, missing });
      }
      for (const field of ['submitted_on', 'issued_on', 'decided_on'] as const) if (changed.includes(field)) notInFuture(field, patch[field], today);
      if (changed.includes('supplier_id')) {
        if (c.kind === 'umrah' && c.departure_kind === 'umrah') {
          throw ruleViolation('supplier_from_departure', "The Umrah visas of a departure go through the departure's Saudi company: change it on the departure.");
        }
        if (patch.supplier_id) await mustExist(ctx.db, 'supplier', patch.supplier_id, 'Supplier');
      }

      await ctx.db.update('visa_case', c.id, Object.fromEntries(changed.map((k) => [k, patch[k]])), 'Visa case');
      await ctx.audit('visa_case.updated', 'visa_case', c.id, `Visa ${c.kind} de ${displayName(c)} (${c.booking_ref}) : dossier modifié`, {
        changed: Object.fromEntries(changed.map((k) => [k, { from: c[k], to: patch[k] }])),
      });
      const fresh = await loadCase(ctx, c.id);
      await applyAlerts(ctx, [fresh], today);
      return caseOut(fresh, today);
    },
  });

  route(app, {
    method: 'POST', url: '/visa-cases/:id/status', permission: 'visa.write', params: zIdParams, body: statusBody,
    handler: async (ctx, { params, body }) => {
      const { to, ...input } = body;
      assertFieldsFit(to, input);
      const c = await loadCase(ctx, params.id, true);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const patch = await transitionPatch(ctx, c, to, input, today, readiness(ctx, today));
      await writeTransition(ctx, c, to, patch);
      const fresh = await loadCase(ctx, c.id);
      await applyAlerts(ctx, [fresh], today);
      return caseOut(fresh, today);
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/visas/bulk-status', permission: 'visa.write', params: zIdParams, body: bulkBody,
    handler: async (ctx, { params, body }) => {
      const { ids: sentIds, to, visa_numbers: visaNumbers, application_refs: applicationRefs, ...shared } = body;
      assertFieldsFit(to, shared);
      if (visaNumbers && to !== 'approved') throw badRequest('visa_numbers is only accepted when approving');
      if (applicationRefs && to !== 'submitted') throw badRequest('application_refs is only accepted when submitting');
      const ids = [...new Set(sentIds)];
      const strangers = [...Object.keys(visaNumbers ?? {}), ...Object.keys(applicationRefs ?? {})].filter((id) => !ids.includes(id));
      if (strangers.length > 0) throw badRequest('visa_numbers and application_refs must only name cases listed in ids', { ids: strangers });

      const departure = await loadDeparture(ctx, params.id);
      const locked = await ctx.db.query('SELECT id FROM visa_case WHERE id = ANY($1::uuid[]) AND departure_id = $2 ORDER BY id FOR UPDATE', [ids, departure.id]);
      if (locked.length !== ids.length) throw notFound('Visa case');
      const select = `${CASE_SELECT} WHERE vc.id = ANY($1::uuid[]) ORDER BY p.last_name, p.first_name, vc.kind, vc.id`;
      const cases = await ctx.db.query(select, [ids]);
      const today = await agencyToday(ctx.db, ctx.agencyId);

      // The documents of the whole group are read once, not once per traveller.
      let known: Map<string, Completeness> | undefined;
      if (to === 'ready_to_submit' || to === 'submitted') {
        const lists = groupByTraveller(await loadChecklist(ctx.db, ctx.settings, byDeparture(departure.id), true));
        known = new Map(cases.map((c) => [c.booking_traveller_id as string, completeness(lists.get(c.booking_traveller_id) ?? [])]));
      }
      const ready = readiness(ctx, today, known);

      // All or nothing: every refusal is collected first, and one refusal stops the whole batch before anything is written.
      const unchanged: string[] = [];
      const moves: { c: Row; patch: Row }[] = [];
      const failures: { id: string; traveller: string; booking_ref: string; code: string; message: string; details: unknown }[] = [];
      for (const c of cases) {
        if (c.status === to) {
          unchanged.push(c.id);
          continue;
        }
        try {
          const input: TransitionInput = { ...shared, visa_no: visaNumbers?.[c.id], application_ref: applicationRefs?.[c.id] ?? shared.application_ref };
          moves.push({ c, patch: await transitionPatch(ctx, c, to, input, today, ready) });
        } catch (err) {
          if (!(err instanceof AppError) || err.status !== 422) throw err;
          failures.push({ id: c.id, traveller: displayName(c), booking_ref: c.booking_ref, code: err.code, message: err.message, details: err.details ?? null });
        }
      }
      if (failures.length > 0) {
        throw ruleViolation('bulk_refused', `${failures.length} of ${cases.length} visa case(s) cannot move to ${to}. Nothing was changed.`, { to, failures });
      }
      for (const move of moves) await writeTransition(ctx, move.c, to, move.patch);

      const fresh = await ctx.db.query(select, [ids]);
      await applyAlerts(ctx, fresh, today);
      return { to, changed: moves.length, unchanged, items: fresh.map((c) => caseOut(c, today)) };
    },
  });
}
