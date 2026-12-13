// Rooming by hand: plans, rooms, placements and their refusals, overrides, permissions and tenant isolation.
import { beforeAll, describe, expect, it } from 'vitest';
import { bornYearsAgo, userWithPermissions } from './bookings.fixtures';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture } from './helpers';
import { addRooms, assign, auditActions, board, couple, createPlan, ok, refusal, relate, setInventory, shareRequest, solo } from './rooming.fixtures';

let a: TestAgency;

beforeAll(async () => {
  a = await makeAgency();
});

describe('plans of a departure', () => {
  let dep: TestDeparture;
  beforeAll(async () => {
    dep = await makeDeparture(a);
    await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'M' }]);
    // A quote and a cancelled traveller are not roomed.
    await makeBooking(a, dep, [{ sex: 'F' }], { status: 'quote' });
    const bk = await makeBooking(a, dep, [{ sex: 'F' }, { sex: 'F' }]);
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [bk.travellers[1].id]));
  });

  it('shows every stay with its travellers to room before any plan exists', async () => {
    const view = ok(await a.api.get(`/departures/${dep.departure.id}/rooming`));
    expect(view.departure).toMatchObject({ id: dep.departure.id, code: dep.departure.code, status: 'open' });
    expect(view.stays.map((s: any) => [s.stay.city, s.stay.hotel_name, s.current_plan, s.published_plan, s.counts.travellers, s.counts.unplaced, s.changed_since_published])).toEqual([
      ['Makkah', 'Hôtel Test Makkah', null, null, 3, 3, false],
      ['Madinah', 'Hôtel Test Madinah', null, null, 3, 3, false],
    ]);
  });

  it('creates a first draft, refuses a second one, and lists it as the current plan', async () => {
    const b = await createPlan(a.api, dep);
    expect(b.plan).toMatchObject({ version: 1, status: 'draft', stay_id: dep.stays[0].id, departure_id: dep.departure.id, created_by: a.ownerId, created_by_name: 'Propriétaire Test' });
    expect(b).toMatchObject({ editable: true, is_live: false, can_publish: false, rooms: [], violations: [] });
    expect(b.stay).toMatchObject({ city: 'Makkah', nights: 10, meal_plan: 'BB', hotel_name: 'Hôtel Test Makkah' });
    expect(b.counts).toMatchObject({ travellers: 3, placed: 0, unplaced: 3, rooms: 0 });
    // Unplaced travellers come file by file (and share group by share group), the lead first.
    expect(b.unplaced).toHaveLength(2);
    expect(b.unplaced[0]).toMatchObject({ share_group: null, booking_ref: expect.stringMatching(/^BV-/) });
    expect(b.unplaced[0].travellers.map((t: any) => [t.is_lead, t.sex, t.pax_type, t.occupancy, t.uses_bed])).toEqual([
      [true, 'M', 'adult', 4, true],
      [false, 'M', 'adult', 4, true],
    ]);
    expect(b.unplaced[1].travellers).toHaveLength(1);

    const again = await a.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[0].id });
    expect(refusal(again)).toEqual([422, 'draft_exists']);
    expect(again.body.error.details).toMatchObject({ plan_id: b.plan.id, version: 1 });

    const view = ok(await a.api.get(`/departures/${dep.departure.id}/rooming`));
    expect(view.stays[0].current_plan).toMatchObject({ id: b.plan.id, version: 1, status: 'draft' });
    expect(view.stays[0].versions).toHaveLength(1);
    expect(view.stays[1].current_plan).toBeNull();
    expect(await auditActions(a, b.plan.id)).toEqual(['rooming.plan_created']);
  });

  it('deletes a draft, and a new one takes the next free version', async () => {
    const view = ok(await a.api.get(`/departures/${dep.departure.id}/rooming`));
    const planId = view.stays[0].current_plan.id;
    expect(ok(await a.api.del(`/rooming-plans/${planId}`))).toEqual({ ok: true });
    expect(refusal(await a.api.get(`/rooming-plans/${planId}`))).toEqual([404, 'not_found']);
    const b = await createPlan(a.api, dep);
    expect(b.plan.version).toBe(1);
  });

  it('refuses a stay of another departure, a bad body and an unknown departure', async () => {
    const other = await makeDeparture(a);
    expect(refusal(await a.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: other.stays[0].id }))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post(`/departures/${dep.departure.id}/rooming/plans`, {}))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[1].id, extra: 1 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get(`/departures/${a.agencyId}/rooming`))).toEqual([404, 'not_found']);
  });

  it('refuses rooming on a cancelled departure', async () => {
    const gone = await makeDeparture(a, { status: 'cancelled' });
    expect(refusal(await a.api.post(`/departures/${gone.departure.id}/rooming/plans`, { stay_id: gone.stays[0].id }))).toEqual([422, 'departure_locked']);
  });
});

