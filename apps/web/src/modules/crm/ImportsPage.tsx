// /customers/import: send an Excel or CSV list, and the imports made so far. With ?departure_id= the list is a
// departure's traveller list: its people are recorded, then put on the departure in quote files.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Card, DateText, EmptyState, FileButton, PageHeader, Pagination, QueryState, Segmented, Table, useErrorText, type Column } from '@voyage/ui';
import { api } from '../../core/api';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { IMPORT_ACCEPT, MAX_IMPORT_BYTES, useImports, useUploadImport, type ImportListItem, type ImportStatus } from './importData';
import { ImportStatusPill, uploadRefusal } from './importParts';
import { Ltr } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './crm.css';

const FILTERS = ['status', 'departure_id'] as const;
type StatusFilter = ImportStatus | 'all';

export function ImportsPage() {
  const { t, has } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const say = useErrorText();
  const navigate = useNavigate();
  const url = useListUrl(FILTERS);
  const departureId = /^[0-9a-f-]{36}$/i.test(url.values.departure_id) ? url.values.departure_id : '';
  const status: ImportStatus | '' = url.values.status === 'draft' || url.values.status === 'confirmed' ? url.values.status : '';
  const [refusal, setRefusal] = useState<string | null>(null);
  const title = t(departureId ? 'crm.import.departure_title' : 'crm.import.title');
  usePageTitle(title);

  const mayUpload = can('crm.write') && (departureId === '' || can('bookings.write'));
  // The departure's name, for whoever may read departures; the page works without it.
  const departure = useQuery({
    queryKey: ['crm', 'imports', 'departure', departureId],
    queryFn: ({ signal }) => api.get<{ id: string; code: string; title: string }>(`/departures/${departureId}`, { signal }),
    enabled: departureId !== '' && can('departures.read'),
    retry: false,
  });

  const imports = useImports({ status, departure_id: departureId, limit: url.limit, offset: url.offset });
  const upload = useUploadImport();

  const send = (file: File) => {
    setRefusal(null);
    upload.mutate(
      { file, departureId },
      {
        onSuccess: (created) => navigate(`/customers/import/${created.id}`),
        onError: (error) => setRefusal(uploadRefusal(error, t, has) ?? say(error)),
      },
    );
  };

  const columns: Column<ImportListItem>[] = [
    { key: 'file_name', header: t('crm.import.history.file'), primary: true, render: (item) => <Ltr>{item.file_name}</Ltr> },
    {
      key: 'purpose',
      header: t('crm.import.history.kind'),
      render: (item) => (
        <span className="bv-stack bv-stack--sm">
          <span>{t(`crm.import.purpose.${item.purpose}`)}</span>
          {item.departure_code ? (
            <span className="bv-muted">
              <Ltr>{item.departure_code}</Ltr>
              {item.departure_title ? ` · ${tripTitle(item)}` : ''}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'status', header: t('common.status'), render: (item) => <ImportStatusPill status={item.status} /> },
    { key: 'result', header: t('crm.import.history.result'), hideOnNarrow: true, render: (item) => (item.counts ? t('crm.import.result_short', { created: item.counts.created, merged: item.counts.merged }) : '—') },
    { key: 'created_at', header: t('common.date'), render: (item) => <DateText value={item.confirmed_at ?? item.created_at} format="datetime" /> },
    { key: 'created_by_name', header: t('crm.import.history.by'), hideOnNarrow: true, render: (item) => item.created_by_name ?? '—' },
  ];

  return (
    <>
      <PageHeader
        title={title}
        subtitle={departureId ? (departure.data ? t('crm.import.departure_for', { code: departure.data.code, title: departure.data.title }) : t('crm.import.departure_subtitle')) : t('crm.import.subtitle')}
        back={departureId ? { to: `/departures/${departureId}`, label: t('crm.import.done.see_departure') } : { to: '/customers', label: t('crm.import.back_customers') }}
      />

      <Card title={t('crm.import.upload.title')} soft>
        <div className="bv-stack">
          <p className="crm-import-lead">{t(departureId ? 'crm.import.departure_subtitle' : 'crm.import.upload.text')}</p>
          {departureId ? <p className="crm-import-lead">{t('crm.import.upload.text')}</p> : null}
          {mayUpload ? (
            <div className="bv-row">
              <FileButton variant="primary" icon="spreadsheet" accept={IMPORT_ACCEPT} maxBytes={MAX_IMPORT_BYTES} loading={upload.isPending} onFile={send} onReject={() => setRefusal(t('crm.import.too_large'))}>
                {t('crm.import.upload.button')}
              </FileButton>
            </div>
          ) : (
            <Alert tone="info">{t(can('crm.write') ? 'crm.import.upload.forbidden_departure' : 'crm.import.upload.forbidden')}</Alert>
          )}
          {refusal ? (
            <Alert tone="danger" onDismiss={() => setRefusal(null)}>
              {refusal}
            </Alert>
          ) : null}
          <p className="bv-muted crm-import-note">{t('crm.import.upload.limits')}</p>
        </div>
      </Card>

      <Card
        title={t('crm.import.history.title')}
        padding="none"
        actions={
          <Segmented<StatusFilter>
            aria-label={t('common.status')}
            size="sm"
            value={status === '' ? 'all' : status}
            onChange={(next) => url.set({ status: next === 'all' ? null : next })}
            options={[
              { value: 'all', label: t('crm.import.history.all') },
              { value: 'draft', label: t('crm.import.status.draft') },
              { value: 'confirmed', label: t('crm.import.status.confirmed') },
            ]}
          />
        }
        footer={imports.data ? <Pagination total={imports.data.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} /> : undefined}
      >
        <QueryState query={imports} isEmpty={(list) => list.total === 0 && status === ''} empty={<EmptyState compact icon="spreadsheet" title={t('crm.import.history.empty')} description={t('crm.import.history.empty_hint')} />}>
          {(list) => (
            <Table
              caption={t('crm.import.history.title')}
              columns={columns}
              rows={list.items}
              rowKey={(item) => item.id}
              loading={imports.isFetching}
              onRowClick={(item) => navigate(`/customers/import/${item.id}`)}
              empty={<EmptyState compact icon="search" title={t('common.no_results')} />}
            />
          )}
        </QueryState>
      </Card>
    </>
  );
}
