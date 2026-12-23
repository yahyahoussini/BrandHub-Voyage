// /leads: the prospects being followed, by status, with "mine" and "follow-ups due" one touch away.
// "?new=1" opens the new-lead form (with "&person_id=…": for that customer), as the customer file links to it.
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LEAD_SOURCES, LEAD_STATUSES, type LeadSource, type LeadStatus } from '@voyage/shared';
import { Button, Card, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Select, Switch, TabPanel, Table, Tabs, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { usePerson } from './data';
import { LeadForm } from './LeadForm';
import { ColleagueSelect, LeadStatusPill, NextAction } from './leadParts';
import { useLeads, type Lead } from './leadsData';
import { DESK, Ltr } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './crm.css';

const FILTERS = ['q', 'status', 'source', 'assigned_to', 'due'] as const;
const PANEL_FILTERS = ['source', 'assigned_to', 'due'] as const;

type StatusTab = LeadStatus | 'all';

const isStatus = (value: string): value is LeadStatus => (LEAD_STATUSES as readonly string[]).includes(value);
const isSource = (value: string): value is LeadSource => (LEAD_SOURCES as readonly string[]).includes(value);

export function LeadsPage() {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const url = useListUrl(FILTERS);
  const { values } = url;
  const [params, setParams] = useSearchParams();
  const status: StatusTab = isStatus(values.status) ? values.status : 'all';
  const source = isSource(values.source) ? values.source : '';
  const due = values.due === 'true';
  const mayWrite = can('crm.write');
  usePageTitle(t('crm.leads.title'));

  const leads = useLeads({ q: values.q, status: status === 'all' ? '' : status, source, assigned_to: values.assigned_to, due, limit: url.limit, offset: url.offset });
  const filtered = url.count(FILTERS) > 0;

  // The form opens from the address, so the customer file (and a bookmark) can lead straight to it.
  const creating = mayWrite && params.get('new') === '1';
  const forPersonId = creating ? (params.get('person_id') ?? undefined) : undefined;
  const forPerson = usePerson(forPersonId);
  const setCreating = (open: boolean) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (open) next.set('new', '1');
        else {
          next.delete('new');
          next.delete('person_id');
        }
        return next;
      },
      { replace: true },
    );

  const columns: Column<Lead>[] = [
    {
      key: 'name',
      header: t('common.name'),
      primary: true,
      render: (lead) => (
        <span className="crm-cell-stack">
          <span>{lead.full_name}</span>
          {lead.phone ? (
            <span className="bv-muted">
              <Ltr>{lead.phone}</Ltr>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'interest',
      header: t('crm.lead.interest'),
      render: (lead) => (
        <span className="crm-cell-stack">
          <span>{tripTitle(lead) || (lead.interest_kind ? t(`crm.interest.${lead.interest_kind}`) : '—')}</span>
          {lead.interest_detail ? <span className="bv-muted">{lead.interest_detail}</span> : null}
        </span>
      ),
    },
    { key: 'status', header: t('common.status'), render: (lead) => <LeadStatusPill status={lead.status} /> },
    { key: 'next_action_at', header: t('crm.lead.next_action'), render: (lead) => <NextAction lead={lead} /> },
    { key: 'assigned_to_name', header: t('crm.lead.assigned_to'), hideOnNarrow: true, render: (lead) => lead.assigned_to_name ?? '—' },
    { key: 'source', header: t('crm.field.source'), hideOnNarrow: true, render: (lead) => t(enumKey('lead_source', lead.source)) },
  ];

  const newButton = (variant: 'primary' | 'secondary') =>
    mayWrite ? (
      <Button variant={variant} icon="add" onClick={() => setCreating(true)}>
        {t('crm.leads.new')}
      </Button>
    ) : undefined;

  return (
    <>
      <PageHeader title={t('crm.leads.title')} subtitle={leads.data ? t('crm.leads.count', { count: leads.data.total }) : t('crm.leads.subtitle')} actions={newButton('primary')}>
        <div className="crm-toolbar">
          <div className="crm-toolbar__search">
            <SearchInput value={values.q} onChange={(q) => url.set({ q })} placeholder={t('crm.leads.search')} aria-label={t('crm.leads.search')} autoFocus={DESK} />
          </div>
          <Switch checked={values.assigned_to === user.id} onChange={(mine) => url.set({ assigned_to: mine ? user.id : null })} label={t('crm.leads.mine')} />
          <Switch checked={due} onChange={(next) => url.set({ due: next ? 'true' : null })} label={t('crm.leads.due')} />
        </div>
        <div className="crm-filters">
          <Field label={t('crm.field.source')}>
            <Select<LeadSource> value={source} onChange={(next) => url.set({ source: next })} placeholder={t('common.all')} options={LEAD_SOURCES.map((value) => ({ value, label: t(enumKey('lead_source', value)) }))} />
          </Field>
          <Field label={t('crm.lead.assigned_to')}>
            <ColleagueSelect value={values.assigned_to} onChange={(userId) => url.set({ assigned_to: userId })} placeholder={t('common.all')} />
          </Field>
          {url.count(PANEL_FILTERS) > 0 ? (
            <Button variant="ghost" icon="reset" onClick={() => url.set({ source: null, assigned_to: null, due: null })}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <Tabs<StatusTab>
        aria-label={t('crm.leads.by_status')}
        idBase="crm-leads"
        value={status}
        onChange={(next) => url.set({ status: next === 'all' ? null : next })}
        tabs={[{ id: 'all', label: t('common.all') }, ...LEAD_STATUSES.map((value) => ({ id: value, label: t(enumKey('lead_status', value)) }))]}
      />
      <TabPanel idBase="crm-leads" id={status} value={status}>
        <QueryState
          query={leads}
          isEmpty={(list) => list.total === 0 && !filtered}
          empty={<EmptyState icon="lead" title={t('crm.leads.empty')} description={mayWrite ? t('crm.leads.empty_hint') : undefined} action={newButton('secondary')} />}
        >
          {(list) => (
            <Card padding="none" footer={<Pagination total={list.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} />}>
              <Table
                caption={t('crm.leads.title')}
                columns={columns}
                rows={list.items}
                rowKey={(lead) => lead.id}
                loading={leads.isFetching}
                onRowClick={(lead) => navigate(`/leads/${lead.id}`)}
                empty={<EmptyState compact icon="search" title={t('common.no_results')} description={t('crm.leads.no_match')} />}
              />
            </Card>
          )}
        </QueryState>
      </TabPanel>

      {creating && (forPersonId === undefined || !forPerson.isPending) ? (
        <LeadForm
          lead={null}
          person={forPerson.data ?? null}
          onClose={() => setCreating(false)}
          onSaved={(saved) => navigate(`/leads/${saved.id}`, { replace: true })}
        />
      ) : null}
    </>
  );
}
