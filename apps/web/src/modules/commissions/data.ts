// The commissions module's requests, typed from what apps/server/src/modules/commissions answers (entries.ts,
// settlements.ts, rules.ts). Query keys start with 'commissions'; every write invalidates them all, since a settlement
// moves entries and a rule changes what the lists say.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingKind, BookingStatus, CommissionBasis, PartnerKind } from '@voyage/shared';
import type { Lang } from '@voyage/ui';
import { api, type ListResult } from '../../core/api';
import { tripTitleIn } from '../../core/tripTitle';

export type Direction = 'payable' | 'receivable';
export type EntryStatus = 'pending' | 'earned' | 'settled' | 'cancelled';
export type SettlementStatus = 'draft' | 'paid' | 'void';
export type PayMethod = 'cash' | 'cheque' | 'transfer' | 'card' | 'offset';
export const PAY_METHODS: readonly PayMethod[] = ['cash', 'cheque', 'transfer', 'card', 'offset'];
export const ENTRY_STATUSES: readonly EntryStatus[] = ['pending', 'earned', 'settled', 'cancelled'];
export const SETTLEMENT_STATUSES: readonly SettlementStatus[] = ['draft', 'paid', 'void'];

/** A commission entry as GET /commission-entries answers it (ENTRY_SELECT in entries.ts). */
export interface Entry {
  id: string;
  booking_id: string;
  direction: Direction;
  partner_id: string | null;
  user_id: string | null;
  supplier_id: string | null;
  rule_id: string | null;
  basis: CommissionBasis | 'correction';
  basis_minor: number;
  rate_bp: number | null;
  amount_minor: number;
  status: EntryStatus;
  earned_at: string | null;
  settlement_id: string | null;
  is_deduction: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
  booking_ref: string;
  booking_kind: BookingKind;
  booking_status: BookingStatus;
  currency: string;
  departure_id: string | null;
  departure_code: string | null;
  travel_start: string | null;
  customer_name: string | null;
  partner_name: string | null;
  user_name: string | null;
  supplier_name: string | null;
  earner_name: string | null;
  rule_name: string | null;
  settlement_number: string | null;
  settlement_status: SettlementStatus | null;
}

export interface EntryTotal {
  currency: string;
  direction: Direction;
  status: EntryStatus;
  is_deduction: boolean;
  count: number;
  amount_minor: number;
}

export interface EntryList extends ListResult<Entry> {
  totals: EntryTotal[];
}

export interface EntryFilters {
  q: string;
  direction: Direction | '';
  status: EntryStatus | '';
  /** 'only': deductions only; 'none': real commissions only. */
  deductions: 'only' | 'none' | '';
  from: string;
  to: string;
  limit: number;
  offset: number;
}

/** A settlement as GET /commission-settlements answers it (SETTLEMENT_SELECT in settlements.ts). */
export interface Settlement {
  id: string;
  number: string;
  direction: Direction;
  partner_id: string | null;
  user_id: string | null;
  supplier_id: string | null;
  period_from: string | null;
  period_to: string | null;
  total_minor: number;
  status: SettlementStatus;
  paid_on: string | null;
  method: PayMethod | null;
  reference: string | null;
  paid_by: string | null;
  cash_session_id: string | null;
  expense_id: string | null;
  created_by: string;
  notes: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
  earner_kind: 'partner' | 'user' | 'supplier';
  earner_name: string | null;
  earner_phone: string | null;
  earner_city: string | null;
  partner_kind: PartnerKind | null;
  created_by_name: string | null;
  paid_by_name: string | null;
  voided_by_name: string | null;
  cash_desk_name: string | null;
  /** null once void: a void settlement holds nothing. */
  currency: string | null;
  entries_count: number;
  earned_minor: number;
  deductions_minor: number;
  entries?: Entry[];
}

export interface SettlementFilters {
  q: string;
  direction: Direction | '';
  status: SettlementStatus | '';
  limit: number;
  offset: number;
}

