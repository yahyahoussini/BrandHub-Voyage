// What the finance screens share: failures said with amounts written as money, field problems of a 400,
// exchange rates typed by hand, and the small date helpers of the filters.
import { useCallback } from 'react';
import { formatMoney } from '@voyage/shared';
import { ApiError, formatDate, formatNumber, todayIso, type Lang, type Translate, type TranslateVars } from '@voyage/ui';
import { useI18n } from '../../core/i18n';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const LEFT_OPEN = /\{\w+\}/;

/**
 * The sentence for a failed request. The details of the finance rules carry amounts in centimes and days: here
 * `remaining_minor: 250000` becomes `{remaining}` = "2 500,00 DH" and a day a readable date. A sentence that still has
 * a hole falls back to the server's own.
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

/** Trimmed text, or undefined when nothing was typed: optional body fields are left out rather than sent empty. */
export function optional(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** The first day of the year `day` falls in. */
export function yearStart(day: string = todayIso()): string {
  return `${day.slice(0, 4)}-01-01`;
}

/** The last day of the year `day` falls in. */
export function yearEnd(day: string = todayIso()): string {
  return `${day.slice(0, 4)}-12-31`;
}

/**
 * A rate or a quantity typed by hand ("10,85", "10.85", Arabic digits). Null when empty, NaN when it is not a number.
 * The server takes rates to 8 decimals and quantities to 2.
 */
export function parseDecimal(text: string): number | null {
  const western = text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace(/[\s  ]/g, '').replace(',', '.');
  if (western === '') return null;
  if (!/^\d+(\.\d+)?$/.test(western)) return Number.NaN;
  return Number(western);
}

/** At most `places` decimals. */
export function hasAtMostDecimals(value: number, places: number): boolean {
  const factor = 10 ** places;
  return Math.abs(value * factor - Math.round(value * factor)) < 1e-6;
}

/** A rate as the agency reads it: "10,8500" (fr, ar) / "10.8500" (en), four decimals at least, eight at most. */
export function rateText(rate: number, lang: Lang): string {
  return formatNumber(rate, lang, { minimumFractionDigits: 4, maximumFractionDigits: 8 });
}

/** A currency code typed in a form: three capitals. */
export const CURRENCY_CODE = /^[A-Z]{3}$/;

/** The currencies the agencies deal in, offered first; any other three-letter code can be typed. */
export const COMMON_CURRENCIES = ['MAD', 'SAR', 'EUR', 'USD', 'AED', 'TRY', 'EGP', 'GBP'] as const;

/**
 * A rate typed in a form, checked as the server checks it: empty is "take the recorded one" (undefined), otherwise
 * a number above 0, at most 1 000 000, with at most 8 decimals. `invalid` names the problem for the field.
 */
export function readRate(text: string): { rate: number | undefined; invalid: boolean } {
  const value = parseDecimal(text);
  if (value === null) return { rate: undefined, invalid: false };
  if (Number.isNaN(value) || value <= 0 || value > 1_000_000 || !hasAtMostDecimals(value, 8)) return { rate: undefined, invalid: true };
  return { rate: value, invalid: false };
}
