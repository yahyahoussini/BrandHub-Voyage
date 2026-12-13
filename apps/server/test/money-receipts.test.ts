import { describe, expect, it } from 'vitest';
import { systemCtx } from '../src/core/http';
import { onBookingChanged } from '../src/modules/money/index';
import { makeAgency, makeBooking, makePerson } from './helpers';
import {
  ADULT_MINOR, auditActions, balanceOf, bookingWithPlan, cancelBooking, cashBody, idem, isoDay, makeBankAccount, movementsOf, openSession, openWorkItems, pay, world,
} from './money.fixtures';

const DEPOSIT = ADULT_MINOR / 2; // 8 850,00 DH
const DUTY = 2213; // 0,25 % of 8 850,00 DH, rounded half up to the centime

describe('receipts in cash', () => {
  it('takes a deposit in cash: stamp duty, drawer, plan and account are exact', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    expect(bk.plan.map((l) => [l.seq, l.label, l.amount_minor, l.status])).toEqual([[1, 'Acompte', DEPOSIT, 'due'], [2, 'Solde', DEPOSIT, 'due']]);

    const session = await openSession(a.api, a.cashDeskId, 50_000);
    const res = await a.api.post('/payments', cashBody(bk.booking.id, DEPOSIT, { reference: 'Acompte Omra', notes: '' }), idem());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      method: 'cash', amount_minor: DEPOSIT, stamp_duty_minor: DUTY, total_collected_minor: DEPOSIT + DUTY, currency: 'MAD', status: 'valid',
      payer_name: 'Rachid Benali', payer_person_id: null, cash_session_id: session.id, received_by: a.ownerId, branch_id: a.branchId,
      instrument_status: null, bank_account_id: null, reference: 'Acompte Omra', notes: null, warnings: [],
    });
    expect(res.body.receipt_no).toMatch(/^R-\d{4}-00001$/);
    expect(res.body.allocations).toHaveLength(1);
    expect(res.body.allocations[0]).toMatchObject({ booking_id: bk.booking.id, booking_ref: bk.booking.ref, schedule_id: bk.plan[0].id, schedule_label: 'Acompte', amount_minor: DEPOSIT });
    expect(res.body.balances).toEqual([
      expect.objectContaining({ booking_id: bk.booking.id, total_minor: ADULT_MINOR, paid_minor: DEPOSIT, pending_instrument_minor: 0, refunded_minor: 0, balance_minor: DEPOSIT }),
    ]);

    // The drawer holds the float, the amount and the duty; only the amount is on the booking.
    const sheet = await a.api.get(`/cash-sessions/${session.id}`);
    expect(sheet.status).toBe(200);
    expect(sheet.body.expected_now_minor).toBe(50_000 + DEPOSIT + DUTY);
    expect(sheet.body.movements.map((m: any) => [m.kind, m.amount_minor, m.payment_id, m.receipt_no])).toEqual([['payment_in', DEPOSIT + DUTY, res.body.id, res.body.receipt_no]]);
    expect(sheet.body.totals_by_kind).toEqual([{ kind: 'payment_in', count: 1, amount_minor: DEPOSIT + DUTY }]);
    expect(sheet.body.cash_receipts).toEqual({ count: 1, amount_minor: DEPOSIT, stamp_duty_minor: DUTY });
    expect((await balanceOf(a, bk.booking.id)).balance_minor).toBe(DEPOSIT);

    const plan = await a.api.get(`/bookings/${bk.booking.id}/schedule`);
    expect(plan.body).toMatchObject({ booking_total_minor: ADULT_MINOR, plan_total_minor: ADULT_MINOR, in_sync: true });
    expect(plan.body.items.map((l: any) => [l.label, l.paid_minor, l.remaining_minor, l.status])).toEqual([['Acompte', DEPOSIT, 0, 'paid'], ['Solde', 0, DEPOSIT, 'due']]);

    const account = await a.api.get(`/bookings/${bk.booking.id}/account`);
    expect(account.status).toBe(200);
    expect(account.body).toMatchObject({ total_minor: ADULT_MINOR, paid_minor: DEPOSIT, pending_instrument_minor: 0, refunded_minor: 0, balance_minor: DEPOSIT, refundable_minor: 0, plan_in_sync: true });
    expect(account.body.booking).toMatchObject({ id: bk.booking.id, ref: bk.booking.ref, status: 'confirmed' });
    expect(account.body.schedule).toHaveLength(2);
    expect(account.body.receipts).toEqual([expect.objectContaining({ id: res.body.id, receipt_no: res.body.receipt_no, allocated_minor: DEPOSIT, stamp_duty_minor: DUTY, counts_as_paid: true })]);
    expect(account.body.refunds).toEqual([]);
    expect(account.body.invoices).toEqual([]);

    // Everything the printed receipt shows.
    const receipt = await a.api.get(`/payments/${res.body.id}`);
    expect(receipt.status).toBe(200);
    expect(receipt.body).toMatchObject({
      id: res.body.id, receipt_no: res.body.receipt_no, amount_minor: DEPOSIT, stamp_duty_minor: DUTY, total_collected_minor: DEPOSIT + DUTY,
      received_by_name: 'Propriétaire Test', branch_name: 'Siège', payer: null, bank_account: null,
      agency: { legal_name: 'Agence Test SARL', trade_name: 'Agence Test', city: 'Casablanca', ice: null },
      cash_desk: { id: a.cashDeskId, name: 'Caisse principale' },
    });
    expect(receipt.body.allocations[0]).toMatchObject({ booking_ref: bk.booking.ref, amount_minor: DEPOSIT });
    expect(receipt.body.balances[0]).toMatchObject({ booking_ref: bk.booking.ref, balance_minor: DEPOSIT });
    expect(receipt.body.history.map((h: any) => h.action)).toEqual(['payment.created']);
    expect(await auditActions(a, res.body.id)).toEqual(['payment.created']);

    const list = await a.api.get(`/payments?booking_id=${bk.booking.id}&method=cash&status=valid&cash_session_id=${session.id}&from=${isoDay(-1)}&to=${isoDay(1)}&q=benali`);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: res.body.id, total_collected_minor: DEPOSIT + DUTY, received_by_name: 'Propriétaire Test' });
    expect(list.body.items[0].bookings).toEqual([{ booking_id: bk.booking.id, booking_ref: bk.booking.ref, amount_minor: DEPOSIT }]);
    expect((await a.api.get('/payments?method=cheque')).body.total).toBe(0);
    expect((await a.api.get('/payments?q=%25')).body.total).toBe(0);
    expect((await a.api.get(`/payments?to=${isoDay(-2)}`)).body.total).toBe(0);
  });

  it('charges no duty when the agency switched it off, and names the payer from the person', async () => {
    const a = await makeAgency();
    await a.tenant((db) => db.exec(`UPDATE agency SET settings = settings || '{"stamp_duty_cash_enabled": false, "receipt_prefix": "REC"}'::jsonb WHERE id = $1`, [a.agencyId]));
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const person = await makePerson(a, { first_name: 'Salma', last_name: 'Idrissi' });
    const session = await openSession(a.api, a.cashDeskId);
    const receipt = await pay(a.api, cashBody(bk.booking.id, 100_000, { payer_name: undefined, payer_person_id: person.id }));
    expect(receipt).toMatchObject({ stamp_duty_minor: 0, total_collected_minor: 100_000, payer_person_id: person.id, payer_name: 'Salma Idrissi' });
    expect(receipt.receipt_no).toMatch(/^REC-\d{4}-00001$/);
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'payment_in', amount_minor: 100_000 }]);
    expect((await a.api.get(`/payments/${receipt.id}`)).body.payer).toMatchObject({ id: person.id, first_name: 'Salma', last_name: 'Idrissi' });
    expect((await a.api.get(`/payments?payer_person_id=${person.id}`)).body.total).toBe(1);
  });

  it('needs an open session for cash, the caller\'s own unless a supervisor names another', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const cashier = await a.userWithRole('cashier');
    const none = await cashier.api.post('/payments', cashBody(bk.booking.id, 50_000), idem());
    expect(none.status).toBe(422);
    expect(none.body.error.code).toBe('no_open_session');

    const ownerSession = await openSession(a.api, a.cashDeskId);
    // A cashier may not put cash in a drawer someone else opened.
    expect((await cashier.api.post('/payments', cashBody(bk.booking.id, 50_000, { cash_session_id: ownerSession.id }), idem())).status).toBe(403);
    // The owner still has no session of the cashier's; without naming one, the cashier is still refused.
    expect((await cashier.api.post('/payments', cashBody(bk.booking.id, 50_000), idem())).body.error.code).toBe('no_open_session');
    const receipt = await pay(a.api, cashBody(bk.booking.id, 50_000));
    expect(receipt.cash_session_id).toBe(ownerSession.id);

    await a.api.post(`/cash-sessions/${ownerSession.id}/close`, { counted_minor: 50_000 + 125 });
    const closed = await a.api.post('/payments', cashBody(bk.booking.id, 50_000, { cash_session_id: ownerSession.id }), idem());
    expect(closed.status).toBe(422);
    expect(closed.body.error.code).toBe('session_closed');
    expect((await a.api.post('/payments', cashBody(bk.booking.id, 50_000, { cash_session_id: bk.booking.id }), idem())).status).toBe(404);
  });

  it('warns and raises a work item when one payer\'s cash on a booking reaches the alert threshold', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w, 2);
    await openSession(a.api, a.cashDeskId);
    const first = await pay(a.api, cashBody(bk.booking.id, 1_500_000));
    expect(first.warnings).toEqual([]);
    expect(await openWorkItems(a, 'cash_threshold', bk.booking.id)).toHaveLength(0);
    // Someone else's cash on the same booking does not count for this payer.
    expect((await pay(a.api, cashBody(bk.booking.id, 400_000, { payer_name: 'Khadija Benali' }))).warnings).toEqual([]);
    const second = await pay(a.api, cashBody(bk.booking.id, 500_000, { payer_name: '  rachid BENALI ' }));
    expect(second.warnings).toEqual([expect.objectContaining({ code: 'cash_threshold', booking_id: bk.booking.id, booking_ref: bk.booking.ref, cash_total_minor: 2_000_000, threshold_minor: 2_000_000 })]);
    const items = await openWorkItems(a, 'cash_threshold', bk.booking.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ entity_type: 'booking', priority: 'high', branch_id: a.branchId });
    // Raising it again does not duplicate the item.
    expect((await pay(a.api, cashBody(bk.booking.id, 100_000))).warnings).toHaveLength(1);
    expect(await openWorkItems(a, 'cash_threshold', bk.booking.id)).toHaveLength(1);
  });
});

