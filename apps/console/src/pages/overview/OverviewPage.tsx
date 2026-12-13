import { useNavigate } from 'react-router-dom';
import { Alert, Button, Card, DateText, EmptyState, KpiTile, Money, PageHeader, QueryState, Table, formatDate, useI18n, type Column } from '@voyage/ui';
import { AgencyStatusPill, DaysLeft, SubscriptionStatusPill } from '../../components/status';
import { usePageTitle } from '../../core/title';
import { useStats, type ActiveAgency, type EndingSubscription, type Stats } from './data';

function Tiles({ stats }: { stats: Stats }) {
  const { t } = useI18n();
  const { agencies, subscriptions } = stats;
  return (
    <div className="con-tiles">
      <KpiTile label={t('overview.kpi.agencies')} value={agencies.total} hint={t('overview.kpi.agencies_hint')} icon="agency" to="/agencies" />
      <KpiTile label={t('overview.kpi.active')} value={agencies.by_status.active} icon="verified" tone="ok" to="/agencies?status=active" />
      <KpiTile label={t('overview.kpi.trial')} value={agencies.by_status.trial} icon="timer" tone="warn" to="/agencies?status=trial" />
      <KpiTile label={t('overview.kpi.suspended')} value={agencies.by_status.suspended} icon="block" tone="danger" to="/agencies?status=suspended" />
      <KpiTile label={t('overview.kpi.closed')} value={agencies.by_status.closed} icon="archive" to="/agencies?status=closed" />
      <KpiTile label={t('overview.kpi.created')} value={agencies.created_this_month} icon="calendar-add" tone="info" />
      <KpiTile label={t('overview.kpi.subscriptions')} value={subscriptions.active_count} icon="calendar-check" tone="ok" to="/subscriptions?view=all&status=active" />
      <KpiTile
        label={t('overview.kpi.monthly')}
        value={<Money minor={subscriptions.monthly_total_mad_minor} decimals={false} />}
        hint={t('overview.kpi.monthly_hint')}
        icon="trend-up"
        tone="ok"
      />
      <KpiTile label={t('overview.kpi.ending')} value={subscriptions.ending_within_30_days_count} icon="calendar-clock" tone={subscriptions.ending_within_30_days_count > 0 ? 'warn' : 'neutral'} to="/subscriptions" />
    </div>
  );
}

export function OverviewPage() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const stats = useStats();
  usePageTitle(t('overview.title'));

  const endingColumns: Column<EndingSubscription>[] = [
    { key: 'agency_trade_name', header: t('overview.col.agency'), primary: true },
    { key: 'plan_name', header: t('overview.col.plan') },
    { key: 'status', header: t('common.status'), render: (row) => <SubscriptionStatusPill status={row.status} /> },
    { key: 'ends_on', header: t('overview.col.ends_on'), render: (row) => <DateText value={row.ends_on} /> },
    { key: 'days_left', header: t('overview.col.days_left'), render: (row) => <DaysLeft days={row.days_left} /> },
  ];
  const activeColumns: Column<ActiveAgency>[] = [
    { key: 'trade_name', header: t('overview.col.agency'), primary: true },
    { key: 'status', header: t('common.status'), render: (row) => <AgencyStatusPill status={row.status} /> },
    { key: 'bookings_created', header: t('overview.active.bookings'), numeric: true },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('overview.title')}
        subtitle={stats.data ? t('overview.subtitle', { at: formatDate(stats.data.generated_at, lang, 'datetime') }) : undefined}
        actions={
          <Button icon="refresh" loading={stats.isFetching} onClick={() => void stats.refetch()}>
            {t('common.refresh')}
          </Button>
        }
      />
      <QueryState query={stats}>
        {(data) => (
          <>
            <Tiles stats={data} />
            {data.subscriptions.monthly_other_currencies.length > 0 ? (
              <Alert tone="info" title={t('overview.other_currencies')}>
                <span className="bv-row">
                  {data.subscriptions.monthly_other_currencies.map((line) => (
                    <Money key={line.currency} minor={line.monthly_minor} currency={line.currency} />
                  ))}
                </span>
              </Alert>
            ) : null}
            <div className="con-columns">
              <Card
                title={t('overview.ending.title')}
                padding="none"
                actions={
                  <Button size="sm" variant="ghost" trailingIcon="chevron-end" to="/subscriptions?view=all">
                    {t('overview.ending.all')}
                  </Button>
                }
                footer={
                  data.subscriptions.ending_within_30_days_count > data.subscriptions.ending_within_30_days.length ? (
                    <span className="bv-muted">
                      {t('overview.ending.more', { shown: data.subscriptions.ending_within_30_days.length, total: data.subscriptions.ending_within_30_days_count })}
                    </span>
                  ) : undefined
                }
              >
                <Table
                  caption={t('overview.ending.title')}
                  columns={endingColumns}
                  rows={data.subscriptions.ending_within_30_days}
                  rowKey={(row) => row.id}
                  onRowClick={(row) => navigate(`/agencies/${row.agency_id}`)}
                  empty={<EmptyState compact icon="calendar-check" title={t('overview.ending.empty')} />}
                />
              </Card>
              <Card title={t('overview.active.title')} padding="none">
                <Table
                  caption={t('overview.active.title')}
                  columns={activeColumns}
                  rows={data.most_active_agencies}
                  rowKey={(row) => row.agency_id}
                  onRowClick={(row) => navigate(`/agencies/${row.agency_id}`)}
                  empty={<EmptyState compact icon="booking" title={t('overview.active.empty')} />}
                />
              </Card>
            </div>
          </>
        )}
      </QueryState>
    </div>
  );
}
