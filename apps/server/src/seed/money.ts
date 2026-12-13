// Area 6 — the customer side of the money, taken the way the desks take it: the cashier's day in Casablanca (closed
// with a small variance), the bank receipts entered by the accountant, the Rabat desk (left open), the cheques sent to
// the bank (one clears, one bounces), a second session in Casablanca (left open), expenses, invoices and a credit note.
import { apiOf } from './bookings';
import type { SeedClient } from './client';
import { type SeedContext, addDays, at, dh } from './context';

interface ReceiptInput {
  key: string;
  booking: string;
  method: 'cash' | 'cheque' | 'lcn' | 'transfer' | 'card' | 'bank_deposit';
  /** Centimes. 'rest' pays what the booking still owes. */
  amount: number | 'rest';
  /** A person of the seed, or a free name (a company paying for its employees). */
  payer?: string;
  payer_name?: string;
  bank_account?: string;
  instrument?: { no: string; bank: string; holder: string; due_on: string };
  received_at?: string;
  reference?: string;
  notes?: string;
}

async function receipt(ctx: SeedContext, api: SeedClient, input: ReceiptInput): Promise<any> {
  const bookingId = ctx.ids.get('booking', input.booking);
  const amount = input.amount === 'rest' ? ((await api.get(`/bookings/${bookingId}/account`)).balance_minor as number) : input.amount;
  const row = await api.post('/payments', {
    payer_person_id: input.payer ? ctx.ids.get('person', input.payer) : undefined,
    payer_name: input.payer_name,
    method: input.method,
    amount_minor: amount,
    allocations: [{ booking_id: bookingId, amount_minor: amount }],
    bank_account_id: input.bank_account ? ctx.ids.get('bank_account', input.bank_account) : undefined,
    instrument_no: input.instrument?.no,
    instrument_bank: input.instrument?.bank,
    instrument_holder: input.instrument?.holder,
    instrument_due_on: input.instrument?.due_on,
    received_at: input.received_at,
    reference: input.reference,
    notes: input.notes,
  });
  ctx.ids.set('payment', input.key, row.id);
  return row;
}

async function seedAccountsAndDesks(ctx: SeedContext): Promise<void> {
  const { api, ids } = ctx;
  const main = await api.post('/bank-accounts', { bank_name: 'Banque Démo du Maroc', label: 'Compte courant de l’agence', rib: '000 000 0000000000000001 00' });
  ids.set('bank_account', 'main', main.id);
  const cards = await api.post('/bank-accounts', { bank_name: 'Crédit Démo', label: 'Compte TPE (encaissements par carte)', rib: '000 000 0000000000000002 00' });
  ids.set('bank_account', 'cards', cards.id);
  const desk = await api.post('/cash-desks', { name: 'Caisse Rabat', branch_id: ids.get('branch', 'rabat') });
  ids.set('cash_desk', 'rabat', desk.id);
}

/** Two plans written by hand over the default deposit + balance: three instalments for a family, one for a company. */
async function seedPlans(ctx: SeedContext): Promise<void> {
  const { ids, today } = ctx;
  const sales = apiOf(ctx, 'sales_agent');

  const alaoui = ids.get('booking', 'alaoui');
  const plan = await sales.get(`/bookings/${alaoui}/schedule`);
  const total = plan.booking_total_minor as number;
  await sales.put(`/bookings/${alaoui}/schedule`, {
    lines: [
      { label: 'Acompte à l’inscription', due_on: today, amount_minor: dh(20000) },
      { label: 'Deuxième versement', due_on: addDays(today, 25), amount_minor: dh(25000) },
      { label: 'Solde avant émission des visas', due_on: addDays(today, 49), amount_minor: total - dh(45000) },
    ],
  });

  const atlas = ids.get('booking', 'atlas_textile');
  const atlasPlan = await sales.get(`/bookings/${atlas}/schedule`);
  await sales.put(`/bookings/${atlas}/schedule`, {
    lines: [{ label: 'Règlement à réception de la facture', due_on: addDays(today, 15), amount_minor: atlasPlan.booking_total_minor, notes: 'Bon de commande BC-DEMO-12' }],
  });
}

