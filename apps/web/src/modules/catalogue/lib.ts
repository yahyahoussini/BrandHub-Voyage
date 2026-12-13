// What the catalogue screens share that is not a component: tones, small formatters, field checks and the wording
// of the server's refusals.
import { useCallback } from 'react';
import { ApiError, errorText, formatNumber, isApiError, useI18n, type IconName, type Lang, type Tone, type Translate } from '@voyage/ui';
import { CONTRACT_STATUSES, RECORD_STATES, type ContractStatus, type RecordState } from './data';

// ── Contract status ──
export const CONTRACT_TONE: Record<ContractStatus, Tone> = { draft: 'neutral', active: 'ok', expired: 'warn', terminated: 'danger' };
export const CONTRACT_ICON: Record<ContractStatus, IconName> = { draft: 'edit', active: 'check', expired: 'pending', terminated: 'block' };
export const isContractStatus = (value: string | null): value is ContractStatus => (CONTRACT_STATUSES as readonly string[]).includes(value ?? '');

// ── List addresses ──
export const PAGE_SIZES = [25, 50, 100];
export const isDay = (value: string | null): value is string => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
export const isId = (value: string | null): value is string => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value ?? '');

export function readState(params: URLSearchParams): RecordState {
  const state = params.get('state');
  return (RECORD_STATES as readonly string[]).includes(state ?? '') ? (state as RecordState) : 'active';
}

export function readPage(params: URLSearchParams): { limit: number; offset: number } {
  const limit = Number(params.get('limit'));
  const offset = Number(params.get('offset'));
  return { limit: PAGE_SIZES.includes(limit) ? limit : 25, offset: Number.isInteger(offset) && offset > 0 ? offset : 0 };
}

/**
 * The address with some filters changed. Values that are the default leave the address; any change of filter
 * starts again from the first page.
 */
export function withFilters(params: URLSearchParams, patch: Record<string, string | number>): URLSearchParams {
  const next = new URLSearchParams(params);
  if (!('offset' in patch)) next.delete('offset');
  for (const [key, value] of Object.entries(patch)) {
    if (value === '' || value === 0 || (key === 'state' && value === 'active') || (key === 'limit' && value === 25)) next.delete(key);
    else next.set(key, String(value));
  }
  return next;
}

// ── Formats ──
const CURRENCIES = ['MAD', 'SAR', 'EUR', 'USD', 'AED', 'TRY'];
/** The currencies offered in the forms; a code already stored stays selectable. */
export function currencyOptions(...alsoKeep: (string | null | undefined)[]): { value: string; label: string }[] {
  const codes = [...CURRENCIES];
  for (const code of alsoKeep) if (code && !codes.includes(code)) codes.push(code);
  return codes.map((code) => ({ value: code, label: code === 'MAD' ? 'MAD (DH)' : code }));
}

/** "350 m", "1,2 km": the distance to the Haram the way people say it. */
export function distanceText(metres: number, lang: Lang): string {
  if (metres < 1000) return `${formatNumber(metres, lang)} m`;
  return `${formatNumber(Math.round(metres / 100) / 10, lang, { maximumFractionDigits: 1 })} km`;
}

/** "Arabie saoudite" for "SA", in the language of the screen; the code itself when the browser does not know it. */
export function countryName(code: string | null | undefined, lang: Lang): string {
  if (!code) return '';
  try {
    return new Intl.DisplayNames([lang], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** "240 Ko", "1,4 Mo". */
export function fileSizeText(bytes: number, lang: Lang, t: Translate): string {
  if (bytes < 1024 * 1024) return t('catalogue.files.size_kb', { size: formatNumber(Math.max(1, Math.round(bytes / 1024)), lang) });
  return t('catalogue.files.size_mb', { size: formatNumber(Math.round((bytes / (1024 * 1024)) * 10) / 10, lang, { maximumFractionDigits: 1 }) });
}

/** A rate in basis points as the text of a percentage box: 2000 → "20", 1050 → "10,5". */
export function rateText(basisPoints: number): string {
  return String(basisPoints / 100).replace('.', ',');
}

/** The text of a percentage box as basis points; null when it is not a rate between 0 and 100 with two decimals at most. */
export function parseRate(text: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return basisPoints > 10_000 ? null : basisPoints;
}

// ── Field checks (the same the handlers make) ──
export const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());
export const PHONE_PATTERN = /^[+0-9 ().-]{5,30}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const COUNTRY_PATTERN = /^[A-Za-z]{2}$/;
export const IATA_PATTERN = /^[A-Za-z0-9]{2,8}$/;
export const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/;
export const URL_PATTERN = /^https?:\/\/\S+$/;

// ── Failures in words ──
/** Field errors of a 400 `validation`, keyed by field name; empty for any other failure. */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  return error instanceof ApiError ? error.fieldErrors : {};
}

/**
 * The sentence for a refusal of the catalogue or files endpoints: `error.<code>` from the dictionaries, except for the
 * codes whose general wording would mislead here (a contract's status move, a service code, a contract's scan, its dates).
 */
export function catalogueErrorText(error: unknown, t: Translate): string {
  if (!isApiError(error)) return errorText(error, t);
  const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
  if (error.code === 'bad_status' && isContractStatus(String(details.from)) && isContractStatus(String(details.to))) {
    return t('catalogue.error.bad_move', { from: t(`catalogue.contract_status.${String(details.from)}`), to: t(`catalogue.contract_status.${String(details.to)}`) });
  }
  if (error.code === 'duplicate') return t('catalogue.error.code_taken');
  if (error.code === 'still_referenced') return t('catalogue.error.file_in_use');
  // Other modules word `bad_dates` for their own records (a passport's dates): the catalogue's meaning is a contract's.
  if (error.code === 'bad_dates') return t('catalogue.rule.bad_dates');
  return errorText(error, t);
}

/** catalogueErrorText bound to the current language. */
export function useSay(): (error: unknown) => string {
  const { t } = useI18n();
  return useCallback((error: unknown) => catalogueErrorText(error, t), [t]);
}
