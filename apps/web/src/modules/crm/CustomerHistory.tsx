// What the agency has done with a person: bookings (as customer or traveller), payments made, leads.
// The server leaves bookings and payments out (null) for a user who may not read them.
import { Alert, AppLink, Card, DateText, EmptyState, Money, QueryState, StatusPill, Table, enumKey, type Column } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { useTripTitle } from '../../core/tripTitle';
import { usePersonHistory, type HistoryBooking, type HistoryLead, type HistoryPayment, type PersonDetail } from './data';
import { Ltr } from './parts';
import { BOOKING_STATUS_TONE, LEAD_STATUS_TONE } from './tones';

export function CustomerHistory({ person }: { person: PersonDetail }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const history = usePersonHistory(person.id, true);

  const bookingColumns: Column<HistoryBooking>[] = [
    {
      key: 'ref',
      header: t('crm.history.booking'),
      primary: true,
      render: (booking) => (
        <AppLink to={`/bookings/${booking.id}`}>
          <Ltr>{booking.ref}</Ltr>
        </AppLink>
      ),
    },
    {
      key: 'trip',
      header: t('crm.history.trip'),
      render: (booking) => (
        <span className="crm-cell-stack">
          <span>{tripTitle(booking) || t(enumKey('booking_kind', booking.kind))}</span>
          {booking.departure_code ? (
            <span className="bv-muted">
              <Ltr>{booking.departure_code}</Ltr>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'dates',
      header: t('crm.history.travel_dates'),
      hideOnNarrow: true,
      render: (booking) => {
        const start = booking.departs_on ?? booking.travel_start;
        const end = booking.returns_on ?? booking.travel_end;
        if (!start) return '—';
        return (
          <span>
            <DateText value={start} format="short" />
            {end ? (
              <>
                {' – '}
                <DateText value={end} format="short" />
              </>
            ) : null}
          </span>
        );
      },
    },
    {
      key: 'role',
      header: t('crm.history.role'),
      hideOnNarrow: true,
      render: (booking) => [booking.is_customer ? t('crm.history.role_customer') : null, booking.is_traveller ? t('crm.history.role_traveller') : null].filter(Boolean).join(' · '),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (booking) => <StatusPill tone={BOOKING_STATUS_TONE[booking.status]}>{t(enumKey('booking_status', booking.status))}</StatusPill>,
    },
    { key: 'total', header: t('crm.history.total'), numeric: true, render: (booking) => <Money minor={booking.total_minor} currency={booking.currency} /> },
  ];

  const paymentColumns: Column<HistoryPayment>[] = [
    { key: 'received_at', header: t('common.date'), primary: true, render: (payment) => <DateText value={payment.received_at} format="short" /> },
    { key: 'receipt_no', header: t('crm.history.receipt'), render: (payment) => <Ltr>{payment.receipt_no}</Ltr> },
    { key: 'method', header: t('crm.history.method'), hideOnNarrow: true, render: (payment) => t(enumKey('payment_method', payment.method)) },
    {
      key: 'status',
      header: t('common.status'),
      render: (payment) => (
        <span className="crm-inline">
          <StatusPill tone={payment.status === 'valid' ? 'ok' : 'danger'} icon={payment.status === 'valid' ? 'check' : 'close'}>
            {t(`crm.history.payment_${payment.status}`)}
          </StatusPill>
          {payment.instrument_status ? <span className="bv-muted">{t(enumKey('instrument_status', payment.instrument_status))}</span> : null}
        </span>
      ),
    },
    { key: 'amount', header: t('crm.history.amount'), numeric: true, render: (payment) => <Money minor={payment.amount_minor} currency={payment.currency} /> },
  ];

  const leadColumns: Column<HistoryLead>[] = [
    {
      key: 'lead',
      header: t('crm.history.lead'),
      primary: true,
      render: (lead) => <AppLink to={`/leads/${lead.id}`}>{lead.interest_detail?.trim() || (lead.interest_kind ? t(`crm.interest.${lead.interest_kind}`) : lead.full_name)}</AppLink>,
    },
    { key: 'source', header: t('crm.field.source'), hideOnNarrow: true, render: (lead) => t(enumKey('lead_source', lead.source)) },
    { key: 'status', header: t('common.status'), render: (lead) => <StatusPill tone={LEAD_STATUS_TONE[lead.status]}>{t(enumKey('lead_status', lead.status))}</StatusPill> },
    { key: 'created_at', header: t('common.created_at'), hideOnNarrow: true, render: (lead) => <DateText value={lead.created_at} format="short" /> },
  ];

  return (
    <QueryState query={history}>
      {(data) => (
        <div className="bv-stack">
          {data.bookings === null && data.payments === null ? <Alert tone="info">{t('crm.history.restricted')}</Alert> : null}
          {data.bookings !== null ? (
            <Card padding="none" title={t('crm.history.bookings')}>
              <Table
                caption={t('crm.history.bookings')}
                columns={bookingColumns}
                rows={data.bookings}
                rowKey={(booking) => booking.id}
                empty={<EmptyState compact icon="booking" title={t('crm.history.no_bookings')} />}
              />
            </Card>
          ) : null}
          {data.payments !== null ? (
            <Card padding="none" title={t('crm.history.payments')}>
              <Table
                caption={t('crm.history.payments')}
                columns={paymentColumns}
                rows={data.payments}
                rowKey={(payment) => payment.id}
                empty={<EmptyState compact icon="payment" title={t('crm.history.no_payments')} />}
              />
            </Card>
          ) : null}
          <Card padding="none" title={t('crm.history.leads')}>
            <Table caption={t('crm.history.leads')} columns={leadColumns} rows={data.leads} rowKey={(lead) => lead.id} empty={<EmptyState compact icon="lead" title={t('crm.history.no_leads')} />} />
          </Card>
        </div>
      )}
    </QueryState>
  );
}
