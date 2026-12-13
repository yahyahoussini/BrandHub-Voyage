// Settlements of commissions: the draft statement, its payment (in cash out of a checked drawer, by bank, by offset),
// its cancellation, and what happens when a file changes after its commission was paid (complements and deductions).
import { beforeAll, describe, expect, it } from 'vitest';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture, uniq } from './helpers';
import { agencyDay, auditActions, cancelBooking, closeSession, makeFreeBooking, makeSupplier, movementsOf, openSession, payBooking, refusal } from './finance.fixtures';

const ADULT = 1_770_000;
const FIVE_PERCENT = 88_500;

let a: TestAgency;
let dep: TestDeparture;

async function partner(over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/partners', { kind: 'mandoub', name: `Hajj ${uniq('Partenaire')}`, default_rate_bp: 500, ...over });
  expect(res.status).toBe(200);
  return res.body;
}

async function recompute(bookingId: string): Promise<any> {
  const res = await a.api.post(`/bookings/${bookingId}/commissions/recompute`);
  expect(res.status).toBe(200);
  return res.body;
}

/** A file of `pax` adults brought by the partner, paid in full: its commission (5 % of the sale) is earned. */
async function earnedFile(partnerId: string, pax = 1): Promise<{ bookingId: string; travellers: any[]; entry: any }> {
  const { booking, travellers } = await makeBooking(a, dep, Array.from({ length: pax }, () => ({})), { partner_id: partnerId });
  await payBooking(a, booking.id, booking.total_minor);
  const entry = (await recompute(booking.id)).items[0];
  expect(entry).toMatchObject({ status: 'earned', amount_minor: pax * FIVE_PERCENT });
  return { bookingId: booking.id, travellers, entry };
}

