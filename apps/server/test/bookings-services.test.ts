// Bookings: files made of free lines (a flight alone, an à la carte trip), what each line costs and earns, the
// departure's extras, the lines only the module writes, and the discount.
import { describe, expect, it } from 'vitest';
import { makeAgency, makeDeparture, makePerson, type TestAgency } from './helpers';
import { auditActions, createQuote, ECO, localDate } from './bookings.fixtures';

const COST_FIELDS = ['cost_minor', 'cost_currency', 'fx_rate', 'cost_mad_minor', 'margin_minor'];
const supplier = (a: TestAgency, over: Record<string, unknown>) => a.tenant((db) => db.insert('supplier', { kind: 'other', name: 'Fournisseur test', ...over }));
const service = (a: TestAgency, over: Record<string, unknown>) => a.tenant((db) => db.insert('service_catalog', { kind: 'other', name: 'Service test', ...over }));
const livePlan = (a: TestAgency, bookingId: string) =>
  a.tenant((db) => db.query('SELECT label, due_on, amount_minor FROM payment_schedule WHERE booking_id = $1 AND NOT is_cancelled ORDER BY seq', [bookingId]));

describe('a flight sold alone (single_service)', () => {
  it('keeps the sale price, the cost in the airline\'s currency and the margin, and confirms with the agency\'s own deposit rule', async () => {
    const a = await makeAgency();
    const traveller = await makePerson(a, { first_name: 'Salma', last_name: 'Bennani', sex: 'F', birth_date: '1991-02-14' });
    const airline = await supplier(a, { kind: 'airline', name: 'Royal Air Maroc', iata_code: 'AT' });
    await a.tenant(async (db) => db.insert('fx_rate', { currency: 'EUR', rate_to_mad: 10.85, valid_on: await localDate(a, -1), source: 'test' }));
    const outbound = await localDate(a, 30);
    const back = await localDate(a, 37);

    const created = await a.api.post('/bookings', {
      kind: 'single_service',
      customer_person_id: traveller.id,
      travel_start: outbound,
      travel_end: back,
      destination_label: 'Paris',
      source: 'whatsapp',
      travellers: [{ person_id: traveller.id }],
      lines: [
        {
          kind: 'flight',
          label: 'Casablanca – Paris CDG aller-retour',
          person_id: traveller.id,
          unit_price_minor: 520_000,
          cost_minor: 40_000, // 400 EUR
          cost_currency: 'EUR',
          supplier_id: airline.id,
          starts_on: outbound,
          ends_on: back,
          vat_regime: 'exempt',
          details: { pnr: 'XK7P2M', segments: [{ from: 'CMN', to: 'CDG', flight_no: 'AT780' }, { from: 'CDG', to: 'CMN', flight_no: 'AT781' }] },
        },
      ],
    });
    expect(created.status).toBe(200);
    const file = created.body;
    expect(file).toMatchObject({
      kind: 'single_service',
      status: 'quote',
      is_departure_sale: false,
      departure: null,
      departure_id: null,
      tier_id: null,
      extras: [],
      currency: 'MAD',
      travel_start: outbound,
      travel_end: back,
      destination_label: 'Paris',
      source: 'whatsapp',
      total_minor: 520_000,
    });
    // A traveller of a free file is a person on the file: nothing is priced on them, and the customer leads.
    expect(file.travellers).toHaveLength(1);
    expect(file.travellers[0]).toMatchObject({ person_id: traveller.id, pax_type: 'adult', price_minor: 0, tier_id: null, is_lead: true });
    expect(file.lines).toHaveLength(1);
    expect(file.lines[0]).toMatchObject({
      kind: 'flight',
      traveller_id: file.travellers[0].id,
      supplier_id: airline.id,
      supplier_name: 'Royal Air Maroc',
      quantity: 1,
      unit_price_minor: 520_000,
      total_minor: 520_000,
      cost_minor: 40_000,
      cost_currency: 'EUR',
      fx_rate: 10.85,
      cost_mad_minor: 434_000,
      margin_minor: 86_000,
      vat_regime: 'exempt',
      vat_rate_bp: 0,
      status: 'pending',
      details: { pnr: 'XK7P2M' },
    });
    expect(file.totals).toEqual({ sale_minor: 520_000, penalties_minor: 0, discount_minor: 0, total_minor: 520_000, cost_mad_minor: 434_000, margin_minor: 86_000, margin_source: 'file' });
    // No departure, no scale: cancelling proposes nothing.
    expect(file.cancellation).toEqual({ days_before: null, percent: 0, base_minor: 520_000, fee_minor: 0, max_fee_minor: 0 });
    const lineId = file.lines[0].id as string;

    // The rate of the day of purchase replaces the recorded one; the cost in euros stays.
    const rated = await a.api.patch(`/bookings/${file.id}/lines/${lineId}`, { fx_rate: 11 });
    expect(rated.status).toBe(200);
    expect(rated.body.lines[0]).toMatchObject({ cost_minor: 40_000, cost_currency: 'EUR', fx_rate: 11, cost_mad_minor: 440_000, margin_minor: 80_000 });
    expect(rated.body.totals).toMatchObject({ cost_mad_minor: 440_000, margin_minor: 80_000 });
    const recost = await a.api.patch(`/bookings/${file.id}/lines/${lineId}`, { cost_minor: 42_000 });
    expect(recost.body.lines[0]).toMatchObject({ cost_minor: 42_000, fx_rate: 11, cost_mad_minor: 462_000, margin_minor: 58_000 });

    // A currency nobody recorded a rate for needs one; a cost in dirhams takes none.
    const noRate = await a.api.post(`/bookings/${file.id}/lines`, { kind: 'fee', label: 'Frais d\'émission', unit_price_minor: 15_000, cost_minor: 500, cost_currency: 'USD' });
    expect(noRate.status).toBe(422);
    expect(noRate.body.error).toMatchObject({ code: 'fx_rate_missing', details: { currency: 'USD' } });
    const madRate = await a.api.post(`/bookings/${file.id}/lines`, { kind: 'fee', label: 'Frais d\'émission', unit_price_minor: 15_000, cost_minor: 500, fx_rate: 2 });
    expect(madRate.status).toBe(400);
    const fee = await a.api.post(`/bookings/${file.id}/lines`, { kind: 'fee', label: 'Frais d\'émission', unit_price_minor: 15_000, vat_regime: 'standard' });
    expect(fee.status).toBe(200);
    expect(fee.body.lines.find((l: any) => l.id === fee.body.line_id)).toMatchObject({ kind: 'fee', cost_mad_minor: 0, margin_minor: 15_000, vat_regime: 'standard', vat_rate_bp: 2000, traveller_id: null, sort_order: 1 });
    expect(fee.body.total_minor).toBe(535_000);

    // Somebody who neither sells nor keeps the books reads the file without what it costs.
    const cashier = await a.userWithRole('cashier');
    const seen = await cashier.api.get(`/bookings/${file.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.total_minor).toBe(535_000);
    for (const line of seen.body.lines) for (const field of COST_FIELDS) expect(line).not.toHaveProperty(field);
    expect(seen.body.totals).toEqual({ sale_minor: 535_000, penalties_minor: 0, discount_minor: 0, total_minor: 535_000 });

    // Confirmed with the agency's rule (50 %, balance 15 days before travel): the lines wait for their supplier.
    const confirmed = await a.api.post(`/bookings/${file.id}/confirm`, {});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.lines.map((l: any) => l.status)).toEqual(['pending', 'pending']);
    expect(await livePlan(a, file.id)).toEqual([
      { label: 'Acompte', due_on: await localDate(a), amount_minor: 267_500 },
      { label: 'Solde', due_on: await localDate(a, 15), amount_minor: 267_500 },
    ]);
    const supplierOk = await a.api.patch(`/bookings/${file.id}/lines/${lineId}`, { status: 'confirmed', supplier_ref: 'AT-GRP-88213' });
    expect(supplierOk.body.lines[0]).toMatchObject({ status: 'confirmed', supplier_ref: 'AT-GRP-88213' });
    // A file without a departure may keep a fee if the agency decides so, up to its total.
    expect(supplierOk.body.cancellation).toEqual({ days_before: null, percent: 0, base_minor: 535_000, fee_minor: 0, max_fee_minor: 535_000 });
    const cancelled = await a.api.post(`/bookings/${file.id}/cancel`, { reason: 'Billet non remboursable, frais retenus', fee_minor: 150_000 });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', total_minor: 150_000, cancellation_fee_minor: 150_000 });
  });
});

describe('an à la carte file', () => {
  it('is built from three lines, changes line by line while it is a quote, and only cancels lines afterwards', async () => {
    const a = await makeAgency();
    const [p1, p2] = [await makePerson(a, { first_name: 'Omar', last_name: 'Tazi' }), await makePerson(a, { first_name: 'Nadia', last_name: 'Tazi', sex: 'F' })];
    const riad = await supplier(a, { kind: 'hotel', name: 'Riad Dar Atlas', city: 'Marrakech' });
    const night = await service(a, { kind: 'hotel', name: 'Riad Dar Atlas — nuit en chambre double', default_price_minor: 120_000, default_cost_minor: 90_000, supplier_id: riad.id });
    const start = await localDate(a, 40);
    const end = await localDate(a, 43);

    const created = await a.api.post('/bookings', {
      kind: 'alacarte',
      customer_person_id: p1.id,
      travel_start: start,
      travel_end: end,
      destination_label: 'Marrakech',
      travellers: [{ person_id: p1.id }, { person_id: p2.id }],
      lines: [
        { kind: 'hotel', service_catalog_id: night.id, quantity: 3, starts_on: start, ends_on: end },
        { kind: 'transfer', label: 'Transfert aéroport aller-retour', quantity: 2, unit_price_minor: 35_000, cost_minor: 50_000 },
        { kind: 'excursion', label: 'Excursion vallée de l\'Ourika', quantity: 2, unit_price_minor: 45_000 },
      ],
    });
    expect(created.status).toBe(200);
    const id = created.body.id as string;
    expect(created.body.lines.map((l: any) => [l.kind, l.label, l.quantity, l.unit_price_minor, l.total_minor, l.cost_mad_minor, l.sort_order])).toEqual([
      ['hotel', 'Riad Dar Atlas — nuit en chambre double', 3, 120_000, 360_000, 270_000, 0],
      ['transfer', 'Transfert aéroport aller-retour', 2, 35_000, 70_000, 50_000, 1],
      ['excursion', 'Excursion vallée de l\'Ourika', 2, 45_000, 90_000, 0, 2],
    ]);
    expect(created.body.lines[0]).toMatchObject({ service_catalog_id: night.id, supplier_id: riad.id, supplier_name: 'Riad Dar Atlas', vat_regime: 'margin', vat_rate_bp: 2000 });
    expect(created.body).toMatchObject({ total_minor: 520_000, totals: { sale_minor: 520_000, cost_mad_minor: 320_000, margin_minor: 200_000 } });
    expect(created.body.travellers.map((t: any) => [t.price_minor, t.is_lead])).toEqual([[0, true], [0, false]]);
    const [hotel, transfer, excursion] = created.body.lines;

    // A fourth night: quantity and price make the total; the list cost is not guessed again.
    const longer = await a.api.patch(`/bookings/${id}/lines/${hotel.id}`, { quantity: 4, ends_on: await localDate(a, 44), version: created.body.version });
    expect(longer.status).toBe(200);
    expect(longer.body.lines[0]).toMatchObject({ quantity: 4, total_minor: 480_000, cost_mad_minor: 270_000 });
    expect(longer.body.total_minor).toBe(640_000);
    const costed = await a.api.patch(`/bookings/${id}/lines/${hotel.id}`, { cost_minor: 360_000 });
    expect(costed.body.totals).toMatchObject({ cost_mad_minor: 410_000, margin_minor: 230_000 });
    const backwards = await a.api.patch(`/bookings/${id}/lines/${hotel.id}`, { ends_on: await localDate(a, 39) });
    expect(backwards.status).toBe(400);
    const half = await a.api.patch(`/bookings/${id}/lines/${transfer.id}`, { quantity: 1.5 });
    expect(half.body.lines[1]).toMatchObject({ quantity: 1.5, total_minor: 52_500 });
    expect((await a.api.patch(`/bookings/${id}/lines/${transfer.id}`, { quantity: 1.555 })).status).toBe(400);
    await a.api.patch(`/bookings/${id}/lines/${transfer.id}`, { quantity: 2, traveller_id: created.body.travellers[1].id });

    // A line from the price list alone, and what the list refuses.
    const fromList = await a.api.post(`/bookings/${id}/lines`, { service_catalog_id: night.id });
    expect(fromList.status).toBe(200);
    expect(fromList.body.lines.find((l: any) => l.id === fromList.body.line_id)).toMatchObject({ kind: 'hotel', quantity: 1, total_minor: 120_000, cost_mad_minor: 90_000, sort_order: 3 });
    await a.tenant((db) => db.exec('UPDATE service_catalog SET is_active = false WHERE id = $1', [night.id]));
    expect((await a.api.post(`/bookings/${id}/lines`, { service_catalog_id: night.id })).body.error.code).toBe('service_inactive');
    await a.tenant((db) => db.exec('UPDATE supplier SET is_active = false WHERE id = $1', [riad.id]));
    expect((await a.api.post(`/bookings/${id}/lines`, { kind: 'hotel', label: 'Nuit supplémentaire', supplier_id: riad.id })).body.error.code).toBe('supplier_inactive');
    expect((await a.api.post(`/bookings/${id}/lines`, { label: 'Sans nature' })).status).toBe(400);
    expect((await a.api.post(`/bookings/${id}/lines`, { kind: 'penalty', label: 'Frais', unit_price_minor: 1 })).status).toBe(400);
    expect((await a.api.post(`/bookings/${id}/lines`, { kind: 'other', label: 'Divers', details: { departure_extra_id: hotel.id } })).status).toBe(400);
    const noDeparture = await a.api.post(`/bookings/${id}/lines`, { departure_extra_id: hotel.id });
    expect(noDeparture.body.error.code).toBe('extra_invalid');
    const notPriced = await a.api.post(`/bookings/${id}/travellers/${created.body.travellers[0].id}/price`, { price_minor: 1000, reason: 'Essai de prix' });
    expect(notPriced.body.error.code).toBe('traveller_not_priced');

    // While the file is a quote a line can be forgotten.
    const dropped = await a.api.del(`/bookings/${id}/lines/${fromList.body.line_id}?version=${fromList.body.version}`);
    expect(dropped.status).toBe(200);
    expect(dropped.body.lines).toHaveLength(3);
    expect(dropped.body.total_minor).toBe(640_000);
    expect((await a.api.del(`/bookings/${id}/lines/${fromList.body.line_id}`)).status).toBe(404);
    expect((await a.api.del(`/bookings/${id}/lines/${hotel.id}?version=1`)).status).toBe(409);

    // Once it is an option or confirmed, a line is cancelled, with a reason, and stays on the file.
    expect((await a.api.post(`/bookings/${id}/option`, {})).status).toBe(200);
    const noDelete = await a.api.del(`/bookings/${id}/lines/${excursion.id}`);
    expect(noDelete.status).toBe(422);
    expect(noDelete.body.error).toMatchObject({ code: 'bad_status', details: { status: 'option', allowed: ['quote'] } });
    expect((await a.api.post(`/bookings/${id}/lines/${excursion.id}/cancel`, {})).status).toBe(400);
    const lineCancelled = await a.api.post(`/bookings/${id}/lines/${excursion.id}/cancel`, { reason: 'Route coupée par la neige' });
    expect(lineCancelled.status).toBe(200);
    expect(lineCancelled.body.lines.find((l: any) => l.id === excursion.id)).toMatchObject({ status: 'cancelled', total_minor: 90_000 });
    expect(lineCancelled.body).toMatchObject({ total_minor: 550_000, totals: { sale_minor: 550_000 } });
    for (const res of [
      await a.api.patch(`/bookings/${id}/lines/${excursion.id}`, { label: 'Autre' }),
      await a.api.post(`/bookings/${id}/lines/${excursion.id}/cancel`, { reason: 'Encore une fois' }),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('line_cancelled');
    }

    const confirmed = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(confirmed.body).toMatchObject({ status: 'confirmed', total_minor: 550_000 });
    expect(await auditActions(a, id)).toEqual([
      'booking.created', 'booking.line_updated', 'booking.line_updated', 'booking.line_updated', 'booking.line_updated', 'booking.line_added',
      'booking.line_deleted', 'booking.optioned', 'booking.line_cancelled', 'booking.confirmed',
    ]);
  });

  it('refuses what belongs to departure files, and dates out of order', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const p = await makePerson(a);
    const wrong = [
      { kind: 'alacarte', departure_id: dep.departure.id },
      { kind: 'single_service', tier_id: dep.tiers[0].id },
      { kind: 'umrah_service', extras: [{ departure_extra_id: dep.departure.id }] },
      { kind: 'alacarte', travel_start: '2027-05-10', travel_end: '2027-05-01' },
      { kind: 'alacarte', travellers: [{ person_id: p.id, tier_id: dep.tiers[0].id }] },
      { kind: 'alacarte', lines: [{ kind: 'hotel', label: 'Nuit', person_id: p.id }] }, // names somebody who is not on the file
      { kind: 'alacarte', unknown_field: 1 },
      { kind: 'umrah' }, // no departure
      { kind: 'umrah', departure_id: dep.departure.id, travel_start: '2027-05-10' },
      { kind: 'cruise' },
    ];
    for (const body of wrong) {
      const res = await a.api.post('/bookings', body);
      expect([body, res.status]).toEqual([body, 400]);
      expect(res.body.error.code).toBe('validation');
    }
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM booking'))).toBe(0);

    // An Umrah service without a departure (visa alone, hotel alone) is a free file like the others.
    const visa = await a.api.post('/bookings', {
      kind: 'umrah_service',
      customer_person_id: p.id,
      travellers: [{ person_id: p.id }],
      lines: [{ kind: 'visa', label: 'Visa Omra', person_id: p.id, unit_price_minor: 180_000, cost_minor: 140_000 }],
    });
    expect(visa.status).toBe(200);
    expect(visa.body).toMatchObject({ kind: 'umrah_service', total_minor: 180_000, totals: { margin_minor: 40_000 } });
    const dates = await a.api.patch(`/bookings/${visa.body.id}`, { version: visa.body.version, travel_start: await localDate(a, 20), travel_end: await localDate(a, 30), destination_label: 'Makkah' });
    expect(dates.status).toBe(200);
    expect(dates.body).toMatchObject({ travel_start: await localDate(a, 20), destination_label: 'Makkah' });
    const crossed = await a.api.patch(`/bookings/${visa.body.id}`, { version: dates.body.version, travel_end: await localDate(a, 10) });
    expect(crossed.status).toBe(400);
  });
});

describe('lines of a departure file', () => {
  it('adds the departure\'s extras at the departure\'s price and keeps seats, penalties and extras\' identity out of reach', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const other = await makeDeparture(a);
    const guide = await supplier(a, { kind: 'guide', name: 'Guides de Taïf' });
    const ziyaraService = await service(a, { kind: 'ziyara', name: 'Ziyara Taïf', supplier_id: guide.id, vat_regime: 'exempt', vat_rate_bp: 0 });
    const [ziyara, insurance, foreign] = await a.tenant(async (db) => [
      await db.insert('departure_extra', { departure_id: dep.departure.id, service_catalog_id: ziyaraService.id, name: 'Ziyara Taïf', price_minor: 40_000, cost_minor: 25_000, per: 'person', sort_order: 1 }),
      await db.insert('departure_extra', { departure_id: dep.departure.id, name: 'Assurance annulation', price_minor: 30_000, per: 'booking', sort_order: 2 }),
      await db.insert('departure_extra', { departure_id: other.departure.id, name: 'Ziyara Badr', price_minor: 50_000, per: 'person' }),
    ]);
    const [p1, p2] = [await makePerson(a), await makePerson(a)];

    // Chosen with the file: one ziyara per traveller.
    const file = await createQuote(a, dep, [p1, p2], { extras: [{ departure_extra_id: ziyara.id }] });
    const id = file.id as string;
    expect(file.total_minor).toBe(2 * ECO.double + 80_000);
    const ziyaraLine = file.lines.find((l: any) => l.kind === 'extra');
    expect(ziyaraLine).toMatchObject({
      label: 'Ziyara Taïf', quantity: 2, unit_price_minor: 40_000, total_minor: 80_000, cost_mad_minor: 50_000, traveller_id: null,
      supplier_id: guide.id, service_catalog_id: ziyaraService.id, vat_regime: 'exempt', vat_rate_bp: 0, status: 'pending',
      details: { departure_extra_id: ziyara.id, per: 'person' }, starts_on: dep.departure.departs_on,
    });
    expect(file.extras.map((e: any) => [e.name, e.per, e.price_minor, e.cost_minor, e.booked_quantity])).toEqual([
      ['Ziyara Taïf', 'person', 40_000, 25_000, 2],
      ['Assurance annulation', 'booking', 30_000, null, 0],
    ]);

    // Added afterwards: once per file, or for one traveller.
    const insured = await a.api.post(`/bookings/${id}/lines`, { departure_extra_id: insurance.id });
    expect(insured.body.lines.find((l: any) => l.id === insured.body.line_id)).toMatchObject({ kind: 'extra', quantity: 1, total_minor: 30_000, cost_mad_minor: 0 });
    const forOne = await a.api.post(`/bookings/${id}/lines`, { departure_extra_id: ziyara.id, traveller_id: file.travellers[0].id });
    expect(forOne.body.lines.find((l: any) => l.id === forOne.body.line_id)).toMatchObject({ quantity: 1, total_minor: 40_000, traveller_id: file.travellers[0].id });
    expect(forOne.body.extras.map((e: any) => e.booked_quantity)).toEqual([3, 1]);
    expect(forOne.body.total_minor).toBe(2 * ECO.double + 150_000);

    const notHere = await a.api.post(`/bookings/${id}/lines`, { departure_extra_id: foreign.id });
    expect(notHere.status).toBe(422);
    expect(notHere.body.error.code).toBe('extra_invalid');
    expect((await a.api.post('/bookings', { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, extras: [{ departure_extra_id: foreign.id }] })).body.error.code).toBe('extra_invalid');
    expect((await a.api.post(`/bookings/${id}/lines`, { departure_extra_id: insurance.id, unit_price_minor: 1 })).status).toBe(400);
    // The quantity of an extra can change, never what it is.
    const renamed = await a.api.patch(`/bookings/${id}/lines/${ziyaraLine.id}`, { kind: 'excursion' });
    expect(renamed.body.error.code).toBe('line_locked');
    const relinked = await a.api.patch(`/bookings/${id}/lines/${ziyaraLine.id}`, { quantity: 1, details: { note: 'Monsieur seulement', departure_extra_id: foreign.id } });
    expect(relinked.body.lines.find((l: any) => l.id === ziyaraLine.id)).toMatchObject({ quantity: 1, total_minor: 40_000, details: { note: 'Monsieur seulement', departure_extra_id: ziyara.id, per: 'person' } });

    // A seat is its traveller's: no hand-written package line, no edit, delete or cancel of the seat's line.
    const seat = file.lines.find((l: any) => l.kind === 'package');
    for (const res of [
      await a.api.post(`/bookings/${id}/lines`, { kind: 'package', label: 'Forfait en plus', unit_price_minor: 1_000_000 }),
      await a.api.patch(`/bookings/${id}/lines/${seat.id}`, { unit_price_minor: 1 }),
      await a.api.del(`/bookings/${id}/lines/${seat.id}`),
      await a.api.post(`/bookings/${id}/lines/${seat.id}/cancel`, { reason: 'Par erreur' }),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('line_locked');
    }
    const supplement = await a.api.post(`/bookings/${id}/lines`, { kind: 'supplement', label: 'Supplément vue Haram', traveller_id: file.travellers[1].id, unit_price_minor: 150_000 });
    expect(supplement.status).toBe(200);
    expect((await a.api.post(`/bookings/${id}/lines`, { kind: 'supplement', label: 'x', traveller_id: seat.id })).status).toBe(404); // not a traveller

    // Confirmed: what the agency itself supplies is confirmed with the file, the rest waits for its supplier.
    const confirmed = await a.api.post(`/bookings/${id}/confirm`, {});
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.lines.map((l: any) => [l.kind, l.status])).toEqual([
      ['package', 'confirmed'], ['package', 'confirmed'], ['extra', 'confirmed'], ['extra', 'confirmed'], ['extra', 'confirmed'], ['supplement', 'pending'],
    ]);
    const late = await a.api.post(`/bookings/${id}/lines`, { departure_extra_id: insurance.id });
    expect(late.body.lines.find((l: any) => l.id === late.body.line_id).status).toBe('confirmed');

    // The fee kept for a traveller is the system's line.
    const gone = await a.api.post(`/bookings/${id}/travellers/${file.travellers[1].id}/cancel`, { reason: 'Empêchement', fee_minor: 100_000 });
    const penalty = gone.body.lines.find((l: any) => l.kind === 'penalty');
    expect(penalty).toMatchObject({ total_minor: 100_000, traveller_id: file.travellers[1].id });
    // Everything sold to that traveller alone left with them.
    expect(gone.body.lines.find((l: any) => l.id === supplement.body.line_id).status).toBe('cancelled');
    for (const res of [await a.api.patch(`/bookings/${id}/lines/${penalty.id}`, { unit_price_minor: 0 }), await a.api.post(`/bookings/${id}/lines/${penalty.id}/cancel`, { reason: 'Geste commercial' })]) {
      expect(res.body.error.code).toBe('line_locked');
    }
  });
});

describe('the discount of a file', () => {
  it('is set, changed and removed by holders of bookings.discount, with a reason, never above what is sold', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const [p1, p2] = [await makePerson(a), await makePerson(a)];
    const file = await createQuote(a, dep, [p1, p2]);
    const sale = 2 * ECO.double;
    const agent = await a.userWithRole('sales_agent');

    expect((await agent.api.post(`/bookings/${file.id}/discount`, { amount_minor: 50_000, reason: 'Client fidèle' })).status).toBe(403);
    expect((await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 50_000 })).status).toBe(400);
    const tooMuch = await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: sale + 1, reason: 'Trop généreux' });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatchObject({ code: 'discount_too_high', details: { sale_minor: sale } });

    const set = await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 50_000, reason: 'Client fidèle', version: file.version });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ discount_minor: 50_000, discount_reason: 'Client fidèle', total_minor: sale - 50_000 });
    expect(set.body.totals).toMatchObject({ sale_minor: sale, discount_minor: 50_000, total_minor: sale - 50_000, margin_minor: null, margin_source: 'departure' });
    // The seat's cost is the departure's: neither its package line nor the file claims a margin of its own.
    for (const line of set.body.lines.filter((l: any) => l.kind === 'package')) expect(line.margin_minor).toBeNull();
    const stale = await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 60_000, reason: 'Client fidèle', version: file.version });
    expect(stale.status).toBe(409);

    // The discount stays when lines move; the total never goes below zero.
    const changed = await a.api.patch(`/bookings/${file.id}/travellers/${file.travellers[1].id}`, { occupancy: 1 });
    expect(changed.body.total_minor).toBe(ECO.double + ECO.single - 50_000);
    const removed = await a.api.post(`/bookings/${file.id}/discount`, { amount_minor: 0 });
    expect(removed.body).toMatchObject({ discount_minor: 0, discount_reason: null, total_minor: ECO.double + ECO.single });

    const journal = await a.tenant((db) => db.query(`SELECT detail FROM audit_log WHERE entity_id = $1 AND action = 'booking.discount_set' ORDER BY id`, [file.id]));
    expect(journal.map((j) => j.detail)).toEqual([
      { from_minor: 0, to_minor: 50_000, reason: 'Client fidèle' },
      { from_minor: 50_000, to_minor: 0, reason: null },
    ]);

    // Given with the file at creation: the same permission is asked.
    const p3 = await makePerson(a);
    const body = { kind: 'umrah', departure_id: dep.departure.id, tier_id: dep.tiers[0].id, customer_person_id: p3.id, travellers: [{ person_id: p3.id, occupancy: 1 }], discount: { amount_minor: 200_000, reason: 'Accompagnateur du groupe' } };
    expect((await agent.api.post('/bookings', body)).status).toBe(403);
    const withDiscount = await a.api.post('/bookings', body);
    expect(withDiscount.status).toBe(200);
    expect(withDiscount.body).toMatchObject({ discount_minor: 200_000, discount_reason: 'Accompagnateur du groupe', total_minor: ECO.single - 200_000 });
  });
});
