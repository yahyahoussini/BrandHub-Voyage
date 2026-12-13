// Reading and locking the booking row, and the checks every write starts with: branch scope, version, status.
import type { BookingStatus } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { conflict, notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx } from '../../core/http';
import type { BookingRow, DepartureRow, LineRow, TravellerRow } from './types';

/**
 * "Today" as the agency's calendar counts it (agency.timezone), like every other module: the cancellation scale, the
 * payment plan and "has the trip ended" must not flip a day early or late around midnight.
 */
export async function agencyToday(db: Db, agencyId: string): Promise<string> {
  return (await db.one<{ today: string }>(`SELECT to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS today FROM agency WHERE id = $1`, [agencyId], 'Agency')).today;
}

/**
 * The booking, if it exists in a branch the caller works in. A write passes `lock` so two people changing the same
 * file wait for each other, and `version` (when the client sent one) so a stale screen gets a 409 instead of overwriting.
 */
export async function loadBooking(ctx: Ctx, id: string, opts: { lock?: boolean; version?: number } = {}): Promise<BookingRow> {
  const params: unknown[] = [id];
  const scope = branchClause(ctx, 'b.branch_id', params);
  const row = await ctx.db.maybeOne<BookingRow>(`SELECT b.* FROM booking b WHERE b.id = $1${scope}${opts.lock ? ' FOR UPDATE OF b' : ''}`, params);
  if (!row) throw notFound('Booking');
  if (opts.version !== undefined && opts.version !== row.version) {
    throw conflict('This file was changed by someone else. Reload it and try again.', { current_version: row.version });
  }
  return row;
}

export function assertStatus(booking: BookingRow, allowed: BookingStatus[], action: string): void {
  if (!allowed.includes(booking.status)) {
    throw ruleViolation('bad_status', `A file in status "${booking.status}" cannot ${action}`, { status: booking.status, allowed });
  }
}

const COLUMN = /^[a-z_]+$/;

/**
 * Writes the booking row and moves its version. The increment is done by the database, not from the copy in hand,
 * because recomputeBookingTotal moves the version too and may have run since the row was read.
 */
export async function touchBooking(db: Db, bookingId: string, patch: Row = {}): Promise<BookingRow> {
  const columns = Object.keys(patch).filter((k) => patch[k] !== undefined);
  for (const column of columns) if (!COLUMN.test(column)) throw new Error(`Unsafe booking column: ${column}`);
  const sets = [...columns.map((c, i) => `"${c}" = $${i + 2}`), 'version = version + 1'];
  return db.one<BookingRow>(`UPDATE booking SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [bookingId, ...columns.map((c) => patch[c])], 'Booking');
}

export async function loadDeparture(db: Db, id: string, lock = false): Promise<DepartureRow> {
  // Locking the departure serialises everything that takes or frees a seat on it.
  return db.one<DepartureRow>(`SELECT * FROM departure WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id], 'Departure');
}

export async function activeTravellers(db: Db, bookingId: string): Promise<TravellerRow[]> {
  return db.query<TravellerRow>(`SELECT * FROM booking_traveller WHERE booking_id = $1 AND status = 'active' ORDER BY created_at, id`, [bookingId]);
}

export async function loadTraveller(db: Db, bookingId: string, travellerId: string): Promise<TravellerRow> {
  return db.one<TravellerRow>('SELECT * FROM booking_traveller WHERE id = $1 AND booking_id = $2', [travellerId, bookingId], 'Traveller');
}

export async function loadLine(db: Db, bookingId: string, lineId: string): Promise<LineRow> {
  return db.one<LineRow>('SELECT * FROM booking_line WHERE id = $1 AND booking_id = $2', [lineId, bookingId], 'Line');
}

export async function nextSortOrder(db: Db, bookingId: string): Promise<number> {
  return (await db.scalar<number>('SELECT coalesce(max(sort_order), -1) + 1 FROM booking_line WHERE booking_id = $1', [bookingId])) ?? 0;
}

export interface SaleTotals {
  /** Live lines the customer is charged for, penalties apart: the base of discounts and of the cancellation scale. */
  sale_minor: number;
  /** Fees already kept for travellers who cancelled. */
  penalties_minor: number;
  lines: number;
}

export async function liveSaleTotal(db: Db, bookingId: string): Promise<SaleTotals> {
  return db.one<SaleTotals>(
    `SELECT coalesce(sum(total_minor) FILTER (WHERE kind <> 'penalty'), 0)::bigint AS sale_minor,
            coalesce(sum(total_minor) FILTER (WHERE kind = 'penalty'), 0)::bigint AS penalties_minor,
            (count(*) FILTER (WHERE kind <> 'penalty'))::int AS lines
     FROM booking_line WHERE booking_id = $1 AND status <> 'cancelled'`,
    [bookingId],
  );
}

/**
 * Ids sent by the client are checked through the tenant connection before they are stored: a foreign key alone would
 * also accept another agency's record, because the database checks references without row-level security.
 */
export async function checkFileReferences(
  ctx: Ctx,
  refs: { customer_person_id?: string | null; organisation_id?: string | null; partner_id?: string | null; sales_user_id?: string | null; lead_id?: string | null },
): Promise<void> {
  if (refs.customer_person_id) await ctx.db.get('person', refs.customer_person_id, 'Customer');
  if (refs.organisation_id) await ctx.db.get('organisation', refs.organisation_id, 'Organisation');
  if (refs.lead_id) await ctx.db.get('lead', refs.lead_id, 'Lead');
  if (refs.partner_id) {
    const partner = await ctx.db.get('partner', refs.partner_id, 'Partner');
    if (!partner.is_active) throw ruleViolation('partner_inactive', 'This partner is archived', { partner_id: partner.id });
  }
  if (refs.sales_user_id) {
    const user = await ctx.db.get('app_user', refs.sales_user_id, 'User');
    if (!user.is_active) throw ruleViolation('user_inactive', 'This user is disabled', { user_id: user.id });
  }
}
