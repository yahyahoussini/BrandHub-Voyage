// One agency as an account: who it is, where its subscription stands, who signs in, how alive it is, and what
// BrandHub did to it. Counts and dates only: nothing of the agency's customers, bookings or money is read here.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateText,
  DescriptionList,
  EmptyState,
  IconButton,
  Menu,
  Money,
  PageHeader,
  QueryState,
  Skeleton,
  StatusPill,
  TabPanel,
  Table,
  Tabs,
  formatDate,
  useI18n,
  type Column,
  type MenuItem,
} from '@voyage/ui';
import { JournalTable } from '../../components/JournalLines';
import { OneTimeSecretDialog, type OneTimeSecretValue } from '../../components/OneTimeSecret';
import { AgencyStatusPill, SubscriptionStatusPill } from '../../components/status';
import { useSay } from '../../core/errors';
import { usePageTitle } from '../../core/title';
import { EditPeriodDialog, NewPeriodDialog } from '../subscriptions/SubscriptionDialogs';
import type { Subscription } from '../subscriptions/data';
import { AccountActionDialog, IdentityDialog, ResetOwnerDialog, type AccountAction } from './AgencyDialogs';
import { useAgency, useAgencyUsage, type AgencyDetail, type AgencyUser, type Usage, type UsageMonth } from './data';

type TabId = 'account' | 'users' | 'subscriptions' | 'activity' | 'journal';
type Dialog = AccountAction | 'edit' | 'reset_owner' | 'new_period' | null;

function UsageLine({ label, usage }: { label: string; usage: Usage }) {
  const { t } = useI18n();
  return (
    <li>
      <div className="con-usage__head">
        <span className="con-usage__label">{label}</span>
        <span className="bv-row">
          {usage.over ? <StatusPill tone="danger">{t('agencies.usage.over')}</StatusPill> : null}
          <span>{usage.limit === null ? `${usage.used} · ${t('console.no_limit')}` : t('console.count_of', { used: usage.used, limit: usage.limit })}</span>
        </span>
      </div>
      {usage.limit === null ? null : (
        <progress className={usage.over ? 'con-usage__bar con-usage__bar--over' : 'con-usage__bar'} max={usage.limit} value={Math.min(usage.used, usage.limit)} aria-label={label} />
      )}
    </li>
  );
}

function UsageCard({ agencyId }: { agencyId: string }) {
  const { t } = useI18n();
  const usage = useAgencyUsage(agencyId);
  return (
    <Card title={t('agencies.usage.title')} subtitle={usage.data?.plan_name ?? undefined}>
      <QueryState query={usage} loading={<Skeleton lines={3} />}>
        {(data) => (
          <>
            <ul className="con-usage">
              <UsageLine label={t('agencies.usage.users')} usage={data.users} />
              <UsageLine label={t('agencies.usage.branches')} usage={data.branches} />
              <UsageLine label={t('agencies.usage.bookings')} usage={data.bookings_this_month} />
            </ul>
            <p className="con-card-note bv-muted">{t(data.enforced.users && data.enforced.branches ? 'agencies.usage.seats_enforced' : 'agencies.usage.not_enforced')}</p>
          </>
        )}
      </QueryState>
    </Card>
  );
}

