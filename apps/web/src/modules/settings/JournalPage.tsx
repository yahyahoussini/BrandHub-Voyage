// /settings/journal: the agency's journal of who did what, newest first. Read-only (the database refuses changes to it).
// Every filter lives in the address, so another screen can link to the lines of one record (?entity_type=&entity_id=).
// An action reads in the reader's language (the server words it); its code stays beneath, for whoever reports a problem.
import { useState } from 'react';
import { Alert, Button, Card, DateInput, DateText, DescriptionList, EmptyState, Field, Modal, PageHeader, Pagination, QueryState, SearchInput, Select, Table, type Column } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useEveryUser, useJournal, useJournalActions, type JournalEntry } from './data';
import { DESK, Ltr, SettingsNav, labelOf } from './parts';
import { PAGE_SIZES, useListUrl } from './url';
import './settings.css';

const FILTERS = ['q', 'user_id', 'action', 'entity_type', 'entity_id', 'from', 'to'] as const;

/** The areas of the application, by the start of their journal actions ("booking.confirmed" is in "booking"). */
const AREAS = [
  'agency',
  'branch',
  'user',
  'role',
  'person',
  'organisation',
  'lead',
  'supplier',
  'supplier_contract',
  'hotel',
  'service',
  'departure',
  'booking',
  'rooming',
  'visa_case',
  'payment',
  'refund',
  'expense',
  'cash_session',
  'invoice',
  'supplier_invoice',
  'supplier_payment',
  'commission_',
  'incident',
  'feedback',
] as const;
type Area = (typeof AREAS)[number];

/** What the server filters on: actions starting with this text. "commission_" covers its rules, entries and settlements. */
const prefixOf = (area: Area) => (area.endsWith('_') ? area : `${area}.`);
const areaOf = (action: string): Area | undefined => AREAS.find((area) => action.startsWith(prefixOf(area)));
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

