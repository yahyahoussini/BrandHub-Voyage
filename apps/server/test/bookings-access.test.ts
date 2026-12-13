// Bookings: who may do what, which branch sees which file, one agency never reaching another's records, and two
// people writing the same file.
import { describe, expect, it } from 'vitest';
import { makeAgency, makeClient, makeDeparture, makePerson } from './helpers';
import { createQuote, ECO, seatsOf, userWithPermissions } from './bookings.fixtures';

describe('permissions', () => {
  it('lets a cashier read but not create, a sales agent sell but not discount, and nobody in without the permission', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const [p1, p2, p3] = [await makePerson(a), await makePerson(a), await makePerson(a)];
    const file = await createQuote(a, dep, [p1]);
    const body = { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p2.id, travellers: [{ person_id: p2.id, occupancy: 2 }] };
    const preview = { departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ occupancy: 2 }] };

    // Not signed in.
    const anonymous = makeClient(a.app);
    expect((await anonymous.get('/bookings')).status).toBe(401);
    expect((await anonymous.post('/bookings', body)).status).toBe(401);

    // The cashier reads files (to collect payments) and may price, but writes nothing.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get('/bookings')).body.total).toBe(1);
    expect((await cashier.api.get(`/bookings/${file.id}`)).status).toBe(200);
    expect((await cashier.api.post('/bookings/price-preview', preview)).status).toBe(200);
    const refused = [
      await cashier.api.post('/bookings', body),
      await cashier.api.patch(`/bookings/${file.id}`, { version: file.version, notes: 'x' }),
      await cashier.api.post(`/bookings/${file.id}/travellers`, { person_id: p3.id, occupancy: 2 }),
      await cashier.api.patch(`/bookings/${file.id}/travellers/${file.travellers[0].id}`, { occupancy: 1 }),
      await cashier.api.post(`/bookings/${file.id}/travellers/${file.travellers[0].id}/replace`, { person_id: p3.id }),
      await cashier.api.post(`/bookings/${file.id}/lines`, { kind: 'fee', label: 'Frais', unit_price_minor: 100 }),
      await cashier.api.patch(`/bookings/${file.id}/lines/${file.lines[0].id}`, { label: 'x' }),
      await cashier.api.del(`/bookings/${file.id}/lines/${file.lines[0].id}`),
      await cashier.api.post(`/bookings/${file.id}/lines/${file.lines[0].id}/cancel`, { reason: 'Sans droit' }),
      await cashier.api.post(`/bookings/${file.id}/option`, {}),
      await cashier.api.post(`/bookings/${file.id}/reopen-quote`, {}),
      await cashier.api.post(`/bookings/${file.id}/confirm`, {}),
      await cashier.api.post(`/bookings/${file.id}/complete`, {}),
      await cashier.api.post(`/bookings/${file.id}/cancel`, { reason: 'Sans droit' }),
      await cashier.api.post(`/bookings/${file.id}/discount`, { amount_minor: 100, reason: 'Sans droit' }),
    ];
    expect(refused.map((r) => r.status)).toEqual(refused.map(() => 403));
    expect(refused[0]?.body.error.code).toBe('forbidden');
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM booking'))).toBe(1);
    expect((await a.api.get(`/bookings/${file.id}`)).body.version).toBe(file.version);

    // The sales agent sells at the grid's price: no discount, no price set by hand, no cancellation.
    const agent = await a.userWithRole('sales_agent');
    const sold = await agent.api.post('/bookings', body);
    expect(sold.status).toBe(200);
    expect(sold.body).toMatchObject({ sales_user_id: agent.userId, created_by: agent.userId, total_minor: ECO.double });
    expect((await agent.api.post('/bookings', { ...body, customer_person_id: p3.id, travellers: [{ person_id: p3.id, occupancy: 2 }], discount: { amount_minor: 10_000, reason: 'Ami du vendeur' } })).status).toBe(403);
    expect((await agent.api.post(`/bookings/${sold.body.id}/discount`, { amount_minor: 10_000, reason: 'Ami du vendeur' })).status).toBe(403);
    expect((await agent.api.post(`/bookings/${sold.body.id}/travellers/${sold.body.travellers[0].id}/price`, { price_minor: 1_000_000, reason: 'Ami du vendeur' })).status).toBe(403);
    expect((await agent.api.post(`/bookings/${sold.body.id}/cancel`, { reason: 'Sans droit' })).status).toBe(403);
    expect((await a.api.get(`/bookings/${sold.body.id}`)).body).toMatchObject({ discount_minor: 0, total_minor: ECO.double, status: 'quote' });

    // Without bookings.read there is no list, no file, no ticket search.
    const stranger = await userWithPermissions(a, ['crm.read', 'departures.read']);
    for (const res of [await stranger.api.get('/bookings'), await stranger.api.get(`/bookings/${file.id}`), await stranger.api.get('/tickets'), await stranger.api.get(`/bookings/${file.id}/documents`), await stranger.api.post('/bookings/price-preview', preview)]) {
      expect(res.status).toBe(403);
    }
    // bookings.write alone previews and creates.
    const writer = await userWithPermissions(a, ['bookings.write']);
    expect((await writer.api.post('/bookings/price-preview', preview)).status).toBe(200);

    // Keeping a pax type against the age is for holders of bookings.confirm, with a reason.
    const teen = await makePerson(a, { first_name: 'Yassine', birth_date: '2012-01-15' });
    const seller = await userWithPermissions(a, ['bookings.read', 'bookings.write']);
    const asChild = { person_id: teen.id, pax_type: 'child_with_bed', occupancy: 2, age_override_reason: 'Tarif enfant accordé' };
    const denied = await seller.api.post(`/bookings/${file.id}/travellers`, asChild);
    expect(denied.status).toBe(422);
    expect(denied.body.error).toMatchObject({ code: 'pax_type_age', details: { expected: 'adult', overridable: false } });
    expect((await agent.api.post(`/bookings/${file.id}/travellers`, asChild)).status).toBe(200);
  });
});

