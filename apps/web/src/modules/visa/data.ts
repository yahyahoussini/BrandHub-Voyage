// The visa module's requests, typed from what apps/server/src/modules/visa answers (cases.ts, checks.ts, travel.ts, sync.ts).
// Query keys start with 'visa'; every write invalidates them all, since a move shows up in the board, the lists and the case.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DepartureKind, DepartureStatus, DocumentCheckStatus, VisaStatus } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export type VisaKind = 'umrah' | 'tourist' | 'schengen' | 'transit' | 'other';
export const VISA_KINDS: readonly VisaKind[] = ['umrah', 'tourist', 'schengen', 'transit', 'other'];

export type WarningCode = 'enter_by_before_departure' | 'stay_exceeds_visa' | 'visa_deadline_near';

export interface CaseWarning {
  code: WarningCode;
  message: string;
}

/** A visa case as GET /visa-cases and /departures/:id/visas answer it (caseOut in cases.ts). */
export interface VisaCase {
  id: string;
  booking_traveller_id: string;
  departure_id: string | null;
  kind: VisaKind;
  destination_country: string | null;
  status: VisaStatus;
  supplier_id: string | null;
  supplier_name: string | null;
  application_ref: string | null;
  submitted_on: string | null;
  decided_on: string | null;
  visa_no: string | null;
  issued_on: string | null;
  enter_by: string | null;
  max_stay_days: number | null;
  entered_on: string | null;
  exited_on: string | null;
  rejection_reason: string | null;
  fee_minor: number | null;
  fee_currency: string;
  notes: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  cancel_source: 'user' | 'sync' | null;
  created_at: string;
  updated_at: string;
  travel_start: string | null;
  travel_end: string | null;
  departure: { id: string; code: string; title: string; kind: DepartureKind; status: DepartureStatus; visa_deadline: string | null } | null;
  traveller: {
    id: string;
    person_id: string;
    booking_id: string;
    booking_ref: string;
    pax_type: string;
    is_live: boolean;
    first_name: string | null;
    last_name: string | null;
    first_name_ar: string | null;
    last_name_ar: string | null;
    sex: string | null;
    birth_date: string | null;
    nationality: string | null;
    phone: string | null;
    passport_no: string | null;
    passport_expires_on: string | null;
  };
  warnings: CaseWarning[];
}

export type ChainGap =
  | 'saudi_company_missing'
  | 'saudi_company_wrong_kind'
  | 'saudi_company_inactive'
  | 'nusuk_contract_missing'
  | 'nusuk_contract_wrong_kind'
  | 'nusuk_contract_other_company'
  | 'nusuk_contract_not_active'
  | 'nusuk_contract_not_covering_dates';

export interface Chain {
  ok: boolean;
  missing: ChainGap[];
  saudi_company: { id: string; name: string; licence_no: string | null; is_active: boolean } | null;
  nusuk_contract: { id: string; reference: string | null; season_label: string | null; starts_on: string | null; ends_on: string | null; status: string } | null;
}

/** GET /departures/:id/visas */
export interface DepartureVisas {
  departure: {
    id: string;
    code: string;
    title: string;
    kind: DepartureKind;
    status: DepartureStatus;
    departs_on: string;
    returns_on: string;
    visa_deadline: string | null;
    days_to_visa_deadline: number | null;
  };
  chain: Chain | null;
  counts: Record<VisaStatus, number>;
  total: number;
  not_submitted: number;
  travellers_without_case: number;
  warnings: { code: WarningCode; message: string; count: number; visa_case_ids: string[] }[];
  items: VisaCase[];
}

export interface AutoHint {
  document_kind: string;
  present: boolean;
  person_document_id: string | null;
  number: string | null;
  expires_on: string | null;
  required_until: string | null;
  valid: boolean;
  reason: 'not_on_file' | 'no_expiry_date' | 'expires_too_soon' | null;
}

export interface Requirement {
  id: string;
  code: string;
  label: string;
  label_ar: string | null;
  document_kind: string | null;
  applies_to: string;
  is_mandatory: boolean;
  min_validity_months: number | null;
  sort_order: number;
}

export interface ChecklistItem {
  id: string | null;
  booking_traveller_id: string;
  requirement_id: string;
  status: DocumentCheckStatus;
  person_document_id: string | null;
  note: string | null;
  checked_by: string | null;
  checked_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  requirement: Requirement;
  auto: AutoHint | null;
}

export interface Completeness {
  mandatory_total: number;
  mandatory_done: number;
  complete: boolean;
  blocking: { requirement_id: string; code: string; label: string; status: DocumentCheckStatus }[];
}

/** GET /departures/:id/documents (only what the visa screens read). */
export interface DocumentsBoard {
  departure: { id: string; documents_deadline: string | null; days_to_documents_deadline: number | null };
  requirements: (Requirement & { applies_to_count: number; counts: Record<DocumentCheckStatus, number> })[];
  travellers: { traveller_id: string; booking_id: string; cells: (ChecklistItem | null)[]; completeness: Completeness }[];
  totals: { travellers: number; complete: number; incomplete: number; mandatory_total: number; mandatory_done: number; percent: number };
}

/** GET /travellers/:id/document-checks */
export interface TravellerChecklist {
  traveller: { id: string; booking_id: string; booking_ref: string; is_live: boolean };
  items: ChecklistItem[];
  total: number;
  completeness: Completeness;
}

