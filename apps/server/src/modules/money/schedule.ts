// The payment plan of a booking (instalments) and the booking's account as the cashier sees it.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { badRequest, notFound, ruleViolation } from '../../core/errors';
import { route, type WorkCtx, zId, zIdParams, zOptText } from '../../core/http';
import { buildDefaultSchedule, replaceSchedule, type ScheduleLine } from '../../domain/schedule';
import { agencyClock, bookingBalance, COUNTS_AS_PAID, loadBooking, owedMinor, refundClaims, zAmount, zDay } from './common';

const planLine = z.strictObject({
  /** Given to keep an existing instalment (and edit it); omitted for a new one. */
  id: zId.optional(),
  label: z.string().trim().min(1).max(120),
  due_on: zDay,
  amount_minor: zAmount,
  notes: zOptText,
});

const planBody = z.strictObject({
  lines: z.array(planLine).max(36),
  allow_after_departure: z.boolean().default(false),
});

/** The plan as the screens read it: each instalment with what was paid against it, and whether the plan still adds up to the total. */
export async function planView(db: Db, booking: Row): Promise<Row> {
  const items = await db.query(
    `SELECT v.schedule_id AS id, v.schedule_id, v.booking_id, v.seq, v.label, v.due_on, v.amount_minor, v.is_cancelled,
            v.paid_minor, v.remaining_minor, v.status, s.notes, s.created_at, s.updated_at
     FROM v_schedule_status v JOIN payment_schedule s ON s.id = v.schedule_id
     WHERE v.booking_id = $1 ORDER BY v.is_cancelled, v.seq, v.due_on`,
    [booking.id],
  );
  const planTotal = items.reduce((sum, line) => sum + (line.is_cancelled ? 0 : (line.amount_minor as number)), 0);
  return {
    booking_id: booking.id,
    booking_ref: booking.ref,
    booking_status: booking.status,
    currency: booking.currency,
    travel_start: booking.travel_start,
    booking_total_minor: booking.total_minor,
    plan_total_minor: planTotal,
    in_sync: planTotal === booking.total_minor,
    items,
  };
}

/**
 * Puts receipts on instalments, oldest instalment first.
 * `relinkAll` forgets every earlier link and starts again (after the plan changed); otherwise only money that sits on no
 * live instalment is placed. An allocation larger than the room left on an instalment is split in two rows, because rows
 * of payment_allocation are never deleted; the split never changes what a receipt pays to a booking.
 */
export async function spreadOverPlan(db: Db, bookingId: string, opts: { relinkAll: boolean }): Promise<void> {
  if (opts.relinkAll) {
    await db.exec('UPDATE payment_allocation SET schedule_id = NULL WHERE booking_id = $1 AND schedule_id IS NOT NULL', [bookingId]);
  } else {
    // Money still pointing at an instalment that was cancelled is free to be placed again.
    await db.exec(
      `UPDATE payment_allocation pa SET schedule_id = NULL FROM payment_schedule s
       WHERE pa.booking_id = $1 AND s.id = pa.schedule_id AND s.is_cancelled`,
      [bookingId],
    );
  }
  const lines = await db.query<{ id: string; room: number }>(
    `SELECT schedule_id AS id, remaining_minor AS room FROM v_schedule_status
     WHERE booking_id = $1 AND NOT is_cancelled ORDER BY seq, due_on, schedule_id`,
    [bookingId],
  );
  const loose = await db.query<{ id: string; payment_id: string; amount_minor: number }>(
    `SELECT pa.id, pa.payment_id, pa.amount_minor
     FROM payment_allocation pa JOIN payment p ON p.id = pa.payment_id
     WHERE pa.booking_id = $1 AND pa.schedule_id IS NULL AND ${COUNTS_AS_PAID}
     ORDER BY p.received_at, p.created_at, pa.created_at, pa.id`,
    [bookingId],
  );
  let index = 0;
  for (const allocation of loose) {
    let rowId = allocation.id;
    let left = allocation.amount_minor;
    while (left > 0) {
      while (index < lines.length && (lines[index] as { room: number }).room <= 0) index += 1;
      const line = lines[index];
      // More paid than the plan asks for: the surplus stays on the booking without an instalment.
      if (!line) break;
      const take = Math.min(left, line.room);
      if (take === left) {
        await db.exec('UPDATE payment_allocation SET schedule_id = $2 WHERE id = $1', [rowId, line.id]);
      } else {
        await db.exec('UPDATE payment_allocation SET schedule_id = $2, amount_minor = $3 WHERE id = $1', [rowId, line.id, take]);
        const rest = await db.insert('payment_allocation', { payment_id: allocation.payment_id, booking_id: bookingId, amount_minor: left - take });
        rowId = rest.id as string;
      }
      left -= take;
      line.room -= take;
    }
  }
}

