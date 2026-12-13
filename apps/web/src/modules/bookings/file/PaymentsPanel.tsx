// The money side of a file, read from the money module (GET /bookings/:id/account): what is due and when, what was
// received, refunds and invoices. Taking a payment happens on the money screens; this panel links there.
import { Alert, Button, Card, DateText, EmptyState, KpiTile, Money, QueryState, StatusPill, Table, enumKey, useI18n, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useBookingAccount } from '../data';
import { INSTALMENT_TONE } from '../lib';
import type { AccountInstalment, AccountReceipt, BookingAccount } from '../types';
import { useFileWriter } from './writer';

export function PaymentsPanel() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { file } = useFileWriter();
  const mayRead = can('payments.read');
  const account = useBookingAccount(file.id, mayRead);
  const mayCollect = can('payments.collect') && file.status !== 'cancelled' && file.status !== 'quote' && file.status !== 'option';
  const collect = mayCollect ? (
    <Button variant="secondary" size="sm" icon="payment" to={`/payments/new?booking_id=${file.id}`}>
      {t('bookings.file.action.collect')}
    </Button>
  ) : undefined;

  if (!mayRead) {
    return (
      <Card title={t('bookings.file.tab.payments')} actions={collect}>
        <EmptyState compact icon="lock" title={t('bookings.file.payments.forbidden')} description={t('bookings.file.payments.forbidden_hint')} />
      </Card>
    );
  }

  return (
    <QueryState query={account}>
      {(data) => <AccountView account={data} currency={file.currency} collect={collect} />}
    </QueryState>
  );
}

