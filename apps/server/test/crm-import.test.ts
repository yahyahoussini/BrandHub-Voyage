// Importing a customer list: upload, column matching, preview, confirmation. Read from files other programs wrote.
import { describe, expect, it } from 'vitest';
import { type Client, type TestAgency, makeAgency, makePerson } from './helpers';
import { fixture, workbook } from './import.fixtures';

async function upload(a: TestAgency, bytes: Buffer, fileName: string, extra: Record<string, string> = {}, api: Client = a.api) {
  const res = await a.app.inject({
    method: 'POST',
    url: `/api/person-imports?${new URLSearchParams({ file_name: fileName, ...extra }).toString()}`,
    headers: { 'x-requested-with': 'VoyageApp', cookie: api.cookie, 'content-type': 'application/octet-stream' },
    payload: bytes,
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const people = (a: TestAgency): Promise<any[]> => a.tenant((db) => db.query('SELECT * FROM person ORDER BY created_at, last_name, first_name'));
const audit = (a: TestAgency, action: string): Promise<any[]> => a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 ORDER BY id', [action]));
const allRows = async (a: TestAgency, id: string, filter = 'all') => (await a.api.get(`/person-imports/${id}/rows?filter=${filter}&limit=200`)).body;
const codes = (problems: { code: string }[]) => problems.map((p) => p.code).sort();

describe('uploading a list', () => {
  it('keeps the file, finds the sheet and the title line, and matches the columns it knows', async () => {
    const a = await makeAgency();
    const res = await upload(a, fixture('clients-agence.xlsx'), 'C:\\Users\\Comptoir\\Clients 2026.xlsx');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'draft', purpose: 'customers', departure_id: null, file_name: 'Clients 2026.xlsx', file_kind: 'xlsx', sheet_name: 'Clients', header_row: 3, mapping_problems: [] });
    expect(res.body.sheets.map((s: any) => s.name)).toEqual(['Clients', 'Notes']);
    expect(res.body.fields).toContain('passport_number');
    expect(res.body.fields).not.toContain('room');
    const byTitle = Object.fromEntries(res.body.columns.map((c: any) => [c.title, c]));
    expect(byTitle['Nom']).toMatchObject({ index: 2, field: 'last_name', samples: ['BENALI', 'EL IDRISSI', 'BENALI'] });
    expect(byTitle['Date de naissance']).toMatchObject({ field: 'birth_date', samples: ['1965-03-12', '1970-07-01', '2012-09-15'] });
    expect(byTitle['N°']).toMatchObject({ field: null });
    expect(byTitle['Lien de parenté']).toMatchObject({ field: 'relation' });

    // Nothing but the import and its file exists yet.
    expect(await people(a)).toEqual([]);
    const files = await a.api.get(`/attachments?entity_type=person_import&entity_id=${res.body.id}`);
    expect(files.body.items).toHaveLength(1);
    expect(files.body.items[0]).toMatchObject({ id: res.body.attachment_id, kind: 'import_list', file_name: 'Clients 2026.xlsx', size_bytes: fixture('clients-agence.xlsx').length });
    const download = await a.app.inject({ method: 'GET', url: `/api/attachments/${res.body.attachment_id}/download`, headers: { cookie: a.api.cookie } });
    expect(download.rawPayload.equals(fixture('clients-agence.xlsx'))).toBe(true);
    const lines = await audit(a, 'person_import.uploaded');
    expect(lines).toHaveLength(1);
    expect(lines[0].detail).toMatchObject({ purpose: 'customers', lines: 12 });

    const list = await a.api.get('/person-imports');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: res.body.id, status: 'draft', file_name: 'Clients 2026.xlsx', created_by_name: 'Propriétaire Test', counts: null });
    expect((await a.api.get(`/person-imports/${res.body.id}`)).body).toMatchObject({ id: res.body.id, header_row: 3 });
  });

  it('reads a CSV saved by Excel in French and one saved as UTF-8', async () => {
    const a = await makeAgency();
    const fr = await upload(a, fixture('contacts-excel-fr.csv'), 'contacts.csv');
    expect(fr.body).toMatchObject({ file_kind: 'csv', header_row: 1, mapping_problems: [] });
    const frRows = await allRows(a, fr.body.id);
    expect(frRows.counts).toMatchObject({ lines: 4, errors: 0, create: 4 });
    expect(frRows.items[0].person).toMatchObject({ last_name: 'Aït Benhaddou', first_name: 'Saïd', sex: 'M', birth_date: '1983-11-04', cin: 'P300301', phone: '+212600000301', nationality: 'MAR', address: '12, rue des Orangers' });
    expect(frRows.items[1].person).toMatchObject({ first_name: 'Hélène', nationality: 'FRA', phone: '+33600000302', email: 'helene.benali@example.com' });
    expect(frRows.items[2].person).toMatchObject({ birth_date: '2001-01-09', email: null });
    expect(codes(frRows.items[2].warnings)).toEqual(['email_unreadable']);

    const en = await upload(a, fixture('contacts-utf8.csv'), 'export');
    expect(en.body).toMatchObject({ file_kind: 'csv', file_name: 'export.csv' });
    const enRows = await allRows(a, en.body.id);
    expect(enRows.items.map((l: any) => l.person.birth_date)).toEqual(['1985-04-12', '1957-04-12', '1999-12-01']);
    expect(enRows.items.map((l: any) => l.passport.expires_on)).toEqual(['2031-03-05', '2031-03-05', '2027-08-19']);
    // A note typed on two lines of one cell is kept on one.
    expect(enRows.items[2].person.notes).toBe('Line one line two');
  });

  it('refuses what is not a list, with a reason a person can act on', async () => {
    const a = await makeAgency();
    const old = await upload(a, fixture('ancien-excel.xls'), 'ancien.xls');
    expect(old.status).toBe(422);
    expect(old.body.error).toMatchObject({ code: 'unreadable_file', details: { reason: 'old_excel' } });
    const picture = await upload(a, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'photo.xlsx');
    expect(picture.body.error).toMatchObject({ code: 'unreadable_file', details: { reason: 'not_a_spreadsheet' } });
    const empty = await upload(a, workbook({ Feuil1: [] }), 'vide.xlsx');
    expect(empty.body.error).toMatchObject({ code: 'unreadable_file', details: { reason: 'empty' } });

    const long = [['Nom', 'Prénom'], ...Array.from({ length: 5001 }, (_, i) => [`NOM${i}`, 'Test'])];
    const tooMany = await upload(a, workbook({ Liste: long }, { deflate: true }), 'grande.xlsx');
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error).toMatchObject({ code: 'too_many_rows', details: { max: 5000, lines: 5001 } });

    const heavy = await upload(a, Buffer.alloc(5 * 1024 * 1024 + 1, 0x41), 'lourd.csv');
    expect(heavy.status).toBe(413);
    expect(heavy.body.error).toMatchObject({ code: 'file_too_large' });

    const json = await a.api.post('/person-imports?file_name=liste.xlsx', { nom: 'x' });
    expect(json.status).toBe(422);
    expect(json.body.error.code).toBe('unreadable_file');
    expect((await upload(a, fixture('contacts-utf8.csv'), '')).status).toBe(400);
    expect((await upload(a, fixture('contacts-utf8.csv'), 'x.csv', { purpose: 'departure' })).status).toBe(400);

    // None of these left anything behind.
    expect((await a.api.get('/person-imports')).body.total).toBe(0);
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM attachment'))).toBe(0);
  });

  it('asks for the right to write customers, and shows an import to its own agency only', async () => {
    const a = await makeAgency();
    const cashier = await a.userWithRole('cashier');
    expect((await upload(a, fixture('contacts-utf8.csv'), 'x.csv', {}, cashier.api)).status).toBe(403);
    const draft = (await upload(a, fixture('contacts-utf8.csv'), 'x.csv')).body;
    expect((await cashier.api.get(`/person-imports/${draft.id}`)).status).toBe(200);
    expect((await cashier.api.get(`/person-imports/${draft.id}/rows`)).status).toBe(200);
    expect((await cashier.api.put(`/person-imports/${draft.id}/mapping`, { header_row: 1 })).status).toBe(403);
    expect((await cashier.api.post(`/person-imports/${draft.id}/confirm`, {})).status).toBe(403);
    expect((await cashier.api.del(`/person-imports/${draft.id}`)).status).toBe(403);

    const b = await makeAgency();
    expect((await b.api.get(`/person-imports/${draft.id}`)).status).toBe(404);
    expect((await b.api.get(`/person-imports/${draft.id}/rows`)).status).toBe(404);
    expect((await b.api.post(`/person-imports/${draft.id}/confirm`, {})).status).toBe(404);
    expect((await b.api.del(`/person-imports/${draft.id}`)).status).toBe(404);
    expect((await b.api.get('/person-imports')).body.total).toBe(0);
    const stolen = await b.app.inject({ method: 'GET', url: `/api/attachments/${draft.attachment_id}/download`, headers: { cookie: b.api.cookie } });
    expect(stolen.statusCode).toBe(404);
  });

  it('lets nobody add or remove the file of an import by hand', async () => {
    const a = await makeAgency();
    const draft = (await upload(a, fixture('contacts-utf8.csv'), 'x.csv')).body;
    const add = await a.app.inject({
      method: 'POST',
      url: `/api/attachments?entity_type=person_import&entity_id=${draft.id}&kind=other&file_name=x.pdf`,
      headers: { 'x-requested-with': 'VoyageApp', cookie: a.api.cookie, 'content-type': 'application/pdf' },
      payload: Buffer.from('%PDF-1.4\n'),
    });
    expect(add.statusCode).toBe(422);
    expect(JSON.parse(add.body).error.code).toBe('not_attachable');
    const remove = await a.api.del(`/attachments/${draft.attachment_id}`);
    expect(remove.status).toBe(422);
    expect(remove.body.error.code).toBe('not_attachable');
  });
});