describe('receipts: allocation rules', () => {
  it('refuses allocations that do not add up, exceed the balance, or name what is not payable', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const other = await bookingWithPlan(w);
    await openSession(a.api, a.cashDeskId);

    const mismatch = await a.api.post('/payments', cashBody(bk.booking.id, 100_000, { allocations: [{ booking_id: bk.booking.id, amount_minor: 90_000 }] }), idem());
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe('allocation_mismatch');

    const over = await a.api.post('/payments', cashBody(bk.booking.id, ADULT_MINOR + 1), idem());
    expect(over.status).toBe(422);
    expect(over.body.error).toMatchObject({ code: 'over_allocation', details: { booking_id: bk.booking.id, balance_minor: ADULT_MINOR, requested_minor: ADULT_MINOR + 1 } });

    // Two lines for the same booking are added up before the balance is checked.
    const twice = await a.api.post('/payments', cashBody(bk.booking.id, ADULT_MINOR + 2, {
      allocations: [{ booking_id: bk.booking.id, amount_minor: ADULT_MINOR }, { booking_id: bk.booking.id, amount_minor: 2 }],
    }), idem());
    expect(twice.body.error.code).toBe('over_allocation');

    const wrongLine = await a.api.post('/payments', cashBody(bk.booking.id, 10_000, { allocations: [{ booking_id: bk.booking.id, schedule_id: other.plan[0].id, amount_minor: 10_000 }] }), idem());
    expect(wrongLine.status).toBe(422);
    expect(wrongLine.body.error.code).toBe('schedule_not_in_booking');

    const quote = await makeBooking(a, w.dep, [{}], { status: 'quote', confirmed_at: null });
    const onQuote = await a.api.post('/payments', cashBody(quote.booking.id, 10_000), idem());
    expect(onQuote.status).toBe(422);
    expect(onQuote.body.error).toMatchObject({ code: 'booking_not_payable', details: { status: 'quote' } });
    // An option holds seats for free: money waits for the confirmation and its payment plan.
    const option = await makeBooking(a, w.dep, [{}], { status: 'option', confirmed_at: null, option_expires_at: new Date(Date.now() + 86400_000) });
    const onOption = await a.api.post('/payments', cashBody(option.booking.id, 10_000), idem());
    expect(onOption.status).toBe(422);
    expect(onOption.body.error).toMatchObject({ code: 'booking_not_payable', details: { status: 'option', booking_ref: option.booking.ref } });

    expect((await a.api.post('/payments', cashBody(a.agencyId, 10_000), idem())).status).toBe(404);
    expect((await a.api.post('/payments', cashBody(bk.booking.id, 0), idem())).status).toBe(400);
    expect((await a.api.post('/payments', { ...cashBody(bk.booking.id, 10_000), payer_name: '' }, idem())).status).toBe(400);
    expect((await a.api.post('/payments', { ...cashBody(bk.booking.id, 10_000), method: 'online' }, idem())).status).toBe(400);
    expect((await a.api.post('/payments', { ...cashBody(bk.booking.id, 10_000), received_at: new Date(Date.now() + 3 * 86400_000).toISOString() }, idem())).status).toBe(400);
    expect((await a.api.post('/payments', { ...cashBody(bk.booking.id, 10_000), bank_account_id: a.agencyId }, idem())).status).toBe(400);
    expect((await a.api.post('/payments', { ...cashBody(bk.booking.id, 10_000), instrument_no: 'X1' }, idem())).status).toBe(400);
    expect((await a.api.post('/payments', { ...cashBody(bk.booking.id, 10_000), surprise: true }, idem())).status).toBe(400);
    // Nothing above left a receipt, a number or cash behind.
    expect((await a.api.get('/payments')).body.total).toBe(0);
    expect((await pay(a.api, cashBody(bk.booking.id, 10_000))).receipt_no).toMatch(/-00001$/);
  });

  it('pays a whole file exactly, then takes nothing more', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    await openSession(a.api, a.cashDeskId);
    // The cashier names the balance instalment; what exceeds it goes to the oldest open instalment.
    const receipt = await pay(a.api, cashBody(bk.booking.id, ADULT_MINOR, { allocations: [{ booking_id: bk.booking.id, schedule_id: bk.plan[1].id, amount_minor: ADULT_MINOR }] }));
    expect(receipt.allocations.map((x: any) => [x.schedule_label, x.amount_minor])).toEqual([['Acompte', DEPOSIT], ['Solde', DEPOSIT]]);
    expect(receipt.balances[0]).toMatchObject({ paid_minor: ADULT_MINOR, balance_minor: 0 });
    const plan = await a.api.get(`/bookings/${bk.booking.id}/schedule`);
    expect(plan.body.items.map((l: any) => l.status)).toEqual(['paid', 'paid']);
    const more = await a.api.post('/payments', cashBody(bk.booking.id, 1), idem());
    expect(more.body.error).toMatchObject({ code: 'over_allocation', details: { balance_minor: 0 } });
  });

  it('splits one receipt across the bookings of a family', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const father = await bookingWithPlan(w);
    const son = await bookingWithPlan(w);
    const account = await makeBankAccount(a);
    const receipt = await pay(a.api, {
      payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 1_000_000, bank_account_id: account.id, reference: 'VIR 4471',
      allocations: [{ booking_id: father.booking.id, amount_minor: 700_000 }, { booking_id: son.booking.id, amount_minor: 300_000 }],
    });
    expect(receipt).toMatchObject({ method: 'transfer', stamp_duty_minor: 0, total_collected_minor: 1_000_000, bank_account_id: account.id, cash_session_id: null, instrument_status: null });
    expect(receipt.balances.map((b: any) => [b.booking_id, b.paid_minor, b.balance_minor]).sort()).toEqual(
      [[father.booking.id, 700_000, ADULT_MINOR - 700_000], [son.booking.id, 300_000, ADULT_MINOR - 300_000]].sort(),
    );
    const print = await a.api.get(`/payments/${receipt.id}`);
    expect(print.body.bank_account).toMatchObject({ id: account.id, bank_name: 'Banque Test', rib: '011780000012345678901234' });
    expect(print.body.allocations).toHaveLength(2);
    expect(print.body.balances).toHaveLength(2);
    expect(print.body.cash_desk).toBeNull();
    // No drawer is involved.
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM cash_movement'))).toBe(0);

    const missingAccount = await a.api.post('/payments', { payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 1000, allocations: [{ booking_id: son.booking.id, amount_minor: 1000 }] }, idem());
    expect(missingAccount.status).toBe(400);
    expect(missingAccount.body.error.details.issues[0].path).toBe('bank_account_id');
    await a.api.patch(`/bank-accounts/${account.id}`, { is_active: false });
    const inactive = await a.api.post('/payments', { payer_name: 'Hassan Tazi', method: 'card', amount_minor: 1000, bank_account_id: account.id, allocations: [{ booking_id: son.booking.id, amount_minor: 1000 }] }, idem());
    expect(inactive.status).toBe(422);
    expect(inactive.body.error.code).toBe('bank_account_inactive');
  });

  it('takes money on a cancelled booking only up to its cancellation fee', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    await cancelBooking(a, bk.booking.id, 300_000);
    await openSession(a.api, a.cashDeskId);
    const over = await a.api.post('/payments', cashBody(bk.booking.id, 300_001), idem());
    expect(over.status).toBe(422);
    expect(over.body.error).toMatchObject({ code: 'over_allocation', details: { balance_minor: 300_000 } });
    const fee = await pay(a.api, cashBody(bk.booking.id, 300_000));
    expect(fee.balances[0]).toMatchObject({ booking_status: 'cancelled', total_minor: 300_000, paid_minor: 300_000, balance_minor: 0 });
  });

  it('creates one receipt for one Idempotency-Key', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const session = await openSession(a.api, a.cashDeskId);
    const key = idem();
    const body = cashBody(bk.booking.id, 200_000);
    const first = await a.api.post('/payments', body, key);
    const again = await a.api.post('/payments', body, key);
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.receipt_no).toBe(first.body.receipt_no);
    expect((await a.api.get('/payments')).body.total).toBe(1);
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'payment_in', amount_minor: 200_500 }]);
    expect((await balanceOf(a, bk.booking.id)).paid_minor).toBe(200_000);
    // The same key with another request is refused, not replayed.
    const other = await a.api.post('/payments', cashBody(bk.booking.id, 300_000), key);
    expect(other.status).toBe(409);
    // A new key is a new receipt, numbered right after the first.
    const next = await a.api.post('/payments', body, idem());
    expect(next.body.receipt_no).toMatch(/-00002$/);
  });
});

