// Visa module: the manifest of a departure (with the rooms of the published rooming plan) and the airline name list,
// as data and as CSV files.
import { describe, expect, it } from 'vitest';
import { bornYearsAgo } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { getApp, makeAgency, makeBooking, makeDeparture, type TestAgency } from './helpers';
import { makeUmrahGroup, ok, type UmrahGroup, validPassport } from './visa.fixtures';

const BOM = '\uFEFF';

async function download(a: TestAgency, url: string) {
  const app = await getApp();
  return app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie: a.api.cookie, 'x-requested-with': 'VoyageApp' } });
}

/** A rooming plan of one stay, written the way the rooming module stores it. `rooms`: label → travellers. */
async function insertPlan(a: TestAgency, depId: string, stayId: string, version: number, status: string, rooms: Record<string, { hotel_room_no?: string; travellers: string[] }>) {
  return a.tenant(async (db) => {
    const plan = await db.insert('rooming_plan', { departure_id: depId, stay_id: stayId, version, status, published_at: status === 'draft' ? null : new Date().toISOString(), created_by: a.ownerId });
    for (const [label, r] of Object.entries(rooms)) {
      const room = await db.insert('room', { plan_id: plan.id, label, capacity: 4, hotel_room_no: r.hotel_room_no ?? null });
      for (const travellerId of r.travellers) await db.insert('room_assignment', { plan_id: plan.id, room_id: room.id, booking_traveller_id: travellerId, created_by: a.ownerId });
    }
    return plan;
  });
}

interface Scene extends UmrahGroup {
  manPassport: any;
  womanPassport: any;
  baby: any;
  aunt: any;
  stranger: any;
  makkah: any;
  madinah: any;
  published: any;
}

/**
 * A group of six who travel — the family of three, a baby, an aunt whose file says "Mlle" but no sex, and a traveller
 * about whom nothing is known — plus people who do not travel: a cancelled traveller, a quote, a cancelled file.
 */
async function scene(a: TestAgency): Promise<Scene> {
  const g = await makeUmrahGroup(a);
  const depId = g.dep.departure.id;
  await a.tenant(async (db) => {
    await db.exec(`UPDATE person SET last_name = 'Bennani', last_name_ar = 'بناني' WHERE id = ANY($1::uuid[])`, [[g.man.person.id, g.boy.person.id]]);
    await db.exec(`UPDATE person SET last_name = 'Aït El-Kébir', first_name_ar = 'خديجة' WHERE id = $1`, [g.woman.person.id]);
    await db.exec('UPDATE booking_traveller SET mahram_person_id = $2 WHERE id = $1', [g.woman.id, g.man.person.id]);
  });
  // The passport spells the names its own way: the airline list follows the passport.
  const manPassport = await validPassport(a, g.man.person.id, { number: 'AB1234567', surname_latin: 'BENNANI', given_names_latin: 'Youssef Ahmed' });
  const womanPassport = await validPassport(a, g.woman.person.id, { number: 'CD7654321' });
  const second = await makeBooking(a, g.dep, [
    { first_name: 'Zineb', last_name: 'Chaoui', sex: 'F', birth_date: bornYearsAgo(1), pax_type: 'infant' },
    { first_name: 'Latifa', last_name: 'Daoudi', sex: null, civility: 'MLLE', birth_date: '1965-03-01', phone: '+212 661-000009' },
    { first_name: 'Reda', last_name: 'Ziani', sex: null, birth_date: null, phone: '=1+1' },
    { first_name: 'Annulé', last_name: 'Aaa', sex: 'M' },
  ]);
  const [baby, aunt, stranger, gone] = second.travellers as [any, any, any, any];
  await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [gone.id]));
  await makeBooking(a, g.dep, [{ first_name: 'Devis', last_name: 'Aab' }], { status: 'quote' });
  await makeBooking(a, g.dep, [{ first_name: 'Dossier', last_name: 'Annulé' }], { status: 'cancelled' });
  // The man's visa is granted.
  ok(await a.api.post(`/departures/${depId}/documents/sync`));
  await a.tenant((db) => db.exec(`UPDATE visa_case SET status = 'approved', visa_no = '6100000001', issued_on = current_date WHERE booking_traveller_id = $1`, [g.man.id]));

  const [makkah, madinah] = g.dep.stays as [any, any];
  // Makkah: an old plan, the published one, and a draft being reworked. Only the published one counts.
  await insertPlan(a, depId, makkah.id, 1, 'superseded', { ANCIENNE: { travellers: [g.man.id, g.woman.id] } });
  const published = await insertPlan(a, depId, makkah.id, 2, 'published', {
    'F-01': { hotel_room_no: '1204', travellers: [g.man.id, g.woman.id, g.boy.id] },
    'F-02': { travellers: [aunt.id, baby.id] },
  });
  await insertPlan(a, depId, makkah.id, 3, 'draft', { BROUILLON: { travellers: [g.man.id, stranger.id] } });
  return { ...g, manPassport, womanPassport, baby, aunt, stranger, makkah, madinah, published };
}

