import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetConfig } from '../src/core/config';
import { type Client, type TestAgency, makeAgency, makeBooking, makeDeparture, makePerson } from './helpers';

// Uploads of this test file go to a folder of their own, outside the repository, removed at the end.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-files-test-'));

beforeAll(() => {
  process.env.DATA_DIR = dataDir;
  resetConfig();
});

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// A real 1×1 PNG, and the smallest things that start like the other accepted types.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0', 'latin1'), Buffer.alloc(16)]);
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'latin1'), Buffer.alloc(18)]);
// What someone renames to "photo.png" hoping it will be served back as a page.
const DISGUISED = Buffer.from('<html><script>alert(document.cookie)</script></html>', 'utf8');

interface Answer {
  status: number;
  body: any;
}

async function upload(a: TestAgency, api: Client, query: Record<string, string>, bytes: Buffer | string, contentType = 'application/octet-stream'): Promise<Answer> {
  const res = await a.app.inject({
    method: 'POST',
    url: `/api/attachments?${new URLSearchParams(query).toString()}`,
    headers: { 'x-requested-with': 'VoyageApp', cookie: api.cookie, 'content-type': contentType },
    payload: bytes,
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function download(a: TestAgency, api: Client, id: string) {
  const res = await a.app.inject({ method: 'GET', url: `/api/attachments/${id}/download`, headers: { cookie: api.cookie } });
  return { status: res.statusCode, bytes: res.rawPayload, type: String(res.headers['content-type']), disposition: String(res.headers['content-disposition'] ?? '') };
}

const onDisk = (agencyId: string, id: string) => path.join(dataDir, agencyId, id);
const storedCount = (a: TestAgency) => a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM attachment'));
const filesOf = (agencyId: string) => (fs.existsSync(path.join(dataDir, agencyId)) ? fs.readdirSync(path.join(dataDir, agencyId)) : []);

describe('files: upload, list, download, delete', () => {
  let a: TestAgency;
  let person: any;
  beforeAll(async () => {
    a = await makeAgency();
    person = await makePerson(a);
  });

  it('stores a PNG and gives the same bytes back', async () => {
    const up = await upload(a, a.api, { entity_type: 'person', entity_id: person.id, kind: 'passport_scan', file_name: 'Passeport Ahmed.png' }, PNG, 'image/png');
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({
      agency_id: a.agencyId,
      entity_type: 'person',
      entity_id: person.id,
      kind: 'passport_scan',
      file_name: 'Passeport Ahmed.png',
      mime_type: 'image/png',
      size_bytes: PNG.length,
      sha256: createHash('sha256').update(PNG).digest('hex'),
      uploaded_by: a.ownerId,
      uploaded_by_name: 'Propriétaire Test',
    });
    // Where the bytes are is nobody's business outside the server.
    expect(up.body.storage_key).toBeUndefined();

    // On disk at <dataDir>/<agency_id>/<attachment_id>, and nothing else beside it.
    expect(fs.readFileSync(onDisk(a.agencyId, up.body.id)).equals(PNG)).toBe(true);
    expect(filesOf(a.agencyId)).toEqual([up.body.id]);
    const row = await a.tenant((db) => db.get('attachment', up.body.id));
    expect(row.storage_key).toBe(`${a.agencyId}/${up.body.id}`);

    const list = await a.api.get(`/attachments?entity_type=person&entity_id=${person.id}`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: up.body.id, file_name: 'Passeport Ahmed.png', uploaded_by_name: 'Propriétaire Test' });
    expect((await a.api.get(`/attachments?entity_type=person&entity_id=${person.id}&kind=photo`)).body.total).toBe(0);
    expect((await a.api.get(`/attachments?entity_type=person&entity_id=${person.id}&kind=passport_scan`)).body.total).toBe(1);

    const down = await download(a, a.api, up.body.id);
    expect(down.status).toBe(200);
    expect(down.bytes.equals(PNG)).toBe(true);
    expect(down.type).toBe('image/png');
    // The plain name for old browsers, and the exact name (spaces, accents, Arabic) for the others.
    expect(down.disposition).toBe(`attachment; filename="Passeport_Ahmed.png"; filename*=UTF-8''Passeport%20Ahmed.png`);

    const line = await a.tenant((db) => db.one(`SELECT * FROM audit_log WHERE action = 'attachment.uploaded' AND entity_id = $1`, [up.body.id]));
    expect(line).toMatchObject({ user_id: a.ownerId, entity_type: 'attachment', summary: 'Passeport Ahmed.png' });
    expect(line.detail).toMatchObject({ entity_type: 'person', entity_id: person.id, kind: 'passport_scan', size_bytes: PNG.length });
  });

  it('reads the real type from the first bytes, whatever the header and the name claim', async () => {
    const other = await makePerson(a);
    const target = { entity_type: 'person', entity_id: other.id };
    // A PDF announced as a PNG is kept as what it is, and offered under a name that says so.
    const pdf = await upload(a, a.api, { ...target, file_name: 'scan.png' }, PDF, 'image/png');
    expect(pdf.status).toBe(200);
    expect(pdf.body).toMatchObject({ mime_type: 'application/pdf', file_name: 'scan.png.pdf', kind: 'file' });
    const down = await download(a, a.api, pdf.body.id);
    expect(down.type).toBe('application/pdf');
    expect(down.disposition).toBe(`attachment; filename="scan.png.pdf"; filename*=UTF-8''scan.png.pdf`);

    const jpeg = await upload(a, a.api, { ...target, file_name: 'PHOTO.JPEG' }, JPEG);
    expect(jpeg.body).toMatchObject({ mime_type: 'image/jpeg', file_name: 'PHOTO.JPEG' });
    const webp = await upload(a, a.api, { ...target, kind: 'photo' }, WEBP, 'image/webp');
    expect(webp.body).toMatchObject({ mime_type: 'image/webp', file_name: 'photo.webp', kind: 'photo' });
    const list = await a.api.get(`/attachments?entity_type=person&entity_id=${other.id}`);
    expect(list.body.items.map((x: any) => x.id).sort()).toEqual([pdf.body.id, jpeg.body.id, webp.body.id].sort());
  });

  it('refuses a disguised file and every other thing that is not an accepted file, and keeps nothing of it', async () => {
    const before = await storedCount(a);
    const filesBefore = filesOf(a.agencyId).length;
    const target = { entity_type: 'person', entity_id: person.id };

    const disguised = await upload(a, a.api, { ...target, file_name: 'photo.png' }, DISGUISED, 'image/png');
    expect(disguised.status).toBe(422);
    expect(disguised.body.error.code).toBe('unsupported_file');

    for (const [bytes, type] of [
      [Buffer.from('MZ\x90\0\x03\0\0\0', 'latin1'), 'application/octet-stream'],
      [Buffer.from('GIF89a\x01\0\x01\0', 'latin1'), 'image/gif'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8'), 'image/svg+xml'],
      [Buffer.from(' %PDF-1.4', 'latin1'), 'application/pdf'],
      [Buffer.from('RIFF\x10\0\0\0WAVEfmt ', 'latin1'), 'image/webp'],
      ['plain words', 'text/plain'],
      ['{"file":"aGVsbG8="}', 'application/json'],
    ] as [Buffer | string, string][]) {
      const res = await upload(a, a.api, target, bytes, type);
      expect(res.status, type).toBe(422);
      expect(res.body.error.code, type).toBe('unsupported_file');
    }

    const empty = await upload(a, a.api, target, Buffer.alloc(0), 'image/png');
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('empty_file');

    expect(await storedCount(a)).toBe(before);
    expect(filesOf(a.agencyId)).toHaveLength(filesBefore);
  });

  it('refuses more than 10 MB', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 + 1 - PNG.length)]);
    const res = await upload(a, a.api, { entity_type: 'person', entity_id: person.id }, big, 'image/png');
    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({ code: 'file_too_large', details: { max_bytes: 10 * 1024 * 1024 } });
    // Other errors of the module still come out in the API's own shape.
    const bad = await a.api.get('/attachments/pas-un-id/download');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('validation');
  });

  it('never builds a path from what the client sent', async () => {
    const other = await makePerson(a);
    const res = await upload(a, a.api, { entity_type: 'person', entity_id: other.id, file_name: '../../../etc/cron.d/voyage.png' }, PNG);
    expect(res.status).toBe(200);
    expect(res.body.file_name).toBe('voyage.png');
    expect(fs.existsSync(onDisk(a.agencyId, res.body.id))).toBe(true);
    const windows = await upload(a, a.api, { entity_type: 'person', entity_id: other.id, file_name: 'C:\\Users\\Public\\..\\..' }, PNG);
    expect(windows.body.file_name).toBe('file.png');
    // Only files named after attachment ids live in the agency's folder, and the folder holds no stray directory.
    const ids = (await a.tenant((db) => db.query('SELECT id FROM attachment'))).map((r) => r.id).sort();
    expect(filesOf(a.agencyId).sort()).toEqual(ids);
    expect(fs.readdirSync(dataDir)).toEqual([a.agencyId]);
  });

  it('checks the address before anything is stored', async () => {
    expect((await upload(a, a.api, { entity_type: 'invoice', entity_id: person.id }, PNG)).status).toBe(400);
    expect((await upload(a, a.api, { entity_type: 'person' }, PNG)).status).toBe(400);
    expect((await upload(a, a.api, { entity_type: 'person', entity_id: 'pas-un-id' }, PNG)).status).toBe(400);
    expect((await upload(a, a.api, { entity_type: 'person', entity_id: person.id, kind: 'Passport Scan' }, PNG)).status).toBe(400);
    const unknown = await upload(a, a.api, { entity_type: 'person', entity_id: randomUUID() }, PNG);
    expect(unknown.status).toBe(404);
    expect((await a.api.get(`/attachments?entity_type=person&entity_id=${randomUUID()}`)).status).toBe(404);
    expect((await a.api.get('/attachments')).status).toBe(400);
    expect((await a.api.get(`/attachments/${randomUUID()}/download`)).status).toBe(404);
    expect((await a.api.del(`/attachments/${randomUUID()}`)).status).toBe(404);
    // A mutating request without the application's header is refused like everywhere else.
    const noHeader = await a.app.inject({ method: 'POST', url: `/api/attachments?entity_type=person&entity_id=${person.id}`, headers: { cookie: a.api.cookie, 'content-type': 'image/png' }, payload: PNG });
    expect(noHeader.statusCode).toBe(403);
  });

  it('deletes the row and the file, with a journal line', async () => {
    const other = await makePerson(a);
    const up = await upload(a, a.api, { entity_type: 'person', entity_id: other.id, file_name: 'cin.pdf', kind: 'cin_scan' }, PDF, 'application/pdf');
    expect(fs.existsSync(onDisk(a.agencyId, up.body.id))).toBe(true);
    const del = await a.api.del(`/attachments/${up.body.id}`);
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ ok: true });
    expect(fs.existsSync(onDisk(a.agencyId, up.body.id))).toBe(false);
    expect((await download(a, a.api, up.body.id)).status).toBe(404);
    expect((await a.api.get(`/attachments?entity_type=person&entity_id=${other.id}`)).body.total).toBe(0);
    expect((await a.api.del(`/attachments/${up.body.id}`)).status).toBe(404);
    const line = await a.tenant((db) => db.one(`SELECT * FROM audit_log WHERE action = 'attachment.deleted' AND entity_id = $1`, [up.body.id]));
    expect(line.summary).toBe('cin.pdf');
    expect(line.detail).toMatchObject({ entity_type: 'person', entity_id: other.id, kind: 'cin_scan', sha256: createHash('sha256').update(PDF).digest('hex') });
  });

  it('keeps a file a record still names, and lets go of one whose record is gone', async () => {
    const other = await makePerson(a);
    const scan = await upload(a, a.api, { entity_type: 'person', entity_id: other.id, kind: 'passport_scan' }, PNG);
    const doc = await a.tenant((db) => db.insert('person_document', { person_id: other.id, kind: 'passport', number: 'AB1234567', expires_on: '2031-01-01', attachment_id: scan.body.id }));
    const held = await a.api.del(`/attachments/${scan.body.id}`);
    expect(held.status).toBe(409);
    expect(held.body.error.code).toBe('still_referenced');
    expect(fs.existsSync(onDisk(a.agencyId, scan.body.id))).toBe(true);
    expect((await download(a, a.api, scan.body.id)).status).toBe(200);
    await a.tenant((db) => db.update('person_document', doc.id, { attachment_id: null }));
    expect((await a.api.del(`/attachments/${scan.body.id}`)).status).toBe(200);

    const supplier = await a.tenant((db) => db.insert('supplier', { kind: 'hotel', name: 'Hôtel Dar Al Hijra' }));
    const contract = await upload(a, a.api, { entity_type: 'supplier', entity_id: supplier.id, file_name: 'contrat.pdf' }, PDF);
    expect(contract.status).toBe(200);
    await a.tenant((db) => db.remove('supplier', supplier.id));
    expect((await download(a, a.api, contract.body.id)).status).toBe(404);
    expect((await a.api.del(`/attachments/${contract.body.id}`)).status).toBe(200);
    expect(fs.existsSync(onDisk(a.agencyId, contract.body.id))).toBe(false);
  });
});

