// Supplier invoices and payments: status follows payments, a wrong payment is reversed, cash comes out of a drawer,
// and the supplier's statement and the payables by age add up.
import { beforeAll, describe, expect, it } from 'vitest';
import { agencyDay, auditActions, closeSession, makeBankAccount, makeSupplier, movementsOf, openSession, refusal } from './finance.fixtures';
import { makeAgency, makeDeparture, type TestAgency } from './helpers';

const GHOST = '00000000-0000-4000-8000-000000000000';

describe('finance: supplier invoices', () => {
  let a: TestAgency;

  beforeAll(async () => {
    a = await makeAgency();
    await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.6, valid_on: agencyDay(-40) });
  });

  it('creates an invoice in the supplier currency at the rate of its day', async () => {
    const supplier = await makeSupplier(a, { name: 'Dar Al Iman', default_currency: 'SAR' });
    const dep = await makeDeparture(a);
    const res = await a.api.post('/supplier-invoices', {
      supplier_id: supplier.id, departure_id: dep.departure.id, number: 'INV-771', label: 'Hébergement Makkah', issued_on: agencyDay(-10), due_on: agencyDay(20), amount_minor: 10_000_000,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      supplier_id: supplier.id, supplier_name: 'Dar Al Iman', departure_code: dep.departure.code, number: 'INV-771', currency: 'SAR', fx_rate: 2.6,
      amount_minor: 10_000_000, amount_mad_minor: 26_000_000, status: 'open', paid_minor: 0, remaining_minor: 10_000_000, created_by: a.ownerId,
    });
    expect(await auditActions(a, res.body.id)).toEqual(['supplier_invoice.created']);

    const one = await a.api.get(`/supplier-invoices/${res.body.id}`);
    expect(one.body).toMatchObject({ id: res.body.id, payments: [] });
  });

  it('refuses a second live invoice with the same number, a due date before the invoice, and unknown records', async () => {
    const supplier = await makeSupplier(a);
    const body = { supplier_id: supplier.id, number: 'F-2026-12', amount_minor: 500_000 };
    expect((await a.api.post('/supplier-invoices', body)).status).toBe(200);
    expect(refusal(await a.api.post('/supplier-invoices', body))).toEqual([422, 'duplicate_invoice_number']);
    // Another supplier may use the same number.
    expect((await a.api.post('/supplier-invoices', { ...body, supplier_id: (await makeSupplier(a)).id })).status).toBe(200);

    expect(refusal(await a.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 1, issued_on: agencyDay(), due_on: agencyDay(-1) }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 0 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/supplier-invoices', { supplier_id: GHOST, amount_minor: 1 }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post('/supplier-invoices', { supplier_id: supplier.id, departure_id: GHOST, amount_minor: 1 }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 1, currency: 'USD' }))).toEqual([422, 'no_fx_rate']);
  });

  it('changes an invoice only while it is open, and voids it only when nothing is paid', async () => {
    const supplier = await makeSupplier(a);
    const inv = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, number: 'A1', amount_minor: 800_000, due_on: agencyDay(15) })).body;

    const patched = await a.api.patch(`/supplier-invoices/${inv.id}`, { amount_minor: 900_000, currency: 'SAR', fx_rate: 2.5, notes: 'Corrigée' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ amount_minor: 900_000, currency: 'SAR', fx_rate: 2.5, amount_mad_minor: 2_250_000, notes: 'Corrigée', due_on: agencyDay(15) });

    const pay = await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 100_000, fx_rate: 2.5 });
    expect(pay.status).toBe(200);
    expect(refusal(await a.api.patch(`/supplier-invoices/${inv.id}`, { amount_minor: 1_000_000 }))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.post(`/supplier-invoices/${inv.id}/void`, { reason: 'Doublon' }))).toEqual([422, 'has_payments']);

    expect((await a.api.post(`/supplier-payments/${pay.body.id}/reverse`, { reason: 'Mauvaise facture' })).status).toBe(200);
    const voided = await a.api.post(`/supplier-invoices/${inv.id}/void`, { reason: 'Doublon' });
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({ status: 'void', void_reason: 'Doublon', voided_by: a.ownerId, remaining_minor: 0 });
    expect(voided.body.voided_at).toBeTruthy();
    expect(refusal(await a.api.post(`/supplier-invoices/${inv.id}/void`, { reason: 'Encore' }))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.patch(`/supplier-invoices/${inv.id}`, { label: 'X' }))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 1 }))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.post(`/supplier-invoices/${inv.id}/void`, {}))).toEqual([400, 'validation']);
    // The number of a void invoice is free again.
    expect((await a.api.post('/supplier-invoices', { supplier_id: supplier.id, number: 'A1', amount_minor: 800_000 })).status).toBe(200);
    expect(await auditActions(a, inv.id)).toEqual(['supplier_invoice.created', 'supplier_invoice.updated', 'supplier_invoice.voided']);
  });

  it('filters the list by supplier, status, due date and departure', async () => {
    const b = await makeAgency();
    const s1 = await makeSupplier(b, { name: 'Atlas Bus' });
    const s2 = await makeSupplier(b, { name: 'Zamzam Catering' });
    const dep = await makeDeparture(b);
    const mk = async (body: Record<string, unknown>) => (await b.api.post('/supplier-invoices', body)).body;
    const i1 = await mk({ supplier_id: s1.id, number: 'B-1', amount_minor: 100_000, issued_on: agencyDay(-30), due_on: agencyDay(-5), departure_id: dep.departure.id });
    const i2 = await mk({ supplier_id: s1.id, number: 'B-2', amount_minor: 200_000, issued_on: agencyDay(-20), due_on: agencyDay(10) });
    const i3 = await mk({ supplier_id: s2.id, number: 'Z-1', amount_minor: 300_000, issued_on: agencyDay(-10), due_on: agencyDay(-1) });
    await b.api.post('/supplier-payments', { supplier_id: s1.id, supplier_invoice_id: i2.id, amount_minor: 50_000 });
    await b.api.post('/supplier-payments', { supplier_id: s2.id, supplier_invoice_id: i3.id, amount_minor: 300_000 });

    const ids = async (query: string) => (await b.api.get(`/supplier-invoices?${query}`)).body.items.map((i: any) => i.id);
    expect(await ids('')).toEqual([i3.id, i2.id, i1.id]);
    expect(await ids(`supplier_id=${s1.id}`)).toEqual([i2.id, i1.id]);
    expect(await ids('status=partial')).toEqual([i2.id]);
    expect(await ids('status=paid')).toEqual([i3.id]);
    expect(await ids('status=unpaid')).toEqual([i2.id, i1.id]);
    expect(await ids(`due_before=${agencyDay()}`)).toEqual([i3.id, i1.id]);
    expect(await ids(`status=unpaid&due_before=${agencyDay()}`)).toEqual([i1.id]);
    expect(await ids(`departure_id=${dep.departure.id}`)).toEqual([i1.id]);
    expect(await ids('q=zamzam')).toEqual([i3.id]);
    expect(await ids('q=b-2')).toEqual([i2.id]);
    const page = await b.api.get('/supplier-invoices?limit=1&offset=1');
    expect(page.body.total).toBe(3);
    expect(page.body.items.map((i: any) => i.id)).toEqual([i2.id]);
  });
});

