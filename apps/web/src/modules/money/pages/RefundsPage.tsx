// /refunds — money given back to customers: asked by one person, approved by another (four eyes), then paid.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { OUT_METHODS, REFUND_STATUSES, formatMoney, type OutMethod, type RefundStatus } from '@voyage/shared';
import {
  Alert,
  Button,
  Card,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  Field,
  FormGrid,
  Input,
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
  Tabs,
  Textarea,
  enumKey,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { type BookingHit, useBookingAccount } from '../data/account';
import { bankAccountName, useBankAccounts } from '../data/bank';
import { useCurrentSession } from '../data/cash';
import { type Refund, type RefundDetail, type RefundFilters, useApproveRefund, usePayRefund, useRefund, useRefunds, useRejectRefund, useRequestRefund } from '../data/refunds';
import { REFUND_TONE, fieldProblems, optional, useSay } from '../lib';
import { BookingSelect } from '../parts/BookingSelect';
import { HistoryList } from '../parts/HistoryList';
import { ReasonDialog } from '../parts/ReasonDialog';
import '../money.css';

const PAGE_SIZE = 25;
type StatusTab = RefundStatus | 'all';

export function RefundsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  // Another screen (a cancelled file) may send the cashier here with the file already chosen.
  const askedFor = params.get('booking_id');
  const [filters, setFilters] = useState<RefundFilters>({ q: '', status: '', limit: PAGE_SIZE, offset: 0 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(askedFor !== null && can('payments.refund_request'));
  const refunds = useRefunds(filters);
  const change = (patch: Partial<RefundFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  usePageTitle(t('money.refunds.title'));

  const columns: Column<Refund>[] = [
    { key: 'refund_no', header: t('money.refunds.number'), primary: true, render: (refund) => <span dir="ltr">{refund.refund_no}</span> },
    { key: 'requested_at', header: t('money.refunds.requested_at'), render: (refund) => <DateText value={refund.requested_at} /> },
    { key: 'booking_ref', header: t('money.booking'), render: (refund) => <span dir="ltr">{refund.booking_ref}</span> },
    { key: 'reason', header: t('common.reason'), hideOnNarrow: true },
    { key: 'requested_by_name', header: t('money.refunds.requested_by'), hideOnNarrow: true, render: (refund) => refund.requested_by_name ?? '—' },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (refund) => <Money minor={refund.amount_minor} currency={refund.currency} /> },
    { key: 'status', header: t('common.status'), render: (refund) => <StatusPill tone={REFUND_TONE[refund.status]}>{t(enumKey('refund_status', refund.status))}</StatusPill> },
  ];

  return (
    <>
      <PageHeader
        title={t('money.refunds.title')}
        subtitle={t('money.refunds.subtitle')}
        actions={
          can('payments.refund_request') ? (
            <Button variant="primary" icon="add" onClick={() => setRequesting(true)}>
              {t('money.refunds.request')}
            </Button>
          ) : undefined
        }
      >
        <Tabs<StatusTab>
          aria-label={t('common.status')}
          value={filters.status === '' ? 'all' : filters.status}
          onChange={(status) => change({ status: status === 'all' ? '' : status })}
          tabs={[{ id: 'all', label: t('common.all') }, ...REFUND_STATUSES.map((status) => ({ id: status as StatusTab, label: t(enumKey('refund_status', status)) }))]}
        />
      </PageHeader>
      <div className="bv-stack">
        <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('money.refunds.search')} aria-label={t('money.refunds.search')} />
        <QueryState
          query={refunds}
          isEmpty={(list) => list.items.length === 0}
          empty={<EmptyState icon="undo" title={t('money.refunds.empty_title')} description={t('money.refunds.empty_text')} />}
        >
          {(list) => (
            <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
              <Table
                caption={t('money.refunds.title')}
                columns={columns}
                rows={list.items}
                rowKey={(refund) => refund.id}
                loading={refunds.isFetching}
                selectedKey={openId}
                onRowClick={(refund) => setOpenId(refund.id)}
              />
            </Card>
          )}
        </QueryState>
      </div>
      <RefundDrawer id={openId} onClose={() => setOpenId(null)} />
      {requesting ? (
        <RequestModal
          bookingId={askedFor}
          onClose={() => {
            setRequesting(false);
            if (askedFor !== null) setParams({}, { replace: true });
          }}
          onDone={(refund) => {
            setRequesting(false);
            if (askedFor !== null) setParams({}, { replace: true });
            setOpenId(refund.id);
          }}
        />
      ) : null}
    </>
  );
}

const REQUEST_FIELDS = ['booking_id', 'amount_minor', 'reason', 'method'] as const;

function RequestModal({ bookingId, onClose, onDone }: { bookingId: string | null; onClose: () => void; onDone: (refund: RefundDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const request = useRequestRefund();
  const [picked, setPicked] = useState<BookingHit | null>(null);
  const fileId = picked?.id ?? bookingId ?? undefined;
  const account = useBookingAccount(fileId);
  const currency = account.data?.booking.currency ?? picked?.currency ?? 'MAD';
  const say = useSay(currency);
  const [amount, setAmount] = useState<number | null>(null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<OutMethod | ''>('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const refundable = account.data?.refundable_minor;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (fileId === undefined) found.booking_id = t('money.refunds.booking_required');
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('money.amount_required');
    else if (refundable !== undefined && amount > refundable) found.amount_minor = t('money.refunds.too_high', { max: formatMoney(refundable, currency) });
    if (reason.trim().length < 3) found.reason = t('money.reason_required');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || amount === null || fileId === undefined) return;
    request.mutate(
      { booking_id: fileId, amount_minor: amount, reason: reason.trim(), ...(method !== '' ? { method } : {}) },
      {
        onSuccess: (refund) => {
          toast.success(t('money.refunds.requested_done', { number: refund.refund_no }));
          onDone(refund);
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, REQUEST_FIELDS);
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
      title={t('money.refunds.request_title')}
      description={t('money.refunds.request_text')}
      size="md"
      dismissable={!request.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={request.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-refund-request" variant="primary" loading={request.isPending}>
            {t('money.refunds.request_submit')}
          </Button>
        </>
      }
    >
      <form id="money-refund-request" className="bv-stack" onSubmit={submit} noValidate>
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
            {(loaded) => (
              <DescriptionList
                layout="inline"
                columns={1}
                items={[
                  { label: t('money.booking'), value: <span dir="ltr">{loaded.booking.ref}</span> },
                  { label: t('common.paid'), value: <Money minor={loaded.paid_minor} currency={currency} /> },
                  { label: t('money.account.refunded'), value: <Money minor={loaded.refunded_minor} currency={currency} />, hidden: loaded.refunded_minor === 0 },
                  { label: t('money.refunds.refundable'), value: <Money minor={loaded.refundable_minor} currency={currency} strong /> },
                ]}
              />
            )}
          </QueryState>
        ) : null}
        <FormGrid columns={2}>
          <Field label={t('money.refunds.amount')} error={errors.amount_minor} required>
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
          <Field label={t('money.refunds.wished_method')} hint={t('money.refunds.wished_method_hint')} error={errors.method}>
            <Select<OutMethod> value={method} placeholder={t('money.refunds.no_preference')} onChange={setMethod} options={OUT_METHODS.map((value) => ({ value, label: t(enumKey('out_method', value)) }))} />
          </Field>
          <Field label={t('common.reason')} error={errors.reason} required span="full">
            <Textarea
              value={reason}
              rows={3}
              maxLength={500}
              onValueChange={(value) => {
                setReason(value);
                setErrors((before) => ({ ...before, reason: '' }));
              }}
            />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

function RefundDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const refund = useRefund(id);
  return (
    <Drawer open={id !== null} onClose={onClose} title={refund.data ? t('money.refunds.detail_title', { number: refund.data.refund_no }) : t('money.refunds.detail')} size="md">
      {id !== null ? (
        <QueryState query={refund} loading={<Skeleton lines={8} />}>
          {(loaded) => <RefundSheet refund={loaded} />}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

function RefundSheet({ refund }: { refund: RefundDetail }) {
  const { t } = useI18n();
  const { can, user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const currency = refund.currency;
  const say = useSay(currency);
  const approve = useApproveRefund();
  const reject = useRejectRefund();
  const [rejecting, setRejecting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [failure, setFailure] = useState('');

  const own = refund.requested_by === user.id;
  const mayApprove = refund.status === 'requested' && can('payments.refund_approve');
  // An approver refuses a request or an approved refund; the person who asked may withdraw it before it is approved.
  const mayReject = (can('payments.refund_approve') && (refund.status === 'requested' || refund.status === 'approved')) || (own && refund.status === 'requested' && can('payments.refund_request'));
  const withdraws = !can('payments.refund_approve');
  const mayPay = refund.status === 'approved' && can('payments.collect');

  const approveIt = async () => {
    const accepted = await confirm({
      title: t('money.refunds.approve_title', { number: refund.refund_no }),
      message: t('money.refunds.approve_text', { amount: formatMoney(refund.amount_minor, currency), ref: refund.booking_ref }),
      confirmLabel: t('money.refunds.approve'),
      confirmIcon: 'check',
    });
    if (!accepted) return;
    approve.mutate(refund.id, { onSuccess: () => toast.success(t('money.refunds.approved_done', { number: refund.refund_no })), onError: (error) => toast.error(say(error)) });
  };

  return (
    <div className="bv-stack bv-stack--lg">
      <div className="bv-row bv-row--between">
        <StatusPill tone={REFUND_TONE[refund.status]}>{t(enumKey('refund_status', refund.status))}</StatusPill>
        <Money minor={refund.amount_minor} currency={currency} strong />
      </div>

      {refund.status === 'rejected' && refund.notes ? (
        <Alert tone="warn" title={t('money.refunds.rejected_title')}>
          {refund.notes}
        </Alert>
      ) : null}
      {mayApprove && own ? <Alert tone="info">{t('money.refunds.four_eyes')}</Alert> : null}

      <DescriptionList
        columns={2}
        items={[
          { label: t('money.booking'), value: <span dir="ltr">{refund.booking_ref}</span> },
          { label: t('money.refunds.booking_status'), value: t(enumKey('booking_status', refund.booking_status)) },
          { label: t('common.reason'), value: refund.reason, wide: true },
          {
            label: t('money.refunds.requested_by'),
            value: (
              <>
                {refund.requested_by_name ?? '—'} · <DateText value={refund.requested_at} format="datetime" />
              </>
            ),
          },
          {
            label: t('money.refunds.approved_by'),
            value: (
              <>
                {refund.approved_by_name ?? '—'} · <DateText value={refund.approved_at} format="datetime" />
              </>
            ),
            hidden: !refund.approved_at,
          },
          {
            label: t('money.refunds.paid_by'),
            value: (
              <>
                {refund.paid_by_name ?? '—'} · <DateText value={refund.paid_at} format="datetime" />
              </>
            ),
            hidden: !refund.paid_at,
          },
          {
            label: t(refund.status === 'paid' ? 'money.refunds.paid_method' : 'money.refunds.wished_method'),
            value: refund.method ? t(enumKey('out_method', refund.method)) : null,
            hidden: !refund.method,
          },
          { label: t('common.reference'), value: refund.reference ? <span dir="ltr">{refund.reference}</span> : null, hidden: !refund.reference },
        ]}
      />

      {refund.balance ? (
        <DescriptionList
          layout="inline"
          columns={1}
          items={[
            { label: t('money.account.total'), value: <Money minor={refund.balance.total_minor} currency={refund.balance.currency} /> },
            { label: t('common.paid'), value: <Money minor={refund.balance.paid_minor} currency={refund.balance.currency} /> },
            { label: t('money.account.pending_paper'), value: <Money minor={refund.balance.pending_instrument_minor} currency={refund.balance.currency} tone="muted" />, hidden: refund.balance.pending_instrument_minor === 0 },
            { label: t('money.account.refunded'), value: <Money minor={refund.balance.refunded_minor} currency={refund.balance.currency} /> },
          ]}
        />
      ) : null}

      <HistoryList lines={refund.history} />

      {mayApprove || mayReject || mayPay ? (
        <div className="bv-row bv-row--end">
          {mayReject ? (
            <Button variant="danger" icon="close" onClick={() => setRejecting(true)}>
              {t(withdraws ? 'money.refunds.withdraw' : 'money.refunds.reject')}
            </Button>
          ) : null}
          {mayApprove && !own ? (
            <Button variant="primary" icon="check" loading={approve.isPending} onClick={() => void approveIt()}>
              {t('money.refunds.approve')}
            </Button>
          ) : null}
          {mayPay ? (
            <Button variant="primary" icon="payment" onClick={() => setPaying(true)}>
              {t('money.refunds.pay')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {rejecting ? (
        <ReasonDialog
          open
          title={t(withdraws ? 'money.refunds.withdraw_title' : 'money.refunds.reject_title', { number: refund.refund_no })}
          message={t(withdraws ? 'money.refunds.withdraw_text' : 'money.refunds.reject_text')}
          confirmLabel={t(withdraws ? 'money.refunds.withdraw' : 'money.refunds.reject')}
          busy={reject.isPending}
          failure={failure}
          onCancel={() => {
            setRejecting(false);
            setFailure('');
          }}
          onConfirm={(reason) =>
            reject.mutate(
              { id: refund.id, reason },
              {
                onSuccess: () => {
                  toast.success(t(withdraws ? 'money.refunds.withdrawn_done' : 'money.refunds.rejected_done', { number: refund.refund_no }));
                  setRejecting(false);
                  setFailure('');
                },
                onError: (error) => setFailure(say(error)),
              },
            )
          }
        />
      ) : null}
      {paying ? <PayModal refund={refund} onClose={() => setPaying(false)} /> : null}
    </div>
  );
}

const PAY_FIELDS = ['method', 'bank_account_id', 'reference', 'cash_session_id'] as const;

function PayModal({ refund, onClose }: { refund: RefundDetail; onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const currency = refund.currency;
  const say = useSay(currency);
  const pay = usePayRefund();
  const [method, setMethod] = useState<OutMethod>(refund.method ?? 'cash');
  const [accountId, setAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const mayDesk = can(['cash.operate', 'cash.supervise']);
  const current = useCurrentSession(mayDesk && method === 'cash');
  const session = current.data?.session ?? null;
  const accounts = useBankAccounts({ currency, enabled: method !== 'cash' });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (method === 'cash') {
      if (!session) found.cash_session_id = t('money.refunds.cash_needs_session');
      else if (refund.amount_minor > session.expected_now_minor) found.cash_session_id = t('money.cash.float_too_much', { drawer: formatMoney(session.expected_now_minor, currency) });
    } else if (accountId === '') found.bank_account_id = t('money.deposits.account_required');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0) return;
    pay.mutate(
      { id: refund.id, input: { method, ...(method !== 'cash' ? { bank_account_id: accountId } : {}), reference: optional(reference) } },
      {
        onSuccess: () => {
          toast.success(t('money.refunds.paid_done', { number: refund.refund_no }));
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, PAY_FIELDS);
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
      title={t('money.refunds.pay_title', { number: refund.refund_no })}
      description={t('money.refunds.pay_text', { amount: formatMoney(refund.amount_minor, currency), ref: refund.booking_ref })}
      size="md"
      dismissable={!pay.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={pay.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="money-refund-pay" variant="primary" icon="payment" loading={pay.isPending}>
            {t('money.refunds.pay_submit', { amount: formatMoney(refund.amount_minor, currency) })}
          </Button>
        </>
      }
    >
      <form id="money-refund-pay" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('money.refunds.pay_method')} group>
          <Segmented<OutMethod>
            block
            value={method}
            onChange={(next) => {
              setMethod(next);
              setErrors({});
              setFailure('');
            }}
            options={OUT_METHODS.map((value) => ({ value, label: t(enumKey('out_method', value)) }))}
          />
        </Field>
        {method === 'cash' ? (
          !mayDesk ? (
            <Alert tone="warn">{t('money.pay.cash_no_right')}</Alert>
          ) : current.isPending ? (
            <Skeleton lines={2} />
          ) : session ? (
            <p className="money-quiet">{t('money.refunds.cash_from', { desk: session.cash_desk.name, expected: formatMoney(session.expected_now_minor, currency) })}</p>
          ) : (
            <Alert tone="warn" title={t('money.pay.cash_no_session')}>
              {t('money.refunds.cash_needs_session')}
            </Alert>
          )
        ) : (
          <FormGrid columns={2}>
            <Field
              label={t('money.refunds.from_account')}
              error={errors.bank_account_id || (accounts.isError ? say(accounts.error) : '')}
              hint={accounts.data && accounts.data.items.length === 0 ? t('money.pay.no_bank_account', { currency }) : undefined}
              required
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
            <Field label={t('common.reference')} error={errors.reference} hint={t('money.refunds.reference_hint')}>
              <Input value={reference} dir="ltr" maxLength={120} onValueChange={setReference} />
            </Field>
          </FormGrid>
        )}
        {errors.cash_session_id && session ? <Alert tone="danger">{errors.cash_session_id}</Alert> : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
