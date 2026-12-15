// Small pieces the visa screens share: the server's state machine, what a status looks like, the fields each move takes,
// how a refusal is put into words, and whether a passport lasts long enough.
import { useCallback } from 'react';
import type { VisaStatus } from '@voyage/shared';
import { enumKey, errorText, formatDate, isApiError, useI18n, type IconName, type Lang, type Tone, type Translate } from '@voyage/ui';
import type { AutoHint, AutoReason, MoveFields, VisaCase } from './data';

/** The machine of cases.ts (NEXT): the moves the server accepts from each status. */
export const NEXT: Record<VisaStatus, readonly VisaStatus[]> = {
  not_started: ['documents_pending', 'cancelled'],
  documents_pending: ['ready_to_submit', 'cancelled'],
  ready_to_submit: ['submitted', 'documents_pending', 'cancelled'],
  submitted: ['approved', 'rejected', 'cancelled'],
  approved: ['cancelled'],
  rejected: ['documents_pending', 'cancelled'],
  cancelled: ['not_started'],
};

/** The fields each move accepts (FIELDS_FOR in cases.ts). Anything else is refused by the server. */
export const FIELDS_FOR: Record<VisaStatus, readonly (keyof MoveFields)[]> = {
  not_started: [],
  documents_pending: [],
  ready_to_submit: [],
  submitted: ['application_ref', 'submitted_on'],
  approved: ['visa_no', 'issued_on', 'decided_on', 'enter_by', 'max_stay_days'],
  rejected: ['reason', 'decided_on'],
  cancelled: ['reason'],
};

/** A traveller who no longer travels: the case can only be cancelled (rule `not_travelling`). */
export function allowedMoves(c: Pick<VisaCase, 'status'> & { traveller: { is_live: boolean } }): VisaStatus[] {
  const next = NEXT[c.status];
  return c.traveller.is_live ? [...next] : next.filter((to) => to === 'cancelled');
}

/** Targets a batch may aim at: every selected case can make the move or is already there. */
export function sharedMoves(cases: VisaCase[]): VisaStatus[] {
  if (cases.length === 0) return [];
  const order: VisaStatus[] = ['documents_pending', 'ready_to_submit', 'submitted', 'approved', 'rejected', 'cancelled', 'not_started'];
  return order.filter((to) => cases.every((c) => c.status === to || allowedMoves(c).includes(to)) && cases.some((c) => c.status !== to));
}

export const STATUS_TONE: Record<VisaStatus, Tone> = {
  not_started: 'neutral',
  documents_pending: 'warn',
  ready_to_submit: 'info',
  submitted: 'info',
  approved: 'ok',
  rejected: 'danger',
  cancelled: 'neutral',
};

export const STATUS_ICON: Record<VisaStatus, IconName> = {
  not_started: 'dot',
  documents_pending: 'file-pending',
  ready_to_submit: 'file-check',
  submitted: 'send',
  approved: 'verified',
  rejected: 'block',
  cancelled: 'close',
};

/** The verb of each move, as the buttons and the dialog title say it. */
export const MOVE_ICON: Record<VisaStatus, IconName> = {
  not_started: 'undo',
  documents_pending: 'file-pending',
  ready_to_submit: 'file-check',
  submitted: 'send',
  approved: 'verified',
  rejected: 'block',
  cancelled: 'close',
};

export function travellerName(person: { first_name: string | null; last_name: string | null }): string {
  return [person.last_name, person.first_name].filter(Boolean).join(' ') || '—';
}

export function travellerNameAr(person: { first_name_ar: string | null; last_name_ar: string | null }): string | null {
  const name = [person.first_name_ar, person.last_name_ar].filter(Boolean).join(' ');
  return name === '' ? null : name;
}

// ── Passport validity ──
/** A document's state in words: a passport's validity, or any other document the checklist reads (the meningitis vaccine). */
export type PassportState = { tone: Tone; key: 'ok' | AutoReason; required_until: string | null; issued_on?: string | null; vaccinate_by?: string | null; rule?: 'meningitis' | null };

/** The state of an automatic checklist hint, for the pill under its line. */
export function hintState(hint: AutoHint): PassportState {
  return { tone: hint.valid ? 'ok' : 'danger', key: hint.reason ?? 'ok', required_until: hint.required_until, issued_on: hint.issued_on, vaccinate_by: hint.vaccinate_by, rule: hint.rule };
}

