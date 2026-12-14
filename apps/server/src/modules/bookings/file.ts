// The file itself: price preview, creation, list, reading, and the changes to its own fields.
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { formatMoney } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { type Ctx, route, zIdParams } from '../../core/http';
import { recomputeBookingTotal } from '../../domain/booking-total';
import { emitBookingEvent } from '../../domain/hooks';
import { buildDefaultSchedule } from '../../domain/schedule';
import { nextRef } from '../../domain/sequence';
import { addDays } from './dates';
import { placeOption } from './lifecycle';
import { addExtraLine, addFreeLine, applyDiscount } from './lines';
import { depositRule, lineTotal, resolveOccupancy } from './pricing';
import { listFiles, readFile } from './read';
import { assertDepartureSells, seatsTaken } from './rules';
import { bookingPatchBody, createBody, listQuery, previewBody } from './schemas';
import { agencyToday, assertStatus, checkFileReferences, loadBooking, touchBooking } from './store';
import { addTravellers, defaultLead, loadDepartureContext, soleTierId } from './travellers';
import { type BookingRow, isDepartureKind, OPEN_STATUSES } from './types';

/**
 * Opens a file as a quote (or straight as an option). The one way a file is created: the bookings screen calls it, and
 * so does a module that opens files for a list of travellers (through the departure desk, domain/hooks.ts).
 */
export async function createFile(ctx: Ctx, body: z.infer<typeof createBody>): Promise<BookingRow> {
  const onDeparture = isDepartureKind(body.kind);
  if (onDeparture && !body.departure_id) throw badRequest('A file of this kind is sold on a departure: send departure_id');
  if (!onDeparture && (body.departure_id || body.tier_id || (body.extras?.length ?? 0) > 0)) {
    throw badRequest('Only umrah and organised_tour files are sold on a departure: no departure_id, tier_id or extras here');
  }
  if (onDeparture && (body.travel_start || body.travel_end || body.destination_label)) {
    throw badRequest('Dates and destination of this file come from its departure');
  }
  if (body.travel_start && body.travel_end && body.travel_end < body.travel_start) throw badRequest('travel_end is before travel_start');
  if (body.discount) ctx.require('bookings.discount');
  await checkFileReferences(ctx, body);

  const today = await agencyToday(ctx.db, ctx.agencyId);
  // The departure row is locked from here on: the checks "already booked" and "seats left" cannot race another file.
  const dc = onDeparture ? await loadDepartureContext(ctx.db, body.departure_id as string, true) : null;
  if (dc) {
    assertDepartureSells(dc.departure);
    if (dc.departure.kind !== body.kind) {
      throw ruleViolation('kind_mismatch', `Departure ${dc.departure.code} is sold as ${dc.departure.kind}, not ${body.kind}`, {
        departure_kind: dc.departure.kind,
        kind: body.kind,
      });
    }
    if (body.tier_id && !dc.tiers.has(body.tier_id)) {
      throw ruleViolation('tier_invalid', 'This tier does not belong to the departure', { tier_id: body.tier_id, departure_id: dc.departure.id });
    }
  }

  const booking = await ctx.db.insert<BookingRow>('booking', {
    branch_id: ctx.user.branch_id,
    ref: await nextRef(ctx.db, 'booking', ctx.settings.booking_ref_prefix),
    kind: body.kind,
    status: 'quote',
    departure_id: dc?.departure.id ?? null,
    tier_id: body.tier_id ?? (dc ? soleTierId(dc) : null),
    customer_person_id: body.customer_person_id ?? null,
    organisation_id: body.organisation_id ?? null,
    partner_id: body.partner_id ?? null,
    sales_user_id: body.sales_user_id ?? ctx.userId,
    lead_id: body.lead_id ?? null,
    currency: dc ? dc.departure.currency : ctx.agency.default_currency,
    quote_valid_until: body.quote_valid_until ?? addDays(today, ctx.settings.quote_valid_days),
    travel_start: dc ? dc.departure.departs_on : (body.travel_start ?? null),
    travel_end: dc ? dc.departure.returns_on : (body.travel_end ?? null),
    destination_label: dc ? (dc.departure.destination_label ?? null) : (body.destination_label ?? null),
    source: body.source ?? null,
    notes: body.notes ?? null,
    internal_notes: body.internal_notes ?? null,
    created_by: ctx.userId,
  });

  // A file made from a lead wins it, as attaching the file on the lead does (crm/leads.ts). A lead that already
  // has another file keeps it.
  if (booking.lead_id) {
    const lead = await ctx.db.one('SELECT id, full_name, status, booking_id, person_id FROM lead WHERE id = $1 FOR UPDATE', [booking.lead_id], 'Lead');
    if (!lead.booking_id) {
      await ctx.db.exec(
        `UPDATE lead SET booking_id = $2, status = 'won', lost_reason = NULL, next_action_at = NULL, person_id = COALESCE(person_id, $3), updated_at = now() WHERE id = $1`,
        [lead.id, booking.id, booking.customer_person_id],
      );
      if (lead.status !== 'won') await ctx.audit('lead.won', 'lead', lead.id, lead.full_name, { from: lead.status, to: 'won', booking_id: booking.id });
    }
  }

  const travellers = await addTravellers(ctx, booking, dc, body.travellers ?? []);
  const byPerson = new Map(travellers.map((t) => [t.person_id, t]));
  const travellerOf = (personId: string | null | undefined) => {
    if (!personId) return null;
    const traveller = byPerson.get(personId);
    if (!traveller) throw badRequest('A line or an extra names a person who is not a traveller of the file', { person_id: personId });
    return traveller;
  };
  for (const extra of body.extras ?? []) {
    await addExtraLine(ctx, booking, dc as NonNullable<typeof dc>, extra, travellerOf(extra.person_id));
  }
  for (const { person_id, ...line } of body.lines ?? []) {
    await addFreeLine(ctx, booking, line, travellerOf(person_id), today);
  }
  if (body.discount) await applyDiscount(ctx, booking, body.discount.amount_minor, body.discount.reason);

  const total = await recomputeBookingTotal(ctx.db, booking.id);
  await ctx.audit('booking.created', 'booking', booking.id, `Dossier ${booking.ref} créé (${booking.kind}) — ${formatMoney(total, booking.currency)}`, {
    kind: booking.kind,
    departure_id: booking.departure_id,
    travellers: travellers.length,
    lines: (body.lines?.length ?? 0) + (body.extras?.length ?? 0),
    discount_minor: body.discount?.amount_minor ?? 0,
    total_minor: total,
  });
  await emitBookingEvent(ctx, booking.id, 'created');
  if (body.status === 'option') {
    await placeOption(ctx, booking, dc);
    await recomputeBookingTotal(ctx.db, booking.id);
    await emitBookingEvent(ctx, booking.id, 'optioned');
  }
  return booking;
}

