// GET /dashboard: the first screen of the day. Each block is read from the other modules' tables and views with their
// own counting rules, is present only when the caller holds the right that opens that data, and is limited to the
// caller's branches wherever the data belongs to a branch. A block the caller may not see is absent, never a zero.
import type { FastifyInstance } from 'fastify';
import { formatMoney } from '@voyage/shared';
import type { Row } from '../../core/db';
import { type Ctx, branchClause, route } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { PRIORITY_RANK, PRIORITY_RANK_SQL, type Priority, addDays, addMonths, basisPoints, countsAsPaid, dayEnd, dayStart, workItemScope } from './shared';

interface Env {
  /** The agency's current day, YYYY-MM-DD. */
  today: string;
  tz: string;
}

const CUSTOMER_NAME = `coalesce(nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), o.name)`;
// Files whose travellers really travel: the ones documents and visas are counted for.
const TRAVELLING = `b.status IN ('confirmed','completed')`;
const VISA_NOT_SUBMITTED = `('not_started','documents_pending','ready_to_submit')`;
const LIST_LIMIT = 20;
const COMPUTED_LIMIT = 50;
const WORK_ITEM_LIMIT = 200;
const SHOWN_LIMIT = 100;

function frDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);
}

// ── Blocks ──

async function receiptsToday(ctx: Ctx, env: Env) {
  const params: unknown[] = [env.today, env.tz];
  const rows = await ctx.db.query<{ currency: string; method: string; count: number; amount_minor: number; stamp_duty_minor: number }>(
    `SELECT p.currency, p.method, count(*)::int AS count, sum(p.amount_minor)::bigint AS amount_minor, sum(p.stamp_duty_minor)::bigint AS stamp_duty_minor
     FROM payment p
     WHERE ${countsAsPaid('p')} AND p.received_at >= ${dayStart('$1', '$2')} AND p.received_at < ${dayEnd('$1', '$2')}${branchClause(ctx, 'p.branch_id', params)}
     GROUP BY p.currency, p.method
     ORDER BY p.currency, p.method`,
    params,
  );
  const totals = new Map<string, { currency: string; count: number; amount_minor: number; stamp_duty_minor: number; collected_minor: number }>();
  for (const r of rows) {
    const t = totals.get(r.currency) ?? { currency: r.currency, count: 0, amount_minor: 0, stamp_duty_minor: 0, collected_minor: 0 };
    t.count += r.count;
    t.amount_minor += r.amount_minor;
    t.stamp_duty_minor += r.stamp_duty_minor;
    t.collected_minor += r.amount_minor + r.stamp_duty_minor;
    totals.set(r.currency, t);
  }
  return {
    day: env.today,
    by_method: rows.map((r) => ({ ...r, collected_minor: r.amount_minor + r.stamp_duty_minor })),
    totals: [...totals.values()],
  };
}

async function myCashSession(ctx: Ctx) {
  return ctx.db.maybeOne(
    `SELECT s.id, s.cash_desk_id, d.name AS cash_desk_name, d.currency, d.branch_id, s.opened_at, s.opening_float_minor,
            (s.opening_float_minor + coalesce((SELECT sum(m.amount_minor) FROM cash_movement m WHERE m.cash_session_id = s.id), 0))::bigint AS expected_minor,
            (SELECT count(*)::int FROM cash_movement m WHERE m.cash_session_id = s.id) AS movements
     FROM cash_session s
     JOIN cash_desk d ON d.id = s.cash_desk_id
     WHERE s.opened_by = $1 AND s.status = 'open'
     ORDER BY s.opened_at DESC
     LIMIT 1`,
    [ctx.userId],
  );
}

