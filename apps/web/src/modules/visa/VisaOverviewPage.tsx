// /visa — the visa follow-up across departures: for each departure being prepared or on the way, how many requests are
// still to prepare, sent, granted or refused against its deadline (one answer of the visa module, counted on the
// agency's day); and every visa case of the agency in one searchable list (also the visas sold without a departure).
// A third tab (?tab=passports) is every passport the agency ever handled: where it is, on which shelf, its hand-overs.
// The tab lives in the address (?tab=cases).
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DEPARTURE_KINDS, VISA_STATUSES, type DepartureKind, type VisaStatus } from '@voyage/shared';
import { Card, DateText, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Select, StatusPill, TabPanel, Table, Tabs, enumKey, formatDate, useDebounced, useI18n, type Column, type Lang } from '@voyage/ui';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { CaseDrawer } from './CaseDrawer';
import { VISA_KINDS, useVisaCases, useVisaProgress, type ProgressRow, type VisaCase, type VisaKind } from './data';
import { deadlineTone, travellerName } from './lib';
import { PassportsBoard } from './PassportsBoard';
import { CaseStatus } from './parts';
import './visa.css';

type Tab = 'departures' | 'cases' | 'passports';
const PAGE_SIZE = 25;

export function VisaOverviewPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  // Both tabs are the visa module's own: the right to read visas is enough for either.
  const asked = params.get('tab');
  const tab: Tab = asked === 'cases' || asked === 'passports' ? asked : 'departures';
  usePageTitle(t('visa.title'));

  return (
    <>
      <PageHeader title={t('visa.title')} subtitle={t('visa.subtitle')}>
        <Tabs<Tab>
          aria-label={t('visa.title')}
          idBase="visa"
          value={tab}
          onChange={(next) => setParams(next === 'departures' ? new URLSearchParams() : new URLSearchParams({ tab: next }), { replace: true })}
          tabs={[
            { id: 'departures', label: t('visa.tab.departures'), icon: 'departure' },
            { id: 'cases', label: t('visa.tab.cases'), icon: 'visa' },
            { id: 'passports', label: t('visa.tab.passports'), icon: 'passport' },
          ]}
        />
      </PageHeader>
      <TabPanel idBase="visa" id="departures" value={tab}>
        <DeparturesTab />
      </TabPanel>
      <TabPanel idBase="visa" id="cases" value={tab}>
        <CasesTab />
      </TabPanel>
      <TabPanel idBase="visa" id="passports" value={tab}>
        <PassportsBoard />
      </TabPanel>
    </>
  );
}

// ── By departure ──
function DeparturesTab() {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<DepartureKind | ''>('');
  const [offset, setOffset] = useState(0);
  const search = useDebounced(q, 300).trim();
  const progress = useVisaProgress({ q: search, kind, limit: PAGE_SIZE, offset });

  const columns: Column<ProgressRow>[] = [
    {
      key: 'title',
      header: t('visa.col.departure'),
      primary: true,
      render: ({ departure }) => (
        <span className="visa-person">
          <span className="visa-person__name">{tripTitle(departure)}</span>
          <span className="bv-muted">
            <span dir="ltr">{departure.code}</span> · {t(enumKey('departure_kind', departure.kind))} · {t(enumKey('departure_status', departure.status))}
          </span>
        </span>
      ),
    },
    { key: 'departs_on', header: t('visa.col.leaves'), render: ({ departure }) => <DateText value={departure.departs_on} /> },
    {
      key: 'visa_deadline',
      header: t('visa.col.deadline'),
      render: ({ departure }) =>
        departure.visa_deadline !== null && departure.days_to_visa_deadline !== null ? (
          <DeadlinePill deadline={departure.visa_deadline} days={departure.days_to_visa_deadline} lang={lang} />
        ) : (
          <span className="bv-muted">{t('visa.no_deadline')}</span>
        ),
    },
    { key: 'progress', header: t('visa.col.progress'), render: (row) => <DepartureProgress row={row} /> },
  ];

  return (
    <div className="bv-stack">
      <div className="visa-toolbar" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput
            value={q}
            onChange={(value) => {
              setQ(value);
              setOffset(0);
            }}
            placeholder={t('visa.search_departure')}
          />
        </Field>
        <Field label={t('common.type')} hideLabel>
          <Select<DepartureKind>
            value={kind}
            onChange={(value) => {
              setKind(value);
              setOffset(0);
            }}
            placeholder={t('visa.filter.all_departure_kinds')}
            options={DEPARTURE_KINDS.map((value) => ({ value, label: t(enumKey('departure_kind', value)) }))}
            aria-label={t('common.type')}
          />
        </Field>
      </div>
      <QueryState
        query={progress}
        isEmpty={(list) => list.total === 0 && search === '' && kind === ''}
        empty={<EmptyState icon="departure" title={t('visa.departures.empty')} description={t('visa.departures.empty_hint')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}>
            <Table
              caption={t('visa.tab.departures')}
              columns={columns}
              rows={list.items}
              rowKey={(row) => row.departure.id}
              loading={progress.isFetching}
              onRowClick={(row) => navigate(`/visa/${row.departure.id}`)}
              empty={<EmptyState compact icon="search" title={t('visa.no_match')} />}
            />
          </Card>
        )}
      </QueryState>
    </div>
  );
}

/** The deadline and how far it is, as the server counted it on the agency's day (the device's clock has no say). */
function DeadlinePill({ deadline, days, lang }: { deadline: string; days: number; lang: Lang }) {
  const { t } = useI18n();
  return (
    <span className="visa-cell">
      <DateText value={deadline} />
      <StatusPill tone={deadlineTone(days)} icon="calendar-clock">
        {days < 0 ? t('visa.days_late', { count: -days }) : days === 0 ? t('visa.due_today') : t('visa.days_left', { count: days })}
      </StatusPill>
      <span className="bv-sr-only">{formatDate(deadline, lang, 'long')}</span>
    </span>
  );
}

