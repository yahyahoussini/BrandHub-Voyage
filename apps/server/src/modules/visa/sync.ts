// Keeps the paper chain in step with who really travels: every active traveller of a confirmed file has the
// document checks the requirements ask for and the visa cases their trip needs; a traveller who left has neither.
// The same work runs when the bookings module announces a change and when someone presses "sync": it is safe to repeat.
import type { FastifyInstance } from 'fastify';
import { route, type WorkCtx, zIdParams } from '../../core/http';
import type { BookingEvent } from '../../domain/hooks';
import { raiseWorkItem } from '../../domain/work-items';
import { refreshAlerts } from './alerts';
import { byBooking, byDeparture, ensureChecks, pruneChecks, type TravellerFilter } from './checklist';
import { displayName, LIVE_BOOKING_STATUSES, LIVE_TRAVELLER_SQL, loadBooking, loadDeparture, TRAVELLER_FROM } from './shared';

export const VISA_KINDS = ['umrah', 'tourist', 'schengen', 'transit', 'other'] as const;

/** The to-do raised when a traveller left after their visa was granted: the visa itself has to be cancelled with the issuer. */
export const VISA_TO_CANCEL = 'visa_to_cancel';

const SYNC_CANCEL_REASON = 'Visa plus nécessaire : le voyageur ne part plus ou la prestation visa a été retirée';

// What a visa line asks for. `details.visa_kind` says it outright; otherwise the label is read for the two kinds that
// name themselves, an Umrah file means an Umrah visa, and anything else is a tourist visa.
const LINE_KIND_SQL = `CASE
      WHEN lower(btrim(bl.details->>'visa_kind')) IN ('umrah','tourist','schengen','transit','other') THEN lower(btrim(bl.details->>'visa_kind'))
      WHEN bl.label ~* 'schengen' THEN 'schengen'
      WHEN bl.label ~* 'transit' THEN 'transit'
      WHEN l.booking_kind IN ('umrah','umrah_service') THEN 'umrah'
      ELSE 'tourist' END`;

const LINE_COUNTRY_SQL = `CASE WHEN coalesce(bl.details->>'country', bl.details->>'destination_country') ~ '^[A-Za-z]{2}$'
      THEN upper(coalesce(bl.details->>'country', bl.details->>'destination_country')) END`;

/**
 * `wanted`: the visa cases the travellers of the filter need.
 * Every traveller of an Umrah departure needs an Umrah visa through the departure's Saudi company; a visa line on any
 * file asks for a case of its kind for the traveller it names, or for every traveller of the file when it names none.
 */
function wantedCte(where: string): string {
  return `live AS (
      SELECT bt.id AS traveller_id, bt.booking_id, b.kind AS booking_kind, b.departure_id, d.kind AS departure_kind,
             d.saudi_company_id, d.destination_country AS departure_country
      ${TRAVELLER_FROM}
      WHERE ${where} AND ${LIVE_TRAVELLER_SQL}
    ),
    line_cases AS (
      SELECT DISTINCT ON (l.traveller_id, k.kind) l.traveller_id, k.kind,
             coalesce(${LINE_COUNTRY_SQL}, CASE WHEN k.kind = 'umrah' THEN 'SA' ELSE l.departure_country::text END) AS destination_country,
             bl.supplier_id, l.departure_id, l.departure_kind
      FROM live l
      JOIN booking_line bl ON bl.booking_id = l.booking_id AND bl.kind = 'visa' AND bl.status <> 'cancelled'
                          AND (bl.traveller_id IS NULL OR bl.traveller_id = l.traveller_id)
      CROSS JOIN LATERAL (SELECT ${LINE_KIND_SQL} AS kind) k
      ORDER BY l.traveller_id, k.kind, (bl.traveller_id IS NULL), bl.sort_order, bl.created_at, bl.id
    ),
    wanted AS (
      SELECT l.traveller_id, 'umrah'::text AS kind, 'SA'::text AS destination_country, l.saudi_company_id AS supplier_id, l.departure_id, true AS from_departure
      FROM live l WHERE l.departure_kind = 'umrah'
      UNION ALL
      SELECT lc.traveller_id, lc.kind, lc.destination_country, lc.supplier_id, lc.departure_id, false
      FROM line_cases lc WHERE NOT (lc.departure_kind IS NOT DISTINCT FROM 'umrah' AND lc.kind = 'umrah')
    )`;
}

