// Visa module, first half: the lists of documents asked for (defaults and a departure's own list), and the sync that
// gives every traveller who really travels the checks and the visa cases the trip needs.
import { describe, expect, it } from 'vitest';
import { systemCtx } from '../src/core/http';
import { onBookingChanged } from '../src/modules/visa/sync';
import { bornYearsAgo, createQuote, userWithPermissions } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, makeBooking, makeDeparture, makePerson } from './helpers';
import { casesOf, codesOf, journal, makeFreeBooking, makeUmrahGroup, ok, openWorkItems } from './visa.fixtures';

describe('document requirements', () => {
  it('lists the defaults an agency starts with and lets them be added to, changed and removed', async () => {
    const a = await makeAgency();
    const all = ok(await a.api.get('/document-requirements'));
    expect(all.total).toBe(8);
    expect(all.items.every((r: any) => r.departure_id === null)).toBe(true);
    const umrah = ok(await a.api.get('/document-requirements?booking_kind=umrah'));
    expect(umrah.items.map((r: any) => r.code)).toEqual(['passport', 'photo', 'cin', 'vaccination', 'family_book', 'parental_authorisation']);
    expect(ok(await a.api.get('/document-requirements?q=vaccin')).items.map((r: any) => r.code)).toEqual(['vaccination']);

    // A default belongs to a kind of booking.
    expect(refusal(await a.api.post('/document-requirements', { code: 'x', label: 'Sans type' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/document-requirements', { booking_kind: 'umrah', code: 'bad code', label: 'x' }))).toEqual([400, 'validation']);
    // Validity is read from a document: no document kind, no months.
    expect(refusal(await a.api.post('/document-requirements', { booking_kind: 'umrah', code: 'x', label: 'x', min_validity_months: 3 }))).toEqual([400, 'validation']);

    const created = ok(await a.api.post('/document-requirements', { booking_kind: 'umrah', code: 'Marriage_Certificate', label: 'Acte de mariage', label_ar: '', document_kind: 'marriage_certificate', applies_to: 'woman', is_mandatory: false }));
    expect(created).toMatchObject({ code: 'marriage_certificate', booking_kind: 'umrah', departure_id: null, applies_to: 'woman', is_mandatory: false, label_ar: null, sort_order: 6, min_validity_months: null });
    expect(refusal(await a.api.post('/document-requirements', { booking_kind: 'umrah', code: 'passport', label: 'Encore' }))).toEqual([409, 'duplicate']);
    // The same code in another kind's list is another line.
    expect((await a.api.post('/document-requirements', { booking_kind: 'alacarte', code: 'passport', label: 'Passeport', document_kind: 'passport' })).status).toBe(200);

    const patched = ok(await a.api.patch(`/document-requirements/${created.id}`, { label: 'Acte de mariage (copie)', is_mandatory: true, sort_order: 2 }));
    expect(patched).toMatchObject({ label: 'Acte de mariage (copie)', is_mandatory: true, sort_order: 2 });
    expect(refusal(await a.api.patch(`/document-requirements/${created.id}`, { code: 'photo' }))).toEqual([409, 'duplicate']);
    expect(refusal(await a.api.patch(`/document-requirements/${created.id}`, { booking_kind: 'alacarte' }))).toEqual([400, 'validation']);
    // Sending what is stored writes nothing.
    ok(await a.api.patch(`/document-requirements/${created.id}`, { is_mandatory: true }));
    expect((await journal(a, 'document_requirement.updated', created.id)).map((j) => j.detail.changed)).toEqual([['label', 'is_mandatory', 'sort_order']]);
    expect(await journal(a, 'document_requirement.created', created.id)).toHaveLength(1);

    expect(ok(await a.api.del(`/document-requirements/${created.id}`))).toEqual({ ok: true });
    expect(await journal(a, 'document_requirement.deleted', created.id)).toHaveLength(1);
    expect(ok(await a.api.get('/document-requirements?booking_kind=umrah')).total).toBe(6);
  });

  it("gives a departure its own list, which replaces the defaults and keeps what was already recorded", async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const depId = g.dep.departure.id;
    const before = ok(await a.api.get(`/document-requirements?departure_id=${depId}`));
    expect(before).toMatchObject({ source: 'defaults', total: 6 });

    ok(await a.api.post(`/departures/${depId}/documents/sync`));
    // The man's passport was verified against the default list.
    await a.tenant((db) =>
      db.exec(
        `UPDATE document_check dc SET status = 'verified', checked_at = now() FROM document_requirement r
         WHERE r.id = dc.requirement_id AND r.code = 'passport' AND dc.booking_traveller_id = $1`,
        [g.man.id],
      ),
    );

    const copied = ok(await a.api.post(`/departures/${depId}/document-requirements/copy-defaults`));
    expect(copied).toMatchObject({ source: 'departure', copied: 6, total: 6 });
    expect(copied.items.every((r: any) => r.departure_id === depId && r.booking_kind === 'umrah')).toBe(true);
    expect(await journal(a, 'departure.document_requirements_copied', depId)).toHaveLength(1);
    // Safe to repeat.
    expect(ok(await a.api.post(`/departures/${depId}/document-requirements/copy-defaults`))).toMatchObject({ copied: 0, total: 6 });

    const manChecks = await a.tenant((db) =>
      db.query(
        `SELECT r.code, r.departure_id, dc.status FROM document_check dc JOIN document_requirement r ON r.id = dc.requirement_id
         WHERE dc.booking_traveller_id = $1 ORDER BY r.sort_order`,
        [g.man.id],
      ),
    );
    expect(manChecks.map((c) => [c.code, c.status])).toEqual([['passport', 'verified'], ['photo', 'missing'], ['cin', 'missing'], ['vaccination', 'missing']]);
    expect(manChecks.every((c) => c.departure_id === depId)).toBe(true);

    // The departure's list now lives its own life.
    const own = ok(await a.api.post('/document-requirements', { departure_id: depId, code: 'bracelet', label: 'Bracelet du groupe', is_mandatory: false }));
    expect(own).toMatchObject({ departure_id: depId, booking_kind: 'umrah', sort_order: 6 });
    expect(await codesOf(a, g.man.id)).toEqual(['bracelet', 'cin', 'passport', 'photo', 'vaccination']);
    expect(refusal(await a.api.post('/document-requirements', { departure_id: depId, booking_kind: 'organised_tour', code: 'y', label: 'y' }))).toEqual([400, 'validation']);
    const cin = copied.items.find((r: any) => r.code === 'cin');
    ok(await a.api.del(`/document-requirements/${cin.id}`));
    expect(await codesOf(a, g.man.id)).toEqual(['bracelet', 'passport', 'photo', 'vaccination']);
    expect(ok(await a.api.get(`/document-requirements?departure_id=${depId}`))).toMatchObject({ source: 'departure', total: 6 });
    // The agency's defaults did not move.
    expect(ok(await a.api.get('/document-requirements?booking_kind=umrah')).total).toBe(6);

    // What a person recorded is not thrown away with the line.
    const passport = copied.items.find((r: any) => r.code === 'passport');
    expect(refusal(await a.api.del(`/document-requirements/${passport.id}`))).toEqual([422, 'requirement_in_use']);

    // A finished departure's list is history.
    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'completed' WHERE id = $1`, [depId]));
    expect(refusal(await a.api.patch(`/document-requirements/${own.id}`, { label: 'Autre' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${depId}/document-requirements/copy-defaults`))).toEqual([422, 'departure_locked']);
  });

  it('is closed to people without the right, and to other agencies', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const dep = await makeDeparture(a);
    const reader = await a.userWithRole('sales_agent'); // visa.read only
    const cashier = await a.userWithRole('cashier'); // neither
    expect((await reader.api.get('/document-requirements')).status).toBe(200);
    expect((await cashier.api.get('/document-requirements')).status).toBe(403);
    expect((await reader.api.post('/document-requirements', { booking_kind: 'umrah', code: 'z', label: 'z' })).status).toBe(403);
    expect((await reader.api.post(`/departures/${dep.departure.id}/document-requirements/copy-defaults`)).status).toBe(403);
    expect((await reader.api.post(`/departures/${dep.departure.id}/documents/sync`)).status).toBe(403);

    const mine = ok(await a.api.get('/document-requirements?booking_kind=umrah')).items[0];
    expect((await b.api.patch(`/document-requirements/${mine.id}`, { label: 'Volé' })).status).toBe(404);
    expect((await b.api.del(`/document-requirements/${mine.id}`)).status).toBe(404);
    expect((await b.api.get(`/document-requirements?departure_id=${dep.departure.id}`)).status).toBe(404);
    expect((await b.api.post(`/departures/${dep.departure.id}/document-requirements/copy-defaults`)).status).toBe(404);
    expect((await b.api.post('/document-requirements', { departure_id: dep.departure.id, code: 'z', label: 'z' })).status).toBe(404);
    expect(ok(await b.api.get('/document-requirements')).items.some((r: any) => r.id === mine.id)).toBe(false);
  });
});

