// /contracts — every contract with a supplier: the season's Nusuk contract with the Saudi Umrah company (without it no Umrah
// visa can be requested), hotel allotments, seat blocks… Filters live in the address; "in force on" answers the question
// asked before every departure: which contract covers that day?
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { SUPPLIER_CONTRACT_KINDS, type SupplierContractKind } from '@voyage/shared';
import { Button, Card, DateInput, DateText, EmptyState, Field, Icon, Money, PageHeader, Pagination, QueryState, SearchInput, Select, StatusPill, Table, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { ContractDialog } from './ContractDialog';
import { CONTRACT_STATUSES, useContracts, type Contract, type ContractFilters, type ContractStatus } from './data';
import { CONTRACT_ICON, CONTRACT_TONE, PAGE_SIZES, isContractStatus, isDay, isId, readPage, withFilters } from './lib';
import { SupplierFilter } from './parts';
import './catalogue.css';

const isKind = (value: string | null): value is SupplierContractKind => (SUPPLIER_CONTRACT_KINDS as readonly string[]).includes(value ?? '');

export function ContractsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind');
  const status = params.get('status');
  const supplierId = params.get('supplier_id');
  const validOn = params.get('valid_on');
  const filters: ContractFilters = {
    q: params.get('q') ?? '',
    supplier_id: isId(supplierId) ? supplierId : '',
    kind: isKind(kind) ? kind : '',
    status: isContractStatus(status) ? status : '',
    valid_on: isDay(validOn) ? validOn : '',
    ...readPage(params),
  };
  const contracts = useContracts(filters);
  const mayWrite = can('catalogue.write');
  const [dialog, setDialog] = useState<{ contract: Contract | null } | null>(null);
  usePageTitle(t('catalogue.contracts.title'));

  const set = (patch: Record<string, string | number>) => setParams(withFilters(params, patch), { replace: true });
  const filtered = filters.q !== '' || filters.supplier_id !== '' || filters.kind !== '' || filters.status !== '' || filters.valid_on !== '';

  const columns: Column<Contract>[] = [
    {
      key: 'kind',
      header: t('catalogue.contract.one'),
      primary: true,
      render: (row) => (
        <span className="catalogue-name">
          <span className="catalogue-name__title">{t(enumKey('supplier_contract_kind', row.kind))}</span>
          {row.reference || row.season_label ? <span className="catalogue-name__meta">{[row.reference, row.season_label].filter(Boolean).join(' · ')}</span> : null}
        </span>
      ),
    },
    {
      key: 'supplier_name',
      header: t('catalogue.supplier.one'),
      render: (row) => (
        <span className="catalogue-name">
          <span>{row.supplier_name}</span>
          <span className="catalogue-name__meta">{t(enumKey('supplier_kind', row.supplier_kind))}</span>
        </span>
      ),
    },
    {
      key: 'period',
      header: t('catalogue.contract.period'),
      render: (row) =>
        row.starts_on || row.ends_on ? (
          <span className="catalogue-name">
            <span className="bv-nowrap">
              <DateText value={row.starts_on} /> → <DateText value={row.ends_on} />
            </span>
            {row.status === 'active' ? (
              <span className="catalogue-name__meta">
                <Icon name={row.is_valid_today ? 'calendar-check' : 'calendar-clock'} size={14} /> {t(row.is_valid_today ? 'catalogue.contract.valid_today' : 'catalogue.contract.not_valid_today')}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="bv-muted">{t('catalogue.contract.no_dates')}</span>
        ),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (row) => (
        <StatusPill tone={CONTRACT_TONE[row.status]} icon={CONTRACT_ICON[row.status]}>
          {t(`catalogue.contract_status.${row.status}`)}
        </StatusPill>
      ),
    },
    {
      key: 'total_minor',
      header: t('catalogue.contract.total'),
      numeric: true,
      hideOnNarrow: true,
      render: (row) =>
        row.total_minor === null ? (
          <span className="bv-muted">—</span>
        ) : (
          <span className="catalogue-name">
            <Money minor={row.total_minor} currency={row.currency} />
            {row.deposit_minor !== null ? (
              <span className="catalogue-name__meta">
                {t('common.deposit')} <Money minor={row.deposit_minor} currency={row.currency} />
              </span>
            ) : null}
          </span>
        ),
    },
    {
      key: 'attachment_id',
      header: t('catalogue.contract.file'),
      hideOnNarrow: true,
      align: 'center',
      render: (row) => (row.attachment_id ? <Icon name="file-check" label={t('catalogue.contract.file_attached')} /> : <span className="bv-muted">—</span>),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('catalogue.contracts.title')}
        subtitle={contracts.data ? t('catalogue.contracts.count', { count: contracts.data.total }) : t('catalogue.contracts.subtitle')}
        actions={
          mayWrite ? (
            <Button variant="primary" icon="add" onClick={() => setDialog({ contract: null })}>
              {t('catalogue.contract.new')}
            </Button>
          ) : null
        }
      >
        <div className="catalogue-filters" role="search" aria-label={t('common.filters')}>
          <Field label={t('common.search')} hideLabel className="catalogue-filters__search">
            <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('catalogue.contracts.search')} />
          </Field>
          <Field label={t('catalogue.supplier.one')} hideLabel className="catalogue-filters__supplier">
            <SupplierFilter supplierId={filters.supplier_id} onChange={(supplier_id) => set({ supplier_id })} />
          </Field>
          <Field label={t('common.type')} hideLabel>
            <Select<SupplierContractKind>
              value={filters.kind}
              onChange={(value) => set({ kind: value })}
              placeholder={t('catalogue.filter.all_kinds')}
              options={SUPPLIER_CONTRACT_KINDS.map((value) => ({ value, label: t(enumKey('supplier_contract_kind', value)) }))}
              aria-label={t('common.type')}
            />
          </Field>
          <Field label={t('common.status')} hideLabel>
            <Select<ContractStatus>
              value={filters.status}
              onChange={(value) => set({ status: value })}
              placeholder={t('catalogue.filter.all_statuses')}
              options={CONTRACT_STATUSES.map((value) => ({ value, label: t(`catalogue.contract_status.${value}`) }))}
              aria-label={t('common.status')}
            />
          </Field>
          <Field label={t('catalogue.contracts.valid_on')}>
            <DateInput value={filters.valid_on} onChange={(day) => set({ valid_on: day })} />
          </Field>
          {filtered ? (
            <Button variant="ghost" icon="reset" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              {t('common.reset')}
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <QueryState
        query={contracts}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={
          <EmptyState
            icon="contract"
            title={t('catalogue.contracts.empty')}
            description={mayWrite ? t('catalogue.contracts.empty_hint') : undefined}
            action={
              mayWrite ? (
                <Button icon="add" onClick={() => setDialog({ contract: null })}>
                  {t('catalogue.contract.new')}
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
              caption={t('catalogue.contracts.title')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.id}
              loading={contracts.isFetching}
              // A writer opens the contract's form; a reader opens its supplier, where the contract is listed.
              onRowClick={(row) => (mayWrite ? setDialog({ contract: row }) : navigate(`/suppliers/${row.supplier_id}`))}
              empty={<EmptyState compact icon="search" title={t('catalogue.no_match')} description={t('catalogue.no_match_hint')} />}
            />
          </Card>
        )}
      </QueryState>

      {dialog ? (
        <ContractDialog
          contract={dialog.contract}
          supplier={dialog.contract ? { id: dialog.contract.supplier_id, name: dialog.contract.supplier_name, kind: dialog.contract.supplier_kind } : null}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  );
}
