import { useState } from 'react';
import type { BookingStatus } from '@voyage/shared';
import { Card, Checkbox, DateText, EmptyState, Money, QueryState, SearchInput, StatusPill, Table, enumKey, type Column, type Tone } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { useTripTitle } from '../../../core/tripTitle';
import { type BookingHit, useBookingSearch } from '../data/account';

const BOOKING_TONE: Record<BookingStatus, Tone> = { quote: 'neutral', option: 'warn', confirmed: 'ok', completed: 'ok', cancelled: 'danger' };
const RESULTS = 12;

export interface BookingPickerProps {
  onPick: (booking: BookingHit) => void;
  /** Said above the search box: what the file is picked for. */
  hint: string;
}

/** Finds a file by its reference or its customer (name, phone, CIN). Reads the bookings module's list. */
export function BookingPicker({ onPick, hint }: BookingPickerProps) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const mayRead = can('bookings.read');
  const [q, setQ] = useState('');
  const [withBalance, setWithBalance] = useState(true);
  const found = useBookingSearch({ q, with_balance: withBalance, limit: RESULTS }, mayRead);

  if (!mayRead) return <EmptyState icon="lock" title={t('money.picker.forbidden_title')} description={t('money.picker.forbidden_text')} />;

  const columns: Column<BookingHit>[] = [
    { key: 'ref', header: t('money.booking'), primary: true, render: (hit) => <span dir="ltr">{hit.ref}</span> },
    {
      key: 'customer_name',
      header: t('money.customer'),
      render: (hit) => (
        <>
          {hit.customer_name ?? '—'}
          {hit.customer_phone ? (
            <span className="money-sub" dir="ltr">
              {hit.customer_phone}
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'trip', header: t('money.account.trip'), hideOnNarrow: true, render: (hit) => (tripTitle(hit) || hit.destination_label) ?? '—' },
    { key: 'travel_start', header: t('money.account.travel_start'), hideOnNarrow: true, render: (hit) => <DateText value={hit.travel_start} /> },
    { key: 'status', header: t('common.status'), render: (hit) => <StatusPill tone={BOOKING_TONE[hit.status]}>{t(enumKey('booking_status', hit.status))}</StatusPill> },
    {
      key: 'balance_minor',
      header: t('common.balance'),
      numeric: true,
      render: (hit) => <Money minor={hit.balance_minor} currency={hit.currency} tone={hit.balance_minor > 0 ? 'danger' : 'ok'} />,
    },
  ];

  return (
    <Card title={t('money.picker.title')} subtitle={hint}>
      <div className="bv-stack">
        <div className="bv-row">
          <div className="bv-grow">
            <SearchInput value={q} onChange={setQ} placeholder={t('money.picker.search')} aria-label={t('money.picker.search')} autoFocus />
          </div>
          <Checkbox checked={withBalance} onChange={setWithBalance} label={t('money.picker.with_balance')} />
        </div>
        <QueryState
          query={found}
          isEmpty={(list) => list.items.length === 0}
          empty={<EmptyState compact icon="search" title={t('money.picker.none_title')} description={t(withBalance ? 'money.picker.none_with_balance' : 'money.picker.none_text')} />}
        >
          {(list) => (
            <>
              <Table caption={t('money.picker.title')} columns={columns} rows={list.items} rowKey={(hit) => hit.id} loading={found.isFetching} onRowClick={onPick} />
              {list.total > list.items.length ? <p className="money-quiet">{t('money.picker.more', { shown: list.items.length, total: list.total })}</p> : null}
            </>
          )}
        </QueryState>
      </div>
    </Card>
  );
}
