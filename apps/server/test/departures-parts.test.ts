// What a departure is made of: tiers, stays, flights, the price grid, extras, room inventory, staff.
import { describe, expect, it } from 'vitest';
import { makeAgency, makeBooking, makeDeparture, makePerson, type TestAgency } from './helpers';
import { addTier, at, auditActions, day, draftDeparture, refusal, sellableDraft, setStatus } from './departures.fixtures';

const UNKNOWN_ID = '7f1c2a50-0000-4000-8000-000000000001';

async function makeHotel(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) => db.insert('hotel', { name: 'Hôtel Test', city: 'Makkah', country: 'SA', stars: 4, distance_m: 350, ...over }));
}

describe('tiers', () => {
  it('adds, changes, lists and deletes tiers', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const eco = await a.api.post(`/departures/${dep.id}/tiers`, { code: 'eco', name: 'Économique', description: '' });
    expect(eco.status).toBe(200);
    expect(eco.body).toMatchObject({ departure_id: dep.id, code: 'ECO', name: 'Économique', description: null, sort_order: 1 });
    const conf = await a.api.post(`/departures/${dep.id}/tiers`, { code: 'CONF', name: 'Confort' });
    expect(conf.body.sort_order).toBe(2);
    expect(refusal(await a.api.post(`/departures/${dep.id}/tiers`, { code: 'Eco', name: 'Autre' }))).toEqual([409, 'duplicate']);
    expect(refusal(await a.api.post(`/departures/${dep.id}/tiers`, { code: 'VIP' }))).toEqual([400, 'validation']);

    const patched = await a.api.patch(`/departures/${dep.id}/tiers/${conf.body.id}`, { name: 'Confort plus', sort_order: 0 });
    expect(patched.body).toMatchObject({ code: 'CONF', name: 'Confort plus', sort_order: 0 });
    expect(refusal(await a.api.patch(`/departures/${dep.id}/tiers/${conf.body.id}`, { code: 'ECO' }))).toEqual([409, 'duplicate']);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/tiers/${UNKNOWN_ID}`, { name: 'X' }))).toEqual([404, 'not_found']);
    expect((await a.api.get(`/departures/${dep.id}/tiers`)).body.items.map((t: any) => t.code)).toEqual(['CONF', 'ECO']);

    // Deleting a tier takes its prices with it.
    await a.api.put(`/departures/${dep.id}/prices`, { cells: [{ tier_id: conf.body.id, pax_type: 'adult', occupancy: 2, price_minor: 2_000_000 }] });
    expect((await a.api.del(`/departures/${dep.id}/tiers/${conf.body.id}`)).body).toEqual({ ok: true });
    const detail = (await a.api.get(`/departures/${dep.id}`)).body;
    expect(detail.tiers.map((t: any) => t.code)).toEqual(['ECO']);
    expect(detail.prices).toEqual([]);
    expect(await auditActions(a, dep.id)).toEqual(['departure.created', 'departure.tier_added', 'departure.tier_added', 'departure.tier_updated', 'departure.prices_replaced', 'departure.tier_deleted']);
  });

  it('refuses to delete a tier that files use, or the one an open departure sells', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const id = dep.departure.id;
    const file = await makeBooking(a, dep, [{}]); // sold in the first tier
    const used = await a.api.del(`/departures/${id}/tiers/${dep.tiers[0].id}`);
    expect(refusal(used)).toEqual([422, 'tier_in_use']);
    expect(used.body.error.details).toEqual({ bookings: 1 });
    // A cancelled file still names its tier.
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [file.booking.id]));
    expect(refusal(await a.api.del(`/departures/${id}/tiers/${dep.tiers[0].id}`))).toEqual([422, 'tier_in_use']);
    // The other tier is free and the departure still has something to sell.
    expect((await a.api.del(`/departures/${id}/tiers/${dep.tiers[1].id}`)).status).toBe(200);

    const { departure, tier } = await sellableDraft(a);
    expect((await setStatus(a, departure.id, 'open')).status).toBe(200);
    const last = await a.api.del(`/departures/${departure.id}/tiers/${tier.id}`);
    expect(refusal(last)).toEqual([422, 'not_ready']);
    expect(last.body.error.details.missing.map((m: any) => m.code)).toEqual(['tiers', 'prices']);
    expect((await a.api.get(`/departures/${departure.id}`)).body.tiers).toHaveLength(1);

    // A tier whose own stay already has a rooming list.
    const roomed = await draftDeparture(a);
    const vip = await addTier(a, roomed.id, 'VIP', 'VIP');
    const stay = (await a.api.post(`/departures/${roomed.id}/stays`, { tier_id: vip.id, city: 'Makkah', check_in: day(60), check_out: day(64) })).body;
    await a.tenant((db) => db.insert('rooming_plan', { departure_id: roomed.id, stay_id: stay.id }));
    expect(refusal(await a.api.del(`/departures/${roomed.id}/tiers/${vip.id}`))).toEqual([422, 'stay_in_use']);
  });
});

describe('stays', () => {
  it('adds stays with computed nights, inside the trip and without overlap', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a); // day(60) → day(74)
    const hotel = await makeHotel(a, { name: 'Hôtel Markazia Test', city: 'Madinah', distance_m: 200 });
    const post = (body: Record<string, unknown>) => a.api.post(`/departures/${dep.id}/stays`, body);

    const makkah = await post({ city: 'Makkah', check_in: day(60), check_out: day(70), meal_plan: 'HB', notes: 'Vue Haram' });
    expect(makkah.status).toBe(200);
    expect(makkah.body).toMatchObject({ seq: 1, city: 'Makkah', nights: 10, meal_plan: 'HB', tier_id: null, hotel_id: null, hotel_name: null, notes: 'Vue Haram' });
    // The city comes from the hotel when it is not given; a stay may start the day the previous one ends.
    const madinah = await post({ hotel_id: hotel.id, check_in: day(70), check_out: day(74) });
    expect(madinah.body).toMatchObject({ seq: 2, city: 'Madinah', nights: 4, meal_plan: 'RO', hotel_name: 'Hôtel Markazia Test', hotel_distance_m: 200, hotel_stars: 4 });

    expect(refusal(await post({ check_in: day(60), check_out: day(61) }))).toEqual([400, 'validation']);
    expect(refusal(await post({ city: 'Jeddah', check_in: day(62), check_out: day(62) }))).toEqual([422, 'bad_dates']);
    expect(refusal(await post({ city: 'Jeddah', check_in: day(59), check_out: day(60) }))).toEqual([422, 'stay_outside_trip']);
    expect(refusal(await post({ city: 'Jeddah', check_in: day(73), check_out: day(75) }))).toEqual([422, 'stay_outside_trip']);
    const clash = await post({ city: 'Jeddah', check_in: day(69), check_out: day(71) });
    expect(refusal(clash)).toEqual([422, 'stay_overlap']);
    expect(clash.body.error.details).toMatchObject({ stay_id: makkah.body.id, check_in: day(60), check_out: day(70) });
    expect(refusal(await post({ city: 'Makkah', meal_plan: 'XX', check_in: day(60), check_out: day(61) }))).toEqual([400, 'validation']);
    expect(refusal(await post({ hotel_id: UNKNOWN_ID, check_in: day(60), check_out: day(61) }))).toEqual([404, 'not_found']);
    await a.tenant((db) => db.exec('UPDATE hotel SET is_active = false WHERE id = $1', [hotel.id]));
    expect(refusal(await a.api.patch(`/departures/${dep.id}/stays/${makkah.body.id}`, { hotel_id: hotel.id }))).toEqual([422, 'hotel_archived']);

    // Changing a stay is checked against the others, not against itself.
    const shorter = await a.api.patch(`/departures/${dep.id}/stays/${makkah.body.id}`, { check_out: day(68), meal_plan: 'FB' });
    expect(shorter.body).toMatchObject({ nights: 8, meal_plan: 'FB', city: 'Makkah', notes: 'Vue Haram' });
    expect(refusal(await a.api.patch(`/departures/${dep.id}/stays/${makkah.body.id}`, { check_out: day(71) }))).toEqual([422, 'stay_overlap']);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/stays/${madinah.body.id}`, { check_out: day(75) }))).toEqual([422, 'stay_outside_trip']);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/stays/${UNKNOWN_ID}`, { notes: 'X' }))).toEqual([404, 'not_found']);
    expect((await a.api.get(`/departures/${dep.id}/stays`)).body.items.map((s: any) => [s.seq, s.city, s.nights])).toEqual([[1, 'Makkah', 8], [2, 'Madinah', 4]]);
  });

  it('lets two tiers sleep in different hotels on the same nights, and nobody in two', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const eco = await addTier(a, dep.id, 'ECO', 'Économique');
    const conf = await addTier(a, dep.id, 'CONF', 'Confort');
    const post = (body: Record<string, unknown>) => a.api.post(`/departures/${dep.id}/stays`, { city: 'Makkah', ...body });

    const ecoStay = await post({ tier_id: eco.id, check_in: day(60), check_out: day(70) });
    expect(ecoStay.body).toMatchObject({ tier_id: eco.id, tier_code: 'ECO' });
    expect((await post({ tier_id: conf.id, check_in: day(60), check_out: day(70) })).status).toBe(200);
    expect(refusal(await post({ tier_id: eco.id, check_in: day(65), check_out: day(68) }))).toEqual([422, 'stay_overlap']);
    // A stay for every tier clashes with each tier's own stay, and the other way round.
    expect(refusal(await post({ check_in: day(65), check_out: day(68) }))).toEqual([422, 'stay_overlap']);
    const shared = await post({ city: 'Madinah', check_in: day(70), check_out: day(74) });
    expect(shared.status).toBe(200);
    expect(refusal(await post({ tier_id: conf.id, check_in: day(72), check_out: day(74) }))).toEqual([422, 'stay_overlap']);
    // Widening a tier's stay to every tier makes it clash with the other tier's.
    expect(refusal(await a.api.patch(`/departures/${dep.id}/stays/${ecoStay.body.id}`, { tier_id: null }))).toEqual([422, 'stay_overlap']);
  });

  it('reorders and deletes stays', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const ids: string[] = [];
    for (const [from, to] of [[60, 64], [64, 70], [70, 74]]) {
      ids.push((await a.api.post(`/departures/${dep.id}/stays`, { city: `Ville ${from}`, check_in: day(from as number), check_out: day(to as number) })).body.id);
    }
    const [first, second, third] = ids as [string, string, string];
    const reordered = await a.api.post(`/departures/${dep.id}/stays/reorder`, { ids: [third, first, second] });
    expect(reordered.status).toBe(200);
    expect(reordered.body.items.map((s: any) => [s.id, s.seq])).toEqual([[third, 1], [first, 2], [second, 3]]);
    expect(refusal(await a.api.post(`/departures/${dep.id}/stays/reorder`, { ids: [first, second] }))).toEqual([422, 'bad_order']);
    expect(refusal(await a.api.post(`/departures/${dep.id}/stays/reorder`, { ids: [first, first, second] }))).toEqual([422, 'bad_order']);
    expect(refusal(await a.api.post(`/departures/${dep.id}/stays/reorder`, { ids: [first, second, UNKNOWN_ID] }))).toEqual([422, 'bad_order']);

    // A stay with a rooming list is not deleted from under it.
    await a.tenant((db) => db.insert('rooming_plan', { departure_id: dep.id, stay_id: first }));
    expect(refusal(await a.api.del(`/departures/${dep.id}/stays/${first}`))).toEqual([422, 'stay_in_use']);
    // Deleting closes the hole in the numbering.
    expect((await a.api.del(`/departures/${dep.id}/stays/${third}`)).body).toEqual({ ok: true });
    expect((await a.api.get(`/departures/${dep.id}/stays`)).body.items.map((s: any) => [s.id, s.seq])).toEqual([[first, 1], [second, 2]]);
    expect(refusal(await a.api.del(`/departures/${dep.id}/stays/${third}`))).toEqual([404, 'not_found']);
  });
});

describe('flights', () => {
  it('records outbound, internal and return flights with baggage and the group PNR', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a); // day(60) → day(74)
    const airline = await a.tenant((db) => db.insert('supplier', { kind: 'airline', name: 'Atlas Air Test', iata_code: 'AT' }));
    const post = (body: Record<string, unknown>) => a.api.post(`/departures/${dep.id}/flights`, body);

    const out = await post({
      direction: 'outbound', airline_supplier_id: airline.id, flight_no: 'at 1250', from_airport: 'cmn', to_airport: 'jed',
      departs_at: at(60, 8), arrives_at: at(60, 15), baggage: '2 x 23 kg + 7 kg cabine', pnr: 'grp7k2', seats_blocked: 45,
    });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({
      direction: 'outbound', seq: 1, airline_name: 'Atlas Air Test', airline_supplier_name: 'Atlas Air Test', flight_no: 'AT 1250', from_airport: 'CMN', to_airport: 'JED',
      baggage: '2 x 23 kg + 7 kg cabine', pnr: 'GRP7K2', seats_blocked: 45,
    });
    expect(new Date(out.body.departs_at).toISOString()).toBe(new Date(at(60, 8)).toISOString());
    const back = await post({ direction: 'return', airline_name: 'Compagnie Test', from_airport: 'Madinah', to_airport: 'CMN', departs_at: at(74, 20) });
    expect(back.body).toMatchObject({ direction: 'return', seq: 1, airline_name: 'Compagnie Test', from_airport: 'Madinah', arrives_at: null, baggage: null });
    const internal = await post({ direction: 'internal', from_airport: 'JED', to_airport: 'MED' });
    const second = await post({ direction: 'outbound', from_airport: 'CMN', to_airport: 'IST' });
    expect(second.body.seq).toBe(2);
    expect((await a.api.get(`/departures/${dep.id}/flights`)).body.items.map((f: any) => f.id)).toEqual([out.body.id, second.body.id, internal.body.id, back.body.id]);

    expect(refusal(await post({ direction: 'inbound', from_airport: 'JED', to_airport: 'CMN' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ direction: 'return', from_airport: 'JED' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ direction: 'return', from_airport: 'JED', to_airport: 'CMN', departs_at: '2027-01-01 10:00' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ direction: 'return', from_airport: 'JED', to_airport: 'CMN', departs_at: at(74, 10), arrives_at: at(74, 9) }))).toEqual([422, 'bad_times']);
    expect(refusal(await post({ direction: 'return', from_airport: 'JED', to_airport: 'CMN', departs_at: at(110, 10) }))).toEqual([422, 'flight_outside_trip']);
    expect(refusal(await post({ direction: 'outbound', from_airport: 'CMN', to_airport: 'JED', arrives_at: at(57, 10) }))).toEqual([422, 'flight_outside_trip']);
    expect(refusal(await post({ direction: 'outbound', from_airport: 'CMN', to_airport: 'JED', airline_supplier_id: UNKNOWN_ID }))).toEqual([404, 'not_found']);

    const patched = await a.api.patch(`/departures/${dep.id}/flights/${back.body.id}`, { baggage: '1 x 30 kg', arrives_at: at(75, 2), pnr: '' });
    expect(patched.body).toMatchObject({ baggage: '1 x 30 kg', pnr: null, airline_name: 'Compagnie Test', from_airport: 'Madinah' });
    expect(refusal(await a.api.patch(`/departures/${dep.id}/flights/${back.body.id}`, { arrives_at: at(74, 19) }))).toEqual([422, 'bad_times']);
    await a.tenant((db) => db.exec('UPDATE supplier SET is_active = false WHERE id = $1', [airline.id]));
    expect(refusal(await a.api.patch(`/departures/${dep.id}/flights/${back.body.id}`, { airline_supplier_id: airline.id }))).toEqual([422, 'supplier_archived']);
    // The flight that already names the archived airline can still be corrected.
    expect((await a.api.patch(`/departures/${dep.id}/flights/${out.body.id}`, { seats_blocked: 40 })).body.seats_blocked).toBe(40);

    expect((await a.api.del(`/departures/${dep.id}/flights/${internal.body.id}`)).body).toEqual({ ok: true });
    expect(refusal(await a.api.del(`/departures/${dep.id}/flights/${internal.body.id}`))).toEqual([404, 'not_found']);
    expect((await a.api.get(`/departures/${dep.id}`)).body.flights).toHaveLength(3);
    expect((await auditActions(a, dep.id)).slice(-3)).toEqual(['departure.flight_updated', 'departure.flight_updated', 'departure.flight_deleted']);
  });
});

describe('price grid', () => {
  it('replaces the grid in one go and answers it shaped for the screen', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const eco = await addTier(a, dep.id, 'ECO', 'Économique');
    const conf = await addTier(a, dep.id, 'CONF', 'Confort');
    const cell = (tier: any, pax_type: string, occupancy: number, dirhams: number) => ({ tier_id: tier.id, pax_type, occupancy, price_minor: dirhams * 100 });

    const put = await a.api.put(`/departures/${dep.id}/prices`, {
      cells: [
        cell(eco, 'adult', 1, 32000), cell(eco, 'adult', 2, 19900), cell(eco, 'adult', 3, 18500), cell(eco, 'adult', 4, 17700),
        cell(eco, 'child_with_bed', 2, 15000), cell(eco, 'child_no_bed', 0, 11000), cell(eco, 'infant', 0, 3500),
        cell(conf, 'adult', 2, 22300),
      ],
    });
    expect(put.status).toBe(200);
    expect(put.body).toEqual({
      departure_id: dep.id,
      currency: 'MAD',
      occupancies: [1, 2, 3, 4, 5, 6],
      pax_types: ['adult', 'child_with_bed', 'child_no_bed', 'infant'],
      tiers: [
        { tier_id: eco.id, code: 'ECO', name: 'Économique', sort_order: 1, adult: [3200000, 1990000, 1850000, 1770000, null, null], child_with_bed: [null, 1500000, null, null, null, null], child_no_bed: 1100000, infant: 350000 },
        { tier_id: conf.id, code: 'CONF', name: 'Confort', sort_order: 2, adult: [null, 2230000, null, null, null, null], child_with_bed: [null, null, null, null, null, null], child_no_bed: null, infant: null },
      ],
    });
    expect((await a.api.get(`/departures/${dep.id}/prices`)).body).toEqual(put.body);
    const idOf = async (tierId: string, occupancy: number) => a.tenant((db) => db.scalar('SELECT id FROM departure_price WHERE tier_id = $1 AND pax_type = $2 AND occupancy = $3', [tierId, 'adult', occupancy]));
    const keptId = await idOf(eco.id, 2);

    // A second PUT is the whole grid again: what is absent is no longer sold, what is unchanged is left alone.
    const replaced = await a.api.put(`/departures/${dep.id}/prices`, { cells: [cell(eco, 'adult', 2, 19900), cell(eco, 'adult', 3, 18900), cell(conf, 'adult', 5, 16000)] });
    expect(replaced.body.tiers[0]).toMatchObject({ adult: [null, 1990000, 1890000, null, null, null], child_no_bed: null, infant: null });
    expect(replaced.body.tiers[1].adult).toEqual([null, null, null, null, 1600000, null]);
    expect(await idOf(eco.id, 2)).toBe(keptId);
    const journal = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.prices_replaced' ORDER BY id`, [dep.id]));
    expect(journal.map((j) => j.detail)).toEqual([{ added: 8, changed: 0, removed: 0 }, { added: 1, changed: 1, removed: 6 }]);
    // The same grid again writes nothing.
    await a.api.put(`/departures/${dep.id}/prices`, { cells: [cell(eco, 'adult', 2, 19900), cell(eco, 'adult', 3, 18900), cell(conf, 'adult', 5, 16000)] });
    expect((await auditActions(a, dep.id)).filter((x) => x === 'departure.prices_replaced')).toHaveLength(2);
    expect((await a.api.get(`/departures/${dep.id}`)).body.prices).toHaveLength(3);
  });

  it('refuses cells that cannot exist', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const eco = await addTier(a, dep.id);
    const other = await draftDeparture(a);
    const foreignTier = await addTier(a, other.id);
    const put = (cells: unknown[]) => a.api.put(`/departures/${dep.id}/prices`, { cells });
    const c = (pax_type: string, occupancy: number, price_minor: unknown = 100000, tier_id: string = eco.id) => ({ tier_id, pax_type, occupancy, price_minor });

    const wrong = await put([c('adult', 2), c('adult', 0), c('infant', 2), c('child_no_bed', 1), c('child_with_bed', 0), c('infant', 0)]);
    expect(refusal(wrong)).toEqual([422, 'bad_occupancy']);
    expect(wrong.body.error.details.cells.map((x: any) => x.index)).toEqual([1, 2, 3, 4]);
    expect(refusal(await put([c('adult', 2), c('adult', 2, 200000)]))).toEqual([422, 'duplicate_cell']);
    expect(refusal(await put([c('adult', 2, 100000, foreignTier.id)]))).toEqual([404, 'not_found']);
    expect(refusal(await put([c('adult', 7)]))).toEqual([400, 'validation']);
    expect(refusal(await put([c('adult', 2, -1)]))).toEqual([400, 'validation']);
    expect(refusal(await put([c('adult', 2, 199.5)]))).toEqual([400, 'validation']);
    expect(refusal(await put([c('senior', 2)]))).toEqual([400, 'validation']);
    expect(refusal(await a.api.put(`/departures/${dep.id}/prices`, {}))).toEqual([400, 'validation']);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/prices`, c('infant', 1)))).toEqual([422, 'bad_occupancy']);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/prices`, c('adult', 2, 100000, foreignTier.id)))).toEqual([404, 'not_found']);
    // Nothing was written by the refused requests.
    expect((await a.api.get(`/departures/${dep.id}`)).body.prices).toEqual([]);
  });

  it('sets, changes and removes one cell', async () => {
    const a = await makeAgency();
    const { departure, tier } = await sellableDraft(a); // adult × 4 = 18 000 DH
    const patch = (occupancy: number, price_minor: number | null, pax_type = 'adult') => a.api.patch(`/departures/${departure.id}/prices`, { tier_id: tier.id, pax_type, occupancy, price_minor });

    expect((await patch(2, 2_100_000)).body.tiers[0].adult).toEqual([null, 2100000, null, 1800000, null, null]);
    expect((await patch(2, 2_150_000)).body.tiers[0].adult[1]).toBe(2150000);
    expect((await patch(0, 350_000, 'infant')).body.tiers[0].infant).toBe(350000);
    expect((await patch(2, null)).body.tiers[0].adult).toEqual([null, null, null, 1800000, null, null]);
    // Removing a cell that is not sold, or setting the same price, changes nothing.
    expect((await patch(5, null)).status).toBe(200);
    expect((await patch(4, 1_800_000)).status).toBe(200);
    const journal = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.price_set' ORDER BY id`, [departure.id]));
    expect(journal.map((j) => [j.detail.occupancy, j.detail.from, j.detail.to])).toEqual([[2, null, 2100000], [2, 2100000, 2150000], [0, null, 350000], [2, 2150000, null]]);

    // An open departure keeps at least one adult price.
    expect((await setStatus(a, departure.id, 'open')).status).toBe(200);
    expect(refusal(await patch(4, null))).toEqual([422, 'not_ready']);
    expect(refusal(await a.api.put(`/departures/${departure.id}/prices`, { cells: [{ tier_id: tier.id, pax_type: 'infant', occupancy: 0, price_minor: 350_000 }] }))).toEqual([422, 'not_ready']);
    expect((await a.api.get(`/departures/${departure.id}/prices`)).body.tiers[0]).toMatchObject({ adult: [null, null, null, 1800000, null, null], infant: 350000 });
  });

  it('never touches files already sold when a price changes', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const file = await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'F' }]); // two adults in a room of four, first tier
    const sold = file.travellers[0].price_minor;
    expect(sold).toBe(1_770_000);

    const raised = await a.api.put(`/departures/${dep.departure.id}/prices`, { cells: [{ tier_id: dep.tiers[0].id, pax_type: 'adult', occupancy: 4, price_minor: 2_500_000 }] });
    expect(raised.status).toBe(200);
    expect(raised.body.tiers[0].adult).toEqual([null, null, null, 2500000, null, null]);
    const after = await a.tenant(async (db) => ({
      booking: await db.get('booking', file.booking.id),
      travellers: await db.query('SELECT price_minor FROM booking_traveller WHERE booking_id = $1', [file.booking.id]),
      lines: await db.query('SELECT unit_price_minor, total_minor FROM booking_line WHERE booking_id = $1', [file.booking.id]),
    }));
    expect(after.booking.total_minor).toBe(file.booking.total_minor);
    expect(after.booking.version).toBe(file.booking.version);
    expect(after.travellers.map((t) => t.price_minor)).toEqual([sold, sold]);
    expect(after.lines.map((l) => l.total_minor)).toEqual([sold, sold]);
    expect((await a.api.get(`/departures/${dep.departure.id}`)).body.summary.sold_minor).toBe(2 * sold);
  });
});

