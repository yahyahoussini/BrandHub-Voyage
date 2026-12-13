// Bookings: the life of a file. Option and confirmation with their seat checks, options that expire, a departure that
// stops selling, cancellation of one traveller and of the whole file with the departure's scale.
import { describe, expect, it } from 'vitest';
import { systemCtx } from '../src/core/http';
import { type BookingEvent, onBookingEvent } from '../src/domain/hooks';
import { runJob } from '../src/domain/jobs';
import { expireOptions } from '../src/modules/bookings/lifecycle';
import { makeAgency, makeDeparture, makePerson, type TestAgency } from './helpers';
import { auditActions, createQuote, ECO, familyTravellers, localDate, makeDepartureIn, makeFamily, seatsOf, userWithPermissions } from './bookings.fixtures';

// What the module announces to the other modules, as they receive it.
const announced: Array<{ bookingId: string; event: BookingEvent }> = [];
onBookingEvent('bookings-lifecycle-test', async (_ctx, bookingId, event) => {
  announced.push({ bookingId, event });
});
const eventsOf = (bookingId: string) => announced.filter((e) => e.bookingId === bookingId).map((e) => e.event);

const plan = (a: TestAgency, bookingId: string) =>
  a.tenant((db) => db.query('SELECT seq, label, due_on, amount_minor FROM payment_schedule WHERE booking_id = $1 AND NOT is_cancelled ORDER BY seq', [bookingId]));
const optionWorkItems = (a: TestAgency, bookingId: string) =>
  a.tenant((db) => db.query(`SELECT status, due_at, assigned_to FROM work_item WHERE kind = 'option_expiring' AND entity_id = $1 ORDER BY created_at`, [bookingId]));
const adults = async (a: TestAgency, n: number) => Promise.all(Array.from({ length: n }, (_, i) => makePerson(a, { first_name: `Voyageur${i + 1}`, birth_date: '1978-03-01' })));