async function defaultPlan(work: WorkCtx, booking: Row): Promise<ScheduleLine[]> {
  const { today } = await agencyClock(work.db, work.agencyId);
  const total = booking.total_minor as number;
  if (total <= 0) return [];
  // A cancelled file owes one thing only: the fee the agency keeps.
  if (booking.status === 'cancelled') return [{ seq: 1, label: "Frais d'annulation", due_on: today, amount_minor: total }];
  const departure = booking.departure_id
    ? await work.db.maybeOne<{ deposit_percent: number; balance_due_days_before: number }>('SELECT deposit_percent, balance_due_days_before FROM departure WHERE id = $1', [booking.departure_id])
    : null;
  return buildDefaultSchedule({
    totalMinor: total,
    depositPercent: departure?.deposit_percent ?? work.settings.deposit_percent,
    balanceDueDaysBefore: departure?.balance_due_days_before ?? work.settings.balance_due_days_before,
    travelStart: booking.travel_start ?? null,
    today: new Date(`${today}T00:00:00Z`),
  });
}

/**
 * Brings the plan back in line with the booking after its total moved under it (lines changed, discount, cancellation)
 * or after another module rewrote the instalments. Safe to repeat: when nothing is out of line it changes nothing.
 *   - a confirmed booking without a plan gets the default deposit + balance;
 *   - a cancelled booking keeps one instalment, the cancellation fee;
 *   - otherwise the difference goes to the last instalments (added to the last one, or taken off from the end);
 *   - receipts that sit on no live instalment are placed, oldest instalment first.
 * Returns true when it changed something.
 */
export async function syncPlan(work: WorkCtx, bookingId: string): Promise<boolean> {
  const booking = await work.db.maybeOne('SELECT * FROM booking WHERE id = $1 FOR UPDATE', [bookingId]);
  if (!booking) return false;
  const total = booking.total_minor as number;
  const live = await work.db.query<{ id: string; seq: number; amount_minor: number }>(
    'SELECT id, seq, amount_minor FROM payment_schedule WHERE booking_id = $1 AND NOT is_cancelled ORDER BY seq, due_on, id',
    [bookingId],
  );
  const planTotal = live.reduce((sum, line) => sum + line.amount_minor, 0);
  let changed = false;

  if (live.length === 0) {
    if (total > 0 && ['confirmed', 'completed', 'cancelled'].includes(booking.status)) {
      const nextSeq = ((await work.db.scalar<number>('SELECT coalesce(max(seq), 0)::int FROM payment_schedule WHERE booking_id = $1', [bookingId])) ?? 0) + 1;
      for (const [i, line] of (await defaultPlan(work, booking)).entries()) {
        await work.db.insert('payment_schedule', { booking_id: bookingId, seq: nextSeq + i, label: line.label, due_on: line.due_on, amount_minor: line.amount_minor });
      }
      changed = true;
    }
  } else if (planTotal !== total) {
    if (booking.status === 'cancelled') {
      await work.db.exec('UPDATE payment_schedule SET is_cancelled = true WHERE booking_id = $1 AND NOT is_cancelled', [bookingId]);
      const lastSeq = Math.max(...live.map((line) => line.seq));
      for (const line of await defaultPlan(work, booking)) {
        await work.db.insert('payment_schedule', { booking_id: bookingId, seq: lastSeq + line.seq, label: line.label, due_on: line.due_on, amount_minor: line.amount_minor });
      }
    } else if (planTotal < total) {
      const last = live[live.length - 1] as { id: string; amount_minor: number };
      await work.db.exec('UPDATE payment_schedule SET amount_minor = $2 WHERE id = $1', [last.id, last.amount_minor + (total - planTotal)]);
    } else {
      let excess = planTotal - total;
      for (let i = live.length - 1; i >= 0 && excess > 0; i -= 1) {
        const line = live[i] as { id: string; amount_minor: number };
        const cut = Math.min(excess, line.amount_minor);
        if (cut === line.amount_minor) await work.db.exec('UPDATE payment_schedule SET is_cancelled = true WHERE id = $1', [line.id]);
        else await work.db.exec('UPDATE payment_schedule SET amount_minor = $2 WHERE id = $1', [line.id, line.amount_minor - cut]);
        excess -= cut;
      }
    }
    changed = true;
  }

  if (changed) {
    await spreadOverPlan(work.db, bookingId, { relinkAll: true });
  } else {
    // The plan adds up; only place money that lost its instalment or overflows one while another still has room.
    const state = await work.db.one<{ room: number; misplaced: number }>(
      `SELECT
         coalesce((SELECT sum(remaining_minor) FROM v_schedule_status WHERE booking_id = $1 AND NOT is_cancelled), 0)::bigint AS room,
         (coalesce((SELECT sum(paid_minor - amount_minor) FROM v_schedule_status WHERE booking_id = $1 AND NOT is_cancelled AND paid_minor > amount_minor), 0)
          + coalesce((SELECT sum(pa.amount_minor) FROM payment_allocation pa
                      JOIN payment p ON p.id = pa.payment_id
                      LEFT JOIN payment_schedule s ON s.id = pa.schedule_id
                      WHERE pa.booking_id = $1 AND ${COUNTS_AS_PAID} AND (pa.schedule_id IS NULL OR s.is_cancelled)), 0))::bigint AS misplaced`,
      [bookingId],
    );
    if (state.room > 0 && state.misplaced > 0) {
      await spreadOverPlan(work.db, bookingId, { relinkAll: true });
      changed = true;
    }
  }

  if (changed) {
    await work.audit('schedule.synced', 'booking', bookingId, `Échéancier réaligné sur le total du dossier ${booking.ref}`, { booking_total_minor: total, plan_total_before_minor: planTotal });
  }
  return changed;
}

