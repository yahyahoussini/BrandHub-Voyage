// Visa module: visa cases. The machine and what blocks it, moving a whole group at once, the board with its counts
// and warnings, corrections, and what happened at the border.
import { describe, expect, it } from 'vitest';
import { systemCtx } from '../src/core/http';
import { refreshTripAlerts } from '../src/modules/visa/alerts';
import { localDate } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, type TestAgency } from './helpers';
import { casesOf, dayFrom, journal, makeFreeBooking, makePerson, makeUmrahGroup, ok, openWorkItems, type UmrahGroup, validPassport, verifyAllDocuments } from './visa.fixtures';

const umrahCase = async (a: TestAgency, travellerId: string) => (await casesOf(a, travellerId)).find((c) => c.kind === 'umrah');
const move = (a: TestAgency, id: string, body: Record<string, unknown>) => a.api.post(`/visa-cases/${id}/status`, body);
const statusOf = async (a: TestAgency, id: string) => (await a.tenant((db) => db.one('SELECT status FROM visa_case WHERE id = $1', [id]))).status;

/** The group synced, every mandatory document verified, and the three cases of the man, the woman and the boy. */
async function readyGroup(a: TestAgency, over: Record<string, unknown> = {}): Promise<UmrahGroup & { cases: [string, string, string] }> {
  const g = await makeUmrahGroup(a, over);
  ok(await a.api.post(`/departures/${g.dep.departure.id}/documents/sync`));
  await verifyAllDocuments(a, [g.man.id, g.woman.id, g.boy.id]);
  const cases = [(await umrahCase(a, g.man.id)).id, (await umrahCase(a, g.woman.id)).id, (await umrahCase(a, g.boy.id)).id] as [string, string, string];
  return { ...g, cases };
}

