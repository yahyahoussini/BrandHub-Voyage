// Refunds to customers: asked, approved by someone else, then paid. /refunds
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingStatus, OutMethod, RefundStatus } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { type BookingBalance, type HistoryLine, MONEY, moneyChanged } from './common';

export interface Refund {
  id: string;
  booking_id: string;
  refund_no: string;
  amount_minor: number;
  currency: string;
  /** Before payment: the way the customer would like. Once paid: the way it was paid. */
  method: OutMethod | null;
  reason: string;
  status: RefundStatus;
  requested_by: string | null;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  cash_session_id: string | null;
  bank_account_id: string | null;
  reference: string | null;
  /** The reason of a rejection is kept here. */
  notes: string | null;
  booking_ref: string;
  booking_status: BookingStatus;
  requested_by_name: string | null;
  approved_by_name: string | null;
  paid_by_name: string | null;
}

export interface RefundDetail extends Refund {
  balance: BookingBalance | null;
  history: HistoryLine[];
}

export interface RefundFilters {
  q: string;
  status: RefundStatus | '';
  limit: number;
  offset: number;
}

export function useRefunds(filters: RefundFilters) {
  return useQuery({
    queryKey: [MONEY, 'refunds', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<Refund>>('/refunds', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useRefund(id: string | null) {
  return useQuery({
    queryKey: [MONEY, 'refunds', 'one', id],
    queryFn: ({ signal }) => api.get<RefundDetail>(`/refunds/${id}`, { signal }),
    enabled: id !== null,
  });
}

export function useRequestRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { booking_id: string; amount_minor: number; reason: string; method?: OutMethod }) => api.post<RefundDetail>('/refunds', input),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useApproveRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<RefundDetail>(`/refunds/${id}/approve`),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useRejectRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<RefundDetail>(`/refunds/${id}/reject`, { reason }),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export interface RefundPayInput {
  method: OutMethod;
  bank_account_id?: string;
  reference?: string;
}

export function usePayRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RefundPayInput }) => api.post<RefundDetail>(`/refunds/${id}/pay`, input),
    onSuccess: () => moneyChanged(queryClient),
  });
}
