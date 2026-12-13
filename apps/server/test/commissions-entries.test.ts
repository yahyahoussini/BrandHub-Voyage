// Commission entries of booking files: pending at confirmation, earned when the customer has paid, cancelled with the
// file; margin rules; several earners; and the booking hook doing the same work as the recompute endpoint.
import { beforeAll, describe, expect, it } from 'vitest';
import { systemCtx } from '../src/core/http';
import { emitBookingEvent } from '../src/domain/hooks';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture, uniq } from './helpers';
import { auditActions, cancelBooking, makeFreeBooking, makeSupplier, payBooking, refusal } from './finance.fixtures';

const ADULT = 1_770_000;

let a: TestAgency;
let dep: TestDeparture;

async function partner(over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/partners', { kind: 'mandoub', name: `Hajj ${uniq('Partenaire')}`, ...over });
  expect(res.status).toBe(200);
  return res.body;
}

async function rule(body: Record<string, unknown>): Promise<any> {
  const res = await a.api.post('/commission-rules', { name: `Règle ${uniq()}`, basis: 'percent_of_sale', ...body });
  expect(res.status).toBe(200);
  return res.body;
}

async function recompute(bookingId: string): Promise<any> {
  const res = await a.api.post(`/bookings/${bookingId}/commissions/recompute`);
  expect(res.status).toBe(200);
  return res.body;
}

beforeAll(async () => {
  a = await makeAgency();
  dep = await makeDeparture(a);
});

