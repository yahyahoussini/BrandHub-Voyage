// /customers/:id: one person's file — identity, papers, family and what the agency has done with them.
import { useParams, useSearchParams } from 'react-router-dom';
import { Alert, AppLink, Badge, Button, Card, DateText, DescriptionList, Menu, PageHeader, QueryState, StatusPill, TabPanel, Tabs, useConfirm, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { CustomerDocuments } from './CustomerDocuments';
import { CustomerPhoto } from './CustomerPhoto';
import { CustomerHistory } from './CustomerHistory';
import { CustomerRelations } from './CustomerRelations';
import { usePerson, useUpdatePerson, type PersonDetail } from './data';
import { personName, personNameAr } from './format';
import { Ltr, countryName } from './parts';
import './crm.css';

type Tab = 'documents' | 'family' | 'history';
const TABS: readonly Tab[] = ['documents', 'family', 'history'];

export function CustomerPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const person = usePerson(id);
  usePageTitle(person.data ? personName(person.data) : t('crm.customer.title'));

  return (
    <>
      {person.data === undefined ? <PageHeader title={t('crm.customer.title')} back={{ to: '/customers', label: t('crm.customers.title') }} /> : null}
      <QueryState query={person}>{(loaded) => <CustomerFile key={loaded.id} person={loaded} />}</QueryState>
    </>
  );
}