function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  // Like PostgreSQL: the 31st plus one month is the last day of a shorter month.
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/**
 * Whether the passport lasts long enough. The documents board's hint is the server's own reading (it knows the months
 * the departure's requirement asks for); without one, the agency's rule is applied to the return day.
 */
export function passportState(c: VisaCase, hint: AutoHint | null | undefined, minMonths: number): PassportState {
  if (hint) return { tone: hint.valid ? 'ok' : 'danger', key: hint.reason ?? 'ok', required_until: hint.required_until };
  const requiredUntil = c.travel_end ? addMonths(c.travel_end, minMonths) : null;
  if (!c.traveller.passport_no) return { tone: 'danger', key: 'not_on_file', required_until: requiredUntil };
  if (!c.traveller.passport_expires_on) return { tone: 'danger', key: 'no_expiry_date', required_until: requiredUntil };
  if (requiredUntil && c.traveller.passport_expires_on < requiredUntil) return { tone: 'danger', key: 'expires_too_soon', required_until: requiredUntil };
  return { tone: 'ok', key: 'ok', required_until: requiredUntil };
}

// ── Refusals in words ──
function detailsOf(error: { details?: unknown }): Record<string, unknown> {
  return typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
}

/** One refusal (a whole request's, or one line of a refused batch) as a sentence. */
export function ruleSentence(code: string, details: Record<string, unknown>, t: Translate, lang: Lang): string | null {
  if (code === 'documents_incomplete' && Array.isArray(details.missing)) {
    const labels = (details.missing as { label?: unknown; status?: unknown }[]).map((m) => `${String(m.label)} (${t(enumKey('document_check_status', String(m.status)))})`);
    return t('visa.rule.documents_incomplete_list', { list: labels.join(', ') });
  }
  if (code === 'chain_incomplete' && Array.isArray(details.missing)) {
    return t('visa.rule.chain_incomplete_list', { list: (details.missing as string[]).map((gap) => t(`visa.chain.${gap}`)).join(' ; ') });
  }
  if ((code === 'approval_details_required' || code === 'submission_details_required') && Array.isArray(details.missing)) {
    return t(`visa.rule.${code}_list`, { list: (details.missing as string[]).map((field) => t(`visa.field.${field}`)).join(', ') });
  }
  if (code === 'bad_status' && typeof details.from === 'string' && typeof details.to === 'string') {
    return t('visa.rule.bad_move', { from: t(enumKey('visa_status', details.from)), to: t(enumKey('visa_status', details.to)) });
  }
  if (code === 'date_in_future' && typeof details.field === 'string' && typeof details.today === 'string') {
    return t('visa.rule.date_in_future_field', { field: t(`visa.field.${details.field}`), today: formatDate(details.today, lang) });
  }
  // This module's own wording first: `error.<code>` is shared with the other modules.
  const own = `visa.rule.${code}`;
  const params = Object.fromEntries(Object.entries(details).filter(([, value]) => typeof value === 'string' || typeof value === 'number')) as Record<string, string | number>;
  const sentence = t(own, params);
  return sentence === own ? null : sentence;
}

export function visaErrorText(error: unknown, t: Translate, lang: Lang): string {
  if (!isApiError(error)) return errorText(error, t);
  return ruleSentence(error.code, detailsOf(error), t, lang) ?? errorText(error, t);
}

/** visaErrorText bound to the current language. */
export function useSay(): (error: unknown) => string {
  const { t, lang } = useI18n();
  return useCallback((error: unknown) => visaErrorText(error, t, lang), [t, lang]);
}

export interface BulkFailure {
  id: string;
  traveller: string;
  booking_ref: string;
  code: string;
  message: string;
  details: Record<string, unknown> | null;
}

/** The lines of a `bulk_refused` answer, or null when the error is something else. */
export function bulkFailures(error: unknown): BulkFailure[] | null {
  if (!isApiError(error) || error.code !== 'bulk_refused') return null;
  const failures = detailsOf(error).failures;
  return Array.isArray(failures) ? (failures as BulkFailure[]) : null;
}

/** Days until a day, as the deadline pills say it. */
export function deadlineTone(days: number | null): Tone {
  if (days === null) return 'neutral';
  if (days < 0) return 'danger';
  if (days <= 7) return 'warn';
  return 'neutral';
}

/** A file's size in the units the screen's language writes. */
export function fileSize(bytes: number, t: Translate): string {
  if (bytes < 1024 * 1024) return t('visa.file.size_kb', { size: Math.max(1, Math.round(bytes / 1024)) });
  return t('visa.file.size_mb', { size: (bytes / (1024 * 1024)).toFixed(1) });
}
