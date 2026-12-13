// The catalogue module's requests, as TanStack Query hooks. Types mirror what the handlers of
// apps/server/src/modules/catalogue answer (rows as stored, snake_case, plus the joined names beside them).
// Files go through the files module (/attachments). Query keys start with the module id.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ServiceKind, SupplierContractKind, SupplierKind, VatRegime } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

// ── Closed lists of this module's own tables (CHECK constraints of 0003; not in @voyage/shared) ──
export const CONTRACT_STATUSES = ['draft', 'active', 'expired', 'terminated'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
/** The moves the contracts handler allows: an expired contract may be extended, a terminated one is final. */
export const NEXT_CONTRACT_STATUS: Record<ContractStatus, ContractStatus[]> = {
  draft: ['active', 'terminated'],
  active: ['expired', 'terminated'],
  expired: ['active'],
  terminated: [],
};

/** Which records a list shows: the ones in use, the archived ones, or both. */
export const RECORD_STATES = ['active', 'archived', 'all'] as const;
export type RecordState = (typeof RECORD_STATES)[number];
const activeParam = (state: RecordState): boolean | undefined => (state === 'all' ? undefined : state === 'active');

// ── Rows ──
export interface Supplier {
  id: string;
  kind: SupplierKind;
  name: string;
  legal_name: string | null;
  country: string | null;
  city: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  iata_code: string | null;
  licence_no: string | null;
  default_currency: string;
  payment_terms: string | null;
  /** Shown only when the endpoint answers it. */
  bank_details?: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** A contract as stored (what GET /suppliers/:id lists under `contracts`). */
export interface ContractRow {
  id: string;
  supplier_id: string;
  kind: SupplierContractKind;
  reference: string | null;
  season_label: string | null;
  starts_on: string | null;
  ends_on: string | null;
  currency: string;
  total_minor: number | null;
  deposit_minor: number | null;
  release_date: string | null;
  status: ContractStatus;
  terms: string | null;
  attachment_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** A contract as the contracts endpoints answer it. */
export interface Contract extends ContractRow {
  supplier_name: string;
  supplier_kind: SupplierKind;
  is_valid_today: boolean;
}

export interface SupplierDetail extends Supplier {
  contracts: ContractRow[];
}

export interface Hotel {
  id: string;
  supplier_id: string | null;
  name: string;
  city: string;
  country: string;
  stars: number | null;
  distance_m: number | null;
  distance_label: string | null;
  address: string | null;
  map_url: string | null;
  notes: string | null;
  is_active: boolean;
  supplier_name: string | null;
}

export interface HotelCity {
  city: string;
  country: string;
  hotels: number;
}

export interface Service {
  id: string;
  kind: ServiceKind;
  code: string | null;
  name: string;
  default_price_minor: number | null;
  default_cost_minor: number | null;
  currency: string;
  vat_regime: VatRegime;
  vat_rate_bp: number;
  supplier_id: string | null;
  is_active: boolean;
  supplier_name: string | null;
}

export interface Attachment {
  id: string;
  entity_type: string;
  entity_id: string;
  kind: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by_name: string | null;
  created_at: string;
}

/** What DELETE answers for a record that carries is_active: removed, or archived because something still uses it. */
export interface RemoveResult {
  ok: boolean;
  deleted: boolean;
  archived: boolean;
}

// ── What the handlers take ──
export interface SupplierInput {
  kind: SupplierKind;
  name: string;
  legal_name: string | null;
  country: string | null;
  city: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  iata_code: string | null;
  licence_no: string | null;
  default_currency: string;
  payment_terms: string | null;
  bank_details: string | null;
  notes: string | null;
}

export interface HotelInput {
  supplier_id: string | null;
  name: string;
  city: string;
  country: string;
  stars: number | null;
  distance_m: number | null;
  distance_label: string | null;
  address: string | null;
  map_url: string | null;
  notes: string | null;
}

export interface ServiceInput {
  kind: ServiceKind;
  code: string | null;
  name: string;
  default_price_minor: number | null;
  default_cost_minor?: number | null;
  currency: string;
  vat_regime: VatRegime;
  /** Left out for the regimes that carry no VAT. */
  vat_rate_bp?: number;
  supplier_id: string | null;
}

export interface ContractInput {
  /** Taken on creation only: a contract does not change hands. */
  supplier_id?: string;
  kind: SupplierContractKind;
  reference: string | null;
  season_label: string | null;
  starts_on: string | null;
  ends_on: string | null;
  currency: string;
  total_minor: number | null;
  deposit_minor: number | null;
  release_date: string | null;
  status: ContractStatus;
  terms: string | null;
  attachment_id: string | null;
  notes: string | null;
}

// ── Filters ──
interface Page {
  limit: number;
  offset: number;
}
export interface SupplierFilters extends Page {
  q: string;
  kind: SupplierKind | '';
  state: RecordState;
}
export interface HotelFilters extends Page {
  q: string;
  city: string;
  max_distance_m: number | '';
  supplier_id: string;
  state: RecordState;
}
export interface ServiceFilters extends Page {
  q: string;
  kind: ServiceKind | '';
  supplier_id: string;
  state: RecordState;
}
export interface ContractFilters extends Page {
  q: string;
  supplier_id: string;
  kind: SupplierContractKind | '';
  status: ContractStatus | '';
  valid_on: string;
}

// ── Reads ──
export function useSuppliers(filters: SupplierFilters) {
  const { state, ...query } = filters;
  return useQuery({
    queryKey: ['catalogue', 'suppliers', filters],
    queryFn: ({ signal }) => api.get<ListResult<Supplier>>('/suppliers', { query: { ...query, active: activeParam(state) }, signal }),
    placeholderData: keepPreviousData,
  });
}

export const supplierKey = (id: string | undefined) => ['catalogue', 'supplier', id] as const;

export function useSupplier(id: string | undefined) {
  return useQuery({
    queryKey: supplierKey(id),
    queryFn: ({ signal }) => api.get<SupplierDetail>(`/suppliers/${id}`, { signal }),
    enabled: id !== undefined,
  });
}

export function useHotels(filters: HotelFilters) {
  const { state, ...query } = filters;
  return useQuery({
    queryKey: ['catalogue', 'hotels', filters],
    queryFn: ({ signal }) => api.get<ListResult<Hotel>>('/hotels', { query: { ...query, active: activeParam(state) }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useHotelCities() {
  return useQuery({
    queryKey: ['catalogue', 'hotels', 'cities'],
    queryFn: ({ signal }) => api.get<{ items: HotelCity[] }>('/hotels/cities', { signal }).then((answer) => answer.items),
  });
}

export function useServices(filters: ServiceFilters) {
  const { state, ...query } = filters;
  return useQuery({
    queryKey: ['catalogue', 'services', filters],
    queryFn: ({ signal }) => api.get<ListResult<Service>>('/services', { query: { ...query, active: activeParam(state) }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useContracts(filters: ContractFilters) {
  return useQuery({
    queryKey: ['catalogue', 'contracts', filters],
    queryFn: ({ signal }) => api.get<ListResult<Contract>>('/supplier-contracts', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** The files kept on a supplier (its contracts' scans among them). */
export function useSupplierFiles(supplierId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['catalogue', 'files', supplierId],
    queryFn: ({ signal }) => api.get<{ items: Attachment[] }>('/attachments', { query: { entity_type: 'supplier', entity_id: supplierId }, signal }).then((answer) => answer.items),
    enabled: enabled && supplierId !== undefined,
  });
}

/** Suppliers that may take new links, for the choosers of the forms. */
export function loadActiveSuppliers(q: string, signal: AbortSignal): Promise<Supplier[]> {
  return api.get<ListResult<Supplier>>('/suppliers', { query: { q, active: true, limit: 20 }, signal }).then((list) => list.items);
}

/** Any supplier, archived ones too, for the filters of the lists. */
export function loadAnySupplier(q: string, signal: AbortSignal): Promise<Supplier[]> {
  return api.get<ListResult<Supplier>>('/suppliers', { query: { q, limit: 20 }, signal }).then((list) => list.items);
}

// ── Writes ──
/** Everything the catalogue shows is refreshed after a write: a supplier's name sits on hotels, services and contracts. */
function useCatalogueWrite<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => client.invalidateQueries({ queryKey: ['catalogue'] }),
  });
}

interface Save<TInput> {
  /** The record to change; left out to create one. */
  id?: string;
  input: Partial<TInput>;
}

/** Create, change, archive, restore and delete for one of the three resources that carry is_active. */
function useRecordWrites<TRow, TInput>(path: '/suppliers' | '/hotels' | '/services') {
  return {
    save: useCatalogueWrite(({ id, input }: Save<TInput>) => (id ? api.patch<TRow>(`${path}/${id}`, input) : api.post<TRow>(path, input))),
    archive: useCatalogueWrite((id: string) => api.post<TRow>(`${path}/${id}/archive`)),
    restore: useCatalogueWrite((id: string) => api.post<TRow>(`${path}/${id}/restore`)),
    remove: useCatalogueWrite((id: string) => api.del<RemoveResult>(`${path}/${id}`)),
  };
}

export const useSupplierWrites = () => useRecordWrites<Supplier, SupplierInput>('/suppliers');
export const useHotelWrites = () => useRecordWrites<Hotel, HotelInput>('/hotels');
export const useServiceWrites = () => useRecordWrites<Service, ServiceInput>('/services');

export function useContractWrites() {
  return {
    save: useCatalogueWrite(({ id, input }: Save<ContractInput>) => (id ? api.patch<Contract>(`/supplier-contracts/${id}`, input) : api.post<Contract>('/supplier-contracts', input))),
    remove: useCatalogueWrite((id: string) => api.del<{ ok: boolean }>(`/supplier-contracts/${id}`)),
  };
}

// ── Files (files module) ──
/** PDF, JPEG, PNG or WebP of 10 MB at most: what POST /attachments accepts. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Stores a file on a supplier. `kind` is the short word the files module files it under ("contract", "file"). */
export function uploadSupplierFile(supplierId: string, file: File, kind: 'contract' | 'file'): Promise<Attachment> {
  return api.upload<Attachment>('/attachments', file, { query: { entity_type: 'supplier', entity_id: supplierId, kind, file_name: file.name.slice(0, 200) } });
}

export function deleteFile(attachmentId: string): Promise<{ ok: boolean }> {
  return api.del<{ ok: boolean }>(`/attachments/${attachmentId}`);
}

export function useSupplierFileWrites(supplierId: string) {
  return {
    upload: useCatalogueWrite((file: File) => uploadSupplierFile(supplierId, file, 'file')),
    remove: useCatalogueWrite((attachmentId: string) => deleteFile(attachmentId)),
  };
}

export function downloadFile(attachmentId: string) {
  return api.download(`/attachments/${attachmentId}/download`);
}
