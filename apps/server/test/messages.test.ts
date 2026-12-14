// Module "messages": the five WhatsApp messages the system prepares (missing papers, balance due, meeting
// invitation, programme, visa ready), to whom each one goes, the agency's own wording, the record kept when an
// agent opens one, and who may see what. Nothing is sent by the server: there is nothing to intercept.
import { formatMoney, whatsappLink } from '@voyage/shared';
import { describe, expect, it } from 'vitest';
import { userWithPermissions } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, makeBooking, makeDeparture, makePerson, type TestAgency, uniq } from './helpers';
import { journal, makeUmrahGroup, ok, verifyAllDocuments } from './visa.fixtures';

const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const prepare = (a: { api: TestAgency['api'] }, query: Record<string, string>) => a.api.get(`/whatsapp-messages/prepare?${new URLSearchParams(query)}`);
const group = (a: { api: TestAgency['api'] }, departureId: string, query: Record<string, string>) =>
  a.api.get(`/whatsapp-messages/departure/${departureId}?${new URLSearchParams(query)}`);
const messagesOf = (a: TestAgency, personId: string) => a.tenant((db) => db.query('SELECT * FROM message_log WHERE person_id = $1 ORDER BY created_at', [personId]));

describe('missing papers', () => {
  it('lists the mandatory papers the traveller still owes, in the language asked, and stops when none is left', async () => {
    const a = await makeAgency({ tradeName: 'Agence Atlas' });
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan', title_ar: 'عمرة رمضان' });
    const deadline = g.dep.departure.departs_on as string;
    await a.tenant((db) => db.exec('UPDATE departure SET documents_deadline = $2 WHERE id = $1', [g.dep.departure.id, deadline]));
    const labels = await a.tenant((db) =>
      db.query(`SELECT code, label, label_ar FROM document_requirement WHERE departure_id IS NULL AND booking_kind = 'umrah' AND is_mandatory AND applies_to IN ('all','adult','man') ORDER BY sort_order`),
    );
    expect(labels.length).toBeGreaterThan(1);

    const fr = ok(await prepare(a, { kind: 'missing_documents', person_id: g.man.person.id, locale: 'fr' }));
    expect(fr.message).toMatchObject({ applies: true, reason: null, missing: [], booking_ref: g.bk.booking.ref, traveller_id: g.man.id, trip_label: 'Omra Ramadan' });
    expect(fr.message.body).toBe(
      `Bonjour Youssef, pour votre voyage Omra Ramadan (départ le ${day(g.dep.departure.departs_on)}), il nous manque encore : ${labels.map((l) => l.label).join(', ')}. Merci de nous les remettre avant le ${day(deadline)}. Agence Atlas`,
    );
    expect(fr.message.recipient).toEqual({ person_id: g.man.person.id, name: `Youssef ${g.man.person.last_name}`, number: '+212661000001', digits: '212661000001', own: true });
    expect(fr.message.last_opened).toBeNull();

    // In Arabic: the person's Arabic name, the departure's Arabic title, the papers' Arabic labels where they exist.
    const ar = ok(await prepare(a, { kind: 'missing_documents', person_id: g.man.person.id, locale: 'ar' }));
    expect(ar.message.body).toContain('السلام عليكم يوسف');
    expect(ar.message.body).toContain('عمرة رمضان');
    expect(ar.message.body).toContain(labels.map((l) => l.label_ar ?? l.label).join('، '));
    expect(ar.message.recipient.name).toBe('يوسف بناني');

    // One paper verified leaves the list; a refused one stays: it must be brought again.
    await a.api.post(`/departures/${g.dep.departure.id}/documents/sync`, {});
    const checks = await a.tenant((db) =>
      db.query(`SELECT dc.id, r.label FROM document_check dc JOIN document_requirement r ON r.id = dc.requirement_id WHERE dc.booking_traveller_id = $1 AND r.is_mandatory ORDER BY r.sort_order`, [g.man.id]),
    );
    expect(checks.length).toBe(labels.length);
    await a.tenant((db) => db.exec(`UPDATE document_check SET status = 'verified' WHERE id = $1`, [checks[0]!.id]));
    await a.tenant((db) => db.exec(`UPDATE document_check SET status = 'rejected' WHERE id = $1`, [checks[1]!.id]));
    const later = ok(await prepare(a, { kind: 'missing_documents', person_id: g.man.person.id, locale: 'fr' }));
    expect(later.message.body).toContain(`il nous manque encore : ${checks.slice(1).map((c) => c.label).join(', ')}.`);

    await verifyAllDocuments(a, [g.man.id]);
    const done = ok(await prepare(a, { kind: 'missing_documents', person_id: g.man.person.id, locale: 'fr' }));
    expect(done.message).toMatchObject({ applies: false, reason: 'nothing_missing', body: '', missing: [] });
  });

  it('goes to the customer of the file when the traveller has no number WhatsApp can reach, and to nobody when neither has one', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const boy = ok(await prepare(a, { kind: 'missing_documents', person_id: g.boy.person.id, locale: 'fr' }));
    expect(boy.message.body).toContain('Bonjour Adam,');
    expect(boy.message.recipient).toMatchObject({ person_id: g.man.person.id, digits: '212661000001', own: false });

    // The number kept as WhatsApp comes before the phone; a local number without its country code cannot be reached.
    await a.tenant((db) => db.exec(`UPDATE person SET whatsapp = '+212600111222', phone2 = '+212522000000' WHERE id = $1`, [g.woman.person.id]));
    expect(ok(await prepare(a, { kind: 'missing_documents', person_id: g.woman.person.id })).message.recipient).toMatchObject({ digits: '212600111222', own: true });
    await a.tenant((db) => db.exec(`UPDATE person SET whatsapp = NULL, phone = '0661000002' WHERE id = $1`, [g.woman.person.id]));
    expect(ok(await prepare(a, { kind: 'missing_documents', person_id: g.woman.person.id })).message.recipient).toMatchObject({ digits: '212522000000', own: true });

    const dep = await makeDeparture(a);
    const alone = await makeBooking(a, dep, [{ first_name: 'Hassan', phone: '0661999999' }]);
    const none = ok(await prepare(a, { kind: 'missing_documents', person_id: alone.travellers[0].person.id }));
    expect(none.message.applies).toBe(true);
    expect(none.message.recipient).toBeNull();
  });
});

