// What every request of the module shares: the query-key root, what a write makes stale, and the records other
// modules own that the finance forms pick from (suppliers, departures, files, bank accounts).
import type { QueryClient } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, DepartureKind, DepartureStatus, SupplierKind } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';

/** Every query key of the module starts with this (the module id). */
export const FINANCE = 'finance';

/**
 * Money owed to or paid to suppliers moved: every finance figure may have changed, and so may the cash desk
 * (a cash payment leaves a drawer) and the dashboard. Their keys start with their module id.
 */
export function financeChanged(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [FINANCE] }),
    queryClient.invalidateQueries({ queryKey: ['money'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  ]);
}

/** A supplier as GET /suppliers answers it (the fields the finance screens use). */
export interface SupplierChoice {
  id: string;
  name: string;
  kind?: SupplierKind;
  city?: string | null;
  default_currency?: string;
  is_active?: boolean;
}

export function loadSuppliers(q: string, signal: AbortSignal): Promise<SupplierChoice[]> {
  return api.get<ListResult<SupplierChoice>>('/suppliers', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

/** The supplier behind an id kept in the address, so a filter can show its name. */
export function useSupplierName(id: string) {
  return useQuery({
    queryKey: [FINANCE, 'supplier', id],
    queryFn: ({ signal }) => api.get<SupplierChoice>(`/suppliers/${id}`, { signal }),
    enabled: id !== '',
    staleTime: 60_000,
  });
}

/** A departure as GET /departures answers it (the fields the pickers show). */
export interface DepartureChoice {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  kind: DepartureKind;
  status: DepartureStatus;
  departs_on: string;
  returns_on: string | null;
  currency: string;
}

export function loadDepartures(q: string, signal: AbortSignal): Promise<DepartureChoice[]> {
  return api.get<ListResult<DepartureChoice>>('/departures', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

/** Files sold line by line: their margin is read from their own lines. */
export const FREE_KINDS: readonly BookingKind[] = ['alacarte', 'umrah_service', 'single_service'];

/** A file as GET /bookings answers it (the fields the picker shows). */
export interface BookingChoice {
  id: string;
  ref: string;
  kind: BookingKind;
  status: BookingStatus;
  customer_name?: string | null;
  travel_start: string | null;
}

/** Files sold line by line only: a seat on a departure is read through its departure's P&L. */
export function loadFreeBookings(q: string, signal: AbortSignal): Promise<BookingChoice[]> {
  return api
    .get<ListResult<BookingChoice>>('/bookings', { query: { q, limit: 50 }, signal })
    .then((list) => list.items.filter((booking) => FREE_KINDS.includes(booking.kind)).slice(0, 20));
}

export interface BankAccount {
  id: string;
  bank_name: string;
  label: string;
  currency: string;
  is_active: boolean;
}

/** "Attijariwafa bank — Compte courant". */
export function bankAccountName(account: Pick<BankAccount, 'bank_name' | 'label'>): string {
  return `${account.bank_name} — ${account.label}`;
}

/** Accounts still in use, in a currency. */
export function useBankAccounts(currency: string, enabled: boolean) {
  return useQuery({
    queryKey: [FINANCE, 'bank-accounts', currency],
    queryFn: ({ signal }) => api.get<ListResult<BankAccount>>('/bank-accounts', { query: { currency, limit: 200 }, signal }),
    enabled,
  });
}