describe('the life of an Umrah file', () => {
  it('goes from preview to quote, option, confirmation with its payment plan, one traveller cancelled, then the file cancelled with the scale fee', async () => {
    const a = await makeAgency();
    const dep = await makeDepartureIn(a, 20); // 20 days before departure the scale keeps 25 %
    const f = await makeFamily(a);
    const total = 4 * ECO.quad + ECO.childNoBed;
    const today = await localDate(a);

    const preview = await a.api.post('/bookings/price-preview', {
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      travellers: [{ occupancy: 4 }, { occupancy: 4 }, { pax_type: 'child_with_bed', occupancy: 4 }, { pax_type: 'child_with_bed', occupancy: 4 }, { pax_type: 'child_no_bed' }],
    });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ total_minor: total, deposit_minor: total / 2, balance_minor: total / 2, balance_due_on: await localDate(a, 5) });
    expect(preview.body.seats).toMatchObject({ capacity: 45, taken: 0, needed: 4, enough: true });

    const quote = await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: f.father.id, travellers: familyTravellers(f) });
    expect(quote.status).toBe(200);
    const id = quote.body.id as string;
    expect(quote.body).toMatchObject({ status: 'quote', total_minor: total, confirmed_at: null, option_expires_at: null });
    // Nothing is contracted yet: cancelling a quote keeps nothing.
    expect(quote.body.cancellation).toEqual({ days_before: 20, percent: 0, base_minor: total, fee_minor: 0, max_fee_minor: 0 });
    expect((await seatsOf(a, dep)).taken).toBe(0);
    expect(await plan(a, id)).toEqual([]);

    const option = await a.api.post(`/bookings/${id}/option`, { version: quote.body.version });
    expect(option.status).toBe(200);
    expect(option.body.status).toBe('option');
    const holdMs = new Date(option.body.option_expires_at).getTime() - Date.now();
    expect(holdMs).toBeGreaterThan(47.9 * 3_600_000);
    expect(holdMs).toBeLessThanOrEqual(48 * 3_600_000);
    expect(option.body.warnings.map((w: any) => w.code)).not.toContain('option_expiring');
    expect((await seatsOf(a, dep)).taken).toBe(4);
    expect(await optionWorkItems(a, id)).toMatchObject([{ status: 'open', assigned_to: a.ownerId }]);
    expect(await plan(a, id)).toEqual([]);

    const confirmed = await a.api.post(`/bookings/${id}/confirm`, { version: option.body.version });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ status: 'confirmed', confirmed_by: a.ownerId, option_expires_at: null, total_minor: total });
    expect(confirmed.body.confirmed_at).toBeTruthy();
    expect(confirmed.body.lines.map((l: any) => [l.kind, l.status])).toEqual(Array(5).fill(['package', 'confirmed']));
    expect(await plan(a, id)).toEqual([
      { seq: 1, label: 'Acompte', due_on: today, amount_minor: total / 2 },
      { seq: 2, label: 'Solde', due_on: await localDate(a, 5), amount_minor: total / 2 },
    ]);
    expect(confirmed.body.balance).toMatchObject({ total_minor: total, paid_minor: 0, balance_minor: total });
    expect(await optionWorkItems(a, id)).toMatchObject([{ status: 'done' }]);
    expect((await seatsOf(a, dep)).taken).toBe(4);
    // Now the scale bites: 25 % of the file, 25 % of each traveller's price.
    expect(confirmed.body.cancellation).toEqual({ days_before: 20, percent: 25, base_minor: total, fee_minor: total / 4, max_fee_minor: total });
    const little = confirmed.body.travellers.find((t: any) => t.person_id === f.little.id);
    expect(little.cancellation).toEqual({ days_before: 20, percent: 25, base_minor: ECO.childNoBed, fee_minor: 275_000, max_fee_minor: ECO.childNoBed });

    // The little one does not travel after all.
    const one = await a.api.post(`/bookings/${id}/travellers/${little.id}/cancel`, { reason: 'Passeport non délivré à temps', version: confirmed.body.version });
    expect(one.status).toBe(200);
    expect(one.body.traveller_id).toBe(little.id);
    const gone = one.body.travellers.find((t: any) => t.id === little.id);
    expect(gone).toMatchObject({ status: 'cancelled', cancel_fee_minor: 275_000, cancellation: null });
    expect(gone.cancelled_at).toBeTruthy();
    expect(one.body.travellers.at(-1).id).toBe(little.id); // cancelled travellers are listed last
    expect(one.body.lines.filter((l: any) => l.traveller_id === little.id).map((l: any) => [l.kind, l.status, l.total_minor])).toEqual([
      ['package', 'cancelled', ECO.childNoBed],
      ['penalty', 'confirmed', 275_000],
    ]);
    expect(one.body).toMatchObject({ status: 'confirmed', total_minor: 4 * ECO.quad + 275_000 });
    expect(one.body.totals).toMatchObject({ sale_minor: 4 * ECO.quad, penalties_minor: 275_000, discount_minor: 0, total_minor: 4 * ECO.quad + 275_000 });
    // The file's fee would now be 25 % of what is still sold plus what was already kept.
    expect(one.body.cancellation).toMatchObject({ percent: 25, base_minor: 4 * ECO.quad, fee_minor: ECO.quad + 275_000, max_fee_minor: 4 * ECO.quad + 275_000 });

    // Then the whole family withdraws.
    const cancelled = await a.api.post(`/bookings/${id}/cancel`, { reason: 'Désistement de la famille', version: one.body.version });
    expect(cancelled.status).toBe(200);
    const fee = ECO.quad + 275_000; // 20 450 DH
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancellation_fee_minor: fee, total_minor: fee, cancelled_by: a.ownerId, cancel_reason: 'Désistement de la famille', cancellation: null });
    expect(cancelled.body.cancelled_at).toBeTruthy();
    expect(cancelled.body.travellers.map((t: any) => t.status)).toEqual(Array(5).fill('cancelled'));
    const live = cancelled.body.lines.filter((l: any) => l.status !== 'cancelled');
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ kind: 'penalty', total_minor: fee, traveller_id: null });
    expect(live[0].label).toContain(cancelled.body.ref);
    expect(cancelled.body.balance).toMatchObject({ total_minor: fee, paid_minor: 0, balance_minor: fee });
    expect(cancelled.body.warnings.filter((w: any) => w.code.startsWith('passport'))).toEqual([]);
    expect((await seatsOf(a, dep)).taken).toBe(0);

    expect(eventsOf(id)).toEqual(['created', 'optioned', 'confirmed', 'traveller_cancelled', 'cancelled']);
    expect(await auditActions(a, id)).toEqual(['booking.created', 'booking.optioned', 'booking.confirmed', 'booking.traveller_cancelled', 'booking.cancelled']);
    const journal = await a.tenant((db) => db.one(`SELECT user_id, summary, detail FROM audit_log WHERE entity_id = $1 AND action = 'booking.cancelled'`, [id]));
    expect(journal.user_id).toBe(a.ownerId);
    expect(journal.detail).toMatchObject({ from_status: 'confirmed', reason: 'Désistement de la famille', fee_minor: fee, proposed: { percent: 25, fee_minor: fee } });

    // A cancelled file is closed to every action; the family can be sold a new file on the same departure.
    for (const action of ['option', 'confirm', 'complete', 'reopen-quote']) {
      const res = await a.api.post(`/bookings/${id}/${action}`, {});
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('bad_status');
    }
    const again = await a.api.post(`/bookings/${id}/cancel`, { reason: 'Deuxième fois' });
    expect(again.body.error).toMatchObject({ code: 'bad_status', details: { status: 'cancelled' } });
    const addBack = await a.api.post(`/bookings/${id}/travellers`, { person_id: f.little.id, pax_type: 'child_no_bed' });
    expect(addBack.body.error.code).toBe('bad_status');
    const fresh = await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: f.father.id, travellers: familyTravellers(f) });
    expect(fresh.status).toBe(200);
  });

  it('creates the file directly as an option when asked, and lifts the option back to a quote', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const people = await adults(a, 2);
    const file = await createQuote(a, dep, people, { status: 'option' });
    expect(file.status).toBe('option');
    expect(file.option_expires_at).toBeTruthy();
    expect(eventsOf(file.id)).toEqual(['created', 'optioned']);
    expect((await seatsOf(a, dep)).taken).toBe(2);

    const twice = await a.api.post(`/bookings/${file.id}/option`, {});
    expect(twice.body.error).toMatchObject({ code: 'bad_status', details: { status: 'option', allowed: ['quote'] } });

    const reopened = await a.api.post(`/bookings/${file.id}/reopen-quote`, { version: file.version });
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ status: 'quote', option_expires_at: null });
    expect(reopened.body.version).toBeGreaterThan(file.version);
    expect((await seatsOf(a, dep)).taken).toBe(0);
    expect(await optionWorkItems(a, file.id)).toMatchObject([{ status: 'done' }]);
    expect(await auditActions(a, file.id)).toEqual(['booking.created', 'booking.optioned', 'booking.reopened']);
    expect(eventsOf(file.id)).toEqual(['created', 'optioned', 'updated']);

    const notAnOption = await a.api.post(`/bookings/${file.id}/reopen-quote`, {});
    expect(notAnOption.body.error.code).toBe('bad_status');
    // A quote can be confirmed without passing through an option.
    const direct = await a.api.post(`/bookings/${file.id}/confirm`, {});
    expect(direct.status).toBe(200);
    expect(direct.body.status).toBe('confirmed');
    expect(await plan(a, file.id)).toHaveLength(2);
  });
});