describe('finance: supplier payments', () => {
  let a: TestAgency;

  beforeAll(async () => {
    a = await makeAgency();
    await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.6, valid_on: agencyDay(-60) });
  });

  it('pays a SAR invoice in two transfers, each with its rate and exchange file reference', async () => {
    const supplier = await makeSupplier(a, { name: 'Makkah Towers', kind: 'hotel', default_currency: 'SAR' });
    const bank = await makeBankAccount(a);
    const inv = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, number: 'MT-2027-014', issued_on: agencyDay(-20), due_on: agencyDay(10), amount_minor: 10_000_000 })).body;
    expect(inv).toMatchObject({ currency: 'SAR', fx_rate: 2.6, amount_mad_minor: 26_000_000 });

    const first = await a.api.post('/supplier-payments', {
      supplier_id: supplier.id, supplier_invoice_id: inv.id, method: 'transfer', amount_minor: 6_000_000, fx_rate: 2.62, paid_on: agencyDay(-15),
      bank_account_id: bank.id, reference: 'SWIFT 0001', exchange_file_ref: 'OC-2027-00451',
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      supplier_id: supplier.id, supplier_invoice_id: inv.id, method: 'transfer', currency: 'SAR', amount_minor: 6_000_000, fx_rate: 2.62, amount_mad_minor: 15_720_000,
      bank_account_id: bank.id, cash_session_id: null, reference: 'SWIFT 0001', exchange_file_ref: 'OC-2027-00451', user_id: a.ownerId,
      invoice_status: 'partial', invoice_remaining_minor: 4_000_000, reversed_at: null,
    });

    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 4_000_001, fx_rate: 2.65 }))).toEqual([422, 'over_payment']);

    const second = await a.api.post('/supplier-payments', {
      supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 4_000_000, fx_rate: 2.65, paid_on: agencyDay(-2), bank_account_id: bank.id, exchange_file_ref: 'OC-2027-00518',
    });
    expect(second.body).toMatchObject({ method: 'transfer', amount_mad_minor: 10_600_000, exchange_file_ref: 'OC-2027-00518', invoice_status: 'paid', invoice_remaining_minor: 0 });

    const one = (await a.api.get(`/supplier-invoices/${inv.id}`)).body;
    expect(one).toMatchObject({ status: 'paid', paid_minor: 10_000_000, remaining_minor: 0 });
    expect(one.payments.map((p: any) => [p.amount_minor, p.fx_rate, p.exchange_file_ref])).toEqual([[6_000_000, 2.62, 'OC-2027-00451'], [4_000_000, 2.65, 'OC-2027-00518']]);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 1 }))).toEqual([422, 'bad_status']);

    // The statement: nothing is owed in riyals, and nothing in dirhams either although the transfers cost more dirhams than the invoice was booked at.
    const statement = (await a.api.get(`/suppliers/${supplier.id}/statement`)).body;
    expect(statement.supplier).toMatchObject({ id: supplier.id, name: 'Makkah Towers', default_currency: 'SAR' });
    expect(statement.invoices).toHaveLength(1);
    expect(statement.payments).toHaveLength(2);
    expect(statement.balances).toEqual([
      { currency: 'SAR', opening_minor: 0, invoiced_minor: 10_000_000, paid_minor: 10_000_000, balance_minor: 0, invoiced_mad_minor: 26_000_000, paid_mad_minor: 26_320_000, balance_mad_minor: 0 },
    ]);
    expect(statement.balance_mad_minor).toBe(0);

    // As it stood between the two transfers: 40 000 SAR left, worth 104 000 DH at the invoice's rate.
    const mid = (await a.api.get(`/suppliers/${supplier.id}/statement?to=${agencyDay(-10)}`)).body;
    expect(mid.balances[0]).toMatchObject({ invoiced_minor: 10_000_000, paid_minor: 6_000_000, balance_minor: 4_000_000, balance_mad_minor: 10_400_000 });
    // From after the first transfer: it is in the opening balance.
    const late = (await a.api.get(`/suppliers/${supplier.id}/statement?from=${agencyDay(-5)}`)).body;
    expect(late.invoices).toHaveLength(0);
    expect(late.payments).toHaveLength(1);
    expect(late.balances[0]).toMatchObject({ opening_minor: 4_000_000, invoiced_minor: 0, paid_minor: 4_000_000, balance_minor: 0, balance_mad_minor: 0 });
    expect(refusal(await a.api.get(`/suppliers/${supplier.id}/statement?from=${agencyDay()}&to=${agencyDay(-1)}`))).toEqual([400, 'validation']);
    expect(await auditActions(a, first.body.id)).toEqual(['supplier_payment.created']);
  });

  it('takes the rate of the day when none is given and refuses a foreign payment without any', async () => {
    const supplier = await makeSupplier(a, { default_currency: 'SAR' });
    const pay = await a.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 100_000 });
    expect(pay.body).toMatchObject({ currency: 'SAR', fx_rate: 2.6, amount_mad_minor: 260_000, supplier_invoice_id: null, paid_on: agencyDay() });
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 100_000, currency: 'EUR' }))).toEqual([422, 'no_fx_rate']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 100_000, paid_on: agencyDay(1) }))).toEqual([400, 'validation']);
  });

  it('refuses a payment that does not fit its invoice', async () => {
    const supplier = await makeSupplier(a);
    const other = await makeSupplier(a);
    const inv = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 500_000 })).body;
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: other.id, supplier_invoice_id: inv.id, amount_minor: 1 }))).toEqual([422, 'invoice_supplier_mismatch']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 1, currency: 'SAR' }))).toEqual([422, 'currency_mismatch']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 500_001 }))).toEqual([422, 'over_payment']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: GHOST, amount_minor: 1 }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 1, bank_account_id: GHOST }))).toEqual([404, 'not_found']);
    const closed = await makeBankAccount(a, { is_active: false });
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 1, bank_account_id: closed.id }))).toEqual([422, 'bank_account_inactive']);
    expect(refusal(await a.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 1, method: 'lcn' }))).toEqual([400, 'validation']);
    expect((await a.api.get(`/supplier-invoices/${inv.id}`)).body).toMatchObject({ status: 'open', paid_minor: 0 });
  });

  it('pays in cash only from an open session of the caller, out of the drawer', async () => {
    const b = await makeAgency();
    const supplier = await makeSupplier(b, { name: 'Transport Atlas' });
    const inv = (await b.api.post('/supplier-invoices', { supplier_id: supplier.id, number: 'TA-9', amount_minor: 300_000 })).body;
    const body = { supplier_id: supplier.id, supplier_invoice_id: inv.id, method: 'cash', amount_minor: 120_000, reference: 'Bon 12' };

    expect(refusal(await b.api.post('/supplier-payments', body))).toEqual([422, 'no_open_session']);
    const session = await openSession(b, b.ownerId, 100_000);
    expect(refusal(await b.api.post('/supplier-payments', body))).toEqual([422, 'not_enough_cash']);
    expect(refusal(await b.api.post('/supplier-payments', { ...body, amount_minor: 50_000, currency: 'SAR', supplier_invoice_id: undefined, fx_rate: 2.6 }))).toEqual([422, 'currency_mismatch']);
    expect(refusal(await b.api.post('/supplier-payments', { ...body, amount_minor: 50_000, bank_account_id: (await makeBankAccount(b)).id }))).toEqual([400, 'validation']);
    expect(refusal(await b.api.post('/supplier-payments', { ...body, method: 'transfer', cash_session_id: session.id }))).toEqual([400, 'validation']);

    const paid = await b.api.post('/supplier-payments', { ...body, amount_minor: 80_000 });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ method: 'cash', cash_session_id: session.id, bank_account_id: null, amount_minor: 80_000, invoice_status: 'partial' });
    const moves = await movementsOf(b, session.id);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ kind: 'supplier_payment_out', amount_minor: -80_000 });
    expect(moves[0]!.note).toContain(paid.body.id);
    expect(moves[0]!.note).toContain('Transport Atlas');

    // Someone else's session: only a supervisor reaches into it.
    const cashier = await b.userWithRole('accountant');
    const noSupervise = await b.tenant(async (db) => {
      await db.insert('role', { code: 'fin_only', name: 'Finance seule', permissions: ['finance.read', 'finance.write'] });
      return null;
    });
    expect(noSupervise).toBeNull();
    const financeOnly = await b.userWithRole('fin_only');
    expect(refusal(await financeOnly.api.post('/supplier-payments', { ...body, amount_minor: 10_000 }))).toEqual([422, 'no_open_session']);
    expect(refusal(await financeOnly.api.post('/supplier-payments', { ...body, amount_minor: 10_000, cash_session_id: session.id }))).toEqual([403, 'forbidden']);
    expect((await cashier.api.post('/supplier-payments', { ...body, amount_minor: 10_000, cash_session_id: session.id })).status).toBe(200);

    await closeSession(b, session.id);
    expect(refusal(await b.api.post('/supplier-payments', { ...body, amount_minor: 10_000, cash_session_id: session.id }))).toEqual([422, 'session_closed']);
    expect(refusal(await b.api.post('/supplier-payments', { ...body, amount_minor: 10_000 }))).toEqual([422, 'no_open_session']);
  });

  it('reverses a wrong payment: the row stays, the invoice reopens, the cash comes back', async () => {
    const b = await makeAgency();
    const supplier = await makeSupplier(b);
    const inv = (await b.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 200_000 })).body;
    const session = await openSession(b, b.ownerId, 500_000);
    const cash = (await b.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, method: 'cash', amount_minor: 200_000 })).body;
    expect(cash.invoice_status).toBe('paid');

    expect(refusal(await b.api.post(`/supplier-payments/${cash.id}/reverse`, {}))).toEqual([400, 'validation']);
    const reversed = await b.api.post(`/supplier-payments/${cash.id}/reverse`, { reason: 'Saisi deux fois' });
    expect(reversed.status).toBe(200);
    expect(reversed.body).toMatchObject({ id: cash.id, reverse_reason: 'Saisi deux fois', reversed_by: b.ownerId, invoice_status: 'open', invoice_remaining_minor: 200_000 });
    expect(reversed.body.reversed_at).toBeTruthy();
    expect((await movementsOf(b, session.id)).map((m) => [m.kind, m.amount_minor])).toEqual([['supplier_payment_out', -200_000], ['adjustment', 200_000]]);
    expect(refusal(await b.api.post(`/supplier-payments/${cash.id}/reverse`, { reason: 'Encore' }))).toEqual([422, 'already_reversed']);
    expect(await auditActions(b, cash.id)).toEqual(['supplier_payment.created', 'supplier_payment.reversed']);

    // The row is still listed, apart from the live ones.
    expect((await b.api.get('/supplier-payments?reversed=true')).body.items.map((p: any) => p.id)).toEqual([cash.id]);
    expect((await b.api.get('/supplier-payments?reversed=false')).body.total).toBe(0);
    expect((await b.api.get(`/supplier-payments/${cash.id}`)).body.reversed_at).toBeTruthy();
    // A reversed payment weighs nothing in the statement.
    const statement = (await b.api.get(`/suppliers/${supplier.id}/statement`)).body;
    expect(statement.payments).toHaveLength(0);
    expect(statement.balances[0]).toMatchObject({ currency: 'MAD', invoiced_minor: 200_000, paid_minor: 0, balance_minor: 200_000, balance_mad_minor: 200_000 });

    // Cash goes back into the drawer it left: with no session open on that desk the reversal waits.
    const again = (await b.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, method: 'cash', amount_minor: 50_000 })).body;
    await closeSession(b, session.id);
    expect(refusal(await b.api.post(`/supplier-payments/${again.id}/reverse`, { reason: 'Erreur' }))).toEqual([422, 'no_open_session']);
    const next = await openSession(b, b.ownerId, 0);
    expect((await b.api.post(`/supplier-payments/${again.id}/reverse`, { reason: 'Erreur' })).status).toBe(200);
    expect((await movementsOf(b, next.id)).map((m) => [m.kind, m.amount_minor])).toEqual([['adjustment', 50_000]]);
  });

  it('matches an advance to its invoice afterwards', async () => {
    const supplier = await makeSupplier(a);
    const dep = await makeDeparture(a);
    const advance = (await a.api.post('/supplier-payments', { supplier_id: supplier.id, method: 'cheque', amount_minor: 150_000, reference: 'CHQ 4411' })).body;
    expect(advance).toMatchObject({ supplier_invoice_id: null, invoice_status: null });
    const small = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, number: 'S-1', amount_minor: 100_000 })).body;
    const inv = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, number: 'S-2', amount_minor: 400_000, departure_id: dep.departure.id })).body;

    expect(refusal(await a.api.post(`/supplier-payments/${advance.id}/allocate`, { supplier_invoice_id: small.id }))).toEqual([422, 'over_payment']);
    const done = await a.api.post(`/supplier-payments/${advance.id}/allocate`, { supplier_invoice_id: inv.id });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ supplier_invoice_id: inv.id, departure_id: dep.departure.id, invoice_status: 'partial', invoice_remaining_minor: 250_000 });
    expect(refusal(await a.api.post(`/supplier-payments/${advance.id}/allocate`, { supplier_invoice_id: inv.id }))).toEqual([422, 'already_allocated']);
    expect(await auditActions(a, advance.id)).toEqual(['supplier_payment.created', 'supplier_payment.allocated']);
  });

  it('lists payments with their filters', async () => {
    const b = await makeAgency();
    const s1 = await makeSupplier(b, { name: 'Air Arabia' });
    const s2 = await makeSupplier(b, { name: 'Saudia' });
    const p1 = (await b.api.post('/supplier-payments', { supplier_id: s1.id, amount_minor: 10_000, paid_on: agencyDay(-9), reference: 'VIR-1' })).body;
    const p2 = (await b.api.post('/supplier-payments', { supplier_id: s2.id, amount_minor: 20_000, paid_on: agencyDay(-3), method: 'card', exchange_file_ref: 'OC-77' })).body;
    const ids = async (query: string) => (await b.api.get(`/supplier-payments?${query}`)).body.items.map((p: any) => p.id);
    expect(await ids('')).toEqual([p2.id, p1.id]);
    expect(await ids(`supplier_id=${s1.id}`)).toEqual([p1.id]);
    expect(await ids('method=card')).toEqual([p2.id]);
    expect(await ids(`from=${agencyDay(-5)}`)).toEqual([p2.id]);
    expect(await ids(`to=${agencyDay(-5)}`)).toEqual([p1.id]);
    expect(await ids('q=oc-77')).toEqual([p2.id]);
    expect(await ids('q=arabia')).toEqual([p1.id]);
    expect((await b.api.get('/supplier-payments')).body.items[0]).toMatchObject({ supplier_name: 'Saudia', user_name: 'Propriétaire Test' });
  });
});

