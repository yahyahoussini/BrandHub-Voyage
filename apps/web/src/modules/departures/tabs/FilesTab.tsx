// Files: the booking files on this departure, read through the bookings API (GET /bookings?departure_id=).
// Each line opens the file; a new file for this departure starts from the page's main button.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BOOKING_STATUSES, type BookingStatus } from '@voyage/shared';
import { Alert, AppLink, Card, DateText, EmptyState, Field, Money, Pagination, QueryState, SearchInput, Select, StatusPill, Table, enumKey, useDebounced, type Column, type IconName, type Tone } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { useDepartureBookings, type BookingListItem, type DepartureDetail } from '../data';

const BOOKING_TONE: Record<BookingStatus, Tone> = { quote: 'neutral', option: 'warn', confirmed: 'ok', cancelled: 'danger', completed: 'info' };
const BOOKING_ICON: Record<BookingStatus, IconName> = { quote: 'quote', option: 'pending', confirmed: 'booking-confirmed', cancelled: 'block', completed: 'check-all' };
const PAGE_SIZE = 25;

export function FilesTab({ departure }: { departure: DepartureDetail }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const mayRead = can('bookings.read');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<BookingStatus | ''>('');
  const [offset, setOffset] = useState(0);
  const search = useDebounced(q, 300);
  const bookings = useDepartureBookings(departure.id, { q: search, status, limit: PAGE_SIZE, offset }, mayRead);
  const filtered = search !== '' || status !== '';

  if (!mayRead) return <Alert tone="info">{t('departures.files.forbidden')}</Alert>;

  const columns: Column<BookingListItem>[] = [
    {
      key: 'ref',
      header: t('departures.files.ref'),
      primary: true,
      render: (booking) => (
        <AppLink to={`/bookings/${booking.id}`} onClick={(event) => event.stopPropagation()}>
          <span dir="ltr">{booking.ref}</span>
        </AppLink>
      ),
    },
    {
      key: 'customer_name',
      header: t('departures.files.customer'),
      render: (booking) => (
        <span className="departures-two-lines">
          <span>{booking.customer_name ?? '—'}</span>
          {booking.customer_phone ? (
            <span className="bv-muted" dir="ltr">
              {booking.customer_phone}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (booking) => (
        <StatusPill tone={BOOKING_TONE[booking.status]} icon={BOOKING_ICON[booking.status]}>
          {t(enumKey('booking_status', booking.status))}
        </StatusPill>
      ),
    },
    { key: 'pax_count', header: t('departures.col.travellers'), numeric: true },
    { key: 'total_minor', header: t('common.total'), numeric: true, render: (booking) => <Money minor={booking.total_minor} currency={booking.currency} /> },
    { key: 'paid_minor', header: t('common.paid'), numeric: true, hideOnNarrow: true, render: (booking) => <Money minor={booking.paid_minor} currency={booking.currency} tone="ok" /> },
    { key: 'balance_minor', header: t('common.balance'), numeric: true, render: (booking) => <Money minor={booking.balance_minor} currency={booking.currency} tone={booking.balance_minor > 0 ? 'danger' : 'muted'} /> },
    { key: 'sales_user_name', header: t('departures.files.seller'), hideOnNarrow: true, render: (booking) => booking.sales_user_name ?? <span className="bv-muted">—</span> },
    { key: 'created_at', header: t('common.created_at'), hideOnNarrow: true, render: (booking) => <DateText value={booking.created_at} /> },
  ];

  return (
    <div className="bv-stack">
      {departure.status !== 'open' && can('bookings.write') ? <Alert tone="info">{t('departures.files.not_open')}</Alert> : null}
      <div className="departures-files-filters" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput
            value={q}
            onChange={(text) => {
              setQ(text);
              setOffset(0);
            }}
            placeholder={t('departures.files.search')}
          />
        </Field>
        <Field label={t('common.status')} hideLabel>
          <Select<BookingStatus>
            value={status}
            onChange={(value) => {
              setStatus(value);
              setOffset(0);
            }}
            placeholder={t('departures.filter.all_statuses')}
            options={BOOKING_STATUSES.map((value) => ({ value, label: t(enumKey('booking_status', value)) }))}
            aria-label={t('common.status')}
          />
        </Field>
      </div>

      <QueryState
        query={bookings}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <Card>
            <EmptyState icon="booking" title={t('departures.files.empty')} description={departure.status === 'open' ? t('departures.files.empty_hint') : undefined} />
          </Card>
        }
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}>
            <Table
              caption={t('departures.files.caption', { code: departure.code })}
              columns={columns}
              rows={list.items}
              rowKey={(booking) => booking.id}
              loading={bookings.isFetching}
              onRowClick={(booking) => navigate(`/bookings/${booking.id}`)}
              empty={<EmptyState compact icon="search" title={t('departures.no_match')} description={t('departures.no_match_hint')} />}
            />
          </Card>
        )}
      </QueryState>
    </div>
  );
}
