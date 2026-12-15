// Module "pack": the pilgrim's pack of a departure. Groups and their guides, the programme day by day, packs issued
// from a frozen copy, the photos a pack prints, and the public contact page a badge's QR code opens.
import { describe, expect, it } from 'vitest';
import { writeStoredFile } from '../src/domain/file-store';
import { refusal } from './departures.fixtures';
import { withOwner as withOwnerDb } from '../src/core/db';
import { makeAgency, makeBooking, makeClient, makeDeparture, type TestAgency, type TestDeparture } from './helpers';
import { ok } from './visa.fixtures';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function journal(a: TestAgency, action: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 ORDER BY id', [action]));
}

/** A photo document with its file on disk, written the way the customer file stores it. */
async function addPhoto(a: TestAgency, personId: string, primary = true): Promise<string> {
  const attachment = await a.tenant(async (db) => {
    const doc = await db.insert('person_document', { person_id: personId, kind: 'photo', is_primary: primary });
    const file = await db.insert('attachment', {
      entity_type: 'person_document', entity_id: doc.id, kind: 'photo', file_name: 'photo.png', mime_type: 'image/png',
      size_bytes: PNG.length, sha256: 'x'.repeat(64), storage_key: 'k', uploaded_by: a.ownerId,
    });
    await db.update('person_document', doc.id, { attachment_id: file.id });
    return file;
  });
  await writeStoredFile(a.agencyId, attachment.id, PNG);
  return attachment.id as string;
}

interface Scene {
  dep: TestDeparture;
  depId: string;
  family: any[];
  second: any[];
  guide: any;
  doctor: any;
}

/**
 * An open Umrah departure with addresses on its hotels, a group leader and a doctor, a family of three on the
 * economy tier and a couple on the comfort tier whose Makkah hotel is their own.
 */
