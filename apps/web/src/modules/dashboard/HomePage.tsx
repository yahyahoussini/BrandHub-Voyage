// / — the agency's day: the figures GET /dashboard gives for the caller's rights (a block they may not see is
// absent, never a zero), each leading to the page that acts on it, and "À traiter aujourd'hui".
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppLink, Badge, Button, Card, DateText, EmptyState, KpiTile, Money, PageHeader, QueryState, StatusPill, Table, enumKey, formatPercent, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { useDashboard, type ComingDeparture, type Dashboard, type ExpiringOption, type InstrumentDue, type Papers, type TodoLine } from './data';
import { PRIORITY_TONE, entityPath } from './lib';
import { WorkItemActions } from './WorkItemActions';
import './dashboard.css';

const TODO_SHOWN = 12;

export function HomePage() {
  const { t } = useI18n();
  const dashboard = useDashboard();
  usePageTitle(t('dashboard.title'));
  return <QueryState query={dashboard}>{(loaded) => <Home data={loaded} />}</QueryState>;
}

function Home({ data }: { data: Dashboard }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const firstName = user?.full_name.split(' ')[0] ?? '';
  const nothing =
    !data.receipts_today && !data.balances && data.cash_session === undefined && !data.files_month && !data.options_expiring && !data.departures && !data.papers && !data.instruments_due && !data.incidents;

  return (
    <div className="bv-stack bv-stack--lg">
      <PageHeader title={firstName ? t('dashboard.hello', { name: firstName }) : t('dashboard.title')} subtitle={<DateText value={data.day} format="long" />} />

      {nothing ? null : <Figures data={data} />}

      <Todo lines={data.todo} total={data.todo_total} />

      {data.departures ? <Departures items={data.departures.items} /> : null}
      {data.instruments_due && data.instruments_due.items.length > 0 ? <Cheques items={data.instruments_due.items} count={data.instruments_due.count} /> : null}
      {data.options_expiring && data.options_expiring.items.length > 0 ? <Options items={data.options_expiring.items} count={data.options_expiring.count} /> : null}
      {data.papers && data.papers.departures.length > 0 ? <PapersCard papers={data.papers} /> : null}
    </div>
  );
}

/** One line per currency: amounts of two currencies are never added. */
function PerCurrency<T extends { currency: string }>({ lines, amount, tone }: { lines: T[]; amount: (line: T) => number; tone?: 'danger' | 'ok' }) {
  if (lines.length === 0) return <Money minor={0} decimals={false} />;
  return (
    <span className="dashboard-amounts">
      {lines.map((line) => (
        <Money key={line.currency} minor={amount(line)} currency={line.currency} decimals={false} tone={tone} />
      ))}
    </span>
  );
}

