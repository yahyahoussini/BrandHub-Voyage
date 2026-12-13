// Plans as GET /console-api/plans answers them.
import { useQuery } from '@tanstack/react-query';
import { api, type ListResult } from '../../core/api';

export type BillingPeriod = 'month' | 'year';

export interface Plan {
  id: string;
  code: string;
  name: string;
  /** Per billing period, in minor units. */
  price_minor: number;
  currency: string;
  billing_period: BillingPeriod;
  /** null = no limit. */
  max_users: number | null;
  max_branches: number | null;
  max_bookings_per_month: number | null;
  features: Record<string, unknown>;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  monthly_price_minor: number;
  /** Periods ever written on this plan. */
  subscriptions_count: number;
  /** Agencies whose period on this plan covers today. */
  agencies_count: number;
}

export const PLANS_KEY = ['plans'] as const;

/** Every plan (BrandHub sells a handful): the lists and the pickers filter it themselves. */
export function usePlans() {
  return useQuery({
    queryKey: PLANS_KEY,
    queryFn: ({ signal }) => api.get<ListResult<Plan>>('/plans', { query: { limit: 500 }, signal }).then((list) => list.items),
  });
}
