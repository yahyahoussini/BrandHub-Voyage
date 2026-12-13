// Cheques and LCN (lettres de change normalisées): where each paper is, and what the bank said about it.
//   in_hand → deposited (only through a bank deposit) → cleared | bounced
//   in_hand → returned (given back to the customer)
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney } from '@voyage/shared';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, route, zIdParams, zListQuery, zOptText } from '../../core/http';
import { emitBookingEvent } from '../../domain/hooks';
import { raiseWorkItem } from '../../domain/work-items';
import { bookingBalances, likePattern, zDay } from './common';
import { assertNoRefundReliesOn } from './payments';

const NEXT: Record<string, readonly string[]> = { in_hand: ['returned'], deposited: ['cleared', 'bounced'] };

export function registerInstruments(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/instruments', permission: ['payments.read', 'cash.supervise'],
    query: zListQuery.extend({
      status: z.enum(['in_hand', 'deposited', 'cleared', 'bounced', 'returned']).optional(),
      method: z.enum(['cheque', 'lcn']).optional(),
      due_from: zDay.optional(),
      due_to: zDay.optional(),
      bank: z.string().trim().max(100).optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      // A voided receipt means the paper was never kept: it does not belong in the follow-up.
      let where = `WHERE p.method IN ('cheque','lcn') AND p.status = 'valid'${branchClause(ctx, 'p.branch_id', params)}`;
      const add = (sql: string, value: unknown) => {
        if (value === undefined || value === '') return;
        params.push(value);
        where += ` AND ${sql.replace('?', `$${params.length}`)}`;
      };
      add('p.instrument_status = ?', query.status);
      add('p.method = ?', query.method);
      add('p.instrument_due_on >= ?::date', query.due_from);
      add('p.instrument_due_on <= ?::date', query.due_to);
      add(`lower(p.instrument_bank) LIKE ?`, query.bank ? likePattern(query.bank) : undefined);
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(p.instrument_no) LIKE $${params.length} OR lower(p.payer_name) LIKE $${params.length} OR lower(coalesce(p.instrument_holder, '')) LIKE $${params.length} OR lower(p.receipt_no) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM payment p ${where}`, params);
      const totals = await ctx.db.query(
        `SELECT p.instrument_status, p.currency, count(*)::int AS count, sum(p.amount_minor)::bigint AS amount_minor
         FROM payment p ${where} GROUP BY p.instrument_status, p.currency ORDER BY p.instrument_status, p.currency`,
        params,
      );
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT p.id, p.receipt_no, p.method, p.payer_person_id, p.payer_name, p.amount_minor, p.currency, p.received_at, p.branch_id,
                p.instrument_no, p.instrument_bank, p.instrument_holder, p.instrument_due_on, p.instrument_status, p.bank_account_id,
                ba.label AS bank_account_label,
                (SELECT max(d.deposited_on) FROM bank_deposit_item i JOIN bank_deposit d ON d.id = i.deposit_id WHERE i.payment_id = p.id) AS deposited_on,
                coalesce((SELECT json_agg(json_build_object('booking_id', x.booking_id, 'booking_ref', x.ref, 'amount_minor', x.amount_minor) ORDER BY x.ref)
                          FROM (SELECT pa.booking_id, b.ref, sum(pa.amount_minor)::bigint AS amount_minor
                                FROM payment_allocation pa JOIN booking b ON b.id = pa.booking_id
                                WHERE pa.payment_id = p.id GROUP BY pa.booking_id, b.ref) x), '[]'::json) AS bookings
         FROM payment p LEFT JOIN bank_account ba ON ba.id = p.bank_account_id
         ${where} ORDER BY p.instrument_due_on, p.receipt_no LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total, totals };
    },
  });

  route(app, {
    method: 'POST', url: '/payments/:id/instrument-status', permission: 'cash.supervise', params: zIdParams,
    body: z.strictObject({ to: z.enum(['cleared', 'bounced', 'returned']), note: zOptText }),
    handler: async (ctx, { params, body }) => {
      // The reason matters when the paper did not turn into money.
      if (body.to !== 'cleared' && !body.note) throw badRequest('Invalid body', { issues: [{ path: 'note', message: 'Say why the paper bounced or was given back' }] });
      const lookup: unknown[] = [params.id];
      const payment = await ctx.db.one(`SELECT p.* FROM payment p WHERE p.id = $1${branchClause(ctx, 'p.branch_id', lookup)} FOR UPDATE`, lookup, 'Payment');
      if (!payment.instrument_status) throw ruleViolation('not_an_instrument', 'This receipt is not a cheque or an LCN');
      if (payment.status !== 'valid') throw ruleViolation('bad_status', 'This receipt is void');
      if (!(NEXT[payment.instrument_status] ?? []).includes(body.to)) {
        throw ruleViolation('bad_status', `A paper that is "${payment.instrument_status}" cannot become "${body.to}"`, { from: payment.instrument_status, to: body.to });
      }

      // Giving paper back is a choice, so it obeys the same limit as a void. A bounce is a fact: it is recorded whatever follows.
      const bookingIds =
        body.to === 'returned'
          ? await assertNoRefundReliesOn(ctx, payment.id)
          : (await ctx.db.query<{ booking_id: string }>('SELECT DISTINCT booking_id FROM payment_allocation WHERE payment_id = $1', [payment.id])).map((r) => r.booking_id);

      const updated = await ctx.db.update('payment', payment.id, { instrument_status: body.to }, 'Payment');
      const paper = payment.method === 'lcn' ? 'LCN' : 'Chèque';
      const words = { cleared: 'encaissé', bounced: 'impayé', returned: 'rendu au client' }[body.to];
      await ctx.audit(`payment.instrument_${body.to}`, 'payment', payment.id, `${paper} n° ${payment.instrument_no} ${words} (reçu ${payment.receipt_no})`, {
        from: payment.instrument_status, to: body.to, note: body.note ?? null, amount_minor: payment.amount_minor,
      });
      if (body.to === 'bounced') {
        await raiseWorkItem(ctx.db, {
          kind: 'cheque_bounced',
          title: `${paper} impayé n° ${payment.instrument_no} — ${payment.payer_name}`,
          detail: `Reçu ${payment.receipt_no}, ${formatMoney(payment.amount_minor, payment.currency)}, ${payment.instrument_bank}. ${body.note ?? ''}`.trim(),
          entity_type: 'payment', entity_id: payment.id, branch_id: payment.branch_id ?? null, priority: 'urgent', created_by: ctx.userId,
        });
      }
      for (const bookingId of bookingIds) await emitBookingEvent(ctx, bookingId, 'payment_changed');
      return { ...updated, balances: await bookingBalances(ctx.db, bookingIds) };
    },
  });
}