describe('balance due', () => {
  it('is the customer’s matter: the amount left on the file and the next day it is due', async () => {
    const a = await makeAgency({ tradeName: 'Agence Atlas' });
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan' });
    const balance = (await a.tenant((db) => db.scalar<number>('SELECT balance_minor FROM v_booking_balance WHERE booking_id = $1', [g.bk.booking.id]))) as number;
    expect(balance).toBeGreaterThan(0);

    const noDate = ok(await prepare(a, { kind: 'balance_due', person_id: g.man.person.id, locale: 'fr' }));
    expect(noDate.message.body).toBe(`Bonjour Youssef, il reste ${formatMoney(balance, 'MAD')} à régler pour votre dossier ${g.bk.booking.ref} (Omra Ramadan). Merci. Agence Atlas`);
    expect(noDate.message.traveller_id).toBeNull();

    const due = g.dep.departure.departs_on as string;
    await a.tenant(async (db) => {
      await db.insert('payment_schedule', { booking_id: g.bk.booking.id, seq: 1, label: 'Acompte', due_on: due, amount_minor: 100_000 });
      await db.insert('payment_schedule', { booking_id: g.bk.booking.id, seq: 2, label: 'Solde', due_on: g.dep.departure.returns_on, amount_minor: balance - 100_000 });
    });
    const dated = ok(await prepare(a, { kind: 'balance_due', person_id: g.man.person.id, locale: 'en' }));
    expect(dated.message.body).toBe(`Hello Youssef, ${formatMoney(balance, 'MAD')} remains to be paid for your file ${g.bk.booking.ref} (Omra Ramadan), due before ${day(due)}. Thank you. Agence Atlas`);

    // A traveller who is not the customer has no balance of her own: the file answers under its customer's name only.
    expect(ok(await prepare(a, { kind: 'balance_due', person_id: g.woman.person.id })).message).toBeNull();

    // One line per file on the departure's list, not one per traveller.
    const other = await makeBooking(a, g.dep, [{ first_name: 'Said', phone: '+212661000009' }]);
    await a.tenant((db) => db.exec('UPDATE booking SET total_minor = 0 WHERE id = $1', [other.booking.id]));
    const list = ok(await group(a, g.dep.departure.id, { kind: 'balance_due', locale: 'fr' }));
    expect(list.rows.map((row: any) => [row.booking_ref, row.applies, row.reason]).sort()).toEqual(
      [
        [g.bk.booking.ref, true, null],
        [other.booking.ref, false, 'no_balance'],
      ].sort(),
    );
    expect(list.counts).toEqual({ total: 2, concerned: 1, without_number: 0, opened: 0 });
  });
});