/** The cashier's first session in Casablanca: cash, a cheque, an LCN, an expense, a deposit to the bank, and a count 20 DH short. */
async function seedCasablancaClosedSession(ctx: SeedContext): Promise<void> {
  const { ids, today } = ctx;
  const cashier = apiOf(ctx, 'cashier');
  const owner = ctx.api;

  const session = await cashier.post('/cash-sessions/open', { cash_desk_id: ids.get('cash_desk', 'casablanca'), opening_float_minor: dh(1000) });
  ids.set('cash_session', 'casablanca_closed', session.id);

  await receipt(ctx, cashier, { key: 'alaoui_cash', booking: 'alaoui', method: 'cash', amount: dh(5000), payer: 'alaoui_mohamed' });
  await receipt(ctx, cashier, {
    key: 'alaoui_cheque', booking: 'alaoui', method: 'cheque', amount: dh(15000), payer: 'alaoui_mohamed',
    instrument: { no: 'CHQ-DEMO-0000101', bank: 'Banque Démo du Maroc', holder: 'Mohamed Alaoui', due_on: today },
  });
  await receipt(ctx, cashier, { key: 'settat_cash', booking: 'settat', method: 'cash', amount: dh(3000), payer: 'ziani_abdelilah', notes: 'Acompte versé pour les quatre' });
  await receipt(ctx, cashier, { key: 'berrada_cash', booking: 'berrada', method: 'cash', amount: dh(8000), payer: 'berrada_said' });
  await receipt(ctx, cashier, {
    key: 'benjelloun_lcn', booking: 'benjelloun', method: 'lcn', amount: dh(20000), payer: 'benjelloun_rachid',
    instrument: { no: 'LCN-DEMO-0000201', bank: 'Crédit Démo', holder: 'Rachid Benjelloun', due_on: addDays(today, 30) },
  });

  await cashier.post(`/cash-sessions/${session.id}/float`, { direction: 'in', amount_minor: dh(500), note: 'Appoint de monnaie apporté par la direction' });

  // Expenses and bank deposits are not the cashier's to record: the owner enters them against the cashier's session.
  const supplies = await owner.post('/expenses', { category: 'office', label: 'Fournitures de bureau et cartouches d’encre', amount_minor: dh(180), method: 'cash', cash_session_id: session.id });
  ids.set('expense', 'office_cash', supplies.id);
  const cashDeposit = await owner.post('/bank-deposits', { bank_account_id: ids.get('bank_account', 'main'), kind: 'cash', amount_minor: dh(15000), cash_session_id: session.id, reference: 'VERS-DEMO-0001', notes: 'Versement des espèces de la journée' });
  ids.set('bank_deposit', 'cash', cashDeposit.id);

  const sheet = await cashier.get(`/cash-sessions/${session.id}`);
  await cashier.post(`/cash-sessions/${session.id}/close`, { counted_minor: (sheet.expected_now_minor as number) - dh(20), notes: 'Il manque 20 DH : erreur de rendu de monnaie probable sur un reçu du matin' });
}