async function scene(a: TestAgency): Promise<Scene> {
  const dep = await makeDeparture(a);
  const depId = dep.departure.id;
  const family = (await makeBooking(a, dep, [
    { first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي' },
    { first_name: 'Khadija', last_name: 'Alaoui', sex: 'F' },
    { first_name: 'Adam', last_name: 'Alaoui', pax_type: 'child_with_bed' },
  ])).travellers;
  const second = (await makeBooking(a, dep, [{ first_name: 'Omar', last_name: 'Berrada' }, { first_name: 'Salma', last_name: 'Berrada', sex: 'F' }])).travellers;
  const { guide, doctor } = await a.tenant(async (db) => {
    await db.exec(`UPDATE hotel SET address = 'Ibrahim Al Khalil St, Makkah', map_url = 'https://maps.example.test/m' WHERE id = $1`, [dep.hotelMakkah.id]);
    await db.exec(`UPDATE hotel SET address = 'King Fahd Rd, Madinah' WHERE id = $1`, [dep.hotelMadinah.id]);
    // The couple travel in comfort: their Makkah nights are in a better hotel, the Madinah stay is everyone's.
    const conf = dep.tiers[1];
    await db.exec('UPDATE booking_traveller SET tier_id = $1 WHERE id = ANY($2::uuid[])', [conf.id, second.map((t: any) => t.id)]);
    const better = await db.insert('hotel', { name: 'Hôtel Confort Makkah', city: 'Makkah', country: 'SA', address: 'Ajyad St, Makkah' });
    await db.exec('UPDATE departure_stay SET tier_id = $1 WHERE id = $2', [dep.tiers[0].id, dep.stays[0].id]);
    await db.insert('departure_stay', { departure_id: depId, tier_id: conf.id, seq: 1, city: 'Makkah', hotel_id: better.id, check_in: dep.stays[0].check_in, check_out: dep.stays[0].check_out });
    const guide = await db.insert('departure_staff', { departure_id: depId, role: 'group_leader', full_name: 'Hassan Mourchid', phone: '+212 600-111222' });
    const doctor = await db.insert('departure_staff', { departure_id: depId, role: 'doctor', full_name: 'Dr Amina', phone: '+212 600-333444' });
    return { guide, doctor };
  });
  return { dep, depId, family, second, guide, doctor };
}

describe('groups of a departure', () => {
  it('are created with a guide of the same departure, hold travellers, and let them go when deleted', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const groupA = ok(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe A', name_ar: 'المجموعة أ', guide_staff_id: s.guide.id }));
    expect(groupA).toMatchObject({ name: 'Groupe A', name_ar: 'المجموعة أ', guide_staff_id: s.guide.id, guide_name: 'Hassan Mourchid', guide_phone: '+212 600-111222', traveller_count: 0, sort_order: 0 });
    expect(refusal(await a.api.post(`/departures/${s.depId}/groups`, { name: 'groupe a' }))).toEqual([422, 'group_name_taken']);

    // A guide from another departure is not this group's guide.
    const other = await makeDeparture(a);
    const stranger = await a.tenant((db) => db.insert('departure_staff', { departure_id: other.departure.id, role: 'guide', full_name: 'Ailleurs' }));
    expect(refusal(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe B', guide_staff_id: stranger.id }))).toEqual([422, 'guide_not_on_departure']);
    const groupB = ok(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe B' }));
    expect(groupB).toMatchObject({ guide_staff_id: null, guide_name: null, sort_order: 1 });

    const assigned = ok(await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: groupA.id, traveller_ids: s.family.map((t) => t.id) }));
    expect(assigned.changed).toBe(3);
    expect(assigned.groups.map((g: any) => [g.name, g.traveller_count])).toEqual([['Groupe A', 3], ['Groupe B', 0]]);
    // Sending the same travellers again changes nothing and writes nothing.
    expect(ok(await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: groupA.id, traveller_ids: [s.family[0].id] })).changed).toBe(0);
    expect(await journal(a, 'departure.group_assigned')).toHaveLength(1);

    // Only travellers who really travel on this departure.
    const elsewhere = (await makeBooking(a, other)).travellers[0];
    const cancelled = (await makeBooking(a, s.dep, [{ first_name: 'Parti' }])).travellers[0];
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [cancelled.id]));
    const refused = await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: groupB.id, traveller_ids: [s.second[0].id, elsewhere.id, cancelled.id] });
    expect(refusal(refused)).toEqual([422, 'traveller_not_on_departure']);
    expect(refused.body.error.details.traveller_ids.sort()).toEqual([elsewhere.id, cancelled.id].sort());
    expect(refusal(await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: (await makeDepartureGroup(a, other.departure.id)).id, traveller_ids: [s.second[0].id] }))).toEqual([404, 'not_found']);

    // Renamed, then out of a group, then deleted: its travellers stay on the departure without a group.
    expect(ok(await a.api.patch(`/departures/${s.depId}/groups/${groupA.id}`, { name: 'Groupe Rouge' })).name).toBe('Groupe Rouge');
    expect(ok(await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: null, traveller_ids: [s.family[2].id] })).changed).toBe(1);
    expect(ok(await a.api.del(`/departures/${s.depId}/groups/${groupA.id}`))).toEqual({ ok: true, travellers_released: 2 });
    const left = await a.tenant((db) => db.query('SELECT departure_group_id FROM booking_traveller WHERE id = ANY($1::uuid[])', [s.family.map((t) => t.id)]));
    expect(left.every((r: any) => r.departure_group_id === null)).toBe(true);
    expect((await journal(a, 'departure.group_created')).map((l) => l.summary)).toEqual([expect.stringContaining('Groupe A'), expect.stringContaining('Groupe B')]);
    expect(await journal(a, 'departure.group_updated')).toHaveLength(1);
    expect((await journal(a, 'departure.group_deleted'))[0].detail).toMatchObject({ travellers_released: 2 });

    // When the guide's assignment is removed, the group stays, without a guide.
    const groupC = ok(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe C', guide_staff_id: s.guide.id }));
    ok(await a.api.del(`/departures/${s.depId}/staff/${s.guide.id}`));
    expect(ok(await a.api.get(`/departures/${s.depId}/groups`)).items.find((g: any) => g.id === groupC.id)).toMatchObject({ guide_staff_id: null });
  });

  it('are changed only by those who may change the departure, and not once it is over', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const guideUser = await a.userWithRole('guide');
    expect(ok(await guideUser.api.get(`/departures/${s.depId}/groups`)).items).toEqual([]);
    expect((await guideUser.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe A' })).status).toBe(403);
    expect((await guideUser.api.post(`/departures/${s.depId}/days`, { day_no: 1, title: 'Départ' })).status).toBe(403);
    expect((await guideUser.api.post(`/departures/${s.depId}/packs`)).status).toBe(403);

    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'completed' WHERE id = $1`, [s.depId]));
    expect(refusal(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe A' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${s.depId}/packs`))).toEqual([422, 'departure_locked']);

    // Another agency sees nothing of it.
    const b = await makeAgency();
    expect((await b.api.get(`/departures/${s.depId}/groups`)).status).toBe(404);
    expect((await b.api.get(`/departures/${s.depId}/pack`)).status).toBe(404);
  });
});

