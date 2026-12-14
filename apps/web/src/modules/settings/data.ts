// The requests of the settings screens (apps/server/src/modules/settings; the logo goes through the files module).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgencySettings, Locale, Permission } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

// --- Agency ----------------------------------------------------------------------------------------------------------

export type LicenceType = 'ODV' | 'DV';

export interface Subscription {
  status: string;
  starts_on: string;
  ends_on: string | null;
  plan_code: string;
  plan_name: string;
  max_users: number | null;
  max_branches: number | null;
}

/** What the plan allows (null: no limit). The limits stay those of the last period when it ended and BrandHub wrote no new one. */
export interface PlanLimits {
  plan_code: string | null;
  plan_name: string | null;
  max_users: number | null;
  max_branches: number | null;
  max_bookings_per_month: number | null;
}

/** What the agency uses today; `month` is the month the files are counted in ('YYYY-MM'). */
export interface PlanUsage {
  month: string;
  active_users: number;
  active_branches: number;
  bookings_this_month: number;
}

/** GET /agency and the answer of PATCH /agency. */
export interface Agency {
  id: string;
  slug: string;
  legal_name: string;
  trade_name: string;
  status: string;
  licence_type: LicenceType | null;
  licence_no: string | null;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  patente: string | null;
  cnss: string | null;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  logo_attachment_id: string | null;
  default_currency: string;
  default_locale: Locale;
  timezone: string;
  /** Every rule, with the defaults filled in. */
  settings: AgencySettings;
  settings_defaults: AgencySettings;
  subscription: Subscription | null;
  limits: PlanLimits;
  usage: PlanUsage;
}

export interface AgencyProfileInput {
  legal_name: string;
  trade_name: string;
  licence_type: LicenceType | null;
  licence_no: string | null;
  ice: string | null;
  rc: string | null;
  if_no: string | null;
  patente: string | null;
  cnss: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  default_locale: Locale;
}

export type AgencyPatch = Partial<AgencyProfileInput> & { logo_attachment_id?: string | null; settings?: Partial<AgencySettings> };

const AGENCY_KEY = ['settings', 'agency'] as const;

export function useAgency() {
  return useQuery({ queryKey: AGENCY_KEY, queryFn: ({ signal }) => api.get<Agency>('/agency', { signal }) });
}

export function useSaveAgency() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: AgencyPatch) => api.patch<Agency>('/agency', patch),
    onSuccess: (saved) => queryClient.setQueryData(AGENCY_KEY, saved),
  });
}

/** The server refuses more than 10 MB; a logo is far smaller, and a heavy one slows every printed receipt. */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/** Stores the image, names it as the logo, then removes the image it replaces. */
export function useSetLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, previousId }: { file: File; previousId: string | null }) => {
      const uploaded = await api.upload<{ id: string }>('/attachments', file, { query: { entity_type: 'agency', kind: 'logo', file_name: file.name } });
      const saved = await api.patch<Agency>('/agency', { logo_attachment_id: uploaded.id });
      if (previousId && previousId !== uploaded.id) await api.del(`/attachments/${previousId}`);
      return saved;
    },
    onSuccess: (saved) => queryClient.setQueryData(AGENCY_KEY, saved),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['settings', 'logo'] }),
  });
}

