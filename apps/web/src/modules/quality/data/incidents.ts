// Incidents: what went wrong before, during or after a trip, who handles it and how it ended.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { IncidentCategory, IncidentSeverity } from '@voyage/shared';
import { api, type ListResult } from '../../../core/api';
import { QUALITY, qualityChanged } from './common';

export const INCIDENT_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** The moves the server allows from each status (closed is final). */
export const NEXT_STATUSES: Record<IncidentStatus, readonly IncidentStatus[]> = {
  open: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed', 'in_progress', 'open'],
  closed: [],
};

export interface Incident {
  id: string;
  ref: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  title: string;
  description: string | null;
  status: IncidentStatus;
  occurred_at: string;
  /** occurred_at read on the agency's clock: the day and the hh:mm the screens show and correct. */
  occurred_on: string;
  occurred_time: string;
  departure_id: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  booking_id: string | null;
  booking_ref: string | null;
  booking_traveller_id: string | null;
  traveller_name: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  reported_by: string | null;
  reported_by_name: string | null;
  resolution: string | null;
  resolved_at: string | null;
  cost_minor: number | null;
  created_at: string;
  updated_at: string;
}

/** `active`: '' all, 'true' open or in progress, 'false' resolved or closed. */
export interface IncidentFilters {
  q: string;
  active: '' | 'true' | 'false';
  status: IncidentStatus | '';
  severity: IncidentSeverity | '';
  category: IncidentCategory | '';
  assigned_to: string;
  departure_id: string;
  limit: number;
  offset: number;
}

export function useIncidents(filters: IncidentFilters) {
  return useQuery({
    queryKey: [QUALITY, 'incidents', filters],
    queryFn: ({ signal }) => api.get<ListResult<Incident>>('/incidents', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useIncident(id: string | null) {
  return useQuery({
    queryKey: [QUALITY, 'incident', id],
    queryFn: ({ signal }) => api.get<Incident>(`/incidents/${id}`, { signal }),
    enabled: id !== null,
  });
}

export interface IncidentInput {
  category: IncidentCategory;
  severity: IncidentSeverity;
  title: string;
  description: string | null;
  /** The day and the hh:mm on the agency's clock: the server places them in the agency's time zone. */
  occurred_on: string;
  occurred_time: string;
  departure_id: string | null;
  booking_id: string | null;
  booking_traveller_id: string | null;
  supplier_id: string | null;
  assigned_to: string | null;
  cost_minor: number | null;
  resolution?: string | null;
}

export function useSaveIncident() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input, idempotencyKey }: { id?: string; input: Partial<IncidentInput>; idempotencyKey?: string }) =>
      id === undefined ? api.post<Incident>('/incidents', input, { idempotencyKey }) : api.patch<Incident>(`/incidents/${id}`, input),
    onSuccess: () => qualityChanged(queryClient),
  });
}

export function useMoveIncident() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to, resolution }: { id: string; to: IncidentStatus; resolution?: string }) =>
      api.post<Incident>(`/incidents/${id}/status`, resolution === undefined ? { to } : { to, resolution }),
    onSuccess: () => qualityChanged(queryClient),
  });
}
