// Visa module: the checklist of a traveller (with the hint computed from the passport on file), the status of each
// document, the automatic reception of valid passports, and the board of a departure.
import { describe, expect, it } from 'vitest';
import { addPassport } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, type TestAgency } from './helpers';
import { checksOf, dayFrom, journal, makeUmrahGroup, ok, validPassport } from './visa.fixtures';

const plusMonths = (a: TestAgency, day: string, months: number) =>
  a.tenant(async (db) => (await db.scalar<string>(`SELECT ($1::date + make_interval(months => $2))::date::text`, [day, months])) as string);
const check = (items: any[], code: string) => items.find((i) => i.requirement.code === code);

describe('checklist of a traveller', () => {
  it('is computed from the requirements even before any sync, with a hint read from the newest passport', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const returns = g.dep.departure.returns_on as string;
    const needed = await plusMonths(a, returns, 6);

    const before = ok(await a.api.get(`/travellers/${g.man.id}/document-checks`));
    expect(before.traveller).toMatchObject({ id: g.man.id, booking_id: g.bk.booking.id, booking_ref: g.bk.booking.ref, first_name: 'Youssef', sex: 'M', is_live: true });
    expect(before.items.map((i: any) => [i.requirement.code, i.id, i.status])).toEqual([['passport', null, 'missing'], ['photo', null, 'missing'], ['cin', null, 'missing'], ['vaccination', null, 'missing']]);
    expect(before.completeness).toMatchObject({ mandatory_total: 4, mandatory_done: 0, complete: false });
    expect(before.completeness.blocking.map((b: any) => b.code)).toEqual(['passport', 'photo', 'cin', 'vaccination']);
    expect(check(before.items, 'passport').auto).toEqual({ document_kind: 'passport', present: false, person_document_id: null, number: null, expires_on: null, required_until: needed, valid: false, reason: 'not_on_file', issued_on: null, rule: null, vaccinate_by: null });

    // A passport that runs out five months after the return: on file, but not good enough.
    const short = await addPassport(a, g.man.person.id, await plusMonths(a, returns, 5));
    expect(check(await checksOf(a, g.man.id), 'passport').auto).toMatchObject({ present: true, person_document_id: short.id, number: short.number, valid: false, reason: 'expires_too_soon', required_until: needed });
    // The renewed passport is the one that expires last: it wins without anyone deleting the old one. The exact day is enough.
    const renewed = await addPassport(a, g.man.person.id, needed, { is_primary: false });
    expect(check(await checksOf(a, g.man.id), 'passport').auto).toMatchObject({ person_document_id: renewed.id, expires_on: needed, valid: true, reason: null });

    // A passport recorded without its expiry date cannot be judged.
    await addPassport(a, g.woman.person.id, null);
    expect(check(await checksOf(a, g.woman.id), 'passport').auto).toMatchObject({ present: true, valid: false, reason: 'no_expiry_date' });
    // Other kinds of documents only need to be on file.
    await a.tenant((db) => db.insert('person_document', { person_id: g.woman.person.id, kind: 'photo' }));
    expect(check(await checksOf(a, g.woman.id), 'photo').auto).toMatchObject({ document_kind: 'photo', present: true, valid: true, reason: null, required_until: returns });

    // The requirement's own number of months replaces the agency's rule.
    const passportReq = check(before.items, 'passport').requirement;
    ok(await a.api.patch(`/document-requirements/${passportReq.id}`, { min_validity_months: 9 }));
    expect(check(await checksOf(a, g.man.id), 'passport').auto).toMatchObject({ valid: false, reason: 'expires_too_soon', required_until: await plusMonths(a, returns, 9) });

    // The minor's list is another one.
    expect((await checksOf(a, g.boy.id)).map((i: any) => [i.requirement.code, i.requirement.is_mandatory])).toEqual([
      ['passport', true], ['photo', true], ['vaccination', true], ['family_book', false], ['parental_authorisation', false],
    ]);
  });

  it('moves each document through received, verified, rejected, waived and missing, with the right people only', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    ok(await a.api.post(`/bookings/${g.bk.booking.id}/documents/sync`));
    const items = await checksOf(a, g.man.id);
    const passport = check(items, 'passport');
    const photo = check(items, 'photo');
    const cin = check(items, 'cin');
    expect(passport.id).not.toBeNull();
    const counter = await a.userWithRole('sales_agent'); // visa.read + bookings.write: takes papers in
    const viewer = await a.userWithRole('viewer'); // reads only
    const cashier = await a.userWithRole('cashier'); // no visa right at all
    const doc = await validPassport(a, g.man.person.id);
    const cinDoc = await a.tenant((db) => db.insert('person_document', { person_id: g.man.person.id, kind: 'cin', number: 'BE123456' }));
    const womanDoc = await validPassport(a, g.woman.person.id);

    expect((await cashier.api.get(`/travellers/${g.man.id}/document-checks`)).status).toBe(403);
    expect((await viewer.api.get(`/travellers/${g.man.id}/document-checks`)).status).toBe(200);
    expect((await viewer.api.post(`/document-checks/${passport.id}/status`, { to: 'received' })).status).toBe(403);
    expect((await cashier.api.post(`/document-checks/${passport.id}/status`, { to: 'received' })).status).toBe(403);
    expect((await b.api.post(`/document-checks/${passport.id}/status`, { to: 'received' })).status).toBe(404);
    expect((await b.api.get(`/travellers/${g.man.id}/document-checks`)).status).toBe(404);

    // The counter takes the passport in and says which one.
    expect(refusal(await counter.api.post(`/document-checks/${passport.id}/status`, { to: 'received', person_document_id: womanDoc.id }))).toEqual([422, 'document_not_of_traveller']);
    expect(refusal(await counter.api.post(`/document-checks/${passport.id}/status`, { to: 'received', person_document_id: cinDoc.id }))).toEqual([422, 'document_wrong_kind']);
    const received = ok(await counter.api.post(`/document-checks/${passport.id}/status`, { to: 'received', person_document_id: doc.id, note: 'Original déposé' }));
    expect(received).toMatchObject({ id: passport.id, status: 'received', person_document_id: doc.id, note: 'Original déposé', checked_by: counter.userId });
    expect(received.checked_at).not.toBeNull();
    expect(received.auto).toMatchObject({ valid: true });
    // Verifying and waiving belong to the visa desk.
    expect((await counter.api.post(`/document-checks/${passport.id}/status`, { to: 'verified' })).status).toBe(403);
    expect((await counter.api.post(`/document-checks/${photo.id}/status`, { to: 'waived' })).status).toBe(403);

    const verified = ok(await a.api.post(`/document-checks/${passport.id}/status`, { to: 'verified' }));
    // The note was written for "received": it does not follow; the document does.
    expect(verified).toMatchObject({ status: 'verified', note: null, person_document_id: doc.id, checked_by: a.ownerId });
    // Repeating writes nothing.
    ok(await a.api.post(`/document-checks/${passport.id}/status`, { to: 'verified' }));
    expect((await journal(a, 'document_check.status_changed', passport.id)).map((j) => [j.detail.from, j.detail.to])).toEqual([['missing', 'received'], ['received', 'verified']]);
    // What the visa desk settled, the counter cannot undo.
    expect((await counter.api.post(`/document-checks/${passport.id}/status`, { to: 'missing' })).status).toBe(403);

    // A rejection says why.
    expect(refusal(await counter.api.post(`/document-checks/${photo.id}/status`, { to: 'rejected' }))).toEqual([422, 'note_required']);
    expect(refusal(await counter.api.post(`/document-checks/${photo.id}/status`, { to: 'rejected', note: '  ' }))).toEqual([422, 'note_required']);
    expect(ok(await counter.api.post(`/document-checks/${photo.id}/status`, { to: 'rejected', note: 'Fond non blanc' }))).toMatchObject({ status: 'rejected', note: 'Fond non blanc' });
    expect(ok(await a.api.post(`/document-checks/${cin.id}/status`, { to: 'waived', note: 'Résident à l’étranger' }))).toMatchObject({ status: 'waived' });
    expect(refusal(await a.api.post(`/document-checks/${cin.id}/status`, { to: 'lost' }))).toEqual([400, 'validation']);

    const now = ok(await a.api.get(`/travellers/${g.man.id}/document-checks`));
    expect(now.completeness).toMatchObject({ mandatory_total: 4, mandatory_done: 2, complete: false });
    expect(now.completeness.blocking).toMatchObject([{ code: 'photo', status: 'rejected' }, { code: 'vaccination', status: 'missing' }]);

    // Back to missing: the link to the document goes with it.
    expect(ok(await a.api.post(`/document-checks/${passport.id}/status`, { to: 'missing' }))).toMatchObject({ status: 'missing', person_document_id: null });

    // A traveller who left is not followed any more.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [g.woman.id]));
    const hers = await a.tenant((db) => db.one('SELECT id FROM document_check WHERE booking_traveller_id = $1 LIMIT 1', [g.woman.id]));
    expect(refusal(await a.api.post(`/document-checks/${hers.id}/status`, { to: 'received' }))).toEqual([422, 'not_travelling']);
    expect(ok(await a.api.get(`/travellers/${g.woman.id}/document-checks`)).traveller.is_live).toBe(false);

    // A check kept as history of a requirement that no longer applies cannot be worked on.
    const vaccination = check(items, 'vaccination');
    ok(await a.api.post(`/document-checks/${vaccination.id}/status`, { to: 'received' }));
    ok(await a.api.patch(`/document-requirements/${vaccination.requirement.id}`, { applies_to: 'minor' }));
    expect(refusal(await a.api.post(`/document-checks/${vaccination.id}/status`, { to: 'verified' }))).toEqual([422, 'check_not_applicable']);
  });

  it('marks passport checks received when a valid passport is on file, never verified', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const depId = g.dep.departure.id;
    const good = await validPassport(a, g.man.person.id);
    await addPassport(a, g.woman.person.id, dayFrom(g.dep.departure.returns_on, 30));
    const reader = await a.userWithRole('sales_agent');
    expect((await reader.api.post(`/departures/${depId}/documents/auto-verify`)).status).toBe(403);

    // No sync has run: the rows are created on the way.
    const res = ok(await a.api.post(`/departures/${depId}/documents/auto-verify`));
    expect(res.received).toBe(1);
    expect(res.checks).toMatchObject([{ booking_traveller_id: g.man.id, person_document_id: good.id }]);
    expect(res.not_valid.map((n: any) => [n.booking_traveller_id, n.reason]).sort()).toEqual([[g.boy.id, 'not_on_file'], [g.woman.id, 'expires_too_soon']].sort());
    const mine = check(await checksOf(a, g.man.id), 'passport');
    expect(mine).toMatchObject({ status: 'received', person_document_id: good.id, checked_by: a.ownerId });
    expect(await journal(a, 'document_check.status_changed', mine.id)).toMatchObject([{ detail: { from: 'missing', to: 'received', auto: true } }]);
    expect(check(await checksOf(a, g.woman.id), 'passport').status).toBe('missing');

    // Repeating changes nothing; a document a person rejected is not received behind their back.
    expect(ok(await a.api.post(`/departures/${depId}/documents/auto-verify`)).received).toBe(0);
    const boyPassport = check(await checksOf(a, g.boy.id), 'passport');
    ok(await a.api.post(`/document-checks/${boyPassport.id}/status`, { to: 'rejected', note: 'Page abîmée' }));
    await validPassport(a, g.boy.person.id);
    expect(ok(await a.api.post(`/departures/${depId}/documents/auto-verify`))).toMatchObject({ received: 0 });
    expect(check(await checksOf(a, g.boy.id), 'passport').status).toBe('rejected');
  });
});

