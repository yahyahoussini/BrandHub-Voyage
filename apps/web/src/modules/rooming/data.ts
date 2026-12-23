// The rooming requests, typed from what apps/server/src/modules/rooming answers (board.ts, plans.ts, list.ts,
// requests.ts). Query keys start with the module id; every write refreshes the board and the overview.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MealPlan, PaxType, RoomGenderTag, RoomingPlanStatus } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export type Sex = 'M' | 'F';

export interface RoomingDeparture {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  status: string;
  departs_on: string;
  returns_on: string;
}

export interface Stay {
  id: string;
  seq: number;
  city: string;
  check_in: string;
  check_out: string;
  nights: number;
  meal_plan: MealPlan | null;
  tier_id: string | null;
  tier_code: string | null;
  hotel_id: string | null;
  hotel_name: string | null;
}

export interface PlanSummary {
  id: string;
  stay_id: string;
  version: number;
  status: RoomingPlanStatus;
  created_at: string;
  published_at: string | null;
  published_by: string | null;
  sent_at: string | null;
  sent_by: string | null;
}

export interface Counts {
  travellers: number;
  placed: number;
  unplaced: number;
  gone: number;
  rooms: number;
  rooms_used: number;
  beds: number;
  beds_used: number;
  blocking: number;
  warnings: number;
}

export interface InventoryLine {
  capacity: number;
  rooms: number;
  used: number;
  held: number | null;
  over: boolean;
}

export interface StaySummary {
  stay: Stay;
  current_plan: PlanSummary | null;
  published_plan: PlanSummary | null;
  versions: PlanSummary[];
  counts: Counts;
  inventory: InventoryLine[];
  can_publish: boolean;
  changed_since_published: boolean;
  changes: { gone: string[]; missing: string[]; bed_changed: string[] } | null;
}

export interface Overview {
  departure: RoomingDeparture;
  stays: StaySummary[];
}

export type ViolationCode =
  | 'over_capacity'
  | 'traveller_gone'
  | 'sex_unknown'
  | 'gender_tag'
  | 'mixed_sex'
  | 'child_without_family'
  | 'apart_request'
  | 'occupancy_mismatch'
  | 'underfilled'
  | 'together_request'
  | 'inventory_exceeded';

export interface Violation {
  code: ViolationCode;
  level: 'blocking' | 'warning';
  overridable: boolean;
  overridden: boolean;
  blocks_publish: boolean;
  room_id: string | null;
  traveller_ids: string[];
  message: string;
  details?: Record<string, unknown>;
}

export interface FamilyTie {
  traveller_id: string;
  relation: string;
}

export interface Traveller {
  traveller_id: string;
  person_id: string;
  booking_id: string;
  booking_ref: string;
  name: string;
  name_ar: string | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  sex: Sex | null;
  birth_date: string | null;
  age: number | null;
  pax_type: PaxType;
  occupancy: number;
  share_group: string | null;
  is_lead: boolean;
  uses_bed: boolean;
  family: FamilyTie[];
}

export interface Override {
  reason: string;
  by: string | null;
  by_name: string | null;
  at: string;
  codes: string[];
}

export interface Occupant extends Traveller {
  assignment_id: string;
  gone: boolean;
  override: Override | null;
}

export interface Room {
  id: string;
  plan_id: string;
  label: string;
  capacity: number;
  gender_tag: RoomGenderTag | null;
  gender_tag_auto: boolean;
  hotel_room_no: string | null;
  floor: string | null;
  is_frozen: boolean;
  notes: string | null;
  sort_order: number;
  auto_made: boolean;
  auto_reason: string | null;
  beds_used: number;
  beds_free: number;
  occupants: Occupant[];
  violations: Violation[];
}

export interface UnplacedGroup {
  booking_id: string;
  booking_ref: string;
  share_group: string | null;
  travellers: Traveller[];
}

export interface PlanDetail {
  id: string;
  departure_id: string;
  stay_id: string;
  version: number;
  status: RoomingPlanStatus;
  notes: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  published_at: string | null;
  published_by: string | null;
  published_by_name: string | null;
  sent_at: string | null;
  sent_by: string | null;
  sent_by_name: string | null;
  inventory_override_reason: string | null;
  inventory_override_by: string | null;
  inventory_override_by_name: string | null;
  inventory_override_at: string | null;
}

