// Rooming after the board: publishing and versions, sending and locking, copying to another stay, the rooming list
// (JSON and CSV), wishes of travellers, and what happens when the files change after a list was issued.
import { beforeAll, describe, expect, it } from 'vitest';
import { systemCtx } from '../src/core/http';
import { emitBookingEvent } from '../src/domain/hooks';
import { addPassport, bornYearsAgo } from './bookings.fixtures';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture } from './helpers';
import { addRooms, assign, auditActions, board, couple, createPlan, ok, refusal, roomMap, solo } from './rooming.fixtures';

let a: TestAgency;

beforeAll(async () => {
  a = await makeAgency();
});

const overview = async (dep: TestDeparture, stayIndex = 0) => ok(await a.api.get(`/departures/${dep.departure.id}/rooming`)).stays[stayIndex];
const auto = async (planId: string, mode: 'all' | 'unplaced' = 'all') => ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode }));

describe('publishing a plan and its versions', () => {
  let dep: TestDeparture;
  let v1: string;
  let v2: string;
  let ops: { api: any; userId: string };
  const men: any[] = [];

  beforeAll(async () => {
    dep = await makeDeparture(a);
    for (const name of ['A', 'B', 'C', 'D']) men.push(await solo(a, dep, 'M', name));
    await couple(a, dep, 'Tazi');
    ops = await a.userWithRole('operations');
    v1 = (await createPlan(a.api, dep)).plan.id;
  });

  it('refuses to publish an empty plan, unplaced travellers and what blocks, with the list of what is missing', async () => {
    const empty = await ops.api.post(`/rooming-plans/${v1}/publish`);
    expect(refusal(empty)).toEqual([422, 'plan_not_ready']);
    expect(empty.body.error.details.unplaced).toHaveLength(6);
    expect(empty.body.error.details.violations).toEqual([]);

    // Three men in a quad, the fourth in a triple he did not buy, the couple not placed yet.
    const [quad] = await addRooms(a.api, v1, 4);
    const [triple] = await addRooms(a.api, v1, 3);
    for (const m of men.slice(0, 3)) ok(await assign(ops.api, v1, m.id, quad.id));
    ok(await assign(ops.api, v1, men[3].id, triple.id));

    const check = ok(await ops.api.post(`/rooming-plans/${v1}/validate`));
    expect(check.ready).toBe(false);
    expect(check.blocking.map((v: any) => v.code)).toEqual(['occupancy_mismatch']);
    expect(check.warnings.map((v: any) => v.code).sort()).toEqual(['underfilled', 'underfilled']);
    expect(check.unplaced.map((u: any) => u.name).sort()).toEqual(['Driss Tazi', 'Naima Tazi']);
    expect(check.counts).toMatchObject({ travellers: 6, placed: 4, unplaced: 2, blocking: 1, warnings: 2 });

    const refused = await ops.api.post(`/rooming-plans/${v1}/publish`);
    expect(refusal(refused)).toEqual([422, 'plan_not_ready']);
    expect(refused.body.error.details.violations.map((v: any) => [v.code, v.traveller_ids])).toEqual([['occupancy_mismatch', [men[3].id]]]);
    expect(refused.body.error.details.unplaced.map((u: any) => u.name).sort()).toEqual(['Driss Tazi', 'Naima Tazi']);
    expect((await board(a.api, v1)).can_publish).toBe(false);
  });

  it('publishes once everyone is placed and every blocking remark is resolved or overridden', async () => {
    const placed = await auto(v1, 'unplaced');
    expect(placed.proposal).toMatchObject({ placed: 2, rooms_created: 1 });
    expect(refusal(await ops.api.post(`/rooming-plans/${v1}/publish`))).toEqual([422, 'plan_not_ready']);
    ok(await a.api.post(`/rooming-plans/${v1}/override`, { traveller_id: men[3].id, reason: 'Accepte la triple, confirmé par écrit' }));
    expect(ok(await ops.api.post(`/rooming-plans/${v1}/validate`)).ready).toBe(true);

    const published = ok(await ops.api.post(`/rooming-plans/${v1}/publish`));
    expect(published.plan).toMatchObject({ id: v1, version: 1, status: 'published', published_by: ops.userId, published_by_name: 'Test operations' });
    expect(published.plan.published_at).toBeTruthy();
    expect(published).toMatchObject({ editable: false, is_live: true, can_publish: false });
    expect(await auditActions(a, v1)).toContain('rooming.plan_published');

    const stay = await overview(dep);
    expect(stay.current_plan).toMatchObject({ id: v1, status: 'published', version: 1 });
    expect(stay.published_plan).toMatchObject({ id: v1 });
    expect(stay).toMatchObject({ changed_since_published: false, can_publish: false });
  });

  it('a published plan is not editable any more', async () => {
    const b = await board(a.api, v1);
    const room = b.rooms[0];
    for (const res of [
      await a.api.post(`/rooming-plans/${v1}/rooms`, { capacity: 2 }),
      await a.api.patch(`/rooms/${room.id}`, { label: 'X' }),
      await a.api.del(`/rooms/${room.id}`),
      await assign(a.api, v1, men[0].id, room.id),
      await a.api.post(`/rooming-plans/${v1}/move`, { traveller_id: men[0].id, room_id: room.id }),
      await a.api.post(`/rooming-plans/${v1}/unassign`, { traveller_id: men[0].id }),
      await a.api.post(`/rooming-plans/${v1}/swap`, { traveller_a: men[0].id, traveller_b: men[3].id }),
      await a.api.post(`/rooming-plans/${v1}/override`, { traveller_id: men[0].id, reason: 'motif' }),
      await a.api.post(`/rooming-plans/${v1}/inventory-override`, { reason: 'motif' }),
      await a.api.post(`/rooming-plans/${v1}/auto`, { mode: 'all' }),
      await a.api.del(`/rooming-plans/${v1}`),
    ]) {
      expect(refusal(res)).toEqual([422, 'plan_not_editable']);
      expect(res.body.error.details).toMatchObject({ status: 'published' });
    }
    expect(refusal(await a.api.post(`/rooming-plans/${v1}/publish`))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.post(`/rooming-plans/${v1}/unlock`))).toEqual([422, 'bad_status']);
  });

  it('a new version starts from the published one and supersedes it when published', async () => {
    const draft = await createPlan(a.api, dep, 0, v1);
    v2 = draft.plan.id;
    expect(draft.plan).toMatchObject({ version: 2, status: 'draft' });
    expect(roomMap(draft)).toEqual(roomMap(await board(a.api, v1)));
    // What was accepted with a reason stays accepted, with its author.
    const d = draft.rooms.flatMap((r: any) => r.occupants).find((o: any) => o.traveller_id === men[3].id);
    expect(d.override).toMatchObject({ reason: 'Accepte la triple, confirmé par écrit', by: a.ownerId, codes: ['occupancy_mismatch'] });
    expect(draft.can_publish).toBe(true);

    let stay = await overview(dep);
    expect(stay.current_plan).toMatchObject({ id: v2, status: 'draft' });
    expect(stay.published_plan).toMatchObject({ id: v1, status: 'published' });
    expect(stay.versions.map((p: any) => [p.version, p.status])).toEqual([
      [2, 'draft'],
      [1, 'published'],
    ]);
    expect(refusal(await a.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[0].id, copy_from_plan_id: v1 }))).toEqual([422, 'draft_exists']);

    // The draft is changed, the published list is not.
    const quad = draft.rooms.find((r: any) => r.capacity === 4);
    ok(await a.api.post(`/rooming-plans/${v2}/move`, { traveller_id: men[3].id, room_id: quad.id }));
    expect((await board(a.api, v1)).rooms.find((r: any) => r.capacity === 3).occupants).toHaveLength(1);
    const emptied = (await board(a.api, v2)).rooms.find((r: any) => r.capacity === 3);
    ok(await a.api.del(`/rooms/${emptied.id}`));

    const published = ok(await ops.api.post(`/rooming-plans/${v2}/publish`));
    expect(published.plan).toMatchObject({ version: 2, status: 'published' });
    expect((await board(a.api, v1)).plan.status).toBe('superseded');
    stay = await overview(dep);
    expect(stay.current_plan).toMatchObject({ id: v2, status: 'published' });
    expect(stay.published_plan).toMatchObject({ id: v2 });
    expect(stay.versions.map((p: any) => [p.version, p.status])).toEqual([
      [2, 'published'],
      [1, 'superseded'],
    ]);
    expect(stay.counts).toMatchObject({ rooms: 2, placed: 6, unplaced: 0 });
  });

  it('is sent to the hotel, locked and unlocked, keeping who did it and when', async () => {
    expect(refusal(await ops.api.post(`/rooming-plans/${v1}/send-to-hotel`))).toEqual([422, 'bad_status']);
    const sent = ok(await ops.api.post(`/rooming-plans/${v2}/send-to-hotel`));
    expect(sent.plan).toMatchObject({ status: 'sent_to_hotel', sent_by: ops.userId, sent_by_name: 'Test operations', published_by: ops.userId });
    expect(sent.plan.sent_at).toBeTruthy();
    expect(refusal(await ops.api.post(`/rooming-plans/${v2}/send-to-hotel`))).toEqual([422, 'bad_status']);

    expect(ok(await ops.api.post(`/rooming-plans/${v2}/lock`)).plan.status).toBe('locked');
    expect(refusal(await ops.api.post(`/rooming-plans/${v2}/lock`))).toEqual([422, 'bad_status']);
    // A locked list is not replaced: no new draft for the stay.
    const refused = await a.api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[0].id, copy_from_plan_id: v2 });
    expect(refusal(refused)).toEqual([422, 'plan_locked']);
    expect(refused.body.error.details).toMatchObject({ plan_id: v2, version: 2 });
    // Unlocking gives back the state before the lock: the hotel has the list.
    expect(ok(await ops.api.post(`/rooming-plans/${v2}/unlock`)).plan).toMatchObject({ status: 'sent_to_hotel', sent_by: ops.userId });
    expect(await auditActions(a, v2)).toEqual(expect.arrayContaining(['rooming.plan_sent', 'rooming.plan_locked', 'rooming.plan_unlocked']));
  });

  it('a draft prepared before the lock waits for the unlock to be published', async () => {
    const v3 = (await createPlan(a.api, dep, 0, v2)).plan.id;
    ok(await ops.api.post(`/rooming-plans/${v2}/lock`));
    expect(refusal(await ops.api.post(`/rooming-plans/${v3}/publish`))).toEqual([422, 'plan_locked']);
    expect(refusal(await ops.api.post(`/rooming-plans/${v3}/lock`))).toEqual([422, 'bad_status']);
    expect(refusal(await ops.api.post(`/rooming-plans/${v3}/send-to-hotel`))).toEqual([422, 'bad_status']);
    ok(await ops.api.post(`/rooming-plans/${v2}/unlock`));
    expect(ok(await ops.api.post(`/rooming-plans/${v3}/publish`)).plan).toMatchObject({ version: 3, status: 'published', sent_at: null });
    const stay = await overview(dep);
    expect(stay.versions.map((p: any) => [p.version, p.status])).toEqual([
      [3, 'published'],
      [2, 'superseded'],
      [1, 'superseded'],
    ]);
    // Published and never sent: unlocking gives back "published".
    ok(await ops.api.post(`/rooming-plans/${v3}/lock`));
    expect(ok(await ops.api.post(`/rooming-plans/${v3}/unlock`)).plan.status).toBe('published');
  });
});

