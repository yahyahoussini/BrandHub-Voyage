// The departures module's requests, as TanStack Query hooks. Types mirror what the handlers of
// apps/server/src/modules/departures answer (rows as stored, snake_case, plus the computed fields beside them).
// Query keys start with the module id.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, DepartureKind, DepartureStatus, MealPlan, PaxType, ServiceKind, SupplierContractKind } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

// ── Closed lists of this module's own tables (CHECK constraints of 0004; not in @voyage/shared) ──
export const FLIGHT_DIRECTIONS = ['outbound', 'internal', 'return'] as const;
export type FlightDirection = (typeof FLIGHT_DIRECTIONS)[number];
export const STAFF_ROLES = ['group_leader', 'mourchid', 'guide', 'doctor', 'assistant'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const EXTRA_PER = ['person', 'booking', 'room'] as const;
export type ExtraPer = (typeof EXTRA_PER)[number];
export const OCCUPANCIES = [1, 2, 3, 4, 5, 6] as const;

// ── Rows ──
export interface PolicyStep {
  days_before: number;
  percent: number;
}

export interface Departure {
  id: string;
  branch_id: string | null;
  kind: DepartureKind;
  code: string;
  title: string;
  title_ar: string | null;
  destination_country: string | null;
  destination_label: string | null;
  season_label: string | null;
  departs_on: string;
  returns_on: string;
  nights: number;
  status: DepartureStatus;
  capacity: number | null;
  min_pax: number | null;
  currency: string;
  deposit_percent: number;
  balance_due_days_before: number;
  cancellation_policy: PolicyStep[];
  saudi_company_id: string | null;
  nusuk_contract_id: string | null;
  visa_deadline: string | null;
  documents_deadline: string | null;
  description: string | null;
  inclusions: string | null;
  exclusions: string | null;
  meeting_point: string | null;
  notes: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

/** Head-count and money of a departure (v_departure_summary + options that still hold a bed). */
export interface SummaryFields {
  pax_confirmed: number;
  pax_option: number;
  pax_quote: number;
  beds_confirmed: number;
  bookings_confirmed: number;
  sold_minor: number;
  paid_minor: number;
  balance_minor: number;
  /** Cancelled files that keep a fee or still hold money. */
  bookings_cancelled: number;
  /** Money owed back to customers of cancelled files. */
  to_refund_minor: number;
  beds_option_held: number;
  /** null when the departure has no capacity. */
  seats_left: number | null;
}

export type DepartureListItem = Departure & SummaryFields & { price_from_minor: number | null; tier_count: number };

export interface Tier {
  id: string;
  departure_id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
}

export interface Stay {
  id: string;
  departure_id: string;
  tier_id: string | null;
  seq: number;
  city: string;
  hotel_id: string | null;
  check_in: string;
  check_out: string;
  nights: number;
  meal_plan: MealPlan;
  notes: string | null;
  tier_code: string | null;
  hotel_name: string | null;
  hotel_stars: number | null;
  hotel_distance_m: number | null;
}

export interface Flight {
  id: string;
  departure_id: string;
  direction: FlightDirection;
  seq: number;
  airline_supplier_id: string | null;
  airline_name: string | null;
  flight_no: string | null;
  from_airport: string;
  to_airport: string;
  departs_at: string | null;
  arrives_at: string | null;
  baggage: string | null;
  pnr: string | null;
  seats_blocked: number | null;
  notes: string | null;
  airline_supplier_name: string | null;
}

export interface PriceRow {
  id: string;
  tier_id: string;
  pax_type: PaxType;
  occupancy: number;
  price_minor: number;
}

export interface PriceCell {
  tier_id: string;
  pax_type: PaxType;
  occupancy: number;
  price_minor: number;
}

/** GET/PUT /departures/:id/prices. `adult[i]` is the price at occupancy i + 1; null = not sold. */
export interface PriceGrid {
  departure_id: string;
  currency: string;
  occupancies: number[];
  pax_types: PaxType[];
  tiers: { tier_id: string; code: string; name: string; sort_order: number; adult: (number | null)[]; child_with_bed: (number | null)[]; child_no_bed: number | null; infant: number | null }[];
}

export interface Extra {
  id: string;
  departure_id: string;
  service_catalog_id: string | null;
  name: string;
  price_minor: number;
  /** Absent for a user without departures.costs. */
  cost_minor?: number | null;
  per: ExtraPer;
  is_optional: boolean;
  sort_order: number;
  service_code: string | null;
  service_kind: ServiceKind | null;
}

export interface InventoryLine {
  id: string;
  departure_id: string;
  stay_id: string;
  room_capacity: number;
  rooms_count: number;
  rooms_released: number;
  release_date: string | null;
  /** The two cost fields are absent for a user without departures.costs. */
  cost_per_night_minor?: number | null;
  cost_currency?: string;
  contract_id: string | null;
  notes: string | null;
  stay_seq: number;
  stay_city: string;
  hotel_name: string | null;
  rooms_held: number;
  beds_held: number;
}

export interface Staff {
  id: string;
  departure_id: string;
  user_id: string | null;
  person_id: string | null;
  role: StaffRole;
  full_name: string | null;
  phone: string | null;
  notes: string | null;
  user_name: string | null;
  person_name: string | null;
  display_name: string | null;
}

export const READINESS_CODES = ['tiers', 'prices', 'capacity', 'prices_every_tier', 'stays', 'flights', 'inventory', 'saudi_company', 'nusuk_contract', 'visa_deadline'] as const;
export type ReadinessCode = (typeof READINESS_CODES)[number];

export interface ReadinessItem {
  code: string;
  ok: boolean;
  blocking: boolean;
  message: string;
}

export interface Readiness {
  can_open: boolean;
  complete: boolean;
  items: ReadinessItem[];
}

export interface DepartureDetail extends Departure {
  saudi_company: { id: string; name: string; is_active: boolean } | null;
  nusuk_contract: { id: string; reference: string | null; season_label: string | null; starts_on: string | null; ends_on: string | null; status: string } | null;
  tiers: Tier[];
  stays: Stay[];
  flights: Flight[];
  prices: PriceRow[];
  extras: Extra[];
  inventory: InventoryLine[];
  staff: Staff[];
  summary: SummaryFields & { capacity: number | null };
  readiness: Readiness;
}

// ── Bodies ──
export interface DepartureInput {
  kind: DepartureKind;
  code: string;
  title: string;
  title_ar: string | null;
  branch_id: string | null;
  destination_country: string | null;
  destination_label: string | null;
  season_label: string | null;
  departs_on: string;
  returns_on: string;
  capacity: number | null;
  min_pax: number | null;
  currency: string;
  deposit_percent: number;
  balance_due_days_before: number;
  cancellation_policy: PolicyStep[];
  saudi_company_id?: string | null;
  nusuk_contract_id?: string | null;
  visa_deadline: string | null;
  documents_deadline: string | null;
  description: string | null;
  inclusions: string | null;
  exclusions: string | null;
  meeting_point: string | null;
  notes: string | null;
}

export interface TierInput {
  code: string;
  name: string;
  description: string | null;
  sort_order?: number;
}

export interface StayInput {
  tier_id: string | null;
  city?: string;
  hotel_id: string | null;
  check_in: string;
  check_out: string;
  meal_plan: MealPlan;
  notes: string | null;
}

export interface FlightInput {
  direction: FlightDirection;
  airline_supplier_id: string | null;
  airline_name: string | null;
  flight_no: string | null;
  from_airport: string;
  to_airport: string;
  departs_at: string | null;
  arrives_at: string | null;
  baggage: string | null;
  pnr: string | null;
  seats_blocked: number | null;
  notes: string | null;
}

export interface ExtraInput {
  service_catalog_id: string | null;
  name?: string;
  price_minor?: number;
  cost_minor?: number | null;
  per: ExtraPer;
  is_optional: boolean;
}

export interface InventoryLineInput {
  stay_id: string;
  room_capacity: number;
  rooms_count: number;
  rooms_released: number;
  release_date: string | null;
  cost_per_night_minor?: number | null;
  cost_currency?: string;
}

export interface StaffInput {
  role: StaffRole;
  user_id: string | null;
  person_id: string | null;
  full_name: string | null;
  phone: string | null;
  notes: string | null;
}

// ── The departure ──
export interface DepartureFilters {
  q: string;
  kind: DepartureKind | '';
  status: DepartureStatus | '';
  from: string;
  to: string;
  branch_id: string;
  order: 'asc' | 'desc';
  limit: number;
  offset: number;
}

export function useDepartures(filters: DepartureFilters) {
  return useQuery({
    queryKey: ['departures', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<DepartureListItem>>('/departures', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export const departureKey = (id: string | undefined) => ['departures', 'one', id] as const;

export function useDeparture(id: string | undefined) {
  return useQuery({
    queryKey: departureKey(id),
    queryFn: ({ signal }) => api.get<DepartureDetail>(`/departures/${id}`, { signal }),
    enabled: id !== undefined,
  });
}

/**
 * Every write on a departure or one of its parts changes what the detail shows (the parts, the checklist, the seats)
 * and what the list shows: both are refreshed. Writes that answer the whole detail put it in the cache at once.
 */
function useDepartureWrite<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>, isDetail = false) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      if (isDetail) {
        const detail = result as unknown as DepartureDetail;
        queryClient.setQueryData(departureKey(detail.id), detail);
      }
      return queryClient.invalidateQueries({ queryKey: ['departures'] });
    },
  });
}

export function useCreateDeparture() {
  return useDepartureWrite((input: DepartureInput) => api.post<DepartureDetail>('/departures', input), true);
}

export function useUpdateDeparture(id: string) {
  return useDepartureWrite((patch: Partial<DepartureInput>) => api.patch<DepartureDetail>(`/departures/${id}`, patch), true);
}

export function useDeleteDeparture(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.del<{ ok: true }>(`/departures/${id}`),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: departureKey(id) });
      return queryClient.invalidateQueries({ queryKey: ['departures', 'list'] });
    },
  });
}

