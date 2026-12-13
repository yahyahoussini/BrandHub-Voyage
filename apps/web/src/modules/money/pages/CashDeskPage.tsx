// /cash — the cash desk: the cashier's open session (or opening one), its movements, closing with the count;
// the history of sessions; the desks. A supervisor sees every cashier's sessions and manages the desks.
import { useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Card,
  DateInput,
  DateText,
  Drawer,
  EmptyState,
  Field,
  FormGrid,
  Money,
  MoneyInput,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  Skeleton,
  StatusPill,
  TabPanel,
  Table,
  Tabs,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { type SessionFilters, type SessionListItem, type SessionSheet, useCashDesks, useCurrentSession, useOpenSession, useSession, useSessions } from '../data/cash';
import { useSay, varianceKey } from '../lib';
import { DesksPanel } from '../parts/DesksPanel';
import { SessionSheetView } from '../parts/SessionSheetView';
import '../money.css';

type Tab = 'mine' | 'sessions' | 'desks';
const PAGE_SIZE = 25;

export function CashDeskPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const operates = can('cash.operate');
  const supervises = can('cash.supervise');
  const [tab, setTab] = useState<Tab>(operates ? 'mine' : 'sessions');
  /** The session whose sheet is open in the side panel. */
  const [sheetId, setSheetId] = useState<string | null>(null);
  usePageTitle(t('money.cash.title'));

  const tabs: { id: Tab; label: string }[] = [
    ...(operates ? [{ id: 'mine' as const, label: t('money.cash.tab_mine') }] : []),
    { id: 'sessions', label: t(supervises ? 'money.cash.tab_all_sessions' : 'money.cash.tab_my_sessions') },
    { id: 'desks', label: t('money.cash.tab_desks') },
  ];

  return (
    <>
      <PageHeader title={t('money.cash.title')} subtitle={t(supervises ? 'money.cash.subtitle_supervisor' : 'money.cash.subtitle')}>
        <Tabs aria-label={t('money.cash.title')} idBase="money-cash" value={tab} onChange={setTab} tabs={tabs} />
      </PageHeader>
      {operates ? (
        <TabPanel idBase="money-cash" id="mine" value={tab}>
          <MySession onShowSheet={setSheetId} onShowDesks={() => setTab('desks')} />
        </TabPanel>
      ) : null}
      <TabPanel idBase="money-cash" id="sessions" value={tab}>
        <SessionsHistory supervises={supervises} onOpen={setSheetId} />
      </TabPanel>
      <TabPanel idBase="money-cash" id="desks" value={tab}>
        <DesksPanel onShowSession={setSheetId} />
      </TabPanel>
      <SheetDrawer id={sheetId} onClose={() => setSheetId(null)} />
    </>
  );
}

/** The cashier's own drawer: the open session, or the form that opens one. */
function MySession({ onShowSheet, onShowDesks }: { onShowSheet: (id: string) => void; onShowDesks: () => void }) {
  const { t } = useI18n();
  const current = useCurrentSession();
  /** The session just closed here: its result stays on screen until another one is opened. */
  const [closed, setClosed] = useState<SessionSheet | null>(null);

  return (
    <QueryState query={current} loading={<Skeleton variant="block" height={280} />}>
      {({ session }) =>
        session ? (
          <SessionSheetView sheet={session} onClosed={setClosed} />
        ) : (
          <div className="bv-stack bv-stack--lg">
            {closed ? (
              <Alert
                tone={closed.variance_minor === 0 ? 'ok' : 'warn'}
                title={t('money.cash.closed_title', { name: closed.cash_desk.name })}
                actions={
                  <Button size="sm" icon="show" onClick={() => onShowSheet(closed.id)}>
                    {t('money.cash.see_sheet')}
                  </Button>
                }
              >
                {t('money.cash.closed_text')} <Money minor={closed.counted_minor} currency={closed.cash_desk.currency} strong /> · {t('money.cash.variance')} :{' '}
                <Money minor={closed.variance_minor} currency={closed.cash_desk.currency} signed /> ({t(varianceKey(closed.variance_minor ?? 0))})
              </Alert>
            ) : null}
            <OpenSessionForm onOpened={() => setClosed(null)} onShowDesks={onShowDesks} />
          </div>
        )
      }
    </QueryState>
  );
}