/** One traveller leaves a file whose customer already paid everything: the sale shrinks, the file stays paid. */
async function dropTraveller(bookingId: string, travellerId: string, newTotalMinor: number): Promise<void> {
  await a.tenant(async (db) => {
    await db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [travellerId]);
    await db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE traveller_id = $1`, [travellerId]);
    await db.exec('UPDATE booking SET total_minor = $2 WHERE id = $1', [bookingId, newTotalMinor]);
  });
}

async function settle(body: Record<string, unknown>): Promise<any> {
  const res = await a.api.post('/commission-settlements', body);
  expect(res.status).toBe(200);
  return res.body;
}

async function pay(settlementId: string, body: Record<string, unknown>): Promise<any> {
  const res = await a.api.post(`/commission-settlements/${settlementId}/pay`, body);
  expect(res.status).toBe(200);
  return res.body;
}

beforeAll(async () => {
  a = await makeAgency();
  dep = await makeDeparture(a);
});

describe('commission settlements — a mandoub paid in cash', () => {
  let mandoub: any;
  let files: { bookingId: string; entry: any }[];
  let settlement: any;
  let session: any;

  it('gathers the earned commissions of the partner into a numbered draft; pending ones wait', async () => {
    mandoub = await partner({ name: 'Hajj Mustapha Berrada' });
    files = [await earnedFile(mandoub.id), await earnedFile(mandoub.id)];
    const unpaid = await makeBooking(a, dep, [{}], { partner_id: mandoub.id });
    expect((await recompute(unpaid.booking.id)).items[0].status).toBe('pending');

    settlement = await settle({ partner_id: mandoub.id, period_to: agencyDay(0), notes: 'Relevé de printemps' });
    expect(settlement.number).toMatch(/^CM-\d{4}-\d{5}$/);
    expect(settlement).toMatchObject({
      status: 'draft', direction: 'payable', partner_id: mandoub.id, earner_kind: 'partner', earner_name: 'Hajj Mustapha Berrada', partner_kind: 'mandoub',
      period_from: null, period_to: agencyDay(0), total_minor: 2 * FIVE_PERCENT, earned_minor: 2 * FIVE_PERCENT, deductions_minor: 0, entries_count: 2,
      currency: 'MAD', created_by: a.ownerId, notes: 'Relevé de printemps', method: null, paid_on: null,
    });
    expect(settlement.entries.map((e: any) => e.id).sort()).toEqual(files.map((f) => f.entry.id).sort());
    expect(settlement.entries.every((e: any) => e.status === 'earned' && e.settlement_id === settlement.id && e.settlement_status === 'draft')).toBe(true);

    // Nothing else is waiting: a second statement has nothing to gather, and recomputing a file leaves the draft alone.
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: mandoub.id }))).toEqual([422, 'nothing_to_settle']);
    expect((await recompute(files[0]!.bookingId)).changed).toBe(0);
  });

  it('is paid in cash only out of an open drawer that holds the money', async () => {
    const payUrl = `/commission-settlements/${settlement.id}/pay`;
    expect(refusal(await a.api.post(payUrl, { method: 'cash' }))).toEqual([422, 'no_open_session']);
    const thin = await openSession(a, a.ownerId, 100_000);
    const refused = await a.api.post(payUrl, { method: 'cash' });
    expect(refusal(refused)).toEqual([422, 'not_enough_cash']);
    expect(refused.body.error.details).toMatchObject({ drawer_minor: 100_000, requested_minor: 177_000 });
    await closeSession(a, thin.id);
    expect(refusal(await a.api.post(payUrl, { method: 'cash', cash_session_id: thin.id }))).toEqual([422, 'session_closed']);

    session = await openSession(a, a.ownerId, 500_000);
    expect(refusal(await a.api.post(payUrl, { method: 'cash', paid_on: agencyDay(1) }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(payUrl, { method: 'transfer', cash_session_id: session.id }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(payUrl, { method: 'bitcoin' }))).toEqual([400, 'validation']);

    const paid = await pay(settlement.id, { method: 'cash', reference: 'Reçu signé n° 12' });
    expect(paid).toMatchObject({
      status: 'paid', method: 'cash', paid_on: agencyDay(0), reference: 'Reçu signé n° 12', paid_by: a.ownerId, cash_session_id: session.id,
      total_minor: 177_000, entries_count: 2, paid_by_name: 'Propriétaire Test',
    });
    expect(paid.entries.every((e: any) => e.status === 'settled')).toBe(true);

    // Exactly what a cash expense of the money module leaves behind: the expense row and the cash leaving the drawer.
    const label = `Commission ${settlement.number} — Hajj Mustapha Berrada`;
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'expense_out', amount_minor: -177_000, note: label, expense_id: paid.expense_id }]);
    const expense = await a.tenant((db) => db.get('expense', paid.expense_id));
    expect(expense).toMatchObject({ category: 'commission', label, amount_minor: 177_000, currency: 'MAD', method: 'cash', cash_session_id: session.id, paid_on: agencyDay(0), user_id: a.ownerId, voided_at: null });
    const listed = await a.api.get('/expenses?category=commission');
    expect(listed.body.items.map((e: any) => e.id)).toContain(paid.expense_id);

    expect(refusal(await a.api.post(payUrl, { method: 'cash' }))).toEqual([422, 'bad_status']);
    expect(await auditActions(a, settlement.id)).toEqual(['commission_settlement.created', 'commission_settlement.paid']);
    expect(await auditActions(a, paid.expense_id)).toEqual(['expense.created']);
    // A settled commission is never touched again by a recompute.
    expect((await recompute(files[0]!.bookingId)).changed).toBe(0);
  });

  it('shows on the partner’s statement: files, sales, commissions by state and what customers still owe', async () => {
    const res = await a.api.get(`/partners/${mandoub.id}/statement`);
    expect(res.status).toBe(200);
    expect(res.body.files).toHaveLength(3);
    expect(res.body.totals).toEqual([
      {
        currency: 'MAD', files: 3, sales_minor: 3 * ADULT, commission_pending_minor: FIVE_PERCENT, commission_earned_minor: 0, commission_settled_minor: 2 * FIVE_PERCENT,
        to_deduct_minor: 0, deducted_minor: 0, commission_due_minor: 0, customers_balance_minor: ADULT,
      },
    ]);
    expect(res.body.files.find((f: any) => f.booking_id === files[0]!.bookingId)).toMatchObject({ status: 'confirmed', total_minor: ADULT, balance_minor: 0, commission_settled_minor: FIVE_PERCENT, pax: 1 });
    expect(res.body.settlements.map((s: any) => s.number)).toEqual([settlement.number]);
    expect((await a.api.get(`/partners/${mandoub.id}/statement?to=${agencyDay(-1)}`)).body.files).toEqual([]);
    expect(refusal(await a.api.get(`/partners/${mandoub.id}/statement?from=2026-03-02&to=2026-03-01`))).toEqual([400, 'validation']);
  });

  it('lists and reads statements', async () => {
    const list = await a.api.get(`/commission-settlements?partner_id=${mandoub.id}&status=paid&from=${agencyDay(0)}&to=${agencyDay(0)}`);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: settlement.id, earner_name: 'Hajj Mustapha Berrada', total_minor: 177_000, cash_desk_name: expect.any(String) });
    expect((await a.api.get(`/commission-settlements?q=${settlement.number}`)).body.total).toBe(1);
    expect((await a.api.get('/commission-settlements?q=berrada&status=draft')).body.total).toBe(0);
    expect((await a.api.get('/commission-settlements?direction=receivable')).body.total).toBe(0);
    const one = await a.api.get(`/commission-settlements/${settlement.id}`);
    expect(one.body.entries).toHaveLength(2);
    expect(one.body.entries[0]).toMatchObject({ booking_ref: expect.any(String), customer_name: expect.any(String), basis: 'percent_of_sale', rate_bp: 500, amount_minor: FIVE_PERCENT });
  });

  it('voiding gives the commissions back and returns the cash to the drawer it left', async () => {
    const voidUrl = `/commission-settlements/${settlement.id}/void`;
    expect(refusal(await a.api.post(voidUrl, {}))).toEqual([400, 'validation']);
    await closeSession(a, session.id);
    expect(refusal(await a.api.post(voidUrl, { reason: 'Payé au mauvais partenaire' }))).toEqual([422, 'no_open_session']);

    const reopened = await openSession(a, a.ownerId, 0);
    const voided = await a.api.post(voidUrl, { reason: 'Payé au mauvais partenaire' });
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({ status: 'void', void_reason: 'Payé au mauvais partenaire', voided_by: a.ownerId, entries: [], entries_count: 0 });
    expect(voided.body.voided_at).toBeTruthy();
    expect(await movementsOf(a, reopened.id)).toEqual([
      { kind: 'adjustment', amount_minor: 177_000, note: `Annulation du relevé ${settlement.number} — Hajj Mustapha Berrada`, expense_id: voided.body.expense_id },
    ]);
    const expense = await a.tenant((db) => db.get('expense', voided.body.expense_id));
    expect(expense.voided_at).toBeTruthy();
    expect(expense.void_reason).toBe('Payé au mauvais partenaire');

    const back = (await a.api.get(`/bookings/${files[0]!.bookingId}/commissions`)).body.items;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ id: files[0]!.entry.id, status: 'earned', settlement_id: null, amount_minor: FIVE_PERCENT });
    expect(refusal(await a.api.post(voidUrl, { reason: 'Encore une fois' }))).toEqual([422, 'bad_status']);
    expect(await auditActions(a, settlement.id)).toEqual(['commission_settlement.created', 'commission_settlement.paid', 'commission_settlement.voided']);
    expect(await auditActions(a, voided.body.expense_id)).toEqual(['expense.created', 'expense.voided']);

    // The commissions are due again: a new statement takes them, with the next number.
    const next = await settle({ partner_id: mandoub.id });
    expect(next.total_minor).toBe(177_000);
    expect(next.number > settlement.number).toBe(true);
    const cancelledDraft = await a.api.post(`/commission-settlements/${next.id}/void`, { reason: 'Brouillon inutile' });
    expect(cancelledDraft.body).toMatchObject({ status: 'void', entries: [] });
    expect(await movementsOf(a, reopened.id)).toHaveLength(1);
    await closeSession(a, reopened.id);
  });

  it('cash already returned by voiding the expense itself does not come back twice', async () => {
    const who = await partner();
    await earnedFile(who.id);
    const drawer = await openSession(a, a.ownerId, 200_000);
    const paid = await pay((await settle({ partner_id: who.id })).id, { method: 'cash' });
    const viaMoney = await a.api.post(`/expenses/${paid.expense_id}/void`, { reason: 'Erreur de caisse' });
    expect(viaMoney.status).toBe(200);
    const before = await movementsOf(a, drawer.id);
    expect(before.reduce((sum, m) => sum + m.amount_minor, 0)).toBe(0);

    const voided = await a.api.post(`/commission-settlements/${paid.id}/void`, { reason: 'Dépense déjà annulée' });
    expect(voided.body.status).toBe('void');
    expect(await movementsOf(a, drawer.id)).toEqual(before);
    await closeSession(a, drawer.id);
  });
});

describe('commission settlements — a file changes after its commission was paid', () => {
  it('less is due: the paid entry stays, the difference becomes a deduction taken off the next statement', async () => {
    const who = await partner({ name: 'Hajja Naima Kettani' });
    const file = await earnedFile(who.id, 2);
    const first = await pay((await settle({ partner_id: who.id })).id, { method: 'transfer', reference: 'VIR-2291' });
    expect(first).toMatchObject({ status: 'paid', total_minor: 177_000, method: 'transfer', cash_session_id: null, expense_id: null });

    // One of the two travellers cancels after the mandoub was paid for both.
    await dropTraveller(file.bookingId, file.travellers[1].id, ADULT);
    const after = await recompute(file.bookingId);
    expect(after.changed).toBe(1);
    expect(after.items).toHaveLength(2);
    expect(after.items.find((e: any) => !e.is_deduction)).toMatchObject({ id: file.entry.id, status: 'settled', amount_minor: 177_000, settlement_id: first.id });
    const deduction = after.items.find((e: any) => e.is_deduction);
    expect(deduction).toMatchObject({ status: 'cancelled', is_deduction: true, amount_minor: FIVE_PERCENT, basis: 'correction', basis_minor: 177_000, settlement_id: null, partner_id: who.id, direction: 'payable' });
    expect(deduction.notes).toContain('à déduire du prochain relevé');
    expect(after.totals.payable).toEqual({ pending_minor: 0, earned_minor: 0, settled_minor: 177_000, to_deduct_minor: FIVE_PERCENT, deducted_minor: 0, net_minor: FIVE_PERCENT });
    expect((await recompute(file.bookingId)).changed).toBe(0);
    expect(await auditActions(a, deduction.id)).toEqual(['commission_deduction.created']);

    // With nothing earned, what is owed back cannot be settled by itself.
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: who.id }))).toEqual([422, 'negative_total']);
    expect((await a.api.get(`/commission-entries?partner_id=${who.id}&deductions=true`)).body.total).toBe(1);
    expect((await a.api.get(`/commission-entries?partner_id=${who.id}&status=cancelled`)).body.total).toBe(0);

    // The whole file is then cancelled: everything paid on it is owed back.
    await cancelBooking(a, file.bookingId, 300_000);
    const gone = await recompute(file.bookingId);
    expect(gone.items.find((e: any) => e.is_deduction)).toMatchObject({ id: deduction.id, amount_minor: 177_000 });
    expect(gone.totals.payable.net_minor).toBe(0);
    expect(await auditActions(a, deduction.id)).toEqual(['commission_deduction.created', 'commission_deduction.updated']);

    // Three new files are earned (265 500): the next statement pays them less the 177 000 already paid for nothing.
    await earnedFile(who.id, 3);
    const second = await settle({ partner_id: who.id });
    expect(second).toMatchObject({ earned_minor: 265_500, deductions_minor: 177_000, total_minor: 88_500, entries_count: 2 });
    expect(second.entries.map((e: any) => e.is_deduction)).toEqual([false, true]);
    const paid = await pay(second.id, { method: 'cheque', reference: 'CHQ 778120' });
    expect(paid).toMatchObject({ status: 'paid', total_minor: 88_500 });
    expect(paid.entries.find((e: any) => e.is_deduction)).toMatchObject({ id: deduction.id, status: 'cancelled', settlement_id: second.id, settlement_status: 'paid' });

    // Taken back for good: the cancelled file is square and stays so.
    const square = await recompute(file.bookingId);
    expect(square.changed).toBe(0);
    expect(square.totals.payable).toMatchObject({ settled_minor: 177_000, to_deduct_minor: 0, deducted_minor: 177_000, net_minor: 0 });
    const statement = (await a.api.get(`/partners/${who.id}/statement`)).body;
    expect(statement.totals[0]).toMatchObject({ files: 1, commission_settled_minor: 442_500, deducted_minor: 177_000, to_deduct_minor: 0, commission_due_minor: 0 });
  });

  it('more is due: the paid entry stays and a second entry carries the complement', async () => {
    const who = await partner();
    const file = await earnedFile(who.id);
    const first = await pay((await settle({ partner_id: who.id })).id, { method: 'transfer' });

    // An extra of 2 000 is sold on the file afterwards; the customer has not paid it yet.
    await a.tenant(async (db) => {
      await db.insert('booking_line', { booking_id: file.bookingId, kind: 'extra', label: 'Excursion Taïf', quantity: 1, unit_price_minor: 200_000, total_minor: 200_000, status: 'confirmed' });
      await db.exec('UPDATE booking SET total_minor = total_minor + 200000 WHERE id = $1', [file.bookingId]);
    });
    const more = await recompute(file.bookingId);
    expect(more.items).toHaveLength(2);
    expect(more.items.find((e: any) => e.id === file.entry.id)).toMatchObject({ status: 'settled', amount_minor: FIVE_PERCENT, settlement_id: first.id });
    const complement = more.items.find((e: any) => e.id !== file.entry.id);
    expect(complement).toMatchObject({ status: 'pending', amount_minor: 10_000, basis_minor: ADULT + 200_000, is_deduction: false });
    expect(complement.notes).toContain('Complément');
    expect(more.totals.payable.net_minor).toBe(FIVE_PERCENT + 10_000);

    await payBooking(a, file.bookingId, 200_000);
    expect((await recompute(file.bookingId)).items.find((e: any) => e.id === complement.id).status).toBe('earned');
    const second = await settle({ partner_id: who.id });
    expect(second).toMatchObject({ total_minor: 10_000, entries_count: 1 });

    // The extra is cancelled while the complement sits on a draft: it leaves the draft, whose total follows.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE booking_id = $1 AND kind = 'extra'`, [file.bookingId]);
      await db.exec('UPDATE booking SET total_minor = total_minor - 200000 WHERE id = $1', [file.bookingId]);
    });
    const less = await recompute(file.bookingId);
    expect(less.items.find((e: any) => e.id === complement.id)).toMatchObject({ status: 'cancelled', settlement_id: null });
    expect(less.items.filter((e: any) => e.is_deduction)).toEqual([]);
    const emptied = (await a.api.get(`/commission-settlements/${second.id}`)).body;
    expect(emptied).toMatchObject({ status: 'draft', total_minor: 0, entries_count: 0 });
    expect(refusal(await a.api.post(`/commission-settlements/${second.id}/pay`, { method: 'transfer' }))).toEqual([422, 'nothing_to_settle']);
  });

  it('a bounced cheque takes an earned commission off its draft; a statement worth nothing is settled by offset only', async () => {
    const who = await partner();
    const { booking } = await makeBooking(a, dep, [{}], { partner_id: who.id });
    const cheque = await payBooking(a, booking.id, ADULT, { method: 'cheque', instrument_no: '9920017', instrument_bank: 'Attijariwafa', instrument_status: 'in_hand' });
    const entry = (await recompute(booking.id)).items[0];
    expect(entry.status).toBe('earned');
    const draft = await settle({ partner_id: who.id });
    await a.tenant((db) => db.exec(`UPDATE payment SET instrument_status = 'bounced' WHERE id = $1`, [cheque.id]));
    expect((await recompute(booking.id)).items[0]).toMatchObject({ id: entry.id, status: 'pending', settlement_id: null });
    expect((await a.api.get(`/commission-settlements/${draft.id}`)).body).toMatchObject({ total_minor: 0, entries_count: 0 });

    // Another partner: one file paid and settled, then cancelled (a deduction of 88 500), and a new file earning 88 500.
    const other = await partner();
    const settled = await earnedFile(other.id);
    await pay((await settle({ partner_id: other.id })).id, { method: 'transfer' });
    await cancelBooking(a, settled.bookingId, 0);
    await recompute(settled.bookingId);
    await earnedFile(other.id);
    const even = await settle({ partner_id: other.id });
    expect(even).toMatchObject({ earned_minor: FIVE_PERCENT, deductions_minor: FIVE_PERCENT, total_minor: 0 });
    expect(refusal(await a.api.post(`/commission-settlements/${even.id}/pay`, { method: 'transfer' }))).toEqual([422, 'zero_total']);
    expect(await pay(even.id, { method: 'offset' })).toMatchObject({ status: 'paid', method: 'offset', total_minor: 0 });
  });

  it('voiding a statement makes its commissions due and its deductions owed again; a commission and its own deduction then fold into one amount', async () => {
    const who = await partner();
    const file = await earnedFile(who.id, 2);
    const original = await pay((await settle({ partner_id: who.id })).id, { method: 'transfer' });
    await dropTraveller(file.bookingId, file.travellers[1].id, ADULT);
    await recompute(file.bookingId);
    const other = await earnedFile(who.id, 2);
    const second = await pay((await settle({ partner_id: who.id })).id, { method: 'transfer' });
    expect(second).toMatchObject({ earned_minor: 177_000, deductions_minor: FIVE_PERCENT, total_minor: FIVE_PERCENT });

    // The second statement is voided: its deduction is owed again, its commission due again.
    const voided = await a.api.post(`/commission-settlements/${second.id}/void`, { reason: 'Virement rejeté par la banque' });
    expect(voided.body.status).toBe('void');
    const first = (await a.api.get(`/bookings/${file.bookingId}/commissions`)).body;
    expect(first.totals.payable).toMatchObject({ settled_minor: 177_000, to_deduct_minor: FIVE_PERCENT, deducted_minor: 0, net_minor: FIVE_PERCENT });
    const again = (await a.api.get(`/bookings/${other.bookingId}/commissions`)).body;
    expect(again.items).toHaveLength(1);
    expect(again.items[0]).toMatchObject({ status: 'earned', amount_minor: 177_000, settlement_id: null });

    // The first statement is voided too: nothing is paid on the first file any more, so it simply earns what is due now.
    await a.api.post(`/commission-settlements/${original.id}/void`, { reason: 'Virement jamais parti' });
    const folded = (await a.api.get(`/bookings/${file.bookingId}/commissions`)).body;
    expect(folded.items).toHaveLength(1);
    expect(folded.items[0]).toMatchObject({ id: file.entry.id, status: 'earned', amount_minor: FIVE_PERCENT, is_deduction: false, settlement_id: null });
    expect(folded.totals.payable).toEqual({ pending_minor: 0, earned_minor: FIVE_PERCENT, settled_minor: 0, to_deduct_minor: 0, deducted_minor: 0, net_minor: FIVE_PERCENT });
    expect((await recompute(file.bookingId)).changed).toBe(0);
  });
});

