// /bookings — every sale of the agency the user may see: search by reference or customer, filters, the money still
// due on each. A second view searches the airline tickets (ticket number, PNR, passenger) and leads to their file.
// The filters live in the address, so a filtered list can be bookmarked and survives going back from a file.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BOOKING_KINDS, BOOKING_STATUSES, type BookingKind, type BookingStatus } from '@voyage/shared';
import { AppLink, AsyncSelect, Button, Card, Checkbox, DateInput, DateText, EmptyState, Field, FormGrid, Money, PageHeader, Pagination, QueryState, SearchInput, Segmented, Select, StatusPill, Table, enumKey, formatDate, useI18n, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import './bookings.css';
import { searchDepartures, useBookings, useDeparture, useSellers, useTicketSearch, type ListFilters } from './data';
import { STATUS_ICON, STATUS_TONE, TICKET_TONE } from './lib';
import { TICKET_STATUSES, type BookingListItem, type DepartureListItem, type TicketListItem, type TicketStatus } from './types';

type View = 'files' | 'tickets';
const PAGE_SIZES = [25, 50, 100] as const;

function oneOf<V extends string>(value: string | null, allowed: ReadonlyArray<V>): V | '' {
  return allowed.includes(value as V) ? (value as V) : '';
}

function isDay(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export default function BookingsPage() {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  usePageTitle(t('bookings.nav'));

  // ── what the address says ──
  const view: View = params.get('view') === 'tickets' ? 'tickets' : 'files';
  const limit = PAGE_SIZES.includes(Number(params.get('limit')) as (typeof PAGE_SIZES)[number]) ? Number(params.get('limit')) : 50;
  const offset = Math.max(0, Number(params.get('offset')) || 0);
  const filters: ListFilters = {
    q: params.get('q') ?? '',
    status: oneOf<BookingStatus>(params.get('status'), BOOKING_STATUSES),
    kind: oneOf<BookingKind>(params.get('kind'), BOOKING_KINDS),
    departure_id: params.get('departure_id') ?? '',
    sales_user_id: params.get('seller') ?? '',
    from: isDay(params.get('from')) ? (params.get('from') as string) : '',
    to: isDay(params.get('to')) ? (params.get('to') as string) : '',
    date_field: params.get('date_field') === 'travel_start' ? 'travel_start' : 'created_at',
    with_balance: params.get('with_balance') === '1',
    limit,
    offset,
  };
  const ticketStatus = oneOf<TicketStatus>(params.get('ticket_status'), TICKET_STATUSES);

  /** Changes filters in the address; any change of filter goes back to the first page. */
  const change = (patch: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (!keepPage) next.delete('offset');
    setParams(next, { replace: true });
  };

  const badRange = !!filters.from && !!filters.to && filters.to < filters.from;
  const files = useBookings(filters, view === 'files' && !badRange);
  const tickets = useTicketSearch({ q: filters.q, status: ticketStatus, limit, offset }, view === 'tickets');
  const sellers = useSellers();

  // The departure filter shows the departure's name: the one picked here, or the one the address came with.
  const mayDepartures = can('departures.read');
  const [pickedDeparture, setPickedDeparture] = useState<DepartureListItem | null>(null);
  const linkedDeparture = useDeparture(mayDepartures && filters.departure_id && pickedDeparture?.id !== filters.departure_id ? filters.departure_id : null).data;
  useEffect(() => {
    if (!filters.departure_id) setPickedDeparture(null);
  }, [filters.departure_id]);
  const departureValue: DepartureListItem | null = !filters.departure_id
    ? null
    : pickedDeparture?.id === filters.departure_id
      ? pickedDeparture
      : linkedDeparture
        ? { ...linkedDeparture, seats_left: linkedDeparture.summary?.seats_left ?? null, price_from_minor: null, tier_count: linkedDeparture.tiers.length }
        : null;

  const filtered = !!(filters.q || filters.status || filters.kind || filters.departure_id || filters.sales_user_id || filters.from || filters.to || filters.with_balance);
  const reset = () => {
    setPickedDeparture(null);
    setParams(view === 'tickets' ? new URLSearchParams({ view: 'tickets' }) : new URLSearchParams(), { replace: true });
  };

  const fileColumns: Column<BookingListItem>[] = [
    {
      key: 'ref',
      header: t('bookings.list.file'),
      primary: true,
      render: (row) => (
        <span className="bookings-cellstack">
          <AppLink to={`/bookings/${row.id}`} className="bookings-cellstack__main" onClick={(event) => event.stopPropagation()}>
            <span dir="ltr">{row.ref}</span>
          </AppLink>
          <span className="bv-muted">
            {t(enumKey('booking_kind', row.kind))} · <DateText value={row.created_at} />
          </span>
        </span>
      ),
    },
    {
      key: 'customer',
      header: t('bookings.field.customer'),
      render: (row) => (
        <span className="bookings-cellstack">
          <span className="bookings-cellstack__main">{row.customer_name ?? '—'}</span>
          <span className="bv-muted">
            {t('bookings.pax_count', { count: row.pax_count })}
            {row.customer_phone ? (
              <>
                {' · '}
                <span dir="ltr">{row.customer_phone}</span>
              </>
            ) : null}
          </span>
        </span>
      ),
    },
    {
      key: 'trip',
      header: t('bookings.list.trip'),
      hideOnNarrow: true,
      render: (row) => (
        <span className="bookings-cellstack">
          <span>
            {row.departure_code ? (
              <>
                <span dir="ltr">{row.departure_code}</span> — {tripTitle(row)}
              </>
            ) : (
              (row.destination_label ?? '—')
            )}
          </span>
          {row.travel_start && (
            <span className="bv-muted">
              {row.travel_end ? t('bookings.date_range', { from: formatDate(row.travel_start, lang, 'date'), to: formatDate(row.travel_end, lang, 'date') }) : <DateText value={row.travel_start} />}
            </span>
          )}
        </span>
      ),
    },
    { key: 'seller', header: t('bookings.field.seller'), hideOnNarrow: true, render: (row) => row.sales_user_name ?? '—' },
    {
      key: 'status',
      header: t('common.status'),
      render: (row) => (
        <StatusPill tone={STATUS_TONE[row.status]} icon={STATUS_ICON[row.status]}>
          {t(enumKey('booking_status', row.status))}
        </StatusPill>
      ),
    },
    { key: 'total', header: t('common.total'), numeric: true, render: (row) => <Money minor={row.total_minor} currency={row.currency} /> },
    {
      key: 'balance',
      header: t('bookings.file.balance_due'),
      numeric: true,
      render: (row) => (row.status === 'cancelled' || row.status === 'quote' ? <span className="bv-muted">—</span> : <Money minor={row.balance_minor} currency={row.currency} tone={row.balance_minor > 0 ? 'warn' : 'ok'} />),
    },
  ];

  const ticketColumns: Column<TicketListItem>[] = [
    {
      key: 'ticket_no',
      header: t('bookings.file.ticket.number'),
      primary: true,
      render: (row) => (
        <span className="bookings-cellstack">
          <span className="bookings-cellstack__main" dir="ltr">
            {row.ticket_no}
          </span>
          <span className="bv-muted">{[row.airline, row.pnr ? `PNR ${row.pnr}` : null].filter(Boolean).join(' · ')}</span>
        </span>
      ),
    },
    {
      key: 'passenger',
      header: t('bookings.field.traveller'),
      render: (row) => (
        <span className="bookings-cellstack">
          <span>{row.traveller_name ?? '—'}</span>
          <span className="bv-muted">{row.line_label}</span>
        </span>
      ),
    },
    {
      key: 'file',
      header: t('bookings.list.file'),
      render: (row) => (
        <span className="bookings-cellstack">
          <AppLink to={`/bookings/${row.booking_id}?tab=tickets`} className="bookings-cellstack__main" onClick={(event) => event.stopPropagation()}>
            <span dir="ltr">{row.booking_ref}</span>
          </AppLink>
          <span className="bv-muted">{row.customer_name ?? '—'}</span>
        </span>
      ),
    },
    { key: 'issued_on', header: t('bookings.file.ticket.issued_on'), hideOnNarrow: true, render: (row) => (row.issued_on ? <DateText value={row.issued_on} /> : '—') },
    { key: 'status', header: t('common.status'), render: (row) => <StatusPill tone={TICKET_TONE[row.status]}>{t(`bookings.file.ticket.status.${row.status}`)}</StatusPill> },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('bookings.nav')}
        subtitle={t('bookings.list.subtitle')}
        actions={
          can('bookings.write') ? (
            <Button variant="primary" icon="add" to="/bookings/new">
              {t('bookings.new_sale')}
            </Button>
          ) : undefined
        }
      >
        <Segmented<View>
          aria-label={t('bookings.list.view')}
          value={view}
          onChange={(next) => change({ view: next === 'tickets' ? 'tickets' : null, q: null })}
          options={[
            { value: 'files', label: t('bookings.list.view_files'), icon: 'booking' },
            { value: 'tickets', label: t('bookings.list.view_tickets'), icon: 'ticket' },
          ]}
        />
      </PageHeader>

      <Card>
        {view === 'files' ? (
          <FormGrid columns={4}>
            <Field label={t('common.search')} span={2}>
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('bookings.list.search_files')} />
            </Field>
            <Field label={t('bookings.field.kind')}>
              <Select<BookingKind> value={filters.kind} onChange={(kind) => change({ kind })} placeholder={t('common.all')} options={BOOKING_KINDS.map((kind) => ({ value: kind, label: t(enumKey('booking_kind', kind)) }))} />
            </Field>
            <Field label={t('common.status')}>
              <Select<BookingStatus> value={filters.status} onChange={(status) => change({ status })} placeholder={t('common.all')} options={BOOKING_STATUSES.map((status) => ({ value: status, label: t(enumKey('booking_status', status)) }))} />
            </Field>
            {mayDepartures && (
              <Field label={t('bookings.field.departure')} span={2}>
                <AsyncSelect<DepartureListItem>
                  value={departureValue}
                  onChange={(departure) => {
                    setPickedDeparture(departure);
                    change({ departure_id: departure?.id ?? null });
                  }}
                  load={(query, signal) => searchDepartures(query, filters.kind === 'umrah' || filters.kind === 'organised_tour' ? filters.kind : undefined, signal, false)}
                  getKey={(departure) => departure.id}
                  getLabel={(departure) => `${departure.code} — ${tripTitle(departure)}`}
                  placeholder={t('bookings.list.any_departure')}
                  clearable
                  minChars={0}
                  leadingIcon="departure"
                />
              </Field>
            )}
            <Field label={t('bookings.field.seller')}>
              <Select value={filters.sales_user_id} onChange={(seller) => change({ seller })} placeholder={t('common.all')} options={(sellers.data ?? []).map((user) => ({ value: user.id, label: user.full_name }))} />
            </Field>
            <Field label={t('bookings.list.date_field')}>
              <Select<ListFilters['date_field']>
                value={filters.date_field}
                onChange={(field) => change({ date_field: field === 'travel_start' ? 'travel_start' : null })}
                options={[
                  { value: 'created_at', label: t('bookings.list.date_created') },
                  { value: 'travel_start', label: t('bookings.list.date_travel') },
                ]}
              />
            </Field>
            <Field label={t('common.from')}>
              <DateInput value={filters.from} onChange={(from) => change({ from })} />
            </Field>
            <Field label={t('common.to')} error={badRange ? t('bookings.field.end_before_start') : undefined}>
              <DateInput value={filters.to} onChange={(to) => change({ to })} min={filters.from || undefined} />
            </Field>
            <Field label={t('bookings.list.money')} group span={2}>
              <Checkbox checked={filters.with_balance} onChange={(on) => change({ with_balance: on ? '1' : null })} label={t('bookings.list.with_balance')} />
            </Field>
          </FormGrid>
        ) : (
          <FormGrid columns={4}>
            <Field label={t('common.search')} span={3} hint={t('bookings.list.search_tickets_hint')}>
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('bookings.list.search_tickets')} />
            </Field>
            <Field label={t('common.status')}>
              <Select<TicketStatus> value={ticketStatus} onChange={(status) => change({ ticket_status: status })} placeholder={t('common.all')} options={TICKET_STATUSES.map((status) => ({ value: status, label: t(`bookings.file.ticket.status.${status}`) }))} />
            </Field>
          </FormGrid>
        )}
        {(filtered || ticketStatus) && (
          <div className="bv-row bv-row--end bookings-filters__reset">
            <Button variant="ghost" size="sm" icon="reset" onClick={reset}>
              {t('common.reset')}
            </Button>
          </div>
        )}
      </Card>

      {view === 'files' ? (
        <QueryState query={files}>
          {(data) => (
            <Card padding="none" title={t('bookings.list.count', { count: data.total })} subtitle={<PageSums rows={data.items} />}>
              <Table
                columns={fileColumns}
                rows={data.items}
                rowKey={(row) => row.id}
                onRowClick={(row) => navigate(`/bookings/${row.id}`)}
                loading={files.isFetching}
                caption={t('bookings.nav')}
                empty={
                  filtered ? (
                    <EmptyState compact icon="search" title={t('bookings.list.no_match')} description={t('bookings.list.no_match_hint')} action={<Button variant="secondary" size="sm" icon="reset" onClick={reset}>{t('common.reset')}</Button>} />
                  ) : (
                    <EmptyState
                      icon="booking"
                      title={t('bookings.list.empty')}
                      description={t('bookings.list.empty_hint')}
                      action={can('bookings.write') ? <Button variant="secondary" icon="add" to="/bookings/new">{t('bookings.new_sale')}</Button> : undefined}
                    />
                  )
                }
              />
              <Pagination total={data.total} limit={limit} offset={offset} onChange={(next) => change({ offset: next > 0 ? String(next) : null }, true)} onLimitChange={(next) => change({ limit: next === 50 ? null : String(next) })} pageSizes={PAGE_SIZES} />
            </Card>
          )}
        </QueryState>
      ) : (
        <QueryState query={tickets}>
          {(data) => (
            <Card padding="none" title={t('bookings.list.ticket_count', { count: data.total })}>
              <Table
                columns={ticketColumns}
                rows={data.items}
                rowKey={(row) => row.id}
                onRowClick={(row) => navigate(`/bookings/${row.booking_id}?tab=tickets`)}
                loading={tickets.isFetching}
                caption={t('bookings.list.view_tickets')}
                empty={<EmptyState compact icon="ticket" title={filters.q || ticketStatus ? t('bookings.list.no_ticket_match') : t('bookings.file.ticket.empty')} description={t('bookings.list.search_tickets_hint')} />}
              />
              <Pagination total={data.total} limit={limit} offset={offset} onChange={(next) => change({ offset: next > 0 ? String(next) : null }, true)} onLimitChange={(next) => change({ limit: next === 50 ? null : String(next) })} pageSizes={PAGE_SIZES} />
            </Card>
          )}
        </QueryState>
      )}
    </div>
  );
}

/** The sums of the rows on screen (the server counts the files but does not add them up), when they share a currency. */
function PageSums({ rows }: { rows: BookingListItem[] }) {
  const { t } = useI18n();
  const live = rows.filter((row) => row.status !== 'cancelled' && row.status !== 'quote');
  const currencies = new Set(live.map((row) => row.currency));
  if (live.length === 0 || currencies.size !== 1) return null;
  const currency = live[0]?.currency ?? 'MAD';
  const total = live.reduce((sum, row) => sum + row.total_minor, 0);
  const paid = live.reduce((sum, row) => sum + row.paid_minor, 0);
  const balance = live.reduce((sum, row) => sum + row.balance_minor, 0);
  return (
    <span className="bookings-sums">
      <span>{t('bookings.list.page_sums')}</span>
      <span>
        {t('bookings.list.sum_sold')} <Money minor={total} currency={currency} />
      </span>
      <span>
        {t('bookings.list.sum_paid')} <Money minor={paid} currency={currency} />
      </span>
      <span>
        {t('bookings.list.sum_balance')} <Money minor={balance} currency={currency} strong />
      </span>
    </span>
  );
}
