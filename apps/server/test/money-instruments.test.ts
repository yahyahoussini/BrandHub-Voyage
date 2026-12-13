import { describe, expect, it } from 'vitest';
import { makeAgency } from './helpers';
import {
  ADULT_MINOR, auditActions, balanceOf, bookingWithPlan, cashBody, idem, isoDay, makeBankAccount, movementsOf, openSession, openWorkItems, paperBody, pay, world,
} from './money.fixtures';

const DEPOSIT = ADULT_MINOR / 2;

async function depositPapers(a: Awaited<ReturnType<typeof makeAgency>>, accountId: string, paymentIds: string[], over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/bank-deposits', { bank_account_id: accountId, kind: 'cheques', payment_ids: paymentIds, ...over }, idem());
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

describe('cheques', () => {
  it('pays the balance by a cheque that bounces: the balance reopens and an urgent work item is raised', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const account = await makeBankAccount(a);
    const cashier = await a.userWithRole('cashier');
    const session = await openSession(cashier.api, a.cashDeskId);
    await pay(cashier.api, cashBody(bk.booking.id, DEPOSIT));

    const missing = await cashier.api.post('/payments', { ...paperBody('cheque', bk.booking.id, DEPOSIT), instrument_bank: '', instrument_due_on: null }, idem());
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.issues.map((i: any) => i.path).sort()).toEqual(['instrument_bank', 'instrument_due_on']);
    expect((await cashier.api.post('/payments', { ...paperBody('cheque', bk.booking.id, DEPOSIT), instrument_due_on: '2027-02-31' }, idem())).status).toBe(400);

    const cheque = await pay(cashier.api, paperBody('cheque', bk.booking.id, DEPOSIT, { instrument_no: 'CHQ-7781234', instrument_bank: 'Banque Populaire' }));
    expect(cheque).toMatchObject({
      method: 'cheque', instrument_status: 'in_hand', instrument_no: 'CHQ-7781234', instrument_bank: 'Banque Populaire', instrument_holder: 'Rachid Benali',
      stamp_duty_minor: 0, total_collected_minor: DEPOSIT, cash_session_id: session.id, bank_account_id: null, warnings: [],
    });
    // Paper counts as paid while it is in hand or at the bank, and is shown apart as pending.
    expect(cheque.balances[0]).toMatchObject({ paid_minor: ADULT_MINOR, pending_instrument_minor: DEPOSIT, balance_minor: 0 });
    expect((await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body.items.map((l: any) => l.status)).toEqual(['paid', 'paid']);
    // The drawer holds the cash only; the session sheet lists the cheque taken during it.
    const sheet = await cashier.api.get(`/cash-sessions/${session.id}`);
    expect(sheet.body.expected_now_minor).toBe(DEPOSIT + 2213);
    expect(sheet.body.paper_by_method).toEqual([{ method: 'cheque', count: 1, amount_minor: DEPOSIT }]);
    expect(sheet.body.paper_items).toEqual([expect.objectContaining({ id: cheque.id, instrument_no: 'CHQ-7781234', instrument_status: 'in_hand' })]);

    // The bank only speaks about paper it holds.
    for (const to of ['bounced', 'cleared']) {
      const early = await a.api.post(`/payments/${cheque.id}/instrument-status`, { to, note: 'Trop tôt' });
      expect(early.status).toBe(422);
      expect(early.body.error).toMatchObject({ code: 'bad_status', details: { from: 'in_hand', to } });
    }
    expect((await a.api.post(`/payments/${cheque.id}/instrument-status`, { to: 'deposited' })).status).toBe(400);
    const slip = await depositPapers(a, account.id, [cheque.id], { reference: 'BR-0012' });
    expect(slip).toMatchObject({ kind: 'cheques', total_minor: DEPOSIT, item_count: 1, reference: 'BR-0012', bank_account_id: account.id, deposited_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect((await a.api.get(`/payments/${cheque.id}`)).body).toMatchObject({ instrument_status: 'deposited', bank_account_id: account.id, bank_account: { id: account.id } });
    expect((await balanceOf(a, bk.booking.id)).pending_instrument_minor).toBe(DEPOSIT);

    const noVoid = await a.api.post(`/payments/${cheque.id}/void`, { reason: 'Chèque déjà à la banque' });
    expect(noVoid.status).toBe(422);
    expect(noVoid.body.error).toMatchObject({ code: 'instrument_not_in_hand', details: { instrument_status: 'deposited' } });
    expect((await cashier.api.post(`/payments/${cheque.id}/instrument-status`, { to: 'bounced', note: 'Sans provision' })).status).toBe(403);
    expect((await a.api.post(`/payments/${cheque.id}/instrument-status`, { to: 'bounced' })).status).toBe(400);
    expect((await a.api.post(`/payments/${cheque.id}/instrument-status`, { to: 'returned', note: 'Rendu' })).body.error.code).toBe('bad_status');

    const bounced = await a.api.post(`/payments/${cheque.id}/instrument-status`, { to: 'bounced', note: 'Sans provision' });
    expect(bounced.status).toBe(200);
    expect(bounced.body).toMatchObject({ id: cheque.id, status: 'valid', instrument_status: 'bounced' });
    expect(bounced.body.balances[0]).toMatchObject({ paid_minor: DEPOSIT, pending_instrument_minor: 0, balance_minor: DEPOSIT });
    expect((await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body.items.map((l: any) => [l.label, l.paid_minor, l.status])).toEqual([['Acompte', DEPOSIT, 'paid'], ['Solde', 0, 'due']]);
    const items = await openWorkItems(a, 'cheque_bounced', cheque.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ entity_type: 'payment', priority: 'urgent', branch_id: a.branchId });
    expect(items[0].title).toContain('CHQ-7781234');
    expect(await auditActions(a, cheque.id)).toEqual(['payment.created', 'payment.instrument_deposited', 'payment.instrument_bounced']);
    const account2 = await a.api.get(`/bookings/${bk.booking.id}/account`);
    expect(account2.body).toMatchObject({ paid_minor: DEPOSIT, balance_minor: DEPOSIT, pending_instrument_minor: 0 });
    expect(account2.body.receipts.find((r: any) => r.id === cheque.id)).toMatchObject({ instrument_status: 'bounced', counts_as_paid: false });

    // A bounced cheque stays bounced; the customer pays the balance another way.
    for (const to of ['cleared', 'bounced', 'returned']) {
      expect((await a.api.post(`/payments/${cheque.id}/instrument-status`, { to, note: 'Encore' })).body.error.code).toBe('bad_status');
    }
    expect((await a.api.post(`/payments/${cheque.id}/void`, { reason: 'Impayé' })).body.error.code).toBe('instrument_not_in_hand');
    const transfer = await pay(a.api, { payer_name: 'Rachid Benali', method: 'transfer', amount_minor: DEPOSIT, bank_account_id: account.id, allocations: [{ booking_id: bk.booking.id, amount_minor: DEPOSIT }] });
    expect(transfer.balances[0]).toMatchObject({ paid_minor: ADULT_MINOR, balance_minor: 0 });
    expect(transfer.allocations.map((x: any) => x.schedule_label)).toEqual(['Solde']);
    expect((await a.api.get('/instruments?status=bounced')).body.items.map((x: any) => x.id)).toEqual([cheque.id]);
    expect((await a.api.get('/payments?instrument_status=bounced')).body.total).toBe(1);
  });

  it('gives a cheque back, or voids its receipt, only while the paper is in hand', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const account = await makeBankAccount(a);
    const first = await pay(a.api, paperBody('cheque', bk.booking.id, 300_000));
    const second = await pay(a.api, paperBody('cheque', bk.booking.id, 200_000));
    // The owner had no session open: paper needs none.
    expect(first.cash_session_id).toBeNull();

    expect((await a.api.post(`/payments/${first.id}/instrument-status`, { to: 'returned' })).status).toBe(400);
    const returned = await a.api.post(`/payments/${first.id}/instrument-status`, { to: 'returned', note: 'Remplacé par un virement' });
    expect(returned.status).toBe(200);
    expect(returned.body.instrument_status).toBe('returned');
    expect(returned.body.balances[0]).toMatchObject({ paid_minor: 200_000, pending_instrument_minor: 200_000, balance_minor: ADULT_MINOR - 200_000 });
    expect(await openWorkItems(a, 'cheque_bounced', first.id)).toHaveLength(0);
    const gone = await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [first.id] });
    expect(gone.status).toBe(422);
    expect(gone.body.error).toMatchObject({ code: 'instrument_not_in_hand', details: { instrument_status: 'returned' } });
    expect((await a.api.post(`/payments/${first.id}/void`, { reason: 'Déjà rendu' })).body.error.code).toBe('instrument_not_in_hand');

    const voided = await a.api.post(`/payments/${second.id}/void`, { reason: 'Chèque mal libellé' });
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({ status: 'void', instrument_status: 'in_hand' });
    expect(voided.body.balances[0]).toMatchObject({ paid_minor: 0, pending_instrument_minor: 0, balance_minor: ADULT_MINOR });
    // A void receipt is out of the follow-up and cannot go to the bank.
    expect((await a.api.get('/instruments')).body.items.map((x: any) => x.id)).toEqual([first.id]);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [second.id] })).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/payments/${second.id}/instrument-status`, { to: 'returned', note: 'x' })).body.error.code).toBe('bad_status');
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM cash_movement'))).toBe(0);
  });
});

describe('LCN', () => {
  it('is deposited, then cleared', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const account = await makeBankAccount(a, { label: 'Compte effets' });
    // An LCN that falls due after the trip starts is accepted with a warning.
    const lcn = await pay(a.api, paperBody('lcn', bk.booking.id, DEPOSIT, { instrument_no: 'LCN-0042', instrument_bank: 'CIH Test', instrument_due_on: isoDay(75) }));
    expect(lcn).toMatchObject({ method: 'lcn', instrument_status: 'in_hand' });
    expect(lcn.warnings).toEqual([expect.objectContaining({ code: 'due_date_past', booking_id: bk.booking.id, instrument_due_on: isoDay(75), travel_start: bk.booking.travel_start })]);
    const cheque = await pay(a.api, paperBody('cheque', bk.booking.id, 100_000, { instrument_bank: 'Banque Populaire' }));

    const all = await a.api.get('/instruments');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    // Sorted by due date: the cheque (10 days) before the LCN (75 days).
    expect(all.body.items.map((x: any) => x.id)).toEqual([cheque.id, lcn.id]);
    expect(all.body.items[1]).toMatchObject({ receipt_no: lcn.receipt_no, instrument_no: 'LCN-0042', instrument_status: 'in_hand', deposited_on: null, bookings: [{ booking_id: bk.booking.id, booking_ref: bk.booking.ref, amount_minor: DEPOSIT }] });
    expect(all.body.totals).toEqual([{ instrument_status: 'in_hand', currency: 'MAD', count: 2, amount_minor: DEPOSIT + 100_000 }]);
    expect((await a.api.get('/instruments?method=lcn')).body.items.map((x: any) => x.id)).toEqual([lcn.id]);
    expect((await a.api.get('/instruments?bank=cih')).body.items.map((x: any) => x.id)).toEqual([lcn.id]);
    expect((await a.api.get(`/instruments?due_from=${isoDay(60)}&due_to=${isoDay(90)}`)).body.items.map((x: any) => x.id)).toEqual([lcn.id]);
    expect((await a.api.get(`/instruments?due_to=${isoDay(30)}`)).body.items.map((x: any) => x.id)).toEqual([cheque.id]);
    expect((await a.api.get('/instruments?q=lcn-00')).body.total).toBe(1);
    expect((await a.api.get('/instruments?status=deposited')).body.total).toBe(0);
    expect((await a.api.get('/instruments?due_from=2027-02-31')).status).toBe(400);

    const slip = await depositPapers(a, account.id, [lcn.id], { deposited_on: isoDay(-1), reference: 'Remise LCN 7' });
    expect(slip.items).toEqual([expect.objectContaining({ payment_id: lcn.id, receipt_no: lcn.receipt_no, method: 'lcn', instrument_no: 'LCN-0042', instrument_status: 'deposited', amount_minor: DEPOSIT })]);
    const listed = (await a.api.get('/instruments?status=deposited')).body.items;
    expect(listed).toEqual([expect.objectContaining({ id: lcn.id, deposited_on: isoDay(-1), bank_account_label: 'Compte effets' })]);

    const cleared = await a.api.post(`/payments/${lcn.id}/instrument-status`, { to: 'cleared' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.instrument_status).toBe('cleared');
    expect(cleared.body.balances[0]).toMatchObject({ paid_minor: DEPOSIT + 100_000, pending_instrument_minor: 100_000 });
    expect(await auditActions(a, lcn.id)).toEqual(['payment.created', 'payment.instrument_deposited', 'payment.instrument_cleared']);
    expect((await a.api.get(`/payments/${lcn.id}`)).body.bank_deposits).toEqual([expect.objectContaining({ id: slip.id, reference: 'Remise LCN 7', bank_account_label: 'Compte effets' })]);
    // Cleared is final.
    expect((await a.api.post(`/payments/${lcn.id}/instrument-status`, { to: 'bounced', note: 'Trop tard' })).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/payments/${lcn.id}/void`, { reason: 'Trop tard' })).body.error.code).toBe('instrument_not_in_hand');
    // A receipt that is not paper has no instrument status to change.
    const transfer = await pay(a.api, { payer_name: 'Rachid Benali', method: 'transfer', amount_minor: 1000, bank_account_id: account.id, allocations: [{ booking_id: bk.booking.id, amount_minor: 1000 }] });
    expect((await a.api.post(`/payments/${transfer.id}/instrument-status`, { to: 'cleared' })).body.error.code).toBe('not_an_instrument');
    expect((await a.api.post(`/payments/${a.agencyId}/instrument-status`, { to: 'cleared' })).status).toBe(404);
  });
});

