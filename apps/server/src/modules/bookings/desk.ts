// The departure desk: what the bookings module offers to modules that sell seats without being the bookings screen
// (today, the import of a departure's traveller list in crm). Declared in domain/hooks.ts.
import type { PaxType } from '@voyage/shared';
import type { Ctx } from '../../core/http';
import type { DepartureDesk, DepartureLook } from '../../domain/hooks';
import { createFile } from './file';
import { ageOn } from './dates';
import { ageBand, isNoBed } from './pricing';
import { seatsTaken } from './rules';
import { createBody } from './schemas';
import { loadDepartureContext, soleTierId } from './travellers';

export const departureDesk: DepartureDesk = {
  paxType(birthDate, departsOn, withBed) {
    const band = birthDate ? ageBand(ageOn(birthDate, departsOn)) : 'adult';
    if (band === 'infant') return 'infant';
    if (band === 'adult') return 'adult';
    return withBed ? 'child_with_bed' : 'child_no_bed';
  },

  async look(ctx: Ctx, departureId, wishes, personIds): Promise<DepartureLook> {
    const dc = await loadDepartureContext(ctx.db, departureId, false);
    const { departure } = dc;
    const sole = soleTierId(dc);
    const seats = wishes.map((wish) => {
      const tierId = wish.tier_id ?? sole;
      if (!tierId) return { price_minor: null, tier_id: null, problem: 'tier_missing' as const };
      if (!dc.tiers.has(tierId)) return { price_minor: null, tier_id: tierId, problem: 'tier_invalid' as const };
      const occupancy = isNoBed(wish.pax_type as PaxType) ? 0 : wish.occupancy;
      const price = dc.grid.price(tierId, occupancy, wish.pax_type as PaxType);
      return { price_minor: price, tier_id: tierId, problem: price === null ? ('not_sold' as const) : null };
    });
    const booked =
      personIds.length === 0
        ? []
        : await ctx.db.query<{ person_id: string; booking_id: string; ref: string }>(
            `SELECT DISTINCT ON (bt.person_id) bt.person_id, b.id AS booking_id, b.ref
             FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
             WHERE b.departure_id = $1 AND b.status <> 'cancelled' AND bt.status = 'active' AND bt.person_id = ANY($2::uuid[])
             ORDER BY bt.person_id, b.created_at`,
            [departure.id, personIds],
          );
    const taken = await seatsTaken(ctx.db, departure.id, null, ctx.now);
    return {
      departure: {
        id: departure.id,
        code: departure.code,
        title: departure.title,
        title_ar: departure.title_ar,
        kind: departure.kind,
        status: departure.status,
        departs_on: departure.departs_on,
        returns_on: departure.returns_on,
        currency: departure.currency,
        capacity: departure.capacity,
      },
      sellable: departure.status === 'open',
      tiers: [...dc.tiers.values()],
      seats_left: departure.capacity === null ? null : Math.max(departure.capacity - taken, 0),
      seats,
      booked,
    };
  },

  async open(ctx: Ctx, departureId, wish) {
    ctx.require('bookings.write');
    const departure = await ctx.db.one<{ kind: string }>('SELECT kind FROM departure WHERE id = $1', [departureId], 'Departure');
    const booking = await createFile(
      ctx,
      createBody.parse({
        kind: departure.kind,
        departure_id: departureId,
        customer_person_id: wish.customer_person_id,
        travellers: wish.travellers.map((t) => ({ person_id: t.person_id, pax_type: t.pax_type, occupancy: t.occupancy, tier_id: t.tier_id ?? undefined })),
        source: wish.source,
        internal_notes: wish.internal_notes,
      }),
    );
    return { id: booking.id, ref: booking.ref, total_minor: (await ctx.db.scalar<number>('SELECT total_minor FROM booking WHERE id = $1', [booking.id])) ?? 0 };
  },
};
