// /expenses — the agency's running expenses: list with totals, add, edit while the server allows, void with a reason.
import { useState, type FormEvent } from 'react';
import { EXPENSE_CATEGORIES, OUT_METHODS, formatMoney, type ExpenseCategory, type OutMethod } from '@voyage/shared';
import {
  Alert,
  Button,
  Card,
  DateInput,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  Field,
  FormGrid,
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
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useTripTitle } from '../../../core/tripTitle';
import { bankAccountName, useBankAccounts } from '../data/bank';
import { useCurrentSession } from '../data/cash';
import { type Expense, type ExpenseFilters, type ExpensePatch, type ExpenseState, useCreateExpense, useExpenses, useUpdateExpense, useVoidExpense } from '../data/expenses';
import { fieldProblems, monthStart, optional, useSay } from '../lib';
import { ReasonDialog } from '../parts/ReasonDialog';
import '../money.css';

const PAGE_SIZE = 25;
const STATES: readonly ExpenseState[] = ['live', 'voided', 'all'];

export function ExpensesPage() {
  const { t } = useI18n();
  const { can, branches } = useAuth();
  const mayWrite = can('finance.write');
  const [filters, setFilters] = useState<ExpenseFilters>({ q: '', category: '', method: '', state: 'live', branch_id: '', from: monthStart(), to: todayIso(), limit: PAGE_SIZE, offset: 0 });
  const [open, setOpen] = useState<Expense | null>(null);
  /** 'new', or the expense being edited. */
  const [form, setForm] = useState<Expense | 'new' | null>(null);
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const expenses = useExpenses(filters, !badPeriod);
  const change = (patch: Partial<ExpenseFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  usePageTitle(t('money.expenses.title'));

  const columns: Column<Expense>[] = [
    { key: 'paid_on', header: t('money.expenses.paid_on'), render: (expense) => <DateText value={expense.paid_on} /> },
    {
      key: 'label',
      header: t('money.expenses.label'),
      primary: true,
      render: (expense) => (
        <>
          {expense.label}
          <span className="money-sub">{t(enumKey('expense_category', expense.category))}</span>
        </>
      ),
    },
    { key: 'method', header: t('money.method'), render: (expense) => t(enumKey('out_method', expense.method)) },
    { key: 'branch_name', header: t('common.branch'), hideOnNarrow: true, render: (expense) => expense.branch_name ?? '—' },
    { key: 'user_name', header: t('money.by'), hideOnNarrow: true, render: (expense) => expense.user_name ?? '—' },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (expense) => <Money minor={expense.amount_minor} currency={expense.currency} tone={expense.is_voided ? 'muted' : 'default'} /> },
    {
      key: 'state',
      header: t('common.status'),
      render: (expense) => <StatusPill tone={expense.is_voided ? 'danger' : 'ok'}>{t(expense.is_voided ? 'money.expenses.state_voided' : 'money.expenses.state_live')}</StatusPill>,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('money.expenses.title')}
        subtitle={t('money.expenses.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setForm('new')}>
              {t('money.expenses.add')}
            </Button>
          ) : undefined
        }
      />
      <div className="bv-stack">
        <Card>
          <div className="money-filters">
            <div className="money-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('money.expenses.search')} aria-label={t('money.expenses.search')} />
            </div>
            <Field label={t('money.period_from')} error={badPeriod ? t('money.period_invalid') : undefined}>
              <DateInput value={filters.from} onChange={(from) => change({ from })} />
            </Field>
            <Field label={t('money.period_to')}>
              <DateInput value={filters.to} onChange={(to) => change({ to })} />
            </Field>
            <Field label={t('money.expenses.category')}>
              <Select<ExpenseCategory>
                value={filters.category}
                placeholder={t('money.expenses.all_categories')}
                onChange={(category) => change({ category })}
                options={EXPENSE_CATEGORIES.map((value) => ({ value, label: t(enumKey('expense_category', value)) }))}
              />
            </Field>
            <Field label={t('money.method')}>
              <Select<OutMethod> value={filters.method} placeholder={t('money.all_methods')} onChange={(method) => change({ method })} options={OUT_METHODS.map((value) => ({ value, label: t(enumKey('out_method', value)) }))} />
            </Field>
            {branches.length > 1 ? (
              <Field label={t('common.branch')}>
                <Select value={filters.branch_id} placeholder={t('money.all_branches')} onChange={(branch_id) => change({ branch_id })} options={branches.map((branch) => ({ value: branch.id, label: branch.name }))} />
              </Field>
            ) : null}
            <Field label={t('common.status')} group>
              <Segmented<ExpenseState> size="sm" value={filters.state} onChange={(state) => change({ state })} options={STATES.map((value) => ({ value, label: t(`money.expenses.filter_${value}`) }))} />
            </Field>
          </div>
        </Card>

        <QueryState
          query={expenses}
          isEmpty={(list) => list.items.length === 0}
          empty={
            <EmptyState
              icon="wallet"
              title={t('money.expenses.empty_title')}
              description={t('money.expenses.empty_text')}
              action={
                mayWrite ? (
                  <Button icon="add" onClick={() => setForm('new')}>
                    {t('money.expenses.add')}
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
                    key={total.currency}
                    label={t('money.expenses.total')}
                    value={<Money minor={total.amount_minor} currency={total.currency} strong />}
                    hint={t('money.expenses.total_hint', { count: total.count })}
                    icon="wallet"
                    tone="supplier"
                  />
                ))}
              </div>
              <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
                <Table
                  caption={t('money.expenses.title')}
                  columns={columns}
                  rows={list.items}
                  rowKey={(expense) => expense.id}
                  loading={expenses.isFetching}
                  selectedKey={open?.id ?? null}
                  onRowClick={setOpen}
                />
              </Card>
            </>
          )}
        </QueryState>
      </div>

      <ExpenseDrawer
        expense={open}
        onClose={() => setOpen(null)}
        onEdit={(expense) => {
          setOpen(null);
          setForm(expense);
        }}
      />
      {form !== null ? <ExpenseForm key={form === 'new' ? 'new' : form.id} expense={form === 'new' ? null : form} onClose={() => setForm(null)} /> : null}
    </>
  );
}

