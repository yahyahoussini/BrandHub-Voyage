// Keeping rooming in step with the booking files. When travellers cancel or change, drafts drop the placements of the
// people who no longer travel; lists already published are kept as they were issued and a work item asks for a new version.
// The bookings hook calls syncDeparture for one file; POST /departures/:id/rooming/sync does the same for the whole
// departure, and the "changed since published" flag is computed on every read, so nothing depends on the hook.
import type { FastifyInstance } from 'fastify';
import type { Db, Row } from '../../core/db';
import { route, type WorkCtx, zIdParams } from '../../core/http';
import { type BookingEvent, onBookingEvent } from '../../domain/hooks';
import { raiseWorkItem, resolveWorkItems } from '../../domain/work-items';
import { usesBed } from './rules';
import { assertDepartureOpen, isLive, loadDeparture, loadPlanState, loadStay, type PlanState, refreshAutoTags } from './store';

export const WORK_ITEM_KIND = 'rooming_changed';

export interface Staleness {
  /** Placed on the plan and no longer travelling on the stay. */
  gone: string[];
  /** Travelling on the stay and in no room of the plan. */
  missing: string[];
  /** Placed, and now needs a bed they did not have (or the reverse): the fare type changed. */
  bed_changed: string[];
  changed: boolean;
}

/** What separates a plan from the travellers of today. */
export function staleness(state: PlanState): Staleness {
  const placed = new Set<string>();
  const gone: string[] = [];
  const bedChanged: string[] = [];
  for (const a of state.assignments) {
    const id = a.booking_traveller_id as string;
    placed.add(id);
    const t = state.travellers.get(id);
    if (!t || !state.eligibleIds.has(id)) gone.push(id);
    else if (a.uses_bed !== usesBed(t.pax_type)) bedChanged.push(id);
  }
  const missing = state.eligible.filter((t) => !placed.has(t.traveller_id)).map((t) => t.traveller_id);
  return { gone, missing, bed_changed: bedChanged, changed: gone.length + missing.length + bedChanged.length > 0 };
}

export interface SyncResult {
  /** Placements removed from drafts. */
  removed: number;
  /** Published lists that no longer match the travellers: [{ plan_id, stay_id, city, version }]. */
  stale_plans: Row[];
  work_item_id: string | null;
}

/**
 * Brings the departure's rooming in step with its files. With `bookingId`, drafts only drop that file's travellers.
 * Safe to repeat: a second run finds nothing to remove and the same work item.
 */
export async function syncDeparture(work: Pick<WorkCtx, 'db' | 'userId' | 'audit'>, departureId: string, bookingId?: string): Promise<SyncResult> {
  const db: Db = work.db;
  const result: SyncResult = { removed: 0, stale_plans: [], work_item_id: null };
  const plans = await db.query(`SELECT * FROM rooming_plan WHERE departure_id = $1 AND status <> 'superseded' ORDER BY stay_id, version`, [departureId]);
  if (plans.length === 0) return result;
  const departure = await db.get('departure', departureId, 'Departure');

  for (const plan of plans) {
    const state = await loadPlanState(db, { plan, stay: await loadStay(db, departureId, plan.stay_id), departure });
    if (plan.status === 'draft') {
      const leaving = state.assignments.filter((a) => {
        const t = state.travellers.get(a.booking_traveller_id);
        return !state.eligibleIds.has(a.booking_traveller_id) && (!bookingId || !t || t.booking_id === bookingId);
      });
      if (leaving.length > 0) {
        await db.exec('DELETE FROM room_assignment WHERE id = ANY($1::uuid[])', [leaving.map((a) => a.id)]);
        const gone = new Set(leaving.map((a) => a.id as string));
        state.assignments = state.assignments.filter((a) => !gone.has(a.id));
        await refreshAutoTags(db, state, leaving.map((a) => a.room_id as string));
        result.removed += leaving.length;
        await work.audit('rooming.travellers_removed', 'rooming_plan', plan.id, `${leaving.length} placement(s) removed from the draft: no longer travelling on this stay`, {
          traveller_ids: leaving.map((a) => a.booking_traveller_id),
        });
      }
      // A draft follows the fare type: a child who now pays for a bed takes one.
      await db.exec(
        `UPDATE room_assignment ra SET uses_bed = (bt.pax_type IN ('adult', 'child_with_bed'))
         FROM booking_traveller bt
         WHERE bt.id = ra.booking_traveller_id AND ra.plan_id = $1 AND ra.uses_bed <> (bt.pax_type IN ('adult', 'child_with_bed'))`,
        [plan.id],
      );
    } else if (isLive(plan.status) && staleness(state).changed) {
      result.stale_plans.push({ plan_id: plan.id, stay_id: plan.stay_id, city: state.stay.city, version: plan.version });
    }
  }

  if (result.stale_plans.length > 0) {
    const cities = [...new Set(result.stale_plans.map((p) => p.city as string))].join(', ');
    result.work_item_id = await raiseWorkItem(db, {
      kind: WORK_ITEM_KIND,
      title: `Rooming list to reissue: ${departure.code}`,
      detail: `Travellers changed since the rooming list was published (${cities}). Create a new version and publish it.`,
      entity_type: 'departure',
      entity_id: departure.id,
      branch_id: departure.branch_id ?? null,
      priority: 'high',
      created_by: work.userId,
    });
  } else {
    await resolveWorkItems(db, WORK_ITEM_KIND, departure.id, work.userId);
  }
  return result;
}

// What a file can do to a rooming list: lose travellers, change their tier or fare type, or gain a confirmed traveller.
const EVENTS: readonly BookingEvent[] = ['traveller_cancelled', 'cancelled', 'updated', 'confirmed'];

export function registerBookingHook(): void {
  onBookingEvent('rooming', async (work, bookingId, event) => {
    if (!EVENTS.includes(event)) return;
    const booking = await work.db.maybeOne('SELECT departure_id FROM booking WHERE id = $1', [bookingId]);
    if (!booking?.departure_id) return;
    await syncDeparture(work, booking.departure_id, bookingId);
  });
}

export function registerSyncRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/departures/:id/rooming/sync', permission: 'rooming.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      assertDepartureOpen(departure);
      return syncDeparture(ctx, departure.id);
    },
  });
}
