// The visa module's requests, typed from what apps/server/src/modules/visa answers (cases.ts, checks.ts, travel.ts, sync.ts,
// evisa.ts, insurance.ts, appointments.ts, nusuk.ts).
// Query keys start with 'visa'; every write invalidates them all, since a move shows up in the board, the lists and the case.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DepartureKind, DepartureStatus, DocumentCheckStatus, PassportAction, VisaStatus } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export type VisaKind = 'umrah' | 'tourist' | 'schengen' | 'transit' | 'other';
export const VISA_KINDS: readonly VisaKind[] = ['umrah', 'tourist', 'schengen', 'transit', 'other'];

export type WarningCode = 'enter_by_before_departure' | 'stay_exceeds_visa' | 'visa_deadline_near' | 'evisa_missing';

/** A file the visa module keeps (an e-visa, an insurance certificate): fileOut in stored.ts. */
export interface StoredFile {
  attachment_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
}

/** The server refuses more than 10 MB (MAX_FILE_BYTES in stored.ts). */
export const MAX_VISA_FILE_BYTES = 10 * 1024 * 1024;
export const VISA_FILE_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp';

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
  departure: { id: string; code: string; title: string; title_ar?: string | null; kind: DepartureKind; status: DepartureStatus; visa_deadline: string | null } | null;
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
  /** The e-visa kept on the case, once the request is submitted or the visa granted. */
  evisa: StoredFile | null;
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
    title_ar?: string | null;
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
  reason: AutoReason | null;
  /** The day the document was issued (for a vaccination: the day of the injection). */
  issued_on: string | null;
  /** 'meningitis': a vaccination for a trip to Saudi Arabia, read with the Saudi rule. */
  rule: 'meningitis' | null;
  /** Meningitis rule only: the last day the injection may be given. */
  vaccinate_by: string | null;
}

export type AutoReason = 'not_on_file' | 'no_expiry_date' | 'expires_too_soon' | 'no_vaccination_date' | 'vaccinated_too_late' | 'vaccination_expired';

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

// ── Passports in custody (passports.ts) ──
export type PassportHolder = 'agency' | 'partner' | 'guide' | 'customer' | 'lost' | 'none';
export const PASSPORT_HOLDERS: readonly PassportHolder[] = ['agency', 'partner', 'guide', 'customer', 'lost', 'none'];

/** One row of GET /passports: a person and where their passport is. The traveller fields come with a departure only. */
export interface PassportRow {
  person_id: string;
  first_name: string | null;
  last_name: string | null;
  first_name_ar: string | null;
  last_name_ar: string | null;
  nationality: string | null;
  phone: string | null;
  holder: PassportHolder;
  last_action: PassportAction | null;
  last_at: string | null;
  counterparty: string | null;
  location: string | null;
  person_document_id: string | null;
  passport_no: string | null;
  passport_expires_on: string | null;
  booking_traveller_id: string | null;
  booking_id: string | null;
  booking_ref: string | null;
}

export interface PassportList extends ListResult<PassportRow> {
  /** One number per holder, whatever holder or place is filtered. */
  counts: Record<PassportHolder, number>;
  /** What each storage place holds, among the passports the agency has. `location: null`: no place written. */
  places: { location: string | null; n: number }[];
}

export interface PassportFilters {
  departure_id?: string;
  q: string;
  holder: PassportHolder | '';
  location: string;
  /** Held by the agency with no place written. */
  without_location: boolean;
  limit: number;
  offset: number;
}

/** One line of passport_custody, as moves and the person's history answer it. */
export interface CustodyLine {
  id: string;
  person_id: string;
  person_document_id: string | null;
  booking_traveller_id: string | null;
  batch_id: string | null;
  action: PassportAction;
  holder: PassportHolder;
  at: string;
  location: string | null;
  counterparty: string | null;
  user_id: string | null;
  user_name: string | null;
  note: string | null;
  first_name: string | null;
  last_name: string | null;
  passport_no: string | null;
  booking_ref: string | null;
}