export function JournalPage() {
  const { t, lang } = useI18n();
  const url = useListUrl(FILTERS);
  const { values } = url;
  const people = useEveryUser();
  const catalogue = useJournalActions();
  const [opened, setOpened] = useState<JournalEntry | null>(null);
  usePageTitle(t('settings.journal.title'));

  // The address holds either an area ("booking.") or one action of it ("booking.confirmed"): the server keeps the actions
  // that start with it, and no action's code starts another's.
  const area = areaOf(values.action) ?? '';
  const actions = area === '' ? [] : (catalogue.data ?? []).filter((one) => one.action.startsWith(prefixOf(area)));
  const action = actions.some((one) => one.action === values.action) ? values.action : '';
  const from = isDay(values.from) ? values.from : '';
  const to = isDay(values.to) ? values.to : '';
  const journal = useJournal({ q: values.q, user_id: values.user_id, action: values.action, entity_type: values.entity_type, entity_id: values.entity_id, from, to, limit: url.limit, offset: url.offset });
  const filtered = url.count(FILTERS) > 0;
  const areaName = (code: string) => {
    const found = areaOf(code);
    return found ? t(`settings.journal.area.${found}`) : null;
  };
  /** What the action is called: the server's wording, or its area for a line an older version wrote. */
  const actionName = (entry: JournalEntry) => (entry.action_label ? labelOf(entry.action_label, lang) : areaName(entry.action));

  const columns: Column<JournalEntry>[] = [
    { key: 'at', header: t('settings.journal.at'), primary: true, render: (entry) => <DateText value={entry.at} format="datetime" /> },
    { key: 'user_name', header: t('settings.journal.user'), render: (entry) => entry.user_name ?? <span className="bv-muted">{t('settings.journal.system')}</span> },
    {
      key: 'action',
      header: t('settings.journal.action'),
      render: (entry) => (
        <span className="settings-name">
          {actionName(entry) ? <span>{actionName(entry)}</span> : null}
          <span className="settings-name__sub">
            <Ltr>{entry.action}</Ltr>
          </span>
        </span>
      ),
    },
    { key: 'summary', header: t('settings.journal.summary'), render: (entry) => entry.summary ?? <span className="bv-muted">—</span> },
  ];

  return (
    <>
      <PageHeader title={t('settings.journal.title')} subtitle={journal.data ? t('settings.journal.count', { count: journal.data.total }) : t('settings.journal.subtitle')}>
        <SettingsNav />
        <div className="settings-filters" role="search" aria-label={t('common.filters')}>
          <Field label={t('common.search')}>
            <SearchInput value={values.q} onChange={(q) => url.set({ q })} placeholder={t('settings.journal.search')} autoFocus={DESK} />
          </Field>
          <Field label={t('settings.journal.user')}>
            <Select
              value={values.user_id}
              onChange={(user_id) => url.set({ user_id })}
              placeholder={t('settings.journal.all_users')}
              options={(people.data ?? []).map((person) => ({ value: person.id, label: person.is_active ? person.full_name : t('settings.journal.former', { name: person.full_name }) }))}
            />
          </Field>
          <Field label={t('settings.journal.area')}>
            <Select<Area>
              value={area}
              onChange={(chosen) => url.set({ action: chosen === '' ? null : prefixOf(chosen) })}
              placeholder={t('settings.journal.all_areas')}
              options={AREAS.map((one) => ({ value: one, label: t(`settings.journal.area.${one}`) }))}
            />
          </Field>
          {area !== '' && actions.length > 0 ? (
            <Field label={t('settings.journal.action')}>
              <Select
                value={action}
                onChange={(chosen) => url.set({ action: chosen === '' ? prefixOf(area) : chosen })}
                placeholder={t('settings.journal.all_actions')}
                options={actions.map((one) => ({ value: one.action, label: labelOf(one.label, lang) }))}
              />
            </Field>
          ) : null}
          <Field label={t('settings.journal.from')}>
            <DateInput value={from} max={to || undefined} onChange={(day) => url.set({ from: day })} />
          </Field>
          <Field label={t('settings.journal.to')}>
            <DateInput value={to} min={from || undefined} onChange={(day) => url.set({ to: day })} />
          </Field>
        </div>
        {values.entity_id !== '' || filtered ? (
          <div className="settings-toolbar">
            {values.entity_id !== '' ? (
              <Alert tone="info" actions={<Button size="sm" onClick={() => url.set({ entity_type: null, entity_id: null })}>{t('settings.journal.all_records')}</Button>}>
                {t('settings.journal.one_record')}
              </Alert>
            ) : null}
            {filtered ? (
              <Button variant="ghost" size="sm" icon="reset" onClick={url.reset}>
                {t('common.reset')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </PageHeader>

      <QueryState query={journal} isEmpty={(list) => list.total === 0 && !filtered} empty={<EmptyState icon="audit" title={t('settings.journal.empty')} description={t('settings.journal.empty_hint')} />}>
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={url.limit} offset={url.offset} onChange={url.setOffset} pageSizes={PAGE_SIZES} onLimitChange={url.setLimit} />}>
            <Table
              caption={t('settings.journal.title')}
              columns={columns}
              rows={list.items}
              rowKey={(entry) => entry.id}
              loading={journal.isFetching}
              onRowClick={setOpened}
              empty={<EmptyState compact icon="search" title={t('common.no_results')} description={t('settings.journal.no_match')} />}
            />
          </Card>
        )}
      </QueryState>

      {opened ? <EntryDetail entry={opened} actionName={actionName(opened)} onClose={() => setOpened(null)} /> : null}
    </>
  );
}

/** One line in full: what the table leaves out (the record, the address it came from, what was recorded with it). */
function EntryDetail({ entry, actionName, onClose }: { entry: JournalEntry; actionName: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const hasDetail = entry.detail !== null && entry.detail !== undefined && !(typeof entry.detail === 'object' && Object.keys(entry.detail as object).length === 0);
  return (
    <Modal open onClose={onClose} size="lg" title={t('settings.journal.entry_title')} description={entry.summary ?? undefined} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <div className="bv-stack">
        <DescriptionList
          items={[
            { label: t('settings.journal.at'), value: <DateText value={entry.at} format="datetime" /> },
            { label: t('settings.journal.user'), value: entry.user_name ?? t('settings.journal.system') },
            {
              label: t('settings.journal.action'),
              value: (
                <span className="settings-name">
                  {actionName ? <span>{actionName}</span> : null}
                  <span className="settings-name__sub">
                    <Ltr>{entry.action}</Ltr>
                  </span>
                </span>
              ),
            },
            { label: t('settings.journal.record'), value: entry.entity_type ? <Ltr>{entry.entity_type}</Ltr> : null },
            { label: t('settings.journal.record_id'), value: entry.entity_id ? <Ltr>{entry.entity_id}</Ltr> : null, wide: true },
            { label: t('settings.journal.ip'), value: entry.ip ? <Ltr>{entry.ip}</Ltr> : null },
          ]}
        />
        <section className="bv-stack bv-stack--sm" aria-label={t('settings.journal.detail')}>
          <strong>{t('settings.journal.detail')}</strong>
          {hasDetail ? <pre className="settings-detail">{JSON.stringify(entry.detail, null, 2)}</pre> : <p className="bv-muted">{t('settings.journal.no_detail')}</p>}
        </section>
      </div>
    </Modal>
  );
}
