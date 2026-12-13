// Dates and numbers through Intl, in the reader's language. Arabic keeps Western digits (nu-latn),
// as Moroccan documents do.
import type { Lang } from './I18nProvider';

/** For dates: Moroccan month names in Arabic (يناير، فبراير، … غشت، شتنبر، نونبر، دجنبر), day-first order everywhere. */
export const LOCALE_TAGS: Record<Lang, string> = { fr: 'fr-MA', ar: 'ar-MA-u-nu-latn', en: 'en-GB' };

// For numbers: French and Arabic screens write them like the amounts ("12 500,5", as formatMoney does), which is
// plain 'fr'. The Moroccan locales would group with a point ("12.500,5") and disagree with every amount beside them.
const NUMBER_TAGS: Record<Lang, string> = { fr: 'fr', ar: 'fr', en: 'en-GB' };

export type DateFormat = 'date' | 'long' | 'short' | 'datetime' | 'time' | 'month' | 'weekday';
export type DateValue = string | number | Date | null | undefined;

const DATE_OPTIONS: Record<DateFormat, Intl.DateTimeFormatOptions> = {
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  short: { day: '2-digit', month: '2-digit', year: 'numeric' },
  datetime: { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  month: { month: 'long', year: 'numeric' },
  weekday: { weekday: 'short', day: 'numeric', month: 'short' },
};

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
function dateFormatter(lang: Lang, format: DateFormat): Intl.DateTimeFormat {
  const id = `${lang}:${format}`;
  let formatter = dateFormatters.get(id);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(LOCALE_TAGS[lang], DATE_OPTIONS[format]);
    dateFormatters.set(id, formatter);
  }
  return formatter;
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 'YYYY-MM-DD' is a calendar day and is read as that day wherever the browser is (no time-zone shift).
 * Anything else (an ISO instant, a Date, a timestamp) is a moment and is shown in the browser's zone.
 */
export function parseDateValue(value: DateValue): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const day = ISO_DAY.exec(value);
    if (day) {
      const date = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
      return Number.isNaN(date.getTime()) ? null : date;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "10 fév. 2027" · long "mercredi 10 février 2027" · short "10/02/2027" · datetime · time · month · weekday. "—" when empty. */
export function formatDate(value: DateValue, lang: Lang, format: DateFormat = 'date'): string {
  const date = parseDateValue(value);
  return date ? dateFormatter(lang, format).format(date) : '—';
}

/** A Date as the 'YYYY-MM-DD' of its local day (the value DateInput and the API use). */
export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

/** Shifts a 'YYYY-MM-DD' day by a number of days. Returns '' when the input is not a day. */
export function addDays(isoDay: string, days: number): string {
  const date = ISO_DAY.test(isoDay) ? parseDateValue(isoDay) : null;
  if (!date) return '';
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

/** Counts and quantities: 12 500 → "12 500" (fr), "12,500" (en). */
export function formatNumber(value: number | null | undefined, lang: Lang, options?: Intl.NumberFormatOptions): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat(NUMBER_TAGS[lang], options).format(value);
}

/** Basis points as a percentage: 2000 → "20 %", 25 → "0,25 %". */
export function formatPercent(basisPoints: number | null | undefined, lang: Lang): string {
  if (basisPoints === null || basisPoints === undefined || Number.isNaN(basisPoints)) return '—';
  return new Intl.NumberFormat(NUMBER_TAGS[lang], { style: 'percent', maximumFractionDigits: 2 }).format(basisPoints / 10000);
}
