// Every request of the sales screens, and the TanStack Query hooks around them. Query keys start with the module id.
// Addresses and bodies are the server's own (apps/server/src/modules/bookings/README.md and the modules it leans on).
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, DepartureKind, Locale, PaxType } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';
import type {
  BookingAccount,
  BookingFile,
  BookingListItem,
  CreateBookingBody,
  DepartureDetail,
  DepartureListItem,
  DirectoryUser,
  DocumentKind,
  IssuedDocument,
  Lead,
  LineInput,
  NewPersonInput,
  Organisation,
  Person,
  PreviewRequest,
  PricePreview,
  Service,
  Supplier,
  TicketListItem,
  TicketStatus,
  TravellerInput,
} from './types';

export const keys = {
  all: ['bookings'] as const,
  list: (filters: unknown) => ['bookings', 'list', filters] as const,
  tickets: (filters: unknown) => ['bookings', 'tickets', filters] as const,
  file: (id: string) => ['bookings', 'file', id] as const,
  account: (id: string) => ['bookings', 'account', id] as const,
  document: (bookingId: string, id: string) => ['bookings', 'document', bookingId, id] as const,
  departure: (id: string) => ['bookings', 'departure', id] as const,
  preview: (body: unknown) => ['bookings', 'preview', body] as const,
  person: (id: string) => ['bookings', 'person', id] as const,
  lead: (id: string) => ['bookings', 'lead', id] as const,
  sellers: ['bookings', 'sellers'] as const,
};

// ── other modules' APIs (read, and the one creation done in place) ──
export async function searchPersons(q: string, signal?: AbortSignal): Promise<Person[]> {
  const res = await api.get<ListResult<Person>>('/persons', { query: { q: q || undefined, limit: 12 }, signal });
  return res.items;
}

export function createPerson(input: NewPersonInput): Promise<Person> {
  return api.post<Person>('/persons', input);
}

export async function searchOrganisations(q: string, signal?: AbortSignal): Promise<Organisation[]> {
  const res = await api.get<ListResult<Organisation>>('/organisations', { query: { q: q || undefined, limit: 12 }, signal });
  return res.items;
}

export async function searchDepartures(q: string, kind: DepartureKind | undefined, signal?: AbortSignal, onlyOpen = true): Promise<DepartureListItem[]> {
  const res = await api.get<ListResult<DepartureListItem>>('/departures', {
    query: { q: q || undefined, kind, status: onlyOpen ? 'open' : undefined, order: onlyOpen ? 'asc' : undefined, limit: 15 },
    signal,
  });
  return res.items;
}

export async function searchServices(q: string, signal?: AbortSignal): Promise<Service[]> {
  const res = await api.get<ListResult<Service>>('/services', { query: { q: q || undefined, active: true, limit: 15 }, signal });
  return res.items;
}

export async function searchSuppliers(q: string, signal?: AbortSignal): Promise<Supplier[]> {
  const res = await api.get<ListResult<Supplier>>('/suppliers', { query: { q: q || undefined, active: true, limit: 12 }, signal });
  return res.items;
}

export function useDeparture(id: string | null) {
  return useQuery({
    queryKey: keys.departure(id ?? ''),
    queryFn: ({ signal }) => api.get<DepartureDetail>(`/departures/${id}`, { signal }),
    enabled: !!id,
  });
}

export function usePerson(id: string | null, enabled = true) {
  return useQuery({
    queryKey: keys.person(id ?? ''),
    queryFn: ({ signal }) => api.get<Person>(`/persons/${id}`, { signal }),
    enabled: !!id && enabled,
  });
}

export function useLead(id: string | null, enabled = true) {
  return useQuery({
    queryKey: keys.lead(id ?? ''),
    queryFn: ({ signal }) => api.get<Lead>(`/leads/${id}`, { signal }),
    enabled: !!id && enabled,
  });
}

export function useSellers() {
  return useQuery({
    queryKey: keys.sellers,
    queryFn: async ({ signal }) => (await api.get<ListResult<DirectoryUser>>('/users/directory', { signal })).items,
    staleTime: 5 * 60_000,
  });
}

