// The default payment plan of a booking: a deposit now, the balance some days before travel.
import type { Db } from '../core/db';

export interface ScheduleLine {
  seq: number;
  label: string;
  due_on: string;
  amount_minor: number;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function buildDefaultSchedule(input: {
  totalMinor: number;
  depositPercent: number;
  balanceDueDaysBefore: number;
  travelStart: string | null;
  today?: Date;
}): ScheduleLine[] {
  const today = input.today ?? new Date();
  const todayIso = isoDate(today);
  if (input.totalMinor <= 0) return [];
  let balanceDue = todayIso;
  if (input.travelStart) {
    const d = new Date(`${input.travelStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - input.balanceDueDaysBefore);
    balanceDue = isoDate(d) < todayIso ? todayIso : isoDate(d);
  }
  const deposit = Math.round((input.totalMinor * input.depositPercent) / 100);
  // Travel is too close for two instalments, or there is no deposit rule: everything is due at once.
  if (deposit <= 0 || deposit >= input.totalMinor || balanceDue === todayIso) {
    return [{ seq: 1, label: 'Total', due_on: todayIso, amount_minor: input.totalMinor }];
  }
  return [
    { seq: 1, label: 'Acompte', due_on: todayIso, amount_minor: deposit },
    { seq: 2, label: 'Solde', due_on: balanceDue, amount_minor: input.totalMinor - deposit },
  ];
}

/** Replaces the plan of a booking. Instalments that already carry payments are kept by the caller's choice: here all are rewritten. */
export async function replaceSchedule(db: Db, bookingId: string, lines: ScheduleLine[]): Promise<void> {
  await db.exec('DELETE FROM payment_schedule WHERE booking_id = $1', [bookingId]);
  for (const line of lines) {
    await db.insert('payment_schedule', { booking_id: bookingId, seq: line.seq, label: line.label, due_on: line.due_on, amount_minor: line.amount_minor });
  }
}
