// Pieces the departure-day routes share: the departure and its lock, the travellers who really travel with what the
// guide needs about each (phones, rooms, buses, passport), the time a mark was made on a phone, and short texts.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, zDateTime, zId } from '../../core/http';

// A module never imports another module's files (docs/ENGINEERING.md): the few departure and traveller rules the
// field screens need are restated here, from the same tables.

/** Travellers who really travel: an active traveller of a confirmed or completed booking (aliases bt and b). */
export const LIVE_TRAVELLER_SQL = `bt.status = 'active' AND b.status IN ('confirmed','completed')`;

/** `/departures/:id/<part>/:partId` */
export const zPartParams = z.object({ id: zId, partId: zId });

export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give the hour as HH:MM');

/** Optional short text: blank means none. */
export function optText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));
}

/**
 * When a mark was made. A phone on a weak connection sends its marks late, with the time they were made; that time is
 * kept if it is within the last 48 hours and not ahead of the server by more than 5 minutes. Without it, now.
 */
export const zAt = zDateTime.optional();
export function markTime(ctx: Ctx, at: string | undefined): Date {
  if (!at) return ctx.now;
  const when = new Date(at);
  const now = ctx.now.getTime();
  if (when.getTime() > now + 5 * 60_000 || when.getTime() < now - 48 * 3_600_000) {
    throw ruleViolation('time_out_of_range', 'A mark can be sent up to 48 hours after it was made, and not ahead of the clock.', { at });
  }
  return when;
}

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

/** The departure locked for a change of its departure day. A completed or cancelled departure no longer changes. */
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

export function travellerName(t: Row): string {
  return [String(t.last_name ?? '').toUpperCase(), t.first_name].filter(Boolean).join(' ');
}

/**
 * Every traveller who really travels, with what the guide needs: both names, file, group, the traveller's phone and
 * the file's contact phone (a child has none of their own), the stays they sleep in. Order of the lists: group, file,
 * lead traveller first, adults, names.
 */
export function listTravellers(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT bt.id, bt.person_id, b.id AS booking_id, b.ref AS booking_ref, bt.pax_type, bt.is_lead, p.sex,
            p.first_name, p.last_name, p.first_name_ar, p.last_name_ar,
            coalesce(bt.tier_id, b.tier_id) AS tier_id,
            bt.departure_group_id AS group_id, g.name AS group_name, g.name_ar AS group_name_ar,
            p.phone,
            CASE WHEN cp.id IS DISTINCT FROM p.id THEN cp.phone END AS file_phone,
            CASE WHEN cp.id IS DISTINCT FROM p.id THEN nullif(concat_ws(' ', upper(cp.last_name), cp.first_name), '') END AS file_contact,
            ARRAY(SELECT st.id FROM departure_stay st WHERE st.departure_id = b.departure_id
                    AND (st.tier_id IS NULL OR st.tier_id = coalesce(bt.tier_id, b.tier_id)) ORDER BY st.seq, st.check_in, st.id) AS stay_ids
     FROM booking_traveller bt
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN person cp ON cp.id = b.customer_person_id
     LEFT JOIN departure_group g ON g.id = bt.departure_group_id
     WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
     ORDER BY g.sort_order NULLS LAST, lower(g.name) NULLS LAST, b.ref, bt.is_lead DESC, (bt.pax_type <> 'adult'), lower(p.last_name), lower(p.first_name), bt.id`,
    [departureId],
  );
}

/** The live travellers among `ids`, in that order, or a refusal naming the ones that are not on the departure. */
export async function travellersOf(db: Db, departureId: string, ids: string[]): Promise<Row[]> {
  const unique = [...new Set(ids)];
  const rows = await db.query(
    `SELECT bt.id, p.first_name, p.last_name FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id JOIN person p ON p.id = bt.person_id
     WHERE bt.id = ANY($1::uuid[]) AND b.departure_id = $2 AND ${LIVE_TRAVELLER_SQL}`,
    [unique, departureId],
  );
  const found = new Set(rows.map((r) => r.id));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length > 0) throw ruleViolation('traveller_not_on_departure', 'Some of these travellers do not travel on this departure.', { traveller_ids: missing });
  // In the order the client sent them, so answers and journal lines follow the screen.
  const byId = new Map(rows.map((r) => [r.id, r]));
  return unique.map((id) => byId.get(id)!);
}

/**
 * The room of each traveller per stay, from the rooming board: the hotel's room number when it is known, otherwise
 * the board's room name. For each stay the latest plan that is not superseded is read, and its status is given, so
 * the screen can say a draft may still change.
 */
export function listRooms(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT ra.booking_traveller_id AS traveller_id, rp.stay_id, coalesce(r.hotel_room_no, r.label) AS room, r.floor, rp.status AS plan_status
     FROM rooming_plan rp
     JOIN room_assignment ra ON ra.plan_id = rp.id
     JOIN room r ON r.id = ra.room_id
     WHERE rp.departure_id = $1 AND rp.status <> 'superseded'
       AND rp.version = (SELECT max(o.version) FROM rooming_plan o WHERE o.stay_id = rp.stay_id AND o.status <> 'superseded')`,
    [departureId],
  );
}

/** Who rides which bus, seat by seat (travellers who really travel only). */
export function listRides(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT bs.booking_traveller_id AS traveller_id, bs.bus_id, bs.seat_no, bu.stay_id
     FROM bus_seat bs
     JOIN departure_bus bu ON bu.id = bs.bus_id
     JOIN booking_traveller bt ON bt.id = bs.booking_traveller_id
     JOIN booking b ON b.id = bt.booking_id
     WHERE bu.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}`,
    [departureId],
  );
}

/** Where each traveller's passport is, from its custody record (the visa desk records the moves). */
export function listPassports(db: Db, personIds: string[]): Promise<Row[]> {
  return db.query('SELECT person_id, holder, last_action, last_at FROM v_passport_location WHERE person_id = ANY($1::uuid[])', [personIds]);
}

/** HH:MM from a stored time. */
export const hhmm = (value: unknown): string | null => (value === null || value === undefined ? null : String(value).slice(0, 5));

/** A roll call with its counts: expected, here, absent (the rest still waiting). */
export const ROLL_CALL_SUMMARY_SQL = `
  SELECT rc.id, rc.kind, rc.label, rc.bus_id, rc.started_at, rc.closed_at, su.full_name AS started_by_name,
         (SELECT count(*)::int FROM roll_call_entry e WHERE e.roll_call_id = rc.id) AS expected,
         (SELECT count(*)::int FROM roll_call_entry e WHERE e.roll_call_id = rc.id AND e.status = 'here') AS here,
         (SELECT count(*)::int FROM roll_call_entry e WHERE e.roll_call_id = rc.id AND e.status = 'absent') AS absent
  FROM roll_call rc LEFT JOIN app_user su ON su.id = rc.started_by`;
