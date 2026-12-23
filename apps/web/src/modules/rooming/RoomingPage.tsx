// /rooming/:departureId — the rooming of a departure, one hotel stay at a time (?stay=): where its plan stands,
// the board of the current version, the publication steps (publish, sent to the hotel, lock), the versions and the
// travellers' wishes. Server: GET /departures/:id/rooming, /rooming-plans/…
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateText,
  DescriptionList,
  EmptyState,
  Menu,
  PageHeader,
  QueryState,
  StatusPill,
  Table,
  TabPanel,
  Tabs,
  enumKey,
  saveBlob,
  useConfirm,
  useToast,
  type Column,
  type Tone,
} from '@voyage/ui';
import type { RoomingPlanStatus } from '@voyage/shared';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { BoardView } from './BoardView';
import { downloadCsv, useBoard, useCreatePlan, useDeletePlan, useOverview, usePlanAction, useSync, type Board, type InventoryLine, type Overview, type PlanAction, type PlanSummary, type StaySummary } from './data';
import { NewPlanDialog, type CopySource } from './dialogs';
import { ShareRequests } from './ShareRequests';
import { roomingErrorText } from './words';
import './rooming.css';

export const STATUS_TONE: Record<RoomingPlanStatus, Tone> = { draft: 'warn', published: 'ok', sent_to_hotel: 'ok', locked: 'info', superseded: 'neutral' };

export function PlanStatus({ status }: { status: RoomingPlanStatus }) {
  const { t } = useI18n();
  return (
    <StatusPill tone={STATUS_TONE[status]} icon={status === 'locked' ? 'lock' : status === 'draft' ? 'edit' : 'check'}>
      {t(enumKey('rooming_plan_status', status))}
    </StatusPill>
  );
}

export function RoomingPage() {
  const { departureId } = useParams();
  const { t } = useI18n();
  const overview = useOverview(departureId);
  usePageTitle(overview.data ? t('rooming.title_of', { code: overview.data.departure.code }) : t('rooming.title'));

  return (
    <QueryState query={overview}>
      {(loaded) => <RoomingOfDeparture overview={loaded} />}
    </QueryState>
  );
}

function RoomingOfDeparture({ overview }: { overview: Overview }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const [params, setParams] = useSearchParams();
  const { departure, stays } = overview;
  const chosen = stays.find((s) => s.stay.id === params.get('stay')) ?? stays[0];
  const closed = departure.status === 'completed' || departure.status === 'cancelled';

  return (
    <>
      <PageHeader
        title={t('rooming.title_of', { code: departure.code })}
        subtitle={
          <>
            {tripTitle(departure)} · <DateText value={departure.departs_on} /> → <DateText value={departure.returns_on} />
          </>
        }
        back={{ to: `/departures/${departure.id}`, label: departure.code }}
        meta={<StatusPill tone={closed ? 'neutral' : 'info'}>{t(enumKey('departure_status', departure.status))}</StatusPill>}
      >
        {stays.length > 1 ? (
          <Tabs
            aria-label={t('rooming.stays')}
            idBase="rooming-stay"
            value={chosen?.stay.id ?? ''}
            onChange={(id) => setParams({ stay: id }, { replace: true })}
            tabs={stays.map((s) => ({
              id: s.stay.id,
              label: t('rooming.stay_tab', { seq: s.stay.seq, city: s.stay.city }),
              icon: 'hotel',
              badge: s.current_plan ? <Badge tone={STATUS_TONE[s.current_plan.status]}>{t(enumKey('rooming_plan_status', s.current_plan.status))}</Badge> : undefined,
            }))}
          />
        ) : null}
      </PageHeader>

      {closed ? (
        <Alert tone="info" title={t('rooming.departure_closed')}>
          {t('rooming.departure_closed_text')}
        </Alert>
      ) : null}

      {chosen && stays.length > 1 ? (
        <TabPanel idBase="rooming-stay" id={chosen.stay.id} value={chosen.stay.id}>
          <StayPanel key={chosen.stay.id} overview={overview} summary={chosen} closed={closed} />
        </TabPanel>
      ) : chosen ? (
        <StayPanel overview={overview} summary={chosen} closed={closed} />
      ) : (
        <EmptyState
          icon="hotel"
          title={t('rooming.no_stays')}
          description={t('rooming.no_stays_hint')}
          action={
            <Button icon="hotel" to={`/departures/${departure.id}?tab=stays`}>
              {t('rooming.open_stays')}
            </Button>
          }
        />
      )}

      <ShareRequests departureId={departure.id} planId={chosen?.current_plan?.id ?? null} closed={closed} />
    </>
  );
}

