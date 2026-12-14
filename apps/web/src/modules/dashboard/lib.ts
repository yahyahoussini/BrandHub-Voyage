// Small helpers of the dashboard screens: where a line of the to-do list leads, the tone of a priority, the
// moments a "put aside" can last until.
import type { Tone } from '@voyage/ui';
import type { Priority } from './data';

/** The kinds of to-do lines the server raises or computes (dashboard README), each worded under `dashboard.kind.<kind>`. */
export const KINDS = [
  'task',
  'instalment_overdue',
  'option_expiring',
  'paper_to_deposit',
  'passport_expiring',
  'visa_deadline_near',
  'cheque_bounced',
  'cash_threshold',
  'cash_variance',
  'refund_to_approve',
  'refund_to_pay',
  'departure_rescheduled',
  'visa_to_cancel',
  'rooming_changed',
  'low_rating',
  'incident_critical',
] as const;

export const PRIORITY_TONE: Record<Priority, Tone> = { urgent: 'danger', high: 'warn', normal: 'info', low: 'neutral' };

/**
 * The page that acts on the record a line is about, at the addresses the modules agreed on. A payment line about
 * a cheque or LCN goes to the cheques to deposit. Null when no page shows that kind of record.
 */
export function entityPath(entityType: string | null, entityId: string | null, kind?: string): string | null {
  if (!entityType || !entityId) return null;
  switch (entityType) {
    case 'booking':
      return `/bookings/${entityId}`;
    case 'departure':
      if (kind === 'visa_deadline_near' || kind === 'visa_to_cancel') return `/visa/${entityId}`;
      if (kind === 'rooming_changed') return `/rooming/${entityId}`;
      return `/departures/${entityId}`;
    case 'person':
      return `/customers/${entityId}`;
    case 'organisation':
      return `/organisations/${entityId}`;
    case 'lead':
      return `/leads/${entityId}`;
    case 'payment':
      return kind === 'paper_to_deposit' || kind === 'cheque_bounced' ? '/cheques' : `/print/receipts/${entityId}`;
    case 'refund':
      return '/refunds';
    case 'invoice':
      return `/print/invoices/${entityId}`;
    case 'cash_session':
      return '/cash';
    case 'expense':
      return '/expenses';
    case 'supplier':
      return `/suppliers/${entityId}`;
    case 'visa_case':
      return '/visa';
    case 'incident':
      return `/quality/incidents?id=${entityId}`;
    case 'public_review':
      return `/quality/feedback?tab=reviews&review_id=${entityId}`;
    case 'feedback':
    case 'feedback_invitation':
      return '/quality/feedback';
    case 'commission':
      return '/commissions';
    default:
      return null;
  }
}

/** An instant with its offset for a day and an hour on this device's clock (the server wants a date-time with offset). */
export function instantOn(day: string, hour: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, date, hour, 0, 0, 0).toISOString();
}

/** Tomorrow, in three days and next Monday, at 8:00 on this device's clock. */
export function snoozeChoices(now: Date = new Date()): Array<{ id: 'tomorrow' | 'three_days' | 'next_week'; until: string }> {
  const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 8, 0, 0, 0).toISOString();
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    { id: 'tomorrow', until: at(1) },
    { id: 'three_days', until: at(3) },
    { id: 'next_week', until: at(toMonday) },
  ];
}