describe('files: who may read and write', () => {
  let a: TestAgency;
  let users: Record<'sales_agent' | 'cashier' | 'viewer' | 'guide' | 'operations' | 'accountant' | 'director', Client>;
  beforeAll(async () => {
    a = await makeAgency();
    const entries = await Promise.all(
      (['sales_agent', 'cashier', 'viewer', 'guide', 'operations', 'accountant', 'director'] as const).map(async (code) => [code, (await a.userWithRole(code)).api] as const),
    );
    users = Object.fromEntries(entries) as typeof users;
  });

  it('asks for the write right of the record to add, the read right to see', async () => {
    type Role = keyof typeof users;
    // [record, a role that may write, a role that may only read, a role that may neither]
    const table: [string, Role, Role | null, Role | null][] = [
      ['person', 'sales_agent', 'cashier', 'guide'],
      ['person_document', 'operations', 'viewer', 'guide'],
      ['booking', 'sales_agent', 'cashier', null],
      ['departure', 'operations', 'cashier', null],
      ['supplier', 'operations', 'sales_agent', 'cashier'],
      ['supplier_invoice', 'accountant', 'viewer', 'sales_agent'],
      ['expense', 'accountant', 'viewer', 'cashier'],
      ['payment', 'cashier', 'sales_agent', 'guide'],
      ['incident', 'guide', 'sales_agent', 'cashier'],
    ];
    for (const [entity_type, writer, reader, neither] of table) {
      const query = { entity_type, entity_id: randomUUID() };
      const list = `/attachments?entity_type=${entity_type}&entity_id=${query.entity_id}`;
      // With the right, the request goes on to look for the record (which does not exist): 404. Without it: 403.
      expect((await upload(a, users[writer], query, PNG)).status, `${entity_type} write by ${writer}`).toBe(404);
      expect((await users[writer].get(list)).status, `${entity_type} read by ${writer}`).toBe(404);
      if (reader) {
        expect((await upload(a, users[reader], query, PNG)).status, `${entity_type} write by ${reader}`).toBe(403);
        expect((await users[reader].get(list)).status, `${entity_type} read by ${reader}`).toBe(404);
      }
      if (neither) {
        expect((await upload(a, users[neither], query, PNG)).status, `${entity_type} write by ${neither}`).toBe(403);
        expect((await users[neither].get(list)).status, `${entity_type} read by ${neither}`).toBe(403);
      }
    }
    expect(await storedCount(a)).toBe(0);
  });

  it('applies the same rights to download and delete', async () => {
    const person = await makePerson(a);
    const up = await upload(a, users.sales_agent, { entity_type: 'person', entity_id: person.id, file_name: 'photo.jpg' }, JPEG, 'image/jpeg');
    expect(up.status).toBe(200);
    // cashier and viewer read customers; a guide does not.
    for (const reader of ['cashier', 'viewer'] as const) {
      expect((await download(a, users[reader], up.body.id)).status, reader).toBe(200);
      expect((await users[reader].get(`/attachments?entity_type=person&entity_id=${person.id}`)).body.total, reader).toBe(1);
      expect((await users[reader].del(`/attachments/${up.body.id}`)).status, reader).toBe(403);
      expect((await upload(a, users[reader], { entity_type: 'person', entity_id: person.id }, PNG)).status, reader).toBe(403);
    }
    expect((await download(a, users.guide, up.body.id)).status).toBe(403);
    expect((await users.guide.del(`/attachments/${up.body.id}`)).status).toBe(403);
    expect(fs.existsSync(onDisk(a.agencyId, up.body.id))).toBe(true);
    expect((await users.operations.del(`/attachments/${up.body.id}`)).status).toBe(200);
  });

  it('keeps the agency papers to those who manage it, except the logo everyone prints', async () => {
    const logo = await upload(a, a.api, { entity_type: 'agency', kind: 'logo', file_name: 'logo.png' }, PNG, 'image/png');
    expect(logo.status).toBe(200);
    expect(logo.body.entity_id).toBe(a.agencyId);
    const licence = await upload(a, a.api, { entity_type: 'agency', entity_id: a.agencyId, kind: 'licence', file_name: 'licence.pdf' }, PDF);
    expect(licence.status).toBe(200);
    expect((await upload(a, a.api, { entity_type: 'agency', entity_id: randomUUID() }, PNG)).status).toBe(404);
    expect((await upload(a, users.director, { entity_type: 'agency' }, PNG)).status).toBe(403);

    // Until it is chosen as the logo, the picture is one of the agency's papers like the others.
    expect((await download(a, users.cashier, logo.body.id)).status).toBe(403);
    expect((await users.cashier.get('/attachments?entity_type=agency')).body.items).toEqual([]);
    expect((await a.api.patch('/agency', { logo_attachment_id: logo.body.id })).status).toBe(200);

    expect((await a.api.get('/attachments?entity_type=agency')).body.total).toBe(2);
    for (const role of ['cashier', 'guide', 'director'] as const) {
      const seen = await users[role].get('/attachments?entity_type=agency');
      expect(seen.status, role).toBe(200);
      expect(seen.body.items.map((x: any) => x.id), role).toEqual([logo.body.id]);
      const got = await download(a, users[role], logo.body.id);
      expect(got.status, role).toBe(200);
      expect(got.bytes.equals(PNG)).toBe(true);
      expect((await download(a, users[role], licence.body.id)).status, role).toBe(403);
      expect((await users[role].del(`/attachments/${logo.body.id}`)).status, role).toBe(403);
    }

    // Deleting the logo's file also takes it off the agency.
    expect((await a.api.del(`/attachments/${logo.body.id}`)).status).toBe(200);
    expect((await a.api.get('/agency')).body.logo_attachment_id).toBeNull();
    expect((await users.cashier.get('/attachments?entity_type=agency')).body.items).toEqual([]);
  });

  it('follows the branch of the record for users limited to some branches', async () => {
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{}]);
    const elsewhere = await a.tenant((db) => db.insert('branch', { code: 'TNG', name: 'Tanger' }));
    const here = await a.userWithRole('sales_agent', { branchId: a.branchId });
    const away = await a.userWithRole('sales_agent', { branchId: elsewhere.id });
    const target = { entity_type: 'booking', entity_id: bk.booking.id };

    const up = await upload(a, here.api, { ...target, file_name: 'contrat-signe.pdf', kind: 'contract' }, PDF);
    expect(up.status).toBe(200);
    expect((await upload(a, away.api, target, PDF)).status).toBe(404);
    expect((await away.api.get(`/attachments?entity_type=booking&entity_id=${bk.booking.id}`)).status).toBe(404);
    expect((await download(a, away.api, up.body.id)).status).toBe(404);
    expect((await away.api.del(`/attachments/${up.body.id}`)).status).toBe(404);
    expect((await download(a, here.api, up.body.id)).status).toBe(200);
    expect((await here.api.del(`/attachments/${up.body.id}`)).status).toBe(200);
  });
});

describe('files: one agency never reaches another agency files', () => {
  it('answers 404 to the other agency and leaves the file alone', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const person = await makePerson(a);
    const up = await upload(a, a.api, { entity_type: 'person', entity_id: person.id, file_name: 'passeport.png' }, PNG);
    expect(up.status).toBe(200);

    expect((await b.api.get(`/attachments?entity_type=person&entity_id=${person.id}`)).status).toBe(404);
    expect((await upload(b, b.api, { entity_type: 'person', entity_id: person.id }, PNG)).status).toBe(404);
    expect((await download(b, b.api, up.body.id)).status).toBe(404);
    expect((await b.api.del(`/attachments/${up.body.id}`)).status).toBe(404);
    expect((await upload(b, b.api, { entity_type: 'agency', entity_id: a.agencyId }, PNG)).status).toBe(404);
    // The other agency cannot take the file as its own logo either.
    expect((await b.api.patch('/agency', { logo_attachment_id: up.body.id })).body.error.code).toBe('bad_logo');

    expect(fs.existsSync(onDisk(a.agencyId, up.body.id))).toBe(true);
    expect(filesOf(b.agencyId)).toEqual([]);
    expect((await download(a, a.api, up.body.id)).bytes.equals(PNG)).toBe(true);
  });
});