describe('rooms', () => {
  let dep: TestDeparture;
  let planId: string;
  beforeAll(async () => {
    dep = await makeDeparture(a);
    planId = (await createPlan(a.api, dep)).plan.id;
  });

  it('adds one room or several, labelled by size', async () => {
    const [single] = await addRooms(a.api, planId, 1);
    expect(single).toMatchObject({ label: 'SGL-01', capacity: 1, gender_tag: null, gender_tag_auto: true, is_frozen: false, beds_used: 0, beds_free: 1, occupants: [], violations: [] });
    const quads = await addRooms(a.api, planId, 4, 3);
    expect(quads.map((r) => r.label)).toEqual(['QUAD-01', 'QUAD-02', 'QUAD-03']);
    const more = await addRooms(a.api, planId, 4, 2, { floor: '3' });
    expect(more.map((r) => [r.label, r.floor])).toEqual([
      ['QUAD-04', '3'],
      ['QUAD-05', '3'],
    ]);
    const named = await addRooms(a.api, planId, 2, 1, { label: 'Suite 12', gender_tag: 'F', hotel_room_no: '1204' });
    expect(named[0]).toMatchObject({ label: 'Suite 12', gender_tag: 'F', gender_tag_auto: false, hotel_room_no: '1204' });
    const family = await addRooms(a.api, planId, 3, 2, { label: 'Famille' });
    expect(family.map((r) => r.label)).toEqual(['Famille-01', 'Famille-02']);
    expect((await board(a.api, planId)).counts).toMatchObject({ rooms: 9, beds: 1 + 20 + 2 + 6, rooms_used: 0 });
    expect(await auditActions(a, planId)).toContain('rooming.rooms_added');
  });

  it('refuses a label already taken and sizes outside 1 to 6', async () => {
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2, label: 'suite 12' }))).toEqual([422, 'label_taken']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 7 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 0 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2, gender_tag: 'X' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2, count: 500 }))).toEqual([400, 'validation']);
  });

  it('updates a room and deletes an empty one', async () => {
    const [room] = await addRooms(a.api, planId, 5);
    const patched = ok(await a.api.patch(`/rooms/${room.id}`, { label: 'Cinq A', capacity: 6, hotel_room_no: '501', floor: '5', notes: 'Vue Haram', sort_order: 3 })).rooms[0];
    expect(patched).toMatchObject({ id: room.id, label: 'Cinq A', capacity: 6, hotel_room_no: '501', floor: '5', notes: 'Vue Haram', sort_order: 3 });
    expect(refusal(await a.api.patch(`/rooms/${room.id}`, { label: 'QUAD-01' }))).toEqual([422, 'label_taken']);
    expect(refusal(await a.api.patch(`/rooms/${room.id}`, { capacity: 9 }))).toEqual([400, 'validation']);
    // Sending what is stored changes nothing and writes no journal line.
    const before = (await auditActions(a, planId)).length;
    ok(await a.api.patch(`/rooms/${room.id}`, { label: 'Cinq A' }));
    expect((await auditActions(a, planId)).length).toBe(before);
    expect(ok(await a.api.del(`/rooms/${room.id}`))).toEqual({ ok: true });
    expect(refusal(await a.api.del(`/rooms/${room.id}`))).toEqual([404, 'not_found']);
    expect(await auditActions(a, planId)).toEqual(expect.arrayContaining(['rooming.room_updated', 'rooming.room_deleted']));
  });

  it('only a holder of rooming.override declares a mixed room', async () => {
    const ops = await a.userWithRole('operations');
    expect(refusal(await ops.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2, gender_tag: 'MIXED' }))).toEqual([403, 'forbidden']);
    const [room] = ok(await ops.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2 })).rooms;
    expect(refusal(await ops.api.patch(`/rooms/${room.id}`, { gender_tag: 'MIXED' }))).toEqual([403, 'forbidden']);
    expect(ok(await a.api.patch(`/rooms/${room.id}`, { gender_tag: 'MIXED' })).rooms[0]).toMatchObject({ gender_tag: 'MIXED', gender_tag_auto: false });
    // null hands the tag back to the server: an empty room has none.
    expect(ok(await a.api.patch(`/rooms/${room.id}`, { gender_tag: null })).rooms[0]).toMatchObject({ gender_tag: null, gender_tag_auto: true });
  });
});

