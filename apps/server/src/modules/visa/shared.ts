// Pieces every part of the visa module uses: who really travels, branch limits, day arithmetic, small request helpers.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { badRequest, notFound } from '../../core/errors';
import { type Ctx, zId } from '../../core/http';

/** Bookings whose travellers really travel. Documents, visas and manifests are prepared for these only. */
export const LIVE_BOOKING_STATUSES = ['confirmed', 'completed'] as const;
/** SQL condition on the aliases bt (booking_traveller) and b (booking). */
export const LIVE_TRAVELLER_SQL = `bt.status = 'active' AND b.status IN ('confirmed','completed')`;

/** The joins every traveller query starts from: bt, b, p and d (null for a file without departure). */
export const TRAVELLER_FROM = `FROM booking_traveller bt
    JOIN booking b ON b.id = bt.booking_id
    JOIN person p ON p.id = bt.person_id
    LEFT JOIN departure d ON d.id = b.departure_id`;

export function isLiveTraveller(travellerStatus: string, bookingStatus: string): boolean {
  return travellerStatus === 'active' && (LIVE_BOOKING_STATUSES as readonly string[]).includes(bookingStatus);
}

/** A record without a branch belongs to every branch. */
export function inBranches(ctx: Pick<Ctx, 'branchIds'>, branchId: string | null | undefined): boolean {
  return !ctx.branchIds || !branchId || ctx.branchIds.includes(branchId);
}

export async function loadDeparture(ctx: Ctx, id: string): Promise<Row> {
  const departure = await ctx.db.get('departure', id, 'Departure');
  if (!inBranches(ctx, departure.branch_id)) throw notFound('Departure');
  return departure;
}

export async function loadBooking(ctx: Ctx, id: string): Promise<Row> {
  const booking = await ctx.db.get('booking', id, 'Booking');
  if (!inBranches(ctx, booking.branch_id)) throw notFound('Booking');
  return booking;
}

/** A traveller with the facts of the file and the person the screens always show beside it. */
export async function loadTraveller(ctx: Ctx, id: string): Promise<Row> {
  const traveller = await ctx.db.maybeOne(
    `SELECT bt.id, bt.booking_id, bt.person_id, bt.pax_type, bt.status, bt.tier_id,
            b.ref AS booking_ref, b.kind AS booking_kind, b.status AS booking_status, b.branch_id, b.departure_id,
            p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.sex, p.birth_date, p.nationality, p.phone
     ${TRAVELLER_FROM}
     WHERE bt.id = $1`,
    [id],
  );
  if (!traveller || !inBranches(ctx, traveller.branch_id)) throw notFound('Traveller');
  return { ...traveller, is_live: isLiveTraveller(traveller.status, traveller.booking_status) };
}

/** 'YYYY-MM-DD' plus a number of days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from one 'YYYY-MM-DD' to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Completed years between a birth date and a day. */
export function ageOn(birthDate: string, on: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [oy, om, od] = on.split('-').map(Number) as [number, number, number];
  return oy - by - (om < bm || (om === bm && od < bd) ? 1 : 0);
}

export function displayName(row: { first_name?: string | null; last_name?: string | null }): string {
  return [row.first_name, row.last_name].filter(Boolean).join(' ');
}

/**
 * The newest document of one kind a person has on file, as the body of a LATERAL join.
 * "Newest" is the one that expires last: a renewed passport replaces the old one without anyone deleting it.
 */
export function newestDocumentSql(personExpr: string, kindExpr: string): string {
  return `SELECT pd.id, pd.number, pd.expires_on, pd.issued_on, pd.issuing_country, pd.surname_latin, pd.given_names_latin
          FROM person_document pd
          WHERE pd.person_id = ${personExpr} AND pd.kind = ${kindExpr}
          ORDER BY pd.expires_on DESC NULLS LAST, pd.issued_on DESC NULLS LAST, pd.created_at DESC
          LIMIT 1`;
}

/** `?ids=a,b,c` as distinct uuids. Anything that is not a uuid is a 400, not a database error. */
export function parseIdList(value: string, max = 500): string[] {
  const ids = [...new Set(value.split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) throw badRequest('Give at least one id');
  if (ids.length > max) throw badRequest(`At most ${max} ids at a time`);
  for (const id of ids) if (!zId.safeParse(id).success) throw badRequest('ids must be a comma-separated list of ids');
  return ids;
}

/** `?status=a,b` checked against a closed list. */
export function parseEnumList<T extends string>(value: string | undefined, allowed: readonly T[], name: string): T[] | null {
  if (value === undefined || value === '') return null;
  const values = [...new Set(value.split(',').map((s) => s.trim()).filter(Boolean))];
  for (const v of values) if (!(allowed as readonly string[]).includes(v)) throw badRequest(`Unknown ${name}: ${v}`);
  return values as T[];
}

/** A patch without the keys the client did not send. */
export function sent(patch: Row): Row {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

/** The keys of a patch that really change the stored row (for the journal, and to skip writes that change nothing). */
export function changedKeys(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined && before[k] !== patch[k]);
}

/**
 * An id the client sent must be a row of this agency. The foreign key alone is not enough:
 * its check does not go through row-level security, so it would accept another agency's id.
 */
export async function mustExist(db: Db, table: string, id: string, what: string): Promise<Row> {
  const row = await db.find(table, id);
  if (!row) throw notFound(what);
  return row;
}

export const zExportFormat = z.enum(['json', 'csv']).default('json');
