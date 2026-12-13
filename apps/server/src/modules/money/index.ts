// Module "money": what customers owe and when (payment plans), what they paid and how (receipts), where the cash
// and the cheques are (cash desk, cheque follow-up, bank deposits), what goes back to them (refunds), what the agency
// spends outside supplier invoices (expenses) and the invoices and credit notes it issues to customers.
// Endpoints and rule codes are listed in README.md.
import type { FastifyInstance } from 'fastify';
import type { WorkCtx } from '../../core/http';
import { type BookingEvent, onBookingEvent } from '../../domain/hooks';
import { registerBankAccounts } from './bank';
import { registerCash } from './cash';
import { registerDeposits } from './deposits';
import { registerExpenses } from './expenses';
import { registerInstruments } from './instruments';
import { registerInvoices } from './invoices';
import { registerPayments } from './payments';
import { registerRefunds } from './refunds';
import { registerSchedule, syncPlan } from './schedule';

/**
 * The money module's reaction to what happens to a booking: its plan follows its total.
 * A payment is placed on the plan by the action that records it, so `payment_changed` needs nothing here.
 * The same work is reachable on demand through POST /bookings/:id/schedule/sync.
 */
export async function onBookingChanged(ctx: WorkCtx, bookingId: string, event: BookingEvent): Promise<void> {
  if (event === 'payment_changed') return;
  await syncPlan(ctx, bookingId);
}

export default async function moneyModule(app: FastifyInstance): Promise<void> {
  onBookingEvent('money', onBookingChanged);
  registerSchedule(app);
  registerPayments(app);
  registerCash(app);
  registerBankAccounts(app);
  registerInstruments(app);
  registerDeposits(app);
  registerRefunds(app);
  registerExpenses(app);
  registerInvoices(app);
}
