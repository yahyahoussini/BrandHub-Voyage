// Bank deposits: cash taken out of a drawer to the bank, and cheques / LCN handed to the bank on one slip
// (bordereau de remise). A deposit is a record of its own; it is never edited or deleted.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { addMovement, agencyClock, assertDrawerHolds, dateRangeClause, likePattern, sessionForCash, usableBankAccount, zAmount, zDateRange, zDay } from './common';

const depositBody = z.strictObject({
  bank_account_id: zId,
  kind: z.enum(['cash', 'cheques']),
  cash_session_id: zId.nullish(),
  amount_minor: zAmount.nullish(),
  payment_ids: z.array(zId).min(1).max(200).nullish(),
  deposited_on: zDay.optional(),
  reference: zOptText,
  notes: zOptText,
});
type DepositInput = z.infer<typeof depositBody>;

function checkKindFields(body: DepositInput): void {
  const issues: { path: string; message: string }[] = [];
  if (body.kind === 'cash') {
    if (!body.amount_minor) issues.push({ path: 'amount_minor', message: 'Required for a cash deposit' });
    if (body.payment_ids) issues.push({ path: 'payment_ids', message: 'Only for a deposit of cheques' });
  } else {
    if (!body.payment_ids) issues.push({ path: 'payment_ids', message: 'Required for a deposit of cheques' });
    if (body.amount_minor) issues.push({ path: 'amount_minor', message: 'The total of a cheque deposit is the sum of its cheques' });
    if (body.cash_session_id) issues.push({ path: 'cash_session_id', message: 'Only for a cash deposit' });
  }
  if (issues.length > 0) throw badRequest('Invalid body', { issues });
}

/** A user limited to some branches sees the deposits made from their desks or holding their receipts. */
function branchScope(ctx: Ctx, params: unknown[]): string {
  if (!ctx.branchIds) return '';
  params.push(ctx.branchIds);
  const n = `$${params.length}::uuid[]`;
  return ` AND ((d.kind = 'cash' AND EXISTS (SELECT 1 FROM cash_session s JOIN cash_desk k ON k.id = s.cash_desk_id
                                            WHERE s.id = d.cash_session_id AND (k.branch_id = ANY(${n}) OR k.branch_id IS NULL)))
             OR (d.kind = 'cheques' AND EXISTS (SELECT 1 FROM bank_deposit_item i JOIN payment p ON p.id = i.payment_id
                                                WHERE i.deposit_id = d.id AND (p.branch_id = ANY(${n}) OR p.branch_id IS NULL))))`;
}

const DEPOSIT_SELECT = `SELECT d.*, ba.bank_name, ba.label AS bank_account_label, ba.currency, u.full_name AS user_name,
    (SELECT count(*)::int FROM bank_deposit_item i WHERE i.deposit_id = d.id) AS item_count
  FROM bank_deposit d
  JOIN bank_account ba ON ba.id = d.bank_account_id
  LEFT JOIN app_user u ON u.id = d.user_id`;

/** The deposit slip: the deposit, the account it went to, and the papers it carries. */
async function depositSlip(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const deposit = await ctx.db.one(`${DEPOSIT_SELECT} WHERE d.id = $1${branchScope(ctx, params)}`, params, 'Bank deposit');
  return {
    ...deposit,
    bank_account: await ctx.db.one('SELECT id, bank_name, label, rib, currency FROM bank_account WHERE id = $1', [deposit.bank_account_id], 'Bank account'),
    cash_session: deposit.cash_session_id
      ? await ctx.db.maybeOne(
          `SELECT s.id, s.cash_desk_id, k.name AS cash_desk_name, s.opened_by, s.status FROM cash_session s JOIN cash_desk k ON k.id = s.cash_desk_id WHERE s.id = $1`,
          [deposit.cash_session_id],
        )
      : null,
    items: await ctx.db.query(
      `SELECT i.id, i.payment_id, p.receipt_no, p.method, p.payer_name, p.amount_minor, p.currency, p.received_at,
              p.instrument_no, p.instrument_bank, p.instrument_holder, p.instrument_due_on, p.instrument_status
       FROM bank_deposit_item i JOIN payment p ON p.id = i.payment_id
       WHERE i.deposit_id = $1 ORDER BY p.method, p.instrument_bank, p.instrument_no`,
      [id],
    ),
  };
}