describe('programme, meeting and visa', () => {
  it('writes the programme from the flights and the stays of the traveller’s level', async () => {
    const a = await makeAgency({ tradeName: 'Agence Atlas' });
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan', meeting_point: 'Aéroport Mohammed V, terminal 2' });
    const dep = g.dep.departure;
    await a.tenant(async (db) => {
      await db.exec(`UPDATE agency SET phone = '+212522123456' WHERE id = $1`, [a.agencyId]);
      await db.insert('departure_flight', { departure_id: dep.id, direction: 'outbound', seq: 1, airline_name: 'Royal Air Maroc', flight_no: 'AT 250', from_airport: 'CMN', to_airport: 'JED', departs_at: `${dep.departs_on}T13:30:00Z` });
      await db.insert('departure_flight', { departure_id: dep.id, direction: 'return', seq: 1, flight_no: 'AT 251', from_airport: 'MED', to_airport: 'CMN', departs_at: `${dep.returns_on}T09:00:00Z` });
      await db.insert('departure_flight', { departure_id: dep.id, direction: 'internal', seq: 1, flight_no: 'SV 1', from_airport: 'JED', to_airport: 'MED' });
      // A stay sold only with the other level: not this traveller's.
      await db.insert('departure_stay', { departure_id: dep.id, tier_id: g.dep.tiers[1].id, seq: 3, city: 'Jeddah', check_in: dep.departs_on, check_out: g.dep.stays[0].check_out });
    });
    const time = await a.tenant((db) => db.scalar<string>(`SELECT to_char($1::timestamptz AT TIME ZONE (SELECT timezone FROM agency WHERE id = $2), 'HH24:MI')`, [`${dep.departs_on}T13:30:00Z`, a.agencyId]));
    const [makkah, madinah] = g.dep.stays;

    const fr = ok(await prepare(a, { kind: 'programme', person_id: g.man.person.id, locale: 'fr' }));
    expect(fr.message.body.split('\n')).toEqual([
      'Bonjour Youssef, voici le programme de votre voyage Omra Ramadan :',
      `Départ : ${day(dep.departs_on)}, vol AT 250 CMN → JED à ${time}`,
      `Makkah : Hôtel Test Makkah, du ${day(makkah.check_in)} au ${day(makkah.check_out)} (10 nuits)`,
      `Madinah : Hôtel Test Madinah, du ${day(madinah.check_in)} au ${day(madinah.check_out)} (4 nuits)`,
      `Retour : ${day(dep.returns_on)}, vol AT 251 MED → CMN`,
      'Rendez-vous : Aéroport Mohammed V, terminal 2',
      'Agence Atlas – +212522123456',
    ]);
    const ar = ok(await prepare(a, { kind: 'programme', person_id: g.man.person.id, locale: 'ar' }));
    expect(ar.message.body).toContain(`Makkah: Hôtel Test Makkah، من ${day(makkah.check_in)} إلى ${day(makkah.check_out)} (10 ليال)`);
    expect(ar.message.body).toContain(`المغادرة: ${day(dep.departs_on)}، رحلة AT 250 CMN → JED على الساعة ${time}`);

    // A file with no departure has no programme the system knows.
    const walker = await makePerson(a, { first_name: 'Driss', phone: '+212661000077' });
    await a.tenant(async (db) => {
      const { nextRef } = await import('../src/domain/sequence');
      const booking = await db.insert('booking', { branch_id: a.branchId, ref: await nextRef(db, 'booking', 'BV'), kind: 'alacarte', status: 'confirmed', customer_person_id: walker.id, sales_user_id: a.ownerId, destination_label: 'Istanbul', created_by: a.ownerId });
      await db.insert('booking_traveller', { booking_id: booking.id, person_id: walker.id, pax_type: 'adult', occupancy: 1, is_lead: true });
    });
    expect(ok(await prepare(a, { kind: 'programme', person_id: walker.id })).message).toMatchObject({ applies: false, reason: 'no_departure', body: '', trip_label: 'Istanbul' });
  });

  it('invites to a meeting once its day is given, and says which value is missing until then', async () => {
    const a = await makeAgency({ tradeName: 'Agence Atlas' });
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan' });
    const empty = ok(await prepare(a, { kind: 'meeting_invitation', person_id: g.woman.person.id, locale: 'fr' }));
    expect(empty.message).toMatchObject({ applies: true, missing: ['date_reunion'] });

    const full = ok(await prepare(a, { kind: 'meeting_invitation', person_id: g.woman.person.id, locale: 'fr', meeting_date: '2027-03-01', meeting_time: '18:30', meeting_place: 'à l’agence' }));
    expect(full.message.body).toBe('Bonjour Khadija, vous êtes invité(e) à la réunion de préparation de votre voyage Omra Ramadan le 01/03/2027 à 18:30, à l’agence. Votre présence est importante. Agence Atlas');
    expect(full.message.missing).toEqual([]);
    const dateOnly = ok(await prepare(a, { kind: 'meeting_invitation', person_id: g.woman.person.id, locale: 'en', meeting_date: '2027-03-01' }));
    expect(dateOnly.message.body).toBe('Hello Khadija, you are invited to the preparation meeting for your trip Omra Ramadan on 01/03/2027. Please come. Agence Atlas');

    expect(refusal(await prepare(a, { kind: 'meeting_invitation', person_id: g.woman.person.id, meeting_date: '2027-02-30' }))).toEqual([400, 'validation']);
    expect(refusal(await prepare(a, { kind: 'meeting_invitation', person_id: g.woman.person.id, meeting_time: '25:00' }))).toEqual([400, 'validation']);
    expect(refusal(await prepare(a, { kind: 'birthday', person_id: g.woman.person.id }))).toEqual([400, 'validation']);
  });

  it('announces a visa only once it is approved', async () => {
    const a = await makeAgency({ tradeName: 'Agence Atlas' });
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan' });
    expect(ok(await prepare(a, { kind: 'visa_ready', person_id: g.man.person.id })).message).toMatchObject({ applies: false, reason: 'visa_not_ready', body: '' });
    await a.tenant(async (db) => {
      await db.insert('visa_case', { booking_traveller_id: g.man.id, departure_id: g.dep.departure.id, kind: 'umrah', status: 'approved', visa_no: 'V-778899' });
      await db.insert('visa_case', { booking_traveller_id: g.woman.id, departure_id: g.dep.departure.id, kind: 'umrah', status: 'submitted' });
    });
    const ready = ok(await prepare(a, { kind: 'visa_ready', person_id: g.man.person.id, locale: 'fr' }));
    expect(ready.message.body).toBe(`Bonjour Youssef, bonne nouvelle : votre visa pour Omra Ramadan est prêt (n° V-778899). Départ le ${day(g.dep.departure.departs_on)}. Agence Atlas`);

    const list = ok(await group(a, g.dep.departure.id, { kind: 'visa_ready', locale: 'fr' }));
    expect(list.departure).toMatchObject({ id: g.dep.departure.id, title: 'Omra Ramadan' });
    expect(list.rows.map((row: any) => [row.traveller_id, row.applies, row.reason]).sort()).toEqual(
      [
        [g.man.id, true, null],
        [g.woman.id, false, 'visa_not_ready'],
        [g.boy.id, false, 'visa_not_ready'],
      ].sort(),
    );
    expect(list.counts).toEqual({ total: 3, concerned: 1, without_number: 0, opened: 0 });
  });
});