function AccountView({ account, currency, collect }: { account: BookingAccount; currency: string; collect: React.ReactNode }) {
  const { t } = useI18n();
  const plan = account.schedule.filter((line) => !line.is_cancelled);

  const planColumns: Column<AccountInstalment>[] = [
    { key: 'label', header: t('bookings.new.plan_label'), primary: true, render: (row) => row.label },
    { key: 'due_on', header: t('bookings.new.plan_due'), render: (row) => <DateText value={row.due_on} /> },
    { key: 'amount', header: t('common.amount'), numeric: true, render: (row) => <Money minor={row.amount_minor} currency={currency} /> },
    { key: 'paid', header: t('common.paid'), numeric: true, hideOnNarrow: true, render: (row) => <Money minor={row.paid_minor} currency={currency} /> },
    { key: 'remaining', header: t('bookings.file.payments.remaining'), numeric: true, render: (row) => <Money minor={row.remaining_minor} currency={currency} tone={row.status === 'overdue' ? 'danger' : 'default'} /> },
    { key: 'status', header: t('common.status'), render: (row) => <StatusPill tone={INSTALMENT_TONE[row.status]}>{t(`bookings.file.payments.status.${row.status}`)}</StatusPill> },
  ];

  const receiptColumns: Column<AccountReceipt>[] = [
    {
      key: 'receipt_no',
      header: t('bookings.file.payments.receipt'),
      primary: true,
      render: (row) => (
        <span dir="ltr" className={row.status === 'void' ? 'bookings-struck' : undefined}>
          {row.receipt_no}
        </span>
      ),
    },
    { key: 'received_at', header: t('common.date'), render: (row) => <DateText value={row.received_at} /> },
    { key: 'method', header: t('bookings.file.payments.method'), render: (row) => t(enumKey('payment_method', row.method)) },
    { key: 'payer', header: t('bookings.file.payments.payer'), hideOnNarrow: true, render: (row) => row.payer_name ?? '—' },
    { key: 'amount', header: t('common.amount'), numeric: true, render: (row) => <Money minor={row.amount_minor} currency={row.currency} /> },
    {
      key: 'state',
      header: t('common.status'),
      render: (row) =>
        row.status === 'void' ? (
          <StatusPill tone="danger" icon="close">
            {t('bookings.file.payments.receipt_void')}
          </StatusPill>
        ) : row.counts_as_paid ? (
          <StatusPill tone="ok" icon="check">
            {t('bookings.file.payments.receipt_counted')}
          </StatusPill>
        ) : (
          <StatusPill tone="warn" icon="pending">
            {row.instrument_status ? t(enumKey('instrument_status', row.instrument_status)) : t('bookings.file.payments.receipt_pending')}
          </StatusPill>
        ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) => (
        <Button variant="ghost" size="sm" icon="print" to={`/print/receipts/${row.id}`}>
          {t('common.print')}
        </Button>
      ),
    },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <div className="bookings-kpis">
        <KpiTile label={t('common.total')} value={<Money minor={account.total_minor} currency={currency} />} />
        <KpiTile label={t('common.paid')} value={<Money minor={account.paid_minor} currency={currency} />} />
        <KpiTile label={t('common.balance')} value={<Money minor={account.balance_minor} currency={currency} tone={account.balance_minor > 0 ? 'warn' : 'ok'} />} />
        {account.pending_instrument_minor > 0 && <KpiTile label={t('bookings.file.payments.pending')} value={<Money minor={account.pending_instrument_minor} currency={currency} />} />}
        {account.refunded_minor > 0 && <KpiTile label={t('bookings.file.payments.refunded')} value={<Money minor={account.refunded_minor} currency={currency} />} />}
      </div>

      {!account.plan_in_sync && plan.length > 0 && (
        <Alert tone="warn">{t('bookings.file.payments.plan_out_of_sync')}</Alert>
      )}

      <Card title={t('bookings.file.payments.plan')} padding="none">
        <Table columns={planColumns} rows={plan} rowKey={(row) => row.id} caption={t('bookings.file.payments.plan')} empty={<EmptyState compact icon="calendar" title={t('bookings.file.payments.plan_empty')} description={t('bookings.file.payments.plan_empty_hint')} />} />
      </Card>

      <Card title={t('bookings.file.payments.receipts')} padding="none" actions={collect}>
        <Table columns={receiptColumns} rows={account.receipts} rowKey={(row) => row.id} caption={t('bookings.file.payments.receipts')} empty={<EmptyState compact icon="receipt" title={t('bookings.file.payments.receipts_empty')} />} />
      </Card>

      {account.refunds.length > 0 && (
        <Card title={t('bookings.file.payments.refunds')}>
          <ul className="bookings-preview__rows">
            {account.refunds.map((refund) => (
              <li key={refund.id} className="bookings-preview__row">
                <span className="bookings-preview__what">
                  <span className="bookings-preview__name" dir="ltr">
                    {refund.refund_no}
                  </span>
                  <span className="bv-muted">
                    <DateText value={refund.requested_at} /> · {refund.reason}
                  </span>
                </span>
                <span className="bv-row">
                  <StatusPill tone={refund.status === 'paid' ? 'ok' : refund.status === 'rejected' ? 'danger' : 'warn'}>{t(enumKey('refund_status', refund.status))}</StatusPill>
                  <Money minor={refund.amount_minor} currency={refund.currency} />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {account.invoices.length > 0 && (
        <Card title={t('bookings.file.payments.invoices')}>
          <ul className="bookings-preview__rows">
            {account.invoices.map((invoice) => (
              <li key={invoice.id} className="bookings-preview__row">
                <span className="bookings-preview__what">
                  <span className="bookings-preview__name" dir="ltr">
                    {invoice.number}
                  </span>
                  <span className="bv-muted">
                    {t(`bookings.file.payments.invoice_kind.${invoice.kind}`)} · <DateText value={invoice.issued_on} />
                  </span>
                </span>
                <span className="bv-row">
                  <Money minor={invoice.total_ttc_minor} currency={invoice.currency} />
                  <Button variant="ghost" size="sm" icon="print" to={`/print/invoices/${invoice.id}`}>
                    {t('common.print')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