describe('extras', () => {
  it('adds extras from the price list or by hand, changes and deletes them', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const service = await a.tenant((db) => db.insert('service_catalog', { kind: 'excursion', code: 'ZIY-TAIF', name: 'Ziyara Taïf', default_price_minor: 40000, default_cost_minor: 25000 }));
    const euro = await a.tenant((db) => db.insert('service_catalog', { kind: 'insurance', name: 'Assurance Europe', default_price_minor: 3000, currency: 'EUR' }));
    const post = (body: Record<string, unknown>) => a.api.post(`/departures/${dep.id}/extras`, body);

    const fromList = await post({ service_catalog_id: service.id });
    expect(fromList.status).toBe(200);
    expect(fromList.body).toMatchObject({ name: 'Ziyara Taïf', price_minor: 40000, cost_minor: 25000, per: 'person', is_optional: true, sort_order: 1, service_code: 'ZIY-TAIF', service_kind: 'excursion' });
    const byHand = await post({ name: 'Supplément vue Kaaba', price_minor: 250000, per: 'room', is_optional: true });
    expect(byHand.body).toMatchObject({ name: 'Supplément vue Kaaba', price_minor: 250000, cost_minor: null, per: 'room', sort_order: 2, service_catalog_id: null, service_code: null });
    // A price list amount in another currency is not copied.
    expect((await post({ service_catalog_id: euro.id, per: 'booking' })).body).toMatchObject({ name: 'Assurance Europe', price_minor: 0, cost_minor: null, per: 'booking' });
    const wheelchair = await post({ name: 'Fauteuil roulant', is_optional: true, sort_order: 0 });
    expect(wheelchair.body).toMatchObject({ price_minor: 0, sort_order: 0 });

    expect(refusal(await post({ price_minor: 1000 }))).toEqual([400, 'validation']);
    expect(refusal(await post({ name: 'X', per: 'group' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ name: 'X', price_minor: -5 }))).toEqual([400, 'validation']);
    expect(refusal(await post({ service_catalog_id: UNKNOWN_ID }))).toEqual([404, 'not_found']);
    await a.tenant((db) => db.exec('UPDATE service_catalog SET is_active = false WHERE id = $1', [euro.id]));
    expect(refusal(await post({ service_catalog_id: euro.id }))).toEqual([422, 'service_archived']);

    const patched = await a.api.patch(`/departures/${dep.id}/extras/${fromList.body.id}`, { price_minor: 45000, is_optional: false });
    expect(patched.body).toMatchObject({ name: 'Ziyara Taïf', price_minor: 45000, cost_minor: 25000, is_optional: false, service_code: 'ZIY-TAIF' });
    expect(refusal(await a.api.patch(`/departures/${dep.id}/extras/${UNKNOWN_ID}`, { name: 'X' }))).toEqual([404, 'not_found']);
    expect((await a.api.del(`/departures/${dep.id}/extras/${byHand.body.id}`)).body).toEqual({ ok: true });
    expect((await a.api.get(`/departures/${dep.id}/extras`)).body.items.map((e: any) => e.name)).toEqual(['Fauteuil roulant', 'Ziyara Taïf', 'Assurance Europe']);
    expect((await a.api.get(`/departures/${dep.id}`)).body.extras).toHaveLength(3);
    const journal = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.extra_updated'`, [dep.id]));
    expect(journal.detail).toMatchObject({ price_from: 40000, price_to: 45000 });
  });

  it('keeps costs for those who may see them', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const id = dep.departure.id;
    const service = await a.tenant((db) => db.insert('service_catalog', { kind: 'excursion', name: 'Ziyara Badr', default_price_minor: 30000, default_cost_minor: 18000 }));
    const ops = await a.userWithRole('operations'); // departures.write without departures.costs

    expect((await ops.api.post(`/departures/${id}/extras`, { name: 'Nuit supplémentaire', price_minor: 90000, cost_minor: 60000 })).status).toBe(403);
    const made = await ops.api.post(`/departures/${id}/extras`, { service_catalog_id: service.id });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: 'Ziyara Badr', price_minor: 30000 });
    expect(made.body).not.toHaveProperty('cost_minor');
    expect((await ops.api.patch(`/departures/${id}/extras/${made.body.id}`, { cost_minor: 1 })).status).toBe(403);
    expect((await ops.api.patch(`/departures/${id}/extras/${made.body.id}`, { price_minor: 32000 })).body).not.toHaveProperty('cost_minor');
    expect((await ops.api.get(`/departures/${id}/extras`)).body.items[0]).not.toHaveProperty('cost_minor');
    expect((await ops.api.get(`/departures/${id}`)).body.extras[0]).not.toHaveProperty('cost_minor');
    // The cost copied from the price list is there for the owner, untouched by the operations user's change.
    expect((await a.api.get(`/departures/${id}/extras`)).body.items[0]).toMatchObject({ price_minor: 32000, cost_minor: 18000 });

    // Room costs follow the same rule.
    const line = { stay_id: dep.stays[0].id, room_capacity: 4, rooms_count: 10 };
    expect((await ops.api.put(`/departures/${id}/inventory`, { items: [{ ...line, cost_per_night_minor: 60000 }] })).status).toBe(403);
    expect((await ops.api.put(`/departures/${id}/inventory`, { items: [{ ...line, cost_currency: 'SAR' }] })).status).toBe(403);
    expect((await a.api.put(`/departures/${id}/inventory`, { items: [{ ...line, cost_per_night_minor: 60000 }] })).body.items[0]).toMatchObject({ cost_per_night_minor: 60000, cost_currency: 'SAR' });
    const seen = await ops.api.put(`/departures/${id}/inventory`, { items: [{ ...line, rooms_count: 12 }] });
    expect(seen.body.items[0]).toMatchObject({ rooms_count: 12, rooms_held: 12 });
    expect(seen.body.items[0]).not.toHaveProperty('cost_per_night_minor');
    expect(seen.body.items[0]).not.toHaveProperty('cost_currency');
    expect((await a.api.get(`/departures/${id}/inventory`)).body.items[0]).toMatchObject({ rooms_count: 12, cost_per_night_minor: 60000 });
  });
});

