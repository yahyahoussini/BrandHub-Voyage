// What the quality screens share: failures said in words, field problems of a 400, optional text, and the moment
// an incident happened typed as a day and a time.
import { useCallback } from 'react';
import { ApiError, formatDate, type Lang, type Translate, type TranslateVars } from '@voyage/ui';
import { useI18n } from '../../core/i18n';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const LEFT_OPEN = /\{\w+\}/;

/** The sentence for a failed request: `error.<code>` with the rule's details (days written as dates), else the server's own. */
export function sayError(error: unknown, t: Translate, lang: Lang): string {
  if (!(error instanceof ApiError)) {
    if (error instanceof Error && error.message) return error.message;
    return t('common.error.unexpected');
  }
  const vars: TranslateVars = {};
  if (typeof error.details === 'object' && error.details !== null) {
    for (const [name, value] of Object.entries(error.details as Record<string, unknown>)) {
      if (typeof value === 'string' && ISO_DAY.test(value)) vars[name] = formatDate(value, lang);
      else if (typeof value === 'string' || typeof value === 'number') vars[name] = value;
    }
  }
  const key = `error.${error.code}`;
  const text = t(key, vars);
  if (text === key || LEFT_OPEN.test(text)) return error.message || t('common.error.unexpected');
  return text;
}

/** sayError bound to the current language. */
export function useSay(): (error: unknown) => string {
  const { t, lang } = useI18n();
  return useCallback((error: unknown) => sayError(error, t, lang), [t, lang]);
}

/** The field problems of a 400 that the form can show under a field, and whether some name a field the form does not have. */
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

/** Trimmed text, or null when nothing was typed. */
export function textOrNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** An instant shown in the fields of a form: its day and its hh:mm, on this device's clock. */
export function splitInstant(iso: string): { day: string; time: string } {
  const at = new Date(iso);
  return { day: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}

/** A day and an hh:mm typed on this device, as the instant the server takes (null when the day is missing or wrong). */
export function joinInstant(day: string, time: string): string | null {
  if (!ISO_DAY.test(day)) return null;
  const clock = /^\d{2}:\d{2}$/.test(time) ? time : '00:00';
  const at = new Date(`${day}T${clock}:00`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}