export interface SyncResult {
  /** Travellers who really travel among those looked at. */
  travellers: number;
  checks_created: number;
  checks_removed: number;
  visa_cases_created: number;
  visa_cases_reopened: number;
  visa_cases_cancelled: number;
  /** Granted visas of travellers who left: a work item asks someone to cancel each of them. */
  visa_cases_to_cancel: number;
}

export interface SyncTarget {
  entity_type: 'booking' | 'departure';
  entity_id: string;
  label: string;
}

function changedSomething(r: SyncResult, newToCancel: number): boolean {
  return r.checks_created + r.checks_removed + r.visa_cases_created + r.visa_cases_reopened + r.visa_cases_cancelled + newToCancel > 0;
}

/** Brings checks and visa cases of the travellers of the filter in line with who travels. Safe to repeat. */
export async function syncTravellers(ctx: WorkCtx, filter: TravellerFilter, target: SyncTarget): Promise<SyncResult> {
  const db = ctx.db;
  const travellers = (await db.scalar<number>(`SELECT count(*)::int ${TRAVELLER_FROM} WHERE ${filter.where} AND ${LIVE_TRAVELLER_SQL}`, filter.params)) ?? 0;
  const checksCreated = await ensureChecks(db, filter);
  const checksRemoved = await pruneChecks(db, filter);

  const n = filter.params.length;
  const created = await db.query<{ id: string }>(
    `WITH ${wantedCte(filter.where)}
     INSERT INTO visa_case (agency_id, booking_traveller_id, departure_id, kind, destination_country, supplier_id)
     SELECT $${n + 1}::uuid, w.traveller_id, w.departure_id, w.kind, w.destination_country, w.supplier_id FROM wanted w
     ON CONFLICT (booking_traveller_id, kind) DO NOTHING
     RETURNING id`,
    [...filter.params, ctx.agencyId],
  );

  // A case the sync itself closed when its traveller left starts again when they are back. One a person closed stays closed.
  const reopened = await db.query<{ id: string }>(
    `WITH ${wantedCte(filter.where)}
     UPDATE visa_case vc
     SET status = 'not_started', cancelled_at = NULL, cancelled_by = NULL, cancel_reason = NULL, cancel_source = NULL
     FROM wanted w
     WHERE vc.booking_traveller_id = w.traveller_id AND vc.kind = w.kind AND vc.status = 'cancelled' AND vc.cancel_source = 'sync'
     RETURNING vc.id`,
    filter.params,
  );

  // Until it is submitted, an Umrah case of a departure goes through the company the departure names today;
  // a case born from a visa line takes the line's supplier when it has none of its own.
  await db.exec(
    `WITH ${wantedCte(filter.where)}
     UPDATE visa_case vc
     SET supplier_id = w.supplier_id
     FROM wanted w
     WHERE vc.booking_traveller_id = w.traveller_id AND vc.kind = w.kind
       AND vc.status IN ('not_started','documents_pending','ready_to_submit')
       AND w.supplier_id IS NOT NULL AND vc.supplier_id IS DISTINCT FROM w.supplier_id
       AND (w.from_departure OR vc.supplier_id IS NULL)`,
    filter.params,
  );

  // The traveller is back while their granted visa was waiting to be cancelled: nothing to cancel any more.
  await db.exec(
    `WITH ${wantedCte(filter.where)}
     UPDATE work_item wi SET status = 'done', done_by = $${n + 1}, done_at = now()
     FROM visa_case vc
     JOIN wanted w ON w.traveller_id = vc.booking_traveller_id AND w.kind = vc.kind
     WHERE wi.kind = '${VISA_TO_CANCEL}' AND wi.entity_id = vc.id AND wi.status = 'open'`,
    [...filter.params, ctx.userId],
  );

  const unwanted = await db.query(
    `WITH ${wantedCte(filter.where)}
     SELECT vc.id, vc.status, vc.kind, vc.visa_no, b.ref AS booking_ref, b.branch_id, p.first_name, p.last_name
     FROM visa_case vc
     JOIN booking_traveller bt ON bt.id = vc.booking_traveller_id
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN departure d ON d.id = b.departure_id
     WHERE ${filter.where} AND vc.status NOT IN ('cancelled','rejected')
       AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.traveller_id = vc.booking_traveller_id AND w.kind = vc.kind)
     ORDER BY vc.id
     FOR UPDATE OF vc`,
    filter.params,
  );
  const granted = unwanted.filter((c) => c.status === 'approved');
  const toClose = unwanted.filter((c) => c.status !== 'approved');
  if (toClose.length > 0) {
    await db.exec(
      `UPDATE visa_case SET status = 'cancelled', cancelled_at = $2, cancelled_by = $3, cancel_reason = $4, cancel_source = 'sync' WHERE id = ANY($1::uuid[])`,
      [toClose.map((c) => c.id), ctx.now, ctx.userId, SYNC_CANCEL_REASON],
    );
    for (const c of toClose) {
      await ctx.audit('visa_case.status_changed', 'visa_case', c.id, `Visa ${c.kind} de ${displayName(c)} (${c.booking_ref}) : ${c.status} → cancelled`, {
        from: c.status,
        to: 'cancelled',
        cancel_source: 'sync',
      });
    }
  }
  // A granted visa is not ours to cancel silently: someone must cancel it with the issuer, then close the case.
  let newToCancel = 0;
  if (granted.length > 0) {
    const alreadyAsked = new Set(
      (await db.query<{ entity_id: string }>(`SELECT entity_id FROM work_item WHERE kind = '${VISA_TO_CANCEL}' AND status = 'open' AND entity_id = ANY($1::uuid[])`, [granted.map((c) => c.id)])).map(
        (r) => r.entity_id,
      ),
    );
    for (const c of granted) {
      if (alreadyAsked.has(c.id)) continue;
      newToCancel += 1;
      await raiseWorkItem(db, {
        kind: VISA_TO_CANCEL,
        title: `Visa accordé à annuler : ${displayName(c)} (${c.booking_ref})`,
        detail: `Le voyageur ne part plus alors que son visa ${c.kind}${c.visa_no ? ` n° ${c.visa_no}` : ''} est accordé. Faire annuler le visa, puis clôturer le dossier visa.`,
        entity_type: 'visa_case',
        entity_id: c.id,
        branch_id: c.branch_id ?? null,
        priority: 'high',
        created_by: ctx.userId,
      });
    }
  }
  for (const c of reopened) {
    await ctx.audit('visa_case.status_changed', 'visa_case', c.id, 'Dossier visa rouvert : le voyageur part de nouveau', { from: 'cancelled', to: 'not_started', by: 'sync' });
  }

  const result: SyncResult = {
    travellers,
    checks_created: checksCreated,
    checks_removed: checksRemoved,
    visa_cases_created: created.length,
    visa_cases_reopened: reopened.length,
    visa_cases_cancelled: toClose.length,
    visa_cases_to_cancel: granted.length,
  };
  if (changedSomething(result, newToCancel)) {
    await ctx.audit('visa.documents_synced', target.entity_type, target.entity_id, `${target.label} : pièces et visas alignés sur les voyageurs`, { ...result });
  }
  // Who travels and when may have changed what the visas already granted allow.
  await refreshAlerts(ctx, filter.where, filter.params);
  return result;
}

