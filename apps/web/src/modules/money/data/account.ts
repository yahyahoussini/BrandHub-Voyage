// The account of a booking as the cashier sees it, and its payment plan.
// GET /bookings/:id/account · GET/PUT /bookings/:id/schedule · POST /bookings/:id/schedule/reset|sync
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, InstrumentStatus, OutMethod, PaymentMethod, RefundStatus, VatRegime } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { MONEY, moneyChanged } from './common';

export type ScheduleStatus = 'due' | 'partial' | 'paid' | 'overdue' | 'cancelled';

/** One instalment with what was paid against it (v_schedule_status + the row's notes). */
export interface ScheduleItem {
  id: string;
  schedule_id: string;
  booking_id: string;
  seq: number;
  label: string;
  due_on: string;
  amount_minor: number;
  is_cancelled: boolean;
  paid_minor: number;
  remaining_minor: number;
  status: ScheduleStatus;
  notes: string | null;
}

export interface PlanView {
  booking_id: string;
  booking_ref: string;
  booking_status: BookingStatus;
  currency: string;
  travel_start: string | null;
  booking_total_minor: number;
  plan_total_minor: number;
  in_sync: boolean;
  items: ScheduleItem[];
  /** Only in the answer of POST …/schedule/sync. */
  changed?: boolean;
}

export interface AccountReceipt {
  id: string;
  receipt_no: string;
  received_at: string;
  method: PaymentMethod;
  status: 'valid' | 'void';
  instrument_status: InstrumentStatus | null;
  instrument_no: string | null;
  instrument_bank: string | null;
  instrument_due_on: string | null;
  payer_name: string;
  amount_minor: number;
  stamp_duty_minor: number;
  currency: string;
  void_reason: string | null;
  received_by_name: string | null;
  /** The part of the receipt that pays this booking. */
  allocated_minor: number;
  counts_as_paid: boolean;
}

export interface AccountRefund {
  id: string;
  refund_no: string;
  amount_minor: number;
  currency: string;
  method: OutMethod | null;
  reason: string;
  status: RefundStatus;
  requested_at: string;
  requested_by_name: string | null;
}

export interface AccountInvoice {
  id: string;
  kind: 'invoice' | 'credit_note';
  number: string;
  related_invoice_id: string | null;
  issued_on: string;
  currency: string;
  total_ht_minor: number;
  vat_minor: number;
  total_ttc_minor: number;
  vat_regime: VatRegime;
  status: string;
}

export interface BookingAccount {
  booking: {
    id: string;
    ref: string;
    kind: BookingKind;
    status: BookingStatus;
    currency: string;
    total_minor: number;
    discount_minor: number;
    cancellation_fee_minor: number;
    travel_start: string | null;
    travel_end: string | null;
    destination_label: string | null;
    customer_person_id: string | null;
    organisation_id: string | null;
  };
  customer: { id: string; civility: string | null; first_name: string; last_name: string; phone: string | null; cin: string | null } | null;
  organisation: { id: string; name: string; ice: string | null } | null;
  total_minor: number;
  paid_minor: number;
  pending_instrument_minor: number;
  refunded_minor: number;
  /** Below zero: the agency owes the customer. */
  balance_minor: number;
  refundable_minor: number;
  schedule: ScheduleItem[];
  plan_total_minor: number;
  plan_in_sync: boolean;
  receipts: AccountReceipt[];
  refunds: AccountRefund[];
  invoices: AccountInvoice[];
}

/** What the booking may still receive: the server's own limit (its total, or only the fee once cancelled). */
export function payableMinor(account: BookingAccount): number {
  const owed = account.booking.status === 'cancelled' ? account.booking.cancellation_fee_minor : account.booking.total_minor;
  return Math.max(owed - account.paid_minor + account.refunded_minor, 0);
}

/** The customer's name as the file shows it: the person who booked, else the organisation. */
export function accountCustomerName(account: BookingAccount): string {
  if (account.customer) return `${account.customer.first_name} ${account.customer.last_name}`.trim();
  return account.organisation?.name ?? '';
}

export function useBookingAccount(bookingId: string | undefined) {
  return useQuery({
    queryKey: [MONEY, 'account', bookingId],
    queryFn: ({ signal }) => api.get<BookingAccount>(`/bookings/${bookingId}/account`, { signal }),
    enabled: bookingId !== undefined && bookingId !== '',
  });
}

export interface PlanLineInput {
  /** Given to keep an existing instalment. */
  id?: string;
  label: string;
  due_on: string;
  amount_minor: number;
  notes?: string | null;
}

export function useSavePlan(bookingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { lines: PlanLineInput[]; allow_after_departure: boolean }) => api.put<PlanView>(`/bookings/${bookingId}/schedule`, input),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useResetPlan(bookingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PlanView>(`/bookings/${bookingId}/schedule/reset`),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useSyncPlan(bookingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PlanView>(`/bookings/${bookingId}/schedule/sync`),
    onSuccess: () => moneyChanged(queryClient),
  });
}

/** A line of GET /bookings (the bookings module), with the fields the file search shows. */
export interface BookingHit {
  id: string;
  ref: string;
  status: BookingStatus;
  kind: BookingKind;
  currency: string;
  total_minor: number;
  travel_start: string | null;
  destination_label: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  paid_minor: number;
  balance_minor: number;
}

export interface BookingSearch {
  q: string;
  with_balance: boolean;
  limit: number;
}

export function searchBookings(search: BookingSearch, signal?: AbortSignal): Promise<ListResult<BookingHit>> {
  return api.get<ListResult<BookingHit>>('/bookings', { query: { q: search.q, with_balance: search.with_balance ? 'true' : undefined, limit: search.limit }, signal });
}

export function useBookingSearch(search: BookingSearch, enabled: boolean) {
  return useQuery({
    queryKey: [MONEY, 'booking-search', search],
    queryFn: ({ signal }) => searchBookings(search, signal),
    enabled,
  });
}