function AccountTab({ agency, onEdit }: { agency: AgencyDetail; onEdit: () => void }) {
  const { t, lang } = useI18n();
  const period =
    agency.subscription_starts_on === null
      ? null
      : agency.subscription_ends_on === null
        ? t('agencies.detail.period_open', { from: formatDate(agency.subscription_starts_on, lang) })
        : t('agencies.detail.period_range', { from: formatDate(agency.subscription_starts_on, lang), to: formatDate(agency.subscription_ends_on, lang) });
  return (
    <div className="bv-stack bv-stack--lg">
      <Card
        title={t('agencies.detail.identity')}
        actions={
          agency.status === 'closed' ? null : (
            <Button size="sm" icon="edit" onClick={onEdit}>
              {t('agencies.detail.edit')}
            </Button>
          )
        }
      >
        <DescriptionList
          columns={3}
          items={[
            { label: t('agencies.field.legal_name'), value: agency.legal_name },
            { label: t('agencies.field.slug'), value: <span dir="ltr">{agency.slug}</span> },
            { label: t('agencies.field.licence_type'), value: agency.licence_type ? t(`agencies.field.licence.${agency.licence_type}`) : null },
            { label: t('agencies.field.licence_no'), value: agency.licence_no ? <span dir="ltr">{agency.licence_no}</span> : null },
            { label: t('agencies.field.ice'), value: agency.ice ? <span dir="ltr">{agency.ice}</span> : null },
            { label: t('agencies.field.rc'), value: agency.rc ? <span dir="ltr">{agency.rc}</span> : null },
            { label: t('agencies.field.if_no'), value: agency.if_no ? <span dir="ltr">{agency.if_no}</span> : null },
            { label: t('agencies.field.patente'), value: agency.patente ? <span dir="ltr">{agency.patente}</span> : null },
            { label: t('agencies.field.cnss'), value: agency.cnss ? <span dir="ltr">{agency.cnss}</span> : null },
            { label: t('common.city'), value: agency.city },
            { label: t('common.phone'), value: agency.phone ? <span dir="ltr">{agency.phone}</span> : null },
            { label: t('common.email'), value: agency.email ? <span dir="ltr">{agency.email}</span> : null },
            { label: t('common.address'), value: agency.address, wide: true },
            { label: t('agencies.field.website'), value: agency.website ? <span dir="ltr">{agency.website}</span> : null },
            { label: t('agencies.detail.created'), value: <DateText value={agency.created_at} /> },
            { label: t('agencies.col.last_login'), value: agency.last_login_at ? <DateText value={agency.last_login_at} format="datetime" /> : t('console.never') },
          ]}
        />
      </Card>

      <div className="con-columns">
        <Card title={t('agencies.detail.subscription')}>
          {agency.subscription_id === null ? (
            <p className="bv-muted">{t('agencies.detail.no_subscription')}</p>
          ) : (
            <DescriptionList
              columns={2}
              items={[
                { label: t('agencies.col.plan'), value: agency.plan_name },
                { label: t('common.status'), value: <SubscriptionStatusPill status={agency.subscription_status} /> },
                { label: t('agencies.detail.period'), value: period, wide: true },
              ]}
            />
          )}
        </Card>
        <UsageCard agencyId={agency.id} />
      </div>
    </div>
  );
}

function UsersTab({ users }: { users: AgencyUser[] }) {
  const { t } = useI18n();
  const columns: Column<AgencyUser>[] = [
    {
      key: 'full_name',
      header: t('common.name'),
      primary: true,
      render: (user) => (
        <span className="bv-row">
          <span>{user.full_name}</span>
          {user.is_owner ? <Badge tone="info">{t('agencies.users.owner')}</Badge> : null}
          {user.must_change_password ? <Badge tone="warn">{t('agencies.users.must_change')}</Badge> : null}
        </span>
      ),
    },
    { key: 'email', header: t('common.email'), render: (user) => <span dir="ltr">{user.email}</span> },
    { key: 'roles', header: t('agencies.users.roles'), render: (user) => <span dir="ltr">{user.roles.join(', ')}</span> },
    { key: 'is_active', header: t('common.status'), render: (user) => <StatusPill tone={user.is_active ? 'ok' : 'neutral'}>{t(user.is_active ? 'common.active' : 'common.inactive')}</StatusPill> },
    {
      key: 'last_login_at',
      header: t('agencies.col.last_login'),
      render: (user) => (user.last_login_at ? <DateText value={user.last_login_at} format="datetime" /> : <span className="bv-muted">{t('console.never')}</span>),
    },
  ];
  return (
    <Card padding="none">
      <Table columns={columns} rows={users} rowKey={(user) => user.id} caption={t('agencies.tabs.users')} empty={<EmptyState compact icon="users" title={t('agencies.users.empty')} />} />
    </Card>
  );
}

