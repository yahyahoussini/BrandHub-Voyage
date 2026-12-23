// What a locked session shows: nothing. A blank page with no name, no mark and no figure, so that someone who walks
// up to the screen learns neither what was open nor which application this is. The password box is there all along
// and holds the keyboard, so the person who comes back just types and presses Enter; it becomes visible at the
// first key or click, and fades again when left alone.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from './Icon';

export interface LockScreenProps {
  /** Asks the server to open the session. Rejects with the server's refusal: `bad_credentials` carries `tries_left`. */
  onUnlock: (password: string) => Promise<void>;
  onSignOut: () => void;
  /** The application has just been opened, nobody locked it: the box is there to see at once, not after a key. */
  launched?: boolean;
}

/** The box fades after this long without a key or a click, when nothing is typed in it. */
export const LOCK_FADE_MS = 30_000;

export function LockScreen({ onUnlock, onSignOut, launched = false }: LockScreenProps) {
  const { t } = useI18n();
  const [shown, setShown] = useState(launched);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const fade = useRef<number | undefined>(undefined);
  const typed = useRef('');
  typed.current = password;

  const reveal = () => {
    setShown(true);
    window.clearTimeout(fade.current);
    fade.current = window.setTimeout(() => {
      if (typed.current === '') {
        setShown(false);
        setError(null);
      }
    }, LOCK_FADE_MS);
  };

  useEffect(() => {
    input.current?.focus();
    // A key pressed anywhere on the blank page goes to the box.
    const onKey = () => {
      reveal();
      if (document.activeElement !== input.current) input.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.clearTimeout(fade.current);
    };
    // Runs once: reveal only touches refs and state setters.
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || password === '') return;
    setBusy(true);
    setError(null);
    try {
      await onUnlock(password);
    } catch (failure) {
      setPassword('');
      const left = failure instanceof ApiError && failure.code === 'bad_credentials' ? (failure.details as { tries_left?: unknown } | null | undefined)?.tries_left : undefined;
      if (failure instanceof ApiError && failure.code === 'bad_credentials') {
        setError(typeof left === 'number' ? t('common.lock.wrong', { count: left }) : t('common.lock.wrong_plain'));
      } else if (!(failure instanceof ApiError && failure.status === 401)) {
        setError(t('common.lock.failed'));
      }
      reveal();
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bv-lock" data-shown={shown ? 'true' : 'false'} onPointerDown={reveal}>
      <form className="bv-lock__form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="bv-lock__row">
          <input
            ref={input}
            className="bv-lock__input"
            type="password"
            name="lock-word"
            aria-label={t('common.lock.password')}
            // Not "current-password": a browser that remembers the password must not put it here for whoever sits down.
            autoComplete="new-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={password}
            disabled={busy}
            onChange={(event) => {
              setPassword(event.target.value);
              reveal();
            }}
          />
          {shown ? (
            <button type="submit" className="bv-lock__go" aria-label={t('common.lock.open')} disabled={busy || password === ''}>
              <Icon name="unlock" size={18} />
            </button>
          ) : null}
        </div>
        {shown && error ? (
          <p className="bv-lock__error" role="alert">
            {error}
          </p>
        ) : null}
        {shown ? (
          <button type="button" className="bv-lock__out" onClick={onSignOut}>
            {t('common.lock.sign_out')}
          </button>
        ) : null}
      </form>
    </div>
  );
}
