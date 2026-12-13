// Small pieces the departures screens share: what a status looks like and where it may go, how a server refusal is
// put into words, days and nights on 'YYYY-MM-DD' strings, and flight times read at the airport's own clock.
import { useCallback } from 'react';
import type { DepartureStatus } from '@voyage/shared';
import { ApiError, enumKey, errorText, formatDate, isApiError, useI18n, type IconName, type Lang, type Tone, type Translate } from '@voyage/ui';
import type { DepartureDetail, PriceRow, Stay } from './data';

// ── Status ──
export const STATUS_TONE: Record<DepartureStatus, Tone> = { draft: 'neutral', open: 'ok', closed: 'warn', departed: 'info', completed: 'neutral', cancelled: 'danger' };
export const STATUS_ICON: Record<DepartureStatus, IconName> = { draft: 'edit', open: 'check', closed: 'lock', departed: 'departure', completed: 'check-all', cancelled: 'block' };

/** The server's state machine (status.ts): the moves a user may ask for from each status. */
export const NEXT_STATUS: Record<DepartureStatus, DepartureStatus[]> = {
  draft: ['open', 'cancelled'],
  open: ['closed', 'cancelled'],
  closed: ['open', 'departed', 'cancelled'],
  departed: ['completed'],
  completed: [],
  cancelled: [],
};

