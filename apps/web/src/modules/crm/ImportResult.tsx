// A finished import: what it created, completed and left out, line by line, and the files it opened on a departure.
import { useState } from 'react';
import { Alert, AppLink, Card, DescriptionList, EmptyState, KpiTile, Money, Pagination, QueryState, Segmented, StatusPill, Table, type Column, type Tone } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useOutcomes, type ImportFile, type Outcome, type OutcomeFilter, type OutcomeLine, type PersonImport } from './importData';
import { Figures, ProblemPill } from './importParts';
import { Ltr } from './parts';

const PAGE = 50;
const FILTERS: readonly OutcomeFilter[] = ['all', 'created', 'merged', 'skipped', 'errors'];
const TONES: Record<Outcome, Tone> = { created: 'ok', merged: 'info', skipped: 'neutral', error: 'danger' };

export function ImportResult({ imp }: { imp: PersonImport }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [filter, setFilter] = useState<OutcomeFilter>('all');
  const [offset, setOffset] = useState(0);
  const outcomes = useOutcomes(imp.id, { filter, limit: PAGE, offset });
  const counts = imp.counts;
  const files = imp.files ?? [];
  const currency = imp.departure?.currency ?? 'MAD';
  const mayOpenFiles = can('bookings.read');

  const fileColumns: Column<ImportFile>[] = [
    {
      key: 'ref',
      header: t('crm.import.col.booking'),
      primary: true,
      render: (file) => (mayOpenFiles ? <AppLink to={`/bookings/${file.booking_id}`}>{file.ref}</AppLink> : <Ltr>{file.ref}</Ltr>),
    },
    { key: 'customer', header: t('crm.import.done.file_customer') },
    { key: 'travellers', header: t('crm.import.done.file_travellers'), numeric: true },
    { key: 'total_minor', header: t('common.total'), numeric: true, render: (file) => <Money minor={file.total_minor} currency={currency} /> },
  ];

  const lineColumns: Column<OutcomeLine>[] = [
    { key: 'line', header: t('crm.import.col.line'), numeric: true, width: '4.5rem' },
    {
      key: 'name',
      header: t('crm.import.col.person'),
      primary: true,
      render: (line) => {
        const name = line.name !== '' ? line.name : t('crm.import.unnamed');
        return line.person_id ? <AppLink to={`/customers/${line.person_id}`}>{name}</AppLink> : <span dir="auto">{name}</span>;
      },
    },
    { key: 'outcome', header: t('crm.import.col.outcome'), render: (line) => <StatusPill tone={TONES[line.outcome]}>{t(`crm.import.outcome.${line.outcome}`)}</StatusPill> },
    {
      key: 'problems',
      header: t('crm.import.col.remarks'),
      render: (line) =>
        line.problems && line.problems.length > 0 ? (
          <span className="crm-import-remarks">
            {line.problems.map((code, index) => (
              <ProblemPill key={index} problem={code} tone={line.outcome === 'error' ? 'danger' : 'warn'} />
            ))}
          </span>
        ) : (
          '—'
        ),
    },
    ...(imp.purpose === 'departure'
      ? [
          {
            key: 'booking_ref',
            header: t('crm.import.col.booking'),
            render: (line: OutcomeLine) => (line.booking_id && line.booking_ref ? mayOpenFiles ? <AppLink to={`/bookings/${line.booking_id}`}>{line.booking_ref}</AppLink> : <Ltr>{line.booking_ref}</Ltr> : '—'),
          } satisfies Column<OutcomeLine>,
        ]
      : []),
  ];

  return (
    <div className="bv-stack">
      <Alert tone="ok" title={t('crm.import.done.title')}>
        {t(imp.purpose === 'departure' ? 'crm.import.done.text_departure' : 'crm.import.done.text_customers')}
      </Alert>

      {counts ? (
        <>
          <Figures>
            <KpiTile label={t('crm.import.done.created')} value={counts.created} icon="user-add" tone="ok" />
            <KpiTile label={t('crm.import.done.merged')} value={counts.merged} icon="user-check" tone="info" />
            <KpiTile label={t('crm.import.done.skipped')} value={counts.skipped} icon="remove" />
            <KpiTile label={t('crm.import.done.errors')} value={counts.errors} icon="error" tone={counts.errors > 0 ? 'danger' : 'neutral'} />
          </Figures>
          <Card>
            <DescriptionList
              columns={3}
              items={[
                { label: t('crm.import.count.lines'), value: counts.lines },
                { label: t('crm.import.done.passports_added'), value: counts.passports_added },
                { label: t('crm.import.done.relations_added'), value: counts.relations_added },
                { label: t('crm.import.done.files_opened'), value: counts.files_opened, hidden: imp.purpose !== 'departure' },
                { label: t('crm.import.done.travellers_added'), value: counts.travellers_added, hidden: imp.purpose !== 'departure' },
                { label: t('crm.import.done.already_booked'), value: counts.already_booked, hidden: imp.purpose !== 'departure' },
              ]}
            />
          </Card>
        </>
      ) : null}

      {files.length > 0 ? (
        <Card title={t('crm.import.done.files_title')} padding="none">
          <Table caption={t('crm.import.done.files_title')} columns={fileColumns} rows={files} rowKey={(file) => file.booking_id} />
        </Card>
      ) : null}

      <Card
        title={t('crm.import.done.lines_title')}
        padding="none"
        actions={
          <Segmented<OutcomeFilter>
            aria-label={t('crm.import.filter.label')}
            size="sm"
            value={filter}
            onChange={(next) => {
              setFilter(next);
              setOffset(0);
            }}
            options={FILTERS.map((value) => ({ value, label: value === 'all' ? t('crm.import.filter.all') : t(`crm.import.outcome_filter.${value}`) }))}
          />
        }
        footer={outcomes.data ? <Pagination total={outcomes.data.total} limit={PAGE} offset={offset} onChange={setOffset} /> : undefined}
      >
        <QueryState query={outcomes}>
          {(data) => (
            <Table
              caption={t('crm.import.done.lines_title')}
              columns={lineColumns}
              rows={data.items}
              rowKey={(line) => line.line}
              loading={outcomes.isFetching}
              empty={<EmptyState compact icon="search" title={t('crm.import.no_lines')} />}
            />
          )}
        </QueryState>
      </Card>
    </div>
  );
}