async function filesOfMonth(ctx: Ctx, env: Env) {
  const monthStart = `${env.today.slice(0, 7)}-01`;
  const params: unknown[] = [monthStart, addMonths(monthStart, 1), env.tz];
  const rows = await ctx.db.query<{ kind: string; currency: string; created: number; confirmed: number; amount_minor: number }>(
    `SELECT b.kind, b.currency, count(*)::int AS created,
            (count(*) FILTER (WHERE b.status IN ('confirmed','completed')))::int AS confirmed,
            coalesce(sum(b.total_minor) FILTER (WHERE b.status IN ('confirmed','completed')), 0)::bigint AS amount_minor,
            (count(*) FILTER (WHERE b.status = 'quote'))::int AS quotes,
            (count(*) FILTER (WHERE b.status = 'option'))::int AS options,
            (count(*) FILTER (WHERE b.status = 'cancelled'))::int AS cancelled
     FROM booking b
     WHERE b.created_at >= ${dayStart('$1', '$3')} AND b.created_at < ${dayStart('$2', '$3')}${branchClause(ctx, 'b.branch_id', params)}
     GROUP BY b.kind, b.currency
     ORDER BY b.kind, b.currency`,
    params,
  );
  const totals = new Map<string, { currency: string; created: number; confirmed: number; amount_minor: number }>();
  for (const r of rows) {
    const t = totals.get(r.currency) ?? { currency: r.currency, created: 0, confirmed: 0, amount_minor: 0 };
    t.created += r.created;
    t.confirmed += r.confirmed;
    t.amount_minor += r.amount_minor;
    totals.set(r.currency, t);
  }
  // How many files is everyone's business; what they add up to is a sales figure, kept for those who read money or reports.
  const withAmounts = ctx.can('payments.read') || ctx.can('reports.read');
  const shown = <T extends { amount_minor: number }>(line: T) => {
    if (withAmounts) return line;
    const { amount_minor: _hidden, ...counts } = line;
    return counts;
  };
  return { month: env.today.slice(0, 7), by_kind: rows.map(shown), totals: [...totals.values()].map(shown) };
}

async function customerBalances(ctx: Ctx) {
  const params: unknown[] = [];
  const scope = branchClause(ctx, 'b.branch_id', params);
  const totals = await ctx.db.query(
    `WITH bal AS (
       SELECT b.id, b.currency, v.balance_minor
       FROM booking b
       JOIN v_booking_balance v ON v.booking_id = b.id
       WHERE b.status IN ('confirmed','completed','cancelled')${scope}
     ), late AS (
       SELECT s.booking_id, sum(s.remaining_minor)::bigint AS overdue_minor
       FROM v_schedule_status s
       WHERE s.status = 'overdue'
       GROUP BY s.booking_id
     )
     SELECT bal.currency,
            coalesce(sum(greatest(bal.balance_minor, 0)), 0)::bigint AS outstanding_minor,
            (count(*) FILTER (WHERE bal.balance_minor > 0))::int AS files,
            coalesce(sum(least(coalesce(late.overdue_minor, 0), greatest(bal.balance_minor, 0))), 0)::bigint AS overdue_minor,
            (count(*) FILTER (WHERE bal.balance_minor > 0 AND late.overdue_minor > 0))::int AS overdue_files,
            coalesce(sum(greatest(-bal.balance_minor, 0)), 0)::bigint AS owed_to_customers_minor
     FROM bal
     LEFT JOIN late ON late.booking_id = bal.id
     GROUP BY bal.currency
     HAVING count(*) FILTER (WHERE bal.balance_minor <> 0) > 0
     ORDER BY bal.currency`,
    params,
  );
  return { totals };
}

async function expiringOptions(ctx: Ctx) {
  const params: unknown[] = [LIST_LIMIT];
  const rows = await ctx.db.query(
    `SELECT b.id, b.ref, b.kind, b.branch_id, b.option_expires_at, b.total_minor, b.currency, ${CUSTOMER_NAME} AS customer_name,
            b.departure_id, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, b.sales_user_id, u.full_name AS sales_user_name,
            (SELECT count(*)::int FROM booking_traveller bt WHERE bt.booking_id = b.id AND bt.status = 'active') AS travellers,
            (SELECT count(*)::int FROM booking_traveller bt WHERE bt.booking_id = b.id AND bt.status = 'active' AND bt.occupancy > 0) AS seats_held,
            (count(*) OVER ())::int AS full_count
     FROM booking b
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id
     LEFT JOIN departure d ON d.id = b.departure_id
     LEFT JOIN app_user u ON u.id = b.sales_user_id
     WHERE b.status = 'option' AND b.option_expires_at > now() AND b.option_expires_at <= now() + interval '48 hours'${branchClause(ctx, 'b.branch_id', params)}
     ORDER BY b.option_expires_at, b.ref
     LIMIT $1`,
    params,
  );
  return { count: rows[0]?.full_count ?? 0, items: rows.map(({ full_count: _n, ...item }) => item) };
}