describe('placing travellers by hand', () => {
  let dep: TestDeparture;
  let planId: string;
  let ops: { api: any; userId: string };
  const men: any[] = [];
  const women: any[] = [];

  beforeAll(async () => {
    dep = await makeDeparture(a);
    for (const name of ['Ali', 'Brahim', 'Chafik', 'Daoud', 'Elias']) men.push(await solo(a, dep, 'M', name));
    for (const name of ['Fatima', 'Ghita']) women.push(await solo(a, dep, 'F', name));
    planId = (await createPlan(a.api, dep)).plan.id;
    ops = await a.userWithRole('operations');
  });

  it('places men in a quad and tags the room by itself', async () => {
    const [quad] = await addRooms(a.api, planId, 4);
    const first = ok(await assign(ops.api, planId, men[0].id, quad.id));
    expect(first.rooms).toHaveLength(1);
    expect(first.rooms[0]).toMatchObject({ id: quad.id, gender_tag: 'M', gender_tag_auto: true, beds_used: 1, beds_free: 3 });
    expect(first.rooms[0].occupants[0]).toMatchObject({
      traveller_id: men[0].id,
      person_id: men[0].person_id,
      booking_id: men[0].booking_id,
      name: 'Ali Test',
      first_name: 'Ali',
      sex: 'M',
      pax_type: 'adult',
      occupancy: 4,
      share_group: null,
      uses_bed: true,
      gone: false,
      override: null,
      family: [],
    });
    expect(first.rooms[0].occupants[0].booking_ref).toMatch(/^BV-\d{4}-\d{5}$/);
    expect(first.rooms[0].occupants[0].age).toBeGreaterThan(50);
    expect(first.rooms[0].violations.map((v: any) => v.code)).toEqual(['underfilled']);
    expect(first.counts).toMatchObject({ travellers: 7, placed: 1, unplaced: 6, beds_used: 1 });

    // Rule 8: one room per traveller and per plan.
    const twice = await assign(ops.api, planId, men[0].id, quad.id);
    expect(refusal(twice)).toEqual([422, 'already_placed']);
    expect(twice.body.error.details).toMatchObject({ traveller_id: men[0].id, room_id: quad.id });
  });

  it('refuses a woman among men without an override, and records the override with its reason and author', async () => {
    const b = await board(a.api, planId);
    const quad = b.rooms.find((r: any) => r.label === 'QUAD-01');
    const refused = await assign(ops.api, planId, women[0].id, quad.id);
    expect(refusal(refused)).toEqual([422, 'mixed_sex']);
    expect(refused.body.error.details).toMatchObject({ overridable: true, room_id: quad.id, traveller_id: women[0].id });
    expect(refused.body.error.details.violations[0]).toMatchObject({ code: 'mixed_sex', level: 'blocking', overridable: true });

    // Operations may place, not override.
    expect(refusal(await assign(ops.api, planId, women[0].id, quad.id, 'Tante de M. Ali, accord des deux familles'))).toEqual([403, 'forbidden']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/assign`, { traveller_id: women[0].id, room_id: quad.id, override_reason: 'x' }))).toEqual([400, 'validation']);

    const placed = ok(await assign(a.api, planId, women[0].id, quad.id, 'Tante de M. Ali, accord des deux familles'));
    const room = placed.rooms[0];
    expect(room.gender_tag).toBe('MIXED');
    const her = room.occupants.find((o: any) => o.traveller_id === women[0].id);
    expect(her.override).toMatchObject({ reason: 'Tante de M. Ali, accord des deux familles', by: a.ownerId, by_name: 'Propriétaire Test', codes: ['mixed_sex'] });
    expect(her.override.at).toBeTruthy();
    expect(room.violations.find((v: any) => v.code === 'mixed_sex')).toMatchObject({ overridden: true, blocks_publish: false });

    const stored = await a.tenant((db) => db.one('SELECT override_reason, override_by, override_codes, uses_bed, created_by FROM room_assignment WHERE plan_id = $1 AND booking_traveller_id = $2', [planId, women[0].id]));
    expect(stored).toMatchObject({ override_reason: 'Tante de M. Ali, accord des deux familles', override_by: a.ownerId, override_codes: ['mixed_sex'], uses_bed: true, created_by: a.ownerId });
    expect(await auditActions(a, planId)).toEqual(expect.arrayContaining(['rooming.assigned', 'rooming.override_recorded']));

    // The next man does not lean on her override.
    expect(refusal(await assign(ops.api, planId, men[1].id, quad.id))).toEqual([422, 'mixed_sex']);
  });

  it('refuses more bed-users than beds, whatever the override', async () => {
    const [double] = await addRooms(a.api, planId, 2);
    ok(await assign(a.api, planId, men[1].id, double.id, 'accepte une double'));
    ok(await assign(a.api, planId, men[2].id, double.id, 'accepte une double'));
    const full = await assign(a.api, planId, men[3].id, double.id, 'un lit en plus');
    expect(refusal(full)).toEqual([422, 'over_capacity']);
    expect(full.body.error.details).toMatchObject({ overridable: false });
    // Shrinking the room under its occupants is refused the same way.
    expect(refusal(await a.api.patch(`/rooms/${double.id}`, { capacity: 1 }))).toEqual([422, 'over_capacity']);
    // They bought quads: the override given with the placement covers the wrong size, and only that.
    const b = await board(a.api, planId);
    const room = b.rooms.find((r: any) => r.id === double.id);
    expect(room.occupants.map((o: any) => o.override.codes)).toEqual([['occupancy_mismatch'], ['occupancy_mismatch']]);
    expect(room.violations.map((v: any) => [v.code, v.overridden])).toEqual([
      ['occupancy_mismatch', true],
      ['occupancy_mismatch', true],
    ]);
  });

  it('moves, swaps and takes out, answering every room touched', async () => {
    const b = await board(a.api, planId);
    const quad = b.rooms.find((r: any) => r.label === 'QUAD-01');
    const double = b.rooms.find((r: any) => r.label === 'DBL-01');
    const [other] = await addRooms(a.api, planId, 4);

    // Not placed yet: nothing to move.
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/move`, { traveller_id: men[4].id, room_id: other.id }))).toEqual([422, 'not_placed']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[4].id }))).toEqual([422, 'not_placed']);

    const moved = ok(await ops.api.post(`/rooming-plans/${planId}/move`, { traveller_id: men[1].id, room_id: other.id }));
    expect(moved.rooms.map((r: any) => [r.label, r.occupants.length]).sort()).toEqual([
      ['DBL-01', 1],
      ['QUAD-02', 1],
    ]);
    // The override of the old room did not travel with him.
    expect(moved.rooms.find((r: any) => r.id === other.id).occupants[0].override).toBeNull();
    expect(refusal(await ops.api.post(`/rooming-plans/${planId}/move`, { traveller_id: men[1].id, room_id: other.id }))).toEqual([422, 'already_placed']);

    // Swapping the woman of the mixed quad with a man who shares with another man is refused like a placement.
    ok(await assign(ops.api, planId, men[3].id, other.id));
    const refused = await ops.api.post(`/rooming-plans/${planId}/swap`, { traveller_a: women[0].id, traveller_b: men[3].id });
    expect(refusal(refused)).toEqual([422, 'mixed_sex']);
    expect(refused.body.error.details).toMatchObject({ overridable: true, room_id: other.id, traveller_id: women[0].id });
    const swapped = ok(await ops.api.post(`/rooming-plans/${planId}/swap`, { traveller_a: men[2].id, traveller_b: men[3].id }));
    expect(swapped.rooms).toHaveLength(2);
    expect(swapped.rooms.find((r: any) => r.id === double.id).occupants.map((o: any) => o.first_name)).toEqual(['Daoud']);
    expect(swapped.rooms.find((r: any) => r.id === other.id).occupants.map((o: any) => o.first_name).sort()).toEqual(['Brahim', 'Chafik']);
    expect(swapped.rooms.find((r: any) => r.id === double.id).occupants[0].override).toBeNull();
    expect(refusal(await ops.api.post(`/rooming-plans/${planId}/swap`, { traveller_a: men[1].id, traveller_b: men[2].id }))).toEqual([422, 'same_room']);
    expect(refusal(await ops.api.post(`/rooming-plans/${planId}/swap`, { traveller_a: men[1].id, traveller_b: men[4].id }))).toEqual([422, 'not_placed']);
    // Nothing moved in the mixed quad.
    expect((await board(a.api, planId)).rooms.find((r: any) => r.id === quad.id).occupants.map((o: any) => o.first_name).sort()).toEqual(['Ali', 'Fatima']);

    const out = ok(await ops.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[3].id }));
    expect(out.rooms).toHaveLength(1);
    expect(out.rooms[0]).toMatchObject({ id: double.id, occupants: [], gender_tag: null, beds_used: 0 });
    expect(out.counts).toMatchObject({ placed: 4, unplaced: 3 });
    expect(await auditActions(a, planId)).toEqual(expect.arrayContaining(['rooming.moved', 'rooming.swapped', 'rooming.unassigned']));
  });

  it('leaves a frozen room alone until it is unfrozen', async () => {
    const b = await board(a.api, planId);
    const other = b.rooms.find((r: any) => r.label === 'QUAD-02');
    const double = b.rooms.find((r: any) => r.label === 'DBL-01');
    expect(ok(await a.api.patch(`/rooms/${other.id}`, { is_frozen: true })).rooms[0].is_frozen).toBe(true);

    expect(refusal(await assign(a.api, planId, men[4].id, other.id))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[1].id }))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/move`, { traveller_id: men[1].id, room_id: double.id }))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/move`, { traveller_id: men[0].id, room_id: other.id }))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/swap`, { traveller_a: men[0].id, traveller_b: men[1].id }))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.patch(`/rooms/${other.id}`, { capacity: 5 }))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.patch(`/rooms/${other.id}`, { gender_tag: 'M' }))).toEqual([422, 'room_frozen']);
    expect(refusal(await a.api.del(`/rooms/${other.id}`))).toEqual([422, 'room_frozen']);
    // What the hotel says about the room can still be noted.
    expect(ok(await a.api.patch(`/rooms/${other.id}`, { hotel_room_no: '214' })).rooms[0]).toMatchObject({ hotel_room_no: '214', is_frozen: true });

    ok(await a.api.patch(`/rooms/${other.id}`, { is_frozen: false }));
    expect(refusal(await a.api.del(`/rooms/${other.id}`))).toEqual([422, 'room_not_empty']);
    ok(await assign(a.api, planId, men[4].id, other.id));
  });

  it('a room tagged by a person only takes that sex', async () => {
    const [ladies] = await addRooms(a.api, planId, 4, 1, { gender_tag: 'F' });
    const refused = await assign(a.api, planId, men[3].id, ladies.id, 'pas de place ailleurs');
    expect(refusal(refused)).toEqual([422, 'gender_tag']);
    expect(refused.body.error.details.overridable).toBe(false);
    ok(await assign(a.api, planId, women[1].id, ladies.id));
    // The tag cannot be turned against the occupants.
    expect(refusal(await a.api.patch(`/rooms/${ladies.id}`, { gender_tag: 'M' }))).toEqual([422, 'gender_tag']);
    expect(ok(await a.api.patch(`/rooms/${ladies.id}`, { gender_tag: null })).rooms[0]).toMatchObject({ gender_tag: 'F', gender_tag_auto: true });
  });

  it('refuses travellers who are not roomed on the stay', async () => {
    const [room] = await addRooms(a.api, planId, 4);
    const option = await makeBooking(a, dep, [{ sex: 'M' }], { status: 'option' });
    expect(refusal(await assign(a.api, planId, option.travellers[0].id, room.id))).toEqual([422, 'traveller_not_eligible']);
    const bk = await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'M' }]);
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [bk.travellers[1].id]));
    expect(refusal(await assign(a.api, planId, bk.travellers[1].id, room.id))).toEqual([422, 'traveller_not_eligible']);
    // A traveller of another departure, an unknown room.
    const elsewhere = await makeDeparture(a);
    const stranger = await solo(a, elsewhere, 'M', 'Zaid');
    expect(refusal(await assign(a.api, planId, stranger.id, room.id))).toEqual([404, 'not_found']);
    expect(refusal(await assign(a.api, planId, bk.travellers[0].id, a.agencyId))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/assign`, { traveller_id: 'x', room_id: room.id }))).toEqual([400, 'validation']);
  });

  it('refuses a traveller whose sex is not recorded, until the person record is completed', async () => {
    const [room] = await addRooms(a.api, planId, 1);
    const unknown = await solo(a, dep, null, 'Inconnu', { occupancy: 1 });
    const refused = await assign(a.api, planId, unknown.id, room.id, 'on verra');
    expect(refusal(refused)).toEqual([422, 'sex_unknown']);
    expect(refused.body.error.details.overridable).toBe(false);
    await a.tenant((db) => db.exec(`UPDATE person SET sex = 'F' WHERE id = $1`, [unknown.person_id]));
    expect(ok(await assign(a.api, planId, unknown.id, room.id)).rooms[0]).toMatchObject({ gender_tag: 'F', violations: [] });
  });
});