describe('which file a message is about', () => {
  it('takes the trip still to come, lets the screen name another file, and leaves out quotes and cancelled places', async () => {
    const a = await makeAgency();
    const past = await makeDeparture(a, { title: 'Omra passée', departs_on: '2025-01-10', returns_on: '2025-01-24' });
    const soon = await makeDeparture(a, { title: 'Omra prochaine' });
    const person = await makePerson(a, { first_name: 'Nadia', phone: '+212661000050' });
    const old = await makeBooking(a, past, [{ person_id: person.id }], { status: 'completed' });
    const next = await makeBooking(a, soon, [{ person_id: person.id }], { status: 'option' });
    const quote = await makeBooking(a, soon, [{ person_id: person.id }], { status: 'quote' });

    const res = ok(await prepare(a, { kind: 'missing_documents', person_id: person.id }));
    expect(res.message).toMatchObject({ booking_id: next.booking.id, trip_label: 'Omra prochaine' });
    expect(res.choices.map((choice: any) => choice.booking_id)).toEqual([next.booking.id, old.booking.id]);
    expect(ok(await prepare(a, { kind: 'missing_documents', person_id: person.id, booking_id: old.booking.id })).message).toMatchObject({ booking_id: old.booking.id, trip_label: 'Omra passée' });
    expect(ok(await prepare(a, { kind: 'missing_documents', person_id: person.id, booking_id: quote.booking.id })).message).toBeNull();

    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [next.travellers[0].id]));
    expect(ok(await prepare(a, { kind: 'missing_documents', person_id: person.id })).message).toMatchObject({ booking_id: old.booking.id });
    expect(ok(await group(a, soon.departure.id, { kind: 'missing_documents' })).rows).toEqual([]);

    // Someone on no file at all: nothing to write about, and no error.
    const stranger = await makePerson(a);
    expect(ok(await prepare(a, { kind: 'programme', person_id: stranger.id }))).toMatchObject({ message: null, choices: [] });
    expect(refusal(await prepare(a, { kind: 'programme', person_id: '00000000-0000-4000-8000-000000000000' }))).toEqual([404, 'not_found']);
  });
});

