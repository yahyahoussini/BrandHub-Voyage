// Fixtures shared by the finance and commissions tests. Everything other modules own (suppliers, cash sessions,
// bank accounts, customer receipts, free booking files) is written straight to the database, never through their endpoints.
import { nextRef } from '../src/domain/sequence';
import { recomputeBookingTotal } from '../src/domain/booking-total';
import { type ApiResponse, makePerson, type TestAgency, uniq } from './helpers';

/** A day on the agency's own calendar (test agencies keep the default time zone, Africa/Casablanca). */
export function agencyDay(offsetDays = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
}

/** [status, error code] of an answer, to assert a refusal in one line. */
export function refusal(res: ApiResponse): [number, string | undefined] {
  return [res.status, res.body?.error?.code];
}

export async function makeSupplier(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) => db.insert('supplier', { kind: 'hotel', name: `Fournisseur ${uniq()}`, default_currency: 'MAD', ...over }));
}

export async function makeBankAccount(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) => db.insert('bank_account', { bank_name: 'Banque Test', label: `Compte ${uniq()}`, currency: 'MAD', ...over }));
}

/** An open cash session on the agency's desk, as the money module would have opened it for this user. */
export async function openSession(a: TestAgency, userId: string = a.ownerId, floatMinor = 0, cashDeskId: string = a.cashDeskId): Promise<any> {
  return a.tenant((db) => db.insert('cash_session', { cash_desk_id: cashDeskId, opened_by: userId, opening_float_minor: floatMinor }));
}

export async function closeSession(a: TestAgency, sessionId: string): Promise<void> {
  await a.tenant((db) => db.exec(`UPDATE cash_session SET status = 'closed', closed_by = $2, closed_at = now() WHERE id = $1`, [sessionId, a.ownerId]));
}

export async function movementsOf(a: TestAgency, sessionId: string): Promise<{ kind: string; amount_minor: number; note: string | null; expense_id: string | null }[]> {
  return a.tenant((db) => db.query('SELECT kind, amount_minor, note, expense_id FROM cash_movement WHERE cash_session_id = $1 ORDER BY at, id', [sessionId]));
}

export async function auditActions(a: TestAgency, entityId: string): Promise<string[]> {
  const rows = await a.tenant((db) => db.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [entityId]));
  return rows.map((r) => r.action as string);
}

/** A customer receipt allocated to one booking, as the money module records it (a transfer by default). */
export async function payBooking(a: TestAgency, bookingId: string, amountMinor: number, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant(async (db) => {
    const payment = await db.insert('payment', {
      branch_id: a.branchId,
      receipt_no: await nextRef(db, 'receipt', 'R'),
      payer_name: 'Client Test',
      method: 'transfer',
      amount_minor: amountMinor,
      received_by: a.ownerId,
      ...over,
    });
    await db.insert('payment_allocation', { payment_id: payment.id, booking_id: bookingId, amount_minor: amountMinor });
    return payment;
  });
}

export interface FreeLine {
  kind?: string;
  label?: string;
  total_minor: number;
  cost_minor?: number;
  cost_currency?: string;
  fx_rate?: number;
  supplier_id?: string | null;
  status?: string;
}

/** A booking file without a departure (single service by default), confirmed, made of free lines with a sale price and a cost. */
export async function makeFreeBooking(a: TestAgency, lines: FreeLine[], over: Record<string, unknown> = {}): Promise<any> {
  const customer = await makePerson(a);
  return a.tenant(async (db) => {
    const booking = await db.insert('booking', {
      branch_id: a.branchId,
      ref: await nextRef(db, 'booking', 'BV'),
      kind: 'single_service',
      status: 'confirmed',
      customer_person_id: customer.id,
      sales_user_id: a.ownerId,
      confirmed_at: new Date().toISOString(),
      created_by: a.ownerId,
      ...over,
    });
    await db.insert('booking_traveller', { booking_id: booking.id, person_id: customer.id, pax_type: 'adult', occupancy: 1, is_lead: true });
    for (const [i, line] of lines.entries()) {
      const rate = line.fx_rate ?? 1;
      const cost = line.cost_minor ?? 0;
      await db.insert('booking_line', {
        booking_id: booking.id,
        kind: line.kind ?? 'flight',
        label: line.label ?? 'Billet Casablanca – Djeddah',
        quantity: 1,
        unit_price_minor: line.total_minor,
        total_minor: line.total_minor,
        cost_minor: cost,
        cost_currency: line.cost_currency ?? 'MAD',
        fx_rate: rate,
        cost_mad_minor: Math.round(cost * rate),
        supplier_id: line.supplier_id ?? null,
        status: line.status ?? 'confirmed',
        sort_order: i,
      });
    }
    await recomputeBookingTotal(db, booking.id);
    return db.get('booking', booking.id);
  });
}

/** What the bookings module does when a file is cancelled: status, fee, lines and travellers cancelled, total = the fee. */
export async function cancelBooking(a: TestAgency, bookingId: string, feeMinor = 0): Promise<void> {
  await a.tenant(async (db) => {
    await db.exec(`UPDATE booking SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Annulation client', cancellation_fee_minor = $3 WHERE id = $1`, [bookingId, a.ownerId, feeMinor]);
    await db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE booking_id = $1`, [bookingId]);
    await db.exec(`UPDATE booking_traveller SET status = 'cancelled', cancelled_at = now() WHERE booking_id = $1`, [bookingId]);
    if (feeMinor > 0) {
      await db.insert('booking_line', { booking_id: bookingId, kind: 'penalty', label: "Frais d'annulation", quantity: 1, unit_price_minor: feeMinor, total_minor: feeMinor, status: 'confirmed' });
    }
    await recomputeBookingTotal(db, bookingId);
  });
}
