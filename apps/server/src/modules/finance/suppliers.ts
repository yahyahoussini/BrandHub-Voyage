// The supplier side of money: invoices received, payments made, what is still owed and since when.
// An invoice's status follows its payments (open → partial → paid). Nothing is deleted: an invoice is voided,
// a payment is reversed, each with who, when and why.
import { OUT_METHODS } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { type Ctx, route, zCurrency, zDate, zId, zIdParams, zListQuery, zOptText, zQueryBool, zText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import {
  assertDrawerHolds, assertNotInFuture, likePattern, madMinor, mustExist, openSessionOfDesk, resolveRate, sessionForCash, usableBankAccount, zAmount, zRate,
} from './shared';

const invoiceCreate = z.strictObject({
  supplier_id: zId,
  departure_id: zId.nullish(),
  booking_id: zId.nullish(),
  number: zOptText,
  label: zOptText,
  issued_on: zDate.optional(),
  due_on: zDate.nullish(),
  currency: zCurrency.optional(),
  amount_minor: zAmount,
  fx_rate: zRate.optional(),
  attachment_id: zId.nullish(),
  notes: zOptText,
});

const invoicePatch = z.strictObject({
  supplier_id: zId.optional(),
  departure_id: zId.nullish(),
  booking_id: zId.nullish(),
  number: zOptText,
  label: zOptText,
  issued_on: zDate.optional(),
  due_on: zDate.nullish(),
  currency: zCurrency.optional(),
  amount_minor: zAmount.optional(),
  fx_rate: zRate.optional(),
  attachment_id: zId.nullish(),
  notes: zOptText,
});

const paymentCreate = z.strictObject({
  supplier_id: zId,
  supplier_invoice_id: zId.nullish(),
  departure_id: zId.nullish(),
  paid_on: zDate.optional(),
  method: z.enum(OUT_METHODS).default('transfer'),
  amount_minor: zAmount,
  currency: zCurrency.optional(),
  fx_rate: zRate.optional(),
  bank_account_id: zId.nullish(),
  cash_session_id: zId.nullish(),
  reference: zOptText,
  exchange_file_ref: zOptText,
  notes: zOptText,
});

const reasonBody = z.strictObject({ reason: zText });

// paid_minor counts live payments only; a void invoice has nothing left to pay.
const INVOICE_SQL = `SELECT i.*, s.name AS supplier_name, d.code AS departure_code, b.ref AS booking_ref,
    coalesce(p.paid_minor, 0)::bigint AS paid_minor,
    (CASE WHEN i.status = 'void' THEN 0 ELSE greatest(i.amount_minor - coalesce(p.paid_minor, 0), 0) END)::bigint AS remaining_minor
  FROM supplier_invoice i
  JOIN supplier s ON s.id = i.supplier_id
  LEFT JOIN departure d ON d.id = i.departure_id
  LEFT JOIN booking b ON b.id = i.booking_id
  LEFT JOIN LATERAL (
    SELECT sum(sp.amount_minor) AS paid_minor FROM supplier_payment sp WHERE sp.supplier_invoice_id = i.id AND sp.reversed_at IS NULL
  ) p ON true`;

const PAYMENT_SQL = `SELECT p.*, s.name AS supplier_name, i.number AS invoice_number, i.label AS invoice_label, d.code AS departure_code,
    ba.label AS bank_account_label, u.full_name AS user_name
  FROM supplier_payment p
  JOIN supplier s ON s.id = p.supplier_id
  LEFT JOIN supplier_invoice i ON i.id = p.supplier_invoice_id
  LEFT JOIN departure d ON d.id = p.departure_id
  LEFT JOIN bank_account ba ON ba.id = p.bank_account_id
  LEFT JOIN app_user u ON u.id = p.user_id`;

async function paidOnInvoice(db: Db, invoiceId: string): Promise<number> {
  return (await db.scalar<number>('SELECT coalesce(sum(amount_minor), 0)::bigint FROM supplier_payment WHERE supplier_invoice_id = $1 AND reversed_at IS NULL', [invoiceId])) ?? 0;
}

/** open → partial → paid, from the live payments. A void invoice stays void. */
async function refreshInvoiceStatus(db: Db, invoiceId: string): Promise<void> {
  await db.exec(
    `UPDATE supplier_invoice i
     SET status = CASE WHEN p.paid >= i.amount_minor THEN 'paid' WHEN p.paid > 0 THEN 'partial' ELSE 'open' END
     FROM (SELECT coalesce(sum(amount_minor), 0) AS paid FROM supplier_payment WHERE supplier_invoice_id = $1 AND reversed_at IS NULL) p
     WHERE i.id = $1 AND i.status <> 'void'`,
    [invoiceId],
  );
}

async function assertNumberFree(db: Db, supplierId: string, number: string | null | undefined, exceptId: string | null): Promise<void> {
  if (!number) return;
  const taken = await db.maybeOne(
    `SELECT id FROM supplier_invoice WHERE supplier_id = $1 AND number = $2 AND status <> 'void' AND ($3::uuid IS NULL OR id <> $3::uuid) LIMIT 1`,
    [supplierId, number, exceptId],
  );
  if (taken) throw ruleViolation('duplicate_invoice_number', 'This supplier already has an invoice with this number', { supplier_invoice_id: taken.id });
}

/** The invoice a payment goes against, held until the transaction ends, checked against the payment. */
async function invoiceForPayment(db: Db, invoiceId: string, supplierId: string, currency: string | null, amountMinor: number): Promise<Row> {
  const invoice = await db.one('SELECT * FROM supplier_invoice WHERE id = $1 FOR UPDATE', [invoiceId], 'Supplier invoice');
  if (invoice.supplier_id !== supplierId) throw ruleViolation('invoice_supplier_mismatch', 'This invoice belongs to another supplier');
  if (invoice.status === 'void' || invoice.status === 'paid') {
    throw ruleViolation('bad_status', `This invoice is ${invoice.status}: it takes no payment`, { status: invoice.status });
  }
  if (currency && currency !== invoice.currency) {
    throw ruleViolation('currency_mismatch', `This invoice is in ${invoice.currency}, not ${currency}`, { expected: invoice.currency, got: currency });
  }
  const remaining = (invoice.amount_minor as number) - (await paidOnInvoice(db, invoiceId));
  if (amountMinor > remaining) {
    throw ruleViolation('over_payment', 'This is more than what is left to pay on the invoice', { remaining_minor: remaining, requested_minor: amountMinor });
  }
  return invoice;
}

function movementNote(payment: Row, supplierName: string, prefix: string): string {
  return `${prefix} ${payment.id} · ${supplierName}${payment.reference ? ` · ${payment.reference}` : ''}`;
}

/** Cash going back into or out of a drawer for a supplier payment must be in the drawer's own currency. */
function assertDrawerCurrency(session: Row, currency: string): void {
  if (session.cash_desk_currency !== currency) {
    throw ruleViolation('currency_mismatch', `This cash desk is in ${session.cash_desk_currency}, not ${currency}`, { expected: session.cash_desk_currency, got: currency });
  }
}

async function paymentWithInvoice(ctx: Ctx, paymentId: string): Promise<Row> {
  const payment = await ctx.db.one(`${PAYMENT_SQL} WHERE p.id = $1`, [paymentId], 'Supplier payment');
  const invoice = payment.supplier_invoice_id ? await ctx.db.maybeOne(`${INVOICE_SQL} WHERE i.id = $1`, [payment.supplier_invoice_id]) : null;
  return { ...payment, invoice_status: invoice?.status ?? null, invoice_remaining_minor: invoice?.remaining_minor ?? null };
}

export function registerSupplierRoutes(app: FastifyInstance): void {
  // ── Invoices ──

  route(app, {
    method: 'GET', url: '/supplier-invoices', permission: 'finance.read',
    query: zListQuery.extend({
      supplier_id: zId.optional(),
      // 'unpaid' = open or partial.
      status: z.enum(['open', 'partial', 'paid', 'void', 'unpaid']).optional(),
      due_before: zDate.optional(),
      departure_id: zId.optional(),
      booking_id: zId.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) { params.push(likePattern(query.q)); where += ` AND (lower(coalesce(i.number, '')) LIKE $${params.length} OR lower(coalesce(i.label, '')) LIKE $${params.length} OR lower(s.name) LIKE $${params.length})`; }
      if (query.supplier_id) { params.push(query.supplier_id); where += ` AND i.supplier_id = $${params.length}`; }
      if (query.status === 'unpaid') where += ` AND i.status IN ('open', 'partial')`;
      else if (query.status) { params.push(query.status); where += ` AND i.status = $${params.length}`; }
      if (query.due_before) { params.push(query.due_before); where += ` AND i.due_on < $${params.length}::date`; }
      if (query.departure_id) { params.push(query.departure_id); where += ` AND i.departure_id = $${params.length}`; }
      if (query.booking_id) { params.push(query.booking_id); where += ` AND i.booking_id = $${params.length}`; }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM supplier_invoice i JOIN supplier s ON s.id = i.supplier_id ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${INVOICE_SQL} ${where} ORDER BY i.issued_on DESC, i.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/supplier-invoices/:id', permission: 'finance.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const invoice = await ctx.db.one(`${INVOICE_SQL} WHERE i.id = $1`, [params.id], 'Supplier invoice');
      const payments = await ctx.db.query(`${PAYMENT_SQL} WHERE p.supplier_invoice_id = $1 ORDER BY p.paid_on, p.created_at`, [params.id]);
      return { ...invoice, payments };
    },
  });

  route(app, {
    method: 'POST', url: '/supplier-invoices', permission: 'finance.write', body: invoiceCreate,
    handler: async (ctx, { body }) => {
      const supplier = await ctx.db.get('supplier', body.supplier_id, 'Supplier');
      await mustExist(ctx.db, 'departure', body.departure_id, 'Departure');
      await mustExist(ctx.db, 'booking', body.booking_id, 'Booking');
      await mustExist(ctx.db, 'attachment', body.attachment_id, 'Attachment');
      const issuedOn = body.issued_on ?? (await agencyToday(ctx.db, ctx.agencyId));
      if (body.due_on && body.due_on < issuedOn) throw badRequest('The due date is before the invoice date');
      await assertNumberFree(ctx.db, supplier.id, body.number, null);
      const currency = body.currency ?? (supplier.default_currency as string);
      const rate = await resolveRate(ctx.db, currency, body.fx_rate, issuedOn);
      const row = await ctx.db.insert('supplier_invoice', {
        supplier_id: supplier.id,
        departure_id: body.departure_id ?? null,
        booking_id: body.booking_id ?? null,
        number: body.number,
        label: body.label,
        issued_on: issuedOn,
        due_on: body.due_on ?? null,
        currency,
        amount_minor: body.amount_minor,
        fx_rate: rate,
        amount_mad_minor: madMinor(body.amount_minor, rate),
        attachment_id: body.attachment_id ?? null,
        notes: body.notes,
        created_by: ctx.userId,
      });
      await ctx.audit('supplier_invoice.created', 'supplier_invoice', row.id, `${supplier.name}${row.number ? ` · ${row.number}` : ''}`, {
        supplier_id: supplier.id, amount_minor: row.amount_minor, currency: row.currency, fx_rate: row.fx_rate, amount_mad_minor: row.amount_mad_minor,
      });
      return ctx.db.one(`${INVOICE_SQL} WHERE i.id = $1`, [row.id], 'Supplier invoice');
    },
  });

  // Only while nothing has been paid on it: afterwards the amounts are part of the supplier's account.
  route(app, {
    method: 'PATCH', url: '/supplier-invoices/:id', permission: 'finance.write', params: zIdParams, body: invoicePatch,
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.one('SELECT * FROM supplier_invoice WHERE id = $1 FOR UPDATE', [params.id], 'Supplier invoice');
      if (before.status !== 'open') throw ruleViolation('bad_status', 'Only an open invoice (nothing paid, not void) can be changed', { status: before.status });
      const supplier = await ctx.db.get('supplier', body.supplier_id ?? before.supplier_id, 'Supplier');
      await mustExist(ctx.db, 'departure', body.departure_id, 'Departure');
      await mustExist(ctx.db, 'booking', body.booking_id, 'Booking');
      await mustExist(ctx.db, 'attachment', body.attachment_id, 'Attachment');
      const issuedOn = body.issued_on ?? (before.issued_on as string);
      const dueOn = body.due_on === undefined ? (before.due_on as string | null) : body.due_on;
      if (dueOn && dueOn < issuedOn) throw badRequest('The due date is before the invoice date');
      const number = body.number === undefined ? (before.number as string | null) : body.number;
      await assertNumberFree(ctx.db, supplier.id, number, before.id);
      const currency = body.currency ?? (before.currency as string);
      // Changing the currency without giving a rate takes the newest recorded one; otherwise the invoice keeps its rate.
      const rate =
        body.fx_rate !== undefined || currency !== before.currency
          ? await resolveRate(ctx.db, currency, body.fx_rate, issuedOn)
          : currency === 'MAD' ? 1 : (before.fx_rate as number);
      const amount = body.amount_minor ?? (before.amount_minor as number);
      const row = await ctx.db.update(
        'supplier_invoice',
        before.id,
        {
          supplier_id: body.supplier_id,
          departure_id: body.departure_id,
          booking_id: body.booking_id,
          number: body.number,
          label: body.label,
          issued_on: body.issued_on,
          due_on: body.due_on,
          currency,
          amount_minor: amount,
          fx_rate: rate,
          amount_mad_minor: madMinor(amount, rate),
          attachment_id: body.attachment_id,
          notes: body.notes,
        },
        'Supplier invoice',
      );
      await ctx.audit('supplier_invoice.updated', 'supplier_invoice', row.id, `${supplier.name}${row.number ? ` · ${row.number}` : ''}`, {
        before: { amount_minor: before.amount_minor, currency: before.currency, fx_rate: before.fx_rate, due_on: before.due_on },
        after: { amount_minor: row.amount_minor, currency: row.currency, fx_rate: row.fx_rate, due_on: row.due_on },
      });
      return ctx.db.one(`${INVOICE_SQL} WHERE i.id = $1`, [row.id], 'Supplier invoice');
    },
  });

  route(app, {
    method: 'POST', url: '/supplier-invoices/:id/void', permission: 'finance.write', params: zIdParams, body: reasonBody,
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.one('SELECT * FROM supplier_invoice WHERE id = $1 FOR UPDATE', [params.id], 'Supplier invoice');
      if (before.status === 'void') throw ruleViolation('bad_status', 'This invoice is already void', { status: before.status });
      const paid = await paidOnInvoice(ctx.db, before.id);
      if (paid > 0) throw ruleViolation('has_payments', 'Payments were made on this invoice: reverse them first', { paid_minor: paid });
      await ctx.db.update('supplier_invoice', before.id, { status: 'void', voided_at: ctx.now, voided_by: ctx.userId, void_reason: body.reason });
      await ctx.audit('supplier_invoice.voided', 'supplier_invoice', before.id, body.reason, { supplier_id: before.supplier_id, amount_minor: before.amount_minor, currency: before.currency });
      return ctx.db.one(`${INVOICE_SQL} WHERE i.id = $1`, [before.id], 'Supplier invoice');
    },
  });

  // ── Payments ──

  route(app, {
    method: 'GET', url: '/supplier-payments', permission: 'finance.read',
    query: zListQuery.extend({
      supplier_id: zId.optional(),
      supplier_invoice_id: zId.optional(),
      departure_id: zId.optional(),
      method: z.enum(OUT_METHODS).optional(),
      from: zDate.optional(),
      to: zDate.optional(),
      // true = only reversed payments, false = only live ones; absent = both.
      reversed: zQueryBool.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) { params.push(likePattern(query.q)); where += ` AND (lower(coalesce(p.reference, '')) LIKE $${params.length} OR lower(coalesce(p.exchange_file_ref, '')) LIKE $${params.length} OR lower(s.name) LIKE $${params.length})`; }
      if (query.supplier_id) { params.push(query.supplier_id); where += ` AND p.supplier_id = $${params.length}`; }
      if (query.supplier_invoice_id) { params.push(query.supplier_invoice_id); where += ` AND p.supplier_invoice_id = $${params.length}`; }
      if (query.departure_id) { params.push(query.departure_id); where += ` AND p.departure_id = $${params.length}`; }
      if (query.method) { params.push(query.method); where += ` AND p.method = $${params.length}`; }
      if (query.from) { params.push(query.from); where += ` AND p.paid_on >= $${params.length}::date`; }
      if (query.to) { params.push(query.to); where += ` AND p.paid_on <= $${params.length}::date`; }
      if (query.reversed !== undefined) where += query.reversed ? ' AND p.reversed_at IS NOT NULL' : ' AND p.reversed_at IS NULL';
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM supplier_payment p JOIN supplier s ON s.id = p.supplier_id ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${PAYMENT_SQL} ${where} ORDER BY p.paid_on DESC, p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/supplier-payments/:id', permission: 'finance.read', params: zIdParams,
    handler: async (ctx, { params }) => paymentWithInvoice(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/supplier-payments', permission: 'finance.write', body: paymentCreate,
    handler: async (ctx, { body }) => {
      const supplier = await ctx.db.get('supplier', body.supplier_id, 'Supplier');
      await mustExist(ctx.db, 'departure', body.departure_id, 'Departure');
      const invoice = body.supplier_invoice_id ? await invoiceForPayment(ctx.db, body.supplier_invoice_id, supplier.id, body.currency ?? null, body.amount_minor) : null;
      const currency = body.currency ?? ((invoice?.currency ?? supplier.default_currency) as string);
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const paidOn = body.paid_on ?? today;
      assertNotInFuture(paidOn, today, 'paid_on');
      const rate = await resolveRate(ctx.db, currency, body.fx_rate, paidOn);

      let session: Row | null = null;
      if (body.method === 'cash') {
        if (body.bank_account_id) throw badRequest('A cash payment has no bank account');
        session = await sessionForCash(ctx, body.cash_session_id);
        assertDrawerCurrency(session, currency);
        await assertDrawerHolds(ctx.db, session, body.amount_minor);
      } else {
        if (body.cash_session_id) throw badRequest('Only a cash payment comes out of a cash session');
        if (body.bank_account_id) await usableBankAccount(ctx.db, body.bank_account_id);
      }

      const payment = await ctx.db.insert('supplier_payment', {
        supplier_id: supplier.id,
        supplier_invoice_id: invoice?.id ?? null,
        departure_id: body.departure_id ?? invoice?.departure_id ?? null,
        paid_on: paidOn,
        method: body.method,
        amount_minor: body.amount_minor,
        currency,
        fx_rate: rate,
        amount_mad_minor: madMinor(body.amount_minor, rate),
        bank_account_id: body.method === 'cash' ? null : (body.bank_account_id ?? null),
        cash_session_id: session?.id ?? null,
        reference: body.reference,
        exchange_file_ref: body.exchange_file_ref,
        user_id: ctx.userId,
        notes: body.notes,
      });
      if (session) {
        await ctx.db.insert('cash_movement', {
          cash_session_id: session.id,
          kind: 'supplier_payment_out',
          amount_minor: -(payment.amount_minor as number),
          note: movementNote(payment, supplier.name, 'Paiement fournisseur'),
          at: ctx.now,
          user_id: ctx.userId,
        });
      }
      if (invoice) await refreshInvoiceStatus(ctx.db, invoice.id);
      await ctx.audit('supplier_payment.created', 'supplier_payment', payment.id, `${supplier.name} · ${payment.method}`, {
        supplier_id: supplier.id, supplier_invoice_id: invoice?.id ?? null, amount_minor: payment.amount_minor, currency, fx_rate: rate,
        amount_mad_minor: payment.amount_mad_minor, exchange_file_ref: payment.exchange_file_ref, cash_session_id: session?.id ?? null,
      });
      return paymentWithInvoice(ctx, payment.id);
    },
  });

  // An advance paid before the invoice arrived is matched to it afterwards.
  route(app, {
    method: 'POST', url: '/supplier-payments/:id/allocate', permission: 'finance.write', params: zIdParams,
    body: z.strictObject({ supplier_invoice_id: zId }),
    handler: async (ctx, { params, body }) => {
      const payment = await ctx.db.one('SELECT * FROM supplier_payment WHERE id = $1 FOR UPDATE', [params.id], 'Supplier payment');
      if (payment.reversed_at) throw ruleViolation('already_reversed', 'This payment was reversed');
      if (payment.supplier_invoice_id) throw ruleViolation('already_allocated', 'This payment already pays an invoice', { supplier_invoice_id: payment.supplier_invoice_id });
      const invoice = await invoiceForPayment(ctx.db, body.supplier_invoice_id, payment.supplier_id, payment.currency, payment.amount_minor);
      await ctx.db.update('supplier_payment', payment.id, { supplier_invoice_id: invoice.id, departure_id: payment.departure_id ?? invoice.departure_id ?? null });
      await refreshInvoiceStatus(ctx.db, invoice.id);
      await ctx.audit('supplier_payment.allocated', 'supplier_payment', payment.id, invoice.number ?? invoice.label ?? null, { supplier_invoice_id: invoice.id, amount_minor: payment.amount_minor, currency: payment.currency });
      return paymentWithInvoice(ctx, payment.id);
    },
  });

  // The row stays, marked reversed. Cash comes back into the drawer it left, in the session open on that desk now.
  route(app, {
    method: 'POST', url: '/supplier-payments/:id/reverse', permission: 'finance.write', params: zIdParams, body: reasonBody,
    handler: async (ctx, { params, body }) => {
      const payment = await ctx.db.one('SELECT * FROM supplier_payment WHERE id = $1 FOR UPDATE', [params.id], 'Supplier payment');
      if (payment.reversed_at) throw ruleViolation('already_reversed', 'This payment was already reversed');
      const supplier = await ctx.db.get('supplier', payment.supplier_id, 'Supplier');
      let session: Row | null = null;
      if (payment.method === 'cash') {
        const original = await ctx.db.one('SELECT cash_desk_id FROM cash_session WHERE id = $1', [payment.cash_session_id], 'Cash session');
        session = await openSessionOfDesk(ctx.db, original.cash_desk_id);
        if (!session) throw ruleViolation('no_open_session', 'No session is open on the cash desk this payment was made from', { cash_desk_id: original.cash_desk_id });
        await ctx.db.insert('cash_movement', {
          cash_session_id: session.id,
          kind: 'adjustment',
          amount_minor: payment.amount_minor,
          note: movementNote(payment, supplier.name, 'Annulation du paiement fournisseur'),
          at: ctx.now,
          user_id: ctx.userId,
        });
      }
      await ctx.db.update('supplier_payment', payment.id, { reversed_at: ctx.now, reversed_by: ctx.userId, reverse_reason: body.reason });
      if (payment.supplier_invoice_id) {
        await ctx.db.one('SELECT id FROM supplier_invoice WHERE id = $1 FOR UPDATE', [payment.supplier_invoice_id], 'Supplier invoice');
        await refreshInvoiceStatus(ctx.db, payment.supplier_invoice_id);
      }
      await ctx.audit('supplier_payment.reversed', 'supplier_payment', payment.id, body.reason, {
        supplier_id: payment.supplier_id, supplier_invoice_id: payment.supplier_invoice_id, amount_minor: payment.amount_minor, currency: payment.currency,
        cash_session_id: session?.id ?? null,
      });
      return paymentWithInvoice(ctx, payment.id);
    },
  });

  // ── The supplier's account ──

  route(app, {
    method: 'GET', url: '/suppliers/:id/statement', permission: 'finance.read', params: zIdParams,
    query: z.object({ from: zDate.optional(), to: zDate.optional() }),
    handler: async (ctx, { params, query }) => {
      const supplier = await ctx.db.get('supplier', params.id, 'Supplier');
      if (query.from && query.to && query.from > query.to) throw badRequest('"from" is after "to"');
      const from = query.from ?? null;
      const to = query.to ?? null;
      const range = [supplier.id, from, to];
      const invoices = await ctx.db.query(
        `${INVOICE_SQL} WHERE i.supplier_id = $1 AND i.status <> 'void'
           AND ($2::date IS NULL OR i.issued_on >= $2::date) AND ($3::date IS NULL OR i.issued_on <= $3::date)
         ORDER BY i.issued_on, i.created_at`,
        range,
      );
      const payments = await ctx.db.query(
        `${PAYMENT_SQL} WHERE p.supplier_id = $1 AND p.reversed_at IS NULL
           AND ($2::date IS NULL OR p.paid_on >= $2::date) AND ($3::date IS NULL OR p.paid_on <= $3::date)
         ORDER BY p.paid_on, p.created_at`,
        range,
      );
      // Per currency: what was already open before the period and what the period added.
      const sides = await ctx.db.query<{ side: 'invoice' | 'payment'; currency: string; before_minor: number; period_minor: number; period_mad_minor: number }>(
        `SELECT 'invoice' AS side, currency,
                coalesce(sum(amount_minor) FILTER (WHERE $2::date IS NOT NULL AND issued_on < $2::date), 0)::bigint AS before_minor,
                coalesce(sum(amount_minor) FILTER (WHERE $2::date IS NULL OR issued_on >= $2::date), 0)::bigint AS period_minor,
                coalesce(sum(amount_mad_minor) FILTER (WHERE $2::date IS NULL OR issued_on >= $2::date), 0)::bigint AS period_mad_minor
         FROM supplier_invoice
         WHERE supplier_id = $1 AND status <> 'void' AND ($3::date IS NULL OR issued_on <= $3::date)
         GROUP BY currency
         UNION ALL
         SELECT 'payment' AS side, currency,
                coalesce(sum(amount_minor) FILTER (WHERE $2::date IS NOT NULL AND paid_on < $2::date), 0)::bigint,
                coalesce(sum(amount_minor) FILTER (WHERE $2::date IS NULL OR paid_on >= $2::date), 0)::bigint,
                coalesce(sum(amount_mad_minor) FILTER (WHERE $2::date IS NULL OR paid_on >= $2::date), 0)::bigint
         FROM supplier_payment
         WHERE supplier_id = $1 AND reversed_at IS NULL AND ($3::date IS NULL OR paid_on <= $3::date)
         GROUP BY currency`,
        range,
      );
      // The closing balance in dirhams is what is still owed, valued at the rate each open invoice was booked at, less
      // the payments not matched to an invoice at theirs. A foreign invoice paid in full therefore weighs nothing,
      // whatever rate its transfers were made at: the exchange difference is not a debt.
      const worth = await ctx.db.query<{ currency: string; balance_mad_minor: number }>(
        `WITH inv AS (
           SELECT i.id, i.currency, i.amount_minor, i.amount_mad_minor,
                  coalesce((SELECT sum(sp.amount_minor) FROM supplier_payment sp
                            WHERE sp.supplier_invoice_id = i.id AND sp.reversed_at IS NULL AND ($2::date IS NULL OR sp.paid_on <= $2::date)), 0) AS paid
           FROM supplier_invoice i
           WHERE i.supplier_id = $1 AND i.status <> 'void' AND ($2::date IS NULL OR i.issued_on <= $2::date)
         ), parts AS (
           SELECT currency, round(amount_mad_minor::numeric * (amount_minor - paid) / amount_minor) AS mad FROM inv
           UNION ALL
           SELECT sp.currency, -sp.amount_mad_minor FROM supplier_payment sp
           WHERE sp.supplier_id = $1 AND sp.reversed_at IS NULL AND ($2::date IS NULL OR sp.paid_on <= $2::date)
             AND NOT EXISTS (SELECT 1 FROM inv WHERE inv.id = sp.supplier_invoice_id)
         )
         SELECT currency, coalesce(sum(mad), 0)::bigint AS balance_mad_minor FROM parts GROUP BY currency`,
        [supplier.id, to],
      );
      const worthOf = new Map(worth.map((w) => [w.currency, w.balance_mad_minor]));
      const byCurrency = new Map<string, { currency: string; opening_minor: number; invoiced_minor: number; paid_minor: number; balance_minor: number; invoiced_mad_minor: number; paid_mad_minor: number; balance_mad_minor: number }>();
      for (const row of sides) {
        const entry = byCurrency.get(row.currency) ?? {
          currency: row.currency, opening_minor: 0, invoiced_minor: 0, paid_minor: 0, balance_minor: 0, invoiced_mad_minor: 0, paid_mad_minor: 0, balance_mad_minor: 0,
        };
        if (row.side === 'invoice') {
          entry.opening_minor += row.before_minor;
          entry.invoiced_minor += row.period_minor;
          entry.invoiced_mad_minor += row.period_mad_minor;
        } else {
          entry.opening_minor -= row.before_minor;
          entry.paid_minor += row.period_minor;
          entry.paid_mad_minor += row.period_mad_minor;
        }
        byCurrency.set(row.currency, entry);
      }
      const balances = [...byCurrency.values()].sort((x, y) => x.currency.localeCompare(y.currency));
      for (const b of balances) {
        b.balance_minor = b.opening_minor + b.invoiced_minor - b.paid_minor;
        b.balance_mad_minor = worthOf.get(b.currency) ?? 0;
      }
      return {
        supplier: { id: supplier.id, name: supplier.name, kind: supplier.kind, default_currency: supplier.default_currency, payment_terms: supplier.payment_terms },
        from,
        to,
        invoices,
        payments,
        balances,
        balance_mad_minor: balances.reduce((sum, b) => sum + b.balance_mad_minor, 0),
      };
    },
  });

  // What is owed, by supplier and by age: not due yet, then 0–30, 31–60 and more than 60 days past the due date
  // (due today counts in 0–30). An invoice without a due date is due the day it was issued.
  route(app, {
    method: 'GET', url: '/payables', permission: 'finance.read',
    query: z.object({ supplier_id: zId.optional() }),
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const supplierId = query.supplier_id ?? null;
      // What is left on a part-paid invoice is valued in dirhams in proportion to the invoice's own dirham amount.
      const open = `SELECT i.id, i.supplier_id, i.currency, coalesce(i.due_on, i.issued_on) AS due_on,
                           (i.amount_minor - coalesce(p.paid, 0))::bigint AS remaining_minor,
                           round(i.amount_mad_minor::numeric * (i.amount_minor - coalesce(p.paid, 0)) / i.amount_minor)::bigint AS remaining_mad_minor
                    FROM supplier_invoice i
                    LEFT JOIN LATERAL (
                      SELECT sum(sp.amount_minor) AS paid FROM supplier_payment sp WHERE sp.supplier_invoice_id = i.id AND sp.reversed_at IS NULL
                    ) p ON true
                    WHERE i.status IN ('open', 'partial') AND ($1::uuid IS NULL OR i.supplier_id = $1::uuid)`;
      const rows = await ctx.db.query(
        `WITH open AS (${open})
         SELECT o.supplier_id, s.name AS supplier_name, count(*)::int AS invoices, min(o.due_on) AS oldest_due_on,
                coalesce(sum(o.remaining_mad_minor), 0)::bigint AS total_mad_minor,
                coalesce(sum(o.remaining_mad_minor) FILTER (WHERE $2::date - o.due_on < 0), 0)::bigint AS not_due_mad_minor,
                coalesce(sum(o.remaining_mad_minor) FILTER (WHERE $2::date - o.due_on BETWEEN 0 AND 30), 0)::bigint AS late_0_30_mad_minor,
                coalesce(sum(o.remaining_mad_minor) FILTER (WHERE $2::date - o.due_on BETWEEN 31 AND 60), 0)::bigint AS late_31_60_mad_minor,
                coalesce(sum(o.remaining_mad_minor) FILTER (WHERE $2::date - o.due_on > 60), 0)::bigint AS late_over_60_mad_minor
         FROM open o JOIN supplier s ON s.id = o.supplier_id
         GROUP BY o.supplier_id, s.name
         ORDER BY total_mad_minor DESC, s.name`,
        [supplierId, today],
      );
      const currencies = await ctx.db.query<{ supplier_id: string; currency: string; remaining_minor: number }>(
        `WITH open AS (${open})
         SELECT supplier_id, currency, sum(remaining_minor)::bigint AS remaining_minor FROM open GROUP BY supplier_id, currency ORDER BY currency`,
        [supplierId],
      );
      // Paid but not matched to any invoice yet: shown beside what is owed, never netted silently.
      const advances = await ctx.db.query<{ supplier_id: string; advances_mad_minor: number }>(
        `SELECT supplier_id, sum(amount_mad_minor)::bigint AS advances_mad_minor
         FROM supplier_payment WHERE supplier_invoice_id IS NULL AND reversed_at IS NULL AND ($1::uuid IS NULL OR supplier_id = $1::uuid)
         GROUP BY supplier_id`,
        [supplierId],
      );
      const advanceOf = new Map(advances.map((a) => [a.supplier_id, a.advances_mad_minor]));
      const items = rows.map((r) => ({
        ...r,
        by_currency: currencies.filter((c) => c.supplier_id === r.supplier_id).map((c) => ({ currency: c.currency, remaining_minor: c.remaining_minor })),
        advances_mad_minor: advanceOf.get(r.supplier_id) ?? 0,
      }));
      const sum = (field: string) => items.reduce((total, item: Row) => total + (item[field] as number), 0);
      return {
        as_of: today,
        items,
        totals: {
          invoices: sum('invoices'),
          total_mad_minor: sum('total_mad_minor'),
          not_due_mad_minor: sum('not_due_mad_minor'),
          late_0_30_mad_minor: sum('late_0_30_mad_minor'),
          late_31_60_mad_minor: sum('late_31_60_mad_minor'),
          late_over_60_mad_minor: sum('late_over_60_mad_minor'),
          advances_mad_minor: sum('advances_mad_minor'),
        },
      };
    },
  });
}