describe('what a confirmation needs', () => {
  it('refuses a file without customer, without lead, without travellers or worth nothing, each with its code', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const [p1, p2] = await adults(a, 2);

    // Travellers but nobody to contract with.
    const created = await a.api.post('/bookings', {
      kind: 'umrah',
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      travellers: [{ person_id: p1.id, occupancy: 2 }, { person_id: p2.id, occupancy: 2 }],
    });
    expect(created.status).toBe(200);
    const id = created.body.id as string;
    expect(created.body.travellers.map((t: any) => t.is_lead)).toEqual([false, false]);
    const noCustomer = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(noCustomer.status).toBe(422);
    expect(noCustomer.body.error.code).toBe('no_customer');

    // A company pays: there is a customer, but nobody answers for the group yet.
    const company = await a.tenant((db) => db.insert('organisation', { kind: 'company', name: 'Atlas Bâtiment SARL' }));
    const withCompany = await a.api.patch(`/bookings/${id}`, { version: created.body.version, organisation_id: company.id });
    expect(withCompany.status).toBe(200);
    expect(withCompany.body.organisation).toMatchObject({ id: company.id, name: 'Atlas Bâtiment SARL' });
    const noLead = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(noLead.status).toBe(422);
    expect(noLead.body.error.code).toBe('no_lead');

    // Naming a travelling customer gives the file its lead.
    const withCustomer = await a.api.patch(`/bookings/${id}`, { version: withCompany.body.version, customer_person_id: p2.id });
    expect(withCustomer.body.travellers.map((t: any) => [t.person_id, t.is_lead])).toEqual([[p1.id, false], [p2.id, true]]);

    // Worth nothing: the discount eats the whole sale.
    const free = await a.api.post(`/bookings/${id}/discount`, { amount_minor: 2 * ECO.double, reason: 'Invitation de la direction' });
    expect(free.status).toBe(200);
    expect(free.body.total_minor).toBe(0);
    const zero = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(zero.status).toBe(422);
    expect(zero.body.error).toMatchObject({ code: 'zero_total', details: { total_minor: 0 } });
    expect((await a.api.get(`/bookings/${id}`)).body.status).toBe('quote');

    await a.api.post(`/bookings/${id}/discount`, { amount_minor: 0 });
    const ok = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'confirmed', total_minor: 2 * ECO.double });
    // After confirmation the contract is in the customer's name.
    const swap = await a.api.patch(`/bookings/${id}`, { version: ok.body.version, customer_person_id: p1.id });
    expect(swap.body.error).toMatchObject({ code: 'bad_status', details: { status: 'confirmed' } });

    // A departure file nobody travels on.
    const empty = await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p1.id });
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ total_minor: 0, travellers: [], lines: [] });
    for (const action of ['option', 'confirm']) {
      const res = await a.api.post(`/bookings/${empty.body.id}/${action}`, {});
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('no_travellers');
    }
    const emptyOption = await a.api.post('/bookings', { kind: 'umrah', status: 'option', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p1.id });
    expect(emptyOption.body.error.code).toBe('no_travellers');

    // A file made of free lines with no line yet.
    const bare = await a.api.post('/bookings', { kind: 'alacarte', customer_person_id: p1.id, travel_start: await localDate(a, 30) });
    expect(bare.status).toBe(200);
    for (const action of ['option', 'confirm']) {
      const res = await a.api.post(`/bookings/${bare.body.id}/${action}`, {});
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('no_lines');
    }
  });

  it('asks bookings.confirm to confirm or complete and bookings.cancel to cancel', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const people = await adults(a, 2);
    const file = await createQuote(a, dep, people);
    const seller = await userWithPermissions(a, ['bookings.read', 'bookings.write']);

    expect((await seller.api.post(`/bookings/${file.id}/option`, {})).status).toBe(200);
    expect((await seller.api.post(`/bookings/${file.id}/confirm`, {})).status).toBe(403);
    expect((await seller.api.post(`/bookings/${file.id}/cancel`, { reason: 'Client injoignable' })).status).toBe(403);
    expect((await seller.api.post(`/bookings/${file.id}/travellers/${file.travellers[1].id}/cancel`, { reason: 'Ne part plus' })).status).toBe(403);
    expect((await seller.api.post(`/bookings/${file.id}/complete`, {})).status).toBe(403);
    expect((await a.api.get(`/bookings/${file.id}`)).body.status).toBe('option');

    // The standard sales agent confirms but does not cancel.
    const agent = await a.userWithRole('sales_agent');
    const confirmed = await agent.api.post(`/bookings/${file.id}/confirm`, {});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.confirmed_by).toBe(agent.userId);
    expect((await agent.api.post(`/bookings/${file.id}/cancel`, { reason: 'Client injoignable' })).status).toBe(403);
    expect((await a.api.post(`/bookings/${file.id}/cancel`, { reason: 'ok' })).status).toBe(400); // a reason says something
  });
});

