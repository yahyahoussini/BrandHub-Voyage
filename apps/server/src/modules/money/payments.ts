// Receipts: money received from a customer, one numbered receipt per payment, allocated to one or several bookings.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney, percentOf } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zDateTime, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { emitBookingEvent } from '../../domain/hooks';
import { nextRef } from '../../domain/sequence';
import { raiseWorkItem } from '../../domain/work-items';
import {
  addMovement, agencyClock, assertMaySession, assertSessionOpen, bookingBalances, COUNTS_AS_PAID, dayRangeClause, journalOf, likePattern, lockBookings,
  lockSession, openSessionOfDesk, owedMinor, REFUND_CLAIMS, sessionForCash, usableBankAccount, zAmount, zDateRange, zDay,
} from './common';
import { spreadOverPlan } from './schedule';

// 'online' exists in the closed list for a future payment gateway; nobody types such a receipt by hand.
const RECEIPT_METHODS = ['cash', 'cheque', 'lcn', 'transfer', 'card', 'bank_deposit'] as const;
const PAPER_METHODS: readonly string[] = ['cheque', 'lcn'];
const BANK_METHODS: readonly string[] = ['transfer', 'card', 'bank_deposit'];
const ALL_METHODS = ['cash', 'cheque', 'lcn', 'transfer', 'card', 'bank_deposit', 'online'] as const;
const INSTRUMENT_STATUSES = ['in_hand', 'deposited', 'cleared', 'bounced', 'returned'] as const;

const paymentBody = z.strictObject({
  payer_person_id: zId.nullish(),
  payer_name: z.string().trim().max(200).nullish(),
  method: z.enum(RECEIPT_METHODS),
  amount_minor: zAmount,
  allocations: z.array(z.strictObject({ booking_id: zId, schedule_id: zId.nullish(), amount_minor: zAmount })).min(1).max(50),
  received_at: zDateTime.optional(),
  cash_session_id: zId.nullish(),
  bank_account_id: zId.nullish(),
  instrument_no: zOptText,
  instrument_bank: zOptText,
  instrument_holder: zOptText,
  instrument_due_on: zDay.nullish(),
  reference: zOptText,
  notes: zOptText,
});
type PaymentInput = z.infer<typeof paymentBody>;

/** Rules between fields that depend on the method. Reported like any other validation problem. */
function checkMethodFields(body: PaymentInput): void {
  const issues: { path: string; message: string }[] = [];
  const instrumentFields = ['instrument_no', 'instrument_bank', 'instrument_holder', 'instrument_due_on'] as const;
  if (PAPER_METHODS.includes(body.method)) {
    for (const field of instrumentFields) if (!body[field]) issues.push({ path: field, message: 'Required for a cheque or an LCN' });
  } else {
    for (const field of instrumentFields) if (body[field]) issues.push({ path: field, message: 'Only for a cheque or an LCN' });
  }
  if (BANK_METHODS.includes(body.method)) {
    if (!body.bank_account_id) issues.push({ path: 'bank_account_id', message: 'Required for a transfer, a card payment or a deposit on the agency account' });
  } else if (body.bank_account_id) {
    issues.push({ path: 'bank_account_id', message: 'Only for a transfer, a card payment or a deposit on the agency account' });
  }
  if (!body.payer_person_id && !body.payer_name) issues.push({ path: 'payer_name', message: 'Give the payer: a person or a name' });
  if (issues.length > 0) throw badRequest('Invalid body', { issues });
}

interface Warning {
  code: 'cash_threshold' | 'due_date_past';
  message: string;
  booking_id: string;
  booking_ref: string;
  [key: string]: unknown;
}

/** One line per booking a receipt pays, whatever the number of instalments it was spread over. */
async function allocationsOf(ctx: Ctx, paymentId: string): Promise<Row[]> {
  return ctx.db.query(
    `SELECT pa.id, pa.payment_id, pa.booking_id, b.ref AS booking_ref, b.status AS booking_status, b.destination_label, b.travel_start,
            pa.schedule_id, s.label AS schedule_label, s.due_on AS schedule_due_on, pa.amount_minor, pa.created_at
     FROM payment_allocation pa
     JOIN booking b ON b.id = pa.booking_id
     LEFT JOIN payment_schedule s ON s.id = pa.schedule_id
     WHERE pa.payment_id = $1 ORDER BY b.ref, s.seq NULLS LAST, pa.created_at, pa.id`,
    [paymentId],
  );
}

