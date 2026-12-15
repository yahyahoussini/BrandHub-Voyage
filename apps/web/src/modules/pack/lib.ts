// Small pieces the pack screens share: the sentence for a refusal, names in either script, a text in one given
// language for the printed documents (which carry French and Arabic whatever the screen's language).
import { useCallback } from 'react';
import { COMMON_DICTIONARY, isApiError, useI18n, type Lang, type Translate } from '@voyage/ui';
import { PACK_DICTIONARY } from './i18n';

/** The sentence for a refusal of the pack endpoints: this module's own wording first, then the kit's. */
export function packErrorText(error: unknown, t: Translate): string {
  if (isApiError(error)) {
    const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, string | number>) : undefined;
    for (const key of [`pack.rule.${error.code}`, `error.${error.code}`]) {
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
  return useCallback((error: unknown) => packErrorText(error, t), [t]);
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
  const text = PACK_DICTIONARY[lang][key] ?? COMMON_DICTIONARY[lang]?.[key] ?? PACK_DICTIONARY.fr[key] ?? COMMON_DICTIONARY.fr?.[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** French and Arabic always, the screen's language first; English is added when the screen is in English. */
export function printLangs(lang: Lang): Lang[] {
  return lang === 'ar' ? ['ar', 'fr'] : lang === 'en' ? ['en', 'fr', 'ar'] : ['fr', 'ar'];
}

/** A phone number as a tel: link target. */
export function telOf(phone: string): string {
  return `tel:${phone.replace(/[^+0-9]/g, '')}`;
}

/** The full address a badge's QR code opens: the application's own address in front of the server's path. */
export function contactUrl(path: string): string {
  return `${window.location.origin}${path}`;
}

export const PRINT_PARTS = ['badges', 'tags', 'booklet'] as const;
export type PrintPart = (typeof PRINT_PARTS)[number];