describe('commission settlements — choosing entries, receivable side, permissions, isolation', () => {
  it('settles the chosen entries only, and refuses entries that cannot go on the statement', async () => {
    const who = await partner();
    const stranger = await partner();
    const one = await earnedFile(who.id);
    const two = await earnedFile(who.id);
    const theirs = await earnedFile(stranger.id);
    const waiting = await makeBooking(a, dep, [{}], { partner_id: who.id });
    const pending = (await recompute(waiting.booking.id)).items[0];

    const refused = await a.api.post('/commission-settlements', { partner_id: who.id, entry_ids: [one.entry.id, theirs.entry.id] });
    expect(refusal(refused)).toEqual([422, 'entry_not_settleable']);
    expect(refused.body.error.details).toMatchObject({ entry_id: theirs.entry.id, reason: 'other_earner' });
    const notYet = await a.api.post('/commission-settlements', { partner_id: who.id, entry_ids: [pending.id] });
    expect(notYet.body.error.details).toMatchObject({ reason: 'not_earned', status: 'pending' });
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: who.id, entry_ids: ['00000000-0000-4000-8000-00000000000a'] }))).toEqual([422, 'entry_not_settleable']);

    const chosen = await settle({ partner_id: who.id, entry_ids: [two.entry.id] });
    expect(chosen).toMatchObject({ total_minor: FIVE_PERCENT, entries_count: 1 });
    expect(chosen.entries[0].id).toBe(two.entry.id);
    const taken = await a.api.post('/commission-settlements', { partner_id: who.id, entry_ids: [two.entry.id] });
    expect(taken.body.error.details).toMatchObject({ reason: 'already_in_a_settlement' });

    // The period looks at the day a commission was earned.
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: who.id, period_to: agencyDay(-1) }))).toEqual([422, 'nothing_to_settle']);
    expect((await settle({ partner_id: who.id, period_from: agencyDay(0), period_to: agencyDay(0) })).entries.map((e: any) => e.id)).toEqual([one.entry.id]);
  });

  it('refuses statements that name nobody, several earners or the wrong side', async () => {
    const who = await partner();
    const supplier = await makeSupplier(a);
    expect(refusal(await a.api.post('/commission-settlements', {}))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: who.id, user_id: a.ownerId }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: who.id, period_from: '2026-04-02', period_to: '2026-04-01' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/commission-settlements', { supplier_id: supplier.id }))).toEqual([422, 'earner_mismatch']);
    expect(refusal(await a.api.post('/commission-settlements', { direction: 'receivable', partner_id: who.id }))).toEqual([422, 'earner_mismatch']);
    expect(refusal(await a.api.post('/commission-settlements', { partner_id: '00000000-0000-4000-8000-00000000000b' }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post('/commission-settlements', { user_id: a.ownerId }))).toEqual([422, 'nothing_to_settle']);
  });

  it('a supplier’s commission is collected by bank, never through a drawer; a seller’s bonus is settled like a partner’s', async () => {
    const airline = await makeSupplier(a, { kind: 'airline', name: 'Atlas Test Airlines' });
    const seller = await a.userWithRole('sales_agent');
    await a.api.post('/commission-rules', { name: 'Compagnie 7 %', direction: 'receivable', supplier_id: airline.id, basis: 'percent_of_sale', rate_bp: 700 });
    await a.api.post('/commission-rules', { name: 'Prime vendeur', user_id: seller.userId, basis: 'fixed_per_booking', fixed_minor: 15_000 });
    const booking = await makeFreeBooking(a, [{ kind: 'flight', total_minor: 500_000, cost_minor: 450_000, supplier_id: airline.id }], { sales_user_id: seller.userId });
    await payBooking(a, booking.id, 500_000);
    expect((await recompute(booking.id)).items.map((e: any) => [e.direction, e.status, e.amount_minor]).sort()).toEqual([['payable', 'earned', 15_000], ['receivable', 'earned', 35_000]]);

    const receivable = await settle({ direction: 'receivable', supplier_id: airline.id });
    expect(receivable).toMatchObject({ direction: 'receivable', earner_kind: 'supplier', earner_name: 'Atlas Test Airlines', total_minor: 35_000 });
    const drawer = await openSession(a, a.ownerId, 100_000);
    expect(refusal(await a.api.post(`/commission-settlements/${receivable.id}/pay`, { method: 'cash' }))).toEqual([422, 'cash_not_supported']);
    expect(await pay(receivable.id, { method: 'transfer', reference: 'BSP mars' })).toMatchObject({ status: 'paid', method: 'transfer', reference: 'BSP mars', expense_id: null });

    const bonus = await settle({ user_id: seller.userId });
    expect(bonus).toMatchObject({ earner_kind: 'user', earner_name: 'Test sales_agent', total_minor: 15_000 });
    expect(await pay(bonus.id, { method: 'cash' })).toMatchObject({ status: 'paid', cash_session_id: drawer.id });
    expect((await movementsOf(a, drawer.id)).map((m) => [m.kind, m.amount_minor])).toEqual([['expense_out', -15_000]]);
    await closeSession(a, drawer.id);
  });

  it('permissions: reading needs a commissions right; drawing up, paying and voiding need commissions.manage', async () => {
    const who = await partner();
    await earnedFile(who.id);
    const seller = await a.userWithRole('sales_agent');
    const viewer = await a.userWithRole('viewer');
    const accountant = await a.userWithRole('accountant');
    expect(refusal(await seller.api.get('/commission-settlements'))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.post('/commission-settlements', { partner_id: who.id }))).toEqual([403, 'forbidden']);
    expect(refusal(await viewer.api.post('/commission-settlements', { partner_id: who.id }))).toEqual([403, 'forbidden']);

    const made = await accountant.api.post('/commission-settlements', { partner_id: who.id });
    expect(made.status).toBe(200);
    expect(made.body.created_by).toBe(accountant.userId);
    expect((await viewer.api.get(`/commission-settlements/${made.body.id}`)).status).toBe(200);
    expect((await viewer.api.get('/commission-settlements')).status).toBe(200);
    expect(refusal(await viewer.api.post(`/commission-settlements/${made.body.id}/pay`, { method: 'transfer' }))).toEqual([403, 'forbidden']);
    expect(refusal(await viewer.api.post(`/commission-settlements/${made.body.id}/void`, { reason: 'Non autorisé' }))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.get(`/commission-settlements/${made.body.id}`))).toEqual([403, 'forbidden']);

    // The accountant pays from a drawer of their own: nobody pays out of a session they did not open without supervising cash.
    const ownersDrawer = await openSession(a, a.ownerId, 300_000);
    expect(refusal(await accountant.api.post(`/commission-settlements/${made.body.id}/pay`, { method: 'cash' }))).toEqual([422, 'no_open_session']);
    const paid = await accountant.api.post(`/commission-settlements/${made.body.id}/pay`, { method: 'cash', cash_session_id: ownersDrawer.id });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: 'paid', paid_by: accountant.userId, cash_session_id: ownersDrawer.id });
    await closeSession(a, ownersDrawer.id);
  });

  it('another agency reaches none of it', async () => {
    const who = await partner();
    const file = await earnedFile(who.id);
    const draft = await settle({ partner_id: who.id });
    const other = await makeAgency();
    expect(refusal(await other.api.get(`/commission-settlements/${draft.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post(`/commission-settlements/${draft.id}/pay`, { method: 'transfer' }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post(`/commission-settlements/${draft.id}/void`, { reason: 'Pas chez nous' }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post('/commission-settlements', { partner_id: who.id }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.get(`/partners/${who.id}/statement`))).toEqual([404, 'not_found']);
    expect((await other.api.get('/commission-settlements')).body.total).toBe(0);
    expect((await a.api.get(`/commission-settlements/${draft.id}`)).body.entries[0].id).toBe(file.entry.id);
  });
});
