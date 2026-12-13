// /payments — the receipts: search and filters, the totals of the period, the detail of one, void with a reason.
import { useState } from 'react';
import { PAYMENT_METHODS, type PaymentMethod } from '@voyage/shared';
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
  KpiTile,
  Money,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  Select,
  Skeleton,
  StatusPill,
  Table,
  enumKey,
  todayIso,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { type PaymentDetail, type PaymentFilters, type PaymentListItem, type SummaryGroup, usePayment, usePaymentSummary, usePayments, useVoidPayment } from '../data/payments';
import { INSTRUMENT_TONE, monthStart, useSay } from '../lib';
import { HistoryList } from '../parts/HistoryList';
import { ReasonDialog } from '../parts/ReasonDialog';
import '../money.css';

const PAGE_SIZE = 25;
const GROUPS: readonly SummaryGroup[] = ['day', 'method', 'user', 'branch'];

export function ReceiptsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [filters, setFilters] = useState<PaymentFilters>({ q: '', method: '', status: '', from: monthStart(), to: todayIso(), limit: PAGE_SIZE, offset: 0 });
  const [openId, setOpenId] = useState<string | null>(null);
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const payments = usePayments(filters, !badPeriod);
  const change = (patch: Partial<PaymentFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  usePageTitle(t('money.receipts.title'));

  const columns: Column<PaymentListItem>[] = [
    { key: 'receipt_no', header: t('money.receipt_no'), primary: true, render: (payment) => <span dir="ltr">{payment.receipt_no}</span> },
    { key: 'received_at', header: t('money.received_at'), render: (payment) => <DateText value={payment.received_at} format="datetime" /> },
    {
      key: 'payer_name',
      header: t('money.payer'),
      render: (payment) => (
        <>
          {payment.payer_name}
          {payment.bookings.length > 0 ? (
            <span className="money-sub" dir="ltr">
              {payment.bookings.map((booking) => booking.booking_ref).join(' · ')}
            </span>
          ) : null}
        </>
      ),
    },
    {
      key: 'method',
      header: t('money.method'),
      render: (payment) => (
        <>
          {t(enumKey('payment_method', payment.method))}
          {payment.instrument_status ? (
            <span className="money-sub">
              <StatusPill tone={INSTRUMENT_TONE[payment.instrument_status]}>{t(enumKey('instrument_status', payment.instrument_status))}</StatusPill>
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (payment) => <Money minor={payment.amount_minor} currency={payment.currency} /> },
    { key: 'stamp_duty_minor', header: t('money.stamp_duty'), numeric: true, hideOnNarrow: true, render: (payment) => (payment.stamp_duty_minor > 0 ? <Money minor={payment.stamp_duty_minor} currency={payment.currency} /> : '—') },
    {
      key: 'status',
      header: t('common.status'),
      render: (payment) => <StatusPill tone={payment.status === 'valid' ? 'ok' : 'danger'}>{t(`money.receipt_status.${payment.status}`)}</StatusPill>,
    },
    { key: 'received_by_name', header: t('money.received_by'), hideOnNarrow: true, render: (payment) => payment.received_by_name ?? '—' },
  ];

  return (
    <>
      <PageHeader
        title={t('money.receipts.title')}
        subtitle={t('money.receipts.subtitle')}
        actions={
          can('payments.collect') ? (
            <Button variant="primary" icon="payment" to="/payments/new">
              {t('money.nav.collect')}
            </Button>
          ) : undefined
        }
      />
      <div className="bv-stack">
        <Card>
          <div className="money-filters">
            <div className="money-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('money.receipts.search')} aria-label={t('money.receipts.search')} />
            </div>
            <Field label={t('money.period_from')} error={badPeriod ? t('money.period_invalid') : undefined}>
              <DateInput value={filters.from} onChange={(from) => change({ from })} />
            </Field>
            <Field label={t('money.period_to')}>
              <DateInput value={filters.to} onChange={(to) => change({ to })} />
            </Field>
            <Field label={t('money.method')}>
              <Select<PaymentMethod>
                value={filters.method}
                placeholder={t('money.all_methods')}
                onChange={(method) => change({ method })}
                options={PAYMENT_METHODS.map((value) => ({ value, label: t(enumKey('payment_method', value)) }))}
              />
            </Field>
            <Field label={t('common.status')}>
              <Select
                value={filters.status}
                placeholder={t('money.all_statuses')}
                onChange={(status) => change({ status })}
                options={[
                  { value: 'valid' as const, label: t('money.receipt_status.valid') },
                  { value: 'void' as const, label: t('money.receipt_status.void') },
                ]}
              />
            </Field>
          </div>
        </Card>

        {!badPeriod ? <PeriodSummary from={filters.from} to={filters.to} /> : null}

        <QueryState
          query={payments}
          isEmpty={(list) => list.items.length === 0}
          empty={<EmptyState icon="receipt" title={t('money.receipts.empty_title')} description={t('money.receipts.empty_text')} />}
        >
          {(list) => (
            <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
              <Table
                caption={t('money.receipts.title')}
                columns={columns}
                rows={list.items}
                rowKey={(payment) => payment.id}
                loading={payments.isFetching}
                selectedKey={openId}
                onRowClick={(payment) => setOpenId(payment.id)}
              />
            </Card>
          )}
        </QueryState>
      </div>
      <ReceiptDrawer id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

/** What was collected over the period, as GET /payments/summary adds it up: valid receipts only, every method. */
function PeriodSummary({ from, to }: { from: string; to: string }) {
  const { t } = useI18n();
  const [group, setGroup] = useState<SummaryGroup>('method');
  const summary = usePaymentSummary(from, to, group);

  if (from === '' || to === '') return <Alert tone="info">{t('money.receipts.summary_needs_period')}</Alert>;

  return (
    <Card title={t('money.receipts.summary_title')} subtitle={t('money.receipts.summary_text')}>
      <QueryState query={summary} loading={<Skeleton lines={3} />}>
        {(data) => (
          <div className="bv-stack">
            {data.totals.length === 0 ? (
              <p className="money-quiet">{t('money.receipts.summary_empty')}</p>
            ) : (
              data.totals.map((total) => (
                <div key={total.currency} className="money-tiles">
                  <KpiTile label={t('money.receipts.summary_count')} value={total.count} icon="receipt" />
                  <KpiTile label={t('money.receipts.summary_amount')} value={<Money minor={total.amount_minor} currency={total.currency} />} icon="payment" tone="ok" />
                  <KpiTile label={t('money.receipts.summary_duty')} value={<Money minor={total.stamp_duty_minor} currency={total.currency} />} hint={t('money.receipts.summary_duty_hint')} icon="percent" />
                  <KpiTile label={t('money.total_collected')} value={<Money minor={total.collected_minor} currency={total.currency} strong />} icon="cash" tone="info" />
                </div>
              ))
            )}
            {data.totals.length > 0 ? (
              <>
                <Field label={t('money.receipts.group_by')} group>
                  <Segmented<SummaryGroup> size="sm" value={group} onChange={setGroup} options={GROUPS.map((value) => ({ value, label: t(`money.receipts.group.${value}`) }))} />
                </Field>
                <Table
                  dense
                  caption={t('money.receipts.summary_title')}
                  loading={summary.isFetching}
                  rows={data.items}
                  rowKey={(line, index) => `${line.key ?? 'none'}-${line.currency}-${index}`}
                  columns={[
                    {
                      key: 'label',
                      header: t(`money.receipts.group.${data.group}`),
                      primary: true,
                      render: (line) =>
                        data.group === 'day' ? <DateText value={line.key} /> : data.group === 'method' && line.key ? t(enumKey('payment_method', line.key as PaymentMethod)) : (line.label ?? t('money.receipts.group_none')),
                    },
                    { key: 'count', header: t('money.receipts.summary_count'), numeric: true },
                    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (line) => <Money minor={line.amount_minor} currency={line.currency} /> },
                    { key: 'stamp_duty_minor', header: t('money.stamp_duty'), numeric: true, hideOnNarrow: true, render: (line) => <Money minor={line.stamp_duty_minor} currency={line.currency} /> },
                    { key: 'collected_minor', header: t('money.total_collected'), numeric: true, render: (line) => <Money minor={line.collected_minor} currency={line.currency} strong /> },
                  ]}
                />
              </>
            ) : null}
          </div>
        )}
      </QueryState>
    </Card>
  );
}

function ReceiptDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const payment = usePayment(id ?? undefined);
  return (
    <Drawer open={id !== null} onClose={onClose} title={payment.data ? t('money.receipts.detail_title', { number: payment.data.receipt_no }) : t('money.receipts.detail')} size="md">
      {id !== null ? (
        <QueryState query={payment} loading={<Skeleton lines={8} />}>
          {(loaded) => <ReceiptDetail payment={loaded} />}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

function ReceiptDetail({ payment }: { payment: PaymentDetail }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const currency = payment.currency;
  const say = useSay(currency);
  const voidPayment = useVoidPayment();
  const [voiding, setVoiding] = useState(false);
  const [failure, setFailure] = useState('');
  const valid = payment.status === 'valid';

  return (
    <div className="bv-stack bv-stack--lg">
      {!valid ? (
        <Alert tone="danger" title={t('money.receipts.voided_title')}>
          {t('money.receipts.voided_text', { name: payment.voided_by_name ?? '—' })} <DateText value={payment.voided_at} format="datetime" />
          {payment.void_reason ? ` — ${payment.void_reason}` : ''}
        </Alert>
      ) : null}

      <DescriptionList
        columns={2}
        items={[
          { label: t('money.payer'), value: payment.payer_name },
          { label: t('money.received_at'), value: <DateText value={payment.received_at} format="datetime" /> },
          { label: t('money.method'), value: t(enumKey('payment_method', payment.method)) },
          { label: t('money.received_by'), value: payment.received_by_name },
          { label: t('common.branch'), value: payment.branch_name, hidden: !payment.branch_name },
          { label: t('money.cash_desk'), value: payment.cash_desk?.name, hidden: !payment.cash_desk },
          { label: t('money.bank_account'), value: payment.bank_account ? `${payment.bank_account.bank_name} — ${payment.bank_account.label}` : null, hidden: !payment.bank_account },
          { label: t('common.reference'), value: payment.reference ? <span dir="ltr">{payment.reference}</span> : null, hidden: !payment.reference },
          { label: t('money.paper.number'), value: payment.instrument_no ? <span dir="ltr">{payment.instrument_no}</span> : null, hidden: !payment.instrument_no },
          { label: t('money.paper.bank'), value: payment.instrument_bank, hidden: !payment.instrument_bank },
          { label: t('money.paper.holder'), value: payment.instrument_holder, hidden: !payment.instrument_holder },
          { label: t('money.paper.due_on'), value: <DateText value={payment.instrument_due_on} />, hidden: !payment.instrument_due_on },
          {
            label: t('money.receipts.paper_status'),
            value: payment.instrument_status ? <StatusPill tone={INSTRUMENT_TONE[payment.instrument_status]}>{t(enumKey('instrument_status', payment.instrument_status))}</StatusPill> : null,
            hidden: !payment.instrument_status,
          },
          { label: t('common.notes'), value: payment.notes, wide: true, hidden: !payment.notes },
        ]}
      />

      <DescriptionList
        layout="inline"
        columns={1}
        items={[
          { label: t('common.amount'), value: <Money minor={payment.amount_minor} currency={currency} /> },
          { label: t('money.stamp_duty'), value: <Money minor={payment.stamp_duty_minor} currency={currency} />, hidden: payment.stamp_duty_minor === 0 },
          { label: t('money.total_collected'), value: <Money minor={payment.total_collected_minor} currency={currency} strong /> },
        ]}
      />

      <section className="bv-stack bv-stack--sm">
        <h3 className="money-heading">{t('money.done.allocations')}</h3>
        <ul className="money-list">
          {payment.allocations.map((allocation) => (
            <li key={allocation.id} className="money-list__item">
              <span>
                <span dir="ltr">{allocation.booking_ref}</span> · {allocation.schedule_label ?? t('money.done.no_instalment')}
              </span>
              <Money minor={allocation.amount_minor} currency={currency} />
            </li>
          ))}
        </ul>
        {payment.balances.map((balance) => (
          <p key={balance.booking_id} className="money-quiet">
            {t('money.receipts.balance_now', { ref: balance.booking_ref })} <Money minor={balance.balance_minor} currency={balance.currency} tone={balance.balance_minor > 0 ? 'danger' : 'ok'} />
          </p>
        ))}
      </section>

      {payment.bank_deposits.length > 0 ? (
        <section className="bv-stack bv-stack--sm">
          <h3 className="money-heading">{t('money.receipts.deposits')}</h3>
          <ul className="money-list">
            {payment.bank_deposits.map((deposit) => (
              <li key={deposit.id} className="money-list__item">
                <span>{deposit.bank_account_label}</span>
                <DateText value={deposit.deposited_on} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <HistoryList lines={payment.history} />

      <div className="bv-row bv-row--end">
        {valid && can('payments.void') ? (
          <Button variant="danger" icon="block" onClick={() => setVoiding(true)}>
            {t('money.receipts.void')}
          </Button>
        ) : null}
        <Button variant="primary" icon="print" to={`/print/receipts/${payment.id}`}>
          {t('money.done.print')}
        </Button>
      </div>

      {voiding ? (
        <ReasonDialog
          open
          title={t('money.receipts.void_title', { number: payment.receipt_no })}
          message={t(payment.method === 'cash' ? 'money.receipts.void_text_cash' : 'money.receipts.void_text')}
          confirmLabel={t('money.receipts.void')}
          confirmIcon="block"
          busy={voidPayment.isPending}
          failure={failure}
          onCancel={() => {
            setVoiding(false);
            setFailure('');
          }}
          onConfirm={(reason) =>
            voidPayment.mutate(
              { id: payment.id, reason },
              {
                onSuccess: () => {
                  toast.success(t('money.receipts.void_done', { number: payment.receipt_no }));
                  setVoiding(false);
                  setFailure('');
                },
                onError: (error) => setFailure(say(error)),
              },
            )
          }
        />
      ) : null}
    </div>
  );
}