describe('matching the columns', () => {
  it('changes what a column fills, and remembers it for the next list of the agency', async () => {
    const a = await makeAgency();
    const sheet = workbook({ Liste: [['Réf', 'Nom', 'Prénom', 'Portable perso', 'Quartier'], ['K700701', 'Filali', 'Driss', '0600000701', 'Agdal'], ['K700702', 'Filali', 'Sanaa', '0600000702', 'Hassan']] });
    const first = (await upload(a, sheet, 'a.xlsx')).body;
    expect(first.columns.map((c: any) => c.field)).toEqual([null, 'last_name', 'first_name', null, null]);

    const put = await a.api.put(`/person-imports/${first.id}/mapping`, { columns: ['cin', 'last_name', 'first_name', 'phone', null] });
    expect(put.status).toBe(200);
    expect(put.body.columns.map((c: any) => c.field)).toEqual(['cin', 'last_name', 'first_name', 'phone', null]);
    const rows = await allRows(a, first.id);
    expect(rows.items[0].person).toMatchObject({ cin: 'K700701', phone: '+212600000701' });
    expect(await a.tenant((db) => db.query('SELECT header_key, field FROM import_mapping ORDER BY header_key'))).toEqual([
      { header_key: 'portable perso', field: 'phone' },
      { header_key: 'ref', field: 'cin' },
    ]);
    expect((await audit(a, 'import_mapping.saved'))[0].detail).toMatchObject({ titles: 2 });

    // The next list has the same titles in another order: they are read at once.
    const second = (await upload(a, workbook({ Liste: [['Prénom', 'Portable perso', 'Réf', 'Nom'], ['Driss', '0600000701', 'K700701', 'Filali']] }), 'b.xlsx')).body;
    expect(second.columns.map((c: any) => c.field)).toEqual(['first_name', 'phone', 'cin', 'last_name']);

    // "Do not use this column" is remembered too, and another agency has its own memory.
    await a.api.put(`/person-imports/${second.id}/mapping`, { columns: ['first_name', 'phone', null, 'last_name'] });
    const third = (await upload(a, sheet, 'c.xlsx')).body;
    expect(third.columns.map((c: any) => c.field)).toEqual([null, 'last_name', 'first_name', 'phone', null]);
    const b = await makeAgency();
    expect((await upload(b, sheet, 'a.xlsx')).body.columns.map((c: any) => c.field)).toEqual([null, 'last_name', 'first_name', null, null]);

    // Without `remember`, the answer holds for this list only.
    await a.api.put(`/person-imports/${third.id}/mapping`, { columns: [null, 'last_name', 'first_name', 'phone', 'city'], remember: false });
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM import_mapping WHERE header_key = 'quartier'`))).toBe(0);
  });

  it('refuses a field given to two columns, an unknown field, a title line that does not exist', async () => {
    const a = await makeAgency();
    const draft = (await upload(a, fixture('contacts-utf8.csv'), 'x.csv')).body;
    const twice = await a.api.put(`/person-imports/${draft.id}/mapping`, { columns: ['first_name', 'first_name'] });
    expect(twice.body.error).toMatchObject({ code: 'field_twice', details: { field: 'first_name' } });
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { columns: ['password_hash'] })).body.error.code).toBe('field_unknown');
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { columns: ['room'] })).body.error.code).toBe('field_unknown');
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { header_row: 40 })).body.error.code).toBe('header_row_invalid');
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { sheet_name: 'Autre' })).body.error.code).toBe('sheet_unknown');
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { options: { default_occupancy: 2 } })).status).toBe(400);
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { colonnes: [] })).status).toBe(400);
    // Nothing of this changed the draft.
    expect((await a.api.get(`/person-imports/${draft.id}`)).body.columns.map((c: any) => c.field)).toEqual(draft.columns.map((c: any) => c.field));
  });

  it('reads the list again when the title line or the sheet is changed', async () => {
    const a = await makeAgency();
    const book = workbook({
      Divers: [['Remarque'], ['à voir']],
      Clients: [['Export du 12/12/2026', null], ['Nom', 'Prénom'], ['Naciri', 'Hamza'], ['Naciri', 'Ghita']],
    });
    const draft = (await upload(a, book, 'x.xlsx')).body;
    expect(draft).toMatchObject({ sheet_name: 'Clients', header_row: 2 });
    const wrong = await a.api.put(`/person-imports/${draft.id}/mapping`, { header_row: 3 });
    expect(wrong.body).toMatchObject({ header_row: 3, mapping_problems: ['name_missing'] });
    expect(wrong.body.columns.map((c: any) => [c.title, c.field])).toEqual([['Naciri', null], ['Hamza', null]]);
    const confirm = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(confirm.status).toBe(422);
    expect(confirm.body.error).toMatchObject({ code: 'mapping_incomplete', details: { missing: ['name_missing'] } });

    const other = await a.api.put(`/person-imports/${draft.id}/mapping`, { sheet_name: 'Divers' });
    expect(other.body).toMatchObject({ sheet_name: 'Divers', header_row: 1, mapping_problems: ['name_missing'] });
    const back = await a.api.put(`/person-imports/${draft.id}/mapping`, { sheet_name: 'Clients', header_row: 2 });
    expect(back.body).toMatchObject({ sheet_name: 'Clients', header_row: 2, mapping_problems: [] });
    expect((await allRows(a, draft.id)).counts).toMatchObject({ lines: 2, create: 2 });
  });
});

describe('the preview', () => {
  it('says line by line what was read and what is wrong, and writes nothing', async () => {
    const a = await makeAgency();
    const draft = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;
    const rows = await allRows(a, draft.id);
    expect(rows.status).toBe('draft');
    expect(rows.counts).toEqual({ lines: 11, empty: 1, errors: 2, warnings: 3, duplicates: 0, create: 9, merge: 0, decide: 0 });
    expect(rows.total).toBe(11);
    expect(rows.items.map((l: any) => l.line)).toEqual([4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]);
    expect(rows.items[0]).toMatchObject({
      line: 4,
      suggestion: 'create',
      candidates: [],
      merge: null,
      errors: [],
      warnings: [],
      family: 'f1',
      relation: null,
      person: { civility: 'M', sex: 'M', last_name: 'BENALI', first_name: 'Ahmed', last_name_ar: 'بنعلي', first_name_ar: 'أحمد', birth_date: '1965-03-12', birth_place: 'Fès', cin: 'BE100101', phone: '+212600000101', city: 'Fès' },
      passport: { number: 'AB1000101', expires_on: '2030-05-20' },
    });
    const byLine = Object.fromEntries(rows.items.map((l: any) => [l.line, l]));
    expect(codes(byLine[7].warnings)).toEqual(['sex_missing']);
    expect(codes(byLine[9].warnings)).toEqual(['birth_year_only']);
    expect(byLine[11].person).toMatchObject({ phone: '+212600000107', phone2: '+212500000107', birth_date: '1979-03-03' });
    expect(byLine[13]).toMatchObject({ suggestion: 'none', errors: [{ code: 'birth_date_unreadable', field: 'birth_date' }] });
    expect(byLine[14]).toMatchObject({ suggestion: 'none', errors: [{ code: 'name_incomplete' }] });
    expect(byLine[15].person.phone).toBe('+212600000111');

    const errors = await allRows(a, draft.id, 'errors');
    expect(errors.items.map((l: any) => l.line)).toEqual([13, 14]);
    expect((await allRows(a, draft.id, 'warnings')).items.map((l: any) => l.line)).toEqual([6, 7, 9]);
    const page = await a.api.get(`/person-imports/${draft.id}/rows?limit=3&offset=3`);
    expect(page.body.items.map((l: any) => l.line)).toEqual([7, 9, 10]);
    expect(page.body.total).toBe(11);
    expect(await people(a)).toEqual([]);
  });

  it('finds who is already recorded, and repeats inside the list itself', async () => {
    const a = await makeAgency();
    // Same CIN as line 4; same first name and phone as line 11 (a doubt, not a certainty); same passport as line 15.
    const ahmed = await makePerson(a, { first_name: 'Ahmed', last_name: 'Benali', cin: 'BE100101', birth_date: null, phone: null, city: null });
    const omar = await makePerson(a, { first_name: 'Omar', last_name: 'Tazy', birth_date: null, phone: '+212600000107' });
    const mehdi = await makePerson(a, { first_name: 'El Mehdi', last_name: 'Chraibi', birth_date: '1988-10-22', phone: null });
    await a.tenant((db) => db.insert('person_document', { person_id: mehdi.id, kind: 'passport', number: 'GH1000111', issuing_country: 'MAR', expires_on: '2032-02-14', is_primary: true }));

    const book = workbook({ Clients: [['Nom', 'Prénom', 'CIN', 'Téléphone'], ['Slaoui', 'Nabil', 'D800801', '0600000801'], ['SLAOUI', 'Nabil', 'd 800801', ''], ['Slaoui', 'Nabila', '', '0600000801']] });
    const own = (await upload(a, book, 'own.xlsx')).body;
    const ownRows = await allRows(a, own.id);
    expect(ownRows.items.map((l: any) => l.suggestion)).toEqual(['create', 'merge', 'create']);
    expect(ownRows.items[1]).toMatchObject({ merge: { person_id: null, line: 2 }, candidates: [{ person_id: null, line: 2, reasons: ['cin'], person: { last_name: 'Slaoui', first_name: 'Nabil' } }] });

    const draft = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;
    const rows = await allRows(a, draft.id);
    expect(rows.counts).toMatchObject({ duplicates: 3, create: 6, merge: 2, decide: 1 });
    const byLine = Object.fromEntries(rows.items.map((l: any) => [l.line, l]));
    expect(byLine[4]).toMatchObject({ suggestion: 'merge', candidates: [{ person_id: ahmed.id, reasons: ['cin'], person: { id: ahmed.id, last_name: 'Benali' } }] });
    expect(byLine[4].merge).toMatchObject({ person_id: ahmed.id, adds_passport: true, differs: [] });
    expect(byLine[4].merge.fills.sort()).toEqual(['birth_date', 'birth_place', 'city', 'civility', 'first_name_ar', 'last_name_ar', 'phone']);
    expect(byLine[11]).toMatchObject({ suggestion: 'decide', merge: null, candidates: [{ person_id: omar.id, reasons: ['phone_first_name'] }] });
    expect(byLine[15]).toMatchObject({ suggestion: 'merge', merge: { person_id: mehdi.id, adds_passport: false, differs: ['name'] } });
    expect((await allRows(a, draft.id, 'decide')).items.map((l: any) => l.line)).toEqual([11]);
    expect((await allRows(a, draft.id, 'duplicates')).items.map((l: any) => l.line)).toEqual([4, 11, 15]);
  });
});

describe('confirming', () => {
  it('creates the people, their passports and their family links, with one journal line for the import', async () => {
    const a = await makeAgency();
    const draft = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;
    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'confirmed', files: [] });
    expect(done.body.counts).toEqual({ lines: 11, created: 9, merged: 0, skipped: 0, errors: 2, passports_added: 6, relations_added: 4, files_opened: 0, travellers_added: 0, already_booked: 0 });
    expect(done.body.confirmed_at).toBeTruthy();

    const rows = await people(a);
    expect(rows).toHaveLength(9);
    const ahmed = rows.find((p: any) => p.cin === 'BE100101');
    expect(ahmed).toMatchObject({ civility: 'M', sex: 'M', last_name: 'BENALI', first_name: 'Ahmed', last_name_ar: 'بنعلي', birth_date: '1965-03-12', phone: '+212600000101', nationality: 'MAR' });
    expect(rows.find((p: any) => p.first_name === 'Salma')).toMatchObject({ sex: null, birth_date: '2016-02-28' });
    expect(rows.find((p: any) => p.first_name === 'Lahcen')).toMatchObject({ birth_date: null, phone: '+212600000105' });
    expect(rows.some((p: any) => p.first_name === 'Hicham' || p.first_name === 'Naima')).toBe(false);

    const passports: any[] = await a.tenant((db) => db.query(`SELECT number, expires_on, is_primary FROM person_document WHERE kind = 'passport' ORDER BY number`));
    expect(passports.map((p: any) => p.number)).toEqual(['AB1000101', 'AB1000102', 'AB1000103', 'CD1000106', 'EF1000107', 'GH1000111']);
    expect(passports.every((p: any) => p.is_primary)).toBe(true);
    expect(passports[3].expires_on).toBe('2031-12-31');

    // Each link is recorded from both sides.
    const relations = await a.tenant((db) =>
      db.query(
        `SELECT p.first_name AS person, r.relation, q.first_name AS related FROM person_relation r JOIN person p ON p.id = r.person_id JOIN person q ON q.id = r.related_person_id ORDER BY p.first_name, q.first_name`,
      ),
    );
    expect(relations).toHaveLength(8);
    expect(relations).toContainEqual({ person: 'Ahmed', relation: 'spouse', related: 'Fatima Zahra' });
    expect(relations).toContainEqual({ person: 'Ahmed', relation: 'child', related: 'Youssef' });
    expect(relations).toContainEqual({ person: 'Youssef', relation: 'parent', related: 'Ahmed' });
    expect(relations).toContainEqual({ person: 'Lahcen', relation: 'spouse', related: 'Aïcha' });

    const journal = await audit(a, 'person_import.confirmed');
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ entity_type: 'person_import', entity_id: draft.id });
    expect(journal[0].detail).toMatchObject({ file_name: 'clients.xlsx', purpose: 'customers', lines: 11, created: 9, merged: 0, errors: 2, passports_added: 6, relations_added: 4 });
    const created = await audit(a, 'person.created');
    expect(created).toHaveLength(9);
    expect(created[0].detail).toMatchObject({ import_id: draft.id, line: 4 });

    // The record of the import stays, with its file and what became of each line.
    const after = await allRows(a, draft.id);
    expect(after.status).toBe('confirmed');
    expect(after.items).toHaveLength(11);
    expect(after.items[0]).toMatchObject({ line: 4, outcome: 'created', name: 'Ahmed BENALI', person_id: ahmed.id });
    expect((await allRows(a, draft.id, 'errors')).items).toEqual([
      { line: 13, name: 'Hicham AMRANI', outcome: 'error', problems: ['birth_date_unreadable'] },
      { line: 14, name: 'Naima', outcome: 'error', problems: ['name_incomplete'] },
    ]);
    expect((await a.api.get('/person-imports?status=confirmed')).body.items[0].counts).toMatchObject({ created: 9 });
    expect((await a.api.post(`/person-imports/${draft.id}/confirm`, {})).body.error.code).toBe('import_closed');
    expect((await a.api.put(`/person-imports/${draft.id}/mapping`, { header_row: 3 })).body.error.code).toBe('import_closed');
    expect((await a.api.del(`/person-imports/${draft.id}`)).body.error.code).toBe('import_closed');
    const download = await a.app.inject({ method: 'GET', url: `/api/attachments/${draft.attachment_id}/download`, headers: { cookie: a.api.cookie } });
    expect(download.statusCode).toBe(200);
  });

  it('never creates a person twice: the same list sent again completes nobody and creates nobody', async () => {
    const a = await makeAgency();
    const first = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;
    await a.api.post(`/person-imports/${first.id}/confirm`, {});
    const second = (await upload(a, fixture('clients-agence.xlsx'), 'clients-encore.xlsx')).body;
    const rows = await allRows(a, second.id);
    expect(rows.counts).toMatchObject({ create: 0, merge: 9, decide: 0, errors: 2 });
    expect(rows.items[0].merge).toMatchObject({ fills: [], differs: [], adds_passport: false });
    const done = await a.api.post(`/person-imports/${second.id}/confirm`, {});
    expect(done.body.counts).toMatchObject({ created: 0, merged: 9, passports_added: 0, relations_added: 0 });
    expect(await people(a)).toHaveLength(9);
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM person_relation'))).toBe(8);
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM person_document'))).toBe(6);
    // Nothing changed on the people: no journal line says so.
    expect(await audit(a, 'person.updated')).toEqual([]);
  });

  it('completes a person already recorded without overwriting anything', async () => {
    const a = await makeAgency();
    const ahmed = await makePerson(a, { first_name: 'Ahmed', last_name: 'Benali', cin: 'BE100101', birth_date: '1965-12-03', phone: '+212611111111', city: 'Salé', sex: 'M' });
    await a.tenant((db) => db.insert('person_document', { person_id: ahmed.id, kind: 'passport', number: 'ZZ0000001', issuing_country: 'MAR', expires_on: '2027-01-01', is_primary: true }));
    const draft = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;
    const line4 = (await allRows(a, draft.id)).items[0];
    expect(line4.merge).toMatchObject({ person_id: ahmed.id, adds_passport: true });
    expect(line4.merge.differs.sort()).toEqual(['birth_date', 'city']);
    expect(line4.merge.fills.sort()).toEqual(['birth_place', 'civility', 'first_name_ar', 'last_name_ar', 'phone2']);

    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.body.counts).toMatchObject({ created: 8, merged: 1, passports_added: 6 });
    const after = await a.tenant((db) => db.get('person', ahmed.id));
    expect(after).toMatchObject({ last_name: 'Benali', birth_date: '1965-12-03', phone: '+212611111111', phone2: '+212600000101', city: 'Salé', birth_place: 'Fès', civility: 'M', last_name_ar: 'بنعلي' });
    // The list's passport expires later than the one on record: it becomes the one in use.
    const passports = await a.tenant((db) => db.query(`SELECT number, is_primary FROM person_document WHERE person_id = $1 ORDER BY number`, [ahmed.id]));
    expect(passports).toEqual([
      { number: 'AB1000101', is_primary: true },
      { number: 'ZZ0000001', is_primary: false },
    ]);
    const updated = await audit(a, 'person.updated');
    expect(updated).toHaveLength(1);
    expect(updated[0].detail).toMatchObject({ import_id: draft.id, line: 4 });
    expect(updated[0].detail.changed.sort()).toEqual(['birth_place', 'civility', 'first_name_ar', 'last_name_ar', 'phone2']);
    // The family of line 4 is linked to the person on record, not to a copy.
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM person_relation WHERE person_id = $1', [ahmed.id]))).toBe(3);
  });

  it('waits for a person to decide when a line only looks like someone', async () => {
    const a = await makeAgency();
    const omar = await makePerson(a, { first_name: 'Omar', last_name: 'Tazy', birth_date: null, phone: '+212600000107' });
    const draft = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;

    const undecided = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(undecided.status).toBe(422);
    expect(undecided.body.error).toMatchObject({ code: 'decisions_missing', details: { lines: [11], count: 1 } });
    // A refused confirmation writes nothing at all.
    expect(await people(a)).toHaveLength(1);
    expect((await a.api.get(`/person-imports/${draft.id}`)).body.status).toBe('draft');

    const stranger = await makePerson(a, { first_name: 'Autre', last_name: 'Personne' });
    const wrong = await a.api.post(`/person-imports/${draft.id}/confirm`, { decisions: { '11': { action: 'merge', person_id: stranger.id } } });
    expect(wrong.body.error).toMatchObject({ code: 'decision_invalid', details: { lines: [{ line: 11, reason: 'not_a_candidate' }] } });
    expect((await a.api.post(`/person-imports/${draft.id}/confirm`, { decisions: { '11': { action: 'merge' } } })).body.error.code).toBe('decision_invalid');
    expect((await a.api.post(`/person-imports/${draft.id}/confirm`, { decisions: { onze: { action: 'skip' } } })).status).toBe(400);
    expect(await people(a)).toHaveLength(2);

    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, { decisions: { '11': { action: 'merge', person_id: omar.id }, '12': { action: 'skip' } } });
    expect(done.status).toBe(200);
    expect(done.body.counts).toMatchObject({ created: 7, merged: 1, skipped: 1, errors: 2 });
    expect(await a.tenant((db) => db.get('person', omar.id))).toMatchObject({ last_name: 'Tazy', cin: 'BK100107', phone: '+212600000107', phone2: '+212500000107', birth_date: '1979-03-03' });
    expect((await allRows(a, draft.id, 'skipped')).items).toEqual([{ line: 12, name: 'Khadija BENNANI', outcome: 'skipped' }]);
    expect((await allRows(a, draft.id, 'merged')).items).toEqual([{ line: 11, name: 'Omar TAZI', outcome: 'merged', person_id: omar.id }]);
  });

  it('lets a person say "this is someone else", except against the CIN', async () => {
    const a = await makeAgency();
    await makePerson(a, { first_name: 'Omar', last_name: 'Tazy', birth_date: null, phone: '+212600000107' });
    await makePerson(a, { first_name: 'Khadija', last_name: 'Bennani', cin: 'A100108', birth_date: null, phone: null });
    const draft = (await upload(a, fixture('clients-agence.xlsx'), 'clients.xlsx')).body;
    const refused = await a.api.post(`/person-imports/${draft.id}/confirm`, { decisions: { '11': { action: 'create' }, '12': { action: 'create' } } });
    expect(refused.body.error).toMatchObject({ code: 'decision_invalid', details: { lines: [{ line: 12, reason: 'cin_taken' }] } });
    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, { decisions: { '11': { action: 'create' } } });
    expect(done.body.counts).toMatchObject({ created: 8, merged: 1 });
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM person WHERE first_name = 'Omar'`))).toBe(2);
  });

  it('merges a line that repeats an earlier line of the same list', async () => {
    const a = await makeAgency();
    const book = workbook({
      Clients: [
        ['Nom', 'Prénom', 'CIN', 'Téléphone', 'Ville', 'Famille'],
        ['Slaoui', 'Nabil', 'D800801', '0600000801', '', 'S'],
        ['SLAOUI', 'Nabil', 'd 800801', '', 'Kénitra', 'S'],
        ['Slaoui', 'Nabila', '', '0600000801', '', 'S'],
      ],
    });
    const draft = (await upload(a, book, 'own.xlsx')).body;
    const done = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(done.body.counts).toMatchObject({ lines: 3, created: 2, merged: 1, relations_added: 1 });
    const rows = await people(a);
    expect(rows).toHaveLength(2);
    expect(rows.find((p: any) => p.first_name === 'Nabil')).toMatchObject({ cin: 'D800801', city: 'Kénitra' });
    // A family with no word on who is who: recorded as relatives.
    expect(await a.tenant((db) => db.query('SELECT DISTINCT relation FROM person_relation'))).toEqual([{ relation: 'other_family' }]);
  });

  it('refuses a list in which no line can be read', async () => {
    const a = await makeAgency();
    const draft = (await upload(a, workbook({ L: [['Nom', 'Prénom'], [null, null]] }), 'x.xlsx')).body;
    const res = await a.api.post(`/person-imports/${draft.id}/confirm`, {});
    expect(res.body.error.code).toBe('nothing_to_import');
  });
});

describe('discarding', () => {
  it('removes a draft with its file, and says so in the journal', async () => {
    const a = await makeAgency();
    const draft = (await upload(a, fixture('contacts-utf8.csv'), 'x.csv')).body;
    const res = await a.api.del(`/person-imports/${draft.id}`);
    expect(res.status).toBe(200);
    expect((await a.api.get(`/person-imports/${draft.id}`)).status).toBe(404);
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM attachment'))).toBe(0);
    const download = await a.app.inject({ method: 'GET', url: `/api/attachments/${draft.attachment_id}/download`, headers: { cookie: a.api.cookie } });
    expect(download.statusCode).toBe(404);
    expect(await audit(a, 'person_import.discarded')).toHaveLength(1);
    expect(await people(a)).toEqual([]);
  });
});
