// The requests of the organisation pages (apps/server/src/modules/crm/organisations.ts).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ListResult } from '../../core/api';

export const ORGANISATION_KINDS = ['company', 'association', 'school', 'administration', 'agency', 'other'] as const;
export type OrganisationKind = (typeof ORGANISATION_KINDS)[number];

export function isOrganisationKind(value: string): value is OrganisationKind {
  return (ORGANISATION_KINDS as readonly string[]).includes(value);
}

export interface Organisation {
  id: string;
  agency_id: string;
  name: string;
  kind: OrganisationKind;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  address: string | null;
  city: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

/** GET /organisations/:id, POST and PATCH add how many bookings name the organisation. */
export interface OrganisationDetail extends Organisation {
  booking_count: number;
}

export interface OrganisationInput {
  name: string;
  kind: OrganisationKind;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  address: string | null;
  city: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
}

export interface OrganisationFilters {
  q: string;
  kind: OrganisationKind | '';
  city: string;
  is_archived: boolean;
  limit: number;
  offset: number;
}

export function useOrganisations(filters: OrganisationFilters) {
  return useQuery({
    queryKey: ['crm', 'organisations', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<Organisation>>('/organisations', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useOrganisation(id: string) {
  return useQuery({
    queryKey: ['crm', 'organisation', id],
    queryFn: ({ signal }) => api.get<OrganisationDetail>(`/organisations/${id}`, { signal }),
  });
}

/** Creates (no id) or edits an organisation. */
export function useSaveOrganisation(id: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: OrganisationInput; idempotencyKey: string }) =>
      id === undefined ? api.post<OrganisationDetail>('/organisations', input, { idempotencyKey }) : api.patch<OrganisationDetail>(`/organisations/${id}`, input),
    onSuccess: (saved) => {
      queryClient.setQueryData(['crm', 'organisation', saved.id], saved);
      return queryClient.invalidateQueries({ queryKey: ['crm', 'organisations'] });
    },
  });
}

export function useArchiveOrganisation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (is_archived: boolean) => api.patch<OrganisationDetail>(`/organisations/${id}`, { is_archived }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['crm', 'organisation', id], saved);
      return queryClient.invalidateQueries({ queryKey: ['crm', 'organisations'] });
    },
  });
}

export function useDeleteOrganisation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.del<{ ok: true }>(`/organisations/${id}`),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ['crm', 'organisation', id] });
      return queryClient.invalidateQueries({ queryKey: ['crm', 'organisations'] });
    },
  });
}