/** Deleting the image is enough: the server takes it off the agency in the same step. */
export function useRemoveLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => api.del<{ ok: true }>(`/attachments/${attachmentId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: AGENCY_KEY }),
  });
}

/** The logo's bytes, to draw it: the download needs the session, so an <img src> to the API would not carry it. */
export function useLogoImage(attachmentId: string | null) {
  return useQuery({
    queryKey: ['settings', 'logo', attachmentId],
    queryFn: async ({ signal }) => (await api.download(`/attachments/${attachmentId}/download`, { signal })).blob,
    enabled: attachmentId !== null,
    staleTime: Infinity,
  });
}

// --- Branches --------------------------------------------------------------------------------------------------------

export interface Branch {
  id: string;
  code: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  is_head_office: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  active_user_count: number;
}

export interface BranchInput {
  code: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
}

/** `details.users` of the `branch_has_users` refusal: who still works in the branch. */
export interface BranchUser {
  id: string;
  full_name: string;
  email: string;
  home_branch: boolean;
  role_limited_here: boolean;
}

export interface BranchFilters {
  q: string;
  is_active: boolean | undefined;
  limit: number;
  offset: number;
}

export function useBranches(filters: BranchFilters) {
  return useQuery({
    queryKey: ['settings', 'branches', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<Branch>>('/branches', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Every branch, for the choices of the user screens (an agency has a handful). */
export function useAllBranches() {
  return useQuery({
    queryKey: ['settings', 'branches', 'all'],
    queryFn: async ({ signal }) => (await api.get<ListResult<Branch>>('/branches', { query: { limit: 200 }, signal })).items,
  });
}

export function useSaveBranch(id: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: BranchInput; idempotencyKey: string }) =>
      id === undefined ? api.post<Branch>('/branches', input, { idempotencyKey }) : api.patch<Branch>(`/branches/${id}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings', 'branches'] }),
  });
}

export type BranchAction = 'activate' | 'deactivate' | 'head_office';

export function useBranchAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: BranchAction }) =>
      action === 'head_office' ? api.patch<Branch>(`/branches/${id}`, { is_head_office: true }) : api.post<Branch>(`/branches/${id}/${action}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['settings', 'branches'] }),
  });
}

// --- Roles and rights ------------------------------------------------------------------------------------------------

export interface Role {
  id: string;
  code: string;
  name: string;
  name_ar: string | null;
  name_en: string | null;
  permissions: Permission[];
  is_system: boolean;
  created_at: string;
  updated_at: string;
  user_count: number;
}

export interface RoleInput {
  name: string;
  name_ar: string | null;
  name_en: string | null;
  permissions: Permission[];
}

export interface Label {
  fr: string;
  ar: string;
  en: string;
}

export interface PermissionGroup {
  id: string;
  label: Label;
  permissions: Array<{ code: Permission; label: Label }>;
}

export function useRoles() {
  return useQuery({
    queryKey: ['settings', 'roles'],
    queryFn: async ({ signal }) => (await api.get<ListResult<Role>>('/roles', { signal })).items,
  });
}

/** The rights, grouped and worded by the server: the list does not change while the application is open. */
export function usePermissionGroups() {
  return useQuery({
    queryKey: ['settings', 'permissions'],
    queryFn: async ({ signal }) => (await api.get<{ groups: PermissionGroup[] }>('/permissions', { signal })).groups,
    staleTime: Infinity,
  });
}

export function useSaveRole(id: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ code, input, idempotencyKey }: { code: string; input: RoleInput; idempotencyKey: string }) =>
      id === undefined ? api.post<Role>('/roles', { code, ...input }, { idempotencyKey }) : api.patch<Role>(`/roles/${id}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings', 'roles'] }),
  });
}

