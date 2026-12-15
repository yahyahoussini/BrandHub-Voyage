// Pieces the pilgrim's pack routes share: the travellers who really travel on a departure, its groups and days,
// and the readiness checks shown before a pack is issued.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, zId } from '../../core/http';

// A module never imports another module's files (docs/ENGINEERING.md): the few departure and traveller rules the pack
// needs are restated here, from the same tables.

/** Travellers who really travel: an active traveller of a confirmed or completed booking (aliases bt and b). */
export const LIVE_TRAVELLER_SQL = `bt.status = 'active' AND b.status IN ('confirmed','completed')`;

/** The joins every traveller query starts from: bt, b, p and d. */
export const TRAVELLER_FROM = `FROM booking_traveller bt
    JOIN booking b ON b.id = bt.booking_id
    JOIN person p ON p.id = bt.person_id
    LEFT JOIN departure d ON d.id = b.departure_id`;

/** `/departures/:id/<parts>/:partId` */
export const zPartParams = z.object({ id: zId, partId: zId });
export const zSortOrder = z.number().int().min(0).max(10_000);

/** The departure, or 404 when it is another agency's or belongs to a branch this user does not work in. */
export async function loadDeparture(ctx: Ctx, id: string, lock: 'read' | 'edit' = 'read'): Promise<Row> {
  const params: unknown[] = [id];
  const departure = await ctx.db.maybeOne(`SELECT d.* FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}${lock === 'edit' ? ' FOR NO KEY UPDATE' : ''}`, params);
  if (!departure) throw notFound('Departure');
  return departure;
}

/** The departure locked for a change to its groups, days or packs. A completed or cancelled one no longer changes. */
export async function editableDeparture(ctx: Ctx, id: string): Promise<Row> {
  const departure = await loadDeparture(ctx, id, 'edit');
  if (departure.status === 'completed' || departure.status === 'cancelled') {
    throw ruleViolation('departure_locked', `This departure is ${departure.status}: it can no longer be changed.`, { status: departure.status });
  }
  return departure;
}

/** A group or a day of this departure, or 404. */
export async function loadChild(db: Db, table: 'departure_group' | 'departure_day', departureId: string, id: string, what: string): Promise<Row> {
  return db.one(`SELECT * FROM ${table} WHERE id = $1 AND departure_id = $2`, [id, departureId], what);
}

/** A patch without the keys the client did not send. */
export function sent(patch: Row): Row {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

/** The keys of a patch that really change the stored row (all plain values in these tables). */
export function changedKeys(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined && before[k] !== patch[k]);
}

/** Only the keys named. */
export function pick(row: Row, keys: string[]): Row {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

/** The staff roles that lead travellers: a badge names one of them when the traveller's group has no guide of its own. */
export const LEADING_ROLES = ['guide', 'mourchid', 'group_leader'] as const;

/** The traveller's photo: the primary photo document with a file, otherwise the newest one. */
export const PHOTO_SQL = `SELECT pd.attachment_id FROM person_document pd
     WHERE pd.person_id = bt.person_id AND pd.kind = 'photo' AND pd.attachment_id IS NOT NULL
     ORDER BY pd.is_primary DESC, pd.created_at DESC, pd.id
     LIMIT 1`;

/** Every traveller who really travels on the departure, with what the pack prints about them. */
export function listPackTravellers(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT bt.id, bt.person_id, b.id AS booking_id, b.ref AS booking_ref, bt.pax_type,
            p.first_name, p.last_name, p.first_name_ar, p.last_name_ar,
            coalesce(bt.tier_id, b.tier_id) AS tier_id, tier.name AS tier_name,
            bt.departure_group_id AS group_id, g.name AS group_name, g.name_ar AS group_name_ar,
            photo.attachment_id AS photo_attachment_id
     ${TRAVELLER_FROM}
     LEFT JOIN departure_tier tier ON tier.id = coalesce(bt.tier_id, b.tier_id)
     LEFT JOIN departure_group g ON g.id = bt.departure_group_id
     LEFT JOIN LATERAL (${PHOTO_SQL}) photo ON true
     WHERE b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL}
     ORDER BY g.sort_order NULLS LAST, lower(g.name) NULLS LAST, lower(p.last_name), lower(p.first_name), bt.id`,
    [departureId],
  );
}

/** The groups of a departure with their guide and how many travellers are in each. */
export function listGroups(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT g.id, g.name, g.name_ar, g.guide_staff_id, g.sort_order, g.created_at, g.updated_at,
            coalesce(st.full_name, u.full_name, nullif(concat_ws(' ', gp.first_name, gp.last_name), '')) AS guide_name,
            st.role AS guide_role, st.phone AS guide_phone,
            (SELECT count(*)::int FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
              WHERE bt.departure_group_id = g.id AND ${LIVE_TRAVELLER_SQL}) AS traveller_count
     FROM departure_group g
     LEFT JOIN departure_staff st ON st.id = g.guide_staff_id
     LEFT JOIN app_user u ON u.id = st.user_id
     LEFT JOIN person gp ON gp.id = st.person_id
     WHERE g.departure_id = $1
     ORDER BY g.sort_order, lower(g.name), g.id`,
    [departureId],
  );
}

