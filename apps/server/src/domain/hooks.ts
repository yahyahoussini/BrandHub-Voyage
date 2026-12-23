// How modules react to each other without importing each other.
// The bookings module announces what happened to a booking; other modules (commissions, visa, rooming, money)
// register a reaction when they load. Reactions run inside the same transaction as the change.
import type { Ctx, WorkCtx } from '../core/http';

export type BookingEvent =
  | 'created'
  | 'updated' // travellers, lines, discount or details changed
  | 'optioned'
  | 'confirmed'
  | 'traveller_cancelled'
  | 'cancelled'
  | 'completed'
  | 'payment_changed'; // a receipt, a void, a bounced cheque or a refund changed what is paid

type BookingHook = (ctx: WorkCtx, bookingId: string, event: BookingEvent) => Promise<void>;

const bookingHooks = new Map<string, BookingHook>();

/** Register (or replace) the reaction of one module. Call it at module load. */
export function onBookingEvent(moduleName: string, hook: BookingHook): void {
  bookingHooks.set(moduleName, hook);
}

/** Announce a change. Every registered reaction runs, in registration order, in the caller's transaction. A Ctx is a WorkCtx: pass it as is. */
export async function emitBookingEvent(ctx: WorkCtx, bookingId: string, event: BookingEvent): Promise<void> {
  for (const hook of bookingHooks.values()) await hook(ctx, bookingId, event);
}

// ── Selling seats on a departure, for modules other than bookings ──
// A list of travellers imported into the customers opens files on a departure. Prices, seats and the rule "one seat per
// person" are the bookings module's: it offers them here, and nobody else re-reads the price grid.

export interface SeatWish {
  pax_type: 'adult' | 'child_with_bed' | 'child_no_bed' | 'infant';
  /** Beds in the room (1 to 6); 0 for a traveller without a bed. */
  occupancy: number;
  tier_id?: string | null;
}

export interface DepartureLook {
  departure: { id: string; code: string; title: string; title_ar?: string | null; kind: string; status: string; departs_on: string; returns_on: string | null; currency: string; capacity: number | null };
  /** New files are opened only while the departure is open for sale. */
  sellable: boolean;
  tiers: { id: string; code: string; name: string }[];
  /** Beds still free; null when the departure has no limit. */
  seats_left: number | null;
  /** One answer per wish, in the order asked: the price of the seat, or why it cannot be sold. */
  seats: { price_minor: number | null; tier_id: string | null; problem: 'tier_missing' | 'tier_invalid' | 'not_sold' | null }[];
  /** Who, among the people asked about, already travels on this departure, and on which file. */
  booked: { person_id: string; booking_id: string; ref: string }[];
}

export interface DepartureFileWish {
  customer_person_id: string;
  travellers: ({ person_id: string } & SeatWish)[];
  source?: string;
  internal_notes?: string;
}

export interface DepartureDesk {
  /** What a traveller is on the price grid, from their age on the day of departure. Without a birth date: an adult. */
  paxType(birthDate: string | null, departsOn: string, withBed: boolean): SeatWish['pax_type'];
  /** What selling these seats to these people would give, without writing anything. */
  look(ctx: Ctx, departureId: string, wishes: SeatWish[], personIds: string[]): Promise<DepartureLook>;
  /** Opens a quote file on the departure, exactly as the bookings screen does. */
  open(ctx: Ctx, departureId: string, wish: DepartureFileWish): Promise<{ id: string; ref: string; total_minor: number }>;
}

let desk: DepartureDesk | null = null;

/** The bookings module offers its desk when it loads. */
export function offerDepartureDesk(offered: DepartureDesk): void {
  desk = offered;
}

export function departureDesk(): DepartureDesk {
  if (!desk) throw new Error('The bookings module has not offered its departure desk');
  return desk;
}
