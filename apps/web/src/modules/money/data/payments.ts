// Receipts. POST /payments · GET /payments · GET /payments/summary · GET /payments/:id · POST /payments/:id/void
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingStatus, InstrumentStatus, PaymentMethod } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { type BookingBalance, type HistoryLine, MONEY, moneyChanged } from './common';

/** The methods a receipt can be typed with ('online' is kept for a payment gateway and never typed). */
export const RECEIPT_METHODS = ['cash', 'cheque', 'lcn', 'transfer', 'card', 'bank_deposit'] as const;
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number];

export const isPaper = (method: PaymentMethod): boolean => method === 'cheque' || method === 'lcn';
export const isBankMethod = (method: PaymentMethod): boolean => method === 'transfer' || method === 'card' || method === 'bank_deposit';

/** A row of `payment`, as stored. */
export interface PaymentRow {
  id: string;
  branch_id: string | null;
  receipt_no: string;
  payer_person_id: string | null;
  payer_name: string;
  method: PaymentMethod;
  amount_minor: number;
  currency: string;
  stamp_duty_minor: number;
  received_at: string;
  received_by: string | null;
  cash_session_id: string | null;
  bank_account_id: string | null;
  instrument_no: string | null;
  instrument_bank: string | null;
  instrument_holder: string | null;
  instrument_due_on: string | null;
  instrument_status: InstrumentStatus | null;
  reference: string | null;
  status: 'valid' | 'void';
  void_reason: string | null;
  voided_by: string | null;
  voided_at: string | null;
  notes: string | null;
  created_at: string;
  /** Taken without the connection: the number of the provisional receipt printed on the device, and when. */
  offline_receipt_no?: string | null;
  offline_at?: string | null;
}

export interface PaymentAllocation {
  id: string;
  payment_id: string;
  booking_id: string;
  booking_ref: string;
  booking_status: BookingStatus;
  destination_label: string | null;
  travel_start: string | null;
  schedule_id: string | null;
  schedule_label: string | null;
  schedule_due_on: string | null;
  amount_minor: number;
}

export interface PaymentWarning {
  code: 'cash_threshold' | 'due_date_past';
  message: string;
  booking_id: string;
  booking_ref: string;
  cash_total_minor?: number;
  threshold_minor?: number;
  instrument_due_on?: string;
  travel_start?: string;
}

/** The answer of POST /payments. */
export interface CreatedPayment extends PaymentRow {
  total_collected_minor: number;
  allocations: PaymentAllocation[];
  balances: BookingBalance[];
  warnings: PaymentWarning[];
}

export interface AllocationInput {
  booking_id: string;
  schedule_id?: string;
  amount_minor: number;
}

export interface PaymentInput {
  payer_person_id?: string;
  payer_name?: string;
  method: ReceiptMethod;
  amount_minor: number;
  allocations: AllocationInput[];
  cash_session_id?: string;
  bank_account_id?: string;
  instrument_no?: string;
  instrument_bank?: string;
  instrument_holder?: string;
  instrument_due_on?: string;
  reference?: string;
  notes?: string;
}

/** The key is made once per form: a second click, or a retry after a lost answer, replays the stored receipt. */
export function useTakePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: PaymentInput; idempotencyKey: string }) => api.post<CreatedPayment>('/payments', input, { idempotencyKey }),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export interface PaymentListItem extends PaymentRow {
  total_collected_minor: number;
  received_by_name: string | null;
  bookings: { booking_id: string; booking_ref: string; amount_minor: number }[];
}

export interface PaymentFilters {
  q: string;
  method: PaymentMethod | '';
  status: 'valid' | 'void' | '';
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function usePayments(filters: PaymentFilters, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'payments', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<PaymentListItem>>('/payments', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export type SummaryGroup = 'day' | 'method' | 'user' | 'branch';

export interface SummaryLine {
  currency: string;
  count: number;
  amount_minor: number;
  stamp_duty_minor: number;
  collected_minor: number;
}

export interface PaymentSummary {
  from: string;
  to: string;
  group: SummaryGroup;
  items: (SummaryLine & { key: string | null; label: string | null })[];
  totals: SummaryLine[];
}

export function usePaymentSummary(from: string, to: string, group: SummaryGroup) {
  return useQuery({
    queryKey: [MONEY, 'payments', 'summary', from, to, group],
    queryFn: ({ signal }) => api.get<PaymentSummary>('/payments/summary', { query: { from, to, group }, signal }),
    // The endpoint needs a whole period that does not end before it starts.
    enabled: from !== '' && to !== '' && from <= to,
    placeholderData: keepPreviousData,
  });
}

/** The agency as a printed receipt names it. */
export interface ReceiptAgency {
  legal_name: string | null;
  trade_name: string;
  licence_type: string | null;
  licence_no: string | null;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  patente: string | null;
  cnss: string | null;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  logo_attachment_id: string | null;
  document_footer: string | null;
}

/** GET /payments/:id: everything a printed receipt shows. */
export interface PaymentDetail extends PaymentRow {
  total_collected_minor: number;
  received_by_name: string | null;
  voided_by_name: string | null;
  branch_name: string | null;
  agency: ReceiptAgency;
  payer: {
    id: string;
    civility: string | null;
    first_name: string;
    last_name: string;
    first_name_ar: string | null;
    last_name_ar: string | null;
    cin: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
  } | null;
  cash_desk: { id: string; name: string } | null;
  bank_account: { id: string; bank_name: string; label: string; rib: string | null } | null;
  allocations: PaymentAllocation[];
  balances: BookingBalance[];
  bank_deposits: { id: string; deposited_on: string; reference: string | null; bank_account_id: string; bank_account_label: string }[];
  history: HistoryLine[];
}

export function usePayment(id: string | undefined) {
  return useQuery({
    queryKey: [MONEY, 'payments', 'one', id],
    queryFn: ({ signal }) => api.get<PaymentDetail>(`/payments/${id}`, { signal }),
    enabled: id !== undefined && id !== '',
  });
}

export function useVoidPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<PaymentRow & { allocations: PaymentAllocation[]; balances: BookingBalance[] }>(`/payments/${id}/void`, { reason }),
    onSuccess: () => moneyChanged(queryClient),
  });
}