function OpenSessionForm({ onOpened, onShowDesks }: { onOpened: () => void; onShowDesks: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const desks = useCashDesks(false);
  const openSession = useOpenSession();
  const [deskId, setDeskId] = useState('');
  const [float, setFloat] = useState<number | null>(null);
  const [floatInvalid, setFloatInvalid] = useState(false);
  const [errors, setErrors] = useState<{ desk?: string; float?: string }>({});
  const [failure, setFailure] = useState('');

  const free = (desks.data?.items ?? []).filter((desk) => desk.open_session === null);
  // One free desk only (the usual case in a branch): it is the one.
  const only = free.length === 1 ? free[0] : undefined;
  const chosenId = deskId !== '' ? deskId : (only?.id ?? '');
  const chosen = (desks.data?.items ?? []).find((desk) => desk.id === chosenId);
  const say = useSay(chosen?.currency);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: { desk?: string; float?: string } = {};
    if (chosenId === '') found.desk = t('money.cash.desk_required');
    if (floatInvalid || float === null) found.float = t('money.cash.float_required');
    setErrors(found);
    setFailure('');
    if (found.desk || found.float || float === null) return;
    // The open session replaces this form as soon as the desks are read again, so the form is gone before a
    // mutate-level onSuccess would run: the promise still settles, and the message is shown from it.
    openSession
      .mutateAsync({ cash_desk_id: chosenId, opening_float_minor: float })
      .then((sheet) => {
        toast.success(t('money.cash.opened_done', { name: sheet.cash_desk.name }));
        onOpened();
      })
      .catch((error: unknown) => setFailure(say(error)));
  };

  return (
    <QueryState query={desks} loading={<Skeleton variant="block" height={200} />}>
      {(list) =>
        list.items.length === 0 ? (
          <EmptyState
            icon="cash-desk"
            title={t('money.cash.no_desk_title')}
            description={t(can('cash.supervise') ? 'money.cash.no_desk_supervisor' : 'money.cash.no_desk_text')}
            action={
              can('cash.supervise') ? (
                <Button variant="primary" icon="add" onClick={onShowDesks}>
                  {t('money.cash.tab_desks')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Card title={t('money.cash.open_title')} subtitle={t('money.cash.open_text')}>
            <form className="bv-stack" onSubmit={submit} noValidate>
              <FormGrid columns={2}>
                <Field label={t('money.cash_desk')} error={errors.desk} hint={free.length === 0 ? t('money.cash.all_desks_taken') : undefined} required>
                  <Select
                    value={chosenId}
                    placeholder={t('common.select')}
                    onChange={(value) => {
                      setDeskId(value);
                      setErrors((before) => ({ ...before, desk: undefined }));
                      setFailure('');
                    }}
                    options={list.items.map((desk) => ({
                      value: desk.id,
                      label: desk.open_session
                        ? t('money.cash.desk_taken', { name: desk.name, by: desk.open_session.opened_by_name ?? '—' })
                        : desk.branch_name
                          ? `${desk.name} — ${desk.branch_name}`
                          : desk.name,
                      disabled: desk.open_session !== null,
                    }))}
                  />
                </Field>
                <Field label={t('money.cash.float')} error={errors.float} hint={t('money.cash.float_hint')} required>
                  <MoneyInput
                    value={float}
                    currency={chosen?.currency ?? 'MAD'}
                    onChange={(minor) => {
                      setFloat(minor);
                      setErrors((before) => ({ ...before, float: undefined }));
                    }}
                    onValidityChange={setFloatInvalid}
                  />
                </Field>
              </FormGrid>
              {failure ? <Alert tone="danger">{failure}</Alert> : null}
              <div className="bv-row bv-row--end">
                <Button type="submit" variant="primary" icon="unlock" loading={openSession.isPending}>
                  {t('money.cash.open')}
                </Button>
              </div>
            </form>
          </Card>
        )
      }
    </QueryState>
  );
}

/** Past and open sessions: the cashier's own, or everyone's for a supervisor. */
function SessionsHistory({ supervises, onOpen }: { supervises: boolean; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const desks = useCashDesks(supervises);
  const [filters, setFilters] = useState<SessionFilters>({ q: '', status: '', cash_desk_id: '', from: '', to: '', limit: PAGE_SIZE, offset: 0 });
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const sessions = useSessions(filters, !badPeriod);
  const change = (patch: Partial<SessionFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));

  const columns: Column<SessionListItem>[] = [
    { key: 'opened_at', header: t('money.cash.col_opened'), render: (session) => <DateText value={session.opened_at} format="datetime" /> },
    { key: 'cash_desk_name', header: t('money.cash_desk'), primary: true },
    ...(supervises ? [{ key: 'opened_by_name', header: t('money.cash.col_cashier'), render: (session: SessionListItem) => session.opened_by_name ?? '—' }] : []),
    {
      key: 'status',
      header: t('common.status'),
      render: (session) => <StatusPill tone={session.status === 'open' ? 'ok' : 'neutral'}>{t(session.status === 'open' ? 'money.cash.status_open' : 'money.cash.status_closed')}</StatusPill>,
    },
    {
      key: 'expected',
      header: t('money.cash.expected'),
      numeric: true,
      render: (session) => <Money minor={session.status === 'open' ? session.expected_now_minor : session.expected_minor} currency={session.currency} />,
    },
    { key: 'counted_minor', header: t('money.cash.counted'), numeric: true, hideOnNarrow: true, render: (session) => <Money minor={session.counted_minor} currency={session.currency} /> },
    {
      key: 'variance_minor',
      header: t('money.cash.variance'),
      numeric: true,
      render: (session) =>
        session.variance_minor === null ? (
          '—'
        ) : (
          <>
            <Money minor={session.variance_minor} currency={session.currency} signed tone={session.variance_minor === 0 ? 'ok' : 'danger'} />
            {session.variance_minor !== 0 ? <span className="money-sub">{t(varianceKey(session.variance_minor))}</span> : null}
          </>
        ),
    },
    { key: 'closed_at', header: t('money.cash.col_closed'), hideOnNarrow: true, render: (session) => <DateText value={session.closed_at} format="datetime" /> },
  ];

  return (
    <div className="bv-stack">
      <Card>
        <div className="money-filters">
          <div className="money-filters__wide">
            <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t(supervises ? 'money.cash.search_supervisor' : 'money.cash.search')} aria-label={t(supervises ? 'money.cash.search_supervisor' : 'money.cash.search')} />
          </div>
          <Field label={t('common.status')}>
            <Select
              value={filters.status}
              placeholder={t('money.all_statuses')}
              onChange={(status) => change({ status })}
              options={[
                { value: 'open' as const, label: t('money.cash.status_open') },
                { value: 'closed' as const, label: t('money.cash.status_closed') },
              ]}
            />
          </Field>
          <Field label={t('money.cash_desk')}>
            <Select
              value={filters.cash_desk_id}
              placeholder={t('money.cash.all_desks')}
              onChange={(cash_desk_id) => change({ cash_desk_id })}
              options={(desks.data?.items ?? []).map((desk) => ({ value: desk.id, label: desk.name }))}
            />
          </Field>
          <Field label={t('money.cash.opened_from')} error={badPeriod ? t('money.period_invalid') : undefined}>
            <DateInput value={filters.from} onChange={(from) => change({ from })} />
          </Field>
          <Field label={t('money.cash.opened_to')}>
            <DateInput value={filters.to} onChange={(to) => change({ to })} />
          </Field>
        </div>
      </Card>
      <QueryState
        query={sessions}
        isEmpty={(list) => list.items.length === 0}
        empty={<EmptyState icon="cash-desk" title={t('money.cash.no_session_title')} description={t('money.cash.no_session_text')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table caption={t('money.cash.tab_all_sessions')} columns={columns} rows={list.items} rowKey={(session) => session.id} loading={sessions.isFetching} onRowClick={(session) => onOpen(session.id)} />
          </Card>
        )}
      </QueryState>
    </div>
  );
}

function SheetDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const sheet = useSession(id);
  return (
    <Drawer open={id !== null} onClose={onClose} title={t('money.cash.sheet_title')} size="lg">
      {id !== null ? (
        <QueryState query={sheet} loading={<Skeleton variant="block" height={320} />}>
          {(loaded) => <SessionSheetView sheet={loaded} />}
        </QueryState>
      ) : null}
    </Drawer>
  );
}