async function comingDepartures(ctx: Ctx, env: Env) {
  const params: unknown[] = [env.today, addDays(env.today, 60)];
  const rows = await ctx.db.query(
    `SELECT d.id, d.code, d.title, d.title_ar, d.kind, d.status, d.branch_id, d.departs_on, d.returns_on, d.capacity,
            v.pax_confirmed, v.pax_option, v.beds_confirmed, coalesce(h.beds, 0)::int AS beds_option_held
     FROM departure d
     JOIN v_departure_summary v ON v.departure_id = d.id
     LEFT JOIN LATERAL (
       SELECT count(*) AS beds
       FROM booking b
       JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active' AND bt.occupancy > 0
       WHERE b.departure_id = d.id AND b.status = 'option' AND b.option_expires_at > now()
     ) h ON true
     WHERE d.status <> 'cancelled' AND d.departs_on >= $1::date AND d.departs_on <= $2::date${branchClause(ctx, 'd.branch_id', params)}
     ORDER BY d.departs_on, d.code`,
    params,
  );
  const items = rows.map((d) => {
    const taken = (d.beds_confirmed as number) + (d.beds_option_held as number);
    const capacity = d.capacity as number | null;
    return {
      ...d,
      seats_taken: taken,
      seats_left: capacity === null ? null : Math.max(capacity - taken, 0),
      fill_rate_bp: basisPoints(taken, capacity),
      days_left: daysBetween(env.today, d.departs_on as string),
    };
  });
  return { count: items.length, items };
}

async function missingPapers(ctx: Ctx, env: Env) {
  const params: unknown[] = [env.today, addDays(env.today, 30)];
  const departureScope = branchClause(ctx, 'd.branch_id', params);
  const fileScope = branchClause(ctx, 'b.branch_id', params);
  const travelling = `FROM booking b JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active'`;
  const rows = await ctx.db.query(
    `SELECT d.id AS departure_id, d.code, d.title, d.title_ar, d.departs_on, d.documents_deadline, d.visa_deadline,
            coalesce(t.travellers, 0)::int AS travellers,
            coalesce(dc.documents_missing, 0)::int AS documents_missing,
            coalesce(dc.travellers, 0)::int AS travellers_missing_documents,
            coalesce(vc.visas, 0)::int AS visas_not_submitted
     FROM departure d
     LEFT JOIN LATERAL (
       SELECT count(*) AS travellers ${travelling}
       WHERE b.departure_id = d.id AND ${TRAVELLING}${fileScope}
     ) t ON true
     LEFT JOIN LATERAL (
       SELECT count(*) AS documents_missing, count(DISTINCT bt.id) AS travellers ${travelling}
       JOIN document_check ck ON ck.booking_traveller_id = bt.id AND ck.status IN ('missing','rejected')
       JOIN document_requirement rq ON rq.id = ck.requirement_id AND rq.is_mandatory
       WHERE b.departure_id = d.id AND ${TRAVELLING}${fileScope}
     ) dc ON true
     LEFT JOIN LATERAL (
       SELECT count(*) AS visas ${travelling}
       JOIN visa_case vz ON vz.booking_traveller_id = bt.id AND vz.status IN ${VISA_NOT_SUBMITTED}
       WHERE b.departure_id = d.id AND ${TRAVELLING}${fileScope}
     ) vc ON true
     WHERE d.status <> 'cancelled' AND d.departs_on >= $1::date AND d.departs_on <= $2::date${departureScope}
       AND (coalesce(dc.documents_missing, 0) > 0 OR coalesce(vc.visas, 0) > 0)
     ORDER BY d.departs_on, d.code`,
    params,
  );
  return {
    documents_missing: rows.reduce((n, r) => n + (r.documents_missing as number), 0),
    visas_not_submitted: rows.reduce((n, r) => n + (r.visas_not_submitted as number), 0),
    departures: rows.map((r) => ({ ...r, days_left: daysBetween(env.today, r.departs_on as string) })),
  };
}

