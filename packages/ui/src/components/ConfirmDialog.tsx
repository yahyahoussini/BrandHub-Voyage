import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Button } from './Button';
import type { IconName } from './Icon';
import { AlertDialogFrame } from './Modal';

export interface ConfirmDialogProps {
  open: boolean;
  /** The question, short: "Annuler la réservation BV-2027-00042 ?" */
  title: ReactNode;
  /** What will happen, in one or two sentences. */
  message?: ReactNode;
  /** The verb of the action ("Annuler la réservation"), not "OK". Default "Confirmer". */
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger: red button, and the safe answer gets the focus. Default 'primary'. */
  tone?: 'primary' | 'danger';
  confirmIcon?: IconName;
  /** The action is running: the confirm button spins and the dialog cannot be closed. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Extra content between the message and the buttons (a reason field). */
  children?: ReactNode;
}

export function ConfirmDialog({ open, title, message, confirmLabel, cancelLabel, tone = 'primary', confirmIcon, busy = false, onConfirm, onCancel, children }: ConfirmDialogProps) {
  const { t } = useI18n();
  return (
    <AlertDialogFrame
      open={open}
      onClose={onCancel}
      title={title}
      description={message}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy} {...(tone === 'danger' ? { 'data-autofocus': true } : {})}>
            {cancelLabel ?? t('common.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} icon={confirmIcon} loading={busy} onClick={onConfirm} {...(tone === 'danger' ? {} : { 'data-autofocus': true })}>
            {confirmLabel ?? t('common.confirm')}
          </Button>
        </>
      }
    >
      {children}
    </AlertDialogFrame>
  );
}

export interface ConfirmOptions {
  title: ReactNode;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  confirmIcon?: IconName;
}

export type ConfirmFn = (options: ConfirmOptions | string) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

interface Pending {
  options: ConfirmOptions;
  resolve: (answer: boolean) => void;
}

/** Put once near the root (KitProvider does it). Draws the dialog that useConfirm() asks for. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    // A second question while one is open answers the first with "no".
    pendingRef.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      const next: Pending = { options: typeof options === 'string' ? { title: options } : options, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  const answer = (value: boolean) => {
    pendingRef.current?.resolve(value);
    pendingRef.current = null;
    setPending(null);
  };

  const options = pending?.options;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={pending !== null}
        title={options?.title ?? t('common.confirm.title')}
        message={options?.message}
        confirmLabel={options?.confirmLabel}
        cancelLabel={options?.cancelLabel}
        tone={options?.tone}
        confirmIcon={options?.confirmIcon}
        onConfirm={() => answer(true)}
        onCancel={() => answer(false)}
      />
    </ConfirmContext.Provider>
  );
}

/**
 * Ask before an action that matters:
 *   const confirm = useConfirm();
 *   if (await confirm({ title: 'Annuler le reçu R-2027-00012 ?', tone: 'danger', confirmLabel: 'Annuler le reçu' })) …
 */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm() needs <KitProvider> (or <ConfirmProvider>) above it');
  return confirm;
}
