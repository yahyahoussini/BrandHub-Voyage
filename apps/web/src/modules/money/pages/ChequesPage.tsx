// /cheques — the portfolio of cheques and LCN by status: what is in the drawer, at the bank, cleared, bounced,
// given back. A supervisor moves a paper as the server allows and takes the ones in hand to the bank on a slip.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { INSTRUMENT_STATUSES, formatMoney, type InstrumentStatus } from '@voyage/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  DateInput,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Menu,
  Modal,
  Money,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  StatusPill,
  Table,
  Tabs,
  Textarea,
  enumKey,
  todayIso,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { bankAccountName, useBankAccounts, useCreateDeposit } from '../data/bank';
import { INSTRUMENT_MOVES, type Instrument, type InstrumentFilters, type InstrumentMove, useInstruments, useMoveInstrument } from '../data/instruments';
import { INSTRUMENT_TONE, fieldProblems, optional, useSay } from '../lib';
import { ReasonDialog } from '../parts/ReasonDialog';
import '../money.css';

const PAGE_SIZE = 50;
type StatusTab = InstrumentStatus | 'all';

export function ChequesPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const say = useSay();
  const supervises = can('cash.supervise');
  const [filters, setFilters] = useState<InstrumentFilters>({ q: '', status: 'in_hand', method: '', due_from: '', due_to: '', bank: '', limit: PAGE_SIZE, offset: 0 });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [depositOpen, setDepositOpen] = useState(false);
  /** The paper a reason is being asked for, and the move it explains. */
  const [explaining, setExplaining] = useState<{ paper: Instrument; to: 'bounced' | 'returned' } | null>(null);
  const [failure, setFailure] = useState('');
  const badPeriod = filters.due_from !== '' && filters.due_to !== '' && filters.due_from > filters.due_to;
  const papers = useInstruments(filters, !badPeriod);
  // The same filters without the status: how many papers stand in each one (the tabs' counts).
  const counts = useInstruments({ ...filters, status: '', limit: 1, offset: 0 }, !badPeriod);
  const move = useMoveInstrument();
  usePageTitle(t('money.cheques.title'));

  const change = (patch: Partial<InstrumentFilters>) => {
    setFilters((before) => ({ ...before, ...patch, offset: 0 }));
    setSelected(new Set());
  };

  const countOf = (status: InstrumentStatus) => (counts.data?.totals ?? []).filter((line) => line.instrument_status === status).reduce((sum, line) => sum + line.count, 0);
  const tabs: { id: StatusTab; label: string; badge?: ReactNode }[] = [
    ...INSTRUMENT_STATUSES.map((status) => ({
      id: status as StatusTab,
      label: t(enumKey('instrument_status', status)),
      badge: counts.data ? <Badge tone={status === 'bounced' && countOf(status) > 0 ? 'danger' : 'neutral'}>{countOf(status)}</Badge> : undefined,
    })),
    { id: 'all', label: t('common.all') },
  ];

  const rows = papers.data?.items ?? [];
  const inHand = rows.filter((paper) => paper.instrument_status === 'in_hand');
  const chosen = useMemo(() => rows.filter((paper) => selected.has(paper.id)), [rows, selected]);
  const toggle = (id: string, on: boolean) =>
    setSelected((before) => {
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const clear = async (paper: Instrument) => {
    const accepted = await confirm({
      title: t('money.cheques.clear_title', { number: paper.instrument_no ?? paper.receipt_no }),
      message: t('money.cheques.clear_text', { amount: formatMoney(paper.amount_minor, paper.currency) }),
      confirmLabel: t('money.cheques.move.cleared'),
      confirmIcon: 'check',
    });
    if (!accepted) return;
    move.mutate(
      { id: paper.id, to: 'cleared' },
      { onSuccess: () => toast.success(t('money.cheques.cleared_done', { number: paper.instrument_no ?? paper.receipt_no })), onError: (error) => toast.error(say(error)) },
    );
  };

  const start = (paper: Instrument, to: InstrumentMove) => {
    if (to === 'cleared') void clear(paper);
    else {
      setFailure('');
      setExplaining({ paper, to });
    }
  };

  const columns: Column<Instrument>[] = [
    ...(supervises && inHand.length > 0
      ? [
          {
            key: 'select',
            header: t('common.select'),
            hideLabelOnNarrow: true,
            width: '3rem',
            render: (paper: Instrument) =>
              paper.instrument_status === 'in_hand' ? (
                <Checkbox checked={selected.has(paper.id)} onChange={(on) => toggle(paper.id, on)} aria-label={t('money.cheques.select_one', { number: paper.instrument_no ?? paper.receipt_no })} />
              ) : null,
          },
        ]
      : []),
    { key: 'instrument_due_on', header: t('money.paper.due_on'), render: (paper) => <DateText value={paper.instrument_due_on} /> },
    {
      key: 'instrument_no',
      header: t('money.paper.number'),
      primary: true,
      render: (paper) => (
        <>
          <span dir="ltr">{paper.instrument_no ?? '—'}</span>
          <span className="money-sub">
            {t(enumKey('payment_method', paper.method))} · {paper.instrument_bank ?? '—'}
          </span>
        </>
      ),
    },
    {
      key: 'instrument_holder',
      header: t('money.paper.holder'),
      render: (paper) => (
        <>
          {paper.instrument_holder ?? '—'}
          {paper.payer_name !== paper.instrument_holder ? <span className="money-sub">{t('money.cheques.paid_by', { name: paper.payer_name })}</span> : null}
        </>
      ),
    },
    {
      key: 'receipt_no',
      header: t('money.receipt_no'),
      hideOnNarrow: true,
      render: (paper) => (
        <>
          <span dir="ltr">{paper.receipt_no}</span>
          {paper.bookings.length > 0 ? (
            <span className="money-sub" dir="ltr">
              {paper.bookings.map((booking) => booking.booking_ref).join(' · ')}
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (paper) => <Money minor={paper.amount_minor} currency={paper.currency} /> },
    {
      key: 'instrument_status',
      header: t('common.status'),
      render: (paper) => (
        <>
          <StatusPill tone={INSTRUMENT_TONE[paper.instrument_status]}>{t(enumKey('instrument_status', paper.instrument_status))}</StatusPill>
          {paper.deposited_on ? (
            <span className="money-sub">
              {paper.bank_account_label} · <DateText value={paper.deposited_on} />
            </span>
          ) : null}
        </>
      ),
    },
    ...(supervises
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end' as const,
            hideLabelOnNarrow: true,
            render: (paper: Instrument) => {
              const moves = INSTRUMENT_MOVES[paper.instrument_status];
              if (moves.length === 0) return null;
              return (
                <Menu
                  label={t('money.cheques.actions_for', { number: paper.instrument_no ?? paper.receipt_no })}
                  items={moves.map((to) => ({ id: to, label: t(`money.cheques.move.${to}`), tone: to === 'cleared' ? ('default' as const) : ('danger' as const), onSelect: () => start(paper, to) }))}
                />
              );
            },
          },
        ]
      : []),
  ];

  /** Where the amounts stand, so the totals under the table line up with them. */
  const amountAt = columns.findIndex((column) => column.key === 'amount_minor');

  return (
    <>
      <PageHeader
        title={t('money.cheques.title')}
        subtitle={t('money.cheques.subtitle')}
        actions={
          supervises ? (
            <Button variant="primary" icon="bank" disabled={chosen.length === 0} onClick={() => setDepositOpen(true)}>
              {chosen.length === 0 ? t('money.cheques.deposit') : t('money.cheques.deposit_count', { count: chosen.length })}
            </Button>
          ) : undefined
        }
      >
        <Tabs<StatusTab> aria-label={t('common.status')} value={filters.status === '' ? 'all' : filters.status} onChange={(status) => change({ status: status === 'all' ? '' : status })} tabs={tabs} />
      </PageHeader>
      <div className="bv-stack">
        <Card>
          <div className="money-filters">
            <div className="money-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('money.cheques.search')} aria-label={t('money.cheques.search')} />
            </div>
            <Field label={t('money.cheques.kind')}>
              <Select
                value={filters.method}
                placeholder={t('money.cheques.both')}
                onChange={(method) => change({ method })}
                options={[
                  { value: 'cheque' as const, label: t(enumKey('payment_method', 'cheque')) },
                  { value: 'lcn' as const, label: t(enumKey('payment_method', 'lcn')) },
                ]}
              />
            </Field>
            <Field label={t('money.paper.bank')}>
              <Input value={filters.bank} onValueChange={(bank) => change({ bank })} maxLength={100} />
            </Field>
            <Field label={t('money.cheques.due_from')} error={badPeriod ? t('money.period_invalid') : undefined}>
              <DateInput value={filters.due_from} onChange={(due_from) => change({ due_from })} />
            </Field>
            <Field label={t('money.cheques.due_to')}>
              <DateInput value={filters.due_to} onChange={(due_to) => change({ due_to })} />
            </Field>
          </div>
        </Card>

        {supervises && filters.status === 'in_hand' && inHand.length > 0 ? <p className="money-quiet">{t('money.cheques.deposit_hint')}</p> : null}

        <QueryState
          query={papers}
          isEmpty={(list) => list.items.length === 0}
          empty={<EmptyState icon="cheque" title={t('money.cheques.empty_title')} description={t('money.cheques.empty_text')} />}
        >
          {(list) => (
            <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
              <Table
                caption={t('money.cheques.title')}
                columns={columns}
                rows={list.items}
                rowKey={(paper) => paper.id}
                loading={papers.isFetching}
                footer={list.totals.map((line) => (
                  <tr key={`${line.instrument_status}-${line.currency}`}>
                    <td colSpan={amountAt}>{t('money.cheques.total_line', { status: t(enumKey('instrument_status', line.instrument_status)), count: line.count })}</td>
                    <td className="bv-num money-end">
                      <Money minor={line.amount_minor} currency={line.currency} strong />
                    </td>
                    <td colSpan={columns.length - amountAt - 1} />
                  </tr>
                ))}
              />
            </Card>
          )}
        </QueryState>
      </div>

      {depositOpen ? (
        <ChequeDepositModal
          papers={chosen}
          onClose={() => setDepositOpen(false)}
          onDone={() => {
            setDepositOpen(false);
            setSelected(new Set());
          }}
        />
      ) : null}

      {explaining ? (
        <ReasonDialog
          open
          title={t(`money.cheques.${explaining.to}_title`, { number: explaining.paper.instrument_no ?? explaining.paper.receipt_no })}
          message={t(`money.cheques.${explaining.to}_text`)}
          confirmLabel={t(`money.cheques.move.${explaining.to}`)}
          busy={move.isPending}
          failure={failure}
          onCancel={() => setExplaining(null)}
          onConfirm={(note) =>
            move.mutate(
              { id: explaining.paper.id, to: explaining.to, note },
              {
                onSuccess: () => {
                  toast.success(t(`money.cheques.${explaining.to}_done`, { number: explaining.paper.instrument_no ?? explaining.paper.receipt_no }));
                  setExplaining(null);
                },
                onError: (error) => setFailure(say(error)),
              },
            )
          }
        />
      ) : null}
    </>
  );
}

const DEPOSIT_FIELDS = ['bank_account_id', 'deposited_on', 'reference', 'notes'] as const;

/** The deposit slip for the chosen papers: they leave the drawer for one bank account. */
function ChequeDepositModal({ papers, onClose, onDone }: { papers: Instrument[]; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const currency = papers[0]?.currency ?? 'MAD';
  const say = useSay(currency);
  const accounts = useBankAccounts({ currency });
  const deposit = useCreateDeposit();
  const [accountId, setAccountId] = useState('');
  const [depositedOn, setDepositedOn] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const total = papers.reduce((sum, paper) => sum + paper.amount_minor, 0);
  const mixed = papers.some((paper) => paper.currency !== currency);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (accountId === '') found.bank_account_id = t('money.deposits.account_required');
    if (depositedOn === '') found.deposited_on = t('common.field.required');
    else if (depositedOn > todayIso()) found.deposited_on = t('money.deposits.not_in_future');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || mixed) return;
    deposit.mutate(
      { kind: 'cheques', bank_account_id: accountId, payment_ids: papers.map((paper) => paper.id), deposited_on: depositedOn, reference: optional(reference), notes: optional(notes) },
      {
        onSuccess: (slip) => {
          toast.success(t('money.cheques.deposit_done', { count: slip.item_count, account: slip.bank_account_label }));
          onDone();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, DEPOSIT_FIELDS);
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
      title={t('money.cheques.deposit_title')}
      description={t('money.cheques.deposit_text', { count: papers.length, total: formatMoney(total, currency) })}
      size="md"
      dismissable={!deposit.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={deposit.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-cheque-deposit" variant="primary" icon="bank" loading={deposit.isPending} disabled={mixed}>
            {t('money.cheques.deposit')}
          </Button>
        </>
      }
    >
      <form id="money-cheque-deposit" className="bv-stack" onSubmit={submit} noValidate>
        {mixed ? <Alert tone="danger">{t('money.cheques.deposit_mixed')}</Alert> : null}
        <ul className="money-list">
          {papers.map((paper) => (
            <li key={paper.id} className="money-list__item">
              <span>
                <span dir="ltr">{paper.instrument_no ?? paper.receipt_no}</span> · {paper.instrument_bank ?? '—'}
                <span className="money-sub">{paper.instrument_holder ?? paper.payer_name}</span>
              </span>
              <Money minor={paper.amount_minor} currency={paper.currency} />
            </li>
          ))}
        </ul>
        <FormGrid columns={2}>
          <Field
            label={t('money.bank_account')}
            error={errors.bank_account_id || (accounts.isError ? say(accounts.error) : '')}
            hint={accounts.data && accounts.data.items.length === 0 ? t('money.pay.no_bank_account', { currency }) : undefined}
            required
            span="full"
          >
            <Select
              value={accountId}
              placeholder={t('common.select')}
              disabled={accounts.isPending}
              options={(accounts.data?.items ?? []).map((account) => ({ value: account.id, label: bankAccountName(account) }))}
              onChange={(value) => {
                setAccountId(value);
                setErrors((before) => ({ ...before, bank_account_id: '' }));
              }}
            />
          </Field>
          <Field label={t('money.deposits.deposited_on')} error={errors.deposited_on} required>
            <DateInput value={depositedOn} max={todayIso()} onChange={setDepositedOn} />
          </Field>
          <Field label={t('money.deposits.slip_reference')} error={errors.reference}>
            <Input value={reference} dir="ltr" maxLength={120} onValueChange={setReference} />
          </Field>
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