async function paperDueSoon(ctx: Ctx, env: Env) {
  const params: unknown[] = [addDays(env.today, 7)];
  const where = `WHERE p.status = 'valid' AND p.method IN ('cheque','lcn') AND p.instrument_status = 'in_hand' AND p.instrument_due_on <= $1::date${branchClause(ctx, 'p.branch_id', params)}`;
  const totals = await ctx.db.query(
    `SELECT p.currency, count(*)::int AS count, sum(p.amount_minor)::bigint AS amount_minor FROM payment p ${where} GROUP BY p.currency ORDER BY p.currency`,
    params,
  );
  params.push(LIST_LIMIT);
  const rows = await ctx.db.query(
    `SELECT p.id, p.receipt_no, p.method, p.payer_name, p.amount_minor, p.currency, p.instrument_no, p.instrument_bank, p.instrument_holder, p.instrument_due_on, p.branch_id
     FROM payment p ${where}
     ORDER BY p.instrument_due_on, p.receipt_no
     LIMIT $${params.length}`,
    params,
  );
  return {
    count: totals.reduce((n, t) => n + (t.count as number), 0),
    totals,
    items: rows.map((r) => ({ ...r, days_left: daysBetween(env.today, r.instrument_due_on as string) })),
  };
}

async function openIncidents(ctx: Ctx) {
  const rows = await ctx.db.query<{ severity: string; status: string; count: number }>(
    `SELECT i.severity, i.status, count(*)::int AS count FROM incident i WHERE i.status IN ('open','in_progress') GROUP BY i.severity, i.status`,
  );
  const bySeverity: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  let open = 0;
  let inProgress = 0;
  for (const r of rows) {
    bySeverity[r.severity] = (bySeverity[r.severity] ?? 0) + r.count;
    if (r.status === 'open') open += r.count;
    else inProgress += r.count;
  }
  return { total: open + inProgress, open, in_progress: inProgress, by_severity: bySeverity };
}

// ── "À traiter aujourd'hui" ──

export interface TodoItem {
  /** 'work_item' = a row of the to-do list (it can be assigned, put aside, closed); 'computed' = read from the data, it leaves by itself. */
  source: 'work_item' | 'computed';
  work_item_id: string | null;
  kind: string;
  title: string;
  detail: string | null;
  entity_type: string | null;
  entity_id: string | null;
  due_at: Date | null;
  priority: Priority;
  assigned_to: string | null;
  branch_id: string | null;
}

interface Found {
  items: TodoItem[];
  /** How many exist, when more than the lines read. */
  total: number;
}

// A computed line steps aside when an open item of the same kind about the same record exists: that item is the one
// people assign, put aside and close.
function notRaised(kind: string, idColumn: string): string {
  return ` AND NOT EXISTS (SELECT 1 FROM work_item w WHERE w.kind = '${kind}' AND w.entity_id = ${idColumn} AND w.status = 'open')`;
}

function computed(rows: Row[], make: (r: Row) => Omit<TodoItem, 'source' | 'work_item_id' | 'assigned_to'>): Found {
  return {
    items: rows.map((r) => ({ source: 'computed' as const, work_item_id: null, assigned_to: null, ...make(r) })),
    total: (rows[0]?.full_count as number | undefined) ?? 0,
  };
}

async function todoWorkItems(ctx: Ctx): Promise<Found> {
  const params: unknown[] = [WORK_ITEM_LIMIT];
  const scope = workItemScope(ctx, params);
  params.push(ctx.userId);
  const rows = await ctx.db.query(
    `SELECT wi.id, wi.kind, wi.title, wi.detail, wi.entity_type, wi.entity_id, wi.due_at, wi.priority, wi.assigned_to, wi.branch_id,
            (count(*) OVER ())::int AS full_count
     FROM work_item wi
     WHERE wi.status = 'open' AND (wi.snoozed_until IS NULL OR wi.snoozed_until <= now())
       AND (wi.assigned_to IS NULL OR wi.assigned_to = $${params.length})${scope}
     ORDER BY ${PRIORITY_RANK_SQL}, wi.due_at ASC NULLS LAST, wi.created_at, wi.id
     LIMIT $1`,
    params,
  );
  return {
    items: rows.map((r) => ({
      source: 'work_item' as const,
      work_item_id: r.id as string,
      kind: r.kind as string,
      title: r.title as string,
      detail: (r.detail as string | null) ?? null,
      entity_type: (r.entity_type as string | null) ?? null,
      entity_id: (r.entity_id as string | null) ?? null,
      due_at: (r.due_at as Date | null) ?? null,
      priority: r.priority as Priority,
      assigned_to: (r.assigned_to as string | null) ?? null,
      branch_id: (r.branch_id as string | null) ?? null,
    })),
    total: (rows[0]?.full_count as number | undefined) ?? 0,
  };
}