export interface Rule {
  id: string;
  name: string;
  direction: Direction;
  partner_id: string | null;
  user_id: string | null;
  supplier_id: string | null;
  booking_kind: BookingKind | null;
  departure_id: string | null;
  line_kind: string | null;
  basis: CommissionBasis;
  rate_bp: number | null;
  fixed_minor: number | null;
  priority: number;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
  partner_name: string | null;
  user_name: string | null;
  supplier_name: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
}

export type RuleInput = Omit<Rule, 'id' | 'partner_name' | 'user_name' | 'supplier_name' | 'departure_code' | 'departure_title' | 'departure_title_ar'>;

export interface RuleFilters {
  q: string;
  direction: Direction | '';
  active: 'true' | 'false' | '';
  limit: number;
  offset: number;
}

export interface CreateSettlementInput {
  direction: Direction;
  partner_id?: string;
  user_id?: string;
  supplier_id?: string;
  /** These commissions instead of everything that waits. Not together with `currency`. */
  entry_ids?: string[];
  /** Only the files in this currency: one line of the "À régler" tab. */
  currency?: string;
  notes?: string;
}

export interface PayInput {
  method: PayMethod;
  paid_on?: string;
  reference?: string;
}

/** Pickers: partners, sellers, suppliers and departures, read from their own modules. */
export interface Choice {
  id: string;
  name: string;
  detail?: string | null;
}

const KEY = 'commissions';

export function useEntries(filters: EntryFilters) {
  const { deductions, ...rest } = filters;
  return useQuery({
    queryKey: [KEY, 'entries', filters],
    queryFn: ({ signal }) =>
      api.get<EntryList>('/commission-entries', { query: { ...rest, deductions: deductions === 'only' ? 'true' : deductions === 'none' ? 'false' : '' }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** What every earner's next settlement would take. 500 is the most one request answers. */
/** What one beneficiary's next statement would take, as GET /commission-entries/due adds it up. */
export interface DueLine {
  earner_kind: 'partner' | 'user' | 'supplier';
  earner_id: string;
  earner_name: string | null;
  direction: Direction;
  currency: string;
  /** Files the commissions and deductions come from. */
  files: number;
  /** Commissions that would go on the statement (deductions are not counted here). */
  entries: number;
  earned_minor: number;
  deductions_minor: number;
  /** Earned less deductions: negative when more is owed back than earned. */
  due_minor: number;
}

export interface DueTotal {
  direction: Direction;
  currency: string;
  beneficiaries: number;
  due_minor: number;
}

export interface DueList extends ListResult<DueLine> {
  /** Over every line with something due, whatever the page. */
  totals: DueTotal[];
}

export interface DueFilters {
  q: string;
  limit: number;
  offset: number;
}

export function useDue(filters: DueFilters) {
  return useQuery({
    queryKey: [KEY, 'due', filters],
    queryFn: ({ signal }) => api.get<DueList>('/commission-entries/due', { query: { q: filters.q === '' ? undefined : filters.q, limit: filters.limit, offset: filters.offset }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useSettlements(filters: SettlementFilters) {
  return useQuery({
    queryKey: [KEY, 'settlements', filters],
    queryFn: ({ signal }) => api.get<ListResult<Settlement>>('/commission-settlements', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useSettlement(id: string | null) {
  return useQuery({
    queryKey: [KEY, 'settlement', id],
    queryFn: ({ signal }) => api.get<Settlement>(`/commission-settlements/${id}`, { signal }),
    enabled: id !== null,
  });
}

export function useRules(filters: RuleFilters) {
  return useQuery({
    queryKey: [KEY, 'rules', filters],
    queryFn: ({ signal }) => api.get<ListResult<Rule>>('/commission-rules', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [KEY] });
}

export function useCreateSettlement() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: CreateSettlementInput; idempotencyKey: string }) => api.post<Settlement>('/commission-settlements', input, { idempotencyKey }),
    onSuccess: invalidate,
  });
}

export function usePaySettlement(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: PayInput; idempotencyKey: string }) => api.post<Settlement>(`/commission-settlements/${id}/pay`, input, { idempotencyKey }),
    onSuccess: invalidate,
  });
}

export function useVoidSettlement(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (reason: string) => api.post<Settlement>(`/commission-settlements/${id}/void`, { reason }),
    onSuccess: invalidate,
  });
}

export function useSaveRule(id: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: Partial<RuleInput>) => (id === undefined ? api.post<Rule>('/commission-rules', input) : api.patch<Rule>(`/commission-rules/${id}`, input)),
    onSuccess: invalidate,
  });
}

export function useDeleteRule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: boolean; deleted: boolean; deactivated: boolean }>(`/commission-rules/${id}`),
    onSuccess: invalidate,
  });
}

