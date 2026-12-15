// Small pieces the departure-day screens share: the sentence for a refusal, names in either script, phone links,
// and the queue that keeps roll-call marks while the connection is weak.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isApiError, type Translate } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { fieldKey, rollCallKey, sendMarks, type MarkStatus, type MarksResult, type QueuedMark } from './data';

/** The sentence for a refusal of the departure-day endpoints: this module's own wording first, then the kit's. */
export function fieldErrorText(error: unknown, t: Translate): string {
  if (isApiError(error)) {
    const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, string | number>) : undefined;
    for (const key of [`field.rule.${error.code}`, `error.${error.code}`]) {
      const text = t(key, details);
      if (text !== key) return text;
    }
    return error.message || t('common.error.unexpected');
  }
  if (error instanceof Error && error.message) return error.message;
  return t('common.error.unexpected');
}

export function useSay(): (error: unknown) => string {
  const { t } = useI18n();
  return useCallback((error: unknown) => fieldErrorText(error, t), [t]);
}

interface Named {
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
}

/** "DUPONT Marie": the family name in capitals, as on the passport. */
export function latinName(person: Pick<Named, 'first_name' | 'last_name'>): string {
  return [person.last_name.toUpperCase(), person.first_name].filter(Boolean).join(' ');
}

/** The name in Arabic script, or null when the file has none. */
export function arabicName(person: Pick<Named, 'first_name_ar' | 'last_name_ar'>): string | null {
  const name = [person.first_name_ar, person.last_name_ar].filter(Boolean).join(' ');
  return name === '' ? null : name;
}

/** The name to show first: Arabic script on an Arabic screen when the file has it. */
export function shownName(person: Named, lang: string): string {
  return (lang === 'ar' ? arabicName(person) : null) ?? latinName(person);
}

/** A tel: address from a phone as typed ("+212 600-111222" gives tel:+212600111222). */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^+0-9]/g, '')}`;
}

/** Lower case without accents, for searching names typed either way. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** A server answer worth trying again: no answer at all, a timeout, too many requests or a server failure. */
export function isRetryable(error: unknown): boolean {
  if (!isApiError(error)) return true;
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

export const RETRY_MS = 5000;

export interface MarkQueue {
  /** The status shown for a traveller: the last mark not yet confirmed by the server, if any. */
  pending: Map<string, MarkStatus>;
  count: number;
  mark: (travellerId: string, status: MarkStatus) => void;
  flush: () => void;
}

/**
 * Marks of one roll call, sent at once and kept while the connection is weak. A mark that could not be sent waits in
 * memory with the time it was made and is sent again every few seconds, so the server keeps the real time. Nothing is
 * written to the phone's storage: the quick lock must leave no names behind. A refusal of the server (the call was
 * closed meanwhile…) drops the waiting marks and is reported through `onRefused`.
 */
export function useMarkQueue(callId: string, departureId: string, onRefused: (error: unknown) => void, onKeptNewer: (count: number) => void): MarkQueue {
  const queryClient = useQueryClient();
  const queue = useRef<QueuedMark[]>([]);
  const sending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, setPending] = useState<Map<string, MarkStatus>>(new Map());
  const callbacks = useRef({ onRefused, onKeptNewer });
  callbacks.current = { onRefused, onKeptNewer };

  const refresh = useCallback(() => {
    const latest = new Map<string, MarkStatus>();
    for (const mark of queue.current) latest.set(mark.traveller_id, mark.status);
    setPending(latest);
  }, []);

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (sending.current || queue.current.length === 0) return;
    sending.current = true;
    const batch = queue.current.slice(0, 500);
    try {
      const result: MarksResult = await sendMarks(callId, batch);
      queue.current = queue.current.filter((mark) => !batch.includes(mark));
      queryClient.setQueryData(rollCallKey(callId), result);
      void queryClient.invalidateQueries({ queryKey: fieldKey(departureId) });
      if (result.kept_newer.length > 0) callbacks.current.onKeptNewer(result.kept_newer.length);
    } catch (error) {
      if (isRetryable(error)) {
        timer.current = setTimeout(() => void flush(), RETRY_MS);
      } else {
        queue.current = [];
        void queryClient.invalidateQueries({ queryKey: rollCallKey(callId) });
        callbacks.current.onRefused(error);
      }
    } finally {
      sending.current = false;
      refresh();
      // Marks made while this batch was on its way go next.
      if (queue.current.length > 0 && !timer.current) void flush();
    }
  }, [callId, departureId, queryClient, refresh]);

  const mark = useCallback(
    (travellerId: string, status: MarkStatus) => {
      // Only the newest mark of a traveller waits; one already in a request on its way is followed by this one.
      queue.current = [...queue.current.filter((m) => m.traveller_id !== travellerId), { traveller_id: travellerId, status, at: new Date().toISOString() }];
      refresh();
      void flush();
    },
    [flush, refresh],
  );

  // Warn before leaving the page while marks wait; stop the retry timer when the call is left.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (queue.current.length > 0) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    const retryWhenOnline = () => void flush();
    window.addEventListener('online', retryWhenOnline);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('online', retryWhenOnline);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [flush]);

  return { pending, count: pending.size, mark, flush: () => void flush() };
}
