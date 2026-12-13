import { formatMoney } from '@voyage/shared';
import { Alert, AppLink, Button, Card, DateText, DescriptionList, Money, StatusPill, Table, enumKey, type Column, type Tone } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { accountCustomerName, type BookingAccount, type ScheduleItem } from '../data/account';
import { SCHEDULE_TONE } from '../lib';

const BOOKING_TONE: Record<BookingAccount['booking']['status'], Tone> = { quote: 'neutral', option: 'warn', confirmed: 'ok', completed: 'ok', cancelled: 'danger' };

export interface AccountPanelProps {
  account: BookingAccount;
  /** Opens the plan editor. Left out for a user who may not change the plan. */
  onEditPlan?: () => void;
  /** Brings the plan back in line with the file's total. Left out for a user who may not change the plan. */
  onSyncPlan?: () => void;
  syncing?: boolean;
}

/** Where the file stands: total, paid, balance, and its payment plan with what is due and overdue. */
export function AccountPanel({ account, onEditPlan, onSyncPlan, syncing = false }: AccountPanelProps) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { booking } = account;
  const currency = booking.currency;
  const live = account.schedule.filter((line) => !line.is_cancelled);
  const overdue = live.filter((line) => line.status === 'overdue');
  const overdueMinor = overdue.reduce((sum, line) => sum + line.remaining_minor, 0);
  const customer = accountCustomerName(account);

  const columns: Column<ScheduleItem>[] = [
    { key: 'label', header: t('money.plan.instalment'), primary: true },
    { key: 'due_on', header: t('money.plan.due_on'), render: (line) => <DateText value={line.due_on} /> },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (line) => <Money minor={line.amount_minor} currency={currency} /> },
    { key: 'paid_minor', header: t('common.paid'), numeric: true, hideOnNarrow: true, render: (line) => <Money minor={line.paid_minor} currency={currency} /> },
    {
      key: 'remaining_minor',
      header: t('money.plan.remaining'),
      numeric: true,
      render: (line) => <Money minor={line.remaining_minor} currency={currency} tone={line.status === 'overdue' ? 'danger' : 'default'} />,
    },
    { key: 'status', header: t('common.status'), render: (line) => <StatusPill tone={SCHEDULE_TONE[line.status]}>{t(`money.schedule_status.${line.status}`)}</StatusPill> },
  ];

  return (
    <div className="bv-stack">
      <Card
        title={t('money.account.title', { ref: booking.ref })}
        subtitle={customer}
        actions={<StatusPill tone={BOOKING_TONE[booking.status]}>{t(enumKey('booking_status', booking.status))}</StatusPill>}
      >
        <div className="bv-stack">
          <DescriptionList
            columns={2}
            items={[
              { label: t('money.account.trip'), value: booking.destination_label, hidden: !booking.destination_label },
              { label: t('money.account.travel_start'), value: <DateText value={booking.travel_start} />, hidden: !booking.travel_start },
              { label: t('common.phone'), value: account.customer?.phone ? <span dir="ltr">{account.customer.phone}</span> : null, hidden: !account.customer?.phone },
              { label: t('money.account.cin'), value: account.customer?.cin ? <span dir="ltr">{account.customer.cin}</span> : null, hidden: !account.customer?.cin },
            ]}
          />
          <DescriptionList
            layout="inline"
            columns={1}
            items={[
              { label: t('money.account.total'), value: <Money minor={account.total_minor} currency={currency} /> },
              { label: t('money.account.fee'), value: <Money minor={booking.cancellation_fee_minor} currency={currency} />, hidden: booking.status !== 'cancelled' },
              { label: t('common.paid'), value: <Money minor={account.paid_minor} currency={currency} tone="ok" /> },
              {
                label: t('money.account.pending_paper'),
                value: <Money minor={account.pending_instrument_minor} currency={currency} tone="muted" />,
                hidden: account.pending_instrument_minor === 0,
              },
              { label: t('money.account.refunded'), value: <Money minor={account.refunded_minor} currency={currency} />, hidden: account.refunded_minor === 0 },
              {
                label: t(account.balance_minor < 0 ? 'money.account.owed_to_customer' : 'common.balance'),
                value: <Money minor={Math.abs(account.balance_minor)} currency={currency} strong tone={account.balance_minor > 0 ? 'danger' : 'ok'} />,
              },
            ]}
          />
          {can('bookings.read') ? (
            <AppLink to={`/bookings/${booking.id}`}>{t('money.account.open_booking')}</AppLink>
          ) : null}
        </div>
      </Card>

      {overdue.length > 0 ? (
        <Alert tone="danger" title={t('money.account.overdue_title', { count: overdue.length })}>
          {t('money.account.overdue_text', { amount: formatMoney(overdueMinor, currency) })}
        </Alert>
      ) : null}
      {!account.plan_in_sync && live.length > 0 ? (
        <Alert
          tone="warn"
          title={t('money.plan.out_of_sync_title')}
          actions={
            onSyncPlan ? (
              <Button size="sm" icon="refresh" loading={syncing} onClick={onSyncPlan}>
                {t('money.plan.sync')}
              </Button>
            ) : undefined
          }
        >
          {t('money.plan.out_of_sync_text', { plan: formatMoney(account.plan_total_minor, currency), total: formatMoney(account.total_minor, currency) })}
        </Alert>
      ) : null}

      <Card
        title={t('money.plan.title')}
        padding="none"
        actions={
          onEditPlan ? (
            <Button size="sm" icon="edit" onClick={onEditPlan}>
              {t('money.plan.edit')}
            </Button>
          ) : undefined
        }
      >
        <Table
          caption={t('money.plan.title')}
          columns={columns}
          rows={account.schedule}
          rowKey={(line) => line.id}
          empty={<p className="money-quiet money-quiet--pad">{t('money.plan.empty')}</p>}
        />
      </Card>
    </div>
  );
}
