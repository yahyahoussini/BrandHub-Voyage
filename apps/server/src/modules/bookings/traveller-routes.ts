// Endpoints on the travellers of a file. The rules live in travellers.ts.
import type { FastifyInstance } from 'fastify';
import { formatMoney } from '@voyage/shared';
import { ruleViolation } from '../../core/errors';
import { route, zIdParams } from '../../core/http';
import { cancelBody, travellerAddBody, travellerParams, travellerPatchBody, travellerPriceBody, travellerReplaceBody } from './schemas';
import { loadTraveller } from './store';
import { addTravellers, cancelTraveller, patchTraveller, replaceTraveller, setTravellerPrice } from './travellers';
import { OPEN_STATUSES, type PersonRow, personName } from './types';
import { closeWrite, openWrite } from './write';

export function registerTravellerRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/bookings/:id/travellers', permission: 'bookings.write', params: zIdParams, body: travellerAddBody,
    handler: async (ctx, { params, body }) => {
      const { version, ...input } = body;
      const w = await openWrite(ctx, params.id, { version, statuses: OPEN_STATUSES, action: 'take a new traveller', seats: true, departure: 'changes' });
      const [traveller] = await addTravellers(ctx, w.booking, w.dc, [input]);
      const person = await ctx.db.get<PersonRow>('person', input.person_id, 'Person');
      await ctx.audit('booking.traveller_added', 'booking', w.booking.id, `${w.booking.ref}: voyageur ajouté — ${personName(person)}`, {
        traveller_id: traveller?.id,
        person_id: person.id,
        pax_type: traveller?.pax_type,
        occupancy: traveller?.occupancy,
        tier_id: traveller?.tier_id,
        price_minor: traveller?.price_minor,
      });
      return closeWrite(ctx, w.booking.id, 'updated', { traveller_id: traveller?.id });
    },
  });

  route(app, {
    method: 'PATCH', url: '/bookings/:id/travellers/:tid', permission: 'bookings.write', params: travellerParams, body: travellerPatchBody,
    handler: async (ctx, { params, body }) => {
      const { version, ...patch } = body;
      const w = await openWrite(ctx, params.id, { version, statuses: OPEN_STATUSES, action: 'have its travellers changed', seats: true, departure: 'changes' });
      const before = await loadTraveller(ctx.db, w.booking.id, params.tid);
      const after = await patchTraveller(ctx, w.booking, w.dc, before, patch);
      const person = await ctx.db.get<PersonRow>('person', before.person_id, 'Person');
      const fields = ['pax_type', 'occupancy', 'tier_id', 'share_group', 'is_lead', 'mahram_person_id', 'price_minor', 'notes'] as const;
      const changed = Object.fromEntries(fields.filter((f) => before[f] !== after[f]).map((f) => [f, { from: before[f], to: after[f] }]));
      if (Object.keys(changed).length > 0) {
        await ctx.audit('booking.traveller_updated', 'booking', w.booking.id, `${w.booking.ref}: voyageur modifié — ${personName(person)}`, {
          traveller_id: before.id,
          person_id: person.id,
          changed,
        });
      }
      return closeWrite(ctx, w.booking.id, 'updated', { traveller_id: before.id });
    },
  });

  // A price agreed outside the grid is a discount in disguise: same permission, and the journal keeps the reason.
  route(app, {
    method: 'POST', url: '/bookings/:id/travellers/:tid/price', permission: 'bookings.discount', params: travellerParams, body: travellerPriceBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: OPEN_STATUSES, action: 'have a price changed', departure: 'changes' });
      if (!w.dc) throw ruleViolation('traveller_not_priced', 'Travellers carry a price only on a departure file: change the lines instead', { booking_id: w.booking.id });
      const before = await loadTraveller(ctx.db, w.booking.id, params.tid);
      const after = await setTravellerPrice(ctx, w.booking, w.dc.departure, before, body.price_minor);
      const person = await ctx.db.get<PersonRow>('person', before.person_id, 'Person');
      const grid = before.tier_id ? w.dc.grid.price(before.tier_id, before.occupancy, before.pax_type) : null;
      await ctx.audit(
        'booking.traveller_price_set',
        'booking',
        w.booking.id,
        `${w.booking.ref}: prix de ${personName(person)} fixé à ${formatMoney(after.price_minor, w.booking.currency)}`,
        { traveller_id: before.id, person_id: person.id, from_minor: before.price_minor, to_minor: after.price_minor, grid_price_minor: grid, reason: body.reason },
      );
      return closeWrite(ctx, w.booking.id, 'updated', { traveller_id: before.id });
    },
  });

  // One traveller leaves, the file lives on. Open to confirmed files too, whatever the departure's status.
  route(app, {
    method: 'POST', url: '/bookings/:id/travellers/:tid/cancel', permission: 'bookings.cancel', params: travellerParams, body: cancelBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: OPEN_STATUSES, action: 'have a traveller cancelled' });
      const traveller = await loadTraveller(ctx.db, w.booking.id, params.tid);
      const result = await cancelTraveller(ctx, w.booking, w.dc?.departure ?? null, traveller, { fee_minor: body.fee_minor, today: w.today });
      await ctx.audit(
        'booking.traveller_cancelled',
        'booking',
        w.booking.id,
        `${w.booking.ref}: ${personName(result.person)} annulé — frais retenus ${formatMoney(result.fee_minor, w.booking.currency)}`,
        {
          traveller_id: traveller.id,
          person_id: traveller.person_id,
          reason: body.reason,
          fee_minor: result.fee_minor,
          proposed: result.proposal,
          new_lead_traveller_id: result.new_lead?.id ?? null,
        },
      );
      return closeWrite(ctx, w.booking.id, 'traveller_cancelled', { traveller_id: traveller.id });
    },
  });

  // Name change: another person takes the seat as it is.
  route(app, {
    method: 'POST', url: '/bookings/:id/travellers/:tid/replace', permission: 'bookings.write', params: travellerParams, body: travellerReplaceBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: OPEN_STATUSES, action: 'have a traveller replaced', seats: true, departure: 'changes' });
      const traveller = await loadTraveller(ctx.db, w.booking.id, params.tid);
      const result = await replaceTraveller(ctx, w.booking, w.dc, traveller, body);
      await ctx.audit(
        'booking.traveller_replaced',
        'booking',
        w.booking.id,
        `${w.booking.ref}: changement de nom — ${personName(result.from)} → ${personName(result.to)}`,
        {
          from_traveller_id: traveller.id,
          from_person_id: result.from.id,
          to_traveller_id: result.successor.id,
          to_person_id: result.to.id,
          price_minor: result.successor.price_minor,
          reason: body.reason ?? null,
        },
      );
      // The leaver's papers, visa and room follow the cancelled row; the newcomer starts clean.
      return closeWrite(ctx, w.booking.id, ['traveller_cancelled', 'updated'], { traveller_id: result.successor.id });
    },
  });
}
