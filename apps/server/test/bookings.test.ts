// Bookings: price preview, creating a file on a departure, reading it, changing it and its travellers.
import { describe, expect, it } from 'vitest';
import { ageOn } from '../src/modules/bookings/dates';
import { makeAgency, makeDeparture, makePerson } from './helpers';
import { addPassport, auditActions, bornYearsAgo, createQuote, ECO, familyTravellers, localDate, makeFamily, userWithPermissions } from './bookings.fixtures';

describe('price preview', () => {
  it('prices each traveller from the grid, flags cells that are not sold, and gives deposit and balance without writing', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const extra = await a.tenant((db) => db.insert('departure_extra', { departure_id: dep.departure.id, name: 'Ziyara Taïf', price_minor: 40_000, per: 'person' }));

    const res = await a.api.post('/bookings/price-preview', {
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      travellers: [{ pax_type: 'adult', occupancy: 4 }, { pax_type: 'adult', occupancy: 4 }, { pax_type: 'child_with_bed', occupancy: 4 }, { pax_type: 'child_no_bed' }, { pax_type: 'adult', occupancy: 2, tier_id: dep.tiers[1].id }],
      extras: [{ departure_extra_id: extra.id }],
    });
    expect(res.status).toBe(200);
    expect(res.body.travellers.map((t: any) => t.price_minor)).toEqual([ECO.quad, ECO.quad, ECO.quad, ECO.childNoBed, ECO.double + 240_000]);
    expect(res.body.travellers[3]).toMatchObject({ pax_type: 'child_no_bed', occupancy: 0, not_sold: false, tier_code: 'ECO' });
    expect(res.body.travellers[4]).toMatchObject({ tier_code: 'CONF' });
    expect(res.body.extras).toEqual([{ departure_extra_id: extra.id, name: 'Ziyara Taïf', per: 'person', quantity: 5, unit_price_minor: 40_000, total_minor: 200_000 }]);
    const total = 3 * ECO.quad + ECO.childNoBed + ECO.double + 240_000 + 200_000;
    expect(res.body).toMatchObject({ not_sold: false, sellable: true, total_minor: total, deposit_percent: 50, balance_due_days_before: 15, deposit_minor: total / 2, balance_minor: total / 2 });
    expect(res.body.payment_plan).toHaveLength(2);
    expect(res.body.seats).toEqual({ capacity: 45, taken: 0, left: 45, needed: 4, enough: true });

    // A six-bed room is not in the grid: the cell is flagged, not refused, and left out of the total.
    const six = await a.api.post('/bookings/price-preview', { departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ occupancy: 6 }, { occupancy: 2 }] });
    expect(six.status).toBe(200);
    expect(six.body.travellers[0]).toMatchObject({ price_minor: null, not_sold: true });
    expect(six.body).toMatchObject({ not_sold: true, total_minor: ECO.double });

    const noBed = await a.api.post('/bookings/price-preview', { departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ pax_type: 'infant', occupancy: 2 }] });
    expect(noBed.status).toBe(422);
    expect(noBed.body.error.code).toBe('occupancy_invalid');

    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM booking'))).toBe(0);
  });
});

