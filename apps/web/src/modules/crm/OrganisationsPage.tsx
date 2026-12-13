// /organisations: the companies, associations and schools that buy for a group.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Segmented, Select, Table, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { OrganisationForm } from './OrganisationForm';
import { ORGANISATION_KINDS, isOrganisationKind, useOrganisations, type Organisation, type OrganisationKind } from './organisationsData';
import { DESK, FilterText, Ltr } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './crm.css';

const FILTERS = ['q', 'kind', 'city', 'archived'] as const;

export function OrganisationsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const url = useListUrl(FILTERS);
  const { values } = url;
  const archived = values.archived === 'true';
  const kind = isOrganisationKind(values.kind) ? values.kind : '';
  const mayWrite = can('crm.write');
  const [creating, setCreating] = useState(false);
  usePageTitle(t('crm.organisations.title'));

  const organisations = useOrganisations({ q: values.q, kind, city: values.city, is_archived: archived, limit: url.limit, offset: url.offset });
  const filtered = url.count(FILTERS) > 0;

  const columns: Column<Organisation>[] = [
    { key: 'name', header: t('common.name'), primary: true },
    { key: 'kind', header: t('common.type'), render: (organisation) => t(`crm.organisation.kind.${organisation.kind}`) },
    { key: 'city', header: t('common.city'), hideOnNarrow: true },
    { key: 'contact_name', header: t('crm.organisation.contact_name'), hideOnNarrow: true },
    { key: 'phone', header: t('common.phone'), render: (organisation) => <Ltr>{organisation.phone}</Ltr> },
    { key: 'ice', header: t('crm.organisation.ice'), hideOnNarrow: true, render: (organisation) => <Ltr>{organisation.ice}</Ltr> },
  ];

  const newButton = (variant: 'primary' | 'secondary') =>
    mayWrite ? (
      <Button variant={variant} icon="add" onClick={() => setCreating(true)}>
        {t('crm.organisations.new')}
      </Button>
    ) : undefined;

  return (
    <>
      <PageHeader title={t('crm.organisations.title')} subtitle={organisations.data ? t('crm.organisations.count', { count: organisations.data.total }) : t('crm.organisations.subtitle')} actions={newButton('primary')}>
        <div className="crm-toolbar">
          <div className="crm-toolbar__search">
            <SearchInput value={values.q} onChange={(q) => url.set({ q })} placeholder={t('crm.organisations.search')} aria-label={t('crm.organisations.search')} autoFocus={DESK} />
          </div>
          <Segmented<'active' | 'archived'>
            aria-label={t('common.status')}
            size="sm"
            value={archived ? 'archived' : 'active'}
            onChange={(next) => url.set({ archived: next === 'archived' ? 'true' : null })}
            options={[
              { value: 'active', label: t('crm.organisations.active') },
              { value: 'archived', label: t('crm.organisations.archived') },
            ]}
          />
        </div>
        <div className="crm-filters">
          <Field label={t('common.type')}>
            <Select<OrganisationKind> value={kind} onChange={(next) => url.set({ kind: next })} placeholder={t('common.all')} options={ORGANISATION_KINDS.map((value) => ({ value, label: t(`crm.organisation.kind.${value}`) }))} />
          </Field>
          <Field label={t('common.city')}>
            <FilterText value={values.city} onCommit={(city) => url.set({ city })} maxLength={100} />
          </Field>
          {kind !== '' || values.city !== '' ? (
            <Button variant="ghost" icon="reset" onClick={() => url.set({ kind: null, city: null })}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <QueryState
        query={organisations}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={<EmptyState icon="organisation" title={t('crm.organisations.empty')} description={mayWrite ? t('crm.organisations.empty_hint') : undefined} action={newButton('secondary')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} />}>
            <Table
              caption={t('crm.organisations.title')}
              columns={columns}
              rows={list.items}
              rowKey={(organisation) => organisation.id}
              loading={organisations.isFetching}
              onRowClick={(organisation) => navigate(`/organisations/${organisation.id}`)}
              empty={<EmptyState compact icon="search" title={t('common.no_results')} description={t('crm.organisations.no_match')} />}
            />
          </Card>
        )}
      </QueryState>

      {creating ? (
        <OrganisationForm
          organisation={null}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false);
            navigate(`/organisations/${saved.id}`);
          }}
        />
      ) : null}
    </>
  );
}