describe('copying a plan to another stay', () => {
  it('Makkah to Madinah: the same groups in rooms of the same size, without what belongs to the first hotel', async () => {
    const dep = await makeDeparture(a);
    for (const name of ['A', 'B', 'C', 'D', 'E']) await solo(a, dep, 'M', name);
    const pair = await couple(a, dep, 'Fassi');
    const makkah = (await createPlan(a.api, dep)).plan.id;
    const first = await auto(makkah);
    expect(roomMap(first)).toEqual({ 'DBL-01': ['Driss', 'Naima'], 'QUAD-01': ['A', 'B', 'C', 'D'], 'QUAD-02': ['E'] });
    const double = first.rooms.find((r: any) => r.label === 'DBL-01');
    ok(await a.api.patch(`/rooms/${double.id}`, { hotel_room_no: '1408', floor: '14', notes: 'Vue Kaaba', is_frozen: true }));
    await addRooms(a.api, makkah, 2, 1, { label: 'Réserve' });
    const ladies = (await addRooms(a.api, makkah, 4, 1, { label: 'Dames', gender_tag: 'F' }))[0];
    expect(ladies.gender_tag).toBe('F');

    const madinah = await createPlan(a.api, dep, 1, makkah);
    expect(madinah.plan).toMatchObject({ version: 1, status: 'draft', stay_id: dep.stays[1].id });
    expect(madinah.stay.city).toBe('Madinah');
    // Rooms nobody sleeps in are not carried to the other hotel.
    expect(roomMap(madinah)).toEqual({ 'DBL-01': ['Driss', 'Naima'], 'QUAD-01': ['A', 'B', 'C', 'D'], 'QUAD-02': ['E'] });
    expect(madinah.rooms.find((r: any) => r.label === 'DBL-01')).toMatchObject({ capacity: 2, gender_tag: 'FAMILY', hotel_room_no: null, floor: null, notes: null, is_frozen: false });
    expect(madinah.counts).toMatchObject({ travellers: 7, placed: 7, unplaced: 0 });
    expect(madinah.can_publish).toBe(true);
    // The two plans are independent.
    ok(await a.api.post(`/rooming-plans/${madinah.plan.id}/unassign`, { traveller_id: pair.wife.id }));
    expect((await board(a.api, makkah)).counts.placed).toBe(7);
    const journal = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE action = 'rooming.plan_created' AND entity_id = $1`, [madinah.plan.id]));
    expect(journal.detail).toMatchObject({ copy_from_plan_id: makkah, rooms: 3, placements: 7 });
  });

  it('only carries the travellers who sleep in the second hotel', async () => {
    const dep = await makeDeparture(a);
    // Madinah is the hotel of the Confort tier only.
    await a.tenant((db) => db.exec('UPDATE departure_stay SET tier_id = $2 WHERE id = $1', [dep.stays[1].id, dep.tiers[1].id]));
    const eco = [await solo(a, dep, 'M', 'Eco1'), await solo(a, dep, 'M', 'Eco2'), await solo(a, dep, 'F', 'Eco3')];
    const conf = await makeBooking(a, dep, [{ sex: 'M', first_name: 'Conf1' }, { sex: 'M', first_name: 'Conf2' }], { tier_id: dep.tiers[1].id });
    await a.tenant((db) => db.exec('UPDATE booking_traveller SET tier_id = $2 WHERE booking_id = $1', [conf.booking.id, dep.tiers[1].id]));
    const makkah = (await createPlan(a.api, dep)).plan.id;
    expect(roomMap(await auto(makkah))).toEqual({ 'QUAD-01': ['Conf1', 'Conf2', 'Eco1', 'Eco2'], 'QUAD-02': ['Eco3'] });

    const madinah = await createPlan(a.api, dep, 1, makkah);
    expect(roomMap(madinah)).toEqual({ 'QUAD-01': ['Conf1', 'Conf2'] });
    expect(madinah.counts).toMatchObject({ travellers: 2, placed: 2, unplaced: 0 });
    expect(eco).toHaveLength(3);

    // A plan of another departure is not a source.
    const other = await makeDeparture(a);
    expect(refusal(await a.api.post(`/departures/${other.departure.id}/rooming/plans`, { stay_id: other.stays[0].id, copy_from_plan_id: makkah }))).toEqual([404, 'not_found']);
  });
});

describe('the rooming list', () => {
  let dep: TestDeparture;
  let planId: string;
  let passportNo: string;

  beforeAll(async () => {
    dep = await makeDeparture(a);
    const family = await makeBooking(a, dep, [
      { sex: 'F', first_name: 'Khadija', last_name: 'El Amrani', first_name_ar: 'خديجة', last_name_ar: 'العمراني', birth_date: '1984-03-09', nationality: 'MAR', occupancy: 2 },
      { sex: 'M', first_name: 'Anas', last_name: 'El Amrani', pax_type: 'child_no_bed', birth_date: bornYearsAgo(3), nationality: 'MAR' },
      { sex: 'F', first_name: 'Hiba', last_name: 'El Amrani', pax_type: 'child_with_bed', birth_date: bornYearsAgo(9), nationality: 'MAR', occupancy: 2 },
    ]);
    const [mother, boy, girl] = family.travellers;
    await a.tenant(async (db) => {
      for (const kid of [boy, girl]) {
        await db.insert('person_relation', { person_id: mother.person_id, related_person_id: kid.person_id, relation: 'child' });
        await db.insert('person_relation', { person_id: kid.person_id, related_person_id: mother.person_id, relation: 'parent' });
      }
    });
    // An older passport and the one in use: the list shows the primary one.
    await addPassport(a, mother.person_id, '2024-01-01', { number: 'OLD0001', is_primary: false });
    passportNo = (await addPassport(a, mother.person_id, '2031-06-30')).number;
    const man = await solo(a, dep, 'M', '=Formule', { last_name: 'Semi;colon', occupancy: 1 });
    planId = (await createPlan(a.api, dep)).plan.id;
    // Labels sort as a person reads them: 2 before 10.
    const [r10] = await addRooms(a.api, planId, 2, 1, { label: 'Ch 10', hotel_room_no: '1010', floor: '10' });
    const [r2] = await addRooms(a.api, planId, 1, 1, { label: 'Ch 2' });
    await addRooms(a.api, planId, 4, 1, { label: 'Ch 1' });
    for (const t of [mother, girl, boy]) ok(await assign(a.api, planId, t.id, r10.id));
    ok(await assign(a.api, planId, man.id, r2.id));
  });

  it('lists occupied rooms in label order with what the hotel asks for', async () => {
    const list = ok(await a.api.get(`/rooming-plans/${planId}/list`));
    expect(list.plan).toMatchObject({ id: planId, version: 1, status: 'draft' });
    expect(list.departure).toMatchObject({ id: dep.departure.id, code: dep.departure.code });
    expect(list.stay).toMatchObject({ city: 'Makkah', hotel_name: 'Hôtel Test Makkah', meal_plan: 'BB', nights: 10, check_in: dep.stays[0].check_in, check_out: dep.stays[0].check_out });
    expect(list.rooms.map((r: any) => [r.label, r.capacity, r.gender_tag, r.hotel_room_no, r.occupants.length])).toEqual([
      ['Ch 2', 1, 'M', null, 1],
      ['Ch 10', 2, 'F', '1010', 3],
    ]);
    // Bed-users first, then the child without bed.
    expect(list.rooms[1].occupants.map((o: any) => [o.first_name, o.uses_bed])).toEqual([
      ['Hiba', true],
      ['Khadija', true],
      ['Anas', false],
    ]);
    expect(list.rooms[1].occupants[1]).toMatchObject({
      name: 'Khadija El Amrani',
      name_ar: 'خديجة العمراني',
      first_name_ar: 'خديجة',
      last_name_ar: 'العمراني',
      sex: 'F',
      birth_date: '1984-03-09',
      nationality: 'MAR',
      passport_number: passportNo,
      passport_expires_on: '2031-06-30',
      pax_type: 'adult',
      is_lead: true,
    });
    expect(list.rooms[1].occupants[1].booking_ref).toMatch(/^BV-/);
    expect(list.rooms[1].occupants[0]).toMatchObject({ passport_number: null, name_ar: null });
    expect(list.totals).toEqual({ rooms: 2, travellers: 4, beds_used: 3, men: 2, women: 2, by_size: [{ capacity: 1, rooms: 1 }, { capacity: 2, rooms: 1 }] });
  });

  it('exports the same list as CSV for a spreadsheet', async () => {
    const res = await a.app.inject({ method: 'GET', url: `/api/rooming-plans/${planId}/list?format=csv`, headers: { cookie: a.api.cookie, 'x-requested-with': 'VoyageApp' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(String(res.headers['content-disposition'])).toContain(`filename="rooming-${dep.departure.code}-Makkah-v1.csv"`);
    expect(res.body.charCodeAt(0)).toBe(0xfeff);
    const lines = res.body.slice(1).split('\r\n');
    expect(lines[0]).toBe('Chambre;N° chambre hôtel;Étage;Lits;Type;Nom;Prénom;Nom (arabe);Prénom (arabe);Sexe;Date de naissance;Nationalité;N° passeport;Lit;Dossier;Pension;Arrivée;Départ;Hôtel');
    expect(lines).toHaveLength(6);
    expect(lines[5]).toBe('');
    // A name with a semicolon is quoted, a cell a spreadsheet would run as a formula is neutralised.
    expect(lines[1]).toMatch(/^Ch 2;;;1;Hommes;"Semi;colon";'=Formule;;;M;1975-01-01;MAR;;oui;BV-\d{4}-\d{5};BB;\d{4}-\d\d-\d\d;\d{4}-\d\d-\d\d;Hôtel Test Makkah$/);
    expect(lines[3]).toBe(`Ch 10;1010;10;2;Femmes;El Amrani;Khadija;العمراني;خديجة;F;1984-03-09;MAR;${passportNo};oui;${lines[3]?.split(';')[14]};BB;${dep.stays[0].check_in};${dep.stays[0].check_out};Hôtel Test Makkah`);
    expect(lines[4]?.split(';').slice(5, 7)).toEqual(['El Amrani', 'Anas']);
    expect(lines[4]?.split(';')[13]).toBe('non');
    expect(refusal(await a.api.get(`/rooming-plans/${planId}/list?format=xlsx`))).toEqual([400, 'validation']);
  });

  it('needs rooming.read and stays inside the agency', async () => {
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get(`/rooming-plans/${planId}/list`)).status).toBe(403);
    const guide = await a.userWithRole('guide');
    expect((await guide.api.get(`/rooming-plans/${planId}/list`)).status).toBe(200);
    const other = await makeAgency();
    expect(refusal(await other.api.get(`/rooming-plans/${planId}/list`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.get(`/rooming-plans/${planId}/list?format=csv`))).toEqual([404, 'not_found']);
  });
});

describe('wishes to share or not to share', () => {
  let dep: TestDeparture;
  const men: any[] = [];

  beforeAll(async () => {
    dep = await makeDeparture(a);
    for (const name of ['A', 'B', 'C', 'D']) men.push(await solo(a, dep, 'M', name, { occupancy: 2 }));
  });

  it('records a wish once per pair, lists it with names and deletes it', async () => {
    const url = `/departures/${dep.departure.id}/share-requests`;
    expect(ok(await a.api.get(url))).toEqual({ items: [], total: 0 });
    const created = ok(await a.api.post(url, { traveller_a: men[0].id, traveller_b: men[1].id, kind: 'apart', note: 'Différend ancien' }));
    expect(created).toMatchObject({
      departure_id: dep.departure.id,
      traveller_a: men[0].id,
      traveller_b: men[1].id,
      traveller_a_name: 'A Test',
      traveller_b_name: 'B Test',
      kind: 'apart',
      note: 'Différend ancien',
      created_by: a.ownerId,
      created_by_name: 'Propriétaire Test',
    });
    expect(created.booking_a_ref).toMatch(/^BV-/);
    // The same pair, in either order, whatever the kind.
    const again = await a.api.post(url, { traveller_a: men[1].id, traveller_b: men[0].id, kind: 'together' });
    expect(refusal(again)).toEqual([422, 'duplicate_request']);
    expect(again.body.error.details).toMatchObject({ request_id: created.id, kind: 'apart' });
    expect(refusal(await a.api.post(url, { traveller_a: men[0].id, traveller_b: men[0].id, kind: 'apart' }))).toEqual([422, 'same_traveller']);
    expect(refusal(await a.api.post(url, { traveller_a: men[0].id, traveller_b: men[1].id, kind: 'never' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(url, { traveller_a: men[0].id, kind: 'apart' }))).toEqual([400, 'validation']);

    const together = ok(await a.api.post(url, { traveller_a: men[0].id, traveller_b: men[3].id, kind: 'together' }));
    expect(together.note).toBeNull();
    const list = ok(await a.api.get(url));
    expect(list.total).toBe(2);
    expect(list.items.map((r: any) => [r.traveller_a_name, r.traveller_b_name, r.kind])).toEqual([
      ['A Test', 'B Test', 'apart'],
      ['A Test', 'D Test', 'together'],
    ]);
    const journal = await a.tenant((db) => db.query(`SELECT action FROM audit_log WHERE entity_type = 'departure' AND entity_id = $1 AND action LIKE 'rooming.%' ORDER BY id`, [dep.departure.id]));
    expect(journal.map((j) => j.action)).toEqual(['rooming.share_request_added', 'rooming.share_request_added']);
  });

  it('the board and the automatic proposal follow the wishes', async () => {
    const planId = (await createPlan(a.api, dep)).plan.id;
    // A and D asked to share, A and B not to: without wishes the proposal would be A+B, C+D.
    expect(roomMap(await auto(planId))).toEqual({ 'DBL-01': ['A', 'D'], 'DBL-02': ['B', 'C'] });
    const b = await board(a.api, planId);
    const first = b.rooms.find((r: any) => r.label === 'DBL-01');
    ok(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[3].id }));
    expect((await board(a.api, planId)).violations.map((v: any) => v.code)).toEqual(['together_request']);
    ok(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[1].id }));
    expect(refusal(await assign(a.api, planId, men[1].id, first.id))).toEqual([422, 'apart_request']);

    // Once the wish is deleted the placement goes through.
    const url = `/departures/${dep.departure.id}/share-requests`;
    const apart = ok(await a.api.get(url)).items.find((r: any) => r.kind === 'apart');
    expect(ok(await a.api.del(`${url}/${apart.id}`))).toEqual({ ok: true });
    expect(refusal(await a.api.del(`${url}/${apart.id}`))).toEqual([404, 'not_found']);
    ok(await assign(a.api, planId, men[1].id, first.id));
    expect(ok(await a.api.get(url)).total).toBe(1);
  });

  it('refuses travellers of another departure or who no longer travel, readers, and other agencies', async () => {
    const url = `/departures/${dep.departure.id}/share-requests`;
    const elsewhere = await makeDeparture(a);
    const stranger = await solo(a, elsewhere, 'M', 'Z');
    expect(refusal(await a.api.post(url, { traveller_a: men[2].id, traveller_b: stranger.id, kind: 'together' }))).toEqual([404, 'not_found']);
    const leaver = await solo(a, dep, 'M', 'Parti');
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [leaver.id]));
    expect(refusal(await a.api.post(url, { traveller_a: men[2].id, traveller_b: leaver.id, kind: 'together' }))).toEqual([422, 'traveller_not_eligible']);

    const guide = await a.userWithRole('guide');
    expect((await guide.api.get(url)).status).toBe(200);
    expect((await guide.api.post(url, { traveller_a: men[2].id, traveller_b: men[1].id, kind: 'together' })).status).toBe(403);
    const kept = ok(await a.api.get(url)).items[0];
    expect((await guide.api.del(`${url}/${kept.id}`)).status).toBe(403);
    expect((await (await a.userWithRole('cashier')).api.get(url)).status).toBe(403);

    const other = await makeAgency();
    expect(refusal(await other.api.get(url))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post(url, { traveller_a: men[2].id, traveller_b: men[1].id, kind: 'together' }))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.del(`${url}/${kept.id}`))).toEqual([404, 'not_found']);
    // A wish of this departure is not deleted through another one.
    expect(refusal(await a.api.del(`/departures/${elsewhere.departure.id}/share-requests/${kept.id}`))).toEqual([404, 'not_found']);
  });
});

describe('when the files change after the rooming was made', () => {
  let dep: TestDeparture;
  let makkah: string;
  let madinah: string;
  let x: any;
  let y: any;

  const workItems = () => a.tenant((db) => db.query(`SELECT id, status, priority, title, entity_type, done_by FROM work_item WHERE kind = 'rooming_changed' AND entity_id = $1 ORDER BY created_at`, [dep.departure.id]));
  const emit = (bookingId: string, event: 'traveller_cancelled' | 'cancelled' | 'updated' | 'confirmed') => a.tenant(async (db) => emitBookingEvent(await systemCtx(db, a.agencyId), bookingId, event));

  beforeAll(async () => {
    dep = await makeDeparture(a);
    x = await makeBooking(a, dep, [{ sex: 'M', first_name: 'X1' }, { sex: 'M', first_name: 'X2' }]);
    y = await makeBooking(a, dep, [{ sex: 'M', first_name: 'Y1' }, { sex: 'M', first_name: 'Y2' }]);
    // Madinah is published; Makkah is still a draft.
    madinah = (await createPlan(a.api, dep, 1)).plan.id;
    await auto(madinah);
    ok(await a.api.post(`/rooming-plans/${madinah}/publish`));
    makkah = (await createPlan(a.api, dep, 0, madinah)).plan.id;
    expect(await workItems()).toEqual([]);
  });

  it('a cancelled traveller leaves the draft; the published list keeps them and a work item asks for a new version', async () => {
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [x.travellers[1].id]));
    // Computed on read, before any hook ran.
    let stay = await overview(dep, 1);
    expect(stay).toMatchObject({ changed_since_published: true, changes: { gone: [x.travellers[1].id], missing: [], bed_changed: [] } });
    expect((await overview(dep, 0)).changed_since_published).toBe(false);

    await emit(x.booking.id, 'traveller_cancelled');
    const draft = await board(a.api, makkah);
    expect(roomMap(draft)).toEqual({ 'QUAD-01': ['X1', 'Y1', 'Y2'] });
    expect(draft.counts).toMatchObject({ travellers: 3, placed: 3, gone: 0 });
    expect(await auditActions(a, makkah)).toContain('rooming.travellers_removed');

    const live = await board(a.api, madinah);
    expect(roomMap(live)).toEqual({ 'QUAD-01': ['X1', 'X2', 'Y1', 'Y2'] });
    expect(live.rooms[0].occupants.find((o: any) => o.first_name === 'X2').gone).toBe(true);
    expect(live.rooms[0].violations.map((v: any) => v.code)).toContain('traveller_gone');
    expect(live.counts).toMatchObject({ travellers: 3, placed: 3, gone: 1 });

    const items = await workItems();
    expect(items).toMatchObject([{ status: 'open', priority: 'high', entity_type: 'departure', title: `Rooming list to reissue: ${dep.departure.code}` }]);
    // The hook and the endpoint can run again: still one work item, nothing more to remove.
    await emit(x.booking.id, 'traveller_cancelled');
    const sync = ok(await a.api.post(`/departures/${dep.departure.id}/rooming/sync`));
    expect(sync).toMatchObject({ removed: 0, work_item_id: items[0]?.id });
    expect(sync.stale_plans).toMatchObject([{ plan_id: madinah, city: 'Madinah', version: 1 }]);
    expect(await workItems()).toHaveLength(1);
    stay = await overview(dep, 1);
    expect(stay.changed_since_published).toBe(true);
  });

  it('publishing a new version without them answers the work item', async () => {
    const v2 = await createPlan(a.api, dep, 1, madinah);
    expect(roomMap(v2)).toEqual({ 'QUAD-01': ['X1', 'Y1', 'Y2'] });
    ok(await a.api.post(`/rooming-plans/${v2.plan.id}/publish`));
    madinah = v2.plan.id;
    expect(await workItems()).toMatchObject([{ status: 'done', done_by: a.ownerId }]);
    expect(await overview(dep, 1)).toMatchObject({ changed_since_published: false, changes: { gone: [], missing: [], bed_changed: [] } });
  });

  it('a cancelled file leaves the draft through the sync endpoint as well; a newly confirmed traveller makes the list out of date', async () => {
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [y.booking.id]));
    const sync = ok(await a.api.post(`/departures/${dep.departure.id}/rooming/sync`));
    expect(sync.removed).toBe(2);
    expect(sync.stale_plans).toMatchObject([{ plan_id: madinah }]);
    expect(roomMap(await board(a.api, makkah))).toEqual({ 'QUAD-01': ['X1'] });
    expect((await workItems()).map((w) => w.status)).toEqual(['done', 'open']);

    const late = await solo(a, dep, 'M', 'Tardif');
    await emit(late.booking_id, 'confirmed');
    const stay = await overview(dep, 1);
    expect(stay.changes.missing).toEqual([late.id]);
    expect(stay.changes.gone.sort()).toEqual([y.travellers[0].id, y.travellers[1].id].sort());
    expect(await workItems()).toHaveLength(2);
  });

  it('a child who now pays for a bed takes one in the draft, and is flagged on the published list', async () => {
    const d2 = await makeDeparture(a);
    const bk = await makeBooking(a, d2, [
      { sex: 'F', first_name: 'Mère', occupancy: 2 },
      { sex: 'F', first_name: 'Fille', pax_type: 'child_no_bed', birth_date: bornYearsAgo(4) },
    ]);
    const [mother, girl] = bk.travellers;
    await a.tenant(async (db) => {
      await db.insert('person_relation', { person_id: mother.person_id, related_person_id: girl.person_id, relation: 'child' });
      await db.insert('person_relation', { person_id: girl.person_id, related_person_id: mother.person_id, relation: 'parent' });
    });
    const live = (await createPlan(a.api, d2, 1)).plan.id;
    expect((await auto(live)).rooms[0]).toMatchObject({ capacity: 2, beds_used: 1 });
    ok(await a.api.post(`/rooming-plans/${live}/publish`));
    const draft = (await createPlan(a.api, d2, 0, live)).plan.id;

    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET pax_type = 'child_with_bed', occupancy = 2 WHERE id = $1`, [girl.id]));
    await emit(bk.booking.id, 'updated');
    expect((await board(a.api, draft)).rooms[0]).toMatchObject({ beds_used: 2, beds_free: 0 });
    const stays = ok(await a.api.get(`/departures/${d2.departure.id}/rooming`)).stays;
    expect(stays[1]).toMatchObject({ changed_since_published: true, changes: { gone: [], missing: [], bed_changed: [girl.id] } });
    expect(stays[0].changed_since_published).toBe(false);
  });

  it('a hook for a file without departure, or a departure without plans, does nothing', async () => {
    const empty = await makeDeparture(a);
    const bk = await makeBooking(a, empty, [{ sex: 'M' }]);
    await emit(bk.booking.id, 'cancelled');
    expect(ok(await a.api.post(`/departures/${empty.departure.id}/rooming/sync`))).toEqual({ removed: 0, stale_plans: [], work_item_id: null });
  });
});