describe('creating and reading a file on a departure', () => {
  it('creates a quote for a family: one priced traveller and one package line each, numbered, in the caller\'s branch', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const f = await makeFamily(a);
    await addPassport(a, f.father.id, await localDate(a, 3 * 365));
    await addPassport(a, f.mother.id, dep.departure.returns_on);
    await addPassport(a, f.son.id, null);

    const res = await a.api.post('/bookings', {
      kind: 'umrah',
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      customer_person_id: f.father.id,
      travellers: familyTravellers(f),
      notes: 'Chambre proche de l\'ascenseur si possible',
      source: 'walk_in',
    });
    expect(res.status).toBe(200);
    const file = res.body;
    const total = 4 * ECO.quad + ECO.childNoBed;
    expect(file.ref).toMatch(new RegExp(`^BV-${new Date().getFullYear()}-00001$`));
    expect(file).toMatchObject({
      kind: 'umrah',
      status: 'quote',
      branch_id: a.branchId,
      sales_user_id: a.ownerId,
      created_by: a.ownerId,
      customer_person_id: f.father.id,
      departure_id: dep.departure.id,
      tier_id: dep.tiers[0].id,
      travel_start: dep.departure.departs_on,
      travel_end: dep.departure.returns_on,
      currency: 'MAD',
      total_minor: total,
      discount_minor: 0,
      quote_valid_until: await localDate(a, 7),
      is_departure_sale: true,
    });
    expect(file.customer).toMatchObject({ id: f.father.id, first_name: 'Youssef' });
    expect(file.departure).toMatchObject({ id: dep.departure.id, code: dep.departure.code, status: 'open' });
    expect(file.tier).toMatchObject({ code: 'ECO' });
    expect(file.sales_user).toMatchObject({ id: a.ownerId });

    // Travellers in the order given, each at the grid's price; the customer travels, so the customer leads.
    expect(file.travellers.map((t: any) => [t.person.first_name, t.pax_type, t.occupancy, t.price_minor, t.is_lead, t.status])).toEqual([
      ['Youssef', 'adult', 4, ECO.quad, true, 'active'],
      ['Khadija', 'adult', 4, ECO.quad, false, 'active'],
      ['Adam', 'child_with_bed', 4, ECO.quad, false, 'active'],
      ['Lina', 'child_with_bed', 4, ECO.quad, false, 'active'],
      ['Rayan', 'child_no_bed', 0, ECO.childNoBed, false, 'active'],
    ]);
    expect(file.travellers[0]).toMatchObject({ tier_code: 'ECO', share_group: 'A', age_at_departure: ageOn('1980-05-12', dep.departure.departs_on) });
    expect(file.travellers[0].passport.expires_on).toBe(await localDate(a, 3 * 365));
    expect(file.travellers[4].passport).toBeNull();

    // One package line per traveller, as the shared helpers write them.
    expect(file.lines).toHaveLength(5);
    for (const [i, line] of file.lines.entries()) {
      expect(line).toMatchObject({ kind: 'package', traveller_id: file.travellers[i].id, quantity: 1, unit_price_minor: file.travellers[i].price_minor, total_minor: file.travellers[i].price_minor, status: 'pending', label: 'Forfait Omra test' });
    }
    expect(file.totals).toMatchObject({ sale_minor: total, discount_minor: 0, total_minor: total, penalties_minor: 0 });
    expect(file.balance).toMatchObject({ total_minor: total, paid_minor: 0, balance_minor: total, overdue_minor: 0 });
    expect(file.tickets).toEqual([]);
    expect(file.documents).toEqual([]);
    // Nothing was contracted yet: cancelling a quote keeps nothing.
    expect(file.cancellation).toMatchObject({ fee_minor: 0, max_fee_minor: 0 });

    // Warnings never block: passports missing, without expiry, or too short after the return.
    const codes = file.warnings.map((w: any) => [w.code, w.person_id]);
    expect(codes).toContainEqual(['passport_expiring', f.mother.id]);
    expect(codes).toContainEqual(['passport_no_expiry', f.son.id]);
    expect(codes).toContainEqual(['passport_missing', f.daughter.id]);
    expect(codes).toContainEqual(['passport_missing', f.little.id]);
    expect(codes.filter(([, p]: [string, string]) => p === f.father.id)).toEqual([]);

    const read = await a.api.get(`/bookings/${file.id}`);
    expect(read.status).toBe(200);
    expect(read.body.version).toBe(file.version);
    expect(read.body.travellers).toHaveLength(5);

    expect(await auditActions(a, file.id)).toEqual(['booking.created']);

    // The next file takes the next number.
    const solo = await makePerson(a);
    const second = await createQuote(a, dep, [solo]);
    expect(second.ref).toMatch(/-00002$/);
  });

  it('refuses what the rules forbid at creation, each with its code', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const p = await makePerson(a);
    const base = { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p.id };

    const notSold = await a.api.post('/bookings', { ...base, travellers: [{ person_id: p.id, pax_type: 'adult', occupancy: 6 }] });
    expect(notSold.status).toBe(422);
    expect(notSold.body.error.code).toBe('not_sold');

    const noBed = await a.api.post('/bookings', { ...base, travellers: [{ person_id: p.id, pax_type: 'infant', occupancy: 1 }] });
    expect(noBed.body.error.code).toBe('occupancy_invalid');

    // The pax type must agree with the age at departure when the birth date is known.
    const child = await makePerson(a, { first_name: 'Sara', birth_date: bornYearsAgo(8) });
    const asAdult = await a.api.post('/bookings', { ...base, travellers: [{ person_id: child.id, pax_type: 'adult', occupancy: 2 }] });
    expect(asAdult.status).toBe(422);
    expect(asAdult.body.error.code).toBe('pax_type_age');
    expect(asAdult.body.error.details).toMatchObject({ age: 8, expected: 'child', overridable: true });
    const asInfant = await a.api.post('/bookings', { ...base, travellers: [{ person_id: child.id, pax_type: 'infant' }] });
    expect(asInfant.body.error.code).toBe('pax_type_age');
    const baby = await makePerson(a, { first_name: 'Ilyas', birth_date: bornYearsAgo(0) });
    const babyAsChild = await a.api.post('/bookings', { ...base, travellers: [{ person_id: baby.id, pax_type: 'child_no_bed' }] });
    expect(babyAsChild.body.error.code).toBe('pax_type_age');
    expect(babyAsChild.body.error.details).toMatchObject({ expected: 'infant' });
    // Unknown birth date: nothing to compare with.
    const unknown = await makePerson(a, { birth_date: null });
    expect((await a.api.post('/bookings', { ...base, travellers: [{ person_id: unknown.id, pax_type: 'child_with_bed', occupancy: 2 }] })).status).toBe(200);

    // A holder of bookings.confirm may keep the pax type with a reason; someone without it may not, reason or not.
    const junior = await userWithPermissions(a, ['bookings.read', 'bookings.write']);
    const overrideBody = { ...base, travellers: [{ person_id: child.id, pax_type: 'adult', occupancy: 2, age_override_reason: 'Tarif adulte demandé par la famille' }] };
    const refused = await junior.api.post('/bookings', overrideBody);
    expect(refused.body.error.code).toBe('pax_type_age');
    expect(refused.body.error.details.overridable).toBe(false);
    const kept = await a.api.post('/bookings', overrideBody);
    expect(kept.status).toBe(200);
    expect(kept.body.travellers[0]).toMatchObject({ pax_type: 'adult', price_minor: ECO.double });
    expect(await auditActions(a, kept.body.id)).toEqual(['booking.pax_type_overridden', 'booking.created']);

    // A person travels once per departure across live files.
    const first = await createQuote(a, dep, [p]);
    const again = await a.api.post('/bookings', { ...base, travellers: [{ person_id: p.id, pax_type: 'adult', occupancy: 2 }] });
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('already_booked');
    expect(again.body.error.details).toMatchObject({ person_id: p.id, booking_ref: first.ref });

    const otherDep = await makeDeparture(a);
    const wrongTier = await a.api.post('/bookings', { ...base, tier_id: otherDep.tiers[0].id });
    expect(wrongTier.body.error.code).toBe('tier_invalid');
    const wrongKind = await a.api.post('/bookings', { ...base, kind: 'organised_tour' });
    expect(wrongKind.body.error.code).toBe('kind_mismatch');
    expect((await a.api.post('/bookings', { kind: 'umrah', customer_person_id: p.id })).status).toBe(400);
    expect((await a.api.post('/bookings', { ...base, travel_start: '2027-01-01' })).status).toBe(400);
    expect((await a.api.post('/bookings', { ...base, surprise: true })).status).toBe(400);
    const twice = await makePerson(a);
    const dup = await a.api.post('/bookings', { ...base, travellers: [{ person_id: twice.id, occupancy: 2 }, { person_id: twice.id, occupancy: 2 }] });
    expect(dup.status).toBe(400);

    // A departure sells only while open, whoever asks.
    for (const status of ['draft', 'closed', 'departed', 'completed', 'cancelled']) {
      const shut = await makeDeparture(a, { status });
      const res = await a.api.post('/bookings', { kind: 'umrah', departure_id: shut.departure.id, tier_id: shut.tiers[0].id, customer_person_id: p.id });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('departure_not_open');
      expect(res.body.error.details.departure_status).toBe(status);
    }
  });
});