function StayPanel({ overview, summary, closed }: { overview: Overview; summary: StaySummary; closed: boolean }) {
  const { t } = useI18n();
  const { stay, current_plan: current } = summary;
  const board = useBoard(current?.id);

  return (
    <div className="bv-stack">
      <Card>
        <div className="bv-stack">
          <div className="bv-row bv-row--between">
            <h2 className="rooming-stay-title">
              {stay.hotel_name ?? t('rooming.no_hotel')} · {stay.city}
            </h2>
            {current ? (
              <span className="bv-row">
                <span className="bv-muted">{t('rooming.version', { version: current.version })}</span>
                <PlanStatus status={current.status} />
              </span>
            ) : null}
          </div>
          <DescriptionList
            columns={3}
            items={[
              { label: t('rooming.check_in'), value: <DateText value={stay.check_in} /> },
              { label: t('rooming.check_out'), value: <DateText value={stay.check_out} /> },
              { label: t('rooming.nights'), value: t('rooming.nights_count', { count: stay.nights }) },
              { label: t('rooming.meal_plan'), value: stay.meal_plan ? t(enumKey('meal_plan', stay.meal_plan)) : null },
              { label: t('rooming.tier'), value: stay.tier_code ?? t('rooming.all_tiers') },
              { label: t('rooming.travellers'), value: String(summary.counts.travellers) },
            ]}
          />
          <PlanActions overview={overview} summary={summary} board={board.data} closed={closed} />
        </div>
      </Card>

      {summary.changed_since_published && summary.changes ? (
        <Alert tone="warn" title={t('rooming.changed_title')}>
          {t('rooming.changed_text', { gone: summary.changes.gone.length, missing: summary.changes.missing.length, beds: summary.changes.bed_changed.length })}
        </Alert>
      ) : null}

      {current ? (
        <QueryState query={board}>
          {(loaded) => (
            <>
              <Figures board={loaded} />
              <Inventory lines={loaded.inventory} />
              <BoardView board={loaded} />
            </>
          )}
        </QueryState>
      ) : (
        <Inventory lines={summary.inventory} />
      )}

      {summary.versions.length > 0 ? <Versions versions={summary.versions} /> : null}
    </div>
  );
}

