// Every agency of the platform as an account: who they are, their status, their plan, how alive the account is.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AGENCY_STATUSES, type AgencyStatus } from '@voyage/shared';
import { Button, Card, DateText, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Select, Table, enumKey, useI18n, type Column } from '@voyage/ui';
import { AgencyStatusPill, SubscriptionStatusPill } from '../../components/status';
import { api, type ListResult } from '../../core/api';
import { usePageTitle } from '../../core/title';
import { oneOf, useUrlState } from '../../core/urlState';
import { usePlans } from '../plans/data';
import { AGENCIES_KEY, type Agency } from './data';

const PAGE_SIZE = 25;

export function AgenciesPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const url = useUrlState();
  const q = url.get('q');
  const status = oneOf(AGENCY_STATUSES, url.get('status'));
  const planId = url.get('plan_id');
  const filtered = q !== '' || status !== '' || planId !== '';
  usePageTitle(t('agencies.title'));

  const plans = usePlans();
  const list = useQuery({
    queryKey: [...AGENCIES_KEY, 'list', { q, status, planId, offset: url.offset }],
    queryFn: ({ signal }) => api.get<ListResult<Agency>>('/agencies', { query: { q, status, plan_id: planId, limit: PAGE_SIZE, offset: url.offset }, signal }),
    placeholderData: keepPreviousData,
  });

  const columns: Column<Agency>[] = [
    {
      key: 'trade_name',
      header: t('agencies.col.agency'),
      primary: true,
      render: (agency) => (
        <span className="con-cell">
          <span className="con-cell__title">{agency.trade_name}</span>
          <span className="con-cell__sub" dir="ltr">
            {agency.slug}
          </span>
        </span>
      ),
    },
    { key: 'city', header: t('common.city') },
    { key: 'status', header: t('common.status'), render: (agency) => <AgencyStatusPill status={agency.status} /> },
    { key: 'plan_name', header: t('agencies.col.plan'), render: (agency) => agency.plan_name ?? <span className="bv-muted">{t('agencies.no_plan')}</span> },
    { key: 'subscription_status', header: t('agencies.col.subscription'), render: (agency) => <SubscriptionStatusPill status={agency.subscription_status} /> },
    {
      key: 'subscription_ends_on',
      header: t('agencies.col.period_end'),
      render: (agency) => (agency.subscription_id === null ? null : agency.subscription_ends_on ? <DateText value={agency.subscription_ends_on} /> : <span className="bv-muted">{t('agencies.no_end')}</span>),
    },
    { key: 'users_count', header: t('agencies.col.users'), numeric: true },
    { key: 'bookings_count', header: t('agencies.col.bookings'), numeric: true, hideOnNarrow: true },
    {
      key: 'last_login_at',
      header: t('agencies.col.last_login'),
      render: (agency) => (agency.last_login_at ? <DateText value={agency.last_login_at} format="datetime" /> : <span className="bv-muted">{t('console.never')}</span>),
    },
  ];

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('agencies.title')}
        subtitle={list.data ? t('agencies.count', { count: list.data.total }) : undefined}
        actions={
          <Button variant="primary" icon="add" to="/agencies/new">
            {t('agencies.new')}
          </Button>
        }
      >
        <div className="con-filters">
          <Field label={t('common.search')} hideLabel>
            <SearchInput value={q} placeholder={t('agencies.search')} onChange={(value) => url.set({ q: value })} />
          </Field>
          <Field label={t('agencies.filter.status')} hideLabel>
            <Select<AgencyStatus>
              value={status}
              onChange={(value) => url.set({ status: value })}
              placeholder={t('agencies.filter.status_all')}
              options={AGENCY_STATUSES.map((value) => ({ value, label: t(enumKey('agency_status', value)) }))}
            />
          </Field>
          <Field label={t('agencies.filter.plan')} hideLabel>
            <Select<string>
              value={planId}
              onChange={(value) => url.set({ plan_id: value })}
              placeholder={t('agencies.filter.plan_all')}
              options={(plans.data ?? []).map((plan) => ({ value: plan.id, label: plan.name }))}
            />
          </Field>
        </div>
      </PageHeader>

      <QueryState
        query={list}
        isEmpty={(data) => data.total === 0}
        empty={
          filtered ? (
            <EmptyState
              icon="search"
              title={t('common.no_results')}
              description={t('agencies.empty_filtered')}
              action={
                <Button icon="reset" onClick={() => url.reset()}>
                  {t('agencies.reset_filters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="agency"
              title={t('agencies.empty.title')}
              description={t('agencies.empty.text')}
              action={
                <Button variant="primary" icon="add" to="/agencies/new">
                  {t('agencies.new')}
                </Button>
              }
            />
          )
        }
      >
        {(data) => (
          <Card
            padding="none"
            footer={<Pagination total={data.total} limit={PAGE_SIZE} offset={url.offset} onChange={(offset) => url.set({ offset: String(offset) })} />}
          >
            <Table
              columns={columns}
              rows={data.items}
              rowKey={(agency) => agency.id}
              loading={list.isFetching}
              caption={t('agencies.title')}
              onRowClick={(agency) => navigate(`/agencies/${agency.id}`)}
            />
          </Card>
        )}
      </QueryState>
    </div>
  );
}
