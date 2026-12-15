// Module "field": the departure day and the guide on the phone. Meetings before the trip and who came, items handed
// to the travellers, roll calls at the airport, on a bus and at a hotel, and the pilgrims' Nusuk permit slots.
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
  family: any[];
  couple: any[];
  single: any[];
}

/** An Umrah departure: a family of three (the child has no phone), a couple in the comfort tier, a single traveller. */
async function scene(a: TestAgency): Promise<Scene> {
  const dep = await makeDeparture(a);
  const depId = dep.departure.id;
  const family = (await makeBooking(a, dep, [
    { first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي', phone: '+212 600-000001' },
    { first_name: 'Khadija', last_name: 'Alaoui', sex: 'F', phone: '+212 600-000002' },
    { first_name: 'Adam', last_name: 'Alaoui', pax_type: 'child_with_bed' },
  ])).travellers;
  const couple = (await makeBooking(a, dep, [{ first_name: 'Omar', last_name: 'Berrada' }, { first_name: 'Salma', last_name: 'Berrada', sex: 'F' }])).travellers;
  const single = (await makeBooking(a, dep, [{ first_name: 'Driss', last_name: 'Chraibi' }])).travellers;
  await a.tenant(async (db) => {
    await db.exec('UPDATE booking_traveller SET tier_id = $1 WHERE id = ANY($2::uuid[])', [dep.tiers[1].id, couple.map((t: any) => t.id)]);
    // The first Makkah stay is the economy tier's; the comfort tier sleeps only in Madinah here.
    await db.exec('UPDATE departure_stay SET tier_id = $1 WHERE id = $2', [dep.tiers[0].id, dep.stays[0].id]);
  });
  return { dep, depId, family, couple, single };
}

const ids = (list: any[]) => list.map((t) => t.id);
const day = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('the departure day page', () => {
  it('gives the guide each traveller with phones, rooms, bus seat and passport holder, and nothing of cancelled travellers', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    await a.tenant(async (db) => {
      const plan = await db.insert('rooming_plan', { departure_id: s.depId, stay_id: s.dep.stays[0].id, version: 1, status: 'published' });
      const room = await db.insert('room', { plan_id: plan.id, label: 'Chambre 1', capacity: 4, hotel_room_no: '1204', floor: '12' });
      for (const t of s.family) await db.insert('room_assignment', { plan_id: plan.id, room_id: room.id, booking_traveller_id: t.id });
      // A superseded older plan is ignored.
      const old = await db.insert('rooming_plan', { departure_id: s.depId, stay_id: s.dep.stays[1].id, version: 1, status: 'superseded' });
      const oldRoom = await db.insert('room', { plan_id: old.id, label: 'Vieille chambre', capacity: 2 });
      await db.insert('room_assignment', { plan_id: old.id, room_id: oldRoom.id, booking_traveller_id: s.single[0].id });
      const bus = await db.insert('departure_bus', { departure_id: s.depId, label: 'Bus 1', capacity: 10 });
      await db.insert('bus_seat', { bus_id: bus.id, booking_traveller_id: s.single[0].id, seat_no: 7 });
      await db.insert('passport_custody', { person_id: s.single[0].person_id, booking_traveller_id: s.single[0].id, action: 'handed_to_guide', at: new Date().toISOString() });
      await db.exec("UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1", [s.couple[1].id]);
    });
    const page = ok(await a.api.get(`/departures/${s.depId}/field`));
    expect(page.departure).toMatchObject({ id: s.depId, status: 'open' });
    expect(page.can_write).toBe(true);
    expect(page.travellers.map((t: any) => t.first_name)).toEqual(['Youssef', 'Khadija', 'Adam', 'Omar', 'Driss']);
    const [father, , child] = page.travellers;
    expect(father).toMatchObject({ phone: '+212 600-000001', file_phone: null, is_lead: true, rooms: [{ stay_id: s.dep.stays[0].id, room: '1204', floor: '12', plan_status: 'published' }], passport: null });
    expect(child).toMatchObject({ phone: null, file_phone: '+212 600-000001', file_contact: 'ALAOUI Youssef' });
    expect(child).not.toHaveProperty('tier_id');
    const omar = page.travellers[3];
    expect(omar.stay_ids).toEqual([s.dep.stays[1].id]);
    const driss = page.travellers[4];
    expect(driss.rooms).toEqual([]);
    expect(driss.rides).toEqual([{ bus_id: page.buses[0].id, seat_no: 7, stay_id: null }]);
    expect(driss.passport).toMatchObject({ holder: 'guide', last_action: 'handed_to_guide' });
  });

  it('is read by anyone who reads departures; only the departure-day right writes, and not after the trip', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const guide = await a.userWithRole('guide');
    const agent = await a.userWithRole('sales_agent');
    expect(ok(await guide.api.get(`/departures/${s.depId}/field`)).can_write).toBe(true);
    const seen = ok(await agent.api.get(`/departures/${s.depId}/field`));
    expect(seen.can_write).toBe(false);
    expect((await agent.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'airport', label: 'Aéroport' })).status).toBe(403);
    ok(await guide.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'airport', label: 'Aéroport' }));

    await a.tenant((db) => db.exec("UPDATE departure SET status = 'completed' WHERE id = $1", [s.depId]));
    expect(ok(await guide.api.get(`/departures/${s.depId}/field`)).can_write).toBe(false);
    expect(refusal(await guide.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: ids(s.single), item: 'badge' }))).toEqual([422, 'departure_locked']);
    const other = await makeAgency();
    expect((await other.api.get(`/departures/${s.depId}/field`)).status).toBe(404);
  });
});