describe('changing a file', () => {
  it('patches its own fields with the version read, and answers 409 to a stale one', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const p = await makePerson(a);
    const file = await createQuote(a, dep, [p]);
    const partner = await a.tenant((db) => db.insert('partner', { kind: 'mandoub', name: 'Hajj Brahim' }));
    const agent = await a.userWithRole('sales_agent');

    const res = await a.api.patch(`/bookings/${file.id}`, { version: file.version, notes: 'Rappeler jeudi', partner_id: partner.id, sales_user_id: agent.userId, quote_valid_until: '2027-03-01' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ notes: 'Rappeler jeudi', partner_id: partner.id, sales_user_id: agent.userId, quote_valid_until: '2027-03-01' });
    expect(res.body.partner).toMatchObject({ name: 'Hajj Brahim' });
    expect(res.body.version).toBeGreaterThan(file.version);

    const stale = await a.api.patch(`/bookings/${file.id}`, { version: file.version, notes: 'Écrase tout' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('conflict');
    expect(stale.body.error.details.current_version).toBe(res.body.version);
    expect((await a.api.get(`/bookings/${file.id}`)).body.notes).toBe('Rappeler jeudi');

    expect((await a.api.patch(`/bookings/${file.id}`, { notes: 'sans version' })).status).toBe(400);
    const dates = await a.api.patch(`/bookings/${file.id}`, { version: res.body.version, travel_start: '2027-01-01' });
    expect(dates.status).toBe(422);
    expect(dates.body.error.code).toBe('dates_from_departure');
    await a.tenant((db) => db.update('partner', partner.id, { is_active: false }));
    const otherPartner = await a.tenant((db) => db.insert('partner', { kind: 'referrer', name: 'Ancien', is_active: false }));
    const archived = await a.api.patch(`/bookings/${file.id}`, { version: res.body.version, partner_id: otherPartner.id });
    expect(archived.body.error.code).toBe('partner_inactive');

    expect(await auditActions(a, file.id)).toEqual(['booking.created', 'booking.updated']);
  });

  it('adds, re-prices, re-leads, overrides and replaces travellers', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const [ali, omar, hind, nour] = [
      await makePerson(a, { first_name: 'Ali' }),
      await makePerson(a, { first_name: 'Omar' }),
      await makePerson(a, { first_name: 'Hind', sex: 'F' }),
      await makePerson(a, { first_name: 'Nour', sex: 'F' }),
    ];
    const file = await createQuote(a, dep, [ali]);
    const aliRow = file.travellers[0];

    // One more traveller, in the confort tier: priced from that tier's column.
    const added = await a.api.post(`/bookings/${file.id}/travellers`, { person_id: omar.id, pax_type: 'adult', occupancy: 2, tier_id: dep.tiers[1].id, version: file.version });
    expect(added.status).toBe(200);
    expect(added.body.travellers).toHaveLength(2);
    const omarRow = added.body.travellers.find((t: any) => t.id === added.body.traveller_id);
    expect(omarRow).toMatchObject({ person_id: omar.id, tier_code: 'CONF', price_minor: ECO.double + 240_000, is_lead: false });
    expect(added.body.total_minor).toBe(2 * ECO.double + 240_000);
    expect(added.body.lines).toHaveLength(2);

    // The same person twice in the file is refused.
    const twice = await a.api.post(`/bookings/${file.id}/travellers`, { person_id: omar.id, occupancy: 2 });
    expect(twice.body.error.code).toBe('already_booked');
    // A stale version is refused on travellers too.
    expect((await a.api.post(`/bookings/${file.id}/travellers`, { person_id: hind.id, occupancy: 2, version: file.version })).status).toBe(409);

    // Changing the room type re-prices from the grid and the package line follows.
    const single = await a.api.patch(`/bookings/${file.id}/travellers/${aliRow.id}`, { occupancy: 1 });
    expect(single.status).toBe(200);
    expect(single.body.travellers.find((t: any) => t.id === aliRow.id)).toMatchObject({ occupancy: 1, price_minor: ECO.single });
    expect(single.body.lines.find((l: any) => l.traveller_id === aliRow.id)).toMatchObject({ unit_price_minor: ECO.single, total_minor: ECO.single });
    expect(single.body.total_minor).toBe(ECO.single + ECO.double + 240_000);
    const notSold = await a.api.patch(`/bookings/${file.id}/travellers/${aliRow.id}`, { occupancy: 6 });
    expect(notSold.body.error.code).toBe('not_sold');
    const wrongAge = await a.api.patch(`/bookings/${file.id}/travellers/${aliRow.id}`, { pax_type: 'child_with_bed' });
    expect(wrongAge.body.error.code).toBe('pax_type_age');

    // The lead moves; there is never more than one.
    const lead = await a.api.patch(`/bookings/${file.id}/travellers/${omarRow.id}`, { is_lead: true, share_group: 'B' });
    expect(lead.body.travellers.filter((t: any) => t.is_lead).map((t: any) => t.id)).toEqual([omarRow.id]);
    expect(lead.body.travellers.find((t: any) => t.id === omarRow.id).share_group).toBe('B');

    // A price outside the grid needs bookings.discount and is journalled with its reason.
    const agent = await a.userWithRole('sales_agent');
    expect((await agent.api.post(`/bookings/${file.id}/travellers/${aliRow.id}/price`, { price_minor: 3_000_000, reason: 'Geste commercial' })).status).toBe(403);
    const priced = await a.api.post(`/bookings/${file.id}/travellers/${aliRow.id}/price`, { price_minor: 3_000_000, reason: 'Geste commercial' });
    expect(priced.status).toBe(200);
    expect(priced.body.travellers.find((t: any) => t.id === aliRow.id).price_minor).toBe(3_000_000);
    expect(priced.body.total_minor).toBe(3_000_000 + ECO.double + 240_000);
    const journal = await a.tenant((db) => db.one(`SELECT detail FROM audit_log WHERE action = 'booking.traveller_price_set' AND entity_id = $1`, [file.id]));
    expect(journal.detail).toMatchObject({ from_minor: ECO.single, to_minor: 3_000_000, grid_price_minor: ECO.single, reason: 'Geste commercial' });

    // Name change: Hind takes Ali's seat as it is, price included; Ali keeps a cancelled row without fee.
    const replaced = await a.api.post(`/bookings/${file.id}/travellers/${aliRow.id}/replace`, { person_id: hind.id, reason: 'Empêchement' });
    expect(replaced.status).toBe(200);
    const hindRow = replaced.body.travellers.find((t: any) => t.id === replaced.body.traveller_id);
    expect(hindRow).toMatchObject({ person_id: hind.id, occupancy: 1, price_minor: 3_000_000, status: 'active', tier_id: aliRow.tier_id });
    expect(replaced.body.travellers.find((t: any) => t.id === aliRow.id)).toMatchObject({ status: 'cancelled', cancel_fee_minor: 0, is_lead: false });
    expect(replaced.body.lines.find((l: any) => l.kind === 'package' && l.traveller_id === hindRow.id)).toMatchObject({ total_minor: 3_000_000 });
    expect(replaced.body.total_minor).toBe(priced.body.total_minor);
    // Ali is free to travel on another file of the same departure; Hind is not.
    expect((await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ person_id: ali.id, occupancy: 2 }] })).status).toBe(200);
    const taken = await a.api.post(`/bookings/${file.id}/travellers/${omarRow.id}/replace`, { person_id: hind.id });
    expect(taken.body.error.code).toBe('already_booked');

    // A mahram must be someone else.
    const self = await a.api.patch(`/bookings/${file.id}/travellers/${hindRow.id}`, { mahram_person_id: hind.id });
    expect(self.status).toBe(400);
    const mahram = await a.api.patch(`/bookings/${file.id}/travellers/${hindRow.id}`, { mahram_person_id: omar.id });
    expect(mahram.body.travellers.find((t: any) => t.id === hindRow.id).mahram_person_id).toBe(omar.id);

    expect((await a.api.post(`/bookings/${file.id}/travellers`, { person_id: nour.id, occupancy: 2, tier_id: (await makeDeparture(a)).tiers[0].id })).body.error.code).toBe('tier_invalid');
    expect(await auditActions(a, file.id)).toEqual([
      'booking.created',
      'booking.traveller_added',
      'booking.traveller_updated',
      'booking.traveller_updated',
      'booking.traveller_price_set',
      'booking.traveller_replaced',
      'booking.traveller_updated',
    ]);
  });

  it('warns about a missing mahram only when the agency asks for one', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const young = await makePerson(a, { first_name: 'Imane', sex: 'F', birth_date: bornYearsAgo(30) });
    const brother = await makePerson(a, { first_name: 'Karim', sex: 'M', birth_date: bornYearsAgo(35) });
    const file = await createQuote(a, dep, [young, brother]);
    expect(file.warnings.map((w: any) => w.code)).not.toContain('mahram_missing');

    await a.tenant((db) => db.exec(`UPDATE agency SET settings = settings || '{"mahram_required_under_age": 45}'::jsonb WHERE id = $1`, [a.agencyId]));
    const asked = await a.api.get(`/bookings/${file.id}`);
    expect(asked.body.warnings.filter((w: any) => w.code === 'mahram_missing')).toMatchObject([{ person_id: young.id, age: 30, required_under_age: 45 }]);

    const youngRow = file.travellers.find((t: any) => t.person_id === young.id);
    const set = await a.api.patch(`/bookings/${file.id}/travellers/${youngRow.id}`, { mahram_person_id: brother.id });
    expect(set.body.warnings.map((w: any) => w.code)).not.toContain('mahram_missing');
  });
});

