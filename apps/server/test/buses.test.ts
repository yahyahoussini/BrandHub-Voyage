// Module "buses": the coaches of a departure. Buses for the whole trip or for one stay, who rides which and where,
// automatic filling that keeps families together, and numbered bus lists issued from a frozen copy.
import { describe, expect, it } from 'vitest';
import { refusal } from './departures.fixtures';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture } from './helpers';
import { ok } from './visa.fixtures';

async function journal(a: TestAgency, action: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 ORDER BY id', [action]));
}

interface Scene {
  dep: TestDeparture;
  depId: string;
  makkah: any;
  madinah: any;
  comfortMakkah: any;
  family: any[];
  couple: any[];
  single: any[];
  guide: any;
}

/**
 * An Umrah departure: Makkah for the economy tier, its own Makkah hotel for the comfort tier, Madinah for everyone.
 * A family of three and a single traveller in economy, a couple in comfort, and a group leader.
 */
async function scene(a: TestAgency): Promise<Scene> {
  const dep = await makeDeparture(a);
  const depId = dep.departure.id;
  const family = (await makeBooking(a, dep, [
    { first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي' },
    { first_name: 'Khadija', last_name: 'Alaoui', sex: 'F' },
    { first_name: 'Adam', last_name: 'Alaoui', pax_type: 'child_with_bed' },
  ])).travellers;
  const couple = (await makeBooking(a, dep, [{ first_name: 'Omar', last_name: 'Berrada' }, { first_name: 'Salma', last_name: 'Berrada', sex: 'F' }])).travellers;
  const single = (await makeBooking(a, dep, [{ first_name: 'Driss', last_name: 'Chraibi' }])).travellers;
  const { comfortMakkah, guide } = await a.tenant(async (db) => {
    const conf = dep.tiers[1];
    await db.exec('UPDATE booking_traveller SET tier_id = $1 WHERE id = ANY($2::uuid[])', [conf.id, couple.map((t: any) => t.id)]);
    await db.exec('UPDATE departure_stay SET tier_id = $1 WHERE id = $2', [dep.tiers[0].id, dep.stays[0].id]);
    const better = await db.insert('hotel', { name: 'Hôtel Confort Makkah', city: 'Makkah', country: 'SA' });
    const comfortMakkah = await db.insert('departure_stay', { departure_id: depId, tier_id: conf.id, seq: 1, city: 'Makkah', hotel_id: better.id, check_in: dep.stays[0].check_in, check_out: dep.stays[0].check_out });
    const guide = await db.insert('departure_staff', { departure_id: depId, role: 'group_leader', full_name: 'Hassan Mourchid', phone: '+212 600-111222' });
    return { comfortMakkah, guide };
  });
  return { dep, depId, makkah: dep.stays[0], madinah: dep.stays[1], comfortMakkah, family, couple, single, guide };
}

const ids = (list: any[]) => list.map((t) => t.id);

describe('buses of a departure', () => {
  it('are created for the whole trip or one stay, with a guide of the same departure, and changed within their rules', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const bus1 = ok(await a.api.post(`/departures/${s.depId}/buses`, {
      label: 'Bus 1', label_ar: 'الحافلة 1', company: 'Saptco', plate: 'ABC 1234', capacity: 4, driver_name: 'Fahd', driver_phone: '+966 50 123 4567', guide_staff_id: s.guide.id,
    }));
    expect(bus1).toMatchObject({ label: 'Bus 1', stay_id: null, capacity: 4, guide_name: 'Hassan Mourchid', guide_phone: '+212 600-111222', passenger_count: 0, passengers: [], sort_order: 0 });
    const madinahBus = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Madinah', capacity: 50, stay_id: s.madinah.id, company: '' }));
    expect(madinahBus).toMatchObject({ stay_id: s.madinah.id, stay_city: 'Madinah', company: null, sort_order: 1 });

    expect(refusal(await a.api.post(`/departures/${s.depId}/buses`, { label: 'bus 1', capacity: 10 }))).toEqual([422, 'bus_label_taken']);
    expect((await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus 3', capacity: 91 })).status).toBe(400);
    expect((await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus 3', capacity: 10, driver_phone: 'appelez-moi' })).status).toBe(400);
    const other = await makeDeparture(a);
    const stranger = await a.tenant((db) => db.insert('departure_staff', { departure_id: other.departure.id, role: 'guide', full_name: 'Ailleurs' }));
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus 3', capacity: 10, guide_staff_id: stranger.id }))).toEqual([422, 'guide_not_on_departure']);
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus 3', capacity: 10, stay_id: other.stays[0].id }))).toEqual([422, 'stay_not_on_departure']);

    ok(await a.api.post(`/departures/${s.depId}/buses/${bus1.id}/passengers`, { traveller_ids: ids(s.family) }));
    expect(refusal(await a.api.patch(`/departures/${s.depId}/buses/${bus1.id}`, { capacity: 2 }))).toEqual([422, 'capacity_below_passengers']);
    expect(refusal(await a.api.patch(`/departures/${s.depId}/buses/${bus1.id}`, { stay_id: s.madinah.id }))).toEqual([422, 'bus_not_empty']);
    expect(refusal(await a.api.del(`/departures/${s.depId}/buses/${bus1.id}`))).toEqual([422, 'bus_not_empty']);
    // Seat 3 is taken: three seats are enough for three travellers, but the bus cannot shrink below seat 3… until it is moved.
    ok(await a.api.put(`/departures/${s.depId}/buses/${bus1.id}/seats`, { seats: [{ traveller_id: s.family[2].id, seat_no: 4 }] }));
    expect(refusal(await a.api.patch(`/departures/${s.depId}/buses/${bus1.id}`, { capacity: 3 }))).toEqual([422, 'capacity_below_seats']);
    ok(await a.api.put(`/departures/${s.depId}/buses/${bus1.id}/seats`, { seats: [{ traveller_id: s.family[2].id, seat_no: 3 }] }));
    expect(ok(await a.api.patch(`/departures/${s.depId}/buses/${bus1.id}`, { capacity: 3, plate: 'XYZ 9' }))).toMatchObject({ capacity: 3, plate: 'XYZ 9' });

    // Unchanged fields write nothing.
    ok(await a.api.patch(`/departures/${s.depId}/buses/${bus1.id}`, { capacity: 3 }));
    expect(await journal(a, 'departure.bus_updated')).toHaveLength(1);
    expect(ok(await a.api.del(`/departures/${s.depId}/buses/${madinahBus.id}`))).toEqual({ ok: true });
    expect((await journal(a, 'departure.bus_created')).map((l) => l.summary)).toEqual([expect.stringContaining('tout le voyage'), expect.stringContaining('Madinah')]);
    expect(await journal(a, 'departure.bus_deleted')).toHaveLength(1);

    // A stay with buses is not deleted under them.
    ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Madinah', capacity: 50, stay_id: s.madinah.id }));
    expect(refusal(await a.api.del(`/departures/${s.depId}/stays/${s.madinah.id}`))).toEqual([422, 'stay_has_buses']);
  });

  it('carry each traveller once per leg, only on the legs they stay in, within the seats', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const whole = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus A', capacity: 5 }));
    const makkahEco = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Makkah éco', capacity: 10, stay_id: s.makkah.id }));
    const madinah1 = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Madinah 1', capacity: 10, stay_id: s.madinah.id }));
    const madinah2 = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Madinah 2', capacity: 10, stay_id: s.madinah.id }));

    // The couple stay in the comfort hotel in Makkah: not on the economy Makkah bus.
    const offLeg = await a.api.post(`/departures/${s.depId}/buses/${makkahEco.id}/passengers`, { traveller_ids: [...ids(s.family), s.couple[0].id] });
    expect(refusal(offLeg)).toEqual([422, 'not_on_this_leg']);
    expect(offLeg.body.error.details.traveller_ids).toEqual([s.couple[0].id]);

    const boarded = ok(await a.api.post(`/departures/${s.depId}/buses/${madinah1.id}/passengers`, { traveller_ids: ids(s.family) }));
    expect(boarded.passengers).toEqual(s.family.map((t, i) => ({ traveller_id: t.id, seat_no: i + 1 })));
    // Sending the same travellers again changes nothing.
    expect(ok(await a.api.post(`/departures/${s.depId}/buses/${madinah1.id}/passengers`, { traveller_ids: [s.family[0].id] })).passengers).toHaveLength(3);
    expect(await journal(a, 'departure.bus_boarded')).toHaveLength(1);

    // One bus per leg: refused, unless moved.
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses/${madinah2.id}/passengers`, { traveller_ids: [s.family[0].id] }))).toEqual([422, 'already_on_a_bus']);
    // A whole-trip bus counts for every leg, the Madinah one included.
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses/${whole.id}/passengers`, { traveller_ids: [s.family[0].id] }))).toEqual([422, 'already_on_a_bus']);
    // Makkah and Madinah are two different legs: the family rides a bus in each.
    expect(ok(await a.api.post(`/departures/${s.depId}/buses/${makkahEco.id}/passengers`, { traveller_ids: ids(s.family) })).passengers).toHaveLength(3);

    const moved = ok(await a.api.post(`/departures/${s.depId}/buses/${madinah2.id}/passengers`, { traveller_ids: [s.family[0].id], move: true }));
    expect(moved.passengers).toEqual([{ traveller_id: s.family[0].id, seat_no: 1 }]);
    expect((await journal(a, 'departure.bus_boarded')).at(-1).detail).toMatchObject({ moved_from: [madinah1.id] });

    // The seats run out.
    const full = await a.api.post(`/departures/${s.depId}/buses/${whole.id}/passengers`, { traveller_ids: [...ids(s.couple), ...ids(s.single), ...ids(s.family)], move: true });
    expect(refusal(full)).toEqual([422, 'bus_full']);
    expect(full.body.error.details).toMatchObject({ capacity: 5, free: 5, asked: 6 });

    // Only travellers who really travel on this departure.
    const other = await makeDeparture(a);
    const elsewhere = (await makeBooking(a, other)).travellers[0];
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses/${whole.id}/passengers`, { traveller_ids: [elsewhere.id] }))).toEqual([422, 'traveller_not_on_departure']);

    // Taken off: the seat number is free again.
    const after = ok(await a.api.post(`/departures/${s.depId}/buses/${madinah1.id}/remove`, { traveller_ids: [s.family[1].id, s.couple[0].id] }));
    expect(after).toMatchObject({ removed: 1, passengers: [{ traveller_id: s.family[2].id, seat_no: 3 }] });
    expect((await journal(a, 'departure.bus_unboarded'))[0].detail.traveller_ids).toEqual([s.family[1].id]);
    const again = ok(await a.api.post(`/departures/${s.depId}/buses/${madinah1.id}/passengers`, { traveller_ids: [s.couple[1].id] }));
    expect(again.passengers).toContainEqual({ traveller_id: s.couple[1].id, seat_no: 1 });

    // A traveller who cancels frees their seat and their place.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [s.family[2].id]));
    const board = ok(await a.api.get(`/departures/${s.depId}/buses`));
    expect(board.buses.find((b: any) => b.id === madinah1.id)).toMatchObject({ passenger_count: 1, passengers: [{ traveller_id: s.couple[1].id, seat_no: 1 }] });
    ok(await a.api.post(`/departures/${s.depId}/buses/${madinah1.id}/passengers`, { traveller_ids: [s.single[0].id] }));
    expect(ok(await a.api.get(`/departures/${s.depId}/buses`)).buses.find((b: any) => b.id === madinah1.id).passengers.map((p: any) => p.seat_no)).toEqual([1, 2]);
  });

  it('number seats, swap them, and refuse a seat that is taken, twice given or past the last seat', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const bus = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus A', capacity: 6 }));
    ok(await a.api.post(`/departures/${s.depId}/buses/${bus.id}/passengers`, { traveller_ids: [...ids(s.family), s.single[0].id] }));
    const [y, k, ad] = s.family;
    const d = s.single[0];

    const swapped = ok(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: y.id, seat_no: 2 }, { traveller_id: k.id, seat_no: 1 }] }));
    expect(swapped.passengers).toEqual(expect.arrayContaining([{ traveller_id: y.id, seat_no: 2 }, { traveller_id: k.id, seat_no: 1 }]));
    expect((await journal(a, 'departure.bus_seats_changed'))[0].detail.seats).toEqual(expect.arrayContaining([{ traveller_id: y.id, from: 1, to: 2 }]));

    expect(refusal(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: ad.id, seat_no: 4 }] }))).toEqual([422, 'seat_taken']);
    expect(refusal(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: ad.id, seat_no: 5 }, { traveller_id: d.id, seat_no: 5 }] }))).toEqual([422, 'seat_twice']);
    expect(refusal(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: ad.id, seat_no: 7 }] }))).toEqual([422, 'seat_out_of_range']);
    expect(refusal(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: s.couple[0].id, seat_no: 5 }] }))).toEqual([422, 'traveller_not_on_bus']);

    // No number at all: the list prints them in order, without a seat.
    const none = ok(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: d.id, seat_no: null }] }));
    expect(none.passengers).toContainEqual({ traveller_id: d.id, seat_no: null });
    // Nothing changed, nothing written.
    ok(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: d.id, seat_no: null }] }));
    expect(await journal(a, 'departure.bus_seats_changed')).toHaveLength(2);
  });

  it('fill one leg family by family, never splitting a booking file, and say who did not fit', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses/fill`, { stay_id: s.madinah.id }))).toEqual([422, 'no_buses_on_leg']);
    const small = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Petit', capacity: 2, stay_id: s.madinah.id }));
    const big = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Grand', capacity: 3, stay_id: s.madinah.id }));
    // The single traveller is already on the small bus.
    ok(await a.api.post(`/departures/${s.depId}/buses/${small.id}/passengers`, { traveller_ids: [s.single[0].id] }));

    const filled = ok(await a.api.post(`/departures/${s.depId}/buses/fill`, { stay_id: s.madinah.id }));
    // The family of three fits only in the big bus; the couple then fits nowhere whole.
    expect(filled).toMatchObject({ boarded: 3, already_placed: 1 });
    expect(filled.left_out).toEqual([expect.objectContaining({ booking_id: s.couple[0].booking_id, travellers: 2 })]);
    const board = ok(await a.api.get(`/departures/${s.depId}/buses`));
    expect(board.buses.find((b: any) => b.id === big.id).passengers.map((p: any) => p.traveller_id)).toEqual(ids(s.family));
    expect(board.buses.find((b: any) => b.id === small.id).passengers).toHaveLength(1);
    expect((await journal(a, 'departure.buses_filled'))[0].detail).toMatchObject({ boarded: 3, left_out: [{ travellers: 2 }] });

    // Filling again places nobody new and writes nothing.
    expect(ok(await a.api.post(`/departures/${s.depId}/buses/fill`, { stay_id: s.madinah.id })).boarded).toBe(0);
    expect(await journal(a, 'departure.buses_filled')).toHaveLength(1);

    // The comfort Makkah leg takes only the couple.
    ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Confort', capacity: 10, stay_id: s.comfortMakkah.id }));
    const comfort = ok(await a.api.post(`/departures/${s.depId}/buses/fill`, { stay_id: s.comfortMakkah.id }));
    expect(comfort).toMatchObject({ boarded: 2, left_out: [] });

    // The page tells each traveller's legs and buses.
    const page = ok(await a.api.get(`/departures/${s.depId}/buses`));
    const omar = page.travellers.find((t: any) => t.id === s.couple[0].id);
    expect(omar.stay_ids.sort()).toEqual([s.madinah.id, s.comfortMakkah.id].sort());
    expect(omar.rides).toEqual([expect.objectContaining({ stay_id: s.comfortMakkah.id, seat_no: 1 })]);
    expect(page.stays.map((st: any) => st.city)).toEqual(['Makkah', 'Makkah', 'Madinah']);
  });
});