/** The steps a plan can take from where it is, with the one main action of the moment. */
function PlanActions({ overview, summary, board, closed }: { overview: Overview; summary: StaySummary; board: Board | undefined; closed: boolean }) {
  const { t, has } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const departureId = overview.departure.id;
  const create = useCreatePlan(departureId);
  const action = usePlanAction();
  const remove = useDeletePlan();
  const sync = useSync(departureId);
  const [newOpen, setNewOpen] = useState(false);
  const say = (error: unknown) => roomingErrorText(error, t, has);
  const current = summary.current_plan;
  const live = summary.published_plan;
  const mayWrite = can('rooming.write') && !closed;
  const mayPublish = can('rooming.publish') && !closed;

  // Plans a new draft may start from: the stay's own versions first (newest first), then the other stays'.
  const sources: CopySource[] = [
    ...summary.versions.map((plan) => ({ plan, city: summary.stay.city })),
    ...overview.stays.filter((s) => s.stay.id !== summary.stay.id).flatMap((s) => s.versions.map((plan) => ({ plan, city: s.stay.city }))),
  ];

  const createDraft = (copyFrom: string | null) =>
    create.mutate(
      { stay_id: summary.stay.id, ...(copyFrom ? { copy_from_plan_id: copyFrom } : {}) },
      {
        onSuccess: (created) => {
          setNewOpen(false);
          toast.success(t('rooming.plan.created', { version: created.plan.version }));
        },
        onError: (error) => toast.error(say(error)),
      },
    );

  const step = async (plan: PlanSummary, name: PlanAction) => {
    const question: Record<PlanAction, { title: string; message?: string; confirmLabel: string }> = {
      publish: {
        title: t('rooming.plan.publish_title', { version: plan.version }),
        message: live ? t('rooming.plan.publish_replaces', { version: live.version }) : t('rooming.plan.publish_text'),
        confirmLabel: t('rooming.plan.publish'),
      },
      'send-to-hotel': { title: t('rooming.plan.sent_title', { hotel: summary.stay.hotel_name ?? summary.stay.city }), message: t('rooming.plan.sent_text'), confirmLabel: t('rooming.plan.mark_sent') },
      lock: { title: t('rooming.plan.lock_title', { version: plan.version }), message: t('rooming.plan.lock_text'), confirmLabel: t('rooming.plan.lock') },
      unlock: { title: t('rooming.plan.unlock_title', { version: plan.version }), message: t('rooming.plan.unlock_text'), confirmLabel: t('rooming.plan.unlock') },
    };
    if (!(await confirm(question[name]))) return;
    action.mutate({ planId: plan.id, action: name }, { onSuccess: () => toast.success(t(`rooming.plan.done.${name}`)), onError: (error) => toast.error(say(error)) });
  };

  const deleteDraft = async (plan: PlanSummary) => {
    if (!(await confirm({ title: t('rooming.plan.delete_title', { version: plan.version }), message: t('rooming.plan.delete_text'), confirmLabel: t('common.delete'), tone: 'danger' }))) return;
    remove.mutate(plan.id, { onSuccess: () => toast.success(t('common.deleted')), onError: (error) => toast.error(say(error)) });
  };

  const runSync = () =>
    sync.mutate(undefined, {
      onSuccess: (answer) => toast.success(answer.stale_plans.length > 0 || answer.removed > 0 ? t('rooming.sync.changes', { removed: answer.removed, stale: answer.stale_plans.length }) : t('rooming.sync.none')),
      onError: (error) => toast.error(say(error)),
    });

  const csv = (plan: PlanSummary) =>
    downloadCsv(plan.id).then(
      ({ blob, filename }) => saveBlob(blob, filename ?? `rooming-${overview.departure.code}-${summary.stay.city}-v${plan.version}.csv`),
      (error: unknown) => toast.error(say(error)),
    );

  const newVersion = () => (sources.length > 0 ? setNewOpen(true) : createDraft(null));
  const dialog = <NewPlanDialog key={String(newOpen)} open={newOpen} busy={create.isPending} sources={sources} onClose={() => setNewOpen(false)} onSubmit={createDraft} />;

  if (!current) {
    return (
      <>
        <EmptyState
          compact
          icon="rooming"
          title={t('rooming.plan.none')}
          description={mayWrite ? t('rooming.plan.none_hint') : undefined}
          action={
            mayWrite ? (
              <Button variant="primary" icon="add" loading={create.isPending} onClick={newVersion}>
                {t('rooming.plan.prepare')}
              </Button>
            ) : null
          }
        />
        {dialog}
      </>
    );
  }

  const printButton = (variant: 'primary' | 'secondary') => (
    <Button variant={variant} icon="print" to={`/print/rooming/${current.id}`}>
      {t('rooming.print')}
    </Button>
  );
  const ready = board?.can_publish ?? summary.can_publish;
  const counts = board?.counts ?? summary.counts;
  const more = [
    { id: 'csv', label: t('rooming.csv'), icon: 'download' as const, onSelect: () => void csv(current) },
    { id: 'new', label: t('rooming.plan.new_version'), icon: 'copy' as const, onSelect: newVersion, hidden: !mayWrite || current.status === 'draft' || current.status === 'locked' },
    { id: 'sync', label: t('rooming.sync.action'), icon: 'refresh' as const, onSelect: runSync, hidden: !mayWrite },
    { id: 'delete', label: t('rooming.plan.delete'), icon: 'delete' as const, tone: 'danger' as const, onSelect: () => void deleteDraft(current), hidden: !mayWrite || current.status !== 'draft' },
  ];

  return (
    <div className="bv-stack bv-stack--sm">
      {current.status === 'draft' && live ? (
        <p className="bv-muted">
          {t('rooming.plan.live_meanwhile', { version: live.version })}{' '}
          <Button size="sm" variant="ghost" icon="print" to={`/print/rooming/${live.id}`}>
            {t('rooming.print_version', { version: live.version })}
          </Button>
        </p>
      ) : null}
      {current.status === 'draft' && mayPublish && !ready ? (
        <p className="bv-muted" id="rooming-not-ready">
          {t('rooming.plan.not_ready', { unplaced: counts.unplaced, blocking: counts.blocking })}
        </p>
      ) : null}
      <div className="bv-row">
        {current.status === 'draft' ? (
          <>
            {mayPublish ? (
              <Button variant="primary" icon="send" disabled={!ready} aria-describedby={ready ? undefined : 'rooming-not-ready'} loading={action.isPending} onClick={() => void step(current, 'publish')}>
                {t('rooming.plan.publish')}
              </Button>
            ) : null}
            {printButton('secondary')}
          </>
        ) : null}
        {current.status === 'published' ? (
          <>
            {mayPublish ? (
              <Button variant="primary" icon="send" loading={action.isPending} onClick={() => void step(current, 'send-to-hotel')}>
                {t('rooming.plan.mark_sent')}
              </Button>
            ) : null}
            {printButton(mayPublish ? 'secondary' : 'primary')}
          </>
        ) : null}
        {current.status === 'sent_to_hotel' || current.status === 'locked' ? printButton('primary') : null}
        {mayPublish && (current.status === 'published' || current.status === 'sent_to_hotel') ? (
          <Button icon="lock" onClick={() => void step(current, 'lock')}>
            {t('rooming.plan.lock')}
          </Button>
        ) : null}
        {mayPublish && current.status === 'locked' ? (
          <Button icon="unlock" onClick={() => void step(current, 'unlock')}>
            {t('rooming.plan.unlock')}
          </Button>
        ) : null}
        <Menu label={t('common.more')} iconOnly={false} variant="ghost" items={more} />
      </div>
      {current.status === 'locked' ? <p className="bv-muted">{t('rooming.plan.locked_hint')}</p> : null}
      {dialog}
    </div>
  );
}

