// Bookings: tickets recorded on a file's lines, and the documents handed to the customer (numbered, frozen when issued).
import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { makeAgency, makeDeparture, makePerson, type TestAgency } from './helpers';
import { addPassport, auditActions, ECO, familyTravellers, localDate, makeFamily } from './bookings.fixtures';

const year = new Date().getFullYear();

/** A flight sold alone to one person, created through the API. */
async function flightFile(a: TestAgency, person: Record<string, unknown>, confirm = true): Promise<{ file: any; lineId: string; travellerId: string }> {
  const p = await makePerson(a, person);
  const created = await a.api.post('/bookings', {
    kind: 'single_service',
    customer_person_id: p.id,
    travel_start: await localDate(a, 30),
    travellers: [{ person_id: p.id }],
    lines: [{ kind: 'flight', label: 'Casablanca – Istanbul aller simple', person_id: p.id, unit_price_minor: 450_000, cost_minor: 400_000 }],
  });
  if (created.status !== 200) throw new Error(`flightFile failed: ${JSON.stringify(created.body)}`);
  const file = confirm ? (await a.api.post(`/bookings/${created.body.id}/confirm`, {})).body : created.body;
  return { file, lineId: file.lines[0].id, travellerId: file.travellers[0].id };
}

describe('tickets', () => {
  it('records tickets on a confirmed file, marks the line ticketed, refuses a number twice, and finds a file from a ticket or a PNR', async () => {
    const a = await makeAgency();
    const today = await localDate(a);
    const draft = await flightFile(a, { first_name: 'Hamza', last_name: 'Idrissi' }, false);
    const early = await a.api.post(`/bookings/${draft.file.id}/tickets`, { booking_line_id: draft.lineId, ticket_no: '147-2400000001' });
    expect(early.status).toBe(422);
    expect(early.body.error).toMatchObject({ code: 'bad_status', details: { status: 'quote', allowed: ['confirmed', 'completed'] } });

    const { file, lineId, travellerId } = await flightFile(a, { first_name: 'Salma', last_name: 'Bennani', sex: 'F' });
    const added = await a.api.post(`/bookings/${file.id}/tickets`, {
      booking_line_id: lineId,
      ticket_no: '147-2400012345',
      airline: 'AT',
      pnr: 'XK7P2M',
      fare_minor: 380_000,
      taxes_minor: 95_000,
      version: file.version,
    });
    expect(added.status).toBe(200);
    expect(added.body.version).toBeGreaterThan(file.version);
    expect(added.body.tickets).toHaveLength(1);
    const ticketId = added.body.ticket_id as string;
    // The line was sold to one person: the ticket is in that person's name, issued today, unless told otherwise.
    expect(added.body.tickets[0]).toMatchObject({
      id: ticketId,
      booking_line_id: lineId,
      traveller_id: travellerId,
      traveller_name: 'Salma Bennani',
      line_label: 'Casablanca – Istanbul aller simple',
      ticket_no: '147-2400012345',
      airline: 'AT',
      pnr: 'XK7P2M',
      issued_on: today,
      fare_minor: 380_000,
      taxes_minor: 95_000,
      status: 'issued',
    });
    expect(added.body.lines[0].status).toBe('ticketed');
    // Recording a ticket moves no money.
    expect(added.body).toMatchObject({ total_minor: 450_000, balance: { paid_minor: 0, balance_minor: 450_000 } });

    // The same number cannot live twice, on this file or another, whatever the letter case.
    const other = await flightFile(a, { first_name: 'Karim', last_name: 'Chraibi' });
    const dup = await a.api.post(`/bookings/${other.file.id}/tickets`, { booking_line_id: other.lineId, ticket_no: '147-2400012345' });
    expect(dup.status).toBe(422);
    expect(dup.body.error).toMatchObject({ code: 'ticket_duplicate', details: { ticket_id: ticketId, booking_ref: file.ref } });
    expect((await a.api.post(`/bookings/${other.file.id}/tickets`, { booking_line_id: lineId, ticket_no: '147-2400055555' })).status).toBe(404); // a line of another file
    expect((await a.api.post(`/bookings/${file.id}/tickets`, { booking_line_id: lineId, ticket_no: '147-2400055555', traveller_id: other.travellerId })).status).toBe(404);
    expect((await a.api.post(`/bookings/${file.id}/tickets`, { booking_line_id: lineId, ticket_no: 'x' })).status).toBe(400);
    const otherTicket = await a.api.post(`/bookings/${other.file.id}/tickets`, { booking_line_id: other.lineId, ticket_no: '235-7700000009', airline: 'TK', pnr: 'QW8ERT', issued_on: await localDate(a, -2) });
    expect(otherTicket.status).toBe(200);

    // A ticketed line is a purchase made: it is not cancelled or put back by hand while its ticket lives.
    for (const res of [
      await a.api.post(`/bookings/${file.id}/lines/${lineId}/cancel`, { reason: 'Le client ne part plus' }),
      await a.api.patch(`/bookings/${file.id}/lines/${lineId}`, { status: 'confirmed' }),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({ code: 'line_has_tickets', details: { tickets: 1 } });
    }

    // Finding the file from the counter: a ticket number, a PNR, a name, a file reference.
    const byNumber = await a.api.get('/tickets?q=2400012345');
    expect(byNumber.status).toBe(200);
    expect(byNumber.body.total).toBe(1);
    expect(byNumber.body.items[0]).toMatchObject({
      id: ticketId, booking_id: file.id, booking_ref: file.ref, booking_status: 'confirmed', line_kind: 'flight', traveller_name: 'Salma Bennani', customer_name: 'Salma Bennani', status: 'issued',
    });
    expect((await a.api.get('/tickets?q=xk7p2m')).body.items.map((t: any) => t.id)).toEqual([ticketId]);
    expect((await a.api.get('/tickets?q=bennani')).body.total).toBe(1);
    expect((await a.api.get(`/tickets?q=${other.file.ref}`)).body.items.map((t: any) => t.ticket_no)).toEqual(['235-7700000009']);
    expect((await a.api.get('/tickets?q=100%25')).body.total).toBe(0);
    const all = await a.api.get('/tickets');
    expect(all.body.items.map((t: any) => t.ticket_no)).toEqual(['147-2400012345', '235-7700000009']); // most recently issued first
    expect((await a.api.get('/tickets?limit=1&offset=1')).body).toMatchObject({ total: 2, items: [{ ticket_no: '235-7700000009' }] });
    expect((await a.api.get(`/tickets?booking_id=${other.file.id}`)).body.total).toBe(1);
    expect((await a.api.get('/tickets?status=void')).body.total).toBe(0);
    expect((await a.api.get('/tickets?status=lost')).status).toBe(400);

    // Entered by mistake: voided, the line is no longer ticketed and the number is free again.
    const voided = await a.api.patch(`/bookings/${file.id}/tickets/${ticketId}`, { status: 'void', notes: 'Erreur de saisie' });
    expect(voided.status).toBe(200);
    expect(voided.body.tickets[0]).toMatchObject({ status: 'void', notes: 'Erreur de saisie' });
    expect(voided.body.lines[0].status).toBe('confirmed');
    const same = await a.api.patch(`/bookings/${file.id}/tickets/${ticketId}`, { status: 'void' });
    expect(same.body.version).toBe(voided.body.version); // nothing changed, nothing written
    const again = await a.api.post(`/bookings/${file.id}/tickets`, { booking_line_id: lineId, ticket_no: '147-2400012345', pnr: 'XK7P2M' });
    expect(again.status).toBe(200);
    expect(again.body.tickets.map((t: any) => t.status)).toEqual(['void', 'issued']);
    expect(again.body.lines[0].status).toBe('ticketed');
    const second = again.body.ticket_id as string;
    const revive = await a.api.patch(`/bookings/${file.id}/tickets/${ticketId}`, { status: 'issued' });
    expect(revive.body.error.code).toBe('ticket_duplicate');
    const clash = await a.api.patch(`/bookings/${file.id}/tickets/${second}`, { ticket_no: '235-7700000009' });
    expect(clash.body.error).toMatchObject({ code: 'ticket_duplicate', details: { booking_ref: other.file.ref } });
    expect((await a.api.patch(`/bookings/${other.file.id}/tickets/${second}`, { pnr: 'AAAAAA' })).status).toBe(404); // not this file's ticket
    const repnr = await a.api.patch(`/bookings/${file.id}/tickets/${second}`, { pnr: 'ZZ9QRT', traveller_id: null });
    expect(repnr.body.tickets[1]).toMatchObject({ pnr: 'ZZ9QRT', traveller_id: null, traveller_name: null });

    // Somebody who only reads files looks tickets up but records none.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get('/tickets?q=ZZ9QRT')).body.total).toBe(1);
    expect((await cashier.api.post(`/bookings/${file.id}/tickets`, { booking_line_id: lineId, ticket_no: '147-2400077777' })).status).toBe(403);
    expect((await cashier.api.patch(`/bookings/${file.id}/tickets/${second}`, { status: 'void' })).status).toBe(403);

    // The file is cancelled with its ticket still issued: no new ticket, but the old one can be refunded.
    const cancelled = await a.api.post(`/bookings/${file.id}/cancel`, { reason: 'Voyage annulé par le client' });
    expect(cancelled.body.status).toBe('cancelled');
    expect((await a.api.post(`/bookings/${file.id}/tickets`, { booking_line_id: lineId, ticket_no: '147-2400088888' })).body.error.code).toBe('bad_status');
    const refunded = await a.api.patch(`/bookings/${file.id}/tickets/${second}`, { status: 'refunded' });
    expect(refunded.status).toBe(200);
    expect(refunded.body.tickets[1].status).toBe('refunded');
    expect(refunded.body.lines[0].status).toBe('cancelled');
    const reissue = await a.api.patch(`/bookings/${file.id}/tickets/${ticketId}`, { status: 'issued', ticket_no: '147-2400099999' });
    expect(reissue.body.error.code).toBe('line_cancelled');

    expect((await auditActions(a, file.id)).filter((x) => x.startsWith('booking.ticket'))).toEqual([
      'booking.ticket_added', 'booking.ticket_updated', 'booking.ticket_added', 'booking.ticket_updated', 'booking.ticket_updated',
    ]);
    const journal = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'booking.ticket_updated' ORDER BY id LIMIT 1`, [file.id]));
    expect(journal[0]?.detail).toMatchObject({ ticket_id: ticketId, changed: { status: { from: 'issued', to: 'void' }, notes: { from: null, to: 'Erreur de saisie' } } });
  });
});

describe('documents', () => {
  it('numbers each kind on its own sequence and freezes what the document prints', async () => {
    const a = await makeAgency({ tradeName: 'Atlas Voyages' });
    await withOwner((db) =>
      db.exec(
        `UPDATE agency SET licence_type = 'ODV', licence_no = 'LIC-0421', ice = '001234567000089', rc = 'RC-45871', if_no = 'IF-3301122', patente = 'PT-7788', cnss = 'CN-99120',
                address = '12 boulevard Zerktouni', phone = '0522000000', email = 'contact@atlas-voyages.example',
                settings = jsonb_build_object('document_footer', 'Atlas Voyages SARL — ICE 001234567000089 — RC 45871 Casablanca')
         WHERE id = $1`,
        [a.agencyId],
      ),
    );
    const dep = await makeDeparture(a, { description: 'Omra de printemps', inclusions: 'Vols, hôtels, visa, transferts', exclusions: 'Repas de midi', meeting_point: 'Aéroport Mohammed V, terminal 2, 06h00' });
    await a.tenant(async (db) => {
      await db.insert('departure_flight', { departure_id: dep.departure.id, direction: 'return', seq: 1, airline_name: 'Royal Air Maroc', flight_no: 'AT251', from_airport: 'MED', to_airport: 'CMN', departs_at: `${dep.departure.returns_on}T14:00:00Z` });
      await db.insert('departure_flight', { departure_id: dep.departure.id, direction: 'outbound', seq: 1, airline_name: 'Royal Air Maroc', flight_no: 'AT250', from_airport: 'CMN', to_airport: 'JED', departs_at: `${dep.departure.departs_on}T08:30:00Z`, baggage: '2 x 23 kg + 7 kg cabine' });
    });
    const f = await makeFamily(a, 'Alaoui');
    await addPassport(a, f.father.id, await localDate(a, 900), { number: 'AB1234567' });
    const total = 4 * ECO.quad + ECO.childNoBed;
    const created = await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: f.father.id, travellers: familyTravellers(f) });
    const id = created.body.id as string;

    // The quote, as handed over today.
    const quote = await a.api.post(`/bookings/${id}/documents`, { kind: 'quote' });
    expect(quote.status).toBe(200);
    expect(quote.body).toMatchObject({ booking_id: id, kind: 'quote', number: `DV-${year}-00001`, locale: 'fr', issued_by: a.ownerId, issued_by_name: 'Propriétaire Test', signed_at: null, voided_at: null });
    const snap = quote.body.snapshot;
    expect(snap).toMatchObject({ kind: 'quote', number: `DV-${year}-00001`, locale: 'fr', issued_on: await localDate(a), issued_by: { id: a.ownerId, full_name: 'Propriétaire Test' } });
    expect(snap.agency).toMatchObject({
      legal_name: 'Atlas Voyages SARL', trade_name: 'Atlas Voyages', licence_type: 'ODV', licence_no: 'LIC-0421', ice: '001234567000089', rc: 'RC-45871', if_no: 'IF-3301122',
      patente: 'PT-7788', cnss: 'CN-99120', address: '12 boulevard Zerktouni', city: 'Casablanca', phone: '0522000000', email: 'contact@atlas-voyages.example',
    });
    expect(snap.branch).toMatchObject({ name: expect.any(String), code: expect.any(String) });
    expect(snap.booking).toMatchObject({ id, ref: created.body.ref, kind: 'umrah', status: 'quote', currency: 'MAD', travel_start: dep.departure.departs_on, travel_end: dep.departure.returns_on, sales_user_name: 'Propriétaire Test', partner_name: null });
    expect(snap.customer).toMatchObject({ id: f.father.id, first_name: 'Youssef', last_name: 'Alaoui', phone: '0661000001' });
    expect(snap.organisation).toBeNull();
    expect(snap.travellers.map((t: any) => [t.first_name, t.pax_type, t.occupancy, t.tier_code, t.price_minor, t.is_lead])).toEqual([
      ['Youssef', 'adult', 4, 'ECO', ECO.quad, true],
      ['Khadija', 'adult', 4, 'ECO', ECO.quad, false],
      ['Adam', 'child_with_bed', 4, 'ECO', ECO.quad, false],
      ['Lina', 'child_with_bed', 4, 'ECO', ECO.quad, false],
      ['Rayan', 'child_no_bed', 0, 'ECO', ECO.childNoBed, false],
    ]);
    expect(snap.travellers[0]).toMatchObject({ birth_date: '1980-05-12', sex: 'M', share_group: 'A', passport: { number: 'AB1234567', issuing_country: 'MAR' } });
    expect(snap.travellers[1].passport).toBeNull();
    expect(snap.departure).toMatchObject({
      code: dep.departure.code, title: 'Omra test', kind: 'umrah', departs_on: dep.departure.departs_on, returns_on: dep.departure.returns_on, nights: 14,
      description: 'Omra de printemps', inclusions: 'Vols, hôtels, visa, transferts', exclusions: 'Repas de midi', meeting_point: 'Aéroport Mohammed V, terminal 2, 06h00',
      tiers: [{ code: 'ECO', name: 'Économique' }],
    });
    expect(snap.stays.map((s: any) => [s.seq, s.city, s.hotel_name, s.hotel_stars, s.hotel_distance_m, s.nights, s.meal_plan])).toEqual([
      [1, 'Makkah', 'Hôtel Test Makkah', 4, 450, 10, 'BB'],
      [2, 'Madinah', 'Hôtel Test Madinah', 4, 200, 4, 'BB'],
    ]);
    expect(snap.flights.map((x: any) => [x.direction, x.flight_no, x.from_airport, x.to_airport, x.baggage])).toEqual([
      ['outbound', 'AT250', 'CMN', 'JED', '2 x 23 kg + 7 kg cabine'],
      ['return', 'AT251', 'MED', 'CMN', null],
    ]);
    expect(snap.flights[0].departs_at).toBe(`${dep.departure.departs_on}T08:30:00.000Z`);
    expect(snap.lines.map((l: any) => [l.kind, l.total_minor, l.traveller_name])).toEqual([
      ['package', ECO.quad, 'Youssef Alaoui'], ['package', ECO.quad, 'Khadija Alaoui'], ['package', ECO.quad, 'Adam Alaoui'], ['package', ECO.quad, 'Lina Alaoui'], ['package', ECO.childNoBed, 'Rayan Alaoui'],
    ]);
    expect(snap.totals).toEqual({ sale_minor: total, penalties_minor: 0, discount_minor: 0, total_minor: total, paid_minor: 0, balance_minor: total });
    // Not confirmed yet: the plan printed is the one confirmation would write.
    expect(snap.payment_plan_is_proposal).toBe(true);
    expect(snap.payment_plan).toEqual([
      { seq: 1, label: 'Acompte', due_on: await localDate(a), amount_minor: total / 2 },
      { seq: 2, label: 'Solde', due_on: expect.any(String), amount_minor: total / 2 },
    ]);
    expect(snap.cancellation_policy).toEqual([{ days_before: 30, percent: 25 }, { days_before: 15, percent: 50 }, { days_before: 7, percent: 100 }]);
    expect(snap.footer).toBe('Atlas Voyages SARL — ICE 001234567000089 — RC 45871 Casablanca');
    // A document for the customer never says what the sale costs the agency.
    expect(JSON.stringify(snap)).not.toMatch(/cost_|margin|fx_rate|supplier/);
    // Issuing a document changes nothing on the file.
    expect((await a.api.get(`/bookings/${id}`)).body.version).toBe(created.body.version);

    // Each kind counts on its own; what cannot be issued yet says so.
    const contract = await a.api.post(`/bookings/${id}/documents`, { kind: 'contract' });
    expect(contract.body.number).toBe(`CT-${year}-00001`);
    const programme = await a.api.post(`/bookings/${id}/documents`, { kind: 'programme', locale: 'ar' });
    expect(programme.body).toMatchObject({ number: `PR-${year}-00001`, locale: 'ar', snapshot: { locale: 'ar' } });
    const tooEarly = await a.api.post(`/bookings/${id}/documents`, { kind: 'voucher' });
    expect(tooEarly.status).toBe(422);
    expect(tooEarly.body.error).toMatchObject({ code: 'bad_status', details: { status: 'quote', allowed: ['confirmed', 'completed'] } });
    expect((await a.api.post(`/bookings/${id}/documents`, { kind: 'invoice' })).status).toBe(400);
    expect((await a.api.post(`/bookings/${id}/documents`, { kind: 'quote', locale: 'es' })).status).toBe(400);

    // The file moves on: the family name is corrected, a discount is given, the file is confirmed, one traveller leaves.
    await a.tenant((db) => db.exec(`UPDATE person SET last_name = 'El Alaoui' WHERE id = $1`, [f.father.id]));
    await a.tenant((db) => db.exec(`UPDATE departure SET meeting_point = 'Terminal 1' WHERE id = $1`, [dep.departure.id]));
    await a.api.post(`/bookings/${id}/discount`, { amount_minor: 180_000, reason: 'Famille nombreuse' });
    const confirmed = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(confirmed.status).toBe(200);
    const little = confirmed.body.travellers.find((t: any) => t.person_id === f.little.id);
    await a.api.post(`/bookings/${id}/travellers/${little.id}/cancel`, { reason: 'Ne part plus', fee_minor: 0 });

    const quoteAgain = await a.api.post(`/bookings/${id}/documents`, { kind: 'quote' });
    expect(quoteAgain.body.number).toBe(`DV-${year}-00002`);
    expect(quoteAgain.body.snapshot.customer.last_name).toBe('El Alaoui');
    expect(quoteAgain.body.snapshot.departure.meeting_point).toBe('Terminal 1');
    expect(quoteAgain.body.snapshot.travellers).toHaveLength(4);
    expect(quoteAgain.body.snapshot.lines).toHaveLength(4);
    expect(quoteAgain.body.snapshot.totals).toMatchObject({ sale_minor: 4 * ECO.quad, discount_minor: 180_000, total_minor: 4 * ECO.quad - 180_000 });
    expect(quoteAgain.body.snapshot.payment_plan_is_proposal).toBe(false);
    expect(quoteAgain.body.snapshot.payment_plan.reduce((sum: number, p: any) => sum + p.amount_minor, 0)).toBe(4 * ECO.quad - 180_000);
    const voucher = await a.api.post(`/bookings/${id}/documents`, { kind: 'voucher' });
    expect(voucher.body).toMatchObject({ number: `VO-${year}-00001`, snapshot: { booking: { status: 'confirmed' } } });

    // …and the first quote still reads exactly as it was handed over.
    const first = await a.api.get(`/bookings/${id}/documents/${quote.body.id}`);
    expect(first.status).toBe(200);
    expect(first.body.snapshot).toEqual(snap);
    expect(first.body.snapshot.customer.last_name).toBe('Alaoui');
    expect(first.body.snapshot.travellers).toHaveLength(5);

    // The list, newest first, without the frozen content; the file carries the same list.
    const list = await a.api.get(`/bookings/${id}/documents`);
    expect(list.body.total).toBe(5);
    expect(list.body.items.map((d: any) => d.number)).toEqual([`VO-${year}-00001`, `DV-${year}-00002`, `PR-${year}-00001`, `CT-${year}-00001`, `DV-${year}-00001`]);
    for (const item of list.body.items) expect(item).not.toHaveProperty('snapshot');
    expect(list.body.items[0]).toMatchObject({ kind: 'voucher', issued_by_name: 'Propriétaire Test', voided_at: null });
    expect((await a.api.get(`/bookings/${id}`)).body.documents.map((d: any) => d.number)).toEqual(list.body.items.map((d: any) => d.number));
    expect((await auditActions(a, id)).filter((x) => x === 'booking.document_issued')).toHaveLength(5);

    // A cancelled file gets no new paper; what was issued stays readable.
    await a.api.post(`/bookings/${id}/cancel`, { reason: 'Annulation', fee_minor: 0 });
    expect((await a.api.post(`/bookings/${id}/documents`, { kind: 'contract' })).body.error.code).toBe('bad_status');
    expect((await a.api.get(`/bookings/${id}/documents/${contract.body.id}`)).status).toBe(200);
  });

  it('signs and voids a document, asks a customer for a contract, and keeps numbers and papers inside the agency', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const p = await makePerson(a, { first_name: 'Mehdi', last_name: 'Berrada' });
    const created = await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ person_id: p.id, occupancy: 1, is_lead: true }] });
    const id = created.body.id as string;

    const nobody = await a.api.post(`/bookings/${id}/documents`, { kind: 'contract' });
    expect(nobody.status).toBe(422);
    expect(nobody.body.error.code).toBe('no_customer');
    // The refusal burned no number.
    await a.api.patch(`/bookings/${id}`, { version: created.body.version, customer_person_id: p.id });
    const contract = await a.api.post(`/bookings/${id}/documents`, { kind: 'contract' });
    expect(contract.body.number).toBe(`CT-${year}-00001`);
    const did = contract.body.id as string;

    const signed = await a.api.post(`/bookings/${id}/documents/${did}/sign`, { signed_by_name: 'Mehdi Berrada', signed_at: '2026-12-10T10:30:00+01:00' });
    expect(signed.status).toBe(200);
    expect(signed.body).toMatchObject({ signed_by_name: 'Mehdi Berrada', signed_at: '2026-12-10T09:30:00.000Z', number: `CT-${year}-00001` });
    expect(signed.body.snapshot).toEqual(contract.body.snapshot);
    const twice = await a.api.post(`/bookings/${id}/documents/${did}/sign`, { signed_by_name: 'Mehdi Berrada' });
    expect(twice.status).toBe(422);
    expect(twice.body.error.code).toBe('document_signed');
    expect((await a.api.post(`/bookings/${id}/documents/${did}/sign`, { signed_by_name: 'M' })).status).toBe(400);
    const programme = await a.api.post(`/bookings/${id}/documents`, { kind: 'programme' });
    expect((await a.api.post(`/bookings/${id}/documents/${programme.body.id}/sign`, { signed_by_name: 'Mehdi Berrada' })).body.error.code).toBe('not_signable');

    expect((await a.api.post(`/bookings/${id}/documents/${did}/void`, {})).status).toBe(400);
    const voided = await a.api.post(`/bookings/${id}/documents/${did}/void`, { reason: 'Remplacé après changement de chambre' });
    expect(voided.status).toBe(200);
    expect(voided.body.voided_at).toBeTruthy();
    expect(voided.body.signed_by_name).toBe('Mehdi Berrada');
    for (const res of [
      await a.api.post(`/bookings/${id}/documents/${did}/void`, { reason: 'Une deuxième fois' }),
      await a.api.post(`/bookings/${id}/documents/${did}/sign`, { signed_by_name: 'Mehdi Berrada' }),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('document_voided');
    }
    // The replacement takes the next number: a voided number is never given again.
    const replacement = await a.api.post(`/bookings/${id}/documents`, { kind: 'contract' });
    expect(replacement.body.number).toBe(`CT-${year}-00002`);
    expect((await auditActions(a, id)).filter((x) => x.startsWith('booking.document'))).toEqual([
      'booking.document_issued', 'booking.document_signed', 'booking.document_issued', 'booking.document_voided', 'booking.document_issued',
    ]);

    // Reading is for bookings.read, issuing for bookings.write.
    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get(`/bookings/${id}/documents`)).body.total).toBe(3);
    expect((await cashier.api.get(`/bookings/${id}/documents/${did}`)).status).toBe(200);
    expect((await cashier.api.post(`/bookings/${id}/documents`, { kind: 'quote' })).status).toBe(403);
    expect((await cashier.api.post(`/bookings/${id}/documents/${replacement.body.id}/sign`, { signed_by_name: 'Mehdi Berrada' })).status).toBe(403);
    expect((await cashier.api.post(`/bookings/${id}/documents/${replacement.body.id}/void`, { reason: 'Sans droit' })).status).toBe(403);

    // A document belongs to its file, and to its agency: another agency starts its own numbers and sees nothing here.
    const otherFile = await a.api.post('/bookings', { kind: 'alacarte', customer_person_id: p.id });
    expect((await a.api.get(`/bookings/${otherFile.body.id}/documents/${did}`)).status).toBe(404);
    const b = await makeAgency();
    expect((await b.api.get(`/bookings/${id}/documents`)).status).toBe(404);
    expect((await b.api.get(`/bookings/${id}/documents/${did}`)).status).toBe(404);
    expect((await b.api.post(`/bookings/${id}/documents`, { kind: 'quote' })).status).toBe(404);
    const theirs = await b.api.post('/bookings', { kind: 'alacarte' });
    const theirQuote = await b.api.post(`/bookings/${theirs.body.id}/documents`, { kind: 'quote' });
    expect(theirQuote.body.number).toBe(`DV-${year}-00001`);
    expect(theirQuote.body.snapshot).toMatchObject({ customer: null, departure: null, stays: [], flights: [], lines: [], payment_plan: [], cancellation_policy: [], footer: '' });
    expect((await b.api.post(`/bookings/${theirs.body.id}/documents`, { kind: 'contract' })).body.error.code).toBe('no_customer');
  });
});
