// /suppliers — airlines, hotels, the Saudi Umrah companies, ground agents, visa services… with their kind and
// their contact. Filters live in the address so a list can be shared and the back button returns to it.
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { SUPPLIER_KINDS, type SupplierKind } from '@voyage/shared';
import { Badge, Button, Card, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Select, Table, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { SupplierDialog } from './SupplierDialog';
import { useSuppliers, type Supplier, type SupplierFilters } from './data';
import { PAGE_SIZES, countryName, readPage, readState, withFilters } from './lib';
import { ArchivedPill, StateSelect } from './parts';
import './catalogue.css';

const isKind = (value: string | null): value is SupplierKind => (SUPPLIER_KINDS as readonly string[]).includes(value ?? '');

export function SuppliersPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind');
  const filters: SupplierFilters = { q: params.get('q') ?? '', kind: isKind(kind) ? kind : '', state: readState(params), ...readPage(params) };
  const suppliers = useSuppliers(filters);
  const mayWrite = can('catalogue.write');
  const [creating, setCreating] = useState(false);
  usePageTitle(t('catalogue.suppliers.title'));

  const set = (patch: Record<string, string | number>) => setParams(withFilters(params, patch), { replace: true });
  const filtered = filters.q !== '' || filters.kind !== '' || filters.state !== 'active';

  const columns: Column<Supplier>[] = [
    {
      key: 'name',
      header: t('catalogue.supplier.one'),
      primary: true,
      render: (row) => (
        <span className="catalogue-name">
          <span className="catalogue-name__title">{row.name}</span>
          {row.legal_name || row.iata_code ? (
            <span className="catalogue-name__meta">
              {row.legal_name}
              {row.legal_name && row.iata_code ? ' · ' : ''}
              {row.iata_code ? <span dir="ltr">{row.iata_code}</span> : null}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'kind', header: t('common.type'), render: (row) => <Badge tone="supplier">{t(enumKey('supplier_kind', row.kind))}</Badge> },
    {
      key: 'city',
      header: t('catalogue.col.place'),
      hideOnNarrow: true,
      render: (row) => [row.city, countryName(row.country, lang)].filter(Boolean).join(', ') || <span className="bv-muted">—</span>,
    },
    {
      key: 'contact',
      header: t('catalogue.supplier.contact'),
      render: (row) =>
        row.contact_name || row.phone || row.email ? (
          <span className="catalogue-name">
            {row.contact_name ? <span>{row.contact_name}</span> : null}
            {row.phone ? (
              <span className="catalogue-name__meta" dir="ltr">
                {row.phone}
              </span>
            ) : null}
            {row.email ? (
              <span className="catalogue-name__meta" dir="ltr">
                {row.email}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="bv-muted">—</span>
        ),
    },
    { key: 'default_currency', header: t('common.currency'), hideOnNarrow: true, render: (row) => <span dir="ltr">{row.default_currency}</span> },
    { key: 'is_active', header: t('common.status'), render: (row) => (row.is_active ? <span>{t('common.active')}</span> : <ArchivedPill />) },
  ];

  return (
    <>
      <PageHeader
        title={t('catalogue.suppliers.title')}
        subtitle={suppliers.data ? t('catalogue.suppliers.count', { count: suppliers.data.total }) : t('catalogue.suppliers.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setCreating(true)}>
              {t('catalogue.supplier.new')}
            </Button>
          ) : null
        }
      >
        <div className="catalogue-filters" role="search" aria-label={t('common.filters')}>
          <Field label={t('common.search')} hideLabel className="catalogue-filters__search">
            <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('catalogue.suppliers.search')} />
          </Field>
          <Field label={t('common.type')} hideLabel>
            <Select<SupplierKind>
              value={filters.kind}
              onChange={(value) => set({ kind: value })}
              placeholder={t('catalogue.filter.all_kinds')}
              options={SUPPLIER_KINDS.map((value) => ({ value, label: t(enumKey('supplier_kind', value)) }))}
              aria-label={t('common.type')}
            />
          </Field>
          <Field label={t('catalogue.state')} hideLabel>
            <StateSelect value={filters.state} onChange={(state) => set({ state })} />
          </Field>
          {filtered ? (
            <Button variant="ghost" icon="reset" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <QueryState
        query={suppliers}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="supplier"
            title={t('catalogue.suppliers.empty')}
            description={mayWrite ? t('catalogue.suppliers.empty_hint') : undefined}
            action={
              mayWrite ? (
                <Button icon="add" onClick={() => setCreating(true)}>
                  {t('catalogue.supplier.new')}
                </Button>
              ) : undefined
            }
          />
        }
      >
        {(list) => (
          <Card
            padding="none"
            footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => set({ offset })} pageSizes={PAGE_SIZES} onLimitChange={(limit) => set({ limit })} />}
          >
            <Table
              caption={t('catalogue.suppliers.title')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.id}
              loading={suppliers.isFetching}
              onRowClick={(row) => navigate(`/suppliers/${row.id}`)}
              empty={<EmptyState compact icon="search" title={t('catalogue.no_match')} description={t('catalogue.no_match_hint')} />}
            />
          </Card>
        )}
      </QueryState>

      {creating ? <SupplierDialog supplier={null} onClose={() => setCreating(false)} onSaved={(saved) => navigate(`/suppliers/${saved.id}`)} /> : null}
    </>
  );
}