describe('seats', () => {
  it('counts confirmed files and running options, refuses the file that would overbook and says how many seats are left', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a, { capacity: 3 });
    const [p1, p2, p3, p4, p5, p6] = await adults(a, 6);
    const baby = await makePerson(a, { first_name: 'Ilyas', birth_date: await localDate(a, -200) });

    const fileA = await createQuote(a, dep, [p1, p2]);
    const fileB = await createQuote(a, dep, [p3, p4]);
    // Quotes hold nothing: both exist although together they exceed the capacity.
    expect(await seatsOf(a, dep)).toMatchObject({ capacity: 3, taken: 0, left: 3 });

    expect((await a.api.post(`/bookings/${fileA.id}/option`, {})).status).toBe(200);
    expect(await seatsOf(a, dep)).toMatchObject({ taken: 2, left: 1, needed: 1, enough: true });
    const full = await a.api.post(`/bookings/${fileB.id}/option`, {});
    expect(full.status).toBe(422);
    expect(full.body.error).toMatchObject({ code: 'departure_full', details: { seats_left: 1, capacity: 3, taken: 2, needed: 2 } });
    const fullConfirm = await a.api.post(`/bookings/${fileB.id}/confirm`, {});
    expect(fullConfirm.body.error).toMatchObject({ code: 'departure_full', details: { seats_left: 1 } });
    expect((await a.api.get(`/bookings/${fileB.id}`)).body.status).toBe('quote');

    // One adult and a baby use one bed: they fit in the last seat, created straight as an option.
    const fileC = await a.api.post('/bookings', {
      kind: 'umrah',
      status: 'option',
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      customer_person_id: p5.id,
      travellers: [{ person_id: p5.id, occupancy: 1 }, { person_id: baby.id, pax_type: 'infant' }],
    });
    expect(fileC.status).toBe(200);
    expect(await seatsOf(a, dep)).toMatchObject({ taken: 3, left: 0, enough: false });

    // Full: no new option, even created directly — and nothing is left behind by the refusal.
    const before = await a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM booking'));
    const fileD = await a.api.post('/bookings', { kind: 'umrah', status: 'option', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p6.id, travellers: [{ person_id: p6.id, occupancy: 1 }] });
    expect(fileD.status).toBe(422);
    expect(fileD.body.error).toMatchObject({ code: 'departure_full', details: { seats_left: 0, needed: 1 } });
    expect(await a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM booking'))).toBe(before);
    // …but a quote can still be written for the waiting list.
    expect((await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p6.id, travellers: [{ person_id: p6.id, occupancy: 1 }] })).status).toBe(200);

    // A file that holds seats cannot grow past the capacity; a traveller without bed still can join.
    const confirmedC = await a.api.post(`/bookings/${fileC.body.id}/confirm`, {});
    expect(confirmedC.status).toBe(200);
    const grow = await a.api.post(`/bookings/${fileC.body.id}/travellers`, { person_id: p3.id, occupancy: 1 });
    expect(grow.body.error.code).toBe('already_booked'); // p3 is on file B's quote
    await a.api.post(`/bookings/${fileB.id}/cancel`, { reason: 'Liste d\'attente abandonnée' });
    const growNow = await a.api.post(`/bookings/${fileC.body.id}/travellers`, { person_id: p3.id, occupancy: 1 });
    expect(growNow.status).toBe(422);
    expect(growNow.body.error).toMatchObject({ code: 'departure_full', details: { seats_left: 1, needed: 2 } });
    const babyToBed = await a.api.patch(`/bookings/${fileC.body.id}/travellers/${fileC.body.travellers[1].id}`, { pax_type: 'adult', occupancy: 1, age_override_reason: 'Siège payé pour le bébé' });
    expect(babyToBed.body.error.code).toBe('departure_full');

    // File A's option is given up: its two seats are free again.
    expect((await a.api.post(`/bookings/${fileA.id}/cancel`, { reason: 'Option abandonnée' })).status).toBe(200);
    expect(await seatsOf(a, dep)).toMatchObject({ taken: 1, left: 2 });
    expect((await a.api.post(`/bookings/${fileC.body.id}/travellers`, { person_id: p3.id, occupancy: 1 })).status).toBe(200);
    expect(await seatsOf(a, dep)).toMatchObject({ taken: 2, left: 1 });
  });

  it('gives back the seats of an option whose time has passed: the job turns it into a quote again', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a, { capacity: 2 });
    const [p1, p2, p3, p4] = await adults(a, 4);
    const late = await createQuote(a, dep, [p1, p2], { status: 'option' });
    const waiting = await createQuote(a, dep, [p3, p4]);
    expect((await a.api.post(`/bookings/${waiting.id}/option`, {})).body.error.code).toBe('departure_full');

    // Three hours left: the file says so, the job leaves it alone.
    await a.tenant((db) => db.exec(`UPDATE booking SET option_expires_at = now() + interval '3 hours' WHERE id = $1`, [late.id]));
    const soon = await a.api.get(`/bookings/${late.id}`);
    const warning = soon.body.warnings.find((w: any) => w.code === 'option_expiring');
    expect(warning).toMatchObject({ message: 'The option is about to expire', hours_left: 2 });
    expect(await a.tenant(async (db) => expireOptions(await systemCtx(db, a.agencyId)))).toBe(0);
    expect((await a.api.get(`/bookings/${late.id}`)).body.status).toBe('option');

    // Its time passes. Even before the job runs, the seats no longer count.
    await a.tenant((db) => db.exec(`UPDATE booking SET option_expires_at = now() - interval '5 minutes' WHERE id = $1`, [late.id]));
    const expired = await a.api.get(`/bookings/${late.id}`);
    expect(expired.body.warnings.find((w: any) => w.code === 'option_expiring')).toMatchObject({ hours_left: 0, message: 'The option has expired and no longer holds its seats' });
    expect(await seatsOf(a, dep)).toMatchObject({ taken: 0, left: 2 });
    expect((await a.api.post(`/bookings/${waiting.id}/option`, {})).status).toBe(200);

    const versionBefore = expired.body.version as number;
    expect(await a.tenant(async (db) => expireOptions(await systemCtx(db, a.agencyId)))).toBe(1);
    const after = await a.api.get(`/bookings/${late.id}`);
    expect(after.body).toMatchObject({ status: 'quote', option_expires_at: null, total_minor: 2 * ECO.double });
    expect(after.body.version).toBeGreaterThan(versionBefore);
    expect(after.body.warnings.map((w: any) => w.code)).not.toContain('option_expiring');
    expect(await auditActions(a, late.id)).toEqual(['booking.created', 'booking.optioned', 'booking.option_expired']);
    const journal = await a.tenant((db) => db.one(`SELECT user_id, summary FROM audit_log WHERE entity_id = $1 AND action = 'booking.option_expired'`, [late.id]));
    expect(journal.user_id).toBeNull();
    expect(journal.summary).toContain(late.ref);
    expect(eventsOf(late.id)).toEqual(['created', 'optioned', 'updated']);
    expect(await optionWorkItems(a, late.id)).toMatchObject([{ status: 'done' }]);
    // The other file's running option is untouched, and running the job again changes nothing.
    expect((await a.api.get(`/bookings/${waiting.id}`)).body.status).toBe('option');
    expect(await a.tenant(async (db) => expireOptions(await systemCtx(db, a.agencyId)))).toBe(0);

    // The expired file must take its seats again like anybody else: the departure is full now.
    const retry = await a.api.post(`/bookings/${late.id}/option`, {});
    expect(retry.body.error).toMatchObject({ code: 'departure_full', details: { seats_left: 0 } });

    // The same work, started the way the server's timer starts it: by the job's registered name, agency by agency.
    await a.tenant((db) => db.exec(`UPDATE booking SET option_expires_at = now() - interval '1 second' WHERE id = $1`, [waiting.id]));
    const problems: string[] = [];
    await runJob('bookings.expire-options', (message) => problems.push(message));
    expect(problems).toEqual([]);
    expect((await a.api.get(`/bookings/${waiting.id}`)).body).toMatchObject({ status: 'quote', option_expires_at: null });
    expect(await auditActions(a, waiting.id)).toEqual(['booking.created', 'booking.optioned', 'booking.option_expired']);
  });
});

