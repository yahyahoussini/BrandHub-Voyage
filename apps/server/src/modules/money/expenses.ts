// Expenses: what the agency spends outside supplier invoices (rent, salaries, a taxi, bank fees…).
// A cash expense comes out of a drawer. Once it touched a drawer an expense is never deleted: it is voided
// (who, when, why) and the cash comes back as a reversing movement.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EXPENSE_CATEGORIES, formatMoney, OUT_METHODS } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zCurrency, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import {
  addMovement, agencyClock, assertBranch, assertDrawerHolds, assertMaySession, dateRangeClause, likePattern, lockSession, mustExist, openSessionOfDesk,
  sessionForCash, usableBankAccount, zAmount, zDateRange, zDay,
} from './common';

const zLabel = z.string().trim().min(1).max(200);

const createBody = z.strictObject({
  category: z.enum(EXPENSE_CATEGORIES).default('other'),
  label: zLabel,
  amount_minor: zAmount,
  currency: zCurrency.optional(),
  paid_on: zDay.optional(),
  method: z.enum(OUT_METHODS),
  cash_session_id: zId.nullish(),
  bank_account_id: zId.nullish(),
  branch_id: zId.nullish(),
  supplier_id: zId.nullish(),
  departure_id: zId.nullish(),
  notes: zOptText,
});

const patchBody = z.strictObject({
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  label: zLabel.optional(),
  amount_minor: zAmount.optional(),
  paid_on: zDay.optional(),
  bank_account_id: zId.nullable().optional(),
  branch_id: zId.nullable().optional(),
  supplier_id: zId.nullable().optional(),
  departure_id: zId.nullable().optional(),
  receipt_attachment_id: zId.nullable().optional(),
  notes: zOptText,
});

const EXPENSE_SELECT = `SELECT e.*, (e.voided_at IS NOT NULL) AS is_voided, u.full_name AS user_name, vu.full_name AS voided_by_name,
    br.name AS branch_name, sp.name AS supplier_name, dp.code AS departure_code, dp.title AS departure_title, dp.title_ar AS departure_title_ar,
    ba.label AS bank_account_label, k.name AS cash_desk_name, s.status AS cash_session_status
  FROM expense e
  LEFT JOIN app_user u ON u.id = e.user_id
  LEFT JOIN app_user vu ON vu.id = e.voided_by
  LEFT JOIN branch br ON br.id = e.branch_id
  LEFT JOIN supplier sp ON sp.id = e.supplier_id
  LEFT JOIN departure dp ON dp.id = e.departure_id
  LEFT JOIN bank_account ba ON ba.id = e.bank_account_id
  LEFT JOIN cash_session s ON s.id = e.cash_session_id
  LEFT JOIN cash_desk k ON k.id = s.cash_desk_id`;

async function expenseView(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`${EXPENSE_SELECT} WHERE e.id = $1${branchClause(ctx, 'e.branch_id', params)}`, params, 'Expense');
}

async function lockExpense(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`SELECT e.* FROM expense e WHERE e.id = $1${branchClause(ctx, 'e.branch_id', params)} FOR UPDATE`, params, 'Expense');
}

function notInFuture(paidOn: string, today: string): void {
  if (paidOn > today) throw badRequest('Invalid body', { issues: [{ path: 'paid_on', message: 'An expense cannot be dated in the future' }] });
}

