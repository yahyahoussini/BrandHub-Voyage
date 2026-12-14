// Settlements: the statement that gathers what an earner is due (earned commissions less deductions), its payment
// and its cancellation. A settlement is never deleted: a wrong one is voided and its entries are due again.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zCurrency, zDate, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { nextRef } from '../../domain/sequence';
import { ENTRY_SELECT } from './entries';
import { assertDrawerHolds, earnerName, likePattern, mustExist, openSessionOfSameDesk, sessionForCash } from './shared';
import { syncBookingCommissions } from './sync';

const PAY_METHODS = ['cash', 'cheque', 'transfer', 'card', 'offset'] as const;

const createBody = z.strictObject({
  direction: z.enum(['payable', 'receivable']).default('payable'),
  partner_id: zId.nullish(),
  user_id: zId.nullish(),
  supplier_id: zId.nullish(),
  period_from: zDate.nullish(),
  period_to: zDate.nullish(),
  entry_ids: z.array(zId).min(1).max(500).optional(),
  /** Only the commissions of files in this currency: one line of GET /commission-entries/due. */
  currency: zCurrency.nullish(),
  notes: zOptText,
});

const payBody = z.strictObject({
  method: z.enum(PAY_METHODS),
  paid_on: zDate.optional(),
  reference: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => (v === '' ? null : v)),
  cash_session_id: zId.nullish(),
});

const SETTLEMENT_SELECT = `SELECT st.*, coalesce(p.name, u.full_name, s.name) AS earner_name,
    CASE WHEN st.partner_id IS NOT NULL THEN 'partner' WHEN st.user_id IS NOT NULL THEN 'user' ELSE 'supplier' END AS earner_kind,
    p.kind AS partner_kind, coalesce(p.phone, s.phone) AS earner_phone, coalesce(p.city, s.city) AS earner_city,
    cb.full_name AS created_by_name, pb.full_name AS paid_by_name, vb.full_name AS voided_by_name, k.name AS cash_desk_name,
    x.currency, coalesce(x.entries, 0)::int AS entries_count, coalesce(x.earned_minor, 0)::bigint AS earned_minor, coalesce(x.deductions_minor, 0)::bigint AS deductions_minor
  FROM commission_settlement st
  LEFT JOIN partner p ON p.id = st.partner_id
  LEFT JOIN app_user u ON u.id = st.user_id
  LEFT JOIN supplier s ON s.id = st.supplier_id
  LEFT JOIN app_user cb ON cb.id = st.created_by
  LEFT JOIN app_user pb ON pb.id = st.paid_by
  LEFT JOIN app_user vb ON vb.id = st.voided_by
  LEFT JOIN cash_session cs ON cs.id = st.cash_session_id
  LEFT JOIN cash_desk k ON k.id = cs.cash_desk_id
  LEFT JOIN LATERAL (
    SELECT min(b.currency) AS currency, count(*) AS entries,
           sum(e.amount_minor) FILTER (WHERE NOT e.is_deduction) AS earned_minor, sum(e.amount_minor) FILTER (WHERE e.is_deduction) AS deductions_minor
    FROM commission_entry e JOIN booking b ON b.id = e.booking_id WHERE e.settlement_id = st.id
  ) x ON true`;

async function settlementView(ctx: Ctx, id: string): Promise<Row> {
  const settlement = await ctx.db.one(`${SETTLEMENT_SELECT} WHERE st.id = $1`, [id], 'Commission settlement');
  // Commissions first, then what is taken back; each in the order the files were confirmed.
  const entries = await ctx.db.query(`${ENTRY_SELECT} WHERE e.settlement_id = $1 ORDER BY e.is_deduction, b.confirmed_at, b.ref, e.id`, [id]);
  return { ...settlement, entries };
}

function earnerColumn(ref: { partner_id?: string | null; user_id?: string | null; supplier_id?: string | null }): 'partner_id' | 'user_id' | 'supplier_id' {
  return ref.partner_id ? 'partner_id' : ref.user_id ? 'user_id' : 'supplier_id';
}

interface Sums {
  earned: number;
  deductions: number;
  total: number;
}

