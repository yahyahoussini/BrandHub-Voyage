// The supplier side of money: what is owed by age, supplier invoices, supplier payments.
// /payables · /supplier-invoices · /supplier-payments (apps/server/src/modules/finance/suppliers.ts)
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OutMethod } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { FINANCE, financeChanged } from './common';

// ── Payables ──

export interface PayableItem {
  supplier_id: string;
  supplier_name: string;
  invoices: number;
  oldest_due_on: string;
  total_mad_minor: number;
  not_due_mad_minor: number;
  late_0_30_mad_minor: number;
  late_31_60_mad_minor: number;
  late_over_60_mad_minor: number;
  by_currency: { currency: string; remaining_minor: number }[];
  advances_mad_minor: number;
}

export interface Payables {
  as_of: string;
  items: PayableItem[];
  totals: {
    invoices: number;
    total_mad_minor: number;
    not_due_mad_minor: number;
    late_0_30_mad_minor: number;
    late_31_60_mad_minor: number;
    late_over_60_mad_minor: number;
    advances_mad_minor: number;
  };
}

export function usePayables(supplierId: string) {
  return useQuery({
    queryKey: [FINANCE, 'payables', supplierId],
    queryFn: ({ signal }) => api.get<Payables>('/payables', { query: { supplier_id: supplierId }, signal }),
    placeholderData: keepPreviousData,
  });
}

// ── Invoices ──

export type InvoiceStatus = 'open' | 'partial' | 'paid' | 'void';
export const INVOICE_STATUSES: readonly InvoiceStatus[] = ['open', 'partial', 'paid', 'void'];
/** The list's status filter: 'unpaid' = open + partial, '' = every status. */
export type InvoiceStatusFilter = InvoiceStatus | 'unpaid' | '';

export interface SupplierInvoice {
  id: string;
  supplier_id: string;
  departure_id: string | null;
  booking_id: string | null;
  number: string | null;
  label: string | null;
  issued_on: string;
  due_on: string | null;
  currency: string;
  amount_minor: number;
  fx_rate: number;
  amount_mad_minor: number;
  status: InvoiceStatus;
  attachment_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  supplier_name: string;
  departure_code: string | null;
  booking_ref: string | null;
  paid_minor: number;
  remaining_minor: number;
}

export interface SupplierInvoiceDetail extends SupplierInvoice {
  payments: SupplierPayment[];
}

export interface InvoiceFilters {
  q: string;
  status: InvoiceStatusFilter;
  supplier_id: string;
  due_before: string;
  limit: number;
  offset: number;
}

export function useSupplierInvoices(filters: InvoiceFilters, enabled = true) {
  return useQuery({
    queryKey: [FINANCE, 'invoices', filters],
    queryFn: ({ signal }) => api.get<ListResult<SupplierInvoice>>('/supplier-invoices', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The invoices of a supplier that still take a payment (open or part-paid), oldest first for the picker. */
export function useUnpaidInvoices(supplierId: string, enabled = true) {
  return useQuery({
    queryKey: [FINANCE, 'invoices', 'unpaid-of', supplierId],
    queryFn: ({ signal }) => api.get<ListResult<SupplierInvoice>>('/supplier-invoices', { query: { supplier_id: supplierId, status: 'unpaid', limit: 200 }, signal }),
    enabled: enabled && supplierId !== '',
  });
}

export function useSupplierInvoice(id: string | null) {
  return useQuery({
    queryKey: [FINANCE, 'invoice', id],
    queryFn: ({ signal }) => api.get<SupplierInvoiceDetail>(`/supplier-invoices/${id}`, { signal }),
    enabled: id !== null,
  });
}

export interface InvoiceInput {
  supplier_id: string;
  amount_minor: number;
  currency?: string;
  fx_rate?: number;
  issued_on?: string;
  due_on?: string | null;
  number?: string | null;
  label?: string | null;
  departure_id?: string | null;
  notes?: string | null;
}

export function useSaveInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: Partial<InvoiceInput> }) =>
      id === undefined ? api.post<SupplierInvoice>('/supplier-invoices', input) : api.patch<SupplierInvoice>(`/supplier-invoices/${id}`, input),
    onSuccess: () => financeChanged(queryClient),
  });
}

export function useVoidInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<SupplierInvoice>(`/supplier-invoices/${id}/void`, { reason }),
    onSuccess: () => financeChanged(queryClient),
  });
}

// ── Payments ──

export interface SupplierPayment {
  id: string;
  supplier_id: string;
  supplier_invoice_id: string | null;
  departure_id: string | null;
  paid_on: string;
  method: OutMethod;
  amount_minor: number;
  currency: string;
  fx_rate: number;
  amount_mad_minor: number;
  bank_account_id: string | null;
  cash_session_id: string | null;
  reference: string | null;
  exchange_file_ref: string | null;
  user_id: string | null;
  notes: string | null;
  created_at: string;
  reversed_at: string | null;
  reversed_by: string | null;
  reverse_reason: string | null;
  supplier_name: string;
  invoice_number: string | null;
  invoice_label: string | null;
  departure_code: string | null;
  bank_account_label: string | null;
  user_name: string | null;
}

export interface SupplierPaymentDetail extends SupplierPayment {
  invoice_status: InvoiceStatus | null;
  invoice_remaining_minor: number | null;
}

/** The list's state filter: live payments, reversed ones, or both. */
export type PaymentState = 'live' | 'reversed' | 'all';

export interface PaymentFilters {
  q: string;
  supplier_id: string;
  method: OutMethod | '';
  state: PaymentState;
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useSupplierPayments(filters: PaymentFilters, enabled = true) {
  const { state, ...rest } = filters;
  return useQuery({
    queryKey: [FINANCE, 'payments', filters],
    queryFn: ({ signal }) =>
      api.get<ListResult<SupplierPayment>>('/supplier-payments', { query: { ...rest, reversed: state === 'all' ? undefined : String(state === 'reversed') }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSupplierPayment(id: string | null) {
  return useQuery({
    queryKey: [FINANCE, 'payment', id],
    queryFn: ({ signal }) => api.get<SupplierPaymentDetail>(`/supplier-payments/${id}`, { signal }),
    enabled: id !== null,
  });
}

export interface PaymentInput {
  supplier_id: string;
  amount_minor: number;
  method: OutMethod;
  supplier_invoice_id?: string;
  currency?: string;
  fx_rate?: number;
  paid_on?: string;
  bank_account_id?: string;
  reference?: string;
  exchange_file_ref?: string;
  notes?: string;
}

/** A payment must never be recorded twice: the key is created once per form. */
export function useCreatePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: PaymentInput; idempotencyKey: string }) => api.post<SupplierPaymentDetail>('/supplier-payments', input, { idempotencyKey }),
    onSuccess: () => financeChanged(queryClient),
  });
}

export function useReversePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<SupplierPaymentDetail>(`/supplier-payments/${id}/reverse`, { reason }),
    onSuccess: () => financeChanged(queryClient),
  });
}

export function useAllocatePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, invoiceId }: { id: string; invoiceId: string }) => api.post<SupplierPaymentDetail>(`/supplier-payments/${id}/allocate`, { supplier_invoice_id: invoiceId }),
    onSuccess: () => financeChanged(queryClient),
  });
}