describe('meetings before the trip', () => {
  it('are planned, changed, attended and kept once someone was marked', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const departs = String(s.dep.departure.departs_on);
    const meeting = ok(await a.api.post(`/departures/${s.depId}/meetings`, { meeting_date: day(departs, -7), meeting_time: '18:30', place: "Bureau de l'agence, Casablanca", notes: '' }));
    expect(meeting).toMatchObject({ meeting_date: day(departs, -7), meeting_time: '18:30', notes: null, present: 0, absent: 0, excused: 0 });
    expect(refusal(await a.api.post(`/departures/${s.depId}/meetings`, { meeting_date: day(String(s.dep.departure.returns_on), 1), meeting_time: '10:00', place: 'Trop tard' }))).toEqual([422, 'meeting_after_return']);
    expect((await a.api.post(`/departures/${s.depId}/meetings`, { meeting_date: departs, meeting_time: '25:00', place: 'X' })).status).toBe(400);
    expect(ok(await a.api.patch(`/departures/${s.depId}/meetings/${meeting.id}`, { meeting_time: '19:00' }))).toMatchObject({ meeting_time: '19:00', place: "Bureau de l'agence, Casablanca" });

    const earlier = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const marked = ok(await a.api.put(`/departures/${s.depId}/meetings/${meeting.id}/attendance`, {
      marks: [
        { traveller_id: s.family[0].id, status: 'present', at: earlier },
        { traveller_id: s.family[1].id, status: 'present' },
        { traveller_id: s.single[0].id, status: 'excused' },
      ],
    }));
    expect(marked).toMatchObject({ present: 2, excused: 1, changed: 3 });
    const page = ok(await a.api.get(`/departures/${s.depId}/field`));
    const youssef = page.attendance.find((r: any) => r.traveller_id === s.family[0].id);
    expect(new Date(youssef.marked_at).toISOString()).toBe(earlier);
    expect(youssef.marked_by_name).toBeTruthy();
    expect(refusal(await a.api.put(`/departures/${s.depId}/meetings/${meeting.id}/attendance`, { marks: [{ traveller_id: s.single[0].id, status: 'absent', at: new Date(Date.now() + 3_600_000).toISOString() }] }))).toEqual([422, 'time_out_of_range']);
    const stranger = (await makeBooking(a, await makeDeparture(a), [{}])).travellers[0];
    expect(refusal(await a.api.put(`/departures/${s.depId}/meetings/${meeting.id}/attendance`, { marks: [{ traveller_id: stranger.id, status: 'present' }] }))).toEqual([422, 'traveller_not_on_departure']);

    expect(refusal(await a.api.del(`/departures/${s.depId}/meetings/${meeting.id}`))).toEqual([422, 'meeting_has_attendance']);
    const cleared = ok(await a.api.put(`/departures/${s.depId}/meetings/${meeting.id}/attendance`, {
      marks: [s.family[0], s.family[1], s.single[0]].map((t) => ({ traveller_id: t.id, status: null })),
    }));
    expect(cleared).toMatchObject({ present: 0, excused: 0, changed: 3 });
    ok(await a.api.del(`/departures/${s.depId}/meetings/${meeting.id}`));
    expect((await journal(a, 'departure.meeting_created')).length).toBe(1);
    expect((await journal(a, 'departure.meeting_updated'))[0].detail).toMatchObject({ from: { meeting_time: '18:30' }, to: { meeting_time: '19:00' } });
    expect((await journal(a, 'departure.attendance_marked')).length).toBe(2);
    expect((await journal(a, 'departure.meeting_deleted')).length).toBe(1);
  });
});