export interface Board {
  plan: PlanDetail;
  stay: Stay;
  departure: RoomingDeparture;
  editable: boolean;
  is_live: boolean;
  rooms: Room[];
  unplaced: UnplacedGroup[];
  violations: Violation[];
  counts: Counts;
  inventory: InventoryLine[];
  can_publish: boolean;
}

export type AutoCode = 'sex_unknown' | 'child_without_family' | 'mixed_group' | 'no_room_fits';

export interface AutoProposal {
  mode: 'all' | 'unplaced';
  placed: number;
  rooms_created: number;
  cleared: { placements: number; rooms: number };
  rooms: Array<{ room_id: string; label: string; capacity: number; created: boolean; traveller_ids: string[]; reason: string; flags: string[] }>;
  unplaced: Array<{ traveller_id: string; name: string; booking_ref: string; code: AutoCode; reason: string }>;
}

export interface ShareRequest {
  id: string;
  departure_id: string;
  traveller_a: string;
  traveller_b: string;
  traveller_a_name: string;
  traveller_b_name: string;
  booking_a_ref: string;
  booking_b_ref: string;
  kind: 'together' | 'apart';
  note: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
}

export interface ListOccupant {
  traveller_id: string;
  person_id: string;
  booking_ref: string;
  name: string;
  name_ar: string | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  sex: Sex | null;
  birth_date: string | null;
  nationality: string | null;
  passport_number: string | null;
  passport_expires_on: string | null;
  pax_type: PaxType;
  uses_bed: boolean;
  is_lead: boolean;
}

export interface RoomingList {
  plan: { id: string; version: number; status: RoomingPlanStatus; published_at: string | null; sent_at: string | null; notes: string | null };
  departure: { id: string; code: string; title: string; title_ar?: string | null; departs_on: string; returns_on: string };
  stay: { id: string; seq: number; city: string; hotel_id: string | null; hotel_name: string | null; check_in: string; check_out: string; nights: number; meal_plan: MealPlan | null };
  rooms: Array<{ room_id: string; label: string; hotel_room_no: string | null; floor: string | null; capacity: number; gender_tag: RoomGenderTag | null; notes: string | null; occupants: ListOccupant[] }>;
  totals: { rooms: number; travellers: number; beds_used: number; men: number; women: number; by_size: Array<{ capacity: number; rooms: number }> };
}

/** The agency row of GET /agency, as far as a letterhead needs it. */
export interface AgencyIdentity {
  trade_name: string;
  legal_name: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  licence_type: string | null;
  licence_no: string | null;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  patente: string | null;
  cnss: string | null;
  logo_attachment_id: string | null;
  settings?: { document_footer?: string | null } | null;
}

// ── Reads ──

export function useOverview(departureId: string | undefined) {
  return useQuery({
    queryKey: ['rooming', 'overview', departureId],
    queryFn: ({ signal }) => api.get<Overview>(`/departures/${departureId}/rooming`, { signal }),
    enabled: departureId !== undefined,
  });
}

export function useBoard(planId: string | null | undefined) {
  return useQuery({
    queryKey: ['rooming', 'board', planId],
    queryFn: ({ signal }) => api.get<Board>(`/rooming-plans/${planId}`, { signal }),
    enabled: typeof planId === 'string',
  });
}

export function useShareRequests(departureId: string | undefined) {
  return useQuery({
    queryKey: ['rooming', 'share-requests', departureId],
    queryFn: ({ signal }) => api.get<ListResult<ShareRequest>>(`/departures/${departureId}/share-requests`, { signal }),
    enabled: departureId !== undefined,
  });
}

export function useRoomingList(planId: string | undefined) {
  return useQuery({
    queryKey: ['rooming', 'list', planId],
    queryFn: ({ signal }) => api.get<RoomingList>(`/rooming-plans/${planId}/list`, { signal }),
    enabled: planId !== undefined,
  });
}

export function useAgencyIdentity() {
  return useQuery({
    queryKey: ['rooming', 'agency'],
    queryFn: ({ signal }) => api.get<AgencyIdentity>('/agency', { signal }),
    staleTime: 5 * 60_000,
  });
}

