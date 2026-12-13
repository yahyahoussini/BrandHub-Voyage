// Language wiring: the kit's engine fed with the common words and the back office's texts. An administrator has no
// language in a profile on the server: the choice is kept on this device.
import { useCallback, useState, type ReactNode } from 'react';
import { I18nProvider, isLang, type Lang } from '@voyage/ui';
import { CONSOLE_DICTIONARIES } from '../texts';

export { useI18n } from '@voyage/ui';

const STORAGE_KEY = 'bvc.lang';

function remembered(): Lang | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isLang(stored) ? stored : null;
  } catch {
    // Storage can be closed (private mode, policy): the language then simply is not remembered.
    return null;
  }
}

function remember(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Same as above.
  }
}

/** The language to start in: the one used last on this device, else the browser's, else French. */
export function startingLang(): Lang {
  const stored = remembered();
  if (stored) return stored;
  for (const tag of navigator.languages ?? [navigator.language]) {
    const short = tag.slice(0, 2).toLowerCase();
    if (isLang(short)) return short;
  }
  return 'fr';
}

/** Set once before the first paint so the page never flashes in the wrong direction. */
export function applyLangToDocument(lang: Lang): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

export function ConsoleI18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(startingLang);
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    remember(next);
  }, []);
  return (
    <I18nProvider lang={lang} onLangChange={setLang} dictionaries={CONSOLE_DICTIONARIES}>
      {children}
    </I18nProvider>
  );
}