describe('the agency’s own wording', () => {
  it('replaces the product’s wording for the language it was written in, and is checked when saved', async () => {
    const a = await makeAgency({ tradeName: 'Agence Atlas' });
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan' });
    const own = 'Salam {prenom} {nom}, solde {solde}[ avant le {echeance}] – {agence}';
    const saved = ok(await a.api.patch('/agency', { settings: { whatsapp_templates: { balance_due: { fr: own } } } }));
    expect(saved.settings.whatsapp_templates).toEqual({ balance_due: { fr: own } });
    expect(saved.settings_defaults.whatsapp_templates).toEqual({});

    const fr = ok(await prepare(a, { kind: 'balance_due', person_id: g.man.person.id, locale: 'fr' }));
    expect(fr.text).toBe(own);
    const balance = (await a.tenant((db) => db.scalar<number>('SELECT balance_minor FROM v_booking_balance WHERE booking_id = $1', [g.bk.booking.id]))) as number;
    expect(fr.message.body).toBe(`Salam Youssef ${g.man.person.last_name}, solde ${formatMoney(balance, 'MAD')} – Agence Atlas`);
    // The other languages keep the product's wording.
    expect(ok(await prepare(a, { kind: 'balance_due', person_id: g.man.person.id, locale: 'en' })).message.body).toMatch(/^Hello Youssef, /);

    // The same wording saved again is not a change: no second line in the journal.
    ok(await a.api.patch('/agency', { settings: { whatsapp_templates: { balance_due: { fr: own } } } }));
    expect(await journal(a, 'agency.settings_updated', a.agencyId)).toHaveLength(1);

    const bad = async (templates: unknown) => refusal(await a.api.patch('/agency', { settings: { whatsapp_templates: templates } }));
    expect(await bad({ balance_due: { fr: 'Bonjour {prenom}, il manque {documents}' } })).toEqual([400, 'validation']); // a value of another message
    expect(await bad({ balance_due: { fr: 'Bonjour {prénom}' } })).toEqual([400, 'validation']); // a typing mistake
    expect(await bad({ balance_due: { fr: 'Bonjour [{prenom}' } })).toEqual([400, 'validation']);
    expect(await bad({ balance_due: { fr: 'Bonjour [a [b] c]' } })).toEqual([400, 'validation']);
    expect(await bad({ balance_due: { fr: '   ' } })).toEqual([400, 'validation']);
    expect(await bad({ balance_due: { fr: 'x'.repeat(1001) } })).toEqual([400, 'validation']);
    expect(await bad({ balance_due: { de: 'Hallo' } })).toEqual([400, 'validation']);
    expect(await bad({ birthday: { fr: 'Bon anniversaire' } })).toEqual([400, 'validation']);

    // Removing the wording brings the product's back.
    ok(await a.api.patch('/agency', { settings: { whatsapp_templates: {} } }));
    expect(ok(await prepare(a, { kind: 'balance_due', person_id: g.man.person.id, locale: 'fr' })).message.body).toMatch(/^Bonjour Youssef, il reste /);
  });
});

