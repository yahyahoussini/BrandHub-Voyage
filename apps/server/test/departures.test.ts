// The departure itself: create, read, change, list with head-count and seats left, delete, permissions, isolation.
import { describe, expect, it } from 'vitest';
import { makeAgency, makeBooking, makeDeparture, makePerson, type TestAgency, uniq } from './helpers';
import { addTier, auditActions, day, draftDeparture, refusal, saudiCompanyWithContract, sellableDraft, setStatus } from './departures.fixtures';

const UNKNOWN_ID = '7f1c2a50-0000-4000-8000-000000000001';

/** Turns a confirmed makeBooking file into an option that expires at `expiresAt` (null = no expiry). */
async function makeOption(a: TestAgency, bookingId: string, expiresAt: string | null): Promise<void> {
  await a.tenant((db) => db.exec(`UPDATE booking SET status = 'option', confirmed_at = NULL, option_expires_at = $2 WHERE id = $1`, [bookingId, expiresAt]));
}

describe('departure: create, read, change', () => {
  it('creates a draft with the agency defaults and answers the whole departure', async () => {
    const a = await makeAgency();
    await a.tenant((db) => db.exec(`UPDATE agency SET settings = settings || '{"deposit_percent": 30, "balance_due_days_before": 21}'::jsonb WHERE id = $1`, [a.agencyId]));
    const res = await a.api.post('/departures', {
      kind: 'umrah', code: 'omra-ram-27', title: 'Omra Ramadan 2027', title_ar: 'عمرة رمضان', destination_country: 'sa', season_label: '1448',
      departs_on: day(60), returns_on: day(74), capacity: 45, min_pax: 20,
      cancellation_policy: [{ days_before: 7, percent: 100 }, { days_before: 30, percent: 25 }, { days_before: 15, percent: 50 }],
      visa_deadline: day(40), notes: '',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      kind: 'umrah', code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', status: 'draft', destination_country: 'SA', nights: 14, capacity: 45, currency: 'MAD',
      deposit_percent: 30, balance_due_days_before: 21, visa_deadline: day(40), notes: null, branch_id: null, created_by: a.ownerId,
      saudi_company: null, nusuk_contract: null, tiers: [], stays: [], flights: [], prices: [], extras: [], inventory: [], staff: [],
    });
    // The scale is stored furthest step first, whatever order it was typed in.
    expect(res.body.cancellation_policy.map((s: any) => s.days_before)).toEqual([30, 15, 7]);
    expect(res.body.summary).toMatchObject({ capacity: 45, pax_confirmed: 0, beds_confirmed: 0, beds_option_held: 0, seats_left: 45, sold_minor: 0 });
    expect(res.body.readiness.can_open).toBe(false);

    const read = await a.api.get(`/departures/${res.body.id}`);
    expect(read.status).toBe(200);
    expect(read.body).toEqual(res.body);
    expect(await auditActions(a, res.body.id)).toEqual(['departure.created']);
  });

  it('changes only what is sent and writes the journal once per real change', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a, { cancellation_policy: [{ days_before: 30, percent: 25 }] });
    const patched = await a.api.patch(`/departures/${dep.id}`, { title: 'Omra Chaabane', capacity: 50, description: 'Programme complet' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ title: 'Omra Chaabane', capacity: 50, description: 'Programme complet', code: dep.code, departs_on: dep.departs_on, kind: 'umrah' });
    // Sending the same values again changes nothing and writes nothing.
    const same = await a.api.patch(`/departures/${dep.id}`, { title: 'Omra Chaabane', capacity: 50, cancellation_policy: [{ percent: 25, days_before: 30 }] });
    expect(same.status).toBe(200);
    expect(await auditActions(a, dep.id)).toEqual(['departure.created', 'departure.updated']);
    const journal = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.updated'`, [dep.id]));
    expect(journal.detail.changed.sort()).toEqual(['capacity', 'description', 'title']);
  });

  it('refuses invalid input', async () => {
    const a = await makeAgency();
    const base = { kind: 'umrah', code: 'X1', title: 'X', departs_on: day(60), returns_on: day(70) };
    expect(refusal(await a.api.post('/departures', { ...base, kind: 'hajj' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/departures', { ...base, code: 'deux mots' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/departures', { ...base, departs_on: '2027-02-30' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/departures', { ...base, status: 'open' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/departures', { ...base, capacity: -1 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/departures', { ...base, deposit_percent: 101 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/departures', { kind: 'umrah', code: 'X1', title: 'X' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/departures/not-a-uuid'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get(`/departures/${UNKNOWN_ID}`))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.get('/departures?status=open,sold'))).toEqual([400, 'validation']);
  });

  it('says no with a code for each broken rule', async () => {
    const a = await makeAgency();
    const base = { kind: 'umrah', code: 'R1', title: 'Règles', departs_on: day(60), returns_on: day(70) };
    const post = async (over: Record<string, unknown>) => refusal(await a.api.post('/departures', { ...base, code: uniq('r'), ...over }));
    expect(await post({ returns_on: day(59) })).toEqual([422, 'bad_dates']);
    expect(await post({ capacity: 10, min_pax: 11 })).toEqual([422, 'min_pax_over_capacity']);
    expect(await post({ visa_deadline: day(61) })).toEqual([422, 'deadline_after_departure']);
    expect(await post({ documents_deadline: day(61) })).toEqual([422, 'deadline_after_departure']);
    expect(await post({ cancellation_policy: [{ days_before: 30, percent: 25 }, { days_before: 30, percent: 50 }] })).toEqual([422, 'bad_cancellation_policy']);
    expect(await post({ branch_id: UNKNOWN_ID })).toEqual([404, 'not_found']);

    const first = await a.api.post('/departures', base);
    expect(first.status).toBe(200);
    // The code is the same once in capitals.
    expect(refusal(await a.api.post('/departures', { ...base, code: 'r1' }))).toEqual([409, 'duplicate']);
    const other = await draftDeparture(a);
    expect(refusal(await a.api.patch(`/departures/${other.id}`, { code: 'R1' }))).toEqual([409, 'duplicate']);
    expect(refusal(await a.api.patch(`/departures/${other.id}`, { returns_on: day(10) }))).toEqual([422, 'bad_dates']);
    expect(refusal(await a.api.patch(`/departures/${other.id}`, { visa_deadline: day(61) }))).toEqual([422, 'deadline_after_departure']);
  });

  it('keeps the Saudi company and the Nusuk contract consistent', async () => {
    const a = await makeAgency();
    const { company, contract } = await saudiCompanyWithContract(a);
    const { company: otherCompany, contract: otherContract } = await saudiCompanyWithContract(a);
    const hotelSupplier = await a.tenant((db) => db.insert('supplier', { kind: 'hotel', name: 'Hôtelier Test' }));
    const general = await a.tenant((db) => db.insert('supplier_contract', { supplier_id: company.id, kind: 'general' }));

    // Choosing the contract chooses its company.
    const dep = await draftDeparture(a, { nusuk_contract_id: contract.id });
    expect(dep).toMatchObject({ saudi_company_id: company.id, nusuk_contract_id: contract.id });
    expect(dep.saudi_company).toMatchObject({ id: company.id, name: company.name });
    expect(dep.nusuk_contract).toMatchObject({ id: contract.id, status: 'active', starts_on: contract.starts_on });

    const patch = (body: Record<string, unknown>) => a.api.patch(`/departures/${dep.id}`, body);
    expect(refusal(await patch({ saudi_company_id: hotelSupplier.id }))).toEqual([422, 'not_saudi_company']);
    expect(refusal(await patch({ nusuk_contract_id: general.id }))).toEqual([422, 'not_nusuk_contract']);
    expect(refusal(await patch({ saudi_company_id: company.id, nusuk_contract_id: otherContract.id }))).toEqual([422, 'contract_other_company']);
    expect(refusal(await patch({ saudi_company_id: UNKNOWN_ID }))).toEqual([404, 'not_found']);
    expect(refusal(await patch({ nusuk_contract_id: UNKNOWN_ID }))).toEqual([404, 'not_found']);

    // Changing the company drops the contract of the previous one.
    expect((await patch({ saudi_company_id: otherCompany.id })).body).toMatchObject({ saudi_company_id: otherCompany.id, nusuk_contract_id: null, nusuk_contract: null });
    // Choosing another company's contract moves the company with it.
    expect((await patch({ nusuk_contract_id: contract.id })).body).toMatchObject({ saudi_company_id: company.id, nusuk_contract_id: contract.id });
    // Clearing the company clears its contract.
    expect((await patch({ saudi_company_id: null })).body).toMatchObject({ saudi_company_id: null, nusuk_contract_id: null });

    await a.tenant((db) => db.exec('UPDATE supplier SET is_active = false WHERE id = $1', [otherCompany.id]));
    expect(refusal(await patch({ saudi_company_id: otherCompany.id }))).toEqual([422, 'supplier_archived']);

    // An organised trip has neither; turning an Umrah into one clears them.
    expect(refusal(await a.api.post('/departures', { kind: 'organised_tour', code: 'TUR1', title: 'Istanbul', departs_on: day(30), returns_on: day(37), saudi_company_id: company.id }))).toEqual([422, 'umrah_only']);
    await patch({ nusuk_contract_id: contract.id });
    expect((await patch({ kind: 'organised_tour' })).body).toMatchObject({ kind: 'organised_tour', saudi_company_id: null, nusuk_contract_id: null });
    expect(refusal(await patch({ nusuk_contract_id: contract.id }))).toEqual([422, 'umrah_only']);
  });

  it('protects what files and stays already rely on', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const id = dep.departure.id;
    await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'F' }]);

    expect(refusal(await a.api.patch(`/departures/${id}`, { currency: 'EUR' }))).toEqual([422, 'has_bookings']);
    expect(refusal(await a.api.patch(`/departures/${id}`, { kind: 'organised_tour' }))).toEqual([422, 'has_bookings']);
    const tooSmall = await a.api.patch(`/departures/${id}`, { capacity: 1 });
    expect(refusal(tooSmall)).toEqual([422, 'capacity_below_sold']);
    expect(tooSmall.body.error.details).toMatchObject({ held: 2, capacity: 1 });
    expect((await a.api.patch(`/departures/${id}`, { capacity: 2 })).status).toBe(200);
    // An open departure keeps what it needs to sell.
    expect(refusal(await a.api.patch(`/departures/${id}`, { capacity: null }))).toEqual([422, 'not_ready']);

    // Stays must stay inside the trip: the Madinah stay ends on the return day.
    const shorter = await a.api.patch(`/departures/${id}`, { returns_on: dep.stays[1].check_in });
    expect(refusal(shorter)).toEqual([422, 'stay_outside_trip']);
    expect(shorter.body.error.details.stays.map((s: any) => s.id)).toEqual([dep.stays[1].id]);

    // A cancelled or completed departure is a record: nothing changes any more.
    const done = await makeDeparture(a, { status: 'completed' });
    expect(refusal(await a.api.patch(`/departures/${done.departure.id}`, { title: 'X' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${done.departure.id}/tiers`, { code: 'VIP', name: 'VIP' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.put(`/departures/${done.departure.id}/prices`, { cells: [] }))).toEqual([422, 'departure_locked']);
  });
});

describe('departure: list, head-count and seats left', () => {
  it('filters by kind, status, dates and text, and sorts by departure date', async () => {
    const a = await makeAgency();
    const near = await draftDeparture(a, { code: 'OMRA-A', title: 'Omra Rajab', departs_on: day(20), returns_on: day(30) });
    const far = await draftDeparture(a, { code: 'OMRA-B', title: 'Omra Ramadan', departs_on: day(90), returns_on: day(104) });
    const tour = await draftDeparture(a, { kind: 'organised_tour', code: 'IST-1', title: 'Istanbul printemps', departs_on: day(45), returns_on: day(52) });
    const { departure: open } = await sellableDraft(a, { code: 'OMRA-C', title: 'Omra Chaabane', departs_on: day(60), returns_on: day(70) });
    expect((await setStatus(a, open.id, 'open')).status).toBe(200);

    const codes = async (query: string) => (await a.api.get(`/departures${query}`)).body.items.map((d: any) => d.code);
    expect(await codes('')).toEqual(['OMRA-B', 'OMRA-C', 'IST-1', 'OMRA-A']);
    expect(await codes('?order=asc')).toEqual(['OMRA-A', 'IST-1', 'OMRA-C', 'OMRA-B']);
    expect(await codes('?kind=organised_tour')).toEqual(['IST-1']);
    expect(await codes('?status=open')).toEqual(['OMRA-C']);
    expect(await codes('?status=draft,open&kind=umrah&order=asc')).toEqual(['OMRA-A', 'OMRA-C', 'OMRA-B']);
    expect(await codes(`?from=${day(45)}&to=${day(60)}&order=asc`)).toEqual(['IST-1', 'OMRA-C']);
    expect(await codes('?q=omra-b')).toEqual(['OMRA-B']);
    expect(await codes('?q=istanbul')).toEqual(['IST-1']);
    expect(await codes('?q=%25')).toEqual([]);
    const page = await a.api.get('/departures?limit=2&offset=1&order=asc');
    expect(page.body.total).toBe(4);
    expect(page.body.items.map((d: any) => d.id)).toEqual([tour.id, open.id]);

    const listed = (await a.api.get('/departures?q=OMRA-C')).body.items[0];
    expect(listed).toMatchObject({ id: open.id, status: 'open', capacity: 40, seats_left: 40, pax_confirmed: 0, tier_count: 1, price_from_minor: 1_800_000, nights: 10 });
    expect((await a.api.get('/departures?q=OMRA-A')).body.items[0]).toMatchObject({ id: near.id, tier_count: 0, price_from_minor: null });
    expect(far.status).toBe('draft');
  });

  it('counts seats left from confirmed beds and unexpired options', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a); // capacity 45
    const id = dep.departure.id;
    const summary = async () => (await a.api.get(`/departures/${id}`)).body.summary;
    expect(await summary()).toMatchObject({ capacity: 45, seats_left: 45, beds_confirmed: 0, beds_option_held: 0 });

    // Confirmed: two adults in beds and an infant without one. The infant travels but takes no place.
    const confirmed = await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'F' }, { pax_type: 'infant', birth_date: '2026-03-01' }]);
    expect(await summary()).toMatchObject({ pax_confirmed: 3, beds_confirmed: 2, bookings_confirmed: 1, beds_option_held: 0, seats_left: 43, sold_minor: confirmed.booking.total_minor });

    // An option that still holds: three more beds.
    const option = await makeBooking(a, dep, [{}, {}, {}]);
    await makeOption(a, option.booking.id, new Date(Date.now() + 3_600_000).toISOString());
    expect(await summary()).toMatchObject({ pax_confirmed: 3, pax_option: 3, beds_confirmed: 2, beds_option_held: 3, seats_left: 40 });

    // An expired option, an option without expiry and a quote hold nothing.
    const expired = await makeBooking(a, dep, [{}, {}]);
    await makeOption(a, expired.booking.id, new Date(Date.now() - 60_000).toISOString());
    const open = await makeBooking(a, dep, [{}]);
    await makeOption(a, open.booking.id, null);
    const quote = await makeBooking(a, dep, [{}, {}, {}, {}]);
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'quote', confirmed_at = NULL WHERE id = $1`, [quote.booking.id]));
    expect(await summary()).toMatchObject({ beds_confirmed: 2, beds_option_held: 3, pax_option: 6, pax_quote: 4, seats_left: 40 });

    // A cancelled traveller gives the bed back; a cancelled file gives all of them back.
    await a.tenant((db) => db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [option.travellers[0].id]));
    expect(await summary()).toMatchObject({ beds_option_held: 2, seats_left: 41 });
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [confirmed.booking.id]));
    expect(await summary()).toMatchObject({ pax_confirmed: 0, beds_confirmed: 0, beds_option_held: 2, seats_left: 43 });

    // The list carries the same numbers.
    const listed = (await a.api.get(`/departures?q=${dep.departure.code}`)).body.items[0];
    expect(listed).toMatchObject({ id, capacity: 45, beds_confirmed: 0, beds_option_held: 2, seats_left: 43, pax_option: 5, pax_quote: 4 });

    // Never below zero, and unknown without a capacity.
    await a.tenant((db) => db.exec('UPDATE departure SET capacity = 1 WHERE id = $1', [id]));
    expect((await summary()).seats_left).toBe(0);
    await a.tenant((db) => db.exec('UPDATE departure SET capacity = NULL WHERE id = $1', [id]));
    expect((await summary()).seats_left).toBeNull();
  });
});

