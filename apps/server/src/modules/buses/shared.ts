// Pieces the bus routes share: the departure and its lock, the travellers who really travel, the legs a bus can serve
// (the whole trip, or one stay), and the buses of a departure with their passengers.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, zId } from '../../core/http';

// A module never imports another module's files (docs/ENGINEERING.md): the few departure and traveller rules the
// buses need are restated here, from the same tables.

/** Travellers who really travel: an active traveller of a confirmed or completed booking (aliases bt and b). */
export const LIVE_TRAVELLER_SQL = `bt.status = 'active' AND b.status IN ('confirmed','completed')`;

/** `/departures/:id/buses/:partId` */
export const zPartParams = z.object({ id: zId, partId: zId });

/** The departure, or 404 when it is another agency's or belongs to a branch this user does not work in. */
export async function loadDeparture(ctx: Ctx, id: string, lock: 'read' | 'edit' = 'read'): Promise<Row> {
  const params: unknown[] = [id];
  const departure = await ctx.db.maybeOne(
    `SELECT d.* FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}${lock === 'edit' ? ' FOR NO KEY UPDATE' : ''}`,
    params,
  );
  if (!departure) throw notFound('Departure');
  return departure;
}

/**
 * The departure locked for a change to its buses: every change of a bus or a seat of one departure waits for the one
 * before, so the rule "one bus per leg" holds without a database constraint. A completed or cancelled departure no
 * longer changes.
 */
export async function editableDeparture(ctx: Ctx, id: string): Promise<Row> {
  const departure = await loadDeparture(ctx, id, 'edit');
  if (departure.status === 'completed' || departure.status === 'cancelled') {
    throw ruleViolation('departure_locked', `This departure is ${departure.status}: it can no longer be changed.`, { status: departure.status });
  }
  return departure;
}

/** A patch without the keys the client did not send. */
export function sent(patch: Row): Row {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

/** The keys of a patch that really change the stored row (all plain values in this table). */
export function changedKeys(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined && before[k] !== patch[k]);
}

export function pick(row: Row, keys: string[]): Row {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

/** The legs a bus can serve: the stays of the departure (a bus with no stay serves the whole trip). */
export function listStays(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT st.id, st.seq, st.city, to_char(st.check_in, 'YYYY-MM-DD') AS check_in, to_char(st.check_out, 'YYYY-MM-DD') AS check_out,
            st.tier_id, tier.name AS tier_name, h.name AS hotel_name
     FROM departure_stay st
     LEFT JOIN departure_tier tier ON tier.id = st.tier_id
     LEFT JOIN hotel h ON h.id = st.hotel_id
     WHERE st.departure_id = $1
     ORDER BY st.seq, st.check_in, st.id`,
    [departureId],
  );
}

/** Every traveller who really travels on the departure, in the order of the lists: group, booking file, then the lead traveller, adults, names. */
export function listTravellers(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT bt.id, bt.person_id, b.id AS booking_id, b.ref AS booking_ref, bt.pax_type,
            p.first_name, p.last_name, p.first_name_ar, p.last_name_ar,
            coalesce(bt.tier_id, b.tier_id) AS tier_id,
            bt.departure_group_id AS group_id, g.name AS group_name, g.name_ar AS group_name_ar
     FROM booking_traveller bt
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN departure_group g ON g.id = bt.departure_group_id
     WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
     ORDER BY g.sort_order NULLS LAST, lower(g.name) NULLS LAST, b.ref, bt.is_lead DESC, (bt.pax_type <> 'adult'), lower(p.last_name), lower(p.first_name), bt.id`,
    [departureId],
  );
}

/** The buses of a departure, with the leg they serve, the guide on board and how many travellers ride them. */
export function listBuses(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT bu.id, bu.departure_id, bu.stay_id, bu.label, bu.label_ar, bu.company, bu.plate, bu.capacity, bu.driver_name, bu.driver_phone,
            bu.guide_staff_id, bu.notes, bu.sort_order, bu.created_at, bu.updated_at,
            st.city AS stay_city, to_char(st.check_in, 'YYYY-MM-DD') AS stay_check_in, to_char(st.check_out, 'YYYY-MM-DD') AS stay_check_out,
            coalesce(gs.full_name, gu.full_name, nullif(concat_ws(' ', gp.first_name, gp.last_name), '')) AS guide_name,
            gs.role AS guide_role, gs.phone AS guide_phone,
            (SELECT count(*)::int FROM bus_seat bs JOIN booking_traveller bt ON bt.id = bs.booking_traveller_id JOIN booking b ON b.id = bt.booking_id
              WHERE bs.bus_id = bu.id AND ${LIVE_TRAVELLER_SQL}) AS passenger_count
     FROM departure_bus bu
     LEFT JOIN departure_stay st ON st.id = bu.stay_id
     LEFT JOIN departure_staff gs ON gs.id = bu.guide_staff_id
     LEFT JOIN app_user gu ON gu.id = gs.user_id
     LEFT JOIN person gp ON gp.id = gs.person_id
     WHERE bu.departure_id = $1
     ORDER BY st.seq NULLS FIRST, bu.sort_order, lower(bu.label), bu.id`,
    [departureId],
  );
}

/** Who rides which bus of the departure (travellers who really travel only), seat by seat. */
export function listSeats(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT bs.id, bs.bus_id, bs.seat_no, bs.booking_traveller_id AS traveller_id, bu.stay_id
     FROM bus_seat bs
     JOIN departure_bus bu ON bu.id = bs.bus_id
     JOIN booking_traveller bt ON bt.id = bs.booking_traveller_id
     JOIN booking b ON b.id = bt.booking_id
     WHERE bu.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
     ORDER BY bs.seat_no NULLS LAST, bs.created_at, bs.id`,
    [departureId],
  );
}

/** The people on the departure's team, for the guide on board. */
export function listStaff(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT st.id, st.role, st.phone,
            coalesce(st.full_name, u.full_name, nullif(concat_ws(' ', p.first_name, p.last_name), '')) AS name
     FROM departure_staff st
     LEFT JOIN app_user u ON u.id = st.user_id
     LEFT JOIN person p ON p.id = st.person_id
     WHERE st.departure_id = $1
     ORDER BY array_position(ARRAY['group_leader','mourchid','guide','doctor','assistant'], st.role), st.created_at, st.id`,
    [departureId],
  );
}

/** Two legs share travellers' time: the whole trip overlaps every stay; two stays are two different legs. */
export function legsOverlap(a: string | null, b: string | null): boolean {
  return a === null || b === null || a === b;
}

/** A traveller rides on a leg when they sleep there: a stay for every tier, or for the traveller's own tier. */
export function ridesOn(stay: Row | null, traveller: Row): boolean {
  return stay === null || stay.tier_id === null || stay.tier_id === traveller.tier_id;
}

export function travellerName(t: Row): string {
  return `${t.last_name ?? ''} ${t.first_name ?? ''}`.trim();
}