function CustomerFile({ person }: { person: PersonDetail }) {
  const { t, lang } = useI18n();
  const { can, branches } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const update = useUpdatePerson(person.id);
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: Tab = TABS.includes(asked as Tab) ? (asked as Tab) : 'documents';
  const mayWrite = can('crm.write');
  const name = personName(person);
  const arabic = personNameAr(person);
  const branch = branches.find((candidate) => candidate.id === person.branch_id);

  const setArchived = async (archived: boolean) => {
    if (archived && !(await confirm({ title: t('crm.customer.archive_title', { name }), message: t('crm.customer.archive_text'), confirmLabel: t('crm.customer.archive'), confirmIcon: 'archive' }))) return;
    update.mutate({ is_archived: archived }, { onSuccess: () => toast.success(t(archived ? 'crm.customer.archived' : 'crm.customer.restored')), onError: (error) => toast.error(error) });
  };

  return (
    <>
      <PageHeader
        title={name}
        subtitle={
          arabic ? (
            <span lang="ar" dir="rtl">
              {arabic}
            </span>
          ) : undefined
        }
        meta={person.is_archived ? <StatusPill tone="neutral" icon="archive">{t('common.archived')}</StatusPill> : undefined}
        back={{ to: '/customers', label: t('crm.customers.title') }}
        actions={
          <>
            {mayWrite ? (
              <Menu
                label={t('common.actions')}
                items={[
                  { id: 'lead', label: t('crm.customer.new_lead'), icon: 'lead', to: `/leads?new=1&person_id=${person.id}`, hidden: person.is_archived },
                  person.is_archived
                    ? { id: 'restore', label: t('crm.customer.restore'), icon: 'undo', onSelect: () => void setArchived(false) }
                    : { id: 'archive', label: t('crm.customer.archive'), icon: 'archive', tone: 'danger', onSelect: () => void setArchived(true) },
                ]}
              />
            ) : null}
            {can(['visa.read', 'bookings.read', 'departures.read']) && !person.is_archived ? (
              <Button icon="chat" to={`/messages/whatsapp/person/${person.id}`}>
                {t('crm.customer.whatsapp')}
              </Button>
            ) : null}
            {mayWrite ? (
              <Button icon="edit" to={`/customers/${person.id}/edit`}>
                {t('common.edit')}
              </Button>
            ) : null}
            {can('bookings.write') && !person.is_archived ? (
              <Button variant="primary" icon="booking" to={`/bookings/new?person_id=${person.id}`}>
                {t('crm.customer.new_booking')}
              </Button>
            ) : null}
          </>
        }
      />

      {person.is_archived ? (
        <Alert
          tone="warn"
          title={t('crm.customer.archived_notice')}
          actions={
            mayWrite ? (
              <Button size="sm" icon="undo" loading={update.isPending} onClick={() => void setArchived(false)}>
                {t('crm.customer.restore')}
              </Button>
            ) : undefined
          }
        >
          {t('crm.customer.archived_text')}
        </Alert>
      ) : null}

      <Card title={t('crm.customer.section.identity')}>
        <DescriptionList
          columns={3}
          items={[
            { label: t('crm.field.civility'), value: person.civility ? t(`crm.civility.${person.civility}`) : null },
            { label: t('crm.field.sex'), value: person.sex ? t(`crm.sex.${person.sex}`) : null },
            { label: t('crm.field.birth_date'), value: person.birth_date ? <DateText value={person.birth_date} /> : null },
            { label: t('crm.field.birth_place'), value: person.birth_place },
            { label: t('crm.field.nationality'), value: countryName(person.nationality?.trim(), lang) },
            { label: t('crm.field.cin'), value: person.cin ? <Ltr>{person.cin}</Ltr> : null },
            { label: t('common.phone'), value: person.phone ? <AppLink to={`tel:${person.phone}`}><Ltr>{person.phone}</Ltr></AppLink> : null },
            { label: t('crm.field.phone2'), value: person.phone2 ? <Ltr>{person.phone2}</Ltr> : null, hidden: !person.phone2 },
            { label: t('crm.field.whatsapp'), value: person.whatsapp ? <Ltr>{person.whatsapp}</Ltr> : null, hidden: !person.whatsapp },
            { label: t('common.email'), value: person.email ? <AppLink to={`mailto:${person.email}`}><Ltr>{person.email}</Ltr></AppLink> : null },
            { label: t('common.city'), value: person.city },
            { label: t('common.address'), value: person.address },
            { label: t('crm.field.profession'), value: person.profession, hidden: !person.profession },
            {
              label: t('crm.field.emergency'),
              value: person.emergency_name || person.emergency_phone ? (
                <span className="crm-inline">
                  {person.emergency_name}
                  {person.emergency_phone ? <Ltr>{person.emergency_phone}</Ltr> : null}
                </span>
              ) : null,
              hidden: !person.emergency_name && !person.emergency_phone,
            },
            { label: t('crm.field.source'), value: person.source, hidden: !person.source },
            { label: t('common.branch'), value: branch?.name, hidden: branches.length < 2 },
            { label: t('crm.field.marketing_consent'), value: t(person.marketing_consent ? 'crm.filter.consent_yes' : 'crm.filter.consent_no') },
            { label: t('common.created_at'), value: <DateText value={person.created_at} /> },
            { label: t('crm.field.special_needs'), value: person.special_needs ? <span className="crm-prewrap">{person.special_needs}</span> : null, wide: true, hidden: !person.special_needs },
            { label: t('common.notes'), value: person.notes ? <span className="crm-prewrap">{person.notes}</span> : null, wide: true, hidden: !person.notes },
          ]}
        />
      </Card>

      <Tabs<Tab>
        aria-label={t('crm.customer.sections')}
        idBase="crm-customer"
        value={tab}
        onChange={(next) =>
          setParams(
            (current) => {
              const updated = new URLSearchParams(current);
              if (next === 'documents') updated.delete('tab');
              else updated.set('tab', next);
              return updated;
            },
            { replace: true },
          )
        }
        tabs={[
          { id: 'documents', label: t('crm.customer.tab.documents'), icon: 'passport', badge: <Badge>{person.documents.length}</Badge> },
          { id: 'family', label: t('crm.customer.tab.family'), icon: 'users', badge: <Badge>{person.relations.length}</Badge> },
          { id: 'history', label: t('crm.customer.tab.history'), icon: 'history' },
        ]}
      />
      <TabPanel idBase="crm-customer" id="documents" value={tab}>
        <div className="bv-stack bv-stack--lg">
          <CustomerDocuments person={person} />
          <CustomerPhoto person={person} />
        </div>
      </TabPanel>
      <TabPanel idBase="crm-customer" id="family" value={tab}>
        <CustomerRelations person={person} />
      </TabPanel>
      <TabPanel idBase="crm-customer" id="history" value={tab}>
        <CustomerHistory person={person} />
      </TabPanel>
    </>
  );
}