describe('finance: payables by age', () => {
  it('sorts what is owed by how late it is, in dirhams, beside advances', async () => {
    const a = await makeAgency();
    await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.5, valid_on: agencyDay(-200) });
    const hotel = await makeSupplier(a, { name: 'Hôtel Hilal', default_currency: 'SAR' });
    const bus = await makeSupplier(a, { name: 'Bus Rif' });
    const mk = async (body: Record<string, unknown>) => (await a.api.post('/supplier-invoices', body)).body;

    const notDue = await mk({ supplier_id: hotel.id, number: 'H-1', amount_minor: 1_000_000, issued_on: agencyDay(-5), due_on: agencyDay(12) });
    await mk({ supplier_id: hotel.id, number: 'H-2', amount_minor: 400_000, issued_on: agencyDay(-40), due_on: agencyDay(-10) });
    await mk({ supplier_id: hotel.id, number: 'H-3', amount_minor: 200_000, issued_on: agencyDay(-90), due_on: agencyDay(-45) });
    await mk({ supplier_id: hotel.id, number: 'H-4', amount_minor: 100_000, issued_on: agencyDay(-150), due_on: agencyDay(-100) });
    const dueToday = await mk({ supplier_id: bus.id, number: 'B-1', amount_minor: 300_000, issued_on: agencyDay(-30), due_on: agencyDay() });
    // No due date: due the day it was issued, 61 days ago.
    await mk({ supplier_id: bus.id, number: 'B-2', amount_minor: 50_000, issued_on: agencyDay(-61) });
    const voided = await mk({ supplier_id: bus.id, number: 'B-3', amount_minor: 999_000, issued_on: agencyDay(-61) });
    await a.api.post(`/supplier-invoices/${voided.id}/void`, { reason: 'Erreur' });
    const settled = await mk({ supplier_id: bus.id, number: 'B-4', amount_minor: 70_000, due_on: agencyDay(-3), issued_on: agencyDay(-20) });
    await a.api.post('/supplier-payments', { supplier_id: bus.id, supplier_invoice_id: settled.id, amount_minor: 70_000 });
    // Part-paid: what is left counts, at the invoice's own rate.
    await a.api.post('/supplier-payments', { supplier_id: hotel.id, supplier_invoice_id: notDue.id, amount_minor: 250_000, fx_rate: 2.7 });
    await a.api.post('/supplier-payments', { supplier_id: bus.id, supplier_invoice_id: dueToday.id, amount_minor: 100_000 });
    // An advance not matched to any invoice.
    await a.api.post('/supplier-payments', { supplier_id: bus.id, amount_minor: 40_000 });

    const res = await a.api.get('/payables');
    expect(res.status).toBe(200);
    expect(res.body.as_of).toBe(agencyDay());
    expect(res.body.items).toHaveLength(2);
    const [first, second] = res.body.items;
    expect(first).toMatchObject({
      supplier_id: hotel.id, supplier_name: 'Hôtel Hilal', invoices: 4, oldest_due_on: agencyDay(-100),
      total_mad_minor: 3_625_000, not_due_mad_minor: 1_875_000, late_0_30_mad_minor: 1_000_000, late_31_60_mad_minor: 500_000, late_over_60_mad_minor: 250_000,
      by_currency: [{ currency: 'SAR', remaining_minor: 1_450_000 }], advances_mad_minor: 0,
    });
    expect(second).toMatchObject({
      supplier_id: bus.id, invoices: 2, total_mad_minor: 250_000, not_due_mad_minor: 0, late_0_30_mad_minor: 200_000, late_31_60_mad_minor: 0, late_over_60_mad_minor: 50_000,
      by_currency: [{ currency: 'MAD', remaining_minor: 250_000 }], advances_mad_minor: 40_000,
    });
    expect(res.body.totals).toEqual({
      invoices: 6, total_mad_minor: 3_875_000, not_due_mad_minor: 1_875_000, late_0_30_mad_minor: 1_200_000, late_31_60_mad_minor: 500_000, late_over_60_mad_minor: 300_000, advances_mad_minor: 40_000,
    });

    const one = await a.api.get(`/payables?supplier_id=${bus.id}`);
    expect(one.body.items.map((i: any) => i.supplier_id)).toEqual([bus.id]);
    expect(one.body.totals.total_mad_minor).toBe(250_000);
  });
});

