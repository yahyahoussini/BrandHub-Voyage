// "Commissions": every commission of the files, file by file, with what the server sums over the whole filter.
import { useState } from 'react';
import { AppLink, Card, DateInput, DateText, EmptyState, Field, Money, Pagination, QueryState, SearchInput, Select, StatusPill, Table, enumKey, formatPercent, useI18n, type Column } from '@voyage/ui';
import { ENTRY_STATUSES, useEntries, type Direction, type Entry, type EntryFilters, type EntryList, type EntryStatus } from './data';
import { ENTRY_ICON, ENTRY_TONE } from './lib';

const PAGE_SIZES = [25, 50, 100];
const EMPTY: EntryFilters = { q: '', direction: '', status: '', deductions: '', from: '', to: '', limit: 25, offset: 0 };

/** The server's sums, one line per currency and direction: pending, earned, settled, and what is still to be taken back. */
function Totals({ totals }: { totals: EntryList['totals'] }) {
  const { t } = useI18n();
  const lines = new Map<string, { currency: string; direction: Direction; pending: number; earned: number; settled: number; deductions: number }>();
  for (const total of totals) {
    const key = `${total.currency}:${total.direction}`;
    const line = lines.get(key) ?? { currency: total.currency, direction: total.direction, pending: 0, earned: 0, settled: 0, deductions: 0 };
    if (total.is_deduction) line.deductions += total.amount_minor;
    else if (total.status === 'pending') line.pending += total.amount_minor;
    else if (total.status === 'earned') line.earned += total.amount_minor;
    else if (total.status === 'settled') line.settled += total.amount_minor;
    lines.set(key, line);
  }
  if (lines.size === 0) return null;
  return (
    <Card padding="none" title={t('commissions.entries.totals')}>
      <Table
        caption={t('commissions.entries.totals')}
        dense
        rows={[...lines.values()]}
        rowKey={(line) => `${line.currency}:${line.direction}`}
        columns={[
          { key: 'direction', header: t('commissions.col.direction'), primary: true, render: (line) => `${t(`commissions.direction.${line.direction}`)} · ${line.currency}` },
          { key: 'pending', header: t('commissions.status.pending'), numeric: true, render: (line) => <Money minor={line.pending} currency={line.currency} /> },
          { key: 'earned', header: t('commissions.status.earned'), numeric: true, render: (line) => <Money minor={line.earned} currency={line.currency} /> },
          { key: 'settled', header: t('commissions.status.settled'), numeric: true, render: (line) => <Money minor={line.settled} currency={line.currency} tone="ok" /> },
          { key: 'deductions', header: t('commissions.col.deductions'), numeric: true, render: (line) => <Money minor={line.deductions} currency={line.currency} tone={line.deductions > 0 ? 'danger' : 'muted'} /> },
        ]}
      />
    </Card>
  );
}

