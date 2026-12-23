// The dashboard requests, typed from what apps/server/src/modules/dashboard answers (home.ts, work-items.ts).
// A block of GET /dashboard is absent when the caller may not see its data: every block is optional.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BookingKind, DepartureKind, DepartureStatus, PaymentMethod } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface ReceiptsToday {
  day: string;
  by_method: Array<{ currency: string; method: PaymentMethod; count: number; amount_minor: number; stamp_duty_minor: number; collected_minor: number }>;
  totals: Array<{ currency: string; count: number; amount_minor: number; stamp_duty_minor: number; collected_minor: number }>;
}

export interface Balances {
  totals: Array<{ currency: string; outstanding_minor: number; files: number; overdue_minor: number; overdue_files: number; owed_to_customers_minor: number }>;
}

export interface CashSession {
  id: string;
  cash_desk_id: string;
  cash_desk_name: string;
  currency: string;
  branch_id: string | null;
  opened_at: string;
  opening_float_minor: number;
  expected_minor: number;
  movements: number;
}

export interface FilesMonth {
  month: string;
  by_kind: Array<{ kind: BookingKind; currency: string; created: number; confirmed: number; amount_minor?: number; quotes: number; options: number; cancelled: number }>;
  totals: Array<{ currency: string; created: number; confirmed: number; amount_minor?: number }>;
}

export interface ExpiringOption {
  id: string;
  ref: string;
  kind: BookingKind;
  branch_id: string | null;
  option_expires_at: string;
  total_minor: number;
  currency: string;
  customer_name: string | null;
  departure_id: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  sales_user_id: string | null;
  sales_user_name: string | null;
  travellers: number;
  seats_held: number;
}

export interface ComingDeparture {
  id: string;
  code: string;
  title: string;
  title_ar?: string | null;
  kind: DepartureKind;
  status: DepartureStatus;
  branch_id: string | null;
  departs_on: string;
  returns_on: string;
  capacity: number | null;
  pax_confirmed: number;
  pax_option: number;
  beds_confirmed: number;
  beds_option_held: number;
  seats_taken: number;
  seats_left: number | null;
  fill_rate_bp: number | null;
  days_left: number;
}

export interface Papers {
  documents_missing: number;
  visas_not_submitted: number;
  departures: Array<{
    departure_id: string;
    code: string;
    title: string;
    title_ar?: string | null;
    departs_on: string;
    documents_deadline: string | null;
    visa_deadline: string | null;
    travellers: number;
    documents_missing: number;
    travellers_missing_documents: number;
    visas_not_submitted: number;
    days_left: number;
  }>;
}

export interface InstrumentDue {
  id: string;
  receipt_no: string;
  method: PaymentMethod;
  payer_name: string | null;
  amount_minor: number;
  currency: string;
  instrument_no: string | null;
  instrument_bank: string | null;
  instrument_holder: string | null;
  instrument_due_on: string;
  branch_id: string | null;
  days_left: number;
}

export interface InstrumentsDue {
  count: number;
  totals: Array<{ currency: string; count: number; amount_minor: number }>;
  items: InstrumentDue[];
}

export interface Incidents {
  total: number;
  open: number;
  in_progress: number;
  by_severity: { critical: number; high: number; medium: number; low: number };
}

export interface TodoLine {
  source: 'work_item' | 'computed';
  work_item_id: string | null;
  kind: string;
  title: string;
  detail: string | null;
  entity_type: string | null;
  entity_id: string | null;
  due_at: string | null;
  priority: Priority;
  assigned_to: string | null;
  branch_id: string | null;
}

export interface Dashboard {
  day: string;
  timezone: string;
  currency: string;
  receipts_today?: ReceiptsToday;
  balances?: Balances;
  cash_session?: CashSession | null;
  files_month?: FilesMonth;
  options_expiring?: { count: number; items: ExpiringOption[] };
  departures?: { count: number; items: ComingDeparture[] };
  papers?: Papers;
  instruments_due?: InstrumentsDue;
  incidents?: Incidents;
  todo: TodoLine[];
  todo_total: number;
}

export type WorkItemStatus = 'open' | 'done' | 'dismissed';