describe('finance: supplier money, permissions and isolation', () => {
  it('is read with finance.read and written with finance.write', async () => {
    const a = await makeAgency();
    const supplier = await makeSupplier(a);
    const inv = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 100_000 })).body;
    const pay = (await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 10_000 })).body;

    const viewer = await a.userWithRole('viewer');
    for (const url of ['/supplier-invoices', `/supplier-invoices/${inv.id}`, '/supplier-payments', `/supplier-payments/${pay.id}`, `/suppliers/${supplier.id}/statement`, '/payables']) {
      expect((await viewer.api.get(url)).status, url).toBe(200);
    }
    expect((await viewer.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 1 })).status).toBe(403);
    expect((await viewer.api.patch(`/supplier-invoices/${inv.id}`, { label: 'X' })).status).toBe(403);
    expect((await viewer.api.post(`/supplier-invoices/${inv.id}/void`, { reason: 'X' })).status).toBe(403);
    expect((await viewer.api.post('/supplier-payments', { supplier_id: supplier.id, amount_minor: 1 })).status).toBe(403);
    expect((await viewer.api.post(`/supplier-payments/${pay.id}/reverse`, { reason: 'X' })).status).toBe(403);

    const agent = await a.userWithRole('sales_agent');
    for (const url of ['/supplier-invoices', '/supplier-payments', `/suppliers/${supplier.id}/statement`, '/payables']) {
      expect((await agent.api.get(url)).status, url).toBe(403);
    }
  });

  it('keeps each agency to its own suppliers, invoices and payments', async () => {
    const a = await makeAgency();
    const supplier = await makeSupplier(a);
    const inv = (await a.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 100_000 })).body;
    const pay = (await a.api.post('/supplier-payments', { supplier_id: supplier.id, supplier_invoice_id: inv.id, amount_minor: 10_000 })).body;

    const b = await makeAgency();
    const theirs = await makeSupplier(b);
    expect(refusal(await b.api.get(`/supplier-invoices/${inv.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.patch(`/supplier-invoices/${inv.id}`, { label: 'X' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/supplier-invoices/${inv.id}/void`, { reason: 'X' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.get(`/supplier-payments/${pay.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/supplier-payments/${pay.id}/reverse`, { reason: 'X' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.get(`/suppliers/${supplier.id}/statement`))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post('/supplier-invoices', { supplier_id: supplier.id, amount_minor: 1 }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post('/supplier-payments', { supplier_id: theirs.id, supplier_invoice_id: inv.id, amount_minor: 1 }))).toEqual([404, 'not_found']);
    expect((await b.api.get('/supplier-invoices')).body.total).toBe(0);
    expect((await b.api.get('/supplier-payments')).body.total).toBe(0);
    expect((await b.api.get('/payables')).body.items).toEqual([]);
  });
});