describe('visa case: the machine', () => {
  it('moves one step at a time and says what blocks: documents, then the Umrah chain', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a, { nusuk_contract_id: null });
    const depId = g.dep.departure.id;
    ok(await a.api.post(`/departures/${depId}/documents/sync`));
    const today = await localDate(a);
    const c = await umrahCase(a, g.man.id);
    expect(c).toMatchObject({ status: 'not_started', kind: 'umrah', destination_country: 'SA', supplier_id: g.company.id, departure_id: depId });

    // No jumping over a step.
    const jump = await move(a, c.id, { to: 'ready_to_submit' });
    expect(refusal(jump)).toEqual([422, 'bad_status']);
    expect(jump.body.error.details).toMatchObject({ from: 'not_started', to: 'ready_to_submit', allowed: ['documents_pending', 'cancelled'] });
    expect(ok(await move(a, c.id, { to: 'documents_pending' })).status).toBe('documents_pending');

    // 1. Documents: every mandatory one verified or waived, and the answer lists what is in the way.
    const docs = await move(a, c.id, { to: 'ready_to_submit' });
    expect(refusal(docs)).toEqual([422, 'documents_incomplete']);
    expect(docs.body.error.details.missing.map((m: any) => [m.code, m.status])).toEqual([['passport', 'missing'], ['photo', 'missing'], ['cin', 'missing'], ['vaccination', 'missing']]);
    const items = ok(await a.api.get(`/travellers/${g.man.id}/document-checks`)).items;
    for (const i of items.slice(0, 3)) ok(await a.api.post(`/document-checks/${i.id}/status`, { to: 'verified' }));
    ok(await a.api.post(`/document-checks/${items[3].id}/status`, { to: 'received' }));
    // "Received" is not "verified".
    expect((await move(a, c.id, { to: 'ready_to_submit' })).body.error.details.missing.map((m: any) => m.code)).toEqual(['vaccination']);
    ok(await a.api.post(`/document-checks/${items[3].id}/status`, { to: 'waived', note: 'Certificat non exigé cette saison' }));

    // 2. The chain: the departure's Saudi company and a Nusuk contract valid on the travel dates.
    const noContract = await move(a, c.id, { to: 'ready_to_submit' });
    expect(refusal(noContract)).toEqual([422, 'chain_incomplete']);
    expect(noContract.body.error.details.missing).toEqual(['nusuk_contract_missing']);
    expect(noContract.body.error.message).toContain('no Nusuk contract is set');
    // A contract that ends before the group comes back does not cover the trip.
    await a.tenant(async (db) => {
      await db.exec('UPDATE supplier_contract SET ends_on = $2 WHERE id = $1', [g.contract.id, dayFrom(g.dep.departure.returns_on, -1)]);
      await db.exec('UPDATE departure SET nusuk_contract_id = $2 WHERE id = $1', [depId, g.contract.id]);
    });
    expect((await move(a, c.id, { to: 'ready_to_submit' })).body.error.details).toMatchObject({ missing: ['nusuk_contract_not_covering_dates'], saudi_company: { id: g.company.id }, nusuk_contract: { id: g.contract.id } });
    await a.tenant((db) => db.exec('UPDATE supplier_contract SET ends_on = $2 WHERE id = $1', [g.contract.id, g.dep.departure.returns_on]));
    // The company itself is a link too.
    await a.tenant((db) => db.exec('UPDATE supplier SET is_active = false WHERE id = $1', [g.company.id]));
    expect((await move(a, c.id, { to: 'ready_to_submit' })).body.error.details.missing).toEqual(['saudi_company_inactive']);
    await a.tenant((db) => db.exec('UPDATE supplier SET is_active = true WHERE id = $1', [g.company.id]));
    expect(ok(await move(a, c.id, { to: 'ready_to_submit' })).status).toBe('ready_to_submit');

    // Submitted: a reference or a day. Fields of another step are a mistake, not something to ignore.
    expect(refusal(await move(a, c.id, { to: 'submitted' }))).toEqual([422, 'submission_details_required']);
    expect(refusal(await move(a, c.id, { to: 'submitted', visa_no: 'V1' }))).toEqual([400, 'validation']);
    expect(refusal(await move(a, c.id, { to: 'submitted', submitted_on: dayFrom(today, 2) }))).toEqual([422, 'date_in_future']);
    const submitted = ok(await move(a, c.id, { to: 'submitted', application_ref: ' NUS-2026-0001 ' }));
    expect(submitted).toMatchObject({ status: 'submitted', application_ref: 'NUS-2026-0001', submitted_on: today });

    // Approved: the number and the issue day; the window and the length of stay are kept as given.
    const bare = await move(a, c.id, { to: 'approved', enter_by: dayFrom(g.dep.departure.departs_on, 30) });
    expect(refusal(bare)).toEqual([422, 'approval_details_required']);
    expect(bare.body.error.details.missing).toEqual(['visa_no', 'issued_on']);
    expect((await move(a, c.id, { to: 'approved', visa_no: '6012345678' })).body.error.details.missing).toEqual(['issued_on']);
    const approved = ok(await move(a, c.id, { to: 'approved', visa_no: '6012345678', issued_on: today, enter_by: dayFrom(g.dep.departure.departs_on, 30), max_stay_days: 90 }));
    expect(approved).toMatchObject({ status: 'approved', visa_no: '6012345678', issued_on: today, decided_on: today, enter_by: dayFrom(g.dep.departure.departs_on, 30), max_stay_days: 90, warnings: [{ code: 'evisa_missing' }] });
    expect(approved.traveller).toMatchObject({ id: g.man.id, booking_ref: g.bk.booking.ref, first_name: 'Youssef', is_live: true });
    expect(refusal(await move(a, c.id, { to: 'rejected', reason: 'x' }))).toEqual([422, 'bad_status']);

    expect((await journal(a, 'visa_case.status_changed', c.id)).map((j) => [j.detail.from, j.detail.to])).toEqual([
      ['not_started', 'documents_pending'], ['documents_pending', 'ready_to_submit'], ['ready_to_submit', 'submitted'], ['submitted', 'approved'],
    ]);
    expect((await journal(a, 'visa_case.status_changed', c.id)).at(-1)).toMatchObject({ user_id: a.ownerId, detail: { visa_no: '6012345678', max_stay_days: 90 } });
  });

  it('refuses, prepares again, cancels and reopens', async () => {
    const a = await makeAgency();
    const g = await readyGroup(a);
    const [manCase, womanCase, boyCase] = g.cases;
    const today = await localDate(a);
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await move(a, womanCase, { to }));
    ok(await move(a, womanCase, { to: 'submitted', submitted_on: dayFrom(today, -3) }));

    // A refusal says why.
    expect(refusal(await move(a, womanCase, { to: 'rejected' }))).toEqual([422, 'reason_required']);
    const rejected = ok(await move(a, womanCase, { to: 'rejected', reason: 'Photo non conforme' }));
    expect(rejected).toMatchObject({ status: 'rejected', rejection_reason: 'Photo non conforme', decided_on: today, submitted_on: dayFrom(today, -3) });
    // The request is prepared again from a clean sheet.
    expect(ok(await move(a, womanCase, { to: 'documents_pending' }))).toMatchObject({ status: 'documents_pending', rejection_reason: null, submitted_on: null, decided_on: null, application_ref: null });

    // A file called ready too early goes one step back.
    for (const to of ['documents_pending', 'ready_to_submit', 'documents_pending']) ok(await move(a, manCase, { to }));

    // Any state can be cancelled; a person's cancellation is remembered as theirs, and can be undone by a person.
    const cancelled = ok(await move(a, boyCase, { to: 'cancelled', reason: 'Visa pris par la famille' }));
    expect(cancelled).toMatchObject({ status: 'cancelled', cancel_reason: 'Visa pris par la famille', cancel_source: 'user', cancelled_by: a.ownerId });
    expect(cancelled.cancelled_at).not.toBeNull();
    expect(refusal(await move(a, boyCase, { to: 'documents_pending' }))).toEqual([422, 'bad_status']);
    expect(ok(await move(a, boyCase, { to: 'not_started' }))).toMatchObject({ status: 'not_started', cancel_reason: null, cancel_source: null, cancelled_at: null });

    // A traveller who left: their case can only be closed.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled' WHERE id = $1`, [g.boy.id]));
    expect(refusal(await move(a, boyCase, { to: 'documents_pending' }))).toEqual([422, 'not_travelling']);
    expect(ok(await move(a, boyCase, { to: 'cancelled' })).traveller.is_live).toBe(false);
  });

  it('is for the visa desk, inside one agency and its branches', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await readyGroup(a);
    const [manCase] = g.cases;
    const reader = await a.userWithRole('sales_agent');
    const cashier = await a.userWithRole('cashier');
    const depId = g.dep.departure.id;

    expect((await reader.api.get(`/visa-cases/${manCase}`)).status).toBe(200);
    expect((await reader.api.get(`/departures/${depId}/visas`)).status).toBe(200);
    expect((await reader.api.post(`/visa-cases/${manCase}/status`, { to: 'documents_pending' })).status).toBe(403);
    expect((await reader.api.patch(`/visa-cases/${manCase}`, { notes: 'x' })).status).toBe(403);
    expect((await reader.api.post(`/departures/${depId}/visas/bulk-status`, { ids: [manCase], to: 'documents_pending' })).status).toBe(403);
    expect((await reader.api.post(`/visa-cases/${manCase}/entry`, { entered_on: null })).status).toBe(403);
    for (const url of ['/visa-cases', `/visa-cases/${manCase}`, `/departures/${depId}/visas`, `/departures/${depId}/visas/still-abroad`]) expect((await cashier.api.get(url)).status, url).toBe(403);

    expect((await b.api.get(`/visa-cases/${manCase}`)).status).toBe(404);
    expect((await b.api.post(`/visa-cases/${manCase}/status`, { to: 'documents_pending' })).status).toBe(404);
    expect((await b.api.patch(`/visa-cases/${manCase}`, { notes: 'x' })).status).toBe(404);
    expect((await b.api.post(`/visa-cases/${manCase}/entry`, { entered_on: null })).status).toBe(404);
    expect((await b.api.get(`/departures/${depId}/visas`)).status).toBe(404);
    expect((await b.api.get(`/departures/${depId}/visas/still-abroad`)).status).toBe(404);
    expect(ok(await b.api.get('/visa-cases'))).toEqual({ items: [], total: 0 });
    expect(await statusOf(a, manCase)).toBe('not_started');

    // Someone limited to another branch does not see the files of this one.
    const elsewhere = await a.tenant((db) => db.insert('branch', { name: 'Agence Tanger', code: 'TNG' }));
    const visaDesk = await a.userWithRole('operations', { branchId: elsewhere.id });
    expect((await visaDesk.api.get(`/visa-cases/${manCase}`)).status).toBe(404);
    expect((await visaDesk.api.post(`/visa-cases/${manCase}/status`, { to: 'documents_pending' })).status).toBe(404);
    expect(ok(await visaDesk.api.get('/visa-cases')).total).toBe(0);
  });
});

