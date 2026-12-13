// Cash desks and cashier sessions. /cash-desks · /cash-sessions (open, current, one, float, close)
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InstrumentStatus, PaymentMethod } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { MONEY, moneyChanged } from './common';

export const MOVEMENT_KINDS = ['payment_in', 'payment_void', 'refund_out', 'expense_out', 'supplier_payment_out', 'deposit_to_bank', 'float_in', 'float_out', 'adjustment'] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export interface CashDesk {
  id: string;
  branch_id: string | null;
  name: string;
  currency: string;
  is_active: boolean;
  branch_name: string | null;
  open_session: { id: string; opened_by: string; opened_by_name: string | null; opened_at: string; opening_float_minor: number } | null;
}

/** A row of `cash_session`. The three closing figures are null while the session is open. */
export interface CashSessionRow {
  id: string;
  cash_desk_id: string;
  status: 'open' | 'closed';
  opened_by: string;
  opened_at: string;
  opening_float_minor: number;
  closed_by: string | null;
  closed_at: string | null;
  expected_minor: number | null;
  counted_minor: number | null;
  /** Counted − expected. */
  variance_minor: number | null;
  notes: string | null;
}

/** One line of the drawer's journal. The amount is signed: above zero enters the drawer, below leaves it. */
export interface CashMovement {
  id: string;
  cash_session_id: string;
  kind: MovementKind;
  amount_minor: number;
  payment_id: string | null;
  refund_id: string | null;
  expense_id: string | null;
  bank_deposit_id: string | null;
  note: string | null;
  at: string;
  user_id: string | null;
  user_name: string | null;
  receipt_no: string | null;
  payer_name: string | null;
  refund_no: string | null;
  expense_label: string | null;
}

export interface PaperItem {
  id: string;
  receipt_no: string;
  method: PaymentMethod;
  payer_name: string;
  amount_minor: number;
  currency: string;
  received_at: string;
  reference: string | null;
  instrument_no: string | null;
  instrument_bank: string | null;
  instrument_holder: string | null;
  instrument_due_on: string | null;
  instrument_status: InstrumentStatus | null;
}

/** The whole sheet of a session (GET /cash-sessions/:id, and the answers of open and close). */
export interface SessionSheet extends CashSessionRow {
  opened_by_name: string | null;
  closed_by_name: string | null;
  cash_desk: { id: string; name: string; branch_id: string | null; currency: string; is_active: boolean };
  movements: CashMovement[];
  totals_by_kind: { kind: MovementKind; count: number; amount_minor: number }[];
  movements_total_minor: number;
  /** Opening float + movements: what the drawer should hold now. */
  expected_now_minor: number;
  cash_receipts: { count: number; amount_minor: number; stamp_duty_minor: number };
  paper_by_method: { method: PaymentMethod; count: number; amount_minor: number }[];
  paper_items: PaperItem[];
}

export interface SessionListItem extends CashSessionRow {
  cash_desk_name: string;
  currency: string;
  branch_id: string | null;
  opened_by_name: string | null;
  closed_by_name: string | null;
  expected_now_minor: number;
}

/** The caller's own open session, or null. `enabled` is false for a role that neither operates nor supervises a desk. */
export function useCurrentSession(enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'cash', 'current'],
    queryFn: ({ signal }) => api.get<{ session: SessionSheet | null }>('/cash-sessions/current', { signal }),
    enabled,
  });
}

export function useSession(id: string | null) {
  return useQuery({
    queryKey: [MONEY, 'cash', 'session', id],
    queryFn: ({ signal }) => api.get<SessionSheet>(`/cash-sessions/${id}`, { signal }),
    enabled: id !== null,
  });
}

export interface SessionFilters {
  q: string;
  status: 'open' | 'closed' | '';
  cash_desk_id: string;
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useSessions(filters: SessionFilters, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'cash', 'sessions', filters],
    queryFn: ({ signal }) => api.get<ListResult<SessionListItem>>('/cash-sessions', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCashDesks(includeInactive: boolean, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'cash', 'desks', includeInactive],
    queryFn: ({ signal }) => api.get<ListResult<CashDesk>>('/cash-desks', { query: { include_inactive: includeInactive ? 'true' : undefined, limit: 200 }, signal }),
    enabled,
  });
}

export function useOpenSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { cash_desk_id: string; opening_float_minor: number }) => api.post<SessionSheet>('/cash-sessions/open', input),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useFloatMove(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { direction: 'in' | 'out'; amount_minor: number; note: string }) =>
      api.post<{ movement: CashMovement; expected_now_minor: number }>(`/cash-sessions/${sessionId}/float`, input),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useCloseSession(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { counted_minor: number; notes?: string }) => api.post<SessionSheet>(`/cash-sessions/${sessionId}/close`, input),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useSaveDesk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id?: string; name?: string; branch_id?: string | null; is_active?: boolean }) =>
      id === undefined ? api.post<CashDesk>('/cash-desks', input) : api.patch<CashDesk>(`/cash-desks/${id}`, input),
    onSuccess: () => moneyChanged(queryClient),
  });
}