describe('items handed to the travellers', () => {
  it('are recorded for many at once, skip those who already have it, and are cancelled but never deleted', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const first = ok(await a.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: ids(s.family), item: 'badge' }));
    expect(first.handed).toBe(3);
    const again = ok(await a.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: [...ids(s.family), s.single[0].id], item: 'badge', note: 'Remis à la réunion' }));
    expect(again.handed).toBe(1);
    expect(again.already_handed.map((r: any) => r.name)).toEqual(['ALAOUI Youssef', 'ALAOUI Khadija', 'ALAOUI Adam']);
    expect((await a.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: ids(s.single), item: 'other' })).status).toBe(400);
    const kit = ok(await a.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: ids(s.single), item: 'other', label: 'Tapis de prière' }));
    expect(kit.items[0]).toMatchObject({ item: 'other', label: 'Tapis de prière' });
    expect(ok(await a.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: ids(s.single), item: 'other', label: 'tapis de prière' })).handed).toBe(0);

    const page = ok(await a.api.get(`/departures/${s.depId}/field`));
    expect(page.handovers.length).toBe(5);
    const driss = page.handovers.find((h: any) => h.traveller_id === s.single[0].id && h.item === 'badge');
    ok(await a.api.post(`/departures/${s.depId}/handovers/${driss.id}/cancel`, { reason: 'Mauvais badge' }));
    expect(refusal(await a.api.post(`/departures/${s.depId}/handovers/${driss.id}/cancel`, {}))).toEqual([422, 'handover_cancelled']);
    expect(ok(await a.api.get(`/departures/${s.depId}/field`)).handovers.length).toBe(4);
    expect(ok(await a.api.post(`/departures/${s.depId}/handovers`, { traveller_ids: ids(s.single), item: 'badge' })).handed).toBe(1);
    await expect(a.tenant((db) => db.exec('DELETE FROM field_handover WHERE id = $1', [driss.id]))).rejects.toThrow();
    expect((await journal(a, 'departure.items_handed')).length).toBe(4);
    expect((await journal(a, 'departure.handover_cancelled'))[0].detail).toMatchObject({ reason: 'Mauvais badge', item: 'badge' });
  });
});