function Figures({ board }: { board: Board }) {
  const { t } = useI18n();
  const { counts } = board;
  const figures: Array<{ key: string; label: string; value: string; tone?: 'warn' | 'danger' }> = [
    { key: 'placed', label: t('rooming.fig.placed'), value: `${counts.placed} / ${counts.travellers}` },
    { key: 'unplaced', label: t('rooming.fig.unplaced'), value: String(counts.unplaced), tone: counts.unplaced > 0 ? 'warn' : undefined },
    { key: 'rooms', label: t('rooming.fig.rooms'), value: `${counts.rooms_used} / ${counts.rooms}` },
    { key: 'beds', label: t('rooming.fig.beds'), value: `${counts.beds_used} / ${counts.beds}` },
    { key: 'blocking', label: t('rooming.fig.blocking'), value: String(counts.blocking), tone: counts.blocking > 0 ? 'danger' : undefined },
    { key: 'warnings', label: t('rooming.fig.warnings'), value: String(counts.warnings) },
  ];
  if (counts.gone > 0) figures.push({ key: 'gone', label: t('rooming.fig.gone'), value: String(counts.gone), tone: 'danger' });
  return (
    <dl className="rooming-figures">
      {figures.map((figure) => (
        <div key={figure.key} className={figure.tone ? `rooming-figure bv-tone-${figure.tone}` : 'rooming-figure'}>
          <dt>{figure.label}</dt>
          <dd className="bv-num">{figure.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Inventory({ lines }: { lines: InventoryLine[] }) {
  const { t } = useI18n();
  if (lines.length === 0) return null;
  const columns: Column<InventoryLine>[] = [
    { key: 'capacity', header: t('rooming.inv.size'), primary: true, render: (line) => t(enumKey('occupancy', line.capacity)) },
    { key: 'rooms', header: t('rooming.inv.on_plan'), numeric: true },
    { key: 'used', header: t('rooming.inv.used'), numeric: true },
    { key: 'held', header: t('rooming.inv.held'), numeric: true, render: (line) => (line.held === null ? t('rooming.inv.not_recorded') : line.held) },
    {
      key: 'over',
      header: t('common.status'),
      render: (line) =>
        line.over ? (
          <StatusPill tone="danger" icon="warning">
            {t('rooming.inv.over', { count: (line.used ?? 0) - (line.held ?? 0) })}
          </StatusPill>
        ) : (
          <StatusPill tone="ok" icon="check">
            {t('rooming.inv.ok')}
          </StatusPill>
        ),
    },
  ];
  return (
    <Card title={t('rooming.inv.title')} subtitle={t('rooming.inv.subtitle')} padding="none">
      <Table caption={t('rooming.inv.title')} columns={columns} rows={lines} rowKey={(line) => line.capacity} dense />
    </Card>
  );
}

function Versions({ versions }: { versions: PlanSummary[] }) {
  const { t } = useI18n();
  const columns: Column<PlanSummary>[] = [
    { key: 'version', header: t('rooming.versions.version'), primary: true, render: (plan) => t('rooming.version', { version: plan.version }) },
    { key: 'status', header: t('common.status'), render: (plan) => <PlanStatus status={plan.status} /> },
    { key: 'created_at', header: t('common.created_at'), render: (plan) => <DateText value={plan.created_at} format="datetime" />, hideOnNarrow: true },
    { key: 'published_at', header: t('rooming.versions.published_at'), render: (plan) => <DateText value={plan.published_at} format="datetime" /> },
    { key: 'sent_at', header: t('rooming.versions.sent_at'), render: (plan) => <DateText value={plan.sent_at} format="datetime" />, hideOnNarrow: true },
    {
      key: 'print',
      header: t('common.actions'),
      hideLabelOnNarrow: true,
      render: (plan) => (
        <Button size="sm" variant="ghost" icon="print" to={`/print/rooming/${plan.id}`}>
          {t('rooming.print')}
        </Button>
      ),
    },
  ];
  return (
    <Card title={t('rooming.versions.title')} padding="none">
      <Table caption={t('rooming.versions.title')} columns={columns} rows={versions} rowKey={(plan) => plan.id} dense />
    </Card>
  );
}