async function loadPayment(ctx: Ctx, id: string, opts: { lock?: boolean } = {}): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`SELECT p.* FROM payment p WHERE p.id = $1${branchClause(ctx, 'p.branch_id', params)}${opts.lock ? ' FOR UPDATE' : ''}`, params, 'Payment');
}

/** The bookings a receipt pays, with what it pays to each one while it counts. */
async function paidPerBooking(ctx: Ctx, paymentId: string): Promise<{ booking_id: string; amount_minor: number }[]> {
  return ctx.db.query(`SELECT booking_id, sum(amount_minor)::bigint AS amount_minor FROM payment_allocation WHERE payment_id = $1 GROUP BY booking_id`, [paymentId]);
}

/**
 * Taking a receipt out of what a booking has been paid (void, paper given back) must not leave the booking with less
 * money in than refunds already claimed on it.
 */
export async function assertNoRefundReliesOn(ctx: Ctx, paymentId: string): Promise<string[]> {
  const shares = await paidPerBooking(ctx, paymentId);
  const bookingIds = shares.map((s) => s.booking_id);
  await lockBookings(ctx, bookingIds);
  const balances = await bookingBalances(ctx.db, bookingIds);
  for (const share of shares) {
    const balance = balances.find((b) => b.booking_id === share.booking_id);
    const claimed = (await ctx.db.scalar<number>(`SELECT coalesce(sum(amount_minor), 0)::bigint FROM refund WHERE booking_id = $1 AND status IN ${REFUND_CLAIMS}`, [share.booking_id])) ?? 0;
    const paidAfter = (balance?.paid_minor ?? 0) - share.amount_minor;
    if (paidAfter < claimed) {
      throw ruleViolation('would_overdraw', 'A refund relies on this receipt: the booking would have less paid than refunded', {
        booking_id: share.booking_id, booking_ref: balance?.booking_ref, paid_after_minor: paidAfter, refunds_minor: claimed,
      });
    }
  }
  return bookingIds;
}

