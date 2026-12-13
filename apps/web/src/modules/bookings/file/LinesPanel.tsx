// The lines of a file — what is sold, to whom, at what price and, where the server returns it, at what cost —
// with what the rules allow on each: edit, cancel, delete while the file is a quote; and the commercial discount.
import { useState } from 'react';
import { formatMoney, type BookingLineStatus } from '@voyage/shared';
import { Button, Card, DateText, EmptyState, Field, FormGrid, Input, Menu, Money, MoneyInput, Segmented, Select, StatusPill, Table, Textarea, enumKey, useConfirm, useI18n, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { fileApi, type LinePatch } from '../data';
import { LINE_TONE, fileRules, parseQuantity, personName, sayError } from '../lib';
import { LineFields, emptyLine, lineBody, validateLine, type LineDraft } from '../lines';
import { WRITABLE_LINE_KINDS, type BookingFile, type FileLine, type WritableLineKind } from '../types';
import { ActionDialog, useFileWriter } from './writer';

type Dialog = { kind: 'add' } | { kind: 'discount' } | { kind: 'edit' | 'cancel'; line: FileLine };

/** Lines the server keeps itself: penalties, the discount, and the seat of a traveller on a departure file. */
function isLocked(file: BookingFile, line: FileLine): boolean {
  return line.kind === 'penalty' || line.kind === 'discount' || (line.kind === 'package' && file.is_departure_sale);
}

function isDepartureExtra(line: FileLine): boolean {
  return typeof line.details?.departure_extra_id === 'string';
}

function travellerChoices(file: BookingFile, lang: 'fr' | 'ar' | 'en', keepId?: string | null) {
  return file.travellers.filter((x) => x.status === 'active' || x.id === keepId).map((x) => ({ id: x.id, label: personName(x.person, lang) }));
}

export function LinesPanel() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { file, busy, run } = useFileWriter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const rules = fileRules(file);
  const mayWrite = rules.open && can('bookings.write');
  const mayDiscount = rules.open && can('bookings.discount');
  const showCosts = file.lines.some((line) => 'cost_mad_minor' in line);
  const travellerName = (id: string | null) => {
    const traveller = id ? file.travellers.find((x) => x.id === id) : undefined;
    return traveller ? personName(traveller.person, lang) : null;
  };

  const remove = async (line: FileLine) => {
    const yes = await confirm({ title: t('bookings.file.line.delete_title'), message: t('bookings.file.line.delete_text', { label: line.label }), confirmLabel: t('common.delete'), tone: 'danger', confirmIcon: 'delete' });
    if (!yes) return;
    const result = await run((version) => fileApi.deleteLine(file.id, version, line.id), t('bookings.file.done.line_deleted'));
    if (!result.ok) toast.error(sayError(result.error, t, lang, file.currency));
  };

  const columns: Column<FileLine>[] = [
    {
      key: 'label',
      header: t('bookings.file.line.service'),
      primary: true,
      render: (row) => (
        <span className="bookings-cellstack">
          <span className={row.status === 'cancelled' ? 'bookings-cellstack__main bookings-struck' : 'bookings-cellstack__main'}>{row.label}</span>
          <span className="bv-muted">
            {[t(enumKey('booking_line_kind', row.kind)), travellerName(row.traveller_id)].filter(Boolean).join(' · ')}
            {row.starts_on && (
              <>
                {' · '}
                <DateText value={row.starts_on} format="short" />
                {row.ends_on && row.ends_on !== row.starts_on ? (
                  <>
                    {' → '}
                    <DateText value={row.ends_on} format="short" />
                  </>
                ) : null}
              </>
            )}
          </span>
        </span>
      ),
    },
    {
      key: 'quantity',
      header: t('bookings.file.line.quantity_price'),
      numeric: true,
      hideOnNarrow: true,
      render: (row) => (
        <span className="bv-nowrap">
          <span dir="ltr">{row.quantity} ×</span> <Money minor={row.unit_price_minor} currency={file.currency} />
        </span>
      ),
    },
    { key: 'total', header: t('common.total'), numeric: true, render: (row) => <Money minor={row.total_minor} currency={file.currency} strong /> },
    ...(showCosts
      ? ([
          {
            key: 'cost',
            header: t('bookings.file.line.cost'),
            numeric: true,
            hideOnNarrow: true,
            render: (row) =>
              typeof row.cost_mad_minor === 'number' ? (
                <span className="bookings-cellstack bookings-cellstack--end">
                  <Money minor={row.cost_mad_minor} currency="MAD" />
                  {row.cost_currency && row.cost_currency !== 'MAD' && typeof row.cost_minor === 'number' && (
                    <span className="bv-muted">
                      <Money minor={row.cost_minor} currency={row.cost_currency} tone="muted" />
                    </span>
                  )}
                </span>
              ) : (
                '—'
              ),
          },
          {
            key: 'margin',
            header: t('bookings.line.margin'),
            numeric: true,
            hideOnNarrow: true,
            render: (row) => (typeof row.margin_minor === 'number' ? <Money minor={row.margin_minor} currency={file.currency} tone={row.margin_minor < 0 ? 'danger' : 'default'} /> : '—'),
          },
        ] satisfies Column<FileLine>[])
      : []),
    {
      key: 'supplier',
      header: t('bookings.line.supplier'),
      hideOnNarrow: true,
      render: (row) =>
        row.supplier_name || row.supplier_ref ? (
          <span className="bookings-cellstack">
            <span>{row.supplier_name ?? '—'}</span>
            {row.supplier_ref && (
              <span className="bv-muted" dir="ltr">
                {row.supplier_ref}
              </span>
            )}
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (row) => <StatusPill tone={LINE_TONE[row.status]}>{t(enumKey('booking_line_status', row.status))}</StatusPill>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) =>
        mayWrite && row.status !== 'cancelled' && !isLocked(file, row) ? (
          <Menu
            label={t('bookings.file.line.actions', { label: row.label })}
            disabled={busy}
            items={[
              { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setDialog({ kind: 'edit', line: row }) },
              { id: 'cancel', label: t('bookings.file.line.cancel'), icon: 'close', tone: 'danger', onSelect: () => setDialog({ kind: 'cancel', line: row }) },
              { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: () => void remove(row), hidden: !rules.canDeleteLine },
            ]}
          />
        ) : null,
    },
  ];

  const { totals } = file;
  return (
    <Card
      title={t('bookings.file.tab.lines')}
      padding="none"
      actions={
        <div className="bv-row">
          {mayDiscount && (
            <Button variant="ghost" size="sm" icon="discount" onClick={() => setDialog({ kind: 'discount' })} disabled={busy}>
              {file.discount_minor > 0 ? t('bookings.file.discount.change') : t('bookings.file.discount.give')}
            </Button>
          )}
          {mayWrite && (
            <Button variant="secondary" size="sm" icon="add" onClick={() => setDialog({ kind: 'add' })} disabled={busy}>
              {t('bookings.new.add_line')}
            </Button>
          )}
        </div>
      }
      footer={
        <dl className="bookings-totals bookings-totals--end">
          <div className="bookings-totals__row">
            <dt>{t('bookings.file.totals.sale')}</dt>
            <dd>
              <Money minor={totals.sale_minor} currency={file.currency} />
            </dd>
          </div>
          {totals.penalties_minor !== 0 && (
            <div className="bookings-totals__row">
              <dt>{t('bookings.file.totals.penalties')}</dt>
              <dd>
                <Money minor={totals.penalties_minor} currency={file.currency} />
              </dd>
            </div>
          )}
          {totals.discount_minor !== 0 && (
            <div className="bookings-totals__row">
              <dt>
                {t('bookings.field.discount')}
                {file.discount_reason ? ` (${file.discount_reason})` : ''}
              </dt>
              <dd>
                <Money minor={-Math.abs(totals.discount_minor)} currency={file.currency} />
              </dd>
            </div>
          )}
          <div className="bookings-totals__row bookings-totals__row--strong">
            <dt>{t('common.total')}</dt>
            <dd>
              <Money minor={totals.total_minor} currency={file.currency} strong />
            </dd>
          </div>
          {typeof totals.cost_mad_minor === 'number' && (
            <div className="bookings-totals__row">
              <dt>{t('bookings.file.totals.cost')}</dt>
              <dd>
                <Money minor={totals.cost_mad_minor} currency="MAD" />
              </dd>
            </div>
          )}
          {typeof totals.margin_minor === 'number' && (
            <div className="bookings-totals__row">
              <dt>{t('bookings.line.margin')}</dt>
              <dd>
                <Money minor={totals.margin_minor} currency={file.currency} tone={totals.margin_minor < 0 ? 'danger' : 'ok'} />
              </dd>
            </div>
          )}
        </dl>
      }
    >
      <Table
        columns={columns}
        rows={file.lines}
        rowKey={(row) => row.id}
        caption={t('bookings.file.tab.lines')}
        empty={<EmptyState compact icon="service" title={t('bookings.file.line.empty')} description={mayWrite ? t('bookings.file.line.empty_hint') : undefined} />}
      />
      {dialog?.kind === 'add' && <AddLineDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'edit' && <EditLineDialog line={dialog.line} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cancel' && <CancelLineDialog line={dialog.line} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'discount' && <DiscountDialog onClose={() => setDialog(null)} />}
    </Card>
  );
}

const FIRST_KIND: Record<BookingFile['kind'], WritableLineKind> = { umrah: 'extra', organised_tour: 'extra', alacarte: 'hotel', umrah_service: 'visa', single_service: 'flight' };

function AddLineDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const { file, busy, run } = useFileWriter();
  const offered = file.is_departure_sale ? file.extras : [];
  const [mode, setMode] = useState<'free' | 'extra'>('free');
  const [draft, setDraft] = useState<LineDraft>(() => emptyLine(FIRST_KIND[file.kind], file.currency));
  const [extraId, setExtraId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [forTraveller, setForTraveller] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const travellers = travellerChoices(file, lang);
  // Costs are written by those the server shows them to: it returns the totals' cost only to them.
  const showCosts = 'cost_mad_minor' in file.totals;

  const send = async () => {
    if (mode === 'extra') {
      const found: Record<string, string> = {};
      if (!extraId) found.extra = t('common.field.required');
      const count = quantity.trim() === '' ? undefined : parseQuantity(quantity);
      if (count === null) found.quantity = t('bookings.line.quantity_invalid');
      setProblems(found);
      if (Object.keys(found).length > 0) return;
      const body = { departure_extra_id: extraId, ...(count !== undefined && count !== null ? { quantity: count } : {}), ...(forTraveller ? { traveller_id: forTraveller } : {}) };
      const result = await run((version) => fileApi.addLine(file.id, version, body), t('bookings.file.done.line_added'));
      if (result.ok) onClose();
      else setError(result.error);
      return;
    }
    const found = validateLine(draft, t, file.currency);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const body: LinePatch = { ...lineBody(draft, showCosts, file.currency), ...(draft.traveller ? { traveller_id: draft.traveller } : {}) };
    const result = await run((version) => fileApi.addLine(file.id, version, body), t('bookings.file.done.line_added'));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog title={t('bookings.new.add_line')} confirmLabel={t('common.add')} error={error} busy={busy} onSubmit={() => void send()} onClose={onClose} currency={file.currency} size="lg">
      {offered.length > 0 && (
        <Field label={t('bookings.file.line.source')} group>
          <Segmented<'free' | 'extra'>
            value={mode}
            onChange={(next) => {
              setMode(next);
              setProblems({});
            }}
            options={[
              { value: 'free', label: t('bookings.file.line.source_free') },
              { value: 'extra', label: t('bookings.file.line.source_extra') },
            ]}
          />
        </Field>
      )}
      {mode === 'extra' ? (
        <FormGrid columns={2}>
          <Field label={t('bookings.file.line.extra')} required error={problems.extra} span="full">
            <Select
              value={extraId}
              onChange={setExtraId}
              placeholder={t('common.select')}
              options={offered.map((extra) => ({ value: extra.id, label: `${extra.name} — ${formatMoney(extra.price_minor, file.currency)} ${t(`bookings.new.extra_per.${extra.per}`)}` }))}
            />
          </Field>
          <Field label={t('bookings.line.quantity')} error={problems.quantity} hint={t('bookings.file.line.extra_quantity_hint')}>
            <Input value={quantity} onValueChange={setQuantity} inputMode="decimal" dir="ltr" className="bv-num" />
          </Field>
          {travellers.length > 0 && (
            <Field label={t('bookings.line.for_traveller')}>
              <Select value={forTraveller} onChange={setForTraveller} placeholder={t('bookings.line.for_everyone')} options={travellers.map((x) => ({ value: x.id, label: x.label }))} />
            </Field>
          )}
        </FormGrid>
      ) : (
        <LineFields draft={draft} onChange={setDraft} errors={problems} currency={file.currency} showCosts={showCosts} travellers={travellers} withoutKinds={file.is_departure_sale ? ['package'] : undefined} />
      )}
    </ActionDialog>
  );
}

const SUPPLIER_STATUSES: readonly Exclude<BookingLineStatus, 'cancelled'>[] = ['pending', 'confirmed', 'ticketed'];

function draftOf(line: FileLine, currency: string): LineDraft {
  const kind = (WRITABLE_LINE_KINDS as readonly string[]).includes(line.kind) ? (line.kind as WritableLineKind) : 'other';
  const costCurrency = line.cost_currency ?? currency;
  return {
    service: null,
    kind,
    label: line.label,
    quantity: String(line.quantity),
    unit_price_minor: line.unit_price_minor,
    starts_on: line.starts_on ?? '',
    ends_on: line.ends_on ?? '',
    traveller: line.traveller_id ?? '',
    cost_minor: line.cost_minor ?? null,
    cost_from_list: false,
    cost_currency: costCurrency,
    fx_rate: costCurrency !== currency && typeof line.fx_rate === 'number' ? String(line.fx_rate) : '',
    supplier: line.supplier_id ? { id: line.supplier_id, name: line.supplier_name ?? '—' } : null,
    supplier_ref: line.supplier_ref ?? '',
  };
}

function EditLineDialog({ line, onClose }: { line: FileLine; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { file, busy, run } = useFileWriter();
  const [draft, setDraft] = useState<LineDraft>(() => draftOf(line, file.currency));
  const [status, setStatus] = useState<Exclude<BookingLineStatus, 'cancelled'>>(line.status === 'cancelled' ? 'pending' : line.status);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const showCosts = 'cost_minor' in line;
  const keepsKind = isDepartureExtra(line);

  const send = async () => {
    const found = validateLine(draft, t, file.currency);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const { kind, ...rest } = lineBody(draft, showCosts, file.currency);
    const body: LinePatch = { ...rest, ...(keepsKind ? {} : { kind }), traveller_id: draft.traveller || null, ...(status !== line.status ? { status } : {}) };
    const result = await run((version) => fileApi.editLine(file.id, version, line.id, body), t('bookings.file.done.line_edited'));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog title={t('bookings.file.line.edit_title', { label: line.label })} confirmLabel={t('common.save')} error={error} busy={busy} onSubmit={() => void send()} onClose={onClose} currency={file.currency} size="lg">
      <LineFields
        draft={draft}
        onChange={setDraft}
        errors={problems}
        currency={file.currency}
        showCosts={showCosts}
        travellers={travellerChoices(file, lang, line.traveller_id)}
        withoutKinds={file.is_departure_sale ? ['package'] : undefined}
        lockKind={keepsKind}
      />
      <Field label={t('bookings.file.line.supplier_status')} hint={t('bookings.file.line.supplier_status_hint')}>
        <Select value={status} onChange={(value) => value && setStatus(value)} options={SUPPLIER_STATUSES.map((value) => ({ value, label: t(enumKey('booking_line_status', value)) }))} />
      </Field>
    </ActionDialog>
  );
}

function CancelLineDialog({ line, onClose }: { line: FileLine; onClose: () => void }) {
  const { t } = useI18n();
  const { file, busy, run } = useFileWriter();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | undefined>();
  const [error, setError] = useState<unknown>(null);

  const send = async () => {
    if (reason.trim().length < 3) {
      setProblem(t('bookings.field.too_short', { min: 3 }));
      return;
    }
    setProblem(undefined);
    const result = await run((version) => fileApi.cancelLine(file.id, version, line.id, reason.trim()), t('bookings.file.done.line_cancelled'));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={t('bookings.file.line.cancel_title')}
      description={t('bookings.file.line.cancel_text', { label: line.label, total: formatMoney(line.total_minor, file.currency) })}
      confirmLabel={t('bookings.file.line.cancel')}
      confirmIcon="close"
      tone="danger"
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      <Field label={t('bookings.field.reason')} required error={problem}>
        <Textarea value={reason} onValueChange={setReason} rows={3} maxLength={500} data-autofocus />
      </Field>
    </ActionDialog>
  );
}

function DiscountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { file, busy, run } = useFileWriter();
  const [amount, setAmount] = useState<number | null>(file.discount_minor);
  const [reason, setReason] = useState(file.discount_reason ?? '');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);

  const send = async () => {
    const found: Record<string, string> = {};
    if (amount === null) found.amount = t('common.field.invalid_amount');
    if ((amount ?? 0) > 0 && reason.trim().length < 3) found.reason = t('bookings.new.discount_reason_required');
    if ((amount ?? 0) > file.totals.sale_minor) found.amount = t('bookings.new.discount_too_high');
    setProblems(found);
    if (Object.keys(found).length > 0 || amount === null) return;
    const body = amount > 0 ? { amount_minor: amount, reason: reason.trim() } : { amount_minor: 0 };
    const result = await run((version) => fileApi.discount(file.id, version, body), amount > 0 ? t('bookings.file.done.discount_set') : t('bookings.file.done.discount_removed'));
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <ActionDialog
      title={t('bookings.new.discount_title')}
      description={t('bookings.file.discount.text', { sale: formatMoney(file.totals.sale_minor, file.currency) })}
      confirmLabel={t('common.save')}
      error={error}
      busy={busy}
      onSubmit={() => void send()}
      onClose={onClose}
      currency={file.currency}
    >
      <Field label={t('bookings.field.discount')} required error={problems.amount} hint={t('bookings.file.discount.zero_hint')}>
        <MoneyInput value={amount} onChange={setAmount} currency={file.currency} data-autofocus />
      </Field>
      <Field label={t('bookings.field.discount_reason')} required={(amount ?? 0) > 0} error={problems.reason}>
        <Input value={reason} onValueChange={setReason} maxLength={500} />
      </Field>
    </ActionDialog>
  );
}
