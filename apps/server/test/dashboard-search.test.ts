// GET /search: people, files, departures and receipts, five of each at most, only what the caller may read.
import { beforeAll, describe, expect, it } from 'vitest';
import { addBranch, addPassport, addPayment, agencyDay } from './dashboard.fixtures';
import { makeAgency, makeBooking, makeClient, makeDeparture, makePerson, type TestAgency, type TestBooking, type TestDeparture, uniq } from './helpers';

describe('search', () => {
  let a: TestAgency;
  let dep: TestDeparture;
  let fatima: any;
  let omar: any;
  let file: TestBooking;
  let receipt: any;
  const family = uniq('Zerhouni');

  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a, { title: 'Omra Ramadan Été', departs_on: agencyDay(25), returns_on: agencyDay(39) });
    fatima = await makePerson(a, { first_name: 'Fatima-Zahra', last_name: `Bénali ${family}`, sex: 'F', cin: 'BK 123456', phone: '+212661123456', city: 'Rabat' });
    omar = await makePerson(a, { first_name: 'Omar', last_name: 'El Idrissi', cin: 'JC98765', phone: '0522000000' });
    await addPassport(a, omar.id, agencyDay(900));
    await a.tenant((db) => db.exec(`UPDATE person_document SET number = 'XA 4455667' WHERE person_id = $1`, [omar.id]));
    await makePerson(a, { first_name: 'Ancien', last_name: `Bénali ${family}`, is_archived: true });
    file = await makeBooking(a, dep, [{ person_id: fatima.id }]);
    receipt = await addPayment(a, { booking_id: file.booking.id, amount_minor: 300_000, receipt_no: `RC-2026-${uniq('').toUpperCase()}` });
  });

  const search = async (api: TestAgency['api'], q: string) => {
    const res = await api.get(`/search?q=${encodeURIComponent(q)}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  };

  it('asks for a sign-in and at least two characters', async () => {
    expect((await makeClient(a.app).get('/search?q=benali')).status).toBe(401);
    expect((await a.api.get('/search')).status).toBe(400);
    expect((await a.api.get('/search?q=a')).status).toBe(400);
    expect((await a.api.get('/search?q=%20%20a%20')).status).toBe(400);
    expect((await a.api.get(`/search?q=${'x'.repeat(101)}`)).status).toBe(400);
  });

  it('finds a person by name without accents, by CIN, by phone and by passport number', async () => {
    const byName = await search(a.api, `benali ${family.toLowerCase()} fatima`);
    expect(byName.persons).toHaveLength(1);
    expect(byName.persons[0]).toEqual({
      id: fatima.id,
      first_name: 'Fatima-Zahra',
      last_name: `Bénali ${family}`,
      first_name_ar: null,
      last_name_ar: null,
      cin: 'BK 123456',
      phone: '+212661123456',
      city: 'Rabat',
      passport_no: null,
    });
    expect((await search(a.api, 'bk123456')).persons.map((p: any) => p.id)).toEqual([fatima.id]);
    expect((await search(a.api, '0661 12 34 56')).persons.map((p: any) => p.id)).toEqual([fatima.id]);
    expect((await search(a.api, '00212 661-123456')).persons.map((p: any) => p.id)).toEqual([fatima.id]);
    const byPassport = await search(a.api, 'xa4455667');
    expect(byPassport.persons.map((p: any) => p.id)).toEqual([omar.id]);
    expect(byPassport.persons[0].passport_no).toBe('XA 4455667');
    // The archived namesake stays out; a wildcard is a plain character.
    expect((await search(a.api, family)).persons.map((p: any) => p.id)).toEqual([fatima.id]);
    expect((await search(a.api, '%%')).persons).toEqual([]);
  });

  it('finds a file by its reference, a departure by code or name, a receipt by its number', async () => {
    const byRef = await search(a.api, file.booking.ref);
    expect(byRef.bookings).toEqual([
      {
        id: file.booking.id,
        ref: file.booking.ref,
        kind: 'umrah',
        status: 'confirmed',
        branch_id: a.branchId,
        travel_start: agencyDay(25),
        departure_id: dep.departure.id,
        departure_code: dep.departure.code,
        customer_name: `Fatima-Zahra Bénali ${family}`,
      },
    ]);
    // Typed without its dashes, in lower case.
    expect((await search(a.api, file.booking.ref.replace(/-/g, ' ').toLowerCase())).bookings.map((b: any) => b.id)).toEqual([file.booking.id]);

    const byCode = await search(a.api, dep.departure.code.toLowerCase());
    expect(byCode.departures).toEqual([
      { id: dep.departure.id, code: dep.departure.code, title: 'Omra Ramadan Été', title_ar: null, kind: 'umrah', status: 'open', branch_id: null, departs_on: agencyDay(25), returns_on: agencyDay(39) },
    ]);
    expect((await search(a.api, 'ramadan ete')).departures.map((d: any) => d.id)).toEqual([dep.departure.id]);
    expect((await search(a.api, 'ramadan hiver')).departures).toEqual([]);

    const byReceipt = await search(a.api, receipt.receipt_no.toLowerCase());
    expect(byReceipt.payments).toHaveLength(1);
    expect(byReceipt.payments[0]).toMatchObject({ id: receipt.id, receipt_no: receipt.receipt_no, payer_name: 'Rachid Benali', method: 'transfer', amount_minor: 300_000, currency: 'MAD', status: 'valid', branch_id: a.branchId });
  });

  it('answers five of each at most, coming departures first', async () => {
    const clan = uniq('Tahiri');
    for (let i = 0; i < 7; i += 1) await makePerson(a, { first_name: `Prénom${i}`, last_name: clan });
    const people = await search(a.api, clan);
    expect(people.persons).toHaveLength(5);
    expect(people.persons.map((p: any) => p.first_name)).toEqual(['Prénom0', 'Prénom1', 'Prénom2', 'Prénom3', 'Prénom4']);

    const tag = uniq('Circuit');
    const past = await makeDeparture(a, { title: `${tag} passé`, kind: 'organised_tour', departs_on: agencyDay(-40), returns_on: agencyDay(-30), status: 'completed' });
    const far = await makeDeparture(a, { title: `${tag} lointain`, kind: 'organised_tour', departs_on: agencyDay(90), returns_on: agencyDay(97) });
    const near = await makeDeparture(a, { title: `${tag} proche`, kind: 'organised_tour', departs_on: agencyDay(5), returns_on: agencyDay(12) });
    expect((await search(a.api, tag)).departures.map((d: any) => d.id)).toEqual([near.departure.id, far.departure.id, past.departure.id]);
  });

  it('answers only the kinds the caller may read', async () => {
    const q = file.booking.ref;
    const guide = await search((await a.userWithRole('guide')).api, q);
    expect(Object.keys(guide).sort()).toEqual(['bookings', 'departures', 'q']);
    expect(guide.bookings).toHaveLength(1);

    const ops = await search((await a.userWithRole('operations')).api, `benali ${family}`);
    expect(Object.keys(ops).sort()).toEqual(['bookings', 'departures', 'persons', 'q']);
    expect(ops.persons).toHaveLength(1);

    const cashier = await search((await a.userWithRole('cashier')).api, receipt.receipt_no);
    expect(Object.keys(cashier).sort()).toEqual(['bookings', 'departures', 'payments', 'persons', 'q']);
    expect(cashier.payments).toHaveLength(1);

    const none = await a.userWithRole('viewer');
    await a.tenant((db) => db.exec('DELETE FROM user_role WHERE user_id = $1', [none.userId]));
    expect(await search(none.api, q)).toEqual({ q });
  });

  it('stays inside the caller\'s branches and agency', async () => {
    const fes = await addBranch(a, 'Agence Fès');
    const there = await makeBooking(a, dep, [{}], { branch_id: fes.id });
    const receiptThere = await addPayment(a, { booking_id: there.booking.id, amount_minor: 100_000, branch_id: fes.id });
    const local = await makeDeparture(a, { title: 'Circuit réservé Fès', kind: 'organised_tour', branch_id: fes.id });

    const here = await a.userWithRole('branch_manager', { branchId: a.branchId });
    expect((await search(here.api, there.booking.ref)).bookings).toEqual([]);
    expect((await search(here.api, receiptThere.receipt_no)).payments).toEqual([]);
    expect((await search(here.api, local.departure.code)).departures).toEqual([]);
    expect((await search(here.api, file.booking.ref)).bookings).toHaveLength(1);

    const atFes = await a.userWithRole('branch_manager', { branchId: fes.id });
    expect((await search(atFes.api, there.booking.ref)).bookings.map((b: any) => b.id)).toEqual([there.booking.id]);
    expect((await search(atFes.api, receiptThere.receipt_no)).payments.map((p: any) => p.id)).toEqual([receiptThere.id]);
    expect((await search(atFes.api, file.booking.ref)).bookings).toEqual([]);
    // People are the agency's register: every branch finds them.
    expect((await search(atFes.api, family)).persons).toHaveLength(1);

    const b = await makeAgency({ tradeName: 'Autre Agence' });
    const other = await search(b.api, file.booking.ref);
    expect(other).toEqual({ q: file.booking.ref, persons: [], bookings: [], departures: [], payments: [] });
    expect((await search(b.api, family)).persons).toEqual([]);
    expect((await search(b.api, receipt.receipt_no)).payments).toEqual([]);
  });
});
