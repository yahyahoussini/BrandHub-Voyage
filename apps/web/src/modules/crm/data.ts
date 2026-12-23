// The requests of the customers pages (persons, their documents, relations, history and scans), as TanStack Query hooks.
// Types mirror what apps/server/src/modules/crm and files answer. Query keys start with the module id.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, InstrumentStatus, LeadSource, LeadStatus, PaxType, PaymentMethod, PersonDocumentKind, PersonRelation } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export type Sex = 'M' | 'F';
export type Civility = 'M' | 'MME' | 'MLLE' | 'ENF';
export const CIVILITIES: readonly Civility[] = ['M', 'MME', 'MLLE', 'ENF'];
export const SEXES: readonly Sex[] = ['M', 'F'];

export interface Person {
  id: string;
  agency_id: string;
  branch_id: string | null;
  civility: Civility | null;
  sex: Sex | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  birth_date: string | null;
  birth_place: string | null;
  nationality: string;
  cin: string | null;
  phone: string | null;
  phone2: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  profession: string | null;
  emergency_name: string | null;
  emergency_phone: string | null;
  special_needs: string | null;
  notes: string | null;
  source: string | null;
  marketing_consent: boolean;
  consent_at: string | null;
  is_archived: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PersonDocument {
  id: string;
  agency_id: string;
  person_id: string;
  kind: PersonDocumentKind;
  number: string | null;
  issuing_country: string | null;
  issued_on: string | null;
  expires_on: string | null;
  surname_latin: string | null;
  given_names_latin: string | null;
  mrz_line1: string | null;
  mrz_line2: string | null;
  is_primary: boolean;
  attachment_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** "related_person is the `relation` of the person". */
export interface PersonRelationItem {
  id: string;
  person_id: string;
  related_person_id: string;
  relation: PersonRelation;
  notes: string | null;
  created_at: string;
  /** Known only from the other person's side (imported data): shown inverted. */
  inferred: boolean;
  related_person: {
    id: string;
    first_name: string;
    last_name: string;
    first_name_ar: string | null;
    last_name_ar: string | null;
    sex: Sex | null;
    birth_date: string | null;
    phone: string | null;
    is_archived: boolean;
  };
}

export interface PersonCounts {
  bookings_as_customer: number;
  bookings_as_traveller: number;
  payments: number;
  leads: number;
  attachments: number;
}

/** GET /persons/:id (also the answer of POST and PATCH). */
export interface PersonDetail extends Person {
  documents: PersonDocument[];
  relations: PersonRelationItem[];
  counts: PersonCounts;
}

export type DuplicateReason = 'cin' | 'passport' | 'name_birth_date' | 'phone_first_name';

export interface DuplicateCandidate {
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
  created_at: string;
  reasons: DuplicateReason[];
}

/** The fields POST /persons and PATCH /persons/:id accept (PATCH: any of them). */
export interface PersonInput {
  first_name: string;
  last_name: string;
  civility: Civility | null;
  sex: Sex | null;
  first_name_ar: string | null;
  last_name_ar: string | null;
  birth_date: string | null;
  birth_place: string | null;
  nationality: string;
  cin: string | null;
  phone: string | null;
  phone2: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  profession: string | null;
  emergency_name: string | null;
  emergency_phone: string | null;
  special_needs: string | null;
  notes: string | null;
  source: string | null;
  marketing_consent: boolean;
  branch_id?: string | null;
}

export interface PassportInput {
  number: string;
  expires_on: string;
  issuing_country?: string | null;
  issued_on?: string | null;
  surname_latin?: string;
  given_names_latin?: string;
  mrz_line1?: string;
  mrz_line2?: string;
}

export interface PersonCreateInput extends PersonInput {
  passport?: PassportInput;
  force?: boolean;
}

export interface PersonFilters {
  q: string;
  is_archived: boolean;
  sex: Sex | '';
  city: string;
  nationality: string;
  source: string;
  branch_id: string;
  marketing_consent: '' | 'true' | 'false';
  limit: number;
  offset: number;
}

export function usePersons(filters: PersonFilters) {
  return useQuery({
    queryKey: ['crm', 'persons', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<Person>>('/persons', { query: { ...filters }, signal }),
    // The rows of the last search stay (dimmed by the Table) while the next ones load.
    placeholderData: keepPreviousData,
  });
}

/** For pickers: the first matches of a search among the persons who are not archived. */
export function searchPersons(q: string, signal: AbortSignal): Promise<Person[]> {
  return api.get<ListResult<Person>>('/persons', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

export function usePerson(id: string | undefined) {
  return useQuery({
    queryKey: ['crm', 'person', id],
    queryFn: ({ signal }) => api.get<PersonDetail>(`/persons/${id}`, { signal }),
    enabled: id !== undefined,
  });
}

export function useCreatePerson() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: PersonCreateInput; idempotencyKey: string }) => api.post<PersonDetail>('/persons', input, { idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm'] }),
  });
}

export function useUpdatePerson(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<PersonInput> & { is_archived?: boolean }) => api.patch<PersonDetail>(`/persons/${id}`, patch),
    onSuccess: (person) => {
      queryClient.setQueryData(['crm', 'person', id], person);
      return queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}

// --- Documents -------------------------------------------------------------------------------------------------------

export interface DocumentInput {
  kind: PersonDocumentKind;
  number: string | null;
  issuing_country: string | null;
  issued_on: string | null;
  expires_on: string | null;
  surname_latin?: string | null;
  given_names_latin?: string | null;
  mrz_line1?: string | null;
  mrz_line2?: string | null;
  is_primary: boolean;
  notes: string | null;
}

export type PassportCheckReason = 'no_passport' | 'no_expiry_date' | 'expired' | 'expires_too_soon';

/** GET /persons/:id/passport-check. */
export interface PassportCheck {
  ok: boolean;
  passport: PersonDocument | null;
  expires_on: string | null;
  reason: PassportCheckReason | null;
  on: string;
  months: number;
  required_until: string;
}

/** `on` empty: today, as the server reads it. */
export function usePassportCheck(personId: string, on: string) {
  return useQuery({
    queryKey: ['crm', 'person', personId, 'passport-check', on],
    queryFn: ({ signal }) => api.get<PassportCheck>(`/persons/${personId}/passport-check`, { query: { on }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** GET /attachments and POST /attachments. */
export interface Attachment {
  id: string;
  agency_id: string;
  entity_type: string;
  entity_id: string;
  kind: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
}

/** The server refuses more than 10 MB (files module). */
export const MAX_SCAN_BYTES = 10 * 1024 * 1024;

/** Stores the scan of a document and names it on the document; the scan it replaces is removed. */
async function attachScan(personId: string, document: PersonDocument, file: File): Promise<PersonDocument> {
  const uploaded = await api.upload<Attachment>('/attachments', file, {
    query: { entity_type: 'person_document', entity_id: document.id, kind: 'scan', file_name: file.name },
  });
  const updated = await api.patch<PersonDocument>(`/persons/${personId}/documents/${document.id}`, { attachment_id: uploaded.id });
  if (document.attachment_id && document.attachment_id !== uploaded.id) await api.del(`/attachments/${document.attachment_id}`);
  return updated;
}

/** Takes every file off a document: the server deletes neither a named scan nor a document that still has files. */
async function clearScans(personId: string, document: PersonDocument): Promise<void> {
  if (document.attachment_id) await api.patch(`/persons/${personId}/documents/${document.id}`, { attachment_id: null });
  const files = await api.get<ListResult<Attachment>>('/attachments', { query: { entity_type: 'person_document', entity_id: document.id } });
  for (const file of files.items) await api.del(`/attachments/${file.id}`);
}

export interface SaveDocumentResult {
  document: PersonDocument;
  /** The document is saved but its scan could not be stored. */
  scanError: unknown;
}

export function useSaveDocument(personId: string, documentId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, file, idempotencyKey }: { input: DocumentInput; file: File | null; idempotencyKey: string }): Promise<SaveDocumentResult> => {
      const document =
        documentId === undefined
          ? await api.post<PersonDocument>(`/persons/${personId}/documents`, input, { idempotencyKey })
          : await api.patch<PersonDocument>(`/persons/${personId}/documents/${documentId}`, input);
      if (!file) return { document, scanError: null };
      try {
        return { document: await attachScan(personId, document, file), scanError: null };
      } catch (scanError) {
        return { document, scanError };
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['crm', 'person', personId] }),
  });
}

export function useAttachScan(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ document, file }: { document: PersonDocument; file: File }) => attachScan(personId, document, file),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['crm', 'person', personId] }),
  });
}

