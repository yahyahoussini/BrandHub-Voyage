// The departure-day requests, typed from what apps/server/src/modules/field answers (field.ts, rollcalls.ts). Query
// keys start with the module id; every write refreshes the page of the departure.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../core/api';

export type HandoverItem = 'badge' | 'luggage_tags' | 'booklet' | 'evisa_copy' | 'ticket' | 'insurance_certificate' | 'kit' | 'other';
export const HANDOVER_ITEMS: HandoverItem[] = ['badge', 'luggage_tags', 'booklet', 'evisa_copy', 'ticket', 'insurance_certificate', 'kit', 'other'];
export type AttendanceStatus = 'present' | 'absent' | 'excused';
export type RollCallKind = 'airport' | 'bus' | 'hotel' | 'other';
export type MarkStatus = 'waiting' | 'here' | 'absent';
export type PermitKind = 'rawdah' | 'umrah';
export type PassportHolder = 'agency' | 'partner' | 'guide' | 'customer' | 'lost';

export interface FieldDeparture {
  id: string;
  code: string;
  title: string;
  title_ar: string | null;
  kind: string;
  status: string;
  departs_on: string;
  returns_on: string;
  meeting_point: string | null;
}

export interface FieldStay {
  id: string;
  seq: number;
  city: string;
  check_in: string;
  check_out: string;
  hotel_name: string | null;
}

export interface FieldGroup {
  id: string;
  name: string;
  name_ar: string | null;
}

export interface FieldBus {
  id: string;
  label: string;
  label_ar: string | null;
  stay_id: string | null;
  capacity: number;
}

/** A traveller as the guide needs them: names, file, group, phones, rooms, bus seats and who holds the passport. */
export interface FieldTraveller {
  id: string;
  person_id: string;
  booking_id: string;
  booking_ref: string;
  pax_type: string;
  is_lead: boolean;
  sex: string | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  group_id: string | null;
  group_name: string | null;
  group_name_ar: string | null;
  phone: string | null;
  /** The booking's customer's phone, when the customer is someone else (a child has no phone of their own). */
  file_phone: string | null;
  file_contact: string | null;
  stay_ids: string[];
  rooms: { stay_id: string; room: string; floor: string | null; plan_status: string }[];
  rides: { bus_id: string; seat_no: number | null; stay_id: string | null }[];
  passport: { holder: PassportHolder; last_action: string; last_at: string } | null;
}

export interface Meeting {
  id: string;
  departure_id: string;
  meeting_date: string;
  meeting_time: string;
  place: string;
  notes: string | null;
  present: number;
  absent: number;
  excused: number;
}

export interface Attendance {
  meeting_id: string;
  traveller_id: string;
  status: AttendanceStatus;
  marked_at: string;
  marked_by_name: string | null;
}

export interface Handover {
  id: string;
  traveller_id: string;
  item: HandoverItem;
  label: string | null;
  note: string | null;
  handed_at: string;
  handed_by_name: string | null;
}

export interface Permit {
  id: string;
  traveller_id: string;
  kind: PermitKind;
  slot_date: string;
  slot_time: string;
  end_time: string | null;
  reference: string | null;
  notes: string | null;
}

export interface RollCallSummary {
  id: string;
  kind: RollCallKind;
  label: string;
  bus_id: string | null;
  started_at: string;
  closed_at: string | null;
  started_by_name: string | null;
  expected: number;
  here: number;
  absent: number;
}

export interface RollCallEntry {
  traveller_id: string;
  status: MarkStatus;
  marked_at: string | null;
  marked_by_name: string | null;
  sort_order: number;
  booking_ref: string;
  pax_type: string;
  is_lead: boolean;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  phone: string | null;
  file_phone: string | null;
  file_contact: string | null;
  group_name: string | null;
  group_name_ar: string | null;
  seat_no: number | null;
}

export interface RollCall extends RollCallSummary {
  departure_id: string;
  closed_by_name: string | null;
  entries: RollCallEntry[];
}

export interface FieldPageData {
  departure: FieldDeparture;
  stays: FieldStay[];
  groups: FieldGroup[];
  buses: FieldBus[];
  travellers: FieldTraveller[];
  meetings: Meeting[];
  attendance: Attendance[];
  handovers: Handover[];
  roll_calls: RollCallSummary[];
  permits: Permit[];
  can_write: boolean;
}

// ── Requests ──