async function todoOverdueInstalments(ctx: Ctx, env: Env): Promise<Found> {
  const params: unknown[] = [COMPUTED_LIMIT, env.tz];
  const rows = await ctx.db.query(
    `SELECT b.id, b.ref, b.branch_id, b.currency, ${CUSTOMER_NAME} AS customer_name, coalesce(d.departs_on, b.travel_start) AS starts_on,
            least(late.overdue_minor, v.balance_minor)::bigint AS overdue_minor, late.oldest_due_on,
            (late.oldest_due_on::timestamp AT TIME ZONE $2) AS due_at, (count(*) OVER ())::int AS full_count
     FROM (
       SELECT s.booking_id, sum(s.remaining_minor)::bigint AS overdue_minor, min(s.due_on) AS oldest_due_on
       FROM v_schedule_status s
       WHERE s.status = 'overdue'
       GROUP BY s.booking_id
     ) late
     JOIN booking b ON b.id = late.booking_id AND b.status IN ('confirmed','completed','cancelled')
     JOIN v_booking_balance v ON v.booking_id = b.id AND v.balance_minor > 0
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id
     LEFT JOIN departure d ON d.id = b.departure_id
     WHERE late.overdue_minor > 0${branchClause(ctx, 'b.branch_id', params)}${notRaised('instalment_overdue', 'b.id')}
     ORDER BY late.oldest_due_on, b.ref
     LIMIT $1`,
    params,
  );
  return computed(rows, (r) => {
    const lateDays = daysBetween(r.oldest_due_on as string, env.today);
    const leavesSoon = r.starts_on !== null && r.starts_on >= env.today && daysBetween(env.today, r.starts_on as string) <= 15;
    return {
      kind: 'instalment_overdue',
      title: `Échéance en retard — dossier ${r.ref}`,
      detail: `${r.customer_name ?? 'Client'} · ${formatMoney(r.overdue_minor as number, r.currency as string)} dus depuis le ${frDay(r.oldest_due_on as string)}`,
      entity_type: 'booking',
      entity_id: r.id as string,
      due_at: r.due_at as Date,
      priority: lateDays > 7 || leavesSoon ? 'high' : 'normal',
      branch_id: (r.branch_id as string | null) ?? null,
    };
  });
}

async function todoExpiringOptions(ctx: Ctx, env: Env): Promise<Found> {
  const params: unknown[] = [COMPUTED_LIMIT, env.tz];
  const rows = await ctx.db.query(
    `SELECT b.id, b.ref, b.branch_id, b.option_expires_at, ${CUSTOMER_NAME} AS customer_name,
            to_char(b.option_expires_at AT TIME ZONE $2, 'DD/MM/YYYY à HH24:MI') AS expires_label,
            (b.option_expires_at <= now() + interval '24 hours') AS within_a_day, (count(*) OVER ())::int AS full_count
     FROM booking b
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id
     WHERE b.status = 'option' AND b.option_expires_at > now() AND b.option_expires_at <= now() + interval '48 hours'${branchClause(ctx, 'b.branch_id', params)}${notRaised('option_expiring', 'b.id')}
     ORDER BY b.option_expires_at, b.ref
     LIMIT $1`,
    params,
  );
  return computed(rows, (r) => ({
    kind: 'option_expiring',
    title: `Option à confirmer — dossier ${r.ref}`,
    detail: `${r.customer_name ?? 'Client'} · expire le ${r.expires_label}`,
    entity_type: 'booking',
    entity_id: r.id as string,
    due_at: r.option_expires_at as Date,
    priority: r.within_a_day ? 'high' : 'normal',
    branch_id: (r.branch_id as string | null) ?? null,
  }));
}

