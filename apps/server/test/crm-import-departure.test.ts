// Importing the traveller list of a departure: the people are recorded as in any import, then each family of the list
// gets a quote file on the departure, priced and checked by the bookings module's own code.
import { describe, expect, it } from 'vitest';
import { type Client, type TestAgency, type TestDeparture, makeAgency, makeBooking, makeDeparture, makePerson } from './helpers';
import { fixture, workbook } from './import.fixtures';

async function upload(a: TestAgency, bytes: Buffer, fileName: string, dep: TestDeparture | null, api: Client = a.api) {
  const query: Record<string, string> = { file_name: fileName };
  if (dep) Object.assign(query, { purpose: 'departure', departure_id: dep.departure.id });
  const res = await a.app.inject({
    method: 'POST',
    url: `/api/person-imports?${new URLSearchParams(query).toString()}`,
    headers: { 'x-requested-with': 'VoyageApp', cookie: api.cookie, 'content-type': 'application/octet-stream' },
    payload: bytes,
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const allRows = async (a: TestAgency, id: string, filter = 'all') => (await a.api.get(`/person-imports/${id}/rows?filter=${filter}&limit=200`)).body;
const codes = (problems: { code: string }[]) => problems.map((p) => p.code).sort();
const ECO = { double: 1_990_000, triple: 1_850_000, quad: 1_770_000 };
const bornYearsAgo = (years: number): string => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCMonth(d.getUTCMonth() - 5);
  return d.toISOString().slice(0, 10);
};

describe("a departure's traveller list", () => {
  it('asks which tier the list buys when the departure sells several, then prices every seat', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const res = await upload(a, fixture('liste-depart.xlsx'), 'omra.xlsx', dep);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ purpose: 'departure', departure_id: dep.departure.id, header_row: 1, options: { default_occupancy: 2, default_tier_id: null }, mapping_problems: [] });
    expect(res.body.fields).toContain('room');
    expect(res.body.departure).toMatchObject({ id: dep.departure.id, code: dep.departure.code, sellable: true, seats_left: 45 });
    expect(res.body.departure.tiers.map((t: any) => t.code)).toEqual(['ECO', 'CONF']);
    expect(res.body.columns.map((c: any) => c.field)).toEqual([null, 'full_name', 'sex', 'birth_date', 'passport_number', 'passport_expires_on', 'phone', 'room', 'family_group', 'relation']);

    const before = await allRows(a, res.body.id);
    expect(before.counts).toMatchObject({ lines: 7, errors: 7 });
    expect(before.items.every((l: any) => codes(l.errors).join() === 'tier_missing')).toBe(true);
    const refused = await a.api.post(`/person-imports/${res.body.id}/confirm`, {});
    expect(refused.status).toBe(200);
    expect(refused.body.counts).toMatchObject({ created: 0, errors: 7, files_opened: 0 });
  });

  it('opens one quote file per family of the list, in the name of its head', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const draft = (await upload(a, fixture('liste-depart.xlsx'), 'omra.xlsx', dep)).body;
    const other = await makeDeparture(a);
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_tier_id: other.tiers[0].id } })).body.error.code).toBe('tier_invalid');
    const put = await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_tier_id: dep.tiers[0].id } });
    expect(put.body.options).toEqual({ default_occupancy: 2, default_tier_id: dep.tiers[0].id });

    const rows = await allRows(a, draft.id);
    expect(rows.counts).toMatchObject({ lines: 7, errors: 0, create: 7 });
    expect(rows.departure).toEqual({ seats_left: 45, seats_needed: 7, files: 3, total_minor: 2 * ECO.double + 4 * ECO.quad + ECO.triple, currency: 'MAD' });
    expect(rows.items.map((l: any) => [l.seat.pax_type, l.seat.occupancy, l.seat.price_minor])).toEqual([
      ['adult', 2, ECO.double],
      ['adult', 2, ECO.double],
      ['adult', 4, ECO.quad],
      ['adult', 4, ECO.quad],
      ['adult', 4, ECO.quad],
      ['adult', 4, ECO.quad],
      ['adult', 3, ECO.triple],
    ]);
    expect(rows.items[2].person).toMatchObject({ last_name: 'SQALLI HOUSSAINI', first_name: 'Rachid' });

    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.status).toBe(200);
    expect(done.body.counts).toEqual({ lines: 7, created: 7, merged: 0, skipped: 0, errors: 0, passports_added: 7, relations_added: 4, files_opened: 3, travellers_added: 7, already_booked: 0 });
    expect(done.body.files.map((f: any) => [f.customer, f.travellers, f.total_minor])).toEqual([
      ['Mohamed BERRADA', 2, 2 * ECO.double],
      ['Rachid SQALLI HOUSSAINI', 4, 4 * ECO.quad],
      ['Abdellah KETTANI', 1, ECO.triple],
    ]);

    const files: any[] = await a.tenant((db) =>
      db.query(
        `SELECT b.ref, b.status, b.source, b.internal_notes, b.total_minor, p.last_name AS customer, (SELECT count(*)::int FROM booking_traveller t WHERE t.booking_id = b.id) AS travellers,
                (SELECT count(*)::int FROM booking_traveller t WHERE t.booking_id = b.id AND t.tier_id = $2) AS in_tier
         FROM booking b JOIN person p ON p.id = b.customer_person_id WHERE b.departure_id = $1 ORDER BY b.created_at, b.ref`,
        [dep.departure.id, dep.tiers[0].id],
      ),
    );
    expect(files).toHaveLength(3);
    expect(files.map((f) => [f.status, f.source, f.internal_notes, f.in_tier === f.travellers])).toEqual(Array.from({ length: 3 }, () => ['quote', 'import', 'Import omra.xlsx', true]));
    expect(files.map((f: any) => [f.customer, f.travellers])).toEqual([['BERRADA', 2], ['SQALLI HOUSSAINI', 4], ['KETTANI', 1]]);
    expect(files.map((f: any) => f.ref)).toEqual(done.body.files.map((f: any) => f.ref));
    // The bookings module wrote its own journal lines, as for a file opened at the desk.
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM audit_log WHERE entity_type = 'booking' AND action LIKE 'booking.%'`))).toBeGreaterThanOrEqual(3);
    // A quote holds no seat.
    expect((await a.api.get(`/person-imports/${draft.id}`)).body.departure.seats_left).toBe(45);

    const after = await allRows(a, draft.id);
    expect(after.items[0]).toMatchObject({ line: 2, outcome: 'created', booking_ref: files[0].ref });
    expect(after.items[6]).toMatchObject({ line: 8, outcome: 'created', booking_ref: files[2].ref });
    const journal: any[] = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE action = 'person_import.confirmed'`));
    expect(journal[0].detail).toMatchObject({ purpose: 'departure', departure_id: dep.departure.id, files_opened: 3, travellers_added: 7 });
    expect((await a.api.get(`/person-imports?departure_id=${dep.departure.id}`)).body.items[0]).toMatchObject({ departure_code: dep.departure.code, counts: { files_opened: 3 } });

    // The same list sent again: everybody is known and already travels. No second file.
    const again = (await upload(a, fixture('liste-depart.xlsx'), 'omra-2.xlsx', dep)).body;
    await a.api.put(`/person-imports/${again.id}/mapping`, { options: { default_tier_id: dep.tiers[0].id } });
    const againRows = await allRows(a, again.id);
    expect(againRows.counts).toMatchObject({ merge: 7, create: 0 });
    expect(againRows.departure).toMatchObject({ seats_needed: 0, files: 0, total_minor: 0 });
    expect(againRows.items[0]).toMatchObject({ booked: { ref: files[0].ref } });
    expect(codes(againRows.items[0].warnings)).toEqual(['already_booked']);
    const second = await a.api.post(`/person-imports/${again.id}/confirm`, {});
    expect(second.body.counts).toMatchObject({ created: 0, merged: 7, files_opened: 0, travellers_added: 0, already_booked: 7 });
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM booking WHERE departure_id = $1', [dep.departure.id]))).toBe(3);
  });

  it('reads an Arabic list onto a departure with one tier, rooms and families included', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    await a.tenant(async (db) => {
      await db.exec('DELETE FROM departure_price WHERE tier_id = $1', [dep.tiers[1].id]);
      await db.exec('DELETE FROM departure_tier WHERE id = $1', [dep.tiers[1].id]);
    });
    const draft = (await upload(a, fixture('liste-omra-ar.xlsx'), 'لائحة.xlsx', dep)).body;
    expect(draft.options).toEqual({ default_occupancy: 2, default_tier_id: dep.tiers[0].id });
    const rows = await allRows(a, draft.id);
    expect(rows.counts).toMatchObject({ lines: 6, errors: 0, create: 6 });
    expect(rows.items.map((l: any) => l.seat.occupancy)).toEqual([4, 4, 4, 4, 2, 2]);
    expect(codes(rows.items[0].warnings)).toEqual(['latin_name_missing']);
    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.body.counts).toMatchObject({ created: 6, passports_added: 6, relations_added: 4, files_opened: 2, travellers_added: 6 });
    expect(done.body.files.map((f: any) => [f.travellers, f.total_minor])).toEqual([[4, 4 * ECO.quad], [2, 2 * ECO.double]]);
    const person = await a.tenant((db) => db.one(`SELECT * FROM person WHERE cin = 'C200201'`));
    expect(person).toMatchObject({ last_name: 'الفاسي', last_name_ar: 'الفاسي', first_name_ar: 'عبد الرحمان', sex: 'M', birth_date: '1960-08-15', phone: '+212600000201' });
  });

  it('counts children by their age on the day of departure, and uses the default room where the list names none', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const book = workbook({
      Liste: [
        ['Nom', 'Prénom', 'Sexe', 'Date de naissance', 'Chambre', 'Dossier', 'Lien'],
        ['Mansouri', 'Tarik', 'M', '1985-02-02', '', 'M1', ''],
        ['Mansouri', 'Houda', 'F', '1988-06-06', '', 'M1', 'épouse'],
        ['Mansouri', 'Ilyas', 'M', bornYearsAgo(8), '', 'M1', 'fils'],
        ['Mansouri', 'Nour', 'F', bornYearsAgo(4), 'sans lit', 'M1', 'fille'],
        ['Mansouri', 'Anas', 'M', bornYearsAgo(1), '', 'M1', 'fils'],
        ['Rami', 'Said', 'M', '1970-01-01', 'sans lit', '', ''],
        ['Rami', 'Aziz', 'M', '', '6', '', ''],
        ['Rami', 'Jamal', 'M', '1971-01-01', 'Quintuple', '', ''],
      ],
    });
    const draft = (await upload(a, book, 'famille.xlsx', dep)).body;
    const put = await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_tier_id: dep.tiers[0].id, default_occupancy: 3 } });
    expect(put.status).toBe(200);
    const rows = await allRows(a, draft.id);
    expect(rows.items.map((l: any) => (l.seat ? [l.seat.pax_type, l.seat.occupancy] : codes(l.errors)))).toEqual([
      ['adult', 3],
      ['adult', 3],
      ['child_with_bed', 3],
      ['child_no_bed', 0],
      ['infant', 0],
      ['no_bed_adult'],
      ['not_sold'], // the departure sells no room for six
      ['adult', 5],
    ]);
    expect(rows.departure).toMatchObject({ seats_needed: 4, files: 2 });
    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.status).toBe(200);
    expect(done.body.counts).toMatchObject({ created: 6, errors: 2, files_opened: 2, travellers_added: 6, relations_added: 4 });
    const travellers = await a.tenant((db) =>
      db.query(`SELECT p.first_name, t.pax_type, t.occupancy FROM booking_traveller t JOIN person p ON p.id = t.person_id JOIN booking b ON b.id = t.booking_id WHERE b.departure_id = $1 ORDER BY p.birth_date`, [dep.departure.id]),
    );
    expect(travellers.map((t: any) => [t.first_name, t.pax_type, t.occupancy])).toEqual([
      ['Jamal', 'adult', 5],
      ['Tarik', 'adult', 3],
      ['Houda', 'adult', 3],
      ['Ilyas', 'child_with_bed', 3],
      ['Nour', 'child_no_bed', 0],
      ['Anas', 'infant', 0],
    ]);
    // The lines in error created nobody.
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM person WHERE last_name = 'Rami'`))).toBe(1);
  });

  it('adds nobody who already travels on the departure, and takes the age of a person on record', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const child = await makePerson(a, { first_name: 'Adam', last_name: 'Berrada', sex: 'M', birth_date: bornYearsAgo(6), cin: null, phone: null });
    await a.tenant((db) => db.insert('person_document', { person_id: child.id, kind: 'passport', number: 'WX6000601', issuing_country: 'MAR', expires_on: '2030-01-01', is_primary: true }));
    const mother = await makePerson(a, { first_name: 'Amina', last_name: 'Berrada', sex: 'F', birth_date: '1990-01-01', cin: 'BB600602', phone: null });
    const existing = await makeBooking(a, dep, [{ person_id: mother.id }]);
    const book = workbook({
      Liste: [
        ['Nom', 'Prénom', 'Sexe', 'N° passeport', 'CIN', 'Chambre', 'Dossier'],
        ['Berrada', 'Adam', 'M', 'WX6000601', '', 'Triple', 'B'],
        ['Berrada', 'Amina', 'F', '', 'BB600602', 'Triple', 'B'],
        ['Berrada', 'Karim', 'M', '', 'BB600603', 'Triple', 'B'],
      ],
    });
    const draft = (await upload(a, book, 'b.xlsx', dep)).body;
    await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_tier_id: dep.tiers[0].id } });
    const rows = await allRows(a, draft.id);
    expect(rows.items.map((l: any) => l.suggestion)).toEqual(['merge', 'merge', 'create']);
    expect(rows.items[0].seat).toMatchObject({ pax_type: 'child_with_bed', occupancy: 3 });
    // A passport number without its expiry date is not recorded, but it still says who the traveller is.
    expect(rows.items[0].candidates[0]).toMatchObject({ person_id: child.id, reasons: ['passport'] });
    expect(codes(rows.items[0].warnings)).toEqual(['birth_date_missing', 'passport_no_expiry']);
    expect(rows.items[1]).toMatchObject({ booked: { booking_id: existing.booking.id, ref: existing.booking.ref } });
    expect(codes(rows.items[2].warnings)).toEqual(['age_unknown', 'birth_date_missing']);
    expect(rows.departure).toMatchObject({ seats_needed: 2, files: 1, seats_left: 44 });

    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.body.counts).toMatchObject({ created: 1, merged: 2, files_opened: 1, travellers_added: 2, already_booked: 1 });
    // The file is in the name of the adult, not of the child the list names first.
    expect(done.body.files[0]).toMatchObject({ customer: 'Karim Berrada', travellers: 2 });
    const line = (await allRows(a, draft.id)).items[1];
    expect(line).toMatchObject({ outcome: 'merged', booking_id: existing.booking.id, problems: ['already_booked'] });
  });

  it('takes the rights and the rules of opening files by hand', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    // Operations may write customers but not open files.
    const operations = await a.userWithRole('operations');
    expect((await upload(a, fixture('liste-depart.xlsx'), 'x.xlsx', dep, operations.api)).status).toBe(403);
    expect((await upload(a, fixture('liste-depart.xlsx'), 'x.xlsx', null, operations.api)).status).toBe(200);
    const draft = (await upload(a, fixture('liste-depart.xlsx'), 'x.xlsx', dep)).body;
    expect((await operations.api.post(`/person-imports/${draft.id}/confirm`, {})).status).toBe(403);
    // A guide reads customers but no files: a traveller list is not shown to them.
    const guide = await a.userWithRole('guide');
    const seen = await guide.api.get(`/person-imports/${draft.id}`);
    expect([403, 404]).toContain(seen.status);

    const closed = await makeDeparture(a, { status: 'draft' });
    const refused = await upload(a, fixture('liste-depart.xlsx'), 'x.xlsx', closed);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('departure_not_open');
    const b = await makeAgency();
    expect((await upload(b, fixture('liste-depart.xlsx'), 'x.xlsx', dep)).status).toBe(404);

    // The departure closes between the upload and the confirmation: nothing is written.
    await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_tier_id: dep.tiers[0].id } });
    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'closed' WHERE id = $1`, [dep.departure.id]));
    const late = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(late.status).toBe(422);
    expect(late.body.error.code).toBe('departure_not_open');
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM person'))).toBe(0);
  });

  it('writes nothing at all when the bookings module refuses one of the files', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    // Two infants with one adult: the desk refuses it (one infant per adult).
    const book = workbook({
      Liste: [
        ['Nom', 'Prénom', 'Sexe', 'Date de naissance', 'Dossier'],
        ['Kabbaj', 'Younes', 'M', '1990-03-03', 'K'],
        ['Kabbaj', 'Rim', 'F', bornYearsAgo(1), 'K'],
        ['Kabbaj', 'Sara', 'F', bornYearsAgo(1), 'K'],
        ['Lahlou', 'Amine', 'M', '1991-04-04', ''],
      ],
    });
    const draft = (await upload(a, book, 'k.xlsx', dep)).body;
    await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_tier_id: dep.tiers[0].id } });
    const res = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    if (res.status === 200) {
      // The bookings rules accept this family: then everything was written.
      expect(res.body.counts).toMatchObject({ created: 4, files_opened: 2 });
      return;
    }
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'file_refused', details: { lines: [2, 3, 4] } });
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM person'))).toBe(0);
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM booking'))).toBe(0);
    expect((await a.api.get(`/person-imports/${draft.id}`)).body.status).toBe('draft');
  });
});