describe('opening a message', () => {
  it('keeps who opened which message for whom, shows it on the person’s history and on the departure’s list', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a, { title: 'Omra Ramadan' });
    const prepared = ok(await prepare(a, { kind: 'missing_documents', person_id: g.man.person.id, locale: 'fr' })).message;
    expect(whatsappLink(prepared.recipient.digits, prepared.body)).toMatch(/^https:\/\/wa\.me\/212661000001\?text=Bonjour%20Youssef/);

    // The agent may change the text before opening: what is kept is what was opened.
    const body = `${prepared.body} Merci d’avance.`;
    const opened = ok(await a.api.post('/whatsapp-messages', { kind: 'missing_documents', locale: 'fr', person_id: g.man.person.id, booking_id: g.bk.booking.id, to: '212661000001', body }));
    expect(opened).toMatchObject({ kind: 'missing_documents', status: 'prepared', to_address: '+212661000001', body, booking_id: g.bk.booking.id, departure_id: g.dep.departure.id, locale: 'fr' });
    expect(await messagesOf(a, g.man.person.id)).toMatchObject([
      { channel: 'whatsapp', template: 'missing_documents', status: 'prepared', entity_type: 'person', entity_id: g.man.person.id, created_by: a.ownerId, sent_at: null },
    ]);
    const lines = await journal(a, 'whatsapp.opened', g.man.person.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ entity_type: 'person', user_id: a.ownerId });
    expect(lines[0].detail).toMatchObject({ kind: 'missing_documents', booking_id: g.bk.booking.id, message_id: opened.id });
    // The journal says a message was opened, not what it said: the text stays on the person's history.
    expect(JSON.stringify(lines[0].detail)).not.toContain('Bonjour');

    // The boy's message goes to his father's number: it is the boy's message, on the boy's history.
    ok(await a.api.post('/whatsapp-messages', { kind: 'missing_documents', locale: 'fr', person_id: g.boy.person.id, booking_id: g.bk.booking.id, to: '212661000001', body: 'Bonjour Adam' }));
    ok(await a.api.post('/whatsapp-messages', { kind: 'missing_documents', locale: 'ar', person_id: g.man.person.id, booking_id: g.bk.booking.id, to: '212661000001', body: 'السلام عليكم' }));

    const history = ok(await a.api.get(`/whatsapp-messages?person_id=${g.man.person.id}`));
    expect(history.total).toBe(2);
    expect(history.rows.map((row: any) => [row.kind, row.locale, row.booking_ref, row.departure_title, typeof row.user_name])).toEqual([
      ['missing_documents', 'ar', g.bk.booking.ref, 'Omra Ramadan', 'string'],
      ['missing_documents', 'fr', g.bk.booking.ref, 'Omra Ramadan', 'string'],
    ]);
    expect(history.rows[1].body).toBe(body);

    const again = ok(await prepare(a, { kind: 'missing_documents', person_id: g.man.person.id })).message;
    expect(again.last_opened).toMatchObject({ count: 2, user_name: history.rows[0].user_name });
    const list = ok(await group(a, g.dep.departure.id, { kind: 'missing_documents' }));
    const byTraveller = new Map<string, any>(list.rows.map((row: any) => [row.traveller_id, row]));
    expect(byTraveller.get(g.man.id).last_opened.count).toBe(2);
    expect(byTraveller.get(g.boy.id).last_opened.count).toBe(1);
    expect(byTraveller.get(g.woman.id).last_opened).toBeNull();
    expect(list.counts).toEqual({ total: 3, concerned: 3, without_number: 0, opened: 2 });
    // Another kind of message was never opened for him.
    expect(ok(await prepare(a, { kind: 'programme', person_id: g.man.person.id })).message.last_opened).toBeNull();
  });

  it('refuses a number that is neither the person’s nor the customer’s, a person who is not on the file, and an empty text', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const stranger = await makePerson(a, { phone: '+212661000099' });
    const post = (over: Record<string, unknown>) =>
      a.api.post('/whatsapp-messages', { kind: 'missing_documents', locale: 'fr', person_id: g.man.person.id, booking_id: g.bk.booking.id, to: '212661000001', body: 'Bonjour', ...over });
    expect(refusal(await post({ to: '212661000099' }))).toEqual([422, 'unknown_number']);
    expect(refusal(await post({ person_id: stranger.id, to: '212661000099' }))).toEqual([422, 'not_on_file']);
    // A balance is written to the customer only.
    expect(refusal(await post({ kind: 'balance_due', person_id: g.woman.person.id, to: '212661000002' }))).toEqual([422, 'not_on_file']);
    expect(refusal(await post({ body: '   ' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ body: 'x'.repeat(4001) }))).toEqual([400, 'validation']);
    expect(refusal(await post({ to: '+212661000001' }))).toEqual([400, 'validation']);
    expect(refusal(await post({ status: 'sent' }))).toEqual([400, 'validation']);
    expect(await messagesOf(a, g.man.person.id)).toEqual([]);
    // The woman may be written to on her own number or on the customer's.
    ok(await post({ person_id: g.woman.person.id, to: '212661000002' }));
    ok(await post({ person_id: g.woman.person.id, to: '212661000001' }));
  });
});

