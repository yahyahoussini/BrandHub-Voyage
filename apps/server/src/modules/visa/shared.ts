// Pieces every part of the visa module uses: who really travels, branch limits, the agency's own "today".
import type { Db, Row } from '../../core/db';
import { notFound } from '../../core/errors';
import type { Ctx } from '../../core/http';

/** Bookings whose travellers really travel. Documents, visas and manifests are prepared for these only. */
export const LIVE_BOOKING_STATUSES = ['confirmed', 'completed'] as const;
/** SQL condition on the aliases bt (booking_traveller) and b (booking). */
export const LIVE_TRAVELLER_SQL = `bt.status = 'active' AND b.status IN ('confirmed','completed')`;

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

/** Today in the agency's own time zone: a deadline is "today" in Casablanca, not in UTC. */
export async function agencyToday(db: Db): Promise<string> {
  const today = await db.scalar<string>(`SELECT (now() AT TIME ZONE timezone)::date FROM agency WHERE id = $1`, [db.agencyId]);
  if (!today) throw notFound('Agency');
  return today;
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

/** Splits `?ids=a,b,c` into distinct values. */
export function splitIds(value: string): string[] {
  return [...new Set(value.split(',').map((s) => s.trim()).filter(Boolean))];
}
