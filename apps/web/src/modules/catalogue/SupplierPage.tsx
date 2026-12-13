// /suppliers/:id — one supplier: who it is, who to call, how it is paid, its contracts and the files kept on it.
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateText,
  DescriptionList,
  EmptyState,
  FileButton,
  IconButton,
  Money,
  PageHeader,
  QueryState,
  StatusPill,
  Table,
  enumKey,
  isApiError,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { ContractDialog } from './ContractDialog';
import { SupplierDialog } from './SupplierDialog';
import { MAX_FILE_BYTES, useSupplier, useSupplierFileWrites, useSupplierFiles, useSupplierWrites, type Attachment, type ContractRow, type SupplierDetail } from './data';
import { CONTRACT_ICON, CONTRACT_TONE, countryName, fileSizeText, useSay } from './lib';
import { ArchivedPill, RecordMenu, useDownloadFile } from './parts';
import './catalogue.css';

function Files({ supplier, mayWrite }: { supplier: SupplierDetail; mayWrite: boolean }) {
  const { t, lang } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const say = useSay();
  const download = useDownloadFile();
  const files = useSupplierFiles(supplier.id);
  const { upload, remove } = useSupplierFileWrites(supplier.id);
  const contractFiles = new Set(supplier.contracts.map((contract) => contract.attachment_id).filter(Boolean));

  const removeFile = async (file: Attachment) => {
    const yes = await confirm({ title: t('catalogue.files.delete_title', { name: file.file_name }), message: t('catalogue.files.delete_message'), confirmLabel: t('common.delete'), confirmIcon: 'delete', tone: 'danger' });
    if (yes) remove.mutate(file.id, { onSuccess: () => toast.success(t('common.deleted')), onError: (error) => void toast.error(say(error)) });
  };

  return (
    <Card
      title={t('catalogue.files.title')}
      subtitle={t('catalogue.files.accepted')}
      actions={
        mayWrite ? (
          <FileButton
            size="sm"
            icon="upload"
            maxBytes={MAX_FILE_BYTES}
            loading={upload.isPending}
            onFile={(file) => upload.mutate(file, { onSuccess: (stored) => toast.success(t('catalogue.files.added', { name: stored.file_name })), onError: (error) => void toast.error(say(error)) })}
            onReject={() => void toast.error(t('catalogue.rule.file_too_large'))}
          >
            {t('catalogue.files.add')}
          </FileButton>
        ) : null
      }
    >
      <QueryState query={files} isEmpty={(list) => list.length === 0} empty={<EmptyState compact icon="attach" title={t('catalogue.files.empty')} />}>
        {(list) => (
          <ul className="catalogue-files">
            {list.map((file) => (
              <li key={file.id} className="catalogue-files__item">
                <span className="catalogue-name">
                  <span className="catalogue-name__title">{file.file_name}</span>
                  <span className="catalogue-name__meta">
                    {contractFiles.has(file.id) ? `${t('catalogue.files.of_contract')} · ` : ''}
                    {fileSizeText(file.size_bytes, lang, t)} · <DateText value={file.created_at} />
                    {file.uploaded_by_name ? ` · ${file.uploaded_by_name}` : ''}
                  </span>
                </span>
                <span className="catalogue-row-actions">
                  <IconButton icon="download" variant="ghost" size="sm" label={t('catalogue.files.download_one', { name: file.file_name })} onClick={() => download(file.id, file.file_name)} />
                  {mayWrite ? <IconButton icon="delete" variant="ghost" size="sm" label={t('catalogue.files.delete_one', { name: file.file_name })} onClick={() => void removeFile(file)} /> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Card>
  );
}

function Loaded({ supplier }: { supplier: SupplierDetail }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const writes = useSupplierWrites();
  const mayWrite = can('catalogue.write');
  const [editing, setEditing] = useState(false);
  const [contractDialog, setContractDialog] = useState<{ contract: ContractRow | null } | null>(null);
  usePageTitle(supplier.name);

  const contractColumns: Column<ContractRow>[] = [
    {
      key: 'kind',
      header: t('catalogue.contract.one'),
      primary: true,
      render: (contract) => (
        <span className="catalogue-name">
          <span className="catalogue-name__title">{t(enumKey('supplier_contract_kind', contract.kind))}</span>
          {contract.reference || contract.season_label ? <span className="catalogue-name__meta">{[contract.reference, contract.season_label].filter(Boolean).join(' · ')}</span> : null}
        </span>
      ),
    },
    {
      key: 'dates',
      header: t('catalogue.contract.period'),
      render: (contract) =>
        contract.starts_on || contract.ends_on ? (
          <span className="bv-nowrap">
            <DateText value={contract.starts_on} /> → <DateText value={contract.ends_on} />
          </span>
        ) : (
          <span className="bv-muted">{t('catalogue.contract.no_dates')}</span>
        ),
    },
    {
      key: 'status',
      header: t('common.status'),
      render: (contract) => (
        <StatusPill tone={CONTRACT_TONE[contract.status]} icon={CONTRACT_ICON[contract.status]}>
          {t(`catalogue.contract_status.${contract.status}`)}
        </StatusPill>
      ),
    },
    {
      key: 'total_minor',
      header: t('catalogue.contract.total'),
      numeric: true,
      hideOnNarrow: true,
      render: (contract) => (contract.total_minor === null ? <span className="bv-muted">—</span> : <Money minor={contract.total_minor} currency={contract.currency} />),
    },
  ];

  return (
    <>
      <PageHeader
        title={supplier.name}
        subtitle={supplier.legal_name ?? undefined}
        back={{ to: '/suppliers', label: t('catalogue.suppliers.title') }}
        meta={
          <span className="catalogue-head-meta">
            <Badge tone="supplier">{t(enumKey('supplier_kind', supplier.kind))}</Badge>
            {supplier.is_active ? null : <ArchivedPill />}
          </span>
        }
        actions={
          mayWrite ? (
            <>
              <RecordMenu what="supplier" record={supplier} writes={writes} labelled onDeleted={() => navigate('/suppliers', { replace: true })} />
              <Button variant="primary" icon="edit" onClick={() => setEditing(true)}>
                {t('common.edit')}
              </Button>
            </>
          ) : null
        }
      />

      <div className="bv-stack">
        {supplier.is_active ? null : <Alert tone="warn">{t('catalogue.supplier.archived_banner')}</Alert>}

        <div className="catalogue-grid">
          <Card title={t('catalogue.supplier.identity')}>
            <DescriptionList
              items={[
                { label: t('common.type'), value: t(enumKey('supplier_kind', supplier.kind)) },
                { label: t('catalogue.supplier.legal_name'), value: supplier.legal_name },
                { label: t('common.city'), value: supplier.city },
                { label: t('common.country'), value: countryName(supplier.country, lang) },
                { label: t('catalogue.supplier.iata_code'), value: supplier.iata_code ? <span dir="ltr">{supplier.iata_code}</span> : null },
                { label: t('catalogue.supplier.licence_no'), value: supplier.licence_no ? <span dir="ltr">{supplier.licence_no}</span> : null },
                { label: t('catalogue.supplier.default_currency'), value: <span dir="ltr">{supplier.default_currency}</span> },
                { label: t('common.notes'), value: supplier.notes ? <span className="catalogue-text">{supplier.notes}</span> : null, wide: true },
              ]}
            />
          </Card>

          <div className="bv-stack">
            <Card title={t('catalogue.supplier.contact')}>
              <DescriptionList
                columns={1}
                items={[
                  { label: t('catalogue.supplier.contact_name'), value: supplier.contact_name },
                  {
                    label: t('common.phone'),
                    value: supplier.phone ? (
                      <a href={`tel:${supplier.phone.replace(/[^+0-9]/g, '')}`} dir="ltr">
                        {supplier.phone}
                      </a>
                    ) : null,
                  },
                  {
                    label: t('common.email'),
                    value: supplier.email ? (
                      <a href={`mailto:${supplier.email}`} dir="ltr">
                        {supplier.email}
                      </a>
                    ) : null,
                  },
                ]}
              />
            </Card>
            <Card title={t('catalogue.supplier.payment')}>
              <DescriptionList
                columns={1}
                items={[
                  { label: t('catalogue.supplier.payment_terms'), value: supplier.payment_terms ? <span className="catalogue-text">{supplier.payment_terms}</span> : null },
                  // Bank details show only when the endpoint answered them.
                  {
                    label: t('catalogue.supplier.bank_details'),
                    value: supplier.bank_details ? (
                      <span className="catalogue-text" dir="auto">
                        {supplier.bank_details}
                      </span>
                    ) : null,
                    hidden: !('bank_details' in supplier),
                  },
                ]}
              />
            </Card>
          </div>
        </div>

        <Card
          title={t('catalogue.contracts.title')}
          padding="none"
          actions={
            <span className="catalogue-row-actions">
              {supplier.contracts.length > 0 ? (
                <Button size="sm" variant="ghost" to={`/contracts?supplier_id=${supplier.id}`}>
                  {t('catalogue.supplier.all_contracts')}
                </Button>
              ) : null}
              {mayWrite && supplier.is_active ? (
                <Button size="sm" icon="add" onClick={() => setContractDialog({ contract: null })}>
                  {t('catalogue.contract.new')}
                </Button>
              ) : null}
            </span>
          }
        >
          <Table
            caption={t('catalogue.contracts.title')}
            columns={contractColumns}
            rows={supplier.contracts}
            rowKey={(contract) => contract.id}
            onRowClick={mayWrite ? (contract) => setContractDialog({ contract }) : undefined}
            empty={<EmptyState compact icon="contract" title={t('catalogue.supplier.no_contracts')} />}
          />
        </Card>

        <Files supplier={supplier} mayWrite={mayWrite} />

        <p className="catalogue-links">
          <Button size="sm" variant="ghost" icon="hotel" to={`/hotels?supplier_id=${supplier.id}`}>
            {t('catalogue.supplier.its_hotels')}
          </Button>
          <Button size="sm" variant="ghost" icon="service" to={`/services?supplier_id=${supplier.id}`}>
            {t('catalogue.supplier.its_services')}
          </Button>
        </p>
      </div>

      {editing ? <SupplierDialog supplier={supplier} onClose={() => setEditing(false)} /> : null}
      {contractDialog ? <ContractDialog contract={contractDialog.contract} supplier={supplier} onClose={() => setContractDialog(null)} /> : null}
    </>
  );
}

export function SupplierPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const supplier = useSupplier(id);
  return (
    <QueryState
      query={supplier}
      renderError={(error, retry) => (
        <EmptyState
          icon={isApiError(error) && error.status === 404 ? 'search' : 'warning'}
          title={isApiError(error) && error.status === 404 ? t('catalogue.supplier.not_found') : t('common.error.load')}
          description={isApiError(error) && error.status === 404 ? t('catalogue.supplier.not_found_hint') : undefined}
          action={
            isApiError(error) && error.status === 404 ? (
              <Button to="/suppliers">{t('catalogue.supplier.back_to_list')}</Button>
            ) : (
              <Button icon="refresh" onClick={retry}>
                {t('common.retry')}
              </Button>
            )
          }
        />
      )}
    >
      {(loaded) => <Loaded supplier={loaded} />}
    </QueryState>
  );
}
