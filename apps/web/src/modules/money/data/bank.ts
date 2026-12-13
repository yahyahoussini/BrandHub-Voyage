// The agency's bank accounts and its deposit slips. /bank-accounts · /bank-deposits
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InstrumentStatus, PaymentMethod } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { MONEY, moneyChanged } from './common';

export interface BankAccount {
  id: string;
  bank_name: string;
  label: string;
  rib: string | null;
  currency: string;
  is_active: boolean;
}

/** "Attijariwafa bank — Compte courant". */
export function bankAccountName(account: Pick<BankAccount, 'bank_name' | 'label'>): string {
  return `${account.bank_name} — ${account.label}`;
}

export function useBankAccounts(options: { includeInactive?: boolean; currency?: string; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [MONEY, 'bank-accounts', options.includeInactive ?? false, options.currency ?? ''],
    queryFn: ({ signal }) =>
      api.get<ListResult<BankAccount>>('/bank-accounts', { query: { include_inactive: options.includeInactive ? 'true' : undefined, currency: options.currency, limit: 200 }, signal }),
    enabled: options.enabled ?? true,
  });
}

export interface BankAccountInput {
  bank_name: string;
  label: string;
  rib: string | null;
  currency?: string;
  is_active?: boolean;
}

export function useSaveBankAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: Partial<BankAccountInput> }) =>
      id === undefined ? api.post<BankAccount>('/bank-accounts', input) : api.patch<BankAccount>(`/bank-accounts/${id}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [MONEY] }),
  });
}

export type DepositKind = 'cash' | 'cheques';

/** A row of `bank_deposit` with the names the list shows. */
export interface DepositListItem {
  id: string;
  bank_account_id: string;
  kind: DepositKind;
  deposited_on: string;
  total_minor: number;
  reference: string | null;
  cash_session_id: string | null;
  user_id: string | null;
  notes: string | null;
  created_at: string;
  bank_name: string;
  bank_account_label: string;
  currency: string;
  user_name: string | null;
  item_count: number;
}

export interface DepositItem {
  id: string;
  payment_id: string;
  receipt_no: string;
  method: PaymentMethod;
  payer_name: string;
  amount_minor: number;
  currency: string;
  received_at: string;
  instrument_no: string | null;
  instrument_bank: string | null;
  instrument_holder: string | null;
  instrument_due_on: string | null;
  instrument_status: InstrumentStatus | null;
}

/** The deposit slip: GET /bank-deposits/:id and the answer of POST /bank-deposits. */
export interface DepositSlip extends DepositListItem {
  bank_account: { id: string; bank_name: string; label: string; rib: string | null; currency: string };
  cash_session: { id: string; cash_desk_id: string; cash_desk_name: string; opened_by: string; status: 'open' | 'closed' } | null;
  items: DepositItem[];
}

export interface DepositFilters {
  q: string;
  kind: DepositKind | '';
  bank_account_id: string;
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useDeposits(filters: DepositFilters, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'deposits', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<DepositListItem>>('/bank-deposits', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useDeposit(id: string | null) {
  return useQuery({
    queryKey: [MONEY, 'deposits', 'one', id],
    queryFn: ({ signal }) => api.get<DepositSlip>(`/bank-deposits/${id}`, { signal }),
    enabled: id !== null,
  });
}

export type DepositInput =
  | { kind: 'cash'; bank_account_id: string; amount_minor: number; cash_session_id?: string; deposited_on?: string; reference?: string; notes?: string }
  | { kind: 'cheques'; bank_account_id: string; payment_ids: string[]; deposited_on?: string; reference?: string; notes?: string };

export function useCreateDeposit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DepositInput) => api.post<DepositSlip>('/bank-deposits', input),
    onSuccess: () => moneyChanged(queryClient),
  });
}
