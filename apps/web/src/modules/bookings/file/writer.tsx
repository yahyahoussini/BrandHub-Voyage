// How the file page writes: every request carries the version the screen read, the server's answer becomes the file
// on screen, and a refusal comes back to the dialog that asked, as a sentence. When someone else changed the file
// meanwhile (409 conflict) the page says so and offers to reload.
import { createContext, useCallback, useContext, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Modal, useI18n, useToast, type IconName } from '@voyage/ui';
import { keys, storeFile } from '../data';
import { isConflict } from '../lib';
import { ErrorNote } from '../parts';
import type { BookingFile } from '../types';

export type WriteResult = { ok: true; file: BookingFile } | { ok: false; error: unknown };

export interface FileWriter {
  file: BookingFile;
  /** A write is on its way: buttons that write are disabled. */
  busy: boolean;
  /** Someone else changed the file since this screen read it. */
  conflict: boolean;
  /** Sends a write with the version on screen. On success the answer replaces the file and `done` is toasted. */
  run: (request: (version: number) => Promise<BookingFile>, done: string) => Promise<WriteResult>;
  /** Reads the file again (after a conflict, or after something that changed it elsewhere). */
  reload: () => Promise<void>;
}

const WriterContext = createContext<FileWriter | null>(null);

export function FileWriterProvider({ file, children }: { file: BookingFile; children: ReactNode }) {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);

  const run = useCallback<FileWriter['run']>(
    async (request, done) => {
      setBusy(true);
      try {
        const next = await request(file.version);
        storeFile(client, next);
        setConflict(false);
        toast.success(done);
        return { ok: true, file: next };
      } catch (error) {
        if (isConflict(error)) setConflict(true);
        return { ok: false, error };
      } finally {
        setBusy(false);
      }
    },
    [client, file.version, toast],
  );

  const reload = useCallback(async () => {
    await client.invalidateQueries({ queryKey: keys.file(file.id) });
    await client.invalidateQueries({ queryKey: keys.account(file.id) });
    setConflict(false);
  }, [client, file.id]);

  const value = useMemo<FileWriter>(() => ({ file, busy, conflict, run, reload }), [file, busy, conflict, run, reload]);
  return <WriterContext.Provider value={value}>{children}</WriterContext.Provider>;
}

export function useFileWriter(): FileWriter {
  const value = useContext(WriterContext);
  if (!value) throw new Error('useFileWriter() needs <FileWriterProvider> above it');
  return value;
}

export interface ActionDialogProps {
  title: ReactNode;
  /** What will happen, in words. */
  description?: ReactNode;
  confirmLabel: string;
  confirmIcon?: IconName;
  tone?: 'primary' | 'danger';
  /** The last refusal of the server, shown as a sentence above the fields. */
  error: unknown;
  busy: boolean;
  /** false keeps the main button off (a form that is not complete yet). */
  canSubmit?: boolean;
  onSubmit: () => void;
  onClose: () => void;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  currency?: string;
  children?: ReactNode;
}

let dialogSeq = 0;

/** A dialog that asks, in words, before a write: fields, the server's refusal as a sentence, cancel and one main button. */
export function ActionDialog({ title, description, confirmLabel, confirmIcon, tone = 'primary', error, busy, canSubmit = true, onSubmit, onClose, size = 'md', currency, children }: ActionDialogProps) {
  const { t } = useI18n();
  const [formId] = useState(() => `bookings-dialog-${++dialogSeq}`);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy && canSubmit) onSubmit();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      dismissable={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} type="submit" form={formId} loading={busy} disabled={!canSubmit} icon={confirmIcon}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="bv-stack">
        <ErrorNote error={error} currency={currency} />
        {children}
      </form>
    </Modal>
  );
}