describe('departure: delete', () => {
  it('deletes a draft without files, with everything it is made of', async () => {
    const a = await makeAgency();
    const { departure, tier } = await sellableDraft(a);
    const stay = await a.api.post(`/departures/${departure.id}/stays`, { city: 'Makkah', check_in: departure.departs_on, check_out: departure.returns_on });
    expect(stay.status).toBe(200);
    expect((await a.api.del(`/departures/${departure.id}`)).body).toEqual({ ok: true });
    expect(refusal(await a.api.get(`/departures/${departure.id}`))).toEqual([404, 'not_found']);
    const left = await a.tenant((db) =>
      db.one('SELECT (SELECT count(*)::int FROM departure_tier WHERE id = $1) AS tiers, (SELECT count(*)::int FROM departure_stay WHERE id = $2) AS stays, (SELECT count(*)::int FROM departure_price WHERE tier_id = $1) AS prices', [tier.id, stay.body.id]),
    );
    expect(left).toEqual({ tiers: 0, stays: 0, prices: 0 });
    expect((await auditActions(a, departure.id)).at(-1)).toBe('departure.deleted');
  });

  it('refuses to delete anything else', async () => {
    const a = await makeAgency();
    const open = await makeDeparture(a);
    const notDraft = await a.api.del(`/departures/${open.departure.id}`);
    expect(refusal(notDraft)).toEqual([422, 'bad_status']);
    expect(notDraft.body.error.details).toEqual({ status: 'open' });

    // A draft that already has a file, even a cancelled one.
    const withFile = await makeDeparture(a, { status: 'draft' });
    const file = await makeBooking(a, withFile, [{}]);
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [file.booking.id]));
    expect(refusal(await a.api.del(`/departures/${withFile.departure.id}`))).toEqual([422, 'has_bookings']);

    // A draft a lead is interested in.
    const wanted = await draftDeparture(a);
    await a.tenant((db) => db.insert('lead', { full_name: 'Khadija Bennani', departure_id: wanted.id }));
    expect(refusal(await a.api.del(`/departures/${wanted.id}`))).toEqual([422, 'departure_in_use']);
    expect((await a.api.get(`/departures/${wanted.id}`)).status).toBe(200);
  });
});

