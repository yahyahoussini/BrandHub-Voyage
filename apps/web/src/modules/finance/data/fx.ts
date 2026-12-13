// The exchange rates the agency uses: "1 unit of the currency = rate MAD", one per currency and day.
// /fx-rates (apps/server/src/modules/finance/fx.ts)
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isApiError, type ListResult } from '../../../core/api';
import { FINANCE } from './common';

export interface FxRate {
  id: string;
  currency: string;
  rate_to_mad: number;
  valid_on: string;
  source: string | null;
  created_at: string;
}

export interface LatestRate {
  id: string | null;
  currency: string;
  rate_to_mad: number;
  valid_on: string | null;
  source: string | null;
  on: string;
}

export interface FxFilters {
  q: string;
  currency: string;
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useFxRates(filters: FxFilters, enabled: boolean) {
  return useQuery({
    queryKey: [FINANCE, 'fx', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<FxRate>>('/fx-rates', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The rate in force today for a currency; null when none is recorded yet (the server answers 404). */
export function useLatestRate(currency: string) {
  return useQuery({
    queryKey: [FINANCE, 'fx', 'latest', currency],
    queryFn: async ({ signal }) => {
      try {
        return await api.get<LatestRate>('/fx-rates/latest', { query: { currency }, signal });
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export interface FxInput {
  currency: string;
  rate_to_mad: number;
  valid_on: string;
  source?: string;
}

export function useSaveRate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: FxInput) => api.post<FxRate>('/fx-rates', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [FINANCE, 'fx'] }),
  });
}

export function useDeleteRate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(`/fx-rates/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [FINANCE, 'fx'] }),
  });
}