describe('room inventory', () => {
  it('saves the rooms held per stay and room size in one go', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const id = dep.departure.id;
    const [makkah, madinah] = dep.stays;
    const supplier = await a.tenant((db) => db.insert('supplier', { kind: 'hotel', name: 'Groupe Hôtelier Test' }));
    const contract = await a.tenant((db) => db.insert('supplier_contract', { supplier_id: supplier.id, kind: 'hotel_allotment', status: 'active' }));
    const put = (items: unknown[]) => a.api.put(`/departures/${id}/inventory`, { items });

    const saved = await put([
      { stay_id: makkah.id, room_capacity: 4, rooms_count: 10, release_date: day(30), cost_per_night_minor: 60000, contract_id: contract.id, notes: 'Rétrocession 30 jours avant' },
      { stay_id: makkah.id, room_capacity: 2, rooms_count: 3 },
      { stay_id: madinah.id, room_capacity: 4, rooms_count: 10, rooms_released: 2, cost_per_night_minor: 45000, cost_currency: 'SAR' },
    ]);
    expect(saved.status).toBe(200);
    expect(saved.body.items.map((i: any) => [i.stay_city, i.room_capacity, i.rooms_count, i.rooms_released, i.rooms_held, i.beds_held])).toEqual([
      ['Makkah', 2, 3, 0, 3, 6],
      ['Makkah', 4, 10, 0, 10, 40],
      ['Madinah', 4, 10, 2, 8, 32],
    ]);
    expect(saved.body.items[1]).toMatchObject({ stay_id: makkah.id, stay_seq: 1, hotel_name: 'Hôtel Test Makkah', release_date: day(30), cost_per_night_minor: 60000, cost_currency: 'SAR', contract_id: contract.id, notes: 'Rétrocession 30 jours avant' });
    const keptId = saved.body.items[1].id;

    // The list is the whole inventory: a line that is not sent goes; a field that is not sent keeps its value.
    const again = await put([{ stay_id: makkah.id, room_capacity: 4, rooms_count: 12, rooms_released: 1 }, { stay_id: madinah.id, room_capacity: 3, rooms_count: 5 }]);
    expect(again.body.items.map((i: any) => [i.stay_city, i.room_capacity, i.rooms_count, i.rooms_released])).toEqual([['Makkah', 4, 12, 1], ['Madinah', 3, 5, 0]]);
    expect(again.body.items[0]).toMatchObject({ id: keptId, release_date: day(30), cost_per_night_minor: 60000, contract_id: contract.id, notes: 'Rétrocession 30 jours avant' });
    expect((await put([{ stay_id: makkah.id, room_capacity: 4, rooms_count: 12, release_date: null, notes: '' }, { stay_id: madinah.id, room_capacity: 3, rooms_count: 5 }])).body.items[0]).toMatchObject({ release_date: null, notes: null, rooms_released: 1 });
    expect((await a.api.get(`/departures/${id}`)).body.inventory).toHaveLength(2);
    const journal = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.inventory_replaced' ORDER BY id`, [id]));
    expect(journal.map((j) => j.detail)).toEqual([
      { added: 3, changed: 0, removed: 0, rooms_held: 21 },
      { added: 1, changed: 1, removed: 2, rooms_held: 16 },
      { added: 0, changed: 1, removed: 0, rooms_held: 16 },
    ]);

    const over = await put([{ stay_id: makkah.id, room_capacity: 4, rooms_count: 5, rooms_released: 6 }]);
    expect(refusal(over)).toEqual([422, 'released_over_count']);
    // Lowering the rooms held under what was already handed back is the same mistake.
    expect(refusal(await put([{ stay_id: makkah.id, room_capacity: 4, rooms_count: 0 }]))).toEqual([422, 'released_over_count']);
    expect(refusal(await put([{ stay_id: makkah.id, room_capacity: 4, rooms_count: 5 }, { stay_id: makkah.id, room_capacity: 4, rooms_count: 6 }]))).toEqual([422, 'duplicate_line']);
    expect(refusal(await put([{ stay_id: UNKNOWN_ID, room_capacity: 4, rooms_count: 5 }]))).toEqual([404, 'not_found']);
    expect(refusal(await put([{ stay_id: makkah.id, room_capacity: 2, rooms_count: 5, contract_id: UNKNOWN_ID }]))).toEqual([404, 'not_found']);
    expect(refusal(await put([{ stay_id: makkah.id, room_capacity: 7, rooms_count: 5 }]))).toEqual([400, 'validation']);
    expect(refusal(await put([{ stay_id: makkah.id, room_capacity: 4 }]))).toEqual([400, 'validation']);
    expect(refusal(await put([{ stay_id: makkah.id, room_capacity: 4, rooms_count: 5, release_date: '2027-13-01' }]))).toEqual([400, 'validation']);
    // The refused requests left the inventory as it was; an empty list clears it.
    expect((await a.api.get(`/departures/${id}/inventory`)).body.items).toHaveLength(2);
    expect((await put([])).body.items).toEqual([]);
  });
});

