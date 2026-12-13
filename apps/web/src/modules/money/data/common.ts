// What every request of the module shares: the query-key root and what a write makes stale.
import type { QueryClient } from '@tanstack/react-query';
import type { BookingStatus } from '@voyage/shared';

/** Every query key of the module starts with this (the module id). */
export const MONEY = 'money';

/** Where a booking stands with money (a line of v_booking_balance, as the server answers it). */
export interface BookingBalance {
  booking_id: string;
  booking_ref: string;
  booking_status: BookingStatus;
  currency: string;
  total_minor: number;
  paid_minor: number;
  pending_instrument_minor: number;
  refunded_minor: number;
  balance_minor: number;
}

/** A journal line shown under a receipt or a refund: who did what, when. */
export interface HistoryLine {
  at: string;
  action: string;
  summary: string | null;
  detail: Record<string, unknown> | null;
  user_id: string | null;
  user_name: string | null;
}

/** A line of totals per currency, as several lists answer them. */
export interface CurrencyTotal {
  currency: string;
  count: number;
  amount_minor: number;
}

/**
 * Money moved: everything this module shows may have changed (balances, the drawer, the portfolio), and so did
 * what the bookings screens and the dashboard show about a file's balance. Their keys start with their module id.
 */
export function moneyChanged(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [MONEY] }),
    queryClient.invalidateQueries({ queryKey: ['bookings'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  ]);
}
