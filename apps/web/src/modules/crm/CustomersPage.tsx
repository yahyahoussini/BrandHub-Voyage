// /customers: the agency's persons, searched as you type and filtered by what GET /persons offers.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, DateText, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Segmented, Select, Table, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { SEXES, usePersons, type Person, type Sex } from './data';
import { CountrySelect, DESK, FilterText, Ltr, PersonNames } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './crm.css';

const FILTERS = ['q', 'sex', 'city', 'nationality', 'source', 'branch_id', 'consent', 'archived'] as const;
const PANEL_FILTERS = ['sex', 'city', 'nationality', 'source', 'branch_id', 'consent'] as const;

export function CustomersPage() {
  const { t } = useI18n();
  const { can, branches } = useAuth();
  const navigate = useNavigate();
  const url = useListUrl(FILTERS);
  const { values } = url;
  const archived = values.archived === 'true';
  const panelCount = url.count(PANEL_FILTERS);
  const [panelOpen, setPanelOpen] = useState(panelCount > 0);
  const mayWrite = can('crm.write');
  usePageTitle(t('crm.customers.title'));

  const persons = usePersons({
    q: values.q,
    is_archived: archived,
    sex: values.sex === 'M' || values.sex === 'F' ? values.sex : '',
    city: values.city,
    nationality: values.nationality.length === 3 ? values.nationality : '',
    source: values.source,
    branch_id: values.branch_id,
    marketing_consent: values.consent === 'true' || values.consent === 'false' ? values.consent : '',
    limit: url.limit,
    offset: url.offset,
  });
  const filtered = url.count(FILTERS) > 0;

  const columns: Column<Person>[] = [
    { key: 'name', header: t('common.name'), primary: true, render: (person) => <PersonNames person={person} /> },
    { key: 'phone', header: t('common.phone'), render: (person) => <Ltr>{person.phone}</Ltr> },
    { key: 'cin', header: t('crm.field.cin'), render: (person) => <Ltr>{person.cin}</Ltr> },
    { key: 'city', header: t('common.city'), hideOnNarrow: true },
    { key: 'birth_date', header: t('crm.field.birth_date'), hideOnNarrow: true, render: (person) => <DateText value={person.birth_date} format="short" /> },
  ];

  return (
    <>
      <PageHeader
        title={t('crm.customers.title')}
        subtitle={persons.data ? t('crm.customers.count', { count: persons.data.total }) : t('crm.customers.subtitle')}
        actions={
          <>
            <Button icon="spreadsheet" to="/customers/import">
              {t('crm.import.action')}
            </Button>
            {mayWrite ? (
              <Button variant="primary" icon="user-add" to="/customers/new">
                {t('crm.customers.new')}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="crm-toolbar">
          <div className="crm-toolbar__search">
            <SearchInput value={values.q} onChange={(q) => url.set({ q })} placeholder={t('crm.customers.search')} aria-label={t('crm.customers.search')} autoFocus={DESK} />
          </div>
          <Segmented<'active' | 'archived'>
            aria-label={t('common.status')}
            size="sm"
            value={archived ? 'archived' : 'active'}
            onChange={(next) => url.set({ archived: next === 'archived' ? 'true' : null })}
            options={[
              { value: 'active', label: t('crm.filter.active') },
              { value: 'archived', label: t('crm.filter.archived') },
            ]}
          />
          <Button icon="filter" aria-expanded={panelOpen} aria-controls="crm-customers-filters" onClick={() => setPanelOpen((open) => !open)}>
            {t('common.filters')}
            {panelCount > 0 ? <Badge tone="info">{panelCount}</Badge> : null}
          </Button>
        </div>
      </PageHeader>

      {panelOpen ? (
        <Card id="crm-customers-filters" padding="sm">
          <div className="crm-filters">
            <Field label={t('crm.field.sex')}>
              <Select<Sex> value={values.sex === 'M' || values.sex === 'F' ? values.sex : ''} onChange={(sex) => url.set({ sex })} placeholder={t('common.all')} options={SEXES.map((value) => ({ value, label: t(`crm.sex.${value}`) }))} />
            </Field>
            <Field label={t('common.city')}>
              <FilterText value={values.city} onCommit={(city) => url.set({ city })} maxLength={100} />
            </Field>
            <Field label={t('crm.field.nationality')}>
              <CountrySelect optional value={values.nationality} onChange={(nationality) => url.set({ nationality })} />
            </Field>
            <Field label={t('crm.field.source')}>
              <FilterText value={values.source} onCommit={(source) => url.set({ source })} maxLength={60} />
            </Field>
            {branches.length > 1 ? (
              <Field label={t('common.branch')}>
                <Select value={values.branch_id} onChange={(branch_id) => url.set({ branch_id })} placeholder={t('common.all')} options={branches.map((branch) => ({ value: branch.id, label: branch.name }))} />
              </Field>
            ) : null}
            <Field label={t('crm.field.marketing_consent')}>
              <Select<'true' | 'false'>
                value={values.consent === 'true' || values.consent === 'false' ? values.consent : ''}
                onChange={(consent) => url.set({ consent })}
                placeholder={t('common.all')}
                options={[
                  { value: 'true', label: t('crm.filter.consent_yes') },
                  { value: 'false', label: t('crm.filter.consent_no') },
                ]}
              />
            </Field>
            {panelCount > 0 ? (
              <Button variant="ghost" icon="reset" onClick={() => url.set({ sex: null, city: null, nationality: null, source: null, branch_id: null, consent: null })}>
                {t('common.reset')}
              </Button>
            ) : null}
          </div>
        </Card>
      ) : null}

      <QueryState
        query={persons}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="users"
            title={t('crm.customers.empty')}
            description={mayWrite ? t('crm.customers.empty_hint') : undefined}
            action={
              mayWrite ? (
                <Button icon="user-add" to="/customers/new">
                  {t('crm.customers.new')}
                </Button>
              ) : undefined
            }
          />
        }
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} />}>
            <Table
              caption={t('crm.customers.title')}
              columns={columns}
              rows={list.items}
              rowKey={(person) => person.id}
              loading={persons.isFetching}
              onRowClick={(person) => navigate(`/customers/${person.id}`)}
              empty={<EmptyState compact icon="search" title={t('common.no_results')} description={t('crm.customers.no_match')} />}
            />
          </Card>
        )}
      </QueryState>
    </>
  );
}