export function registerDeposits(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/bank-deposits', permission: 'cash.supervise', body: depositBody,
    handler: async (ctx, { body }) => {
      checkKindFields(body);
      const { today } = await agencyClock(ctx.db, ctx.agencyId);
      const depositedOn = body.deposited_on ?? today;
      if (depositedOn > today) throw badRequest('Invalid body', { issues: [{ path: 'deposited_on', message: 'A deposit cannot be dated in the future' }] });
      const account = await usableBankAccount(ctx.db, body.bank_account_id);

      if (body.kind === 'cash') {
        const amount = body.amount_minor as number;
        const session = await sessionForCash(ctx, body.cash_session_id);
        if (session.cash_desk_currency !== account.currency) {
          throw ruleViolation('currency_mismatch', `This cash desk holds ${session.cash_desk_currency}, the bank account is in ${account.currency}`, { expected: account.currency, got: session.cash_desk_currency });
        }
        await assertDrawerHolds(ctx.db, session, amount);
        const deposit = await ctx.db.insert('bank_deposit', {
          bank_account_id: account.id, kind: 'cash', deposited_on: depositedOn, total_minor: amount, reference: body.reference ?? null,
          cash_session_id: session.id, user_id: ctx.userId, notes: body.notes ?? null,
        });
        await addMovement(ctx, session, 'deposit_to_bank', -amount, { bank_deposit_id: deposit.id }, body.reference ?? `Versement ${account.label}`);
        await ctx.audit('bank_deposit.created', 'bank_deposit', deposit.id, `Versement d'espèces ${formatMoney(amount, account.currency)} — ${account.label}`, {
          kind: 'cash', total_minor: amount, bank_account_id: account.id, cash_session_id: session.id, deposited_on: depositedOn, reference: body.reference ?? null,
        });
        return depositSlip(ctx, deposit.id);
      }

      const ids = [...new Set(body.payment_ids as string[])];
      const params: unknown[] = [ids];
      // Locked in a fixed order: two slips prepared at the same time never take the same cheque.
      const papers = await ctx.db.query(`SELECT p.* FROM payment p WHERE p.id = ANY($1::uuid[])${branchClause(ctx, 'p.branch_id', params)} ORDER BY p.id FOR UPDATE`, params);
      if (papers.length !== ids.length) throw notFound('Payment');
      for (const paper of papers) {
        const where = { payment_id: paper.id, receipt_no: paper.receipt_no, instrument_no: paper.instrument_no };
        if (!paper.instrument_status) throw ruleViolation('not_an_instrument', `Receipt ${paper.receipt_no} is not a cheque or an LCN`, where);
        if (paper.status !== 'valid') throw ruleViolation('bad_status', `Receipt ${paper.receipt_no} is void`, where);
        if (paper.instrument_status !== 'in_hand') {
          throw ruleViolation('instrument_not_in_hand', `The paper of receipt ${paper.receipt_no} is no longer in the drawer`, { ...where, instrument_status: paper.instrument_status });
        }
        if (paper.currency !== account.currency) {
          throw ruleViolation('currency_mismatch', `Receipt ${paper.receipt_no} is in ${paper.currency}, the bank account is in ${account.currency}`, { ...where, expected: account.currency, got: paper.currency });
        }
      }
      const total = papers.reduce((sum, paper) => sum + (paper.amount_minor as number), 0);
      const deposit = await ctx.db.insert('bank_deposit', {
        bank_account_id: account.id, kind: 'cheques', deposited_on: depositedOn, total_minor: total, reference: body.reference ?? null, user_id: ctx.userId, notes: body.notes ?? null,
      });
      for (const paper of papers) {
        await ctx.db.insert('bank_deposit_item', { deposit_id: deposit.id, payment_id: paper.id });
        // The receipt remembers which bank holds its paper.
        await ctx.db.update('payment', paper.id, { instrument_status: 'deposited', bank_account_id: account.id }, 'Payment');
        await ctx.audit('payment.instrument_deposited', 'payment', paper.id, `${paper.method === 'lcn' ? 'LCN' : 'Chèque'} n° ${paper.instrument_no} remis en banque (reçu ${paper.receipt_no})`, {
          from: 'in_hand', to: 'deposited', bank_deposit_id: deposit.id, bank_account_id: account.id, deposited_on: depositedOn,
        });
      }
      await ctx.audit('bank_deposit.created', 'bank_deposit', deposit.id, `Remise de ${papers.length} chèque(s) / LCN ${formatMoney(total, account.currency)} — ${account.label}`, {
        kind: 'cheques', total_minor: total, bank_account_id: account.id, payment_ids: papers.map((p) => p.id), deposited_on: depositedOn, reference: body.reference ?? null,
      });
      return depositSlip(ctx, deposit.id);
    },
  });

  route(app, {
    method: 'GET', url: '/bank-deposits', permission: ['cash.supervise', 'finance.read'],
    query: zListQuery.extend({ kind: z.enum(['cash', 'cheques']).optional(), bank_account_id: zId.optional(), cash_session_id: zId.optional(), ...zDateRange }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchScope(ctx, params)}`;
      if (query.kind) { params.push(query.kind); where += ` AND d.kind = $${params.length}`; }
      if (query.bank_account_id) { params.push(query.bank_account_id); where += ` AND d.bank_account_id = $${params.length}`; }
      if (query.cash_session_id) { params.push(query.cash_session_id); where += ` AND d.cash_session_id = $${params.length}`; }
      where += dateRangeClause('d.deposited_on', query.from, query.to, params);
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(coalesce(d.reference, '')) LIKE $${params.length} OR lower(ba.label) LIKE $${params.length} OR lower(ba.bank_name) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM bank_deposit d JOIN bank_account ba ON ba.id = d.bank_account_id ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${DEPOSIT_SELECT} ${where} ORDER BY d.deposited_on DESC, d.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/bank-deposits/:id', permission: ['cash.supervise', 'finance.read'], params: zIdParams,
    handler: async (ctx, { params }) => depositSlip(ctx, params.id),
  });
}