describe('a departure that no longer sells', () => {
  it('takes no new file or option once closed; existing files are corrected only by holders of bookings.confirm; cancelling stays possible', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const [p1, p2, p3, p4, p5, p6] = await adults(a, 6);
    const quote = await createQuote(a, dep, [p1, p2]);
    const sold = await createQuote(a, dep, [p3, p4]);
    expect((await a.api.post(`/bookings/${sold.id}/confirm`, {})).status).toBe(200);
    const seller = await userWithPermissions(a, ['bookings.read', 'bookings.write', 'bookings.cancel']);
    const setStatus = (status: string) => a.tenant((db) => db.exec('UPDATE departure SET status = $2 WHERE id = $1', [dep.departure.id, status]));

    await setStatus('closed');
    const newFile = await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ person_id: p5.id, occupancy: 1 }] });
    expect(newFile.body.error).toMatchObject({ code: 'departure_not_open', details: { departure_status: 'closed' } });
    const newHold = await a.api.post(`/bookings/${quote.id}/option`, {});
    expect(newHold.body.error.code).toBe('departure_not_open');

    // The seller's hands are tied on a closed departure…
    for (const res of [
      await seller.api.post(`/bookings/${sold.id}/travellers`, { person_id: p5.id, occupancy: 1 }),
      await seller.api.patch(`/bookings/${sold.id}/travellers/${sold.travellers[0].id}`, { occupancy: 1 }),
      await seller.api.post(`/bookings/${sold.id}/travellers/${sold.travellers[1].id}/replace`, { person_id: p6.id }),
      await seller.api.post(`/bookings/${sold.id}/lines`, { kind: 'fee', label: 'Frais de dossier', unit_price_minor: 20_000 }),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({ code: 'departure_not_open', details: { departure_status: 'closed' } });
    }
    // …a manager still corrects the file and confirms a late one.
    const added = await a.api.post(`/bookings/${sold.id}/travellers`, { person_id: p5.id, occupancy: 1 });
    expect(added.status).toBe(200);
    expect(added.body.travellers).toHaveLength(3);
    expect((await a.api.post(`/bookings/${quote.id}/confirm`, {})).status).toBe(200);
    // …and the seller can always record that somebody withdraws.
    const withdrawn = await seller.api.post(`/bookings/${sold.id}/travellers/${added.body.traveller_id}/cancel`, { reason: 'Ne part plus' });
    expect(withdrawn.status).toBe(200);

    await setStatus('departed');
    expect((await a.api.patch(`/bookings/${sold.id}/travellers/${sold.travellers[0].id}`, { notes: 'Fauteuil roulant à l\'aéroport' })).status).toBe(200);
    expect((await seller.api.patch(`/bookings/${sold.id}/travellers/${sold.travellers[0].id}`, { notes: 'x' })).body.error.code).toBe('departure_not_open');

    // A cancelled departure accepts no change from anybody; its files can still be cancelled.
    await setStatus('cancelled');
    const frozen = await a.api.post(`/bookings/${sold.id}/travellers`, { person_id: p6.id, occupancy: 1 });
    expect(frozen.body.error).toMatchObject({ code: 'departure_not_open', details: { departure_status: 'cancelled' } });
    const cancelled = await seller.api.post(`/bookings/${sold.id}/cancel`, { reason: 'Départ annulé par l\'agence', fee_minor: 0 });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', total_minor: 0, cancellation_fee_minor: 0 });
  });
});

