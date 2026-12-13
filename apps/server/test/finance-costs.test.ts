// Costs of a departure: budget and actual lines side by side, totals in dirhams, per-traveller lines that follow the bookings.
import { beforeAll, describe, expect, it } from 'vitest';
import { agencyDay, auditActions, makeSupplier, refusal } from './finance.fixtures';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture } from './helpers';

describe('finance: departure costs', () => {
  let a: TestAgency;
  let dep: TestDeparture;
  let base: string;

  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a);
    base = `/departures/${dep.departure.id}/costs`;
    await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.6, valid_on: agencyDay(-5) });
  });

  it('adds budget lines and computes their total in dirhams', async () => {
    const hotel = await makeSupplier(a, { name: 'Hôtel Al Safwa', default_currency: 'SAR' });

    const fixed = await a.api.post(base, { kind: 'guide', label: 'Mourchid', unit_cost_minor: 1_500_000 });
    expect(fixed.status).toBe(200);
    expect(fixed.body).toMatchObject({ kind: 'guide', basis: 'fixed', currency: 'MAD', fx_rate: 1, quantity: 1, total_mad_minor: 1_500_000, is_actual: false });

    // A foreign line without a rate takes the newest recorded one; 40 room-nights at 450,00 SAR.
    const rooms = await a.api.post(base, { kind: 'hotel', label: 'Chambres Makkah', supplier_id: hotel.id, basis: 'per_room_night', unit_cost_minor: 45_000, currency: 'SAR', quantity: 40 });
    expect(rooms.body).toMatchObject({ fx_rate: 2.6, quantity: 40, total_mad_minor: 4_680_000, supplier_id: hotel.id });

    // A given rate wins over the recorded one; half quantities stay exact.
    const visa = await a.api.post(base, { kind: 'visa', label: 'Visas', basis: 'fixed', unit_cost_minor: 30_001, currency: 'SAR', fx_rate: 2.65, quantity: 2.5 });
    expect(visa.body.total_mad_minor).toBe(Math.round(Math.round(30_001 * 2.5) * 2.65));

    const list = await a.api.get(base);
    expect(list.status).toBe(200);
    expect(list.body.departure).toMatchObject({ id: dep.departure.id, code: dep.departure.code });
    expect(list.body.items).toHaveLength(3);
    expect(list.body.items.find((c: any) => c.id === rooms.body.id).supplier_name).toBe('Hôtel Al Safwa');
    expect(list.body.totals.estimated_mad_minor).toBe(1_500_000 + 4_680_000 + visa.body.total_mad_minor);
    expect(list.body.totals.actual_mad_minor).toBe(0);
    expect(list.body.totals.effective_mad_minor).toBe(list.body.totals.estimated_mad_minor);
    expect(await auditActions(a, fixed.body.id)).toEqual(['departure_cost.created']);
  });

  it('refuses a foreign line when no rate is known, and bad input', async () => {
    expect(refusal(await a.api.post(base, { kind: 'flight', label: 'Vols', unit_cost_minor: 100_000, currency: 'USD' }))).toEqual([422, 'no_fx_rate']);
    expect(refusal(await a.api.post(base, { kind: 'cruise', label: 'X', unit_cost_minor: 1 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(base, { kind: 'flight', label: 'Vols', unit_cost_minor: -1 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(base, { kind: 'flight', label: 'Vols', unit_cost_minor: 1, quantity: 1.234 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(base, { kind: 'flight', label: 'Vols', unit_cost_minor: 1, total_mad_minor: 5 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(base, { kind: 'flight', label: 'Vols', unit_cost_minor: 1, supplier_id: '00000000-0000-4000-8000-000000000000' }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.get('/departures/00000000-0000-4000-8000-000000000000/costs'))).toEqual([404, 'not_found']);
  });

  it('corrects a line and recomputes its total; a line of another departure is not found', async () => {
    const line = (await a.api.post(base, { kind: 'transfer', label: 'Bus Djeddah – Makkah', unit_cost_minor: 80_000, currency: 'SAR', quantity: 2 })).body;
    expect(line.total_mad_minor).toBe(416_000);

    const more = await a.api.patch(`${base}/${line.id}`, { quantity: 3 });
    expect(more.status).toBe(200);
    expect(more.body).toMatchObject({ quantity: 3, fx_rate: 2.6, total_mad_minor: 624_000, label: 'Bus Djeddah – Makkah' });

    const rate = await a.api.patch(`${base}/${line.id}`, { fx_rate: 2.7, notes: 'Taux de la banque' });
    expect(rate.body).toMatchObject({ fx_rate: 2.7, total_mad_minor: 648_000, notes: 'Taux de la banque' });

    // Back to dirhams: the rate is 1 again whatever it was.
    const mad = await a.api.patch(`${base}/${line.id}`, { currency: 'MAD', unit_cost_minor: 200_000 });
    expect(mad.body).toMatchObject({ currency: 'MAD', fx_rate: 1, total_mad_minor: 600_000 });
    expect(await auditActions(a, line.id)).toEqual(['departure_cost.created', 'departure_cost.updated', 'departure_cost.updated', 'departure_cost.updated']);

    const elsewhere = await makeDeparture(a);
    expect(refusal(await a.api.patch(`/departures/${elsewhere.departure.id}/costs/${line.id}`, { quantity: 1 }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.del(`/departures/${elsewhere.departure.id}/costs/${line.id}`))).toEqual([404, 'not_found']);

    expect((await a.api.del(`${base}/${line.id}`)).body).toEqual({ ok: true });
    expect(refusal(await a.api.patch(`${base}/${line.id}`, { quantity: 1 }))).toEqual([404, 'not_found']);
    expect((await auditActions(a, line.id)).at(-1)).toBe('departure_cost.deleted');
  });

  it('counts actual lines instead of the budget, kind by kind', async () => {
    const d = await makeDeparture(a);
    const url = `/departures/${d.departure.id}/costs`;
    await a.api.post(url, { kind: 'flight', label: 'Vols budget', unit_cost_minor: 5_000_000 });
    await a.api.post(url, { kind: 'hotel', label: 'Hôtels budget', unit_cost_minor: 8_000_000 });
    let totals = (await a.api.get(url)).body.totals;
    expect(totals).toMatchObject({ estimated_mad_minor: 13_000_000, actual_mad_minor: 0, effective_mad_minor: 13_000_000 });

    // The airline's bill arrives: flights now count at their actual cost, hotels stay on the budget.
    const actual = await a.api.post(url, { kind: 'flight', label: 'Facture RAM', unit_cost_minor: 5_400_000, is_actual: true });
    expect(actual.body.is_actual).toBe(true);
    totals = (await a.api.get(url)).body.totals;
    expect(totals).toMatchObject({ estimated_mad_minor: 13_000_000, actual_mad_minor: 5_400_000, effective_mad_minor: 13_400_000 });
    expect(totals.by_kind).toEqual([
      { kind: 'flight', estimated_mad_minor: 5_000_000, actual_mad_minor: 5_400_000, effective_mad_minor: 5_400_000, source: 'actual' },
      { kind: 'hotel', estimated_mad_minor: 8_000_000, actual_mad_minor: 0, effective_mad_minor: 8_000_000, source: 'estimated' },
    ]);
  });

  it('follows the confirmed travellers on per-traveller budget lines, and is safe to repeat', async () => {
    const d = await makeDeparture(a);
    const url = `/departures/${d.departure.id}/costs`;
    await makeBooking(a, d, [{}, {}]);
    await makeBooking(a, d, [{}], { status: 'option' });

    // Without a quantity a per-traveller line starts at the confirmed travellers: 2 (the option does not count).
    const visa = (await a.api.post(url, { kind: 'visa', label: 'Visa Omra', basis: 'per_pax', unit_cost_minor: 60_000, currency: 'SAR' })).body;
    expect(visa).toMatchObject({ quantity: 2, total_mad_minor: 312_000 });
    const billed = (await a.api.post(url, { kind: 'insurance', label: 'Assurance facturée', basis: 'per_pax', unit_cost_minor: 10_000, quantity: 2, is_actual: true })).body;
    const fixed = (await a.api.post(url, { kind: 'guide', label: 'Guide', unit_cost_minor: 900_000 })).body;

    await makeBooking(a, d, [{}, {}, { pax_type: 'infant' }]);
    const first = await a.api.post(`${url}/recompute`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ updated: 1, pax_confirmed: 5 });
    const byId = (id: string) => first.body.items.find((c: any) => c.id === id);
    expect(byId(visa.id)).toMatchObject({ quantity: 5, total_mad_minor: 780_000 });
    // What a supplier really billed and fixed lines are left alone.
    expect(byId(billed.id)).toMatchObject({ quantity: 2, total_mad_minor: 20_000 });
    expect(byId(fixed.id)).toMatchObject({ quantity: 1, total_mad_minor: 900_000 });
    expect(first.body.totals.effective_mad_minor).toBe(780_000 + 20_000 + 900_000);

    const second = await a.api.post(`${url}/recompute`);
    expect(second.body).toMatchObject({ updated: 0, pax_confirmed: 5 });
    expect((await auditActions(a, d.departure.id)).filter((x) => x === 'departure_cost.recomputed')).toHaveLength(1);
  });

  it('needs departures.costs', async () => {
    const agent = await a.userWithRole('sales_agent');
    expect((await agent.api.get(base)).status).toBe(403);
    expect((await agent.api.post(base, { kind: 'other', label: 'X', unit_cost_minor: 1 })).status).toBe(403);
    expect((await agent.api.post(`${base}/recompute`)).status).toBe(403);
    // A viewer reads every list but not costs.
    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get(base)).status).toBe(403);
    const accountant = await a.userWithRole('accountant');
    expect((await accountant.api.get(base)).status).toBe(200);
    expect((await accountant.api.post(base, { kind: 'other', label: 'Divers', unit_cost_minor: 1_000 })).status).toBe(200);
  });

  it('keeps each agency to its own departures and costs', async () => {
    const line = (await a.api.post(base, { kind: 'meal', label: 'Repas', unit_cost_minor: 50_000 })).body;
    const other = await makeAgency();
    const theirs = await makeDeparture(other);
    expect(refusal(await other.api.get(base))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post(base, { kind: 'meal', label: 'Repas', unit_cost_minor: 1 }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.patch(`/departures/${theirs.departure.id}/costs/${line.id}`, { quantity: 9 }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post(`${base}/recompute`))).toEqual([404, 'not_found']);
  });

  it('hides a departure of another branch from a user limited to their own', async () => {
    const elsewhere = await a.tenant((db) => db.insert('branch', { code: 'TNG', name: 'Tanger', city: 'Tanger' }));
    const far = await makeDeparture(a, { branch_id: elsewhere.id });
    const accountant = await a.userWithRole('accountant', { branchId: a.branchId });
    expect(refusal(await accountant.api.get(`/departures/${far.departure.id}/costs`))).toEqual([404, 'not_found']);
    expect((await a.api.get(`/departures/${far.departure.id}/costs`)).status).toBe(200);
  });
});