function sums(entries: Row[]): Sums {
  let earned = 0;
  let deductions = 0;
  for (const entry of entries) {
    if (entry.is_deduction) deductions += entry.amount_minor as number;
    else earned += entry.amount_minor as number;
  }
  return { earned, deductions, total: earned - deductions };
}

function assertNotNegative(total: Sums): void {
  if (total.total < 0) {
    throw ruleViolation('negative_total', 'More is to be taken back than is due: nothing can be settled until more is earned', {
      earned_minor: total.earned, deductions_minor: total.deductions,
    });
  }
}

export function registerSettlementRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/commission-settlements', permission: ['commissions.read', 'commissions.manage'],
    query: zListQuery.extend({
      direction: z.enum(['payable', 'receivable']).optional(),
      status: z.enum(['draft', 'paid', 'void']).optional(),
      partner_id: zId.optional(),
      user_id: zId.optional(),
      supplier_id: zId.optional(),
      from: zDate.optional(),
      to: zDate.optional(),
    }),
    handler: async (ctx, { query }) => {
      if (query.from && query.to && query.from > query.to) throw badRequest('Invalid query', { issues: [{ path: 'from', message: 'The period ends before it starts' }] });
      const params: unknown[] = [];
      let where = 'WHERE true';
      const eq = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      eq('st.direction', query.direction);
      eq('st.status', query.status);
      eq('st.partner_id', query.partner_id);
      eq('st.user_id', query.user_id);
      eq('st.supplier_id', query.supplier_id);
      // The day a statement counts on: the day it was paid, else the day it was drawn up.
      const day = `coalesce(st.paid_on, (st.created_at AT TIME ZONE (SELECT timezone FROM agency WHERE id = st.agency_id))::date)`;
      if (query.from) {
        params.push(query.from);
        where += ` AND ${day} >= $${params.length}::date`;
      }
      if (query.to) {
        params.push(query.to);
        where += ` AND ${day} <= $${params.length}::date`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(st.number) LIKE $${params.length} OR lower(coalesce(p.name, u.full_name, s.name, '')) LIKE $${params.length} OR lower(coalesce(st.reference, '')) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM (${SETTLEMENT_SELECT} ${where}) n`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${SETTLEMENT_SELECT} ${where} ORDER BY st.created_at DESC, st.number DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/commission-settlements/:id', permission: ['commissions.read', 'commissions.manage'], params: zIdParams,
    handler: async (ctx, { params }) => settlementView(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/commission-settlements', permission: 'commissions.manage', body: createBody,
    handler: async (ctx, { body }) => {
      const named = [body.partner_id, body.user_id, body.supplier_id].filter(Boolean).length;
      if (named !== 1) throw badRequest('Invalid body', { issues: [{ path: 'partner_id', message: 'Name exactly one of partner_id, user_id, supplier_id' }] });
      if ((body.direction === 'receivable') !== Boolean(body.supplier_id)) {
        throw ruleViolation('earner_mismatch', 'The agency pays partners and users, and is paid by suppliers', { direction: body.direction });
      }
      if (body.period_from && body.period_to && body.period_from > body.period_to) {
        throw badRequest('Invalid body', { issues: [{ path: 'period_from', message: 'The period ends before it starts' }] });
      }
      if (body.entry_ids && body.currency) {
        throw badRequest('Invalid body', { issues: [{ path: 'currency', message: 'Name the commissions (entry_ids) or the currency, not both' }] });
      }
      await mustExist(ctx.db, 'partner', body.partner_id, 'Partner');
      await mustExist(ctx.db, 'app_user', body.user_id, 'User');
      await mustExist(ctx.db, 'supplier', body.supplier_id, 'Supplier');
      const column = earnerColumn(body);
      const earnerId = (body.partner_id ?? body.user_id ?? body.supplier_id) as string;

      const base = `SELECT e.*, b.currency, b.ref AS booking_ref FROM commission_entry e JOIN booking b ON b.id = e.booking_id JOIN agency ag ON ag.id = e.agency_id`;
      let earned: Row[];
      if (body.entry_ids) {
        const ids = [...new Set(body.entry_ids)];
        // A commission on a file of a branch the caller does not work in is not theirs to settle: it reads as missing.
        const picked: unknown[] = [ids];
        earned = await ctx.db.query(`${base} WHERE e.id = ANY($1::uuid[])${branchClause(ctx, 'b.branch_id', picked)} ORDER BY e.earned_at, e.id FOR UPDATE OF e`, picked);
        if (earned.length !== ids.length) throw ruleViolation('entry_not_settleable', 'One of these commissions does not exist', { missing: ids.filter((id) => !earned.some((e) => e.id === id)) });
        for (const entry of earned) {
          const reason =
            entry[column] !== earnerId || entry.direction !== body.direction ? 'other_earner'
            : entry.is_deduction ? 'deduction'
            : entry.settlement_id ? 'already_in_a_settlement'
            : entry.status !== 'earned' ? 'not_earned'
            : null;
          if (reason) throw ruleViolation('entry_not_settleable', `The commission on ${entry.booking_ref} cannot go on this statement`, { entry_id: entry.id, reason, status: entry.status });
        }
      } else {
        // The same commissions GET /commission-entries/due adds up for this earner: the statement holds what the line showed.
        const waiting: unknown[] = [body.direction, earnerId, body.period_from ?? null, body.period_to ?? null, body.currency ?? null];
        earned = await ctx.db.query(
          `${base} WHERE e.direction = $1 AND e.${column} = $2 AND e.settlement_id IS NULL AND NOT e.is_deduction AND e.status = 'earned' AND e.amount_minor > 0
             AND ($3::date IS NULL OR (e.earned_at AT TIME ZONE ag.timezone)::date >= $3::date)
             AND ($4::date IS NULL OR (e.earned_at AT TIME ZONE ag.timezone)::date <= $4::date)
             AND ($5::text IS NULL OR b.currency = $5)${branchClause(ctx, 'b.branch_id', waiting)}
           ORDER BY e.earned_at, e.id FOR UPDATE OF e`,
          waiting,
        );
      }
      // Whatever was paid in excess before is taken back now, whichever commissions are being settled. Like the commissions,
      // a deduction on a file of a branch the caller does not work in waits for someone who does.
      const back: unknown[] = [body.direction, earnerId];
      const owed = await ctx.db.query(
        `${base} WHERE e.direction = $1 AND e.${column} = $2 AND e.settlement_id IS NULL AND e.is_deduction${branchClause(ctx, 'b.branch_id', back)}
         ORDER BY e.created_at, e.id FOR UPDATE OF e`,
        back,
      );

      const currencies = body.currency ? [body.currency] : [...new Set((earned.length > 0 ? earned : owed).map((entry) => entry.currency as string))];
      if (currencies.length > 1) {
        throw ruleViolation('mixed_currencies', 'These commissions are in several currencies: settle one currency at a time (currency, or entry_ids)', { currencies });
      }
      const deductions = owed.filter((entry) => entry.currency === currencies[0]);
      const entries = [...earned, ...deductions];
      if (entries.length === 0) throw ruleViolation('nothing_to_settle', 'No earned commission is waiting for this statement');
      const total = sums(entries);
      assertNotNegative(total);

      const settlement = await ctx.db.insert('commission_settlement', {
        direction: body.direction,
        partner_id: body.partner_id ?? null,
        user_id: body.user_id ?? null,
        supplier_id: body.supplier_id ?? null,
        number: await nextRef(ctx.db, 'settlement', 'CM'),
        period_from: body.period_from ?? null,
        period_to: body.period_to ?? null,
        total_minor: total.total,
        created_by: ctx.userId,
        notes: body.notes ?? null,
      });
      await ctx.db.exec('UPDATE commission_entry SET settlement_id = $1 WHERE id = ANY($2::uuid[])', [settlement.id, entries.map((entry) => entry.id)]);
      const name = await earnerName(ctx.db, body);
      await ctx.audit('commission_settlement.created', 'commission_settlement', settlement.id, `Relevé ${settlement.number} — ${name} : ${formatMoney(total.total, currencies[0])}`, {
        direction: body.direction, [column]: earnerId, entries: earned.length, deductions: deductions.length,
        earned_minor: total.earned, deductions_minor: total.deductions, total_minor: total.total, currency: currencies[0],
      });
      return settlementView(ctx, settlement.id);
    },
  });

  route(app, {
    method: 'POST', url: '/commission-settlements/:id/pay', permission: 'commissions.manage', params: zIdParams, body: payBody,
    handler: async (ctx, { params, body }) => {
      const settlement = await ctx.db.one('SELECT * FROM commission_settlement WHERE id = $1 FOR UPDATE', [params.id], 'Commission settlement');
      if (settlement.status !== 'draft') throw ruleViolation('bad_status', `This statement is ${settlement.status}: only a draft can be paid`, { status: settlement.status });
      const entries = await ctx.db.query(
        `SELECT e.*, b.currency, b.ref AS booking_ref FROM commission_entry e JOIN booking b ON b.id = e.booking_id WHERE e.settlement_id = $1 FOR UPDATE OF e`,
        [settlement.id],
      );
      if (entries.length === 0) throw ruleViolation('nothing_to_settle', 'This statement holds nothing any more: void it');
      const stale = entries.find((entry) => !entry.is_deduction && entry.status !== 'earned');
      if (stale) throw ruleViolation('entry_not_settleable', `The commission on ${stale.booking_ref} is no longer due`, { entry_id: stale.id, reason: 'not_earned', status: stale.status });
      const total = sums(entries);
      assertNotNegative(total);
      const currency = entries[0]?.currency as string;
      if (total.total === 0 && body.method !== 'offset') {
        throw ruleViolation('zero_total', 'Nothing changes hands on this statement: settle it by offset', { earned_minor: total.earned, deductions_minor: total.deductions });
      }
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const paidOn = body.paid_on ?? today;
      if (paidOn > today) throw badRequest('Invalid body', { issues: [{ path: 'paid_on', message: 'This date is in the future' }] });
      if (body.method !== 'cash' && body.cash_session_id) {
        throw badRequest('Invalid body', { issues: [{ path: 'cash_session_id', message: 'Only a cash payment comes out of a cash session' }] });
      }

      const name = await earnerName(ctx.db, settlement);
      let cashSessionId: string | null = null;
      let expenseId: string | null = null;
      if (body.method === 'cash') {
        if (settlement.direction === 'receivable') {
          throw ruleViolation('cash_not_supported', 'A commission received from a supplier is not put into a drawer from here: record it by transfer, cheque or offset');
        }
        // Exactly what the money module writes for a cash expense: the expense row, and the cash leaving the drawer.
        const session = await sessionForCash(ctx, body.cash_session_id);
        if (session.cash_desk_currency !== currency) {
          throw ruleViolation('currency_mismatch', `This cash desk holds ${session.cash_desk_currency}, not ${currency}`, { expected: currency, got: session.cash_desk_currency });
        }
        await assertDrawerHolds(ctx.db, session, total.total);
        const label = `Commission ${settlement.number} — ${name}`;
        const expense = await ctx.db.insert('expense', {
          branch_id: session.cash_desk_branch_id ?? null,
          category: 'commission',
          label,
          amount_minor: total.total,
          currency,
          paid_on: paidOn,
          method: 'cash',
          cash_session_id: session.id,
          user_id: ctx.userId,
          notes: body.reference ?? null,
        });
        await ctx.db.insert('cash_movement', { cash_session_id: session.id, kind: 'expense_out', amount_minor: -total.total, expense_id: expense.id, note: label, at: ctx.now, user_id: ctx.userId });
        await ctx.audit('expense.created', 'expense', expense.id, `Dépense « ${label} » ${formatMoney(total.total, currency)}`, {
          category: 'commission', method: 'cash', amount_minor: total.total, currency, paid_on: paidOn, cash_session_id: session.id, commission_settlement_id: settlement.id,
        });
        cashSessionId = session.id;
        expenseId = expense.id;
      }

      await ctx.db.exec(`UPDATE commission_entry SET status = 'settled' WHERE settlement_id = $1 AND NOT is_deduction`, [settlement.id]);
      await ctx.db.update(
        'commission_settlement',
        settlement.id,
        { status: 'paid', total_minor: total.total, paid_on: paidOn, method: body.method, reference: body.reference ?? null, paid_by: ctx.userId, cash_session_id: cashSessionId, expense_id: expenseId },
        'Commission settlement',
      );
      await ctx.audit('commission_settlement.paid', 'commission_settlement', settlement.id, `Relevé ${settlement.number} — ${name} : ${formatMoney(total.total, currency)} réglés (${body.method})`, {
        method: body.method, paid_on: paidOn, reference: body.reference ?? null, total_minor: total.total, earned_minor: total.earned, deductions_minor: total.deductions,
        currency, cash_session_id: cashSessionId, expense_id: expenseId,
      });
      return settlementView(ctx, settlement.id);
    },
  });

  route(app, {
    method: 'POST', url: '/commission-settlements/:id/void', permission: 'commissions.manage', params: zIdParams,
    body: z.strictObject({ reason: z.string().trim().min(3).max(500) }),
    handler: async (ctx, { params, body }) => {
      const settlement = await ctx.db.one('SELECT * FROM commission_settlement WHERE id = $1 FOR UPDATE', [params.id], 'Commission settlement');
      if (settlement.status === 'void') throw ruleViolation('bad_status', 'This statement is already void', { status: settlement.status });
      const name = await earnerName(ctx.db, settlement);

      let cashReturned = false;
      if (settlement.status === 'paid' && settlement.method === 'cash' && settlement.expense_id) {
        const expense = await ctx.db.one('SELECT * FROM expense WHERE id = $1 FOR UPDATE', [settlement.expense_id], 'Expense');
        // If the expense was already voided from the expenses screen, its cash is back in the drawer: it does not come back twice.
        if (!expense.voided_at) {
          const { session, cashDeskId } = await openSessionOfSameDesk(ctx.db, expense.cash_session_id);
          if (!session) throw ruleViolation('no_open_session', 'No session is open on the cash desk this statement was paid from', { cash_desk_id: cashDeskId });
          await ctx.db.insert('cash_movement', {
            cash_session_id: session.id, kind: 'adjustment', amount_minor: expense.amount_minor, expense_id: expense.id,
            note: `Annulation du relevé ${settlement.number} — ${name}`, at: ctx.now, user_id: ctx.userId,
          });
          await ctx.db.update('expense', expense.id, { voided_at: ctx.now, voided_by: ctx.userId, void_reason: body.reason }, 'Expense');
          await ctx.audit('expense.voided', 'expense', expense.id, `Dépense « ${expense.label} » annulée`, {
            reason: body.reason, amount_minor: expense.amount_minor, method: 'cash', commission_settlement_id: settlement.id,
          });
          cashReturned = true;
        }
      }

      // Its commissions are due again, its deductions are to be taken back again.
      const released = await ctx.db.query<{ id: string; booking_id: string }>(
        `UPDATE commission_entry SET status = CASE WHEN is_deduction THEN status ELSE 'earned' END, settlement_id = NULL WHERE settlement_id = $1 RETURNING id, booking_id`,
        [settlement.id],
      );
      await ctx.db.update('commission_settlement', settlement.id, { status: 'void', voided_at: ctx.now, voided_by: ctx.userId, void_reason: body.reason }, 'Commission settlement');
      await ctx.audit('commission_settlement.voided', 'commission_settlement', settlement.id, `Relevé ${settlement.number} — ${name} annulé`, {
        reason: body.reason, status_before: settlement.status, total_minor: settlement.total_minor, method: settlement.method ?? null,
        cash_returned: cashReturned, entry_ids: released.map((entry) => entry.id),
      });
      // Each file is read again: a commission and its deduction that were both on this statement fold back into one amount.
      for (const bookingId of new Set(released.map((entry) => entry.booking_id))) await syncBookingCommissions(ctx, bookingId);
      return settlementView(ctx, settlement.id);
    },
  });
}
