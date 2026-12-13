// Pieces the crm routes share: how phones, names and identity numbers are normalised, and the request-schema helpers built on them.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound } from '../../core/errors';
import { zDate } from '../../core/http';

/**
 * One way to write a phone number, so the same number typed twice is found twice.
 * International numbers ("+…", "00…", "212…") become "+" and digits; a Moroccan national number (05… to 08…, ten digits)
 * becomes +212…; anything else (a short or foreign local number) is kept as its digits. null when it is not a phone number.
 */
export function normalizePhone(raw: string): string | null {
  const text = raw.trim();
  if (!/^[+\d\s().\-/]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, '');
  let international = text.startsWith('+');
  if (!international && digits.startsWith('00')) {
    digits = digits.slice(2);
    international = true;
  }
  // "212" opens a number of 12 digits (or 13 with the national 0 kept): the country code typed without its "+".
  if (!international && /^212\d{9,10}$/.test(digits)) international = true;
  if (!international && /^0[5-8]\d{8}$/.test(digits)) {
    digits = `212${digits.slice(1)}`;
    international = true;
  }
  // "+212 06 61…" is how many people write it: the 0 of the national form does not belong after the country code.
  if (international && /^2120\d{9}$/.test(digits)) digits = `212${digits.slice(4)}`;
  if (digits.length < 6 || digits.length > 15) return null;
  return international ? `+${digits}` : digits;
}

/** The last nine digits: what "0661 12 34 56", "+212661123456" and an old unnormalised row have in common. */
export function phoneTail(phone: string): string {
  return phone.replace(/\D/g, '').slice(-9);
}

/** SQL for the same nine digits of a stored column. */
export const sqlPhoneTail = (column: string): string => `right(regexp_replace(coalesce(${column}, ''), '\\D', '', 'g'), 9)`;

/** Lower case, no accents or Arabic vowel marks, punctuation as spaces: "Aït-Bénali" and "ait benali" compare equal. */
export function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** A person's name whatever the order it was typed in: "Benali Ahmed" and "Ahmed BENALI" give the same key. */
export function nameKey(firstName: string, lastName: string): string {
  return foldText(`${firstName} ${lastName}`).split(' ').filter(Boolean).sort().join(' ');
}

// The accented letters of French names; search_text is already lower case.
const ACCENTED = 'àâäáãåçèéêëìíîïñòóôöõùúûüýÿ';
const PLAIN = 'aaaaaaceeeeiiiinooooouuuuyy';
/** SQL for a lower-case column without its accents, so a search for "benali" finds "Bénali". */
export const sqlFold = (expr: string): string => `translate(${expr}, '${ACCENTED}', '${PLAIN}')`;
/** The same folding for the words typed in a search box. */
export function foldSearch(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Escapes what LIKE treats as a wildcard, so a search for "50%" looks for those three characters. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Identity numbers (CIN, passport) are compared upper-case and without the spaces, dots and dashes people add. */
export function compactNumber(value: string): string {
  return value.replace(/[\s.\-]/g, '').toUpperCase();
}

/** Optional text that stores '' as null, with its own length limit. */
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));

export const zName = z.string().trim().min(1).max(100);

export const zOptPhone = z
  .string()
  .trim()
  .max(40)
  .nullish()
  .refine((v) => v == null || v === '' || normalizePhone(v) !== null, 'Not a phone number')
  .transform((v) => (v == null ? v : v === '' ? null : normalizePhone(v)));

export const zOptEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .nullish()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => v == null || z.email().safeParse(v).success, 'Invalid e-mail address');

/** Three-letter country code as passports print it (MAR, FRA, DZA). */
export const zCountry3 = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, 'Expected a 3-letter country code')
  .transform((v) => v.toUpperCase());

export const zOptNumber = z
  .string()
  .trim()
  .max(40)
  .nullish()
  .transform((v) => (v == null ? v : v === '' ? null : compactNumber(v)))
  .refine((v) => v == null || /^[A-Z0-9]{3,30}$/.test(v), 'Expected 3 to 30 letters and digits');

function isCalendarDay(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** A date that exists: zDate alone lets '2027-02-30' through to the database. */
export const zDay = zDate.refine(isCalendarDay, 'Not a calendar date');

/** Today's date where the agencies are. */
export function today(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(now);
}

/** A person of this agency, or 404. Row-level security hides every other agency's. */
export async function mustPerson(db: Db, id: string): Promise<Row> {
  const row = await db.find('person', id);
  if (!row) throw notFound('Person');
  return row;
}

/** The keys of a patch that really change the stored row (for the journal). */
export function changedKeys(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((key) => {
    const next = patch[key];
    if (next === undefined) return false;
    const prev = before[key];
    return next instanceof Date || prev instanceof Date ? new Date(next).getTime() !== new Date(prev).getTime() : next !== prev;
  });
}

export function personName(row: Row): string {
  return `${row.first_name} ${row.last_name}`.trim();
}
