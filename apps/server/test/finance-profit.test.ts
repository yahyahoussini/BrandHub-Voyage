// Profit reads: the P&L of a departure (budget then actual costs), the margin of a file sold line by line, the profit report.
import { beforeAll, describe, expect, it } from 'vitest';
import { agencyDay, cancelBooking, makeFreeBooking, refusal } from './finance.fixtures';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestBooking, type TestDeparture } from './helpers';

const ADULT = 1_770_000;

/** A commission entry as the commissions module stores it. */
async function entry(a: TestAgency, bookingId: string, amountMinor: number, over: Record<string, unknown> = {}): Promise<void> {
  await a.tenant((db) => db.insert('commission_entry', { booking_id: bookingId, direction: 'payable', basis: 'percent_of_sale', basis_minor: 0, amount_minor: amountMinor, ...over }));
}

async function expense(a: TestAgency, departureId: string, amountMinor: number, over: Record<string, unknown> = {}): Promise<void> {
  await a.tenant((db) => db.insert('expense', { departure_id: departureId, label: 'Pourboires chauffeurs', amount_minor: amountMinor, method: 'transfer', user_id: a.ownerId, ...over }));
}

describe('finance: P&L of a departure', () => {
  let a: TestAgency;
  let dep: TestDeparture;
  let family: TestBooking;
  let url: string;

  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a);
    url = `/departures/${dep.departure.id}`;
    family = await makeBooking(a, dep, [{}, {}]);
    await makeBooking(a, dep, [{}]);
    // Not sold yet: neither revenue nor travellers.
    await makeBooking(a, dep, [{}], { status: 'option' });
    await makeBooking(a, dep, [{}], { status: 'quote' });
    const gone = await makeBooking(a, dep, [{}]);
    await cancelBooking(a, gone.booking.id, 200_000);
    const free = await makeBooking(a, dep, [{}]);
    await cancelBooking(a, free.booking.id, 0);
  });

  it('reads an empty departure as zeros', async () => {
    const empty = await makeDeparture(a);
    const res = await a.api.get(`/departures/${empty.departure.id}/pnl`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      pax_confirmed: 0, beds_confirmed: 0, bookings_confirmed: 0, fill_rate_bp: 0, expenses_mad_minor: 0,
      gross_margin_mad_minor: 0, margin_mad_minor: 0, margin_bp: null, margin_per_pax_mad_minor: null, vat_margin_estimate_mad_minor: 0,
    });
    expect(res.body.revenue.total_mad_minor).toBe(0);
    expect(res.body.break_even.pax).toBeNull();
  });

  it('counts the budget while no actual cost is entered', async () => {
    await a.api.post(`${url}/costs`, { kind: 'flight', label: 'Vols', basis: 'per_pax', unit_cost_minor: 500_000 });
    await a.api.post(`${url}/costs`, { kind: 'hotel', label: 'Hôtels', unit_cost_minor: 1_200_000 });
    await entry(a, family.booking.id, 100_000);
    await entry(a, family.booking.id, 50_000, { status: 'cancelled' });
    // Settled at 600,00 DH, of which 200,00 DH is to be taken back: 400,00 DH really due.
    await entry(a, family.booking.id, 60_000, { status: 'settled' });
    await entry(a, family.booking.id, 20_000, { status: 'cancelled', is_deduction: true });
    await expense(a, dep.departure.id, 30_000);
    await expense(a, dep.departure.id, 99_000, { voided_at: new Date().toISOString(), voided_by: a.ownerId, void_reason: 'Erreur de saisie' });
    await expense(a, dep.departure.id, 77_000, { category: 'commission' });

    const res = await a.api.get(`${url}/pnl`);
    expect(res.status).toBe(200);
    expect(res.body.departure).toMatchObject({ id: dep.departure.id, code: dep.departure.code, currency: 'MAD', capacity: 45 });
    expect(res.body).toMatchObject({ as_of: agencyDay(), pax_confirmed: 3, beds_confirmed: 3, bookings_confirmed: 2, bookings_cancelled_with_fee: 1, fill_rate_bp: 667 });
    expect(res.body.revenue).toEqual({
      currency: 'MAD', fx_rate: 1, sales_minor: 3 * ADULT, cancellation_fees_minor: 200_000, total_minor: 3 * ADULT + 200_000,
      sales_mad_minor: 3 * ADULT, cancellation_fees_mad_minor: 200_000, total_mad_minor: 5_510_000,
    });
    expect(res.body.costs).toMatchObject({ estimated_mad_minor: 2_700_000, actual_mad_minor: 0, effective_mad_minor: 2_700_000 });
    expect(res.body.expenses_mad_minor).toBe(30_000);
    expect(res.body.commissions).toEqual({ payable_minor: 140_000, receivable_minor: 0, payable_mad_minor: 140_000, receivable_mad_minor: 0 });
    expect(res.body.gross_margin_mad_minor).toBe(5_510_000 - 2_700_000 - 30_000);
    expect(res.body.margin_mad_minor).toBe(2_640_000);
    expect(res.body.margin_bp).toBe(4791);
    expect(res.body.margin_per_pax_mad_minor).toBe(880_000);
    expect(res.body.break_even).toEqual({
      pax: 1, fixed_costs_mad_minor: 1_230_000, cancellation_fees_mad_minor: 200_000, average_price_mad_minor: ADULT,
      variable_cost_per_pax_mad_minor: 500_000, commission_per_pax_mad_minor: 46_667, contribution_per_pax_mad_minor: 1_223_333,
    });
    // margin × 20 % / 120 %, named an estimate.
    expect(res.body.vat_margin_rate_bp).toBe(2000);
    expect(res.body.vat_margin_estimate_mad_minor).toBe(440_000);
  });

  it('counts actual costs for a kind as soon as it has any', async () => {
    await a.api.post(`${url}/costs`, { kind: 'flight', label: 'Facture compagnie', unit_cost_minor: 1_650_000, is_actual: true });
    const res = await a.api.get(`${url}/pnl`);
    expect(res.body.costs).toMatchObject({ estimated_mad_minor: 2_700_000, actual_mad_minor: 1_650_000, effective_mad_minor: 2_850_000 });
    expect(res.body.costs.by_kind).toEqual([
      { kind: 'flight', estimated_mad_minor: 1_500_000, actual_mad_minor: 1_650_000, effective_mad_minor: 1_650_000, source: 'actual' },
      { kind: 'hotel', estimated_mad_minor: 1_200_000, actual_mad_minor: 0, effective_mad_minor: 1_200_000, source: 'estimated' },
    ]);
    expect(res.body.margin_mad_minor).toBe(5_510_000 - 2_850_000 - 30_000 - 140_000);
    // The flights are now one bill, not a cost per traveller: nothing varies with the head-count any more.
    expect(res.body.break_even).toMatchObject({ fixed_costs_mad_minor: 2_880_000, variable_cost_per_pax_mad_minor: 0, pax: Math.ceil(2_680_000 / (ADULT - 46_667)) });
  });

  it('reads the agency setting for the VAT estimate and never estimates on a loss', async () => {
    const b = await makeAgency();
    await b.tenant((db) => db.exec(`UPDATE agency SET settings = settings || '{"margin_vat_rate_bp": 1000}'::jsonb WHERE id = $1`, [b.agencyId]));
    const api = (await b.userWithRole('accountant')).api;
    const d = await makeDeparture(b);
    await makeBooking(b, d, [{}]);
    await b.api.post(`/departures/${d.departure.id}/costs`, { kind: 'hotel', label: 'Hôtels', unit_cost_minor: 670_000 });
    const gain = (await api.get(`/departures/${d.departure.id}/pnl`)).body;
    expect(gain.margin_mad_minor).toBe(1_100_000);
    expect(gain).toMatchObject({ vat_margin_rate_bp: 1000, vat_margin_estimate_mad_minor: 100_000 });

    await b.api.post(`/departures/${d.departure.id}/costs`, { kind: 'flight', label: 'Vols', unit_cost_minor: 2_000_000 });
    const loss = (await api.get(`/departures/${d.departure.id}/pnl`)).body;
    expect(loss.margin_mad_minor).toBe(-900_000);
    expect(loss.vat_margin_estimate_mad_minor).toBe(0);
    expect(loss.break_even.pax).toBe(Math.ceil(2_670_000 / ADULT));
  });

  it('converts a departure sold in another currency at the newest rate, and says when there is none', async () => {
    const b = await makeAgency();
    const d = await makeDeparture(b, { currency: 'EUR' });
    await makeBooking(b, d, [{}], { currency: 'EUR' });
    expect(refusal(await b.api.get(`/departures/${d.departure.id}/pnl`))).toEqual([422, 'no_fx_rate']);
    await b.api.post('/fx-rates', { currency: 'EUR', rate_to_mad: 10.5, valid_on: agencyDay(-1) });
    const res = (await b.api.get(`/departures/${d.departure.id}/pnl`)).body;
    expect(res.revenue).toMatchObject({ currency: 'EUR', fx_rate: 10.5, sales_minor: ADULT, total_mad_minor: Math.round(ADULT * 10.5) });
  });

  it('needs departures.costs and stays inside the agency', async () => {
    expect((await (await a.userWithRole('sales_agent')).api.get(`${url}/pnl`)).status).toBe(403);
    expect((await (await a.userWithRole('viewer')).api.get(`${url}/pnl`)).status).toBe(403);
    expect((await (await a.userWithRole('accountant')).api.get(`${url}/pnl`)).status).toBe(200);
    const other = await makeAgency();
    expect(refusal(await other.api.get(`${url}/pnl`))).toEqual([404, 'not_found']);
  });
});