describe('voiding a cash receipt', () => {
  it('takes the cash back out of an open session of the same desk and reopens the balance', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const session = await openSession(a.api, a.cashDeskId, 10_000);
    const receipt = await pay(a.api, cashBody(bk.booking.id, DEPOSIT));

    expect((await a.api.post(`/payments/${receipt.id}/void`, {})).status).toBe(400);
    expect((await a.api.post(`/payments/${receipt.id}/void`, { reason: ' ' })).status).toBe(400);
    const voided = await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Erreur de saisie du montant' });
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({ id: receipt.id, status: 'void', void_reason: 'Erreur de saisie du montant', voided_by: a.ownerId });
    expect(voided.body.voided_at).toBeTruthy();
    expect(voided.body.balances[0]).toMatchObject({ paid_minor: 0, balance_minor: ADULT_MINOR });
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'payment_in', amount_minor: DEPOSIT + DUTY }, { kind: 'payment_void', amount_minor: -(DEPOSIT + DUTY) }]);
    expect((await a.api.get(`/cash-sessions/${session.id}`)).body.expected_now_minor).toBe(10_000);
    expect((await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body.items.map((l: any) => l.status)).toEqual(['due', 'due']);
    // The receipt is still there, with who voided it and why; its number is never reused.
    expect((await a.api.get(`/payments/${receipt.id}`)).body).toMatchObject({ status: 'void', voided_by_name: 'Propriétaire Test' });
    expect((await a.api.get('/payments?status=void')).body.total).toBe(1);
    expect(await auditActions(a, receipt.id)).toEqual(['payment.created', 'payment.voided']);
    const account = await a.api.get(`/bookings/${bk.booking.id}/account`);
    expect(account.body.receipts[0]).toMatchObject({ status: 'void', counts_as_paid: false });
    expect(account.body.paid_minor).toBe(0);

    const twice = await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Encore une fois' });
    expect(twice.status).toBe(422);
    expect(twice.body.error.code).toBe('bad_status');
    expect((await pay(a.api, cashBody(bk.booking.id, 1000))).receipt_no).toMatch(/-00002$/);
  });

  it('is refused while no session is open on the desk, then lands in the next session of that desk', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const first = await openSession(a.api, a.cashDeskId);
    const receipt = await pay(a.api, cashBody(bk.booking.id, 100_000));
    expect((await a.api.post(`/cash-sessions/${first.id}/close`, { counted_minor: 100_250 })).status).toBe(200);

    const refused = await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Client revenu sur sa décision' });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'no_open_session', details: { cash_desk_id: a.cashDeskId } });
    expect((await a.api.get(`/payments/${receipt.id}`)).body.status).toBe('valid');

    // A session on another desk does not help: the cash went into this one.
    const otherDesk = await a.api.post('/cash-desks', { name: 'Caisse annexe' });
    const accountant = await a.userWithRole('accountant');
    await openSession(accountant.api, otherDesk.body.id, 500_000);
    expect((await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Client revenu sur sa décision' })).body.error.code).toBe('no_open_session');

    const cashier = await a.userWithRole('cashier');
    const next = await openSession(cashier.api, a.cashDeskId, 200_000);
    const voided = await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Client revenu sur sa décision' });
    expect(voided.status).toBe(200);
    expect(await movementsOf(a, next.id)).toEqual([{ kind: 'payment_void', amount_minor: -100_250 }]);
    expect(await movementsOf(a, first.id)).toEqual([{ kind: 'payment_in', amount_minor: 100_250 }]);
  });
});

