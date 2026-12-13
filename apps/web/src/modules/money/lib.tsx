// Words and looks the screens of the module share: failures said with amounts written as money, the tone of each
// status, and a few small date helpers.
import { useCallback } from 'react';
import { formatMoney, type InstrumentStatus, type PaymentMethod, type RefundStatus } from '@voyage/shared';
import { ApiError, formatDate, todayIso, type IconName, type Lang, type Tone, type Translate, type TranslateVars } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import type { ScheduleStatus } from './data/account';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const LEFT_OPEN = /\{\w+\}/;

/**
 * The sentence for a failed request. The kit's own wording fills `{placeholders}` with the raw details, and the
 * details of this module's rules are amounts in centimes: here `balance_minor: 250000` becomes `{balance}` =
 * "2 500,00 DH" and a day becomes a readable date. A sentence that still has a hole falls back to the server's own.
 */
export function sayError(error: unknown, t: Translate, lang: Lang, currency = 'MAD'): string {
  if (!(error instanceof ApiError)) {
    if (error instanceof Error && error.message) return error.message;
    return t('common.error.unexpected');
  }
  const vars: TranslateVars = {};
  if (typeof error.details === 'object' && error.details !== null) {
    for (const [name, value] of Object.entries(error.details as Record<string, unknown>)) {
      if (typeof value === 'number' && name.endsWith('_minor')) vars[name.slice(0, -'_minor'.length)] = formatMoney(value, currency);
      else if (typeof value === 'string' && ISO_DAY.test(value)) vars[name] = formatDate(value, lang);
      else if (typeof value === 'string' || typeof value === 'number') vars[name] = value;
    }
  }
  const key = `error.${error.code}`;
  const text = t(key, vars);
  if (text === key || LEFT_OPEN.test(text)) return error.message || t('common.error.unexpected');
  return text;
}

/** sayError bound to the current language: `const say = useSay(currency)`. */
export function useSay(currency = 'MAD'): (error: unknown) => string {
  const { t, lang } = useI18n();
  return useCallback((error: unknown) => sayError(error, t, lang, currency), [t, lang, currency]);
}

/**
 * The field problems of a 400 "validation" that the form can show under a field, and whether some of them
 * name a field the form does not have (those are then said in full instead of being lost).
 */
export function fieldProblems(error: unknown, shown: readonly string[]): { fields: Record<string, string>; unshown: boolean } {
  const all = error instanceof ApiError ? error.fieldErrors : {};
  const fields: Record<string, string> = {};
  let unshown = false;
  for (const [path, message] of Object.entries(all)) {
    if (shown.includes(path)) fields[path] = message;
    else unshown = true;
  }
  return { fields, unshown: unshown || Object.keys(all).length === 0 };
}

export const SCHEDULE_TONE: Record<ScheduleStatus, Tone> = { due: 'warn', partial: 'warn', paid: 'ok', overdue: 'danger', cancelled: 'neutral' };
export const INSTRUMENT_TONE: Record<InstrumentStatus, Tone> = { in_hand: 'paper', deposited: 'info', cleared: 'ok', bounced: 'danger', returned: 'neutral' };
export const REFUND_TONE: Record<RefundStatus, Tone> = { requested: 'warn', approved: 'info', paid: 'ok', rejected: 'neutral' };

export const METHOD_ICON: Record<PaymentMethod, IconName> = {
  cash: 'cash',
  cheque: 'cheque',
  lcn: 'contract',
  transfer: 'bank',
  card: 'card',
  bank_deposit: 'savings',
  online: 'globe',
};

/** The first day of the month `day` falls in. */
export function monthStart(day: string = todayIso()): string {
  return `${day.slice(0, 7)}-01`;
}

/** Trimmed text, or undefined when nothing was typed: optional body fields are left out rather than sent empty. */
export function optional(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** The difference found when a drawer is counted, in words and never by colour alone: none, cash missing, cash in excess. */
export function varianceKey(varianceMinor: number): string {
  if (varianceMinor === 0) return 'money.cash.variance_none';
  return varianceMinor < 0 ? 'money.cash.variance_short' : 'money.cash.variance_over';
}