describe('commission entries — an Umrah file brought by a mandoub at 5 % of the sale', () => {
  let mandoub: any;
  let rule5: any;
  let bookingId: string;
  let entryId: string;

  it('is pending once the file is confirmed, and computing again changes nothing', async () => {
    mandoub = await partner({ name: 'Hajj Abdelkader Filali' });
    rule5 = await rule({ name: 'Omra mandoub 5 %', partner_id: mandoub.id, booking_kind: 'umrah', rate_bp: 500 });
    const { booking } = await makeBooking(a, dep, [{}, {}], { partner_id: mandoub.id });
    bookingId = booking.id;
    expect(booking.total_minor).toBe(2 * ADULT);

    const first = await recompute(bookingId);
    expect(first.changed).toBe(1);
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({
      direction: 'payable', partner_id: mandoub.id, partner_name: 'Hajj Abdelkader Filali', earner_name: 'Hajj Abdelkader Filali', user_id: null, supplier_id: null,
      rule_id: rule5.id, rule_name: 'Omra mandoub 5 %', basis: 'percent_of_sale', basis_minor: 2 * ADULT, rate_bp: 500, amount_minor: 177_000,
      status: 'pending', earned_at: null, is_deduction: false, settlement_id: null, booking_ref: booking.ref, currency: 'MAD',
    });
    expect(first.totals.payable).toEqual({ pending_minor: 177_000, earned_minor: 0, settled_minor: 0, to_deduct_minor: 0, deducted_minor: 0, net_minor: 177_000 });
    expect(first.booking).toMatchObject({ id: bookingId, partner_id: mandoub.id, partner_name: 'Hajj Abdelkader Filali', balance_minor: 2 * ADULT });
    entryId = first.items[0].id;

    const again = await recompute(bookingId);
    expect(again.changed).toBe(0);
    expect(again.items).toHaveLength(1);
    expect(await auditActions(a, entryId)).toEqual(['commission_entry.created']);
  });

  it('stays pending on a deposit and is earned when the file is paid in full', async () => {
    await payBooking(a, bookingId, 1_540_000);
    const half = await recompute(bookingId);
    expect(half.changed).toBe(0);
    expect(half.items[0].status).toBe('pending');

    const cheque = await payBooking(a, bookingId, 2_000_000, { method: 'cheque', instrument_no: '4471203', instrument_bank: 'Banque Populaire', instrument_status: 'in_hand' });
    const paid = await recompute(bookingId);
    expect(paid.changed).toBe(1);
    expect(paid.items[0]).toMatchObject({ id: entryId, status: 'earned', amount_minor: 177_000 });
    expect(paid.items[0].earned_at).toBeTruthy();
    expect(paid.totals.payable).toMatchObject({ pending_minor: 0, earned_minor: 177_000, net_minor: 177_000 });
    expect(paid.booking.balance_minor).toBe(0);

    // The cheque bounces: the customer owes again, the commission is no longer due.
    await a.tenant((db) => db.exec(`UPDATE payment SET instrument_status = 'bounced' WHERE id = $1`, [cheque.id]));
    const bounced = await recompute(bookingId);
    expect(bounced.items[0]).toMatchObject({ id: entryId, status: 'pending', earned_at: null });
    expect(await auditActions(a, entryId)).toEqual(['commission_entry.created', 'commission_entry.earned', 'commission_entry.pending']);
  });

  it('the booking hook does the same work when a payment changes', async () => {
    await payBooking(a, bookingId, 2_000_000);
    await a.tenant(async (db) => emitBookingEvent(await systemCtx(db, a.agencyId), bookingId, 'payment_changed'));
    const seen = await a.api.get(`/bookings/${bookingId}/commissions`);
    expect(seen.body.items[0]).toMatchObject({ id: entryId, status: 'earned' });
    expect((await recompute(bookingId)).changed).toBe(0);
  });

  it('follows the file when a traveller leaves, and is cancelled with the file: a kept fee earns nothing', async () => {
    const { booking, travellers } = await makeBooking(a, dep, [{}, {}], { partner_id: mandoub.id });
    const created = await recompute(booking.id);
    expect(created.items[0].amount_minor).toBe(177_000);

    await a.tenant(async (db) => {
      await db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [travellers[1].id]);
      await db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE traveller_id = $1`, [travellers[1].id]);
      await db.exec(`UPDATE booking SET total_minor = $2 WHERE id = $1`, [booking.id, ADULT]);
    });
    const smaller = await recompute(booking.id);
    expect(smaller.items[0]).toMatchObject({ id: created.items[0].id, amount_minor: 88_500, basis_minor: ADULT, status: 'pending' });

    await cancelBooking(a, booking.id, 400_000);
    const cancelled = await recompute(booking.id);
    expect(cancelled.items).toHaveLength(1);
    expect(cancelled.items[0]).toMatchObject({ id: created.items[0].id, status: 'cancelled', notes: 'Dossier annulé', is_deduction: false });
    expect(cancelled.totals.payable.net_minor).toBe(0);
    expect((await recompute(booking.id)).changed).toBe(0);
    expect(await auditActions(a, created.items[0].id)).toEqual(['commission_entry.created', 'commission_entry.recomputed', 'commission_entry.cancelled']);
  });
});

describe('commission entries — rules, defaults and several earners', () => {
  it('writes nothing for a file nobody earns on', async () => {
    const { booking } = await makeBooking(a, dep, [{}], { sales_user_id: null });
    const res = await recompute(booking.id);
    expect(res.changed).toBe(0);
    expect(res.items).toEqual([]);
    expect(res.totals.payable.net_minor).toBe(0);
  });

  it('falls back to the partner’s default; a fixed default counts adults and children, not infants', async () => {
    const byRate = await partner({ default_rate_bp: 400 });
    const one = await makeBooking(a, dep, [{}], { partner_id: byRate.id });
    const first = (await recompute(one.booking.id)).items[0];
    expect(first).toMatchObject({ rule_id: null, basis: 'percent_of_sale', rate_bp: 400, amount_minor: 70_800, notes: 'Taux par défaut du partenaire' });

    const byHead = await partner({ default_fixed_minor: 20_000 });
    const family = await makeBooking(a, dep, [{}, { pax_type: 'child_no_bed' }, { pax_type: 'infant' }], { partner_id: byHead.id });
    const second = (await recompute(family.booking.id)).items[0];
    expect(second).toMatchObject({ rule_id: null, basis: 'fixed_per_pax', basis_minor: 20_000, rate_bp: null, amount_minor: 40_000 });
    expect(second.notes).toContain('2 voyageurs');

    const without = await partner();
    const none = await makeBooking(a, dep, [{}], { partner_id: without.id });
    expect((await recompute(none.booking.id)).items).toEqual([]);
  });

  it('a single-service file with a margin rule: sale less the cost of its lines', async () => {
    const who = await partner();
    const margin = await rule({ name: 'Billetterie 20 % de la marge', partner_id: who.id, booking_kind: 'single_service', basis: 'percent_of_margin', rate_bp: 2000 });
    const booking = await makeFreeBooking(
      a,
      [
        { kind: 'flight', label: 'Billet Casablanca – Istanbul', total_minor: 620_000, cost_minor: 540_000 },
        { kind: 'hotel', label: 'Hôtel 3 nuits', total_minor: 300_000, cost_minor: 60_000, cost_currency: 'EUR', fx_rate: 4 },
      ],
      { partner_id: who.id },
    );
    // 9 200 sold − (5 400 + 2 400) of costs = 1 400 of margin.
    const first = (await recompute(booking.id)).items[0];
    expect(first).toMatchObject({ rule_id: margin.id, basis: 'percent_of_margin', basis_minor: 140_000, rate_bp: 2000, amount_minor: 28_000, status: 'pending' });

    await payBooking(a, booking.id, 920_000);
    expect((await recompute(booking.id)).items[0]).toMatchObject({ id: first.id, status: 'earned', amount_minor: 28_000 });

    // A discount comes off the sale, so off the margin.
    await a.tenant((db) => db.exec(`UPDATE booking SET discount_minor = 40000, total_minor = 880000 WHERE id = $1`, [booking.id]));
    expect((await recompute(booking.id)).items[0]).toMatchObject({ basis_minor: 100_000, amount_minor: 20_000 });
  });

  it('a margin rule on a seat stays at 0 with its reason until the departure has costs', async () => {
    const who = await partner();
    const fresh = await makeDeparture(a);
    await rule({ name: 'Marge départ 10 %', partner_id: who.id, departure_id: fresh.departure.id, basis: 'percent_of_margin', rate_bp: 1000, priority: 50 });
    const brought = await makeBooking(a, fresh, [{}, {}], { partner_id: who.id });
    await makeBooking(a, fresh, [{}]);

    const before = (await recompute(brought.booking.id)).items[0];
    expect(before).toMatchObject({ basis: 'percent_of_margin', amount_minor: 0, basis_minor: 0, status: 'pending' });
    expect(before.notes).toContain('Aucun coût saisi sur le départ');

    // 30 000 of costs for 3 confirmed travellers: 10 000 each, 20 000 for this file of two. Margin 35 400 − 20 000 = 15 400.
    await a.tenant((db) => db.insert('departure_cost', { departure_id: fresh.departure.id, kind: 'hotel', label: 'Hôtels', basis: 'fixed', unit_cost_minor: 3_000_000, quantity: 1, total_mad_minor: 3_000_000 }));
    const all = await a.api.post('/commission-entries/recompute', { departure_id: fresh.departure.id });
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ departure_id: fresh.departure.id, bookings: 2, bookings_changed: 1, changed: 1 });
    const after = (await a.api.get(`/bookings/${brought.booking.id}/commissions`)).body.items[0];
    expect(after).toMatchObject({ id: before.id, basis_minor: 1_540_000, amount_minor: 154_000, notes: null });
    expect((await a.api.post('/commission-entries/recompute', { departure_id: fresh.departure.id })).body.changed).toBe(0);
  });

  it('the partner, the seller and a supplier each have their own entry; a new partner replaces the old one', async () => {
    const who = await partner({ default_rate_bp: 500 });
    const seller = await a.userWithRole('sales_agent');
    const airline = await makeSupplier(a, { kind: 'airline', name: 'Royal Test Air' });
    const sellerRule = await rule({ name: 'Prime vendeur', user_id: seller.userId, basis: 'fixed_per_booking', fixed_minor: 15_000 });
    const airlineRule = await rule({ name: 'Commission compagnie 7 %', direction: 'receivable', supplier_id: airline.id, line_kind: 'flight', rate_bp: 700 });
    const booking = await makeFreeBooking(
      a,
      [
        { kind: 'flight', total_minor: 500_000, cost_minor: 450_000, supplier_id: airline.id },
        { kind: 'hotel', label: 'Hôtel', total_minor: 300_000, cost_minor: 250_000 },
      ],
      { partner_id: who.id, sales_user_id: seller.userId },
    );
    const res = await recompute(booking.id);
    expect(res.changed).toBe(3);
    const by = (field: string, id: string) => res.items.find((item: any) => item[field] === id);
    expect(by('partner_id', who.id)).toMatchObject({ direction: 'payable', amount_minor: 40_000, basis_minor: 800_000 });
    expect(by('user_id', seller.userId)).toMatchObject({ direction: 'payable', rule_id: sellerRule.id, basis: 'fixed_per_booking', amount_minor: 15_000, user_name: 'Test sales_agent' });
    expect(by('supplier_id', airline.id)).toMatchObject({ direction: 'receivable', rule_id: airlineRule.id, basis_minor: 500_000, amount_minor: 35_000, supplier_name: 'Royal Test Air' });
    expect(res.totals.payable.net_minor).toBe(55_000);
    expect(res.totals.receivable.net_minor).toBe(35_000);

    const next = await partner({ default_rate_bp: 200 });
    await a.tenant((db) => db.exec('UPDATE booking SET partner_id = $2 WHERE id = $1', [booking.id, next.id]));
    const moved = await recompute(booking.id);
    expect(moved.items.find((item: any) => item.partner_id === who.id)).toMatchObject({ status: 'cancelled' });
    expect(moved.items.find((item: any) => item.partner_id === next.id)).toMatchObject({ status: 'pending', amount_minor: 16_000 });
    expect(moved.totals.payable.net_minor).toBe(31_000);
  });
});

describe('commission entries — list, permissions, isolation', () => {
  it('lists entries with filters and totals', async () => {
    const who = await partner({ name: 'Hajja Fatima Zahra Idrissi', default_rate_bp: 500 });
    const paid = await makeBooking(a, dep, [{}], { partner_id: who.id });
    const unpaid = await makeBooking(a, dep, [{}], { partner_id: who.id });
    await payBooking(a, paid.booking.id, ADULT);
    await recompute(paid.booking.id);
    await recompute(unpaid.booking.id);

    const all = await a.api.get(`/commission-entries?partner_id=${who.id}`);
    expect(all.body.total).toBe(2);
    expect(all.body.totals).toEqual([
      { currency: 'MAD', direction: 'payable', status: 'earned', is_deduction: false, count: 1, amount_minor: 88_500 },
      { currency: 'MAD', direction: 'payable', status: 'pending', is_deduction: false, count: 1, amount_minor: 88_500 },
    ]);
    const earned = await a.api.get(`/commission-entries?partner_id=${who.id}&status=earned`);
    expect(earned.body.items.map((item: any) => item.booking_id)).toEqual([paid.booking.id]);
    expect((await a.api.get(`/commission-entries?partner_id=${who.id}&settleable=true`)).body.total).toBe(1);
    expect((await a.api.get(`/commission-entries?partner_id=${who.id}&settleable=false`)).body.total).toBe(1);
    expect((await a.api.get(`/commission-entries?booking_id=${unpaid.booking.id}`)).body.items[0]).toMatchObject({ status: 'pending', customer_name: expect.any(String), departure_code: dep.departure.code });
    expect((await a.api.get(`/commission-entries?q=${encodeURIComponent('fatima zahra')}`)).body.total).toBe(2);
    expect((await a.api.get(`/commission-entries?q=${paid.booking.ref}`)).body.total).toBe(1);
    expect((await a.api.get(`/commission-entries?departure_id=${dep.departure.id}&direction=receivable`)).body.total).toBe(0);
    expect((await a.api.get(`/commission-entries?partner_id=${who.id}&deductions=true`)).body.total).toBe(0);
    expect(refusal(await a.api.get('/commission-entries?from=2026-05-02&to=2026-05-01'))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get('/commission-entries?status=paid'))).toEqual([400, 'validation']);
  });

  it('permissions: a seller sees no commissions; a viewer reads; recomputing needs commissions.manage', async () => {
    const who = await partner({ default_rate_bp: 500 });
    const { booking } = await makeBooking(a, dep, [{}], { partner_id: who.id });
    const seller = await a.userWithRole('sales_agent');
    expect(refusal(await seller.api.get(`/bookings/${booking.id}/commissions`))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.post(`/bookings/${booking.id}/commissions/recompute`))).toEqual([403, 'forbidden']);
    expect(refusal(await seller.api.get('/commission-entries'))).toEqual([403, 'forbidden']);

    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get(`/bookings/${booking.id}/commissions`)).status).toBe(200);
    expect(refusal(await viewer.api.post(`/bookings/${booking.id}/commissions/recompute`))).toEqual([403, 'forbidden']);
    expect(refusal(await viewer.api.post('/commission-entries/recompute', { departure_id: dep.departure.id }))).toEqual([403, 'forbidden']);

    const accountant = await a.userWithRole('accountant');
    const done = await accountant.api.post(`/bookings/${booking.id}/commissions/recompute`);
    expect(done.status).toBe(200);
    expect(done.body.items).toHaveLength(1);
    expect(refusal(await accountant.api.post(`/bookings/${booking.id}/commissions/recompute`, { force: true }))).toEqual([400, 'validation']);
  });

  it('another agency reaches neither the file nor its entries', async () => {
    const who = await partner({ default_rate_bp: 500 });
    const { booking } = await makeBooking(a, dep, [{}], { partner_id: who.id });
    await recompute(booking.id);
    const other = await makeAgency();
    expect(refusal(await other.api.get(`/bookings/${booking.id}/commissions`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post(`/bookings/${booking.id}/commissions/recompute`))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.post('/commission-entries/recompute', { departure_id: dep.departure.id }))).toEqual([404, 'not_found']);
    expect((await other.api.get('/commission-entries')).body.total).toBe(0);
    expect((await other.api.get(`/commission-entries?booking_id=${booking.id}`)).body.total).toBe(0);
  });
});

describe('commission entries — which rule wins, through the database', () => {
  // Rules for any partner would change every other file of the agency: this group works in an agency of its own.
  beforeAll(async () => {
    a = await makeAgency();
    dep = await makeDeparture(a);
  });

  it('priority first, then the most specific rule; a changed rule changes the entry at the next recompute', async () => {
    const who = await partner({ default_rate_bp: 100 });
    const general = await rule({ name: 'Toute vente partenaire 3 %', rate_bp: 300 });
    const umrah = await rule({ name: 'Omra 5 %', booking_kind: 'umrah', rate_bp: 500 });
    const { booking } = await makeBooking(a, dep, [{}], { partner_id: who.id });

    const first = (await recompute(booking.id)).items[0];
    expect(first).toMatchObject({ rule_id: umrah.id, amount_minor: 88_500 });

    await a.api.patch(`/commission-rules/${general.id}`, { priority: 10 });
    const second = await recompute(booking.id);
    expect(second.changed).toBe(1);
    expect(second.items[0]).toMatchObject({ id: first.id, rule_id: general.id, rate_bp: 300, amount_minor: 53_100 });

    // A rule on this very departure, at the same priority, is the most specific of all.
    const onDeparture = await rule({ name: 'Ce départ 8 %', departure_id: dep.departure.id, rate_bp: 800, priority: 10 });
    expect((await recompute(booking.id)).items[0]).toMatchObject({ rule_id: onDeparture.id, amount_minor: 141_600 });

    // Rules that are switched off or not valid on the day the file was confirmed do not count: the general rule is back.
    await a.api.patch(`/commission-rules/${onDeparture.id}`, { valid_to: '2020-12-31' });
    expect((await recompute(booking.id)).items[0]).toMatchObject({ rule_id: general.id });
    await a.api.patch(`/commission-rules/${general.id}`, { is_active: false });
    expect((await recompute(booking.id)).items[0]).toMatchObject({ rule_id: umrah.id });
    expect(await auditActions(a, first.id)).toEqual([
      'commission_entry.created', 'commission_entry.recomputed', 'commission_entry.recomputed', 'commission_entry.recomputed', 'commission_entry.recomputed',
    ]);
  });
});
