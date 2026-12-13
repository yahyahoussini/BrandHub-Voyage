// Cheques and LCN in the portfolio. GET /instruments · POST /payments/:id/instrument-status
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InstrumentStatus } from '@voyage/shared';
import { api } from '../../../core/api';
import { type BookingBalance, MONEY, moneyChanged } from './common';
import type { PaymentRow } from './payments';

/** One cheque or LCN: the receipt it came with, and where the paper is now. */
export interface Instrument {
  /** The id of the payment (receipt). */
  id: string;
  receipt_no: string;
  method: 'cheque' | 'lcn';
  payer_person_id: string | null;
  payer_name: string;
  amount_minor: number;
  currency: string;
  received_at: string;
  branch_id: string | null;
  instrument_no: string | null;
  instrument_bank: string | null;
  instrument_holder: string | null;
  instrument_due_on: string | null;
  instrument_status: InstrumentStatus;
  bank_account_id: string | null;
  bank_account_label: string | null;
  deposited_on: string | null;
  bookings: { booking_id: string; booking_ref: string; amount_minor: number }[];
}

export interface InstrumentTotal {
  instrument_status: InstrumentStatus;
  currency: string;
  count: number;
  amount_minor: number;
}

export interface InstrumentFilters {
  q: string;
  status: InstrumentStatus | '';
  method: 'cheque' | 'lcn' | '';
  due_from: string;
  due_to: string;
  bank: string;
  limit: number;
  offset: number;
}

export function useInstruments(filters: InstrumentFilters, enabled = true) {
  return useQuery({
    queryKey: [MONEY, 'instruments', filters],
    queryFn: ({ signal }) => api.get<{ items: Instrument[]; total: number; totals: InstrumentTotal[] }>('/instruments', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The moves a person makes on a paper. `deposited` is not one of them: it happens through a deposit slip. */
export type InstrumentMove = 'cleared' | 'bounced' | 'returned';

/** What the server allows from each status (apps/server/src/modules/money/instruments.ts). */
export const INSTRUMENT_MOVES: Record<InstrumentStatus, readonly InstrumentMove[]> = {
  in_hand: ['returned'],
  deposited: ['cleared', 'bounced'],
  cleared: [],
  bounced: [],
  returned: [],
};

export function useMoveInstrument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to, note }: { id: string; to: InstrumentMove; note?: string }) =>
      api.post<PaymentRow & { balances: BookingBalance[] }>(`/payments/${id}/instrument-status`, { to, note }),
    onSuccess: () => moneyChanged(queryClient),
  });
}
