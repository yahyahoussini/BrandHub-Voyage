// Pieces the import pages share: the letter of a column, the words for a refusal, the remarks of a line.
import type { ReactNode } from 'react';
import { StatusPill, type Tone } from '@voyage/ui';
import { isApiError } from '../../core/api';
import { useI18n } from '../../core/i18n';
import type { ImportField, ImportStatus, LineProblem } from './importData';

/** The letter Excel gives a column: 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let rest = index;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (rest % 26)) + letters;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return letters;
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/**
 * The sentence for a file the server would not read, when the general one would not help the person
 * (which kind of file it is, what to do about it); null leaves the usual wording.
 */
export function uploadRefusal(error: unknown, t: Translate, has: (key: string) => boolean): string | null {
  if (!isApiError(error)) return null;
  if (error.code === 'file_too_large' || error.status === 413) return t('crm.import.too_large');
  if (error.code === 'unreadable_file') {
    const reason = (error.details as { reason?: unknown } | null | undefined)?.reason;
    const key = `crm.import.unreadable.${String(reason)}`;
    if (typeof reason === 'string' && has(key)) return t(key);
  }
  return null;
}

/** What a refused confirmation says, line by line where the server names lines. */
export function confirmRefusal(error: unknown, t: Translate, has: (key: string) => boolean, say: (error: unknown) => string): string[] {
  if (!isApiError(error)) return [say(error)];
  const details = (error.details ?? {}) as { lines?: unknown; code?: unknown; details?: unknown };
  if (error.code === 'decision_invalid' && Array.isArray(details.lines)) {
    const lines = (details.lines as { line?: unknown; reason?: unknown }[])
      .filter((item) => typeof item.line === 'number' && has(`crm.import.decision_invalid.${String(item.reason)}`))
      .map((item) => t(`crm.import.decision_invalid.${String(item.reason)}`, { line: item.line as number }));
    if (lines.length > 0) return lines;
  }
  if (error.code === 'file_refused' && Array.isArray(details.lines)) {
    const out = [t('crm.import.file_refused', { lines: (details.lines as number[]).join(', ') })];
    const inner = `error.${String(details.code)}`;
    if (typeof details.code === 'string' && has(inner)) out.push(t(inner, (details.details ?? {}) as Record<string, string | number>));
    return out;
  }
  if (error.code === 'decisions_missing' && Array.isArray(details.lines)) {
    return [say(error), t('crm.import.refused_lines', { lines: (details.lines as number[]).slice(0, 30).join(', ') })];
  }
  return [say(error)];
}

/** One remark about a line, in words: what could not be read, and in which column when that helps. */
export function ProblemPill({ problem, tone }: { problem: LineProblem | string; tone: Tone }) {
  const { t, has } = useI18n();
  const code = typeof problem === 'string' ? problem : problem.code;
  const field: ImportField | undefined = typeof problem === 'string' ? undefined : problem.field;
  const key = `crm.import.line.${code}`;
  const text = has(key) ? t(key) : code;
  // "Texte trop long" says nothing without the column it is about.
  const named = code === 'too_long' && field ? `${text} : ${t(`crm.import.field.${field}`)}` : text;
  return (
    <StatusPill tone={tone} icon={tone === 'danger' ? 'error' : 'warning'}>
      {named}
    </StatusPill>
  );
}

export function ImportStatusPill({ status }: { status: ImportStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={status === 'confirmed' ? 'ok' : 'warn'}>{t(`crm.import.status.${status}`)}</StatusPill>;
}

/** A row of key figures that wraps on narrow screens. */
export function Figures({ children }: { children: ReactNode }) {
  return <div className="crm-import-figures">{children}</div>;
}
