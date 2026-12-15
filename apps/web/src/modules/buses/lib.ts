// Small pieces the bus screens share: the sentence for a refusal, names in either script, a text in one given
// language for the printed lists (which carry French and Arabic whatever the screen's language), and the legs.
import { useCallback } from 'react';
import { COMMON_DICTIONARY, formatDate, isApiError, useI18n, type Lang, type Translate } from '@voyage/ui';
import type { BusStay, BusTraveller } from './data';
import { BUSES_DICTIONARY } from './i18n';

/** The sentence for a refusal of the bus endpoints: this module's own wording first, then the kit's. */
export function busErrorText(error: unknown, t: Translate): string {
  if (isApiError(error)) {
    const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, string | number>) : undefined;
    for (const key of [`buses.rule.${error.code}`, `error.${error.code}`]) {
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
  return useCallback((error: unknown) => busErrorText(error, t), [t]);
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

/** A text of this module, or a label of the kit, in one given language. */
export function wordIn(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const text = BUSES_DICTIONARY[lang][key] ?? COMMON_DICTIONARY[lang]?.[key] ?? BUSES_DICTIONARY.fr[key] ?? COMMON_DICTIONARY.fr?.[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** French and Arabic always, the screen's language first; English is added when the screen is in English. */
export function printLangs(lang: Lang): Lang[] {
  return lang === 'ar' ? ['ar', 'fr'] : lang === 'en' ? ['en', 'fr', 'ar'] : ['fr', 'ar'];
}

/** The value of the leg selector: a stay id, or this for the whole trip. */
export const WHOLE_TRIP = 'whole';

/** "Makkah · 12 Mar → 22 Mar (Comfort)". */
export function stayLabel(stay: BusStay, t: Translate, lang: Lang): string {
  const leg = t('buses.leg.stay', { city: stay.city, from: formatDate(stay.check_in, lang, 'short'), to: formatDate(stay.check_out, lang, 'short') });
  return stay.tier_name ? t('buses.leg.tier', { leg, tier: stay.tier_name }) : leg;
}

/** Whether a traveller sleeps in that leg: everyone rides the whole trip; a stay only its tier's travellers. */
export function ridesOn(traveller: BusTraveller, stayId: string | null): boolean {
  return stayId === null || traveller.stay_ids.includes(stayId);
}

/** The bus a traveller already rides on that leg (a whole-trip bus counts for every leg), if any. */
export function rideOn(traveller: BusTraveller, stayId: string | null) {
  return traveller.rides.find((ride) => stayId === null || ride.stay_id === null || ride.stay_id === stayId);
}
