// What deserves attention on a visa case: a visa that must be used before the group leaves, a stay longer than the
// visa allows, a deadline close with requests not yet sent. The first two also become work items, raised and closed
// by the same code every time a case (or the list of travellers) changes.
import type { Row } from '../../core/db';
import type { WorkCtx } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { raiseWorkItem } from '../../domain/work-items';
import { addDays, daysBetween, displayName, isLiveTraveller } from './shared';

export const VISA_DEADLINE_NEAR_DAYS = 7;
/** A case in one of these states has not been sent to the issuer yet. */
export const NOT_SUBMITTED_STATUSES = ['not_started', 'documents_pending', 'ready_to_submit'] as const;
/** The warnings that become work items; the work item's kind is the warning's code. */
export const ALERT_KINDS = ['enter_by_before_departure', 'stay_exceeds_visa'] as const;
type AlertKind = (typeof ALERT_KINDS)[number];

export interface CaseWarning {
  code: AlertKind | 'visa_deadline_near' | 'evisa_missing';
  message: string;
}

/** The columns `caseWarnings` reads, for a query on the aliases vc, bt, b, p and d (the case's departure, may be null). */
export const ALERT_COLUMNS = `vc.id, vc.kind, vc.status, vc.visa_no, vc.enter_by, vc.max_stay_days, vc.entered_on, vc.exited_on, vc.evisa_attachment_id,
       bt.status AS traveller_status, b.status AS booking_status, b.ref AS booking_ref, b.branch_id,
       p.first_name, p.last_name,
       coalesce(d.departs_on, b.travel_start) AS travel_start, coalesce(d.returns_on, b.travel_end) AS travel_end,
       d.visa_deadline, d.status AS departure_status`;

export const CASE_FROM = `FROM visa_case vc
    JOIN booking_traveller bt ON bt.id = vc.booking_traveller_id
    JOIN booking b ON b.id = bt.booking_id
    JOIN person p ON p.id = bt.person_id
    LEFT JOIN departure d ON d.id = vc.departure_id`;

/**
 * The day the stay is counted from: the day the traveller entered, once known. Before that, the day the group
 * leaves, or the last day of entry when it is earlier (then the visa cannot be used on the trip as planned).
 */
function stayStart(c: Row): string | null {
  if (c.entered_on) return c.entered_on;
  if (c.travel_start && c.enter_by) return c.enter_by < c.travel_start ? c.enter_by : c.travel_start;
  return c.travel_start ?? c.enter_by ?? null;
}

export function caseWarnings(c: Row, today: string): CaseWarning[] {
  if (c.status === 'cancelled' || c.status === 'rejected') return [];
  if (!isLiveTraveller(c.traveller_status, c.booking_status)) return [];
  const warnings: CaseWarning[] = [];
  if (c.enter_by && c.travel_start && !c.entered_on && c.enter_by < c.travel_start) {
    warnings.push({ code: 'enter_by_before_departure', message: `The visa must be used by ${c.enter_by}, before the departure on ${c.travel_start}.` });
  }
  const from = stayStart(c);
  if (c.max_stay_days && c.travel_end && from && !c.exited_on) {
    const lastDay = addDays(from, c.max_stay_days);
    if (c.travel_end > lastDay) {
      warnings.push({ code: 'stay_exceeds_visa', message: `The visa allows ${c.max_stay_days} days from ${from} (until ${lastDay}); the return is on ${c.travel_end}.` });
    }
  }
  if (
    c.visa_deadline &&
    (NOT_SUBMITTED_STATUSES as readonly string[]).includes(c.status) &&
    c.departure_status !== 'cancelled' &&
    c.departure_status !== 'completed' &&
    daysBetween(today, c.visa_deadline) <= VISA_DEADLINE_NEAR_DAYS
  ) {
    const days = daysBetween(today, c.visa_deadline);
    warnings.push({ code: 'visa_deadline_near', message: days < 0 ? `The visa deadline (${c.visa_deadline}) has passed and this request is not submitted.` : `The visa deadline (${c.visa_deadline}) is in ${days} day(s) and this request is not submitted.` });
  }
  // An Umrah visa is an electronic paper: the pilgrim travels with its print, so the file must be on the case before
  // the group leaves. Once the traveller has crossed the border, or the trip is over, nobody needs it any more.
  if (c.kind === 'umrah' && c.status === 'approved' && !c.evisa_attachment_id && !c.entered_on && !['departed', 'completed', 'cancelled'].includes(c.departure_status)) {
    warnings.push({ code: 'evisa_missing', message: 'The visa is approved but its e-visa file is not on the case yet.' });
  }
  return warnings;
}