function ExpenseDrawer({ expense, onClose, onEdit }: { expense: Expense | null; onClose: () => void; onEdit: (expense: Expense) => void }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay(expense?.currency);
  const voidExpense = useVoidExpense();
  const [voiding, setVoiding] = useState(false);
  const [failure, setFailure] = useState('');
  const mayWrite = can('finance.write');

  return (
    <Drawer open={expense !== null} onClose={onClose} title={t('money.expenses.detail')} size="md">
      {expense ? (
        <div className="bv-stack bv-stack--lg">
          {expense.is_voided ? (
            <Alert tone="danger" title={t('money.expenses.voided_title')}>
              {t('money.receipts.voided_text', { name: expense.voided_by_name ?? '—' })} <DateText value={expense.voided_at} format="datetime" />
              {expense.void_reason ? ` — ${expense.void_reason}` : ''}
            </Alert>
          ) : null}
          <DescriptionList
            columns={2}
            items={[
              { label: t('money.expenses.label'), value: expense.label, wide: true },
              { label: t('money.expenses.category'), value: t(enumKey('expense_category', expense.category)) },
              { label: t('common.amount'), value: <Money minor={expense.amount_minor} currency={expense.currency} strong /> },
              { label: t('money.expenses.paid_on'), value: <DateText value={expense.paid_on} format="long" /> },
              { label: t('money.method'), value: t(enumKey('out_method', expense.method)) },
              { label: t('money.cash_desk'), value: expense.cash_desk_name, hidden: !expense.cash_desk_name },
              { label: t('money.bank_account'), value: expense.bank_account_label, hidden: !expense.bank_account_label },
              { label: t('common.branch'), value: expense.branch_name, hidden: !expense.branch_name },
              { label: t('money.expenses.supplier'), value: expense.supplier_name, hidden: !expense.supplier_name },
              { label: t('money.expenses.departure'), value: tripTitle(expense) || expense.departure_code, hidden: !expense.departure_code && !expense.departure_title },
              { label: t('money.expenses.entered_by'), value: expense.user_name },
              { label: t('common.notes'), value: expense.notes, wide: true, hidden: !expense.notes },
            ]}
          />
          {mayWrite && !expense.is_voided ? (
            <div className="bv-row bv-row--end">
              <Button variant="danger" icon="block" onClick={() => setVoiding(true)}>
                {t('money.expenses.void')}
              </Button>
              <Button icon="edit" onClick={() => onEdit(expense)}>
                {t('common.edit')}
              </Button>
            </div>
          ) : null}
          {voiding ? (
            <ReasonDialog
              open
              title={t('money.expenses.void_title', { label: expense.label })}
              message={t(expense.method === 'cash' ? 'money.expenses.void_text_cash' : 'money.expenses.void_text')}
              confirmLabel={t('money.expenses.void')}
              confirmIcon="block"
              busy={voidExpense.isPending}
              failure={failure}
              onCancel={() => {
                setVoiding(false);
                setFailure('');
              }}
              onConfirm={(reason) =>
                voidExpense.mutate(
                  { id: expense.id, reason },
                  {
                    onSuccess: () => {
                      toast.success(t('money.expenses.void_done'));
                      setVoiding(false);
                      setFailure('');
                      onClose();
                    },
                    onError: (error) => setFailure(say(error)),
                  },
                )
              }
            />
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}

const EXPENSE_FIELDS = ['category', 'label', 'amount_minor', 'method', 'paid_on', 'bank_account_id', 'branch_id', 'notes'] as const;

/** A new expense, or the corrections the server still takes on one: its method, currency and session never change. */
function ExpenseForm({ expense, onClose }: { expense: Expense | null; onClose: () => void }) {
  const { t } = useI18n();
  const { can, agency, branches, user } = useAuth();
  const toast = useToast();
  const create = useCreateExpense();
  const update = useUpdateExpense();
  const saving = create.isPending || update.isPending;
  const [category, setCategory] = useState<ExpenseCategory | ''>(expense?.category ?? '');
  const [label, setLabel] = useState(expense?.label ?? '');
  const [amount, setAmount] = useState<number | null>(expense?.amount_minor ?? null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [method, setMethod] = useState<OutMethod>(expense?.method ?? 'cash');
  const [paidOn, setPaidOn] = useState(expense?.paid_on ?? todayIso());
  const [accountId, setAccountId] = useState(expense?.bank_account_id ?? '');
  const [branchId, setBranchId] = useState(expense?.branch_id ?? '');
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const cash = method === 'cash';
  const mayDesk = can(['cash.operate', 'cash.supervise']);
  const current = useCurrentSession(mayDesk && cash && expense === null);
  const session = current.data?.session ?? null;
  // Cash is paid in the desk's currency; anything else in the agency's.
  const currency = expense?.currency ?? (cash && session ? session.cash_desk.currency : agency.default_currency);
  const say = useSay(currency);
  const accounts = useBankAccounts({ currency, enabled: !cash });
  // Once the session of a cash expense is closed its amount is part of a counted drawer: void and enter again.
  const amountLocked = expense !== null && expense.method === 'cash' && expense.cash_session_status !== 'open';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (category === '') found.category = t('common.field.required');
    if (label.trim() === '') found.label = t('common.field.required');
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('money.amount_required');
    else if (expense === null && cash && session && amount > session.expected_now_minor) found.amount_minor = t('money.cash.float_too_much', { drawer: formatMoney(session.expected_now_minor, currency) });
    if (paidOn === '') found.paid_on = t('common.field.required');
    else if (paidOn > todayIso()) found.paid_on = t('money.deposits.not_in_future');
    if (expense === null && cash && !session) found.method = t('money.expenses.cash_needs_session');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || amount === null || category === '') return;

    const done = {
      onSuccess: () => {
        toast.success(t(expense ? 'money.expenses.saved' : 'money.expenses.added'));
        onClose();
      },
      onError: (error: unknown) => {
        const { fields, unshown } = fieldProblems(error, EXPENSE_FIELDS);
        setErrors(fields);
        if (unshown) setFailure(say(error));
      },
    };

    if (expense === null) {
      create.mutate(
        { category, label: label.trim(), amount_minor: amount, method, paid_on: paidOn, ...(!cash && accountId !== '' ? { bank_account_id: accountId } : {}), ...(branchId !== '' ? { branch_id: branchId } : {}), notes: optional(notes) },
        done,
      );
      return;
    }
    // Only what changed is sent: the server then knows a corrected amount from an untouched one.
    const patch: ExpensePatch = {};
    if (category !== expense.category) patch.category = category;
    if (label.trim() !== expense.label) patch.label = label.trim();
    if (amount !== expense.amount_minor) patch.amount_minor = amount;
    if (paidOn !== expense.paid_on) patch.paid_on = paidOn;
    if (!cash && accountId !== '' && accountId !== (expense.bank_account_id ?? '')) patch.bank_account_id = accountId;
    if (branchId !== '' && branchId !== (expense.branch_id ?? '')) patch.branch_id = branchId;
    if (notes.trim() !== (expense.notes ?? '')) patch.notes = notes.trim();
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    update.mutate({ id: expense.id, patch }, done);
  };

  const clear = (name: string) => setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));

  return (
    <Modal
      open
      onClose={onClose}
      title={t(expense ? 'money.expenses.edit_title' : 'money.expenses.add')}
      description={expense ? t('money.expenses.edit_text') : undefined}
      size="lg"
      dismissable={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-expense-form" variant="primary" icon="save" loading={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="money-expense-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('money.expenses.label')} error={errors.label} hint={t('money.expenses.label_hint')} required span="full">
            <Input
              value={label}
              maxLength={200}
              data-autofocus
              onValueChange={(value) => {
                setLabel(value);
                clear('label');
              }}
            />
          </Field>
          <Field label={t('money.expenses.category')} error={errors.category} required>
            <Select<ExpenseCategory>
              value={category}
              placeholder={t('common.select')}
              onChange={(value) => {
                setCategory(value);
                clear('category');
              }}
              options={EXPENSE_CATEGORIES.map((value) => ({ value, label: t(enumKey('expense_category', value)) }))}
            />
          </Field>
          <Field label={t('common.amount')} error={errors.amount_minor} hint={amountLocked ? t('money.expenses.amount_locked') : undefined} required>
            <MoneyInput
              value={amount}
              currency={currency}
              disabled={amountLocked}
              onChange={(minor) => {
                setAmount(minor);
                clear('amount_minor');
              }}
              onValidityChange={setAmountInvalid}
            />
          </Field>
          <Field label={t('money.method')} error={errors.method} hint={expense ? t('money.expenses.method_locked') : undefined} group span="full">
            <Segmented<OutMethod>
              block
              value={method}
              disabled={expense !== null}
              onChange={(next) => {
                setMethod(next);
                setAccountId('');
                clear('method');
              }}
              options={OUT_METHODS.map((value) => ({ value, label: t(enumKey('out_method', value)) }))}
            />
          </Field>
          {expense === null && cash ? (
            <div className="bv-span-full">
              {!mayDesk ? (
                <Alert tone="warn">{t('money.pay.cash_no_right')}</Alert>
              ) : current.isPending ? (
                <Skeleton lines={1} />
              ) : session ? (
                <p className="money-quiet">{t('money.refunds.cash_from', { desk: session.cash_desk.name, expected: formatMoney(session.expected_now_minor, currency) })}</p>
              ) : (
                <Alert tone="warn" title={t('money.pay.cash_no_session')}>
                  {t('money.expenses.cash_needs_session')}
                </Alert>
              )}
            </div>
          ) : null}
          {!cash ? (
            <Field
              label={t('money.refunds.from_account')}
              error={errors.bank_account_id || (accounts.isError ? say(accounts.error) : '')}
              hint={t('money.expenses.account_hint')}
              span="full"
            >
              <Select
                value={accountId}
                placeholder={t('money.expenses.no_account')}
                disabled={accounts.isPending}
                options={(accounts.data?.items ?? []).map((account) => ({ value: account.id, label: bankAccountName(account) }))}
                onChange={(value) => {
                  setAccountId(value);
                  clear('bank_account_id');
                }}
              />
            </Field>
          ) : null}
          <Field label={t('money.expenses.paid_on')} error={errors.paid_on} required>
            <DateInput
              value={paidOn}
              max={todayIso()}
              onChange={(value) => {
                setPaidOn(value);
                clear('paid_on');
              }}
            />
          </Field>
          {branches.length > 1 ? (
            <Field label={t('common.branch')} error={errors.branch_id} hint={expense === null ? t('money.expenses.branch_hint', { name: branches.find((branch) => branch.id === user.branch_id)?.name ?? '—' }) : undefined}>
              <Select
                value={branchId}
                placeholder={t('money.expenses.branch_default')}
                onChange={(value) => {
                  setBranchId(value);
                  clear('branch_id');
                }}
                options={branches.filter((branch) => branch.is_active || branch.id === expense?.branch_id).map((branch) => ({ value: branch.id, label: branch.name }))}
              />
            </Field>
          ) : null}
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