export function registerExpenses(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/expenses', permission: ['finance.read', 'finance.write'],
    query: zListQuery.extend({
      category: z.enum(EXPENSE_CATEGORIES).optional(),
      method: z.enum(OUT_METHODS).optional(),
      state: z.enum(['live', 'voided', 'all']).default('live'),
      branch_id: zId.optional(),
      supplier_id: zId.optional(),
      departure_id: zId.optional(),
      cash_session_id: zId.optional(),
      ...zDateRange,
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'e.branch_id', params)}`;
      const eq = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      eq('e.category', query.category);
      eq('e.method', query.method);
      eq('e.branch_id', query.branch_id);
      eq('e.supplier_id', query.supplier_id);
      eq('e.departure_id', query.departure_id);
      eq('e.cash_session_id', query.cash_session_id);
      if (query.state === 'live') where += ' AND e.voided_at IS NULL';
      if (query.state === 'voided') where += ' AND e.voided_at IS NOT NULL';
      where += dateRangeClause('e.paid_on', query.from, query.to, params);
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(e.label) LIKE $${params.length} OR lower(coalesce(e.notes, '')) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM expense e ${where}`, params);
      // What was really spent over the whole filter: voided expenses never add up.
      const totals = await ctx.db.query(
        `SELECT e.currency, count(*)::int AS count, sum(e.amount_minor)::bigint AS amount_minor FROM expense e ${where} AND e.voided_at IS NULL GROUP BY e.currency ORDER BY e.currency`,
        params,
      );
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${EXPENSE_SELECT} ${where} ORDER BY e.paid_on DESC, e.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total, totals };
    },
  });

  route(app, {
    method: 'GET', url: '/expenses/:id', permission: ['finance.read', 'finance.write'], params: zIdParams,
    handler: async (ctx, { params }) => expenseView(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/expenses', permission: 'finance.write', body: createBody,
    handler: async (ctx, { body }) => {
      const { today } = await agencyClock(ctx.db, ctx.agencyId);
      const paidOn = body.paid_on ?? today;
      notInFuture(paidOn, today);
      await mustExist(ctx.db, 'supplier', body.supplier_id, 'Supplier');
      await mustExist(ctx.db, 'departure', body.departure_id, 'Departure');
      await assertBranch(ctx, body.branch_id);

      let session: Row | null = null;
      let bankAccountId: string | null = null;
      let currency: string;
      if (body.method === 'cash') {
        if (body.bank_account_id) throw badRequest('Invalid body', { issues: [{ path: 'bank_account_id', message: 'Not for a cash expense' }] });
        session = await sessionForCash(ctx, body.cash_session_id);
        currency = session.cash_desk_currency as string;
        if (body.currency && body.currency !== currency) {
          throw ruleViolation('currency_mismatch', `This cash desk holds ${currency}, not ${body.currency}`, { expected: body.currency, got: currency });
        }
        await assertDrawerHolds(ctx.db, session, body.amount_minor);
      } else {
        if (body.cash_session_id) throw badRequest('Invalid body', { issues: [{ path: 'cash_session_id', message: 'Only a cash expense comes out of a cash session' }] });
        const account = body.bank_account_id ? await usableBankAccount(ctx.db, body.bank_account_id, body.currency ?? null) : null;
        bankAccountId = account?.id ?? null;
        currency = body.currency ?? account?.currency ?? ctx.agency.default_currency;
      }

      const expense = await ctx.db.insert('expense', {
        branch_id: body.branch_id ?? session?.cash_desk_branch_id ?? ctx.user.branch_id ?? null,
        category: body.category,
        label: body.label,
        amount_minor: body.amount_minor,
        currency,
        paid_on: paidOn,
        method: body.method,
        cash_session_id: session?.id ?? null,
        bank_account_id: bankAccountId,
        supplier_id: body.supplier_id ?? null,
        departure_id: body.departure_id ?? null,
        user_id: ctx.userId,
        notes: body.notes ?? null,
      });
      if (session) await addMovement(ctx, session, 'expense_out', -body.amount_minor, { expense_id: expense.id }, body.label);
      await ctx.audit('expense.created', 'expense', expense.id, `Dépense « ${body.label} » ${formatMoney(body.amount_minor, currency)}`, {
        category: body.category, method: body.method, amount_minor: body.amount_minor, currency, paid_on: paidOn, cash_session_id: session?.id ?? null,
      });
      return expenseView(ctx, expense.id);
    },
  });

  route(app, {
    method: 'PATCH', url: '/expenses/:id', permission: 'finance.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const expense = await lockExpense(ctx, params.id);
      if (expense.voided_at) throw ruleViolation('bad_status', 'This expense was voided: it can no longer be edited');
      if (body.paid_on !== undefined) notInFuture(body.paid_on, (await agencyClock(ctx.db, ctx.agencyId)).today);
      await mustExist(ctx.db, 'supplier', body.supplier_id, 'Supplier');
      await mustExist(ctx.db, 'departure', body.departure_id, 'Departure');
      await assertBranch(ctx, body.branch_id);
      if (body.bank_account_id !== undefined) {
        if (expense.method === 'cash') throw badRequest('Invalid body', { issues: [{ path: 'bank_account_id', message: 'Not for a cash expense' }] });
        if (body.bank_account_id) await usableBankAccount(ctx.db, body.bank_account_id, expense.currency);
      }
      if (body.receipt_attachment_id) {
        // The receipt is a file uploaded on this very expense (module files), never someone else's document.
        const file = await ctx.db.maybeOne(`SELECT id FROM attachment WHERE id = $1 AND entity_type = 'expense' AND entity_id = $2`, [body.receipt_attachment_id, expense.id]);
        if (!file) throw ruleViolation('attachment_not_of_expense', 'This file was not uploaded on this expense', { receipt_attachment_id: body.receipt_attachment_id });
      }

      const delta = body.amount_minor !== undefined ? body.amount_minor - (expense.amount_minor as number) : 0;
      if (delta !== 0 && expense.method === 'cash') {
        // The drawer's journal is never rewritten: the difference is one more movement, while the session can still take one.
        const session = await lockSession(ctx.db, expense.cash_session_id);
        assertMaySession(ctx, session);
        if (session.status !== 'open') {
          throw ruleViolation('session_closed', 'The cash session of this expense is closed: its amount can no longer change. Void the expense and enter it again.', { cash_session_id: session.id });
        }
        if (delta > 0) await assertDrawerHolds(ctx.db, session, delta);
        await addMovement(ctx, session, 'expense_out', -delta, { expense_id: expense.id }, `Correction — ${body.label ?? expense.label}`);
      }

      await ctx.db.update('expense', expense.id, body, 'Expense');
      await ctx.audit('expense.updated', 'expense', expense.id, `Dépense « ${body.label ?? expense.label} » modifiée`, {
        changes: body, ...(delta !== 0 ? { amount_before_minor: expense.amount_minor } : {}),
      });
      return expenseView(ctx, expense.id);
    },
  });

  route(app, {
    method: 'POST', url: '/expenses/:id/void', permission: 'finance.write', params: zIdParams,
    body: z.strictObject({ reason: z.string().trim().min(3).max(500) }),
    handler: async (ctx, { params, body }) => {
      const expense = await lockExpense(ctx, params.id);
      if (expense.voided_at) throw ruleViolation('bad_status', 'This expense is already voided');
      if (expense.method === 'cash') {
        // The cash comes back into the drawer it left, in whatever session is open on that desk today.
        const original = await ctx.db.one('SELECT cash_desk_id FROM cash_session WHERE id = $1', [expense.cash_session_id], 'Cash session');
        const session = await openSessionOfDesk(ctx.db, original.cash_desk_id);
        if (!session) throw ruleViolation('no_open_session', 'No session is open on the cash desk this expense was paid from', { cash_desk_id: original.cash_desk_id });
        await addMovement(ctx, session, 'expense_out', expense.amount_minor, { expense_id: expense.id }, `Annulation — ${expense.label}`);
      }
      await ctx.db.update('expense', expense.id, { voided_at: ctx.now, voided_by: ctx.userId, void_reason: body.reason }, 'Expense');
      await ctx.audit('expense.voided', 'expense', expense.id, `Dépense « ${expense.label} » annulée`, { reason: body.reason, amount_minor: expense.amount_minor, method: expense.method });
      return expenseView(ctx, expense.id);
    },
  });
}