describe('finance: margin of a file sold line by line', () => {
  let a: TestAgency;

  beforeAll(async () => {
    a = await makeAgency();
  });

  it('adds up sale minus cost in dirhams, line by line', async () => {
    const booking = await makeFreeBooking(a, [
      { kind: 'flight', label: 'Billet CMN – JED', total_minor: 450_000, cost_minor: 150_000, cost_currency: 'SAR', fx_rate: 2.6 },
      { kind: 'fee', label: 'Frais de dossier', total_minor: 20_000 },
      { kind: 'hotel', label: 'Nuit annulée', total_minor: 90_000, cost_minor: 80_000, status: 'cancelled' },
    ], { discount_minor: 10_000 });
    expect(booking.total_minor).toBe(460_000);
    await entry(a, booking.id, 15_000);
    await entry(a, booking.id, 5_000, { direction: 'receivable' });

    const res = await a.api.get(`/bookings/${booking.id}/margin`);
    expect(res.status).toBe(200);
    expect(res.body.booking).toMatchObject({ id: booking.id, ref: booking.ref, kind: 'single_service', status: 'confirmed', currency: 'MAD', total_minor: 460_000 });
    expect(res.body.lines.map((l: any) => [l.kind, l.total_minor, l.cost_mad_minor, l.sale_mad_minor, l.margin_mad_minor])).toEqual([
      ['flight', 450_000, 390_000, 450_000, 60_000],
      ['fee', 20_000, 0, 20_000, 20_000],
    ]);
    expect(res.body).toMatchObject({
      fx_rate: 1, sale_minor: 470_000, penalties_minor: 0, discount_minor: 10_000, revenue_mad_minor: 460_000, cost_mad_minor: 390_000,
      gross_margin_mad_minor: 70_000, margin_mad_minor: 60_000, margin_bp: 1304, vat_margin_rate_bp: 2000, vat_margin_estimate_mad_minor: 10_000,
    });
    expect(res.body.commissions).toEqual({ payable_minor: 15_000, receivable_minor: 5_000, payable_mad_minor: 15_000, receivable_mad_minor: 5_000 });
  });

  it('keeps only the fee of a cancelled file', async () => {
    const booking = await makeFreeBooking(a, [{ total_minor: 300_000, cost_minor: 250_000 }]);
    await cancelBooking(a, booking.id, 40_000);
    const res = (await a.api.get(`/bookings/${booking.id}/margin`)).body;
    expect(res).toMatchObject({ sale_minor: 0, penalties_minor: 40_000, revenue_mad_minor: 40_000, cost_mad_minor: 0, gross_margin_mad_minor: 40_000, margin_mad_minor: 40_000 });
  });

  it('sends a seat on a departure to the P&L of its departure', async () => {
    const dep = await makeDeparture(a);
    const seat = await makeBooking(a, dep, [{}]);
    const res = await a.api.get(`/bookings/${seat.booking.id}/margin`);
    expect(refusal(res)).toEqual([422, 'not_a_free_file']);
    expect(res.body.error.details).toMatchObject({ kind: 'umrah', departure_id: dep.departure.id });
  });

  it('needs departures.costs and stays inside the agency', async () => {
    const booking = await makeFreeBooking(a, [{ total_minor: 100_000, cost_minor: 60_000 }]);
    expect((await (await a.userWithRole('sales_agent')).api.get(`/bookings/${booking.id}/margin`)).status).toBe(403);
    expect((await (await a.userWithRole('accountant')).api.get(`/bookings/${booking.id}/margin`)).status).toBe(200);
    const other = await makeAgency();
    expect(refusal(await other.api.get(`/bookings/${booking.id}/margin`))).toEqual([404, 'not_found']);
  });
});

