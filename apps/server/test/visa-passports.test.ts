// Visa module: the passports the agency keeps. Every hand-over is a line; the last line says where the passport is.
import { describe, expect, it } from 'vitest';
import { localDate } from './bookings.fixtures';
import { refusal } from './departures.fixtures';
import { makeAgency, type TestAgency } from './helpers';
import { journal, makePerson, makeUmrahGroup, ok, openWorkItems, validPassport } from './visa.fixtures';

const moves = (api: TestAgency['api'], body: Record<string, unknown>) => api.post('/passports/moves', body);
const locationOf = (a: TestAgency, personId: string) => a.tenant((db) => db.maybeOne('SELECT * FROM v_passport_location WHERE person_id = $1', [personId]));
const linesOf = async (a: TestAgency, personId: string) => (await a.tenant((db) => db.query('SELECT action FROM passport_custody WHERE person_id = $1 ORDER BY at', [personId]))).map((l) => l.action);

describe('passports in custody', () => {
  it('follows a passport from the customer to the partner, the guide and back, and refuses a broken chain', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const manPassport = await validPassport(a, g.man.person.id);
    const group = [g.man.id, g.woman.id, g.boy.id];
    const people = [g.man.person.id, g.woman.person.id, g.boy.person.id];

    // Nothing leaves that the agency does not hold.
    for (const action of ['sent_to_partner', 'handed_to_guide', 'returned_to_customer']) {
      const res = await moves(a.api, { traveller_ids: group, action, counterparty: 'Société Al Haramain' });
      expect(refusal(res), action).toEqual([422, 'not_in_custody']);
      expect(res.body.error.details.persons).toHaveLength(3);
      expect(res.body.error.details.persons[0]).toMatchObject({ holder: 'none' });
    }
    expect(await locationOf(a, g.man.person.id)).toBeNull();

    // The family leaves three passports at the counter.
    const received = ok(await moves(a.api, { traveller_ids: group, action: 'received_from_customer', location: 'Coffre agence Maarif', note: 'Déposés par le père' }));
    expect(received).toMatchObject({ action: 'received_from_customer', holder: 'agency', moved: 3 });
    expect(received.ids).toHaveLength(3);
    const line = received.items.find((i: any) => i.person_id === g.man.person.id);
    expect(line).toMatchObject({
      action: 'received_from_customer', holder: 'agency', booking_traveller_id: g.man.id, booking_ref: g.bk.booking.ref, location: 'Coffre agence Maarif', note: 'Déposés par le père',
      person_document_id: manPassport.id, passport_no: manPassport.number, user_id: a.ownerId, first_name: 'Youssef', counterparty: null,
    });
    // A traveller without a passport on file can still hand one in: the line simply names no document.
    expect(received.items.find((i: any) => i.person_id === g.boy.person.id)).toMatchObject({ person_document_id: null, passport_no: null });
    expect(await locationOf(a, g.man.person.id)).toMatchObject({ holder: 'agency', last_action: 'received_from_customer', location: 'Coffre agence Maarif', person_document_id: manPassport.id, booking_traveller_id: g.man.id });

    // Received twice: refused, for the whole batch, and it says who.
    const other = await makePerson(a, { first_name: 'Nadia', last_name: 'Kettani', sex: 'F' });
    const twice = await moves(a.api, { person_ids: [g.man.person.id, other.id], action: 'received_from_customer' });
    expect(refusal(twice)).toEqual([422, 'already_in_custody']);
    expect(twice.body.error.details.persons).toMatchObject([{ person_id: g.man.person.id, holder: 'agency' }]);
    expect(await locationOf(a, other.id)).toBeNull();
    expect(refusal(await moves(a.api, { person_ids: people, action: 'returned_from_partner' }))).toEqual([422, 'already_in_custody']);

    // Leaving for someone else: who takes them must be written.
    expect(refusal(await moves(a.api, { person_ids: people, action: 'sent_to_partner' }))).toEqual([422, 'counterparty_required']);
    expect(refusal(await moves(a.api, { person_ids: people, action: 'handed_to_guide', counterparty: ' ' }))).toEqual([422, 'counterparty_required']);
    ok(await moves(a.api, { person_ids: people, action: 'sent_to_partner', counterparty: 'Société Al Haramain', location: 'Bureau de Casablanca' }));
    expect(await locationOf(a, g.woman.person.id)).toMatchObject({ holder: 'partner', counterparty: 'Société Al Haramain', location: 'Bureau de Casablanca' });
    // With the partner: the agency can neither send them again nor give them back.
    expect(refusal(await moves(a.api, { person_ids: people, action: 'returned_to_customer' }))).toEqual([422, 'not_in_custody']);
    expect(refusal(await moves(a.api, { person_ids: people, action: 'sent_to_partner', counterparty: 'X' }))).toEqual([422, 'not_in_custody']);

    // Back from the partner (the line remembers from whom), then to the guide for the trip.
    const back = ok(await moves(a.api, { person_ids: people, action: 'returned_from_partner' }));
    expect(back.items.map((i: any) => i.counterparty)).toEqual(['Société Al Haramain', 'Société Al Haramain', 'Société Al Haramain']);
    ok(await moves(a.api, { traveller_ids: group, action: 'handed_to_guide', counterparty: 'Guide Rachid Amrani' }));
    expect(await locationOf(a, g.boy.person.id)).toMatchObject({ holder: 'guide', counterparty: 'Guide Rachid Amrani' });
    // The guide brings back two; the third stays with the guide.
    ok(await moves(a.api, { person_ids: [g.man.person.id, g.woman.person.id], action: 'returned_from_partner' }));
    ok(await moves(a.api, { person_ids: [g.man.person.id], action: 'returned_to_customer' }));
    expect(await locationOf(a, g.man.person.id)).toMatchObject({ holder: 'customer', last_action: 'returned_to_customer' });
    expect(await linesOf(a, g.man.person.id)).toEqual(['received_from_customer', 'sent_to_partner', 'returned_from_partner', 'handed_to_guide', 'returned_from_partner', 'returned_to_customer']);
    expect((await journal(a, 'passport.moved', g.man.person.id)).map((j) => [j.detail.from_holder, j.detail.to_holder])).toEqual([
      ['none', 'agency'], ['agency', 'partner'], ['partner', 'agency'], ['agency', 'guide'], ['guide', 'agency'], ['agency', 'customer'],
    ]);

    // Where is each passport of the group?
    const depId = g.dep.departure.id;
    const where = ok(await a.api.get(`/passports?departure_id=${depId}`));
    expect(where.total).toBe(3);
    expect(where.counts).toEqual({ agency: 1, partner: 0, guide: 1, customer: 1, lost: 0, none: 0 });
    const row = (personId: string) => where.items.find((i: any) => i.person_id === personId);
    expect(row(g.man.person.id)).toMatchObject({ holder: 'customer', booking_traveller_id: g.man.id, booking_ref: g.bk.booking.ref, passport_no: manPassport.number, passport_expires_on: manPassport.expires_on, first_name: 'Youssef' });
    expect(row(g.woman.person.id)).toMatchObject({ holder: 'agency', last_action: 'returned_from_partner', counterparty: 'Guide Rachid Amrani' });
    expect(row(g.boy.person.id)).toMatchObject({ holder: 'guide', counterparty: 'Guide Rachid Amrani', passport_no: null });
    expect(ok(await a.api.get(`/passports?departure_id=${depId}&holder=guide`))).toMatchObject({ total: 1, items: [{ person_id: g.boy.person.id }] });
    expect(ok(await a.api.get(`/passports?departure_id=${depId}&holder=none`)).total).toBe(0);
    // A traveller added later, whose passport nobody took in yet.
    const { makeBooking } = await import('./helpers');
    const late = await makeBooking(a, g.dep, [{ first_name: 'Ilyas', last_name: 'Berrada' }]);
    const none = ok(await a.api.get(`/passports?departure_id=${depId}&holder=none`));
    expect(none).toMatchObject({ total: 1, items: [{ person_id: late.travellers[0].person.id, holder: 'none', last_action: null, booking_traveller_id: late.travellers[0].id }] });
    expect(none.counts.none).toBe(1);
    // Across the agency: everyone whose passport was ever handled.
    const all = ok(await a.api.get('/passports'));
    expect(all.total).toBe(3);
    expect(ok(await a.api.get('/passports?holder=agency')).items.map((i: any) => i.person_id)).toEqual([g.woman.person.id]);
    expect(ok(await a.api.get(`/passports?q=${manPassport.number}`)).items.map((i: any) => i.person_id)).toEqual([g.man.person.id]);
    expect(ok(await a.api.get('/passports?q=khadija')).total).toBe(1);
    expect(refusal(await a.api.get('/passports?holder=none'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/passports?holder=somewhere'))).toEqual([400, 'validation']);

    // The history of one person, newest first.
    const history = ok(await a.api.get(`/persons/${g.man.person.id}/passport-custody`));
    expect(history.person).toMatchObject({ id: g.man.person.id, first_name: 'Youssef' });
    expect(history.current).toMatchObject({ holder: 'customer', last_action: 'returned_to_customer' });
    expect(history.total).toBe(6);
    expect(history.items.map((i: any) => [i.action, i.holder])[0]).toEqual(['returned_to_customer', 'customer']);
    expect(history.items.at(-1)).toMatchObject({ action: 'received_from_customer', user_name: expect.any(String), passport_no: manPassport.number, booking_ref: g.bk.booking.ref });
    expect(ok(await a.api.get(`/persons/${other.id}/passport-custody`))).toMatchObject({ current: { holder: 'none', last_action: null }, items: [], total: 0 });
  });

  it('accepts a loss whatever the record says, raises an urgent work item, and closes it when the passport is found', async () => {
    const a = await makeAgency();
    const never = await makePerson(a, { first_name: 'Samir', last_name: 'Lahlou' });
    const held = await makePerson(a, { first_name: 'Hind', last_name: 'Lahlou', sex: 'F' });
    const passport = await validPassport(a, held.id);
    ok(await moves(a.api, { person_ids: [held.id], action: 'received_from_customer' }));
    ok(await moves(a.api, { person_ids: [held.id], action: 'sent_to_partner', counterparty: 'Consulat — coursier Atlas' }));

    const lost = ok(await moves(a.api, { person_ids: [never.id, held.id], action: 'lost', note: 'Signalé par le coursier' }));
    expect(lost).toMatchObject({ action: 'lost', holder: 'lost', moved: 2 });
    expect(await locationOf(a, held.id)).toMatchObject({ holder: 'lost', last_action: 'lost' });
    expect(await locationOf(a, never.id)).toMatchObject({ holder: 'lost' });
    const todo = await openWorkItems(a, 'passport_lost', held.id);
    expect(todo).toMatchObject([{ entity_type: 'person', priority: 'urgent', created_by: a.ownerId }]);
    expect(todo[0].detail).toContain(passport.number);
    expect(todo[0].detail).toContain('Consulat — coursier Atlas');
    expect(await openWorkItems(a, 'passport_lost', never.id)).toHaveLength(1);
    // Declared lost twice: a second line, not a second work item.
    ok(await moves(a.api, { person_ids: [held.id], action: 'lost' }));
    expect(await openWorkItems(a, 'passport_lost', held.id)).toHaveLength(1);
    expect(ok(await a.api.get('/passports?holder=lost')).total).toBe(2);
    // A lost passport is not in custody.
    expect(refusal(await moves(a.api, { person_ids: [held.id], action: 'returned_to_customer' }))).toEqual([422, 'not_in_custody']);
    // Found: it comes in again and the alarm stops.
    ok(await moves(a.api, { person_ids: [held.id], action: 'returned_from_partner', counterparty: 'Consulat — coursier Atlas' }));
    expect(await locationOf(a, held.id)).toMatchObject({ holder: 'agency' });
    expect(await openWorkItems(a, 'passport_lost', held.id)).toHaveLength(0);
    expect(await openWorkItems(a, 'passport_lost', never.id)).toHaveLength(1);
  });

  it('gives the data of a hand-over slip for one movement', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const today = await localDate(a);
    const passport = await validPassport(a, g.woman.person.id);
    const group = [g.man.id, g.woman.id, g.boy.id];
    const received = ok(await moves(a.api, { traveller_ids: group, action: 'received_from_customer' }));
    const sentOut = ok(await moves(a.api, { traveller_ids: group, action: 'sent_to_partner', counterparty: 'Société Al Haramain', location: 'Casablanca', note: 'Dépôt visa groupe' }));

    const slip = ok(await a.api.get(`/passports/slip?ids=${sentOut.ids.join(',')}`));
    expect(slip).toMatchObject({ action: 'sent_to_partner', direction: 'outgoing', counterparty: 'Société Al Haramain', location: 'Casablanca', date: today, total: 3 });
    expect(slip.agency).toMatchObject({ trade_name: 'Agence Test' });
    expect(slip.handled_by).toMatchObject([{ id: a.ownerId, full_name: expect.any(String) }]);
    expect(slip.passports).toHaveLength(3);
    expect(slip.passports.find((p: any) => p.person_id === g.woman.person.id)).toMatchObject({ first_name: 'Khadija', passport_no: passport.number, passport_expires_on: passport.expires_on, booking_ref: g.bk.booking.ref, note: 'Dépôt visa groupe' });
    expect(ok(await a.api.get(`/passports/slip?ids=${received.ids[0]}`))).toMatchObject({ action: 'received_from_customer', direction: 'incoming', total: 1, counterparty: null });

    // Two different movements do not make one slip; unknown and malformed ids are refused.
    const mixed = await a.api.get(`/passports/slip?ids=${received.ids[0]},${sentOut.ids[0]}`);
    expect(refusal(mixed)).toEqual([422, 'slip_mixed']);
    expect(mixed.body.error.details.differs).toEqual(['action', 'counterparty']);
    expect((await a.api.get(`/passports/slip?ids=${sentOut.ids[0]},00000000-0000-4000-8000-000000000000`)).status).toBe(404);
    expect(refusal(await a.api.get('/passports/slip?ids=abc'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/passports/slip'))).toEqual([400, 'validation']);
  });

  it('checks the request, the permissions and the agency', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    const person = g.man.person.id;

    expect(refusal(await moves(a.api, { action: 'received_from_customer' }))).toEqual([400, 'validation']);
    expect(refusal(await moves(a.api, { person_ids: [person], traveller_ids: [g.man.id], action: 'received_from_customer' }))).toEqual([400, 'validation']);
    expect(refusal(await moves(a.api, { person_ids: [], action: 'received_from_customer' }))).toEqual([400, 'validation']);
    expect(refusal(await moves(a.api, { person_ids: [person], action: 'borrowed' }))).toEqual([400, 'validation']);
    expect(refusal(await moves(a.api, { person_ids: [person], action: 'lost', at: '2026-01-01' }))).toEqual([400, 'validation']);
    expect((await moves(a.api, { person_ids: [person, '00000000-0000-4000-8000-000000000000'], action: 'received_from_customer' })).status).toBe(404);
    expect((await moves(a.api, { traveller_ids: ['00000000-0000-4000-8000-000000000000'], action: 'received_from_customer' })).status).toBe(404);
    expect(await locationOf(a, person)).toBeNull();
    // The same person sent twice is one passport.
    expect(ok(await moves(a.api, { person_ids: [person, person], action: 'received_from_customer' })).moved).toBe(1);

    // The counter takes passports in and gives them back; sending them out is the visa desk's work.
    const counter = await a.userWithRole('sales_agent');
    const viewer = await a.userWithRole('viewer');
    const cashier = await a.userWithRole('cashier');
    expect(ok(await moves(counter.api, { traveller_ids: [g.woman.id], action: 'received_from_customer' })).items[0]).toMatchObject({ user_id: counter.userId });
    expect((await moves(counter.api, { traveller_ids: [g.woman.id], action: 'sent_to_partner', counterparty: 'X' })).status).toBe(403);
    expect((await moves(counter.api, { traveller_ids: [g.woman.id], action: 'lost' })).status).toBe(403);
    expect(ok(await moves(counter.api, { traveller_ids: [g.woman.id], action: 'returned_to_customer' })).holder).toBe('customer');
    expect((await moves(viewer.api, { person_ids: [person], action: 'returned_to_customer' })).status).toBe(403);
    expect((await viewer.api.get('/passports')).status).toBe(200);
    expect((await moves(cashier.api, { person_ids: [person], action: 'returned_to_customer' })).status).toBe(403);
    for (const url of ['/passports', `/persons/${person}/passport-custody`, '/passports/slip?ids=00000000-0000-4000-8000-000000000000']) expect((await cashier.api.get(url)).status, url).toBe(403);

    // Another agency sees nothing and can move nothing.
    const line = (await a.tenant((db) => db.one('SELECT id FROM passport_custody WHERE person_id = $1 LIMIT 1', [person]))).id;
    expect((await moves(b.api, { person_ids: [person], action: 'lost' })).status).toBe(404);
    expect((await moves(b.api, { traveller_ids: [g.man.id], action: 'lost' })).status).toBe(404);
    expect((await b.api.get(`/persons/${person}/passport-custody`)).status).toBe(404);
    expect((await b.api.get(`/passports/slip?ids=${line}`)).status).toBe(404);
    expect((await b.api.get(`/passports?departure_id=${g.dep.departure.id}`)).status).toBe(404);
    expect(ok(await b.api.get('/passports'))).toMatchObject({ items: [], total: 0 });
    expect(await openWorkItems(a, 'passport_lost', person)).toHaveLength(0);
    expect(await locationOf(a, person)).toMatchObject({ holder: 'agency' });
  });

  it('puts held passports away in a place, lists what each place holds, and refuses to store what the agency does not hold', async () => {
    const a = await makeAgency();
    const g = await makeUmrahGroup(a);
    const group = [g.man.id, g.woman.id, g.boy.id];
    const people = [g.man.person.id, g.woman.person.id, g.boy.person.id];
    const depId = g.dep.departure.id;

    // A passport nobody took in has no place.
    expect(refusal(await moves(a.api, { traveller_ids: group, action: 'stored', location: 'Coffre' }))).toEqual([422, 'not_in_custody']);
    ok(await moves(a.api, { traveller_ids: group, action: 'received_from_customer', location: 'Comptoir' }));
    // The place is the whole point of the line.
    expect(refusal(await moves(a.api, { traveller_ids: group, action: 'stored' }))).toEqual([422, 'location_required']);
    expect(refusal(await moves(a.api, { traveller_ids: group, action: 'stored', location: '  ' }))).toEqual([422, 'location_required']);

    const stored = ok(await moves(a.api, { person_ids: [g.man.person.id, g.woman.person.id], action: 'stored', location: 'Coffre — boîte 2', note: 'Dossier visa complet' }));
    expect(stored).toMatchObject({ action: 'stored', holder: 'agency', moved: 2 });
    expect(await locationOf(a, g.man.person.id)).toMatchObject({ holder: 'agency', last_action: 'stored', location: 'Coffre — boîte 2', counterparty: null });
    expect(await locationOf(a, g.boy.person.id)).toMatchObject({ holder: 'agency', last_action: 'received_from_customer', location: 'Comptoir' });
    const lastJournal = (await journal(a, 'passport.moved', g.man.person.id)).at(-1);
    expect(lastJournal.detail).toMatchObject({ action: 'stored', from_holder: 'agency', to_holder: 'agency', location: 'Coffre — boîte 2', batch_id: stored.batch_id });
    expect(lastJournal.summary).toContain('rangé (Coffre — boîte 2)');

    // The shelves at a glance, and one shelf alone.
    const board = ok(await a.api.get(`/passports?departure_id=${depId}`));
    expect(board.counts.agency).toBe(3);
    expect(board.places).toEqual([{ location: 'Coffre — boîte 2', n: 2 }, { location: 'Comptoir', n: 1 }]);
    const shelf = ok(await a.api.get(`/passports?departure_id=${depId}&location=${encodeURIComponent('coffre — boîte 2')}`));
    expect(shelf.total).toBe(2);
    expect(shelf.items.map((i: any) => i.person_id).sort()).toEqual([g.man.person.id, g.woman.person.id].sort());
    expect(shelf.places).toHaveLength(2);
    expect(ok(await a.api.get(`/passports?location=Comptoir&holder=agency`))).toMatchObject({ total: 1, items: [{ person_id: g.boy.person.id, location: 'Comptoir' }] });
    expect(ok(await a.api.get('/passports?location=Grenier')).total).toBe(0);

    // A stored passport is still the agency's: it can leave, and what has left is in no place of the agency.
    ok(await moves(a.api, { person_ids: [g.man.person.id], action: 'returned_to_customer' }));
    const after = ok(await a.api.get('/passports'));
    expect(after.places).toEqual([{ location: 'Coffre — boîte 2', n: 1 }, { location: 'Comptoir', n: 1 }]);
    expect(refusal(await moves(a.api, { person_ids: [g.man.person.id], action: 'stored', location: 'Coffre' }))).toEqual([422, 'not_in_custody']);
    // Taken in with no place written: listed under "no place", and found alone.
    const loose = await makePerson(a, { first_name: 'Hind', last_name: 'Berrada', sex: 'F' });
    ok(await moves(a.api, { person_ids: [loose.id], action: 'received_from_customer' }));
    const withLoose = ok(await a.api.get('/passports?without_location=1'));
    expect(withLoose).toMatchObject({ total: 1, items: [{ person_id: loose.id, holder: 'agency', location: null }] });
    expect(withLoose.places).toEqual([{ location: 'Coffre — boîte 2', n: 1 }, { location: 'Comptoir', n: 1 }, { location: null, n: 1 }]);
    expect(ok(await a.api.get(`/passports?departure_id=${depId}&without_location=1`)).total).toBe(0);
    // Changing shelf is the visa desk's work, not the counter's.
    const counter = await a.userWithRole('sales_agent');
    expect((await moves(counter.api, { person_ids: [people[1]], action: 'stored', location: 'Armoire' })).status).toBe(403);
    // Nobody signs for a change of shelf.
    expect(refusal(await a.api.get(`/passports/slip?batch=${stored.batch_id}`))).toEqual([422, 'no_slip']);
    expect(refusal(await a.api.get(`/passports/slip?ids=${stored.ids[0]}`))).toEqual([422, 'no_slip']);
  });

  it('keeps what was recorded in one action together: one slip for a family, found again later', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const g = await makeUmrahGroup(a);
    const single = await makePerson(a, { first_name: 'Nadia', last_name: 'Kettani', sex: 'F' });
    const family = [g.man.id, g.woman.id, g.boy.id];

    const received = ok(await moves(a.api, { traveller_ids: family, action: 'received_from_customer', location: 'Coffre' }));
    expect(received.batch_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(received.items.map((i: any) => i.batch_id))).toEqual(new Set([received.batch_id]));
    const alone = ok(await moves(a.api, { person_ids: [single.id], action: 'received_from_customer', location: 'Coffre' }));
    expect(alone.batch_id).not.toBe(received.batch_id);

    // The family's slip, by the hand-over: the three passports and nobody else's.
    const slip = ok(await a.api.get(`/passports/slip?batch=${received.batch_id}`));
    expect(slip).toMatchObject({ batch_id: received.batch_id, action: 'received_from_customer', direction: 'incoming', location: 'Coffre', total: 3 });
    expect(slip.passports.map((p: any) => p.person_id).sort()).toEqual([g.man.person.id, g.woman.person.id, g.boy.person.id].sort());
    // Lines picked by hand across two hand-overs still make a slip (same movement, same day), but it is no single hand-over.
    expect(ok(await a.api.get(`/passports/slip?ids=${received.ids[0]},${alone.ids[0]}`))).toMatchObject({ batch_id: null, total: 2 });
    expect(refusal(await a.api.get(`/passports/slip?ids=${received.ids[0]}&batch=${received.batch_id}`))).toEqual([400, 'validation']);
    expect((await a.api.get('/passports/slip?batch=00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await b.api.get(`/passports/slip?batch=${received.batch_id}`)).status).toBe(404);

    ok(await moves(a.api, { traveller_ids: family, action: 'handed_to_guide', counterparty: 'Guide Rachid Amrani' }));

    // The hand-overs, newest first.
    const all = ok(await a.api.get('/passports/batches'));
    expect(all.total).toBe(3);
    expect(all.items.map((i: any) => [i.action, i.total, i.holder])).toEqual([['handed_to_guide', 3, 'guide'], ['received_from_customer', 1, 'agency'], ['received_from_customer', 3, 'agency']]);
    expect(all.items[0]).toMatchObject({ counterparty: 'Guide Rachid Amrani', location: null, user_id: a.ownerId, user_name: expect.any(String) });
    expect(all.items[2]).toMatchObject({ batch_id: received.batch_id, location: 'Coffre', counterparty: null });
    expect(all.items[2].names).toHaveLength(3);
    expect(all.items[1].names).toEqual(['Kettani Nadia']);
    // Those of one departure: the person who is not on it is left out.
    const ofDeparture = ok(await a.api.get(`/passports/batches?departure_id=${g.dep.departure.id}`));
    expect(ofDeparture.total).toBe(2);
    expect(ofDeparture.items.map((i: any) => i.action)).toEqual(['handed_to_guide', 'received_from_customer']);
    expect(ok(await a.api.get('/passports/batches?limit=1&offset=1'))).toMatchObject({ total: 3, items: [{ batch_id: alone.batch_id }] });

    // One file of the departure: the family, to pick it in one go.
    const file = ok(await a.api.get(`/passports?departure_id=${g.dep.departure.id}&booking_id=${g.bk.booking.id}`));
    expect(file.total).toBe(3);
    expect(file.items.map((i: any) => i.person_id).sort()).toEqual([g.man.person.id, g.woman.person.id, g.boy.person.id].sort());
    expect(file.items.every((i: any) => i.booking_id === g.bk.booking.id && i.holder === 'guide')).toBe(true);
    expect(ok(await a.api.get(`/passports?departure_id=${g.dep.departure.id}&booking_id=00000000-0000-4000-8000-000000000000`))).toMatchObject({ items: [], total: 0 });
    expect(refusal(await a.api.get(`/passports?booking_id=${g.bk.booking.id}`))).toEqual([400, 'validation']);

    // Rights and the other agency.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get('/passports/batches')).status).toBe(403);
    expect(ok(await b.api.get('/passports/batches'))).toEqual({ items: [], total: 0 });
    expect((await b.api.get(`/passports/batches?departure_id=${g.dep.departure.id}`)).status).toBe(404);
  });
});
