// The pilgrim's pack requests, typed from what apps/server/src/modules/pack answers (groups.ts, days.ts, packs.ts,
// public.ts). Query keys start with the module id; every write refreshes the overview of the departure.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PilgrimPackSettings } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export type StaffRole = 'group_leader' | 'mourchid' | 'guide' | 'doctor' | 'assistant';
export type FlightDirection = 'outbound' | 'internal' | 'return';

export interface PackDeparture {
  id: string;
  code: string;
  status: string;
  departs_on: string;
  returns_on: string;
  nights: number;
}

/** A traveller as the preparation screen sees them: names and group only, never a document number. */
export interface PackTraveller {
  id: string;
  person_id: string;
  booking_id: string;
  booking_ref: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  tier_name: string | null;
  group_id: string | null;
  has_photo: boolean;
}

export interface PackGroup {
  id: string;
  name: string;
  name_ar: string | null;
  guide_staff_id: string | null;
  sort_order: number;
  guide_name: string | null;
  guide_role: StaffRole | null;
  guide_phone: string | null;
  traveller_count: number;
}

export interface PackDay {
  id: string;
  day_no: number;
  date: string;
  city: string | null;
  title: string;
  title_ar: string | null;
  body: string | null;
  body_ar: string | null;
}

export interface PackStaff {
  id: string;
  role: StaffRole;
  phone: string | null;
  name: string | null;
}

export interface IssuedPack {
  id: string;
  number: string;
  issued_at: string;
  traveller_count: number;
  departure_id: string;
  issued_by_name: string | null;
}

export type PackWarningCode =
  | 'no_travellers'
  | 'missing_photos'
  | 'travellers_without_group'
  | 'no_guide'
  | 'guide_without_phone'
  | 'no_hotels'
  | 'hotel_without_address'
  | 'no_programme'
  | 'days_outside_trip'
  | 'no_agency_phone'
  | 'no_emergency_phone';

export interface PackWarning {
  code: PackWarningCode;
  count?: number;
}

export interface PackOverview {
  departure: PackDeparture;
  travellers: PackTraveller[];
  groups: PackGroup[];
  days: PackDay[];
  staff: PackStaff[];
  packs: IssuedPack[];
  /** '/contact/<key>' once a first pack was issued: the screen puts the application's address in front. */
  contact_path: string | null;
  warnings: PackWarning[];
}

// ── The frozen copy a pack prints from ──

export interface SnapshotAgency {
  trade_name: string;
  legal_name: string | null;
  licence_type: string | null;
  licence_no: string | null;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  patente: string | null;
  cnss: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  logo_attachment_id: string | null;
}

export interface SnapshotStay {
  id: string;
  tier_id: string | null;
  seq: number;
  city: string;
  check_in: string;
  check_out: string;
  nights: number;
  meal_plan: string | null;
  hotel_name: string | null;
  hotel_address: string | null;
  hotel_map_url: string | null;
}

export interface SnapshotFlight {
  id: string;
  direction: FlightDirection;
  seq: number;
  airline_name: string | null;
  flight_no: string | null;
  from_airport: string | null;
  to_airport: string | null;
  departs_at: string | null;
  arrives_at: string | null;
  baggage: string | null;
}

export interface SnapshotTraveller {
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  booking_ref: string;
  tier_name: string | null;
  group_id: string | null;
  group_name: string | null;
  group_name_ar: string | null;
  photo_attachment_id: string | null;
  stay_ids: string[];
  guide: { name: string | null; role: StaffRole; phone: string | null } | null;
}

export interface PackSnapshot {
  number: string;
  issued_at: string;
  issued_by_name: string | null;
  contact_path: string;
  agency: SnapshotAgency;
  settings: PilgrimPackSettings;
  departure: {
    id: string;
    code: string;
    kind: string;
    title: string;
    title_ar: string | null;
    departs_on: string;
    returns_on: string;
    nights: number;
    meeting_point: string | null;
  };
  staff: PackStaff[];
  groups: { id: string; name: string; name_ar: string | null; guide_staff_id: string | null; traveller_count: number }[];
  stays: SnapshotStay[];
  flights: SnapshotFlight[];
  days: Omit<PackDay, 'id'>[];
  travellers: SnapshotTraveller[];
}