describe('the list', () => {
  it('filters, searches and carries customer, pax count and balance on each row', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const dep2 = await makeDeparture(a);
    const [sami, leila, anas] = [
      await makePerson(a, { first_name: 'Sami', last_name: 'Berrada', phone: '0661234567' }),
      await makePerson(a, { first_name: 'Leila', last_name: 'Tazi', phone: '0677000111' }),
      await makePerson(a, { first_name: 'Anas', last_name: 'Chraibi' }),
    ];
    const one = await createQuote(a, dep, [sami, anas]);
    const two = await createQuote(a, dep2, [leila]);

    const all = await a.api.get('/bookings');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    // Most recent first.
    expect(all.body.items.map((b: any) => b.ref)).toEqual([two.ref, one.ref]);
    expect(all.body.items[1]).toMatchObject({ customer_name: 'Sami Berrada', customer_phone: '0661234567', pax_count: 2, total_minor: 2 * ECO.double, paid_minor: 0, balance_minor: 2 * ECO.double, departure_code: dep.departure.code });

    const refs = async (query: string) => (await a.api.get(`/bookings?${query}`)).body.items.map((b: any) => b.ref);
    expect(await refs('q=berrada')).toEqual([one.ref]);
    expect(await refs('q=0677000')).toEqual([two.ref]);
    expect(await refs(`q=${one.ref.toLowerCase()}`)).toEqual([one.ref]);
    expect(await refs('q=100%25')).toEqual([]);
    expect(await refs(`departure_id=${dep2.departure.id}`)).toEqual([two.ref]);
    expect(await refs(`customer_person_id=${sami.id}`)).toEqual([one.ref]);
    expect(await refs('status=option,confirmed')).toEqual([]);
    expect(await refs('status=quote&kind=umrah&limit=1')).toEqual([two.ref]);
    expect(await refs('status=quote&limit=1&offset=1')).toEqual([one.ref]);
    expect(await refs(`sales_user_id=${a.ownerId}&with_balance=true`)).toEqual([two.ref, one.ref]);
    const today = await localDate(a);
    expect(await refs(`from=${today}&to=${today}`)).toEqual([two.ref, one.ref]);
    expect(await refs(`from=${await localDate(a, 1)}`)).toEqual([]);
    expect(await refs(`date_field=travel_start&from=${dep.departure.departs_on}&to=${dep.departure.departs_on}`)).toEqual([two.ref, one.ref]);
    expect(await refs(`date_field=travel_start&to=${await localDate(a, 10)}`)).toEqual([]);
    expect((await a.api.get('/bookings?status=nonsense')).status).toBe(400);
  });
});