describe('documents board of a departure', () => {
  it('shows travellers × requirements, completeness and who is blocking', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    const depId = g.dep.departure.id;
    await a.tenant((db) => db.exec(`UPDATE departure SET documents_deadline = (now() AT TIME ZONE 'Africa/Casablanca')::date + 10 WHERE id = $1`, [depId]));
    ok(await a.api.post(`/departures/${depId}/documents/sync`));
    // The boy is complete (three mandatory papers); the man has one verified, one waived, one received; the woman nothing.
    for (const i of (await checksOf(a, g.boy.id)).filter((x: any) => x.requirement.is_mandatory)) ok(await a.api.post(`/document-checks/${i.id}/status`, { to: 'verified' }));
    const man = await checksOf(a, g.man.id);
    ok(await a.api.post(`/document-checks/${check(man, 'passport').id}/status`, { to: 'verified' }));
    ok(await a.api.post(`/document-checks/${check(man, 'cin').id}/status`, { to: 'waived' }));
    ok(await a.api.post(`/document-checks/${check(man, 'photo').id}/status`, { to: 'received' }));

    const board = ok(await a.api.get(`/departures/${depId}/documents`));
    expect(board.departure).toMatchObject({ id: depId, code: g.dep.departure.code, kind: 'umrah', days_to_documents_deadline: 10 });
    expect(board.requirements_source).toBe('defaults');
    expect(board.requirements.map((r: any) => r.code)).toEqual(['passport', 'photo', 'cin', 'vaccination', 'family_book', 'parental_authorisation']);
    expect(board.travellers).toHaveLength(3);
    const row = (id: string) => board.travellers.find((t: any) => t.traveller_id === id);
    expect(row(g.man.id)).toMatchObject({ booking_ref: g.bk.booking.ref, first_name: 'Youssef', first_name_ar: 'يوسف', sex: 'M', person_id: g.man.person.id });
    // One cell per requirement, in the order of `requirements`; null where it does not apply.
    expect(row(g.man.id).cells.map((c: any) => c?.status ?? null)).toEqual(['verified', 'received', 'waived', 'missing', null, null]);
    expect(row(g.boy.id).cells.map((c: any) => c?.status ?? null)).toEqual(['verified', 'verified', null, 'verified', 'missing', 'missing']);
    expect(row(g.man.id).completeness).toMatchObject({ mandatory_total: 4, mandatory_done: 2, complete: false });
    expect(row(g.boy.id).completeness).toMatchObject({ mandatory_total: 3, mandatory_done: 3, complete: true, blocking: [] });

    expect(board.totals).toEqual({ travellers: 3, complete: 1, incomplete: 2, mandatory_total: 11, mandatory_done: 5, percent: 45 });
    expect(board.blocking.map((x: any) => x.traveller_id).sort()).toEqual([g.man.id, g.woman.id].sort());
    expect(board.blocking.find((x: any) => x.traveller_id === g.man.id)).toMatchObject({ booking_ref: g.bk.booking.ref, last_name: g.man.person.last_name });
    expect(board.blocking.find((x: any) => x.traveller_id === g.man.id).missing.map((m: any) => [m.code, m.status])).toEqual([['photo', 'received'], ['vaccination', 'missing']]);
    const column = (code: string) => board.requirements.find((r: any) => r.code === code);
    expect(column('passport')).toMatchObject({ applies_to_count: 3, counts: { missing: 1, received: 0, verified: 2, rejected: 0, waived: 0 } });
    expect(column('cin')).toMatchObject({ applies_to_count: 2, counts: { missing: 1, waived: 1 } });
    expect(column('family_book')).toMatchObject({ applies_to_count: 1, is_mandatory: false });

    // The departure's own list becomes the board's columns.
    ok(await a.api.post(`/departures/${depId}/document-requirements/copy-defaults`));
    const own = ok(await a.api.get(`/departures/${depId}/documents`));
    expect(own.requirements_source).toBe('departure');
    expect(own.totals).toMatchObject({ mandatory_total: 11, mandatory_done: 5 });

    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get(`/departures/${depId}/documents`)).status).toBe(403);
    expect((await b.api.get(`/departures/${depId}/documents`)).status).toBe(404);
    expect((await b.api.post(`/departures/${depId}/documents/auto-verify`)).status).toBe(404);
  });
});