describe('finance: profit report', () => {
  let a: TestAgency;
  let umrah: TestDeparture;
  let tour: TestDeparture;
  const range = `from=${agencyDay(-40)}&to=${agencyDay(100)}`;

  beforeAll(async () => {
    a = await makeAgency();
    umrah = await makeDeparture(a, { departs_on: agencyDay(20), returns_on: agencyDay(34), code: 'OMRA-A' });
    tour = await makeDeparture(a, { kind: 'organised_tour', departs_on: agencyDay(70), returns_on: agencyDay(77), code: 'TURQUIE-B', title: 'Istanbul' });
    // Leaves outside the period.
    const later = await makeDeparture(a, { departs_on: agencyDay(200), returns_on: agencyDay(214) });
    await makeBooking(a, later, [{}]);
    // In the period, but nothing sold and nothing spent.
    await makeDeparture(a, { departs_on: agencyDay(30), returns_on: agencyDay(44) });

    const u1 = await makeBooking(a, umrah, [{}, {}]);
    await a.api.post(`/departures/${umrah.departure.id}/costs`, { kind: 'hotel', label: 'Hôtels', unit_cost_minor: 2_000_000 });
    await entry(a, u1.booking.id, 177_000);
    await expense(a, umrah.departure.id, 40_000);

    await makeBooking(a, tour, [{}], { kind: 'organised_tour' });
    const lost = await makeBooking(a, tour, [{}], { kind: 'organised_tour' });
    await cancelBooking(a, lost.booking.id, 100_000);
    await a.api.post(`/departures/${tour.departure.id}/costs`, { kind: 'flight', label: 'Vols', unit_cost_minor: 900_000 });

    // Two files sold line by line: one travels in the period, the other has no date and counts the day it was confirmed.
    await makeFreeBooking(a, [{ total_minor: 500_000, cost_minor: 420_000 }], { travel_start: agencyDay(20) });
    const visa = await makeFreeBooking(a, [{ kind: 'visa', label: 'Visa seul', total_minor: 150_000, cost_minor: 90_000 }], { kind: 'umrah_service' });
    await entry(a, visa.id, 6_000, { direction: 'receivable' });
    // Outside the period, a quote, and a cancelled file that keeps nothing: none of them counts.
    await makeFreeBooking(a, [{ total_minor: 999_000 }], { travel_start: agencyDay(300) });
    await makeFreeBooking(a, [{ total_minor: 888_000 }], { status: 'quote', confirmed_at: null });
    const dropped = await makeFreeBooking(a, [{ total_minor: 777_000 }]);
    await cancelBooking(a, dropped.id, 0);
  });

  it('lists each departure, then the files sold line by line', async () => {
    const res = await a.api.get(`/reports/profit?${range}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: agencyDay(-40), to: agencyDay(100), group: 'departure', as_of: agencyDay() });
    expect(res.body.items).toEqual([
      {
        key: umrah.departure.id, label: 'OMRA-A · Omra test', departure_id: umrah.departure.id, kind: 'umrah', departs_on: agencyDay(20), bookings: 1, pax: 2,
        revenue_mad_minor: 3_540_000, costs_mad_minor: 2_000_000, expenses_mad_minor: 40_000, commissions_payable_mad_minor: 177_000, commissions_receivable_mad_minor: 0,
        gross_margin_mad_minor: 1_500_000, margin_mad_minor: 1_323_000, margin_bp: 3737,
      },
      {
        key: tour.departure.id, label: 'TURQUIE-B · Istanbul', departure_id: tour.departure.id, kind: 'organised_tour', departs_on: agencyDay(70), bookings: 1, pax: 1,
        revenue_mad_minor: 1_870_000, costs_mad_minor: 900_000, expenses_mad_minor: 0, commissions_payable_mad_minor: 0, commissions_receivable_mad_minor: 0,
        gross_margin_mad_minor: 970_000, margin_mad_minor: 970_000, margin_bp: 5187,
      },
      {
        key: 'free_files', label: null, departure_id: null, kind: null, departs_on: null, bookings: 2, pax: 2,
        revenue_mad_minor: 650_000, costs_mad_minor: 510_000, expenses_mad_minor: 0, commissions_payable_mad_minor: 0, commissions_receivable_mad_minor: 6_000,
        gross_margin_mad_minor: 140_000, margin_mad_minor: 146_000, margin_bp: 2246,
      },
    ]);
    expect(res.body.totals).toEqual({
      bookings: 4, pax: 5, revenue_mad_minor: 6_060_000, costs_mad_minor: 3_410_000, expenses_mad_minor: 40_000, commissions_payable_mad_minor: 177_000,
      commissions_receivable_mad_minor: 6_000, gross_margin_mad_minor: 2_610_000, margin_mad_minor: 2_439_000, margin_bp: 4025,
      vat_margin_rate_bp: 2000, vat_margin_estimate_mad_minor: 406_500,
    });
  });

  it('groups by kind of sale and by month of travel', async () => {
    const kinds = (await a.api.get(`/reports/profit?${range}&group=kind`)).body;
    expect(kinds.items.map((i: any) => [i.key, i.kind, i.revenue_mad_minor, i.margin_mad_minor])).toEqual([
      ['umrah', 'umrah', 3_540_000, 1_323_000],
      ['organised_tour', 'organised_tour', 1_870_000, 970_000],
      ['umrah_service', 'umrah_service', 150_000, 66_000],
      ['single_service', 'single_service', 500_000, 80_000],
    ]);
    expect(kinds.totals.margin_mad_minor).toBe(2_439_000);

    const months = (await a.api.get(`/reports/profit?${range}&group=month`)).body;
    const expected = new Map<string, number>();
    for (const [day, revenue] of [[agencyDay(20), 3_540_000 + 500_000], [agencyDay(70), 1_870_000], [agencyDay(), 150_000]] as const) {
      expected.set(day.slice(0, 7), (expected.get(day.slice(0, 7)) ?? 0) + revenue);
    }
    expect(months.items.map((i: any) => [i.key, i.revenue_mad_minor])).toEqual([...expected.entries()].sort(([x], [y]) => x.localeCompare(y)));
    expect(months.items.every((i: any) => i.label === null && i.departure_id === null && i.kind === null)).toBe(true);
    expect(months.totals.revenue_mad_minor).toBe(6_060_000);
  });

  it('keeps to the period asked for, and to the current year without one', async () => {
    const narrow = (await a.api.get(`/reports/profit?from=${agencyDay(60)}&to=${agencyDay(80)}`)).body;
    expect(narrow.items.map((i: any) => i.key)).toEqual([tour.departure.id]);
    const year = agencyDay().slice(0, 4);
    expect((await a.api.get('/reports/profit')).body).toMatchObject({ from: `${year}-01-01`, to: `${year}-12-31` });
    expect(refusal(await a.api.get(`/reports/profit?from=${agencyDay(2)}&to=${agencyDay(1)}`))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get(`/reports/profit?${range}&group=week`))).toEqual([400, 'validation']);
  });

  it('needs departures.costs, stays inside the agency and inside the branches of the caller', async () => {
    expect((await (await a.userWithRole('sales_agent')).api.get(`/reports/profit?${range}`)).status).toBe(403);
    const other = await makeAgency();
    expect((await other.api.get(`/reports/profit?${range}`)).body.items).toEqual([]);

    const elsewhere = await a.tenant((db) => db.insert('branch', { code: 'FES', name: 'Fès', city: 'Fès' }));
    const far = await makeDeparture(a, { branch_id: elsewhere.id, departs_on: agencyDay(25), returns_on: agencyDay(30) });
    await makeBooking(a, far, [{}], { branch_id: elsewhere.id });
    const local = await a.userWithRole('accountant', { branchId: a.branchId });
    expect((await local.api.get(`/reports/profit?${range}`)).body.items.map((i: any) => i.key)).not.toContain(far.departure.id);
    expect((await a.api.get(`/reports/profit?${range}`)).body.items.map((i: any) => i.key)).toContain(far.departure.id);
  });
});