export function useDeleteRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(`/roles/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['settings', 'roles'] }),
  });
}

// --- Users -----------------------------------------------------------------------------------------------------------

export interface UserRole {
  role_id: string;
  code: string;
  name: string;
  is_system: boolean;
  /** null: the role is held for every branch. */
  branch_id: string | null;
}

export interface User {
  id: string;
  /** The branch the user works in; null: none in particular. */
  branch_id: string | null;
  email: string;
  full_name: string;
  phone: string | null;
  locale: Locale;
  is_active: boolean;
  must_change_password: boolean;
  failed_logins: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  roles: UserRole[];
  active_session_count: number;
}

export interface RoleAssignment {
  role_id: string;
  branch_id: string | null;
}

export interface UserInput {
  full_name: string;
  phone: string | null;
  locale: Locale;
  branch_id: string | null;
}

export interface UserFilters {
  q: string;
  is_active: boolean | undefined;
  branch_id: string;
  role_id: string;
  limit: number;
  offset: number;
}

export function useUsers(filters: UserFilters) {
  return useQuery({
    queryKey: ['settings', 'users', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<User>>('/users', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

function useUsersChanged() {
  const queryClient = useQueryClient();
  // A user created, moved or deactivated also changes the counts shown on the branch and role screens.
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: ['settings', 'users'] }), queryClient.invalidateQueries({ queryKey: ['settings', 'branches'] }), queryClient.invalidateQueries({ queryKey: ['settings', 'roles'] })]);
}

/** The answer carries the one-time password: the server refuses an idempotency key here, so none is sent. */
export function useCreateUser() {
  const changed = useUsersChanged();
  return useMutation({
    mutationFn: (input: UserInput & { email: string; roles: RoleAssignment[] }) => api.post<User & { temporary_password: string }>('/users', input),
    onSuccess: changed,
  });
}

export function useUpdateUser() {
  const changed = useUsersChanged();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<UserInput> & { email?: string; is_active?: boolean } }) => api.patch<User>(`/users/${id}`, patch),
    onSuccess: changed,
  });
}

/** Replaces every role of the user. */
export function useSetUserRoles() {
  const changed = useUsersChanged();
  return useMutation({
    mutationFn: ({ id, roles }: { id: string; roles: RoleAssignment[] }) => api.put<User>(`/users/${id}/roles`, { roles }),
    onSuccess: changed,
  });
}

export interface PasswordReset {
  ok: true;
  id: string;
  email: string;
  temporary_password: string;
  sessions_revoked: number;
}

/** No idempotency key either: the answer is a one-time password. */
export function useResetPassword() {
  const changed = useUsersChanged();
  return useMutation({ mutationFn: (id: string) => api.post<PasswordReset>(`/users/${id}/reset-password`), onSuccess: changed });
}

export function useRevokeSessions() {
  const changed = useUsersChanged();
  return useMutation({ mutationFn: (id: string) => api.post<{ ok: true; revoked: number }>(`/users/${id}/revoke-sessions`), onSuccess: changed });
}

// --- Journal ---------------------------------------------------------------------------------------------------------

export interface JournalEntry {
  id: string;
  at: string;
  user_id: string | null;
  /** null: done by the system itself (a scheduled job, BrandHub's back office). */
  user_name: string | null;
  action: string;
  /** How the action reads in the three languages; null for an action this version of the server no longer writes. */
  action_label?: Label | null;
  entity_type: string | null;
  entity_id: string | null;
  summary: string | null;
  detail: unknown;
  ip: string | null;
}

export interface JournalFilters {
  q: string;
  user_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  from: string;
  to: string;
  limit: number;
  offset: number;
}

export function useJournal(filters: JournalFilters) {
  return useQuery({
    queryKey: ['settings', 'journal', filters],
    queryFn: ({ signal }) => api.get<ListResult<JournalEntry>>('/audit-log', { query: { ...filters }, signal }),
    placeholderData: keepPreviousData,
  });
}

export interface JournalAction {
  action: string;
  label: Label;
}

/** Every action a journal can hold, worded by the server: the list does not change while the application is open. */
export function useJournalActions() {
  return useQuery({
    queryKey: ['settings', 'journal-actions'],
    queryFn: async ({ signal }) => (await api.get<ListResult<JournalAction>>('/audit-log/actions', { signal })).items,
    staleTime: Infinity,
  });
}

export interface Colleague {
  id: string;
  full_name: string;
  branch_id: string | null;
  is_active: boolean;
}

/** Everyone who ever acted, former colleagues included: the journal keeps their lines. */
export function useEveryUser() {
  return useQuery({
    queryKey: ['settings', 'directory'],
    queryFn: async ({ signal }) => (await api.get<ListResult<Colleague>>('/users/directory', { query: { include_inactive: true }, signal })).items,
  });
}