describe('visa cases of a departure: the whole group at once', () => {
  it('approves in bulk with the number of each visa, all or nothing', async () => {
    const a = await makeAgency();
    const g = await readyGroup(a);
    const depId = g.dep.departure.id;
    const [manCase, womanCase, boyCase] = g.cases;
    const today = await localDate(a);
    const bulk = (body: Record<string, unknown>) => a.api.post(`/departures/${depId}/visas/bulk-status`, body);

    expect(ok(await bulk({ ids: g.cases, to: 'documents_pending' }))).toMatchObject({ to: 'documents_pending', changed: 3, unchanged: [] });
    // One traveller whose documents are not settled stops the whole batch, and the answer names them.
    const boyChecks = ok(await a.api.get(`/travellers/${g.boy.id}/document-checks`)).items;
    ok(await a.api.post(`/document-checks/${boyChecks[0].id}/status`, { to: 'rejected', note: 'Passeport abîmé' }));
    const blocked = await bulk({ ids: g.cases, to: 'ready_to_submit' });
    expect(refusal(blocked)).toEqual([422, 'bulk_refused']);
    expect(blocked.body.error.details.failures).toMatchObject([{ id: boyCase, code: 'documents_incomplete', booking_ref: g.bk.booking.ref, details: { missing: [{ code: 'passport', status: 'rejected' }] } }]);
    expect(await statusOf(a, manCase)).toBe('documents_pending');
    ok(await a.api.post(`/document-checks/${boyChecks[0].id}/status`, { to: 'verified' }));
    expect(ok(await bulk({ ids: g.cases, to: 'ready_to_submit' })).changed).toBe(3);

    // One group reference, and a different one where a request was sent apart.
    const sentRes = ok(await bulk({ ids: g.cases, to: 'submitted', application_ref: 'GRP-7781', application_refs: { [boyCase]: 'GRP-7781-ENF' }, submitted_on: dayFrom(today, -1) }));
    expect(sentRes.items.map((i: any) => [i.id, i.application_ref, i.submitted_on]).sort()).toEqual(
      [[manCase, 'GRP-7781', dayFrom(today, -1)], [womanCase, 'GRP-7781', dayFrom(today, -1)], [boyCase, 'GRP-7781-ENF', dayFrom(today, -1)]].sort(),
    );

    // Approving: each visa has its own number. One missing refuses the batch and nothing is written.
    const window = { issued_on: today, enter_by: dayFrom(g.dep.departure.departs_on, 20), max_stay_days: 90 };
    const partial = await bulk({ ids: g.cases, to: 'approved', ...window, visa_numbers: { [manCase]: '6100000001', [womanCase]: '6100000002' } });
    expect(refusal(partial)).toEqual([422, 'bulk_refused']);
    expect(partial.body.error.details.failures).toMatchObject([{ id: boyCase, code: 'approval_details_required', details: { missing: ['visa_no'] } }]);
    expect(await statusOf(a, manCase)).toBe('submitted');
    expect(refusal(await bulk({ ids: g.cases, to: 'approved', ...window, visa_no: '6100000001' }))).toEqual([400, 'validation']);
    expect(refusal(await bulk({ ids: [manCase], to: 'approved', ...window, visa_numbers: { [manCase]: '1', [womanCase]: '2' } }))).toEqual([400, 'validation']);
    expect(refusal(await bulk({ ids: g.cases, to: 'submitted', visa_numbers: { [manCase]: '1' } }))).toEqual([400, 'validation']);

    const done = ok(await bulk({ ids: g.cases, to: 'approved', ...window, visa_numbers: { [manCase]: '6100000001', [womanCase]: '6100000002', [boyCase]: '6100000003' } }));
    expect(done).toMatchObject({ to: 'approved', changed: 3, unchanged: [] });
    expect(done.items.map((i: any) => [i.id, i.status, i.visa_no, i.issued_on, i.enter_by, i.max_stay_days]).sort()).toEqual(
      [
        [manCase, 'approved', '6100000001', today, window.enter_by, 90],
        [womanCase, 'approved', '6100000002', today, window.enter_by, 90],
        [boyCase, 'approved', '6100000003', today, window.enter_by, 90],
      ].sort(),
    );
    expect(await journal(a, 'visa_case.status_changed', boyCase)).toHaveLength(4);
    // Asking again changes nothing.
    const again = ok(await bulk({ ids: g.cases, to: 'approved', ...window, visa_numbers: { [manCase]: '9' } }));
    expect(again.changed).toBe(0);
    expect(again.unchanged.sort()).toEqual([...g.cases].sort());
    expect((await a.tenant((db) => db.one('SELECT visa_no FROM visa_case WHERE id = $1', [manCase]))).visa_no).toBe('6100000001');

    // A case of another departure is not part of this board.
    const other = await readyGroup(a);
    expect((await bulk({ ids: [manCase, other.cases[0]], to: 'cancelled' })).status).toBe(404);
    expect(await statusOf(a, manCase)).toBe('approved');
  });

  it('shows counts per status, the chain, and the warnings; the first two become work items', async () => {
    const a = await makeAgency();
    const today = await localDate(a);
    const g = await readyGroup(a, { visa_deadline: dayFrom(today, 5) });
    const depId = g.dep.departure.id;
    const { departs_on: departs, returns_on: returns } = g.dep.departure;
    const [manCase, womanCase, boyCase] = g.cases;
    const bulk = (body: Record<string, unknown>) => a.api.post(`/departures/${depId}/visas/bulk-status`, body);
    const two = [manCase, womanCase];
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await bulk({ ids: two, to }));
    ok(await bulk({ ids: two, to: 'submitted', application_ref: 'GRP-1' }));
    // The man's visa must be used before the group even leaves; the woman's allows ten days for a stay of fourteen.
    ok(await move(a, manCase, { to: 'approved', visa_no: 'V-MAN', issued_on: today, enter_by: dayFrom(departs, -2), max_stay_days: 90 }));
    ok(await move(a, womanCase, { to: 'approved', visa_no: 'V-WOMAN', issued_on: today, enter_by: dayFrom(departs, 10), max_stay_days: 10 }));

    const board = ok(await a.api.get(`/departures/${depId}/visas`));
    expect(board.departure).toMatchObject({ id: depId, kind: 'umrah', visa_deadline: dayFrom(today, 5), days_to_visa_deadline: 5 });
    expect(board.chain).toMatchObject({ ok: true, missing: [], saudi_company: { id: g.company.id, name: g.company.name }, nusuk_contract: { id: g.contract.id, status: 'active' } });
    expect(board.counts).toEqual({ not_started: 1, documents_pending: 0, ready_to_submit: 0, submitted: 0, approved: 2, rejected: 0, cancelled: 0 });
    expect(board).toMatchObject({ total: 3, not_submitted: 1, travellers_without_case: 0 });
    expect(board.warnings.map((w: any) => [w.code, w.count, w.visa_case_ids])).toEqual([
      ['enter_by_before_departure', 1, [manCase]],
      ['stay_exceeds_visa', 1, [womanCase]],
      ['visa_deadline_near', 1, [boyCase]],
      ['evisa_missing', 2, [womanCase, manCase]],
    ]);
    const item = (id: string) => board.items.find((i: any) => i.id === id);
    expect(item(manCase).warnings.map((w: any) => w.code)).toEqual(['enter_by_before_departure', 'evisa_missing']);
    expect(item(womanCase).warnings.map((w: any) => w.code)).toEqual(['stay_exceeds_visa', 'evisa_missing']);
    expect(item(boyCase).warnings.map((w: any) => w.code)).toEqual(['visa_deadline_near']);
    expect(item(womanCase)).toMatchObject({ travel_start: departs, travel_end: returns, supplier_name: g.company.name, traveller: { first_name: 'Khadija' } });

    expect(await openWorkItems(a, 'enter_by_before_departure', manCase)).toMatchObject([{ entity_type: 'visa_case', priority: 'high', branch_id: a.branchId }]);
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(1);
    expect(await openWorkItems(a, 'stay_exceeds_visa', manCase)).toHaveLength(0);
    expect(await openWorkItems(a, 'visa_deadline_near', boyCase)).toHaveLength(0);

    // Corrected data closes the warning and its work item; asking twice raises nothing twice.
    ok(await a.api.patch(`/visa-cases/${womanCase}`, { notes: 'Prolongation demandée' }));
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(1);
    expect(ok(await a.api.patch(`/visa-cases/${manCase}`, { enter_by: dayFrom(departs, 15) })).warnings.map((w: any) => w.code)).toEqual(['evisa_missing']);
    expect(await openWorkItems(a, 'enter_by_before_departure', manCase)).toHaveLength(0);
    expect(ok(await a.api.patch(`/visa-cases/${womanCase}`, { max_stay_days: 14 })).warnings.map((w: any) => w.code)).toEqual(['evisa_missing']);
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(0);
    // Exactly as long as the stay: fine. One day short: not fine. The dates of the trip are moved by another module:
    // the hourly job sees it, and so does a sync.
    const hourlyJob = () => a.tenant(async (db) => refreshTripAlerts(await systemCtx(db, a.agencyId)));
    await a.tenant((db) => db.exec('UPDATE departure SET returns_on = returns_on + 1 WHERE id = $1', [depId]));
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(0);
    await hourlyJob();
    await hourlyJob();
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toMatchObject([{ created_by: null, priority: 'high' }]);
    await a.tenant((db) => db.exec('UPDATE departure SET returns_on = returns_on - 1 WHERE id = $1', [depId]));
    await hourlyJob();
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(0);
    await a.tenant((db) => db.exec('UPDATE departure SET returns_on = returns_on + 1 WHERE id = $1', [depId]));
    ok(await a.api.post(`/departures/${depId}/documents/sync`));
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(1);
    await a.tenant((db) => db.exec('UPDATE departure SET returns_on = returns_on - 1 WHERE id = $1', [depId]));
    ok(await a.api.post(`/departures/${depId}/documents/sync`));
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(0);

    // The deadline: no warning beyond seven days, none once every request is sent, one when the day has passed.
    // (The two approved visas still wait for their e-visa file: that warning stays beside these, on its own line.)
    const deadlineWarnings = async () => ok(await a.api.get(`/departures/${depId}/visas`)).warnings.filter((w: any) => w.code !== 'evisa_missing');
    await a.tenant((db) => db.exec('UPDATE departure SET visa_deadline = $2 WHERE id = $1', [depId, dayFrom(today, 8)]));
    expect(await deadlineWarnings()).toEqual([]);
    await a.tenant((db) => db.exec('UPDATE departure SET visa_deadline = $2 WHERE id = $1', [depId, dayFrom(today, -1)]));
    const late = await deadlineWarnings();
    expect(late).toMatchObject([{ code: 'visa_deadline_near', count: 1 }]);
    expect(late[0].message).toContain('has passed');
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await move(a, boyCase, { to }));
    ok(await move(a, boyCase, { to: 'submitted', application_ref: 'GRP-1-ENF' }));
    expect(await deadlineWarnings()).toEqual([]);

    // A new file on the departure that the sync has not seen yet is counted.
    const { makeBooking } = await import('./helpers');
    await makeBooking(a, g.dep, [{ first_name: 'Hamza', last_name: 'Tazi' }]);
    expect(ok(await a.api.get(`/departures/${depId}/visas`)).travellers_without_case).toBe(1);
  });

  it('lists, filters and corrects cases', async () => {
    const a = await makeAgency();
    const today = await localDate(a);
    const g = await readyGroup(a);
    const depId = g.dep.departure.id;
    const [manCase, womanCase] = g.cases;
    const passport = await validPassport(a, g.man.person.id);
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await move(a, manCase, { to }));
    ok(await move(a, manCase, { to: 'submitted', application_ref: 'REF-ALPHA-9' }));
    ok(await move(a, manCase, { to: 'approved', visa_no: 'VZ-555-01', issued_on: today }));
    // A tourist visa sold on a free file, to the same agency.
    const visitor = await makePerson(a, { first_name: 'Salma', last_name: 'Chraibi', sex: 'F', birth_date: '1990-02-02' });
    const free = await makeFreeBooking(a, [visitor], [{ label: 'Visa Turquie', details: { visa_kind: 'tourist', country: 'tr' } }], { travel_start: dayFrom(today, 40), travel_end: dayFrom(today, 47) });
    ok(await a.api.post(`/bookings/${free.booking.id}/documents/sync`));
    const tourist = (await casesOf(a, free.travellers[0].id))[0];

    const list = async (qs: string) => ok(await a.api.get(`/visa-cases${qs}`));
    expect((await list('')).total).toBe(4);
    expect((await list(`?departure_id=${depId}`)).total).toBe(3);
    expect((await list(`?departure=${depId}&status=approved`)).items.map((i: any) => i.id)).toEqual([manCase]);
    expect((await list(`?departure_id=${depId}&status=approved,not_started`)).total).toBe(3);
    expect((await list('?kind=tourist')).items).toMatchObject([{ id: tourist.id, destination_country: 'TR', departure: null, travel_start: dayFrom(today, 40), travel_end: dayFrom(today, 47), traveller: { first_name: 'Salma', booking_ref: free.booking.ref } }]);
    expect((await list(`?booking_id=${g.bk.booking.id}&limit=2`))).toMatchObject({ total: 3, items: [{}, {}] });
    expect((await list(`?traveller_id=${g.woman.id}`)).items.map((i: any) => i.id)).toEqual([womanCase]);
    for (const q of ['chraibi', 'ref-alpha', 'VZ-555', passport.number.toLowerCase(), g.bk.booking.ref]) {
      const found = await list(`?q=${encodeURIComponent(q)}`);
      expect(found.total, q).toBeGreaterThanOrEqual(1);
    }
    expect((await list('?q=VZ-555')).items.map((i: any) => i.id)).toEqual([manCase]);
    expect((await list(`?q=${passport.number}`)).items).toMatchObject([{ id: manCase, traveller: { passport_no: passport.number, passport_expires_on: passport.expires_on } }]);
    expect((await list('?q=100%25')).total).toBe(0);
    expect(refusal(await a.api.get('/visa-cases?status=granted'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/visa-cases?kind=student'))).toEqual([400, 'validation']);

    // Corrections.
    const patched = ok(await a.api.patch(`/visa-cases/${manCase}`, { fee_minor: 85_000, fee_currency: 'SAR', notes: 'Payé au partenaire', application_ref: 'REF-ALPHA-10' }));
    expect(patched).toMatchObject({ fee_minor: 85_000, fee_currency: 'SAR', notes: 'Payé au partenaire', application_ref: 'REF-ALPHA-10', status: 'approved' });
    const lines = await journal(a, 'visa_case.updated', manCase);
    expect(lines).toHaveLength(1);
    expect(lines[0].detail.changed).toMatchObject({ application_ref: { from: 'REF-ALPHA-9', to: 'REF-ALPHA-10' }, fee_minor: { from: null, to: 85_000 } });
    // The same values again: nothing is written.
    ok(await a.api.patch(`/visa-cases/${manCase}`, { fee_minor: 85_000, notes: 'Payé au partenaire' }));
    expect(await journal(a, 'visa_case.updated', manCase)).toHaveLength(1);
    // What the state rests on cannot be emptied; the state itself is not a field.
    expect(refusal(await a.api.patch(`/visa-cases/${manCase}`, { visa_no: null }))).toEqual([422, 'approval_details_required']);
    expect(refusal(await a.api.patch(`/visa-cases/${manCase}`, { application_ref: '', submitted_on: null }))).toEqual([422, 'submission_details_required']);
    expect(refusal(await a.api.patch(`/visa-cases/${manCase}`, { issued_on: dayFrom(today, 1) }))).toEqual([422, 'date_in_future']);
    expect(refusal(await a.api.patch(`/visa-cases/${manCase}`, { status: 'cancelled' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.patch(`/visa-cases/${manCase}`, { entered_on: today }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.patch(`/visa-cases/${manCase}`, { max_stay_days: 0 }))).toEqual([400, 'validation']);
    // The Umrah visas of a departure go through the departure's company.
    const otherSupplier = await a.tenant((db) => db.insert('supplier', { kind: 'visa_service', name: 'Visa Express Casablanca' }));
    expect(refusal(await a.api.patch(`/visa-cases/${womanCase}`, { supplier_id: otherSupplier.id }))).toEqual([422, 'supplier_from_departure']);
    expect(ok(await a.api.patch(`/visa-cases/${tourist.id}`, { supplier_id: otherSupplier.id, destination_country: 'tr' }))).toMatchObject({ supplier_id: otherSupplier.id, supplier_name: 'Visa Express Casablanca', destination_country: 'TR' });
    const b = await makeAgency();
    const foreign = await b.tenant((db) => db.insert('supplier', { kind: 'visa_service', name: 'Autre agence' }));
    expect((await a.api.patch(`/visa-cases/${tourist.id}`, { supplier_id: foreign.id })).status).toBe(404);

    // A tourist visa needs no Saudi chain, and a free file has no checklist to wait for.
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await move(a, tourist.id, { to }));
    // A closed case keeps its notes open, nothing else.
    ok(await move(a, tourist.id, { to: 'cancelled', reason: 'Voyage reporté' }));
    expect(refusal(await a.api.patch(`/visa-cases/${tourist.id}`, { visa_no: 'X' }))).toEqual([422, 'case_closed']);
    expect(ok(await a.api.patch(`/visa-cases/${tourist.id}`, { notes: 'À reprendre en septembre' })).notes).toBe('À reprendre en septembre');
  });

  it('asks an Umrah visa sold without a departure for its own Saudi company and Nusuk contract', async () => {
    const a = await makeAgency();
    const today = await localDate(a);
    const pilgrim = await makePerson(a, { first_name: 'Omar', last_name: 'Fassi', sex: 'M', birth_date: '1970-01-01' });
    const free = await makeFreeBooking(a, [pilgrim], [{ label: 'Visa Omra seul', details: { visa_kind: 'umrah' } }], { kind: 'umrah_service', travel_start: dayFrom(today, 30), travel_end: dayFrom(today, 40) });
    ok(await a.api.post(`/bookings/${free.booking.id}/documents/sync`));
    const c = (await casesOf(a, free.travellers[0].id))[0];
    expect(c).toMatchObject({ kind: 'umrah', destination_country: 'SA', supplier_id: null, departure_id: null });
    await verifyAllDocuments(a, [free.travellers[0].id]);
    ok(await move(a, c.id, { to: 'documents_pending' }));
    expect((await move(a, c.id, { to: 'ready_to_submit' })).body.error).toMatchObject({ code: 'chain_incomplete', details: { missing: ['saudi_company_missing', 'nusuk_contract_missing'] } });
    const { saudiCompanyWithContract } = await import('./departures.fixtures');
    const { company } = await saudiCompanyWithContract(a);
    ok(await a.api.patch(`/visa-cases/${c.id}`, { supplier_id: company.id }));
    expect(ok(await move(a, c.id, { to: 'ready_to_submit' })).status).toBe('ready_to_submit');
  });
});

describe('visa case: at the border', () => {
  it('records the entry and the exit, and lists who is still abroad after the return', async () => {
    const a = await makeAgency();
    const today = await localDate(a);
    // A group that left twenty days ago and came back six days ago.
    const g = await readyGroup(a, { departs_on: dayFrom(today, -20), returns_on: dayFrom(today, -6), status: 'departed' });
    const depId = g.dep.departure.id;
    const [manCase, womanCase, boyCase] = g.cases;
    const bulk = (body: Record<string, unknown>) => a.api.post(`/departures/${depId}/visas/bulk-status`, body);
    const entry = (id: string, enteredOn: string | null) => a.api.post(`/visa-cases/${id}/entry`, { entered_on: enteredOn });
    const exit = (id: string, exitedOn: string | null) => a.api.post(`/visa-cases/${id}/exit`, { exited_on: exitedOn });

    expect(refusal(await entry(manCase, dayFrom(today, -20)))).toEqual([422, 'not_approved']);
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await bulk({ ids: g.cases, to }));
    ok(await bulk({ ids: g.cases, to: 'submitted', application_ref: 'GRP-9' }));
    ok(await bulk({ ids: g.cases, to: 'approved', issued_on: dayFrom(today, -30), max_stay_days: 10, visa_numbers: { [manCase]: 'A1', [womanCase]: 'A2', [boyCase]: 'A3' } }));
    // Fourteen nights on a ten-day visa: flagged from the day of approval.
    expect(await openWorkItems(a, 'stay_exceeds_visa', manCase)).toHaveLength(1);

    expect(refusal(await exit(manCase, dayFrom(today, -6)))).toEqual([422, 'not_entered']);
    expect(refusal(await entry(manCase, dayFrom(today, 1)))).toEqual([422, 'date_in_future']);
    expect(refusal(await a.api.post(`/visa-cases/${manCase}/entry`, {}))).toEqual([400, 'validation']);
    expect(refusal(await entry(manCase, '2026-02-30'))).toEqual([400, 'validation']);
    expect(ok(await entry(manCase, dayFrom(today, -20)))).toMatchObject({ entered_on: dayFrom(today, -20), exited_on: null });
    ok(await entry(womanCase, dayFrom(today, -20)));
    ok(await entry(boyCase, dayFrom(today, -19)));
    ok(await entry(manCase, dayFrom(today, -20)));
    expect((await journal(a, 'visa_case.entry_recorded', manCase)).map((j) => j.detail.to)).toEqual([dayFrom(today, -20)]);

    expect(refusal(await exit(womanCase, dayFrom(today, -21)))).toEqual([422, 'exit_before_entry']);
    expect(refusal(await exit(womanCase, dayFrom(today, 1)))).toEqual([422, 'date_in_future']);
    expect(ok(await exit(womanCase, dayFrom(today, -6)))).toMatchObject({ exited_on: dayFrom(today, -6), warnings: [] });
    // She is out: nothing to chase any more. He is not.
    expect(await openWorkItems(a, 'stay_exceeds_visa', womanCase)).toHaveLength(0);
    expect(await openWorkItems(a, 'stay_exceeds_visa', manCase)).toHaveLength(1);
    expect(refusal(await entry(womanCase, null))).toEqual([422, 'exit_recorded']);
    expect(refusal(await entry(womanCase, dayFrom(today, -5)))).toEqual([422, 'exit_before_entry']);

    const abroad = ok(await a.api.get(`/departures/${depId}/visas/still-abroad`));
    expect(abroad).toMatchObject({ today, total: 2, overstayed: 2, departure: { id: depId, returns_on: dayFrom(today, -6) } });
    expect(abroad.items.map((i: any) => i.visa_case_id)).toEqual([manCase, boyCase]);
    expect(abroad.items[0]).toMatchObject({
      booking_traveller_id: g.man.id, booking_ref: g.bk.booking.ref, first_name: 'Youssef', phone: '+212661000001', visa_no: 'A1',
      entered_on: dayFrom(today, -20), days_since_return: 6, stay_until: dayFrom(today, -10), overstayed: true, days_left: -10,
    });

    // The exit can be corrected, and removed.
    ok(await exit(boyCase, dayFrom(today, -6)));
    ok(await exit(boyCase, null));
    expect((await journal(a, 'visa_case.exit_recorded', boyCase)).map((j) => [j.detail.from, j.detail.to])).toEqual([[null, dayFrom(today, -6)], [dayFrom(today, -6), null]]);
    ok(await exit(manCase, dayFrom(today, -6)));
    expect(ok(await a.api.get(`/departures/${depId}/visas/still-abroad`)).items.map((i: any) => i.visa_case_id)).toEqual([boyCase]);
  });

  it('lists nobody while the group is still supposed to be abroad', async () => {
    const a = await makeAgency();
    const today = await localDate(a);
    const g = await readyGroup(a, { departs_on: dayFrom(today, -3), returns_on: dayFrom(today, 9), status: 'departed' });
    const [manCase] = g.cases;
    for (const to of ['documents_pending', 'ready_to_submit']) ok(await move(a, manCase, { to }));
    ok(await move(a, manCase, { to: 'submitted', submitted_on: dayFrom(today, -20) }));
    ok(await move(a, manCase, { to: 'approved', visa_no: 'B1', issued_on: dayFrom(today, -10), enter_by: dayFrom(today, -5), max_stay_days: 30 }));
    // The window closed two days before the departure: flagged. Once he is in, the window no longer matters.
    expect(await openWorkItems(a, 'enter_by_before_departure', manCase)).toHaveLength(1);
    expect(ok(await a.api.post(`/visa-cases/${manCase}/entry`, { entered_on: dayFrom(today, -3) })).warnings).toEqual([]);
    expect(await openWorkItems(a, 'enter_by_before_departure', manCase)).toHaveLength(0);
    expect(ok(await a.api.get(`/departures/${g.dep.departure.id}/visas/still-abroad`))).toMatchObject({ total: 0, items: [], overstayed: 0 });
  });
});
