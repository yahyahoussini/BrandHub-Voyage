// /balances — what customers still owe, file by file: the list behind the "still owed" and "overdue" figures of the
// home page. The server ages each balance against the file's payment plan on the agency's day, searches, cuts into
// pages and adds up (GET /customer-balances); nothing is counted in the browser. ?late_only=1 keeps the late files.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AppLink, Button, Card, Checkbox, DateText, EmptyState, Field, KpiTile, Money, PageHeader, Pagination, QueryState, SearchInput, StatusPill, Table, enumKey, useDebounced, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { AGE_COLUMNS, useCustomerBalances, type BalanceLine, type BalanceTotals } from './data';
import './dashboard.css';

const PAGE_SIZE = 50;

export function BalancesPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const lateOnly = params.get('late_only') === '1';
  const search = useDebounced(q, 300).trim();
  const balances = useCustomerBalances({ q: search, late_only: lateOnly, limit: PAGE_SIZE, offset });
  usePageTitle(t('dashboard.bal.title'));

  const seesFiles = can('bookings.read');
  const collects = can('payments.collect');

  const columns: Column<BalanceLine>[] = [
    {
      key: 'file',
      header: t('dashboard.bal.file'),
      primary: true,
      render: (line) => (
        <span className="dashboard-balance__file">
          <span>
            {seesFiles ? (
              <AppLink to={`/bookings/${line.booking_id}`}>
                <span dir="ltr">{line.ref}</span>
              </AppLink>
            ) : (
              <span dir="ltr">{line.ref}</span>
            )}
            {line.customer_name ? <> · {line.customer_name}</> : null}
          </span>
          <span className="bv-muted">
            {t(enumKey('booking_kind', line.kind))}
            {line.status === 'cancelled' ? <> · {t(enumKey('booking_status', line.status))}</> : null}
            {line.departure_code ? (
              <>
                {' · '}
                <span dir="ltr">{line.departure_code}</span>
              </>
            ) : null}
            {line.customer_phone ? (
              <>
                {' · '}
                <span dir="ltr">{line.customer_phone}</span>
              </>
            ) : null}
          </span>
        </span>
      ),
    },
    { key: 'travel_start', header: t('dashboard.bal.travel'), hideOnNarrow: true, render: (line) => (line.travel_start ? <DateText value={line.travel_start} /> : '—') },
    { key: 'seller', header: t('dashboard.opt.seller'), hideOnNarrow: true, render: (line) => line.sales_user_name ?? '—' },
    { key: 'total', header: t('common.total'), numeric: true, hideOnNarrow: true, render: (line) => <Money minor={line.total_minor} currency={line.currency} /> },
    // What came in less what went back: the total less this is the balance.
    { key: 'paid', header: t('dashboard.bal.paid'), numeric: true, hideOnNarrow: true, render: (line) => <Money minor={line.paid_minor - line.refunded_minor} currency={line.currency} tone="muted" /> },
    { key: 'balance', header: t('dashboard.bal.balance'), numeric: true, render: (line) => <Money minor={line.balance_minor} currency={line.currency} strong /> },
    {
      key: 'late',
      header: t('dashboard.bal.late'),
      render: (line) =>
        line.late_minor > 0 ? (
          <span className="dashboard-balance__late">
            <Money minor={line.late_minor} currency={line.currency} tone="danger" />
            <StatusPill tone="danger" icon="calendar-clock">
              {t('dashboard.days.late', { count: line.days_late })}
            </StatusPill>
            {line.oldest_due_on ? (
              <span className="bv-muted">
                {t('dashboard.bal.since')} <DateText value={line.oldest_due_on} />
              </span>
            ) : null}
          </span>
        ) : (
          <span className="bv-muted">{t('dashboard.bal.not_due')}</span>
        ),
    },
    ...(collects
      ? [
          {
            key: 'actions',
            header: t('common.actions'),
            hideLabelOnNarrow: true,
            render: (line: BalanceLine) => (
              <Button size="sm" icon="payment" to={`/payments/new?booking_id=${line.booking_id}`} aria-label={t('dashboard.bal.collect_file', { ref: line.ref })}>
                {t('dashboard.bal.collect')}
              </Button>
            ),
          } satisfies Column<BalanceLine>,
        ]
      : []),
  ];

  const setLateOnly = (on: boolean) => {
    setOffset(0);
    setParams(on ? new URLSearchParams({ late_only: '1' }) : new URLSearchParams(), { replace: true });
  };

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('dashboard.bal.title')}
        subtitle={
          balances.data ? (
            <>
              {t('dashboard.bal.as_of')} <DateText value={balances.data.as_of} format="long" />
            </>
          ) : (
            t('dashboard.bal.subtitle')
          )
        }
      />

      <div className="dashboard-filters" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput
            value={q}
            onChange={(value) => {
              setQ(value);
              setOffset(0);
            }}
            placeholder={t('dashboard.bal.search')}
          />
        </Field>
        <Checkbox checked={lateOnly} onChange={setLateOnly} label={t('dashboard.bal.late_only')} />
      </div>

      <QueryState
        query={balances}
        isEmpty={(list) => list.total === 0 && search === '' && !lateOnly}
        empty={<EmptyState icon="done" title={t('dashboard.bal.empty')} description={t('dashboard.bal.empty_hint')} />}
      >
        {(list) => (
          <>
            {list.totals.length > 0 ? <Totals totals={list.totals} /> : null}
            <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}>
              <Table
                caption={t('dashboard.bal.title')}
                columns={columns}
                rows={list.items}
                rowKey={(line) => line.booking_id}
                loading={balances.isFetching}
                empty={<EmptyState compact icon="search" title={t(lateOnly && search === '' ? 'dashboard.bal.none_late' : 'dashboard.bal.no_match')} />}
              />
            </Card>
          </>
        )}
      </QueryState>
    </div>
  );
}