describe('completing a file', () => {
  it('closes a confirmed file once the trip has ended, and freezes everything but its notes', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const people = await adults(a, 2);
    const file = await createQuote(a, dep, people);
    const early = await a.api.post(`/bookings/${file.id}/complete`, {});
    expect(early.body.error).toMatchObject({ code: 'bad_status', details: { status: 'quote' } });
    const confirmed = await a.api.post(`/bookings/${file.id}/confirm`, {});

    const notYet = await a.api.post(`/bookings/${file.id}/complete`, {});
    expect(notYet.status).toBe(422);
    expect(notYet.body.error).toMatchObject({ code: 'not_travelled_yet', details: { ends_on: dep.departure.returns_on } });

    // The group came back yesterday.
    await a.tenant(async (db) => db.exec('UPDATE departure SET departs_on = $2, returns_on = $3, status = $4 WHERE id = $1', [dep.departure.id, await localDate(a, -15), await localDate(a, -1), 'departed']));
    const done = await a.api.post(`/bookings/${file.id}/complete`, { version: confirmed.body.version });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'completed', total_minor: 2 * ECO.double, cancellation: null });
    expect(eventsOf(file.id)).toEqual(['created', 'confirmed', 'completed']);
    expect(await auditActions(a, file.id)).toEqual(['booking.created', 'booking.confirmed', 'booking.completed']);

    const notes = await a.api.patch(`/bookings/${file.id}`, { version: done.body.version, internal_notes: 'Client satisfait, à relancer pour le Ramadan' });
    expect(notes.status).toBe(200);
    const partner = await a.tenant((db) => db.insert('partner', { kind: 'referrer', name: 'Hassan B.' }));
    const frozen = await a.api.patch(`/bookings/${file.id}`, { version: notes.body.version, partner_id: partner.id });
    expect(frozen.body.error).toMatchObject({ code: 'bad_status', details: { status: 'completed' } });
    expect((await a.api.post(`/bookings/${file.id}/cancel`, { reason: 'Trop tard' })).body.error.code).toBe('bad_status');
    expect((await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 100, reason: 'Geste commercial' })).body.error.code).toBe('bad_status');
  });
});