export interface PassportMoveInput {
  /** One of the two: persons (the agency's list) or the travellers of a departure (the line keeps the booking file). */
  person_ids?: string[];
  traveller_ids?: string[];
  action: PassportAction;
  counterparty?: string;
  location?: string;
  note?: string;
}

export interface PassportMoveResult {
  action: PassportAction;
  holder: PassportHolder;
  batch_id: string;
  moved: number;
  ids: string[];
  items: CustodyLine[];
}

/** One hand-over of GET /passports/batches: everything recorded in one action. */
export interface PassportBatch {
  batch_id: string;
  action: PassportAction;
  holder: PassportHolder;
  at: string;
  total: number;
  counterparty: string | null;
  location: string | null;
  user_id: string | null;
  user_name: string | null;
  /** The first three names, "Last First". */
  names: string[];
}

export interface CustodyHistory {
  person: { id: string; first_name: string | null; last_name: string | null; first_name_ar: string | null; last_name_ar: string | null; phone: string | null };
  current: { holder: PassportHolder; last_action: PassportAction | null; last_at: string | null; counterparty: string | null; location: string | null };
  items: CustodyLine[];
  total: number;
}

/** GET /passports/slip: what the hand-over slip prints. */
export interface PassportSlip {
  agency: { legal_name: string | null; trade_name: string; licence_type: string | null; licence_no: string | null; city: string | null; address: string | null; phone: string | null; email: string | null };
  batch_id: string | null;
  action: PassportAction;
  direction: 'incoming' | 'outgoing';
  counterparty: string | null;
  location: string | null;
  date: string;
  handled_by: { id: string; full_name: string | null }[];
  passports: {
    passport_custody_id: string;
    person_id: string;
    first_name: string | null;
    last_name: string | null;
    first_name_ar: string | null;
    last_name_ar: string | null;
    nationality: string | null;
    passport_no: string | null;
    passport_expires_on: string | null;
    booking_ref: string | null;
    at: string;
    note: string | null;
  }[];
  total: number;
}

function passportQuery(filters: PassportFilters): Record<string, string | number> {
  const query: Record<string, string | number> = { limit: filters.limit, offset: filters.offset };
  if (filters.departure_id) query.departure_id = filters.departure_id;
  if (filters.q !== '') query.q = filters.q;
  if (filters.holder !== '') query.holder = filters.holder;
  if (filters.location !== '') query.location = filters.location;
  if (filters.without_location) query.without_location = '1';
  return query;
}

export function usePassports(filters: PassportFilters) {
  return useQuery({
    queryKey: [KEY, 'passports', filters],
    queryFn: ({ signal }) => api.get<PassportList>('/passports', { query: passportQuery(filters), signal }),
    placeholderData: keepPreviousData,
  });
}

/** The travellers of one file of a departure: the family whose passports move together. */
export function fetchFilePassports(departureId: string, bookingId: string): Promise<PassportList> {
  return api.get<PassportList>('/passports', { query: { departure_id: departureId, booking_id: bookingId, limit: 500 } });
}

