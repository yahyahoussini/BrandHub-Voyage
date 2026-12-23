// /departures — every group departure with its dates, status, seats and (for those who follow the money) what was
// sold and collected. Filters live in the address so a list can be shared and the back button returns to it.
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DEPARTURE_KINDS, DEPARTURE_STATUSES, type DepartureKind, type DepartureStatus } from '@voyage/shared';
import { Button, Card, DateInput, DateText, EmptyState, Field, Money, PageHeader, Pagination, QueryState, SearchInput, Select, StatusPill, Table, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { useDepartures, type DepartureFilters, type DepartureListItem } from './data';
import { STATUS_ICON, STATUS_TONE, seatsTaken } from './lib';
import './departures.css';

const PAGE_SIZES = [25, 50, 100];
const isKind = (value: string | null): value is DepartureKind => (DEPARTURE_KINDS as readonly string[]).includes(value ?? '');
const isStatus = (value: string | null): value is DepartureStatus => (DEPARTURE_STATUSES as readonly string[]).includes(value ?? '');
const isDay = (value: string | null): value is string => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');

function readFilters(params: URLSearchParams): DepartureFilters {
  const limit = Number(params.get('limit'));
  const offset = Number(params.get('offset'));
  const kind = params.get('kind');
  const status = params.get('status');
  const from = params.get('from');
  const to = params.get('to');
  return {
    q: params.get('q') ?? '',
    kind: isKind(kind) ? kind : '',
    status: isStatus(status) ? status : '',
    from: isDay(from) ? from : '',
    to: isDay(to) ? to : '',
    branch_id: params.get('branch_id') ?? '',
    order: params.get('order') === 'asc' ? 'asc' : 'desc',
    limit: PAGE_SIZES.includes(limit) ? limit : 25,
    offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
  };
}

/** Seats as "38 / 45" with what is left said in words: a full group and the last places must be seen at a glance. */
export function SeatsCell({ row }: { row: Pick<DepartureListItem, 'capacity' | 'beds_confirmed' | 'beds_option_held' | 'seats_left'> }) {
  const { t } = useI18n();
  if (row.capacity === null) return <span className="bv-muted">{t('departures.seats.no_capacity')}</span>;
  const left = row.seats_left ?? 0;
  return (
    <span className="departures-seats">
      <span className="bv-num" dir="ltr">
        {seatsTaken(row)} / {row.capacity}
      </span>
      {left === 0 ? (
        <StatusPill tone="danger">{t('departures.seats.full')}</StatusPill>
      ) : left <= 5 ? (
        <StatusPill tone="warn">{t('departures.seats.left', { count: left })}</StatusPill>
      ) : (
        <span className="bv-muted">{t('departures.seats.left', { count: left })}</span>
      )}
    </span>
  );
}

export function DeparturesPage() {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can, branches } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const departures = useDepartures(filters);
  const mayWrite = can('departures.write');
  // What was sold and collected is the cashier's and the manager's business, not every reader's.
  const seesMoney = can(['payments.read', 'finance.read', 'departures.costs']);
  usePageTitle(t('departures.title'));

  const set = (patch: Partial<Record<keyof DepartureFilters, string | number>>) => {
    const next = new URLSearchParams(params);
    // Any change of filter starts again from the first page.
    if (!('offset' in patch)) next.delete('offset');
    for (const [key, value] of Object.entries(patch)) {
      if (value === '' || value === 0 || (key === 'order' && value === 'desc') || (key === 'limit' && value === 25)) next.delete(key);
      else next.set(key, String(value));
    }
    setParams(next, { replace: true });
  };
  const filtered = filters.q !== '' || filters.kind !== '' || filters.status !== '' || filters.from !== '' || filters.to !== '' || filters.branch_id !== '';

  const columns: Column<DepartureListItem>[] = [
    {
      key: 'title',
      header: t('departures.col.departure'),
      primary: true,
      render: (row) => (
        <span className="departures-name">
          <span className="departures-name__title">{tripTitle(row)}</span>
          <span className="departures-name__meta">
            <span dir="ltr">{row.code}</span> · {t(enumKey('departure_kind', row.kind))}
          </span>
        </span>
      ),
    },
    {
      key: 'departs_on',
      header: t('departures.col.dates'),
      render: (row) => (
        <span className="departures-dates">
          <span>
            <DateText value={row.departs_on} /> → <DateText value={row.returns_on} />
          </span>
          <span className="bv-muted">{t('departures.nights', { count: row.nights })}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (row) => (
        <StatusPill tone={STATUS_TONE[row.status]} icon={STATUS_ICON[row.status]}>
          {t(enumKey('departure_status', row.status))}
        </StatusPill>
      ),
    },
    { key: 'seats', header: t('departures.col.seats'), render: (row) => <SeatsCell row={row} /> },
    {
      key: 'pax',
      header: t('departures.col.travellers'),
      hideOnNarrow: true,
      render: (row) => (
        <span className="departures-pax">
          <span>{t('departures.pax.confirmed', { count: row.pax_confirmed })}</span>
          {row.pax_option > 0 ? <span className="bv-muted">{t('departures.pax.option', { count: row.pax_option })}</span> : null}
          {row.pax_quote > 0 ? <span className="bv-muted">{t('departures.pax.quote', { count: row.pax_quote })}</span> : null}
        </span>
      ),
    },
    {
      key: 'price_from_minor',
      header: t('departures.col.price_from'),
      numeric: true,
      render: (row) => (row.price_from_minor === null ? <span className="bv-muted">{t('departures.no_price')}</span> : <Money minor={row.price_from_minor} currency={row.currency} decimals={false} />),
    },
    ...(seesMoney
      ? ([
          { key: 'sold_minor', header: t('departures.col.sold'), numeric: true, render: (row) => <Money minor={row.sold_minor} currency={row.currency} decimals={false} /> },
          { key: 'paid_minor', header: t('departures.col.collected'), numeric: true, hideOnNarrow: true, render: (row) => <Money minor={row.paid_minor} currency={row.currency} decimals={false} tone="ok" /> },
          {
            key: 'balance_minor',
            header: t('departures.col.balance'),
            numeric: true,
            render: (row) => <Money minor={row.balance_minor} currency={row.currency} decimals={false} tone={row.balance_minor > 0 ? 'danger' : 'muted'} />,
          },
        ] satisfies Column<DepartureListItem>[])
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t('departures.title')}
        subtitle={departures.data ? t('departures.count', { count: departures.data.total }) : t('departures.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" to="/departures/new">
              {t('departures.new')}
            </Button>
          ) : null
        }
      >
        <div className="departures-filters" role="search" aria-label={t('common.filters')}>
          <Field label={t('common.search')} hideLabel className="departures-filters__search">
            <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('departures.search')} />
          </Field>
          <Field label={t('common.type')} hideLabel>
            <Select<DepartureKind>
              value={filters.kind}
              onChange={(kind) => set({ kind })}
              placeholder={t('departures.filter.all_kinds')}
              options={DEPARTURE_KINDS.map((value) => ({ value, label: t(enumKey('departure_kind', value)) }))}
              aria-label={t('common.type')}
            />
          </Field>
          <Field label={t('common.status')} hideLabel>
            <Select<DepartureStatus>
              value={filters.status}
              onChange={(status) => set({ status })}
              placeholder={t('departures.filter.all_statuses')}
              options={DEPARTURE_STATUSES.map((value) => ({ value, label: t(enumKey('departure_status', value)) }))}
              aria-label={t('common.status')}
            />
          </Field>
          <Field label={t('departures.filter.from')}>
            <DateInput value={filters.from} onChange={(from) => set({ from })} max={filters.to || undefined} />
          </Field>
          <Field label={t('departures.filter.to')}>
            <DateInput value={filters.to} onChange={(to) => set({ to })} min={filters.from || undefined} />
          </Field>
          {branches.length > 1 ? (
            <Field label={t('common.branch')} hideLabel>
              <Select
                value={filters.branch_id}
                onChange={(branch_id) => set({ branch_id })}
                placeholder={t('departures.filter.all_branches')}
                options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
                aria-label={t('common.branch')}
              />
            </Field>
          ) : null}
          <Field label={t('departures.filter.order')} hideLabel>
            <Select<'asc' | 'desc'>
              value={filters.order}
              onChange={(order) => set({ order: order === 'asc' ? 'asc' : 'desc' })}
              options={[
                { value: 'desc', label: t('departures.filter.latest_first') },
                { value: 'asc', label: t('departures.filter.earliest_first') },
              ]}
              aria-label={t('departures.filter.order')}
            />
          </Field>
          {filtered ? (
            <Button variant="ghost" icon="reset" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <QueryState
        query={departures}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="departure"
            title={t('departures.empty')}
            description={mayWrite ? t('departures.empty_hint') : undefined}
            action={
              mayWrite ? (
                <Button icon="add" to="/departures/new">
                  {t('departures.new')}
                </Button>
              ) : undefined
            }
          />
        }
      >
        {(list) => (
          <Card
            padding="none"
            footer={
              <Pagination
                total={list.total}
                limit={filters.limit}
                offset={filters.offset}
                onChange={(offset) => set({ offset })}
                pageSizes={PAGE_SIZES}
                onLimitChange={(limit) => set({ limit })}
              />
            }
          >
            <Table
              caption={t('departures.title')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.id}
              loading={departures.isFetching}
              onRowClick={(row) => navigate(`/departures/${row.id}`)}
              empty={<EmptyState compact icon="search" title={t('departures.no_match')} description={t('departures.no_match_hint')} />}
            />
          </Card>
        )}
      </QueryState>
    </>
  );
}