describe('families, children and wishes', () => {
  let dep: TestDeparture;
  let planId: string;
  let ops: { api: any; userId: string };

  beforeAll(async () => {
    dep = await makeDeparture(a);
    ops = await a.userWithRole('operations');
  });

  it('a couple shares a double as a family; without the recorded relation the same file is not enough', async () => {
    const married = await couple(a, dep, 'Bennani');
    const unrecorded = await makeBooking(a, dep, [
      { sex: 'M', first_name: 'Hassan', occupancy: 2, share_group: 'A' },
      { sex: 'F', first_name: 'Samira', occupancy: 2, share_group: 'A' },
    ]);
    planId = (await createPlan(a.api, dep)).plan.id;
    const [d1, d2] = await addRooms(a.api, planId, 2, 2);
    ok(await assign(ops.api, planId, married.husband.id, d1.id));
    const room = ok(await assign(ops.api, planId, married.wife.id, d1.id)).rooms[0];
    expect(room).toMatchObject({ gender_tag: 'FAMILY', beds_free: 0, violations: [] });
    expect(room.occupants.map((o: any) => o.family)).toEqual([[{ traveller_id: married.wife.id, relation: 'spouse' }], [{ traveller_id: married.husband.id, relation: 'spouse' }]]);

    ok(await assign(ops.api, planId, unrecorded.travellers[0].id, d2.id));
    expect(refusal(await assign(ops.api, planId, unrecorded.travellers[1].id, d2.id))).toEqual([422, 'mixed_sex']);
    // Once the marriage is recorded on the persons, the placement goes through.
    await relate(a, unrecorded.travellers[0].person_id, unrecorded.travellers[1].person_id, 'spouse');
    expect(ok(await assign(ops.api, planId, unrecorded.travellers[1].id, d2.id)).rooms[0].gender_tag).toBe('FAMILY');
  });

  it('a child sleeps with an adult of their family and a child without bed takes no bed', async () => {
    const family = await makeBooking(a, dep, [
      { sex: 'F', first_name: 'Khadija', last_name: 'Idrissi', occupancy: 2 },
      { sex: 'F', first_name: 'Salma', last_name: 'Idrissi', occupancy: 2, pax_type: 'child_with_bed', birth_date: bornYearsAgo(8) },
      { sex: 'M', first_name: 'Rayan', last_name: 'Idrissi', pax_type: 'child_no_bed', birth_date: bornYearsAgo(3) },
    ]);
    const [mother, girl, boy] = family.travellers;
    const stranger = await solo(a, dep, 'F', 'Zineb', { occupancy: 2 });
    const [d1, d2] = await addRooms(a.api, planId, 2, 2, { label: 'Enfants' });

    // Alone, or with a woman who is not family: refused.
    const alone = await assign(ops.api, planId, girl.id, d1.id);
    expect(refusal(alone)).toEqual([422, 'child_without_family']);
    expect(alone.body.error.details.overridable).toBe(true);
    ok(await assign(ops.api, planId, stranger.id, d2.id));
    expect(refusal(await assign(ops.api, planId, girl.id, d2.id))).toEqual([422, 'child_without_family']);

    // The relation is on the persons: mother first, then her children.
    await relate(a, mother.person_id, girl.person_id, 'child', 'parent');
    await relate(a, mother.person_id, boy.person_id, 'child', 'parent');
    ok(await assign(ops.api, planId, mother.id, d1.id));
    ok(await assign(ops.api, planId, girl.id, d1.id));
    const room = ok(await assign(ops.api, planId, boy.id, d1.id)).rooms[0];
    expect(room).toMatchObject({ beds_used: 2, beds_free: 0, gender_tag: 'F', violations: [] });
    const little = room.occupants.find((o: any) => o.traveller_id === boy.id);
    expect(little).toMatchObject({ pax_type: 'child_no_bed', uses_bed: false, occupancy: 0, age: 3, sex: 'M' });
    expect(little.family).toEqual([{ traveller_id: mother.id, relation: 'parent' }]);

    // With an override the child may sleep elsewhere: the reason is kept on the child's placement.
    ok(await ops.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: girl.id }));
    const elsewhere = ok(await assign(a.api, planId, girl.id, d2.id, 'Dort avec sa tante maternelle (lien non enregistré)')).rooms[0];
    expect(elsewhere.occupants.find((o: any) => o.traveller_id === girl.id).override.codes).toEqual(['child_without_family']);
    expect(elsewhere.violations.map((v: any) => [v.code, v.overridden])).toEqual([['child_without_family', true]]);
  });

  it('keeps apart two travellers who asked for it, unless overridden', async () => {
    const x = await solo(a, dep, 'M', 'Karim');
    const y = await solo(a, dep, 'M', 'Lahcen');
    await shareRequest(a, dep, y.id, x.id, 'apart');
    const [quad] = await addRooms(a.api, planId, 4);
    ok(await assign(ops.api, planId, x.id, quad.id));
    const refused = await assign(ops.api, planId, y.id, quad.id);
    expect(refusal(refused)).toEqual([422, 'apart_request']);
    expect(refused.body.error.details.overridable).toBe(true);
    const room = ok(await assign(a.api, planId, y.id, quad.id, 'Réconciliés, confirmé par téléphone')).rooms[0];
    expect(room.violations.find((v: any) => v.code === 'apart_request')).toMatchObject({ overridden: true, blocks_publish: false, traveller_ids: [y.id, x.id] });
  });

  it('flags a room that is not the size bought, and accepts it with an override on the placement', async () => {
    const buyer = await solo(a, dep, 'F', 'Meryem', { occupancy: 2 });
    const [triple] = await addRooms(a.api, planId, 3);
    const placed = ok(await assign(ops.api, planId, buyer.id, triple.id)).rooms[0];
    const mismatch = placed.violations.find((v: any) => v.code === 'occupancy_mismatch');
    expect(mismatch).toMatchObject({ level: 'warning', overridable: true, overridden: false, blocks_publish: true, details: { bought: 2, capacity: 3 } });

    expect(refusal(await ops.api.post(`/rooming-plans/${planId}/override`, { traveller_id: buyer.id, reason: 'Accepte une triple' }))).toEqual([403, 'forbidden']);
    const accepted = ok(await a.api.post(`/rooming-plans/${planId}/override`, { traveller_id: buyer.id, reason: 'Accepte une triple, geste commercial' })).rooms[0];
    expect(accepted.occupants[0].override).toMatchObject({ reason: 'Accepte une triple, geste commercial', by: a.ownerId, codes: ['occupancy_mismatch'] });
    expect(accepted.violations.find((v: any) => v.code === 'occupancy_mismatch')).toMatchObject({ overridden: true, blocks_publish: false });
    // Nothing more to override for her.
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/override`, { traveller_id: buyer.id, reason: 'encore une fois' }))).toEqual([422, 'nothing_to_override']);

    const withdrawn = ok(await a.api.post(`/rooming-plans/${planId}/override`, { traveller_id: buyer.id, reason: null })).rooms[0];
    expect(withdrawn.occupants[0].override).toBeNull();
    expect(withdrawn.violations.find((v: any) => v.code === 'occupancy_mismatch').overridden).toBe(false);
    expect(await auditActions(a, planId)).toEqual(expect.arrayContaining(['rooming.override_recorded', 'rooming.override_withdrawn']));
  });

  it('warns on the plan while two travellers who asked to share are not together', async () => {
    const p = await solo(a, dep, 'F', 'Nadia');
    const q = await solo(a, dep, 'F', 'Ouafae');
    await shareRequest(a, dep, p.id, q.id, 'together');
    const [r1, r2] = await addRooms(a.api, planId, 4, 2, { label: 'Amies' });
    const one = ok(await assign(ops.api, planId, p.id, r1.id));
    expect(one.violations).toMatchObject([{ code: 'together_request', level: 'warning', blocks_publish: false, room_id: null, traveller_ids: [p.id, q.id] }]);
    expect(ok(await assign(ops.api, planId, q.id, r2.id)).violations.map((v: any) => v.code)).toEqual(['together_request']);
    expect(ok(await ops.api.post(`/rooming-plans/${planId}/move`, { traveller_id: q.id, room_id: r1.id })).violations).toEqual([]);
  });

  it('compares the rooms used with the rooms held, and takes an override on the plan', async () => {
    const before = await board(a.api, planId);
    expect(before.inventory.every((line: any) => line.held === null && line.over === false)).toBe(true);
    const usedDoubles = before.inventory.find((line: any) => line.capacity === 2).used;
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/inventory-override`, { reason: 'rien à dépasser' }))).toEqual([422, 'nothing_to_override']);

    await setInventory(a, dep, 0, { 2: usedDoubles - 1, 3: 5, 4: 10 });
    const after = await board(a.api, planId);
    expect(after.inventory.find((line: any) => line.capacity === 2)).toMatchObject({ used: usedDoubles, held: usedDoubles - 1, over: true });
    expect(after.inventory.find((line: any) => line.capacity === 3)).toMatchObject({ used: 1, held: 5, over: false });
    expect(after.violations.find((v: any) => v.code === 'inventory_exceeded')).toMatchObject({ level: 'warning', overridable: true, overridden: false, blocks_publish: true, details: { capacity: 2, used: usedDoubles, held: usedDoubles - 1 } });
    const view = ok(await a.api.get(`/departures/${dep.departure.id}/rooming`));
    expect(view.stays[0].inventory.find((line: any) => line.capacity === 2).over).toBe(true);

    expect(refusal(await ops.api.post(`/rooming-plans/${planId}/inventory-override`, { reason: "L'hôtel confirme une double de plus" }))).toEqual([403, 'forbidden']);
    const accepted = ok(await a.api.post(`/rooming-plans/${planId}/inventory-override`, { reason: "L'hôtel confirme une double de plus" }));
    expect(accepted.plan).toMatchObject({ inventory_override_reason: "L'hôtel confirme une double de plus", inventory_override_by: a.ownerId, inventory_override_by_name: 'Propriétaire Test' });
    expect(accepted.violations.find((v: any) => v.code === 'inventory_exceeded')).toMatchObject({ overridden: true, blocks_publish: false });
    const withdrawn = ok(await a.api.post(`/rooming-plans/${planId}/inventory-override`, { reason: null }));
    expect(withdrawn.plan.inventory_override_reason).toBeNull();
    expect(withdrawn.violations.find((v: any) => v.code === 'inventory_exceeded').overridden).toBe(false);
    expect(await auditActions(a, planId)).toEqual(expect.arrayContaining(['rooming.inventory_overridden', 'rooming.inventory_override_withdrawn']));
  });

  it('a stay of one tier rooms that tier only', async () => {
    const tiered = await makeDeparture(a);
    await a.tenant((db) => db.exec('UPDATE departure_stay SET tier_id = $2 WHERE id = $1', [tiered.stays[1].id, tiered.tiers[1].id]));
    const eco = await solo(a, tiered, 'M', 'Eco');
    const conf = await makeBooking(a, tiered, [{ sex: 'M', first_name: 'Confort' }], { tier_id: tiered.tiers[1].id });
    await a.tenant((db) => db.exec('UPDATE booking_traveller SET tier_id = $2 WHERE id = $1', [conf.travellers[0].id, tiered.tiers[1].id]));
    const view = ok(await a.api.get(`/departures/${tiered.departure.id}/rooming`));
    expect(view.stays.map((s: any) => [s.stay.city, s.stay.tier_code, s.counts.travellers])).toEqual([
      ['Makkah', null, 2],
      ['Madinah', 'CONF', 1],
    ]);
    const madinah = await createPlan(a.api, tiered, 1);
    const [room] = await addRooms(a.api, madinah.plan.id, 4);
    expect(refusal(await assign(a.api, madinah.plan.id, eco.id, room.id))).toEqual([422, 'traveller_not_eligible']);
    ok(await assign(a.api, madinah.plan.id, conf.travellers[0].id, room.id));
  });
});