function SubscriptionsTab({ subscriptions, closed, onNew, onEdit }: { subscriptions: Subscription[]; closed: boolean; onNew: () => void; onEdit: (id: string) => void }) {
  const { t } = useI18n();
  const columns: Column<Subscription>[] = [
    { key: 'plan_name', header: t('agencies.col.plan'), primary: true },
    { key: 'effective_status', header: t('common.status'), render: (row) => <SubscriptionStatusPill status={row.effective_status} /> },
    { key: 'starts_on', header: t('agencies.subs.starts_on'), render: (row) => <DateText value={row.starts_on} /> },
    { key: 'ends_on', header: t('agencies.subs.ends_on'), render: (row) => (row.ends_on ? <DateText value={row.ends_on} /> : <span className="bv-muted">{t('agencies.no_end')}</span>) },
    {
      key: 'price_minor',
      header: t('common.price'),
      numeric: true,
      render: (row) => (
        <span className="bv-nowrap">
          <Money minor={row.price_minor} currency={row.currency} /> <span className="bv-muted">{t(row.billing_period === 'year' ? 'console.per_year' : 'console.per_month')}</span>
        </span>
      ),
    },
    { key: 'notes', header: t('common.notes'), hideOnNarrow: true },
    {
      key: 'actions',
      header: t('common.actions'),
      align: 'end',
      hideLabelOnNarrow: true,
      // A closed account's periods can no longer change: the server refuses.
      render: (row) => (closed ? null : <IconButton size="sm" icon="edit" label={`${t('subscriptions.action.edit')} · ${row.plan_name}`} onClick={() => onEdit(row.id)} />),
    },
  ];
  return (
    <Card
      padding="none"
      title={t('subscriptions.count', { count: subscriptions.length })}
      actions={
        closed ? null : (
          <Button size="sm" icon="calendar-add" onClick={onNew}>
            {t('subscriptions.new')}
          </Button>
        )
      }
    >
      <Table
        columns={columns}
        rows={subscriptions}
        rowKey={(row) => row.id}
        caption={t('agencies.tabs.subscriptions')}
        empty={<EmptyState compact icon="calendar-range" title={t('agencies.subs.empty')} />}
      />
    </Card>
  );
}

function ActivityTab({ months }: { months: UsageMonth[] }) {
  const { t } = useI18n();
  const columns: Column<UsageMonth>[] = [
    { key: 'month', header: t('agencies.activity.month'), primary: true, render: (row) => <DateText value={`${row.month}-01`} format="month" /> },
    { key: 'bookings_created', header: t('agencies.activity.bookings'), numeric: true },
    { key: 'customers_created', header: t('agencies.activity.customers'), numeric: true },
    { key: 'sign_ins', header: t('agencies.activity.sign_ins'), numeric: true },
  ];
  // The server answers oldest first; this month is what people look for.
  const newestFirst = [...months].reverse();
  return (
    <Card title={t('agencies.activity.title')} subtitle={t('agencies.activity.note')} padding="none">
      <Table columns={columns} rows={newestFirst} rowKey={(row) => row.month} caption={t('agencies.activity.title')} dense />
    </Card>
  );
}