export interface SyncResult {
  travellers: number;
  checks_created: number;
  checks_removed: number;
  visa_cases_created: number;
  visa_cases_reopened: number;
  visa_cases_cancelled: number;
  visa_cases_to_cancel: number;
}

export interface AutoVerifyResult {
  received: number;
  checks: { id: string }[];
  not_valid: { id: string; reason: string }[];
}

/** The fields a move may carry (FIELDS_FOR in cases.ts). */
export interface MoveFields {
  reason?: string | null;
  application_ref?: string | null;
  submitted_on?: string | null;
  visa_no?: string | null;
  issued_on?: string | null;
  decided_on?: string | null;
  enter_by?: string | null;
  max_stay_days?: number | null;
}

export interface BulkMoveInput extends Omit<MoveFields, 'visa_no'> {
  ids: string[];
  to: VisaStatus;
  visa_numbers?: Record<string, string>;
  application_refs?: Record<string, string>;
}

export interface BulkMoveResult {
  to: VisaStatus;
  changed: number;
  unchanged: string[];
  items: VisaCase[];
}

export interface CasePatch {
  application_ref?: string | null;
  submitted_on?: string | null;
  decided_on?: string | null;
  visa_no?: string | null;
  issued_on?: string | null;
  enter_by?: string | null;
  max_stay_days?: number | null;
  fee_minor?: number | null;
  notes?: string | null;
}

export interface CaseFilters {
  q: string;
  status: VisaStatus | '';
  kind: VisaKind | '';
  limit: number;
  offset: number;
}

/** One departure of GET /visa-progress (progress.ts): where its requests stand against its deadline. */
export interface ProgressRow {
  departure: {
    id: string;
    code: string;
    title: string;
    title_ar: string | null;
    kind: DepartureKind;
    status: DepartureStatus;
    departs_on: string;
    returns_on: string;
    visa_deadline: string | null;
    /** Counted by the server on the agency's day: negative once the deadline has passed. */
    days_to_visa_deadline: number | null;
  };
  counts: Record<VisaStatus, number>;
  total: number;
  not_submitted: number;
  travellers_without_case: number;
  /** Only for an Umrah group: whether its company and Nusuk contract hold. */
  chain: { ok: boolean; missing: ChainGap[] } | null;
}

export interface VisaProgress extends ListResult<ProgressRow> {
  /** The agency's day the server counted from. */
  today: string;
}

export interface ProgressFilters {
  q: string;
  kind: DepartureKind | '';
  limit: number;
  offset: number;
}

const KEY = 'visa';

/** Departures still being prepared or on the way, nearest first, each with its requests by stage: one request for the page. */
export function useVisaProgress(filters: ProgressFilters) {
  return useQuery({
    queryKey: [KEY, 'progress', filters],
    queryFn: ({ signal }) => api.get<VisaProgress>('/visa-progress', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useDepartureVisas(id: string | undefined) {
  return useQuery({
    queryKey: [KEY, 'board', id],
    queryFn: ({ signal }) => api.get<DepartureVisas>(`/departures/${id}/visas`, { signal }),
    enabled: id !== undefined,
  });
}

export function useDocumentsBoard(id: string | undefined) {
  return useQuery({
    queryKey: [KEY, 'documents', id],
    queryFn: ({ signal }) => api.get<DocumentsBoard>(`/departures/${id}/documents`, { signal }),
    enabled: id !== undefined,
  });
}

export function useVisaCases(filters: CaseFilters) {
  return useQuery({
    queryKey: [KEY, 'cases', filters],
    queryFn: ({ signal }) => api.get<ListResult<VisaCase>>('/visa-cases', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useVisaCase(id: string | null) {
  return useQuery({
    queryKey: [KEY, 'case', id],
    queryFn: ({ signal }) => api.get<VisaCase>(`/visa-cases/${id}`, { signal }),
    enabled: id !== null,
  });
}

export function useTravellerChecklist(travellerId: string | undefined) {
  return useQuery({
    queryKey: [KEY, 'checklist', travellerId],
    queryFn: ({ signal }) => api.get<TravellerChecklist>(`/travellers/${travellerId}/document-checks`, { signal }),
    enabled: travellerId !== undefined,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [KEY] });
}

export function useMoveCase(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: MoveFields & { to: VisaStatus }) => api.post<VisaCase>(`/visa-cases/${id}/status`, input),
    onSuccess: invalidate,
  });
}

export function useBulkMove(departureId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: BulkMoveInput) => api.post<BulkMoveResult>(`/departures/${departureId}/visas/bulk-status`, input),
    onSuccess: invalidate,
  });
}

export function usePatchCase(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (patch: CasePatch) => api.patch<VisaCase>(`/visa-cases/${id}`, patch),
    onSuccess: invalidate,
  });
}

export function useRecordTravel(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { which: 'entry'; entered_on: string | null } | { which: 'exit'; exited_on: string | null }) => {
      const { which, ...body } = input;
      return api.post<VisaCase>(`/visa-cases/${id}/${which}`, body);
    },
    onSuccess: invalidate,
  });
}

export function useCheckStatus() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; to: DocumentCheckStatus; note?: string | null }) => api.post<ChecklistItem>(`/document-checks/${id}/status`, body),
    onSuccess: invalidate,
  });
}

export function useSyncDeparture(departureId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<SyncResult>(`/departures/${departureId}/documents/sync`),
    onSuccess: invalidate,
  });
}

export function useAutoVerify(departureId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<AutoVerifyResult>(`/departures/${departureId}/documents/auto-verify`),
    onSuccess: invalidate,
  });
}