describe('departure: permissions, branches and isolation', () => {
  it('lets a sales agent read but not write', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const id = dep.departure.id;
    const agent = await a.userWithRole('sales_agent');
    for (const url of ['/departures', `/departures/${id}`, `/departures/${id}/prices`, `/departures/${id}/tiers`, `/departures/${id}/stays`, `/departures/${id}/flights`, `/departures/${id}/extras`, `/departures/${id}/inventory`, `/departures/${id}/staff`]) {
      expect((await agent.api.get(url)).status, url).toBe(200);
    }
    const tier = dep.tiers[0].id;
    const stay = dep.stays[0].id;
    const writes: Array<[string, () => Promise<{ status: number }>]> = [
      ['POST /departures', () => agent.api.post('/departures', { kind: 'umrah', code: 'X', title: 'X', departs_on: day(10), returns_on: day(20) })],
      ['PATCH /departures/:id', () => agent.api.patch(`/departures/${id}`, { title: 'X' })],
      ['DELETE /departures/:id', () => agent.api.del(`/departures/${id}`)],
      ['POST tiers', () => agent.api.post(`/departures/${id}/tiers`, { code: 'VIP', name: 'VIP' })],
      ['PATCH tier', () => agent.api.patch(`/departures/${id}/tiers/${tier}`, { name: 'X' })],
      ['DELETE tier', () => agent.api.del(`/departures/${id}/tiers/${tier}`)],
      ['POST stays', () => agent.api.post(`/departures/${id}/stays`, { city: 'Jeddah', check_in: day(60), check_out: day(61) })],
      ['PATCH stay', () => agent.api.patch(`/departures/${id}/stays/${stay}`, { notes: 'X' })],
      ['reorder stays', () => agent.api.post(`/departures/${id}/stays/reorder`, { ids: [stay] })],
      ['DELETE stay', () => agent.api.del(`/departures/${id}/stays/${stay}`)],
      ['POST flights', () => agent.api.post(`/departures/${id}/flights`, { direction: 'outbound', from_airport: 'CMN', to_airport: 'JED' })],
      ['PATCH flight', () => agent.api.patch(`/departures/${id}/flights/${UNKNOWN_ID}`, { notes: 'X' })],
      ['DELETE flight', () => agent.api.del(`/departures/${id}/flights/${UNKNOWN_ID}`)],
      ['PUT prices', () => agent.api.put(`/departures/${id}/prices`, { cells: [] })],
      ['PATCH prices', () => agent.api.patch(`/departures/${id}/prices`, { tier_id: tier, pax_type: 'adult', occupancy: 2, price_minor: 1 })],
      ['POST extras', () => agent.api.post(`/departures/${id}/extras`, { name: 'Fauteuil roulant' })],
      ['PATCH extra', () => agent.api.patch(`/departures/${id}/extras/${UNKNOWN_ID}`, { name: 'X' })],
      ['DELETE extra', () => agent.api.del(`/departures/${id}/extras/${UNKNOWN_ID}`)],
      ['PUT inventory', () => agent.api.put(`/departures/${id}/inventory`, { items: [] })],
      ['POST staff', () => agent.api.post(`/departures/${id}/staff`, { role: 'guide', full_name: 'X' })],
      ['PATCH staff', () => agent.api.patch(`/departures/${id}/staff/${UNKNOWN_ID}`, { notes: 'X' })],
      ['DELETE staff', () => agent.api.del(`/departures/${id}/staff/${UNKNOWN_ID}`)],
      ['POST status', () => agent.api.post(`/departures/${id}/status`, { to: 'closed' })],
      ['POST duplicate', () => agent.api.post(`/departures/${id}/duplicate`, { code: 'COPIE', departs_on: day(120) })],
      ['POST reschedule', () => agent.api.post(`/departures/${id}/reschedule`, { departs_on: day(61) })],
    ];
    for (const [label, call] of writes) expect((await call()).status, label).toBe(403);
    expect((await a.api.get(`/departures/${id}`)).body).toMatchObject({ title: dep.departure.title, status: 'open' });

    // Without departures.read, nothing at all.
    await a.tenant((db) => db.insert('role', { code: 'crm_only', name: 'CRM seul', permissions: ['crm.read'] }));
    const outsider = await a.userWithRole('crm_only');
    for (const url of ['/departures', `/departures/${id}`, `/departures/${id}/prices`]) expect((await outsider.api.get(url)).status, url).toBe(403);
  });

  it('shows a branch-limited user only departures of their branches and agency-wide ones', async () => {
    const a = await makeAgency();
    const otherBranch = await a.tenant((db) => db.insert('branch', { code: 'RBA', name: 'Rabat' }));
    const mine = await draftDeparture(a, { code: 'CASA-1', branch_id: a.branchId });
    const theirs = await draftDeparture(a, { code: 'RABAT-1', branch_id: otherBranch.id });
    const shared = await draftDeparture(a, { code: 'TOUS-1' });

    await a.tenant((db) => db.insert('role', { code: 'ops_local', name: 'Opérations agence', permissions: ['departures.read', 'departures.write'] }));
    const local = await a.userWithRole('ops_local', { branchId: a.branchId });
    expect((await local.api.get('/departures?order=asc')).body.items.map((d: any) => d.code).sort()).toEqual(['CASA-1', 'TOUS-1']);
    expect((await local.api.get(`/departures/${mine.id}`)).status).toBe(200);
    expect((await local.api.get(`/departures/${shared.id}`)).status).toBe(200);
    expect(refusal(await local.api.get(`/departures/${theirs.id}`))).toEqual([404, 'not_found']);
    expect(refusal(await local.api.patch(`/departures/${theirs.id}`, { title: 'X' }))).toEqual([404, 'not_found']);
    expect(refusal(await local.api.post(`/departures/${theirs.id}/tiers`, { code: 'ECO', name: 'Éco' }))).toEqual([404, 'not_found']);
    // They cannot file a departure under a branch they do not work in.
    expect(refusal(await local.api.patch(`/departures/${mine.id}`, { branch_id: otherBranch.id }))).toEqual([422, 'branch_not_allowed']);
    expect(refusal(await local.api.post('/departures', { kind: 'umrah', code: 'RABAT-2', title: 'X', departs_on: day(10), returns_on: day(20), branch_id: otherBranch.id }))).toEqual([422, 'branch_not_allowed']);
    expect((await a.api.get(`/departures?branch_id=${otherBranch.id}`)).body.items.map((d: any) => d.code)).toEqual(['RABAT-1']);
  });

  it('keeps one agency out of another agency departures and catalogue', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const dep = await makeDeparture(a);
    const id = dep.departure.id;
    const { company, contract } = await saudiCompanyWithContract(a);
    const person = await makePerson(a);
    const service = await a.tenant((db) => db.insert('service_catalog', { kind: 'excursion', name: 'Ziyara A' }));

    expect((await b.api.get('/departures')).body.total).toBe(0);
    for (const url of [`/departures/${id}`, `/departures/${id}/prices`, `/departures/${id}/tiers`, `/departures/${id}/extras`, `/departures/${id}/inventory`, `/departures/${id}/staff`]) {
      expect(refusal(await b.api.get(url)), url).toEqual([404, 'not_found']);
    }
    expect(refusal(await b.api.patch(`/departures/${id}`, { title: 'X' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.del(`/departures/${id}`))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${id}/status`, { to: 'closed' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${id}/duplicate`, { code: 'VOL', departs_on: day(100) }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${id}/tiers`, { code: 'VIP', name: 'VIP' }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.put(`/departures/${id}/prices`, { cells: [] }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.patch(`/departures/${id}/tiers/${dep.tiers[0].id}`, { name: 'X' }))).toEqual([404, 'not_found']);

    // Agency B's own departure cannot be wired to agency A's records, although the foreign keys alone would accept them.
    const own = await draftDeparture(b);
    const ownTier = await addTier(b, own.id);
    expect(refusal(await b.api.patch(`/departures/${own.id}`, { saudi_company_id: company.id }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.patch(`/departures/${own.id}`, { nusuk_contract_id: contract.id }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.patch(`/departures/${own.id}`, { branch_id: a.branchId }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${own.id}/stays`, { hotel_id: dep.hotelMakkah.id, check_in: own.departs_on, check_out: own.returns_on }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${own.id}/stays`, { city: 'Makkah', tier_id: dep.tiers[0].id, check_in: own.departs_on, check_out: own.returns_on }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${own.id}/flights`, { direction: 'outbound', from_airport: 'CMN', to_airport: 'JED', airline_supplier_id: company.id }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${own.id}/extras`, { service_catalog_id: service.id }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${own.id}/staff`, { role: 'guide', user_id: a.ownerId }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.post(`/departures/${own.id}/staff`, { role: 'guide', person_id: person.id }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.put(`/departures/${own.id}/prices`, { cells: [{ tier_id: dep.tiers[0].id, pax_type: 'adult', occupancy: 2, price_minor: 100 }] }))).toEqual([404, 'not_found']);
    expect(refusal(await b.api.put(`/departures/${own.id}/inventory`, { items: [{ stay_id: dep.stays[0].id, room_capacity: 4, rooms_count: 2 }] }))).toEqual([404, 'not_found']);
    // A part reached through the wrong departure is not found either.
    expect(refusal(await a.api.patch(`/departures/${id}/tiers/${ownTier.id}`, { name: 'X' }))).toEqual([404, 'not_found']);
    // The same code is free in another agency.
    expect((await b.api.post('/departures', { kind: 'umrah', code: dep.departure.code, title: 'Même code', departs_on: day(10), returns_on: day(20) })).status).toBe(200);
    expect((await a.api.get(`/departures/${id}`)).body.title).toBe(dep.departure.title);
  });
});
