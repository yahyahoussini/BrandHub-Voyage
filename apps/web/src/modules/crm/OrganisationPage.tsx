// /organisations/:id: one organisation — legal identifiers, contact, how many bookings name it.
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, AppLink, ApiError, Button, Card, DateText, DescriptionList, Menu, PageHeader, QueryState, StatusPill, useConfirm, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { OrganisationForm } from './OrganisationForm';
import { useArchiveOrganisation, useDeleteOrganisation, useOrganisation, type OrganisationDetail } from './organisationsData';
import { Ltr } from './parts';
import './crm.css';

export function OrganisationPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const organisation = useOrganisation(id);
  usePageTitle(organisation.data?.name ?? t('crm.organisation.title'));

  return (
    <>
      {organisation.data === undefined ? <PageHeader title={t('crm.organisation.title')} back={{ to: '/organisations', label: t('crm.organisations.title') }} /> : null}
      <QueryState query={organisation}>{(loaded) => <OrganisationFile key={loaded.id} organisation={loaded} />}</QueryState>
    </>
  );
}

function OrganisationFile({ organisation }: { organisation: OrganisationDetail }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const archive = useArchiveOrganisation(organisation.id);
  const remove = useDeleteOrganisation(organisation.id);
  const [editing, setEditing] = useState(false);
  const [inUse, setInUse] = useState(false);
  const mayWrite = can('crm.write');

  const setArchived = async (archived: boolean) => {
    if (archived && !(await confirm({ title: t('crm.organisation.archive_title', { name: organisation.name }), message: t('crm.organisation.archive_text'), confirmLabel: t('crm.organisation.archive'), confirmIcon: 'archive' }))) return;
    archive.mutate(archived, {
      onSuccess: () => {
        setInUse(false);
        toast.success(t(archived ? 'crm.organisation.archived' : 'crm.organisation.restored'));
      },
      onError: (error) => toast.error(error),
    });
  };

  const drop = async () => {
    if (!(await confirm({ title: t('crm.organisation.delete_title', { name: organisation.name }), message: t('crm.organisation.delete_text'), confirmLabel: t('common.delete'), tone: 'danger', confirmIcon: 'delete' }))) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(t('common.deleted'));
        navigate('/organisations', { replace: true });
      },
      // A booking or an invoice names it: the page says what to do instead.
      onError: (error) => (error instanceof ApiError && error.code === 'still_referenced' ? setInUse(true) : toast.error(error)),
    });
  };

  return (
    <>
      <PageHeader
        title={organisation.name}
        subtitle={t(`crm.organisation.kind.${organisation.kind}`)}
        meta={organisation.is_archived ? <StatusPill tone="neutral" icon="archive">{t('common.archived')}</StatusPill> : undefined}
        back={{ to: '/organisations', label: t('crm.organisations.title') }}
        actions={
          mayWrite ? (
            <>
              <Menu
                label={t('common.actions')}
                items={[
                  organisation.is_archived
                    ? { id: 'restore', label: t('crm.organisation.restore'), icon: 'undo', onSelect: () => void setArchived(false) }
                    : { id: 'archive', label: t('crm.organisation.archive'), icon: 'archive', onSelect: () => void setArchived(true) },
                  { type: 'separator' },
                  { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: () => void drop() },
                ]}
              />
              <Button variant="primary" icon="edit" onClick={() => setEditing(true)}>
                {t('common.edit')}
              </Button>
            </>
          ) : undefined
        }
      />

      {inUse ? (
        <Alert
          tone="warn"
          title={t('crm.organisation.in_use_title')}
          onDismiss={() => setInUse(false)}
          actions={
            organisation.is_archived ? undefined : (
              <Button size="sm" icon="archive" loading={archive.isPending} onClick={() => void setArchived(true)}>
                {t('crm.organisation.archive')}
              </Button>
            )
          }
        >
          {t('crm.organisation.in_use_text')}
        </Alert>
      ) : null}

      {organisation.is_archived ? (
        <Alert
          tone="warn"
          title={t('crm.organisation.archived_notice')}
          actions={
            mayWrite ? (
              <Button size="sm" icon="undo" loading={archive.isPending} onClick={() => void setArchived(false)}>
                {t('crm.organisation.restore')}
              </Button>
            ) : undefined
          }
        >
          {t('crm.organisation.archived_text')}
        </Alert>
      ) : null}

      <Card title={t('crm.organisation.section.identity')}>
        <DescriptionList
          columns={3}
          items={[
            { label: t('common.type'), value: t(`crm.organisation.kind.${organisation.kind}`) },
            { label: t('crm.organisation.ice'), value: organisation.ice ? <Ltr>{organisation.ice}</Ltr> : null },
            { label: t('crm.organisation.rc'), value: organisation.rc ? <Ltr>{organisation.rc}</Ltr> : null },
            { label: t('crm.organisation.if_no'), value: organisation.if_no ? <Ltr>{organisation.if_no}</Ltr> : null },
            { label: t('common.city'), value: organisation.city },
            { label: t('common.address'), value: organisation.address },
          ]}
        />
      </Card>

      <Card title={t('crm.organisation.section.contact')}>
        <DescriptionList
          columns={3}
          items={[
            { label: t('crm.organisation.contact_name'), value: organisation.contact_name },
            { label: t('common.phone'), value: organisation.phone ? <AppLink to={`tel:${organisation.phone}`}><Ltr>{organisation.phone}</Ltr></AppLink> : null },
            { label: t('common.email'), value: organisation.email ? <AppLink to={`mailto:${organisation.email}`}><Ltr>{organisation.email}</Ltr></AppLink> : null },
            { label: t('crm.organisation.bookings'), value: t('crm.organisation.booking_count', { count: organisation.booking_count }) },
            { label: t('common.created_at'), value: <DateText value={organisation.created_at} /> },
            { label: t('common.notes'), value: organisation.notes ? <span className="crm-prewrap">{organisation.notes}</span> : null, wide: true, hidden: !organisation.notes },
          ]}
        />
      </Card>

      {editing ? <OrganisationForm organisation={organisation} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} /> : null}
    </>
  );
}
