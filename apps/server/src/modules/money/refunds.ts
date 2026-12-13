// Refunds to customers: asked by one person, approved by another, then paid out.
//   requested → approved → paid        requested | approved → rejected
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney, OUT_METHODS } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, forbidden, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { emitBookingEvent } from '../../domain/hooks';
import { nextRef } from '../../domain/sequence';
import { raiseWorkItem, resolveWorkItems } from '../../domain/work-items';
import {
  addMovement, assertDrawerHolds, bookingBalance, type BookingBalance, journalOf, likePattern, loadBooking, owedMinor, refundClaims, sessionForCash,
  usableBankAccount, zAmount,
} from './common';

const REFUND_SELECT = `SELECT r.*, b.ref AS booking_ref, b.status AS booking_status,
    rq.full_name AS requested_by_name, ap.full_name AS approved_by_name, pd.full_name AS paid_by_name
  FROM refund r
  JOIN booking b ON b.id = r.booking_id
  LEFT JOIN app_user rq ON rq.id = r.requested_by
  LEFT JOIN app_user ap ON ap.id = r.approved_by
  LEFT JOIN app_user pd ON pd.id = r.paid_by`;

/**
 * A refund never exceeds what was paid, minus the refunds already claimed, minus what the file still owes
 * (its total, or the cancellation fee once cancelled).
 */
async function assertWithinLimit(ctx: Ctx, booking: Row, balance: BookingBalance, amountMinor: number, exceptRefundId: string | null): Promise<void> {
  const claims = await refundClaims(ctx.db, booking.id, exceptRefundId);
  const refundable = Math.max(balance.paid_minor - claims.claimed_minor - owedMinor(booking), 0);
  if (amountMinor > refundable) {
    throw ruleViolation('refund_too_high', 'This is more than what can be refunded on this booking', {
      refundable_minor: refundable, requested_minor: amountMinor, paid_minor: balance.paid_minor, refunds_minor: claims.claimed_minor, owed_minor: owedMinor(booking),
    });
  }
}

async function refundView(ctx: Ctx, id: string): Promise<Row> {
  const refund = await ctx.db.one(`${REFUND_SELECT} WHERE r.id = $1`, [id], 'Refund');
  return { ...refund, balance: await bookingBalance(ctx.db, refund.booking_id), history: await journalOf(ctx.db, 'refund', id) };
}

/** The refund and its booking, both held until the end of the transaction. 404 when the booking is outside the caller's branches. */
async function lockRefund(ctx: Ctx, id: string): Promise<{ refund: Row; booking: Row }> {
  const refund = await ctx.db.one('SELECT * FROM refund WHERE id = $1 FOR UPDATE', [id], 'Refund');
  return { refund, booking: await loadBooking(ctx, refund.booking_id, { lock: true }) };
}

