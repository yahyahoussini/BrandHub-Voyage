// The life of a file: quote → option → confirmed → completed, or cancelled from any live status.
// Seats are checked when an option takes them and again when the file is confirmed.
import type { FastifyInstance } from 'fastify';
import { formatMoney } from '@voyage/shared';
import { ruleViolation } from '../../core/errors';
import { type Ctx, route, type WorkCtx, zIdParams } from '../../core/http';
import { recomputeBookingTotal } from '../../domain/booking-total';
import { emitBookingEvent } from '../../domain/hooks';
import { buildDefaultSchedule, replaceSchedule, type ScheduleLine } from '../../domain/schedule';
import { raiseWorkItem, resolveWorkItems } from '../../domain/work-items';
import { depositRule } from './pricing';
import { assertCapacity, assertDepartureSells, assertFeeAllowed, bedUsers, proposeFileFee } from './rules';
import { cancelBody, versionBody } from './schemas';
import { activeTravellers, liveSaleTotal, nextSortOrder, touchBooking } from './store';
import type { DepartureContext } from './travellers';
import { type BookingRow, OPEN_STATUSES } from './types';
import { closeWrite, openWrite } from './write';

/** The to-do raised while an option runs, so that somebody calls the customer before the seats go. */
const OPTION_WORK_ITEM = 'option_expiring';

/** A file must have something to hold or to sell: travellers on a departure, lines otherwise. */
async function assertHasContent(ctx: Ctx, booking: BookingRow, dc: DepartureContext | null): Promise<void> {
  if (dc) {
    if ((await activeTravellers(ctx.db, booking.id)).length === 0) {
      throw ruleViolation('no_travellers', 'Add at least one traveller to the file first', { booking_id: booking.id });
    }
  } else if ((await liveSaleTotal(ctx.db, booking.id)).lines === 0) {
    throw ruleViolation('no_lines', 'Add at least one line to the file first', { booking_id: booking.id });
  }
}

/**
 * Turns a quote into an option: its seats are held until now + settings.option_hold_hours. The caller holds the lock of
 * the booking row and, for a departure file, of the departure row.
 */
export async function placeOption(ctx: Ctx, booking: BookingRow, dc: DepartureContext | null): Promise<Date> {
  await assertHasContent(ctx, booking, dc);
  if (dc) {
    assertDepartureSells(dc.departure);
    await assertCapacity(ctx.db, dc.departure, booking.id, bedUsers(await activeTravellers(ctx.db, booking.id)), ctx.now);
  }
  const expiresAt = new Date(ctx.now.getTime() + ctx.settings.option_hold_hours * 3_600_000);
  await touchBooking(ctx.db, booking.id, { status: 'option', option_expires_at: expiresAt });
  await raiseWorkItem(ctx.db, {
    kind: OPTION_WORK_ITEM,
    title: `Option ${booking.ref} à confirmer avant son expiration`,
    entity_type: 'booking',
    entity_id: booking.id,
    branch_id: booking.branch_id,
    due_at: expiresAt,
    assigned_to: booking.sales_user_id,
    created_by: ctx.userId,
  });
  await ctx.audit('booking.optioned', 'booking', booking.id, `Option ${booking.ref} jusqu'au ${expiresAt.toISOString()}`, {
    option_expires_at: expiresAt.toISOString(),
    hold_hours: ctx.settings.option_hold_hours,
  });
  return expiresAt;
}

/**
 * Job `bookings.expire-options`: an option whose time has passed is a quote again and holds no seat.
 * Safe to repeat; returns how many files it changed.
 */
export async function expireOptions(work: WorkCtx): Promise<number> {
  const due = await work.db.query<BookingRow>(
    `SELECT * FROM booking WHERE status = 'option' AND option_expires_at <= $1 ORDER BY option_expires_at, id FOR UPDATE SKIP LOCKED`,
    [work.now],
  );
  for (const booking of due) {
    await touchBooking(work.db, booking.id, { status: 'quote', option_expires_at: null });
    await recomputeBookingTotal(work.db, booking.id);
    await resolveWorkItems(work.db, OPTION_WORK_ITEM, booking.id);
    await work.audit('booking.option_expired', 'booking', booking.id, `Option ${booking.ref} expirée: le dossier redevient un devis`, {
      option_expired_at: booking.option_expires_at ? new Date(booking.option_expires_at).toISOString() : null,
    });
    await emitBookingEvent(work, booking.id, 'updated');
  }
  return due.length;
}