/** What reaches the bank directly: transfers, card payments, a customer's own deposit on the agency's account. */
async function seedBankReceipts(ctx: SeedContext): Promise<void> {
  const { today } = ctx;
  const accountant = apiOf(ctx, 'accountant');

  await receipt(ctx, accountant, { key: 'benjelloun_transfer', booking: 'benjelloun', method: 'transfer', amount: dh(30000), payer: 'benjelloun_rachid', bank_account: 'main', reference: 'VIR-DEMO-0001' });
  await receipt(ctx, accountant, { key: 'elfassi_card', booking: 'elfassi', method: 'card', amount: dh(22300), payer: 'elfassi_abdelkrim', bank_account: 'cards', reference: 'TPE-DEMO-0001' });
  await receipt(ctx, accountant, { key: 'elfassi_transfer', booking: 'elfassi', method: 'transfer', amount: 'rest', payer: 'elfassi_abdelkrim', bank_account: 'main', reference: 'VIR-DEMO-0002' });
  // The Dubai stay took place three weeks ago: its two payments are dated when they were made.
  await receipt(ctx, accountant, { key: 'benkirane_transfer', booking: 'benkirane', method: 'transfer', amount: dh(15000), payer: 'benkirane_othmane', bank_account: 'main', reference: 'VIR-DEMO-0003', received_at: at(addDays(today, -40), '11:20', '+01:00') });
  await receipt(ctx, accountant, { key: 'benkirane_card', booking: 'benkirane', method: 'card', amount: 'rest', payer: 'benkirane_ghita', bank_account: 'cards', reference: 'TPE-DEMO-0002', received_at: at(addDays(today, -26), '17:45', '+01:00') });
  await receipt(ctx, accountant, { key: 'settat_bank_deposit', booking: 'settat', method: 'bank_deposit', amount: dh(10000), payer: 'kettani_mustapha', bank_account: 'main', reference: 'VRS-DEMO-0001', notes: 'Versement au guichet de la banque, bordereau remis à l’agence' });
  await receipt(ctx, accountant, { key: 'atlas_transfer', booking: 'atlas_textile', method: 'transfer', amount: dh(20000), payer_name: 'Atlas Textile SARL (démo)', bank_account: 'main', reference: 'VIR-DEMO-0004' });
}

/** The Rabat desk, held by the branch manager: a session left open with cash, a card payment and a cheque. */
async function seedRabatOpenSession(ctx: SeedContext): Promise<void> {
  const { ids, today } = ctx;
  const rabat = apiOf(ctx, 'branch_manager');

  const session = await rabat.post('/cash-sessions/open', { cash_desk_id: ids.get('cash_desk', 'rabat'), opening_float_minor: dh(500) });
  ids.set('cash_session', 'rabat_open', session.id);

  await receipt(ctx, rabat, { key: 'amrani_card', booking: 'amrani', method: 'card', amount: dh(10000), payer: 'amrani_hicham', bank_account: 'cards', reference: 'TPE-DEMO-0003' });
  await receipt(ctx, rabat, { key: 'amrani_cash', booking: 'amrani', method: 'cash', amount: dh(4000), payer: 'amrani_sanaa' });
  await receipt(ctx, rabat, {
    key: 'guessous_cheque', booking: 'guessous', method: 'cheque', amount: dh(8000), payer: 'guessous_driss',
    instrument: { no: 'CHQ-DEMO-0000102', bank: 'Banque Populaire Démo', holder: 'Driss Guessous', due_on: today },
  });
  // The Tahiri option takes no money: an advance waits for the confirmation and its payment plan. The Amranis add a little cash.
  await receipt(ctx, rabat, { key: 'amrani_cash_more', booking: 'amrani', method: 'cash', amount: dh(2000), payer: 'amrani_hicham', notes: 'Complément en espèces' });
  await rabat.post(`/cash-sessions/${session.id}/float`, { direction: 'out', amount_minor: dh(300), note: 'Excédent de fond de caisse remis au siège' });
}

/** The two cheques go to the bank on one slip. One clears; the other comes back unpaid and the file's balance reopens. */
async function seedCheques(ctx: SeedContext): Promise<void> {
  const { ids } = ctx;
  const accountant = apiOf(ctx, 'accountant');
  const slip = await accountant.post('/bank-deposits', {
    bank_account_id: ids.get('bank_account', 'main'), kind: 'cheques', payment_ids: [ids.get('payment', 'alaoui_cheque'), ids.get('payment', 'guessous_cheque')], reference: 'REM-DEMO-0001',
  });
  ids.set('bank_deposit', 'cheques', slip.id);
  await accountant.post(`/payments/${ids.get('payment', 'alaoui_cheque')}/instrument-status`, { to: 'cleared' });
  await accountant.post(`/payments/${ids.get('payment', 'guessous_cheque')}/instrument-status`, { to: 'bounced', note: 'Chèque rejeté par la banque : provision insuffisante' });
}

