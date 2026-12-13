// Subscription periods across the platform: the ones about to end (to renew or let go), and all of them with
// filters. Opening and changing a period happen in the forms of SubscriptionDialogs.tsx.
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Alert,
  AppLink,
  Button,
  Card,
  DateInput,
  DateText,
  EmptyState,
  Field,
  IconButton,
  Money,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  Select,
  Table,
  addDays,
  useI18n,
  type Column,
} from '@voyage/ui';
import { DaysLeft, SUBSCRIPTION_STATUSES, SubscriptionStatusPill, subscriptionStatusKey, type SubscriptionStatus } from '../../components/status';
import { api, type ListResult } from '../../core/api';
import { usePageTitle } from '../../core/title';
import { oneOf, useUrlState } from '../../core/urlState';
import { useStats, type EndingSubscription } from '../overview/data';
import { usePlans } from '../plans/data';
import { EditPeriodDialog, NewPeriodDialog, type AgencyRef } from './SubscriptionDialogs';
import { SUBSCRIPTIONS_KEY, type Subscription } from './data';

const PAGE_SIZE = 25;
const VIEWS = ['ending', 'all'] as const;
type View = (typeof VIEWS)[number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Opening = { agency?: AgencyRef; planId?: string; startsOn?: string };

function Price({ minor, currency, yearly }: { minor: number; currency: string; yearly: boolean }) {
  const { t } = useI18n();
  return (
    <span className="bv-nowrap">
      <Money minor={minor} currency={currency} /> <span className="bv-muted">{t(yearly ? 'console.per_year' : 'console.per_month')}</span>
    </span>
  );
}

function AgencyCell({ id, name, slug }: { id: string; name: string; slug: string }) {
  return (
    <span className="con-cell">
      <AppLink className="con-cell__title" to={`/agencies/${id}`}>
        {name}
      </AppLink>
      <span className="con-cell__sub" dir="ltr">
        {slug}
      </span>
    </span>
  );
}

/** Open periods ending within 30 days, soonest first: GET /stats lists them (at most 50). */
function EndingSoon({ onRenew, onEdit }: { onRenew: (row: EndingSubscription) => void; onEdit: (id: string) => void }) {
  const { t } = useI18n();
  const stats = useStats();
  const columns: Column<EndingSubscription>[] = [
    { key: 'agency_trade_name', header: t('subscriptions.col.agency'), primary: true, render: (row) => <AgencyCell id={row.agency_id} name={row.agency_trade_name} slug={row.agency_slug} /> },
    { key: 'plan_name', header: t('subscriptions.col.plan') },
    { key: 'status', header: t('common.status'), render: (row) => <SubscriptionStatusPill status={row.status} /> },
    { key: 'ends_on', header: t('subscriptions.col.ends_on'), render: (row) => <DateText value={row.ends_on} /> },
    { key: 'days_left', header: t('subscriptions.col.days_left'), render: (row) => <DaysLeft days={row.days_left} /> },
    { key: 'price_minor', header: t('subscriptions.col.price'), numeric: true, render: (row) => <Money minor={row.price_minor} currency={row.currency} /> },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) => (
        <span className="bv-row bv-row--end">
          <Button size="sm" icon="calendar-add" onClick={() => onRenew(row)}>
            {t('subscriptions.action.renew')}
          </Button>
          <IconButton size="sm" icon="edit" label={`${t('subscriptions.action.edit')} · ${row.agency_trade_name}`} onClick={() => onEdit(row.id)} />
        </span>
      ),
    },
  ];
  return (
    <QueryState
      query={stats}
      isEmpty={(data) => data.subscriptions.ending_within_30_days.length === 0}
      empty={<EmptyState icon="calendar-check" title={t('subscriptions.ending.empty')} />}
    >
      {(data) => {
        const { ending_within_30_days: rows, ending_within_30_days_count: total } = data.subscriptions;
        return (
          <div className="bv-stack">
            {total > rows.length ? <Alert tone="info">{t('subscriptions.ending.more', { shown: rows.length, total })}</Alert> : null}
            <Card padding="none">
              <Table columns={columns} rows={rows} rowKey={(row) => row.id} loading={stats.isFetching} caption={t('subscriptions.view.ending')} />
            </Card>
          </div>
        );
      }}
    </QueryState>
  );
}