describe('manifest of a departure', () => {
  it('lists every traveller who really travels, with passport, visa, tier, mahram and the room of the published plan', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const depId = s.dep.departure.id;

    const manifest = ok(await a.api.get(`/departures/${depId}/manifest?stay_id=${s.makkah.id}`));
    expect(manifest.departure).toMatchObject({ id: depId, code: s.dep.departure.code, departs_on: s.dep.departure.departs_on });
    expect(manifest.stay).toMatchObject({ id: s.makkah.id, city: 'Makkah', hotel_name: 'Hôtel Test Makkah', seq: 1 });
    expect(manifest.rooming_plan).toMatchObject({ id: s.published.id, version: 2, status: 'published' });
    expect(manifest.stays.map((st: any) => st.city)).toEqual(['Makkah', 'Madinah']);
    // By family name; the cancelled traveller, the quote and the cancelled file are not on the list.
    expect(manifest.items.map((i: any) => [i.no, i.last_name, i.first_name])).toEqual([
      [1, 'Aït El-Kébir', 'Khadija'], [2, 'Bennani', 'Adam'], [3, 'Bennani', 'Youssef'], [4, 'Chaoui', 'Zineb'], [5, 'Daoudi', 'Latifa'], [6, 'Ziani', 'Reda'],
    ]);
    expect(manifest.total).toBe(6);
    const line = (firstName: string) => manifest.items.find((i: any) => i.first_name === firstName);
    expect(line('Youssef')).toEqual({
      no: 3, traveller_id: s.man.id, booking_id: s.bk.booking.id, booking_ref: s.bk.booking.ref, person_id: s.man.person.id, pax_type: 'adult', is_lead: true,
      first_name: 'Youssef', last_name: 'Bennani', first_name_ar: 'يوسف', last_name_ar: 'بناني', sex: 'M', birth_date: '1980-05-12', nationality: 'MAR',
      passport_no: 'AB1234567', passport_expires_on: s.manPassport.expires_on, visa_no: '6100000001', phone: '+212661000001',
      tier_id: s.dep.tiers[0].id, tier_code: 'ECO', tier_name: 'Économique',
      stay_id: s.makkah.id, stay_city: 'Makkah', hotel_name: 'Hôtel Test Makkah', room_label: 'F-01', hotel_room_no: '1204',
      mahram_person_id: null, mahram_name: null,
    });
    expect(line('Khadija')).toMatchObject({ passport_no: 'CD7654321', visa_no: null, room_label: 'F-01', mahram_person_id: s.man.person.id, mahram_name: 'Youssef Bennani', first_name_ar: 'خديجة' });
    expect(line('Adam')).toMatchObject({ pax_type: 'child_with_bed', passport_no: null, passport_expires_on: null, room_label: 'F-01' });
    expect(line('Zineb')).toMatchObject({ pax_type: 'infant', room_label: 'F-02', hotel_room_no: null });
    // Placed only in the draft: no room yet as far as anyone outside is concerned.
    expect(line('Reda')).toMatchObject({ room_label: null, sex: null, birth_date: null });
    expect(manifest.totals).toEqual({ men: 2, women: 2, adults: 4, children: 1, infants: 1, without_passport: 4, without_visa: 5, without_room: 1 });

    // Without a stay: each traveller's first stay. Madinah has no published plan: the rooms are empty, the people are all there.
    const first = ok(await a.api.get(`/departures/${depId}/manifest`));
    expect(first).toMatchObject({ stay: null, rooming_plan: null, total: 6 });
    expect(first.items.map((i: any) => [i.stay_city, i.room_label])).toEqual([['Makkah', 'F-01'], ['Makkah', 'F-01'], ['Makkah', 'F-01'], ['Makkah', 'F-02'], ['Makkah', 'F-02'], ['Makkah', null]]);
    const madinah = ok(await a.api.get(`/departures/${depId}/manifest?stay_id=${s.madinah.id}&format=json`));
    expect(madinah).toMatchObject({ stay: { city: 'Madinah' }, rooming_plan: null, total: 6 });
    expect(madinah.items.every((i: any) => i.room_label === null && i.stay_city === 'Madinah')).toBe(true);
    // The plan is sent to the hotel, then locked: still the plan in force.
    await a.tenant((db) => db.exec(`UPDATE rooming_plan SET status = 'sent_to_hotel' WHERE id = $1`, [s.published.id]));
    expect(ok(await a.api.get(`/departures/${depId}/manifest?stay_id=${s.makkah.id}`)).items[0].room_label).toBe('F-01');

    // A stay of another tier's hotel lists only the travellers of that tier.
    const confort = await a.tenant((db) => db.insert('departure_stay', { departure_id: depId, tier_id: s.dep.tiers[1].id, seq: 1, city: 'Makkah', hotel_id: s.dep.hotelMadinah.id, check_in: s.makkah.check_in, check_out: s.makkah.check_out }));
    expect(ok(await a.api.get(`/departures/${depId}/manifest?stay_id=${confort.id}`))).toMatchObject({ total: 0, items: [] });
    await a.tenant((db) => db.exec('UPDATE booking_traveller SET tier_id = $2 WHERE id = $1', [s.aunt.id, s.dep.tiers[1].id]));
    expect(ok(await a.api.get(`/departures/${depId}/manifest?stay_id=${confort.id}`)).items).toMatchObject([{ first_name: 'Latifa', tier_code: 'CONF', room_label: null }]);

    // A stay of another departure, a malformed id, an unknown format.
    const other = await makeDeparture(a);
    expect((await a.api.get(`/departures/${depId}/manifest?stay_id=${other.stays[0].id}`)).status).toBe(404);
    expect(refusal(await a.api.get(`/departures/${depId}/manifest?stay_id=makkah`))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get(`/departures/${depId}/manifest?format=xlsx`))).toEqual([400, 'validation']);
  });

  it('exports the manifest as a CSV file a spreadsheet opens as it is', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const depId = s.dep.departure.id;
    const res = await download(a, `/departures/${depId}/manifest?stay_id=${s.makkah.id}&format=csv`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toContain(`filename="manifeste-${s.dep.departure.code}-Makkah.csv"`);
    const ref1 = s.bk.booking.ref;
    const ref2 = (await a.tenant((db) => db.one('SELECT b.ref FROM booking b JOIN booking_traveller bt ON bt.booking_id = b.id WHERE bt.id = $1', [s.aunt.id]))).ref;
    expect(res.body).toBe(
      `${BOM}N°;Nom;Prénom;Nom (arabe);Prénom (arabe);Sexe;Date de naissance;Nationalité;N° passeport;Expiration passeport;N° visa;Téléphone;Dossier;Formule;Chambre;N° chambre hôtel;Mahram\r\n` +
        `1;Aït El-Kébir;Khadija;;خديجة;F;1984-09-03;MAR;CD7654321;${s.womanPassport.expires_on};;+212661000002;${ref1};Économique;F-01;1204;Youssef Bennani\r\n` +
        `2;Bennani;Adam;بناني;;M;${s.boy.person.birth_date};MAR;;;;;${ref1};Économique;F-01;1204;\r\n` +
        `3;Bennani;Youssef;بناني;يوسف;M;1980-05-12;MAR;AB1234567;${s.manPassport.expires_on};6100000001;+212661000001;${ref1};Économique;F-01;1204;\r\n` +
        `4;Chaoui;Zineb;;;F;${s.baby.person.birth_date};MAR;;;;;${ref2};Économique;F-02;;\r\n` +
        // A phone number keeps its plus sign; a cell that a spreadsheet would run as a formula is defused.
        `5;Daoudi;Latifa;;;;1965-03-01;MAR;;;;+212 661-000009;${ref2};Économique;F-02;;\r\n` +
        `6;Ziani;Reda;;;;;MAR;;;;'=1+1;${ref2};Économique;;;\r\n`,
    );
  });

  it('gives the airline its name list: LASTNAME/FIRSTNAME TITLE, from the passport when it has the names', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const depId = s.dep.departure.id;
    const list = ok(await a.api.get(`/departures/${depId}/manifest/airline`));
    expect(list.departure).toMatchObject({ id: depId, code: s.dep.departure.code });
    expect(list.items.map((i: any) => [i.no, i.name, i.title])).toEqual([
      [1, 'AIT EL KEBIR/KHADIJA MRS', 'MRS'],
      [2, 'BENNANI/ADAM CHD', 'CHD'],
      // The passport says "Youssef Ahmed": that is what the airline will compare with.
      [3, 'BENNANI/YOUSSEF AHMED MR', 'MR'],
      [4, 'CHAOUI/ZINEB INF', 'INF'],
      // No sex on file, but the file says "Mlle".
      [5, 'DAOUDI/LATIFA MRS', 'MRS'],
      // Nothing says it: left for a person to complete, never guessed from the name.
      [6, 'ZIANI/REDA', null],
    ]);
    expect(list.items[2]).toMatchObject({ traveller_id: s.man.id, booking_ref: s.bk.booking.ref, last_name: 'BENNANI', first_name: 'YOUSSEF AHMED', birth_date: '1980-05-12', passport_no: 'AB1234567', passport_expires_on: s.manPassport.expires_on, nationality: 'MAR', missing: [] });
    expect(list.items[5].missing).toEqual(['title', 'birth_date', 'passport_no', 'passport_expires_on']);
    expect(list.items[1].missing).toEqual(['passport_no', 'passport_expires_on']);
    expect(list).toMatchObject({ total: 6, incomplete: 4 });
    // Twelve on the day of departure is an adult for the airline; one day short of two is still an infant.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE person SET birth_date = ($2::date - interval '12 years')::date WHERE id = $1`, [s.boy.person.id, s.dep.departure.departs_on]);
      await db.exec(`UPDATE person SET birth_date = ($2::date - interval '2 years' + interval '1 day')::date WHERE id = $1`, [s.baby.person.id, s.dep.departure.departs_on]);
    });
    const later = ok(await a.api.get(`/departures/${depId}/manifest/airline?format=json`));
    expect(later.items.map((i: any) => i.name).slice(1, 4)).toEqual(['BENNANI/ADAM MR', 'BENNANI/YOUSSEF AHMED MR', 'CHAOUI/ZINEB INF']);

    const res = await download(a, `/departures/${depId}/manifest/airline?format=csv`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toContain(`filename="liste-compagnie-${s.dep.departure.code}.csv"`);
    const lines = res.body.split('\r\n');
    expect(lines[0]).toBe(`${BOM}NO;NAME;DATE OF BIRTH;PASSPORT NO;PASSPORT EXPIRY;NATIONALITY`);
    expect(lines[1]).toBe(`1;AIT EL KEBIR/KHADIJA MRS;1984-09-03;CD7654321;${s.womanPassport.expires_on};MAR`);
    expect(lines[3]).toBe(`3;BENNANI/YOUSSEF AHMED MR;1980-05-12;AB1234567;${s.manPassport.expires_on};MAR`);
    expect(lines[6]).toBe('6;ZIANI/REDA;;;;MAR');
    expect(lines).toHaveLength(8);
    expect(lines[7]).toBe('');
  });

  it('needs visa.read and stays inside the agency', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    const depId = g.dep.departure.id;
    const cashier = await a.userWithRole('cashier');
    const viewer = await a.userWithRole('viewer');
    for (const url of [`/departures/${depId}/manifest`, `/departures/${depId}/manifest?format=csv`, `/departures/${depId}/manifest/airline`, `/departures/${depId}/manifest/airline?format=csv`]) {
      expect((await cashier.api.get(url)).status, url).toBe(403);
      expect((await viewer.api.get(url)).status, url).toBe(200);
      expect((await b.api.get(url)).status, url).toBe(404);
    }
    // An empty departure gives an empty list, and a file with its header only.
    const empty = await makeDeparture(a);
    expect(ok(await a.api.get(`/departures/${empty.departure.id}/manifest`))).toMatchObject({ total: 0, items: [] });
    expect((await download(a, `/departures/${empty.departure.id}/manifest/airline?format=csv`)).body).toBe(`${BOM}NO;NAME;DATE OF BIRTH;PASSPORT NO;PASSPORT EXPIRY;NATIONALITY\r\n`);
  });
});
