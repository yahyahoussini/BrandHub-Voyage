import { describe, expect, it } from 'vitest';
import { makeAgency, uniq } from './helpers';
import { agencyDay, auditActions, makeBankAccount, movementsOf, openSession, world } from './money.fixtures';

describe('expenses', () => {
  it('pays an expense in cash out of the drawer, corrects it while the session is open, and voids it by a reversing entry', async () => {
    const a = await makeAgency();
    const accountant = await a.userWithRole('accountant');
    const taxi = { category: 'transport', label: 'Taxi aéroport — groupe Omra', amount_minor: 35_000, method: 'cash' };

    // Cash leaves a drawer: without an open session there is no drawer.
    const noSession = await accountant.api.post('/expenses', taxi);
    expect(noSession.status).toBe(422);
    expect(noSession.body.error.code).toBe('no_open_session');

    const session = await openSession(accountant.api, a.cashDeskId, 100_000);
    const created = await accountant.api.post('/expenses', taxi);
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      category: 'transport', label: 'Taxi aéroport — groupe Omra', amount_minor: 35_000, currency: 'MAD', paid_on: agencyDay(), method: 'cash',
      cash_session_id: session.id, cash_desk_name: 'Caisse principale', cash_session_status: 'open', bank_account_id: null, branch_id: a.branchId,
      user_id: accountant.userId, user_name: 'Test accountant', is_voided: false, voided_at: null,
    });
    const expense = created.body;
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'expense_out', amount_minor: -35_000 }]);
    expect((await accountant.api.get(`/cash-sessions/${session.id}`)).body.expected_now_minor).toBe(65_000);

    // The drawer cannot hand over more than it holds.
    const tooMuch = await accountant.api.post('/expenses', { category: 'office', label: 'Fournitures', amount_minor: 65_001, method: 'cash' });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatchObject({ code: 'not_enough_cash', details: { drawer_minor: 65_000, requested_minor: 65_001 } });
    expect((await accountant.api.post('/expenses', { ...taxi, bank_account_id: a.agencyId })).status).toBe(400);
    expect((await accountant.api.post('/expenses', { ...taxi, currency: 'EUR' })).body.error.code).toBe('currency_mismatch');
    expect((await accountant.api.post('/expenses', { ...taxi, amount_minor: 0 })).status).toBe(400);
    expect((await accountant.api.post('/expenses', { ...taxi, label: ' ' })).status).toBe(400);
    expect((await accountant.api.post('/expenses', { ...taxi, category: 'loisirs' })).status).toBe(400);
    expect((await accountant.api.post('/expenses', { ...taxi, paid_on: agencyDay(1) })).status).toBe(400);
    expect((await accountant.api.post('/expenses', { ...taxi, paid_on: '2026-02-30' })).status).toBe(400);
    expect((await accountant.api.post('/expenses', { ...taxi, cash_session_id: a.agencyId })).status).toBe(404);

    // The taxi cost 400 DH, not 350: the difference leaves the drawer as one more movement.
    const raised = await accountant.api.patch(`/expenses/${expense.id}`, { amount_minor: 40_000, notes: 'Reçu n° 118' });
    expect(raised.status).toBe(200);
    expect(raised.body).toMatchObject({ amount_minor: 40_000, notes: 'Reçu n° 118' });
    const renamed = await accountant.api.patch(`/expenses/${expense.id}`, { label: 'Taxi aéroport Mohammed V', category: 'other' });
    expect(renamed.body).toMatchObject({ label: 'Taxi aéroport Mohammed V', category: 'other', amount_minor: 40_000 });
    expect(await movementsOf(a, session.id)).toEqual([{ kind: 'expense_out', amount_minor: -35_000 }, { kind: 'expense_out', amount_minor: -5_000 }]);
    const beyond = await accountant.api.patch(`/expenses/${expense.id}`, { amount_minor: 100_001 });
    expect(beyond.body.error).toMatchObject({ code: 'not_enough_cash', details: { drawer_minor: 60_000, requested_minor: 60_001 } });
    expect((await accountant.api.patch(`/expenses/${expense.id}`, { bank_account_id: a.agencyId })).status).toBe(400);
    expect((await accountant.api.patch(`/expenses/${expense.id}`, { method: 'transfer' })).status).toBe(400);
    expect((await accountant.api.patch(`/expenses/${expense.id}`, { paid_on: agencyDay(1) })).status).toBe(400);

    const closed = await accountant.api.post(`/cash-sessions/${session.id}/close`, { counted_minor: 60_000 });
    expect(closed.body).toMatchObject({ status: 'closed', expected_minor: 60_000, variance_minor: 0 });
    expect(closed.body.totals_by_kind).toEqual([{ kind: 'expense_out', count: 2, amount_minor: -40_000 }]);

    // A counted drawer is not rewritten: the amount is frozen, the wording is not.
    const frozen = await accountant.api.patch(`/expenses/${expense.id}`, { amount_minor: 30_000 });
    expect(frozen.status).toBe(422);
    expect(frozen.body.error).toMatchObject({ code: 'session_closed', details: { cash_session_id: session.id } });
    expect((await accountant.api.patch(`/expenses/${expense.id}`, { amount_minor: 40_000, notes: 'Reçu n° 118 bis' })).status).toBe(200);
    expect((await accountant.api.get(`/expenses/${expense.id}`)).body).toMatchObject({ amount_minor: 40_000, notes: 'Reçu n° 118 bis', cash_session_status: 'closed' });

    // Voiding gives the cash back to the same desk, so a session must be open on it.
    expect((await accountant.api.post(`/expenses/${expense.id}/void`, { reason: 'x' })).status).toBe(400);
    const nowhere = await accountant.api.post(`/expenses/${expense.id}/void`, { reason: 'Saisie en double' });
    expect(nowhere.status).toBe(422);
    expect(nowhere.body.error).toMatchObject({ code: 'no_open_session', details: { cash_desk_id: a.cashDeskId } });
    const next = await openSession(a.api, a.cashDeskId, 60_000);
    const voided = await accountant.api.post(`/expenses/${expense.id}/void`, { reason: 'Saisie en double' });
    expect(voided.status).toBe(200);
    expect(voided.body).toMatchObject({ is_voided: true, voided_by: accountant.userId, voided_by_name: 'Test accountant', void_reason: 'Saisie en double', amount_minor: 40_000, cash_session_id: session.id });
    expect(voided.body.voided_at).toBeTruthy();
    expect(await movementsOf(a, next.id)).toEqual([{ kind: 'expense_out', amount_minor: 40_000 }]);
    expect((await a.api.get(`/cash-sessions/${next.id}`)).body.expected_now_minor).toBe(100_000);
    // The closed session keeps what it counted.
    expect(await movementsOf(a, session.id)).toHaveLength(2);

    expect((await accountant.api.post(`/expenses/${expense.id}/void`, { reason: 'Encore' })).body.error.code).toBe('bad_status');
    expect((await accountant.api.patch(`/expenses/${expense.id}`, { label: 'Autre' })).body.error.code).toBe('bad_status');
    expect(await auditActions(a, expense.id)).toEqual(['expense.created', 'expense.updated', 'expense.updated', 'expense.updated', 'expense.voided']);

    // A voided expense no longer counts, but stays on record.
    expect((await accountant.api.get('/expenses')).body).toEqual({ items: [], total: 0, totals: [] });
    const all = await accountant.api.get('/expenses?state=all');
    expect(all.body.total).toBe(1);
    expect(all.body.totals).toEqual([]);
    expect((await accountant.api.get('/expenses?state=voided')).body.items.map((e: any) => e.id)).toEqual([expense.id]);
  });

  it('records expenses paid through the bank, links them, and lists them with totals', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const account = await makeBankAccount(a);
    const euros = await makeBankAccount(a, { currency: 'EUR', rib: '' });
    const supplier = await a.tenant((db) => db.insert('supplier', { kind: 'transport', name: 'Transports Atlas Test' }));

    const rent = await a.api.post('/expenses', { category: 'rent', label: 'Loyer agence — décembre', amount_minor: 1_200_000, method: 'transfer', bank_account_id: account.id, paid_on: agencyDay(-3) });
    expect(rent.status).toBe(200);
    expect(rent.body).toMatchObject({
      category: 'rent', amount_minor: 1_200_000, currency: 'MAD', method: 'transfer', paid_on: agencyDay(-3), cash_session_id: null, cash_desk_name: null,
      bank_account_id: account.id, bank_account_label: account.label, branch_id: a.branchId, branch_name: expect.any(String), user_id: a.ownerId,
    });
    // Nothing moves in any drawer for money that went through the bank.
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM cash_movement'))).toBe(0);

    const bus = await a.api.post('/expenses', {
      category: 'transport', label: 'Navette Casablanca–aéroport', amount_minor: 250_000, method: 'cheque', supplier_id: supplier.id, departure_id: w.dep.departure.id, notes: '',
    });
    expect(bus.status).toBe(200);
    expect(bus.body).toMatchObject({ supplier_id: supplier.id, supplier_name: 'Transports Atlas Test', departure_id: w.dep.departure.id, departure_code: w.dep.departure.code, bank_account_id: null, notes: null, paid_on: agencyDay() });
    const hosting = await a.api.post('/expenses', { category: 'marketing', label: 'Hébergement du site', amount_minor: 9_900, method: 'card', bank_account_id: euros.id });
    expect(hosting.body).toMatchObject({ currency: 'EUR', bank_account_id: euros.id });

    expect((await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'transfer', cash_session_id: a.agencyId })).status).toBe(400);
    const wrongCurrency = await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'transfer', bank_account_id: euros.id, currency: 'MAD' });
    expect(wrongCurrency.body.error.code).toBe('currency_mismatch');
    expect((await a.api.patch(`/bank-accounts/${euros.id}`, { is_active: false })).status).toBe(200);
    expect((await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'transfer', bank_account_id: euros.id })).body.error.code).toBe('bank_account_inactive');
    expect((await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'transfer', supplier_id: a.agencyId })).status).toBe(404);
    expect((await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'transfer', departure_id: a.agencyId })).status).toBe(404);
    expect((await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'transfer', branch_id: a.agencyId })).status).toBe(404);
    expect((await a.api.post('/expenses', { category: 'rent', label: 'Loyer', amount_minor: 100, method: 'online' })).status).toBe(400);

    // The amount of a bank expense is corrected in place: no drawer was counted with it.
    const fixed = await a.api.patch(`/expenses/${bus.body.id}`, { amount_minor: 260_000, bank_account_id: account.id, paid_on: agencyDay(-1) });
    expect(fixed.body).toMatchObject({ amount_minor: 260_000, bank_account_id: account.id, paid_on: agencyDay(-1) });
    expect((await a.api.patch(`/expenses/${rent.body.id}`, { bank_account_id: euros.id })).body.error.code).toBe('bank_account_inactive');
    expect((await a.api.patch(`/expenses/${bus.body.id}`, { supplier_id: null, departure_id: null })).body).toMatchObject({ supplier_id: null, departure_id: null });
    expect((await a.api.patch(`/expenses/${bus.body.id}`, { supplier_id: supplier.id, departure_id: w.dep.departure.id })).status).toBe(200);

    // The receipt is a file uploaded on this expense.
    const [own, foreign] = await a.tenant(async (db) => [
      await db.insert('attachment', { entity_type: 'expense', entity_id: bus.body.id, file_name: 'facture-navette.pdf', mime_type: 'application/pdf', size_bytes: 20_480, storage_key: uniq('k') }),
      await db.insert('attachment', { entity_type: 'expense', entity_id: rent.body.id, file_name: 'quittance.pdf', mime_type: 'application/pdf', size_bytes: 10_240, storage_key: uniq('k') }),
    ]);
    const stranger = await a.api.patch(`/expenses/${bus.body.id}`, { receipt_attachment_id: foreign.id });
    expect(stranger.status).toBe(422);
    expect(stranger.body.error.code).toBe('attachment_not_of_expense');
    expect((await a.api.patch(`/expenses/${bus.body.id}`, { receipt_attachment_id: own.id })).body.receipt_attachment_id).toBe(own.id);

    const list = await a.api.get('/expenses');
    expect(list.body.total).toBe(3);
    expect(list.body.items.map((e: any) => e.id)).toEqual([hosting.body.id, bus.body.id, rent.body.id]);
    expect(list.body.totals).toEqual([{ currency: 'EUR', count: 1, amount_minor: 9_900 }, { currency: 'MAD', count: 2, amount_minor: 1_460_000 }]);
    const ids = async (query: string) => (await a.api.get(`/expenses?${query}`)).body.items.map((e: any) => e.id);
    expect(await ids('category=rent')).toEqual([rent.body.id]);
    expect(await ids('method=cheque')).toEqual([bus.body.id]);
    expect(await ids(`supplier_id=${supplier.id}`)).toEqual([bus.body.id]);
    expect(await ids(`departure_id=${w.dep.departure.id}`)).toEqual([bus.body.id]);
    expect(await ids(`branch_id=${a.branchId}`)).toHaveLength(3);
    expect(await ids(`from=${agencyDay(-3)}&to=${agencyDay(-2)}`)).toEqual([rent.body.id]);
    expect(await ids(`from=${agencyDay(-1)}`)).toEqual([hosting.body.id, bus.body.id]);
    expect(await ids('q=LOYER')).toEqual([rent.body.id]);
    expect(await ids('q=100%25')).toEqual([]);
    expect(await ids('limit=1&offset=1')).toEqual([bus.body.id]);
    expect((await a.api.get('/expenses?from=2026-13-01')).status).toBe(400);
    expect((await a.api.get('/expenses?state=deleted')).status).toBe(400);

    // Voiding a bank expense needs no drawer.
    const voided = await a.api.post(`/expenses/${rent.body.id}/void`, { reason: 'Payé deux fois' });
    expect(voided.body).toMatchObject({ is_voided: true, void_reason: 'Payé deux fois', voided_by: a.ownerId });
    expect((await a.api.get('/expenses')).body.totals).toEqual([{ currency: 'EUR', count: 1, amount_minor: 9_900 }, { currency: 'MAD', count: 1, amount_minor: 260_000 }]);
    expect(await auditActions(a, rent.body.id)).toEqual(['expense.created', 'expense.voided']);
  });

  it('is written with finance.write only, read with finance rights, and never crosses agencies or branches', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const cashier = await a.userWithRole('cashier');
    const agent = await a.userWithRole('sales_agent');
    const accountant = await a.userWithRole('accountant');
    const body = { category: 'office', label: 'Cartouches d’encre', amount_minor: 45_000, method: 'card' };

    const created = await accountant.api.post('/expenses', body);
    expect(created.status).toBe(200);
    const id = created.body.id;
    for (const who of [cashier, agent]) {
      expect((await who.api.post('/expenses', body)).status).toBe(403);
      expect((await who.api.patch(`/expenses/${id}`, { label: 'Autre' })).status).toBe(403);
      expect((await who.api.post(`/expenses/${id}/void`, { reason: 'Erreur de saisie' })).status).toBe(403);
      expect((await who.api.get('/expenses')).status).toBe(403);
      expect((await who.api.get(`/expenses/${id}`)).status).toBe(403);
    }
    // A cashier's open session is not a way in for someone else's cash expense.
    const session = await openSession(cashier.api, a.cashDeskId, 50_000);
    expect((await cashier.api.post('/expenses', { ...body, method: 'cash' })).status).toBe(403);
    expect(await movementsOf(a, session.id)).toEqual([]);

    // Another agency sees and touches nothing, and its own records cannot be named here.
    expect((await b.api.get(`/expenses/${id}`)).status).toBe(404);
    expect((await b.api.patch(`/expenses/${id}`, { label: 'Autre' })).status).toBe(404);
    expect((await b.api.post(`/expenses/${id}/void`, { reason: 'Erreur de saisie' })).status).toBe(404);
    expect((await b.api.get('/expenses')).body.total).toBe(0);
    const foreignAccount = await makeBankAccount(b);
    const foreignSession = await openSession(b.api, b.cashDeskId, 10_000);
    expect((await accountant.api.post('/expenses', { ...body, method: 'transfer', bank_account_id: foreignAccount.id })).status).toBe(404);
    expect((await accountant.api.post('/expenses', { ...body, method: 'cash', cash_session_id: foreignSession.id })).status).toBe(404);
    expect(await movementsOf(b, foreignSession.id)).toEqual([]);

    // A user whose role is limited to another branch neither sees nor edits this branch's expenses.
    const elsewhere = await a.tenant((db) => db.insert('branch', { code: uniq('AG').toUpperCase(), name: 'Agence Tanger Test', city: 'Tanger' }));
    const local = await a.userWithRole('accountant', { branchId: elsewhere.id });
    expect((await local.api.get('/expenses')).body.total).toBe(0);
    expect((await local.api.get(`/expenses/${id}`)).status).toBe(404);
    expect((await local.api.patch(`/expenses/${id}`, { label: 'Autre' })).status).toBe(404);
    expect((await local.api.post('/expenses', { ...body, branch_id: a.branchId })).status).toBe(403);
    // Not even as a supervisor into the drawer of the other branch.
    expect((await local.api.post('/expenses', { ...body, method: 'cash', cash_session_id: session.id })).status).toBe(404);
    expect(await movementsOf(a, session.id)).toEqual([]);
    const theirs = await local.api.post('/expenses', body);
    expect(theirs.body.branch_id).toBe(elsewhere.id);
    expect((await a.api.get('/expenses')).body.total).toBe(2);
  });
});