describe('staff', () => {
  it('assigns users, known persons and guides known by name', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a);
    const person = await makePerson(a, { first_name: 'Rachid', last_name: 'El Fassi' });
    const post = (body: Record<string, unknown>) => a.api.post(`/departures/${dep.id}/staff`, body);

    const leader = await post({ role: 'group_leader', user_id: a.ownerId });
    expect(leader.status).toBe(200);
    expect(leader.body).toMatchObject({ role: 'group_leader', user_id: a.ownerId, user_name: 'Propriétaire Test', display_name: 'Propriétaire Test', person_id: null });
    const guide = await post({ role: 'guide', person_id: person.id, notes: 'Parle arabe et français' });
    expect(guide.body).toMatchObject({ person_name: 'Rachid El Fassi', display_name: 'Rachid El Fassi', notes: 'Parle arabe et français' });
    const mourchid = await post({ role: 'mourchid', full_name: 'Cheikh Abdellah Tazi', phone: '+212 600-000000' });
    expect(mourchid.body).toMatchObject({ role: 'mourchid', display_name: 'Cheikh Abdellah Tazi', phone: '+212 600-000000', user_id: null });
    expect((await a.api.get(`/departures/${dep.id}/staff`)).body.items.map((s: any) => s.role)).toEqual(['group_leader', 'mourchid', 'guide']);

    expect(refusal(await post({ role: 'guide' }))).toEqual([422, 'staff_needs_identity']);
    expect(refusal(await post({ role: 'guide', full_name: '  ' }))).toEqual([422, 'staff_needs_identity']);
    expect(refusal(await post({ role: 'group_leader', user_id: a.ownerId }))).toEqual([422, 'already_assigned']);
    expect(refusal(await post({ role: 'guide', person_id: person.id }))).toEqual([422, 'already_assigned']);
    expect(refusal(await post({ role: 'mourchid', full_name: 'cheikh abdellah tazi' }))).toEqual([422, 'already_assigned']);
    expect(refusal(await post({ role: 'leader', full_name: 'X' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ role: 'guide', full_name: 'X', phone: 'abc' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ role: 'doctor', user_id: UNKNOWN_ID }))).toEqual([404, 'not_found']);
    const gone = await a.userWithRole('guide');
    await a.tenant((db) => db.exec('UPDATE app_user SET is_active = false WHERE id = $1', [gone.userId]));
    expect(refusal(await post({ role: 'assistant', user_id: gone.userId }))).toEqual([422, 'user_inactive']);
    // The same person may hold a second role.
    expect((await post({ role: 'doctor', user_id: a.ownerId })).status).toBe(200);

    const patched = await a.api.patch(`/departures/${dep.id}/staff/${mourchid.body.id}`, { phone: '', notes: 'Arrive à Médine' });
    expect(patched.body).toMatchObject({ phone: null, notes: 'Arrive à Médine', display_name: 'Cheikh Abdellah Tazi' });
    expect(refusal(await a.api.patch(`/departures/${dep.id}/staff/${mourchid.body.id}`, { full_name: '' }))).toEqual([422, 'staff_needs_identity']);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/staff/${guide.body.id}`, { role: 'guide', person_id: null, user_id: a.ownerId, full_name: null }))).toEqual([200, undefined]);
    expect(refusal(await a.api.patch(`/departures/${dep.id}/staff/${guide.body.id}`, { role: 'group_leader' }))).toEqual([422, 'already_assigned']);

    expect((await a.api.del(`/departures/${dep.id}/staff/${leader.body.id}`)).body).toEqual({ ok: true });
    expect(refusal(await a.api.del(`/departures/${dep.id}/staff/${leader.body.id}`))).toEqual([404, 'not_found']);
    expect((await a.api.get(`/departures/${dep.id}`)).body.staff.map((s: any) => s.role)).toEqual(['mourchid', 'guide', 'doctor']);
    expect((await auditActions(a, dep.id)).filter((x) => x.startsWith('departure.staff'))).toEqual([
      'departure.staff_assigned', 'departure.staff_assigned', 'departure.staff_assigned', 'departure.staff_assigned',
      'departure.staff_updated', 'departure.staff_updated', 'departure.staff_removed',
    ]);
  });
});
