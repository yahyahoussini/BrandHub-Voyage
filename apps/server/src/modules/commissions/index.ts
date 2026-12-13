// Module "commissions": partners, commission rules, the commissions of each booking file and their settlements.
// Routes are declared with route(app, …) from core/http. See docs/ENGINEERING.md and README.md in this folder.
import type { FastifyInstance } from 'fastify';
import { type BookingEvent, onBookingEvent } from '../../domain/hooks';
import { registerEntryRoutes } from './entries';
import { registerPartnerRoutes } from './partners';
import { registerRuleRoutes } from './rules';
import { registerSettlementRoutes } from './settlements';
import { syncBookingCommissions } from './sync';

/** What can change who earns, how much, or whether it is due yet. */
const EVENTS: ReadonlySet<BookingEvent> = new Set<BookingEvent>(['confirmed', 'updated', 'traveller_cancelled', 'cancelled', 'completed', 'payment_changed']);

// The same work as POST /bookings/:id/commissions/recompute, done by itself when a booking or its payments change.
onBookingEvent('commissions', async (ctx, bookingId, event) => {
  if (EVENTS.has(event)) await syncBookingCommissions(ctx, bookingId);
});

export default async function commissionsModule(app: FastifyInstance): Promise<void> {
  registerPartnerRoutes(app);
  registerRuleRoutes(app);
  registerEntryRoutes(app);
  registerSettlementRoutes(app);
}
