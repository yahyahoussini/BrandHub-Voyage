import { describe, expect, it } from 'vitest';
import { makeAgency } from './helpers';
import {
  ADULT_MINOR, auditActions, balanceOf, bookingWithPlan, cancelBooking, cashBody, makeBankAccount, movementsOf, openSession, openWorkItems, paperBody, pay, world,
} from './money.fixtures';

const DUTY_FULL = 4425; // 0,25 % of 17 700,00 DH

describe('refunds', () => {
  it('refunds what exceeds the cancellation fee: limits, four eyes, cash out of the drawer', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const cashier = await a.userWithRole('cashier');
    const accountant = await a.userWithRole('accountant');
    const agent = await a.userWithRole('sales_agent');
    const account = await makeBankAccount(a);
    const session = await openSession(cashier.api, a.cashDeskId);
    const receipt = await pay(cashier.api, cashBody(bk.booking.id, ADULT_MINOR));

    // A live booking that is not overpaid has nothing to give back.
    const nothing = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 100, reason: 'Geste commercial' });
    expect(nothing.status).toBe(422);
    expect(nothing.body.error).toMatchObject({ code: 'refund_too_high', details: { refundable_minor: 0, paid_minor: ADULT_MINOR, owed_minor: ADULT_MINOR } });

    await cancelBooking(a, bk.booking.id, 400_000);
    expect((await a.api.get(`/bookings/${bk.booking.id}/account`)).body).toMatchObject({ total_minor: 400_000, paid_minor: ADULT_MINOR, balance_minor: 400_000 - ADULT_MINOR, refundable_minor: ADULT_MINOR - 400_000 });

    const tooHigh = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: ADULT_MINOR - 400_000 + 1, reason: 'Annulation du voyage' });
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body.error).toMatchObject({ code: 'refund_too_high', details: { refundable_minor: 1_370_000, owed_minor: 400_000 } });
    expect((await agent.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1000, reason: 'Annulation du voyage' })).status).toBe(403);
    expect((await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1000, reason: '' })).status).toBe(400);
    expect((await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 0, reason: 'Annulation du voyage' })).status).toBe(400);
    expect((await cashier.api.post('/refunds', { booking_id: a.agencyId, amount_minor: 1000, reason: 'Annulation du voyage' })).status).toBe(404);

    const first = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1_000_000, reason: 'Annulation du voyage', method: 'cash' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      booking_id: bk.booking.id, booking_ref: bk.booking.ref, amount_minor: 1_000_000, currency: 'MAD', status: 'requested', method: 'cash', reason: 'Annulation du voyage',
      requested_by: cashier.userId, requested_by_name: 'Test cashier', approved_by: null, paid_by: null,
    });
    expect(first.body.refund_no).toMatch(/^RB-\d{4}-00001$/);
    expect(await openWorkItems(a, 'refund_to_approve', first.body.id)).toHaveLength(1);
    // What is already asked for is no longer available to a second request.
    const second = await accountant.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 370_001, reason: 'Solde du remboursement' });
    expect(second.body.error).toMatchObject({ code: 'refund_too_high', details: { refundable_minor: 370_000, refunds_minor: 1_000_000 } });
    const rest = await accountant.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 370_000, reason: 'Solde du remboursement' });
    expect(rest.status).toBe(200);
    expect(rest.body.refund_no).toMatch(/^RB-\d{4}-00002$/);
    expect(rest.body.method).toBeNull();
    // Nothing has left yet.
    expect((await balanceOf(a, bk.booking.id)).refunded_minor).toBe(0);

    // Four eyes: never approved by the person who asked.
    expect((await cashier.api.post(`/refunds/${first.body.id}/approve`)).status).toBe(403);
    const own = await accountant.api.post(`/refunds/${rest.body.id}/approve`);
    expect(own.status).toBe(422);
    expect(own.body.error.code).toBe('four_eyes');
    const early = await cashier.api.post(`/refunds/${first.body.id}/pay`, { method: 'cash' });
    expect(early.status).toBe(422);
    expect(early.body.error).toMatchObject({ code: 'bad_status', details: { status: 'requested' } });

    const approved = await accountant.api.post(`/refunds/${first.body.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'approved', approved_by: accountant.userId, approved_by_name: 'Test accountant' });
    expect(approved.body.approved_at).toBeTruthy();
    expect(await openWorkItems(a, 'refund_to_approve', first.body.id)).toHaveLength(0);
    expect(await openWorkItems(a, 'refund_to_pay', first.body.id)).toHaveLength(1);
    expect((await accountant.api.post(`/refunds/${first.body.id}/approve`)).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/refunds/${rest.body.id}/approve`)).body.status).toBe('approved');

    // Paid in cash from the cashier's drawer.
    expect((await cashier.api.post(`/refunds/${first.body.id}/pay`, { method: 'cash', bank_account_id: account.id })).status).toBe(400);
    expect((await agent.api.post(`/refunds/${first.body.id}/pay`, { method: 'cash' })).status).toBe(403);
    const paid = await cashier.api.post(`/refunds/${first.body.id}/pay`, { method: 'cash', reference: 'Décharge signée' });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: 'paid', method: 'cash', paid_by: cashier.userId, cash_session_id: session.id, bank_account_id: null, reference: 'Décharge signée' });
    expect(paid.body.balance).toMatchObject({ paid_minor: ADULT_MINOR, refunded_minor: 1_000_000, balance_minor: -370_000 });
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'payment_in', amount_minor: ADULT_MINOR + DUTY_FULL }, { kind: 'refund_out', amount_minor: -1_000_000 }]);
    const sheet = await cashier.api.get(`/cash-sessions/${session.id}`);
    expect(sheet.body.expected_now_minor).toBe(770_000 + DUTY_FULL);
    expect(sheet.body.movements[1]).toMatchObject({ kind: 'refund_out', refund_id: first.body.id, refund_no: first.body.refund_no });
    expect(await openWorkItems(a, 'refund_to_pay', first.body.id)).toHaveLength(0);
    expect((await cashier.api.post(`/refunds/${first.body.id}/pay`, { method: 'cash' })).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/refunds/${first.body.id}/reject`, { reason: 'Trop tard' })).body.error.code).toBe('bad_status');

    // The rest goes back by transfer: a bank account, no drawer.
    expect((await a.api.post(`/refunds/${rest.body.id}/pay`, { method: 'transfer' })).status).toBe(400);
    expect((await a.api.post(`/refunds/${rest.body.id}/pay`, { method: 'transfer', bank_account_id: account.id, cash_session_id: session.id })).status).toBe(400);
    const wired = await a.api.post(`/refunds/${rest.body.id}/pay`, { method: 'transfer', bank_account_id: account.id, reference: 'VIR-REMB-22' });
    expect(wired.status).toBe(200);
    expect(wired.body).toMatchObject({ status: 'paid', method: 'transfer', bank_account_id: account.id, cash_session_id: null, paid_by: a.ownerId });
    expect(wired.body.balance).toMatchObject({ refunded_minor: 1_370_000, balance_minor: 0 });
    expect(await movementsOf(a, session.id)).toHaveLength(2);
    expect(wired.body.history.map((h: any) => h.action)).toEqual(['refund.requested', 'refund.approved', 'refund.paid']);
    expect(await auditActions(a, first.body.id)).toEqual(['refund.requested', 'refund.approved', 'refund.paid']);

    // The receipt these refunds rely on can no longer be voided.
    const noVoid = await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Annulation du reçu' });
    expect(noVoid.status).toBe(422);
    expect(noVoid.body.error).toMatchObject({ code: 'would_overdraw', details: { booking_id: bk.booking.id, paid_after_minor: 0, refunds_minor: 1_370_000 } });
    expect((await a.api.get(`/payments/${receipt.id}`)).body.status).toBe('valid');

    const account2 = await a.api.get(`/bookings/${bk.booking.id}/account`);
    expect(account2.body).toMatchObject({ total_minor: 400_000, paid_minor: ADULT_MINOR, refunded_minor: 1_370_000, balance_minor: 0, refundable_minor: 0 });
    expect(account2.body.refunds.map((r: any) => [r.refund_no, r.status, r.amount_minor]).sort()).toEqual([[first.body.refund_no, 'paid', 1_000_000], [rest.body.refund_no, 'paid', 370_000]].sort());
    expect((await a.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1, reason: 'Un centime de trop' })).body.error.code).toBe('refund_too_high');

    const list = await a.api.get(`/refunds?status=paid&booking_id=${bk.booking.id}`);
    expect(list.body.total).toBe(2);
    expect((await a.api.get('/refunds?status=requested')).body.total).toBe(0);
    expect((await a.api.get(`/refunds?q=${first.body.refund_no.toLowerCase()}`)).body.items.map((r: any) => r.id)).toEqual([first.body.id]);
    const read = await agent.api.get(`/refunds/${first.body.id}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ refund_no: first.body.refund_no, paid_by_name: 'Test cashier', balance: { balance_minor: 0 } });
  });

  it('rejects or withdraws a request, pays only money that has arrived and that the drawer holds', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const cashier = await a.userWithRole('cashier');
    const other = await a.userWithRole('cashier');
    const account = await makeBankAccount(a);
    const session = await openSession(cashier.api, a.cashDeskId);
    await pay(cashier.api, cashBody(bk.booking.id, 500_000));
    const cheque = await pay(cashier.api, paperBody('cheque', bk.booking.id, 1_270_000));
    await cancelBooking(a, bk.booking.id, 270_000);

    const asked = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1_500_000, reason: 'Annulation pour raison médicale' });
    expect(asked.status).toBe(200);
    expect((await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1, reason: 'Encore un peu' })).body.error.code).toBe('refund_too_high');
    // Someone else's request is not theirs to withdraw; a refusal says why.
    expect((await other.api.post(`/refunds/${asked.body.id}/reject`, { reason: 'Pas le mien' })).status).toBe(403);
    expect((await a.api.post(`/refunds/${asked.body.id}/reject`, {})).status).toBe(400);
    const rejected = await a.api.post(`/refunds/${asked.body.id}/reject`, { reason: 'Justificatif manquant' });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'rejected', notes: 'Justificatif manquant', approved_by: null });
    expect(await openWorkItems(a, 'refund_to_approve', asked.body.id)).toHaveLength(0);
    expect((await a.api.post(`/refunds/${asked.body.id}/approve`)).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/refunds/${asked.body.id}/reject`, { reason: 'Deux fois' })).body.error.code).toBe('bad_status');

    // The rejected amount is free again. The person who asked may withdraw while nobody approved.
    const again = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1_500_000, reason: 'Annulation pour raison médicale' });
    expect(again.status).toBe(200);
    expect(again.body.refund_no).toMatch(/-00002$/);
    const withdrawn = await cashier.api.post(`/refunds/${again.body.id}/reject`, { reason: 'Erreur de montant' });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.status).toBe('rejected');

    const third = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1_500_000, reason: 'Annulation pour raison médicale' });
    expect((await a.api.post(`/refunds/${third.body.id}/approve`)).status).toBe(200);
    // Once approved, only an approver takes it back.
    expect((await cashier.api.post(`/refunds/${third.body.id}/reject`, { reason: 'Je change d’avis' })).status).toBe(403);
    // Most of what was paid is a cheque still in the drawer: it may bounce, so it is not paid out in cash.
    const notCleared = await cashier.api.post(`/refunds/${third.body.id}/pay`, { method: 'cash' });
    expect(notCleared.status).toBe(422);
    expect(notCleared.body.error).toMatchObject({ code: 'funds_not_cleared', details: { cleared_minor: 230_000, pending_instrument_minor: 1_270_000 } });
    expect((await a.api.post(`/refunds/${third.body.id}/reject`, { reason: 'Rendre le chèque à la place' })).body.status).toBe('rejected');
    expect(await openWorkItems(a, 'refund_to_pay', third.body.id)).toHaveLength(0);
    // The cheque goes back to the customer instead; the cash part is refunded.
    expect((await a.api.post(`/payments/${cheque.id}/instrument-status`, { to: 'returned', note: 'Annulation: chèque rendu' })).status).toBe(200);
    expect((await a.api.get(`/bookings/${bk.booking.id}/account`)).body).toMatchObject({ paid_minor: 500_000, refundable_minor: 230_000 });

    const cashPart = await cashier.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 230_000, reason: 'Annulation pour raison médicale' });
    expect((await a.api.post(`/refunds/${cashPart.body.id}/approve`)).status).toBe(200);
    // The drawer was emptied to the safe in the meantime.
    await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'out', amount_minor: 400_000, note: 'Remise au coffre' });
    const empty = await cashier.api.post(`/refunds/${cashPart.body.id}/pay`, { method: 'cash' });
    expect(empty.status).toBe(422);
    expect(empty.body.error).toMatchObject({ code: 'not_enough_cash', details: { drawer_minor: 101_250, requested_minor: 230_000 } });
    // Another cashier has no session; a session named must be one they may use.
    expect((await other.api.post(`/refunds/${cashPart.body.id}/pay`, { method: 'cash' })).body.error.code).toBe('no_open_session');
    expect((await other.api.post(`/refunds/${cashPart.body.id}/pay`, { method: 'cash', cash_session_id: session.id })).status).toBe(403);
    await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'in', amount_minor: 200_000, note: 'Retour du coffre' });
    const paid = await cashier.api.post(`/refunds/${cashPart.body.id}/pay`, { method: 'cash' });
    expect(paid.status).toBe(200);
    expect(paid.body.balance).toMatchObject({ paid_minor: 500_000, refunded_minor: 230_000, balance_minor: 0 });
    expect((await cashier.api.get(`/cash-sessions/${session.id}`)).body.expected_now_minor).toBe(71_250);
    expect((await a.api.get(`/refunds?booking_id=${bk.booking.id}`)).body.items.map((r: any) => r.status).sort()).toEqual(['paid', 'rejected', 'rejected', 'rejected']);
    expect(await auditActions(a, again.body.id)).toEqual(['refund.requested', 'refund.rejected']);
    // Inactive bank account for a transfer refund.
    const extra = await bookingWithPlan(w);
    await pay(cashier.api, cashBody(extra.booking.id, 100_000));
    await cancelBooking(a, extra.booking.id, 0);
    const byBank = await cashier.api.post('/refunds', { booking_id: extra.booking.id, amount_minor: 100_000, reason: 'Départ annulé par l’agence' });
    await a.api.post(`/refunds/${byBank.body.id}/approve`);
    await a.api.patch(`/bank-accounts/${account.id}`, { is_active: false });
    expect((await a.api.post(`/refunds/${byBank.body.id}/pay`, { method: 'cheque', bank_account_id: account.id })).body.error.code).toBe('bank_account_inactive');
    expect((await a.api.post(`/refunds/${byBank.body.id}/pay`, { method: 'cheque', bank_account_id: a.agencyId })).status).toBe(404);
  });

  it('re-checks the limit when what was paid moved after the request', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const accountant = await a.userWithRole('accountant');
    const account = await makeBankAccount(a);
    const transfer = (amount: number) => ({ payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: amount, bank_account_id: account.id, allocations: [{ booking_id: bk.booking.id, amount_minor: amount }] });
    const p1 = await pay(a.api, transfer(600_000));
    const p2 = await pay(a.api, transfer(400_000));
    await cancelBooking(a, bk.booking.id, 100_000);
    const asked = await a.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 900_000, reason: 'Annulation client' });
    expect(asked.status).toBe(200);
    // A pending request already protects the receipts it relies on…
    const blocked = await a.api.post(`/payments/${p2.id}/void`, { reason: 'Virement en double' });
    expect(blocked.body.error).toMatchObject({ code: 'would_overdraw', details: { paid_after_minor: 600_000, refunds_minor: 900_000 } });
    // …and if what was paid dropped all the same (here straight in the database), approval is refused.
    await a.tenant((db) => db.exec(`UPDATE payment SET status = 'void', void_reason = 'test', voided_at = now() WHERE id = $1`, [p2.id]));
    const approve = await accountant.api.post(`/refunds/${asked.body.id}/approve`);
    expect(approve.status).toBe(422);
    expect(approve.body.error).toMatchObject({ code: 'refund_too_high', details: { refundable_minor: 500_000, requested_minor: 900_000 } });
    expect((await a.api.get(`/refunds/${asked.body.id}`)).body.status).toBe('requested');
    // Once the request is withdrawn the other receipt can be voided.
    expect((await a.api.post(`/refunds/${asked.body.id}/reject`, { reason: 'À refaire' })).status).toBe(200);
    expect((await a.api.post(`/payments/${p1.id}/void`, { reason: 'Virement rejeté par la banque' })).status).toBe(200);
  });

  it('keeps refunds inside their agency', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const account = await makeBankAccount(a);
    await pay(a.api, { payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 500_000, bank_account_id: account.id, allocations: [{ booking_id: bk.booking.id, amount_minor: 500_000 }] });
    await cancelBooking(a, bk.booking.id, 0);
    const refund = await a.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 500_000, reason: 'Annulation client' });
    expect(refund.status).toBe(200);
    expect((await b.api.get(`/refunds/${refund.body.id}`)).status).toBe(404);
    expect((await b.api.post(`/refunds/${refund.body.id}/approve`)).status).toBe(404);
    expect((await b.api.post(`/refunds/${refund.body.id}/reject`, { reason: 'Pas à moi' })).status).toBe(404);
    expect((await b.api.post(`/refunds/${refund.body.id}/pay`, { method: 'cash' })).status).toBe(404);
    expect((await b.api.post('/refunds', { booking_id: bk.booking.id, amount_minor: 1000, reason: 'Pas à moi' })).status).toBe(404);
    expect((await b.api.get('/refunds')).body.total).toBe(0);
    expect((await a.api.get('/refunds')).body.total).toBe(1);
  });
});