describe('branch scope', () => {
  it('shows a branch its own files only, while seats and "already booked" count every branch', async () => {
    const a = await makeAgency();
    const rabat = await a.tenant((db) => db.insert('branch', { code: 'RBA', name: 'Agence Rabat', city: 'Rabat' }));
    const dep = await makeDeparture(a, { capacity: 3 });
    const [p1, p2, p3, p4] = [await makePerson(a, { last_name: 'Casaoui' }), await makePerson(a), await makePerson(a, { last_name: 'Rbati' }), await makePerson(a)];
    const casaAgent = await a.userWithRole('sales_agent', { branchId: a.branchId });
    const rabatAgent = await a.userWithRole('sales_agent', { branchId: rabat.id });
    const everywhere = await a.userWithRole('sales_agent'); // the role is not limited to a branch

    const casaFile = await createQuote(a, dep, [p1, p2]);
    expect(casaFile.branch_id).toBe(a.branchId);
    const rabatCreated = await rabatAgent.api.post('/bookings', { kind: 'umrah', status: 'option', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p3.id, travellers: [{ person_id: p3.id, occupancy: 2 }, { person_id: p4.id, occupancy: 2 }] });
    expect(rabatCreated.status).toBe(200);
    expect(rabatCreated.body).toMatchObject({ branch_id: rabat.id, branch: { code: 'RBA', name: 'Agence Rabat' } });
    const rabatFile = rabatCreated.body;

    // Lists.
    expect((await rabatAgent.api.get('/bookings')).body).toMatchObject({ total: 1, items: [{ id: rabatFile.id, customer_name: expect.stringContaining('Rbati') }] });
    expect((await casaAgent.api.get('/bookings')).body).toMatchObject({ total: 1, items: [{ id: casaFile.id }] });
    expect((await casaAgent.api.get('/bookings?q=Rbati')).body.total).toBe(0);
    expect((await casaAgent.api.get(`/bookings?departure_id=${dep.departure.id}`)).body.total).toBe(1);
    expect((await everywhere.api.get('/bookings')).body.total).toBe(2);
    expect((await a.api.get('/bookings')).body.items.map((b: any) => b.id)).toEqual([rabatFile.id, casaFile.id]);

    // One file: another branch's file does not exist, for reading or for any write.
    expect((await casaAgent.api.get(`/bookings/${rabatFile.id}`)).status).toBe(404);
    expect((await rabatAgent.api.get(`/bookings/${rabatFile.id}`)).status).toBe(200);
    expect((await everywhere.api.get(`/bookings/${rabatFile.id}`)).status).toBe(200);
    const blind = [
      await rabatAgent.api.get(`/bookings/${casaFile.id}`),
      await rabatAgent.api.patch(`/bookings/${casaFile.id}`, { version: casaFile.version, notes: 'x' }),
      await rabatAgent.api.post(`/bookings/${casaFile.id}/travellers`, { person_id: p3.id, occupancy: 2 }),
      await rabatAgent.api.patch(`/bookings/${casaFile.id}/travellers/${casaFile.travellers[0].id}`, { occupancy: 1 }),
      await rabatAgent.api.post(`/bookings/${casaFile.id}/lines`, { kind: 'fee', label: 'Frais', unit_price_minor: 100 }),
      await rabatAgent.api.post(`/bookings/${casaFile.id}/option`, {}),
      await rabatAgent.api.post(`/bookings/${casaFile.id}/confirm`, {}),
      await rabatAgent.api.get(`/bookings/${casaFile.id}/documents`),
      await rabatAgent.api.post(`/bookings/${casaFile.id}/documents`, { kind: 'quote' }),
    ];
    expect(blind.map((r) => r.status)).toEqual(blind.map(() => 404));
    expect((await a.api.get(`/bookings/${casaFile.id}`)).body.version).toBe(casaFile.version);

    // The departure is the agency's: Rabat's option holds two of the three seats for everybody.
    expect(await seatsOf(a, dep)).toMatchObject({ taken: 2, left: 1 });
    const full = await casaAgent.api.post(`/bookings/${casaFile.id}/option`, {});
    expect(full.body.error).toMatchObject({ code: 'departure_full', details: { seats_left: 1 } });
    const twice = await casaAgent.api.post(`/bookings/${casaFile.id}/travellers`, { person_id: p3.id, occupancy: 2 });
    expect(twice.body.error.code).toBe('already_booked');

    // Tickets follow their file's branch.
    const flight = await rabatAgent.api.post('/bookings', { kind: 'single_service', customer_person_id: p3.id, lines: [{ kind: 'flight', label: 'Rabat – Paris', unit_price_minor: 300_000 }] });
    await rabatAgent.api.post(`/bookings/${flight.body.id}/confirm`, {});
    const ticket = await rabatAgent.api.post(`/bookings/${flight.body.id}/tickets`, { booking_line_id: flight.body.lines[0].id, ticket_no: '147-2400033333' });
    expect(ticket.status).toBe(200);
    expect((await rabatAgent.api.get('/tickets')).body.total).toBe(1);
    expect((await casaAgent.api.get('/tickets')).body.total).toBe(0);
    expect((await casaAgent.api.get('/tickets?q=2400033333')).body.total).toBe(0);
    expect((await casaAgent.api.patch(`/bookings/${flight.body.id}/tickets/${ticket.body.ticket_id}`, { status: 'void' })).status).toBe(404);
    expect((await a.api.get('/tickets')).body.total).toBe(1);
  });
});