/**
 * The visa module's reaction to what happens to a booking. Everything it does is also reachable through
 * POST /bookings/:id/documents/sync and POST /departures/:id/documents/sync.
 */
export async function onBookingChanged(ctx: WorkCtx, bookingId: string, event: BookingEvent): Promise<void> {
  if (event !== 'confirmed' && event !== 'updated' && event !== 'traveller_cancelled' && event !== 'cancelled') return;
  const file = await ctx.db.maybeOne<{ ref: string; status: string; has_papers: boolean }>(
    `SELECT b.ref, b.status,
            (EXISTS (SELECT 1 FROM visa_case vc JOIN booking_traveller bt ON bt.id = vc.booking_traveller_id WHERE bt.booking_id = b.id)
             OR EXISTS (SELECT 1 FROM document_check dc JOIN booking_traveller bt ON bt.id = dc.booking_traveller_id WHERE bt.booking_id = b.id)) AS has_papers
     FROM booking b WHERE b.id = $1`,
    [bookingId],
  );
  if (!file) return;
  // A quote or an option that never had papers has nothing to align: most "updated" events end here.
  if (!(LIVE_BOOKING_STATUSES as readonly string[]).includes(file.status) && !file.has_papers) return;
  await syncTravellers(ctx, byBooking(bookingId), { entity_type: 'booking', entity_id: bookingId, label: `Dossier ${file.ref}` });
}

export function registerSyncRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/departures/:id/documents/sync', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return syncTravellers(ctx, byDeparture(departure.id), { entity_type: 'departure', entity_id: departure.id, label: `Départ ${departure.code}` });
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/documents/sync', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id);
      return syncTravellers(ctx, byBooking(booking.id), { entity_type: 'booking', entity_id: booking.id, label: `Dossier ${booking.ref}` });
    },
  });
}
