// The rules that say no: when a departure sells, how many seats are left, one seat per person, and what a cancellation keeps.
import { percentOf } from '@voyage/shared';
import type { Db } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import type { Ctx } from '../../core/http';
import { daysBetween } from './dates';
import type { BookingRow, DepartureRow, TravellerRow } from './types';

/** A new sale (a new file, a new hold of seats by an option) is made only while the departure is open. */
export function assertDepartureSells(departure: DepartureRow): void {
  if (departure.status !== 'open') {
    throw ruleViolation('departure_not_open', `Departure ${departure.code} is not open for sale`, { departure_id: departure.id, departure_status: departure.status });
  }
}

/**
 * Changes to a file that already exists (travellers, room type, name change, lines, discount, confirmation). Free while
 * the departure is open; once it is closed or has left, only a holder of bookings.confirm may still correct a file.
 * Cancelling never passes through here: a file can always be cancelled.
 */
export function assertDepartureAcceptsChanges(ctx: Ctx, departure: DepartureRow): void {
  if (departure.status === 'open') return;
  if ((departure.status === 'closed' || departure.status === 'departed') && ctx.can('bookings.confirm')) return;
  throw ruleViolation('departure_not_open', `Departure ${departure.code} no longer accepts changes`, { departure_id: departure.id, departure_status: departure.status });
}

/** A confirmed file holds its seats for good, an option until it expires, a quote never. */
export function holdsSeats(booking: Pick<BookingRow, 'status' | 'option_expires_at'>, now: Date): boolean {
  if (booking.status === 'confirmed' || booking.status === 'completed') return true;
  return booking.status === 'option' && booking.option_expires_at !== null && new Date(booking.option_expires_at).getTime() > now.getTime();
}

/** Seats use beds: a child without bed or an infant does not count against the capacity. */
export function bedUsers(travellers: Pick<TravellerRow, 'occupancy' | 'status'>[]): number {
  return travellers.filter((t) => t.status === 'active' && t.occupancy > 0).length;
}

/** Beds held on the departure by every branch's confirmed files and unexpired options, leaving one file out. */
export async function seatsTaken(db: Db, departureId: string, exceptBookingId: string | null, now: Date): Promise<number> {
  const taken = await db.scalar<number>(
    `SELECT count(*)::int
     FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
     WHERE b.departure_id = $1 AND bt.status = 'active' AND bt.occupancy > 0
       AND ($2::uuid IS NULL OR b.id <> $2)
       AND (b.status IN ('confirmed', 'completed') OR (b.status = 'option' AND b.option_expires_at > $3))`,
    [departureId, exceptBookingId, now],
  );
  return taken ?? 0;
}

/** `bedsNeeded` is what the file would hold in total. The caller has locked the departure row. */
export async function assertCapacity(db: Db, departure: DepartureRow, exceptBookingId: string | null, bedsNeeded: number, now: Date): Promise<void> {
  if (departure.capacity === null || bedsNeeded <= 0) return;
  const taken = await seatsTaken(db, departure.id, exceptBookingId, now);
  const seatsLeft = Math.max(departure.capacity - taken, 0);
  if (bedsNeeded > seatsLeft) {
    throw ruleViolation('departure_full', `Only ${seatsLeft} seat(s) left on departure ${departure.code}`, {
      departure_id: departure.id,
      capacity: departure.capacity,
      taken,
      seats_left: seatsLeft,
      needed: bedsNeeded,
    });
  }
}

/** A person travels once per departure: no other live file (quote, option, confirmed, completed) may carry them as an active traveller. */
export async function assertNotAlreadyBooked(db: Db, departureId: string, personIds: string[], exceptBookingId: string | null): Promise<void> {
  if (personIds.length === 0) return;
  const clash = await db.maybeOne(
    `SELECT bt.person_id, b.id AS booking_id, b.ref, p.first_name, p.last_name
     FROM booking_traveller bt
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     WHERE b.departure_id = $1 AND b.status <> 'cancelled' AND bt.status = 'active'
       AND bt.person_id = ANY($2::uuid[]) AND ($3::uuid IS NULL OR b.id <> $3)
     ORDER BY b.created_at LIMIT 1`,
    [departureId, personIds, exceptBookingId],
  );
  if (clash) {
    throw ruleViolation('already_booked', `${clash.first_name} ${clash.last_name} already travels on this departure (file ${clash.ref})`, {
      person_id: clash.person_id,
      booking_id: clash.booking_id,
      booking_ref: clash.ref,
    });
  }
}

/** The departure's scale: each step applies at or inside its number of days before departure; the highest matching percent wins. */
export function scalePercent(policy: unknown, daysBefore: number): number {
  let percent = 0;
  for (const step of Array.isArray(policy) ? policy : []) {
    const days = Number(step?.days_before);
    const value = Number(step?.percent);
    if (!Number.isFinite(days) || !Number.isFinite(value)) continue;
    if (daysBefore <= days) percent = Math.max(percent, Math.min(Math.max(value, 0), 100));
  }
  return percent;
}

export interface FeeProposal {
  /** Days from today to the departure; null for a file without a departure. */
  days_before: number | null;
  percent: number;
  /** What the percent applies to. */
  base_minor: number;
  /** The fee the scale proposes. */
  fee_minor: number;
  /** The most the caller may keep. */
  max_fee_minor: number;
}

function scaleFor(booking: BookingRow, departure: DepartureRow | null, today: string): { days_before: number | null; percent: number } {
  if (!departure) return { days_before: null, percent: 0 };
  const daysBefore = daysBetween(today, departure.departs_on);
  // Nothing was contracted before confirmation, so the scale only bites on a confirmed file.
  return { days_before: daysBefore, percent: booking.status === 'confirmed' ? scalePercent(departure.cancellation_policy, daysBefore) : 0 };
}

/**
 * Cancelling the whole file. The scale applies to what is still sold (after discount); fees already kept for travellers
 * cancelled earlier stay due in full. A file without a departure proposes 0. Before confirmation nothing can be kept.
 */
export function proposeFileFee(booking: BookingRow, departure: DepartureRow | null, sale: { sale_minor: number; penalties_minor: number }, today: string): FeeProposal {
  const scale = scaleFor(booking, departure, today);
  const base = Math.max(sale.sale_minor - booking.discount_minor, 0);
  const max = booking.status === 'confirmed' ? booking.total_minor : 0;
  const fee = Math.min(percentOf(base, scale.percent * 100) + (booking.status === 'confirmed' ? sale.penalties_minor : 0), max);
  return { ...scale, base_minor: base, fee_minor: fee, max_fee_minor: max };
}

/** Cancelling one traveller: the same scale on that traveller's price, capped by what their own lines are worth. */
export function proposeTravellerFee(booking: BookingRow, departure: DepartureRow | null, traveller: TravellerRow, ownLinesMinor: number, today: string): FeeProposal {
  const scale = scaleFor(booking, departure, today);
  const max = booking.status === 'confirmed' ? ownLinesMinor : 0;
  const fee = Math.min(percentOf(traveller.price_minor, scale.percent * 100), max);
  return { ...scale, base_minor: traveller.price_minor, fee_minor: fee, max_fee_minor: max };
}

export function assertFeeAllowed(feeMinor: number, proposal: FeeProposal): void {
  if (feeMinor > proposal.max_fee_minor) {
    throw ruleViolation('fee_too_high', 'The cancellation fee cannot be more than what was sold', { fee_minor: feeMinor, max_fee_minor: proposal.max_fee_minor });
  }
}