async function todoPaperToDeposit(ctx: Ctx, env: Env): Promise<Found> {
  const params: unknown[] = [COMPUTED_LIMIT, env.tz, env.today];
  const rows = await ctx.db.query(
    `SELECT p.id, p.receipt_no, p.method, p.payer_name, p.amount_minor, p.currency, p.instrument_no, p.instrument_due_on, p.branch_id,
            (p.instrument_due_on::timestamp AT TIME ZONE $2) AS due_at, (count(*) OVER ())::int AS full_count
     FROM payment p
     WHERE p.status = 'valid' AND p.method IN ('cheque','lcn') AND p.instrument_status = 'in_hand' AND p.instrument_due_on <= $3::date${branchClause(ctx, 'p.branch_id', params)}${notRaised('paper_to_deposit', 'p.id')}
     ORDER BY p.instrument_due_on, p.receipt_no
     LIMIT $1`,
    params,
  );
  return computed(rows, (r) => ({
    kind: 'paper_to_deposit',
    title: `${r.method === 'lcn' ? 'LCN' : 'Chèque'} à remettre en banque — reçu ${r.receipt_no}`,
    detail: `${r.payer_name} · ${formatMoney(r.amount_minor as number, r.currency as string)} · échéance du ${frDay(r.instrument_due_on as string)}`,
    entity_type: 'payment',
    entity_id: r.id as string,
    due_at: r.due_at as Date,
    priority: 'high',
    branch_id: (r.branch_id as string | null) ?? null,
  }));
}

async function todoPassports(ctx: Ctx, env: Env): Promise<Found> {
  const params: unknown[] = [COMPUTED_LIMIT, env.tz, env.today, ctx.settings.passport_min_validity_months];
  // One line per person: the earliest trip their best passport (the one that expires last) does not cover.
  const rows = await ctx.db.query(
    `SELECT x.*, (x.starts_on::timestamp AT TIME ZONE $2) AS due_at, (count(*) OVER ())::int AS full_count
     FROM (
       SELECT DISTINCT ON (pe.id) pe.id AS person_id, btrim(concat_ws(' ', pe.first_name, pe.last_name)) AS person_name, pp.expires_on,
              b.id AS booking_id, b.ref, b.branch_id,
              coalesce(d.departs_on, b.travel_start) AS starts_on, coalesce(d.returns_on, b.travel_end, b.travel_start) AS returns_on
       FROM booking b
       JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active'
       JOIN person pe ON pe.id = bt.person_id
       LEFT JOIN departure d ON d.id = b.departure_id
       JOIN LATERAL (
         SELECT pd.expires_on
         FROM person_document pd
         WHERE pd.person_id = pe.id AND pd.kind = 'passport'
         ORDER BY pd.expires_on DESC NULLS LAST, pd.issued_on DESC NULLS LAST, pd.created_at DESC
         LIMIT 1
       ) pp ON true
       WHERE b.status IN ('option','confirmed') AND coalesce(d.departs_on, b.travel_start) >= $3::date
         AND pp.expires_on < (coalesce(d.returns_on, b.travel_end, b.travel_start) + make_interval(months => $4::int))::date${branchClause(ctx, 'b.branch_id', params)}${notRaised('passport_expiring', 'pe.id')}
       ORDER BY pe.id, coalesce(d.departs_on, b.travel_start), b.ref
     ) x
     ORDER BY x.starts_on, x.person_name
     LIMIT $1`,
    params,
  );
  return computed(rows, (r) => ({
    kind: 'passport_expiring',
    title: `Passeport à renouveler — ${r.person_name}`,
    detail: `Expire le ${frDay(r.expires_on as string)} · dossier ${r.ref}, retour le ${frDay(r.returns_on as string)}`,
    entity_type: 'person',
    entity_id: r.person_id as string,
    due_at: r.due_at as Date,
    priority: daysBetween(env.today, r.starts_on as string) <= 30 ? 'high' : 'normal',
    branch_id: (r.branch_id as string | null) ?? null,
  }));
}