describe('who may see what', () => {
  it('gives each kind to those who already see what it says', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const person = g.man.person.id;
    const visaDesk = await userWithPermissions(a, ['visa.read']);
    const sales = await userWithPermissions(a, ['bookings.read', 'crm.read']);
    const ops = await userWithPermissions(a, ['departures.read']);
    const reception = await userWithPermissions(a, ['crm.read']);

    const allowed = async (who: { api: TestAgency['api'] }) => {
      const kinds: string[] = [];
      for (const kind of ['missing_documents', 'balance_due', 'meeting_invitation', 'programme', 'visa_ready']) {
        const single = await prepare(who, { kind, person_id: person });
        const list = await group(who, g.dep.departure.id, { kind });
        expect(list.status).toBe(single.status);
        if (single.status === 200) kinds.push(kind);
        else expect(refusal(single)).toEqual([403, 'forbidden']);
      }
      return kinds;
    };
    expect(await allowed(visaDesk)).toEqual(['missing_documents', 'visa_ready']);
    expect(await allowed(sales)).toEqual(['balance_due', 'meeting_invitation', 'programme']);
    expect(await allowed(ops)).toEqual(['meeting_invitation', 'programme']);
    expect(await allowed(reception)).toEqual([]);

    const post = (who: { api: TestAgency['api'] }, kind: string) =>
      who.api.post('/whatsapp-messages', { kind, locale: 'fr', person_id: person, booking_id: g.bk.booking.id, to: '212661000001', body: 'Bonjour' });
    expect(refusal(await post(visaDesk, 'balance_due'))).toEqual([403, 'forbidden']);
    expect(refusal(await post(reception, 'programme'))).toEqual([403, 'forbidden']);
    ok(await post(sales, 'balance_due'));
    ok(await post(visaDesk, 'visa_ready'));

    // The history is part of the person's card.
    expect(ok(await sales.api.get(`/whatsapp-messages?person_id=${person}`)).total).toBe(2);
    expect(refusal(await visaDesk.api.get(`/whatsapp-messages?person_id=${person}`))).toEqual([403, 'forbidden']);
    expect(refusal(await a.api.get('/whatsapp-messages'))).toEqual([400, 'validation']);
  });

  it('keeps agencies apart, and a user of one branch away from the files of another', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    ok(await a.api.post('/whatsapp-messages', { kind: 'programme', locale: 'fr', person_id: g.man.person.id, booking_id: g.bk.booking.id, to: '212661000001', body: 'Bonjour' }));

    expect(refusal(await prepare(b, { kind: 'programme', person_id: g.man.person.id }))).toEqual([404, 'not_found']);
    expect(refusal(await group(b, g.dep.departure.id, { kind: 'programme' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.get(`/whatsapp-messages?person_id=${g.man.person.id}`))).toEqual([404, 'not_found']);
    const own = await makePerson(b, { phone: '+212661000001' });
    expect(refusal(await b.api.post('/whatsapp-messages', { kind: 'programme', locale: 'fr', person_id: own.id, booking_id: g.bk.booking.id, to: '212661000001', body: 'Bonjour' }))).toEqual([422, 'not_on_file']);
    expect(await b.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM message_log'))).toBe(0);

    // A second branch of agency A: its user sees neither the first branch's files nor its departures' lists.
    const otherBranch = await a.tenant((db) => db.insert('branch', { name: uniq('Agence Fès'), code: uniq('F').slice(0, 6).toUpperCase() }));
    const there = await userWithPermissions(a, ['departures.read', 'bookings.read', 'visa.read'], { branchId: otherBranch.id });
    expect(ok(await prepare(there, { kind: 'programme', person_id: g.man.person.id }))).toMatchObject({ message: null, choices: [] });
    expect(refusal(await there.api.post('/whatsapp-messages', { kind: 'programme', locale: 'fr', person_id: g.man.person.id, booking_id: g.bk.booking.id, to: '212661000001', body: 'Bonjour' }))).toEqual([422, 'not_on_file']);
    const shared = await makeDeparture(a, { branch_id: null });
    const mine = await makeBooking(a, shared, [{ first_name: 'Rachid', phone: '+212661000031' }], { branch_id: otherBranch.id });
    await makeBooking(a, shared, [{ first_name: 'Omar', phone: '+212661000032' }]);
    expect(ok(await group(there, shared.departure.id, { kind: 'programme' })).rows.map((row: any) => row.booking_id)).toEqual([mine.booking.id]);
    expect(ok(await group(a, shared.departure.id, { kind: 'programme' })).rows).toHaveLength(2);
  });
});