export function useChangeStatus(id: string) {
  return useDepartureWrite((body: { to: DepartureStatus; reason?: string }) => api.post<DepartureDetail>(`/departures/${id}/status`, body), true);
}

export function useDuplicateDeparture(id: string) {
  return useDepartureWrite((body: { code: string; departs_on: string; title?: string }) => api.post<DepartureDetail>(`/departures/${id}/duplicate`, body), true);
}

export function useRescheduleDeparture(id: string) {
  return useDepartureWrite((body: { departs_on: string }) => api.post<DepartureDetail>(`/departures/${id}/reschedule`, body), true);
}

// ── Parts ──
/** Add (no partId), change or delete one tier, stay, flight, extra or staff assignment. */
function usePart<TInput, TRow>(departureId: string, part: 'tiers' | 'stays' | 'flights' | 'extras' | 'staff') {
  const base = `/departures/${departureId}/${part}`;
  const save = useDepartureWrite(({ partId, input }: { partId?: string; input: Partial<TInput> }) => (partId === undefined ? api.post<TRow>(base, input) : api.patch<TRow>(`${base}/${partId}`, input)));
  const remove = useDepartureWrite((partId: string) => api.del<{ ok: true }>(`${base}/${partId}`));
  return { save, remove };
}

export const useTiers = (departureId: string) => usePart<TierInput, Tier>(departureId, 'tiers');
export const useStays = (departureId: string) => usePart<StayInput, Stay>(departureId, 'stays');
export const useFlights = (departureId: string) => usePart<FlightInput, Flight>(departureId, 'flights');
export const useExtras = (departureId: string) => usePart<ExtraInput, Extra>(departureId, 'extras');
export const useStaff = (departureId: string) => usePart<StaffInput, Staff>(departureId, 'staff');

