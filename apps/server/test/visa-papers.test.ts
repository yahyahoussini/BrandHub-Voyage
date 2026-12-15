// Visa module: the papers around a visa. The meningitis rule for Saudi Arabia, the e-visa file of a case (one by one
// and dropped in bulk on a departure, then downloaded as one zip), the travel insurance with its certificate, the
// appointments at a visa centre, and the Nusuk-ready file of an Umrah group.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { localDate } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, type TestAgency, type Client } from './helpers';
import { checksOf, dayFrom, journal, makeUmrahGroup, ok, type UmrahGroup, validPassport } from './visa.fixtures';

const BOM = '\uFEFF';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');

/** A small PDF whose text is plain (`text`) or inside a compressed stream (`compressed`). */
function pdf(opts: { text?: string; compressed?: string; tag?: string }): Buffer {
  const parts: Buffer[] = [Buffer.from(`%PDF-1.4\n% ${opts.tag ?? 'e-visa'}\n`, 'latin1')];
  if (opts.text) parts.push(Buffer.from(`1 0 obj\n<<>>\nBT (${opts.text}) Tj ET\nendobj\n`, 'latin1'));
  if (opts.compressed) {
    const body = deflateSync(Buffer.from(`BT /F1 12 Tf (Passport No:) Tj (${opts.compressed}) Tj ET`, 'latin1'));
    parts.push(Buffer.from(`2 0 obj\n<< /Length ${body.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), body, Buffer.from('\nendstream\nendobj\n', 'latin1'));
  }
  parts.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

async function send(a: TestAgency, api: Client, url: string, bytes: Buffer, query: Record<string, string> = {}) {
  const qs = new URLSearchParams(query).toString();
  const res = await a.app.inject({
    method: 'POST',
    url: `/api${url}${qs ? `?${qs}` : ''}`,
    headers: { 'x-requested-with': 'VoyageApp', cookie: api.cookie, 'content-type': 'application/octet-stream' },
    payload: bytes,
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function download(a: TestAgency, api: Client, url: string) {
  const res = await a.app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie: api.cookie, 'x-requested-with': 'VoyageApp' } });
  return { status: res.statusCode, bytes: res.rawPayload, type: String(res.headers['content-type']), disposition: String(res.headers['content-disposition'] ?? ''), text: res.body };
}

/** The entries of a zip written without compression: name and bytes, read from the local headers. */
function unzip(zip: Buffer): { name: string; bytes: Buffer }[] {
  const out: { name: string; bytes: Buffer }[] = [];
  let at = 0;
  while (zip.readUInt32LE(at) === 0x04034b50) {
    expect(zip.readUInt16LE(at + 8)).toBe(0); // stored
    const size = zip.readUInt32LE(at + 18);
    const nameLength = zip.readUInt16LE(at + 26);
    const extraLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('latin1', at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength + extraLength;
    out.push({ name, bytes: zip.subarray(start, start + size) });
    at = start + size;
  }
  // The central directory lists the same entries and the end record counts them.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  expect(zip.readUInt16LE(end + 10)).toBe(out.length);
  return out;
}

const caseOf = async (a: TestAgency, travellerId: string, kind = 'umrah') =>
  a.tenant((db) => db.one('SELECT * FROM visa_case WHERE booking_traveller_id = $1 AND kind = $2', [travellerId, kind]));
const setStatus = (a: TestAgency, id: string, status: string) =>
  a.tenant((db) => db.exec(`UPDATE visa_case SET status = $2, visa_no = CASE WHEN $2 = 'approved' THEN 'V-' || left(id::text, 8) END, issued_on = CASE WHEN $2 = 'approved' THEN current_date END WHERE id = $1`, [id, status]));
const attachmentCount = (a: TestAgency, entityType: string) => a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM attachment WHERE entity_type = $1', [entityType]));

/** The group synced, with passports for the man and the woman, and the three Umrah cases. */
async function syncedGroup(a: TestAgency): Promise<UmrahGroup & { manCase: any; womanCase: any; boyCase: any }> {
  const g = await makeUmrahGroup(a);
  await validPassport(a, g.man.person.id, { number: 'AB1234567', surname_latin: 'BENNANI', given_names_latin: 'YOUSSEF AHMED' });
  await validPassport(a, g.woman.person.id, { number: 'CD7654321' });
  ok(await a.api.post(`/departures/${g.dep.departure.id}/documents/sync`));
  return { ...g, manCase: await caseOf(a, g.man.id), womanCase: await caseOf(a, g.woman.id), boyCase: await caseOf(a, g.boy.id) };
}

describe('meningitis vaccination for Saudi Arabia', () => {
  it('asks for the injection 10 days before arrival and a certificate still valid on arrival', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const departs = g.dep.departure.departs_on;
    const vaccination = async () => (await checksOf(a, g.man.id)).find((c) => c.requirement.code === 'vaccination').auto;
    const vaccinate = (over: Record<string, unknown>) =>
      a.tenant(async (db) => {
        await db.exec(`DELETE FROM person_document WHERE person_id = $1 AND kind = 'vaccination'`, [g.man.person.id]);
        return db.insert('person_document', { person_id: g.man.person.id, kind: 'vaccination', number: 'ACWY', ...over });
      });

    expect(await vaccination()).toMatchObject({ rule: 'meningitis', present: false, valid: false, reason: 'not_on_file', required_until: departs, vaccinate_by: dayFrom(departs, -10) });
    await vaccinate({ issued_on: null });
    expect(await vaccination()).toMatchObject({ present: true, valid: false, reason: 'no_vaccination_date' });
    await vaccinate({ issued_on: dayFrom(departs, -9) });
    expect(await vaccination()).toMatchObject({ valid: false, reason: 'vaccinated_too_late', issued_on: dayFrom(departs, -9) });
    await vaccinate({ issued_on: dayFrom(departs, -10) });
    expect(await vaccination()).toMatchObject({ valid: true, reason: null });

    // Four years ago: past the agency's three years (the older vaccine), within five (the conjugate one).
    const fourYears = `${Number(departs.slice(0, 4)) - 4}${departs.slice(4)}`;
    await vaccinate({ issued_on: fourYears });
    expect(await vaccination()).toMatchObject({ valid: false, reason: 'vaccination_expired' });
    ok(await a.api.patch('/agency', { settings: { meningitis_validity_years: 5 } }));
    expect(await vaccination()).toMatchObject({ valid: true, reason: null });
    // An end date written on the certificate wins over the agency's number of years.
    await vaccinate({ issued_on: fourYears, expires_on: dayFrom(departs, -1) });
    expect(await vaccination()).toMatchObject({ valid: false, reason: 'vaccination_expired', expires_on: dayFrom(departs, -1) });
    await vaccinate({ issued_on: fourYears, expires_on: departs });
    expect(await vaccination()).toMatchObject({ valid: true });

    // The passport is still read with the plain rule.
    expect((await checksOf(a, g.man.id)).find((c) => c.requirement.code === 'passport').auto).toMatchObject({ rule: null, vaccinate_by: null });

    // A vaccination of a trip elsewhere keeps the plain rule: valid until the return, no ten-day limit.
    await a.tenant((db) => db.exec(`UPDATE departure SET kind = 'organised_tour', destination_country = 'TR' WHERE id = $1`, [g.dep.departure.id]));
    await a.tenant(async (db) => {
      await db.exec(`UPDATE booking SET kind = 'organised_tour' WHERE id = $1`, [g.bk.booking.id]);
      await db.insert('document_requirement', { departure_id: g.dep.departure.id, code: 'vaccination', label: 'Carnet de vaccination', document_kind: 'vaccination' });
    });
    expect(await vaccination()).toMatchObject({ rule: null, vaccinate_by: null, valid: false, reason: 'expires_too_soon', required_until: g.dep.departure.returns_on });
    await vaccinate({ issued_on: dayFrom(departs, -2) });
    expect(await vaccination()).toMatchObject({ rule: null, valid: true, reason: null });
  });

  it('keeps the number of years between 1 and 10', async () => {
    const a = await makeAgency();
    for (const years of [0, 11, 2.5, '3']) expect((await a.api.patch('/agency', { settings: { meningitis_validity_years: years } })).status, String(years)).toBe(400);
    expect(ok(await a.api.patch('/agency', { settings: { meningitis_validity_years: 5 } })).settings.meningitis_validity_years).toBe(5);
  });
});

describe('e-visa file of a case', () => {
  it('is kept once the request is sent, replaced, downloaded and removed, with a line in the journal each time', async () => {
    const a = await makeAgency();
    const g = await syncedGroup(a);
    const id = g.manCase.id;
    const first = pdf({ text: 'AB1234567', tag: 'first' });

    expect(refusal(await send(a, a.api, `/visa-cases/${id}/evisa`, first))).toEqual([422, 'evisa_not_expected']);
    await setStatus(a, id, 'approved');
    expect(ok(await a.api.get(`/visa-cases/${id}`)).warnings.map((w: any) => w.code)).toContain('evisa_missing');
    expect(refusal(await send(a, a.api, `/visa-cases/${id}/evisa`, HTML, { file_name: 'visa.pdf' }))).toEqual([422, 'unsupported_file']);
    expect(refusal(await send(a, a.api, `/visa-cases/${id}/evisa`, Buffer.alloc(0)))).toEqual([422, 'empty_file']);
    expect(await attachmentCount(a, 'visa_case')).toBe(0);

    const kept = ok(await send(a, a.api, `/visa-cases/${id}/evisa`, first, { file_name: 'C:\\scans\\visa Youssef' }));
    expect(kept.evisa).toMatchObject({ file_name: 'visa Youssef.pdf', mime_type: 'application/pdf', size_bytes: first.length });
    expect(kept.warnings.map((w: any) => w.code)).not.toContain('evisa_missing');
    const got = await download(a, a.api, `/visa-cases/${id}/evisa`);
    expect([got.status, got.type]).toEqual([200, 'application/pdf']);
    expect(got.bytes.equals(first)).toBe(true);
    expect(got.disposition).toContain('attachment');

    const second = pdf({ text: 'AB1234567', tag: 'second' });
    const replaced = ok(await send(a, a.api, `/visa-cases/${id}/evisa`, second));
    expect(replaced.evisa.attachment_id).not.toBe(kept.evisa.attachment_id);
    expect(replaced.evisa.file_name).toBe('evisa.pdf');
    expect(await attachmentCount(a, 'visa_case')).toBe(1);
    expect((await download(a, a.api, `/visa-cases/${id}/evisa`)).bytes.equals(second)).toBe(true);
    const lines = await journal(a, 'visa_case.evisa_attached', id);
    expect(lines).toHaveLength(2);
    expect(lines[1].detail).toMatchObject({ file_name: 'evisa.pdf', matched_by: null, replaced: { file_name: 'visa Youssef.pdf' } });

    const removed = ok(await a.api.del(`/visa-cases/${id}/evisa`));
    expect(removed.evisa).toBeNull();
    expect(removed.warnings.map((w: any) => w.code)).toContain('evisa_missing');
    expect(await attachmentCount(a, 'visa_case')).toBe(0);
    expect((await journal(a, 'visa_case.evisa_removed', id))[0].detail).toMatchObject({ file_name: 'evisa.pdf' });
    expect(refusal(await a.api.del(`/visa-cases/${id}/evisa`))).toEqual([404, 'not_found']);
    expect((await download(a, a.api, `/visa-cases/${id}/evisa`)).status).toBe(404);

    // A cancelled case, or a traveller who no longer travels, keeps no new file.
    await setStatus(a, id, 'cancelled');
    expect(refusal(await send(a, a.api, `/visa-cases/${id}/evisa`, first))).toEqual([422, 'case_closed']);
    await setStatus(a, g.womanCase.id, 'submitted');
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [g.woman.id]));
    expect(refusal(await send(a, a.api, `/visa-cases/${g.womanCase.id}/evisa`, first))).toEqual([422, 'not_travelling']);
  });

  it('is for the visa desk, inside one agency', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await syncedGroup(a);
    const id = g.manCase.id;
    await setStatus(a, id, 'approved');
    ok(await send(a, a.api, `/visa-cases/${id}/evisa`, pdf({ text: 'x' })));
    const { api: reader } = await a.userWithRole('sales_agent');
    const { api: cashier } = await a.userWithRole('cashier');
    expect((await download(a, reader, `/visa-cases/${id}/evisa`)).status).toBe(200);
    expect((await send(a, reader, `/visa-cases/${id}/evisa`, pdf({ text: 'y' }))).status).toBe(403);
    expect((await reader.del(`/visa-cases/${id}/evisa`)).status).toBe(403);
    expect((await download(a, cashier, `/visa-cases/${id}/evisa`)).status).toBe(403);
    expect((await download(a, b.api, `/visa-cases/${id}/evisa`)).status).toBe(404);
    expect((await send(a, b.api, `/visa-cases/${id}/evisa`, pdf({ text: 'y' }))).status).toBe(404);
    expect((await b.api.del(`/visa-cases/${id}/evisa`)).status).toBe(404);
    expect((await download(a, b.api, `/departures/${g.dep.departure.id}/visas/evisas.zip`)).status).toBe(404);
    expect((await send(a, b.api, `/departures/${g.dep.departure.id}/visas/evisa-match`, pdf({ text: 'AB1234567' }))).status).toBe(404);
    // The files module does not serve these files: only the visa module, with its own rights.
    const attachmentId = (await caseOf(a, g.man.id)).evisa_attachment_id;
    expect((await a.api.get(`/attachments/${attachmentId}/download`)).status).toBe(404);
  });
});

describe('e-visas dropped in bulk on a departure', () => {
  it('places each file by the passport number in its name or its text, and hands back what it cannot place', async () => {
    const a = await makeAgency();
    const g = await syncedGroup(a);
    const depId = g.dep.departure.id;
    const drop = (bytes: Buffer, file_name?: string) => send(a, a.api, `/departures/${depId}/visas/evisa-match`, bytes, file_name ? { file_name } : {});
    for (const c of [g.manCase, g.womanCase]) await setStatus(a, c.id, 'approved');

    expect(refusal(await download(a, a.api, `/departures/${depId}/visas/evisas.zip`).then((r) => ({ status: r.status, body: JSON.parse(r.text) })))).toEqual([422, 'no_evisa']);

    // By the name of the file, written any way.
    const manFile = pdf({ tag: 'man' });
    const byName = ok(await drop(manFile, 'EVISA_ab-123-4567.pdf'));
    expect(byName).toMatchObject({ status: 'attached', matched_by: 'file_name', case: { id: g.manCase.id, evisa: { file_name: 'EVISA_ab-123-4567.pdf' } } });
    expect((await journal(a, 'visa_case.evisa_attached', g.manCase.id))[0].detail.matched_by).toBe('file_name');

    // By the text inside the PDF, even compressed and written in pieces.
    const womanFile = pdf({ compressed: 'CD 765) Tj (4321', tag: 'woman' });
    const byText = ok(await drop(womanFile, 'scan0001.pdf'));
    expect(byText).toMatchObject({ status: 'attached', matched_by: 'content', case: { id: g.womanCase.id } });

    // The same file twice changes nothing; another file over a kept one waits for a person.
    expect(ok(await drop(womanFile, 'scan0001.pdf'))).toMatchObject({ status: 'already_attached', case: { id: g.womanCase.id } });
    expect(ok(await drop(pdf({ text: 'CD7654321', tag: 'other' })))).toMatchObject({ status: 'already_has_evisa', matched_by: 'content' });
    expect(ok(await drop(JPEG, 'AB1234567.jpg'))).toMatchObject({ status: 'already_has_evisa', matched_by: 'file_name' });
    expect(await attachmentCount(a, 'visa_case')).toBe(2);

    // Nobody named, both named, a picture with a name that says nothing: handed back.
    expect(ok(await drop(pdf({ text: 'ZZ0000000' }), 'visa.pdf'))).toEqual({ status: 'unmatched', matched_by: null, case: null, candidates: [] });
    const both = ok(await drop(pdf({ text: 'AB1234567 CD7654321' }), 'group.pdf'));
    expect(both.status).toBe('ambiguous');
    expect(both.candidates.map((c: any) => c.visa_case_id).sort()).toEqual([g.manCase.id, g.womanCase.id].sort());
    expect(ok(await drop(JPEG, 'IMG_2231.jpg')).status).toBe('unmatched');
    expect(refusal(await drop(HTML, 'AB1234567.pdf'))).toEqual([422, 'unsupported_file']);

    // A case whose request is not sent yet does not take the file.
    await validPassport(a, g.boy.person.id, { number: 'EF1122334' });
    expect(ok(await drop(pdf({ text: 'EF1122334' })))).toMatchObject({ status: 'not_expected', reason: 'evisa_not_expected', case: { id: g.boyCase.id } });
    expect(await attachmentCount(a, 'visa_case')).toBe(2);

    // One zip with every file, named in the order of the list.
    const zip = await download(a, a.api, `/departures/${depId}/visas/evisas.zip`);
    expect([zip.status, zip.type]).toEqual([200, 'application/zip']);
    expect(zip.disposition).toContain(`e-visas-${g.dep.departure.code}.zip`);
    const entries = unzip(zip.bytes);
    expect(entries.map((e) => e.name)).toEqual([`001-${g.woman.person.last_name}-Khadija-CD7654321.pdf`, `002-${g.man.person.last_name}-Youssef-AB1234567.pdf`].map((n) => n.replace(/[^A-Za-z0-9.]+/g, '-')));
    expect(entries[0]!.bytes.equals(womanFile)).toBe(true);
    expect(entries[1]!.bytes.equals(manFile)).toBe(true);

    // A reader may download, not drop.
    const { api: reader } = await a.userWithRole('sales_agent');
    expect((await download(a, reader, `/departures/${depId}/visas/evisas.zip`)).status).toBe(200);
    expect((await send(a, reader, `/departures/${depId}/visas/evisa-match`, manFile)).status).toBe(403);
  });
});

describe('travel insurance of a traveller', () => {
  it('records the policy, says what does not fit the trip, and keeps its certificate', async () => {
    const a = await makeAgency();
    const g = await syncedGroup(a);
    const { departs_on: departs, returns_on: returns } = g.dep.departure;
    const url = `/travellers/${g.woman.id}/insurance`;
    const policy = { insurer: 'Assurances Atlas Test', policy_no: 'POL-0001', starts_on: departs, ends_on: returns };

    expect(ok(await a.api.get(url))).toMatchObject({ traveller_id: g.woman.id, insurance: null, warnings: [], schengen: false });
    expect(refusal(await send(a, a.api, `${url}/certificate`, pdf({ text: 'x' })))).toEqual([422, 'insurance_missing']);
    expect(refusal(await a.api.put(url, { ...policy, ends_on: dayFrom(departs, -1) }))).toEqual([422, 'dates_reversed']);
    expect(refusal(await a.api.put(url, { ...policy, cover_minor: 3_000_000 }))).toEqual([422, 'cover_incomplete']);
    expect(refusal(await a.api.put(url, { ...policy, insurer: '' }))).toEqual([400, 'validation']);

    const late = ok(await a.api.put(url, { ...policy, starts_on: dayFrom(departs, 1), ends_on: dayFrom(returns, -1) }));
    expect(late.insurance).toMatchObject({ insurer: 'Assurances Atlas Test', policy_no: 'POL-0001', cover_minor: null, certificate: null });
    expect(late.warnings).toEqual(['starts_after_departure', 'ends_before_return', 'no_certificate']);
    expect((await journal(a, 'travel_insurance.saved', late.insurance.id))[0].detail).toMatchObject({ created: true, insurer: 'Assurances Atlas Test' });

    const fixed = ok(await a.api.put(url, { ...policy, cover_minor: 5_000_000, cover_currency: 'EUR', notes: 'Assistance 24h/24' }));
    expect(fixed.warnings).toEqual(['no_certificate']);
    expect((await journal(a, 'travel_insurance.saved', fixed.insurance.id))[1].detail).toMatchObject({ created: false, changed: { starts_on: { from: dayFrom(departs, 1), to: departs } } });
    ok(await a.api.put(url, { ...policy, cover_minor: 5_000_000, cover_currency: 'EUR', notes: 'Assistance 24h/24' }));
    expect(await journal(a, 'travel_insurance.saved', fixed.insurance.id)).toHaveLength(2);

    // A Schengen visa asks 30 000 EUR at least.
    await a.tenant((db) => db.insert('visa_case', { booking_traveller_id: g.woman.id, kind: 'schengen', destination_country: 'FR', status: 'documents_pending' }));
    expect(ok(await a.api.put(url, { ...policy, cover_minor: 2_000_000, cover_currency: 'EUR' })).warnings).toEqual(['below_schengen_minimum', 'no_certificate']);
    expect(ok(await a.api.put(url, policy)).warnings).toEqual(['schengen_cover_unknown', 'no_certificate']);
    ok(await a.api.put(url, { ...policy, cover_minor: 3_000_000, cover_currency: 'EUR' }));

    const scan = pdf({ text: 'Attestation POL-0001' });
    const withCert = ok(await send(a, a.api, `${url}/certificate`, scan, { file_name: 'attestation.pdf' }));
    expect(withCert.warnings).toEqual([]);
    expect(withCert.insurance.certificate).toMatchObject({ file_name: 'attestation.pdf', size_bytes: scan.length });
    expect((await download(a, a.api, `${url}/certificate`)).bytes.equals(scan)).toBe(true);
    ok(await send(a, a.api, `${url}/certificate`, JPEG));
    expect(await attachmentCount(a, 'travel_insurance')).toBe(1);
    expect((await journal(a, 'travel_insurance.certificate_attached', withCert.insurance.id))[1].detail.replaced).toMatchObject({ file_name: 'attestation.pdf' });

    // The departure's list.
    const board = ok(await a.api.get(`/departures/${g.dep.departure.id}/insurances`));
    expect(board.totals).toEqual({ travellers: 3, insured: 1, without: 2, with_warnings: 0 });
    expect(board.items.find((i: any) => i.traveller_id === g.woman.id)).toMatchObject({ schengen: true, insurance: { policy_no: 'POL-0001' } });

    // Removing the certificate, then the insurance.
    expect(ok(await a.api.del(`${url}/certificate`)).warnings).toEqual(['no_certificate']);
    expect(await attachmentCount(a, 'travel_insurance')).toBe(0);
    expect(await journal(a, 'travel_insurance.certificate_removed', withCert.insurance.id)).toHaveLength(1);
    ok(await send(a, a.api, `${url}/certificate`, scan));
    expect(ok(await a.api.del(url)).insurance).toBeNull();
    expect(await attachmentCount(a, 'travel_insurance')).toBe(0);
    expect((await journal(a, 'travel_insurance.removed', withCert.insurance.id))[0].detail).toMatchObject({ policy_no: 'POL-0001' });
    expect(refusal(await a.api.del(url))).toEqual([404, 'not_found']);

    // Someone who no longer travels gets no new insurance.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [g.boy.id]));
    expect(refusal(await a.api.put(`/travellers/${g.boy.id}/insurance`, policy))).toEqual([422, 'not_travelling']);
  });

  it('is for the visa desk, inside one agency and its branches', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await syncedGroup(a);
    const url = `/travellers/${g.man.id}/insurance`;
    const policy = { insurer: 'Assureur', policy_no: 'P-1', starts_on: g.dep.departure.departs_on, ends_on: g.dep.departure.returns_on };
    ok(await a.api.put(url, policy));
    const { api: reader } = await a.userWithRole('sales_agent');
    const { api: cashier } = await a.userWithRole('cashier');
    expect((await reader.get(url)).status).toBe(200);
    expect((await reader.put(url, policy)).status).toBe(403);
    expect((await reader.del(url)).status).toBe(403);
    expect((await cashier.get(url)).status).toBe(403);
    expect((await b.api.get(url)).status).toBe(404);
    expect((await b.api.put(url, policy)).status).toBe(404);
    expect((await b.api.get(`/departures/${g.dep.departure.id}/insurances`)).status).toBe(404);
    const elsewhere = await a.tenant((db) => db.insert('branch', { name: 'Agence Fès', code: 'FES' }));
    const { api: visaDesk } = await a.userWithRole('operations', { branchId: elsewhere.id });
    expect((await visaDesk.get(url)).status).toBe(404);
  });
});

describe('appointments at a visa centre', () => {
  it('books one at a time, keeps the history, and records what happened only once the day has come', async () => {
    const a = await makeAgency();
    const g = await syncedGroup(a);
    const today = await localDate(a);
    const id = g.womanCase.id;
    const book = (body: Record<string, unknown>) => a.api.post(`/visa-cases/${id}/appointments`, body);
    const next = { centre: 'TLScontact', city: 'Casablanca', on_date: dayFrom(today, 7), at_time: '09:30', documents: ['Passeport', 'Photos', 'Relevés bancaires'] };

    expect(refusal(await book({ ...next, at_time: '9:30' }))).toEqual([400, 'validation']);
    expect(refusal(await book({ ...next, at_time: '24:00' }))).toEqual([400, 'validation']);
    const first = ok(await book(next));
    expect(first).toMatchObject({ centre: 'TLScontact', city: 'Casablanca', at_time: '09:30', outcome: 'booked', documents: next.documents });
    expect(refusal(await book(next))).toEqual([422, 'appointment_already_booked']);
    expect((await journal(a, 'visa_appointment.created', first.id))[0].detail).toMatchObject({ visa_case_id: id, at_time: '09:30' });

    // Moved by the centre: the day and the papers change, and the journal keeps both.
    const moved = ok(await a.api.patch(`/visa-appointments/${first.id}`, { on_date: dayFrom(today, 9), at_time: '14:15', documents: ['Passeport'] }));
    expect(moved).toMatchObject({ on_date: dayFrom(today, 9), at_time: '14:15', documents: ['Passeport'] });
    expect((await journal(a, 'visa_appointment.updated', first.id))[0].detail.changed).toMatchObject({ on_date: { from: dayFrom(today, 7), to: dayFrom(today, 9) }, at_time: { from: '09:30', to: '14:15' } });
    ok(await a.api.patch(`/visa-appointments/${first.id}`, { at_time: '14:15', documents: ['Passeport'] }));
    expect(await journal(a, 'visa_appointment.updated', first.id)).toHaveLength(1);

    // Not attended before the day; cancelled at any time.
    expect(refusal(await a.api.post(`/visa-appointments/${first.id}/outcome`, { to: 'attended' }))).toEqual([422, 'appointment_in_future']);
    expect(refusal(await a.api.post(`/visa-appointments/${first.id}/outcome`, { to: 'booked' }))).toEqual([400, 'validation']);
    expect(ok(await a.api.post(`/visa-appointments/${first.id}/outcome`, { to: 'cancelled', note: 'Créneau avancé' }))).toMatchObject({ outcome: 'cancelled', outcome_note: 'Créneau avancé' });
    expect(refusal(await a.api.post(`/visa-appointments/${first.id}/outcome`, { to: 'cancelled' }))).toEqual([422, 'appointment_closed']);
    expect(refusal(await a.api.patch(`/visa-appointments/${first.id}`, { on_date: dayFrom(today, 10) }))).toEqual([422, 'appointment_closed']);
    expect(ok(await a.api.patch(`/visa-appointments/${first.id}`, { notes: 'Le centre a rappelé' })).notes).toBe('Le centre a rappelé');

    // Today's: attended.
    const second = ok(await book({ centre: 'TLScontact', on_date: today, at_time: '08:00' }));
    expect(second).toMatchObject({ city: null, documents: [] });
    expect(ok(await a.api.post(`/visa-appointments/${second.id}/outcome`, { to: 'attended' }))).toMatchObject({ outcome: 'attended', outcome_by: a.ownerId });
    expect((await journal(a, 'visa_appointment.outcome', second.id))[0].detail).toMatchObject({ from: 'booked', to: 'attended' });
    expect(ok(await a.api.get(`/visa-cases/${id}/appointments`)).items.map((i: any) => [i.id, i.outcome])).toEqual([[first.id, 'cancelled'], [second.id, 'attended']]);

    // A cancelled case books nothing.
    await setStatus(a, id, 'cancelled');
    expect(refusal(await book(next))).toEqual([422, 'case_closed']);
  });

  it('is for the visa desk, inside one agency', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await syncedGroup(a);
    const today = await localDate(a);
    const appointment = ok(await a.api.post(`/visa-cases/${g.manCase.id}/appointments`, { centre: 'VFS Global', on_date: today, at_time: '10:00' }));
    const { api: reader } = await a.userWithRole('sales_agent');
    expect((await reader.get(`/visa-cases/${g.manCase.id}/appointments`)).status).toBe(200);
    expect((await reader.post(`/visa-cases/${g.manCase.id}/appointments`, { centre: 'x', on_date: today, at_time: '10:00' })).status).toBe(403);
    expect((await reader.post(`/visa-appointments/${appointment.id}/outcome`, { to: 'attended' })).status).toBe(403);
    expect((await b.api.get(`/visa-cases/${g.manCase.id}/appointments`)).status).toBe(404);
    expect((await b.api.patch(`/visa-appointments/${appointment.id}`, { notes: 'x' })).status).toBe(404);
    expect((await b.api.post(`/visa-appointments/${appointment.id}/outcome`, { to: 'attended' })).status).toBe(404);
  });
});

describe('Nusuk-ready file of an Umrah departure', () => {
  it('lists every traveller who travels, group by group, with passport names and what is still missing', async () => {
    const a = await makeAgency();
    const g = await syncedGroup(a);
    const depId = g.dep.departure.id;
    await a.tenant(async (db) => {
      const group = await db.insert('departure_group', { departure_id: depId, name: 'Groupe A', sort_order: 1 });
      await db.exec('UPDATE booking_traveller SET departure_group_id = $2 WHERE id = ANY($1::uuid[])', [[g.man.id, g.woman.id], group.id]);
      await db.exec('UPDATE booking_traveller SET mahram_person_id = $2 WHERE id = $1', [g.woman.id, g.man.person.id]);
      await db.exec(`UPDATE person SET birth_place = 'Fès' WHERE id = $1`, [g.man.person.id]);
      await db.insert('person_document', { person_id: g.man.person.id, kind: 'vaccination', number: 'ACWY', issued_on: dayFrom(g.dep.departure.departs_on, -30) });
    });

    const file = ok(await a.api.get(`/departures/${depId}/visas/nusuk`));
    expect(file.totals).toEqual({ travellers: 3, complete: 1, incomplete: 2 });
    expect(file.items.map((l: any) => [l.n, l.group, l.surname, l.given_names])).toEqual([
      [1, 'Groupe A', 'BENNANI', 'YOUSSEF AHMED'],
      [2, 'Groupe A', g.woman.person.last_name.toUpperCase(), 'KHADIJA'],
      [3, null, g.boy.person.last_name.toUpperCase(), 'ADAM'],
    ]);
    expect(file.items[0]).toMatchObject({ names_from_passport: true, passport_no: 'AB1234567', passport_country: 'MAR', birth_place: 'Fès', last_name_ar: 'بناني', missing: [], visa_status: 'not_started' });
    expect(file.items[1]).toMatchObject({ names_from_passport: false, mahram: `Youssef ${g.man.person.last_name}`, missing: ['meningitis_on'] });
    expect(file.items[2].missing).toEqual(['passport_no', 'passport_expires_on', 'meningitis_on']);

    const csv = await download(a, a.api, `/departures/${depId}/visas/nusuk?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.type).toContain('text/csv');
    expect(csv.disposition).toContain(`nusuk-${g.dep.departure.code}.csv`);
    const rows = csv.text.split('\r\n');
    expect(rows[0]!.startsWith(`${BOM}N°;Groupe;Nom (passeport)`)).toBe(true);
    expect(rows[1]!.split(';').slice(0, 4)).toEqual(['1', 'Groupe A', 'BENNANI', 'YOUSSEF AHMED']);
    expect(rows).toHaveLength(5);

    // A traveller who no longer travels is not in the file.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [g.boy.id]));
    expect(ok(await a.api.get(`/departures/${depId}/visas/nusuk`)).totals.travellers).toBe(2);

    // Not a trip to Saudi Arabia: no Nusuk file.
    await a.tenant((db) => db.exec(`UPDATE departure SET kind = 'organised_tour', destination_country = 'TR' WHERE id = $1`, [depId]));
    expect(refusal(await a.api.get(`/departures/${depId}/visas/nusuk`))).toEqual([422, 'nusuk_not_saudi']);

    const b = await makeAgency();
    const { api: cashier } = await a.userWithRole('cashier');
    expect((await b.api.get(`/departures/${depId}/visas/nusuk`)).status).toBe(404);
    expect((await cashier.get(`/departures/${depId}/visas/nusuk`)).status).toBe(403);
  });
});