function Figures({ data }: { data: Dashboard }) {
  const { t } = useI18n();
  const tiles: ReactNode[] = [];
  if (data.receipts_today) {
    const count = data.receipts_today.totals.reduce((n, line) => n + line.count, 0);
    tiles.push(
      <KpiTile key="receipts" label={t('dashboard.fig.receipts_today')} value={<PerCurrency lines={data.receipts_today.totals} amount={(line) => line.collected_minor} />} hint={t('dashboard.fig.receipts', { count })} icon="cash" tone="ok" to="/payments" />,
    );
  }
  if (data.balances) {
    const files = data.balances.totals.reduce((n, line) => n + line.files, 0);
    const late = data.balances.totals.reduce((n, line) => n + line.overdue_files, 0);
    tiles.push(
      <KpiTile key="due" label={t('dashboard.fig.outstanding')} value={<PerCurrency lines={data.balances.totals} amount={(line) => line.outstanding_minor} />} hint={t('dashboard.fig.files_owing', { count: files })} icon="balance" tone="warn" to="/balances" />,
      <KpiTile
        key="late"
        label={t('dashboard.fig.overdue')}
        value={<PerCurrency lines={data.balances.totals.filter((line) => line.overdue_minor > 0)} amount={(line) => line.overdue_minor} tone={late > 0 ? 'danger' : undefined} />}
        hint={t('dashboard.fig.files_late', { count: late })}
        icon="alert"
        tone={late > 0 ? 'danger' : 'neutral'}
        to="/balances?late_only=1"
      />,
    );
  }
  if (data.instruments_due) {
    tiles.push(
      <KpiTile key="cheques" label={t('dashboard.fig.cheques')} value={data.instruments_due.count} hint={<PerCurrency lines={data.instruments_due.totals} amount={(line) => line.amount_minor} />} icon="cheque" tone="paper" to="/cheques" />,
    );
  }
  if (data.cash_session !== undefined) {
    const session = data.cash_session;
    tiles.push(
      <KpiTile
        key="cash"
        label={session ? t('dashboard.fig.cash_open', { desk: session.cash_desk_name }) : t('dashboard.fig.cash')}
        value={session ? <Money minor={session.expected_minor} currency={session.currency} decimals={false} /> : t('dashboard.fig.cash_closed')}
        hint={session ? t('dashboard.fig.cash_movements', { count: session.movements }) : undefined}
        icon="cash-desk"
        to="/cash"
      />,
    );
  }
  if (data.departures) {
    const seatsLeft = data.departures.items.reduce((n, d) => n + (d.seats_left ?? 0), 0);
    tiles.push(<KpiTile key="departures" label={t('dashboard.fig.departures')} value={data.departures.count} hint={t('dashboard.fig.seats_left', { count: seatsLeft })} icon="departure" tone="info" to="/departures" />);
  }
  if (data.options_expiring) {
    tiles.push(<KpiTile key="options" label={t('dashboard.fig.options')} value={data.options_expiring.count} hint={t('dashboard.fig.options_hint')} icon="timer" tone={data.options_expiring.count > 0 ? 'warn' : 'neutral'} to="/bookings?status=option" />);
  }
  if (data.files_month) {
    const created = data.files_month.totals.reduce((n, line) => n + line.created, 0);
    const confirmed = data.files_month.totals.reduce((n, line) => n + line.confirmed, 0);
    const withAmount = data.files_month.totals.filter((line) => line.amount_minor !== undefined);
    tiles.push(
      <KpiTile
        key="files"
        label={t('dashboard.fig.files_month')}
        value={t('dashboard.fig.files_created', { count: created })}
        hint={
          <>
            {t('dashboard.fig.files_confirmed', { count: confirmed })}
            {withAmount.length > 0 ? (
              <>
                {' · '}
                <PerCurrency lines={withAmount} amount={(line) => line.amount_minor ?? 0} />
              </>
            ) : null}
          </>
        }
        icon="booking"
        to="/bookings"
      />,
    );
  }
  if (data.papers) {
    tiles.push(
      <KpiTile
        key="papers"
        label={t('dashboard.fig.papers')}
        value={data.papers.documents_missing + data.papers.visas_not_submitted}
        hint={t('dashboard.fig.papers_hint', { documents: data.papers.documents_missing, visas: data.papers.visas_not_submitted })}
        icon="passport"
        tone={data.papers.documents_missing + data.papers.visas_not_submitted > 0 ? 'warn' : 'neutral'}
        to="/visa"
      />,
    );
  }
  if (data.incidents) {
    tiles.push(
      <KpiTile
        key="incidents"
        label={t('dashboard.fig.incidents')}
        value={data.incidents.total}
        hint={t('dashboard.fig.incidents_hint', { critical: data.incidents.by_severity.critical, high: data.incidents.by_severity.high })}
        icon="incident"
        tone={data.incidents.by_severity.critical > 0 ? 'danger' : 'neutral'}
        to="/quality/incidents"
      />,
    );
  }
  return (
    <section aria-label={t('dashboard.figures')} className="dashboard-tiles">
      {tiles}
    </section>
  );
}

function DueText({ value }: { value: string | null }) {
  return value ? <DateText value={value} format="datetime" /> : <>—</>;
}

