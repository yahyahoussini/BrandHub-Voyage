// Three languages, French first. A dictionary is a flat { key: text } map per language; several sources
// (the common words of the kit, the shell, every module) are merged, later sources winning.
import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode } from 'react';
import type { Locale } from '@voyage/shared';
import { COMMON_DICTIONARY } from './common';

export type Lang = Locale;
export type Direction = 'ltr' | 'rtl';
export type Dictionary = Record<string, string>;
/** One source of texts: { fr: {...}, ar: {...}, en: {...} }. A language may be missing; French then answers. */
export type Dictionaries = Partial<Record<Lang, Dictionary>>;
export type TranslateVars = Record<string, string | number | null | undefined>;
export type Translate = (key: string, vars?: TranslateVars) => string;
export type MergedDictionaries = Record<Lang, Dictionary>;

export interface I18nValue {
  /** Text for a key in the current language, then French, then the key itself. `{name}` is replaced from vars. */
  t: Translate;
  lang: Lang;
  dir: Direction;
  setLang: (lang: Lang) => void;
  /** True when the key has a text in the current language or in French. */
  has: (key: string) => boolean;
}

export const LANGS: readonly Lang[] = ['fr', 'ar', 'en'];
/** Each language named in itself, for language pickers. */
export const LANG_NAMES: Record<Lang, string> = { fr: 'Français', ar: 'العربية', en: 'English' };

export function directionOf(lang: Lang): Direction {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

export function isLang(value: unknown): value is Lang {
  return value === 'fr' || value === 'ar' || value === 'en';
}

export function mergeDictionaries(sources: ReadonlyArray<Dictionaries | null | undefined>): MergedDictionaries {
  const merged: MergedDictionaries = { fr: {}, ar: {}, en: {} };
  for (const source of sources) {
    if (!source) continue;
    for (const lang of LANGS) {
      const words = source[lang];
      if (words) Object.assign(merged[lang], words);
    }
  }
  return merged;
}

const pluralRules = new Map<Lang, Intl.PluralRules>();
function pluralCategory(lang: Lang, count: number): string {
  let rules = pluralRules.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(lang);
    pluralRules.set(lang, rules);
  }
  return rules.select(count);
}

function lookup(merged: MergedDictionaries, lang: Lang, key: string): string | undefined {
  return merged[lang][key] ?? merged.fr[key];
}

/**
 * The engine behind t(). With a numeric `count` in vars, a plural form is tried first:
 * "key#one", "key#few"… (the language's own category), then "key#other", then "key".
 */
export function translate(merged: MergedDictionaries, lang: Lang, key: string, vars?: TranslateVars): string {
  let text: string | undefined;
  const count = vars?.count;
  if (typeof count === 'number') {
    text = lookup(merged, lang, `${key}#${pluralCategory(lang, count)}`) ?? lookup(merged, lang, `${key}#other`);
  }
  text ??= lookup(merged, lang, key);
  if (text === undefined) return key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === null || value === undefined ? match : String(value);
  });
}

const COMMON_ONLY = mergeDictionaries([COMMON_DICTIONARY]);

// Without a provider (a test, a story) the kit still speaks French from its own dictionary.
const fallback: I18nValue = {
  t: (key, vars) => translate(COMMON_ONLY, 'fr', key, vars),
  lang: 'fr',
  dir: 'ltr',
  setLang: () => undefined,
  has: (key) => key in COMMON_ONLY.fr,
};

const I18nContext = createContext<I18nValue>(fallback);

export interface I18nProviderProps {
  /** The current language. The provider is controlled: keep the state where it can be saved. */
  lang: Lang;
  onLangChange: (lang: Lang) => void;
  /** Extra sources merged over the kit's common dictionary, in order. Pass a stable array (a module-level constant). */
  dictionaries?: ReadonlyArray<Dictionaries | null | undefined>;
  children: ReactNode;
}

export function I18nProvider({ lang, onLangChange, dictionaries, children }: I18nProviderProps) {
  const merged = useMemo(() => mergeDictionaries([COMMON_DICTIONARY, ...(dictionaries ?? [])]), [dictionaries]);
  const dir = directionOf(lang);

  // Before paint, so a language switch never shows one frame of Arabic laid out left-to-right (or the reverse).
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = dir;
  }, [lang, dir]);

  const value = useMemo<I18nValue>(
    () => ({
      t: (key, vars) => translate(merged, lang, key, vars),
      lang,
      dir,
      setLang: onLangChange,
      has: (key) => key in merged[lang] || key in merged.fr,
    }),
    [merged, lang, dir, onLangChange],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