export function useRemoveScan(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (document: PersonDocument) => clearScans(personId, document),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['crm', 'person', personId] }),
  });
}

export function useDeleteDocument(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (document: PersonDocument) => {
      await clearScans(personId, document);
      await api.del(`/persons/${personId}/documents/${document.id}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['crm', 'person', personId] }),
  });
}

/** The scan itself, for the browser's "save" flow. */
export function downloadAttachment(attachmentId: string) {
  return api.download(`/attachments/${attachmentId}/download`);
}

// --- Relations -------------------------------------------------------------------------------------------------------

export interface RelationInput {
  related_person_id: string;
  relation: PersonRelation;
  notes: string | null;
}

export function useAddRelation(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RelationInput) => api.post<PersonRelationItem & { inverse_relation: PersonRelation }>(`/persons/${personId}/relations`, input),
    // The other person's file shows the inverse link.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm', 'person'] }),
  });
}

export function useRemoveRelation(personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (relationId: string) => api.del<{ ok: true }>(`/persons/${personId}/relations/${relationId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['crm', 'person'] }),
  });
}

// --- History ---------------------------------------------------------------------------------------------------------

export interface HistoryBooking {
  id: string;
  ref: string;
  kind: BookingKind;
  status: BookingStatus;
  branch_id: string | null;
  total_minor: number;
  currency: string;
  travel_start: string | null;
  travel_end: string | null;
  created_at: string;
  is_customer: boolean;
  is_traveller: boolean;
  traveller_status: string | null;
  pax_type: PaxType | null;
  departure_id: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  departs_on: string | null;
  returns_on: string | null;
}

export interface HistoryPayment {
  id: string;
  receipt_no: string | null;
  method: PaymentMethod;
  amount_minor: number;
  currency: string;
  stamp_duty_minor: number | null;
  received_at: string;
  status: 'valid' | 'void';
  instrument_status: InstrumentStatus | null;
  payer_name: string | null;
  branch_id: string | null;
}

export interface HistoryLead {
  id: string;
  full_name: string;
  status: LeadStatus;
  source: LeadSource;
  interest_kind: string | null;
  interest_detail: string | null;
  departure_id: string | null;
  pax_count: number | null;
  next_action_at: string | null;
  booking_id: string | null;
  assigned_to: string | null;
  branch_id: string | null;
  created_at: string;
}

/** GET /persons/:id/history. `bookings` and `payments` are null when the user may not read them. */
export interface PersonHistory {
  bookings: HistoryBooking[] | null;
  payments: HistoryPayment[] | null;
  leads: HistoryLead[];
}

export function usePersonHistory(personId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['crm', 'person', personId, 'history'],
    queryFn: ({ signal }) => api.get<PersonHistory>(`/persons/${personId}/history`, { signal }),
    enabled,
  });
}
