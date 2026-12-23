// What a departure costs: budget and actual lines, totals per kind. /departures/:id/costs
// (apps/server/src/modules/finance/costs.ts)
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DepartureStatus } from '@voyage/shared';
import { api } from '../../../core/api';
import { FINANCE } from './common';

// Identical to the server's lists (and to the CHECK constraints of departure_cost).
export const COST_KINDS = ['flight', 'hotel', 'visa', 'transfer', 'guide', 'ziyara', 'insurance', 'meal', 'marketing', 'other'] as const;
export type CostKind = (typeof COST_KINDS)[number];
export const COST_BASES = ['per_pax', 'per_room_night', 'fixed'] as const;
export type CostBasis = (typeof COST_BASES)[number];

export interface CostLine {
  id: string;
  departure_id: string;
  supplier_id: string | null;
  kind: CostKind;
  label: string;
  basis: CostBasis;
  unit_cost_minor: number;
  currency: string;
  fx_rate: number;
  quantity: number;
  total_mad_minor: number;
  is_actual: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
  supplier_name: string | null;
}

export interface CostKindTotals {
  kind: CostKind;
  estimated_mad_minor: number;
  actual_mad_minor: number;
  effective_mad_minor: number;
  source: 'actual' | 'estimated';
}

export interface CostTotals {
  estimated_mad_minor: number;
  actual_mad_minor: number;
  effective_mad_minor: number;
  by_kind: CostKindTotals[];
}

export interface DepartureCosts {
  departure: { id: string; code: string; title: string; title_ar?: string | null; status: DepartureStatus };
  pax_confirmed: number;
  items: CostLine[];
  totals: CostTotals;
}

export function useDepartureCosts(id: string) {
  return useQuery({
    queryKey: [FINANCE, 'costs', id],
    queryFn: ({ signal }) => api.get<DepartureCosts>(`/departures/${id}/costs`, { signal }),
    enabled: id !== '',
  });
}

export interface CostInput {
  kind: CostKind;
  label: string;
  basis: CostBasis;
  unit_cost_minor: number;
  currency: string;
  fx_rate?: number;
  quantity?: number;
  supplier_id: string | null;
  is_actual: boolean;
  notes: string | null;
}

/** A cost changes the P&L and the profit report too: everything of the module under the departure goes stale. */
function useCostsChanged() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [FINANCE] });
}

export function useSaveCost(departureId: string) {
  const changed = useCostsChanged();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: Partial<CostInput> }) =>
      id === undefined ? api.post<CostLine>(`/departures/${departureId}/costs`, input) : api.patch<CostLine>(`/departures/${departureId}/costs/${id}`, input),
    onSuccess: changed,
  });
}

export function useDeleteCost(departureId: string) {
  const changed = useCostsChanged();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(`/departures/${departureId}/costs/${id}`),
    onSuccess: changed,
  });
}

export function useRecomputeCosts(departureId: string) {
  const changed = useCostsChanged();
  return useMutation({
    mutationFn: () => api.post<DepartureCosts & { updated: number }>(`/departures/${departureId}/costs/recompute`, {}),
    onSuccess: changed,
  });
}