describe('isolation between agencies', () => {
  it('never reads, lists or links another agency\'s records', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const depA = await makeDeparture(a);
    const depB = await makeDeparture(b);
    const [personA, otherA] = [await makePerson(a, { last_name: 'Deagencea' }), await makePerson(a)];
    const personB = await makePerson(b);
    const fileA = await createQuote(a, depA, [personA]);
    const year = new Date().getFullYear();
    expect(fileA.ref).toBe(`BV-${year}-00001`);

    // Reading and writing A's file from B.
    expect((await b.api.get('/bookings')).body).toEqual({ items: [], total: 0 });
    expect((await b.api.get('/bookings?q=Deagencea')).body.total).toBe(0);
    expect((await b.api.get('/tickets')).body.total).toBe(0);
    const blind = [
      await b.api.get(`/bookings/${fileA.id}`),
      await b.api.patch(`/bookings/${fileA.id}`, { version: fileA.version, notes: 'x' }),
      await b.api.post(`/bookings/${fileA.id}/travellers`, { person_id: personB.id, occupancy: 2 }),
      await b.api.post(`/bookings/${fileA.id}/travellers/${fileA.travellers[0].id}/cancel`, { reason: 'Depuis une autre agence' }),
      await b.api.post(`/bookings/${fileA.id}/lines`, { kind: 'fee', label: 'Frais', unit_price_minor: 100 }),
      await b.api.del(`/bookings/${fileA.id}/lines/${fileA.lines[0].id}`),
      await b.api.post(`/bookings/${fileA.id}/discount`, { amount_minor: 100, reason: 'Depuis une autre agence' }),
      await b.api.post(`/bookings/${fileA.id}/option`, {}),
      await b.api.post(`/bookings/${fileA.id}/confirm`, {}),
      await b.api.post(`/bookings/${fileA.id}/cancel`, { reason: 'Depuis une autre agence' }),
      await b.api.post(`/bookings/${fileA.id}/documents`, { kind: 'quote' }),
      await b.api.post('/bookings/price-preview', { departure_id: depA.departure.id, travellers: [{ occupancy: 2 }] }),
    ];
    expect(blind.map((r) => r.status)).toEqual(blind.map(() => 404));
    expect((await a.api.get(`/bookings/${fileA.id}`)).body).toMatchObject({ version: fileA.version, status: 'quote', total_minor: ECO.double });

    // Linking A's records into B's files: every id is looked up inside B, where it does not exist.
    const own = { kind: 'umrah', departure_id: depB.departure.id, tier_id: depB.tiers[0].id, customer_person_id: personB.id, travellers: [{ person_id: personB.id, occupancy: 2 }] };
    const supplierA = await a.tenant((db) => db.insert('supplier', { kind: 'airline', name: 'Compagnie de A' }));
    const serviceA = await a.tenant((db) => db.insert('service_catalog', { kind: 'visa', name: 'Visa de A', default_price_minor: 100 }));
    const partnerA = await a.tenant((db) => db.insert('partner', { kind: 'referrer', name: 'Apporteur de A' }));
    const orgA = await a.tenant((db) => db.insert('organisation', { name: 'Société de A' }));
    const extraA = await a.tenant((db) => db.insert('departure_extra', { departure_id: depA.departure.id, name: 'Extra de A', price_minor: 100 }));
    const linked = [
      await b.api.post('/bookings', { ...own, departure_id: depA.departure.id, tier_id: depA.tiers[0].id }),
      await b.api.post('/bookings', { ...own, customer_person_id: personA.id }),
      await b.api.post('/bookings', { ...own, travellers: [{ person_id: otherA.id, occupancy: 2 }] }),
      await b.api.post('/bookings', { ...own, travellers: [{ person_id: personB.id, occupancy: 2, mahram_person_id: otherA.id }] }),
      await b.api.post('/bookings', { ...own, partner_id: partnerA.id }),
      await b.api.post('/bookings', { ...own, organisation_id: orgA.id }),
      await b.api.post('/bookings', { ...own, sales_user_id: a.ownerId }),
      await b.api.post('/bookings', { kind: 'alacarte', lines: [{ kind: 'flight', label: 'Vol', supplier_id: supplierA.id }] }),
      await b.api.post('/bookings', { kind: 'alacarte', lines: [{ kind: 'visa', service_catalog_id: serviceA.id }] }),
    ];
    expect(linked.map((r) => r.status)).toEqual(linked.map(() => 404));
    // A tier or an extra of A's departure is simply not part of B's departure.
    expect((await b.api.post('/bookings', { ...own, tier_id: depA.tiers[0].id })).body.error.code).toBe('tier_invalid');
    expect((await b.api.post('/bookings', { ...own, extras: [{ departure_extra_id: extraA.id }] })).body.error.code).toBe('extra_invalid');
    expect(await b.tenant((db) => db.scalar('SELECT count(*)::int FROM booking'))).toBe(0);

    // B's own file takes B's first number; A's people cannot be brought onto it afterwards either.
    const fileB = await b.api.post('/bookings', own);
    expect(fileB.status).toBe(200);
    expect(fileB.body.ref).toBe(`BV-${year}-00001`);
    const later = [
      await b.api.post(`/bookings/${fileB.body.id}/travellers`, { person_id: otherA.id, occupancy: 2 }),
      await b.api.post(`/bookings/${fileB.body.id}/travellers/${fileB.body.travellers[0].id}/replace`, { person_id: otherA.id }),
      await b.api.patch(`/bookings/${fileB.body.id}/travellers/${fileB.body.travellers[0].id}`, { mahram_person_id: otherA.id }),
      await b.api.patch(`/bookings/${fileB.body.id}/travellers/${fileA.travellers[0].id}`, { notes: 'x' }),
      await b.api.patch(`/bookings/${fileB.body.id}`, { version: fileB.body.version, customer_person_id: personA.id }),
      await b.api.patch(`/bookings/${fileB.body.id}`, { version: fileB.body.version, partner_id: partnerA.id }),
      await b.api.post(`/bookings/${fileB.body.id}/lines`, { kind: 'flight', label: 'Vol', supplier_id: supplierA.id }),
      await b.api.patch(`/bookings/${fileB.body.id}/lines/${fileA.lines[0].id}`, { label: 'x' }),
      await b.api.post(`/bookings/${fileB.body.id}/lines`, { kind: 'supplement', label: 'x', traveller_id: fileA.travellers[0].id }),
    ];
    expect(later.map((r) => r.status)).toEqual(later.map(() => 404));
    expect((await b.api.get(`/bookings/${fileB.body.id}`)).body.version).toBe(fileB.body.version);
    expect((await a.api.get('/bookings')).body.total).toBe(1);
  });
});