export async function downloadCsv(planId: string): Promise<{ blob: Blob; filename: string | null }> {
  return api.download(`/rooming-plans/${planId}/list`, { query: { format: 'csv' } });
}

// ── Writes ──

/** Every write of the module can change the board, the overview of the stays and the lists: they are all refreshed. */
function useRoomingMutation<TInput, TOutput>(run: (input: TInput) => Promise<TOutput>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rooming'] }),
  });
}

export const useCreatePlan = (departureId: string) =>
  useRoomingMutation((input: { stay_id: string; copy_from_plan_id?: string | null }) => api.post<Board>(`/departures/${departureId}/rooming/plans`, input));

export const useSync = (departureId: string) =>
  useRoomingMutation(() => api.post<{ removed: number; stale_plans: Array<{ plan_id: string; stay_id: string; city: string; version: number }>; work_item_id: string | null }>(`/departures/${departureId}/rooming/sync`));

export type PlanAction = 'publish' | 'send-to-hotel' | 'lock' | 'unlock';

export const usePlanAction = () => useRoomingMutation(({ planId, action }: { planId: string; action: PlanAction }) => api.post<Board>(`/rooming-plans/${planId}/${action}`));

export const useDeletePlan = () => useRoomingMutation((planId: string) => api.del<{ ok: true }>(`/rooming-plans/${planId}`));

export const useInventoryOverride = () =>
  useRoomingMutation(({ planId, reason }: { planId: string; reason: string | null }) => api.post<Board>(`/rooming-plans/${planId}/inventory-override`, { reason }));

export const useAuto = () => useRoomingMutation(({ planId, mode }: { planId: string; mode: 'all' | 'unplaced' }) => api.post<Board & { proposal: AutoProposal }>(`/rooming-plans/${planId}/auto`, { mode }));

export interface NewRooms {
  capacity: number;
  count: number;
  label?: string;
  gender_tag?: RoomGenderTag | null;
}

export const useAddRooms = () => useRoomingMutation(({ planId, rooms }: { planId: string; rooms: NewRooms }) => api.post<{ rooms: Room[] }>(`/rooming-plans/${planId}/rooms`, rooms));

export interface RoomPatch {
  label?: string;
  capacity?: number;
  gender_tag?: RoomGenderTag | null;
  hotel_room_no?: string | null;
  floor?: string | null;
  is_frozen?: boolean;
  notes?: string | null;
}

export const useUpdateRoom = () => useRoomingMutation(({ roomId, patch }: { roomId: string; patch: RoomPatch }) => api.patch<{ rooms: Room[] }>(`/rooms/${roomId}`, patch));

export const useDeleteRoom = () => useRoomingMutation((roomId: string) => api.del<{ ok: true }>(`/rooms/${roomId}`));

/** Placing someone: `assign` for a traveller without a room, `move` for one already placed. */
export interface Placement {
  planId: string;
  kind: 'assign' | 'move';
  traveller_id: string;
  room_id: string;
  override_reason?: string;
}

export const usePlace = () =>
  useRoomingMutation(({ planId, kind, ...body }: Placement) => api.post<{ rooms: Room[] }>(`/rooming-plans/${planId}/${kind}`, body));

export const useUnassign = () => useRoomingMutation(({ planId, traveller_id }: { planId: string; traveller_id: string }) => api.post<{ rooms: Room[] }>(`/rooming-plans/${planId}/unassign`, { traveller_id }));

export const useOverride = () =>
  useRoomingMutation(({ planId, traveller_id, reason }: { planId: string; traveller_id: string; reason: string | null }) => api.post<{ rooms: Room[] }>(`/rooming-plans/${planId}/override`, { traveller_id, reason }));

export const useAddShareRequest = (departureId: string) =>
  useRoomingMutation((input: { traveller_a: string; traveller_b: string; kind: 'together' | 'apart'; note: string | null }) => api.post<ShareRequest>(`/departures/${departureId}/share-requests`, input));

export const useDeleteShareRequest = (departureId: string) => useRoomingMutation((requestId: string) => api.del<{ ok: true }>(`/departures/${departureId}/share-requests/${requestId}`));
