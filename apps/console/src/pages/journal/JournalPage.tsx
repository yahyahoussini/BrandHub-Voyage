// The platform journal: every action taken in the back office, newest first, filtered by who, what, when and
// (coming from an agency's page) which agency. Lines are only read here: nothing in the journal can be changed.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DateInput, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Select, useI18n } from '@voyage/ui';
import { JournalTable, actionLabel } from '../../components/JournalLines';
import { api, type ListResult } from '../../core/api';
import { usePageTitle } from '../../core/title';
import { oneOf, useUrlState } from '../../core/urlState';
import { ADMINS_KEY, type Administrator } from '../admins/data';
import { ACTION_FAMILIES, JOURNAL_KEY, KNOWN_ACTIONS, type JournalLine } from './data';

const PAGE_SIZE = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** What the action filter can hold: a whole family (the server matches an action by its beginning) or one action. */
const ACTION_FILTERS: readonly string[] = [...ACTION_FAMILIES, ...KNOWN_ACTIONS];

export function JournalPage() {
  const { t, has } = useI18n();
  const url = useUrlState();
  const q = url.get('q');
  const adminId = url.get('admin_id');
  const action = oneOf(ACTION_FILTERS, url.get('action'));
  const agencyId = url.get('agency_id');
  const from = DAY.test(url.get('from')) ? url.get('from') : '';
  const to = DAY.test(url.get('to')) ? url.get('to') : '';
  const filtered = q !== '' || adminId !== '' || action !== '' || agencyId !== '' || from !== '' || to !== '';
  usePageTitle(t('journal.title'));

  const list = useQuery({
    queryKey: [...JOURNAL_KEY, 'list', { q, adminId, action, agencyId, from, to, offset: url.offset }],
    queryFn: ({ signal }) =>
      api.get<ListResult<JournalLine>>('/audit-log', { query: { q, admin_id: adminId, action, agency_id: agencyId, from, to, limit: PAGE_SIZE, offset: url.offset }, signal }),
    placeholderData: keepPreviousData,
  });
  // Everyone who can have written a line, deactivated colleagues included.
  const admins = useQuery({
    queryKey: [...ADMINS_KEY, 'everyone'],
    queryFn: ({ signal }) => api.get<ListResult<Administrator>>('/admins', { query: { limit: 500 }, signal }),
    select: (answer) => answer.items,
  });

  const actionOptions = ACTION_FAMILIES.flatMap((family) => [
    { value: family as string, label: t('journal.filter.family_whole', { family: t(`journal.family.${family}`) }) },
    ...KNOWN_ACTIONS.filter((name) => name.startsWith(family)).map((name) => ({ value: name as string, label: actionLabel(name, t, has) })),
  ]);

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader title={t('journal.title')} subtitle={list.data ? t('journal.count', { count: list.data.total }) : t('journal.subtitle')}>
        <div className="bv-stack">
          {agencyId !== '' ? (
            <Alert
              tone="info"
              actions={
                <Button size="sm" onClick={() => url.set({ agency_id: null })}>
                  {t('journal.filter.agency_remove')}
                </Button>
              }
            >
              {t('journal.filter.agency')}
            </Alert>
          ) : null}
          <div className="con-filters">
            <Field label={t('common.search')} hideLabel>
              <SearchInput value={q} placeholder={t('journal.filter.search')} onChange={(value) => url.set({ q: value })} />
            </Field>
            <Field label={t('journal.filter.admin')} hideLabel>
              <Select<string>
                value={adminId}
                onChange={(value) => url.set({ admin_id: value })}
                placeholder={t('journal.filter.admin_all')}
                options={(admins.data ?? []).map((admin) => ({ value: admin.id, label: admin.full_name }))}
              />
            </Field>
            <Field label={t('journal.filter.family')} hideLabel>
              <Select<string> value={action} onChange={(value) => url.set({ action: value })} placeholder={t('journal.filter.family_all')} options={actionOptions} />
            </Field>
            <div className="con-filters__pair">
              <Field label={t('journal.filter.from')}>
                <DateInput value={from} max={to === '' ? undefined : to} onChange={(value) => url.set({ from: value })} />
              </Field>
              <Field label={t('journal.filter.to')}>
                <DateInput value={to} min={from === '' ? undefined : from} onChange={(value) => url.set({ to: value })} />
              </Field>
            </div>
          </div>
        </div>
      </PageHeader>

      <QueryState
        query={list}
        isEmpty={(data) => data.total === 0}
        empty={
          filtered ? (
            <EmptyState
              icon="search"
              title={t('common.no_results')}
              description={t('journal.empty_filtered')}
              action={
                <Button icon="reset" onClick={() => url.reset()}>
                  {t('journal.reset_filters')}
                </Button>
              }
            />
          ) : (
            <EmptyState icon="audit" title={t('journal.empty')} />
          )
        }
      >
        {(data) => (
          <Card
            padding="none"
            footer={<Pagination total={data.total} limit={PAGE_SIZE} offset={url.offset} onChange={(offset) => url.set({ offset: String(offset) })} />}
          >
            <JournalTable lines={data.items} loading={list.isFetching} showAgencyLink={agencyId === ''} />
          </Card>
        )}
      </QueryState>
    </div>
  );
}
