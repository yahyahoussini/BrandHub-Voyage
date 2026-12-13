// Statuses as the back office shows them: always a word in a pill, the colour only supports it.
import type { AgencyStatus } from '@voyage/shared';
import { StatusPill, enumKey, useI18n, type Tone } from '@voyage/ui';

const AGENCY_TONE: Record<AgencyStatus, Tone> = { trial: 'warn', active: 'ok', suspended: 'danger', closed: 'neutral' };

export function AgencyStatusPill({ status }: { status: AgencyStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={AGENCY_TONE[status]}>{t(enumKey('agency_status', status))}</StatusPill>;
}

/** The statuses a subscription period is stored with; `expired` is also what a period past its end date reads. */
export const SUBSCRIPTION_STATUSES = ['trial', 'active', 'past_due', 'cancelled', 'expired'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

const SUBSCRIPTION_TONE: Record<SubscriptionStatus, Tone> = { trial: 'warn', active: 'ok', past_due: 'danger', cancelled: 'neutral', expired: 'neutral' };

export function subscriptionStatusKey(status: SubscriptionStatus): string {
  return `subscriptions.status.${status}`;
}

/** `status` null: the agency has no subscription period at all. */
export function SubscriptionStatusPill({ status }: { status: SubscriptionStatus | null }) {
  const { t } = useI18n();
  if (status === null) return <StatusPill tone="neutral">{t('subscriptions.status.none')}</StatusPill>;
  return <StatusPill tone={SUBSCRIPTION_TONE[status]}>{t(subscriptionStatusKey(status))}</StatusPill>;
}

/** Days until a period ends, in words: "Aujourd'hui", "12 jours". */
export function DaysLeft({ days }: { days: number }) {
  const { t } = useI18n();
  return <>{days <= 0 ? t('common.today') : t('console.days_left', { count: days })}</>;
}