/** After the first session is closed the cashier opens the desk again; this one stays open. */
async function seedCasablancaOpenSession(ctx: SeedContext): Promise<void> {
  const { ids } = ctx;
  const cashier = apiOf(ctx, 'cashier');
  const session = await cashier.post('/cash-sessions/open', { cash_desk_id: ids.get('cash_desk', 'casablanca'), opening_float_minor: dh(1000) });
  ids.set('cash_session', 'casablanca_open', session.id);
  await receipt(ctx, cashier, { key: 'slaoui_cash', booking: 'slaoui', method: 'cash', amount: 'rest', payer: 'slaoui_mehdi' });
  await receipt(ctx, cashier, { key: 'benjelloun_cash', booking: 'benjelloun', method: 'cash', amount: dh(6000), payer: 'benjelloun_khadija' });
}

async function seedExpenses(ctx: SeedContext): Promise<void> {
  const { ids, today } = ctx;
  const accountant = apiOf(ctx, 'accountant');
  const rent = await accountant.post('/expenses', {
    category: 'rent', label: 'Loyer du siège, mois en cours', amount_minor: dh(8500), method: 'transfer', paid_on: addDays(today, -5), bank_account_id: ids.get('bank_account', 'main'), branch_id: ids.get('branch', 'casablanca'),
  });
  ids.set('expense', 'rent', rent.id);
  const ads = await accountant.post('/expenses', {
    category: 'marketing', label: 'Campagne Facebook et Instagram pour la Omra', amount_minor: dh(1200), method: 'card', paid_on: addDays(today, -2), bank_account_id: ids.get('bank_account', 'main'),
    departure_id: ids.get('departure', 'umrah'), notes: 'Trois semaines de diffusion, Casablanca et Rabat',
  });
  ids.set('expense', 'marketing', ads.id);
}

/** A person's invoice for a file paid in full, a company's invoice, and a credit note that takes part of it back. */
async function seedInvoices(ctx: SeedContext): Promise<void> {
  const { ids } = ctx;
  const accountant = apiOf(ctx, 'accountant');
  const person = await accountant.post('/invoices', { booking_id: ids.get('booking', 'elfassi') });
  ids.set('invoice', 'elfassi', person.id);
  const company = await accountant.post('/invoices', { booking_id: ids.get('booking', 'atlas_textile'), notes: 'Bon de commande BC-DEMO-12' });
  ids.set('invoice', 'atlas_textile', company.id);
  const creditNote = await accountant.post(`/invoices/${company.id}/credit-note`, { reason: 'Geste commercial : une croisière sur le Bosphore offerte', amount_minor: dh(550) });
  ids.set('credit_note', 'atlas_textile', creditNote.id);
}

export async function seedMoney(ctx: SeedContext): Promise<void> {
  await seedAccountsAndDesks(ctx);
  await seedPlans(ctx);
  await seedCasablancaClosedSession(ctx);
  await seedBankReceipts(ctx);
  await seedRabatOpenSession(ctx);
  await seedCheques(ctx);
  await seedCasablancaOpenSession(ctx);
  await seedExpenses(ctx);
  await seedInvoices(ctx);
  const { ids } = ctx;
  ctx.log(
    `Argent : ${ids.count('payment')} reçus (espèces, chèque, LCN, virement, carte, versement), ${ids.count('bank_deposit')} remises en banque, ` +
      `${ids.count('cash_session')} sessions de caisse, ${ids.count('expense')} dépenses, ${ids.count('invoice')} factures, ${ids.count('credit_note')} avoir.`,
  );
}