async function makeDepartureGroup(a: TestAgency, departureId: string): Promise<any> {
  return a.tenant((db) => db.insert('departure_group', { departure_id: departureId, name: 'Ailleurs' }));
}

describe('programme of a departure', () => {
  it('holds one entry per day between the departure day and the return day, with its date', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const first = ok(await a.api.post(`/departures/${s.depId}/days`, { day_no: 1, city: 'Casablanca', title: 'Départ de Casablanca', title_ar: 'الانطلاق من الدار البيضاء', body: 'Rendez-vous à 6 h au terminal 1.' }));
    expect(first).toMatchObject({ day_no: 1, date: s.dep.departure.departs_on, city: 'Casablanca', body_ar: null });
    const third = ok(await a.api.post(`/departures/${s.depId}/days`, { day_no: 3, title: 'Visite de Jabal Al-Nour', city: '' }));
    expect(third.city).toBeNull();
    expect(third.date).toBe(new Date(Date.parse(`${s.dep.departure.departs_on}T00:00:00Z`) + 2 * 86400_000).toISOString().slice(0, 10));

    // 14 nights: 15 days, from day 1 to day 15.
    expect(ok(await a.api.post(`/departures/${s.depId}/days`, { day_no: 15, title: 'Retour' })).date).toBe(s.dep.departure.returns_on);
    expect(refusal(await a.api.post(`/departures/${s.depId}/days`, { day_no: 16, title: 'Trop tard' }))).toEqual([422, 'day_outside_trip']);
    expect(refusal(await a.api.post(`/departures/${s.depId}/days`, { day_no: 3, title: 'Encore' }))).toEqual([422, 'day_taken']);
    expect((await a.api.post(`/departures/${s.depId}/days`, { day_no: 2, title: '' })).status).toBe(400);
    expect(refusal(await a.api.patch(`/departures/${s.depId}/days/${third.id}`, { day_no: 1 }))).toEqual([422, 'day_taken']);

    expect(ok(await a.api.patch(`/departures/${s.depId}/days/${third.id}`, { day_no: 4, body_ar: 'زيارة غار حراء' }))).toMatchObject({ day_no: 4, body_ar: 'زيارة غار حراء' });
    ok(await a.api.del(`/departures/${s.depId}/days/${first.id}`));
    expect(ok(await a.api.get(`/departures/${s.depId}/days`)).items.map((d: any) => d.day_no)).toEqual([4, 15]);
    expect((await journal(a, 'departure.day_created')).length).toBe(3);
    expect((await journal(a, 'departure.day_updated'))[0].detail.changed.sort()).toEqual(['body_ar', 'day_no']);
    expect(await journal(a, 'departure.day_deleted')).toHaveLength(1);
  });
});