describe('payment plan', () => {
  it('replaces the plan only with lines that add up, and keeps receipts on the instalments', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    await openSession(a.api, a.cashDeskId);
    await pay(a.api, cashBody(bk.booking.id, 600_000));
    const travel = bk.booking.travel_start as string;

    const short = await a.api.put(`/bookings/${bk.booking.id}/schedule`, { lines: [{ label: 'Tout', due_on: isoDay(1), amount_minor: ADULT_MINOR - 1 }] });
    expect(short.status).toBe(422);
    expect(short.body.error).toMatchObject({ code: 'schedule_total_mismatch', details: { booking_total_minor: ADULT_MINOR, lines_total_minor: ADULT_MINOR - 1 } });

    const lines = [
      { id: bk.plan[0].id, label: 'Acompte', due_on: isoDay(0), amount_minor: 500_000 },
      { label: 'Deuxième versement', due_on: isoDay(20), amount_minor: 400_000, notes: 'Promis par téléphone' },
      { label: 'Solde', due_on: isoDay(70), amount_minor: ADULT_MINOR - 900_000 },
    ];
    const late = await a.api.put(`/bookings/${bk.booking.id}/schedule`, { lines });
    expect(late.status).toBe(422);
    expect(late.body.error).toMatchObject({ code: 'due_after_departure', details: { travel_start: travel } });
    // Nothing changed.
    expect((await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body.items).toHaveLength(2);

    const ok = await a.api.put(`/bookings/${bk.booking.id}/schedule`, { lines, allow_after_departure: true });
    expect(ok.status).toBe(200);
    expect(ok.body.in_sync).toBe(true);
    expect(ok.body.items.map((l: any) => [l.seq, l.label, l.amount_minor, l.paid_minor, l.status])).toEqual([
      [1, 'Acompte', 500_000, 500_000, 'paid'],
      [2, 'Deuxième versement', 400_000, 100_000, 'partial'],
      [3, 'Solde', ADULT_MINOR - 900_000, 0, 'due'],
    ]);
    expect(ok.body.items[0].id).toBe(bk.plan[0].id);
    expect(ok.body.items[1].notes).toBe('Promis par téléphone');
    // The receipt still pays the same amount to the booking.
    expect((await balanceOf(a, bk.booking.id)).paid_minor).toBe(600_000);
    expect(await a.tenant((db) => db.scalar('SELECT sum(amount_minor)::int FROM payment_allocation WHERE booking_id = $1', [bk.booking.id]))).toBe(600_000);

    expect((await a.api.put(`/bookings/${bk.booking.id}/schedule`, { lines: [{ id: a.agencyId, label: 'X', due_on: isoDay(1), amount_minor: ADULT_MINOR }] })).status).toBe(404);
    expect((await a.api.put(`/bookings/${bk.booking.id}/schedule`, { lines: [{ label: 'X', due_on: '2027-13-45', amount_minor: ADULT_MINOR }] })).status).toBe(400);

    const reset = await a.api.post(`/bookings/${bk.booking.id}/schedule/reset`);
    expect(reset.body.items.map((l: any) => [l.label, l.amount_minor, l.paid_minor, l.status])).toEqual([['Acompte', DEPOSIT, 600_000, 'partial'], ['Solde', DEPOSIT, 0, 'due']]);
    expect(await auditActions(a, bk.booking.id)).toEqual(expect.arrayContaining(['schedule.reset', 'schedule.replaced']));
  });

  it('follows the booking when its total moves or it is cancelled, by the hook or on demand', async () => {
    const a = await makeAgency();
    const w = await world(a);
    // A confirmed booking nobody planned yet gets the default plan.
    const bk = await makeBooking(a, w.dep, [{}, {}]);
    await a.tenant(async (db) => onBookingChanged(await systemCtx(db, a.agencyId), bk.booking.id, 'confirmed'));
    let plan = (await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body;
    expect(plan.items.map((l: any) => [l.label, l.amount_minor])).toEqual([['Acompte', ADULT_MINOR], ['Solde', ADULT_MINOR]]);
    await openSession(a.api, a.cashDeskId);
    await pay(a.api, cashBody(bk.booking.id, ADULT_MINOR + 200_000));

    // One traveller leaves: the total drops, the plan is cut from its end and the money stays placed.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE traveller_id = $1`, [bk.travellers[1].id]);
      const { recomputeBookingTotal } = await import('../src/domain/booking-total');
      await recomputeBookingTotal(db, bk.booking.id);
    });
    expect((await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body).toMatchObject({ in_sync: false, booking_total_minor: ADULT_MINOR, plan_total_minor: 2 * ADULT_MINOR });
    const synced = await a.api.post(`/bookings/${bk.booking.id}/schedule/sync`);
    expect(synced.status).toBe(200);
    expect(synced.body).toMatchObject({ changed: true, in_sync: true });
    expect(synced.body.items.filter((l: any) => !l.is_cancelled).map((l: any) => [l.label, l.amount_minor, l.paid_minor, l.status])).toEqual([['Acompte', ADULT_MINOR, ADULT_MINOR, 'paid']]);
    expect(synced.body.items.filter((l: any) => l.is_cancelled).map((l: any) => [l.label, l.status])).toEqual([['Solde', 'cancelled']]);
    // Safe to repeat.
    expect((await a.api.post(`/bookings/${bk.booking.id}/schedule/sync`)).body.changed).toBe(false);
    // The customer has paid more than the file is now worth: the surplus is what can be refunded.
    expect((await a.api.get(`/bookings/${bk.booking.id}/account`)).body).toMatchObject({ balance_minor: -200_000, refundable_minor: 200_000 });

    // Cancelled with a fee: one instalment remains, the fee.
    await cancelBooking(a, bk.booking.id, 400_000);
    await a.tenant(async (db) => onBookingChanged(await systemCtx(db, a.agencyId), bk.booking.id, 'cancelled'));
    plan = (await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body;
    expect(plan.in_sync).toBe(true);
    expect(plan.items.filter((l: any) => !l.is_cancelled).map((l: any) => [l.label, l.amount_minor, l.status])).toEqual([["Frais d'annulation", 400_000, 'paid']]);
    // A payment event changes nothing in the plan.
    await a.tenant(async (db) => onBookingChanged(await systemCtx(db, a.agencyId), bk.booking.id, 'payment_changed'));
    expect((await a.api.get(`/bookings/${bk.booking.id}/schedule`)).body.items).toHaveLength(plan.items.length);
    expect(await auditActions(a, bk.booking.id)).toEqual(expect.arrayContaining(['schedule.synced']));
  });
});

describe('cash desks and sessions', () => {
  it('opens one session per desk and per user, moves the float, and closes with a count', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const cashier = await a.userWithRole('cashier');
    const other = await a.userWithRole('cashier');

    expect((await cashier.api.get('/cash-sessions/current')).body).toEqual({ session: null });
    const session = await openSession(cashier.api, a.cashDeskId, 100_000);
    expect(session).toMatchObject({ status: 'open', opened_by: cashier.userId, opening_float_minor: 100_000, expected_now_minor: 100_000, movements: [], cash_desk: { id: a.cashDeskId, name: 'Caisse principale' } });
    expect((await cashier.api.get('/cash-sessions/current')).body.session.id).toBe(session.id);

    const sameDesk = await other.api.post('/cash-sessions/open', { cash_desk_id: a.cashDeskId, opening_float_minor: 0 });
    expect(sameDesk.status).toBe(422);
    expect(sameDesk.body.error).toMatchObject({ code: 'session_already_open', details: { cash_session_id: session.id } });
    const second = await a.api.post('/cash-desks', { name: 'Caisse 2' });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ name: 'Caisse 2', branch_id: a.branchId, currency: 'MAD', is_active: true });
    const sameUser = await cashier.api.post('/cash-sessions/open', { cash_desk_id: second.body.id, opening_float_minor: 0 });
    expect(sameUser.status).toBe(422);
    expect(sameUser.body.error.code).toBe('user_session_already_open');
    expect((await cashier.api.post('/cash-sessions/open', { cash_desk_id: a.agencyId })).status).toBe(404);
    expect((await cashier.api.post('/cash-sessions/open', { cash_desk_id: second.body.id, opening_float_minor: -5 })).status).toBe(400);

    const receipt = await pay(cashier.api, cashBody(bk.booking.id, 400_000));
    expect(receipt.cash_session_id).toBe(session.id);
    const fin = await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'in', amount_minor: 20_000, note: 'Monnaie apportée' });
    expect(fin.status).toBe(200);
    expect(fin.body).toMatchObject({ movement: { kind: 'float_in', amount_minor: 20_000, note: 'Monnaie apportée' }, expected_now_minor: 521_000 });
    const tooMuch = await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'out', amount_minor: 521_001, note: 'Remise au coffre' });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatchObject({ code: 'not_enough_cash', details: { drawer_minor: 521_000 } });
    const fout = await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'out', amount_minor: 300_000, note: 'Remise au coffre' });
    expect(fout.body).toMatchObject({ movement: { kind: 'float_out', amount_minor: -300_000 }, expected_now_minor: 221_000 });
    expect((await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'out', amount_minor: 100 })).status).toBe(400);
    // Another cashier can neither read, feed nor close this session.
    expect((await other.api.get(`/cash-sessions/${session.id}`)).status).toBe(403);
    expect((await other.api.post(`/cash-sessions/${session.id}/float`, { direction: 'in', amount_minor: 100, note: 'x' })).status).toBe(403);
    expect((await other.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 221_000 })).status).toBe(403);
    expect((await other.api.get('/cash-sessions')).body.total).toBe(0);
    expect((await cashier.api.get('/cash-sessions')).body.items.map((s: any) => [s.id, s.expected_now_minor])).toEqual([[session.id, 221_000]]);

    // 5 DH are missing from the drawer.
    const silent = await cashier.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 220_500 });
    expect(silent.status).toBe(422);
    expect(silent.body.error).toMatchObject({ code: 'variance_needs_note', details: { expected_minor: 221_000, counted_minor: 220_500, variance_minor: -500 } });
    const closed = await cashier.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 220_500, notes: 'Erreur de rendu de monnaie' });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ status: 'closed', closed_by: cashier.userId, expected_minor: 221_000, counted_minor: 220_500, variance_minor: -500, notes: 'Erreur de rendu de monnaie' });
    expect(closed.body.totals_by_kind).toEqual([
      { kind: 'float_in', count: 1, amount_minor: 20_000 },
      { kind: 'float_out', count: 1, amount_minor: -300_000 },
      { kind: 'payment_in', count: 1, amount_minor: 401_000 },
    ]);
    const variance = await openWorkItems(a, 'cash_variance', session.id);
    expect(variance).toHaveLength(1);
    expect(variance[0].priority).toBe('high');
    expect(await auditActions(a, session.id)).toEqual(['cash_session.opened', 'cash_session.float_in', 'cash_session.float_out', 'cash_session.closed']);

    // A closed session takes nothing more.
    expect((await cashier.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 220_500, notes: 'bis' })).body.error.code).toBe('bad_status');
    expect((await cashier.api.post(`/cash-sessions/${session.id}/float`, { direction: 'in', amount_minor: 100, note: 'x' })).body.error.code).toBe('session_closed');
    expect((await cashier.api.get('/cash-sessions/current')).body).toEqual({ session: null });
    // The desk is free again; a supervisor sees every session and closes someone else's.
    const next = await openSession(other.api, a.cashDeskId, 220_500);
    const all = await a.api.get('/cash-sessions');
    expect(all.body.total).toBe(2);
    expect((await a.api.get('/cash-sessions?status=open')).body.items.map((s: any) => s.id)).toEqual([next.id]);
    expect((await a.api.get(`/cash-sessions?opened_by=${cashier.userId}`)).body.items.map((s: any) => s.id)).toEqual([session.id]);
    const bySupervisor = await a.api.post(`/cash-sessions/${next.id}/close`, { counted_minor: 220_500 });
    expect(bySupervisor.status).toBe(200);
    expect(bySupervisor.body).toMatchObject({ status: 'closed', closed_by: a.ownerId, variance_minor: 0, notes: null });
    expect(await openWorkItems(a, 'cash_variance', next.id)).toHaveLength(0);
  });

  it('manages desks: a supervisor creates and edits them, every branch keeps one', async () => {
    const a = await makeAgency();
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.post('/cash-desks', { name: 'Caisse pirate' })).status).toBe(403);
    expect((await cashier.api.patch(`/cash-desks/${a.cashDeskId}`, { name: 'Renommée' })).status).toBe(403);
    expect((await cashier.api.get('/cash-desks')).body.items.map((d: any) => d.name)).toEqual(['Caisse principale']);

    const last = await a.api.patch(`/cash-desks/${a.cashDeskId}`, { is_active: false });
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('last_desk_of_branch');
    const second = await a.api.post('/cash-desks', { name: 'Caisse Omra' });
    expect((await a.api.post('/cash-desks', { name: '' })).status).toBe(400);
    expect((await a.api.post('/cash-desks', { name: 'X', branch_id: a.agencyId })).status).toBe(404);

    const session = await openSession(cashier.api, a.cashDeskId);
    const busy = await a.api.patch(`/cash-desks/${a.cashDeskId}`, { is_active: false });
    expect(busy.status).toBe(422);
    expect(busy.body.error).toMatchObject({ code: 'session_open', details: { cash_session_id: session.id } });
    const listed = await a.api.get('/cash-desks');
    expect(listed.body.items.find((d: any) => d.id === a.cashDeskId).open_session).toMatchObject({ id: session.id, opened_by: cashier.userId });
    expect(listed.body.items.find((d: any) => d.id === second.body.id).open_session).toBeNull();
    await cashier.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 0 });

    const off = await a.api.patch(`/cash-desks/${a.cashDeskId}`, { is_active: false, name: 'Ancienne caisse' });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ is_active: false, name: 'Ancienne caisse' });
    const inactive = await cashier.api.post('/cash-sessions/open', { cash_desk_id: a.cashDeskId, opening_float_minor: 0 });
    expect(inactive.status).toBe(422);
    expect(inactive.body.error.code).toBe('desk_inactive');
    expect((await a.api.get('/cash-desks')).body.total).toBe(1);
    expect((await a.api.get('/cash-desks?include_inactive=true')).body.total).toBe(2);
    expect(await auditActions(a, a.cashDeskId)).toEqual(['cash_desk.updated']);
    expect(await auditActions(a, second.body.id)).toEqual(['cash_desk.created']);
  });
});