/** One departure's requests by stage, as the list answered them. */
function DepartureProgress({ row }: { row: ProgressRow }) {
  const { t } = useI18n();
  const { counts, total, travellers_without_case: withoutCase, chain } = row;
  const chainBroken = chain !== null && !chain.ok;
  if (total === 0 && withoutCase === 0 && !chainBroken) return <span className="bv-muted">{t('visa.progress.none')}</span>;
  const preparing = counts.not_started + counts.documents_pending + counts.ready_to_submit;
  return (
    <span className="visa-progress">
      {preparing > 0 ? <StatusPill tone="warn" icon="file-pending">{t('visa.progress.preparing', { count: preparing })}</StatusPill> : null}
      {counts.submitted > 0 ? <StatusPill tone="info" icon="send">{t('visa.progress.submitted', { count: counts.submitted })}</StatusPill> : null}
      {counts.approved > 0 ? <StatusPill tone="ok" icon="verified">{t('visa.progress.approved', { count: counts.approved })}</StatusPill> : null}
      {counts.rejected > 0 ? <StatusPill tone="danger" icon="block">{t('visa.progress.rejected', { count: counts.rejected })}</StatusPill> : null}
      {withoutCase > 0 ? <StatusPill tone="warn" icon="warning">{t('visa.progress.without_case', { count: withoutCase })}</StatusPill> : null}
      {chainBroken ? <StatusPill tone="danger" icon="shield-alert">{t('visa.chain.short')}</StatusPill> : null}
    </span>
  );
}

// ── Every case ──
function CasesTab() {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<VisaStatus | ''>('');
  const [kind, setKind] = useState<VisaKind | ''>('');
  const [offset, setOffset] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const cases = useVisaCases({ q, status, kind, limit: PAGE_SIZE, offset });
  const filtered = q !== '' || status !== '' || kind !== '';

  const columns: Column<VisaCase>[] = [
    {
      key: 'traveller',
      header: t('visa.col.traveller'),
      primary: true,
      render: (c) => (
        <span className="visa-person">
          <span className="visa-person__name">{travellerName(c.traveller)}</span>
          <span className="bv-muted">
            <span dir="ltr">{c.traveller.booking_ref}</span> · {t(`visa.kind.${c.kind}`)}
            {c.destination_country ? <> · <span dir="ltr">{c.destination_country}</span></> : null}
          </span>
        </span>
      ),
    },
    {
      key: 'trip',
      header: t('visa.col.trip'),
      render: (c) => (
        <span className="visa-cell">
          {c.departure ? <span>{tripTitle(c.departure)}</span> : <span className="bv-muted">{t('visa.no_departure')}</span>}
          {c.travel_start ? (
            <span className="bv-muted">
              <DateText value={c.travel_start} /> → <DateText value={c.travel_end} />
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'passport', header: t('visa.col.passport'), hideOnNarrow: true, render: (c) => (c.traveller.passport_no ? <span dir="ltr">{c.traveller.passport_no}</span> : <span className="bv-muted">{t('visa.passport.not_on_file')}</span>) },
    { key: 'status', header: t('common.status'), render: (c) => <CaseStatus visaCase={c} /> },
    {
      key: 'warnings',
      header: t('visa.col.warnings'),
      hideOnNarrow: true,
      render: (c) => (c.warnings.length > 0 ? <StatusPill tone="warn" icon="warning">{t('visa.warning.count', { count: c.warnings.length })}</StatusPill> : <span className="bv-muted">—</span>),
    },
  ];

  return (
    <div className="bv-stack">
      <div className="visa-toolbar" role="search" aria-label={t('common.filters')}>
        <Field label={t('common.search')} hideLabel>
          <SearchInput
            value={q}
            onChange={(value) => {
              setQ(value);
              setOffset(0);
            }}
            placeholder={t('visa.search_case')}
          />
        </Field>
        <Field label={t('common.status')} hideLabel>
          <Select<VisaStatus>
            value={status}
            onChange={(value) => {
              setStatus(value);
              setOffset(0);
            }}
            placeholder={t('visa.filter.all_statuses')}
            options={VISA_STATUSES.map((value) => ({ value, label: t(enumKey('visa_status', value)) }))}
            aria-label={t('common.status')}
          />
        </Field>
        <Field label={t('common.type')} hideLabel>
          <Select<VisaKind>
            value={kind}
            onChange={(value) => {
              setKind(value);
              setOffset(0);
            }}
            placeholder={t('visa.filter.all_kinds')}
            options={VISA_KINDS.map((value) => ({ value, label: t(`visa.kind.${value}`) }))}
            aria-label={t('common.type')}
          />
        </Field>
      </div>
      <QueryState query={cases} isEmpty={(list) => list.total === 0 && !filtered} empty={<EmptyState icon="visa" title={t('visa.cases.empty')} description={t('visa.cases.empty_hint')} />}>
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}>
            <Table
              caption={t('visa.tab.cases')}
              columns={columns}
              rows={list.items}
              rowKey={(c) => c.id}
              loading={cases.isFetching}
              onRowClick={(c) => setOpened(c.id)}
              empty={<EmptyState compact icon="search" title={t('visa.no_match')} />}
            />
          </Card>
        )}
      </QueryState>
      <CaseDrawer caseId={opened} onClose={() => setOpened(null)} />
    </div>
  );
}