/** A completed or cancelled departure is a record of what happened: the server refuses every change. */
export function isLocked(status: DepartureStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

// ── Currencies offered in the forms (any 3-letter code already stored stays selectable) ──
const CURRENCIES = ['MAD', 'SAR', 'EUR', 'USD', 'AED', 'TRY'];
export function currencyOptions(...alsoKeep: (string | null | undefined)[]): { value: string; label: string }[] {
  const codes = [...CURRENCIES];
  for (const code of alsoKeep) if (code && !codes.includes(code)) codes.push(code);
  return codes.map((code) => ({ value: code, label: code === 'MAD' ? 'MAD (DH)' : code }));
}

// ── Days ──
const DAY_MS = 86_400_000;
const utcDay = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** Days from one 'YYYY-MM-DD' to another (positive when `to` is later); NaN when either is not a day. */
export function dayDiff(from: string, to: string): number {
  return Math.round((utcDay(to) - utcDay(from)) / DAY_MS);
}

export function shiftDay(day: string, days: number): string {
  return new Date(utcDay(day) + days * DAY_MS).toISOString().slice(0, 10);
}

// ── Nights covered by stays ──
export interface NightSegment {
  from: string;
  to: string;
  nights: number;
  /** null: no stay covers these nights. */
  stay: Stay | null;
}

/**
 * The nights of the trip for one tier, cut into what each stay covers and what nothing covers yet.
 * A stay without a tier counts for every tier (the server's own rule for its `stays` readiness item).
 */
export function nightSegments(departsOn: string, returnsOn: string, stays: Stay[], tierId: string | null): NightSegment[] {
  const mine = stays.filter((stay) => stay.tier_id === null || stay.tier_id === tierId).sort((a, b) => (a.check_in < b.check_in ? -1 : 1));
  const segments: NightSegment[] = [];
  let cursor = departsOn;
  for (const stay of mine) {
    if (stay.check_out <= cursor) continue;
    const start = stay.check_in > cursor ? stay.check_in : cursor;
    if (start > cursor) segments.push({ from: cursor, to: start, nights: dayDiff(cursor, start), stay: null });
    const end = stay.check_out < returnsOn ? stay.check_out : returnsOn;
    if (end > start) segments.push({ from: start, to: end, nights: dayDiff(start, end), stay });
    cursor = end > cursor ? end : cursor;
  }
  if (cursor < returnsOn) segments.push({ from: cursor, to: returnsOn, nights: dayDiff(cursor, returnsOn), stay: null });
  return segments;
}

// ── Prices ──
export const cellKey = (tierId: string, paxType: string, occupancy: number): string => `${tierId}|${paxType}|${occupancy}`;

export function priceMap(prices: PriceRow[]): Map<string, number> {
  return new Map(prices.map((price) => [cellKey(price.tier_id, price.pax_type, price.occupancy), price.price_minor]));
}

// ── Flight times ──
// A flight time is an instant on the server and a wall-clock time on a ticket: "14:30" at the airport it names.
// The screens show and take it in the airport's own zone when the airport is one agencies fly from or to, and in
// the browser's zone otherwise (said beside the field).
const AIRPORT_ZONES: Record<string, string> = {
  // Morocco
  CMN: 'Africa/Casablanca', RAK: 'Africa/Casablanca', RBA: 'Africa/Casablanca', FEZ: 'Africa/Casablanca', TNG: 'Africa/Casablanca', AGA: 'Africa/Casablanca',
  OUD: 'Africa/Casablanca', NDR: 'Africa/Casablanca', TTU: 'Africa/Casablanca', ERH: 'Africa/Casablanca', OZZ: 'Africa/Casablanca', EUN: 'Africa/Casablanca',
  VIL: 'Africa/Casablanca', AHU: 'Africa/Casablanca', ESU: 'Africa/Casablanca',
  // Saudi Arabia
  JED: 'Asia/Riyadh', MED: 'Asia/Riyadh', RUH: 'Asia/Riyadh', DMM: 'Asia/Riyadh', TIF: 'Asia/Riyadh', YNB: 'Asia/Riyadh',
  // Usual connections and organised-tour destinations
  IST: 'Europe/Istanbul', SAW: 'Europe/Istanbul', AYT: 'Europe/Istanbul', CAI: 'Africa/Cairo', TUN: 'Africa/Tunis', ALG: 'Africa/Algiers',
  DXB: 'Asia/Dubai', AUH: 'Asia/Dubai', SHJ: 'Asia/Dubai', DOH: 'Asia/Qatar', AMM: 'Asia/Amman', KWI: 'Asia/Kuwait', BAH: 'Asia/Bahrain', MCT: 'Asia/Muscat',
  CDG: 'Europe/Paris', ORY: 'Europe/Paris', MAD: 'Europe/Madrid', BCN: 'Europe/Madrid', AGP: 'Europe/Madrid', LIS: 'Europe/Lisbon', FCO: 'Europe/Rome',
  MXP: 'Europe/Rome', LHR: 'Europe/London', LGW: 'Europe/London', FRA: 'Europe/Berlin', BRU: 'Europe/Brussels', AMS: 'Europe/Amsterdam',
  KUL: 'Asia/Kuala_Lumpur', DSS: 'Africa/Dakar', NKC: 'Africa/Nouakchott',
};

/** The IANA zone of an airport given by its code, or null when the code is not in the table. */
export function airportZone(airport: string | null | undefined): string | null {
  return AIRPORT_ZONES[(airport ?? '').trim().toUpperCase()] ?? null;
}

function zoneParts(instant: number, zone: string | null): Record<string, string> {
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone ?? undefined, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return Object.fromEntries(formatter.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
}

/** An instant as the 'YYYY-MM-DDTHH:mm' a datetime-local box takes, read on the clock of `zone` (null: the browser's). */
export function instantToLocal(iso: string | null, zone: string | null): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const p = zoneParts(time, zone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** 'YYYY-MM-DDTHH:mm' on the clock of `zone` (null: the browser's) as an ISO instant; null when the text is not a time. */
export function localToInstant(local: string, zone: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  if (zone === null) {
    const date = new Date(year, month - 1, day, hour, minute);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  // What the wall clock would read as UTC, then corrected by the zone's offset at that moment (twice: the first
  // guess may sit on the other side of a clock change).
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let instant = wall;
  for (let pass = 0; pass < 2; pass += 1) {
    const p = zoneParts(instant, zone);
    const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    instant += wall - shown;
  }
  return Number.isNaN(instant) ? null : new Date(instant).toISOString();
}

/** "10 fév. 2027 14:30" on the clock of the airport (the browser's clock when the airport is not known). */
export function formatFlightTime(iso: string | null, airport: string, lang: Lang): string {
  const local = instantToLocal(iso, airportZone(airport));
  if (local === '') return '—';
  return `${formatDate(local.slice(0, 10), lang)} ${local.slice(11)}`;
}

// ── Failures in words ──
/** Field errors of a 400 `validation`, keyed by field name; empty for any other failure. */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  return error instanceof ApiError ? error.fieldErrors : {};
}

function detailsOf(error: ApiError): Record<string, unknown> {
  return typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
}

/**
 * The sentence for a refusal of the departures endpoints. Most codes are plain `error.<code>` texts; a few carry
 * details worth wording properly: what is missing to open, a date, a status.
 */
export function departureErrorText(error: unknown, t: Translate, lang: Lang): string {
  if (!isApiError(error)) return errorText(error, t);
  const details = detailsOf(error);
  if (error.code === 'not_ready' && Array.isArray(details.missing)) {
    const missing = (details.missing as { code?: unknown }[]).map((item) => t(`departures.readiness.${String(item.code)}.missing`));
    return `${t('departures.rule.not_ready')} ${missing.join(' ')}`;
  }
  if (error.code === 'too_early' && typeof details.earliest === 'string') return t('departures.error.too_early_from', { earliest: formatDate(details.earliest, lang, 'long') });
  if (error.code === 'bad_status' && typeof details.from === 'string' && typeof details.to === 'string') {
    return t('departures.error.bad_move', { from: t(enumKey('departure_status', details.from)), to: t(enumKey('departure_status', details.to)) });
  }
  if (error.code === 'departure_locked' && typeof details.status === 'string') return t('departures.error.locked_as', { status: t(enumKey('departure_status', details.status)) });
  if (error.code === 'stay_overlap' && typeof details.check_in === 'string' && typeof details.check_out === 'string') {
    return t('departures.error.stay_overlap_dates', { check_in: formatDate(details.check_in, lang), check_out: formatDate(details.check_out, lang) });
  }
  if ((error.code === 'stay_outside_trip' || error.code === 'flight_outside_trip') && typeof details.departs_on === 'string' && typeof details.returns_on === 'string') {
    return t(`departures.error.${error.code}_dates`, { departs_on: formatDate(details.departs_on, lang), returns_on: formatDate(details.returns_on, lang) });
  }
  if (error.code === 'duplicate') return t('departures.error.code_taken');
  // This module's own wording of the code first: `error.<code>` is shared with the other modules.
  const own = `departures.rule.${error.code}`;
  const params = Object.fromEntries(Object.entries(details).filter(([, value]) => typeof value === 'string' || typeof value === 'number')) as Record<string, string | number>;
  const sentence = t(own, params);
  return sentence === own ? errorText(error, t) : sentence;
}

/** departureErrorText bound to the current language. */
export function useSay(): (error: unknown) => string {
  const { t, lang } = useI18n();
  return useCallback((error: unknown) => departureErrorText(error, t, lang), [t, lang]);
}

// ── Seats ──
export function seatsTaken(summary: Pick<DepartureDetail['summary'], 'beds_confirmed' | 'beds_option_held'>): number {
  return summary.beds_confirmed + summary.beds_option_held;
}