describe('bank accounts', () => {
  it('are managed with finance.write and read by those who record money', async () => {
    const a = await makeAgency();
    const cashier = await a.userWithRole('cashier');
    const agent = await a.userWithRole('sales_agent');
    const account = await makeBankAccount(a, { bank_name: 'Attijari Test', label: 'Compte courant' });
    expect(account).toMatchObject({ bank_name: 'Attijari Test', label: 'Compte courant', rib: '011780000012345678901234', currency: 'MAD', is_active: true });
    expect((await cashier.api.post('/bank-accounts', { bank_name: 'X', label: 'Y' })).status).toBe(403);
    expect((await cashier.api.patch(`/bank-accounts/${account.id}`, { label: 'Z' })).status).toBe(403);
    expect((await cashier.api.get('/bank-accounts')).body.items.map((x: any) => x.id)).toEqual([account.id]);
    expect((await agent.api.get(`/bank-accounts/${account.id}`)).status).toBe(200);
    expect((await a.api.post('/bank-accounts', { bank_name: 'X', label: 'Y', rib: '12' })).status).toBe(400);
    expect((await a.api.post('/bank-accounts', { bank_name: 'X', label: 'Y', is_active: false })).status).toBe(400);

    const eur = await a.api.post('/bank-accounts', { bank_name: 'Attijari Test', label: 'Compte en euros', currency: 'EUR', rib: '' });
    expect(eur.body).toMatchObject({ currency: 'EUR', rib: null });
    expect((await a.api.get('/bank-accounts?currency=EUR')).body.total).toBe(1);
    expect((await a.api.get('/bank-accounts?q=courant')).body.total).toBe(1);

    // Once money was recorded on an account its currency is history.
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const wrong = await a.api.post('/payments', { payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 1000, bank_account_id: eur.body.id, allocations: [{ booking_id: bk.booking.id, amount_minor: 1000 }] }, idem());
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('currency_mismatch');
    await pay(a.api, { payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 1000, bank_account_id: account.id, allocations: [{ booking_id: bk.booking.id, amount_minor: 1000 }] });
    const locked = await a.api.patch(`/bank-accounts/${account.id}`, { currency: 'EUR' });
    expect(locked.status).toBe(422);
    expect(locked.body.error.code).toBe('bank_account_in_use');
    const patched = await a.api.patch(`/bank-accounts/${account.id}`, { label: 'Compte principal', is_active: false });
    expect(patched.body).toMatchObject({ label: 'Compte principal', is_active: false, rib: '011780000012345678901234' });
    expect((await a.api.get('/bank-accounts')).body.total).toBe(1);
    expect((await a.api.get('/bank-accounts?include_inactive=true')).body.total).toBe(2);
    expect(await auditActions(a, account.id)).toEqual(['bank_account.created', 'bank_account.updated']);
  });
});