function AllPeriods({ onEdit, onNew }: { onEdit: (id: string) => void; onNew: () => void }) {
  const { t } = useI18n();
  const url = useUrlState();
  const plans = usePlans();
  const q = url.get('q');
  const status = oneOf(SUBSCRIPTION_STATUSES, url.get('status'));
  const planId = url.get('plan_id');
  const agencyId = url.get('agency_id');
  const endingBefore = DAY.test(url.get('ending_before')) ? url.get('ending_before') : '';
  const filtered = q !== '' || status !== '' || planId !== '' || agencyId !== '' || endingBefore !== '';

  const list = useQuery({
    queryKey: [...SUBSCRIPTIONS_KEY, 'list', { q, status, planId, agencyId, endingBefore, offset: url.offset }],
    queryFn: ({ signal }) =>
      api.get<ListResult<Subscription>>('/subscriptions', { query: { q, status, plan_id: planId, agency_id: agencyId, ending_before: endingBefore, limit: PAGE_SIZE, offset: url.offset }, signal }),
    placeholderData: keepPreviousData,
  });

  const columns: Column<Subscription>[] = [
    { key: 'agency_trade_name', header: t('subscriptions.col.agency'), primary: true, render: (row) => <AgencyCell id={row.agency_id} name={row.agency_trade_name} slug={row.agency_slug} /> },
    { key: 'plan_name', header: t('subscriptions.col.plan') },
    { key: 'effective_status', header: t('common.status'), render: (row) => <SubscriptionStatusPill status={row.effective_status} /> },
    { key: 'starts_on', header: t('subscriptions.col.starts_on'), render: (row) => <DateText value={row.starts_on} /> },
    { key: 'ends_on', header: t('subscriptions.col.ends_on'), render: (row) => (row.ends_on ? <DateText value={row.ends_on} /> : <span className="bv-muted">{t('subscriptions.no_end')}</span>) },
    { key: 'price_minor', header: t('subscriptions.col.price'), numeric: true, render: (row) => <Price minor={row.price_minor} currency={row.currency} yearly={row.billing_period === 'year'} /> },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (row) => <IconButton size="sm" icon="edit" label={`${t('subscriptions.action.edit')} · ${row.agency_trade_name}`} onClick={() => onEdit(row.id)} />,
    },
  ];

  return (
    <div className="bv-stack">
      {agencyId !== '' ? (
        <Alert
          tone="info"
          actions={
            <Button size="sm" onClick={() => url.set({ agency_id: null })}>
              {t('subscriptions.filter.agency_remove')}
            </Button>
          }
        >
          {t('subscriptions.filter.agency')}
        </Alert>
      ) : null}
      <div className="con-filters">
        <Field label={t('common.search')} hideLabel>
          <SearchInput value={q} placeholder={t('subscriptions.search')} onChange={(value) => url.set({ q: value })} />
        </Field>
        <Field label={t('subscriptions.filter.status')} hideLabel>
          <Select<SubscriptionStatus>
            value={status}
            onChange={(value) => url.set({ status: value })}
            placeholder={t('subscriptions.filter.status_all')}
            options={SUBSCRIPTION_STATUSES.map((value) => ({ value, label: t(subscriptionStatusKey(value)) }))}
          />
        </Field>
        <Field label={t('subscriptions.filter.plan')} hideLabel>
          <Select<string>
            value={planId}
            onChange={(value) => url.set({ plan_id: value })}
            placeholder={t('subscriptions.filter.plan_all')}
            options={(plans.data ?? []).map((plan) => ({ value: plan.id, label: plan.name }))}
          />
        </Field>
        <Field label={t('subscriptions.filter.ending_before')}>
          <DateInput value={endingBefore} onChange={(value) => url.set({ ending_before: value })} />
        </Field>
      </div>

      <QueryState
        query={list}
        isEmpty={(data) => data.total === 0}
        empty={
          filtered ? (
            <EmptyState
              icon="search"
              title={t('common.no_results')}
              description={t('subscriptions.empty_filtered')}
              action={
                <Button icon="reset" onClick={() => url.reset({ view: 'all' })}>
                  {t('subscriptions.reset_filters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="calendar-range"
              title={t('subscriptions.empty.title')}
              description={t('subscriptions.empty.text')}
              action={
                <Button variant="primary" icon="calendar-add" onClick={onNew}>
                  {t('subscriptions.new')}
                </Button>
              }
            />
          )
        }
      >
        {(data) => (
          <Card
            padding="none"
            title={t('subscriptions.count', { count: data.total })}
            footer={<Pagination total={data.total} limit={PAGE_SIZE} offset={url.offset} onChange={(offset) => url.set({ offset: String(offset) })} />}
          >
            <Table columns={columns} rows={data.items} rowKey={(row) => row.id} loading={list.isFetching} caption={t('subscriptions.view.all')} />
          </Card>
        )}
      </QueryState>
    </div>
  );
}

export function SubscriptionsPage() {
  const { t } = useI18n();
  const url = useUrlState();
  const view: View = oneOf(VIEWS, url.get('view')) || 'ending';
  const [opening, setOpening] = useState<Opening | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  usePageTitle(t('subscriptions.title'));

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader
        title={t('subscriptions.title')}
        subtitle={t('subscriptions.subtitle')}
        actions={
          <Button variant="primary" icon="calendar-add" onClick={() => setOpening({})}>
            {t('subscriptions.new')}
          </Button>
        }
      >
        <Segmented<View>
          aria-label={t('subscriptions.view.label')}
          size="sm"
          value={view}
          // Each view has its own filters: changing view starts from none.
          onChange={(next) => url.reset(next === 'all' ? { view: 'all' } : {})}
          options={[
            { value: 'ending', label: t('subscriptions.view.ending') },
            { value: 'all', label: t('subscriptions.view.all') },
          ]}
        />
      </PageHeader>

      {view === 'ending' ? (
        <EndingSoon
          onEdit={setEditingId}
          onRenew={(row) =>
            setOpening({
              agency: { id: row.agency_id, trade_name: row.agency_trade_name, slug: row.agency_slug, status: row.agency_status },
              planId: row.plan_id,
              // The next period starts the day after this one ends.
              startsOn: addDays(row.ends_on, 1),
            })
          }
        />
      ) : (
        <AllPeriods onEdit={setEditingId} onNew={() => setOpening({})} />
      )}

      {opening !== null ? <NewPeriodDialog agency={opening.agency} planId={opening.planId} startsOn={opening.startsOn} onClose={() => setOpening(null)} /> : null}
      {editingId !== null ? <EditPeriodDialog key={editingId} id={editingId} onClose={() => setEditingId(null)} /> : null}
    </div>
  );
}