describe('roll calls', () => {
  it('freeze who is expected at the airport, on a bus or at a hotel, and close with who is missing', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const airport = ok(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'airport', label: 'Aéroport Mohammed V' }));
    expect(airport).toMatchObject({ kind: 'airport', expected: 6, here: 0, absent: 0, closed_at: null });
    expect(airport.entries[2]).toMatchObject({ first_name: 'Adam', phone: null, file_phone: '+212 600-000001', status: 'waiting' });

    const { bus, empty } = await a.tenant(async (db) => {
      const bus = await db.insert('departure_bus', { departure_id: s.depId, label: 'Bus 1', capacity: 10 });
      const empty = await db.insert('departure_bus', { departure_id: s.depId, label: 'Bus 2', capacity: 10 });
      await db.insert('bus_seat', { bus_id: bus.id, booking_traveller_id: s.single[0].id, seat_no: 1 });
      await db.insert('bus_seat', { bus_id: bus.id, booking_traveller_id: s.family[0].id, seat_no: 2 });
      await db.insert('bus_seat', { bus_id: bus.id, booking_traveller_id: s.family[1].id, seat_no: null });
      return { bus, empty };
    });
    expect((await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'bus', label: 'Bus' })).status).toBe(400);
    expect(refusal(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'bus', label: 'Bus 2', bus_id: empty.id }))).toEqual([422, 'nobody_expected']);
    const onBus = ok(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'bus', label: 'Bus 1 vers Makkah', bus_id: bus.id }));
    expect(onBus.entries.map((e: any) => [e.first_name, e.seat_no])).toEqual([['Driss', 1], ['Youssef', 2], ['Khadija', null]]);

    const hotel = ok(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'hotel', label: 'Hôtel Makkah', stay_id: s.dep.stays[0].id }));
    expect(hotel.expected).toBe(4);
    const other = await makeDeparture(a);
    expect(refusal(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'hotel', label: 'X', stay_id: other.stays[0].id }))).toEqual([422, 'stay_not_on_departure']);
    expect(refusal(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'airport', label: 'X', stay_id: s.dep.stays[0].id }))).toEqual([422, 'stay_only_for_hotel']);
    const group = await a.tenant(async (db) => {
      const g = await db.insert('departure_group', { departure_id: s.depId, name: 'Groupe A' });
      await db.exec('UPDATE booking_traveller SET departure_group_id = $1 WHERE id = ANY($2::uuid[])', [g.id, ids(s.couple)]);
      return g;
    });
    expect(ok(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'other', label: 'Ziyarah groupe A', group_id: group.id })).expected).toBe(2);
    expect(refusal(await a.api.post(`/departures/${s.depId}/roll-calls`, { kind: 'bus', label: 'X', bus_id: bus.id, group_id: group.id }))).toEqual([422, 'group_with_bus']);

    // A phone on a weak connection sends an older mark after a newer one: the newer stays.
    const now = Date.now();
    ok(await a.api.post(`/roll-calls/${onBus.id}/marks`, { marks: [{ traveller_id: s.single[0].id, status: 'here', at: new Date(now - 60_000).toISOString() }] }));
    const late = ok(await a.api.post(`/roll-calls/${onBus.id}/marks`, {
      marks: [
        { traveller_id: s.single[0].id, status: 'absent', at: new Date(now - 5 * 60_000).toISOString() },
        { traveller_id: s.family[0].id, status: 'here' },
        { traveller_id: s.family[1].id, status: 'absent' },
      ],
    }));
    expect(late).toMatchObject({ here: 2, absent: 1, changed: 2, kept_newer: [s.single[0].id] });
    expect(refusal(await a.api.post(`/roll-calls/${onBus.id}/marks`, { marks: [{ traveller_id: s.couple[0].id, status: 'here' }] }))).toEqual([422, 'traveller_not_on_call']);

    const closed = ok(await a.api.post(`/roll-calls/${onBus.id}/close`));
    expect(closed.closed_at).toBeTruthy();
    expect(closed.closed_by_name).toBeTruthy();
    expect(refusal(await a.api.post(`/roll-calls/${onBus.id}/close`))).toEqual([422, 'roll_call_already_closed']);
    expect(refusal(await a.api.post(`/roll-calls/${onBus.id}/marks`, { marks: [{ traveller_id: s.family[1].id, status: 'here' }] }))).toEqual([422, 'roll_call_closed']);
    expect(ok(await a.api.get(`/roll-calls/${onBus.id}`)).entries.length).toBe(3);
    const stranger = await makeAgency();
    expect((await stranger.api.get(`/roll-calls/${onBus.id}`)).status).toBe(404);

    const page = ok(await a.api.get(`/departures/${s.depId}/field`));
    expect(page.roll_calls[0]).toMatchObject({ id: expect.any(String) });
    expect(page.roll_calls.find((r: any) => r.id === onBus.id)).toMatchObject({ expected: 3, here: 2, absent: 1 });
    expect((await journal(a, 'departure.roll_call_closed'))[0].detail).toMatchObject({ expected: 3, here: 2, not_here: [{ name: 'ALAOUI Khadija', status: 'absent' }] });
    expect((await journal(a, 'departure.roll_call_marked')).length).toBe(2);
  });
});

