// Small rules the forms share with the server (apps/server/src/modules/crm/common.ts), so most mistakes are caught before a request is sent.
import { todayIso } from '@voyage/ui';

interface Named {
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
}

export function personName(person: Named): string {
  return `${person.first_name} ${person.last_name}`.trim();
}

export function personNameAr(person: Named): string | null {
  const name = `${person.first_name_ar ?? ''} ${person.last_name_ar ?? ''}`.trim();
  return name === '' ? null : name;
}

/** What the server accepts as a phone number: digits with the usual separators, 6 to 15 digits once normalised. */
export function isPhone(text: string): boolean {
  const value = text.trim();
  if (!/^[+\d\s().\-/]+$/.test(value)) return false;
  let digits = value.replace(/\D/g, '');
  if (!value.startsWith('+') && digits.startsWith('00')) digits = digits.slice(2);
  return digits.length >= 6 && digits.length <= 15;
}

export function isEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text.trim());
}

/** Identity numbers are stored upper-case without spaces, dots and dashes. */
export function compactNumber(text: string): string {
  return text.replace(/[\s.\-]/g, '').toUpperCase();
}

export function isIdentityNumber(text: string): boolean {
  return /^[A-Z0-9]{3,30}$/.test(compactNumber(text));
}

export function isBirthDate(day: string): boolean {
  return day >= '1900-01-01' && day <= todayIso();
}

/** '' → null, anything else trimmed: how an optional text field goes to the server. */
export function textOrNull(text: string): string | null {
  const value = text.trim();
  return value === '' ? null : value;
}

/** A machine-readable line as the server stores it: no spaces, upper case. */
export function compactMrz(text: string): string {
  return text.replace(/\s/g, '').toUpperCase();
}

/** A local day and time ("2027-02-10", "14:30") as the instant the server expects, or null when the day is empty. */
export function toInstant(day: string, time: string): string | null {
  if (day === '') return null;
  const [year, month, date] = day.split('-').map(Number);
  const [hours, minutes] = (time === '' ? '09:00' : time).split(':').map(Number);
  const local = new Date(year ?? 0, (month ?? 1) - 1, date ?? 1, hours ?? 0, minutes ?? 0);
  return Number.isNaN(local.getTime()) ? null : local.toISOString();
}

const two = (value: number): string => String(value).padStart(2, '0');

/** The local day and time of an instant, for the two inputs of a date-and-time field. */
export function fromInstant(instant: string | null | undefined): { day: string; time: string } {
  if (!instant) return { day: '', time: '' };
  const local = new Date(instant);
  if (Number.isNaN(local.getTime())) return { day: '', time: '' };
  return { day: `${local.getFullYear()}-${two(local.getMonth() + 1)}-${two(local.getDate())}`, time: `${two(local.getHours())}:${two(local.getMinutes())}` };
}

/**
 * The translated sentence for a field the server refused, when the kind of field says what is wrong
 * (the server words its field problems in English); null leaves the server's own message.
 */
export function fieldErrorKey(path: string): string | null {
  const name = path.split('.').pop() ?? path;
  if (/phone|whatsapp/.test(name)) return 'common.field.invalid_phone';
  if (name === 'email') return 'common.field.invalid_email';
  if (/(_date|_on|_at)$/.test(name) || name === 'at') return 'common.field.invalid_date';
  if (/_minor$/.test(name)) return 'common.field.invalid_amount';
  return null;
}

/** Field problems of a 400 `validation` answer, worded for the screen and keyed by the server's field path. */
export function fieldErrorsOf(error: unknown, t: (key: string) => string): Record<string, string> {
  const fields = (error as { fieldErrors?: Record<string, string> } | null | undefined)?.fieldErrors ?? {};
  const out: Record<string, string> = {};
  for (const [path, message] of Object.entries(fields)) {
    const key = fieldErrorKey(path);
    out[path] = key ? t(key) : message;
  }
  return out;
}