describe('money: permissions and isolation', () => {
  it('lets each role do only what it may', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const agent = await a.userWithRole('sales_agent');
    const cashier = await a.userWithRole('cashier');
    const guide = await a.userWithRole('guide');
    const account = await makeBankAccount(a);
    const transfer = { payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 50_000, bank_account_id: account.id, allocations: [{ booking_id: bk.booking.id, amount_minor: 50_000 }] };

    // A sales agent follows the money of a file but does not take any.
    expect((await agent.api.post('/payments', transfer, idem())).status).toBe(403);
    expect((await agent.api.get(`/bookings/${bk.booking.id}/account`)).status).toBe(200);
    expect((await agent.api.get('/payments')).status).toBe(200);
    expect((await agent.api.post('/cash-sessions/open', { cash_desk_id: a.cashDeskId, opening_float_minor: 0 })).status).toBe(403);
    expect((await agent.api.get('/cash-sessions')).status).toBe(403);
    // …but may agree a plan with the customer.
    expect((await agent.api.post(`/bookings/${bk.booking.id}/schedule/reset`)).status).toBe(200);
    expect((await guide.api.get(`/bookings/${bk.booking.id}/schedule`)).status).toBe(403);
    expect((await guide.api.get(`/bookings/${bk.booking.id}/account`)).status).toBe(403);
    expect((await guide.api.post(`/bookings/${bk.booking.id}/schedule/reset`)).status).toBe(403);

    // A cashier collects but cannot void.
    const receipt = await pay(cashier.api, transfer);
    const refused = await cashier.api.post(`/payments/${receipt.id}/void`, { reason: 'Je ne devrais pas pouvoir' });
    expect(refused.status).toBe(403);
    expect((await a.api.get(`/payments/${receipt.id}`)).body.status).toBe('valid');
    const manager = await a.userWithRole('branch_manager');
    expect((await manager.api.post(`/payments/${receipt.id}/void`, { reason: 'Virement non reçu' })).status).toBe(200);
    // Without the header the browser client adds, nothing is changed.
    const bare = await a.app.inject({ method: 'POST', url: '/api/payments', headers: { cookie: a.api.cookie, 'content-type': 'application/json' }, payload: JSON.stringify(transfer) });
    expect(bare.statusCode).toBe(403);
  });

  it('keeps one agency out of another agency\'s money', async () => {
    const a = await makeAgency();
    const b = await makeAgency({ tradeName: 'Autre Agence' });
    const w = await world(a);
    const bk = await bookingWithPlan(w);
    const session = await openSession(a.api, a.cashDeskId);
    const account = await makeBankAccount(a);
    const receipt = await pay(a.api, cashBody(bk.booking.id, 100_000));

    expect((await b.api.get(`/payments/${receipt.id}`)).status).toBe(404);
    expect((await b.api.post(`/payments/${receipt.id}/void`, { reason: 'Pas à moi' })).status).toBe(404);
    expect((await b.api.get(`/bookings/${bk.booking.id}/account`)).status).toBe(404);
    expect((await b.api.get(`/bookings/${bk.booking.id}/schedule`)).status).toBe(404);
    expect((await b.api.post(`/bookings/${bk.booking.id}/schedule/reset`)).status).toBe(404);
    expect((await b.api.get(`/cash-sessions/${session.id}`)).status).toBe(404);
    expect((await b.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 0 })).status).toBe(404);
    expect((await b.api.post('/cash-sessions/open', { cash_desk_id: a.cashDeskId, opening_float_minor: 0 })).status).toBe(404);
    expect((await b.api.patch(`/cash-desks/${a.cashDeskId}`, { name: 'À moi' })).status).toBe(404);
    expect((await b.api.get(`/bank-accounts/${account.id}`)).status).toBe(404);
    expect((await b.api.patch(`/bank-accounts/${account.id}`, { label: 'À moi' })).status).toBe(404);
    expect((await b.api.get('/payments')).body.total).toBe(0);
    expect((await b.api.get('/bank-accounts')).body.total).toBe(0);

    // B cannot attach its own receipt to A's booking, person, session or bank account.
    const wb = await world(b);
    const own = await bookingWithPlan({ a: b, dep: wb.dep });
    await openSession(b.api, b.cashDeskId);
    const person = await makePerson(a);
    expect((await b.api.post('/payments', cashBody(bk.booking.id, 1000), idem())).status).toBe(404);
    expect((await b.api.post('/payments', cashBody(own.booking.id, 1000, { payer_person_id: person.id }), idem())).status).toBe(404);
    expect((await b.api.post('/payments', cashBody(own.booking.id, 1000, { cash_session_id: session.id }), idem())).status).toBe(404);
    expect((await b.api.post('/payments', { payer_name: 'X', method: 'transfer', amount_minor: 1000, bank_account_id: account.id, allocations: [{ booking_id: own.booking.id, amount_minor: 1000 }] }, idem())).status).toBe(404);
    expect((await b.api.post('/payments', cashBody(own.booking.id, 1000, { allocations: [{ booking_id: own.booking.id, schedule_id: bk.plan[0].id, amount_minor: 1000 }] }), idem())).status).toBe(422);
    expect((await b.api.get('/payments')).body.total).toBe(0);
    expect((await balanceOf(a, bk.booking.id)).paid_minor).toBe(100_000);
  });
});

