// Fixtures shared by the money tests. Bookings are written straight to the database (see helpers.ts):
// the money module is tested without calling any other module's endpoints.
import { expect } from 'vitest';
import { recomputeBookingTotal } from '../src/domain/booking-total';
import { type Client, makeBooking, makeDeparture, type TestAgency, type TestBooking, type TestDeparture, uniq } from './helpers';

/** Price of one adult in a four-bed room of the test departure's first tier, in centimes (17 700,00 DH). */
export const ADULT_MINOR = 1_770_000;

export function idem(): Record<string, string> {
  return { 'Idempotency-Key': uniq('idem-') };
}

export function isoDay(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86400_000).toISOString().slice(0, 10);
}

/** A day on the agency's own calendar (test agencies keep the default time zone, Africa/Casablanca), which is not always the server's UTC day. */
export function agencyDay(offsetDays = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
}

export interface MoneyWorld {
  a: TestAgency;
  dep: TestDeparture;
}

export async function world(a: TestAgency): Promise<MoneyWorld> {
  return { a, dep: await makeDeparture(a) };
}

/** A confirmed booking of `pax` adults with the default plan (deposit today, balance 15 days before travel). */
export async function bookingWithPlan(w: MoneyWorld, pax = 1, over: Record<string, unknown> = {}): Promise<TestBooking & { plan: any[] }> {
  const bk = await makeBooking(w.a, w.dep, Array.from({ length: pax }, () => ({})), over);
  const res = await w.a.api.post(`/bookings/${bk.booking.id}/schedule/reset`);
  expect(res.status).toBe(200);
  return { ...bk, plan: res.body.items };
}

export async function openSession(api: Client, cashDeskId: string, floatMinor = 0): Promise<any> {
  const res = await api.post('/cash-sessions/open', { cash_desk_id: cashDeskId, opening_float_minor: floatMinor });
  expect(res.status).toBe(200);
  return res.body;
}

export async function makeBankAccount(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/bank-accounts', { bank_name: 'Banque Test', label: `Compte ${uniq()}`, rib: '011 780 0000123456789012 34', ...over });
  expect(res.status).toBe(200);
  return res.body;
}

/** A receipt taken through the API. Fails the test when the server refuses it. */
export async function pay(api: Client, body: Record<string, unknown>): Promise<any> {
  const res = await api.post('/payments', body, idem());
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

export function cashBody(bookingId: string, amountMinor: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { payer_name: 'Rachid Benali', method: 'cash', amount_minor: amountMinor, allocations: [{ booking_id: bookingId, amount_minor: amountMinor }], ...over };
}

export function paperBody(method: 'cheque' | 'lcn', bookingId: string, amountMinor: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    payer_name: 'Rachid Benali',
    method,
    amount_minor: amountMinor,
    allocations: [{ booking_id: bookingId, amount_minor: amountMinor }],
    instrument_no: uniq('CH').toUpperCase(),
    instrument_bank: 'Banque Populaire',
    instrument_holder: 'Rachid Benali',
    instrument_due_on: isoDay(10),
    ...over,
  };
}

export async function balanceOf(a: TestAgency, bookingId: string): Promise<any> {
  return a.tenant((db) => db.one('SELECT * FROM v_booking_balance WHERE booking_id = $1', [bookingId]));
}

/** What the bookings module does when a file is cancelled: status, fee, and the total recomputed to the fee. */
export async function cancelBooking(a: TestAgency, bookingId: string, feeMinor: number): Promise<void> {
  await a.tenant(async (db) => {
    await db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Annulation client', cancellation_fee_minor = $3 WHERE id = $1`, [bookingId, a.ownerId, feeMinor]);
    await recomputeBookingTotal(db, bookingId);
  });
}

export async function auditActions(a: TestAgency, entityId: string): Promise<string[]> {
  const rows = await a.tenant((db) => db.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [entityId]));
  return rows.map((r) => r.action as string);
}

export async function openWorkItems(a: TestAgency, kind: string, entityId: string): Promise<any[]> {
  return a.tenant((db) => db.query(`SELECT * FROM work_item WHERE kind = $1 AND entity_id = $2 AND status = 'open'`, [kind, entityId]));
}

export async function movementsOf(a: TestAgency, sessionId: string): Promise<{ kind: string; amount_minor: number }[]> {
  return a.tenant((db) => db.query('SELECT kind, amount_minor FROM cash_movement WHERE cash_session_id = $1 ORDER BY at, id', [sessionId]));
}
