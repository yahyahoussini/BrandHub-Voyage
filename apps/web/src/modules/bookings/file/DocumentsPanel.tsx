// The documents issued for a file — quote, contract, voucher, programme: issue one in a chosen language, open its
// printable page, record the customer's signature, or void it. Each document is a frozen copy of the file on its day.
import { useRef, useState } from 'react';
import type { BookingStatus, Locale } from '@voyage/shared';
import { Button, Card, DateText, EmptyState, Field, Input, Menu, Select, StatusPill, Table, Textarea, enumKey, useI18n, useToast, type Column } from '@voyage/ui';
import { newIdempotencyKey } from '../../../core/api';
import { useAuth } from '../../../core/auth';
import { documentApi } from '../data';
import { personName } from '../lib';
import { DOCUMENT_KINDS, type DocumentKind, type FileDocument } from '../types';
import { ActionDialog, useFileWriter } from './writer';

/** The statuses in which the server issues each kind (documents.ts). */
const ISSUED_IN: Record<DocumentKind, readonly BookingStatus[]> = {
  quote: ['quote', 'option', 'confirmed'],
  contract: ['quote', 'option', 'confirmed', 'completed'],
  voucher: ['confirmed', 'completed'],
  programme: ['quote', 'option', 'confirmed', 'completed'],
};
const SIGNABLE: readonly DocumentKind[] = ['quote', 'contract'];
const LOCALES: readonly Locale[] = ['fr', 'ar', 'en'];

export function printAddress(document: Pick<FileDocument, 'id' | 'booking_id'>): string {
  return `/print/booking-documents/${document.id}?booking_id=${document.booking_id}`;
}

type Dialog = { kind: 'issue' } | { kind: 'sign' | 'void'; document: FileDocument };

