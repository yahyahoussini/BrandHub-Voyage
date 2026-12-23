// What the agency earns: the profit report, the P&L of a departure, the margin of a file sold line by line.
// /reports/profit · /departures/:id/pnl · /bookings/:id/margin (apps/server/src/modules/finance/profit.ts)
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, DepartureKind, DepartureStatus } from '@voyage/shared';
import { api } from '../../../core/api';
import { FINANCE } from './common';
import type { CostTotals } from './costs';

export type ProfitGroup = 'departure' | 'kind' | 'month';
export const PROFIT_GROUPS: readonly ProfitGroup[] = ['departure', 'kind', 'month'];

export interface ProfitLine {
  bookings: number;
  pax: number;
  revenue_mad_minor: number;
  costs_mad_minor: number;
  expenses_mad_minor: number;
  commissions_payable_mad_minor: number;
  commissions_receivable_mad_minor: number;
  gross_margin_mad_minor: number;
  margin_mad_minor: number;
  margin_bp: number | null;
}

export interface ProfitItem extends ProfitLine {
  /** The departure's id, 'free_files', a booking kind or 'YYYY-MM', following the group. */
  key: string;
  label: string | null;
  departure_id: string | null;
  kind: BookingKind | null;
  departs_on: string | null;
}

export interface ProfitReport {
  from: string;
  to: string;
  group: ProfitGroup;
  as_of: string;
  items: ProfitItem[];
  totals: ProfitLine & { vat_margin_rate_bp: number; vat_margin_estimate_mad_minor: number };
}

export function useProfitReport(query: { from: string; to: string; group: ProfitGroup }, enabled: boolean) {
  return useQuery({
    queryKey: [FINANCE, 'profit', query],
    queryFn: ({ signal }) => api.get<ProfitReport>('/reports/profit', { query: { ...query }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export interface Commissions {
  payable_minor: number;
  receivable_minor: number;
  payable_mad_minor: number;
  receivable_mad_minor: number;
}

export interface DeparturePnl {
  departure: {
    id: string;
    code: string;
    title: string;
    title_ar?: string | null;
    kind: DepartureKind;
    status: DepartureStatus;
    departs_on: string;
    returns_on: string | null;
    currency: string;
    capacity: number | null;
    min_pax: number | null;
  };
  as_of: string;
  pax_confirmed: number;
  beds_confirmed: number;
  bookings_confirmed: number;
  bookings_cancelled_with_fee: number;
  fill_rate_bp: number | null;
  revenue: {
    currency: string;
    fx_rate: number;
    sales_minor: number;
    cancellation_fees_minor: number;
    total_minor: number;
    sales_mad_minor: number;
    cancellation_fees_mad_minor: number;
    total_mad_minor: number;
  };
  costs: CostTotals;
  expenses_mad_minor: number;
  commissions: Commissions;
  gross_margin_mad_minor: number;
  margin_mad_minor: number;
  margin_bp: number | null;
  margin_per_pax_mad_minor: number | null;
  break_even: {
    pax: number | null;
    fixed_costs_mad_minor: number;
    cancellation_fees_mad_minor: number;
    average_price_mad_minor: number;
    variable_cost_per_pax_mad_minor: number;
    commission_per_pax_mad_minor: number;
    contribution_per_pax_mad_minor: number;
  };
  vat_margin_rate_bp: number;
  vat_margin_estimate_mad_minor: number;
}

export function useDeparturePnl(id: string) {
  return useQuery({
    queryKey: [FINANCE, 'pnl', id],
    queryFn: ({ signal }) => api.get<DeparturePnl>(`/departures/${id}/pnl`, { signal }),
    enabled: id !== '',
  });
}

export interface MarginLine {
  id: string;
  kind: string;
  label: string;
  status: string;
  quantity: number;
  total_minor: number;
  cost_minor: number | null;
  cost_currency: string | null;
  fx_rate: number | null;
  cost_mad_minor: number;
  supplier_id: string | null;
  supplier_name: string | null;
  sale_mad_minor: number;
  margin_mad_minor: number;
}

export interface BookingMargin {
  booking: {
    id: string;
    ref: string;
    kind: BookingKind;
    status: BookingStatus;
    currency: string;
    travel_start: string | null;
    total_minor: number;
    discount_minor: number;
    cancellation_fee_minor: number;
  };
  fx_rate: number;
  lines: MarginLine[];
  sale_minor: number;
  penalties_minor: number;
  discount_minor: number;
  revenue_mad_minor: number;
  cost_mad_minor: number;
  commissions: Commissions;
  gross_margin_mad_minor: number;
  margin_mad_minor: number;
  margin_bp: number | null;
  vat_margin_rate_bp: number;
  vat_margin_estimate_mad_minor: number;
}

export function useBookingMargin(id: string) {
  return useQuery({
    queryKey: [FINANCE, 'margin', id],
    queryFn: ({ signal }) => api.get<BookingMargin>(`/bookings/${id}/margin`, { signal }),
    enabled: id !== '',
  });
}