export function registerPayments(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/payments', permission: 'payments.collect', body: paymentBody,
    handler: async (ctx, { body }) => {
      checkMethodFields(body);
      // Taken offline: the provisional number printed on the device (X-Offline-Receipt, checked in core/offline.ts).
      const offlineNo = ctx.offline?.receiptNo ?? null;
      if (offlineNo) {
        const taken = await ctx.db.maybeOne<{ receipt_no: string }>('SELECT receipt_no FROM payment WHERE offline_receipt_no = $1', [offlineNo]);
        if (taken) throw ruleViolation('offline_receipt_taken', 'This provisional number is already on a receipt', { offline_receipt_no: offlineNo, receipt_no: taken.receipt_no });
      }
      // Sent late from a device, the money was received when the person took it there, not when it reached the server.
      const receivedAt = body.received_at ? new Date(body.received_at) : (ctx.offline?.at ?? ctx.now);
      if (receivedAt.getTime() > ctx.now.getTime() + 5 * 60_000) throw badRequest('Invalid body', { issues: [{ path: 'received_at', message: 'A receipt cannot be dated in the future' }] });

      const payer = body.payer_person_id ? await ctx.db.get('person', body.payer_person_id, 'Person') : null;
      const payerName = body.payer_name || (payer ? `${payer.first_name} ${payer.last_name}`.trim() : '');

      const bookings = await lockBookings(ctx, body.allocations.map((a) => a.booking_id));
      const allocated = body.allocations.reduce((sum, a) => sum + a.amount_minor, 0);
      if (allocated !== body.amount_minor) {
        throw ruleViolation('allocation_mismatch', 'The allocations must add up to the amount received', { amount_minor: body.amount_minor, allocations_minor: allocated });
      }
      const currencies = new Set([...bookings.values()].map((b) => b.currency as string));
      if (currencies.size > 1) throw ruleViolation('currency_mismatch', 'One receipt cannot pay bookings in different currencies', { currencies: [...currencies] });
      const currency = [...currencies][0] as string;

      const before = await bookingBalances(ctx.db, [...bookings.keys()]);
      const wanted = new Map<string, number>();
      for (const a of body.allocations) wanted.set(a.booking_id, (wanted.get(a.booking_id) ?? 0) + a.amount_minor);
      for (const [bookingId, amount] of wanted) {
        const booking = bookings.get(bookingId) as Row;
        // An option holds seats for free and for a short time; money comes with the confirmation, which writes the
        // payment plan. Money on an option would have no instalment to land on and could lapse back into a quote.
        if (booking.status === 'quote' || booking.status === 'option') {
          throw ruleViolation('booking_not_payable', `Booking ${booking.ref} is not confirmed yet: confirm it before taking money`, { booking_id: bookingId, booking_ref: booking.ref, status: booking.status });
        }
        const balance = before.find((b) => b.booking_id === bookingId);
        const open = owedMinor(booking) - (balance?.paid_minor ?? 0) + (balance?.refunded_minor ?? 0);
        if (amount > open) {
          throw ruleViolation('over_allocation', `Booking ${booking.ref} cannot take more than what it still owes`, {
            booking_id: bookingId, booking_ref: booking.ref, balance_minor: Math.max(open, 0), requested_minor: amount,
          });
        }
      }

      // Cash always lives in a session. Other receipts remember the session the cashier had open, when there was one,
      // so the end-of-day sheet lists the cheques and slips taken during it.
      let session: Row | null = null;
      if (body.method === 'cash') {
        session = await sessionForCash(ctx, body.cash_session_id);
        if (session.cash_desk_currency !== currency) {
          throw ruleViolation('currency_mismatch', `This cash desk holds ${session.cash_desk_currency}, the booking is in ${currency}`, { expected: currency, got: session.cash_desk_currency });
        }
      } else if (body.cash_session_id) {
        session = await lockSession(ctx.db, body.cash_session_id);
        assertMaySession(ctx, session);
        assertSessionOpen(session);
      } else {
        session = await ctx.db.maybeOne(
          `SELECT s.*, d.branch_id AS cash_desk_branch_id FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id
           WHERE s.opened_by = $1 AND s.status = 'open' ORDER BY s.opened_at DESC LIMIT 1`,
          [ctx.userId],
        );
      }
      const bankAccount = body.bank_account_id ? await usableBankAccount(ctx.db, body.bank_account_id, currency) : null;

      const stampDuty = body.method === 'cash' && ctx.settings.stamp_duty_cash_enabled ? percentOf(body.amount_minor, ctx.settings.stamp_duty_cash_bp) : 0;
      const firstBooking = bookings.get((body.allocations[0] as { booking_id: string }).booking_id) as Row;
      const isPaper = PAPER_METHODS.includes(body.method);
      const payment = await ctx.db.insert('payment', {
        branch_id: (body.method === 'cash' ? session?.cash_desk_branch_id : null) ?? ctx.user.branch_id ?? firstBooking.branch_id ?? null,
        receipt_no: await nextRef(ctx.db, 'receipt', ctx.settings.receipt_prefix),
        payer_person_id: payer?.id ?? null,
        payer_name: payerName,
        method: body.method,
        amount_minor: body.amount_minor,
        currency,
        stamp_duty_minor: stampDuty,
        received_at: receivedAt,
        received_by: ctx.userId,
        cash_session_id: session?.id ?? null,
        bank_account_id: bankAccount?.id ?? null,
        instrument_no: isPaper ? body.instrument_no : null,
        instrument_bank: isPaper ? body.instrument_bank : null,
        instrument_holder: isPaper ? body.instrument_holder : null,
        instrument_due_on: isPaper ? body.instrument_due_on : null,
        instrument_status: isPaper ? 'in_hand' : null,
        reference: body.reference ?? null,
        notes: body.notes ?? null,
        offline_device_id: offlineNo ? ctx.offline?.deviceId : null,
        offline_receipt_no: offlineNo,
        offline_at: offlineNo ? ctx.offline?.at : null,
      });

      // An instalment named by the cashier takes what it still has room for; the rest goes to the oldest open instalments.
      for (const a of body.allocations) {
        let loose = a.amount_minor;
        if (a.schedule_id) {
          const line = await ctx.db.maybeOne<{ remaining_minor: number }>(
            'SELECT remaining_minor FROM v_schedule_status WHERE schedule_id = $1 AND booking_id = $2 AND NOT is_cancelled',
            [a.schedule_id, a.booking_id],
          );
          if (!line) throw ruleViolation('schedule_not_in_booking', 'This instalment does not belong to the booking or was cancelled', { booking_id: a.booking_id, schedule_id: a.schedule_id });
          const onLine = Math.min(loose, line.remaining_minor);
          if (onLine > 0) {
            await ctx.db.insert('payment_allocation', { payment_id: payment.id, booking_id: a.booking_id, schedule_id: a.schedule_id, amount_minor: onLine });
            loose -= onLine;
          }
        }
        if (loose > 0) await ctx.db.insert('payment_allocation', { payment_id: payment.id, booking_id: a.booking_id, amount_minor: loose });
      }
      for (const bookingId of bookings.keys()) await spreadOverPlan(ctx.db, bookingId, { relinkAll: false });

      if (body.method === 'cash' && session) {
        await addMovement(ctx, session, 'payment_in', body.amount_minor + stampDuty, { payment_id: payment.id }, payment.receipt_no);
      }

      const warnings: Warning[] = [];
      for (const [bookingId, booking] of bookings) {
        if (body.method === 'cash' && ctx.settings.cash_alert_minor > 0) {
          const cashSoFar = (await ctx.db.scalar<number>(
            `SELECT coalesce(sum(pa.amount_minor), 0)::bigint
             FROM payment_allocation pa JOIN payment p ON p.id = pa.payment_id
             WHERE pa.booking_id = $1 AND p.status = 'valid' AND p.method = 'cash'
               AND (($2::uuid IS NOT NULL AND p.payer_person_id = $2::uuid) OR ($2::uuid IS NULL AND p.payer_person_id IS NULL AND lower(btrim(p.payer_name)) = lower(btrim($3))))`,
            [bookingId, payer?.id ?? null, payerName],
          )) ?? 0;
          if (cashSoFar >= ctx.settings.cash_alert_minor) {
            warnings.push({
              code: 'cash_threshold', booking_id: bookingId, booking_ref: booking.ref,
              message: `Cash received from ${payerName} on booking ${booking.ref} has reached the alert threshold`,
              cash_total_minor: cashSoFar, threshold_minor: ctx.settings.cash_alert_minor,
            });
            await raiseWorkItem(ctx.db, {
              kind: 'cash_threshold',
              title: `Espèces au-delà du seuil — dossier ${booking.ref}`,
              detail: `${payerName} a réglé ${formatMoney(cashSoFar, currency)} en espèces sur ce dossier (seuil : ${formatMoney(ctx.settings.cash_alert_minor, currency)}).`,
              entity_type: 'booking', entity_id: bookingId, branch_id: booking.branch_id ?? null, priority: 'high', created_by: ctx.userId,
            });
          }
        }
        if (isPaper && booking.travel_start && body.instrument_due_on && body.instrument_due_on > booking.travel_start) {
          warnings.push({
            code: 'due_date_past', booking_id: bookingId, booking_ref: booking.ref,
            message: `This ${body.method === 'lcn' ? 'LCN' : 'cheque'} falls due after the trip of booking ${booking.ref} starts`,
            instrument_due_on: body.instrument_due_on, travel_start: booking.travel_start,
          });
        }
      }

      await ctx.audit('payment.created', 'payment', payment.id, `Reçu ${payment.receipt_no} — ${payerName}`, {
        receipt_no: payment.receipt_no, offline_receipt_no: payment.offline_receipt_no ?? undefined, method: body.method, amount_minor: body.amount_minor, stamp_duty_minor: stampDuty, currency,
        bookings: [...wanted].map(([booking_id, amount_minor]) => ({ booking_id, amount_minor })),
        warnings: warnings.map((w) => w.code),
      });
      for (const bookingId of bookings.keys()) await emitBookingEvent(ctx, bookingId, 'payment_changed');

      return {
        ...payment,
        total_collected_minor: body.amount_minor + stampDuty,
        allocations: await allocationsOf(ctx, payment.id),
        balances: await bookingBalances(ctx.db, [...bookings.keys()]),
        warnings,
      };
    },
  });

  route(app, {
    method: 'GET', url: '/payments', permission: 'payments.read',
    query: zListQuery.extend({
      method: z.enum(ALL_METHODS).optional(),
      status: z.enum(['valid', 'void']).optional(),
      ...zDateRange,
      booking_id: zId.optional(),
      payer_person_id: zId.optional(),
      cash_session_id: zId.optional(),
      instrument_status: z.enum(INSTRUMENT_STATUSES).optional(),
    }),
    handler: async (ctx, { query }) => {
      const { tz } = await agencyClock(ctx.db, ctx.agencyId);
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'p.branch_id', params)}`;
      const eq = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      eq('p.method', query.method);
      eq('p.status', query.status);
      eq('p.payer_person_id', query.payer_person_id);
      eq('p.cash_session_id', query.cash_session_id);
      eq('p.instrument_status', query.instrument_status);
      where += dayRangeClause('p.received_at', query.from, query.to, tz, params);
      if (query.booking_id) {
        params.push(query.booking_id);
        where += ` AND EXISTS (SELECT 1 FROM payment_allocation pa WHERE pa.payment_id = p.id AND pa.booking_id = $${params.length})`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(p.receipt_no) LIKE $${params.length} OR lower(coalesce(p.offline_receipt_no, '')) LIKE $${params.length} OR lower(p.payer_name) LIKE $${params.length} OR lower(coalesce(p.instrument_no, '')) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM payment p ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT p.*, (p.amount_minor + p.stamp_duty_minor) AS total_collected_minor, u.full_name AS received_by_name,
                coalesce((SELECT json_agg(json_build_object('booking_id', x.booking_id, 'booking_ref', x.ref, 'amount_minor', x.amount_minor) ORDER BY x.ref)
                          FROM (SELECT pa.booking_id, b.ref, sum(pa.amount_minor)::bigint AS amount_minor
                                FROM payment_allocation pa JOIN booking b ON b.id = pa.booking_id
                                WHERE pa.payment_id = p.id GROUP BY pa.booking_id, b.ref) x), '[]'::json) AS bookings
         FROM payment p LEFT JOIN app_user u ON u.id = p.received_by
         ${where} ORDER BY p.received_at DESC, p.receipt_no DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  // Totals of what was really received over a period, and of the stamp duty collected with it (declared every month).
  route(app, {
    method: 'GET', url: '/payments/summary', permission: 'payments.read',
    query: z.object({ from: zDay, to: zDay, group: z.enum(['day', 'method', 'user', 'branch']).default('day') }),
    handler: async (ctx, { query }) => {
      if (query.to < query.from) throw badRequest('Invalid query', { issues: [{ path: 'to', message: 'The period ends before it starts' }] });
      const { tz } = await agencyClock(ctx.db, ctx.agencyId);
      const params: unknown[] = [];
      const where = `WHERE ${COUNTS_AS_PAID}${branchClause(ctx, 'p.branch_id', params)}${dayRangeClause('p.received_at', query.from, query.to, tz, params)}`;
      const sums = `count(*)::int AS count, sum(amount_minor)::bigint AS amount_minor, sum(stamp_duty_minor)::bigint AS stamp_duty_minor,
                    sum(amount_minor + stamp_duty_minor)::bigint AS collected_minor`;
      const totals = await ctx.db.query(`SELECT p.currency, ${sums} FROM payment p ${where} GROUP BY p.currency ORDER BY p.currency`, params);

      let key = 'p.method';
      let label = 'p.method';
      if (query.group === 'day') {
        params.push(tz);
        key = `to_char(p.received_at AT TIME ZONE $${params.length}, 'YYYY-MM-DD')`;
        label = key;
      } else if (query.group === 'user') {
        key = 'p.received_by::text';
        label = 'u.full_name';
      } else if (query.group === 'branch') {
        key = 'p.branch_id::text';
        label = 'br.name';
      }
      const items = await ctx.db.query(
        `WITH received AS (
           SELECT ${key} AS key, ${label} AS label, p.currency, p.amount_minor, p.stamp_duty_minor
           FROM payment p LEFT JOIN app_user u ON u.id = p.received_by LEFT JOIN branch br ON br.id = p.branch_id
           ${where}
         )
         SELECT key, max(label) AS label, currency, ${sums} FROM received GROUP BY key, currency ORDER BY key NULLS LAST, currency`,
        params,
      );
      return { from: query.from, to: query.to, group: query.group, items, totals };
    },
  });

  // Everything a printed receipt shows.
  route(app, {
    method: 'GET', url: '/payments/:id', permission: 'payments.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const payment = await loadPayment(ctx, params.id);
      const agency = await ctx.db.one(
        `SELECT legal_name, trade_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, city, address, phone, email, website, logo_attachment_id
         FROM agency WHERE id = $1`,
        [ctx.agencyId],
        'Agency',
      );
      const allocations = await allocationsOf(ctx, payment.id);
      const names = await ctx.db.one(
        `SELECT (SELECT full_name FROM app_user WHERE id = $1) AS received_by_name, (SELECT full_name FROM app_user WHERE id = $2) AS voided_by_name,
                (SELECT name FROM branch WHERE id = $3) AS branch_name`,
        [payment.received_by, payment.voided_by, payment.branch_id],
      );
      return {
        ...payment,
        total_collected_minor: payment.amount_minor + payment.stamp_duty_minor,
        ...names,
        agency: { ...agency, document_footer: ctx.settings.document_footer },
        payer: payment.payer_person_id
          ? await ctx.db.maybeOne('SELECT id, civility, first_name, last_name, first_name_ar, last_name_ar, cin, phone, address, city FROM person WHERE id = $1', [payment.payer_person_id])
          : null,
        cash_desk: payment.cash_session_id
          ? await ctx.db.maybeOne('SELECT d.id, d.name FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id WHERE s.id = $1', [payment.cash_session_id])
          : null,
        bank_account: payment.bank_account_id ? await ctx.db.maybeOne('SELECT id, bank_name, label, rib FROM bank_account WHERE id = $1', [payment.bank_account_id]) : null,
        allocations,
        balances: await bookingBalances(ctx.db, allocations.map((a) => a.booking_id as string)),
        bank_deposits: await ctx.db.query(
          `SELECT d.id, d.deposited_on, d.reference, d.bank_account_id, ba.label AS bank_account_label
           FROM bank_deposit_item i JOIN bank_deposit d ON d.id = i.deposit_id JOIN bank_account ba ON ba.id = d.bank_account_id
           WHERE i.payment_id = $1 ORDER BY d.deposited_on`,
          [payment.id],
        ),
        history: await journalOf(ctx.db, 'payment', payment.id),
      };
    },
  });

  route(app, {
    method: 'POST', url: '/payments/:id/void', permission: 'payments.void', params: zIdParams,
    body: z.strictObject({ reason: z.string().trim().min(3).max(500) }),
    handler: async (ctx, { params, body }) => {
      const payment = await loadPayment(ctx, params.id, { lock: true });
      if (payment.status !== 'valid') throw ruleViolation('bad_status', 'This receipt is already void');
      if (payment.instrument_status && payment.instrument_status !== 'in_hand') {
        throw ruleViolation('instrument_not_in_hand', 'This cheque or LCN has left the drawer: it can no longer be voided', { instrument_status: payment.instrument_status });
      }
      const bookingIds = await assertNoRefundReliesOn(ctx, payment.id);

      if (payment.method === 'cash') {
        // The cash goes back out of the drawer it went into, in whatever session is open on that desk today.
        const original = await ctx.db.one('SELECT cash_desk_id FROM cash_session WHERE id = $1', [payment.cash_session_id], 'Cash session');
        const session = await openSessionOfDesk(ctx.db, original.cash_desk_id);
        if (!session) throw ruleViolation('no_open_session', 'No session is open on the cash desk this receipt was taken at', { cash_desk_id: original.cash_desk_id });
        await addMovement(ctx, session, 'payment_void', -(payment.amount_minor + payment.stamp_duty_minor), { payment_id: payment.id }, `Annulation ${payment.receipt_no}`);
      }
      const voided = await ctx.db.update('payment', payment.id, { status: 'void', void_reason: body.reason, voided_by: ctx.userId, voided_at: ctx.now }, 'Payment');
      await ctx.audit('payment.voided', 'payment', payment.id, `Reçu ${payment.receipt_no} annulé`, { reason: body.reason, amount_minor: payment.amount_minor, method: payment.method });
      for (const bookingId of bookingIds) await emitBookingEvent(ctx, bookingId, 'payment_changed');
      return { ...voided, allocations: await allocationsOf(ctx, payment.id), balances: await bookingBalances(ctx.db, bookingIds) };
    },
  });
}
