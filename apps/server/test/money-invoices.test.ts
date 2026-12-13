import { describe, expect, it } from 'vitest';
import { recomputeBookingTotal } from '../src/domain/booking-total';
import { makeAgency, makeBooking, uniq } from './helpers';
import { ADULT_MINOR, agencyDay, auditActions, bookingWithPlan, cancelBooking, idem, world } from './money.fixtures';

const YEAR = agencyDay().slice(0, 4);

describe('invoices and credit notes', () => {
  it('numbers invoices and credit notes without gaps and freezes what they say (margin regime)', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const family = await bookingWithPlan(w, 2);
    const single = await bookingWithPlan(w, 1);
    const cashier = await a.userWithRole('cashier');
    const accountant = await a.userWithRole('accountant');
    const customer = family.travellers[0].person;

    const first = await cashier.api.post('/invoices', { booking_id: family.booking.id, notes: 'Payable selon l’échéancier convenu' }, idem());
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      kind: 'invoice', number: `F-${YEAR}-00001`, status: 'issued', booking_id: family.booking.id, booking_ref: family.booking.ref, person_id: customer.id, organisation_id: null,
      related_invoice_id: null, issued_on: agencyDay(), currency: 'MAD', vat_regime: 'margin', total_ttc_minor: 2 * ADULT_MINOR, total_ht_minor: 2 * ADULT_MINOR, vat_minor: 0,
      issued_by: cashier.userId, issued_by_name: 'Test cashier', credit_notes: [], credited_minor: 0, remaining_minor: 2 * ADULT_MINOR,
    });
    const snap = first.body.snapshot;
    expect(snap.agency).toMatchObject({ legal_name: 'Agence Test SARL', trade_name: 'Agence Test', city: 'Casablanca', ice: null });
    expect(snap.customer).toEqual({ type: 'person', id: customer.id, name: `Voyageur ${customer.last_name}`, civility: null, address: null, city: null });
    expect(snap.booking).toMatchObject({ id: family.booking.id, ref: family.booking.ref, kind: 'umrah', status: 'confirmed', departure_code: w.dep.departure.code, departure_title: 'Omra test', traveller_count: 2 });
    // Margin regime: the price and the legal mention, never a tax amount or a rate.
    expect(snap.lines).toEqual([
      { label: 'Forfait Omra test', quantity: 1, unit_price_minor: ADULT_MINOR, total_minor: ADULT_MINOR },
      { label: 'Forfait Omra test', quantity: 1, unit_price_minor: ADULT_MINOR, total_minor: ADULT_MINOR },
    ]);
    expect(snap.vat).toEqual({ regime: 'margin', mention: expect.stringContaining('article 125 quater'), shown: false, breakdown: [] });
    expect(snap.totals).toEqual({ total_ttc_minor: 2 * ADULT_MINOR });
    expect(snap).toMatchObject({ notes: 'Payable selon l’échéancier convenu', issued_by_name: 'Test cashier' });
    expect(first.body.warnings).toEqual([expect.objectContaining({ code: 'agency_ice_missing' })]);

    // Refused attempts take no number.
    const twice = await cashier.api.post('/invoices', { booking_id: family.booking.id });
    expect(twice.status).toBe(422);
    expect(twice.body.error).toMatchObject({ code: 'over_invoiced', details: { owed_minor: 2 * ADULT_MINOR, invoiced_minor: 2 * ADULT_MINOR, credited_minor: 0, remaining_minor: 0, requested_minor: 2 * ADULT_MINOR } });
    const quote = await makeBooking(a, w.dep, [{}], { status: 'quote', confirmed_at: null });
    const early = await cashier.api.post('/invoices', { booking_id: quote.booking.id });
    expect(early.status).toBe(422);
    expect(early.body.error).toMatchObject({ code: 'booking_not_invoiceable', details: { status: 'quote' } });
    expect((await cashier.api.post('/invoices', { booking_id: a.agencyId })).status).toBe(404);
    expect((await cashier.api.post('/invoices', { booking_id: single.booking.id, lines: [] })).status).toBe(400);
    expect((await cashier.api.post('/invoices', { booking_id: single.booking.id, issued_on: '2020-01-01' })).status).toBe(400);

    await a.tenant((db) => db.exec(`UPDATE agency SET ice = '001234567000089', rc = 'RC Casablanca 123456', if_no = '12345678', licence_type = 'ODV', licence_no = 'ODV-TEST-01'`));
    const key = idem();
    const second = await cashier.api.post('/invoices', { booking_id: single.booking.id }, key);
    expect(second.status).toBe(200);
    expect(second.body.number).toBe(`F-${YEAR}-00002`);
    expect(second.body.warnings).toEqual([]);
    expect(second.body.snapshot.agency).toMatchObject({ ice: '001234567000089', rc: 'RC Casablanca 123456', if_no: '12345678', licence_no: 'ODV-TEST-01' });
    // The same request sent again is the same invoice, not a new one.
    const replay = await cashier.api.post('/invoices', { booking_id: single.booking.id }, key);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(second.body.id);

    // What was issued stays as issued, whatever changes afterwards.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE agency SET legal_name = 'Nouvelle Raison Sociale SARL'`);
      await db.exec(`UPDATE person SET last_name = 'Renommé' WHERE id = $1`, [customer.id]);
      await db.exec(`UPDATE booking_line SET label = 'Forfait modifié' WHERE booking_id = $1`, [family.booking.id]);
    });
    const later = await accountant.api.get(`/invoices/${first.body.id}`);
    expect(later.status).toBe(200);
    expect(later.body.snapshot).toEqual(snap);
    for (const verb of ['patch', 'put', 'del'] as const) expect((await a.api[verb](`/invoices/${first.body.id}`)).status).toBe(404);

    // A credit note takes back part of an invoice, then the rest, never more.
    expect((await cashier.api.post(`/invoices/${first.body.id}/credit-note`, { reason: 'Un pèlerin en moins' })).status).toBe(403);
    expect((await accountant.api.post(`/invoices/${first.body.id}/credit-note`, { reason: '' })).status).toBe(400);
    expect((await accountant.api.post(`/invoices/${first.body.id}/credit-note`, { reason: 'Un pèlerin en moins', amount_minor: 0 })).status).toBe(400);
    const part = await accountant.api.post(`/invoices/${first.body.id}/credit-note`, { reason: 'Un pèlerin en moins', amount_minor: ADULT_MINOR }, idem());
    expect(part.status).toBe(200);
    expect(part.body).toMatchObject({
      kind: 'credit_note', number: `AV-${YEAR}-00001`, status: 'issued', related_invoice_id: first.body.id, booking_id: family.booking.id, person_id: customer.id,
      issued_on: agencyDay(), vat_regime: 'margin', total_ttc_minor: ADULT_MINOR, total_ht_minor: ADULT_MINOR, vat_minor: 0, issued_by: accountant.userId,
      related_invoice: { id: first.body.id, number: `F-${YEAR}-00001`, total_ttc_minor: 2 * ADULT_MINOR },
    });
    expect(part.body.snapshot).toMatchObject({
      reason: 'Un pèlerin en moins', customer: snap.customer, agency: snap.agency,
      related_invoice: { id: first.body.id, number: `F-${YEAR}-00001`, issued_on: agencyDay() },
      lines: [{ label: `Avoir partiel sur facture F-${YEAR}-00001 — Un pèlerin en moins`, quantity: 1, unit_price_minor: ADULT_MINOR, total_minor: ADULT_MINOR }],
      vat: { regime: 'margin', shown: false, breakdown: [] }, totals: { total_ttc_minor: ADULT_MINOR },
    });
    const tooHigh = await accountant.api.post(`/invoices/${first.body.id}/credit-note`, { reason: 'Trop', amount_minor: ADULT_MINOR + 1 });
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body.error).toMatchObject({ code: 'credit_note_too_high', details: { invoice_minor: 2 * ADULT_MINOR, credited_minor: ADULT_MINOR, remaining_minor: ADULT_MINOR, requested_minor: ADULT_MINOR + 1 } });
    const onCreditNote = await accountant.api.post(`/invoices/${part.body.id}/credit-note`, { reason: 'Avoir sur avoir' });
    expect(onCreditNote.body.error.code).toBe('not_an_invoice');
    const rest = await accountant.api.post(`/invoices/${first.body.id}/credit-note`, { reason: 'Annulation de la facture' });
    expect(rest.body).toMatchObject({ number: `AV-${YEAR}-00002`, total_ttc_minor: ADULT_MINOR });
    const nothingLeft = await accountant.api.post(`/invoices/${first.body.id}/credit-note`, { reason: 'Encore' });
    expect(nothingLeft.body.error).toMatchObject({ code: 'credit_note_too_high', details: { remaining_minor: 0 } });

    const credited = await accountant.api.get(`/invoices/${first.body.id}`);
    expect(credited.body).toMatchObject({ status: 'issued', credited_minor: 2 * ADULT_MINOR, remaining_minor: 0 });
    expect(credited.body.credit_notes.map((c: any) => [c.number, c.total_ttc_minor, c.reason])).toEqual([
      [`AV-${YEAR}-00001`, ADULT_MINOR, 'Un pèlerin en moins'],
      [`AV-${YEAR}-00002`, ADULT_MINOR, 'Annulation de la facture'],
    ]);

    // Fully credited, the booking can be invoiced again: the next number follows, none was skipped.
    const again = await accountant.api.post('/invoices', { booking_id: family.booking.id });
    expect(again.body.number).toBe(`F-${YEAR}-00003`);
    expect(again.body.snapshot.customer.name).toBe('Voyageur Renommé');
    expect(again.body.snapshot.lines[0].label).toBe('Forfait modifié');
    const numbers = await a.tenant((db) => db.query(`SELECT kind, number FROM invoice ORDER BY kind DESC, number`));
    expect(numbers.map((n) => n.number)).toEqual([`F-${YEAR}-00001`, `F-${YEAR}-00002`, `F-${YEAR}-00003`, `AV-${YEAR}-00001`, `AV-${YEAR}-00002`]);
    expect(await auditActions(a, first.body.id)).toEqual(['invoice.issued']);
    expect(await auditActions(a, part.body.id)).toEqual(['credit_note.issued']);

    // Lists, filters and the booking's account.
    const list = await accountant.api.get('/invoices');
    expect(list.body.total).toBe(5);
    expect(list.body.items[0]).not.toHaveProperty('snapshot');
    expect(list.body.totals).toEqual([
      { kind: 'invoice', currency: 'MAD', count: 3, total_ht_minor: 5 * ADULT_MINOR, vat_minor: 0, total_ttc_minor: 5 * ADULT_MINOR },
      { kind: 'credit_note', currency: 'MAD', count: 2, total_ht_minor: 2 * ADULT_MINOR, vat_minor: 0, total_ttc_minor: 2 * ADULT_MINOR },
    ]);
    const numbersOf = async (query: string) => (await accountant.api.get(`/invoices?${query}`)).body.items.map((i: any) => i.number);
    expect(await numbersOf('kind=credit_note')).toEqual([`AV-${YEAR}-00002`, `AV-${YEAR}-00001`]);
    expect(await numbersOf(`booking_id=${single.booking.id}`)).toEqual([`F-${YEAR}-00002`]);
    expect(await numbersOf(`kind=invoice&q=${family.booking.ref.toLowerCase()}`)).toEqual([`F-${YEAR}-00003`, `F-${YEAR}-00001`]);
    expect(await numbersOf('q=renommé')).toEqual([`F-${YEAR}-00003`]);
    expect(await numbersOf(`q=f-${YEAR}-00002`)).toEqual([`F-${YEAR}-00002`]);
    expect(await numbersOf(`from=${agencyDay(1)}`)).toEqual([]);
    expect(await numbersOf(`kind=invoice&from=${agencyDay()}&to=${agencyDay()}&vat_regime=margin&limit=1&offset=2`)).toEqual([`F-${YEAR}-00001`]);
    expect((await accountant.api.get('/invoices?kind=proforma')).status).toBe(400);
    const row = (await accountant.api.get(`/invoices?q=F-${YEAR}-00001`)).body.items[0];
    expect(row).toMatchObject({ number: `F-${YEAR}-00001`, booking_ref: family.booking.ref, customer_name: snap.customer.name, credited_minor: 2 * ADULT_MINOR, issued_by_name: 'Test cashier' });
    const account = await accountant.api.get(`/bookings/${family.booking.id}/account`);
    expect(account.body.invoices.map((i: any) => i.number).sort()).toEqual([`AV-${YEAR}-00001`, `AV-${YEAR}-00002`, `F-${YEAR}-00001`, `F-${YEAR}-00003`]);
  });

  it('breaks the price down by VAT rate under the standard regime, and credit notes cancel the invoice to the centime', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const organisation = await a.tenant((db) => db.insert('organisation', { name: 'Société Atlas Conseil Test', ice: '009876543000012', rc: 'RC Rabat 654321', address: '12 avenue des Tests', city: 'Rabat', contact_name: 'Salma Idrissi' }));
    const bk = await makeBooking(a, w.dep, [{}], { organisation_id: organisation.id });
    // A seminar sold under the ordinary regime: the stay at 20 %, the coach at 10 %, and a 300 DH discount on the whole.
    await a.tenant(async (db) => {
      await db.exec(`UPDATE booking_line SET label = 'Séjour séminaire', vat_regime = 'standard', vat_rate_bp = 2000 WHERE booking_id = $1`, [bk.booking.id]);
      await db.insert('booking_line', { booking_id: bk.booking.id, kind: 'transfer', label: 'Autocar', quantity: 2, unit_price_minor: 55_000, total_minor: 110_000, vat_regime: 'standard', vat_rate_bp: 1000, status: 'confirmed', sort_order: 5 });
      await db.insert('booking_line', { booking_id: bk.booking.id, kind: 'extra', label: 'Guide annulé', quantity: 1, unit_price_minor: 90_000, total_minor: 90_000, vat_regime: 'margin', status: 'cancelled', sort_order: 6 });
      await db.exec(`UPDATE booking SET discount_minor = 30000, discount_reason = 'Fidélité' WHERE id = $1`, [bk.booking.id]);
      await recomputeBookingTotal(db, bk.booking.id);
    });

    const invoice = await a.api.post('/invoices', { booking_id: bk.booking.id });
    expect(invoice.status).toBe(200);
    expect(invoice.body).toMatchObject({ vat_regime: 'standard', organisation_id: organisation.id, person_id: null, total_ttc_minor: 1_850_000, total_ht_minor: 1_549_867, vat_minor: 300_133 });
    // The buyer's ICE is on the invoice; the agency's own is still missing from its settings.
    expect(invoice.body.warnings.map((x: any) => x.code)).toEqual(['agency_ice_missing']);
    const snap = invoice.body.snapshot;
    expect(snap.customer).toEqual({ type: 'organisation', id: organisation.id, name: 'Société Atlas Conseil Test', ice: '009876543000012', rc: 'RC Rabat 654321', if_no: null, address: '12 avenue des Tests', city: 'Rabat', contact_name: 'Salma Idrissi' });
    expect(snap.lines).toEqual([
      { label: 'Séjour séminaire', quantity: 1, unit_price_minor: ADULT_MINOR, total_minor: ADULT_MINOR, vat_rate_bp: 2000 },
      { label: 'Autocar', quantity: 2, unit_price_minor: 55_000, total_minor: 110_000, vat_rate_bp: 1000 },
      { label: 'Remise — Fidélité', quantity: 1, unit_price_minor: -30_000, total_minor: -30_000, vat_rate_bp: null },
    ]);
    // The discount is shared between the rates in proportion to what each one carries.
    expect(snap.vat).toEqual({
      regime: 'standard', mention: null, shown: true,
      breakdown: [
        { rate_bp: 1000, ht_minor: 98_404, vat_minor: 9_840, ttc_minor: 108_244 },
        { rate_bp: 2000, ht_minor: 1_451_463, vat_minor: 290_293, ttc_minor: 1_741_756 },
      ],
    });
    expect(snap.totals).toEqual({ total_ht_minor: 1_549_867, vat_minor: 300_133, total_ttc_minor: 1_850_000 });

    const part = await a.api.post(`/invoices/${invoice.body.id}/credit-note`, { reason: 'Réduction du groupe', amount_minor: 1_000_000 });
    expect(part.status).toBe(200);
    expect(part.body).toMatchObject({ total_ttc_minor: 1_000_000, total_ht_minor: 837_766, vat_minor: 162_234, vat_regime: 'standard', organisation_id: organisation.id });
    expect(part.body.snapshot.vat.breakdown).toEqual([
      { rate_bp: 1000, ht_minor: 53_192, vat_minor: 5_319, ttc_minor: 58_511 },
      { rate_bp: 2000, ht_minor: 784_574, vat_minor: 156_915, ttc_minor: 941_489 },
    ]);
    const rest = await a.api.post(`/invoices/${invoice.body.id}/credit-note`, { reason: 'Annulation du séminaire' });
    expect(rest.body).toMatchObject({ total_ttc_minor: 850_000, total_ht_minor: 712_101, vat_minor: 137_899 });
    expect(rest.body.snapshot.vat.breakdown).toEqual([
      { rate_bp: 1000, ht_minor: 45_212, vat_minor: 4_521, ttc_minor: 49_733 },
      { rate_bp: 2000, ht_minor: 666_889, vat_minor: 133_378, ttc_minor: 800_267 },
    ]);
    // Invoice and credit notes cancel out exactly, tax included and tax apart.
    for (const column of ['total_ht_minor', 'vat_minor', 'total_ttc_minor']) {
      expect(part.body[column] + rest.body[column]).toBe(invoice.body[column]);
    }

    // An organisation without ICE can be invoiced, with a warning.
    await a.tenant((db) => db.exec('UPDATE organisation SET ice = NULL WHERE id = $1', [organisation.id]));
    const again = await a.api.post('/invoices', { booking_id: bk.booking.id });
    expect(again.status).toBe(200);
    expect(again.body.warnings.map((x: any) => x.code)).toEqual(['agency_ice_missing', 'customer_ice_missing']);
  });

  it('invoices each VAT regime apart, takes lines written for the invoice, and bills a cancellation fee', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w, 2);
    await a.tenant((db) => db.exec(
      `UPDATE booking_line SET kind = 'visa', label = 'Frais de visa', vat_regime = 'out_of_scope', vat_rate_bp = 0
       WHERE id = (SELECT id FROM booking_line WHERE booking_id = $1 ORDER BY sort_order DESC LIMIT 1)`,
      [bk.booking.id],
    ));

    const mixed = await a.api.post('/invoices', { booking_id: bk.booking.id });
    expect(mixed.status).toBe(422);
    expect(mixed.body.error.code).toBe('mixed_vat_regime');
    expect([...mixed.body.error.details.regimes].sort()).toEqual(['margin', 'out_of_scope']);
    expect((await a.api.post('/invoices', { booking_id: bk.booking.id, lines: [{ label: 'Forfait', unit_price_minor: ADULT_MINOR }] })).body.error.code).toBe('mixed_vat_regime');
    // A regime is chosen with lines only: the booking's own lines carry theirs.
    expect((await a.api.post('/invoices', { booking_id: bk.booking.id, vat_regime: 'margin' })).status).toBe(400);

    const bad = (lines: unknown[]) => a.api.post('/invoices', { booking_id: bk.booking.id, vat_regime: 'margin', lines });
    expect((await bad([{ label: 'Forfait', quantity: 0, unit_price_minor: 100 }])).status).toBe(400);
    expect((await bad([{ label: 'Forfait', quantity: 1.005, unit_price_minor: 100 }])).status).toBe(400);
    expect((await bad([{ label: '', unit_price_minor: 100 }])).status).toBe(400);
    expect((await bad([{ label: 'Forfait', unit_price_minor: 10.5 }])).status).toBe(400);
    expect((await bad([{ label: 'Forfait', unit_price_minor: 100, total_minor: 100 }])).status).toBe(400);
    const empty = await bad([{ label: 'Forfait', unit_price_minor: 50_000 }, { label: 'Geste commercial', unit_price_minor: -50_000 }]);
    expect(empty.status).toBe(422);
    expect(empty.body.error).toMatchObject({ code: 'nothing_to_invoice', details: { total_ttc_minor: 0 } });
    const beyond = await bad([{ label: 'Forfait', quantity: 2, unit_price_minor: ADULT_MINOR }, { label: 'Supplément', unit_price_minor: 1 }]);
    expect(beyond.body.error).toMatchObject({ code: 'over_invoiced', details: { remaining_minor: 2 * ADULT_MINOR, requested_minor: 2 * ADULT_MINOR + 1 } });

    const pack = await a.api.post('/invoices', {
      booking_id: bk.booking.id, vat_regime: 'margin',
      lines: [{ label: 'Forfait Omra — nuits supplémentaires', quantity: 2.5, unit_price_minor: 33_333 }, { label: 'Forfait Omra', unit_price_minor: ADULT_MINOR - 83_333 }],
    });
    expect(pack.status).toBe(200);
    expect(pack.body).toMatchObject({ vat_regime: 'margin', total_ttc_minor: ADULT_MINOR, number: `F-${YEAR}-00001` });
    expect(pack.body.snapshot.lines).toEqual([
      { label: 'Forfait Omra — nuits supplémentaires', quantity: 2.5, unit_price_minor: 33_333, total_minor: 83_333 },
      { label: 'Forfait Omra', quantity: 1, unit_price_minor: ADULT_MINOR - 83_333, total_minor: ADULT_MINOR - 83_333 },
    ]);
    const visa = await a.api.post('/invoices', { booking_id: bk.booking.id, vat_regime: 'out_of_scope', lines: [{ label: 'Frais de visa', unit_price_minor: ADULT_MINOR }] });
    expect(visa.body).toMatchObject({ vat_regime: 'out_of_scope', total_ttc_minor: ADULT_MINOR, total_ht_minor: ADULT_MINOR, vat_minor: 0, number: `F-${YEAR}-00002` });
    expect(visa.body.snapshot.vat).toEqual({ regime: 'out_of_scope', mention: expect.stringContaining('hors champ'), shown: false, breakdown: [] });
    expect((await a.api.get(`/invoices?booking_id=${bk.booking.id}&vat_regime=out_of_scope`)).body.items.map((i: any) => i.id)).toEqual([visa.body.id]);
    // The booking is now invoiced in full.
    const full = await a.api.post('/invoices', { booking_id: bk.booking.id, vat_regime: 'margin', lines: [{ label: 'Extra', unit_price_minor: 1 }] });
    expect(full.body.error).toMatchObject({ code: 'over_invoiced', details: { remaining_minor: 0 } });

    // Lines written for the invoice of a standard-regime sale carry a rate: the booking's when it has one only, or their own.
    const std = await makeBooking(a, w.dep, [{}]);
    await a.tenant((db) => db.exec(`UPDATE booking_line SET vat_regime = 'standard', vat_rate_bp = 2000 WHERE booking_id = $1`, [std.booking.id]));
    const custom = await a.api.post('/invoices', { booking_id: std.booking.id, lines: [{ label: 'Séjour', unit_price_minor: 1_200_000 }, { label: 'Transport', unit_price_minor: 110_000, vat_rate_bp: 1000 }] });
    expect(custom.status).toBe(200);
    expect(custom.body).toMatchObject({ vat_regime: 'standard', total_ttc_minor: 1_310_000, total_ht_minor: 1_100_000, vat_minor: 210_000 });
    expect(custom.body.snapshot.vat.breakdown).toEqual([
      { rate_bp: 1000, ht_minor: 100_000, vat_minor: 10_000, ttc_minor: 110_000 },
      { rate_bp: 2000, ht_minor: 1_000_000, vat_minor: 200_000, ttc_minor: 1_200_000 },
    ]);

    // A cancelled file is invoiced for the fee the agency keeps, and for nothing when it keeps none.
    const gone = await bookingWithPlan(w, 1);
    await cancelBooking(a, gone.booking.id, 400_000);
    await a.tenant((db) => db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE booking_id = $1`, [gone.booking.id]));
    const fee = await a.api.post('/invoices', { booking_id: gone.booking.id });
    expect(fee.status).toBe(200);
    expect(fee.body).toMatchObject({ total_ttc_minor: 400_000, vat_regime: 'margin' });
    expect(fee.body.snapshot.lines).toEqual([{ label: `Frais d’annulation — dossier ${gone.booking.ref}`, quantity: 1, unit_price_minor: 400_000, total_minor: 400_000 }]);
    expect(fee.body.snapshot.booking.status).toBe('cancelled');
    const free = await bookingWithPlan(w, 1);
    await cancelBooking(a, free.booking.id, 0);
    const none = await a.api.post('/invoices', { booking_id: free.booking.id });
    expect(none.body.error).toMatchObject({ code: 'booking_not_invoiceable', details: { status: 'cancelled', owed_minor: 0 } });
  });

  it('lets each role do only what it may and keeps agencies and branches apart', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w, 1);
    const agent = await a.userWithRole('sales_agent');
    const guide = await a.userWithRole('guide');
    const cashier = await a.userWithRole('cashier');

    // Selling is not invoicing; the counter issues invoices, only finance takes them back.
    expect((await agent.api.post('/invoices', { booking_id: bk.booking.id })).status).toBe(403);
    expect((await guide.api.post('/invoices', { booking_id: bk.booking.id })).status).toBe(403);
    const invoice = await cashier.api.post('/invoices', { booking_id: bk.booking.id });
    expect(invoice.status).toBe(200);
    expect((await agent.api.get(`/invoices/${invoice.body.id}`)).status).toBe(200);
    expect((await agent.api.get('/invoices')).body.total).toBe(1);
    expect((await guide.api.get('/invoices')).status).toBe(403);
    expect((await guide.api.get(`/invoices/${invoice.body.id}`)).status).toBe(403);
    for (const who of [agent, guide, cashier]) expect((await who.api.post(`/invoices/${invoice.body.id}/credit-note`, { reason: 'Erreur de saisie' })).status).toBe(403);

    // Another agency: nothing to see, nothing to act on, and its own numbering starts at one.
    expect((await b.api.get(`/invoices/${invoice.body.id}`)).status).toBe(404);
    expect((await b.api.post(`/invoices/${invoice.body.id}/credit-note`, { reason: 'Erreur de saisie' })).status).toBe(404);
    expect((await b.api.post('/invoices', { booking_id: bk.booking.id })).status).toBe(404);
    expect((await b.api.get('/invoices')).body).toEqual({ items: [], total: 0, totals: [] });
    const wb = await world(b);
    const theirs = await b.api.post('/invoices', { booking_id: (await bookingWithPlan(wb, 1)).booking.id });
    expect(theirs.body.number).toBe(`F-${YEAR}-00001`);
    expect((await a.api.get('/invoices')).body.total).toBe(1);

    // A user limited to another branch does not reach this branch's bookings or invoices.
    const elsewhere = await a.tenant((db) => db.insert('branch', { code: uniq('AG').toUpperCase(), name: 'Agence Fès Test', city: 'Fès' }));
    const local = await a.userWithRole('accountant', { branchId: elsewhere.id });
    expect((await local.api.get('/invoices')).body.total).toBe(0);
    expect((await local.api.get(`/invoices/${invoice.body.id}`)).status).toBe(404);
    expect((await local.api.post(`/invoices/${invoice.body.id}/credit-note`, { reason: 'Erreur de saisie' })).status).toBe(404);
    expect((await local.api.post('/invoices', { booking_id: bk.booking.id })).status).toBe(404);
    expect(await a.tenant((db) => db.scalar(`SELECT count(*)::int FROM invoice`))).toBe(1);
  });
});