describe('bank deposits', () => {
  it('takes cash out of the drawer and two cheques on one slip', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const w = await world(a);
    const one = await bookingWithPlan(w);
    const two = await bookingWithPlan(w);
    const account = await makeBankAccount(a, { label: 'Compte courant' });
    const cashier = await a.userWithRole('cashier');
    const session = await openSession(cashier.api, a.cashDeskId, 20_000);
    const cash = await pay(cashier.api, cashBody(one.booking.id, 400_000));
    const chq1 = await pay(cashier.api, paperBody('cheque', one.booking.id, 250_000, { instrument_no: 'A-100' }));
    const chq2 = await pay(cashier.api, paperBody('lcn', two.booking.id, 350_000, { instrument_no: 'B-200' }));

    // ── cash ──
    expect((await cashier.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id, amount_minor: 100_000 })).status).toBe(403);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id })).status).toBe(400);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id, amount_minor: 100, payment_ids: [chq1.id] })).status).toBe(400);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id, amount_minor: 100, deposited_on: isoDay(3) })).status).toBe(400);
    // The owner has no session of their own: a cash deposit says which drawer it empties.
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', amount_minor: 100 })).body.error.code).toBe('no_open_session');
    const tooMuch = await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id, amount_minor: 421_001 });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatchObject({ code: 'not_enough_cash', details: { drawer_minor: 421_000, requested_minor: 421_001 } });

    const cashSlip = await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id, amount_minor: 400_000, reference: 'VERS-551', notes: 'Versement du soir' }, idem());
    expect(cashSlip.status).toBe(200);
    expect(cashSlip.body).toMatchObject({
      kind: 'cash', total_minor: 400_000, reference: 'VERS-551', notes: 'Versement du soir', cash_session_id: session.id, user_id: a.ownerId, user_name: 'Propriétaire Test',
      bank_account: { id: account.id, label: 'Compte courant', currency: 'MAD' }, cash_session: { id: session.id, cash_desk_name: 'Caisse principale' }, items: [], item_count: 0,
    });
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'payment_in', amount_minor: 401_000 }, { kind: 'deposit_to_bank', amount_minor: -400_000 }]);
    const sheet = await cashier.api.get(`/cash-sessions/${session.id}`);
    expect(sheet.body.expected_now_minor).toBe(21_000);
    expect(sheet.body.movements[1]).toMatchObject({ kind: 'deposit_to_bank', bank_deposit_id: cashSlip.body.id, note: 'VERS-551' });
    // The cash receipt itself is untouched by the deposit.
    expect((await a.api.get(`/payments/${cash.id}`)).body.status).toBe('valid');

    // ── cheques ──
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques' })).status).toBe(400);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [] })).status).toBe(400);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [chq1.id], amount_minor: 5 })).status).toBe(400);
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [chq1.id, a.agencyId] })).status).toBe(404);
    const notPaper = await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [chq1.id, cash.id] });
    expect(notPaper.status).toBe(422);
    expect(notPaper.body.error.code).toBe('not_an_instrument');
    expect((await a.api.post('/bank-deposits', { bank_account_id: a.agencyId, kind: 'cheques', payment_ids: [chq1.id] })).status).toBe(404);
    // A refused slip leaves the cheques in the drawer.
    expect((await a.api.get('/instruments?status=in_hand')).body.total).toBe(2);

    const slip = await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [chq1.id, chq2.id, chq1.id], reference: 'BR-0098' }, idem());
    expect(slip.status).toBe(200);
    expect(slip.body).toMatchObject({ kind: 'cheques', total_minor: 600_000, item_count: 2, cash_session_id: null, cash_session: null, reference: 'BR-0098' });
    expect(slip.body.items.map((i: any) => [i.payment_id, i.method, i.instrument_no, i.amount_minor, i.instrument_status]).sort()).toEqual(
      [[chq1.id, 'cheque', 'A-100', 250_000, 'deposited'], [chq2.id, 'lcn', 'B-200', 350_000, 'deposited']].sort(),
    );
    expect((await a.api.get('/instruments?status=deposited')).body.total).toBe(2);
    // The booking still counts the paper as paid, pending.
    expect(await balanceOf(a, one.booking.id)).toMatchObject({ paid_minor: 650_000, pending_instrument_minor: 250_000 });
    const again = await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cheques', payment_ids: [chq2.id] });
    expect(again.status).toBe(422);
    expect(again.body.error).toMatchObject({ code: 'instrument_not_in_hand', details: { payment_id: chq2.id, instrument_status: 'deposited' } });
    // The drawer never moved for paper.
    expect((await cashier.api.get(`/cash-sessions/${session.id}`)).body.expected_now_minor).toBe(21_000);
    expect(await auditActions(a, slip.body.id)).toEqual(['bank_deposit.created']);
    expect(await auditActions(a, cashSlip.body.id)).toEqual(['bank_deposit.created']);

    // ── reading ──
    const list = await a.api.get('/bank-deposits');
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((d: any) => d.id).sort()).toEqual([cashSlip.body.id, slip.body.id].sort());
    expect((await a.api.get('/bank-deposits?kind=cheques')).body.items).toEqual([expect.objectContaining({ id: slip.body.id, item_count: 2, bank_account_label: 'Compte courant', total_minor: 600_000 })]);
    expect((await a.api.get(`/bank-deposits?cash_session_id=${session.id}`)).body.items.map((d: any) => d.id)).toEqual([cashSlip.body.id]);
    expect((await a.api.get('/bank-deposits?q=vers-5')).body.total).toBe(1);
    expect((await a.api.get(`/bank-deposits?from=${isoDay(2)}`)).body.total).toBe(0);
    expect((await a.api.get(`/bank-deposits?bank_account_id=${account.id}&from=${isoDay(-2)}&to=${isoDay(2)}`)).body.total).toBe(2);
    const read = await a.api.get(`/bank-deposits/${slip.body.id}`);
    expect(read.status).toBe(200);
    expect(read.body.items).toHaveLength(2);
    expect((await cashier.api.get('/bank-deposits')).status).toBe(403);
    expect((await b.api.get(`/bank-deposits/${slip.body.id}`)).status).toBe(404);
    expect((await b.api.get('/bank-deposits')).body.total).toBe(0);
    expect((await b.api.get('/instruments')).body.total).toBe(0);
    const bAccount = await makeBankAccount(b);
    expect((await b.api.post('/bank-deposits', { bank_account_id: bAccount.id, kind: 'cheques', payment_ids: [chq1.id] })).status).toBe(404);
    expect((await b.api.post('/bank-deposits', { bank_account_id: bAccount.id, kind: 'cash', cash_session_id: session.id, amount_minor: 100 })).status).toBe(404);

    await a.api.patch(`/bank-accounts/${account.id}`, { is_active: false });
    expect((await a.api.post('/bank-deposits', { bank_account_id: account.id, kind: 'cash', cash_session_id: session.id, amount_minor: 100 })).body.error.code).toBe('bank_account_inactive');
  });
});