/** The programme, day by day. `date` is the calendar day: day 1 is the departure day. */
export function listDays(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT dd.id, dd.day_no, to_char(d.departs_on + (dd.day_no - 1), 'YYYY-MM-DD') AS date,
            dd.city, dd.title, dd.title_ar, dd.body, dd.body_ar, dd.created_at, dd.updated_at
     FROM departure_day dd JOIN departure d ON d.id = dd.departure_id
     WHERE dd.departure_id = $1
     ORDER BY dd.day_no`,
    [departureId],
  );
}

/** The people who lead or accompany the group, with the phone typed on their assignment (never a private one). */
export function listPackStaff(db: Db, departureId: string): Promise<Row[]> {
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

/** The hotel stays, each with the tier it is for (null: every tier). */
export function listPackStays(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT st.id, st.tier_id, st.seq, st.city, to_char(st.check_in, 'YYYY-MM-DD') AS check_in, to_char(st.check_out, 'YYYY-MM-DD') AS check_out,
            st.nights, st.meal_plan, h.name AS hotel_name, h.address AS hotel_address, h.map_url AS hotel_map_url
     FROM departure_stay st LEFT JOIN hotel h ON h.id = st.hotel_id
     WHERE st.departure_id = $1
     ORDER BY st.seq, st.check_in, st.id`,
    [departureId],
  );
}

export function listPackFlights(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT f.id, f.direction, f.seq, f.airline_name, f.flight_no, f.from_airport, f.to_airport, f.departs_at, f.arrives_at, f.baggage
     FROM departure_flight f
     WHERE f.departure_id = $1
     ORDER BY array_position(ARRAY['outbound','internal','return'], f.direction), f.seq, f.departs_at NULLS LAST, f.id`,
    [departureId],
  );
}

/** The stays a traveller sleeps in: those for every tier and those for the traveller's own tier. */
export function staysOf(stays: Row[], tierId: string | null): Row[] {
  return stays.filter((s) => s.tier_id === null || s.tier_id === tierId);
}

/** Who a badge names as the traveller's guide: the group's guide, otherwise the first person leading the departure. */
export function guideOf(staff: Row[], groups: Row[], groupId: string | null): Row | null {
  const group = groupId ? groups.find((g) => g.id === groupId) : undefined;
  const own = group?.guide_staff_id ? staff.find((s) => s.id === group.guide_staff_id) : undefined;
  if (own) return own;
  return staff.find((s) => (LEADING_ROLES as readonly string[]).includes(s.role)) ?? null;
}

export interface PackWarning {
  code: string;
  count?: number;
}

/**
 * What is missing for a pack worth printing. None of it stops the issue: the agency may print badges before every
 * photo has arrived, and print again later.
 */
export function packWarnings(input: { travellers: Row[]; groups: Row[]; days: Row[]; staff: Row[]; stays: Row[]; agencyPhone: string | null; emergencyPhone: string | null; nights: number }): PackWarning[] {
  const warnings: PackWarning[] = [];
  const { travellers, groups, days, staff, stays } = input;
  if (travellers.length === 0) warnings.push({ code: 'no_travellers' });
  const noPhoto = travellers.filter((t) => !t.photo_attachment_id).length;
  if (noPhoto > 0) warnings.push({ code: 'missing_photos', count: noPhoto });
  if (groups.length > 0) {
    const noGroup = travellers.filter((t) => !t.group_id).length;
    if (noGroup > 0) warnings.push({ code: 'travellers_without_group', count: noGroup });
  }
  const leaders = staff.filter((s) => (LEADING_ROLES as readonly string[]).includes(s.role));
  if (leaders.length === 0) warnings.push({ code: 'no_guide' });
  const noPhone = leaders.filter((s) => !s.phone).length;
  if (noPhone > 0) warnings.push({ code: 'guide_without_phone', count: noPhone });
  if (stays.length === 0) warnings.push({ code: 'no_hotels' });
  const noAddress = stays.filter((s) => !s.hotel_name || !s.hotel_address).length;
  if (noAddress > 0) warnings.push({ code: 'hotel_without_address', count: noAddress });
  if (days.length === 0) warnings.push({ code: 'no_programme' });
  const outside = days.filter((d) => d.day_no > input.nights + 1).length;
  if (outside > 0) warnings.push({ code: 'days_outside_trip', count: outside });
  if (!input.agencyPhone) warnings.push({ code: 'no_agency_phone' });
  if (!input.emergencyPhone) warnings.push({ code: 'no_emergency_phone' });
  return warnings;
}