// ── Pickers (other modules' lists) ──
export function loadPartners(q: string, signal: AbortSignal): Promise<Choice[]> {
  return api
    .get<ListResult<{ id: string; name: string; kind: PartnerKind; city: string | null }>>('/partners', { query: { q, active: 'true', limit: 20 }, signal })
    .then((list) => list.items.map((p) => ({ id: p.id, name: p.name, detail: p.city })));
}

export function loadUsers(q: string, signal: AbortSignal): Promise<Choice[]> {
  // The directory answers every name at once; the picker filters what was typed.
  return api.get<ListResult<{ id: string; full_name: string; is_active: boolean }>>('/users/directory', { signal }).then((list) => {
    const needle = q.trim().toLowerCase();
    return list.items.filter((u) => u.is_active && u.full_name.toLowerCase().includes(needle)).map((u) => ({ id: u.id, name: u.full_name }));
  });
}

export function loadSuppliers(q: string, signal: AbortSignal): Promise<Choice[]> {
  return api
    .get<ListResult<{ id: string; name: string; city: string | null }>>('/suppliers', { query: { q, active: 'true', limit: 20 }, signal })
    .then((list) => list.items.map((s) => ({ id: s.id, name: s.name, detail: s.city })));
}

export function loadDepartures(q: string, signal: AbortSignal, lang: Lang): Promise<Choice[]> {
  return api
    .get<ListResult<{ id: string; code: string; title: string; title_ar?: string | null }>>('/departures', { query: { q, limit: 20 }, signal })
    .then((list) => list.items.map((d) => ({ id: d.id, name: tripTitleIn(lang, d), detail: d.code })));
}

// ── Partners: who brings customers, with their default commission ──
export interface Partner {
  id: string;
  kind: PartnerKind;
  name: string;
  phone: string | null;
  city: string | null;
  default_rate_bp: number | null;
  default_fixed_minor: number | null;
  notes: string | null;
  is_active: boolean;
  person_name: string | null;
  organisation_name: string | null;
  user_name: string | null;
}

export interface PartnerInput {
  kind: PartnerKind;
  name: string;
  phone: string | null;
  city: string | null;
  default_rate_bp: number | null;
  default_fixed_minor: number | null;
  notes: string | null;
}

export interface PartnerFilters {
  q: string;
  kind: PartnerKind | '';
  active: 'true' | 'false' | '';
  limit: number;
  offset: number;
}

export function usePartners(filters: PartnerFilters) {
  return useQuery({
    queryKey: [KEY, 'partners', filters],
    queryFn: ({ signal }) => api.get<ListResult<Partner>>('/partners', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export function useSavePartner(id: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: PartnerInput) => (id === undefined ? api.post<Partner>('/partners', input) : api.patch<Partner>(`/partners/${id}`, input)),
    onSuccess: invalidate,
  });
}

export function useSetPartnerActive() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => api.post<Partner>(`/partners/${id}/${active ? 'restore' : 'archive'}`, {}),
    onSuccess: invalidate,
  });
}