export function registerLifecycleRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/bookings/:id/option', permission: 'bookings.write', params: zIdParams, body: versionBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: ['quote'], action: 'become an option', seats: true });
      await placeOption(ctx, w.booking, w.dc);
      return closeWrite(ctx, w.booking.id, 'optioned');
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/reopen-quote', permission: 'bookings.write', params: zIdParams, body: versionBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: ['option'], action: 'go back to a quote' });
      await touchBooking(ctx.db, w.booking.id, { status: 'quote', option_expires_at: null });
      await resolveWorkItems(ctx.db, OPTION_WORK_ITEM, w.booking.id, ctx.userId);
      await ctx.audit('booking.reopened', 'booking', w.booking.id, `Option ${w.booking.ref} levée: le dossier redevient un devis`);
      return closeWrite(ctx, w.booking.id, 'updated');
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/confirm', permission: 'bookings.confirm', params: zIdParams, body: versionBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: ['quote', 'option'], action: 'be confirmed', seats: true, departure: 'changes' });
      const { booking, dc } = w;
      if (!booking.customer_person_id && !booking.organisation_id) {
        throw ruleViolation('no_customer', 'Choose the customer of the file before confirming it', { booking_id: booking.id });
      }
      await assertHasContent(ctx, booking, dc);
      const travellers = await activeTravellers(ctx.db, booking.id);
      if (travellers.length > 0 && !travellers.some((t) => t.is_lead)) {
        throw ruleViolation('no_lead', 'Choose the lead traveller of the file before confirming it', { booking_id: booking.id });
      }
      const total = await recomputeBookingTotal(ctx.db, booking.id);
      if (total <= 0) throw ruleViolation('zero_total', 'A file worth nothing cannot be confirmed', { total_minor: total });
      if (dc) await assertCapacity(ctx.db, dc.departure, booking.id, bedUsers(travellers), ctx.now);

      await touchBooking(ctx.db, booking.id, { status: 'confirmed', confirmed_at: ctx.now, confirmed_by: ctx.userId, option_expires_at: null });
      if (dc) {
        // Seats and the departure's extras are supplied by the agency itself: they are confirmed with the file.
        // Free lines wait for their own supplier's confirmation.
        await ctx.db.exec(
          `UPDATE booking_line SET status = 'confirmed'
           WHERE booking_id = $1 AND status = 'pending' AND (kind = 'package' OR details->>'departure_extra_id' IS NOT NULL)`,
          [booking.id],
        );
      }

      const livePlan = await ctx.db.scalar<number>('SELECT count(*)::int FROM payment_schedule WHERE booking_id = $1 AND NOT is_cancelled', [booking.id]);
      let plan: ScheduleLine[] | null = null;
      if (!livePlan) {
        const rule = depositRule(dc?.departure ?? null, ctx.settings);
        plan = buildDefaultSchedule({
          totalMinor: total,
          depositPercent: rule.deposit_percent,
          balanceDueDaysBefore: rule.balance_due_days_before,
          travelStart: dc ? dc.departure.departs_on : booking.travel_start,
          today: new Date(`${w.today}T00:00:00Z`),
        });
        await replaceSchedule(ctx.db, booking.id, plan);
      }
      await resolveWorkItems(ctx.db, OPTION_WORK_ITEM, booking.id, ctx.userId);
      await ctx.audit('booking.confirmed', 'booking', booking.id, `Dossier ${booking.ref} confirmé — ${formatMoney(total, booking.currency)}`, {
        from_status: booking.status,
        total_minor: total,
        travellers: travellers.length,
        plan_created: plan,
      });
      return closeWrite(ctx, booking.id, 'confirmed');
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/cancel', permission: 'bookings.cancel', params: zIdParams, body: cancelBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: OPEN_STATUSES, action: 'be cancelled' });
      const { booking, dc } = w;
      const proposal = proposeFileFee(booking, dc?.departure ?? null, await liveSaleTotal(ctx.db, booking.id), w.today);
      const fee = body.fee_minor ?? proposal.fee_minor;
      assertFeeAllowed(fee, proposal);

      await ctx.db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = $2 WHERE booking_id = $1 AND status = 'active'`, [booking.id, ctx.now]);
      await ctx.db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE booking_id = $1 AND status <> 'cancelled'`, [booking.id]);
      if (fee > 0) {
        // One live line carries what the agency keeps, so the cancelled file's total is still the sum of its lines.
        await ctx.db.insert('booking_line', {
          booking_id: booking.id,
          kind: 'penalty',
          label: `Frais d'annulation du dossier ${booking.ref}`,
          quantity: 1,
          unit_price_minor: fee,
          total_minor: fee,
          status: 'confirmed',
          sort_order: await nextSortOrder(ctx.db, booking.id),
        });
      }
      await touchBooking(ctx.db, booking.id, {
        status: 'cancelled',
        cancelled_at: ctx.now,
        cancelled_by: ctx.userId,
        cancel_reason: body.reason,
        cancellation_fee_minor: fee,
        option_expires_at: null,
      });
      await resolveWorkItems(ctx.db, OPTION_WORK_ITEM, booking.id, ctx.userId);
      await ctx.audit('booking.cancelled', 'booking', booking.id, `Dossier ${booking.ref} annulé — frais retenus ${formatMoney(fee, booking.currency)}`, {
        from_status: booking.status,
        reason: body.reason,
        fee_minor: fee,
        proposed: proposal,
        total_before_minor: booking.total_minor,
      });
      return closeWrite(ctx, booking.id, 'cancelled');
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/complete', permission: 'bookings.confirm', params: zIdParams, body: versionBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: ['confirmed'], action: 'be completed' });
      const endsOn = w.dc ? w.dc.departure.returns_on : (w.booking.travel_end ?? w.booking.travel_start);
      if (endsOn && endsOn > w.today) {
        throw ruleViolation('not_travelled_yet', `The trip ends on ${endsOn}: the file can be completed after that day`, { ends_on: endsOn, today: w.today });
      }
      const pending = await ctx.db.query<{ id: string }>(
        `SELECT id FROM booking_line WHERE booking_id = $1 AND status = 'pending' ORDER BY created_at, id`, [w.booking.id]);
      if (pending.length > 0) {
        throw ruleViolation('lines_pending', `${pending.length} line(s) still wait for supplier confirmation: confirm or cancel them before completing the file`,
          { line_ids: pending.map((l) => l.id) });
      }
      await touchBooking(ctx.db, w.booking.id, { status: 'completed' });
      await ctx.audit('booking.completed', 'booking', w.booking.id, `Dossier ${w.booking.ref} clôturé`);
      return closeWrite(ctx, w.booking.id, 'completed');
    },
  });
}
