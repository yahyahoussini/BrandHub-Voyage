// Invoices and credit notes: numbered, frozen once issued. /invoices
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, VatRegime } from '@voyage/shared';
import { api } from '../../../core/api';
import { MONEY, moneyChanged } from './common';

export type InvoiceKind = 'invoice' | 'credit_note';

/** A row of `invoice` without its snapshot. */
export interface InvoiceRow {
  id: string;
  kind: InvoiceKind;
  number: string;
  booking_id: string | null;
  person_id: string | null;
  organisation_id: string | null;
  related_invoice_id: string | null;
  issued_on: string;
  currency: string;
  total_ht_minor: number;
  vat_minor: number;
  total_ttc_minor: number;
  vat_regime: VatRegime;
  status: 'draft' | 'issued' | 'void';
  issued_by: string | null;
  created_at: string;
}

export interface InvoiceListItem extends InvoiceRow {
  booking_ref: string | null;
  customer_name: string | null;
  issued_by_name: string | null;
  /** The number of the invoice a credit note answers. */
  related_number: string | null;
  /** On an invoice: what its credit notes already took back. */
  credited_minor: number;
}

export interface InvoiceTotal {
  kind: InvoiceKind;
  currency: string;
  count: number;
  total_ht_minor: number;
  vat_minor: number;
  total_ttc_minor: number;
}

export interface InvoiceFilters {
  q: string;
  kind: InvoiceKind | '';
  vat_regime: VatRegime | '';
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useInvoices(filters: InvoiceFilters, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'invoices', 'list', filters],
    queryFn: ({ signal }) => api.get<{ items: InvoiceListItem[]; total: number; totals: InvoiceTotal[] }>('/invoices', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The agency as the document named it the day it was issued. */
export interface SnapshotAgency {
  legal_name: string | null;
  trade_name: string;
  licence_type: string | null;
  licence_no: string | null;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  patente: string | null;
  cnss: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
}

export type SnapshotCustomer =
  | { type: 'organisation'; name: string; ice: string | null; rc: string | null; if_no: string | null; address: string | null; city: string | null; contact_name: string | null }
  | { type: 'person'; name: string; civility: string | null; address: string | null; city: string | null };

export interface SnapshotLine {
  label: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  /** Only under the standard regime. */
  vat_rate_bp?: number;
}

export interface InvoiceSnapshot {
  agency: SnapshotAgency | null;
  customer: SnapshotCustomer | null;
  booking: {
    id: string;
    ref: string;
    kind: BookingKind;
    status: BookingStatus;
    destination_label: string | null;
    travel_start: string | null;
    travel_end: string | null;
    departure_code: string | null;
    departure_title: string | null;
    departure_title_ar?: string | null;
    traveller_count: number;
  } | null;
  lines: SnapshotLine[];
  vat: { regime: VatRegime; mention: string | null; shown: boolean; breakdown: { rate_bp: number; ht_minor: number; vat_minor: number; ttc_minor: number }[] };
  totals: { total_ttc_minor: number; total_ht_minor?: number; vat_minor?: number };
  notes?: string | null;
  footer: string | null;
  issued_by_name: string | null;
  /** Credit notes only. */
  reason?: string;
  related_invoice?: { id: string; number: string; issued_on: string; total_ttc_minor: number };
}

export interface InvoiceDetail extends InvoiceRow {
  snapshot: InvoiceSnapshot;
  booking_ref: string | null;
  issued_by_name: string | null;
  /** On an invoice. */
  credit_notes?: { id: string; number: string; issued_on: string; total_ht_minor: number; vat_minor: number; total_ttc_minor: number; status: string; reason: string | null }[];
  credited_minor?: number;
  remaining_minor?: number;
  /** On a credit note. */
  related_invoice?: { id: string; number: string; issued_on: string; total_ttc_minor: number; status: string };
}

export function useInvoice(id: string | null | undefined) {
  return useQuery({
    queryKey: [MONEY, 'invoices', 'one', id],
    queryFn: ({ signal }) => api.get<InvoiceDetail>(`/invoices/${id}`, { signal }),
    enabled: typeof id === 'string' && id !== '',
  });
}

export interface InvoiceLineInput {
  label: string;
  quantity?: number;
  unit_price_minor: number;
  vat_rate_bp?: number;
}

export interface InvoiceInput {
  booking_id: string;
  lines?: InvoiceLineInput[];
  vat_regime?: VatRegime;
  notes?: string;
}

export interface InvoiceWarning {
  code: 'agency_ice_missing' | 'customer_ice_missing';
  message: string;
}

export function useIssueInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: InvoiceInput; idempotencyKey: string }) => api.post<InvoiceDetail & { warnings: InvoiceWarning[] }>('/invoices', input, { idempotencyKey }),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useIssueCreditNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason, amount_minor }: { id: string; reason: string; amount_minor?: number }) => api.post<InvoiceDetail>(`/invoices/${id}/credit-note`, { reason, amount_minor }),
    onSuccess: () => moneyChanged(queryClient),
  });
}