const ALERT_TITLE: Record<AlertKind, string> = {
  enter_by_before_departure: 'Visa à utiliser avant le départ',
  stay_exceeds_visa: 'Séjour plus long que le visa',
};

function alertDetail(kind: AlertKind, c: Row): string {
  const visa = `visa ${c.kind}${c.visa_no ? ` n° ${c.visa_no}` : ''}`;
  if (kind === 'enter_by_before_departure') return `Le ${visa} doit être utilisé au plus tard le ${c.enter_by}, or le départ est prévu le ${c.travel_start}. Faire corriger le visa ou la date.`;
  return `Le ${visa} autorise ${c.max_stay_days} jours de séjour, or le retour est prévu le ${c.travel_end}. Faire prolonger le visa ou avancer le retour.`;
}

/** Raises the work items the warnings of these cases call for, and closes those whose cause is gone. */
export async function applyAlerts(ctx: WorkCtx, cases: Row[], today: string): Promise<void> {
  if (cases.length === 0) return;
  const open = await ctx.db.query<{ kind: string; entity_id: string }>(
    `SELECT kind, entity_id FROM work_item WHERE status = 'open' AND kind = ANY($1::text[]) AND entity_id = ANY($2::uuid[])`,
    [ALERT_KINDS as readonly string[], cases.map((c) => c.id)],
  );
  const isOpen = new Set(open.map((w) => `${w.kind}:${w.entity_id}`));
  const toClose: Record<AlertKind, string[]> = { enter_by_before_departure: [], stay_exceeds_visa: [] };
  for (const c of cases) {
    const codes = new Set(caseWarnings(c, today).map((w) => w.code));
    for (const kind of ALERT_KINDS) {
      const key = `${kind}:${c.id}`;
      if (codes.has(kind) && !isOpen.has(key)) {
        await raiseWorkItem(ctx.db, {
          kind,
          title: `${ALERT_TITLE[kind]} : ${displayName(c)} (${c.booking_ref})`,
          detail: alertDetail(kind, c),
          entity_type: 'visa_case',
          entity_id: c.id,
          branch_id: c.branch_id ?? null,
          priority: 'high',
          created_by: ctx.userId,
        });
      } else if (!codes.has(kind) && isOpen.has(key)) {
        toClose[kind].push(c.id);
      }
    }
  }
  for (const kind of ALERT_KINDS) {
    if (toClose[kind].length === 0) continue;
    await ctx.db.exec(`UPDATE work_item SET status = 'done', done_by = $3, done_at = now() WHERE kind = $1 AND entity_id = ANY($2::uuid[]) AND status = 'open'`, [kind, toClose[kind], ctx.userId]);
  }
}

/** The same, for the cases a condition on vc, bt, b, p, d selects. Only cases that carry a window or an open alert are read. */
export async function refreshAlerts(ctx: WorkCtx, where: string, params: unknown[]): Promise<void> {
  const cases = await ctx.db.query(
    `SELECT ${ALERT_COLUMNS}
     ${CASE_FROM}
     WHERE (${where})
       AND (vc.enter_by IS NOT NULL OR vc.max_stay_days IS NOT NULL
            OR EXISTS (SELECT 1 FROM work_item wi WHERE wi.entity_id = vc.id AND wi.status = 'open' AND wi.kind = ANY($${params.length + 1}::text[])))`,
    [...params, ALERT_KINDS as readonly string[]],
  );
  if (cases.length > 0) await applyAlerts(ctx, cases, await agencyToday(ctx.db, ctx.agencyId));
}

/**
 * The hourly job. A warning depends on the dates of the trip, and those belong to other modules: when a departure is
 * moved, nothing tells this module. So the work items of every trip not long over are brought back in line here.
 * The cut-off is deliberately loose (the server's day, a month of margin): it only keeps old trips out of the scan.
 */
export async function refreshTripAlerts(ctx: WorkCtx): Promise<void> {
  await refreshAlerts(ctx, 'coalesce(d.returns_on, b.travel_end, current_date) >= current_date - 30', []);
}