async function todoVisaDeadlines(ctx: Ctx, env: Env): Promise<Found> {
  const params: unknown[] = [COMPUTED_LIMIT, env.tz, env.today, addDays(env.today, 7)];
  const departureScope = branchClause(ctx, 'd.branch_id', params);
  const fileScope = branchClause(ctx, 'b.branch_id', params);
  const rows = await ctx.db.query(
    `SELECT d.id, d.code, d.title, d.title_ar, d.branch_id, d.visa_deadline, vc.visas::int AS visas,
            (d.visa_deadline::timestamp AT TIME ZONE $2) AS due_at, (count(*) OVER ())::int AS full_count
     FROM departure d
     JOIN LATERAL (
       SELECT count(*) AS visas
       FROM booking b
       JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active'
       JOIN visa_case vz ON vz.booking_traveller_id = bt.id AND vz.status IN ${VISA_NOT_SUBMITTED}
       WHERE b.departure_id = d.id AND ${TRAVELLING}${fileScope}
     ) vc ON vc.visas > 0
     WHERE d.status <> 'cancelled' AND d.departs_on >= $3::date AND d.visa_deadline <= $4::date${departureScope}${notRaised('visa_deadline_near', 'd.id')}
     ORDER BY d.visa_deadline, d.code
     LIMIT $1`,
    params,
  );
  return computed(rows, (r) => ({
    kind: 'visa_deadline_near',
    title: `Visas à déposer — ${r.code}`,
    detail: `${r.visas} visa${(r.visas as number) > 1 ? 's' : ''} non déposé${(r.visas as number) > 1 ? 's' : ''} · date limite le ${frDay(r.visa_deadline as string)}`,
    entity_type: 'departure',
    entity_id: r.id as string,
    due_at: r.due_at as Date,
    priority: (r.visa_deadline as string) <= env.today ? 'urgent' : 'high',
    branch_id: (r.branch_id as string | null) ?? null,
  }));
}

function byUrgency(a: TodoItem, b: TodoItem): number {
  const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (rank !== 0) return rank;
  if (a.due_at === null || b.due_at === null) {
    if (a.due_at !== b.due_at) return a.due_at === null ? 1 : -1;
  } else if (a.due_at.getTime() !== b.due_at.getTime()) {
    return a.due_at.getTime() - b.due_at.getTime();
  }
  return a.title.localeCompare(b.title, 'fr');
}

async function todo(ctx: Ctx, env: Env): Promise<{ items: TodoItem[]; total: number }> {
  const sources: Found[] = [await todoWorkItems(ctx)];
  const paper = ctx.can('payments.read') || ctx.can('cash.supervise');
  if (ctx.can('payments.read')) sources.push(await todoOverdueInstalments(ctx, env));
  if (ctx.can('bookings.read')) sources.push(await todoExpiringOptions(ctx, env));
  if (paper) sources.push(await todoPaperToDeposit(ctx, env));
  if (ctx.can('bookings.read') && ctx.can('crm.read')) sources.push(await todoPassports(ctx, env));
  if (ctx.can('visa.read')) sources.push(await todoVisaDeadlines(ctx, env));
  const items = sources.flatMap((s) => s.items).sort(byUrgency);
  return { items: items.slice(0, SHOWN_LIMIT), total: sources.reduce((n, s) => n + s.total, 0) };
}

export function registerHomeRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/dashboard',
    permission: null,
    handler: async (ctx) => {
      const env: Env = { today: await agencyToday(ctx.db, ctx.agencyId), tz: ctx.agency.timezone };
      const answer: Record<string, unknown> = { day: env.today, timezone: env.tz, currency: ctx.agency.default_currency };
      if (ctx.can('payments.read')) {
        answer.receipts_today = await receiptsToday(ctx, env);
        answer.balances = await customerBalances(ctx);
      }
      if (ctx.can('cash.operate') || ctx.can('cash.supervise')) answer.cash_session = await myCashSession(ctx);
      if (ctx.can('bookings.read')) {
        answer.files_month = await filesOfMonth(ctx, env);
        answer.options_expiring = await expiringOptions(ctx);
      }
      if (ctx.can('departures.read')) answer.departures = await comingDepartures(ctx, env);
      if (ctx.can('visa.read')) answer.papers = await missingPapers(ctx, env);
      if (ctx.can('payments.read') || ctx.can('cash.supervise')) answer.instruments_due = await paperDueSoon(ctx, env);
      if (ctx.can('quality.read')) answer.incidents = await openIncidents(ctx);
      const list = await todo(ctx, env);
      answer.todo = list.items;
      answer.todo_total = list.total;
      return answer;
    },
  });
}