export function EntriesTab() {
  const { t, lang } = useI18n();
  const [filters, setFilters] = useState<EntryFilters>(EMPTY);
  const entries = useEntries(filters);
  const set = (patch: Partial<EntryFilters>) => setFilters((before) => ({ ...before, offset: 0, ...patch }));
  const filtered = filters.q !== '' || filters.direction !== '' || filters.status !== '' || filters.deductions !== '' || filters.from !== '' || filters.to !== '';

  const columns: Column<Entry>[] = [
    {
      key: 'booking',
      header: t('commissions.col.file'),
      primary: true,
      render: (entry) => (
        <span className="commissions-name">
          <AppLink to={`/bookings/${entry.booking_id}`}>
            <span dir="ltr">{entry.booking_ref}</span>
          </AppLink>
          <span className="bv-muted">{[entry.customer_name, entry.departure_code].filter(Boolean).join(' · ')}</span>
        </span>
      ),
    },
    {
      key: 'earner',
      header: t('commissions.col.beneficiary'),
      render: (entry) => (
        <span className="commissions-name">
          <span>{entry.earner_name ?? '—'}</span>
          <span className="bv-muted">{t(`commissions.direction.${entry.direction}`)}</span>
        </span>
      ),
    },
    {
      key: 'basis',
      header: t('commissions.col.basis'),
      hideOnNarrow: true,
      render: (entry) =>
        entry.is_deduction ? (
          <span>{t('commissions.entries.deduction')}</span>
        ) : (
          <span className="commissions-name">
            <span>{entry.rule_name ?? t('commissions.entries.partner_default')}</span>
            <span className="bv-muted">
              {entry.basis === 'correction' ? null : t(enumKey('commission_basis', entry.basis))}
              {entry.rate_bp !== null ? ` · ${formatPercent(entry.rate_bp, lang)}` : ''}
            </span>
          </span>
        ),
    },
    {
      key: 'amount',
      header: t('common.amount'),
      numeric: true,
      render: (entry) => <Money minor={entry.is_deduction ? -entry.amount_minor : entry.amount_minor} currency={entry.currency} tone={entry.is_deduction ? 'danger' : entry.status === 'cancelled' ? 'muted' : 'default'} />,
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (entry) =>
        entry.is_deduction ? (
          <StatusPill tone={entry.settlement_status === 'paid' ? 'neutral' : 'danger'} icon="undo">
            {t(entry.settlement_status === 'paid' ? 'commissions.entries.deducted' : 'commissions.entries.to_deduct')}
          </StatusPill>
        ) : (
          <span className="commissions-name">
            <StatusPill tone={ENTRY_TONE[entry.status]} icon={ENTRY_ICON[entry.status]}>
              {t(`commissions.status.${entry.status}`)}
            </StatusPill>
            {entry.earned_at ? (
              <span className="bv-muted">
                <DateText value={entry.earned_at} />
              </span>
            ) : null}
          </span>
        ),
    },
    { key: 'settlement', header: t('commissions.col.settlement'), hideOnNarrow: true, render: (entry) => (entry.settlement_number ? <span dir="ltr">{entry.settlement_number}</span> : <span className="bv-muted">—</span>) },
  ];

  return (
    <div className="bv-stack">
      <div className="commissions-filters" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('commissions.entries.search')} />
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
          <Select<EntryStatus>
            value={filters.status}
            onChange={(status) => set({ status })}
            placeholder={t('commissions.filter.all_statuses')}
            options={ENTRY_STATUSES.map((value) => ({ value, label: t(`commissions.status.${value}`) }))}
            aria-label={t('common.status')}
          />
        </Field>
        <Field label={t('commissions.filter.kind')} hideLabel>
          <Select<'only' | 'none'>
            value={filters.deductions}
            onChange={(deductions) => set({ deductions })}
            placeholder={t('commissions.filter.all_lines')}
            options={[
              { value: 'none', label: t('commissions.filter.commissions_only') },
              { value: 'only', label: t('commissions.filter.deductions_only') },
            ]}
            aria-label={t('commissions.filter.kind')}
          />
        </Field>
        <Field label={t('commissions.filter.earned_from')}>
          <DateInput value={filters.from} onChange={(from) => set({ from })} max={filters.to || undefined} />
        </Field>
        <Field label={t('commissions.filter.earned_to')}>
          <DateInput value={filters.to} onChange={(to) => set({ to })} min={filters.from || undefined} />
        </Field>
      </div>
      <QueryState
        query={entries}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={<EmptyState icon="commission" title={t('commissions.entries.empty')} description={t('commissions.entries.empty_hint')} />}
      >
        {(list) => (
          <>
            <Card
              padding="none"
              footer={
                <Pagination
                  total={list.total}
                  limit={filters.limit}
                  offset={filters.offset}
                  onChange={(offset) => setFilters((before) => ({ ...before, offset }))}
                  pageSizes={PAGE_SIZES}
                  onLimitChange={(limit) => set({ limit })}
                />
              }
            >
              <Table
                caption={t('commissions.tab.entries')}
                columns={columns}
                rows={list.items}
                rowKey={(entry) => entry.id}
                loading={entries.isFetching}
                empty={<EmptyState compact icon="search" title={t('commissions.no_match')} />}
              />
            </Card>
            <Totals totals={list.totals} />
          </>
        )}
      </QueryState>
    </div>
  );
}
