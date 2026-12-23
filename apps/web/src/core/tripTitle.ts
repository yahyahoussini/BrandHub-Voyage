import { useCallback } from 'react';
import { useI18n, type Lang } from '@voyage/ui';

/** A trip itself, or a row that names the trip it belongs to. */
export type Titled = { title: string; title_ar?: string | null } | { departure_title: string | null; departure_title_ar?: string | null };

/** A trip's name in the reader's language: the Arabic one on an Arabic screen when the agency recorded it. */
export function tripTitleIn(lang: Lang, trip: Titled): string {
  const title = 'title' in trip ? trip.title : trip.departure_title;
  const arabic = 'title' in trip ? trip.title_ar : trip.departure_title_ar;
  return (lang === 'ar' && arabic ? arabic : title) ?? '';
}

/** The same, already in the language of the screen. An empty text means the row names no trip. */
export function useTripTitle(): (trip: Titled) => string {
  const { lang } = useI18n();
  return useCallback((trip: Titled) => tripTitleIn(lang, trip), [lang]);
}
