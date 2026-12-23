// The agency's running expenses. /expenses
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExpenseCategory, OutMethod } from '@voyage/shared';
import { api } from '../../../core/api';
import { type CurrencyTotal, MONEY, moneyChanged } from './common';

export interface Expense {
  id: string;
  branch_id: string | null;
  category: ExpenseCategory;
  label: string;
  amount_minor: number;
  currency: string;
  paid_on: string;
  method: OutMethod;
  cash_session_id: string | null;
  bank_account_id: string | null;
  supplier_id: string | null;
  departure_id: string | null;
  receipt_attachment_id: string | null;
  user_id: string | null;
  notes: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
  is_voided: boolean;
  user_name: string | null;
  voided_by_name: string | null;
  branch_name: string | null;
  supplier_name: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  bank_account_label: string | null;
  cash_desk_name: string | null;
  cash_session_status: 'open' | 'closed' | null;
}

export type ExpenseState = 'live' | 'voided' | 'all';

export interface ExpenseFilters {
  q: string;
  category: ExpenseCategory | '';
  method: OutMethod | '';
  state: ExpenseState;
  branch_id: string;
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useExpenses(filters: ExpenseFilters, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'expenses', filters],
    queryFn: ({ signal }) => api.get<{ items: Expense[]; total: number; totals: CurrencyTotal[] }>('/expenses', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export interface ExpenseCreate {
  category: ExpenseCategory;
  label: string;
  amount_minor: number;
  method: OutMethod;
  paid_on?: string;
  bank_account_id?: string;
  branch_id?: string;
  notes?: string;
}

/** What may still change on an expense. Method, currency and session never do: void and enter again. */
export interface ExpensePatch {
  category?: ExpenseCategory;
  label?: string;
  amount_minor?: number;
  paid_on?: string;
  bank_account_id?: string;
  branch_id?: string;
  notes?: string;
}

export function useCreateExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ExpenseCreate) => api.post<Expense>('/expenses', input),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useUpdateExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ExpensePatch }) => api.patch<Expense>(`/expenses/${id}`, patch),
    onSuccess: () => moneyChanged(queryClient),
  });
}

export function useVoidExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.post<Expense>(`/expenses/${id}/void`, { reason }),
    onSuccess: () => moneyChanged(queryClient),
  });
}