/** The sums of every file the filters keep, one line per currency: amounts of two currencies are never added. */
function Totals({ totals }: { totals: BalanceTotals[] }) {
  const { t } = useI18n();
  const files = totals.reduce((n, line) => n + line.files, 0);
  const late = totals.filter((line) => line.late_minor > 0);
  const columns: Column<BalanceTotals>[] = [
    { key: 'currency', header: t('common.currency'), primary: true, render: (line) => <span dir="ltr">{line.currency === 'MAD' ? 'DH' : line.currency}</span> },
    ...AGE_COLUMNS.map(
      (column): Column<BalanceTotals> => ({
        key: column,
        header: t(`dashboard.bal.age.${column}`),
        numeric: true,
        render: (line) => <Money minor={line[column]} currency={line.currency} tone={column === 'not_due_minor' || line[column] === 0 ? 'muted' : 'danger'} />,
      }),
    ),
    { key: 'balance', header: t('dashboard.bal.balance'), numeric: true, render: (line) => <Money minor={line.balance_minor} currency={line.currency} strong /> },
  ];
  return (
    <>
      <section aria-label={t('dashboard.bal.sums')} className="dashboard-tiles">
        <KpiTile
          label={t('dashboard.fig.outstanding')}
          value={
            <span className="dashboard-amounts">
              {totals.map((line) => (
                <Money key={line.currency} minor={line.balance_minor} currency={line.currency} decimals={false} />
              ))}
            </span>
          }
          hint={t('dashboard.fig.files_owing', { count: files })}
          icon="balance"
          tone="warn"
        />
        <KpiTile
          label={t('dashboard.bal.late')}
          value={
            late.length === 0 ? (
              <Money minor={0} decimals={false} />
            ) : (
              <span className="dashboard-amounts">
                {late.map((line) => (
                  <Money key={line.currency} minor={line.late_minor} currency={line.currency} decimals={false} tone="danger" />
                ))}
              </span>
            )
          }
          hint={t('dashboard.bal.late_hint')}
          icon="alert"
          tone={late.length > 0 ? 'danger' : 'neutral'}
        />
      </section>
      <Card title={t('dashboard.bal.ages')} subtitle={t('dashboard.bal.ages_hint')} padding="none">
        <Table caption={t('dashboard.bal.ages')} columns={columns} rows={totals} rowKey={(line) => line.currency} />
      </Card>
    </>
  );
}