export function registerFileRoutes(app: FastifyInstance): void {
  // What a group would pay on a departure, before anything is written.
  route(app, {
    method: 'POST', url: '/bookings/price-preview', permission: ['bookings.read', 'bookings.write'], body: previewBody,
    handler: async (ctx, { body }) => {
      const dc = await loadDepartureContext(ctx.db, body.departure_id, false);
      const { departure } = dc;
      if (body.tier_id && !dc.tiers.has(body.tier_id)) {
        throw ruleViolation('tier_invalid', 'This tier does not belong to the departure', { tier_id: body.tier_id, departure_id: departure.id });
      }
      const travellers = body.travellers.map((wish, index) => {
        const paxType = wish.pax_type ?? 'adult';
        const occupancy = resolveOccupancy(paxType, wish.occupancy);
        const tierId = wish.tier_id ?? body.tier_id ?? soleTierId(dc);
        if (!tierId) throw badRequest('Choose a tier (tier_id) for the preview or for each traveller');
        const tier = dc.tiers.get(tierId);
        if (!tier) throw ruleViolation('tier_invalid', 'This tier does not belong to the departure', { tier_id: tierId, departure_id: departure.id });
        const price = dc.grid.price(tierId, occupancy, paxType);
        return { index, pax_type: paxType, occupancy, tier_id: tierId, tier_code: tier.code, tier_name: tier.name, price_minor: price, not_sold: price === null };
      });

      const extras: Row[] = [];
      for (const wish of body.extras ?? []) {
        const extra = await ctx.db.maybeOne('SELECT id, name, per, price_minor, is_optional FROM departure_extra WHERE id = $1 AND departure_id = $2', [
          wish.departure_extra_id,
          departure.id,
        ]);
        if (!extra) throw ruleViolation('extra_invalid', 'This extra does not belong to the departure', { departure_extra_id: wish.departure_extra_id });
        const quantity = wish.quantity ?? (extra.per === 'person' ? travellers.length : 1);
        extras.push({ departure_extra_id: extra.id, name: extra.name, per: extra.per, quantity, unit_price_minor: extra.price_minor, total_minor: lineTotal(quantity, extra.price_minor) });
      }

      const travellersTotal = travellers.reduce((sum, t) => sum + (t.price_minor ?? 0), 0);
      const extrasTotal = extras.reduce((sum, e) => sum + (e.total_minor as number), 0);
      const total = travellersTotal + extrasTotal;
      const rule = depositRule(departure, ctx.settings);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      // The same helper writes the plan at confirmation, so the preview shows what the customer will really be asked.
      const plan = buildDefaultSchedule({
        totalMinor: total,
        depositPercent: rule.deposit_percent,
        balanceDueDaysBefore: rule.balance_due_days_before,
        travelStart: departure.departs_on,
        today: new Date(`${today}T00:00:00Z`),
      });
      const deposit = plan[0]?.amount_minor ?? 0;
      const taken = await seatsTaken(ctx.db, departure.id, null, ctx.now);
      const needed = travellers.filter((t) => t.occupancy > 0).length;
      const left = departure.capacity === null ? null : Math.max(departure.capacity - taken, 0);
      return {
        departure: {
          id: departure.id,
          code: departure.code,
          title: departure.title,
          status: departure.status,
          departs_on: departure.departs_on,
          returns_on: departure.returns_on,
          currency: departure.currency,
        },
        sellable: departure.status === 'open',
        travellers,
        extras,
        not_sold: travellers.some((t) => t.not_sold),
        travellers_total_minor: travellersTotal,
        extras_total_minor: extrasTotal,
        total_minor: total,
        ...rule,
        deposit_minor: deposit,
        balance_minor: total - deposit,
        balance_due_on: plan[1]?.due_on ?? plan[0]?.due_on ?? null,
        payment_plan: plan,
        seats: { capacity: departure.capacity, taken, left, needed, enough: left === null || needed <= left },
      };
    },
  });

  route(app, {
    method: 'POST', url: '/bookings', permission: 'bookings.write', body: createBody,
    handler: async (ctx, { body }) => {
      const booking = await createFile(ctx, body);
      return readFile(ctx, booking.id);
    },
  });

  route(app, {
    method: 'GET', url: '/bookings', permission: 'bookings.read', query: listQuery,
    handler: async (ctx, { query }) => listFiles(ctx, query),
  });

  route(app, {
    method: 'GET', url: '/bookings/:id', permission: 'bookings.read', params: zIdParams,
    handler: async (ctx, { params }) => readFile(ctx, params.id),
  });

  route(app, {
    method: 'PATCH', url: '/bookings/:id', permission: 'bookings.write', params: zIdParams, body: bookingPatchBody,
    handler: async (ctx, { params, body }) => {
      const { version, ...patch } = body;
      const booking = await loadBooking(ctx, params.id, { lock: true, version });
      const sent: Row = patch;
      const changed = Object.keys(sent).filter((k) => sent[k] !== undefined && sent[k] !== booking[k]);
      if (changed.length === 0) return readFile(ctx, booking.id);

      // Notes can always be completed; the rest of the file is frozen once it is cancelled or completed.
      if (!changed.every((k) => k === 'notes' || k === 'internal_notes')) assertStatus(booking, OPEN_STATUSES, 'be changed');
      if (changed.includes('customer_person_id') || changed.includes('organisation_id')) {
        // After confirmation the contract, the plan and the receipts are in the customer's name.
        assertStatus(booking, ['quote', 'option'], 'change its customer');
      }
      if (isDepartureKind(booking.kind) && changed.some((k) => k === 'travel_start' || k === 'travel_end' || k === 'destination_label')) {
        throw ruleViolation('dates_from_departure', 'Dates and destination of this file come from its departure', { departure_id: booking.departure_id });
      }
      const start = patch.travel_start === undefined ? booking.travel_start : patch.travel_start;
      const end = patch.travel_end === undefined ? booking.travel_end : patch.travel_end;
      if (start && end && end < start) throw badRequest('travel_end is before travel_start');
      await checkFileReferences(ctx, Object.fromEntries(changed.map((k) => [k, sent[k]])));

      const after = await touchBooking(ctx.db, booking.id, Object.fromEntries(changed.map((k) => [k, sent[k]])));
      if (changed.includes('customer_person_id')) await defaultLead(ctx.db, after);
      await ctx.audit('booking.updated', 'booking', booking.id, `Dossier ${booking.ref} modifié: ${changed.join(', ')}`, {
        changed: Object.fromEntries(changed.filter((k) => k !== 'notes' && k !== 'internal_notes').map((k) => [k, { from: booking[k], to: sent[k] }])),
        notes_changed: changed.some((k) => k === 'notes' || k === 'internal_notes'),
      });
      await emitBookingEvent(ctx, booking.id, 'updated');
      return readFile(ctx, booking.id);
    },
  });
}