// ── price preview and creation ──
export function usePricePreview(body: PreviewRequest | null) {
  return useQuery({
    queryKey: keys.preview(body),
    queryFn: ({ signal }) => api.post<PricePreview>('/bookings/price-preview', body, { signal }),
    enabled: body !== null,
    placeholderData: keepPreviousData,
  });
}

export function useCreateBooking() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }: { body: CreateBookingBody; idempotencyKey: string }) => api.post<BookingFile>('/bookings', body, { idempotencyKey }),
    onSuccess: (file) => {
      client.setQueryData(keys.file(file.id), file);
      void client.invalidateQueries({ queryKey: ['bookings', 'list'] });
    },
  });
}

// ── the list ──
export interface ListFilters {
  q: string;
  status: BookingStatus | '';
  kind: BookingKind | '';
  departure_id: string;
  sales_user_id: string;
  from: string;
  to: string;
  date_field: 'created_at' | 'travel_start';
  with_balance: boolean;
  limit: number;
  offset: number;
}

export function useBookings(filters: ListFilters, enabled = true) {
  return useQuery({
    queryKey: keys.list(filters),
    queryFn: ({ signal }) =>
      api.get<ListResult<BookingListItem>>('/bookings', {
        query: {
          q: filters.q || undefined,
          status: filters.status || undefined,
          kind: filters.kind || undefined,
          departure_id: filters.departure_id || undefined,
          sales_user_id: filters.sales_user_id || undefined,
          from: filters.from || undefined,
          to: filters.to || undefined,
          date_field: filters.from || filters.to ? filters.date_field : undefined,
          with_balance: filters.with_balance ? true : undefined,
          limit: filters.limit,
          offset: filters.offset,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useTicketSearch(filters: { q: string; status: TicketStatus | ''; limit: number; offset: number }, enabled = true) {
  return useQuery({
    queryKey: keys.tickets(filters),
    queryFn: ({ signal }) =>
      api.get<ListResult<TicketListItem>>('/tickets', {
        query: { q: filters.q || undefined, status: filters.status || undefined, limit: filters.limit, offset: filters.offset },
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

// ── the file ──
export function useBookingFile(id: string) {
  return useQuery({
    queryKey: keys.file(id),
    queryFn: ({ signal }) => api.get<BookingFile>(`/bookings/${id}`, { signal }),
  });
}

export function useBookingAccount(id: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.account(id),
    queryFn: ({ signal }) => api.get<BookingAccount>(`/bookings/${id}/account`, { signal }),
    enabled,
  });
}

/** After a write the server answers the whole file: it replaces the one on screen, and what depends on it is fetched again. */
export function storeFile(client: QueryClient, file: BookingFile): void {
  client.setQueryData(keys.file(file.id), file);
  void client.invalidateQueries({ queryKey: ['bookings', 'list'] });
  void client.invalidateQueries({ queryKey: ['bookings', 'tickets'] });
  void client.invalidateQueries({ queryKey: keys.account(file.id) });
}

/** One mutation for every write on a file: the caller gives the request, the answer becomes the file on screen. */
export function useFileWrite(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: () => Promise<BookingFile>) => request(),
    onSuccess: (file) => storeFile(client, file),
  });
}

export interface FilePatch {
  notes?: string | null;
  internal_notes?: string | null;
  sales_user_id?: string;
  customer_person_id?: string | null;
  organisation_id?: string | null;
  quote_valid_until?: string | null;
  travel_start?: string | null;
  travel_end?: string | null;
  destination_label?: string | null;
}

export type TravellerPatch = Omit<TravellerInput, 'person_id'>;
export type LinePatch = LineInput & { traveller_id?: string | null; status?: 'pending' | 'confirmed' | 'ticketed' };

export interface TicketInput {
  booking_line_id?: string;
  ticket_no?: string;
  traveller_id?: string | null;
  airline?: string | null;
  pnr?: string | null;
  issued_on?: string | null;
  fare_minor?: number | null;
  taxes_minor?: number | null;
  status?: TicketStatus;
  notes?: string | null;
}

/** The writes of a file. `version` is the one the screen read: the server refuses the write when the file moved since. */
export const fileApi = {
  patch: (id: string, version: number, patch: FilePatch) => api.patch<BookingFile>(`/bookings/${id}`, { ...patch, version }),
  // status machine
  option: (id: string, version: number) => api.post<BookingFile>(`/bookings/${id}/option`, { version }),
  reopenQuote: (id: string, version: number) => api.post<BookingFile>(`/bookings/${id}/reopen-quote`, { version }),
  confirm: (id: string, version: number) => api.post<BookingFile>(`/bookings/${id}/confirm`, { version }),
  complete: (id: string, version: number) => api.post<BookingFile>(`/bookings/${id}/complete`, { version }),
  cancel: (id: string, version: number, body: { reason: string; fee_minor?: number }) => api.post<BookingFile>(`/bookings/${id}/cancel`, { ...body, version }),
  // travellers
  addTraveller: (id: string, version: number, body: TravellerInput) => api.post<BookingFile>(`/bookings/${id}/travellers`, { ...body, version }),
  editTraveller: (id: string, version: number, travellerId: string, body: TravellerPatch) => api.patch<BookingFile>(`/bookings/${id}/travellers/${travellerId}`, { ...body, version }),
  priceTraveller: (id: string, version: number, travellerId: string, body: { price_minor: number; reason: string }) =>
    api.post<BookingFile>(`/bookings/${id}/travellers/${travellerId}/price`, { ...body, version }),
  cancelTraveller: (id: string, version: number, travellerId: string, body: { reason: string; fee_minor?: number }) =>
    api.post<BookingFile>(`/bookings/${id}/travellers/${travellerId}/cancel`, { ...body, version }),
  replaceTraveller: (id: string, version: number, travellerId: string, body: { person_id: string; reason?: string; age_override_reason?: string }) =>
    api.post<BookingFile>(`/bookings/${id}/travellers/${travellerId}/replace`, { ...body, version }),
  // lines
  addLine: (id: string, version: number, body: LinePatch | { departure_extra_id: string; quantity?: number; traveller_id?: string | null }) =>
    api.post<BookingFile>(`/bookings/${id}/lines`, { ...body, version }),
  editLine: (id: string, version: number, lineId: string, body: LinePatch) => api.patch<BookingFile>(`/bookings/${id}/lines/${lineId}`, { ...body, version }),
  cancelLine: (id: string, version: number, lineId: string, reason: string) => api.post<BookingFile>(`/bookings/${id}/lines/${lineId}/cancel`, { reason, version }),
  deleteLine: (id: string, version: number, lineId: string) => api.del<BookingFile>(`/bookings/${id}/lines/${lineId}`, { query: { version } }),
  discount: (id: string, version: number, body: { amount_minor: number; reason?: string }) => api.post<BookingFile>(`/bookings/${id}/discount`, { ...body, version }),
  // tickets
  addTicket: (id: string, version: number, body: TicketInput) => api.post<BookingFile>(`/bookings/${id}/tickets`, { ...body, version }),
  editTicket: (id: string, version: number, ticketId: string, body: TicketInput) => api.patch<BookingFile>(`/bookings/${id}/tickets/${ticketId}`, { ...body, version }),
};

// ── documents (no version: issuing, signing and voiding do not change the file's figures) ──
export const documentApi = {
  issue: (bookingId: string, body: { kind: DocumentKind; locale: Locale }, idempotencyKey: string) =>
    api.post<IssuedDocument>(`/bookings/${bookingId}/documents`, body, { idempotencyKey }),
  sign: (bookingId: string, documentId: string, body: { signed_by_name: string }) => api.post<IssuedDocument>(`/bookings/${bookingId}/documents/${documentId}/sign`, body),
  void: (bookingId: string, documentId: string, reason: string) => api.post<IssuedDocument>(`/bookings/${bookingId}/documents/${documentId}/void`, { reason }),
};

export function useIssuedDocument(bookingId: string | null, documentId: string) {
  return useQuery({
    queryKey: keys.document(bookingId ?? '', documentId),
    queryFn: ({ signal }) => api.get<IssuedDocument>(`/bookings/${bookingId}/documents/${documentId}`, { signal }),
    enabled: !!bookingId,
  });
}

export type { PaxType };