describe('the departure\'s money', () => {
  it('counts what a cancelled file keeps and what it owes back, beside the live files', async () => {
    const a = await makeAgency();
    const w = await world(a);
    await openSession(a.api, a.cashDeskId);
    const live = await bookingWithPlan(w, 1);
    const gone = await bookingWithPlan(w, 1);
    await pay(a.api, cashBody(live.booking.id, DEPOSIT));
    await pay(a.api, cashBody(gone.booking.id, DEPOSIT));
    const summary = async () => (await a.api.get(`/departures/${w.dep.departure.id}`)).body.summary;
    expect(await summary()).toMatchObject({ bookings_confirmed: 2, bookings_cancelled: 0, sold_minor: 2 * ADULT_MINOR, paid_minor: 2 * DEPOSIT, balance_minor: 2 * ADULT_MINOR - 2 * DEPOSIT, to_refund_minor: 0 });

    // The second customer cancels: the agency keeps 3 000 DH of the deposit and owes the rest back.
    await cancelBooking(a, gone.booking.id, 300_000);
    expect(await summary()).toMatchObject({
      pax_confirmed: 1,
      bookings_confirmed: 1,
      bookings_cancelled: 1,
      sold_minor: ADULT_MINOR + 300_000,
      paid_minor: 2 * DEPOSIT,
      balance_minor: ADULT_MINOR - DEPOSIT,
      to_refund_minor: DEPOSIT - 300_000,
    });

    // A cancelled quote that never took money is not part of the picture.
    const quote = await makeBooking(a, w.dep, [{}], { status: 'quote', confirmed_at: null });
    await cancelBooking(a, quote.booking.id, 0);
    expect((await summary()).bookings_cancelled).toBe(1);
  });
});
