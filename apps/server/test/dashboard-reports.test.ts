// Reports: exact figures from rows written by hand, in JSON and as a spreadsheet file, inside the caller's rights,
// branches and agency.
import { beforeAll, describe, expect, it } from 'vitest';
import { ADULT_MINOR, addBranch, addPayment, addSchedule, agencyDay, hoursFromNow, openCashSession } from './dashboard.fixtures';
import { makeAgency, makeBooking, makeClient, makeDeparture, makePerson, type TestAgency, type TestBooking, type TestDeparture } from './helpers';

const BOM = '﻿';

/** The agency's day of an instant (test agencies are on Africa/Casablanca). */
function dayOf(instant: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
}

function csvLines(body: unknown): string[] {
  expect(typeof body).toBe('string');
  const text = body as string;
  expect(text.startsWith(BOM)).toBe(true);
  expect(text.endsWith('\r\n')).toBe(true);
  return text.slice(1, -2).split('\r\n');
}

describe('reports', () => {
  let a: TestAgency;
  let dep: TestDeparture;
  let fes: any;
  let agent: { userId: string; api: TestAgency['api'] };
  let partner: any;
  let b1: TestBooking;
  let b2: TestBooking;
  let b3: TestBooking;
  let b6: TestBooking;
  const period = `from=${agencyDay(-5)}&to=${agencyDay(0)}`;
  const twoDaysAgo = hoursFromNow(-48);
  const longAgo = hoursFromNow(-24 * 40);

  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a, { departs_on: agencyDay(40), returns_on: agencyDay(54) });
    await makeDeparture(a, { kind: 'organised_tour', title: 'Circuit Istanbul', capacity: null, departs_on: agencyDay(10), returns_on: agencyDay(17) });
    fes = await addBranch(a, 'Agence Fès');
    agent = await a.userWithRole('sales_agent');
    partner = await a.tenant((db) => db.insert('partner', { kind: 'mandoub', name: 'Hassan Mandoub' }));
    const session = await openCashSession(a, a.ownerId, 0);

    // Sold in the period: two Umrah files at the head office, one à la carte file in Fès.
    b1 = await makeBooking(a, dep, [{ first_name: 'Khadija', last_name: 'Amrani', phone: '0661000001' }, {}]);
    b2 = await makeBooking(a, dep, [{ first_name: 'Driss', last_name: 'Kettani' }], { discount_minor: 50_000, sales_user_id: agent.userId, partner_id: partner.id });
    b6 = await makeBooking(a, dep, [{ first_name: 'Hamid', last_name: 'Fassi' }], { kind: 'alacarte', departure_id: null, branch_id: fes.id });
    // Not sales of the period: confirmed twenty days ago, cancelled, still an option.
    b3 = await makeBooking(a, dep, [{ first_name: 'Naima', last_name: 'Alaoui' }], { confirmed_at: hoursFromNow(-24 * 20) });
    await makeBooking(a, dep, [{}], { status: 'cancelled', cancelled_at: new Date().toISOString(), cancel_reason: 'Annulation client' });
    await makeBooking(a, dep, [{}], { status: 'option', confirmed_at: null, option_expires_at: hoursFromNow(30) });

    // b1: 5 000 paid on a first instalment 40 days late, a second one 3 days late, the rest not due.
    const first = await addSchedule(a, b1.booking.id, 1, agencyDay(-40), 1_000_000);
    await addSchedule(a, b1.booking.id, 2, agencyDay(-3), 540_000);
    await addSchedule(a, b1.booking.id, 3, agencyDay(20), 2_000_000);
    await addPayment(a, { booking_id: b1.booking.id, schedule_id: first.id, amount_minor: 200_000, method: 'cash', stamp_duty_minor: 500, cash_session_id: session.id });
    await addPayment(a, { booking_id: b1.booking.id, schedule_id: first.id, amount_minor: 300_000, method: 'transfer' });
    // b2: no payment plan; cash and a cheque two days ago.
    await addPayment(a, { booking_id: b2.booking.id, amount_minor: 100_000, method: 'cash', stamp_duty_minor: 250, cash_session_id: session.id, received_at: twoDaysAgo });
    await addPayment(a, {
      booking_id: b2.booking.id, amount_minor: 400_000, method: 'cheque', received_at: twoDaysAgo,
      instrument_no: 'CHQ-100', instrument_bank: 'Banque Populaire', instrument_holder: 'Driss Kettani', instrument_due_on: agencyDay(12), instrument_status: 'in_hand',
    });
    // b3: one instalment 70 days late, 500 paid on it 40 days ago.
    const only = await addSchedule(a, b3.booking.id, 1, agencyDay(-70), ADULT_MINOR);
    await addPayment(a, { booking_id: b3.booking.id, schedule_id: only.id, amount_minor: 50_000, method: 'cash', stamp_duty_minor: 125, cash_session_id: session.id, received_at: longAgo });
    // b6 (Fès): a plan larger than the file, 10 days late; a card payment placed on no instalment.
    await addSchedule(a, b6.booking.id, 1, agencyDay(-10), 2_000_000);
    await addPayment(a, { booking_id: b6.booking.id, amount_minor: 250_000, method: 'card', branch_id: fes.id });
    // What never counts: a cheque that came back unpaid and a voided receipt.
    await addPayment(a, {
      booking_id: b1.booking.id, amount_minor: 150_000, method: 'cheque',
      instrument_no: 'CHQ-101', instrument_bank: 'CIH', instrument_holder: 'Khadija Amrani', instrument_due_on: agencyDay(2), instrument_status: 'bounced',
    });
    await addPayment(a, { booking_id: b1.booking.id, amount_minor: 90_000, method: 'cash', stamp_duty_minor: 225, cash_session_id: session.id, status: 'void', void_reason: 'Erreur de saisie', voided_by: a.ownerId, voided_at: new Date().toISOString() });
  });

  it('is closed to people without reports.read', async () => {
    const anonymous = makeClient(a.app);
    for (const url of ['/reports/sales', '/reports/receipts', '/reports/customer-balances', '/reports/departures-fill', '/reports/cash-over-threshold', '/reports/stamp-duty']) {
      expect((await anonymous.get(url)).status, url).toBe(401);
      expect((await agent.api.get(url)).status, url).toBe(403);
      expect((await agent.api.get(`${url}?format=csv`)).status, url).toBe(403);
      expect((await a.api.get(url)).status, url).toBe(200);
    }
  });

  it('validates the period and the options', async () => {
    expect((await a.api.get(`/reports/sales?from=${agencyDay(-5)}`)).status).toBe(400);
    expect((await a.api.get(`/reports/receipts?to=${agencyDay(0)}`)).status).toBe(400);
    expect((await a.api.get(`/reports/sales?from=${agencyDay(0)}&to=${agencyDay(-1)}`)).status).toBe(400);
    expect((await a.api.get('/reports/sales?from=2026-02-30&to=2026-03-01')).status).toBe(400);
    expect((await a.api.get(`/reports/sales?${period}&group=colour`)).status).toBe(400);
    expect((await a.api.get(`/reports/sales?${period}&format=pdf`)).status).toBe(400);
    expect((await a.api.get('/reports/customer-balances?branch_id=fes')).status).toBe(400);
    expect((await a.api.get('/reports/departures-fill?kind=cruise')).status).toBe(400);
  });

  it('reports sales by kind with exact figures, in JSON and as a spreadsheet file', async () => {
    const json = await a.api.get(`/reports/sales?${period}&group=kind`);
    expect(json.status).toBe(200);
    expect(json.body).toEqual({
      from: agencyDay(-5),
      to: agencyDay(0),
      group: 'kind',
      items: [
        { key: 'umrah', label: 'umrah', currency: 'MAD', files: 2, travellers: 3, amount_minor: 3 * ADULT_MINOR - 50_000, discount_minor: 50_000 },
        { key: 'alacarte', label: 'alacarte', currency: 'MAD', files: 1, travellers: 1, amount_minor: ADULT_MINOR, discount_minor: 0 },
      ],
      totals: [{ currency: 'MAD', files: 3, travellers: 4, amount_minor: 4 * ADULT_MINOR - 50_000, discount_minor: 50_000 }],
    });

    const raw = await a.app.inject({ method: 'GET', url: `/api/reports/sales?${period}&group=kind&format=csv`, headers: { cookie: a.api.cookie } });
    expect(raw.statusCode).toBe(200);
    expect(raw.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(raw.headers['content-disposition']).toContain(`filename="ventes_${agencyDay(-5)}_${agencyDay(0)}.csv"`);
    expect(raw.body).toBe(
      `${BOM}Type;Devise;Dossiers;Voyageurs;Montant;Remises\r\n` +
        'Omra;MAD;2;3;52600,00;500,00\r\n' +
        'À la carte;MAD;1;1;17700,00;0,00\r\n' +
        'Total;MAD;3;4;70300,00;500,00\r\n',
    );
  });

  it('groups sales by day, month, seller, partner, branch and departure', async () => {
    const by = async (group: string, extra = '') => {
      const res = await a.api.get(`/reports/sales?${period}&group=${group}${extra}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.items.map((r: any) => [r.key, r.label, r.files, r.travellers, r.amount_minor]);
    };
    const umrah = 3 * ADULT_MINOR - 50_000;
    expect(await by('day')).toEqual([[agencyDay(0), agencyDay(0), 3, 4, umrah + ADULT_MINOR]]);
    expect(await by('month')).toEqual([[agencyDay(0).slice(0, 7), agencyDay(0).slice(0, 7), 3, 4, umrah + ADULT_MINOR]]);
    expect(await by('sales_user')).toEqual([
      [a.ownerId, 'Propriétaire Test', 2, 3, 3 * ADULT_MINOR],
      [agent.userId, 'Test sales_agent', 1, 1, ADULT_MINOR - 50_000],
    ]);
    expect(await by('partner')).toEqual([
      [null, null, 2, 3, 3 * ADULT_MINOR],
      [partner.id, 'Hassan Mandoub', 1, 1, ADULT_MINOR - 50_000],
    ]);
    expect(await by('branch')).toEqual([
      [a.branchId, expect.any(String), 2, 3, umrah],
      [fes.id, 'Agence Fès', 1, 1, ADULT_MINOR],
    ]);
    expect(await by('departure')).toEqual([
      [dep.departure.id, `${dep.departure.code} — Omra test`, 2, 3, umrah],
      [null, null, 1, 1, ADULT_MINOR],
    ]);
    // Filters narrow the same figures.
    expect(await by('kind', '&kind=alacarte')).toEqual([['alacarte', 'alacarte', 1, 1, ADULT_MINOR]]);
    expect(await by('kind', `&sales_user_id=${agent.userId}`)).toEqual([['umrah', 'umrah', 1, 1, ADULT_MINOR - 50_000]]);
    expect(await by('kind', `&partner_id=${partner.id}`)).toEqual([['umrah', 'umrah', 1, 1, ADULT_MINOR - 50_000]]);
    expect(await by('kind', `&departure_id=${dep.departure.id}`)).toEqual([['umrah', 'umrah', 2, 3, umrah]]);
    expect(await by('kind', `&branch_id=${fes.id}`)).toEqual([['alacarte', 'alacarte', 1, 1, ADULT_MINOR]]);
    // A wider period takes in the file confirmed twenty days ago; the cancelled file and the option never count.
    const wide = await a.api.get(`/reports/sales?from=${agencyDay(-30)}&to=${agencyDay(0)}&group=kind`);
    expect(wide.body.totals).toEqual([{ currency: 'MAD', files: 4, travellers: 5, amount_minor: 5 * ADULT_MINOR - 50_000, discount_minor: 50_000 }]);

    const csv = csvLines((await a.api.get(`/reports/sales?${period}&group=partner&format=csv`)).body);
    expect(csv).toEqual(['Partenaire;Devise;Dossiers;Voyageurs;Montant;Remises', '(vente directe);MAD;2;3;53100,00;0,00', 'Hassan Mandoub;MAD;1;1;17200,00;500,00', 'Total;MAD;3;4;70300,00;500,00']);
  });

  it('reports receipts by day and method with the stamp duty', async () => {
    const res = await a.api.get(`/reports/receipts?${period}`);
    expect(res.status).toBe(200);
    const earlier = dayOf(twoDaysAgo);
    expect(res.body).toEqual({
      from: agencyDay(-5),
      to: agencyDay(0),
      items: [
        { day: earlier, method: 'cash', currency: 'MAD', count: 1, amount_minor: 100_000, stamp_duty_minor: 250, collected_minor: 100_250 },
        { day: earlier, method: 'cheque', currency: 'MAD', count: 1, amount_minor: 400_000, stamp_duty_minor: 0, collected_minor: 400_000 },
        { day: agencyDay(0), method: 'card', currency: 'MAD', count: 1, amount_minor: 250_000, stamp_duty_minor: 0, collected_minor: 250_000 },
        { day: agencyDay(0), method: 'cash', currency: 'MAD', count: 1, amount_minor: 200_000, stamp_duty_minor: 500, collected_minor: 200_500 },
        { day: agencyDay(0), method: 'transfer', currency: 'MAD', count: 1, amount_minor: 300_000, stamp_duty_minor: 0, collected_minor: 300_000 },
      ],
      totals: [{ currency: 'MAD', count: 5, amount_minor: 1_250_000, stamp_duty_minor: 750, collected_minor: 1_250_750 }],
    });
    expect(csvLines((await a.api.get(`/reports/receipts?${period}&format=csv`)).body)).toEqual([
      'Jour;Mode;Devise;Reçus;Montant;Droit de timbre;Total encaissé',
      `${earlier};Espèces;MAD;1;1000,00;2,50;1002,50`,
      `${earlier};Chèque;MAD;1;4000,00;0,00;4000,00`,
      `${agencyDay(0)};Carte bancaire;MAD;1;2500,00;0,00;2500,00`,
      `${agencyDay(0)};Espèces;MAD;1;2000,00;5,00;2005,00`,
      `${agencyDay(0)};Virement;MAD;1;3000,00;0,00;3000,00`,
      'Total;;MAD;5;12500,00;7,50;12507,50',
    ]);
    // One day only, one branch only.
    const today = await a.api.get(`/reports/receipts?from=${agencyDay(0)}&to=${agencyDay(0)}&branch_id=${fes.id}`);
    expect(today.body.items).toEqual([{ day: agencyDay(0), method: 'card', currency: 'MAD', count: 1, amount_minor: 250_000, stamp_duty_minor: 0, collected_minor: 250_000 }]);
  });

  it('ages what customers owe, and the columns add up to each balance', async () => {
    const res = await a.api.get('/reports/customer-balances');
    expect(res.status).toBe(200);
    expect(res.body.as_of).toBe(agencyDay(0));
    const lines = res.body.items.map((r: any) => ({
      ref: r.ref, balance: r.balance_minor, not_due: r.not_due_minor, d7: r.late_1_7_minor, d30: r.late_8_30_minor, d60: r.late_31_60_minor, over: r.late_over_60_minor,
      late: r.late_minor, oldest: r.oldest_due_on, days: r.days_late,
    }));
    expect(lines).toEqual([
      { ref: b3.booking.ref, balance: 1_720_000, not_due: 0, d7: 0, d30: 0, d60: 0, over: 1_720_000, late: 1_720_000, oldest: agencyDay(-70), days: 70 },
      { ref: b1.booking.ref, balance: 3_040_000, not_due: 2_000_000, d7: 540_000, d30: 0, d60: 500_000, over: 0, late: 1_040_000, oldest: agencyDay(-40), days: 40 },
      // The plan says 20 000 are late, the file only owes 15 200: the report never shows more than the balance.
      { ref: b6.booking.ref, balance: 1_520_000, not_due: 0, d7: 0, d30: 1_520_000, d60: 0, over: 0, late: 1_520_000, oldest: agencyDay(-10), days: 10 },
      // No payment plan: nothing is late.
      { ref: b2.booking.ref, balance: 1_220_000, not_due: 1_220_000, d7: 0, d30: 0, d60: 0, over: 0, late: 0, oldest: null, days: 0 },
    ]);
    expect(res.body.items[1]).toMatchObject({
      booking_id: b1.booking.id, kind: 'umrah', status: 'confirmed', branch_id: a.branchId, currency: 'MAD', departure_code: dep.departure.code,
      customer_name: 'Khadija Amrani', customer_phone: '0661000001', sales_user_name: 'Propriétaire Test', total_minor: 2 * ADULT_MINOR, paid_minor: 500_000, refunded_minor: 0,
    });
    expect(res.body.items[1]).not.toHaveProperty('lines');
    expect(res.body.totals).toEqual([
      { currency: 'MAD', balance_minor: 7_500_000, not_due_minor: 3_220_000, late_1_7_minor: 540_000, late_8_30_minor: 1_520_000, late_31_60_minor: 500_000, late_over_60_minor: 1_720_000, late_minor: 4_280_000, files: 4 },
    ]);

    const late = await a.api.get('/reports/customer-balances?late_only=true');
    expect(late.body.items.map((r: any) => r.ref)).toEqual([b3.booking.ref, b1.booking.ref, b6.booking.ref]);
    const ofDeparture = await a.api.get(`/reports/customer-balances?departure_id=${dep.departure.id}`);
    expect(ofDeparture.body.items.map((r: any) => r.ref)).toEqual([b3.booking.ref, b1.booking.ref, b2.booking.ref]);

    const csv = csvLines((await a.api.get('/reports/customer-balances?format=csv')).body);
    expect(csv).toHaveLength(6);
    expect(csv[0]).toBe('Dossier;Client;Téléphone;Départ;Date de voyage;Statut;Vendeur;Devise;Total;Payé;Reste dû;Non échu;1 à 7 j;8 à 30 j;31 à 60 j;Plus de 60 j;Plus ancienne échéance;Jours de retard');
    expect(csv[2]).toBe(
      `${b1.booking.ref};Khadija Amrani;0661000001;${dep.departure.code};${agencyDay(40)};Confirmé;Propriétaire Test;MAD;35400,00;5000,00;30400,00;20000,00;5400,00;0,00;5000,00;0,00;${agencyDay(-40)};40`,
    );
    expect(csv[5]).toBe('Total;;;;;;;MAD;;;75000,00;32200,00;5400,00;15200,00;5000,00;17200,00;;');
  });

  it('opens the same balances to whoever collects payments, searched and cut into pages', async () => {
    const report = (await a.api.get('/reports/customer-balances')).body;
    const page = await a.api.get('/customer-balances');
    expect(page.status).toBe(200);
    // One reading behind the report and the page: the same lines in the same order, the same sums, the same day.
    expect(page.body).toEqual({ as_of: report.as_of, items: report.items, total: 4, totals: report.totals });
    const refs = async (query: string, api = a.api): Promise<string[]> => {
      const res = await api.get(`/customer-balances${query}`);
      expect(res.status, query).toBe(200);
      return res.body.items.map((r: any) => r.ref);
    };

    // A sales agent and a cashier hold payments.read, not reports.read: the page is theirs, the report is not.
    const cashier = await a.userWithRole('cashier');
    expect(await refs('', agent.api)).toEqual([b3.booking.ref, b1.booking.ref, b6.booking.ref, b2.booking.ref]);
    expect(await refs('', cashier.api)).toHaveLength(4);
    expect((await agent.api.get('/reports/customer-balances')).status).toBe(403);
    expect((await cashier.api.get('/reports/customer-balances')).status).toBe(403);
    // Someone who reads neither payments nor reports does not see what customers owe.
    const operations = await a.userWithRole('operations');
    expect((await operations.api.get('/customer-balances')).status).toBe(403);
    expect((await makeClient(a.app).get('/customer-balances')).status).toBe(401);

    // By seller, by departure, by branch.
    const mine = await a.api.get(`/customer-balances?sales_user_id=${agent.userId}`);
    expect(mine.body.items.map((r: any) => [r.ref, r.sales_user_name, r.customer_name])).toEqual([[b2.booking.ref, 'Test sales_agent', 'Driss Kettani']]);
    expect(mine.body.total).toBe(1);
    expect(mine.body.totals).toEqual([
      { currency: 'MAD', files: 1, balance_minor: 1_220_000, not_due_minor: 1_220_000, late_1_7_minor: 0, late_8_30_minor: 0, late_31_60_minor: 0, late_over_60_minor: 0, late_minor: 0 },
    ]);
    expect(await refs(`?sales_user_id=${a.ownerId}`)).toEqual([b3.booking.ref, b1.booking.ref, b6.booking.ref]);
    expect(await refs(`?departure_id=${dep.departure.id}`)).toEqual([b3.booking.ref, b1.booking.ref, b2.booking.ref]);
    expect(await refs(`?branch_id=${fes.id}`)).toEqual([b6.booking.ref]);

    // By file reference, customer name, phone or departure code, whatever the case.
    expect(await refs('?q=amrani')).toEqual([b1.booking.ref]);
    expect(await refs('?q=KHADIJA%20am')).toEqual([b1.booking.ref]);
    expect(await refs('?q=0661000001')).toEqual([b1.booking.ref]);
    expect(await refs(`?q=${encodeURIComponent(b6.booking.ref.toLowerCase())}`)).toEqual([b6.booking.ref]);
    expect(await refs(`?q=${encodeURIComponent(dep.departure.code.toLowerCase())}`)).toEqual([b3.booking.ref, b1.booking.ref, b2.booking.ref]);
    expect(await refs('?q=100%25')).toEqual([]);

    // Only what is late: the sums follow the filter.
    const late = await a.api.get('/customer-balances?late_only=true');
    expect(late.body.items.map((r: any) => r.ref)).toEqual([b3.booking.ref, b1.booking.ref, b6.booking.ref]);
    expect(late.body.total).toBe(3);
    expect(late.body.totals).toEqual([
      { currency: 'MAD', files: 3, balance_minor: 6_280_000, not_due_minor: 2_000_000, late_1_7_minor: 540_000, late_8_30_minor: 1_520_000, late_31_60_minor: 500_000, late_over_60_minor: 1_720_000, late_minor: 4_280_000 },
    ]);

    // A page shows a part of the list; the count and the sums speak of the whole list.
    const second = await a.api.get('/customer-balances?limit=2&offset=1');
    expect(second.body.items.map((r: any) => r.ref)).toEqual([b1.booking.ref, b6.booking.ref]);
    expect(second.body.total).toBe(4);
    expect(second.body.totals).toEqual(report.totals);
    expect((await a.api.get('/customer-balances?offset=10')).body).toMatchObject({ items: [], total: 4 });

    for (const bad of ['?sales_user_id=moi', '?branch_id=fes', '?late_only=maybe', '?limit=0', '?limit=501', '?offset=-1']) {
      expect((await a.api.get(`/customer-balances${bad}`)).status, bad).toBe(400);
    }

    // Inside the caller's branches and agency.
    const fesCashier = await a.userWithRole('cashier', { branchId: fes.id });
    const theirs = await fesCashier.api.get('/customer-balances');
    expect(theirs.body.items.map((r: any) => r.ref)).toEqual([b6.booking.ref]);
    expect(theirs.body.totals).toMatchObject([{ currency: 'MAD', files: 1, balance_minor: 1_520_000, late_minor: 1_520_000 }]);
    expect((await fesCashier.api.get(`/customer-balances?branch_id=${a.branchId}`)).body).toMatchObject({ items: [], total: 0, totals: [] });
    const elsewhere = await makeAgency();
    expect((await elsewhere.api.get('/customer-balances')).body).toEqual({ as_of: agencyDay(0), items: [], total: 0, totals: [] });
  });

  it('reports how full the coming departures are', async () => {
    const res = await a.api.get('/reports/departures-fill');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: agencyDay(0), to: agencyDay(90) });
    expect(res.body.items.map((d: any) => [d.title, d.capacity, d.pax_confirmed, d.beds_confirmed, d.beds_option_held, d.seats_taken, d.seats_left, d.fill_rate_bp])).toEqual([
      ['Circuit Istanbul', null, 0, 0, 0, 0, null, null],
      // b1 (2), b2 and b3 are sold; one option still holds a seat; the cancelled file holds none.
      ['Omra test', 45, 4, 4, 1, 5, 40, 1111],
    ]);
    expect(res.body.totals).toEqual({ departures: 2, capacity: 45, seats_taken: 5, seats_left: 40, fill_rate_bp: 1111, pax_confirmed: 4, beds_confirmed: 4, beds_option_held: 1 });
    expect(res.body.items[1]).not.toHaveProperty('sold_minor');

    expect((await a.api.get('/reports/departures-fill?kind=umrah')).body.items).toHaveLength(1);
    expect((await a.api.get(`/reports/departures-fill?from=${agencyDay(0)}&to=${agencyDay(20)}`)).body.items.map((d: any) => d.title)).toEqual(['Circuit Istanbul']);
    const csv = csvLines((await a.api.get('/reports/departures-fill?format=csv')).body);
    expect(csv[0]).toBe('Code;Départ;Type;Statut;Agence;Date de départ;Date de retour;Capacité;Voyageurs confirmés;Places vendues;Places en option;Places restantes;Remplissage (%)');
    expect(csv[2]).toBe(`${dep.departure.code};Omra test;Omra;Ouvert;;${agencyDay(40)};${agencyDay(54)};45;4;4;1;40;11,1`);
    expect(csv[3]).toBe('Total;;;;;;;45;4;4;1;40;11,1');
  });

  it('reports the stamp duty collected each month', async () => {
    const res = await a.api.get(`/reports/stamp-duty?from=${agencyDay(-60)}&to=${agencyDay(0)}`);
    expect(res.status).toBe(200);
    const expected = new Map<string, { month: string; currency: string; receipts: number; cash_minor: number; stamp_duty_minor: number }>();
    for (const [at, cash, duty] of [[longAgo, 50_000, 125], [twoDaysAgo, 100_000, 250], [new Date().toISOString(), 200_000, 500]] as const) {
      const month = dayOf(at).slice(0, 7);
      const line = expected.get(month) ?? { month, currency: 'MAD', receipts: 0, cash_minor: 0, stamp_duty_minor: 0 };
      expected.set(month, { ...line, receipts: line.receipts + 1, cash_minor: line.cash_minor + cash, stamp_duty_minor: line.stamp_duty_minor + duty });
    }
    expect(res.body.items).toEqual([...expected.values()]);
    expect(res.body.totals).toEqual([{ currency: 'MAD', receipts: 3, cash_minor: 350_000, stamp_duty_minor: 875 }]);
    const csv = csvLines((await a.api.get(`/reports/stamp-duty?from=${agencyDay(-60)}&to=${agencyDay(0)}&format=csv`)).body);
    expect(csv[0]).toBe('Mois;Devise;Reçus en espèces;Espèces encaissées;Droit de timbre');
    expect(csv[csv.length - 1]).toBe('Total;MAD;3;3500,00;8,75');
  });

  it('keeps every report inside the caller\'s branches', async () => {
    const manager = await a.userWithRole('branch_manager', { branchId: fes.id });
    const sales = await manager.api.get(`/reports/sales?${period}&group=kind`);
    expect(sales.body.totals).toEqual([{ currency: 'MAD', files: 1, travellers: 1, amount_minor: ADULT_MINOR, discount_minor: 0 }]);
    const receipts = await manager.api.get(`/reports/receipts?${period}`);
    expect(receipts.body.totals).toEqual([{ currency: 'MAD', count: 1, amount_minor: 250_000, stamp_duty_minor: 0, collected_minor: 250_000 }]);
    const balances = await manager.api.get('/reports/customer-balances');
    expect(balances.body.items.map((r: any) => r.ref)).toEqual([b6.booking.ref]);
    expect((await manager.api.get(`/reports/stamp-duty?from=${agencyDay(-60)}&to=${agencyDay(0)}`)).body).toMatchObject({ items: [], totals: [] });
    // Asking for a branch that is not theirs answers nothing rather than someone else's figures.
    const other = await manager.api.get(`/reports/sales?${period}&branch_id=${a.branchId}`);
    expect(other.body).toMatchObject({ items: [], totals: [] });
  });

  it('lists the payers whose cash on one file reached the alert threshold', async () => {
    const c = await makeAgency({ tradeName: 'Agence Espèces' });
    const cdep = await makeDeparture(c);
    const session = await openCashSession(c, c.ownerId, 0);
    const file = await makeBooking(c, cdep, [{}, {}]);
    const other = await makeBooking(c, cdep, [{}, {}]);
    const known = await makePerson(c, { first_name: 'Latifa', last_name: 'Berrada', cin: 'A123456' });
    const cash = { method: 'cash', cash_session_id: session.id };
    // The same payer typed two ways: 12 000 three days ago, 9 000 today → 21 000, over the 20 000 threshold today.
    await addPayment(c, { ...cash, booking_id: file.booking.id, amount_minor: 1_200_000, stamp_duty_minor: 3000, payer_name: 'Driss Kettani', received_at: hoursFromNow(-72) });
    const second = await addPayment(c, { ...cash, booking_id: file.booking.id, amount_minor: 900_000, stamp_duty_minor: 2250, payer_name: '  DRISS kettani ' });
    // A known person, in one receipt of 25 000, ten days ago, on another file.
    const big = await addPayment(c, { ...cash, booking_id: other.booking.id, amount_minor: 2_500_000, stamp_duty_minor: 6250, payer_person_id: known.id, payer_name: 'Latifa Berrada', received_at: hoursFromNow(-240) });
    // Below the threshold, not cash, or voided: not listed.
    await addPayment(c, { ...cash, booking_id: other.booking.id, amount_minor: 1_000_000, stamp_duty_minor: 2500, payer_name: 'Petit Payeur' });
    await addPayment(c, { booking_id: file.booking.id, amount_minor: 1_400_000, method: 'transfer', payer_name: 'Gros Virement', allocated_minor: 1_400_000 });
    await addPayment(c, { ...cash, booking_id: file.booking.id, amount_minor: 30_000, payer_name: 'Reçu Annulé', status: 'void', void_reason: 'Erreur', voided_by: c.ownerId, voided_at: new Date().toISOString() });

    const recent = await c.api.get(`/reports/cash-over-threshold?from=${agencyDay(-5)}&to=${agencyDay(0)}`);
    expect(recent.status, JSON.stringify(recent.body)).toBe(200);
    expect(recent.body).toMatchObject({ from: agencyDay(-5), to: agencyDay(0), threshold_minor: 2_000_000 });
    expect(recent.body.items).toHaveLength(1);
    expect(recent.body.items[0]).toMatchObject({
      booking_id: file.booking.id, booking_ref: file.booking.ref, booking_kind: 'umrah', booking_status: 'confirmed', branch_id: c.branchId, currency: 'MAD',
      payer_person_id: null, payer_name: 'DRISS kettani', payer_cin: null, cash_minor: 2_100_000, receipts: 2,
    });
    expect(new Date(recent.body.items[0].reached_at).toISOString()).toBe(new Date(second.received_at).toISOString());

    const wider = await c.api.get(`/reports/cash-over-threshold?from=${agencyDay(-15)}&to=${agencyDay(0)}`);
    expect(wider.body.items.map((r: any) => [r.payer_name, r.payer_cin, r.cash_minor, r.receipts])).toEqual([
      ['DRISS kettani', null, 2_100_000, 2],
      ['Latifa Berrada', 'A123456', 2_500_000, 1],
    ]);
    expect(new Date(wider.body.items[1].reached_at).toISOString()).toBe(new Date(big.received_at).toISOString());

    const csv = csvLines((await c.api.get(`/reports/cash-over-threshold?from=${agencyDay(-15)}&to=${agencyDay(0)}&format=csv`)).body);
    expect(csv[0]).toBe('Payeur;CIN;Dossier;Devise;Espèces reçues;Seuil;Reçus;Seuil atteint le;Dernier reçu le');
    expect(csv).toHaveLength(3);
    expect(csv[2]).toContain(`Latifa Berrada;A123456;${other.booking.ref};MAD;25000,00;20000,00;1;`);

    // A name written to be run by a spreadsheet is neutralised and quoted in the file.
    await makeDeparture(c, { title: '=SUM(A1:A9);"x"', departs_on: agencyDay(3), returns_on: agencyDay(9) });
    const fill = csvLines((await c.api.get('/reports/departures-fill?format=csv')).body);
    expect(fill[1]).toContain(`;"'=SUM(A1:A9);""x""";Omra;Ouvert;`);

    // With the alert switched off there is no threshold to reach.
    await c.tenant((db) => db.exec(`UPDATE agency SET settings = settings || '{"cash_alert_minor": 0}'::jsonb WHERE id = $1`, [c.agencyId]));
    const off = await c.api.get(`/reports/cash-over-threshold?from=${agencyDay(-15)}&to=${agencyDay(0)}`);
    expect(off.body).toMatchObject({ threshold_minor: 0, items: [] });

    // And this agency sees nothing of the first one.
    const sales = await c.api.get(`/reports/sales?${period}&group=kind`);
    expect(sales.body.totals).toEqual([{ currency: 'MAD', files: 2, travellers: 4, amount_minor: 4 * ADULT_MINOR, discount_minor: 0 }]);
    expect((await c.api.get('/reports/customer-balances')).body.items.map((r: any) => r.ref).sort()).toEqual([file.booking.ref, other.booking.ref].sort());
    expect((await a.api.get(`/reports/cash-over-threshold?from=${agencyDay(-15)}&to=${agencyDay(0)}`)).body.items).toEqual([]);
  });
});
