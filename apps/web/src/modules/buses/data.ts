// The buses requests, typed from what apps/server/src/modules/buses answers (buses.ts, lists.ts). Query keys start
// with the module id; every write refreshes the page of the departure.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../core/api';

export type StaffRole = 'group_leader' | 'mourchid' | 'guide' | 'doctor' | 'assistant';

export interface BusDeparture {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  kind: string;
  status: string;
  departs_on: string;
  returns_on: string;
}

/** A stay of the departure: one leg a bus can serve. */
export interface BusStay {
  id: string;
  seq: number;
  city: string;
  check_in: string;
  check_out: string;
  tier_id: string | null;
  tier_name: string | null;
  hotel_name: string | null;
}

export interface Passenger {
  traveller_id: string;
  seat_no: number | null;
}

export interface Bus {
  id: string;
  departure_id: string;
  stay_id: string | null;
  stay_city: string | null;
  stay_check_in: string | null;
  stay_check_out: string | null;
  label: string;
  label_ar: string | null;
  company: string | null;
  plate: string | null;
  capacity: number;
  driver_name: string | null;
  driver_phone: string | null;
  guide_staff_id: string | null;
  guide_name: string | null;
  guide_role: StaffRole | null;
  guide_phone: string | null;
  notes: string | null;
  sort_order: number;
  passenger_count: number;
  passengers: Passenger[];
}

/** A traveller as the buses page sees them: names, file, tier and group, never a document number or a phone. */
export interface BusTraveller {
  id: string;
  booking_id: string;
  booking_ref: string;
  pax_type: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  tier_id: string | null;
  tier_name: string | null;
  group_id: string | null;
  group_name: string | null;
  /** The stays this traveller sleeps in (every-tier stays and their own tier's). */
  stay_ids: string[];
  rides: { bus_id: string; stay_id: string | null; seat_no: number | null }[];
}

export interface BusStaff {
  id: string;
  role: StaffRole;
  phone: string | null;
  name: string | null;
}

export interface IssuedBusList {
  id: string;
  number: string;
  issued_at: string;
  bus_count: number;
  traveller_count: number;
  issued_by_name: string | null;
}

export interface BusesPageData {
  departure: BusDeparture;
  stays: BusStay[];
  buses: Bus[];
  travellers: BusTraveller[];
  staff: BusStaff[];
  lists: IssuedBusList[];
}

// ── The frozen copy a bus list prints from ──

export interface ListAgency {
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

export interface ListPassenger {
  traveller_id: string;
  seat_no: number | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  booking_ref: string;
  group_name: string | null;
  group_name_ar: string | null;
  pax_type: string;
}

export interface ListBus {
  id: string;
  label: string;
  label_ar: string | null;
  stay_id: string | null;
  stay_city: string | null;
  stay_check_in: string | null;
  stay_check_out: string | null;
  company: string | null;
  plate: string | null;
  capacity: number;
  driver_name: string | null;
  driver_phone: string | null;
  guide: { name: string | null; role: StaffRole; phone: string | null } | null;
  notes: string | null;
  passengers: ListPassenger[];
}

export interface BusListSnapshot {
  number: string;
  issued_at: string;
  issued_by_name: string | null;
  agency: ListAgency;
  departure: { id: string; code: string; kind: string; title: string; title_ar: string | null; departs_on: string; returns_on: string; meeting_point: string | null };
  buses: ListBus[];
  unplaced: {
    stay_id: string | null;
    city: string | null;
    travellers: { traveller_id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null; booking_ref: string }[];
  }[];
}

export interface BusList extends IssuedBusList {
  departure_id: string;
  snapshot: BusListSnapshot;
}

export interface FillResult {
  ok: true;
  boarded: number;
  already_placed: number;
  left_out: { booking_id: string; booking_ref: string; travellers: number; names: string[] }[];
}

// ── Requests ──

export const busesKey = (departureId: string) => ['buses', 'page', departureId] as const;

export function useBusesPage(departureId: string) {
  return useQuery({
    queryKey: busesKey(departureId),
    queryFn: ({ signal }) => api.get<BusesPageData>(`/departures/${departureId}/buses`, { signal }),
  });
}

export function useBusList(id: string) {
  return useQuery({
    queryKey: ['buses', 'list', id],
    queryFn: ({ signal }) => api.get<BusList>(`/bus-lists/${id}`, { signal }),
    staleTime: Infinity,
  });
}

function useBusWrite<TInput, TResult>(departureId: string, mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: busesKey(departureId) }),
  });
}

export interface BusInput {
  label: string;
  label_ar: string | null;
  stay_id: string | null;
  capacity: number;
  company: string | null;
  plate: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  guide_staff_id: string | null;
  notes: string | null;
}

export function useSaveBus(departureId: string) {
  return useBusWrite(departureId, ({ id, ...input }: Partial<BusInput> & { id?: string }) =>
    id ? api.patch<Bus>(`/departures/${departureId}/buses/${id}`, input) : api.post<Bus>(`/departures/${departureId}/buses`, input),
  );
}

export function useDeleteBus(departureId: string) {
  return useBusWrite(departureId, (id: string) => api.del<{ ok: true }>(`/departures/${departureId}/buses/${id}`));
}

export function useBoard(departureId: string) {
  return useBusWrite(departureId, ({ busId, ...input }: { busId: string; traveller_ids: string[]; move?: boolean }) =>
    api.post<Bus>(`/departures/${departureId}/buses/${busId}/passengers`, input),
  );
}

export function useUnboard(departureId: string) {
  return useBusWrite(departureId, ({ busId, ...input }: { busId: string; traveller_ids: string[] }) =>
    api.post<Bus & { removed: number }>(`/departures/${departureId}/buses/${busId}/remove`, input),
  );
}

export function useSetSeats(departureId: string) {
  return useBusWrite(departureId, ({ busId, seats }: { busId: string; seats: Passenger[] }) =>
    api.put<Bus>(`/departures/${departureId}/buses/${busId}/seats`, { seats }),
  );
}

export function useFill(departureId: string) {
  return useBusWrite(departureId, (stayId: string | null) => api.post<FillResult>(`/departures/${departureId}/buses/fill`, { stay_id: stayId }));
}

export function useIssueList(departureId: string) {
  return useBusWrite(departureId, () => api.post<BusList>(`/departures/${departureId}/bus-lists`, {}));
}
