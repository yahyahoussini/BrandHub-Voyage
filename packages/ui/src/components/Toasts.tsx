import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/I18nProvider';
import { cx } from '../lib/cx';
import { errorText } from '../lib/errors';
import { Icon, type IconName } from './Icon';

export type ToastTone = 'ok' | 'info' | 'warn' | 'danger';

export interface ToastOptions {
  tone?: ToastTone;
  /** The message. Keep it to one sentence. */
  message: ReactNode;
  /** A bold first line, when the message needs a heading. */
  title?: ReactNode;
  /** How long it stays, in ms. Default 5000 (8000 for danger). 0 keeps it until closed. */
  duration?: number;
  /** One action inside the toast ("Annuler", "Voir"). */
  action?: { label: string; onClick: () => void };
}

export interface ToastApi {
  show: (options: ToastOptions) => string;
  /** Something worked: "Modifications enregistrées". */
  success: (message: ReactNode) => string;
  info: (message: ReactNode) => string;
  warning: (message: ReactNode) => string;
  /** Something failed. Accepts a text or the caught error itself (worded like everywhere else: known code → translation, else the server's message). */
  error: (problem: unknown) => string;
  dismiss: (id: string) => void;
}

interface ToastItem extends ToastOptions {
  id: string;
  tone: ToastTone;
}

const ToastContext = createContext<ToastApi | null>(null);

const TONE_ICON: Record<ToastTone, IconName> = { ok: 'success', info: 'info', warn: 'warning', danger: 'error' };
const MAX_VISIBLE = 4;

/** Put once near the root (KitProvider does it). Draws the stack of messages that useToast() sends. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const counter = useRef(0);
  const wording = useRef(t);
  wording.current = t;

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setItems((list) => list.filter((item) => item.id !== id));
  }, []);

  const show = useCallback(
    (options: ToastOptions) => {
      counter.current += 1;
      const id = `toast-${counter.current}`;
      const tone = options.tone ?? 'info';
      setItems((list) => [...list, { ...options, id, tone }].slice(-MAX_VISIBLE));
      const duration = options.duration ?? (tone === 'danger' ? 8000 : 5000);
      if (duration > 0) timers.current.set(id, setTimeout(() => dismiss(id), duration));
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      dismiss,
      success: (message) => show({ tone: 'ok', message }),
      info: (message) => show({ tone: 'info', message }),
      warning: (message) => show({ tone: 'warn', message }),
      error: (problem) => show({ tone: 'danger', message: typeof problem === 'string' ? problem : errorText(problem, wording.current) }),
    }),
    [show, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {typeof document !== 'undefined'
        ? createPortal(
            <div className="bv-toasts bv-no-print" role="region" aria-label={t('common.notifications')}>
              {items.map((item) => (
                <div key={item.id} className={cx('bv-toast', `bv-toast--${item.tone}`)} role={item.tone === 'danger' ? 'alert' : 'status'}>
                  <span className="bv-toast__icon">
                    <Icon name={TONE_ICON[item.tone]} size={20} />
                  </span>
                  <div className="bv-toast__body">
                    {item.title ? <p className="bv-toast__title">{item.title}</p> : null}
                    <p className="bv-toast__message">{item.message}</p>
                    {item.action ? (
                      <button
                        type="button"
                        className="bv-toast__action"
                        onClick={() => {
                          item.action?.onClick();
                          dismiss(item.id);
                        }}
                      >
                        {item.action.label}
                      </button>
                    ) : null}
                  </div>
                  <button type="button" className="bv-toast__close" aria-label={t('common.close')} onClick={() => dismiss(item.id)}>
                    <Icon name="close" size={16} />
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

/** const toast = useToast(); toast.success(t('common.saved')); toast.error(error); */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast() needs <KitProvider> (or <ToastProvider>) above it');
  return api;
}
