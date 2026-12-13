// The life of a departure (status machine, readiness), duplicating one for the next season, moving one to another day.
import { describe, expect, it } from 'vitest';
import { makeAgency, makeBooking, makeDeparture, makePerson, type TestAgency } from './helpers';
import { addTier, at, auditActions, day, draftDeparture, refusal, saudiCompanyWithContract, sellableDraft, setStatus } from './departures.fixtures';

const UNKNOWN_ID = '7f1c2a50-0000-4000-8000-000000000002';
const DAY_MS = 86_400_000;

/** 'YYYY-MM-DD' moved by a number of days. */
function plus(isoDay: string, days: number): string {
  return new Date(Date.parse(`${isoDay}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The same instant a number of 24-hour days later, as the API answers it. */
function later(instant: string, days: number): string {
  return new Date(Date.parse(instant) + days * DAY_MS).toISOString();
}

const iso = (instant: string | null): string | null => (instant === null ? null : new Date(instant).toISOString());

async function readiness(a: TestAgency, id: string): Promise<{ can_open: boolean; complete: boolean; items: Array<{ code: string; ok: boolean; blocking: boolean; message: string }> }> {
  const res = await a.api.get(`/departures/${id}`);
  expect(res.status).toBe(200);
  return res.body.readiness;
}

const okCodes = (r: { items: Array<{ code: string; ok: boolean }> }): string[] => r.items.filter((i) => i.ok).map((i) => i.code);
const item = (r: { items: Array<{ code: string; ok: boolean; message: string }> }, code: string) => r.items.find((i) => i.code === code)!;

async function cancelFile(a: TestAgency, bookingId: string): Promise<void> {
  await a.tenant((db) => db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [bookingId]));
}

describe('readiness', () => {
  it('reports what an Umrah departure still lacks, item by item', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a); // day(60) → day(74), 40 places
    const id = dep.id;

    const empty = await readiness(a, id);
    expect(empty.items.map((i) => [i.code, i.ok, i.blocking])).toEqual([
      ['tiers', false, true],
      ['prices', false, true],
      ['capacity', true, true],
      ['prices_every_tier', false, false],
      ['stays', false, false],
      ['flights', false, false],
      ['inventory', false, false],
      ['saudi_company', false, false],
      ['nusuk_contract', false, false],
      ['visa_deadline', false, false],
    ]);
    expect(empty).toMatchObject({ can_open: false, complete: false });
    expect(empty.items.every((i) => typeof i.message === 'string' && i.message.length > 0)).toBe(true);

    // Tiers and prices.
    const eco = await addTier(a, id, 'ECO', 'Économique');
    const conf = await addTier(a, id, 'CONF', 'Confort');
    await a.api.patch(`/departures/${id}/prices`, { tier_id: eco.id, pax_type: 'adult', occupancy: 4, price_minor: 1_800_000 });
    let r = await readiness(a, id);
    expect(r).toMatchObject({ can_open: true, complete: false });
    expect(okCodes(r)).toEqual(['tiers', 'prices', 'capacity']);
    expect(item(r, 'prices_every_tier').message).toBe('No adult price for: CONF.');
    // A child price alone does not make a tier sellable.
    await a.api.patch(`/departures/${id}/prices`, { tier_id: conf.id, pax_type: 'infant', occupancy: 0, price_minor: 350_000 });
    expect(item(await readiness(a, id), 'prices_every_tier').ok).toBe(false);
    await a.api.patch(`/departures/${id}/prices`, { tier_id: conf.id, pax_type: 'adult', occupancy: 2, price_minor: 2_300_000 });
    expect(item(await readiness(a, id), 'prices_every_tier').ok).toBe(true);

    // Stays must cover every night, for every tier.
    const makkah = (await a.api.post(`/departures/${id}/stays`, { city: 'Makkah', check_in: day(60), check_out: day(70) })).body;
    r = await readiness(a, id);
    expect(item(r, 'stays')).toMatchObject({ ok: false, message: `No stay for the night of ${day(70)} (ECO), ${day(70)} (CONF).` });
    const madinahEco = (await a.api.post(`/departures/${id}/stays`, { tier_id: eco.id, city: 'Madinah', check_in: day(70), check_out: day(74) })).body;
    expect(item(await readiness(a, id), 'stays').message).toBe(`No stay for the night of ${day(70)} (CONF).`);
    const madinahConf = (await a.api.post(`/departures/${id}/stays`, { tier_id: conf.id, city: 'Madinah', check_in: day(70), check_out: day(74) })).body;
    expect(item(await readiness(a, id), 'stays')).toMatchObject({ ok: true, message: 'Stays cover every night of the trip.' });

    // Flights both ways.
    await a.api.post(`/departures/${id}/flights`, { direction: 'outbound', from_airport: 'CMN', to_airport: 'JED', departs_at: at(60, 8) });
    await a.api.post(`/departures/${id}/flights`, { direction: 'internal', from_airport: 'JED', to_airport: 'MED' });
    expect(item(await readiness(a, id), 'flights')).toMatchObject({ ok: false, message: 'Missing flight: return.' });
    await a.api.post(`/departures/${id}/flights`, { direction: 'return', from_airport: 'MED', to_airport: 'CMN', departs_at: at(74, 20) });
    expect(item(await readiness(a, id), 'flights').ok).toBe(true);

    // Rooms held for every stay; rooms handed back no longer count.
    const rooms = (stayId: string, released = 0) => ({ stay_id: stayId, room_capacity: 4, rooms_count: 5, rooms_released: released });
    await a.api.put(`/departures/${id}/inventory`, { items: [rooms(makkah.id), rooms(madinahEco.id), rooms(madinahConf.id, 5)] });
    expect(item(await readiness(a, id), 'inventory')).toMatchObject({ ok: false, message: `No rooms held for: Madinah (${day(70)}).` });
    await a.api.put(`/departures/${id}/inventory`, { items: [rooms(makkah.id), rooms(madinahEco.id), rooms(madinahConf.id, 4)] });
    expect(item(await readiness(a, id), 'inventory').ok).toBe(true);

    // Umrah: the Saudi company, a Nusuk contract valid on the travel dates, the visa deadline.
    const short = await saudiCompanyWithContract(a, -30, 65); // ends before the return
    expect((await a.api.patch(`/departures/${id}`, { nusuk_contract_id: short.contract.id })).status).toBe(200);
    r = await readiness(a, id);
    expect(item(r, 'saudi_company').ok).toBe(true);
    expect(item(r, 'nusuk_contract')).toMatchObject({ ok: false, message: `The Nusuk contract (${day(-30)} to ${day(65)}) does not cover the travel dates.` });
    const good = await saudiCompanyWithContract(a, -30, 300);
    await a.api.patch(`/departures/${id}`, { nusuk_contract_id: good.contract.id });
    expect(item(await readiness(a, id), 'nusuk_contract')).toMatchObject({ ok: true });
    await a.tenant((db) => db.exec(`UPDATE supplier_contract SET status = 'expired' WHERE id = $1`, [good.contract.id]));
    expect(item(await readiness(a, id), 'nusuk_contract')).toMatchObject({ ok: false, message: 'The Nusuk contract is expired, not active.' });
    await a.tenant((db) => db.exec(`UPDATE supplier_contract SET status = 'active' WHERE id = $1`, [good.contract.id]));
    r = await readiness(a, id);
    expect(r).toMatchObject({ can_open: true, complete: false });
    expect(r.items.filter((i) => !i.ok).map((i) => i.code)).toEqual(['visa_deadline']);
    await a.api.patch(`/departures/${id}`, { visa_deadline: day(40) });
    r = await readiness(a, id);
    expect(r).toMatchObject({ can_open: true, complete: true });
    expect(r.items.every((i) => i.ok)).toBe(true);
  });

  it('asks an organised tour for nothing about Umrah, and never blocks a draft', async () => {
    const a = await makeAgency();
    const tour = await draftDeparture(a, { kind: 'organised_tour', title: 'Circuit Istanbul', capacity: null });
    const r = await readiness(a, tour.id);
    expect(r.items.map((i) => i.code)).toEqual(['tiers', 'prices', 'capacity', 'prices_every_tier', 'stays', 'flights', 'inventory']);
    expect(item(r, 'capacity')).toMatchObject({ ok: false, blocking: true });
    // Nothing is ready, and the draft can still be worked on freely.
    expect(r.can_open).toBe(false);
    expect((await a.api.patch(`/departures/${tour.id}`, { notes: 'À compléter' })).status).toBe(200);
    expect((await a.api.post(`/departures/${tour.id}/tiers`, { code: 'STD', name: 'Standard' })).status).toBe(200);
  });
});

describe('status', () => {
  it('opens only a departure that can be sold', async () => {
    const a = await makeAgency();
    const dep = await draftDeparture(a, { capacity: null });
    const refused = await setStatus(a, dep.id, 'open');
    expect(refusal(refused)).toEqual([422, 'not_ready']);
    expect(refused.body.error.details.missing).toEqual([
      { code: 'tiers', message: 'Add at least one tier (hotel level).' },
      { code: 'prices', message: 'Set at least one adult price.' },
      { code: 'capacity', message: 'Set the number of places (capacity).' },
    ]);

    const tier = await addTier(a, dep.id);
    expect((await setStatus(a, dep.id, 'open')).body.error.details.missing.map((m: any) => m.code)).toEqual(['prices', 'capacity']);
    // A child price is not enough; capacity 0 is not a capacity.
    await a.api.patch(`/departures/${dep.id}/prices`, { tier_id: tier.id, pax_type: 'child_no_bed', occupancy: 0, price_minor: 900_000 });
    await a.api.patch(`/departures/${dep.id}`, { capacity: 0 });
    expect((await setStatus(a, dep.id, 'open')).body.error.details.missing.map((m: any) => m.code)).toEqual(['prices', 'capacity']);
    await a.api.patch(`/departures/${dep.id}/prices`, { tier_id: tier.id, pax_type: 'adult', occupancy: 4, price_minor: 1_800_000 });
    expect((await setStatus(a, dep.id, 'open')).body.error.details.missing.map((m: any) => m.code)).toEqual(['capacity']);
    await a.api.patch(`/departures/${dep.id}`, { capacity: 40 });

    // Stays, flights, rooms and the Umrah items are advice: they do not hold back the opening.
    const opened = await setStatus(a, dep.id, 'open');
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ id: dep.id, status: 'open', readiness: { can_open: true, complete: false } });
    expect(opened.body.tiers).toHaveLength(1);
    expect((await a.api.get(`/departures/${dep.id}`)).body.status).toBe('open');
  });

  it('follows draft → open → closed → departed → completed and nothing else', async () => {
    const a = await makeAgency();
    // A trip that left three days ago and comes back in five.
    const { departure } = await sellableDraft(a, { departs_on: day(-3), returns_on: day(5) });
    const id = departure.id;
    const to = (status: string) => setStatus(a, id, status);

    for (const wrong of ['draft', 'closed', 'departed', 'completed']) expect(refusal(await to(wrong))).toEqual([422, 'bad_status']);
    const jump = await to('closed');
    expect(jump.body.error.details).toEqual({ from: 'draft', to: 'closed', allowed: ['open', 'cancelled'] });
    expect(refusal(await a.api.post(`/departures/${id}/status`, { to: 'archived' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${id}/status`, {}))).toEqual([400, 'validation']);
    expect(refusal(await setStatus(a, UNKNOWN_ID, 'open'))).toEqual([404, 'not_found']);

    expect((await to('open')).body.status).toBe('open');
    for (const wrong of ['draft', 'open', 'departed', 'completed']) expect(refusal(await to(wrong))).toEqual([422, 'bad_status']);
    expect((await to('closed')).body.status).toBe('closed');
    // Closed for sale is not the end: seats that came back can be sold again.
    expect((await to('open')).body.status).toBe('open');
    expect((await to('closed')).body.status).toBe('closed');
    for (const wrong of ['draft', 'closed', 'completed']) expect(refusal(await to(wrong))).toEqual([422, 'bad_status']);

    expect((await to('departed')).body.status).toBe('departed');
    for (const wrong of ['draft', 'open', 'closed', 'departed']) expect(refusal(await to(wrong))).toEqual([422, 'bad_status']);
    expect(refusal(await setStatus(a, id, 'cancelled', 'Trop tard'))).toEqual([422, 'bad_status']);
    // Not completed before the group is back.
    const early = await to('completed');
    expect(refusal(early)).toEqual([422, 'too_early']);
    expect(early.body.error.details).toEqual({ earliest: day(5) });
    // A departed trip is still corrected (a flight changed on the way), though it no longer moves.
    expect((await a.api.patch(`/departures/${id}`, { notes: 'Retour retardé' })).status).toBe(200);
    expect(refusal(await a.api.post(`/departures/${id}/reschedule`, { departs_on: day(-2) }))).toEqual([422, 'bad_status']);

    await a.tenant((db) => db.exec(`UPDATE departure SET returns_on = $2 WHERE id = $1`, [id, day(-1)]));
    const done = await to('completed');
    expect(done.body.status).toBe('completed');
    for (const wrong of ['draft', 'open', 'closed', 'departed', 'completed']) expect(refusal(await to(wrong))).toEqual([422, 'bad_status']);
    expect((await to('open')).body.error.details).toEqual({ from: 'completed', to: 'open', allowed: [] });
    expect(refusal(await setStatus(a, id, 'cancelled', 'Erreur'))).toEqual([422, 'bad_status']);

    // A completed departure is a record: nothing in it changes any more.
    const locked = await a.api.patch(`/departures/${id}`, { notes: 'Après coup' });
    expect(refusal(locked)).toEqual([422, 'departure_locked']);
    expect(locked.body.error.details).toEqual({ status: 'completed' });
    expect(refusal(await a.api.post(`/departures/${id}/tiers`, { code: 'VIP', name: 'VIP' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.put(`/departures/${id}/prices`, { cells: [] }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${id}/extras`, { name: 'Excursion' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.del(`/departures/${id}`))).toEqual([422, 'bad_status']);

    expect((await auditActions(a, id)).filter((x) => !['departure.created', 'departure.tier_added', 'departure.prices_replaced', 'departure.updated'].includes(x))).toEqual([
      'departure.opened', 'departure.closed', 'departure.reopened', 'departure.closed', 'departure.departed', 'departure.completed',
    ]);
    const line = await a.tenant((db) => db.one(`SELECT user_id, detail, summary FROM audit_log WHERE entity_id = $1 AND action = 'departure.reopened'`, [id]));
    expect(line).toMatchObject({ user_id: a.ownerId, detail: { from: 'closed', to: 'open' } });
    expect(line.summary).toContain('closed → open');
  });

  it('does not mark a departure departed before its day', async () => {
    const a = await makeAgency();
    const { departure } = await sellableDraft(a); // leaves in 60 days
    await setStatus(a, departure.id, 'open');
    await setStatus(a, departure.id, 'closed');
    const early = await setStatus(a, departure.id, 'departed');
    expect(refusal(early)).toEqual([422, 'too_early']);
    expect(early.body.error.details).toEqual({ earliest: day(60) });
    expect((await a.api.get(`/departures/${departure.id}`)).body.status).toBe('closed');
  });

  it('cancels with a reason, and never over confirmed files', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a); // open
    const id = dep.departure.id;
    const confirmed = await makeBooking(a, dep, [{}, {}]);
    const other = await makeBooking(a, dep, [{}]);
    const option = await makeBooking(a, dep, [{}]);
    await a.tenant((db) => db.exec(`UPDATE booking SET status = 'option', confirmed_at = NULL, option_expires_at = now() + interval '2 days' WHERE id = $1`, [option.booking.id]));

    expect(refusal(await setStatus(a, id, 'cancelled'))).toEqual([422, 'reason_required']);
    expect(refusal(await a.api.post(`/departures/${id}/status`, { to: 'cancelled', reason: '   ' }))).toEqual([422, 'reason_required']);
    const refused = await setStatus(a, id, 'cancelled', 'Vol annulé par la compagnie');
    expect(refusal(refused)).toEqual([422, 'has_confirmed_bookings']);
    expect(refused.body.error.details).toEqual({ bookings: 2 });
    await cancelFile(a, confirmed.booking.id);
    expect((await setStatus(a, id, 'cancelled', 'Vol annulé par la compagnie')).body.error.details).toEqual({ bookings: 1 });
    expect((await a.api.get(`/departures/${id}`)).body).toMatchObject({ status: 'open', cancelled_at: null, cancel_reason: null });

    // Once every confirmed file is cancelled, the departure can be; an option does not hold it back.
    await cancelFile(a, other.booking.id);
    const cancelled = await setStatus(a, id, 'cancelled', 'Vol annulé par la compagnie');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancel_reason: 'Vol annulé par la compagnie', cancelled_by: a.ownerId });
    expect(Math.abs(Date.parse(cancelled.body.cancelled_at) - Date.now())).toBeLessThan(60_000);
    const line = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.cancelled'`, [id]));
    expect(line.detail).toEqual({ from: 'open', to: 'cancelled', reason: 'Vol annulé par la compagnie', quotes_and_options_left: 1 });

    // Cancelled is final and locked.
    for (const next of ['draft', 'open', 'closed', 'departed', 'completed']) expect(refusal(await setStatus(a, id, next))).toEqual([422, 'bad_status']);
    expect(refusal(await setStatus(a, id, 'cancelled', 'Encore'))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.patch(`/departures/${id}`, { title: 'Autre titre' }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${id}/stays/reorder`, { ids: dep.stays.map((s) => s.id) }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.put(`/departures/${id}/inventory`, { items: [] }))).toEqual([422, 'departure_locked']);
    expect(refusal(await a.api.post(`/departures/${id}/reschedule`, { departs_on: day(90) }))).toEqual([422, 'bad_status']);
    expect(refusal(await a.api.del(`/departures/${id}`))).toEqual([422, 'bad_status']);

    // A draft and a closed departure are cancelled the same way.
    const draft = await draftDeparture(a);
    expect((await setStatus(a, draft.id, 'cancelled', 'Projet abandonné')).body).toMatchObject({ status: 'cancelled', cancel_reason: 'Projet abandonné' });
    const { departure: closed } = await sellableDraft(a);
    await setStatus(a, closed.id, 'open');
    await setStatus(a, closed.id, 'closed');
    expect((await setStatus(a, closed.id, 'cancelled', 'Groupe insuffisant')).body.status).toBe('cancelled');
    expect((await a.api.get('/departures?status=cancelled')).body.items.map((d: any) => d.id).sort()).toEqual([id, draft.id, closed.id].sort());
  });
});

describe('duplicate', () => {
  it('copies everything but the files, every date moved by the same number of days', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a); // open, 45 places, ECO + CONF, Makkah 10 nights + Madinah 4 nights, full grid
    const src = dep.departure;
    const id = src.id;
    const { company, contract } = await saudiCompanyWithContract(a);
    const guide = await makePerson(a, { first_name: 'Rachid', last_name: 'El Fassi' });
    const service = await a.tenant((db) => db.insert('service_catalog', { kind: 'excursion', code: 'ZIY-TAIF', name: 'Ziyara Taïf', default_price_minor: 40000, default_cost_minor: 25000 }));

    // Dress the source: deadlines, Umrah links, a stay per tier in Madinah, rooms, flights, extras, staff, a document requirement, a file.
    expect((await a.api.patch(`/departures/${id}`, {
      title_ar: 'عمرة تجريبية', season_label: 'Ramadan 1448', visa_deadline: plus(src.departs_on, -20), documents_deadline: plus(src.departs_on, -30),
      nusuk_contract_id: contract.id, min_pax: 20, meeting_point: 'Aéroport Mohammed V, terminal 2', inclusions: 'Vols, hôtels, visa', notes: 'Groupe familial',
    })).status).toBe(200);
    expect((await a.api.patch(`/departures/${id}/stays/${dep.stays[1].id}`, { tier_id: dep.tiers[0].id })).status).toBe(200);
    const madinahConf = (await a.api.post(`/departures/${id}/stays`, { tier_id: dep.tiers[1].id, hotel_id: dep.hotelMakkah.id, city: 'Madinah', check_in: plus(src.departs_on, 10), check_out: plus(src.departs_on, 14), meal_plan: 'HB', notes: 'Vue Haram' })).body;
    expect((await a.api.put(`/departures/${id}/inventory`, {
      items: [
        { stay_id: dep.stays[0].id, room_capacity: 4, rooms_count: 10, rooms_released: 2, release_date: plus(src.departs_on, -30), cost_per_night_minor: 60000, notes: 'Rétrocession J-30' },
        { stay_id: dep.stays[0].id, room_capacity: 2, rooms_count: 3 },
        { stay_id: madinahConf.id, room_capacity: 2, rooms_count: 6, release_date: plus(src.departs_on, -21) },
      ],
    })).status).toBe(200);
    const outAt = `${src.departs_on}T08:15:00+00:00`;
    const outArrives = `${src.departs_on}T15:40:00+00:00`;
    const backAt = `${src.returns_on}T21:30:00+00:00`;
    await a.api.post(`/departures/${id}/flights`, { direction: 'outbound', airline_name: 'Atlas Air Test', flight_no: 'AT1250', from_airport: 'CMN', to_airport: 'JED', departs_at: outAt, arrives_at: outArrives, baggage: '2 x 23 kg', pnr: 'GRP7K2', seats_blocked: 45, notes: 'Vol direct' });
    await a.api.post(`/departures/${id}/flights`, { direction: 'return', airline_name: 'Atlas Air Test', flight_no: 'AT1251', from_airport: 'MED', to_airport: 'CMN', departs_at: backAt, pnr: 'GRP7K3' });
    await a.api.post(`/departures/${id}/flights`, { direction: 'internal', from_airport: 'JED', to_airport: 'MED' });
    await a.api.post(`/departures/${id}/extras`, { service_catalog_id: service.id, is_optional: true });
    await a.api.post(`/departures/${id}/extras`, { name: 'Fauteuil roulant', price_minor: 80000, per: 'booking' });
    await a.api.post(`/departures/${id}/staff`, { role: 'group_leader', user_id: a.ownerId });
    await a.api.post(`/departures/${id}/staff`, { role: 'guide', person_id: guide.id, notes: 'Parle arabe et français' });
    await a.api.post(`/departures/${id}/staff`, { role: 'mourchid', full_name: 'Cheikh Abdellah Tazi', phone: '+212 600-000000' });
    await a.tenant(async (db) => {
      await db.insert('document_requirement', { departure_id: id, code: 'passport', label: 'Passeport', label_ar: 'جواز السفر', document_kind: 'passport', min_validity_months: 6, sort_order: 1 });
      await db.insert('document_requirement', { departure_id: id, code: 'mahram', label: 'Attestation mahram', applies_to: 'woman', is_mandatory: false, sort_order: 2 });
      await db.insert('document_requirement', { booking_kind: 'umrah', code: 'photo', label: 'Photo fond blanc' }); // the agency's default, not this departure's
    });
    const file = await makeBooking(a, dep, [{}, {}]);
    const source = (await a.api.get(`/departures/${id}`)).body;
    const sourceGrid = (await a.api.get(`/departures/${id}/prices`)).body;

    const SHIFT = 364;
    const res = await a.api.post(`/departures/${id}/duplicate`, { code: 'omra-1449', departs_on: plus(src.departs_on, SHIFT) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const copy = res.body;

    // The departure: a draft with the same settings, its three dates moved together.
    expect(copy.id).not.toBe(id);
    expect(copy).toMatchObject({
      code: 'OMRA-1449', status: 'draft', kind: 'umrah', title: 'Omra test', title_ar: 'عمرة تجريبية', season_label: 'Ramadan 1448', branch_id: source.branch_id,
      departs_on: plus(src.departs_on, SHIFT), returns_on: plus(src.returns_on, SHIFT),
      visa_deadline: plus(src.departs_on, SHIFT - 20), documents_deadline: plus(src.departs_on, SHIFT - 30),
      capacity: 45, min_pax: 20, currency: source.currency, deposit_percent: 50, balance_due_days_before: 15,
      saudi_company_id: company.id, nusuk_contract_id: contract.id, meeting_point: 'Aéroport Mohammed V, terminal 2', inclusions: 'Vols, hôtels, visa', notes: 'Groupe familial',
      created_by: a.ownerId, cancelled_at: null, cancel_reason: null,
    });
    expect(copy.cancellation_policy).toEqual(source.cancellation_policy);
    expect(copy.saudi_company).toMatchObject({ id: company.id });
    expect(copy.nusuk_contract).toMatchObject({ id: contract.id });

    // Tiers are new rows with the same codes; the grid is the same grid on them.
    expect(copy.tiers.map((t: any) => [t.code, t.name, t.sort_order])).toEqual(source.tiers.map((t: any) => [t.code, t.name, t.sort_order]));
    const sourceTierIds = source.tiers.map((t: any) => t.id);
    expect(copy.tiers.every((t: any) => !sourceTierIds.includes(t.id) && t.departure_id === copy.id)).toBe(true);
    const tierOf = (detail: any, code: string): string => detail.tiers.find((t: any) => t.code === code).id;
    const copyGrid = (await a.api.get(`/departures/${copy.id}/prices`)).body;
    const withoutIds = (grid: any) => grid.tiers.map(({ tier_id: _t, ...rest }: any) => rest);
    expect(copy.prices).toHaveLength(24);
    expect(withoutIds(copyGrid)).toEqual(withoutIds(sourceGrid));
    expect(copyGrid.tiers.map((t: any) => t.tier_id)).toEqual([tierOf(copy, 'ECO'), tierOf(copy, 'CONF')]);

    // Stays: same hotels and nights, dates moved, each on the copy's own tier.
    const stayView = (s: any) => [s.seq, s.city, s.hotel_id, s.check_in, s.check_out, s.nights, s.meal_plan, s.tier_code, s.notes];
    expect(copy.stays.map(stayView)).toEqual(source.stays.map((s: any) => [s.seq, s.city, s.hotel_id, plus(s.check_in, SHIFT), plus(s.check_out, SHIFT), s.nights, s.meal_plan, s.tier_code, s.notes]));
    expect(copy.stays.map(stayView)).toEqual([
      [1, 'Makkah', dep.hotelMakkah.id, plus(src.departs_on, SHIFT), plus(src.departs_on, SHIFT + 10), 10, 'BB', null, null],
      [2, 'Madinah', dep.hotelMadinah.id, plus(src.departs_on, SHIFT + 10), plus(src.departs_on, SHIFT + 14), 4, 'BB', 'ECO', null],
      [3, 'Madinah', dep.hotelMakkah.id, plus(src.departs_on, SHIFT + 10), plus(src.departs_on, SHIFT + 14), 4, 'HB', 'CONF', 'Vue Haram'],
    ]);
    expect(copy.stays.map((s: any) => s.tier_id)).toEqual([null, tierOf(copy, 'ECO'), tierOf(copy, 'CONF')]);

    // Rooms: the same plan on the copy's stays, nothing handed back yet, release dates moved.
    expect(copy.inventory.map((i: any) => [i.stay_id, i.room_capacity, i.rooms_count, i.rooms_released, i.release_date, i.cost_per_night_minor, i.notes])).toEqual([
      [copy.stays[0].id, 2, 3, 0, null, null, null],
      [copy.stays[0].id, 4, 10, 0, plus(src.departs_on, SHIFT - 30), 60000, 'Rétrocession J-30'],
      [copy.stays[2].id, 2, 6, 0, plus(src.departs_on, SHIFT - 21), null, null],
    ]);
    expect(source.inventory.find((i: any) => i.room_capacity === 4).rooms_released).toBe(2);

    // Flights: same flights 364 days later to the minute; the group PNR belongs to the old group.
    expect(copy.flights.map((f: any) => [f.direction, f.seq, f.airline_name, f.flight_no, f.from_airport, f.to_airport, iso(f.departs_at), iso(f.arrives_at), f.baggage, f.seats_blocked, f.pnr, f.notes])).toEqual([
      ['outbound', 1, 'Atlas Air Test', 'AT1250', 'CMN', 'JED', later(outAt, SHIFT), later(outArrives, SHIFT), '2 x 23 kg', 45, null, 'Vol direct'],
      ['internal', 1, null, null, 'JED', 'MED', null, null, null, null, null, null],
      ['return', 1, 'Atlas Air Test', 'AT1251', 'MED', 'CMN', later(backAt, SHIFT), null, null, null, null, null],
    ]);
    expect(source.flights.map((f: any) => f.pnr)).toEqual(['GRP7K2', null, 'GRP7K3']);

    // Extras, staff, document requirements.
    expect(copy.extras.map((e: any) => [e.name, e.price_minor, e.cost_minor, e.per, e.is_optional, e.service_catalog_id, e.sort_order])).toEqual([
      ['Ziyara Taïf', 40000, 25000, 'person', true, service.id, 1],
      ['Fauteuil roulant', 80000, null, 'booking', true, null, 2],
    ]);
    expect(copy.staff.map((s: any) => [s.role, s.display_name, s.user_id, s.person_id, s.phone, s.notes])).toEqual([
      ['group_leader', 'Propriétaire Test', a.ownerId, null, null, null],
      ['mourchid', 'Cheikh Abdellah Tazi', null, null, '+212 600-000000', null],
      ['guide', 'Rachid El Fassi', null, guide.id, null, 'Parle arabe et français'],
    ]);
    const requirements = await a.tenant((db) => db.query('SELECT code, label, label_ar, document_kind, applies_to, is_mandatory, min_validity_months, sort_order, booking_kind FROM document_requirement WHERE departure_id = $1 ORDER BY sort_order', [copy.id]));
    expect(requirements).toEqual([
      { code: 'passport', label: 'Passeport', label_ar: 'جواز السفر', document_kind: 'passport', applies_to: 'all', is_mandatory: true, min_validity_months: 6, sort_order: 1, booking_kind: null },
      { code: 'mahram', label: 'Attestation mahram', label_ar: null, document_kind: null, applies_to: 'woman', is_mandatory: false, min_validity_months: null, sort_order: 2, booking_kind: null },
    ]);

    // No file came along, and the source lost nothing.
    expect(copy.summary).toMatchObject({ capacity: 45, pax_confirmed: 0, beds_confirmed: 0, bookings_confirmed: 0, sold_minor: 0, seats_left: 45 });
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM booking WHERE departure_id = $1', [copy.id]))).toBe(0);
    const after = (await a.api.get(`/departures/${id}`)).body;
    expect(after).toEqual(source);
    expect(after.summary).toMatchObject({ pax_confirmed: 2, bookings_confirmed: 1, seats_left: 43, sold_minor: file.booking.total_minor });
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM document_requirement WHERE departure_id = $1', [id]))).toBe(2);

    expect(await auditActions(a, copy.id)).toEqual(['departure.duplicated']);
    const line = await a.tenant((db) => db.one(`SELECT detail, user_id FROM audit_log WHERE entity_id = $1`, [copy.id]));
    expect(line).toMatchObject({ user_id: a.ownerId, detail: { source_id: id, source_code: src.code, shift_days: SHIFT } });
    // The copy is a draft like any other: it is worked on, opened and listed.
    expect((await setStatus(a, copy.id, 'open')).body.status).toBe('open');
    expect((await a.api.get('/departures?q=omra-1449')).body.items.map((d: any) => d.id)).toEqual([copy.id]);
  });

  it('copies from any status, to an earlier date too, and refuses what cannot be', async () => {
    const a = await makeAgency();
    const { departure, tier } = await sellableDraft(a, { visa_deadline: day(40) }); // day(60) → day(74)
    const id = departure.id;
    await a.api.post(`/departures/${id}/stays`, { tier_id: tier.id, city: 'Makkah', check_in: day(61), check_out: day(73) });
    await setStatus(a, id, 'cancelled', 'Saison reportée');

    // From a cancelled departure, three weeks earlier, with its own title.
    const res = await a.api.post(`/departures/${id}/duplicate`, { code: 'OMRA-BIS', departs_on: day(39), title: 'Omra de printemps' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ code: 'OMRA-BIS', title: 'Omra de printemps', status: 'draft', departs_on: day(39), returns_on: day(53), visa_deadline: day(19), cancelled_at: null, cancelled_by: null, cancel_reason: null });
    expect(res.body.stays.map((s: any) => [s.check_in, s.check_out, s.nights, s.tier_code])).toEqual([[day(40), day(52), 12, 'ECO']]);
    expect(res.body.prices).toHaveLength(1);
    expect((await a.api.get(`/departures/${id}`)).body).toMatchObject({ status: 'cancelled', departs_on: day(60) });

    // The same day is allowed (a second group on the same dates); the same code is not.
    expect((await a.api.post(`/departures/${id}/duplicate`, { code: 'OMRA-TER', departs_on: day(60) })).body).toMatchObject({ departs_on: day(60), returns_on: day(74), visa_deadline: day(40) });
    expect(refusal(await a.api.post(`/departures/${id}/duplicate`, { code: 'omra-bis', departs_on: day(100) }))).toEqual([409, 'duplicate']);
    expect(refusal(await a.api.post(`/departures/${id}/duplicate`, { code: departure.code, departs_on: day(100) }))).toEqual([409, 'duplicate']);
    expect(refusal(await a.api.post(`/departures/${id}/duplicate`, { code: 'OMRA-4' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${id}/duplicate`, { departs_on: day(100) }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${id}/duplicate`, { code: 'OMRA-4', departs_on: '2027-02-30' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${id}/duplicate`, { code: 'OMRA-4', departs_on: day(100), status: 'open' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${UNKNOWN_ID}/duplicate`, { code: 'OMRA-4', departs_on: day(100) }))).toEqual([404, 'not_found']);
    // A refused copy leaves nothing behind.
    expect((await a.api.get('/departures')).body.total).toBe(3);

    // Another agency cannot copy this one's departure, and its codes are its own.
    const b = await makeAgency();
    expect(refusal(await b.api.post(`/departures/${id}/duplicate`, { code: 'OMRA-X', departs_on: day(100) }))).toEqual([404, 'not_found']);
    expect((await draftDeparture(b, { code: 'OMRA-BIS' })).code).toBe('OMRA-BIS');
  });
});

describe('reschedule', () => {
  it('moves the departure with its stays, flights, deadlines and release dates', async () => {
    const a = await makeAgency();
    const { departure } = await sellableDraft(a, { visa_deadline: day(40), documents_deadline: day(35) }); // day(60) → day(74)
    const id = departure.id;
    const stay = (await a.api.post(`/departures/${id}/stays`, { city: 'Makkah', check_in: day(60), check_out: day(74) })).body;
    await a.api.put(`/departures/${id}/inventory`, { items: [{ stay_id: stay.id, room_capacity: 4, rooms_count: 10, rooms_released: 1, release_date: day(30) }, { stay_id: stay.id, room_capacity: 2, rooms_count: 2 }] });
    await a.api.post(`/departures/${id}/flights`, { direction: 'outbound', from_airport: 'CMN', to_airport: 'JED', departs_at: at(60, 8), arrives_at: at(60, 15), pnr: 'GRP7K2' });
    await a.api.post(`/departures/${id}/flights`, { direction: 'return', from_airport: 'JED', to_airport: 'CMN' });

    const moved = await a.api.post(`/departures/${id}/reschedule`, { departs_on: day(67) });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ id, status: 'draft', departs_on: day(67), returns_on: day(81), visa_deadline: day(47), documents_deadline: day(42) });
    expect(moved.body.stays.map((s: any) => [s.id, s.check_in, s.check_out, s.nights])).toEqual([[stay.id, day(67), day(81), 14]]);
    expect(moved.body.flights.map((f: any) => [f.direction, iso(f.departs_at), iso(f.arrives_at), f.pnr])).toEqual([
      ['outbound', later(at(60, 8), 7), later(at(60, 15), 7), 'GRP7K2'],
      ['return', null, null, null],
    ]);
    // Rooms keep what was handed back: it is the same group.
    expect(moved.body.inventory.map((i: any) => [i.room_capacity, i.rooms_released, i.release_date])).toEqual([[2, 0, null], [4, 1, day(37)]]);
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM work_item WHERE entity_id = $1`, [id]))).toBe(0);

    // Backwards works the same; the same day changes nothing and writes nothing.
    const back = await a.api.post(`/departures/${id}/reschedule`, { departs_on: day(55) });
    expect(back.body).toMatchObject({ departs_on: day(55), returns_on: day(69), visa_deadline: day(35), documents_deadline: day(30) });
    expect(back.body.stays[0]).toMatchObject({ check_in: day(55), check_out: day(69) });
    expect(iso(back.body.flights[0].departs_at)).toBe(later(at(60, 8), -5));
    expect((await a.api.post(`/departures/${id}/reschedule`, { departs_on: day(55) })).body).toMatchObject({ departs_on: day(55), returns_on: day(69) });
    expect((await auditActions(a, id)).filter((x) => x === 'departure.rescheduled')).toHaveLength(2);
    const lines = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.rescheduled' ORDER BY id`, [id]));
    expect(lines.map((l) => l.detail)).toEqual([
      { from: day(60), to: day(67), shift_days: 7, open_files: 0 },
      { from: day(67), to: day(55), shift_days: -12, open_files: 0 },
    ]);

    expect(refusal(await a.api.post(`/departures/${id}/reschedule`, {}))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${id}/reschedule`, { departs_on: '15/03/2027' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${id}/reschedule`, { departs_on: day(80), returns_on: day(90) }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/departures/${UNKNOWN_ID}/reschedule`, { departs_on: day(80) }))).toEqual([404, 'not_found']);
  });

  it('asks someone to tell the customers when files are open on the departure', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a); // open
    const id = dep.departure.id;
    const file = await makeBooking(a, dep, [{}, {}]);
    const gone = await makeBooking(a, dep, [{}]);
    await cancelFile(a, gone.booking.id);

    const target = plus(dep.departure.departs_on, 3);
    const moved = await a.api.post(`/departures/${id}/reschedule`, { departs_on: target });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ status: 'open', departs_on: target, returns_on: plus(dep.departure.returns_on, 3) });
    expect(moved.body.stays.map((s: any) => [s.check_in, s.check_out])).toEqual([
      [target, plus(dep.departure.departs_on, 13)],
      [plus(dep.departure.departs_on, 13), plus(dep.departure.returns_on, 3)],
    ]);
    const items = await a.tenant((db) => db.query(`SELECT kind, title, detail, entity_type, entity_id, priority, status, created_by FROM work_item WHERE entity_id = $1`, [id]));
    expect(items).toHaveLength(1);
    const reminder = items[0]!;
    expect(reminder).toMatchObject({ kind: 'departure_rescheduled', entity_type: 'departure', entity_id: id, priority: 'high', status: 'open', created_by: a.ownerId });
    expect(reminder.title).toContain(dep.departure.code);
    expect(reminder.title).toContain(target);
    expect(reminder.detail).toContain('1 dossier(s)');
    const line = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'departure.rescheduled'`, [id]));
    expect(line.detail).toMatchObject({ shift_days: 3, open_files: 1 });

    // The file itself belongs to the bookings module: this module leaves it alone.
    const untouched = await a.tenant((db) => db.get('booking', file.booking.id));
    expect(untouched).toMatchObject({ travel_start: dep.departure.departs_on, travel_end: dep.departure.returns_on, version: file.booking.version });
    // Moving again while the first reminder is still open does not pile up a second one.
    expect((await a.api.post(`/departures/${id}/reschedule`, { departs_on: plus(dep.departure.departs_on, 5) })).status).toBe(200);
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM work_item WHERE entity_id = $1`, [id]))).toBe(1);

    // A closed departure still moves; a departed one does not.
    await setStatus(a, id, 'closed');
    expect((await a.api.post(`/departures/${id}/reschedule`, { departs_on: dep.departure.departs_on })).body.departs_on).toBe(dep.departure.departs_on);
    await a.tenant((db) => db.exec(`UPDATE departure SET status = 'departed' WHERE id = $1`, [id]));
    const refused = await a.api.post(`/departures/${id}/reschedule`, { departs_on: plus(dep.departure.departs_on, 1) });
    expect(refusal(refused)).toEqual([422, 'bad_status']);
    expect(refused.body.error.details).toEqual({ status: 'departed', allowed: ['draft', 'open', 'closed'] });
  });
});