export function DocumentsPanel() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { file } = useFileWriter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const mayWrite = can('bookings.write');
  const issuable = DOCUMENT_KINDS.filter((kind) => ISSUED_IN[kind].includes(file.status));

  const columns: Column<FileDocument>[] = [
    {
      key: 'number',
      header: t('bookings.file.document.number'),
      primary: true,
      render: (row) => (
        <span className="bookings-cellstack">
          <span className={row.voided_at ? 'bookings-cellstack__main bookings-struck' : 'bookings-cellstack__main'} dir="ltr">
            {row.number}
          </span>
          <span className="bv-muted">
            {t(`bookings.document.kind.${row.kind}`)} · {t(enumKey('locale', row.locale))}
          </span>
        </span>
      ),
    },
    {
      key: 'issued',
      header: t('bookings.file.document.issued'),
      render: (row) => (
        <span className="bookings-cellstack">
          <DateText value={row.issued_at} format="datetime" />
          {row.issued_by_name && <span className="bv-muted">{row.issued_by_name}</span>}
        </span>
      ),
    },
    {
      key: 'state',
      header: t('common.status'),
      render: (row) =>
        row.voided_at ? (
          <StatusPill tone="danger" icon="close">
            {t('bookings.file.document.voided')}
          </StatusPill>
        ) : row.signed_at ? (
          <span className="bookings-cellstack">
            <StatusPill tone="ok" icon="file-check">
              {t('bookings.file.document.signed')}
            </StatusPill>
            <span className="bv-muted">
              {row.signed_by_name} · <DateText value={row.signed_at} />
            </span>
          </span>
        ) : SIGNABLE.includes(row.kind) ? (
          <StatusPill tone="warn" icon="pending">
            {t('bookings.file.document.to_sign')}
          </StatusPill>
        ) : (
          <StatusPill tone="neutral">{t('bookings.file.document.issued_state')}</StatusPill>
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) => (
        <span className="bv-row bv-row--end">
          <Button variant="ghost" size="sm" icon="print" to={printAddress(row)}>
            {t('common.open')}
          </Button>
          {mayWrite && !row.voided_at && (
            <Menu
              label={t('bookings.file.document.actions', { number: row.number })}
              items={[
                { id: 'sign', label: t('bookings.file.document.sign'), icon: 'file-check', onSelect: () => setDialog({ kind: 'sign', document: row }), hidden: !SIGNABLE.includes(row.kind) || !!row.signed_at },
                { id: 'void', label: t('bookings.file.document.void'), icon: 'close', tone: 'danger', onSelect: () => setDialog({ kind: 'void', document: row }) },
              ]}
            />
          )}
        </span>
      ),
    },
  ];

  return (
    <Card
      title={t('bookings.file.tab.documents')}
      padding="none"
      actions={
        mayWrite && issuable.length > 0 ? (
          <Button variant="secondary" size="sm" icon="document" onClick={() => setDialog({ kind: 'issue' })}>
            {t('bookings.file.document.issue')}
          </Button>
        ) : undefined
      }
    >
      <Table
        columns={columns}
        rows={file.documents}
        rowKey={(row) => row.id}
        caption={t('bookings.file.tab.documents')}
        empty={<EmptyState compact icon="documents" title={t('bookings.file.document.empty')} description={mayWrite && issuable.length > 0 ? t('bookings.file.document.empty_hint') : undefined} />}
      />
      {dialog?.kind === 'issue' && <IssueDialog kinds={issuable} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'sign' && <SignDialog document={dialog.document} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'void' && <VoidDialog document={dialog.document} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function IssueDialog({ kinds, onClose }: { kinds: DocumentKind[]; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const { file, reload } = useFileWriter();
  // One key for this opening of the dialog: a second click, or a retry after a lost answer, issues nothing twice.
  const idempotencyKey = useRef(newIdempotencyKey()).current;
  const [kind, setKind] = useState<DocumentKind>(kinds.includes('quote') && file.status !== 'confirmed' ? 'quote' : kinds.includes('contract') ? 'contract' : (kinds[0] ?? 'quote'));
  const [locale, setLocale] = useState<Locale>(lang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const issued = await documentApi.issue(file.id, { kind, locale }, idempotencyKey);
      await reload();
      toast.success(t('bookings.file.done.document_issued', { number: issued.number }));
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ActionDialog
      title={t('bookings.file.document.issue')}
      description={t('bookings.file.document.issue_text')}
      confirmLabel={t('bookings.file.document.issue')}
      confirmIcon="document"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      <Field label={t('bookings.file.document.kind')} required hint={t(`bookings.document.kind_hint.${kind}`)}>
        <Select<DocumentKind> value={kind} onChange={(value) => value && setKind(value)} options={kinds.map((value) => ({ value, label: t(`bookings.document.kind.${value}`) }))} />
      </Field>
      <Field label={t('bookings.file.document.language')} required>
        <Select<Locale> value={locale} onChange={(value) => value && setLocale(value)} options={LOCALES.map((value) => ({ value, label: t(enumKey('locale', value)) }))} />
      </Field>
    </ActionDialog>
  );
}

function SignDialog({ document, onClose }: { document: FileDocument; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const { file, reload } = useFileWriter();
  const [name, setName] = useState(file.customer ? personName(file.customer, lang) : (file.organisation?.contact_name ?? ''));
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const send = async () => {
    if (name.trim().length < 2) {
      setProblem(t('bookings.field.too_short', { min: 2 }));
      return;
    }
    setProblem(undefined);
    setBusy(true);
    setError(null);
    try {
      await documentApi.sign(file.id, document.id, { signed_by_name: name.trim() });
      await reload();
      toast.success(t('bookings.file.done.document_signed', { number: document.number }));
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ActionDialog
      title={t('bookings.file.document.sign_title', { number: document.number })}
      description={t('bookings.file.document.sign_text')}
      confirmLabel={t('bookings.file.document.sign')}
      confirmIcon="file-check"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="sm"
    >
      <Field label={t('bookings.file.document.signed_by')} required error={problem}>
        <Input value={name} onValueChange={setName} maxLength={200} data-autofocus />
      </Field>
    </ActionDialog>
  );
}

function VoidDialog({ document, onClose }: { document: FileDocument; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { file, reload } = useFileWriter();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const send = async () => {
    if (reason.trim().length < 3) {
      setProblem(t('bookings.field.too_short', { min: 3 }));
      return;
    }
    setProblem(undefined);
    setBusy(true);
    setError(null);
    try {
      await documentApi.void(file.id, document.id, reason.trim());
      await reload();
      toast.success(t('bookings.file.done.document_voided', { number: document.number }));
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ActionDialog
      title={t('bookings.file.document.void_title', { number: document.number })}
      description={t('bookings.file.document.void_text')}
      confirmLabel={t('bookings.file.document.void')}
      confirmIcon="close"
      tone="danger"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
      size="sm"
    >
      <Field label={t('bookings.field.reason')} required error={problem}>
        <Textarea value={reason} onValueChange={setReason} rows={3} maxLength={500} data-autofocus />
      </Field>
    </ActionDialog>
  );
}