function AgencyView({ agency }: { agency: AgencyDetail }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<TabId>('account');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [secret, setSecret] = useState<OneTimeSecretValue | null>(null);
  const [editingPeriod, setEditingPeriod] = useState<string | null>(null);
  const close = () => setDialog(null);
  const closed = agency.status === 'closed';

  const actions: MenuItem[] = [
    { id: 'edit', label: t('agencies.detail.edit'), icon: 'edit', onSelect: () => setDialog('edit') },
    { id: 'reset_owner', label: t('agencies.action.reset_owner'), icon: 'key', onSelect: () => setDialog('reset_owner') },
    { type: 'separator' },
    { id: 'activate', label: t('agencies.action.activate'), icon: 'verified', onSelect: () => setDialog('activate'), hidden: agency.status !== 'trial' },
    { id: 'suspend', label: t('agencies.action.suspend'), icon: 'block', onSelect: () => setDialog('suspend'), hidden: agency.status !== 'trial' && agency.status !== 'active' },
    { id: 'reactivate', label: t('agencies.action.reactivate'), icon: 'undo', onSelect: () => setDialog('reactivate'), hidden: agency.status !== 'suspended' },
    { id: 'close', label: t('agencies.action.close'), icon: 'archive', tone: 'danger', onSelect: () => setDialog('close') },
  ];

  return (
    <>
      <PageHeader
        title={agency.trade_name}
        subtitle={agency.city ?? undefined}
        meta={<AgencyStatusPill status={agency.status} />}
        back={{ to: '/agencies', label: t('agencies.title') }}
        // A closed account takes no action any more: the server refuses them all.
        actions={closed ? null : <Menu label={t('common.actions')} icon="settings" iconOnly={false} variant="secondary" items={actions} />}
      >
        <Tabs<TabId>
          aria-label={t('agencies.tabs.label')}
          idBase="agency"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'account', label: t('agencies.tabs.account') },
            { id: 'users', label: t('agencies.tabs.users'), badge: <Badge>{agency.users.length}</Badge> },
            { id: 'subscriptions', label: t('agencies.tabs.subscriptions'), badge: <Badge>{agency.subscriptions.length}</Badge> },
            { id: 'activity', label: t('agencies.tabs.activity') },
            { id: 'journal', label: t('agencies.tabs.journal') },
          ]}
        />
      </PageHeader>

      {agency.status === 'suspended' ? (
        <Alert tone="warn" title={t('agencies.detail.suspended_title')}>
          {agency.suspended_reason ? t('agencies.detail.reason', { reason: agency.suspended_reason }) : null}
        </Alert>
      ) : null}
      {closed ? (
        <Alert tone="danger" title={t('agencies.detail.closed_title')}>
          {agency.suspended_reason ? `${t('agencies.detail.reason', { reason: agency.suspended_reason })} ` : null}
          {t('agencies.detail.closed_text')}
        </Alert>
      ) : null}

      <TabPanel idBase="agency" id="account" value={tab}>
        <AccountTab agency={agency} onEdit={() => setDialog('edit')} />
      </TabPanel>
      <TabPanel idBase="agency" id="users" value={tab}>
        <UsersTab users={agency.users} />
      </TabPanel>
      <TabPanel idBase="agency" id="subscriptions" value={tab}>
        <SubscriptionsTab subscriptions={agency.subscriptions} closed={closed} onNew={() => setDialog('new_period')} onEdit={setEditingPeriod} />
      </TabPanel>
      <TabPanel idBase="agency" id="activity" value={tab}>
        <ActivityTab months={agency.usage_by_month} />
      </TabPanel>
      <TabPanel idBase="agency" id="journal" value={tab}>
        <Card
          title={t('agencies.journal.title')}
          padding="none"
          actions={
            <Button size="sm" variant="ghost" trailingIcon="chevron-end" to={`/journal?agency_id=${agency.id}`}>
              {t('agencies.journal.all')}
            </Button>
          }
        >
          <JournalTable lines={agency.audit} showAgencyLink={false} empty={<EmptyState compact icon="audit" title={t('journal.empty')} />} />
        </Card>
      </TabPanel>

      {dialog === 'edit' ? <IdentityDialog agency={agency} onClose={close} /> : null}
      {dialog === 'reset_owner' ? <ResetOwnerDialog agency={agency} onClose={close} onSecret={setSecret} /> : null}
      {dialog === 'activate' || dialog === 'suspend' || dialog === 'reactivate' || dialog === 'close' ? <AccountActionDialog key={dialog} action={dialog} agency={agency} onClose={close} /> : null}
      {dialog === 'new_period' ? <NewPeriodDialog agency={agency} planId={agency.plan_id ?? undefined} onClose={close} /> : null}
      {editingPeriod !== null ? <EditPeriodDialog key={editingPeriod} id={editingPeriod} onClose={() => setEditingPeriod(null)} /> : null}
      <OneTimeSecretDialog title={t('agencies.secret.owner_title')} secret={secret} onClose={() => setSecret(null)} />
    </>
  );
}

export function AgencyDetailPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const say = useSay();
  const agency = useAgency(id);
  usePageTitle(agency.data?.trade_name ?? t('agencies.title'));

  return (
    <div className="bv-stack bv-stack--lg">
      {agency.data ? null : <PageHeader title={t('agencies.title')} back={{ to: '/agencies', label: t('agencies.title') }} />}
      <QueryState
        query={agency}
        renderError={(error, retry) => (
          <Alert
            tone="danger"
            actions={
              <Button size="sm" icon="refresh" onClick={retry}>
                {t('common.retry')}
              </Button>
            }
          >
            {say(error)}
          </Alert>
        )}
      >
        {(data) => <AgencyView agency={data} />}
      </QueryState>
    </div>
  );
}
