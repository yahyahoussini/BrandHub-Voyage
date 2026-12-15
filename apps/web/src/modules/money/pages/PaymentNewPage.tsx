// /payments/new?booking_id= — take a payment on a file. Without booking_id the page first finds the file.
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatMoney, percentOf } from '@voyage/shared';
import {
  Alert,
  AppLink,
  Button,
  Card,
  DateInput,
  DateText,
  DescriptionList,
  Field,
  FormGrid,
  Input,
  Money,
  MoneyInput,
  PageHeader,
  QueryState,
  Select,
  Skeleton,
  StatusPill,
  Switch,
  Table,
  Textarea,
  enumKey,
  formatDate,
  formatPercent,
  useToast,
  type Column,
} from '@voyage/ui';
import { isApiError, newIdempotencyKey } from '../../../core/api';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { accountCustomerName, payableMinor, type BookingAccount, type ScheduleItem, useBookingAccount, useSyncPlan } from '../data/account';
import { bankAccountName, useBankAccounts } from '../data/bank';
import { useCurrentSession } from '../data/cash';
import { RECEIPT_METHODS, isBankMethod, isPaper, type AllocationInput, type CreatedPayment, type PaymentInput, type ReceiptMethod, useTakePayment } from '../data/payments';
import { SCHEDULE_TONE, fieldProblems, optional, useSay } from '../lib';
import { AccountPanel } from '../parts/AccountPanel';
import { BookingPicker } from '../parts/BookingPicker';
import { MethodPicker } from '../parts/MethodPicker';
import { PlanEditor } from '../parts/PlanEditor';
import '../money.css';

export function PaymentNewPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const bookingId = params.get('booking_id') ?? '';
  usePageTitle(t('money.pay.title'));

  return (
    <>
      <PageHeader
        title={t('money.pay.title')}
        subtitle={t('money.pay.subtitle')}
        back={can('payments.read') ? { to: '/payments', label: t('money.receipts.title') } : undefined}
      />
      {bookingId === '' ? (
        <BookingPicker hint={t('money.pay.pick_hint')} onPick={(booking) => setParams({ booking_id: booking.id })} />
      ) : (
        <PaymentDesk key={bookingId} bookingId={bookingId} onOtherFile={() => setParams({})} />
      )}
    </>
  );
}

