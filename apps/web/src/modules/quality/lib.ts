// What the quality screens share: failures said in words, field problems of a 400, optional text, and the agency's
// clock: an incident happened at a day and a time as the agency reads them, whatever zone the device is set to.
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
const CLOCK = /^\d{2}:\d{2}$/;

/** A time typed in a form as the hh:mm the server takes; nothing typed reads as the start of the day. */
export function clockOrMidnight(time: string): string {
  return CLOCK.test(time) ? time : '00:00';
}

/**
 * The day and the hh:mm an instant has on the clock of a time zone (the agency's). A zone this device does not know
 * falls back on the device's own clock: the form still opens, and the server checks what it is sent.
 */
export function clockIn(zone: string, at: Date = new Date()): { day: string; time: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)?.value ?? '';
    const day = `${part('year')}-${part('month')}-${part('day')}`;
    const time = `${part('hour')}:${part('minute')}`;
    if (ISO_DAY.test(day) && CLOCK.test(time)) return { day, time };
  } catch {
    // An unknown zone name: the device's clock below.
  }
  return { day: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
}

/** Whether this device's clock shows another time than the zone's: the form then says whose clock its fields are on. */
export function deviceClockDiffers(zone: string, at: Date = new Date()): boolean {
  const there = clockIn(zone, at);
  return there.day !== `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` || there.time !== `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
