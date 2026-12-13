// /deposits — what was taken to the bank: deposit slips of cash and of cheques, and the agency's bank accounts.
import { useState, type FormEvent } from 'react';
import { formatMoney } from '@voyage/shared';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  DateInput,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Menu,
  Modal,
  Money,
  MoneyInput,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  Skeleton,
  StatusPill,
  TabPanel,
  Table,
  Tabs,
  Textarea,
  enumKey,
  todayIso,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import {
  type BankAccount,
  type DepositFilters,
  type DepositItem,
  type DepositKind,
  type DepositListItem,
  bankAccountName,
  useBankAccounts,
  useCreateDeposit,
  useDeposit,
  useDeposits,
  useSaveBankAccount,
} from '../data/bank';
import { useSessions } from '../data/cash';
import { INSTRUMENT_TONE, fieldProblems, optional, useSay } from '../lib';
import '../money.css';

type Tab = 'slips' | 'accounts';
const PAGE_SIZE = 25;

export function DepositsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('slips');
  const [cashOpen, setCashOpen] = useState(false);
  const supervises = can('cash.supervise');
  usePageTitle(t('money.deposits.title'));

  return (
    <>
      <PageHeader
        title={t('money.deposits.title')}
        subtitle={t('money.deposits.subtitle')}
        actions={
          supervises ? (
            <>
              <Button icon="cheque" to="/cheques">
                {t('money.deposits.cheques_link')}
              </Button>
              <Button variant="primary" icon="cash" onClick={() => setCashOpen(true)}>
                {t('money.deposits.cash_new')}
              </Button>
            </>
          ) : undefined
        }
      >
        <Tabs<Tab>
          aria-label={t('money.deposits.title')}
          idBase="money-deposits"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'slips', label: t('money.deposits.tab_slips') },
            { id: 'accounts', label: t('money.deposits.tab_accounts') },
          ]}
        />
      </PageHeader>
      <TabPanel idBase="money-deposits" id="slips" value={tab}>
        <Slips />
      </TabPanel>
      <TabPanel idBase="money-deposits" id="accounts" value={tab}>
        <BankAccounts />
      </TabPanel>
      {cashOpen ? <CashDepositModal onClose={() => setCashOpen(false)} /> : null}
    </>
  );
}