describe('the pack of a departure', () => {
  it('shows what is missing before it is printed', async () => {
    const a = await makeAgency();
    const empty = await makeDeparture(a);
    const bare = ok(await a.api.get(`/departures/${empty.departure.id}/pack`));
    expect(bare.travellers).toEqual([]);
    expect(bare.contact_path).toBeNull();
    expect(bare.warnings.map((w: any) => w.code)).toEqual(['no_travellers', 'no_guide', 'hotel_without_address', 'no_programme', 'no_agency_phone', 'no_emergency_phone']);
    expect(refusal(await a.api.post(`/departures/${empty.departure.id}/packs`))).toEqual([422, 'no_travellers']);

    const s = await scene(a);
    await addPhoto(a, s.family[0].person.id);
    ok(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe A' }));
    await a.tenant((db) => db.exec(`UPDATE departure_staff SET phone = NULL WHERE id = $1`, [s.guide.id]));
    const view = ok(await a.api.get(`/departures/${s.depId}/pack`));
    expect(view.travellers).toHaveLength(5);
    expect(view.travellers.find((t: any) => t.first_name === 'Youssef')).toMatchObject({ has_photo: true, group_id: null, first_name_ar: 'يوسف', tier_name: 'Économique' });
    expect(view.warnings).toEqual([
      { code: 'missing_photos', count: 4 },
      { code: 'travellers_without_group', count: 5 },
      { code: 'guide_without_phone', count: 1 },
      { code: 'no_programme' },
      { code: 'no_agency_phone' },
      { code: 'no_emergency_phone' },
    ]);
    // The overview never carries a passport, a phone or a birth date of a traveller.
    expect(Object.keys(view.travellers[0]).sort()).toEqual(['booking_id', 'booking_ref', 'first_name', 'first_name_ar', 'group_id', 'has_photo', 'id', 'last_name', 'last_name_ar', 'person_id', 'tier_name']);
  });

  it('is issued with a number from a frozen copy, and later changes do not touch it', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    await a.tenant((db) => db.exec(`UPDATE agency SET phone = '+212 522-000000' WHERE id = $1`, [a.agencyId]));
    ok(await a.api.patch('/agency', { settings: { pilgrim_pack: { emergency_phone: '+212 661-999999', advice: 'Gardez votre badge sur vous.', advice_ar: 'احتفظ ببطاقتك معك.', useful_phones: [{ label: 'Consulat', label_ar: 'القنصلية', phone: '+966 12 000 0000' }], badge_shows: { photo: true, name_ar: true, hotels: true, guide: true, agency_phone: true, emergency_phone: true, qr: true }, tags_per_traveller: 3 } } }));
    const photo = await addPhoto(a, s.family[0].person.id);
    // An older, non-primary photo is not the one printed.
    await addPhoto(a, s.family[0].person.id, false);
    const guideB = await a.tenant((db) => db.insert('departure_staff', { departure_id: s.depId, role: 'guide', full_name: 'Karim Guide', phone: '+212 600-555666' }));
    const groupB = ok(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe B', guide_staff_id: guideB.id }));
    const groupA = ok(await a.api.post(`/departures/${s.depId}/groups`, { name: 'Groupe A', sort_order: 0 }));
    await a.api.patch(`/departures/${s.depId}/groups/${groupB.id}`, { sort_order: 1 });
    ok(await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: groupA.id, traveller_ids: s.family.map((t) => t.id) }));
    ok(await a.api.post(`/departures/${s.depId}/groups/assign`, { group_id: groupB.id, traveller_ids: s.second.map((t) => t.id) }));
    ok(await a.api.post(`/departures/${s.depId}/days`, { day_no: 1, title: 'Départ' }));

    const issued = ok(await a.api.post(`/departures/${s.depId}/packs`));
    expect(issued.number).toMatch(/^PK-\d{4}-\d{5}$/);
    expect(issued.traveller_count).toBe(5);
    const snap = issued.snapshot;
    expect(snap.contact_path).toMatch(/^\/contact\/[A-Za-z0-9_-]{16,64}$/);
    expect(snap.agency).toMatchObject({ trade_name: 'Agence Test', phone: '+212 522-000000' });
    expect(snap.settings).toMatchObject({ emergency_phone: '+212 661-999999', tags_per_traveller: 3, useful_phones: [{ label: 'Consulat' }] });
    expect(snap.departure).toMatchObject({ code: s.dep.departure.code, departs_on: s.dep.departure.departs_on, nights: 14 });
    expect(snap.days).toEqual([expect.objectContaining({ day_no: 1, title: 'Départ', date: s.dep.departure.departs_on })]);
    // Sorted by group, then name.
    expect(snap.travellers.map((t: any) => [t.group_name, t.first_name])).toEqual([['Groupe A', 'Adam'], ['Groupe A', 'Khadija'], ['Groupe A', 'Youssef'], ['Groupe B', 'Omar'], ['Groupe B', 'Salma']]);
    const youssef = snap.travellers.find((t: any) => t.first_name === 'Youssef');
    const omar = snap.travellers.find((t: any) => t.first_name === 'Omar');
    expect(youssef.photo_attachment_id).toBe(photo);
    expect(omar.photo_attachment_id).toBeNull();
    // Each traveller sleeps in the hotels of their own tier.
    const hotelsOf = (t: any) => t.stay_ids.map((id: string) => snap.stays.find((st: any) => st.id === id).hotel_name);
    expect(hotelsOf(youssef)).toEqual(['Hôtel Test Makkah', 'Hôtel Test Madinah']);
    expect(hotelsOf(omar)).toEqual(['Hôtel Confort Makkah', 'Hôtel Test Madinah']);
    // Group B has its own guide; group A has none, so the group leader of the departure is named.
    expect(omar.guide).toEqual({ name: 'Karim Guide', role: 'guide', phone: '+212 600-555666' });
    expect(youssef.guide).toEqual({ name: 'Hassan Mourchid', role: 'group_leader', phone: '+212 600-111222' });
    // Nothing the badges do not print: no passport, no phone, no birth date of a traveller.
    expect(Object.keys(youssef).sort()).toEqual(['booking_ref', 'first_name', 'first_name_ar', 'group_id', 'group_name', 'group_name_ar', 'guide', 'id', 'last_name', 'last_name_ar', 'photo_attachment_id', 'stay_ids', 'tier_name']);

    const audit = await journal(a, 'pack.issued');
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity_type: 'pack_document', entity_id: issued.id, user_id: a.ownerId });

    // The departure changes: the pack issued keeps what it printed; a new pack has a new number and the same key.
    await a.tenant((db) => db.exec(`UPDATE person SET first_name = 'Youssef-Changé' WHERE id = $1`, [s.family[0].person.id]));
    const again = ok(await a.api.get(`/packs/${issued.id}`));
    expect(again.snapshot.travellers.map((t: any) => t.first_name)).toContain('Youssef');
    expect(again).toMatchObject({ number: issued.number, traveller_count: 5, departure_id: s.depId, issued_by_name: 'Propriétaire Test' });
    const second = ok(await a.api.post(`/departures/${s.depId}/packs`));
    expect(second.number).not.toBe(issued.number);
    expect(second.snapshot.contact_path).toBe(snap.contact_path);
    expect(second.snapshot.travellers.map((t: any) => t.first_name)).toContain('Youssef-Changé');
    expect(ok(await a.api.get(`/departures/${s.depId}/packs`)).items.map((p: any) => p.number)).toEqual([second.number, issued.number]);
    expect(ok(await a.api.get(`/departures/${s.depId}/pack`)).contact_path).toBe(snap.contact_path);

    // An issued pack is a record: the agency cannot delete it.
    await expect(a.tenant((db) => db.exec('DELETE FROM pack_document WHERE id = $1', [issued.id]))).rejects.toThrow(/not allowed/);
    // Another agency cannot open it.
    const b = await makeAgency();
    expect((await b.api.get(`/packs/${issued.id}`)).status).toBe(404);
  });

  it('sends only the photos the pack prints, to those who may open the departure', async () => {
    const a = await makeAgency();
    const s = await scene(a);
    const photo = await addPhoto(a, s.family[0].person.id);
    const notPrinted = await addPhoto(a, s.second[0].person.id);
    const issued = ok(await a.api.post(`/departures/${s.depId}/packs`));
    // The second photo was added after the issue: the pack does not carry it.
    const later = await addPhoto(a, s.second[1].person.id);
    const res = await a.app.inject({ method: 'GET', url: `/api/packs/${issued.id}/photos/${photo}`, headers: { cookie: a.api.cookie, 'x-requested-with': 'VoyageApp' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(Buffer.from(res.rawPayload).equals(PNG)).toBe(true);
    expect((await a.api.get(`/packs/${issued.id}/photos/${later}`)).status).toBe(404);
    expect(issued.snapshot.travellers.some((t: any) => t.photo_attachment_id === notPrinted)).toBe(true);

    // A cashier opens departures, so may print the badges; a user without departures.read may not.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get(`/packs/${issued.id}/photos/${photo}`)).status).toBe(200);
    const b = await makeAgency();
    expect((await b.api.get(`/packs/${issued.id}/photos/${photo}`)).status).toBe(404);

    // The agency can leave photos off its badges: the pack then carries none.
    const settings = ok(await a.api.get('/agency')).settings.pilgrim_pack;
    ok(await a.api.patch('/agency', { settings: { pilgrim_pack: { ...settings, badge_shows: { ...settings.badge_shows, photo: false } } } }));
    const without = ok(await a.api.post(`/departures/${s.depId}/packs`));
    expect(without.snapshot.travellers.every((t: any) => t.photo_attachment_id === null)).toBe(true);
    expect((await a.api.get(`/packs/${without.id}/photos/${photo}`)).status).toBe(404);
  });
});

describe('the contact page behind the QR code', () => {
  it('shows the agency, the guides and the hotels, and nothing about any traveller', async () => {
    const a = await makeAgency({ tradeName: 'Voyages Atlas' });
    const s = await scene(a);
    await a.tenant((db) => db.exec(`UPDATE agency SET phone = '+212 522-000000', email = 'contact@atlas.example.test' WHERE id = $1`, [a.agencyId]));
    const linked = await a.tenant(async (db) => {
      const person = await db.insert('person', { first_name: 'Rachid', last_name: 'Mourchid', phone: '+212 699-000000' });
      return db.insert('departure_staff', { departure_id: s.depId, role: 'mourchid', person_id: person.id });
    });
    const settings = ok(await a.api.get('/agency')).settings.pilgrim_pack;
    ok(await a.api.patch('/agency', { settings: { pilgrim_pack: { ...settings, emergency_phone: '+212 661-999999' } } }));
    const issued = ok(await a.api.post(`/departures/${s.depId}/packs`));
    const key = issued.snapshot.contact_path.split('/').pop();

    const anon = makeClient(a.app);
    const page = ok(await anon.get(`/public/departures/${key}/contact`));
    expect(page.agency).toEqual({ trade_name: 'Voyages Atlas', phone: '+212 522-000000', email: 'contact@atlas.example.test', website: null, city: 'Casablanca', default_locale: 'fr' });
    expect(page.emergency_phone).toBe('+212 661-999999');
    expect(page.departure).toMatchObject({ title: 'Omra test', departs_on: s.dep.departure.departs_on, returns_on: s.dep.departure.returns_on });
    // The group leader and the mourchid; not the doctor. The mourchid's private number from the customer file is not shown.
    expect(page.departure.guides).toEqual([
      { role: 'group_leader', name: 'Hassan Mourchid', phone: '+212 600-111222' },
      { role: 'mourchid', name: 'Rachid Mourchid', phone: null },
    ]);
    expect(linked.id).toBeTruthy();
    expect(page.departure.hotels.map((h: any) => h.name)).toEqual(['Hôtel Confort Makkah', 'Hôtel Test Makkah', 'Hôtel Test Madinah']);
    expect(page.departure.hotels[1]).toEqual({ city: 'Makkah', name: 'Hôtel Test Makkah', address: 'Ibrahim Al Khalil St, Makkah', map_url: 'https://maps.example.test/m' });
    const text = JSON.stringify(page);
    for (const word of ['Youssef', 'Alaoui', 'Berrada', 'BV-', '+212 699-000000', 'Dr Amina']) expect(text).not.toContain(word);

    // A damaged or unknown code, a suspended agency: not found.
    expect((await anon.get('/public/departures/not-a-real-key/contact')).status).toBe(404);
    await withOwnerDb((db) => db.exec(`UPDATE agency SET status = 'suspended' WHERE id = $1`, [a.agencyId]));
    expect((await anon.get(`/public/departures/${key}/contact`)).status).toBe(404);
    await withOwnerDb((db) => db.exec(`UPDATE agency SET status = 'active' WHERE id = $1`, [a.agencyId]));

    // A month after the return, or once cancelled, only the agency's own contact remains.
    await a.tenant((db) => db.exec(`UPDATE departure SET departs_on = current_date - 50, returns_on = current_date - 31 WHERE id = $1`, [s.depId]));
    const old = ok(await anon.get(`/public/departures/${key}/contact`));
    expect(old.departure).toBeNull();
    expect(old.agency.trade_name).toBe('Voyages Atlas');
    await a.tenant((db) => db.exec(`UPDATE departure SET departs_on = current_date - 40, returns_on = current_date - 29 WHERE id = $1`, [s.depId]));
    expect(ok(await anon.get(`/public/departures/${key}/contact`)).departure).not.toBeNull();
    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'cancelled' WHERE id = $1`, [s.depId]));
    expect(ok(await anon.get(`/public/departures/${key}/contact`)).departure).toBeNull();
  });
});

describe('pack settings', () => {
  it('start from defaults and refuse what a badge cannot print', async () => {
    const a = await makeAgency();
    const pack = ok(await a.api.get('/agency')).settings.pilgrim_pack;
    expect(pack).toEqual({
      emergency_phone: null, advice: '', advice_ar: '', useful_phones: [],
      badge_shows: { photo: true, name_ar: true, hotels: true, guide: true, agency_phone: true, emergency_phone: true, qr: true },
      tags_per_traveller: 2,
    });
    const send = (over: Record<string, unknown>) => a.api.patch('/agency', { settings: { pilgrim_pack: { ...pack, ...over } } });
    expect((await send({ tags_per_traveller: 7 })).status).toBe(400);
    expect((await send({ emergency_phone: 'appelez-nous' })).status).toBe(400);
    expect((await send({ useful_phones: Array.from({ length: 13 }, () => ({ label: 'Police', label_ar: null, phone: '999' })) })).status).toBe(400);
    expect((await send({ useful_phones: [{ label: 'Police', label_ar: null, phone: '999 000' }] })).status).toBe(200);
    expect((await send({ advice: 'x'.repeat(3001) })).status).toBe(400);
    const { badge_shows: _b, ...partial } = pack;
    expect((await a.api.patch('/agency', { settings: { pilgrim_pack: partial } })).status).toBe(400);
    const lines = await journal(a, 'agency.settings_updated');
    expect(Object.keys(lines.at(-1).detail.changed)).toEqual(['pilgrim_pack']);
  });
});