export const fieldKey = (departureId: string) => ['field', 'page', departureId] as const;
export const rollCallKey = (id: string) => ['field', 'roll-call', id] as const;

export function useFieldPage(departureId: string) {
  return useQuery({
    queryKey: fieldKey(departureId),
    queryFn: ({ signal }) => api.get<FieldPageData>(`/departures/${departureId}/field`, { signal }),
  });
}

export function useRollCall(id: string) {
  return useQuery({
    queryKey: rollCallKey(id),
    queryFn: ({ signal }) => api.get<RollCall>(`/roll-calls/${id}`, { signal }),
  });
}

function useFieldWrite<TInput, TResult>(departureId: string, mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: fieldKey(departureId) }),
  });
}

export interface MeetingInput {
  meeting_date: string;
  meeting_time: string;
  place: string;
  notes: string | null;
}

export function useSaveMeeting(departureId: string) {
  return useFieldWrite(departureId, ({ id, ...input }: MeetingInput & { id?: string }) =>
    id ? api.patch<Meeting>(`/departures/${departureId}/meetings/${id}`, input) : api.post<Meeting>(`/departures/${departureId}/meetings`, input),
  );
}

export function useDeleteMeeting(departureId: string) {
  return useFieldWrite(departureId, (id: string) => api.del<{ ok: true }>(`/departures/${departureId}/meetings/${id}`));
}

export function useMarkAttendance(departureId: string) {
  return useFieldWrite(departureId, ({ meetingId, marks }: { meetingId: string; marks: { traveller_id: string; status: AttendanceStatus | null }[] }) =>
    api.put<Meeting & { changed: number }>(`/departures/${departureId}/meetings/${meetingId}/attendance`, { marks }),
  );
}

export interface HandoverResult {
  handed: number;
  already_handed: { traveller_id: string; name: string }[];
  items: Handover[];
}

export function useHandOver(departureId: string) {
  return useFieldWrite(departureId, (input: { traveller_ids: string[]; item: HandoverItem; label: string | null; note: string | null }) =>
    api.post<HandoverResult>(`/departures/${departureId}/handovers`, input),
  );
}

export function useCancelHandover(departureId: string) {
  return useFieldWrite(departureId, ({ id, reason }: { id: string; reason: string | null }) =>
    api.post<{ ok: true }>(`/departures/${departureId}/handovers/${id}/cancel`, { reason }),
  );
}

export interface RollCallInput {
  kind: RollCallKind;
  label: string;
  bus_id: string | null;
  stay_id: string | null;
  group_id: string | null;
}

export function useStartRollCall(departureId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RollCallInput) => api.post<RollCall>(`/departures/${departureId}/roll-calls`, input),
    onSuccess: (call) => {
      queryClient.setQueryData(rollCallKey(call.id), call);
      return queryClient.invalidateQueries({ queryKey: fieldKey(departureId) });
    },
  });
}

export interface QueuedMark {
  traveller_id: string;
  status: MarkStatus;
  /** When the guide tapped, sent with the mark so a late delivery keeps the real time. */
  at: string;
}

export type MarksResult = RollCall & { changed: number; kept_newer: string[] };

export function sendMarks(id: string, marks: QueuedMark[]): Promise<MarksResult> {
  return api.post<MarksResult>(`/roll-calls/${id}/marks`, { marks });
}

export function useCloseRollCall(departureId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<RollCall>(`/roll-calls/${id}/close`, {}),
    onSuccess: (call) => {
      queryClient.setQueryData(rollCallKey(call.id), call);
      return queryClient.invalidateQueries({ queryKey: fieldKey(departureId) });
    },
  });
}

export interface PermitInput {
  kind: PermitKind;
  slot_date: string;
  slot_time: string;
  end_time: string | null;
  reference: string | null;
  notes: string | null;
}

export function useRecordPermits(departureId: string) {
  return useFieldWrite(departureId, (input: PermitInput & { traveller_ids: string[] }) =>
    api.post<{ recorded: number; items: Permit[] }>(`/departures/${departureId}/permits`, input),
  );
}

export function useUpdatePermit(departureId: string) {
  return useFieldWrite(departureId, ({ id, ...input }: PermitInput & { id: string }) => api.patch<Permit>(`/departures/${departureId}/permits/${id}`, input));
}

export function useDeletePermit(departureId: string) {
  return useFieldWrite(departureId, (id: string) => api.del<{ ok: true }>(`/departures/${departureId}/permits/${id}`));
}
