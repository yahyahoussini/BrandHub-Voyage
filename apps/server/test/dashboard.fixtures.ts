// Records the dashboard tests read, written straight to the database (see helpers.ts): the dashboard is tested
// without calling any other module's endpoints.
import { type TestAgency, uniq } from './helpers';

/** Price of one adult in a four-bed room of the test departure's first tier, in centimes (17 700,00 DH). */
export const ADULT_MINOR = 1_770_000;

/** A day on the agency's own calendar (test agencies keep the default time zone, Africa/Casablanca). */
export function agencyDay(offsetDays = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
}

export function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3600_000).toISOString();
}

export async function addBranch(a: TestAgency, name: string): Promise<any> {
  return a.tenant((db) => db.insert('branch', { code: uniq('B').toUpperCase(), name }));
}

export async function addSchedule(a: TestAgency, bookingId: string, seq: number, dueOn: string, amountMinor: number): Promise<any> {
  return a.tenant((db) => db.insert('payment_schedule', { booking_id: bookingId, seq, label: seq === 1 ? 'Acompte' : 'Solde', due_on: dueOn, amount_minor: amountMinor }));
}

export async function openCashSession(a: TestAgency, userId: string, floatMinor: number, cashDeskId = a.cashDeskId): Promise<any> {
  return a.tenant((db) => db.insert('cash_session', { cash_desk_id: cashDeskId, opened_by: userId, opening_float_minor: floatMinor }));
}

export interface PaymentInput {
  booking_id: string;
  amount_minor: number;
  method?: string;
  schedule_id?: string | null;
  /** How much of the receipt goes on the booking; the whole amount when left out. */
  allocated_minor?: number;
  [column: string]: unknown;
}

/** A receipt with one allocation. Cash also writes the drawer movement (amount + stamp duty), as the money module does. */
export async function addPayment(a: TestAgency, input: PaymentInput): Promise<any> {
  const { booking_id, schedule_id, allocated_minor, ...columns } = input;
  return a.tenant(async (db) => {
    const payment = await db.insert('payment', {
      branch_id: a.branchId,
      receipt_no: uniq('RC-').toUpperCase(),
      payer_name: 'Rachid Benali',
      method: 'transfer',
      received_by: a.ownerId,
      ...columns,
    });
    await db.insert('payment_allocation', { payment_id: payment.id, booking_id, schedule_id: schedule_id ?? null, amount_minor: allocated_minor ?? payment.amount_minor });
    if (payment.method === 'cash') {
      await db.insert('cash_movement', { cash_session_id: payment.cash_session_id, kind: 'payment_in', amount_minor: payment.amount_minor + payment.stamp_duty_minor, payment_id: payment.id, user_id: a.ownerId });
    }
    return payment;
  });
}

export async function addIncident(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) => db.insert('incident', { ref: uniq('INC-').toUpperCase(), category: 'hotel', severity: 'medium', title: 'Chambre non conforme', ...over }));
}

export async function addPassport(a: TestAgency, personId: string, expiresOn: string): Promise<any> {
  return a.tenant((db) => db.insert('person_document', { person_id: personId, kind: 'passport', number: uniq('P').toUpperCase(), issuing_country: 'MAR', expires_on: expiresOn, is_primary: true }));
}

export async function auditCount(a: TestAgency): Promise<number> {
  return (await a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM audit_log'))) ?? 0;
}