export function usePassportBatches(departureId: string | undefined, limit: number) {
  return useQuery({
    queryKey: [KEY, 'passport-batches', departureId ?? null, limit],
    queryFn: ({ signal }) => api.get<ListResult<PassportBatch>>('/passports/batches', { query: departureId ? { departure_id: departureId, limit } : { limit }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useCustodyHistory(personId: string | null) {
  return useQuery({
    queryKey: [KEY, 'custody', personId],
    queryFn: ({ signal }) => api.get<CustodyHistory>(`/persons/${personId}/passport-custody`, { signal }),
    enabled: personId !== null,
  });
}

/** The slip of one hand-over (`batch`), or of lines picked by hand (`ids`, comma-separated). */
export function usePassportSlip(pick: { batch: string } | { ids: string } | null) {
  return useQuery({
    queryKey: [KEY, 'slip', pick],
    queryFn: ({ signal }) => api.get<PassportSlip>('/passports/slip', { query: { ...pick }, signal }),
    enabled: pick !== null,
  });
}

export function useMovePassports() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: PassportMoveInput) => api.post<PassportMoveResult>('/passports/moves', input),
    onSuccess: invalidate,
  });
}

/** The letterhead of printed documents (GET /agency, open to every signed-in user). */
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

export function useAgencyIdentity() {
  return useQuery({
    queryKey: [KEY, 'agency'],
    queryFn: ({ signal }) => api.get<AgencyIdentity>('/agency', { signal }),
    staleTime: 5 * 60_000,
  });
}

// ── Visa papers: e-visas (evisa.ts) ──

export type EvisaMatchStatus = 'attached' | 'already_attached' | 'already_has_evisa' | 'not_expected' | 'unmatched' | 'ambiguous';

/** One file of a bulk drop, as POST /departures/:id/visas/evisa-match answers it. */
export interface EvisaMatch {
  status: EvisaMatchStatus;
  matched_by: 'file_name' | 'content' | null;
  case: VisaCase | null;
  candidates: { visa_case_id: string; traveller: string; passport_no: string | null; kind: VisaKind }[];
  reason?: string | null;
}

export function useUploadEvisa(caseId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (file: File) => api.upload<VisaCase>(`/visa-cases/${caseId}/evisa`, file, { query: { file_name: file.name } }),
    onSuccess: invalidate,
  });
}

export function useRemoveEvisa(caseId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.del<VisaCase>(`/visa-cases/${caseId}/evisa`),
    onSuccess: invalidate,
  });
}

export function downloadEvisa(caseId: string) {
  return api.download(`/visa-cases/${caseId}/evisa`);
}

/** Sends one file of a bulk drop; the caller sends them one after the other and refreshes once at the end. */
export function matchEvisa(departureId: string, file: File, kind?: VisaKind): Promise<EvisaMatch> {
  return api.upload<EvisaMatch>(`/departures/${departureId}/visas/evisa-match`, file, { query: { file_name: file.name, kind } });
}

export function downloadEvisaZip(departureId: string) {
  return api.download(`/departures/${departureId}/visas/evisas.zip`);
}

export function useRefreshVisa() {
  return useInvalidate();
}

// ── Travel insurance (insurance.ts) ──

export type InsuranceWarning = 'starts_after_departure' | 'ends_before_return' | 'below_schengen_minimum' | 'schengen_cover_unknown' | 'no_certificate';

export interface Insurance {
  id: string;
  insurer: string;
  policy_no: string;
  starts_on: string;
  ends_on: string;
  cover_minor: number | null;
  cover_currency: string | null;
  notes: string | null;
  certificate: StoredFile | null;
  created_at: string;
  updated_at: string;
}

/** One traveller with their insurance (lineOut in insurance.ts). */
export interface InsuranceLine {
  traveller_id: string;
  booking_id: string;
  booking_ref: string;
  person_id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  travel_start: string | null;
  travel_end: string | null;
  /** The traveller has a Schengen visa case: the 30,000 euro minimum applies. */
  schengen: boolean;
  insurance: Insurance | null;
  warnings: InsuranceWarning[];
}

export interface InsuranceInput {
  insurer: string;
  policy_no: string;
  starts_on: string;
  ends_on: string;
  cover_minor: number | null;
  cover_currency: string | null;
  notes: string | null;
}

/** GET /departures/:id/insurances */
export interface DepartureInsurances {
  departure: { id: string; code: string; title: string; title_ar?: string | null; kind: DepartureKind; status: DepartureStatus; departs_on: string; returns_on: string };
  items: InsuranceLine[];
  totals: { travellers: number; insured: number; without: number; with_warnings: number };
}

export function useTravellerInsurance(travellerId: string | null) {
  return useQuery({
    queryKey: [KEY, 'insurance', travellerId],
    queryFn: ({ signal }) => api.get<InsuranceLine>(`/travellers/${travellerId}/insurance`, { signal }),
    enabled: travellerId !== null,
  });
}

export function useDepartureInsurances(departureId: string | undefined) {
  return useQuery({
    queryKey: [KEY, 'insurances', departureId],
    queryFn: ({ signal }) => api.get<DepartureInsurances>(`/departures/${departureId}/insurances`, { signal }),
    enabled: departureId !== undefined,
  });
}