export interface PackDocument extends IssuedPack {
  snapshot: PackSnapshot;
}

// ── The public contact page ──

export interface PublicContact {
  agency: { trade_name: string; phone: string | null; email: string | null; website: string | null; city: string | null; default_locale: string };
  emergency_phone: string | null;
  useful_phones: PilgrimPackSettings['useful_phones'];
  /** Null once the trip is over (30 days after the return) or cancelled: the page then only gives the agency. */
  departure: {
    title: string;
    title_ar: string | null;
    departs_on: string;
    returns_on: string;
    guides: { role: StaffRole; name: string | null; phone: string | null }[];
    hotels: { city: string; name: string; address: string | null; map_url: string | null }[];
  } | null;
}

// ── Requests ──

export const packKey = (departureId: string) => ['pack', 'overview', departureId] as const;

export function usePackOverview(departureId: string) {
  return useQuery({
    queryKey: packKey(departureId),
    queryFn: ({ signal }) => api.get<PackOverview>(`/departures/${departureId}/pack`, { signal }),
  });
}

export function usePackDocument(id: string) {
  return useQuery({
    queryKey: ['pack', 'document', id],
    queryFn: ({ signal }) => api.get<PackDocument>(`/packs/${id}`, { signal }),
    staleTime: Infinity,
  });
}

export function usePublicContact(key: string) {
  return useQuery({
    queryKey: ['pack', 'contact', key],
    queryFn: ({ signal }) => api.get<PublicContact>(`/public/departures/${encodeURIComponent(key)}/contact`, { signal }),
    retry: false,
  });
}

/** The address of a photo a pack carries, for an <img>. */
export function packPhotoUrl(packId: string, attachmentId: string): string {
  return api.url(`/packs/${packId}/photos/${attachmentId}`);
}

function usePackWrite<TInput, TResult>(departureId: string, mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: packKey(departureId) }),
  });
}

export interface GroupInput {
  name: string;
  name_ar: string | null;
  guide_staff_id: string | null;
}

export function useSaveGroup(departureId: string) {
  return usePackWrite(departureId, ({ id, ...input }: GroupInput & { id?: string }) =>
    id ? api.patch<PackGroup>(`/departures/${departureId}/groups/${id}`, input) : api.post<PackGroup>(`/departures/${departureId}/groups`, input),
  );
}

export function useDeleteGroup(departureId: string) {
  return usePackWrite(departureId, (id: string) => api.del<{ ok: true; travellers_released: number }>(`/departures/${departureId}/groups/${id}`));
}

export function useAssignGroup(departureId: string) {
  return usePackWrite(departureId, (input: { group_id: string | null; traveller_ids: string[] }) =>
    api.post<{ ok: true; changed: number; groups: PackGroup[] }>(`/departures/${departureId}/groups/assign`, input),
  );
}

export interface DayInput {
  day_no: number;
  city: string | null;
  title: string;
  title_ar: string | null;
  body: string | null;
  body_ar: string | null;
}

export function useSaveDay(departureId: string) {
  return usePackWrite(departureId, ({ id, ...input }: DayInput & { id?: string }) =>
    id ? api.patch<PackDay>(`/departures/${departureId}/days/${id}`, input) : api.post<PackDay>(`/departures/${departureId}/days`, input),
  );
}

export function useDeleteDay(departureId: string) {
  return usePackWrite(departureId, (id: string) => api.del<{ ok: true }>(`/departures/${departureId}/days/${id}`));
}

export function useIssuePack(departureId: string) {
  return usePackWrite(departureId, () => api.post<PackDocument>(`/departures/${departureId}/packs`, {}));
}

export type { ListResult };