export function registerSchedule(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/bookings/:id/schedule', permission: 'payments.read', params: zIdParams,
    handler: async (ctx, { params }) => planView(ctx.db, await loadBooking(ctx, params.id)),
  });

  route(app, {
    method: 'PUT', url: '/bookings/:id/schedule', permission: ['payments.collect', 'bookings.write'], params: zIdParams, body: planBody,
    handler: async (ctx, { params, body }) => {
      const booking = await loadBooking(ctx, params.id, { lock: true });
      const linesTotal = body.lines.reduce((sum, line) => sum + line.amount_minor, 0);
      if (linesTotal !== booking.total_minor) {
        throw ruleViolation('schedule_total_mismatch', 'The instalments must add up to the total of the booking', { booking_total_minor: booking.total_minor, lines_total_minor: linesTotal });
      }
      if (booking.travel_start && !body.allow_after_departure) {
        const late = body.lines.filter((line) => line.due_on > booking.travel_start);
        if (late.length > 0) {
          throw ruleViolation('due_after_departure', 'An instalment falls after the start of the trip. Confirm with allow_after_departure.', {
            travel_start: booking.travel_start,
            due_on: late.map((line) => line.due_on),
          });
        }
      }
      const keptIds = body.lines.flatMap((line) => (line.id ? [line.id] : []));
      if (new Set(keptIds).size !== keptIds.length) throw badRequest('The same instalment is listed twice');
      const existing = await ctx.db.query<{ id: string }>('SELECT id FROM payment_schedule WHERE booking_id = $1', [booking.id]);
      const existingIds = new Set(existing.map((row) => row.id));
      if (keptIds.some((id) => !existingIds.has(id))) throw notFound('Instalment');

      // Instalments are numbered in the order they fall due.
      const ordered = body.lines.map((line, position) => ({ line, position })).sort((a, b) => a.line.due_on.localeCompare(b.line.due_on) || a.position - b.position);
      await ctx.db.exec('DELETE FROM payment_schedule WHERE booking_id = $1 AND NOT (id = ANY($2::uuid[]))', [booking.id, keptIds]);
      for (const [i, { line }] of ordered.entries()) {
        const values = { seq: i + 1, label: line.label, due_on: line.due_on, amount_minor: line.amount_minor, notes: line.notes ?? null, is_cancelled: false };
        if (line.id) await ctx.db.update('payment_schedule', line.id, values, 'Instalment');
        else await ctx.db.insert('payment_schedule', { booking_id: booking.id, ...values });
      }
      await spreadOverPlan(ctx.db, booking.id, { relinkAll: true });
      await ctx.audit('schedule.replaced', 'booking', booking.id, `Échéancier du dossier ${booking.ref}: ${body.lines.length} échéance(s)`, {
        lines: ordered.map(({ line }) => ({ label: line.label, due_on: line.due_on, amount_minor: line.amount_minor })),
        allow_after_departure: body.allow_after_departure,
      });
      return planView(ctx.db, booking);
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/schedule/reset', permission: ['payments.collect', 'bookings.write'], params: zIdParams,
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id, { lock: true });
      const lines = await defaultPlan(ctx, booking);
      await replaceSchedule(ctx.db, booking.id, lines);
      await spreadOverPlan(ctx.db, booking.id, { relinkAll: true });
      await ctx.audit('schedule.reset', 'booking', booking.id, `Échéancier par défaut pour le dossier ${booking.ref}`, { lines });
      return planView(ctx.db, booking);
    },
  });

  // What the booking hook does, on demand: the plan never depends on the hook having fired.
  route(app, {
    method: 'POST', url: '/bookings/:id/schedule/sync', permission: ['payments.collect', 'bookings.write'], params: zIdParams,
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id, { lock: true });
      const changed = await syncPlan(ctx, booking.id);
      return { ...(await planView(ctx.db, booking)), changed };
    },
  });

  route(app, {
    method: 'GET', url: '/bookings/:id/account', permission: 'payments.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id);
      const balance = await bookingBalance(ctx.db, booking.id);
      const claims = await refundClaims(ctx.db, booking.id);
      const plan = await planView(ctx.db, booking);
      const customer = booking.customer_person_id
        ? await ctx.db.maybeOne('SELECT id, civility, first_name, last_name, phone, cin FROM person WHERE id = $1', [booking.customer_person_id])
        : null;
      const organisation = booking.organisation_id ? await ctx.db.maybeOne('SELECT id, name, ice FROM organisation WHERE id = $1', [booking.organisation_id]) : null;
      const receipts = await ctx.db.query(
        `SELECT p.id, p.receipt_no, p.received_at, p.method, p.status, p.instrument_status, p.instrument_no, p.instrument_bank, p.instrument_due_on,
                p.payer_name, p.amount_minor, p.stamp_duty_minor, p.currency, p.void_reason, u.full_name AS received_by_name,
                sum(pa.amount_minor)::bigint AS allocated_minor,
                (${COUNTS_AS_PAID}) AS counts_as_paid
         FROM payment_allocation pa
         JOIN payment p ON p.id = pa.payment_id
         LEFT JOIN app_user u ON u.id = p.received_by
         WHERE pa.booking_id = $1
         GROUP BY p.id, u.full_name ORDER BY p.received_at DESC, p.receipt_no DESC`,
        [booking.id],
      );
      const refunds = await ctx.db.query(
        `SELECT r.*, rq.full_name AS requested_by_name, ap.full_name AS approved_by_name, pd.full_name AS paid_by_name
         FROM refund r
         LEFT JOIN app_user rq ON rq.id = r.requested_by LEFT JOIN app_user ap ON ap.id = r.approved_by LEFT JOIN app_user pd ON pd.id = r.paid_by
         WHERE r.booking_id = $1 ORDER BY r.requested_at DESC`,
        [booking.id],
      );
      const invoices = await ctx.db.query(
        `SELECT id, kind, number, related_invoice_id, issued_on, currency, total_ht_minor, vat_minor, total_ttc_minor, vat_regime, status
         FROM invoice WHERE booking_id = $1 ORDER BY issued_on DESC, created_at DESC`,
        [booking.id],
      );
      return {
        booking: {
          id: booking.id, ref: booking.ref, kind: booking.kind, status: booking.status, currency: booking.currency,
          total_minor: booking.total_minor, discount_minor: booking.discount_minor, cancellation_fee_minor: booking.cancellation_fee_minor,
          travel_start: booking.travel_start, travel_end: booking.travel_end, destination_label: booking.destination_label,
          customer_person_id: booking.customer_person_id, organisation_id: booking.organisation_id,
        },
        customer,
        organisation,
        total_minor: balance.total_minor,
        paid_minor: balance.paid_minor,
        pending_instrument_minor: balance.pending_instrument_minor,
        refunded_minor: balance.refunded_minor,
        balance_minor: balance.balance_minor,
        // What a new refund request may ask for at most: money in, minus refunds already claimed, minus what the file still owes.
        refundable_minor: Math.max(balance.paid_minor - claims.claimed_minor - owedMinor(booking), 0),
        schedule: plan.items,
        plan_total_minor: plan.plan_total_minor,
        plan_in_sync: plan.in_sync,
        receipts,
        refunds,
        invoices,
      };
    },
  });
}
