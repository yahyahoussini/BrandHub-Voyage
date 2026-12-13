// Language wiring: the kit's engine, fed with the common words, the shell's texts and every module's dictionary.
// The language is the one in the user's profile; a change is saved there (PATCH /auth/me) and remembered in this
// browser, so the sign-in page already speaks the right language next time.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { I18nProvider, isLang, useToast, useI18n, type Dictionaries, type Lang } from '@voyage/ui';
import { api } from './api';
import { useAuthState } from './auth';
import { moduleDictionaries } from './registry';
import { SHELL_DICTIONARY } from './shell-dictionary';

export { useI18n } from '@voyage/ui';

const STORAGE_KEY = 'bv.lang';

// Later sources win: a module may reword a common key for its own screens, not the other way round.
const DICTIONARIES: ReadonlyArray<Dictionaries> = [SHELL_DICTIONARY, ...moduleDictionaries];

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

/** The language to start in before anyone is signed in: the one used last here, else the browser's, else French. */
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

/** A language change that could not be saved to the profile; shown once by <LanguageSaveNotice />. */
const SaveFailureContext = createContext<{ failure: number; clear: () => void }>({ failure: 0, clear: () => undefined });

export function AppI18nProvider({ children }: { children: ReactNode }) {
  const { state, updateUser } = useAuthState();
  const user = state.status === 'signed_in' ? state.me.user : null;
  const [lang, setLangState] = useState<Lang>(startingLang);
  const [failure, setFailure] = useState(0);
  const userRef = useRef(user);
  userRef.current = user;
  /** A language picked on the sign-in page, kept until the profile it belongs to is known. */
  const pickedSignedOut = useRef<Lang | null>(null);

  const saveToProfile = useCallback(
    (next: Lang) => {
      api.patch('/auth/me', { locale: next }).then(
        () => updateUser({ locale: next }),
        () => setFailure((count) => count + 1),
      );
    },
    [updateUser],
  );

  // Once the profile is known it decides (a new device, a change made elsewhere), unless the person has just
  // picked a language on the sign-in page: that choice is the newer one and goes into the profile.
  const userId = user?.id;
  const profileLang = user?.locale;
  useEffect(() => {
    if (userId === undefined || !isLang(profileLang)) return;
    const picked = pickedSignedOut.current;
    pickedSignedOut.current = null;
    if (picked !== null && picked !== profileLang) {
      saveToProfile(picked);
      return;
    }
    setLangState(profileLang);
    remember(profileLang);
  }, [userId, profileLang, saveToProfile]);

  const setLang = useCallback(
    (next: Lang) => {
      setLangState(next);
      remember(next);
      const current = userRef.current;
      if (!current) pickedSignedOut.current = next;
      else if (current.locale !== next) saveToProfile(next);
    },
    [saveToProfile],
  );

  const saveFailure = useMemo(() => ({ failure, clear: () => setFailure(0) }), [failure]);

  return (
    <SaveFailureContext.Provider value={saveFailure}>
      <I18nProvider lang={lang} onLangChange={setLang} dictionaries={DICTIONARIES}>
        {children}
      </I18nProvider>
    </SaveFailureContext.Provider>
  );
}

/** Says so when a language change stayed on this device only. Lives inside KitProvider, where toasts exist. */
export function LanguageSaveNotice() {
  const { failure, clear } = useContext(SaveFailureContext);
  const { t } = useI18n();
  const toast = useToast();
  useEffect(() => {
    if (failure > 0) {
      toast.warning(t('shell.lang.not_saved'));
      clear();
    }
  }, [failure, clear, toast, t]);
  return null;
}