describe('Nusuk permit slots', () => {
  it('are recorded for several pilgrims, inside the trip, once per slot, and changed or removed', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const departs = String(s.dep.departure.departs_on);
    const slot = { kind: 'rawdah', slot_date: day(departs, 11), slot_time: '23:00', end_time: '23:45', reference: 'R-778' };
    const recorded = ok(await a.api.post(`/departures/${s.depId}/permits`, { traveller_ids: ids(s.family), ...slot }));
    expect(recorded.recorded).toBe(3);
    expect(recorded.items[0]).toMatchObject({ kind: 'rawdah', slot_time: '23:00', end_time: '23:45', reference: 'R-778' });
    const taken = await a.api.post(`/departures/${s.depId}/permits`, { traveller_ids: [s.family[0].id, s.single[0].id], ...slot });
    expect(refusal(taken)).toEqual([422, 'permit_taken']);
    expect(taken.body.error.details.names).toBe('ALAOUI Youssef');
    expect(refusal(await a.api.post(`/departures/${s.depId}/permits`, { traveller_ids: ids(s.single), ...slot, slot_date: day(departs, -1) }))).toEqual([422, 'permit_outside_trip']);
    expect((await a.api.post(`/departures/${s.depId}/permits`, { traveller_ids: ids(s.single), ...slot, end_time: '22:00' })).status).toBe(400);
    ok(await a.api.post(`/departures/${s.depId}/permits`, { traveller_ids: ids(s.single), kind: 'umrah', slot_date: day(departs, 1), slot_time: '04:00' }));

    const page = ok(await a.api.get(`/departures/${s.depId}/field`));
    expect(page.permits.map((p: any) => p.kind)).toEqual(['umrah', 'rawdah', 'rawdah', 'rawdah']);
    const youssef = page.permits.find((p: any) => p.traveller_id === s.family[0].id);
    expect(refusal(await a.api.patch(`/departures/${s.depId}/permits/${youssef.id}`, { end_time: '22:30' }))).toEqual([422, 'end_before_start']);
    expect(ok(await a.api.patch(`/departures/${s.depId}/permits/${youssef.id}`, { slot_time: '22:00', end_time: '22:30' }))).toMatchObject({ slot_time: '22:00', end_time: '22:30' });
    const khadija = page.permits.find((p: any) => p.traveller_id === s.family[1].id);
    ok(await a.api.del(`/departures/${s.depId}/permits/${khadija.id}`));
    expect(ok(await a.api.get(`/departures/${s.depId}/field`)).permits.length).toBe(3);
    expect((await journal(a, 'departure.permits_recorded')).length).toBe(2);
    expect((await journal(a, 'departure.permit_updated'))[0].detail).toMatchObject({ from: { slot_time: '23:00', end_time: '23:45' }, to: { slot_time: '22:00', end_time: '22:30' } });
    expect((await journal(a, 'departure.permit_deleted')).length).toBe(1);
  });
});