describe('permissions and isolation', () => {
  let dep: TestDeparture;
  let planId: string;
  let roomId: string;
  let traveller: any;

  beforeAll(async () => {
    dep = await makeDeparture(a);
    traveller = await solo(a, dep, 'M', 'Omar');
    planId = (await createPlan(a.api, dep)).plan.id;
    roomId = (await addRooms(a.api, planId, 4))[0].id;
  });

  it('a role without rooming rights sees nothing; a reader reads and changes nothing', async () => {
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get(`/departures/${dep.departure.id}/rooming`)).status).toBe(403);
    expect((await cashier.api.get(`/rooming-plans/${planId}`)).status).toBe(403);

    const guide = await a.userWithRole('guide');
    expect((await guide.api.get(`/departures/${dep.departure.id}/rooming`)).status).toBe(200);
    expect((await guide.api.get(`/rooming-plans/${planId}`)).status).toBe(200);
    expect((await guide.api.post(`/rooming-plans/${planId}/validate`)).status).toBe(200);
    for (const res of [
      await guide.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[1].id }),
      await guide.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2 }),
      await guide.api.patch(`/rooms/${roomId}`, { label: 'X' }),
      await guide.api.del(`/rooms/${roomId}`),
      await guide.api.del(`/rooming-plans/${planId}`),
      await assign(guide.api, planId, traveller.id, roomId),
      await guide.api.post(`/rooming-plans/${planId}/move`, { traveller_id: traveller.id, room_id: roomId }),
      await guide.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: traveller.id }),
      await guide.api.post(`/rooming-plans/${planId}/swap`, { traveller_a: traveller.id, traveller_b: traveller.id }),
      await guide.api.post(`/rooming-plans/${planId}/override`, { traveller_id: traveller.id, reason: 'motif' }),
      await guide.api.post(`/rooming-plans/${planId}/inventory-override`, { reason: 'motif' }),
      await guide.api.post(`/rooming-plans/${planId}/publish`),
      await guide.api.post(`/departures/${dep.departure.id}/rooming/sync`),
    ]) {
      expect(res.status).toBe(403);
    }
  });

  it('writing does not give the right to publish', async () => {
    const writer = await userWithPermissions(a, ['rooming.read', 'rooming.write']);
    ok(await assign(writer.api, planId, traveller.id, roomId));
    expect((await writer.api.post(`/rooming-plans/${planId}/publish`)).status).toBe(403);
    expect((await writer.api.post(`/rooming-plans/${planId}/lock`)).status).toBe(403);
    expect((await writer.api.post(`/rooming-plans/${planId}/send-to-hotel`)).status).toBe(403);
  });

  it('a user limited to another branch does not see the departure', async () => {
    const branch = await a.tenant((db) => db.insert('branch', { code: 'TNG', name: 'Tanger', city: 'Tanger' }));
    await a.tenant((db) => db.exec('UPDATE departure SET branch_id = $2 WHERE id = $1', [dep.departure.id, a.branchId]));
    const elsewhere = await a.userWithRole('operations', { branchId: branch.id });
    expect(refusal(await elsewhere.api.get(`/departures/${dep.departure.id}/rooming`))).toEqual([404, 'not_found']);
    expect(refusal(await elsewhere.api.get(`/rooming-plans/${planId}`))).toEqual([404, 'not_found']);
    expect(refusal(await elsewhere.api.patch(`/rooms/${roomId}`, { label: 'X' }))).toEqual([404, 'not_found']);
    await a.tenant((db) => db.exec('UPDATE departure SET branch_id = NULL WHERE id = $1', [dep.departure.id]));
  });

  it('another agency gets 404 on everything of this one', async () => {
    const b = await makeAgency();
    const theirs = await makeDeparture(b);
    const theirPlan = (await createPlan(b.api, theirs)).plan.id;
    const [theirRoom] = await addRooms(b.api, theirPlan, 4);
    for (const res of [
      await b.api.get(`/departures/${dep.departure.id}/rooming`),
      await b.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[1].id }),
      await b.api.get(`/rooming-plans/${planId}`),
      await b.api.del(`/rooming-plans/${planId}`),
      await b.api.post(`/rooming-plans/${planId}/rooms`, { capacity: 2 }),
      await b.api.patch(`/rooms/${roomId}`, { label: 'X' }),
      await b.api.del(`/rooms/${roomId}`),
      await b.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: traveller.id }),
      await b.api.post(`/rooming-plans/${planId}/publish`),
      await b.api.post(`/rooming-plans/${planId}/validate`),
      // Their own plan, our traveller and our room.
      await assign(b.api, theirPlan, traveller.id, theirRoom.id),
      await b.api.post(`/departures/${theirs.departure.id}/rooming/plans`, { stay_id: theirs.stays[1].id, copy_from_plan_id: planId }),
    ]) {
      expect(refusal(res)).toEqual([404, 'not_found']);
    }
    expect((await board(a.api, planId)).counts.placed).toBe(1);
  });
});