describe('a departure sold in one tier', () => {
  it('prices and books without asking for the tier, and still asks when there are two', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const twoTiers = await a.api.post('/bookings/price-preview', { departure_id: dep.departure.id, travellers: [{ occupancy: 2 }] });
    expect(twoTiers.status).toBe(400);

    const [eco, conf] = dep.tiers;
    await a.tenant(async (db) => {
      await db.exec('DELETE FROM departure_price WHERE tier_id = $1', [conf.id]);
      await db.exec('DELETE FROM departure_tier WHERE id = $1', [conf.id]);
    });
    const preview = await a.api.post('/bookings/price-preview', { departure_id: dep.departure.id, travellers: [{ occupancy: 2 }, { occupancy: 2 }] });
    expect(preview.status).toBe(200);
    expect(preview.body.travellers.map((t: any) => [t.tier_id, t.price_minor])).toEqual([[eco.id, ECO.double], [eco.id, ECO.double]]);

    const people = [await makePerson(a, { first_name: 'Youssef', birth_date: '1970-05-01' }), await makePerson(a, { first_name: 'Hafsa', sex: 'F', birth_date: '1972-08-12' })];
    const created = await a.api.post('/bookings', {
      kind: 'umrah',
      departure_id: dep.departure.id,
      customer_person_id: people[0]!.id,
      travellers: people.map((p) => ({ person_id: p.id, occupancy: 2 })),
    });
    expect(created.status).toBe(200);
    expect(created.body.tier_id).toBe(eco.id);
    expect(created.body.total_minor).toBe(2 * ECO.double);
  });
});