export function useSaveInsurance(travellerId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: InsuranceInput) => api.put<InsuranceLine>(`/travellers/${travellerId}/insurance`, input),
    onSuccess: invalidate,
  });
}

export function useRemoveInsurance(travellerId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.del<InsuranceLine>(`/travellers/${travellerId}/insurance`),
    onSuccess: invalidate,
  });
}

export function useUploadCertificate(travellerId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (file: File) => api.upload<InsuranceLine>(`/travellers/${travellerId}/insurance/certificate`, file, { query: { file_name: file.name } }),
    onSuccess: invalidate,
  });
}

export function useRemoveCertificate(travellerId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.del<InsuranceLine>(`/travellers/${travellerId}/insurance/certificate`),
    onSuccess: invalidate,
  });
}

export function downloadCertificate(travellerId: string) {
  return api.download(`/travellers/${travellerId}/insurance/certificate`);
}

// ── Visa centre appointments (appointments.ts) ──

export type AppointmentOutcome = 'booked' | 'attended' | 'missed' | 'cancelled';

export interface Appointment {
  id: string;
  visa_case_id: string;
  centre: string;
  city: string | null;
  on_date: string;
  /** HH:MM */
  at_time: string;
  documents: string[];
  outcome: AppointmentOutcome;
  outcome_note: string | null;
  outcome_at: string | null;
  outcome_by: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppointmentInput {
  centre: string;
  city: string | null;
  on_date: string;
  at_time: string;
  documents: string[];
  notes: string | null;
}

export function useAppointments(caseId: string | null) {
  return useQuery({
    queryKey: [KEY, 'appointments', caseId],
    queryFn: ({ signal }) => api.get<{ items: Appointment[] }>(`/visa-cases/${caseId}/appointments`, { signal }),
    enabled: caseId !== null,
  });
}

export function useBookAppointment(caseId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: AppointmentInput) => api.post<Appointment>(`/visa-cases/${caseId}/appointments`, input),
    onSuccess: invalidate,
  });
}

export function usePatchAppointment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...patch }: Partial<AppointmentInput> & { id: string }) => api.patch<Appointment>(`/visa-appointments/${id}`, patch),
    onSuccess: invalidate,
  });
}

export function useAppointmentOutcome() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; to: 'attended' | 'missed' | 'cancelled'; note?: string | null }) => api.post<Appointment>(`/visa-appointments/${id}/outcome`, body),
    onSuccess: invalidate,
  });
}

// ── The Nusuk file (nusuk.ts) ──

export type NusukMissing = 'passport_no' | 'passport_expires_on' | 'birth_date' | 'sex' | 'meningitis_on';

export interface NusukLine {
  n: number;
  traveller_id: string;
  group: string | null;
  surname: string;
  given_names: string;
  names_from_passport: boolean;
  last_name_ar: string | null;
  first_name_ar: string | null;
  sex: string | null;
  birth_date: string | null;
  birth_place: string | null;
  nationality: string;
  passport_no: string | null;
  passport_country: string | null;
  passport_issued_on: string | null;
  passport_expires_on: string | null;
  phone: string | null;
  mahram: string | null;
  meningitis_on: string | null;
  booking_ref: string;
  visa_status: string | null;
  application_ref: string | null;
  missing: NusukMissing[];
}

export interface NusukFile {
  departure: { id: string; code: string; title: string; title_ar?: string | null; kind: DepartureKind; departs_on: string; returns_on: string };
  items: NusukLine[];
  totals: { travellers: number; complete: number; incomplete: number };
}

export function useNusukFile(departureId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, 'nusuk', departureId],
    queryFn: ({ signal }) => api.get<NusukFile>(`/departures/${departureId}/visas/nusuk`, { query: { format: 'json' }, signal }),
    enabled: departureId !== undefined && enabled,
  });
}

export function downloadNusukCsv(departureId: string) {
  return api.download(`/departures/${departureId}/visas/nusuk`, { query: { format: 'csv' } });
}
