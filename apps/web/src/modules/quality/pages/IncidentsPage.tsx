// /quality/incidents — what went wrong before, during or after a trip: record it, hand it to someone, follow it,
// say how it was resolved and close it. The incident opened is kept in the address (?id=…), so a link reaches it.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { INCIDENT_CATEGORIES, INCIDENT_SEVERITIES, type IncidentCategory, type IncidentSeverity } from '@voyage/shared';
import { Button, Card, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Segmented, Select, Table, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useUserDirectory } from '../data/common';
import { INCIDENT_STATUSES, useIncidents, type Incident, type IncidentFilters, type IncidentStatus } from '../data/incidents';
import { IncidentMoment } from '../parts/moment';
import { IncidentStatusPill, SeverityPill } from '../parts/pills';
import { DepartureFilter } from '../parts/pickers';
import { IncidentDrawer } from './incidents/IncidentDrawer';
import { IncidentForm } from './incidents/IncidentForm';
import '../quality.css';

const PAGE_SIZE = 25;
type Activity = 'true' | 'false' | 'all';
const ACTIVITIES: readonly Activity[] = ['true', 'false', 'all'];

export function IncidentsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const departureId = params.get('departure_id') ?? '';
  const mayWrite = can('quality.write');
  const mayPickDeparture = can('departures.read');
  const [editing, setEditing] = useState<Incident | 'new' | null>(null);
  const [filters, setFilters] = useState<Omit<IncidentFilters, 'departure_id'>>({
    q: '',
    active: 'true',
    status: '',
    severity: '',
    category: '',
    assigned_to: '',
    limit: PAGE_SIZE,
    offset: 0,
  });
  const incidents = useIncidents({ ...filters, departure_id: departureId });
  const users = useUserDirectory();
  usePageTitle(t('quality.incidents.title'));

  const change = (patch: Partial<IncidentFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  const setAddress = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(name);
      else next.set(name, value);
    }
    setParams(next, { replace: true });
  };
  const filtered = filters.q !== '' || filters.status !== '' || filters.severity !== '' || filters.category !== '' || filters.assigned_to !== '' || departureId !== '';

  const columns: Column<Incident>[] = [
    { key: 'occurred_at', header: t('quality.incidents.occurred_at'), render: (incident) => <IncidentMoment day={incident.occurred_on} time={incident.occurred_time} /> },
    {
      key: 'title',
      header: t('quality.incidents.incident'),
      primary: true,
      render: (incident) => (
        <>
          <span dir="ltr">{incident.ref}</span> · {incident.title}
          <span className="quality-sub">
            {[t(enumKey('incident_category', incident.category)), incident.departure_code, incident.booking_ref, incident.supplier_name].filter(Boolean).join(' · ')}
          </span>
        </>
      ),
    },
    { key: 'severity', header: t('quality.incidents.severity'), render: (incident) => <SeverityPill severity={incident.severity} /> },
    { key: 'status', header: t('common.status'), render: (incident) => <IncidentStatusPill status={incident.status} /> },
    { key: 'assigned_to', header: t('quality.incidents.assigned_to'), hideOnNarrow: true, render: (incident) => incident.assigned_to_name ?? <span className="bv-muted">{t('quality.incidents.nobody')}</span> },
  ];

  return (
    <>
      <PageHeader
        title={t('quality.incidents.title')}
        subtitle={t('quality.incidents.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setEditing('new')}>
              {t('quality.incidents.add')}
            </Button>
          ) : undefined
        }
      />
      <div className="bv-stack">
        <Card>
          <div className="quality-filters">
            <div className="quality-filters__wide">
              <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('quality.incidents.search')} aria-label={t('quality.incidents.search')} />
            </div>
            <Field label={t('quality.incidents.followed')} group>
              <Segmented<Activity>
                size="sm"
                value={filters.active === '' ? 'all' : filters.active}
                onChange={(next) => change({ active: next === 'all' ? '' : next, status: '' })}
                options={ACTIVITIES.map((value) => ({ value, label: t(`quality.incidents.active_${value}`) }))}
              />
            </Field>
            <Field label={t('common.status')}>
              <Select<IncidentStatus>
                value={filters.status}
                placeholder={t('quality.incidents.all_statuses')}
                onChange={(status) => change({ status, active: '' })}
                options={INCIDENT_STATUSES.map((value) => ({ value, label: t(`quality.incident_status.${value}`) }))}
              />
            </Field>
            <Field label={t('quality.incidents.severity')}>
              <Select<IncidentSeverity>
                value={filters.severity}
                placeholder={t('quality.incidents.all_severities')}
                onChange={(severity) => change({ severity })}
                options={INCIDENT_SEVERITIES.map((value) => ({ value, label: t(enumKey('incident_severity', value)) }))}
              />
            </Field>
            <Field label={t('quality.incidents.category')}>
              <Select<IncidentCategory>
                value={filters.category}
                placeholder={t('quality.incidents.all_categories')}
                onChange={(category) => change({ category })}
                options={INCIDENT_CATEGORIES.map((value) => ({ value, label: t(enumKey('incident_category', value)) }))}
              />
            </Field>
            <Field label={t('quality.incidents.assigned_to')}>
              <Select
                value={filters.assigned_to}
                placeholder={t('quality.incidents.all_assignees')}
                onChange={(assigned_to) => change({ assigned_to })}
                options={(users.data ?? []).map((user) => ({ value: user.id, label: user.full_name }))}
              />
            </Field>
            {mayPickDeparture ? (
              <Field label={t('quality.departure')}>
                <DepartureFilter departureId={departureId} onChange={(id) => { setAddress({ departure_id: id }); change({}); }} />
              </Field>
            ) : null}
          </div>
        </Card>
        <QueryState
          query={incidents}
          isEmpty={(list) => list.total === 0 && !filtered && filters.active === ''}
          empty={<EmptyState icon="incident" title={t('quality.incidents.empty_title')} description={t('quality.incidents.empty_text')} />}
        >
          {(list) => (
            <Card
              padding="none"
              footer={
                <div className="bv-row bv-row--between">
                  <p className="quality-note">{t('quality.incidents.count', { count: list.total })}</p>
                  <Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />
                </div>
              }
            >
              <Table
                caption={t('quality.incidents.title')}
                columns={columns}
                rows={list.items}
                rowKey={(incident) => incident.id}
                loading={incidents.isFetching}
                empty={filtered || filters.active !== '' ? t('quality.no_match') : t('quality.incidents.empty_title')}
                onRowClick={(incident) => setAddress({ id: incident.id })}
              />
            </Card>
          )}
        </QueryState>
      </div>

      <IncidentDrawer
        id={openId}
        onClose={() => setAddress({ id: null })}
        onEdit={(incident) => {
          setAddress({ id: null });
          setEditing(incident);
        }}
      />
      {editing !== null ? (
        <IncidentForm
          key={editing === 'new' ? 'new' : editing.id}
          incident={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => setAddress({ id: saved.id })}
        />
      ) : null}
    </>
  );
}
