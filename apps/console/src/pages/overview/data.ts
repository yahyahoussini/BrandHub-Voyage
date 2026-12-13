// GET /console-api/stats: the numbers of the first screen. Counts and dates only.
import { useQuery } from '@tanstack/react-query';
import type { AgencyStatus } from '@voyage/shared';
import type { SubscriptionStatus } from '../../components/status';
import { api } from '../../core/api';

export interface EndingSubscription {
  id: string;
  agency_id: string;
  agency_slug: string;
  agency_trade_name: string;
  agency_status: AgencyStatus;
  plan_id: string;
  plan_code: string;
  plan_name: string;
  status: SubscriptionStatus;
  starts_on: string;
  ends_on: string;
  price_minor: number;
  currency: string;
  days_left: number;
}

export interface ActiveAgency {
  agency_id: string;
  slug: string;
  trade_name: string;
  status: AgencyStatus;
  bookings_created: number;
}

export interface Stats {
  generated_at: string;
  agencies: { total: number; by_status: Record<AgencyStatus, number>; created_this_month: number };
  subscriptions: {
    active_count: number;
    monthly_total_mad_minor: number;
    monthly_other_currencies: { currency: string; count: number; monthly_minor: number }[];
    ending_within_30_days_count: number;
    /** The first 50, soonest first. */
    ending_within_30_days: EndingSubscription[];
  };
  most_active_agencies: ActiveAgency[];
}

export function useStats() {
  return useQuery({ queryKey: ['stats'], queryFn: ({ signal }) => api.get<Stats>('/stats', { signal }) });
}