export interface WorkItem {
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  entity_type: string | null;
  entity_id: string | null;
  branch_id: string | null;
  due_at: string | null;
  priority: Priority;
  status: WorkItemStatus;
  assigned_to: string | null;
  assigned_to_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  done_by: string | null;
  done_by_name: string | null;
  done_at: string | null;
  snoozed_until: string | null;
  is_snoozed: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkItemFilters {
  scope: 'mine' | 'all';
  status: WorkItemStatus | 'all';
  priority: Priority | '';
  kind: string;
  snoozed: '' | 'true' | 'false';
  q: string;
  limit: number;
  offset: number;
}

export function useDashboard() {
  return useQuery({
    queryKey: ['dashboard', 'home'],
    queryFn: ({ signal }) => api.get<Dashboard>('/dashboard', { signal }),
  });
}

export function useWorkItems(filters: WorkItemFilters) {
  return useQuery({
    queryKey: ['dashboard', 'work-items', filters],
    queryFn: ({ signal }) => api.get<ListResult<WorkItem>>('/work-items', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export type WorkItemAction =
  | { action: 'done' }
  | { action: 'reopen' }
  | { action: 'dismiss'; reason: string | null }
  | { action: 'assign'; assigned_to: string | null }
  | { action: 'snooze'; until: string | null };

/** A change to one item: the list and the home page's "À traiter" are refreshed. */
export function useWorkItemAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }: { id: string; change: WorkItemAction }) => {
      const { action, ...body } = change;
      return api.post<WorkItem>(`/work-items/${id}/${action}`, body);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  });
}

export interface NewTask {
  title: string;
  detail: string | null;
  due_at: string | null;
  priority: Priority;
  assigned_to: string | null;
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (task: NewTask) => api.post<WorkItem>('/work-items', task),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
  });
}

// ── Colleagues (settings: GET /users/directory — names for pickers, open to every signed-in user) ──
export interface Colleague {
  id: string;
  full_name: string;
  branch_id: string | null;
  is_active: boolean;
}

/** The agency's active users, by name: whom a to-do item can be handed to. */
export function useColleagues() {
  return useQuery({
    // Outside the 'dashboard' keys: a change to a to-do item does not make the names stale.
    queryKey: ['colleagues', 'directory'],
    queryFn: ({ signal }) => api.get<ListResult<Colleague>>('/users/directory', { signal }).then((list) => list.items),
    staleTime: 5 * 60_000,
  });
}

// ── What customers still owe (GET /customer-balances, balances.ts) ──
/** The five columns a balance is spread over, oldest instalment first: they always add up to the balance. */
export const AGE_COLUMNS = ['not_due_minor', 'late_1_7_minor', 'late_8_30_minor', 'late_31_60_minor', 'late_over_60_minor'] as const;
export type AgeColumn = (typeof AGE_COLUMNS)[number];

/** One file that owes something. */
export type BalanceLine = {
  booking_id: string;
  ref: string;
  kind: BookingKind;
  status: string;
  branch_id: string | null;
  currency: string;
  travel_start: string | null;
  departure_id: string | null;
  departure_code: string | null;
  customer_person_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  sales_user_id: string | null;
  sales_user_name: string | null;
  total_minor: number;
  paid_minor: number;
  refunded_minor: number;
  balance_minor: number;
  /** Everything past its instalment's day. */
  late_minor: number;
  /** The day of the oldest unpaid instalment that is past, and how many days ago that was on the agency's day. */
  oldest_due_on: string | null;
  days_late: number;
} & Record<AgeColumn, number>;

export type BalanceTotals = { currency: string; files: number; balance_minor: number; late_minor: number } & Record<AgeColumn, number>;

export interface CustomerBalances extends ListResult<BalanceLine> {
  /** The agency's day the ages are counted from. */
  as_of: string;
  /** Per currency, over every file the filters keep (not only the page shown). */
  totals: BalanceTotals[];
}

export interface BalanceFilters {
  q: string;
  late_only: boolean;
  limit: number;
  offset: number;
}

export function useCustomerBalances(filters: BalanceFilters) {
  return useQuery({
    queryKey: ['dashboard', 'balances', filters],
    queryFn: ({ signal }) =>
      api.get<CustomerBalances>('/customer-balances', { query: { q: filters.q, late_only: filters.late_only ? 'true' : undefined, limit: filters.limit, offset: filters.offset }, signal }),
    placeholderData: keepPreviousData,
  });
}