describe('sync of checks and visa cases', () => {
  it('creates the right checks for a man, a woman and a minor, one Umrah visa case each, and is repeatable', async () => {
    const a = await makeAgency();
    ok(await a.api.post('/document-requirements', { booking_kind: 'umrah', code: 'mahram_proof', label: 'Justificatif du mahram', applies_to: 'woman', is_mandatory: false }));
    ok(await a.api.post('/document-requirements', { booking_kind: 'umrah', code: 'work_certificate', label: 'Attestation de travail', applies_to: 'man', is_mandatory: false }));
    const g = await makeUmrahGroup(a);
    // A girl of seven is a minor, not a "woman"; an option does not travel yet.
    const girl = await makePerson(a, { first_name: 'Lina', sex: 'F', birth_date: bornYearsAgo(7) });
    const second = await makeBooking(a, g.dep, [{ person_id: girl.id, pax_type: 'child_with_bed' }]);
    const option = await makeBooking(a, g.dep, [{ sex: 'M' }], { status: 'option' });

    const first = ok(await a.api.post(`/departures/${g.dep.departure.id}/documents/sync`));
    expect(first).toEqual({ travellers: 4, checks_created: 5 + 5 + 5 + 5, checks_removed: 0, visa_cases_created: 4, visa_cases_reopened: 0, visa_cases_cancelled: 0, visa_cases_to_cancel: 0 });
    expect(await codesOf(a, g.man.id)).toEqual(['cin', 'passport', 'photo', 'vaccination', 'work_certificate']);
    expect(await codesOf(a, g.woman.id)).toEqual(['cin', 'mahram_proof', 'passport', 'photo', 'vaccination']);
    expect(await codesOf(a, g.boy.id)).toEqual(['family_book', 'parental_authorisation', 'passport', 'photo', 'vaccination']);
    expect(await codesOf(a, second.travellers[0].id)).toEqual(['family_book', 'parental_authorisation', 'passport', 'photo', 'vaccination']);
    expect(await codesOf(a, option.travellers[0].id)).toEqual([]);

    for (const t of [g.man, g.woman, g.boy]) {
      expect(await casesOf(a, t.id)).toMatchObject([{ kind: 'umrah', destination_country: 'SA', status: 'not_started', supplier_id: g.company.id, departure_id: g.dep.departure.id }]);
    }
    expect(await casesOf(a, option.travellers[0].id)).toEqual([]);
    expect(await journal(a, 'visa.documents_synced', g.dep.departure.id)).toHaveLength(1);

    const again = ok(await a.api.post(`/departures/${g.dep.departure.id}/documents/sync`));
    expect(again).toEqual({ travellers: 4, checks_created: 0, checks_removed: 0, visa_cases_created: 0, visa_cases_reopened: 0, visa_cases_cancelled: 0, visa_cases_to_cancel: 0 });
    // Nothing changed, nothing journalled.
    expect(await journal(a, 'visa.documents_synced', g.dep.departure.id)).toHaveLength(1);

    // One file at a time gives the same result.
    expect(ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`))).toMatchObject({ travellers: 3, checks_created: 0, visa_cases_created: 0 });
  });

  it('closes the case of a traveller who left, asks for a granted visa to be cancelled, and reopens when they come back', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`));
    const [womanCase] = await casesOf(a, g.woman.id);
    const [boyCase] = await casesOf(a, g.boy.id);
    // The boy's visa was already granted; a document of the woman was received.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE visa_case SET status = 'approved', visa_no = 'V-778', issued_on = current_date WHERE id = $1`, [boyCase.id]);
      await db.exec(
        `UPDATE document_check dc SET status = 'received', checked_at = now() FROM document_requirement r
         WHERE r.id = dc.requirement_id AND r.code = 'photo' AND dc.booking_traveller_id = $1`,
        [g.woman.id],
      );
      await db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = ANY($1::uuid[])`, [[g.woman.id, g.boy.id]]);
    });

    const left = ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`));
    expect(left).toMatchObject({ travellers: 1, checks_removed: 3 + 5, visa_cases_cancelled: 1, visa_cases_to_cancel: 1 });
    // Untouched checks go; the one somebody acted on stays as history.
    expect(await codesOf(a, g.woman.id)).toEqual(['photo']);
    expect(await codesOf(a, g.boy.id)).toEqual([]);
    expect((await casesOf(a, g.woman.id))[0]).toMatchObject({ status: 'cancelled', cancel_source: 'sync', cancelled_by: a.ownerId });
    expect((await casesOf(a, g.woman.id))[0].cancelled_at).not.toBeNull();
    expect((await casesOf(a, g.boy.id))[0]).toMatchObject({ status: 'approved', cancel_source: null });
    const todo = await openWorkItems(a, 'visa_to_cancel', boyCase.id);
    expect(todo).toMatchObject([{ entity_type: 'visa_case', priority: 'high', branch_id: a.branchId }]);
    expect(await journal(a, 'visa_case.status_changed', womanCase.id)).toMatchObject([{ detail: { from: 'not_started', to: 'cancelled', cancel_source: 'sync' } }]);

    // Repeating raises nothing twice.
    expect(ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`))).toMatchObject({ visa_cases_cancelled: 0, visa_cases_to_cancel: 1, checks_removed: 0 });
    expect(await openWorkItems(a, 'visa_to_cancel', boyCase.id)).toHaveLength(1);

    // Both travel again.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'active', cancelled_at = NULL WHERE id = ANY($1::uuid[])`, [[g.woman.id, g.boy.id]]));
    const back = ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`));
    expect(back).toMatchObject({ travellers: 3, checks_created: 3 + 5, visa_cases_reopened: 1, visa_cases_created: 0, visa_cases_to_cancel: 0 });
    expect((await casesOf(a, g.woman.id))[0]).toMatchObject({ status: 'not_started', cancel_source: null, cancelled_at: null, cancel_reason: null });
    expect(await openWorkItems(a, 'visa_to_cancel', boyCase.id)).toEqual([]);

    // A case a person closed stays closed, whatever the sync sees.
    await a.tenant((db) => db.exec(`UPDATE visa_case SET status = 'cancelled', cancel_source = 'user', cancelled_at = now() WHERE id = $1`, [womanCase.id]));
    expect(ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`))).toMatchObject({ visa_cases_reopened: 0, visa_cases_created: 0 });
    expect((await casesOf(a, g.woman.id))[0].status).toBe('cancelled');

    // The whole file cancelled: every case that is not granted closes.
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [g.bk.booking.id]));
    expect(ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`))).toMatchObject({ travellers: 0, visa_cases_cancelled: 1, visa_cases_to_cancel: 1 });
    expect((await casesOf(a, g.man.id))[0]).toMatchObject({ status: 'cancelled', cancel_source: 'sync' });
  });

  it('follows the Saudi company of the departure until a case is submitted', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a); // no company yet
    const bk = await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'F' }]);
    ok(await a.api.post(`/departures/${dep.departure.id}/documents/sync`));
    expect((await casesOf(a, bk.travellers[0].id))[0].supplier_id).toBeNull();
    const [company, other] = await a.tenant(async (db) => [
      await db.insert('supplier', { kind: 'saudi_umrah_company', name: 'Société Omra A', country: 'SA' }),
      await db.insert('supplier', { kind: 'saudi_umrah_company', name: 'Société Omra B', country: 'SA' }),
    ]);
    await a.tenant((db) => db.exec('UPDATE departure SET saudi_company_id = $2 WHERE id = $1', [dep.departure.id, company.id]));
    ok(await a.api.post(`/departures/${dep.departure.id}/documents/sync`));
    expect((await casesOf(a, bk.travellers[0].id))[0].supplier_id).toBe(company.id);
    // The second traveller's request already left through the first company: it is not rewritten.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE visa_case SET status = 'submitted', submitted_on = current_date WHERE booking_traveller_id = $1`, [bk.travellers[1].id]);
      await db.exec('UPDATE departure SET saudi_company_id = $2 WHERE id = $1', [dep.departure.id, other.id]);
    });
    ok(await a.api.post(`/departures/${dep.departure.id}/documents/sync`));
    expect((await casesOf(a, bk.travellers[0].id))[0].supplier_id).toBe(other.id);
    expect((await casesOf(a, bk.travellers[1].id))[0].supplier_id).toBe(company.id);
  });

  it('opens visa cases from the visa lines of a file without departure', async () => {
    const a = await makeAgency();
    const [p1, p2] = [await makePerson(a, { first_name: 'Salma', sex: 'F' }), await makePerson(a, { first_name: 'Omar' })];
    const visaService = await a.tenant((db) => db.insert('supplier', { kind: 'visa_service', name: 'Centre visas' }));
    const free = await makeFreeBooking(a, [p1, p2], [
      { label: 'Visa Schengen France', details: { country: 'fr' }, supplier_id: visaService.id }, // every traveller, kind read from the label
      { label: 'Visa Turquie', details: { visa_kind: 'tourist', country: 'TR' }, traveller_index: 0 },
      { label: 'Autorisation', details: { visa_kind: 'other', country: 'Royaume-Uni' }, traveller_index: 1 },
      { label: 'Visa annulé', details: { visa_kind: 'transit' }, status: 'cancelled' },
    ]);
    const res = ok(await a.api.post(`/bookings/${free.booking.id}/documents/sync`));
    // An à la carte file has no default list of documents: only visa cases appear.
    expect(res).toMatchObject({ travellers: 2, checks_created: 0, visa_cases_created: 4 });
    expect((await casesOf(a, free.travellers[0].id)).map((c) => [c.kind, c.destination_country, c.supplier_id, c.departure_id])).toEqual([
      ['schengen', 'FR', visaService.id, null],
      ['tourist', 'TR', null, null],
    ]);
    expect((await casesOf(a, free.travellers[1].id)).map((c) => [c.kind, c.destination_country])).toEqual([
      ['other', null],
      ['schengen', 'FR'],
    ]);

    // The Turkish visa is dropped from the file: its case closes, the others stay.
    await a.tenant((db) => db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE id = $1`, [free.lines[1].id]));
    expect(ok(await a.api.post(`/bookings/${free.booking.id}/documents/sync`))).toMatchObject({ visa_cases_cancelled: 1, visa_cases_created: 0 });
    expect((await casesOf(a, free.travellers[0].id)).map((c) => [c.kind, c.status])).toEqual([['schengen', 'not_started'], ['tourist', 'cancelled']]);

    // An Umrah visa sold alone is an Umrah case, for Saudi Arabia.
    const p3 = await makePerson(a, { first_name: 'Hamid' });
    const alone = await makeFreeBooking(a, [p3], [{ label: 'Visa Omra' }], { kind: 'umrah_service' });
    ok(await a.api.post(`/bookings/${alone.booking.id}/documents/sync`));
    expect(await casesOf(a, alone.travellers[0].id)).toMatchObject([{ kind: 'umrah', destination_country: 'SA', departure_id: null }]);
  });

  it('runs by itself when the bookings module announces a change', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const [p1, p2] = [await makePerson(a, { first_name: 'Rachid' }), await makePerson(a, { first_name: 'Hassan' })];
    const quote = await createQuote(a, g.dep, [p1, p2]);
    const travellerIds = quote.travellers.map((t: any) => t.id) as string[];
    // A quote owes no papers.
    expect(await codesOf(a, travellerIds[0]!)).toEqual([]);
    const confirmed = ok(await a.api.post(`/bookings/${quote.id}/confirm`, { version: quote.version }));
    for (const id of travellerIds) {
      expect(await codesOf(a, id)).toEqual(['cin', 'passport', 'photo', 'vaccination']);
      expect(await casesOf(a, id)).toMatchObject([{ kind: 'umrah', status: 'not_started', supplier_id: g.company.id }]);
    }
    const lines = await a.tenant((db) => db.query(`SELECT user_id, detail FROM audit_log WHERE action = 'visa.documents_synced' AND entity_type = 'booking' AND entity_id = $1`, [quote.id]));
    expect(lines).toMatchObject([{ user_id: a.ownerId, detail: { checks_created: 8, visa_cases_created: 2 } }]);

    ok(await a.api.post(`/bookings/${quote.id}/travellers/${travellerIds[1]}/cancel`, { reason: 'Empêchement', fee_minor: 0, version: confirmed.version }));
    expect(await codesOf(a, travellerIds[1]!)).toEqual([]);
    expect((await casesOf(a, travellerIds[1]!))[0]).toMatchObject({ status: 'cancelled', cancel_source: 'sync' });
    expect((await casesOf(a, travellerIds[0]!))[0].status).toBe('not_started');

    // The reaction also runs without a signed-in person (a job), and ignores events that change nothing for papers.
    await a.tenant(async (db) => {
      const ctx = await systemCtx(db, a.agencyId);
      await onBookingChanged(ctx, quote.id, 'payment_changed');
      await onBookingChanged(ctx, quote.id, 'updated');
      await onBookingChanged(ctx, '00000000-0000-4000-8000-000000000000', 'updated');
    });
    expect(await journal(a, 'visa.documents_synced', quote.id)).toHaveLength(2);
  });

  it('answers 404 for another agency and for a branch the user does not work in', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    expect((await b.api.post(`/departures/${g.dep.departure.id}/documents/sync`)).status).toBe(404);
    expect((await b.api.post(`/bookings/${g.bk.booking.id}/documents/sync`)).status).toBe(404);

    const otherBranch = await a.tenant((db) => db.insert('branch', { code: 'RABAT', name: 'Rabat' }));
    const limited = await userWithPermissions(a, ['visa.read', 'visa.write'], { branchId: otherBranch.id });
    expect(refusal(await limited.api.post(`/bookings/${g.bk.booking.id}/documents/sync`))).toEqual([404, 'not_found']);
    await a.tenant((db) => db.exec('UPDATE departure SET branch_id = $2 WHERE id = $1', [g.dep.departure.id, a.branchId]));
    expect(refusal(await limited.api.post(`/departures/${g.dep.departure.id}/documents/sync`))).toEqual([404, 'not_found']);
  });
});