describe('cancelling', () => {
  it('cancels one traveller with the proposed fee or another one, promotes a lead, and never the last traveller', async () => {
    const a = await makeAgency();
    const dep = await makeDepartureIn(a, 10); // 10 days before departure the scale keeps 50 %
    const [father, mother, uncle] = await adults(a, 3);
    const created = await a.api.post('/bookings', {
      kind: 'umrah',
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      customer_person_id: father.id,
      travellers: [father, mother, uncle].map((p) => ({ person_id: p.id, occupancy: 3 })),
    });
    const id = created.body.id as string;
    const [t1, t2, t3] = created.body.travellers;
    expect(created.body.travellers.map((t: any) => t.is_lead)).toEqual([true, false, false]);

    // On a quote nothing can be kept.
    const onQuote = await a.api.post(`/bookings/${id}/travellers/${t3.id}/cancel`, { reason: 'Hésite encore', fee_minor: 10_000 });
    expect(onQuote.body.error).toMatchObject({ code: 'fee_too_high', details: { max_fee_minor: 0 } });

    const confirmed = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(confirmed.body.travellers[0].cancellation).toEqual({ days_before: 10, percent: 50, base_minor: ECO.triple, fee_minor: ECO.triple / 2, max_fee_minor: ECO.triple });

    const tooMuch = await a.api.post(`/bookings/${id}/travellers/${t1.id}/cancel`, { reason: 'Décès dans la famille', fee_minor: ECO.triple + 1 });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatchObject({ code: 'fee_too_high', details: { max_fee_minor: ECO.triple } });
    const stale = await a.api.post(`/bookings/${id}/travellers/${t1.id}/cancel`, { reason: 'Décès dans la famille', version: created.body.version });
    expect(stale.status).toBe(409);

    // The lead leaves; the agency keeps less than the scale, with the reason on record.
    const first = await a.api.post(`/bookings/${id}/travellers/${t1.id}/cancel`, { reason: 'Décès dans la famille', fee_minor: 500_000 });
    expect(first.status).toBe(200);
    expect(first.body.travellers.map((t: any) => [t.id, t.status, t.is_lead, t.cancel_fee_minor])).toEqual([
      [t2.id, 'active', true, 0],
      [t3.id, 'active', false, 0],
      [t1.id, 'cancelled', false, 500_000],
    ]);
    expect(first.body.total_minor).toBe(2 * ECO.triple + 500_000);
    const journal = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'booking.traveller_cancelled'`, [id]));
    expect(journal.detail).toMatchObject({ traveller_id: t1.id, reason: 'Décès dans la famille', fee_minor: 500_000, proposed: { percent: 50, fee_minor: ECO.triple / 2 }, new_lead_traveller_id: t2.id });

    const twice = await a.api.post(`/bookings/${id}/travellers/${t1.id}/cancel`, { reason: 'Encore' });
    expect(twice.body.error.code).toBe('traveller_cancelled');
    expect((await a.api.patch(`/bookings/${id}/travellers/${t1.id}`, { notes: 'x' })).body.error.code).toBe('traveller_cancelled');

    // Without a fee in the request, the scale's proposal is kept.
    const second = await a.api.post(`/bookings/${id}/travellers/${t2.id}/cancel`, { reason: 'Ne peut plus voyager' });
    expect(second.status).toBe(200);
    expect(second.body.travellers.find((t: any) => t.id === t2.id)).toMatchObject({ status: 'cancelled', cancel_fee_minor: ECO.triple / 2 });
    expect(second.body.travellers.find((t: any) => t.id === t3.id).is_lead).toBe(true);
    expect(second.body.total_minor).toBe(ECO.triple + 500_000 + ECO.triple / 2);

    const last = await a.api.post(`/bookings/${id}/travellers/${t3.id}/cancel`, { reason: 'Le dernier' });
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('last_traveller');
    expect(eventsOf(id)).toEqual(['created', 'confirmed', 'traveller_cancelled', 'traveller_cancelled']);

    // The file: the scale on what is still sold, plus what was already kept; the manager settles for less.
    const penalties = 500_000 + ECO.triple / 2;
    expect(second.body.cancellation).toEqual({ days_before: 10, percent: 50, base_minor: ECO.triple, fee_minor: ECO.triple / 2 + penalties, max_fee_minor: ECO.triple + penalties });
    const greedy = await a.api.post(`/bookings/${id}/cancel`, { reason: 'Annulation totale', fee_minor: ECO.triple + penalties + 1 });
    expect(greedy.body.error).toMatchObject({ code: 'fee_too_high', details: { max_fee_minor: ECO.triple + penalties } });
    const settled = await a.api.post(`/bookings/${id}/cancel`, { reason: 'Annulation totale, geste commercial accordé', fee_minor: 1_000_000 });
    expect(settled.status).toBe(200);
    expect(settled.body).toMatchObject({ status: 'cancelled', cancellation_fee_minor: 1_000_000, total_minor: 1_000_000 });
    expect(settled.body.lines.filter((l: any) => l.status !== 'cancelled').map((l: any) => [l.kind, l.total_minor])).toEqual([['penalty', 1_000_000]]);
  });

  it('keeps nothing when a quote or an option is cancelled, and applies the full scale close to departure', async () => {
    const a = await makeAgency();
    const dep = await makeDepartureIn(a, 5); // 5 days before departure the scale keeps everything
    const [p1, p2, p3, p4, p5, p6] = await adults(a, 6);

    const quote = await createQuote(a, dep, [p1, p2]);
    const kept = await a.api.post(`/bookings/${quote.id}/cancel`, { reason: 'Devis sans suite', fee_minor: 1 });
    expect(kept.body.error).toMatchObject({ code: 'fee_too_high', details: { max_fee_minor: 0 } });
    const quoteCancelled = await a.api.post(`/bookings/${quote.id}/cancel`, { reason: 'Devis sans suite' });
    expect(quoteCancelled.status).toBe(200);
    expect(quoteCancelled.body).toMatchObject({ status: 'cancelled', cancellation_fee_minor: 0, total_minor: 0 });
    expect(quoteCancelled.body.lines.every((l: any) => l.status === 'cancelled')).toBe(true);
    expect(await plan(a, quote.id)).toEqual([]);

    const option = await createQuote(a, dep, [p3, p4], { status: 'option' });
    expect((await seatsOf(a, dep)).taken).toBe(2);
    const optionCancelled = await a.api.post(`/bookings/${option.id}/cancel`, { reason: 'Option non levée' });
    expect(optionCancelled.body).toMatchObject({ status: 'cancelled', total_minor: 0, option_expires_at: null });
    expect(await optionWorkItems(a, option.id)).toMatchObject([{ status: 'done' }]);
    expect((await seatsOf(a, dep)).taken).toBe(0);

    const sold = await createQuote(a, dep, [p5, p6]);
    const discounted = await a.api.post(`/bookings/${sold.id}/discount`, { amount_minor: 180_000, reason: 'Fidélité' });
    expect(discounted.body.total_minor).toBe(2 * ECO.double - 180_000);
    const confirmed = await a.api.post(`/bookings/${sold.id}/confirm`, {});
    // The scale applies to what the customer was really sold, after the discount.
    expect(confirmed.body.cancellation).toEqual({ days_before: 5, percent: 100, base_minor: 2 * ECO.double - 180_000, fee_minor: 2 * ECO.double - 180_000, max_fee_minor: 2 * ECO.double - 180_000 });
    // Too close to departure for two instalments: everything is due at once.
    expect(await plan(a, sold.id)).toEqual([{ seq: 1, label: 'Total', due_on: await localDate(a), amount_minor: 2 * ECO.double - 180_000 }]);
    const lost = await a.api.post(`/bookings/${sold.id}/cancel`, { reason: 'Annulation à 5 jours du départ' });
    expect(lost.body).toMatchObject({ status: 'cancelled', cancellation_fee_minor: 2 * ECO.double - 180_000, total_minor: 2 * ECO.double - 180_000 });
  });
});

describe('money as the file shows it', () => {
  it('reads paid and balance from the receipts, warns about an overdue instalment, and lists the files that still owe', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const people = await adults(a, 2);
    const file = await createQuote(a, dep, people);
    const total = 2 * ECO.double;
    const confirmed = await a.api.post(`/bookings/${file.id}/confirm`, {});
    expect(confirmed.body.balance).toEqual({ total_minor: total, paid_minor: 0, pending_instrument_minor: 0, refunded_minor: 0, balance_minor: total, overdue_minor: 0, overdue_since: null });
    expect(confirmed.body.warnings.map((w: any) => w.code)).not.toContain('balance_overdue');

    // Ten days pass without the deposit.
    const lateDay = await localDate(a, -10);
    const [deposit, balance] = await a.tenant(async (db) => {
      await db.exec('UPDATE payment_schedule SET due_on = $2 WHERE booking_id = $1 AND seq = 1', [file.id, lateDay]);
      return db.query('SELECT id, amount_minor FROM payment_schedule WHERE booking_id = $1 ORDER BY seq', [file.id]);
    });
    const late = await a.api.get(`/bookings/${file.id}`);
    expect(late.body.balance).toMatchObject({ balance_minor: total, overdue_minor: total / 2, overdue_since: lateDay });
    expect(late.body.warnings.find((w: any) => w.code === 'balance_overdue')).toMatchObject({ overdue_minor: total / 2, overdue_since: lateDay });

    // The deposit comes in by transfer (written as the money module writes it): nothing is overdue any more.
    const receive = (amount: number, scheduleId: string, over: Record<string, unknown> = {}) =>
      a.tenant(async (db) => {
        const payment = await db.insert('payment', { branch_id: a.branchId, receipt_no: `R-TEST-${scheduleId.slice(0, 8)}`, payer_name: 'Voyageur1 Test', method: 'transfer', amount_minor: amount, received_by: a.ownerId, ...over });
        await db.insert('payment_allocation', { payment_id: payment.id, booking_id: file.id, schedule_id: scheduleId, amount_minor: amount });
      });
    await receive(total / 2, deposit?.id);
    const paid = await a.api.get(`/bookings/${file.id}`);
    expect(paid.body.balance).toMatchObject({ total_minor: total, paid_minor: total / 2, balance_minor: total / 2, overdue_minor: 0, overdue_since: null });
    expect(paid.body.warnings.map((w: any) => w.code)).not.toContain('balance_overdue');
    expect(paid.body.version).toBe(confirmed.body.version); // a payment is not a change to the file
    const owing = await a.api.get('/bookings?with_balance=true');
    expect(owing.body.items.map((b: any) => [b.id, b.paid_minor, b.balance_minor])).toEqual([[file.id, total / 2, total / 2]]);

    // The balance by cheque still in the drawer: counted as paid, and shown as waiting for the bank.
    await receive(total / 2, balance?.id, { method: 'cheque', instrument_no: '4471203', instrument_bank: 'Banque Populaire', instrument_status: 'in_hand' });
    const settled = await a.api.get(`/bookings/${file.id}`);
    expect(settled.body.balance).toMatchObject({ paid_minor: total, pending_instrument_minor: total / 2, balance_minor: 0 });
    expect((await a.api.get('/bookings?with_balance=true')).body.total).toBe(0);
    expect((await a.api.get('/bookings')).body.items[0]).toMatchObject({ id: file.id, paid_minor: total, balance_minor: 0, pax_count: 2 });

    // Cancelling keeps the scale's fee as the total; what was paid beyond it shows as a negative balance for the money module to refund.
    const cancelled = await a.api.post(`/bookings/${file.id}/cancel`, { reason: 'Annulation après paiement', fee_minor: 500_000 });
    expect(cancelled.body.balance).toMatchObject({ total_minor: 500_000, paid_minor: total, balance_minor: 500_000 - total });
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM refund WHERE booking_id = $1', [file.id]))).toBe(0); // money never moves here
  });
});

describe('a free file is completed only once its supplier has answered', () => {
  it('refuses to complete while a line still waits for its supplier, then completes once the line is confirmed or cancelled', async () => {
    const a = await makeAgency();
    const traveller = await makePerson(a, { first_name: 'Salma', last_name: 'Bennani', sex: 'F', birth_date: '1991-02-14' });
    const created = await a.api.post('/bookings', {
      kind: 'single_service',
      customer_person_id: traveller.id,
      travel_start: await localDate(a, 10),
      travel_end: await localDate(a, 12),
      destination_label: 'Marrakech',
      travellers: [{ person_id: traveller.id }],
      lines: [
        { kind: 'hotel', label: 'Riad deux nuits', person_id: traveller.id, unit_price_minor: 180_000 },
        { kind: 'transfer', label: 'Transfert aéroport', person_id: traveller.id, unit_price_minor: 30_000 },
      ],
    });
    expect(created.status).toBe(200);
    const file = created.body;
    const confirmed = await a.api.post(`/bookings/${file.id}/confirm`, {});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.lines.map((l: any) => l.status)).toEqual(['pending', 'pending']);

    // The stay is over.
    await a.tenant(async (db) => db.exec('UPDATE booking SET travel_start = $2, travel_end = $3 WHERE id = $1', [file.id, await localDate(a, -4), await localDate(a, -2)]));
    const refused = await a.api.post(`/bookings/${file.id}/complete`, {});
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('lines_pending');
    expect([...refused.body.error.details.line_ids].sort()).toEqual(file.lines.map((l: any) => l.id).sort());

    const [hotel, transfer] = file.lines;
    expect((await a.api.patch(`/bookings/${file.id}/lines/${hotel.id}`, { status: 'confirmed', supplier_ref: 'RIAD-2291' })).status).toBe(200);
    const still = await a.api.post(`/bookings/${file.id}/complete`, {});
    expect(still.body.error).toMatchObject({ code: 'lines_pending', details: { line_ids: [transfer.id] } });
    expect((await a.api.post(`/bookings/${file.id}/lines/${transfer.id}/cancel`, { reason: 'Le client a pris un taxi' })).status).toBe(200);

    const done = await a.api.post(`/bookings/${file.id}/complete`, {});
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('completed');
  });
});

describe('a file made from a lead', () => {
  it('wins the lead, links the file and the customer to it, and writes it in the journal', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const people = await adults(a, 2);
    const lead = (await a.api.post('/leads', { full_name: 'Karim Tahiri', phone: '0661234567', next_action_at: '2030-01-05T09:00:00Z' })).body;
    expect(lead.status).toBe('new');

    const file = await createQuote(a, dep, people, { lead_id: lead.id });
    const won = await a.api.get(`/leads/${lead.id}`);
    expect(won.body).toMatchObject({ status: 'won', booking_id: file.id, person_id: file.customer_person_id, next_action_at: null });
    const lines = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE action = 'lead.won' AND entity_id = $1`, [lead.id]));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.detail).toMatchObject({ from: 'new', to: 'won', booking_id: file.id });

    // A second file for the same lead leaves the first link alone.
    const second = await createQuote(a, dep, await adults(a, 1), { lead_id: lead.id });
    expect((await a.api.get(`/leads/${lead.id}`)).body.booking_id).toBe(file.id);
    expect(second.lead_id).toBe(lead.id);
  });
});
