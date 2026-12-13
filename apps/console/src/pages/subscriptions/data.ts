// Subscription periods as the console API answers them.
import type { AgencyStatus } from '@voyage/shared';
import type { SubscriptionStatus } from '../../components/status';
import type { BillingPeriod } from '../plans/data';

export interface Subscription {
  id: string;
  agency_id: string;
  plan_id: string;
  /** What is stored. */
  status: SubscriptionStatus;
  starts_on: string;
  /** null = no end date. */
  ends_on: string | null;
  /** Per billing period of the plan, in minor units. */
  price_minor: number;
  currency: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  /** What to show: `expired` once the end date of an open period has passed. */
  effective_status: SubscriptionStatus;
  plan_code: string;
  plan_name: string;
  billing_period: BillingPeriod;
  monthly_price_minor: number;
  agency_slug: string;
  agency_trade_name: string;
  agency_status: AgencyStatus;
}

/** POST /agencies/:id/subscriptions also says what it did to the periods around the new one. */
export interface OpenedSubscription extends Subscription {
  closed_subscription_ids: string[];
  replaced_subscription_ids: string[];
  agency_activated: boolean;
}

export const SUBSCRIPTIONS_KEY = ['subscriptions'] as const;