function Slips() {
  const { t } = useI18n();
  const accounts = useBankAccounts({ includeInactive: true });
  const [filters, setFilters] = useState<DepositFilters>({ q: '', kind: '', bank_account_id: '', from: '', to: '', limit: PAGE_SIZE, offset: 0 });
  const [openId, setOpenId] = useState<string | null>(null);
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const deposits = useDeposits(filters, !badPeriod);
  const change = (patch: Partial<DepositFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));

  const columns: Column<DepositListItem>[] = [
    { key: 'deposited_on', header: t('money.deposits.deposited_on'), render: (deposit) => <DateText value={deposit.deposited_on} /> },
    {
      key: 'kind',
      header: t('money.deposits.kind'),
      primary: true,
      render: (deposit) => (deposit.kind === 'cash' ? t('money.deposits.kind_cash') : t('money.deposits.kind_cheques_count', { count: deposit.item_count })),
    },
    { key: 'bank_account', header: t('money.bank_account'), render: (deposit) => `${deposit.bank_name} — ${deposit.bank_account_label}` },
    { key: 'reference', header: t('money.deposits.slip_reference'), hideOnNarrow: true, render: (deposit) => (deposit.reference ? <span dir="ltr">{deposit.reference}</span> : '—') },
    { key: 'user_name', header: t('money.by'), hideOnNarrow: true, render: (deposit) => deposit.user_name ?? '—' },
    { key: 'total_minor', header: t('common.amount'), numeric: true, render: (deposit) => <Money minor={deposit.total_minor} currency={deposit.currency} strong /> },
  ];

  return (
    <div className="bv-stack">
      <Card>
        <div className="money-filters">
          <div className="money-filters__wide">
            <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('money.deposits.search')} aria-label={t('money.deposits.search')} />
          </div>
          <Field label={t('money.deposits.kind')}>
            <Select<DepositKind>
              value={filters.kind}
              placeholder={t('common.all')}
              onChange={(kind) => change({ kind })}
              options={[
                { value: 'cash', label: t('money.deposits.kind_cash') },
                { value: 'cheques', label: t('money.deposits.kind_cheques') },
              ]}
            />
          </Field>
          <Field label={t('money.bank_account')}>
            <Select
              value={filters.bank_account_id}
              placeholder={t('money.all_accounts')}
              onChange={(bank_account_id) => change({ bank_account_id })}
              options={(accounts.data?.items ?? []).map((account) => ({ value: account.id, label: bankAccountName(account) }))}
            />
          </Field>
          <Field label={t('money.period_from')} error={badPeriod ? t('money.period_invalid') : undefined}>
            <DateInput value={filters.from} onChange={(from) => change({ from })} />
          </Field>
          <Field label={t('money.period_to')}>
            <DateInput value={filters.to} onChange={(to) => change({ to })} />
          </Field>
        </div>
      </Card>
      <QueryState
        query={deposits}
        isEmpty={(list) => list.items.length === 0}
        empty={<EmptyState icon="bank" title={t('money.deposits.empty_title')} description={t('money.deposits.empty_text')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table
              caption={t('money.deposits.tab_slips')}
              columns={columns}
              rows={list.items}
              rowKey={(deposit) => deposit.id}
              loading={deposits.isFetching}
              selectedKey={openId}
              onRowClick={(deposit) => setOpenId(deposit.id)}
            />
          </Card>
        )}
      </QueryState>
      <SlipDrawer id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function SlipDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const slip = useDeposit(id);
  const itemColumns: Column<DepositItem>[] = [
    {
      key: 'instrument_no',
      header: t('money.paper.number'),
      primary: true,
      render: (item) => (
        <>
          <span dir="ltr">{item.instrument_no ?? item.receipt_no}</span>
          <span className="money-sub">
            {t(enumKey('payment_method', item.method))} · {item.instrument_bank ?? '—'}
          </span>
        </>
      ),
    },
    { key: 'instrument_holder', header: t('money.paper.holder'), render: (item) => item.instrument_holder ?? item.payer_name },
    { key: 'instrument_due_on', header: t('money.paper.due_on'), hideOnNarrow: true, render: (item) => <DateText value={item.instrument_due_on} /> },
    {
      key: 'instrument_status',
      header: t('common.status'),
      render: (item) => (item.instrument_status ? <StatusPill tone={INSTRUMENT_TONE[item.instrument_status]}>{t(enumKey('instrument_status', item.instrument_status))}</StatusPill> : '—'),
    },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (item) => <Money minor={item.amount_minor} currency={item.currency} /> },
  ];
  return (
    <Drawer open={id !== null} onClose={onClose} title={t('money.deposits.slip_title')} size="lg">
      {id !== null ? (
        <QueryState query={slip} loading={<Skeleton lines={8} />}>
          {(loaded) => (
            <div className="bv-stack bv-stack--lg">
              <DescriptionList
                columns={2}
                items={[
                  { label: t('money.deposits.kind'), value: loaded.kind === 'cash' ? t('money.deposits.kind_cash') : t('money.deposits.kind_cheques') },
                  { label: t('money.deposits.deposited_on'), value: <DateText value={loaded.deposited_on} format="long" /> },
                  { label: t('money.bank_account'), value: bankAccountName(loaded.bank_account) },
                  { label: t('money.accounts.rib'), value: loaded.bank_account.rib ? <span dir="ltr">{loaded.bank_account.rib}</span> : null },
                  { label: t('money.deposits.slip_reference'), value: loaded.reference ? <span dir="ltr">{loaded.reference}</span> : null },
                  { label: t('money.by'), value: loaded.user_name },
                  { label: t('money.cash_desk'), value: loaded.cash_session?.cash_desk_name, hidden: !loaded.cash_session },
                  { label: t('common.notes'), value: loaded.notes, wide: true, hidden: !loaded.notes },
                ]}
              />
              {loaded.kind === 'cheques' ? <Table dense caption={t('money.deposits.slip_items')} columns={itemColumns} rows={loaded.items} rowKey={(item) => item.id} /> : null}
              <DescriptionList layout="inline" columns={1} items={[{ label: t('money.deposits.slip_total'), value: <Money minor={loaded.total_minor} currency={loaded.currency} strong /> }]} />
            </div>
          )}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

const CASH_FIELDS = ['bank_account_id', 'amount_minor', 'cash_session_id', 'deposited_on', 'reference', 'notes'] as const;

/** Cash leaves an open drawer for a bank account: the session's journal takes the movement. */
function CashDepositModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  // A supervisor sees every open session: cash is usually taken from a cashier's drawer, not their own.
  const sessions = useSessions({ q: '', status: 'open', cash_desk_id: '', from: '', to: '', limit: 100, offset: 0 });
  const open = sessions.data?.items ?? [];
  const [sessionId, setSessionId] = useState('');
  const chosenId = sessionId !== '' ? sessionId : (open.find((session) => session.opened_by === user.id)?.id ?? (open.length === 1 ? (open[0]?.id ?? '') : ''));
  const session = open.find((candidate) => candidate.id === chosenId);
  const currency = session?.currency ?? 'MAD';
  const say = useSay(currency);
  const accounts = useBankAccounts({ currency });
  const deposit = useCreateDeposit();
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [depositedOn, setDepositedOn] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!session) found.cash_session_id = t('money.deposits.session_required');
    if (accountId === '') found.bank_account_id = t('money.deposits.account_required');
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('money.amount_required');
    else if (session && amount > session.expected_now_minor) found.amount_minor = t('money.cash.float_too_much', { drawer: formatMoney(session.expected_now_minor, currency) });
    if (depositedOn === '') found.deposited_on = t('common.field.required');
    else if (depositedOn > todayIso()) found.deposited_on = t('money.deposits.not_in_future');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || amount === null || !session) return;
    deposit.mutate(
      { kind: 'cash', bank_account_id: accountId, amount_minor: amount, cash_session_id: session.id, deposited_on: depositedOn, reference: optional(reference), notes: optional(notes) },
      {
        onSuccess: (slip) => {
          toast.success(t('money.deposits.cash_done', { amount: formatMoney(slip.total_minor, slip.currency), account: slip.bank_account_label }));
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, CASH_FIELDS);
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
      title={t('money.deposits.cash_title')}
      description={t('money.deposits.cash_text')}
      size="md"
      dismissable={!deposit.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={deposit.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-cash-deposit" variant="primary" icon="bank" loading={deposit.isPending}>
            {t('money.deposits.cash_submit')}
          </Button>
        </>
      }
    >
      <QueryState query={sessions} loading={<Skeleton lines={5} />}>
        {(list) =>
          list.items.length === 0 ? (
            <Alert tone="warn" title={t('money.deposits.no_session_title')}>
              {t('money.deposits.no_session_text')}
            </Alert>
          ) : (
            <form id="money-cash-deposit" className="bv-stack" onSubmit={submit} noValidate>
              <FormGrid columns={2}>
                <Field
                  label={t('money.deposits.from_session')}
                  error={errors.cash_session_id}
                  hint={session ? t('money.cash.float_text', { expected: formatMoney(session.expected_now_minor, currency) }) : undefined}
                  required
                  span="full"
                >
                  <Select
                    value={chosenId}
                    placeholder={t('common.select')}
                    onChange={(value) => {
                      setSessionId(value);
                      setAccountId('');
                      setErrors({});
                    }}
                    options={list.items.map((item) => ({ value: item.id, label: `${item.cash_desk_name} — ${item.opened_by_name ?? '—'}` }))}
                  />
                </Field>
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
                <Field label={t('common.amount')} error={errors.amount_minor} required>
                  <MoneyInput
                    value={amount}
                    currency={currency}
                    onChange={(minor) => {
                      setAmount(minor);
                      setErrors((before) => ({ ...before, amount_minor: '' }));
                    }}
                    onValidityChange={setAmountInvalid}
                  />
                </Field>
                <Field label={t('money.deposits.deposited_on')} error={errors.deposited_on} required>
                  <DateInput value={depositedOn} max={todayIso()} onChange={setDepositedOn} />
                </Field>
                <Field label={t('money.deposits.slip_reference')} error={errors.reference} span="full">
                  <Input value={reference} dir="ltr" maxLength={120} onValueChange={setReference} />
                </Field>
                <Field label={t('common.notes')} error={errors.notes} span="full">
                  <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
                </Field>
              </FormGrid>
              {failure ? <Alert tone="danger">{failure}</Alert> : null}
            </form>
          )
        }
      </QueryState>
    </Modal>
  );
}

function BankAccounts() {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const mayWrite = can('finance.write');
  const [withInactive, setWithInactive] = useState(false);
  const accounts = useBankAccounts({ includeInactive: withInactive });
  const save = useSaveBankAccount();
  const [editing, setEditing] = useState<BankAccount | 'new' | null>(null);

  const setActive = (account: BankAccount, isActive: boolean) =>
    save.mutate(
      { id: account.id, input: { is_active: isActive } },
      {
        onSuccess: () => toast.success(t(isActive ? 'money.accounts.activated' : 'money.accounts.deactivated', { name: account.label })),
        onError: (error) => toast.error(say(error)),
      },
    );

  const columns: Column<BankAccount>[] = [
    { key: 'label', header: t('money.accounts.label'), primary: true },
    { key: 'bank_name', header: t('money.accounts.bank') },
    { key: 'rib', header: t('money.accounts.rib'), render: (account) => (account.rib ? <span dir="ltr">{account.rib}</span> : '—') },
    { key: 'currency', header: t('common.currency'), hideOnNarrow: true },
    {
      key: 'is_active',
      header: t('common.status'),
      render: (account) => <StatusPill tone={account.is_active ? 'ok' : 'neutral'}>{t(account.is_active ? 'money.accounts.active' : 'money.accounts.inactive')}</StatusPill>,
    },
    ...(mayWrite
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end' as const,
            hideLabelOnNarrow: true,
            render: (account: BankAccount) => (
              <Menu
                label={t('money.desks.actions_for', { name: account.label })}
                items={[
                  { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setEditing(account) },
                  { id: 'off', label: t('money.desks.deactivate'), icon: 'block', tone: 'danger', onSelect: () => setActive(account, false), hidden: !account.is_active },
                  { id: 'on', label: t('money.desks.activate'), icon: 'check', onSelect: () => setActive(account, true), hidden: account.is_active },
                ]}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="bv-row bv-row--between">
        <Checkbox checked={withInactive} onChange={setWithInactive} label={t('money.accounts.with_inactive')} />
        {mayWrite ? (
          <Button icon="add" onClick={() => setEditing('new')}>
            {t('money.accounts.add')}
          </Button>
        ) : null}
      </div>
      <QueryState
        query={accounts}
        isEmpty={(list) => list.items.length === 0}
        empty={<EmptyState icon="bank" title={t('money.accounts.empty_title')} description={t(mayWrite ? 'money.accounts.empty_text' : 'money.accounts.empty_text_read')} />}
      >
        {(list) => (
          <Card padding="none">
            <Table caption={t('money.deposits.tab_accounts')} columns={columns} rows={list.items} rowKey={(account) => account.id} loading={accounts.isFetching} />
          </Card>
        )}
      </QueryState>
      {editing !== null ? <AccountForm key={editing === 'new' ? 'new' : editing.id} account={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

const ACCOUNT_FIELDS = ['bank_name', 'label', 'rib', 'currency'] as const;
const RIB = /^[A-Z0-9]{10,34}$/;

function AccountForm({ account, onClose }: { account: BankAccount | null; onClose: () => void }) {
  const { t } = useI18n();
  const { agency } = useAuth();
  const toast = useToast();
  const save = useSaveBankAccount();
  const [bankName, setBankName] = useState(account?.bank_name ?? '');
  const [label, setLabel] = useState(account?.label ?? '');
  const [rib, setRib] = useState(account?.rib ?? '');
  const [currency, setCurrency] = useState(account?.currency ?? agency.default_currency);
  const say = useSay(currency);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const cleanRib = rib.replace(/[\s.-]/g, '').toUpperCase();
    if (bankName.trim() === '') found.bank_name = t('common.field.required');
    if (label.trim() === '') found.label = t('common.field.required');
    if (cleanRib !== '' && !RIB.test(cleanRib)) found.rib = t('money.accounts.rib_invalid');
    const code = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) found.currency = t('money.accounts.currency_invalid');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0) return;
    save.mutate(
      {
        id: account?.id,
        // The currency of an account that already moved money cannot change: it is only sent when it was edited.
        input: { bank_name: bankName.trim(), label: label.trim(), rib: cleanRib === '' ? null : cleanRib, ...(account && code === account.currency ? {} : { currency: code }) },
      },
      {
        onSuccess: (saved) => {
          toast.success(t(account ? 'money.accounts.saved' : 'money.accounts.added', { name: saved.label }));
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, ACCOUNT_FIELDS);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  const field = (name: string) => () => setErrors((before) => ({ ...before, [name]: '' }));

  return (
    <Modal
      open
      onClose={onClose}
      title={t(account ? 'money.accounts.edit_title' : 'money.accounts.add')}
      size="md"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-account-form" variant="primary" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="money-account-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('money.accounts.bank')} error={errors.bank_name} required>
            <Input value={bankName} maxLength={120} data-autofocus onValueChange={setBankName} onInput={field('bank_name')} />
          </Field>
          <Field label={t('money.accounts.label')} error={errors.label} hint={t('money.accounts.label_hint')} required>
            <Input value={label} maxLength={120} onValueChange={setLabel} onInput={field('label')} />
          </Field>
          <Field label={t('money.accounts.rib')} error={errors.rib} hint={t('money.accounts.rib_hint')} span="full">
            <Input value={rib} dir="ltr" maxLength={60} onValueChange={setRib} onInput={field('rib')} />
          </Field>
          <Field label={t('common.currency')} error={errors.currency} hint={t('money.accounts.currency_hint')} required>
            <Input value={currency} dir="ltr" maxLength={3} onValueChange={setCurrency} onInput={field('currency')} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
