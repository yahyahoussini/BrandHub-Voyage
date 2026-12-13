// /invoices — customer invoices and credit notes: list with totals, issue an invoice for a file, take one back with a credit note, open the printed document.
import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { VAT_REGIMES, formatMoney, type VatRegime } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Button,
  Card,
  DateInput,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  KpiTile,
  Modal,
  Money,
  MoneyInput,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  Select,
  Skeleton,
  StatusPill,
  Table,
  Textarea,
  enumKey,
  todayIso,
  useToast,
  type Column,
} from '@voyage/ui';
import { newIdempotencyKey } from '../../../core/api';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { type BookingAccount, type BookingHit, useBookingAccount } from '../data/account';
import { type InvoiceDetail, type InvoiceFilters, type InvoiceInput, type InvoiceKind, type InvoiceLineInput, type InvoiceListItem, type InvoiceWarning, useInvoice, useInvoices, useIssueCreditNote, useIssueInvoice } from '../data/invoices';
import { fieldProblems, monthStart, optional, useSay } from '../lib';
import { BookingSelect } from '../parts/BookingSelect';
import '../money.css';

const PAGE_SIZE = 25;
const KINDS: readonly InvoiceKind[] = ['invoice', 'credit_note'];

export function InvoicesPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const mayIssue = can(['finance.write', 'payments.collect']);
  const [params, setParams] = useSearchParams();
  const askedFor = params.get('booking_id');
  const [filters, setFilters] = useState<InvoiceFilters>({ q: '', kind: '', vat_regime: '', from: monthStart(), to: todayIso(), limit: PAGE_SIZE, offset: 0 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(askedFor !== null && mayIssue);
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const invoices = useInvoices(filters, !badPeriod);
  const change = (patch: Partial<InvoiceFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  usePageTitle(t('money.invoices.title'));

  const closeIssue = () => {
    setIssuing(false);
    if (askedFor !== null) setParams({}, { replace: true });
  };

  const columns: Column<InvoiceListItem>[] = [
    { key: 'issued_on', header: t('money.invoices.issued_on'), render: (invoice) => <DateText value={invoice.issued_on} /> },
    {
      key: 'number',
      header: t('money.invoices.number'),
      primary: true,
      render: (invoice) => (
        <>
          <span dir="ltr">{invoice.number}</span>
          {invoice.kind === 'credit_note' && invoice.related_number ? <span className="money-sub">{t('money.invoices.on_invoice', { number: invoice.related_number })}</span> : null}
        </>
      ),
    },
    {
      key: 'customer_name',
      header: t('money.customer'),
      render: (invoice) => (
        <>
          {invoice.customer_name ?? '—'}
          {invoice.booking_ref ? (
            <span className="money-sub" dir="ltr">
              {invoice.booking_ref}
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'vat_regime', header: t('money.invoices.regime'), hideOnNarrow: true, render: (invoice) => t(enumKey('vat_regime', invoice.vat_regime)) },
    { key: 'issued_by_name', header: t('money.by'), hideOnNarrow: true, render: (invoice) => invoice.issued_by_name ?? '—' },
    {
      key: 'total_ttc_minor',
      header: t('money.invoices.total_ttc'),
      numeric: true,
      render: (invoice) => (
        <>
          <Money minor={invoice.total_ttc_minor} currency={invoice.currency} />
          {invoice.kind === 'invoice' && invoice.credited_minor > 0 ? <span className="money-sub">{t('money.invoices.credited_part', { amount: formatMoney(invoice.credited_minor, invoice.currency) })}</span> : null}
        </>
      ),
    },
    {
      key: 'kind',
      header: t('money.invoices.kind'),
      render: (invoice) => <StatusPill tone={invoice.kind === 'invoice' ? 'info' : 'warn'}>{t(`money.invoices.kind_${invoice.kind}`)}</StatusPill>,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('money.invoices.title')}
        subtitle={t('money.invoices.subtitle')}
        actions={
          mayIssue ? (
            <Button variant="primary" icon="add" onClick={() => setIssuing(true)}>
              {t('money.invoices.issue')}
            </Button>
          ) : undefined
        }
      />
      <div className="bv-stack">
        <Card>
          <div className="money-filters">
            <div className="money-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('money.invoices.search')} aria-label={t('money.invoices.search')} />
            </div>
            <Field label={t('money.period_from')} error={badPeriod ? t('money.period_invalid') : undefined}>
              <DateInput value={filters.from} onChange={(from) => change({ from })} />
            </Field>
            <Field label={t('money.period_to')}>
              <DateInput value={filters.to} onChange={(to) => change({ to })} />
            </Field>
            <Field label={t('money.invoices.kind')}>
              <Select<InvoiceKind> value={filters.kind} placeholder={t('money.invoices.all_kinds')} onChange={(kind) => change({ kind })} options={KINDS.map((value) => ({ value, label: t(`money.invoices.kind_${value}`) }))} />
            </Field>
            <Field label={t('money.invoices.regime')}>
              <Select<VatRegime>
                value={filters.vat_regime}
                placeholder={t('money.invoices.all_regimes')}
                onChange={(vat_regime) => change({ vat_regime })}
                options={VAT_REGIMES.map((value) => ({ value, label: t(enumKey('vat_regime', value)) }))}
              />
            </Field>
          </div>
        </Card>

        <QueryState
          query={invoices}
          isEmpty={(list) => list.items.length === 0}
          empty={
            <EmptyState
              icon="invoice"
              title={t('money.invoices.empty_title')}
              description={t('money.invoices.empty_text')}
              action={
                mayIssue ? (
                  <Button icon="add" onClick={() => setIssuing(true)}>
                    {t('money.invoices.issue')}
                  </Button>
                ) : undefined
              }
            />
          }
        >
          {(list) => (
            <>
              <div className="money-tiles">
                {list.totals.map((total) => (
                  <KpiTile
                    key={`${total.kind}-${total.currency}`}
                    label={t(`money.invoices.total_${total.kind}`)}
                    value={<Money minor={total.total_ttc_minor} currency={total.currency} strong />}
                    hint={t('money.invoices.total_hint', { count: total.count, vat: formatMoney(total.vat_minor, total.currency) })}
                    icon="invoice"
                    tone={total.kind === 'invoice' ? 'info' : 'warn'}
                  />
                ))}
              </div>
              <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
                <Table
                  caption={t('money.invoices.title')}
                  columns={columns}
                  rows={list.items}
                  rowKey={(invoice) => invoice.id}
                  loading={invoices.isFetching}
                  selectedKey={openId}
                  onRowClick={(invoice) => setOpenId(invoice.id)}
                />
              </Card>
            </>
          )}
        </QueryState>
      </div>

      <InvoiceDrawer id={openId} onOpen={setOpenId} onClose={() => setOpenId(null)} />
      {issuing ? (
        <IssueModal
          bookingId={askedFor}
          onClose={closeIssue}
          onSee={(invoice) => {
            closeIssue();
            setOpenId(invoice.id);
          }}
        />
      ) : null}
    </>
  );
}

function InvoiceDrawer({ id, onOpen, onClose }: { id: string | null; onOpen: (id: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const invoice = useInvoice(id);
  const loaded = invoice.data;
  const title = loaded ? t(loaded.kind === 'invoice' ? 'money.invoices.detail_invoice' : 'money.invoices.detail_credit_note', { number: loaded.number }) : t('money.invoices.detail');
  return (
    <Drawer open={id !== null} onClose={onClose} title={title} size="lg">
      {id !== null ? (
        <QueryState query={invoice} loading={<Skeleton lines={8} />}>
          {(document) => <InvoiceSheet key={document.id} invoice={document} onOpen={onOpen} />}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

function InvoiceSheet({ invoice, onOpen }: { invoice: InvoiceDetail; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [crediting, setCrediting] = useState(false);
  const { snapshot, currency } = invoice;
  const isInvoice = invoice.kind === 'invoice';
  const remaining = invoice.remaining_minor ?? 0;
  const mayCredit = isInvoice && invoice.status === 'issued' && remaining > 0 && can('finance.write');
  const creditNotes = invoice.credit_notes ?? [];
  const related = invoice.related_invoice;

  return (
    <div className="bv-stack bv-stack--lg">
      {!isInvoice && related ? (
        <Alert tone="info" title={t('money.invoices.credit_of', { number: related.number })} actions={<Button size="sm" onClick={() => onOpen(related.id)}>{t('money.invoices.see_invoice')}</Button>}>
          {snapshot.reason ?? ''}
        </Alert>
      ) : null}
      <DescriptionList
        columns={2}
        items={[
          { label: t('money.invoices.number'), value: <span dir="ltr">{invoice.number}</span> },
          { label: t('money.invoices.issued_on'), value: <DateText value={invoice.issued_on} format="long" /> },
          { label: t('money.customer'), value: snapshot.customer?.name ?? '—' },
          {
            label: t('money.booking'),
            value:
              invoice.booking_id && invoice.booking_ref && can('bookings.read') ? (
                <AppLink to={`/bookings/${invoice.booking_id}`}>
                  <span dir="ltr">{invoice.booking_ref}</span>
                </AppLink>
              ) : (
                <span dir="ltr">{invoice.booking_ref ?? '—'}</span>
              ),
          },
          { label: t('money.invoices.regime'), value: t(enumKey('vat_regime', invoice.vat_regime)) },
          { label: t('money.invoices.issued_by'), value: invoice.issued_by_name ?? '—' },
          { label: t('common.notes'), value: snapshot.notes, wide: true, hidden: !snapshot.notes },
        ]}
      />

      <Card padding="none">
        <Table
          dense
          caption={t('money.invoices.lines')}
          columns={[
            { key: 'label', header: t('money.invoices.line_label'), primary: true, render: (line) => line.label },
            { key: 'quantity', header: t('money.invoices.line_quantity'), numeric: true, render: (line) => line.quantity },
            { key: 'unit_price_minor', header: t('money.invoices.line_unit'), numeric: true, render: (line) => <Money minor={line.unit_price_minor} currency={currency} /> },
            { key: 'total_minor', header: t('common.total'), numeric: true, render: (line) => <Money minor={line.total_minor} currency={currency} /> },
          ]}
          rows={snapshot.lines.map((line, index) => ({ ...line, index }))}
          rowKey={(line) => String(line.index)}
        />
      </Card>

      <DescriptionList
        layout="inline"
        columns={1}
        items={[
          { label: t('money.invoices.total_ht'), value: <Money minor={invoice.total_ht_minor} currency={currency} />, hidden: !snapshot.vat.shown },
          { label: t('money.invoices.vat'), value: <Money minor={invoice.vat_minor} currency={currency} />, hidden: !snapshot.vat.shown },
          { label: t('money.invoices.total_ttc'), value: <Money minor={invoice.total_ttc_minor} currency={currency} strong /> },
          { label: t('money.invoices.credited'), value: <Money minor={invoice.credited_minor ?? 0} currency={currency} />, hidden: !isInvoice || (invoice.credited_minor ?? 0) === 0 },
          { label: t('money.invoices.remaining'), value: <Money minor={remaining} currency={currency} strong />, hidden: !isInvoice || (invoice.credited_minor ?? 0) === 0 },
        ]}
      />
      {snapshot.vat.mention ? <p className="money-quiet">{snapshot.vat.mention}</p> : null}

      {creditNotes.length > 0 ? (
        <Card padding="none">
          <Table
            dense
            caption={t('money.invoices.credit_notes')}
            columns={[
              { key: 'number', header: t('money.invoices.number'), primary: true, render: (note) => <span dir="ltr">{note.number}</span> },
              { key: 'issued_on', header: t('money.invoices.issued_on'), render: (note) => <DateText value={note.issued_on} /> },
              { key: 'reason', header: t('common.reason'), render: (note) => note.reason ?? '—' },
              { key: 'total_ttc_minor', header: t('common.amount'), numeric: true, render: (note) => <Money minor={note.total_ttc_minor} currency={currency} /> },
            ]}
            rows={creditNotes}
            rowKey={(note) => note.id}
            onRowClick={(note) => onOpen(note.id)}
          />
        </Card>
      ) : null}

      <div className="bv-row bv-row--end">
        {mayCredit ? (
          <Button icon="undo" onClick={() => setCrediting(true)}>
            {t('money.invoices.credit')}
          </Button>
        ) : null}
        <Button variant="primary" icon="print" to={`/print/invoices/${invoice.id}`}>
          {t('money.invoices.open')}
        </Button>
      </div>

      {crediting ? (
        <CreditNoteModal
          invoice={invoice}
          remaining={remaining}
          onClose={() => setCrediting(false)}
          onDone={(note) => {
            setCrediting(false);
            onOpen(note.id);
          }}
        />
      ) : null}
    </div>
  );
}

/** A credit note takes back an issued invoice, in full or in part: the only way back, an invoice is never edited. */
function CreditNoteModal({ invoice, remaining, onClose, onDone }: { invoice: InvoiceDetail; remaining: number; onClose: () => void; onDone: (note: InvoiceDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay(invoice.currency);
  const issue = useIssueCreditNote();
  const [amount, setAmount] = useState<number | null>(remaining);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('money.amount_required');
    else if (amount > remaining) found.amount_minor = t('money.invoices.credit_too_high', { max: formatMoney(remaining, invoice.currency) });
    if (reason.trim().length < 3) found.reason = t('money.reason_required');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || amount === null) return;
    issue.mutate(
      { id: invoice.id, reason: reason.trim(), amount_minor: amount },
      {
        onSuccess: (note) => {
          toast.success(t('money.invoices.credit_done', { number: note.number }));
          onDone(note);
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, ['reason', 'amount_minor']);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('money.invoices.credit_title', { number: invoice.number })}
      description={t('money.invoices.credit_text')}
      size="md"
      dismissable={!issue.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={issue.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-credit-note" variant="primary" loading={issue.isPending}>
            {t('money.invoices.credit_submit')}
          </Button>
        </>
      }
    >
      <form id="money-credit-note" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('common.amount')} error={errors.amount_minor} hint={t('money.invoices.credit_hint', { max: formatMoney(remaining, invoice.currency) })} required>
          <MoneyInput
            value={amount}
            currency={invoice.currency}
            onChange={(minor) => {
              setAmount(minor);
              setErrors((before) => ({ ...before, amount_minor: '' }));
            }}
            onValidityChange={setAmountInvalid}
          />
        </Field>
        <Field label={t('common.reason')} error={errors.reason} hint={t('money.invoices.credit_reason_hint')} required>
          <Textarea
            value={reason}
            rows={3}
            maxLength={500}
            data-autofocus
            onValueChange={(value) => {
              setReason(value);
              setErrors((before) => ({ ...before, reason: '' }));
            }}
          />
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

interface DraftLine {
  key: number;
  label: string;
  quantity: string;
  unit: number | null;
  /** Percent as typed: "20", "10". Empty: the rate the server gives the regime. */
  rate: string;
}

type LinesMode = 'booking' | 'custom';

function quantityOf(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0 || value > 10_000) return null;
  return Math.round(value * 100) / 100;
}

function rateOf(text: string): number | null | undefined {
  if (text.trim() === '') return undefined;
  const value = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return Math.round(value * 100);
}

/** What the server will bill for a line: quantity to two decimals times the unit price, rounded away from zero. */
function lineTotal(line: DraftLine): number | null {
  const quantity = quantityOf(line.quantity);
  if (quantity === null || line.unit === null) return null;
  const raw = (Math.round(quantity * 100) * line.unit) / 100;
  return Math.sign(raw) * Math.round(Math.abs(raw));
}

/** What the file may still be invoiced for: what it owes, less its issued invoices net of their credit notes. */
function invoiceRoom(account: BookingAccount): { owed: number; invoiced: number; left: number } {
  const owed = account.booking.status === 'cancelled' ? account.booking.cancellation_fee_minor : account.booking.total_minor;
  const invoiced = account.invoices.filter((invoice) => invoice.status === 'issued').reduce((sum, invoice) => sum + (invoice.kind === 'invoice' ? invoice.total_ttc_minor : -invoice.total_ttc_minor), 0);
  return { owed, invoiced, left: Math.max(owed - invoiced, 0) };
}

/** Issues the invoice of a file. Once issued it shows what was issued, the server's warnings in words, and where to print it. */
function IssueModal({ bookingId, onClose, onSee }: { bookingId: string | null; onClose: () => void; onSee: (invoice: InvoiceDetail) => void }) {
  const { t } = useI18n();
  const issue = useIssueInvoice();
  // One key for the life of this form: a second click, or a retry after a lost answer, never issues a second invoice.
  const idempotencyKey = useMemo(() => newIdempotencyKey(), []);
  const [picked, setPicked] = useState<BookingHit | null>(null);
  const fileId = picked?.id ?? bookingId ?? undefined;
  const account = useBookingAccount(fileId);
  const currency = account.data?.booking.currency ?? picked?.currency ?? 'MAD';
  const say = useSay(currency);
  const [mode, setMode] = useState<LinesMode>('booking');
  const [regime, setRegime] = useState<VatRegime | ''>('');
  const [lines, setLines] = useState<DraftLine[]>([{ key: 1, label: '', quantity: '1', unit: null, rate: '' }]);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [issued, setIssued] = useState<(InvoiceDetail & { warnings: InvoiceWarning[] }) | null>(null);

  const custom = mode === 'custom';
  const room = account.data ? invoiceRoom(account.data) : null;
  const customTotal = lines.reduce((sum, line) => sum + (lineTotal(line) ?? 0), 0);
  const setLine = (key: number, patch: Partial<DraftLine>) => {
    setLines((before) => before.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    setErrors((before) => (before.lines ? { ...before, lines: '' } : before));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (fileId === undefined) found.booking_id = t('money.refunds.booking_required');
    const sent: InvoiceLineInput[] = [];
    if (custom) {
      for (const line of lines) {
        const quantity = quantityOf(line.quantity);
        const rate = regime === 'standard' ? rateOf(line.rate) : undefined;
        if (line.label.trim() === '' || quantity === null || line.unit === null || line.unit === 0 || rate === null) {
          found.lines = t('money.invoices.lines_invalid');
          break;
        }
        sent.push({ label: line.label.trim(), quantity, unit_price_minor: line.unit, ...(rate !== undefined ? { vat_rate_bp: rate } : {}) });
      }
      if (!found.lines && customTotal <= 0) found.lines = t('error.nothing_to_invoice');
      else if (!found.lines && room && customTotal > room.left) found.lines = t('money.invoices.over_room', { max: formatMoney(room.left, currency) });
    }
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || fileId === undefined) return;
    const input: InvoiceInput = { booking_id: fileId, notes: optional(notes), ...(custom ? { lines: sent, ...(regime !== '' ? { vat_regime: regime } : {}) } : {}) };
    issue.mutate(
      { input, idempotencyKey },
      {
        onSuccess: setIssued,
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, ['booking_id', 'notes', 'vat_regime']);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  if (issued) {
    return (
      <Modal
        open
        onClose={onClose}
        title={t('money.invoices.issued_title', { number: issued.number })}
        size="md"
        footer={
          <>
            <Button onClick={() => onSee(issued)}>{t('money.invoices.see_detail')}</Button>
            <Button variant="primary" icon="print" to={`/print/invoices/${issued.id}`}>
              {t('money.invoices.open')}
            </Button>
          </>
        }
      >
        <div className="bv-stack">
          <Alert tone="ok" title={t('money.invoices.issued_text', { amount: formatMoney(issued.total_ttc_minor, issued.currency), customer: issued.snapshot.customer?.name ?? '—' })}>
            {issued.snapshot.vat.mention ?? ''}
          </Alert>
          {issued.warnings.map((warning) => (
            <Alert key={warning.code} tone="warn">
              {t(`money.invoices.warning.${warning.code}`)}
            </Alert>
          ))}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t('money.invoices.issue')}
      description={t('money.invoices.issue_text')}
      size="lg"
      dismissable={!issue.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={issue.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-invoice-issue" variant="primary" icon="invoice" loading={issue.isPending}>
            {t('money.invoices.issue_submit')}
          </Button>
        </>
      }
    >
      <form id="money-invoice-issue" className="bv-stack" onSubmit={submit} noValidate>
        {bookingId === null ? (
          <Field label={t('money.booking')} error={errors.booking_id} required>
            <BookingSelect
              value={picked}
              invalid={Boolean(errors.booking_id)}
              onChange={(booking) => {
                setPicked(booking);
                setErrors({});
                setFailure('');
              }}
            />
          </Field>
        ) : null}
        {fileId !== undefined ? (
          <QueryState query={account} loading={<Skeleton lines={3} />}>
            {(loaded) => {
              const figures = invoiceRoom(loaded);
              return (
                <DescriptionList
                  layout="inline"
                  columns={1}
                  items={[
                    { label: t('money.booking'), value: <span dir="ltr">{loaded.booking.ref}</span> },
                    { label: t(loaded.booking.status === 'cancelled' ? 'money.invoices.fee_kept' : 'money.invoices.booking_total'), value: <Money minor={figures.owed} currency={currency} /> },
                    { label: t('money.invoices.already_invoiced'), value: <Money minor={figures.invoiced} currency={currency} />, hidden: figures.invoiced === 0 },
                    { label: t('money.invoices.room'), value: <Money minor={figures.left} currency={currency} strong /> },
                  ]}
                />
              );
            }}
          </QueryState>
        ) : null}

        <Field label={t('money.invoices.lines')} hint={t(custom ? 'money.invoices.mode_custom_hint' : 'money.invoices.mode_booking_hint')} group>
          <Segmented<LinesMode>
            value={mode}
            onChange={(next) => {
              setMode(next);
              setErrors({});
            }}
            options={[
              { value: 'booking', label: t('money.invoices.mode_booking') },
              { value: 'custom', label: t('money.invoices.mode_custom') },
            ]}
          />
        </Field>

        {custom ? (
          <>
            <Field label={t('money.invoices.regime')} hint={t('money.invoices.regime_hint')} error={errors.vat_regime}>
              <Select<VatRegime> value={regime} placeholder={t('money.invoices.regime_of_booking')} onChange={setRegime} options={VAT_REGIMES.map((value) => ({ value, label: t(enumKey('vat_regime', value)) }))} />
            </Field>
            <div className="bv-stack" role="group" aria-label={t('money.invoices.lines')}>
              {lines.map((line, index) => (
                <div key={line.key} className="money-invoice-line">
                  <FormGrid columns={4}>
                    <Field label={t('money.invoices.line_label')} span={regime === 'standard' ? 'full' : 2} required>
                      <Input value={line.label} maxLength={300} onValueChange={(label) => setLine(line.key, { label })} />
                    </Field>
                    <Field label={t('money.invoices.line_quantity')} required>
                      <Input value={line.quantity} inputMode="decimal" dir="ltr" onValueChange={(quantity) => setLine(line.key, { quantity })} />
                    </Field>
                    <Field label={t('money.invoices.line_unit')} hint={index === 0 ? t('money.invoices.line_unit_hint') : undefined} required>
                      <MoneyInput value={line.unit} currency={currency} allowNegative onChange={(unit) => setLine(line.key, { unit })} />
                    </Field>
                    {regime === 'standard' ? (
                      <Field label={t('money.invoices.line_rate')} hint={index === 0 ? t('money.invoices.line_rate_hint') : undefined}>
                        <Input value={line.rate} inputMode="decimal" dir="ltr" trailing="%" onValueChange={(rate) => setLine(line.key, { rate })} />
                      </Field>
                    ) : null}
                  </FormGrid>
                  <IconButton
                    icon="delete"
                    label={t('money.invoices.line_remove', { number: index + 1 })}
                    disabled={lines.length === 1}
                    onClick={() => setLines((before) => before.filter((other) => other.key !== line.key))}
                  />
                </div>
              ))}
              <div className="bv-row bv-row--between">
                <Button
                  size="sm"
                  icon="add"
                  disabled={lines.length >= 200}
                  onClick={() => setLines((before) => [...before, { key: Math.max(...before.map((line) => line.key)) + 1, label: '', quantity: '1', unit: null, rate: '' }])}
                >
                  {t('money.invoices.line_add')}
                </Button>
                <span>
                  {t('money.invoices.lines_total')} <Money minor={customTotal} currency={currency} strong />
                </span>
              </div>
              {errors.lines ? <Alert tone="danger">{errors.lines}</Alert> : null}
            </div>
          </>
        ) : null}

        <Field label={t('money.invoices.notes')} hint={t('money.invoices.notes_hint')} error={errors.notes}>
          <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