describe('bus lists', () => {
  it('are issued from a frozen copy, numbered, with the unplaced travellers, and kept unchanged', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    expect(refusal(await a.api.post(`/departures/${s.depId}/bus-lists`))).toEqual([422, 'no_buses']);
    const group = await a.tenant((db) => db.insert('departure_group', { departure_id: s.depId, name: 'Groupe A', name_ar: 'المجموعة أ' }));
    await a.tenant((db) => db.exec('UPDATE booking_traveller SET departure_group_id = $1 WHERE id = ANY($2::uuid[])', [group.id, ids(s.family)]));
    const bus = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Madinah', label_ar: 'المدينة', capacity: 10, stay_id: s.madinah.id, driver_name: 'Fahd', driver_phone: '0550000000', guide_staff_id: s.guide.id }));
    ok(await a.api.post(`/departures/${s.depId}/buses/${bus.id}/passengers`, { traveller_ids: [...ids(s.family), s.single[0].id] }));
    ok(await a.api.put(`/departures/${s.depId}/buses/${bus.id}/seats`, { seats: [{ traveller_id: s.single[0].id, seat_no: null }] }));

    const list = ok(await a.api.post(`/departures/${s.depId}/bus-lists`));
    expect(list).toMatchObject({ number: expect.stringMatching(/^BL-\d{4}-00001$/), bus_count: 1, traveller_count: 4 });
    const printed = list.snapshot.buses[0];
    expect(printed).toMatchObject({ label: 'Madinah', label_ar: 'المدينة', stay_city: 'Madinah', driver_name: 'Fahd', guide: { name: 'Hassan Mourchid', phone: '+212 600-111222' } });
    // Numbered seats first, in order; travellers without a seat after them.
    expect(printed.passengers.map((p: any) => [p.last_name, p.seat_no])).toEqual([['Alaoui', 1], ['Alaoui', 2], ['Alaoui', 3], ['Chraibi', null]]);
    expect(printed.passengers[0]).toMatchObject({ first_name_ar: 'يوسف', group_name: 'Groupe A', group_name_ar: 'المجموعة أ' });
    // The couple ride no bus in Madinah: named at the end of the lists.
    expect(list.snapshot.unplaced).toEqual([expect.objectContaining({ stay_id: s.madinah.id, city: 'Madinah', travellers: expect.arrayContaining([expect.objectContaining({ last_name: 'Berrada' })]) })]);
    expect(list.snapshot.agency).toHaveProperty('trade_name');

    // A later change does not touch the list already issued.
    ok(await a.api.post(`/departures/${s.depId}/buses/${bus.id}/remove`, { traveller_ids: [s.single[0].id] }));
    expect(ok(await a.api.get(`/bus-lists/${list.id}`)).snapshot.buses[0].passengers).toHaveLength(4);
    const second = ok(await a.api.post(`/departures/${s.depId}/bus-lists`));
    expect(second.number).toMatch(/00002$/);
    expect(ok(await a.api.get(`/departures/${s.depId}/bus-lists`)).items.map((l: any) => l.number)).toEqual([second.number, list.number]);
    expect(ok(await a.api.get(`/departures/${s.depId}/buses`)).lists).toHaveLength(2);
    expect((await journal(a, 'bus_list.issued'))[0].detail).toMatchObject({ bus_count: 1, traveller_count: 4 });

    // Never deleted, even by the agency's own database role.
    await expect(a.tenant((db) => db.exec('DELETE FROM bus_list_document WHERE id = $1', [list.id]))).rejects.toThrow();
  });

  it('are read and changed only by those allowed, not once the departure is over, and never by another agency', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const bus = ok(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus A', capacity: 10 }));
    const list = ok(await a.api.post(`/departures/${s.depId}/bus-lists`));
    const guideUser = await a.userWithRole('guide');
    expect(ok(await guideUser.api.get(`/departures/${s.depId}/buses`)).buses).toHaveLength(1);
    expect((await guideUser.api.post(`/departures/${s.depId}/buses`, { label: 'Bus B', capacity: 10 })).status).toBe(403);
    expect((await guideUser.api.post(`/departures/${s.depId}/buses/fill`, { stay_id: null })).status).toBe(403);
    expect((await guideUser.api.post(`/departures/${s.depId}/bus-lists`)).status).toBe(403);

    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'completed' WHERE id = $1`, [s.depId]));
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses`, { label: 'Bus B', capacity: 10 }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${s.depId}/buses/${bus.id}/passengers`, { traveller_ids: ids(s.family) }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${s.depId}/bus-lists`))).toEqual([422, 'departure_locked']);
    expect(ok(await a.api.get(`/bus-lists/${list.id}`)).number).toBe(list.number);

    const b = await makeAgency();
    expect((await b.api.get(`/departures/${s.depId}/buses`)).status).toBe(404);
    expect((await b.api.get(`/bus-lists/${list.id}`)).status).toBe(404);
    expect((await b.api.patch(`/departures/${s.depId}/buses/${bus.id}`, { capacity: 5 })).status).toBe(404);
  });
});
