// "Relevés": the statements drawn up for each beneficiary — drafts to pay, paid ones, void ones — and what each holds.
import { useState } from 'react';
import {
  AppLink,
  Button,
  Card,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  Field,
  Money,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  StatusPill,
  Table,
  useI18n,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { SETTLEMENT_STATUSES, useSettlement, useSettlements, type Direction, type Entry, type Settlement, type SettlementFilters, type SettlementStatus } from './data';
import { PayDialog, VoidDialog } from './dialogs';
import { SETTLEMENT_ICON, SETTLEMENT_TONE } from './lib';

const PAGE_SIZE = 25;

export function SettlementsTab() {
  const { t } = useI18n();
  const { can } = useAuth();
  const mayManage = can('commissions.manage');
  const [filters, setFilters] = useState<SettlementFilters>({ q: '', direction: '', status: '', limit: PAGE_SIZE, offset: 0 });
  const settlements = useSettlements(filters);
  const [opened, setOpened] = useState<string | null>(null);
  const [paying, setPaying] = useState<Settlement | null>(null);
  const [voiding, setVoiding] = useState<Settlement | null>(null);
  const set = (patch: Partial<SettlementFilters>) => setFilters((before) => ({ ...before, offset: 0, ...patch }));
  const filtered = filters.q !== '' || filters.direction !== '' || filters.status !== '';

  const columns: Column<Settlement>[] = [
    {
      key: 'number',
      header: t('commissions.col.settlement'),
      primary: true,
      render: (row) => (
        <span className="commissions-name">
          <span dir="ltr" className="commissions-name__main">
            {row.number}
          </span>
          <span className="bv-muted">
            <DateText value={row.created_at} />
          </span>
        </span>
      ),
    },
    {
      key: 'earner',
      header: t('commissions.col.beneficiary'),
      render: (row) => (
        <span className="commissions-name">
          <span>{row.earner_name ?? '—'}</span>
          <span className="bv-muted">
            {t(`commissions.earner.${row.earner_kind}`)} · {t(`commissions.direction.${row.direction}`)}
          </span>
        </span>
      ),
    },
    { key: 'entries', header: t('commissions.col.lines'), numeric: true, hideOnNarrow: true, render: (row) => <span className="bv-num">{row.entries_count}</span> },
    { key: 'total', header: t('common.total'), numeric: true, render: (row) => (row.status === 'void' ? <span className="bv-muted">—</span> : <Money minor={row.total_minor} currency={row.currency ?? undefined} strong />) },
    {
      key: 'status',
      header: t('common.status'),
      render: (row) => (
        <span className="commissions-name">
          <StatusPill tone={SETTLEMENT_TONE[row.status]} icon={SETTLEMENT_ICON[row.status]}>
            {t(`commissions.settlement_status.${row.status}`)}
          </StatusPill>
          {row.status === 'paid' && row.paid_on ? (
            <span className="bv-muted">
              <DateText value={row.paid_on} /> · {row.method ? t(`commissions.method.${row.method}`) : ''}
            </span>
          ) : null}
        </span>
      ),
    },
    ...(mayManage
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            hideLabelOnNarrow: true,
            align: 'end',
            render: (row) => (
              <span className="bv-row bv-row--end" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                {row.status === 'draft' ? (
                  <Button size="sm" icon="payment" onClick={() => setPaying(row)}>
                    {t(row.direction === 'payable' ? 'commissions.pay.action_payable' : 'commissions.pay.action_receivable')}
                  </Button>
                ) : null}
                {row.status !== 'void' ? (
                  <Button size="sm" variant="ghost" icon="block" onClick={() => setVoiding(row)}>
                    {t('commissions.void.action')}
                  </Button>
                ) : null}
              </span>
            ),
          },
        ] satisfies Column<Settlement>[])
      : []),
  ];

  return (
    <div className="bv-stack">
      <div className="commissions-filters" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('commissions.settlements.search')} />
        </Field>
        <Field label={t('commissions.col.direction')} hideLabel>
          <Select<Direction>
            value={filters.direction}
            onChange={(direction) => set({ direction })}
            placeholder={t('commissions.filter.all_directions')}
            options={(['payable', 'receivable'] as const).map((value) => ({ value, label: t(`commissions.direction.${value}`) }))}
            aria-label={t('commissions.col.direction')}
          />
        </Field>
        <Field label={t('common.status')} hideLabel>
          <Select<SettlementStatus>
            value={filters.status}
            onChange={(status) => set({ status })}
            placeholder={t('commissions.filter.all_statuses')}
            options={SETTLEMENT_STATUSES.map((value) => ({ value, label: t(`commissions.settlement_status.${value}`) }))}
            aria-label={t('common.status')}
          />
        </Field>
      </div>
      <QueryState
        query={settlements}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={<EmptyState icon="receipt" title={t('commissions.settlements.empty')} description={t('commissions.settlements.empty_hint')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table
              caption={t('commissions.tab.settlements')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.id}
              loading={settlements.isFetching}
              onRowClick={(row) => setOpened(row.id)}
              empty={<EmptyState compact icon="search" title={t('commissions.no_match')} />}
            />
          </Card>
        )}
      </QueryState>
      <SettlementDrawer id={opened} onClose={() => setOpened(null)} />
      {paying !== null ? <PayDialog settlement={paying} onClose={() => setPaying(null)} /> : null}
      {voiding !== null ? <VoidDialog settlement={voiding} onClose={() => setVoiding(null)} /> : null}
    </div>
  );
}

function SettlementDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const settlement = useSettlement(id);
  const entryColumns: Column<Entry>[] = [
    {
      key: 'booking',
      header: t('commissions.col.file'),
      primary: true,
      render: (entry) => (
        <AppLink to={`/bookings/${entry.booking_id}`}>
          <span dir="ltr">{entry.booking_ref}</span>
        </AppLink>
      ),
    },
    { key: 'customer', header: t('commissions.col.customer'), render: (entry) => entry.customer_name ?? '—' },
    {
      key: 'amount',
      header: t('common.amount'),
      numeric: true,
      render: (entry) => <Money minor={entry.is_deduction ? -entry.amount_minor : entry.amount_minor} currency={entry.currency} tone={entry.is_deduction ? 'danger' : 'default'} />,
    },
  ];
  return (
    <Drawer open={id !== null} onClose={onClose} title={settlement.data ? settlement.data.number : t('commissions.col.settlement')} size="lg">
      {id !== null ? (
        <QueryState query={settlement}>
          {(row) => (
            <div className="bv-stack">
              <DescriptionList
                columns={2}
                items={[
                  { label: t('commissions.col.beneficiary'), value: row.earner_name },
                  { label: t('commissions.col.direction'), value: t(`commissions.direction.${row.direction}`) },
                  { label: t('common.status'), value: t(`commissions.settlement_status.${row.status}`) },
                  { label: t('common.total'), value: row.status === 'void' ? null : <Money minor={row.total_minor} currency={row.currency ?? undefined} strong /> },
                  { label: t('commissions.field.paid_on'), value: row.paid_on ? <DateText value={row.paid_on} /> : null, hidden: row.status !== 'paid' },
                  { label: t('commissions.field.method'), value: row.method ? t(`commissions.method.${row.method}`) : null, hidden: row.status !== 'paid' },
                  { label: t('common.reference'), value: row.reference, hidden: row.status !== 'paid' },
                  { label: t('commissions.settlement.paid_by'), value: row.paid_by_name, hidden: row.status !== 'paid' },
                  { label: t('commissions.settlement.cash_desk'), value: row.cash_desk_name, hidden: row.cash_desk_name === null },
                  { label: t('commissions.settlement.drawn_by'), value: row.created_by_name },
                  { label: t('common.reason'), value: row.void_reason, hidden: row.status !== 'void', wide: true },
                  { label: t('common.notes'), value: row.notes, wide: true, hidden: row.notes === null },
                ]}
              />
              {row.status === 'void' ? (
                <p className="bv-muted">{t('commissions.settlement.void_empty')}</p>
              ) : (
                <Table caption={t('commissions.settlement.lines')} columns={entryColumns} rows={row.entries ?? []} rowKey={(entry) => entry.id} dense />
              )}
            </div>
          )}
        </QueryState>
      ) : null}
    </Drawer>
  );
}