describe('two people on the same file', () => {
  it('asks for the version on PATCH and answers 409 to a stale one, on every kind of write', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const [p1, p2, p3] = [await makePerson(a), await makePerson(a), await makePerson(a)];
    const file = await createQuote(a, dep, [p1, p2]);
    const colleague = await a.userWithRole('director');
    const v0 = file.version as number;

    const unversioned = await a.api.patch(`/bookings/${file.id}`, { notes: 'Sans version' });
    expect(unversioned.status).toBe(400);
    expect(unversioned.body.error.code).toBe('validation');

    // Two screens hold the file at v0. The colleague saves first.
    const theirs = await colleague.api.patch(`/bookings/${file.id}`, { version: v0, notes: 'Rappeler après 18h' });
    expect(theirs.status).toBe(200);
    expect(theirs.body.version).toBeGreaterThan(v0);
    const mine = await a.api.patch(`/bookings/${file.id}`, { version: v0, notes: 'Client VIP' });
    expect(mine.status).toBe(409);
    expect(mine.body.error).toMatchObject({ code: 'conflict', details: { current_version: theirs.body.version } });
    expect((await a.api.get(`/bookings/${file.id}`)).body.notes).toBe('Rappeler après 18h');
    // Reload, then save.
    const reloaded = await a.api.get(`/bookings/${file.id}`);
    const saved = await a.api.patch(`/bookings/${file.id}`, { version: reloaded.body.version, notes: 'Rappeler après 18h — client VIP' });
    expect(saved.status).toBe(200);
    // Saving the same thing again writes nothing and keeps the version.
    const noop = await a.api.patch(`/bookings/${file.id}`, { version: saved.body.version, notes: 'Rappeler après 18h — client VIP' });
    expect(noop.body.version).toBe(saved.body.version);

    // Every other write accepts the version and refuses a stale one the same way.
    const tid = file.travellers[0].id as string;
    const lid = file.lines[0].id as string;
    const stale = [
      await a.api.post(`/bookings/${file.id}/travellers`, { person_id: p3.id, occupancy: 2, version: v0 }),
      await a.api.patch(`/bookings/${file.id}/travellers/${tid}`, { occupancy: 1, version: v0 }),
      await a.api.post(`/bookings/${file.id}/travellers/${tid}/price`, { price_minor: 1_500_000, reason: 'Prix négocié', version: v0 }),
      await a.api.post(`/bookings/${file.id}/travellers/${tid}/replace`, { person_id: p3.id, version: v0 }),
      await a.api.post(`/bookings/${file.id}/travellers/${tid}/cancel`, { reason: 'Ne part plus', version: v0 }),
      await a.api.post(`/bookings/${file.id}/lines`, { kind: 'fee', label: 'Frais de dossier', unit_price_minor: 20_000, version: v0 }),
      await a.api.patch(`/bookings/${file.id}/lines/${lid}`, { label: 'x', version: v0 }),
      await a.api.del(`/bookings/${file.id}/lines/${lid}?version=${v0}`),
      await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 10_000, reason: 'Geste commercial', version: v0 }),
      await a.api.post(`/bookings/${file.id}/option`, { version: v0 }),
      await a.api.post(`/bookings/${file.id}/confirm`, { version: v0 }),
      await a.api.post(`/bookings/${file.id}/cancel`, { reason: 'Annulation', version: v0 }),
    ];
    expect(stale.map((r) => r.status)).toEqual(stale.map(() => 409));
    for (const res of stale) expect(res.body.error.details.current_version).toBe(saved.body.version);
    const untouched = await a.api.get(`/bookings/${file.id}`);
    expect(untouched.body).toMatchObject({ version: saved.body.version, status: 'quote', total_minor: 2 * ECO.double });
    expect(untouched.body.travellers).toHaveLength(2);

    // Each write that goes through moves the version, so the next stale screen is caught.
    let version = saved.body.version as number;
    const steps: Array<() => Promise<any>> = [
      () => a.api.post(`/bookings/${file.id}/travellers`, { person_id: p3.id, occupancy: 2, version }),
      () => a.api.post(`/bookings/${file.id}/lines`, { kind: 'fee', label: 'Frais de dossier', unit_price_minor: 20_000, version }),
      () => a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 10_000, reason: 'Geste commercial', version }),
      () => a.api.post(`/bookings/${file.id}/option`, { version }),
      () => a.api.post(`/bookings/${file.id}/confirm`, { version }),
      () => a.api.post(`/bookings/${file.id}/travellers/${tid}/cancel`, { reason: 'Ne part plus', version }),
      () => a.api.post(`/bookings/${file.id}/cancel`, { reason: 'Annulation', version }),
    ];
    for (const step of steps) {
      const res = await step();
      expect(res.status).toBe(200);
      expect(res.body.version).toBeGreaterThan(version);
      version = res.body.version;
    }
    // Without a version a write is taken as it comes (the last one wins on that field).
    const free = await a.api.patch(`/bookings/${file.id}/travellers/${tid}`, { notes: 'x' });
    expect(free.body.error.code).toBe('bad_status'); // the file is cancelled by now: the status rule answers, not the version
  });
});
