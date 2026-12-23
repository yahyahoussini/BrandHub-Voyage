// The requests of the import pages (a customer list or a departure's traveller list read from an Excel or CSV file),
// as TanStack Query hooks. Types mirror what apps/server/src/modules/crm/import.ts answers.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ListResult } from '../../core/api';
import type { Civility, DuplicateReason, Sex } from './data';

/** The server refuses more than 5 MB and more than 5,000 lines. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
// An old .xls can be picked too: the server refuses it with a sentence that says how to save it again, which helps
// more than a file the person cannot find in the picker.
export const IMPORT_ACCEPT = '.xlsx,.csv,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';

export type ImportPurpose = 'customers' | 'departure';
export type ImportStatus = 'draft' | 'confirmed';

/** What a column of the list can hold. `room` exists only on a departure's traveller list. */
export const IMPORT_FIELDS = [
  'civility',
  'sex',
  'last_name',
  'first_name',
  'full_name',
  'full_name_first',
  'last_name_ar',
  'first_name_ar',
  'birth_date',
  'birth_place',
  'nationality',
  'cin',
  'phone',
  'phone2',
  'whatsapp',
  'email',
  'address',
  'city',
  'profession',
  'emergency_name',
  'emergency_phone',
  'special_needs',
  'notes',
  'passport_number',
  'passport_issued_on',
  'passport_expires_on',
  'passport_country',
  'family_group',
  'relation',
  'room',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export interface ImportTier {
  id: string;
  code: string;
  name: string;
}

export interface ImportDeparture {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  kind: string;
  status: string;
  departs_on: string;
  returns_on: string | null;
  currency: string;
  capacity: number | null;
  tiers: ImportTier[];
  /** New files are opened only while the departure is open for sale. */
  sellable: boolean;
  seats_left: number | null;
}

export interface ImportColumn {
  /** The column's place in the sheet, from 0. */
  index: number;
  title: string;
  field: ImportField | null;
  samples: string[];
}

/** What confirming an import did. */
export interface ImportCounts {
  lines: number;
  created: number;
  merged: number;
  skipped: number;
  errors: number;
  passports_added: number;
  relations_added: number;
  files_opened: number;
  travellers_added: number;
  already_booked: number;
}

export interface ImportFile {
  booking_id: string;
  ref: string;
  travellers: number;
  total_minor: number;
  customer: string;
}

export interface PersonImport {
  id: string;
  status: ImportStatus;
  purpose: ImportPurpose;
  departure_id: string | null;
  file_name: string;
  file_kind: 'xlsx' | 'csv';
  attachment_id: string;
  sheet_name: string;
  /** The line holding the column titles, as Excel numbers it. */
  header_row: number;
  options: { default_occupancy?: number; default_tier_id?: string | null };
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  confirmed_at: string | null;
  fields: ImportField[];
  departure: ImportDeparture | null;
  // A draft:
  sheets?: { name: string; lines: number }[];
  columns?: ImportColumn[];
  mapping_problems?: string[];
  // A confirmed import:
  counts?: ImportCounts;
  files?: ImportFile[];
}

/** One line of the list of imports. */
export interface ImportListItem {
  id: string;
  status: ImportStatus;
  purpose: ImportPurpose;
  departure_id: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  file_name: string;
  file_kind: 'xlsx' | 'csv';
  attachment_id: string;
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  confirmed_at: string | null;
  counts: ImportCounts | null;
}

export interface LineProblem {
  code: string;
  field?: ImportField;
}

export interface LinePerson {
  id: string | null;
  civility: Civility | null;
  sex: Sex | null;
  first_name: string | null;
  last_name: string | null;
  first_name_ar: string | null;
  last_name_ar: string | null;
  birth_date: string | null;
  cin: string | null;
  phone: string | null;
  city: string | null;
  is_archived: boolean;
}

export interface LineCandidate {
  /** A person already recorded… */
  person_id: string | null;
  /** …or an earlier line of the same list. */
  line: number | null;
  reasons: DuplicateReason[];
  person: LinePerson | null;
}

export type Suggestion = 'create' | 'merge' | 'decide' | 'none';

export interface PreviewLine {
  line: number;
  cells: Partial<Record<ImportField, string>>;
  person: Record<string, string | null>;
  passport: { number: string; expires_on: string; issued_on?: string; issuing_country?: string } | null;
  passport_number: string | null;
  family: string | null;
  relation: string | null;
  room: number | null;
  errors: LineProblem[];
  warnings: LineProblem[];
  suggestion: Suggestion;
  candidates: LineCandidate[];
  merge: { person_id: string | null; line: number | null; fills: string[]; differs: string[]; adds_passport: boolean } | null;
  seat: { pax_type: string; occupancy: number; tier_id: string | null; price_minor: number } | null;
  booked: { booking_id: string; ref: string } | null;
}

export interface PreviewCounts {
  lines: number;
  empty: number;
  errors: number;
  warnings: number;
  duplicates: number;
  create: number;
  merge: number;
  decide: number;
}

export interface Preview {
  status: 'draft';
  counts: PreviewCounts;
  mapping_problems: string[];
  departure: { seats_left: number | null; seats_needed: number; files: number; total_minor: number; currency: string } | null;
  items: PreviewLine[];
  total: number;
}

export type Outcome = 'created' | 'merged' | 'skipped' | 'error';

export interface OutcomeLine {
  line: number;
  name: string;
  outcome: Outcome;
  person_id?: string;
  problems?: string[];
  booking_id?: string;
  booking_ref?: string;
}

export interface Outcomes {
  status: 'confirmed';
  counts: ImportCounts;
  items: OutcomeLine[];
  total: number;
}

export type PreviewFilter = 'all' | 'errors' | 'warnings' | 'duplicates' | 'decide';
export type OutcomeFilter = 'all' | 'created' | 'merged' | 'skipped' | 'errors';

/** What the person decided for a line: record a new person, complete one already known, or leave the line out. */
export interface Decision {
  action: 'create' | 'merge' | 'skip';
  person_id?: string;
  line?: number;
}

export interface MappingPatch {
  sheet_name?: string;
  header_row?: number;
  columns?: (ImportField | null)[];
  options?: { default_occupancy?: number; default_tier_id?: string | null };
  remember?: boolean;
}

const keys = {
  all: ['crm', 'imports'] as const,
  list: (filters: object) => ['crm', 'imports', 'list', filters] as const,
  one: (id: string) => ['crm', 'imports', 'one', id] as const,
  rows: (id: string, filters: object) => ['crm', 'imports', 'one', id, 'rows', filters] as const,
};

export function useImports(filters: { status: ImportStatus | ''; departure_id: string; limit: number; offset: number }) {
  return useQuery({
    queryKey: keys.list(filters),
    queryFn: ({ signal }) => api.get<ListResult<ImportListItem>>('/person-imports', { query: filters, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useImport(id: string) {
  return useQuery({ queryKey: keys.one(id), queryFn: ({ signal }) => api.get<PersonImport>(`/person-imports/${id}`, { signal }) });
}

/**
 * The lines of a draft. The same address answers with the outcomes once the import is confirmed, here a moment ago
 * or by a colleague meanwhile: the import is then read again, so the page leaves the check step for the result.
 */
export function usePreview(id: string, filters: { filter: PreviewFilter; limit: number; offset: number }, enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: keys.rows(id, { draft: true, ...filters }),
    queryFn: async ({ signal }) => {
      const answer = await api.get<Preview | Outcomes>(`/person-imports/${id}/rows`, { query: filters, signal });
      if (answer.status !== 'draft') void client.invalidateQueries({ queryKey: keys.one(id), exact: true });
      return answer;
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useOutcomes(id: string, filters: { filter: OutcomeFilter; limit: number; offset: number }) {
  return useQuery({
    queryKey: keys.rows(id, { draft: false, ...filters }),
    queryFn: ({ signal }) => api.get<Outcomes>(`/person-imports/${id}/rows`, { query: filters, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Sends the file; the answer is the new draft, already read and with its columns guessed. */
export function useUploadImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, departureId }: { file: File; departureId: string }) =>
      api.upload<PersonImport>('/person-imports', file, {
        contentType: 'application/octet-stream',
        query: { file_name: file.name, purpose: departureId ? 'departure' : 'customers', departure_id: departureId },
      }),
    onSuccess: (created) => {
      client.setQueryData(keys.one(created.id), created);
      void client.invalidateQueries({ queryKey: ['crm', 'imports', 'list'] });
    },
  });
}

export function useSaveMapping(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: MappingPatch) => api.put<PersonImport>(`/person-imports/${id}/mapping`, patch),
    onSuccess: (saved) => {
      client.setQueryData(keys.one(id), saved);
      void client.invalidateQueries({ queryKey: ['crm', 'imports', 'one', id, 'rows'] });
    },
  });
}

export function useConfirmImport(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (decisions: Record<string, Decision>) => api.post<PersonImport>(`/person-imports/${id}/confirm`, { decisions }),
    onSuccess: (confirmed) => {
      client.setQueryData(keys.one(id), confirmed);
      // People, their documents and families, and perhaps files on a departure, have just been written.
      void client.invalidateQueries({ queryKey: ['crm'] });
      void client.invalidateQueries({ queryKey: ['bookings'] });
      void client.invalidateQueries({ queryKey: ['departures'] });
    },
  });
}

export function useDiscardImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/person-imports/${id}`),
    onSuccess: (_answer, id) => {
      client.removeQueries({ queryKey: keys.one(id) });
      void client.invalidateQueries({ queryKey: ['crm', 'imports', 'list'] });
    },
  });
}
