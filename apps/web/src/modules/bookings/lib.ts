// Small pure helpers of the sales screens: names, tones, ages, and the sentences made from the server's answers.
import { formatMoney, type BookingLineStatus, type BookingStatus, type PaxType } from '@voyage/shared';
import { enumKey, formatDate, type Lang, type Tone, type Translate } from '@voyage/ui';
import { ApiError } from '../../core/api';
import type { AccountInstalment, BookingFile, FileWarning, TicketStatus } from './types';

interface Named {
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
}

/** A person's name as the screen's language reads it: the Arabic spelling in Arabic when the file has it. */
export function personName(person: Named | null | undefined, lang: Lang = 'fr'): string {
  if (!person) return '';
  if (lang === 'ar' && person.first_name_ar && person.last_name_ar) return `${person.first_name_ar} ${person.last_name_ar}`;
  return `${person.first_name} ${person.last_name}`.trim();
}

export const STATUS_TONE: Record<BookingStatus, Tone> = { quote: 'paper', option: 'warn', confirmed: 'ok', cancelled: 'danger', completed: 'info' };
export const STATUS_ICON = { quote: 'quote', option: 'clock', confirmed: 'verified', cancelled: 'close', completed: 'done' } as const;
export const LINE_TONE: Record<BookingLineStatus, Tone> = { pending: 'warn', confirmed: 'ok', ticketed: 'info', cancelled: 'danger' };
export const TICKET_TONE: Record<TicketStatus, Tone> = { issued: 'ok', void: 'danger', refunded: 'warn', exchanged: 'info' };
export const INSTALMENT_TONE: Record<AccountInstalment['status'], Tone> = { due: 'neutral', partial: 'warn', paid: 'ok', overdue: 'danger', cancelled: 'neutral' };

/** Whole years between a birth date and a day, both 'YYYY-MM-DD'. */
export function ageOn(birthDate: string | null | undefined, day: string | null | undefined): number | null {
  if (!birthDate || !day) return null;
  const [by, bm, bd] = birthDate.slice(0, 10).split('-').map(Number);
  const [dy, dm, dd] = day.slice(0, 10).split('-').map(Number);
  if (!by || !bm || !bd || !dy || !dm || !dd) return null;
  let age = dy - by;
  if (dm < bm || (dm === bm && dd < bd)) age -= 1;
  return age;
}

export type AgeBand = 'infant' | 'child' | 'adult';

/** The server's age bands on the day of departure: infant under 2, child from 2 to 11, adult from 12. */
export function bandOfAge(age: number): AgeBand {
  if (age < 2) return 'infant';
  if (age < 12) return 'child';
  return 'adult';
}

export function bandOfPaxType(paxType: PaxType): AgeBand {
  if (paxType === 'infant') return 'infant';
  if (paxType === 'adult') return 'adult';
  return 'child';
}

export function defaultPaxType(age: number | null): PaxType {
  if (age === null) return 'adult';
  const band = bandOfAge(age);
  return band === 'infant' ? 'infant' : band === 'child' ? 'child_with_bed' : 'adult';
}

/** Travellers without a bed of their own (occupancy 0 on the server). */
export function hasBed(paxType: PaxType): boolean {
  return paxType === 'adult' || paxType === 'child_with_bed';
}

/** Share groups are free text on the server; the screen names them A, B, C… */
export const SHARE_GROUPS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M'] as const;

export function trimOrNull(text: string): string | null {
  const value = text.trim();
  return value === '' ? null : value;
}

/** Line total as the server computes it: quantity (two decimals at most) times the unit price, rounded to the centime. */
export function lineTotal(quantity: number, unitMinor: number): number {
  return Math.round(quantity * unitMinor);
}

/** A quantity typed by hand: positive, two decimals at most. null when it is not one. */
export function parseQuantity(text: string): number | null {
  const cleaned = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return value > 0 ? value : null;
}

/** An exchange rate typed by hand: positive. null when it is not one. */
export function parseRate(text: string): number | null {
  const cleaned = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return value > 0 ? value : null;
}

const DATE_DETAILS = new Set(['ends_on', 'expires_on', 'must_be_valid_until', 'overdue_since', 'due_on', 'departs_on']);

/**
 * A failed request in words. The module's dictionary has one sentence per rule code ("error.<code>");
 * the facts the server sends beside the code are written as the screen writes them elsewhere:
 * amounts with their currency, days as dates, closed lists by their label.
 */
export function sayError(error: unknown, t: Translate, lang: Lang, currency = 'MAD'): string {
  if (!(error instanceof ApiError)) {
    if (error instanceof Error && error.message) return error.message;
    return t('common.error.unexpected');
  }
  const key = `error.${error.code}`;
  const vars: Record<string, string | number> = {};
  const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
  for (const [name, value] of Object.entries(details)) {
    if (typeof value === 'number') {
      if (name.endsWith('_minor')) vars[name] = formatMoney(value, currency);
      else if (name === 'occupancy') vars[name] = t(enumKey('occupancy', value));
      else vars[name] = value;
    } else if (typeof value === 'string') {
      if (DATE_DETAILS.has(name)) vars[name] = formatDate(value, lang, 'date');
      else if (name === 'pax_type') vars[name] = t(enumKey('pax_type', value));
      else if (name === 'departure_status') vars[name] = t(enumKey('departure_status', value));
      else if (name === 'expected') vars[name] = t(`bookings.age_band.${value}`);
      else vars[name] = value;
    }
  }
  const text = t(key, vars);
  if (text !== key) return text;
  return error.message || t('common.error.unexpected');
}

export function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === 'conflict';
}

/** The server's field problems of a 400, by field path ('travellers.0.person_id'). */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  return error instanceof ApiError && error.code === 'validation' ? error.fieldErrors : {};
}

/** One warning of the file as a sentence, naming the traveller it is about. */
export function warningText(warning: FileWarning, file: BookingFile, t: Translate, lang: Lang): string {
  const traveller = warning.traveller_id ? file.travellers.find((x) => x.id === warning.traveller_id) : undefined;
  const key = `bookings.warning.${warning.code}`;
  const text = t(key, {
    name: traveller ? personName(traveller.person, lang) : '',
    expires_on: warning.expires_on ? formatDate(warning.expires_on, lang, 'date') : '',
    must_be_valid_until: warning.must_be_valid_until ? formatDate(warning.must_be_valid_until, lang, 'date') : '',
    age: warning.age ?? '',
    required_under_age: warning.required_under_age ?? '',
    amount: typeof warning.overdue_minor === 'number' ? formatMoney(warning.overdue_minor, file.currency) : '',
    since: warning.overdue_since ? formatDate(warning.overdue_since, lang, 'date') : '',
    until: warning.option_expires_at ? formatDate(warning.option_expires_at, lang, 'datetime') : '',
    hours: warning.hours_left ?? '',
  });
  return text === key ? warning.message : text;
}

/** What a caller may still do to a file, read from its status (the server's machine; the server has the last word). */
export function fileRules(file: Pick<BookingFile, 'status'>) {
  const s = file.status;
  return {
    open: s === 'quote' || s === 'option' || s === 'confirmed',
    canOption: s === 'quote',
    canReopen: s === 'option',
    canConfirm: s === 'quote' || s === 'option',
    canCancel: s === 'quote' || s === 'option' || s === 'confirmed',
    canComplete: s === 'confirmed',
    canDeleteLine: s === 'quote',
    canTicket: s === 'confirmed' || s === 'completed',
    canChangeCustomer: s === 'quote' || s === 'option',
  };
}