export function registerRefunds(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/refunds', permission: 'payments.read',
    query: zListQuery.extend({ status: z.enum(['requested', 'approved', 'paid', 'rejected']).optional(), booking_id: zId.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (ctx.branchIds) {
        params.push(ctx.branchIds);
        where += ` AND (b.branch_id = ANY($${params.length}::uuid[]) OR b.branch_id IS NULL)`;
      }
      if (query.status) { params.push(query.status); where += ` AND r.status = $${params.length}`; }
      if (query.booking_id) { params.push(query.booking_id); where += ` AND r.booking_id = $${params.length}`; }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(r.refund_no) LIKE $${params.length} OR lower(b.ref) LIKE $${params.length} OR lower(r.reason) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM refund r JOIN booking b ON b.id = r.booking_id ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${REFUND_SELECT} ${where} ORDER BY r.requested_at DESC, r.refund_no DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/refunds/:id', permission: 'payments.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const view = await refundView(ctx, params.id);
      await loadBooking(ctx, view.booking_id);
      return view;
    },
  });

  route(app, {
    method: 'POST', url: '/refunds', permission: 'payments.refund_request',
    body: z.strictObject({ booking_id: zId, amount_minor: zAmount, reason: z.string().trim().min(3).max(500), method: z.enum(OUT_METHODS).nullish() }),
    handler: async (ctx, { body }) => {
      const booking = await loadBooking(ctx, body.booking_id, { lock: true });
      await assertWithinLimit(ctx, booking, await bookingBalance(ctx.db, booking.id), body.amount_minor, null);
      const refund = await ctx.db.insert('refund', {
        booking_id: booking.id,
        refund_no: await nextRef(ctx.db, 'refund', 'RB'),
        amount_minor: body.amount_minor,
        currency: booking.currency,
        method: body.method ?? null,
        reason: body.reason,
        status: 'requested',
        requested_by: ctx.userId,
        requested_at: ctx.now,
      });
      await raiseWorkItem(ctx.db, {
        kind: 'refund_to_approve',
        title: `Remboursement ${refund.refund_no} à approuver — dossier ${booking.ref}`,
        detail: `${formatMoney(body.amount_minor, booking.currency)} — ${body.reason}`,
        entity_type: 'refund', entity_id: refund.id, branch_id: booking.branch_id ?? null, priority: 'normal', created_by: ctx.userId,
      });
      await ctx.audit('refund.requested', 'refund', refund.id, `Remboursement ${refund.refund_no} demandé — dossier ${booking.ref}`, {
        booking_id: booking.id, amount_minor: body.amount_minor, reason: body.reason,
      });
      return refundView(ctx, refund.id);
    },
  });

  route(app, {
    method: 'POST', url: '/refunds/:id/approve', permission: 'payments.refund_approve', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { refund, booking } = await lockRefund(ctx, params.id);
      if (refund.status !== 'requested') throw ruleViolation('bad_status', `A refund that is "${refund.status}" cannot be approved`, { status: refund.status });
      if (refund.requested_by === ctx.userId) throw ruleViolation('four_eyes', 'A refund is approved by someone other than the person who asked for it');
      // What was paid may have moved since the request (a void, a bounced cheque).
      await assertWithinLimit(ctx, booking, await bookingBalance(ctx.db, booking.id), refund.amount_minor, refund.id);
      await ctx.db.update('refund', refund.id, { status: 'approved', approved_by: ctx.userId, approved_at: ctx.now }, 'Refund');
      await resolveWorkItems(ctx.db, 'refund_to_approve', refund.id, ctx.userId);
      await raiseWorkItem(ctx.db, {
        kind: 'refund_to_pay',
        title: `Remboursement ${refund.refund_no} à payer — dossier ${booking.ref}`,
        detail: formatMoney(refund.amount_minor, refund.currency),
        entity_type: 'refund', entity_id: refund.id, branch_id: booking.branch_id ?? null, priority: 'high', created_by: ctx.userId,
      });
      await ctx.audit('refund.approved', 'refund', refund.id, `Remboursement ${refund.refund_no} approuvé`, { amount_minor: refund.amount_minor });
      return refundView(ctx, refund.id);
    },
  });

  route(app, {
    method: 'POST', url: '/refunds/:id/reject', permission: ['payments.refund_approve', 'payments.refund_request'], params: zIdParams,
    body: z.strictObject({ reason: z.string().trim().min(3).max(500) }),
    handler: async (ctx, { params, body }) => {
      const { refund } = await lockRefund(ctx, params.id);
      // Without the right to approve, a person may only withdraw their own request, and only before anyone approved it.
      if (!ctx.can('payments.refund_approve') && (refund.requested_by !== ctx.userId || refund.status !== 'requested')) throw forbidden();
      if (!['requested', 'approved'].includes(refund.status)) throw ruleViolation('bad_status', `A refund that is "${refund.status}" cannot be rejected`, { status: refund.status });
      // The table has one free text besides the customer's reason: it keeps why the refund was refused.
      await ctx.db.update('refund', refund.id, { status: 'rejected', notes: body.reason }, 'Refund');
      await resolveWorkItems(ctx.db, 'refund_to_approve', refund.id, ctx.userId);
      await resolveWorkItems(ctx.db, 'refund_to_pay', refund.id, ctx.userId);
      const withdrawn = refund.requested_by === ctx.userId;
      await ctx.audit('refund.rejected', 'refund', refund.id, `Remboursement ${refund.refund_no} ${withdrawn ? 'retiré par son demandeur' : 'refusé'}`, { reason: body.reason, was: refund.status, withdrawn });
      return refundView(ctx, refund.id);
    },
  });

  route(app, {
    method: 'POST', url: '/refunds/:id/pay', permission: 'payments.collect', params: zIdParams,
    body: z.strictObject({ method: z.enum(OUT_METHODS), cash_session_id: zId.nullish(), bank_account_id: zId.nullish(), reference: zOptText }),
    handler: async (ctx, { params, body }) => {
      if (body.method === 'cash' && body.bank_account_id) throw badRequest('Invalid body', { issues: [{ path: 'bank_account_id', message: 'Not for a cash refund' }] });
      if (body.method !== 'cash' && !body.bank_account_id) throw badRequest('Invalid body', { issues: [{ path: 'bank_account_id', message: 'Say which bank account pays this refund' }] });
      if (body.method !== 'cash' && body.cash_session_id) throw badRequest('Invalid body', { issues: [{ path: 'cash_session_id', message: 'Only for a cash refund' }] });

      const { refund, booking } = await lockRefund(ctx, params.id);
      if (refund.status !== 'approved') throw ruleViolation('bad_status', `A refund that is "${refund.status}" cannot be paid`, { status: refund.status });
      const balance = await bookingBalance(ctx.db, booking.id);
      await assertWithinLimit(ctx, booking, balance, refund.amount_minor, refund.id);
      // Never pay out money that has not really arrived: a cheque still in the drawer or at the bank may bounce.
      const claims = await refundClaims(ctx.db, booking.id, refund.id);
      const cleared = balance.paid_minor - balance.pending_instrument_minor - claims.paid_out_minor - owedMinor(booking);
      if (refund.amount_minor > cleared) {
        throw ruleViolation('funds_not_cleared', 'Part of what this refund gives back is a cheque or an LCN that has not cleared yet', {
          cleared_minor: Math.max(cleared, 0), pending_instrument_minor: balance.pending_instrument_minor, requested_minor: refund.amount_minor,
        });
      }

      let sessionId: string | null = null;
      let bankAccountId: string | null = null;
      if (body.method === 'cash') {
        const session = await sessionForCash(ctx, body.cash_session_id);
        if (session.cash_desk_currency !== refund.currency) {
          throw ruleViolation('currency_mismatch', `This cash desk holds ${session.cash_desk_currency}, the refund is in ${refund.currency}`, { expected: refund.currency, got: session.cash_desk_currency });
        }
        await assertDrawerHolds(ctx.db, session, refund.amount_minor);
        await addMovement(ctx, session, 'refund_out', -refund.amount_minor, { refund_id: refund.id }, refund.refund_no);
        sessionId = session.id;
      } else {
        bankAccountId = (await usableBankAccount(ctx.db, body.bank_account_id as string, refund.currency)).id;
      }
      await ctx.db.update('refund', refund.id, {
        status: 'paid', method: body.method, paid_by: ctx.userId, paid_at: ctx.now, cash_session_id: sessionId, bank_account_id: bankAccountId, reference: body.reference ?? null,
      }, 'Refund');
      await resolveWorkItems(ctx.db, 'refund_to_pay', refund.id, ctx.userId);
      await ctx.audit('refund.paid', 'refund', refund.id, `Remboursement ${refund.refund_no} payé`, { amount_minor: refund.amount_minor, method: body.method, reference: body.reference ?? null });
      await emitBookingEvent(ctx, booking.id, 'payment_changed');
      return refundView(ctx, refund.id);
    },
  });
}
