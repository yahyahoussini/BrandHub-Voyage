// Agencies as accounts: what the console API answers about them, and the keys their lists are kept under.
import { useQuery } from '@tanstack/react-query';
import type { AgencyStatus } from '@voyage/shared';
import type { SubscriptionStatus } from '../../components/status';
import { api } from '../../core/api';
import type { JournalLine } from '../journal/data';
import type { Subscription } from '../subscriptions/data';

export type LicenceType = 'ODV' | 'DV';
export const LICENCE_TYPES: readonly LicenceType[] = ['ODV', 'DV'];

/** One agency as the list and every agency action answer it. */
export interface Agency {
  id: string;
  slug: string;
  legal_name: string;
  trade_name: string;
  status: AgencyStatus;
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
  default_currency: string;
  default_locale: string;
  timezone: string;
  /** The reason of the suspension, or of the closure once closed. */
  suspended_reason: string | null;
  created_at: string;
  updated_at: string;
  /** The current period: the one covering today, else the latest started, else the next to come; null when none. */
  subscription_id: string | null;
  plan_id: string | null;
  plan_code: string | null;
  plan_name: string | null;
  subscription_status: SubscriptionStatus | null;
  subscription_starts_on: string | null;
  subscription_ends_on: string | null;
  /** Active users. */
  users_count: number;
  /** Every booking ever created. */
  bookings_count: number;
  last_login_at: string | null;
}

export interface AgencyUser {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  /** Role codes, e.g. ['owner']. */
  roles: string[];
  is_owner: boolean;
}

export interface UsageMonth {
  /** 'YYYY-MM' */
  month: string;
  bookings_created: number;
  customers_created: number;
  sign_ins: number;
}

/** GET /agencies/:id */
export interface AgencyDetail extends Agency {
  branches_count: number;
  users: AgencyUser[];
  /** 12 lines, oldest first; the last is this month. */
  usage_by_month: UsageMonth[];
  subscriptions: Subscription[];
  /** The last 20 platform journal lines about this agency. */
  audit: JournalLine[];
}

export interface Usage {
  used: number;
  /** null = the plan sets no limit (or there is no plan). */
  limit: number | null;
  over: boolean;
}

/** GET /agencies/:id/usage: a report; the server does not enforce plan limits on agencies. */
export interface AgencyUsage {
  agency_id: string;
  month: string;
  plan_id: string | null;
  plan_code: string | null;
  plan_name: string | null;
  subscription_status: SubscriptionStatus | null;
  users: Usage;
  branches: Usage;
  bookings_this_month: Usage;
  /** Which limits the platform refuses to go over (true) and which it only counts (false). */
  enforced: { users: boolean; branches: boolean; bookings_this_month: boolean };
}

export interface OwnerRef {
  id: string;
  email: string;
  full_name: string;
}

/** POST /agencies */
export interface CreatedAgency extends Agency {
  owner: OwnerRef & { must_change_password: boolean };
  temporary_password: string;
  /** Where the owner signs in (from AGENCY_HOST); null when the server does not know it. */
  sign_in_url: string | null;
}

/** POST /agencies/:id/reset-owner-password */
export interface OwnerPasswordReset {
  user: OwnerRef & { must_change_password: boolean };
  temporary_password: string;
  sign_in_url: string | null;
}

export const AGENCIES_KEY = ['agencies'] as const;
export const agencyKey = (id: string) => ['agencies', 'one', id] as const;
export const agencyUsageKey = (id: string) => ['agencies', 'one', id, 'usage'] as const;

export function useAgency(id: string) {
  return useQuery({ queryKey: agencyKey(id), queryFn: ({ signal }) => api.get<AgencyDetail>(`/agencies/${id}`, { signal }) });
}

export function useAgencyUsage(id: string) {
  return useQuery({ queryKey: agencyUsageKey(id), queryFn: ({ signal }) => api.get<AgencyUsage>(`/agencies/${id}/usage`, { signal }) });
}