function Todo({ lines, total }: { lines: TodoLine[]; total: number }) {
  const { t, has } = useI18n();
  const shown = lines.slice(0, TODO_SHOWN);
  return (
    <Card
      title={
        <>
          {t('dashboard.todo.title')} <Badge tone={total > 0 ? 'warn' : 'neutral'}>{total}</Badge>
        </>
      }
      actions={
        <Button size="sm" variant="ghost" trailingIcon="chevron-end" to="/todo">
          {t('dashboard.todo.all')}
        </Button>
      }
    >
      {shown.length === 0 ? (
        <EmptyState compact icon="done" title={t('dashboard.todo.empty')} />
      ) : (
        <ul className="dashboard-todo">
          {shown.map((line, index) => {
            const to = entityPath(line.entity_type, line.entity_id, line.kind);
            return (
              <li key={line.work_item_id ?? `${line.kind}-${line.entity_id ?? index}`} className="dashboard-todo__line">
                <StatusPill tone={PRIORITY_TONE[line.priority]}>{t(`dashboard.priority.${line.priority}`)}</StatusPill>
                <div className="bv-grow dashboard-todo__body">
                  <p className="dashboard-todo__title">{to ? <AppLink to={to}>{line.title}</AppLink> : line.title}</p>
                  <p className="dashboard-todo__meta">
                    <span>{has(`dashboard.kind.${line.kind}`) ? t(`dashboard.kind.${line.kind}`) : line.kind}</span>
                    {line.detail ? <span>{line.detail}</span> : null}
                    {line.due_at ? (
                      <span>
                        {t('dashboard.todo.due')} <DueText value={line.due_at} />
                      </span>
                    ) : null}
                  </p>
                </div>
                {line.source === 'work_item' && line.work_item_id ? <WorkItemActions item={{ id: line.work_item_id, title: line.title, status: 'open', assigned_to: line.assigned_to, is_snoozed: false }} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      {total > shown.length ? <p className="bv-muted">{t('dashboard.todo.more', { count: total - shown.length })}</p> : null}
    </Card>
  );
}

function daysText(t: (key: string, vars?: Record<string, string | number>) => string, days: number): string {
  if (days === 0) return t('dashboard.days.today');
  if (days < 0) return t('dashboard.days.late', { count: -days });
  return t('dashboard.days.in', { count: days });
}

function Departures({ items }: { items: ComingDeparture[] }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const navigate = useNavigate();
  const columns: Column<ComingDeparture>[] = [
    {
      key: 'code',
      header: t('dashboard.dep.departure'),
      primary: true,
      render: (d) => (
        <>
          <span dir="ltr">{d.code}</span> · {tripTitle(d)}
        </>
      ),
    },
    { key: 'departs_on', header: t('dashboard.dep.leaves'), render: (d) => <DateText value={d.departs_on} /> },
    { key: 'days_left', header: t('dashboard.dep.in'), render: (d) => daysText(t, d.days_left) },
    { key: 'status', header: t('common.status'), render: (d) => <StatusPill tone="info">{t(enumKey('departure_status', d.status))}</StatusPill>, hideOnNarrow: true },
    { key: 'seats_taken', header: t('dashboard.dep.taken'), numeric: true, render: (d) => (d.capacity === null ? d.seats_taken : `${d.seats_taken} / ${d.capacity}`) },
    {
      key: 'seats_left',
      header: t('dashboard.dep.left'),
      numeric: true,
      render: (d) => (d.seats_left === null ? t('dashboard.dep.no_capacity') : d.seats_left === 0 ? <StatusPill tone="ok">{t('dashboard.dep.full')}</StatusPill> : d.seats_left),
    },
    { key: 'fill', header: t('dashboard.dep.fill'), numeric: true, render: (d) => (d.fill_rate_bp === null ? '—' : formatPercent(d.fill_rate_bp, lang)), hideOnNarrow: true },
  ];
  return (
    <Card title={t('dashboard.dep.title')} subtitle={t('dashboard.dep.subtitle')} padding="none">
      <Table caption={t('dashboard.dep.title')} columns={columns} rows={items} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/departures/${d.id}`)} empty={t('dashboard.dep.none')} />
    </Card>
  );
}

function Cheques({ items, count }: { items: InstrumentDue[]; count: number }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const columns: Column<InstrumentDue>[] = [
    { key: 'payer', header: t('dashboard.chq.payer'), primary: true, render: (i) => i.payer_name ?? i.instrument_holder ?? '—' },
    { key: 'method', header: t('common.type'), render: (i) => <StatusPill tone="paper" icon="cheque">{t(enumKey('payment_method', i.method))}</StatusPill> },
    { key: 'instrument_no', header: t('dashboard.chq.number'), render: (i) => <span dir="ltr">{[i.instrument_bank, i.instrument_no].filter(Boolean).join(' · ') || '—'}</span>, hideOnNarrow: true },
    { key: 'due', header: t('dashboard.chq.due'), render: (i) => <DateText value={i.instrument_due_on} /> },
    { key: 'days', header: t('dashboard.dep.in'), render: (i) => (i.days_left < 0 ? <StatusPill tone="danger">{daysText(t, i.days_left)}</StatusPill> : daysText(t, i.days_left)) },
    { key: 'amount', header: t('common.amount'), numeric: true, render: (i) => <Money minor={i.amount_minor} currency={i.currency} /> },
  ];
  return (
    <Card title={t('dashboard.chq.title')} subtitle={t('dashboard.chq.subtitle', { count })} padding="none" actions={<Button size="sm" variant="ghost" trailingIcon="chevron-end" to="/cheques">{t('dashboard.open_list')}</Button>}>
      <Table caption={t('dashboard.chq.title')} columns={columns} rows={items} rowKey={(i) => i.id} onRowClick={() => navigate('/cheques')} />
    </Card>
  );
}

function Options({ items, count }: { items: ExpiringOption[]; count: number }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const columns: Column<ExpiringOption>[] = [
    { key: 'ref', header: t('dashboard.opt.file'), primary: true, render: (o) => <span dir="ltr">{o.ref}</span> },
    { key: 'customer', header: t('dashboard.opt.customer'), render: (o) => o.customer_name ?? '—' },
    { key: 'departure', header: t('dashboard.dep.departure'), render: (o) => (o.departure_code ? <span dir="ltr">{o.departure_code}</span> : '—'), hideOnNarrow: true },
    { key: 'seats', header: t('dashboard.opt.seats'), numeric: true, render: (o) => o.seats_held },
    { key: 'expires', header: t('dashboard.opt.expires'), render: (o) => <DateText value={o.option_expires_at} format="datetime" /> },
    { key: 'seller', header: t('dashboard.opt.seller'), render: (o) => o.sales_user_name ?? '—', hideOnNarrow: true },
    { key: 'total', header: t('common.total'), numeric: true, render: (o) => <Money minor={o.total_minor} currency={o.currency} /> },
  ];
  return (
    <Card title={t('dashboard.opt.title')} subtitle={t('dashboard.opt.subtitle', { count })} padding="none">
      <Table caption={t('dashboard.opt.title')} columns={columns} rows={items} rowKey={(o) => o.id} onRowClick={(o) => navigate(`/bookings/${o.id}`)} />
    </Card>
  );
}

function PapersCard({ papers }: { papers: Papers }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const navigate = useNavigate();
  type Row = Papers['departures'][number];
  const columns: Column<Row>[] = [
    {
      key: 'code',
      header: t('dashboard.dep.departure'),
      primary: true,
      render: (d) => (
        <>
          <span dir="ltr">{d.code}</span> · {tripTitle(d)}
        </>
      ),
    },
    { key: 'departs_on', header: t('dashboard.dep.leaves'), render: (d) => <DateText value={d.departs_on} /> },
    { key: 'documents', header: t('dashboard.pap.documents'), numeric: true, render: (d) => t('dashboard.pap.documents_value', { documents: d.documents_missing, travellers: d.travellers_missing_documents }) },
    { key: 'visas', header: t('dashboard.pap.visas'), numeric: true, render: (d) => d.visas_not_submitted },
    { key: 'visa_deadline', header: t('dashboard.pap.visa_deadline'), render: (d) => <DateText value={d.visa_deadline} />, hideOnNarrow: true },
  ];
  return (
    <Card title={t('dashboard.pap.title')} subtitle={t('dashboard.pap.subtitle')} padding="none">
      <Table caption={t('dashboard.pap.title')} columns={columns} rows={papers.departures} rowKey={(d) => d.departure_id} onRowClick={(d) => navigate(`/visa/${d.departure_id}`)} />
    </Card>
  );
}
