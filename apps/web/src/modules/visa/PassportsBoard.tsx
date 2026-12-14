// Where every passport is: held by the agency (and on which shelf), with the partner, with the guide, back with its
// owner, or lost. For one departure every traveller is listed, handled or not; without one, every passport ever handled.
// Passports are selected (one by one, a whole file, the rows shown) and moved together in one action: that action is
// one hand-over, and its slip is printed from here. Server: apps/server/src/modules/visa/passports.ts.
import { useMemo, useState } from 'react';
import type { PassportAction } from '@voyage/shared';
import { Alert, Button, Card, Checkbox, DateText, EmptyState, Field, IconButton, KpiTile, Menu, Pagination, QueryState, SearchInput, Select, StatusPill, Table, enumKey, useDebounced, useI18n, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { CustodyDrawer } from './CustodyDrawer';
import { PASSPORT_HOLDERS, fetchFilePassports, usePassportBatches, usePassports, type PassportBatch, type PassportHolder, type PassportMoveResult, type PassportRow } from './data';
import { useSay } from './lib';
import { ACTION_ICON, HAS_SLIP, HOLDER_ICON, HOLDER_TONE, personName, personNameAr, sharedActions, slipPath } from './passport-lib';
import { PassportMoveDialog } from './PassportMoveDialog';
import './visa.css';

const PAGE_SIZE = 50;
const RECENT = 8;
/** The value of the place filter for passports held with no place written. */
const NO_PLACE = '\u0000';

export function PassportsBoard({ departureId }: { departureId?: string }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const rights = { visa: can('visa.write'), counter: can('bookings.write') };
  const mayAct = rights.visa || rights.counter;
  const [q, setQ] = useState('');
  const [holder, setHolder] = useState<PassportHolder | ''>('');
  const [location, setLocation] = useState('');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Map<string, PassportRow>>(new Map());
  const [action, setAction] = useState<PassportAction | null>(null);
  const [done, setDone] = useState<PassportMoveResult | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [pickingFile, setPickingFile] = useState<string | null>(null);
  const search = useDebounced(q, 300).trim();
  const list = usePassports({ departure_id: departureId, q: search, holder: location !== '' ? '' : holder, location: location === NO_PLACE ? '' : location, without_location: location === NO_PLACE, limit: PAGE_SIZE, offset });
  const batches = usePassportBatches(departureId, RECENT);
  const filtered = search !== '' || holder !== '' || location !== '';
  const rows = useMemo(() => list.data?.items ?? [], [list.data]);
  // A selected row is read from the list when it is on screen: its holder is then the latest known.
  const chosen = useMemo(() => {
    const fresh = new Map(rows.map((row) => [row.person_id, row]));
    return [...selected.values()].map((row) => fresh.get(row.person_id) ?? row);
  }, [selected, rows]);
  const actions = sharedActions(chosen.map((row) => row.holder), rights);
  const allShownChosen = rows.length > 0 && rows.every((row) => selected.has(row.person_id));

  const reset = () => setOffset(0);
  const toggle = (row: PassportRow, on: boolean) =>
    setSelected((before) => {
      const next = new Map(before);
      if (on) next.set(row.person_id, row);
      else next.delete(row.person_id);
      return next;
    });
  const toggleShown = (on: boolean) =>
    setSelected((before) => {
      const next = new Map(before);
      for (const row of rows) if (on) next.set(row.person_id, row);
      else next.delete(row.person_id);
      return next;
    });
  /** Every traveller of the row's file: the family hands its passports over together, whatever page each one is on. */
  const pickFile = (row: PassportRow) => {
    if (!departureId || !row.booking_id) return;
    setPickingFile(row.booking_id);
    fetchFilePassports(departureId, row.booking_id)
      .then(
        (file) => {
          setSelected((before) => {
            const next = new Map(before);
            for (const member of file.items) next.set(member.person_id, member);
            return next;
          });
          toast.info(t('visa.passports.file_selected', { count: file.items.length, ref: row.booking_ref ?? '' }));
        },
        (error: unknown) => toast.error(say(error)),
      )
      .finally(() => setPickingFile(null));
  };

  const columns: Column<PassportRow>[] = [
    ...(mayAct
      ? ([
          {
            key: 'select',
            header: t('common.select'),
            width: '48px',
            hideLabelOnNarrow: true,
            render: (row) => (
              <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <Checkbox checked={selected.has(row.person_id)} onChange={(on) => toggle(row, on)} aria-label={t('visa.select_one', { name: personName(row) })} />
              </span>
            ),
          },
        ] satisfies Column<PassportRow>[])
      : []),
    {
      key: 'person',
      header: t('visa.col.traveller'),
      primary: true,
      render: (row) => {
        const nameAr = personNameAr(row);
        return (
          <span className="visa-person">
            <span className="visa-person__name">{personName(row)}</span>
            {nameAr ? (
              <span className="bv-muted" dir="rtl" lang="ar">
                {nameAr}
              </span>
            ) : null}
            {row.booking_ref ? (
              <span className="bv-muted" dir="ltr">
                {row.booking_ref}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: 'passport',
      header: t('visa.col.passport'),
      render: (row) =>
        row.passport_no ? (
          <span className="visa-cell">
            <span dir="ltr">{row.passport_no}</span>
            {row.passport_expires_on ? (
              <span className="bv-muted">
                {t('visa.passports.expires')} <DateText value={row.passport_expires_on} />
              </span>
            ) : null}
          </span>
        ) : (
          <span className="bv-muted">{t('visa.passport.not_on_file')}</span>
        ),
    },
    {
      key: 'holder',
      header: t('visa.passports.col.where'),
      render: (row) => (
        <span className="visa-cell">
          <StatusPill tone={HOLDER_TONE[row.holder]} icon={HOLDER_ICON[row.holder]}>
            {t(`visa.passports.holder.${row.holder}`)}
          </StatusPill>
          {row.holder === 'agency' ? (
            <span className={row.location ? undefined : 'bv-muted'}>{row.location ?? t('visa.passports.no_place')}</span>
          ) : row.counterparty && (row.holder === 'partner' || row.holder === 'guide') ? (
            <span>{row.counterparty}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'last',
      header: t('visa.passports.col.last'),
      hideOnNarrow: true,
      render: (row) =>
        row.last_action ? (
          <span className="visa-cell">
            <span>{t(enumKey('passport_action', row.last_action))}</span>
            <span className="bv-muted">
              <DateText value={row.last_at} format="datetime" />
            </span>
          </span>
        ) : (
          <span className="bv-muted">—</span>
        ),
    },
    {
      key: 'open',
      header: t('common.actions'),
      hideLabelOnNarrow: true,
      align: 'end',
      render: (row) => (
        <span className="visa-row-actions" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          {mayAct && departureId && row.booking_id ? (
            <IconButton icon="users" label={t('visa.passports.select_file', { ref: row.booking_ref ?? '' })} loading={pickingFile === row.booking_id} onClick={() => pickFile(row)} />
          ) : null}
          <IconButton icon="history" label={t('visa.passports.open_history', { name: personName(row) })} onClick={() => setOpened(row.person_id)} />
        </span>
      ),
    },
  ];

  return (
    <div className="bv-stack">
      {done ? (
        <Alert
          tone="ok"
          onDismiss={() => setDone(null)}
          actions={
            HAS_SLIP.includes(done.action) ? (
              <Button size="sm" variant="primary" icon="print" to={slipPath(done.batch_id)}>
                {t('visa.passports.print_slip')}
              </Button>
            ) : undefined
          }
        >
          {t('visa.passports.move.done', { count: done.moved, action: t(enumKey('passport_action', done.action)) })}
        </Alert>
      ) : null}

      <QueryState
        query={list}
        isEmpty={(data) => data.total === 0 && !filtered && PASSPORT_HOLDERS.every((key) => data.counts[key] === 0)}
        empty={<EmptyState icon="passport" title={t(departureId ? 'visa.passports.empty_departure' : 'visa.passports.empty')} description={t(departureId ? 'visa.passports.empty_departure_hint' : 'visa.passports.empty_hint')} />}
      >
        {(data) => (
          <>
            <div className="visa-kpis">
              <KpiTile label={t('visa.passports.kpi.agency')} value={data.counts.agency} icon="agency" tone={data.counts.agency > 0 ? 'ok' : 'neutral'} />
              <KpiTile label={t('visa.passports.kpi.partner')} value={data.counts.partner} icon="partner" tone="info" />
              <KpiTile label={t('visa.passports.kpi.guide')} value={data.counts.guide} icon="user-check" tone="info" />
              <KpiTile label={t('visa.passports.kpi.customer')} value={data.counts.customer} icon="user" />
              <KpiTile label={t('visa.passports.kpi.lost')} value={data.counts.lost} icon="warning" tone={data.counts.lost > 0 ? 'danger' : 'neutral'} />
              {departureId ? <KpiTile label={t('visa.passports.kpi.none')} value={data.counts.none} icon="dot" tone={data.counts.none > 0 ? 'warn' : 'neutral'} /> : null}
            </div>

            {data.places.length > 0 ? (
              <Card title={t('visa.passports.places.title')} subtitle={t('visa.passports.places.subtitle')} padding="sm">
                <div className="visa-places" role="group" aria-label={t('visa.passports.places.title')}>
                  {data.places.map((place) => {
                    const value = place.location ?? NO_PLACE;
                    const on = location === value;
                    return (
                      <Button
                        key={value}
                        size="sm"
                        variant={on ? 'primary' : 'secondary'}
                        icon={place.location === null ? 'help' : 'archive'}
                        aria-pressed={on}
                        onClick={() => {
                          setLocation(on ? '' : value);
                          reset();
                        }}
                      >
                        {place.location ?? t('visa.passports.no_place')} · {place.n}
                      </Button>
                    );
                  })}
                </div>
              </Card>
            ) : null}

            <Card
              padding="none"
              title={t('visa.passports.list')}
              actions={
                <div className="visa-toolbar" role="search" aria-label={t('common.filters')}>
                  <Field label={t('common.search')} hideLabel>
                    <SearchInput
                      value={q}
                      onChange={(value) => {
                        setQ(value);
                        reset();
                      }}
                      placeholder={t('visa.passports.search')}
                    />
                  </Field>
                  <Field label={t('visa.passports.col.where')} hideLabel>
                    <Select<PassportHolder>
                      value={location !== '' ? 'agency' : holder}
                      onChange={(value) => {
                        setHolder(value);
                        setLocation('');
                        reset();
                      }}
                      placeholder={t('visa.passports.filter.all_holders')}
                      options={PASSPORT_HOLDERS.filter((key) => key !== 'none' || departureId !== undefined).map((key) => ({ value: key, label: `${t(`visa.passports.holder.${key}`)} (${data.counts[key]})` }))}
                      aria-label={t('visa.passports.col.where')}
                    />
                  </Field>
                </div>
              }
              footer={<Pagination total={data.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}
            >
              {mayAct ? (
                <div className="visa-batch" aria-live="polite">
                  <Checkbox checked={allShownChosen} indeterminate={!allShownChosen && rows.some((row) => selected.has(row.person_id))} onChange={toggleShown} label={t('visa.passports.select_shown', { count: rows.length })} />
                  {chosen.length > 0 ? (
                    <>
                      <span className="bv-grow">{t('visa.passports.selected', { count: chosen.length })}</span>
                      {actions.length > 0 ? (
                        <Menu
                          label={t('visa.passports.record', { count: chosen.length })}
                          iconOnly={false}
                          icon="tune"
                          variant="primary"
                          items={actions.map((key) => ({ id: key, label: t(`visa.passports.action.${key}`), icon: ACTION_ICON[key], tone: key === 'lost' ? 'danger' : 'default', onSelect: () => setAction(key) }))}
                        />
                      ) : (
                        <span className="bv-muted">{t('visa.passports.no_common_action')}</span>
                      )}
                      <Button variant="ghost" size="sm" onClick={() => setSelected(new Map())}>
                        {t('common.clear')}
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
              <Table
                caption={t('visa.passports.list')}
                columns={columns}
                rows={rows}
                rowKey={(row) => row.person_id}
                loading={list.isFetching}
                onRowClick={(row) => setOpened(row.person_id)}
                empty={<EmptyState compact icon="search" title={t('visa.no_match')} />}
              />
            </Card>
          </>
        )}
      </QueryState>

      <QueryState query={batches} loading={null}>
        {(data) =>
          data.total === 0 ? null : (
          <Card padding="none" title={t('visa.passports.recent.title')} subtitle={t('visa.passports.recent.subtitle')}>
            <Table caption={t('visa.passports.recent.title')} columns={batchColumns(t)} rows={data.items} rowKey={(batch) => batch.batch_id} dense />
          </Card>
          )
        }
      </QueryState>

      {action !== null && chosen.length > 0 ? (
        <PassportMoveDialog
          action={action}
          rows={chosen}
          onClose={() => setAction(null)}
          onDone={(result) => {
            setDone(result);
            setSelected(new Map());
          }}
        />
      ) : null}
      <CustodyDrawer personId={opened} onClose={() => setOpened(null)} />
    </div>
  );
}

function batchColumns(t: (key: string, vars?: Record<string, string | number>) => string): Column<PassportBatch>[] {
  return [
    { key: 'at', header: t('common.date'), render: (batch) => <DateText value={batch.at} format="datetime" /> },
    { key: 'action', header: t('visa.passports.col.movement'), primary: true, render: (batch) => t(enumKey('passport_action', batch.action)) },
    {
      key: 'who',
      header: t('visa.passports.col.passports'),
      render: (batch) => (
        <span className="visa-cell">
          <span>{t('visa.passports.count', { count: batch.total })}</span>
          <span className="bv-muted">
            {batch.names.join(' · ')}
            {batch.total > batch.names.length ? ' …' : ''}
          </span>
        </span>
      ),
    },
    { key: 'with', header: t('visa.passports.col.with'), hideOnNarrow: true, render: (batch) => batch.counterparty ?? batch.location ?? <span className="bv-muted">—</span> },
    { key: 'by', header: t('visa.passports.col.by'), hideOnNarrow: true, render: (batch) => batch.user_name ?? <span className="bv-muted">—</span> },
    {
      key: 'slip',
      header: t('visa.passports.col.slip'),
      hideLabelOnNarrow: true,
      align: 'end',
      render: (batch) =>
        HAS_SLIP.includes(batch.action) ? (
          <Button size="sm" variant="ghost" icon="print" to={slipPath(batch.batch_id)}>
            {t('visa.passports.slip')}
          </Button>
        ) : null,
    },
  ];
}
