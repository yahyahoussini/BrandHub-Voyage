// How modules react to each other without importing each other.
// The bookings module announces what happened to a booking; other modules (commissions, visa, rooming, money)
// register a reaction when they load. Reactions run inside the same transaction as the change.
import type { WorkCtx } from '../core/http';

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