export function useReorderStays(departureId: string) {
  return useDepartureWrite((ids: string[]) => api.post<{ items: Stay[] }>(`/departures/${departureId}/stays/reorder`, { ids }));
}

export function useSavePrices(departureId: string) {
  return useDepartureWrite((cells: PriceCell[]) => api.put<PriceGrid>(`/departures/${departureId}/prices`, { cells }));
}

export function useSaveInventory(departureId: string) {
  return useDepartureWrite((items: InventoryLineInput[]) => api.put<{ items: InventoryLine[] }>(`/departures/${departureId}/inventory`, { items }));
}

// ── Booking files on the departure (bookings module: GET /bookings?departure_id=) ──
export interface BookingListItem {
  id: string;
  ref: string;
  kind: BookingKind;
  status: BookingStatus;
  currency: string;
  total_minor: number;
  created_at: string;
  option_expires_at: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  sales_user_name: string | null;
  pax_count: number;
  paid_minor: number;
  balance_minor: number;
}

export interface BookingFilters {
  q: string;
  status: BookingStatus | '';
  limit: number;
  offset: number;
}

export function useDepartureBookings(departureId: string, filters: BookingFilters, enabled: boolean) {
  return useQuery({
    queryKey: ['departures', 'bookings', departureId, filters],
    queryFn: ({ signal }) => api.get<ListResult<BookingListItem>>('/bookings', { query: { departure_id: departureId, ...filters }, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

// ── Pickers: records of other modules, read through their list endpoints ──
export interface SupplierOption {
  id: string;
  name: string;
  city: string | null;
  iata_code: string | null;
}

export function loadSuppliers(kind: 'saudi_umrah_company' | 'airline') {
  return (q: string, signal: AbortSignal) => api.get<ListResult<SupplierOption>>('/suppliers', { query: { q, kind, active: true, limit: 20 }, signal }).then((list) => list.items);
}

export interface ContractOption {
  id: string;
  supplier_id: string;
  kind: SupplierContractKind;
  reference: string | null;
  season_label: string | null;
  starts_on: string | null;
  ends_on: string | null;
  status: string;
  supplier_name: string;
}

/** Nusuk contracts that are active and cover the departure day, of one Saudi company when it is already chosen. */
export function loadNusukContracts(validOn: string, supplierId: string | null) {
  return (q: string, signal: AbortSignal) =>
    api
      .get<ListResult<ContractOption>>('/supplier-contracts', { query: { q, kind: 'nusuk_agent', valid_on: validOn, supplier_id: supplierId, limit: 20 }, signal })
      .then((list) => list.items);
}

export interface HotelOption {
  id: string;
  name: string;
  city: string;
  stars: number | null;
  distance_m: number | null;
}

export function loadHotels(q: string, signal: AbortSignal) {
  return api.get<ListResult<HotelOption>>('/hotels', { query: { q, active: true, limit: 20 }, signal }).then((list) => list.items);
}

export interface ServiceOption {
  id: string;
  code: string | null;
  name: string;
  kind: ServiceKind;
  currency: string;
  default_price_minor: number | null;
}

export function loadServices(q: string, signal: AbortSignal) {
  return api.get<ListResult<ServiceOption>>('/services', { query: { q, active: true, limit: 20 }, signal }).then((list) => list.items);
}

export interface PersonOption {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
}

export function loadPersons(q: string, signal: AbortSignal) {
  return api.get<ListResult<PersonOption>>('/persons', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

export interface UserOption {
  id: string;
  full_name: string;
  is_active: boolean;
}

/** Names of the agency's active users (GET /users/directory is open to every signed-in user). */
export function useUserDirectory(enabled: boolean) {
  return useQuery({
    queryKey: ['departures', 'user-directory'],
    queryFn: ({ signal }) => api.get<ListResult<UserOption>>('/users/directory', { signal }).then((list) => list.items),
    staleTime: 5 * 60_000,
    enabled,
  });
}
