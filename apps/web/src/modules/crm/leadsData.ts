// The requests of the lead pages (apps/server/src/modules/crm/leads.ts), plus the small lists the lead forms pick from:
// colleagues (GET /users/directory), departures and bookings.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingStatus, LeadSource, LeadStatus } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';
import type { Civility, PersonDetail, Sex } from './data';

export const INTEREST_KINDS = ['umrah', 'hajj', 'organised_tour', 'alacarte', 'umrah_service', 'single_service'] as const;
export type InterestKind = (typeof INTEREST_KINDS)[number];

export const ACTIVITY_KINDS = ['call', 'whatsapp', 'visit', 'email', 'quote_sent', 'note'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** The moves POST /leads/:id/status accepts. `won` is reached by attaching the booking, never by saying so. */
export const LEAD_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ['contacted', 'quoted', 'lost'],
  contacted: ['quoted', 'lost'],
  quoted: ['contacted', 'lost'],
  lost: ['contacted'],
  won: [],
};

export const OPEN_LEAD_STATUSES: readonly LeadStatus[] = ['new', 'contacted', 'quoted'];

export interface Lead {
  id: string;
  agency_id: string;
  branch_id: string | null;
  person_id: string | null;
  full_name: string;
  phone: string | null;
  interest_kind: InterestKind | null;
  interest_detail: string | null;
  departure_id: string | null;
  pax_count: number | null;
  budget_minor: number | null;
  source: LeadSource;
  status: LeadStatus;
  lost_reason: string | null;
  assigned_to: string | null;
  next_action_at: string | null;
  booking_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  assigned_to_name: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  departure_departs_on: string | null;
  booking_ref: string | null;
  last_activity_at: string | null;
  /** Linked to a person and still open: a booking can be prepared from it. */
  ready_for_booking: boolean;
}

export interface LeadActivity {
  id: string;
  lead_id: string;
  kind: ActivityKind;
  body: string | null;
  at: string;
  user_id: string | null;
  user_name: string | null;
}

export interface LeadPerson {
  id: string;
  civility: Civility | null;
  sex: Sex | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  birth_date: string | null;
  cin: string | null;
  phone: string | null;
  city: string | null;
  is_archived: boolean;
}

/** GET /leads/:id. */
export interface LeadDetail extends Lead {
  person: LeadPerson | null;
  /** Newest first, 200 at most. */
  activities: LeadActivity[];
}

export interface LeadInput {
  full_name?: string;
  person_id?: string | null;
  phone: string | null;
  interest_kind: InterestKind | null;
  interest_detail: string | null;
  departure_id: string | null;
  pax_count: number | null;
  budget_minor: number | null;
  source: LeadSource;
  assigned_to: string | null;
  next_action_at: string | null;
  notes: string | null;
  branch_id?: string | null;
}

export interface LeadFilters {
  q: string;
  status: LeadStatus | '';
  source: LeadSource | '';
  assigned_to: string;
  due: boolean;
  limit: number;
  offset: number;
}

export function useLeads(filters: LeadFilters) {
  return useQuery({
    queryKey: ['crm', 'leads', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<Lead>>('/leads', { query: { ...filters, due: filters.due ? true : undefined }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useLead(id: string) {
  return useQuery({
    queryKey: ['crm', 'lead', id],
    queryFn: ({ signal }) => api.get<LeadDetail>(`/leads/${id}`, { signal }),
  });
}

export function useCreateLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: LeadInput; idempotencyKey: string }) => api.post<Lead>('/leads', input, { idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm'] }),
  });
}

/** Every change of a lead ends the same way: its page, the lists and the customer's history are read again. */
function useLeadChange<V, R>(id: string, change: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['crm', 'lead', id] }), queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] }), queryClient.invalidateQueries({ queryKey: ['crm', 'person'] })]),
  });
}

export function useUpdateLead(id: string) {
  return useLeadChange(id, (patch: Partial<LeadInput> & { booking_id?: string | null }) => api.patch<Lead>(`/leads/${id}`, patch));
}

export function useLeadStatus(id: string) {
  return useLeadChange(id, (body: { status: LeadStatus; lost_reason?: string }) => api.post<Lead>(`/leads/${id}/status`, body));
}

export interface ActivityInput {
  kind: ActivityKind;
  body: string | null;
  at?: string;
  next_action_at?: string | null;
}

export function useAddActivity(id: string) {
  return useLeadChange(id, ({ input, idempotencyKey }: { input: ActivityInput; idempotencyKey: string }) =>
    api.post<LeadActivity & { lead: Lead }>(`/leads/${id}/activities`, input, { idempotencyKey }),
  );
}

export interface ConvertInput {
  person_id?: string;
  person?: { first_name: string; last_name: string };
  force?: boolean;
}

export function useConvertLead(id: string) {
  return useLeadChange(id, (input: ConvertInput) => api.post<{ lead: Lead; person: PersonDetail; person_created: boolean }>(`/leads/${id}/convert`, input));
}

// --- Lists the forms pick from -----------------------------------------------------------------------------------------

export interface Colleague {
  id: string;
  full_name: string;
  branch_id: string | null;
  is_active: boolean;
}

/** The active users of the agency, by name: who a lead can be given to. Open to every signed-in user. */
export function useColleagues() {
  return useQuery({
    queryKey: ['crm', 'colleagues'],
    queryFn: ({ signal }) => api.get<ListResult<Colleague>>('/users/directory', { signal }).then((list) => list.items),
    staleTime: 5 * 60_000,
  });
}

export interface DepartureOption {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  departs_on: string | null;
}

/** For the departure picker (needs departures.read). */
export function searchDepartures(q: string, signal: AbortSignal): Promise<DepartureOption[]> {
  return api.get<ListResult<DepartureOption>>('/departures', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

export interface BookingOption {
  id: string;
  ref: string;
  status: BookingStatus;
  customer_name: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  total_minor: number;
  currency: string;
}

/** For the booking picker (needs bookings.read). */
export function searchBookings(q: string, signal: AbortSignal): Promise<BookingOption[]> {
  return api.get<ListResult<BookingOption>>('/bookings', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}