function PaymentDesk({ bookingId, onOtherFile }: { bookingId: string; onOtherFile: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const account = useBookingAccount(bookingId);
  return (
    <QueryState
      query={account}
      loading={<Skeleton variant="block" height={320} />}
      renderError={(error, retry) => (
        <Alert
          tone="danger"
          title={t('money.pay.account_failed')}
          actions={
            <>
              <Button size="sm" icon="refresh" onClick={retry}>
                {t('common.retry')}
              </Button>
              <Button size="sm" icon="search" onClick={onOtherFile}>
                {t('money.pay.other_file')}
              </Button>
            </>
          }
        >
          {say(error)}
        </Alert>
      )}
    >
      {(loaded) => <PaymentWorkspace account={loaded} onOtherFile={onOtherFile} />}
    </QueryState>
  );
}

function PaymentWorkspace({ account, onOtherFile }: { account: BookingAccount; onOtherFile: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay(account.booking.currency);
  const sync = useSyncPlan(account.booking.id);
  const [receipt, setReceipt] = useState<CreatedPayment | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  /** Counts the receipts taken here: a new number gives a new, empty form with its own idempotency key. */
  const [round, setRound] = useState(0);
  const mayPlan = can(['payments.collect', 'bookings.write']);

  const syncPlan = () =>
    sync.mutate(undefined, {
      onSuccess: (plan) => toast.success(t(plan.changed ? 'money.plan.sync_done' : 'money.plan.sync_nothing')),
      onError: (error) => toast.error(say(error)),
    });

  return (
    <div className="money-desk">
      <div className="money-desk__account">
        <AccountPanel account={account} onEditPlan={mayPlan ? () => setPlanOpen(true) : undefined} onSyncPlan={mayPlan ? syncPlan : undefined} syncing={sync.isPending} />
      </div>
      <div className="money-desk__form">
        {receipt ? (
          <ReceiptDone
            receipt={receipt}
            onAgain={() => {
              setReceipt(null);
              setRound((before) => before + 1);
            }}
            onOtherFile={onOtherFile}
          />
        ) : (
          <PaymentForm key={round} account={account} onDone={setReceipt} onOtherFile={onOtherFile} />
        )}
      </div>
      <PlanEditor account={account} open={planOpen} onClose={() => setPlanOpen(false)} />
    </div>
  );
}

/** The server's own rule, shown before sending: money goes to the oldest open instalment first. */
function spreadOldestFirst(amountMinor: number, lines: readonly ScheduleItem[]): { byLine: Map<string, number>; rest: number } {
  const byLine = new Map<string, number>();
  let left = amountMinor;
  for (const line of lines) {
    const take = Math.min(left, line.remaining_minor);
    if (take > 0) byLine.set(line.id, take);
    left -= take;
  }
  return { byLine, rest: left };
}

const FORM_FIELDS = ['amount_minor', 'payer_name', 'bank_account_id', 'cash_session_id', 'instrument_no', 'instrument_bank', 'instrument_holder', 'instrument_due_on', 'reference', 'notes'] as const;

function PaymentForm({ account, onDone, onOtherFile }: { account: BookingAccount; onDone: (receipt: CreatedPayment) => void; onOtherFile: () => void }) {
  const { t, lang } = useI18n();
  const { can, settings } = useAuth();
  const { booking } = account;
  const currency = booking.currency;
  const say = useSay(currency);
  const take = useTakePayment();
  const navigate = useNavigate();
  // One key for this form, whatever the number of clicks: the server answers a repeat with the receipt it already made.
  const idempotencyKey = useRef(newIdempotencyKey());

  const customerName = accountCustomerName(account);
  const payable = payableMinor(account);
  const openLines = useMemo(() => account.schedule.filter((line) => !line.is_cancelled && line.remaining_minor > 0), [account.schedule]);

  const [amount, setAmount] = useState<number | null>(null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [method, setMethod] = useState<ReceiptMethod>('cash');
  const [payerName, setPayerName] = useState(customerName);
  const [instrumentNo, setInstrumentNo] = useState('');
  const [instrumentBank, setInstrumentBank] = useState('');
  const [instrumentHolder, setInstrumentHolder] = useState(customerName);
  const [instrumentDueOn, setInstrumentDueOn] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [manual, setManual] = useState(false);
  const [manualAmounts, setManualAmounts] = useState<Record<string, number | null>>({});
  const [manualInvalid, setManualInvalid] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const mayDesk = can(['cash.operate', 'cash.supervise']);
  const current = useCurrentSession(mayDesk && method === 'cash');
  const session = current.data?.session ?? null;
  const accounts = useBankAccounts({ currency, enabled: isBankMethod(method) });

  const typed = amount ?? 0;
  const stampDuty = method === 'cash' && settings.stamp_duty_cash_enabled ? percentOf(typed, settings.stamp_duty_cash_bp) : 0;
  const proposal = useMemo(() => spreadOldestFirst(typed, openLines), [typed, openLines]);
  const manualTotal = openLines.reduce((sum, line) => sum + (manualAmounts[line.id] ?? 0), 0);
  const unplaced = manual ? typed - manualTotal : proposal.rest;
  const nextLine = openLines[0];

  const clear = (name: string) => {
    setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));
    setFailure('');
  };

  const changeAmount = (minor: number | null) => {
    setAmount(minor);
    clear('amount_minor');
    clear('allocations');
  };

  const toggleManual = (on: boolean) => {
    setManual(on);
    clear('allocations');
    // Start from what the server would do, so the cashier only moves what they want moved.
    if (on) setManualAmounts(Object.fromEntries(openLines.map((line) => [line.id, proposal.byLine.get(line.id) ?? null])));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('money.pay.amount_required');
    else if (amount > payable) found.amount_minor = t('money.pay.amount_over', { max: formatMoney(payable, currency) });
    if (payerName.trim() === '') found.payer_name = t('money.pay.payer_required');
    if (isPaper(method)) {
      if (instrumentNo.trim() === '') found.instrument_no = t('common.field.required');
      if (instrumentBank.trim() === '') found.instrument_bank = t('common.field.required');
      if (instrumentHolder.trim() === '') found.instrument_holder = t('common.field.required');
      if (instrumentDueOn === '') found.instrument_due_on = t('common.field.required');
    }
    if (isBankMethod(method) && bankAccountId === '') found.bank_account_id = t('money.pay.bank_account_required');
    if (method === 'cash' && !session) found.cash_session_id = t('money.pay.cash_no_session');
    if (manual && amount !== null) {
      if (Object.values(manualInvalid).some(Boolean)) found.allocations = t('common.field.invalid_amount');
      else if (openLines.some((line) => (manualAmounts[line.id] ?? 0) > line.remaining_minor)) found.allocations = t('money.pay.alloc_over_line');
      else if (manualTotal > amount) found.allocations = t('money.pay.alloc_over_amount', { amount: formatMoney(amount, currency) });
    }
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || amount === null) return;

    const allocations: AllocationInput[] = [];
    if (manual) {
      for (const line of openLines) {
        const part = manualAmounts[line.id] ?? 0;
        if (part > 0) allocations.push({ booking_id: booking.id, schedule_id: line.id, amount_minor: part });
      }
      // What is left without an instalment goes where the server puts it: the oldest instalments still open.
      if (amount - manualTotal > 0) allocations.push({ booking_id: booking.id, amount_minor: amount - manualTotal });
    } else {
      allocations.push({ booking_id: booking.id, amount_minor: amount });
    }

    // The customer of the file is sent as the person; any other name as typed.
    const payer = account.customer && payerName.trim() === customerName ? { payer_person_id: account.customer.id } : { payer_name: payerName.trim() };
    const input: PaymentInput = {
      ...payer,
      method,
      amount_minor: amount,
      allocations,
      ...(isPaper(method) ? { instrument_no: instrumentNo.trim(), instrument_bank: instrumentBank.trim(), instrument_holder: instrumentHolder.trim(), instrument_due_on: instrumentDueOn } : {}),
      ...(isBankMethod(method) ? { bank_account_id: bankAccountId } : {}),
      reference: optional(reference),
      notes: optional(notes),
    };
    take.mutate(
      { input, idempotencyKey: idempotencyKey.current },
      {
        onSuccess: onDone,
        onError: (error) => {
          // Taken without the connection: kept on the device with a provisional number, whose receipt is printed now.
          if (isApiError(error) && error.code === 'queued_offline') {
            const item = (error.details as { item_id?: unknown } | null)?.item_id;
            if (typeof item === 'string') navigate(`/print/offline-receipts/${item}`);
            return;
          }
          const { fields, unshown } = fieldProblems(error, FORM_FIELDS);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  if (booking.status === 'quote') {
    return (
      <Alert tone="warn" title={t('money.pay.quote_title')} actions={can('bookings.read') ? <Button size="sm" to={`/bookings/${booking.id}`}>{t('money.account.open_booking')}</Button> : undefined}>
        {t('money.pay.quote_text', { ref: booking.ref })}
      </Alert>
    );
  }
  if (payable <= 0) {
    return (
      <Alert
        tone="ok"
        title={t('money.pay.nothing_due_title')}
        actions={
          <Button size="sm" icon="search" onClick={onOtherFile}>
            {t('money.pay.other_file')}
          </Button>
        }
      >
        {t(booking.status === 'cancelled' ? 'money.pay.nothing_due_cancelled' : 'money.pay.nothing_due_text', { ref: booking.ref })}
      </Alert>
    );
  }

  const allocationColumns: Column<ScheduleItem>[] = [
    {
      key: 'label',
      header: t('money.plan.instalment'),
      primary: true,
      render: (line) => (
        <>
          {line.label}
          <span className="money-sub">
            <DateText value={line.due_on} /> · <StatusPill tone={SCHEDULE_TONE[line.status]}>{t(`money.schedule_status.${line.status}`)}</StatusPill>
          </span>
        </>
      ),
    },
    { key: 'remaining_minor', header: t('money.plan.remaining'), numeric: true, render: (line) => <Money minor={line.remaining_minor} currency={currency} /> },
    {
      key: 'allocated',
      header: t('money.pay.alloc_this_payment'),
      numeric: true,
      width: '11rem',
      render: (line) =>
        manual ? (
          <MoneyInput
            size="sm"
            aria-label={t('money.pay.alloc_for', { label: line.label })}
            value={manualAmounts[line.id] ?? null}
            currency={currency}
            onChange={(minor) => {
              setManualAmounts((before) => ({ ...before, [line.id]: minor }));
              clear('allocations');
            }}
            onValidityChange={(invalid) => setManualInvalid((before) => ({ ...before, [line.id]: invalid }))}
          />
        ) : (
          <Money minor={proposal.byLine.get(line.id) ?? 0} currency={currency} strong={(proposal.byLine.get(line.id) ?? 0) > 0} />
        ),
    },
  ];

  return (
    <Card title={t('money.pay.form_title')}>
      <form className="bv-stack bv-stack--lg" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('money.pay.amount')} error={errors.amount_minor} hint={t('money.pay.amount_hint', { max: formatMoney(payable, currency) })} required>
            <MoneyInput value={amount} currency={currency} onChange={changeAmount} onValidityChange={setAmountInvalid} autoFocus />
          </Field>
          <div className="money-quick">
            <span className="money-quiet">{t('money.pay.quick')}</span>
            <Button size="sm" onClick={() => changeAmount(payable)}>
              {t('money.pay.quick_balance', { amount: formatMoney(payable, currency) })}
            </Button>
            {nextLine && nextLine.remaining_minor !== payable && nextLine.remaining_minor <= payable ? (
              <Button size="sm" onClick={() => changeAmount(nextLine.remaining_minor)}>
                {t('money.pay.quick_instalment', { label: nextLine.label, amount: formatMoney(nextLine.remaining_minor, currency) })}
              </Button>
            ) : null}
          </div>
          <Field label={t('money.pay.method')} group span="full">
            <MethodPicker
              methods={RECEIPT_METHODS}
              value={method}
              onChange={(next) => {
                setMethod(next);
                setErrors({});
                setFailure('');
              }}
            />
          </Field>
          <Field label={t('money.pay.payer')} error={errors.payer_name} hint={account.customer ? t('money.pay.payer_hint') : undefined} required span="full">
            <Input
              value={payerName}
              maxLength={200}
              onValueChange={(value) => {
                setPayerName(value);
                clear('payer_name');
              }}
            />
          </Field>
        </FormGrid>

        {method === 'cash' ? (
          <section className="money-box" aria-label={t('money.pay.cash_box')}>
            {!mayDesk ? (
              <Alert tone="warn">{t('money.pay.cash_no_right')}</Alert>
            ) : current.isPending ? (
              <Skeleton lines={2} />
            ) : current.isError ? (
              <Alert
                tone="danger"
                actions={
                  <Button size="sm" icon="refresh" onClick={() => void current.refetch()}>
                    {t('common.retry')}
                  </Button>
                }
              >
                {say(current.error)}
              </Alert>
            ) : session ? (
              <DescriptionList
                layout="inline"
                columns={1}
                items={[
                  {
                    label: t('money.pay.cash_session'),
                    value: (
                      <>
                        {session.cash_desk.name}
                        <span className="money-sub">
                          {t('money.pay.cash_opened')} <DateText value={session.opened_at} format="datetime" />
                        </span>
                      </>
                    ),
                  },
                  { label: t('money.pay.amount'), value: <Money minor={typed} currency={currency} /> },
                  {
                    label: t('money.stamp_duty_rate', { rate: formatPercent(settings.stamp_duty_cash_bp, lang) }),
                    value: <Money minor={stampDuty} currency={currency} />,
                    hidden: !settings.stamp_duty_cash_enabled,
                  },
                  { label: t('money.pay.cash_total'), value: <Money minor={typed + stampDuty} currency={currency} strong /> },
                ]}
              />
            ) : (
              <Alert
                tone="warn"
                title={t('money.pay.cash_no_session')}
                actions={
                  <Button size="sm" icon="cash-desk" to="/cash">
                    {t('money.pay.cash_open')}
                  </Button>
                }
              >
                {t('money.pay.cash_no_session_text')}
              </Alert>
            )}
            {errors.cash_session_id ? <Alert tone="danger">{t('money.pay.cash_needed')}</Alert> : null}
          </section>
        ) : null}

        {isPaper(method) ? (
          <FormGrid columns={2}>
            <Field label={t(method === 'lcn' ? 'money.pay.lcn_no' : 'money.pay.cheque_no')} error={errors.instrument_no} required>
              <Input
                value={instrumentNo}
                dir="ltr"
                maxLength={60}
                onValueChange={(value) => {
                  setInstrumentNo(value);
                  clear('instrument_no');
                }}
              />
            </Field>
            <Field label={t('money.paper.bank')} error={errors.instrument_bank} required>
              <Input
                value={instrumentBank}
                maxLength={100}
                onValueChange={(value) => {
                  setInstrumentBank(value);
                  clear('instrument_bank');
                }}
              />
            </Field>
            <Field label={t('money.paper.holder')} error={errors.instrument_holder} hint={t('money.pay.holder_hint')} required>
              <Input
                value={instrumentHolder}
                maxLength={200}
                onValueChange={(value) => {
                  setInstrumentHolder(value);
                  clear('instrument_holder');
                }}
              />
            </Field>
            <Field
              label={t('money.paper.due_on')}
              error={errors.instrument_due_on}
              hint={booking.travel_start && instrumentDueOn > booking.travel_start ? t('money.pay.due_after_trip') : t(method === 'lcn' ? 'money.pay.lcn_due_hint' : 'money.pay.cheque_due_hint')}
              required
            >
              <DateInput
                value={instrumentDueOn}
                onChange={(value) => {
                  setInstrumentDueOn(value);
                  clear('instrument_due_on');
                }}
              />
            </Field>
          </FormGrid>
        ) : null}

        {isBankMethod(method) ? (
          <FormGrid columns={2}>
            <Field
              label={t('money.pay.bank_account')}
              error={errors.bank_account_id || (accounts.isError ? say(accounts.error) : '')}
              hint={accounts.data && accounts.data.items.length === 0 ? t('money.pay.no_bank_account', { currency }) : undefined}
              required
            >
              <Select
                value={bankAccountId}
                placeholder={t('common.select')}
                disabled={accounts.isPending}
                options={(accounts.data?.items ?? []).map((item) => ({ value: item.id, label: bankAccountName(item) }))}
                onChange={(value) => {
                  setBankAccountId(value);
                  clear('bank_account_id');
                }}
              />
            </Field>
            <Field label={t(method === 'card' ? 'money.pay.card_reference' : 'money.pay.transfer_reference')} error={errors.reference}>
              <Input value={reference} dir="ltr" maxLength={120} onValueChange={setReference} />
            </Field>
          </FormGrid>
        ) : null}

        <section className="bv-stack bv-stack--sm" aria-label={t('money.pay.alloc_title')}>
          <div className="bv-row bv-row--between">
            <h3 className="money-heading">{t('money.pay.alloc_title')}</h3>
            {openLines.length > 1 ? <Switch checked={manual} onChange={toggleManual} label={t('money.pay.alloc_manual')} /> : null}
          </div>
          {openLines.length === 0 ? (
            <p className="money-quiet">{t('money.pay.alloc_none')}</p>
          ) : (
            <>
              <p className="money-quiet">{t(manual ? 'money.pay.alloc_manual_hint' : 'money.pay.alloc_auto_hint')}</p>
              <Table caption={t('money.pay.alloc_title')} columns={allocationColumns} rows={openLines} rowKey={(line) => line.id} dense />
              {unplaced > 0 ? (
                <p className="money-quiet" aria-live="polite">
                  {t(manual ? 'money.pay.alloc_unplaced_manual' : 'money.pay.alloc_unplaced_auto', { amount: formatMoney(unplaced, currency) })}
                </p>
              ) : null}
            </>
          )}
          {errors.allocations ? <Alert tone="danger">{errors.allocations}</Alert> : null}
        </section>

        <Field label={t('common.notes')} error={errors.notes}>
          <Textarea value={notes} onValueChange={setNotes} rows={2} maxLength={2000} />
        </Field>

        {failure ? <Alert tone="danger" title={t('money.pay.refused')}>{failure}</Alert> : null}

        <div className="bv-row bv-row--end">
          <Button variant="ghost" onClick={onOtherFile} disabled={take.isPending}>
            {t('money.pay.other_file')}
          </Button>
          <Button type="submit" variant="primary" icon="payment" size="lg" loading={take.isPending}>
            {typed > 0 ? t('money.pay.submit_amount', { amount: formatMoney(typed + stampDuty, currency) }) : t('money.pay.submit')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ReceiptDone({ receipt, onAgain, onOtherFile }: { receipt: CreatedPayment; onAgain: () => void; onOtherFile: () => void }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const currency = receipt.currency;
  const bookingId = receipt.allocations[0]?.booking_id;
  return (
    <Card>
      <div className="bv-stack bv-stack--lg">
        <Alert tone="ok" title={t('money.done.title', { number: receipt.receipt_no })}>
          {t('money.done.text', { payer: receipt.payer_name })}
        </Alert>

        {receipt.warnings.map((warning) => (
          <Alert key={`${warning.code}-${warning.booking_id}`} tone="warn" title={t('money.done.warning')}>
            {warning.code === 'cash_threshold'
              ? t('money.warning.cash_threshold', {
                  ref: warning.booking_ref,
                  total: formatMoney(warning.cash_total_minor, currency),
                  threshold: formatMoney(warning.threshold_minor, currency),
                })
              : null}
            {warning.code === 'due_date_past'
              ? t(receipt.method === 'lcn' ? 'money.warning.due_date_past_lcn' : 'money.warning.due_date_past_cheque', {
                  ref: warning.booking_ref,
                  due: formatDate(warning.instrument_due_on, lang),
                  start: formatDate(warning.travel_start, lang),
                })
              : null}
            {warning.code !== 'cash_threshold' && warning.code !== 'due_date_past' ? warning.message : null}
          </Alert>
        ))}

        <DescriptionList
          layout="inline"
          columns={1}
          items={[
            { label: t('money.pay.method'), value: t(enumKey('payment_method', receipt.method)) },
            { label: t('money.paper.number'), value: receipt.instrument_no ? <span dir="ltr">{receipt.instrument_no}</span> : null, hidden: !receipt.instrument_no },
            { label: t('money.paper.due_on'), value: <DateText value={receipt.instrument_due_on} />, hidden: !receipt.instrument_due_on },
            { label: t('money.pay.amount'), value: <Money minor={receipt.amount_minor} currency={currency} /> },
            { label: t('money.stamp_duty'), value: <Money minor={receipt.stamp_duty_minor} currency={currency} />, hidden: receipt.stamp_duty_minor === 0 },
            { label: t('money.total_collected'), value: <Money minor={receipt.total_collected_minor} currency={currency} strong /> },
          ]}
        />

        <div className="bv-stack bv-stack--sm">
          <h3 className="money-heading">{t('money.done.allocations')}</h3>
          <ul className="money-list">
            {receipt.allocations.map((allocation) => (
              <li key={allocation.id} className="money-list__item">
                <span>
                  <span dir="ltr">{allocation.booking_ref}</span> · {allocation.schedule_label ?? t('money.done.no_instalment')}
                </span>
                <Money minor={allocation.amount_minor} currency={currency} />
              </li>
            ))}
          </ul>
          {receipt.balances.map((balance) => (
            <p key={balance.booking_id} className="money-quiet">
              {t(balance.balance_minor > 0 ? 'money.done.balance_left' : 'money.done.balance_settled', {
                ref: balance.booking_ref,
                amount: formatMoney(balance.balance_minor, balance.currency),
              })}
            </p>
          ))}
        </div>

        <div className="bv-row bv-row--end">
          {bookingId && can('bookings.read') ? (
            <AppLink to={`/bookings/${bookingId}`} className="bv-grow">
              {t('money.account.open_booking')}
            </AppLink>
          ) : null}
          <Button variant="ghost" icon="search" onClick={onOtherFile}>
            {t('money.pay.other_file')}
          </Button>
          <Button icon="add" onClick={onAgain}>
            {t('money.done.again')}
          </Button>
          <Button variant="primary" icon="print" to={`/print/receipts/${receipt.id}`}>
            {t('money.done.print')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
