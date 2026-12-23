// /departures/:id — one departure: its checklist and status, tiers, stays, flights, price grid, extras, rooms,
// staff and booking files. The tab is in the address (?tab=) so a link can point at the price grid directly.
import { useCallback, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { DepartureStatus } from '@voyage/shared';
import { Alert, Button, DateText, Menu, PageHeader, QueryState, Skeleton, StatusPill, TabPanel, Tabs, enumKey, isApiError, useConfirm, type IconName, type TabItem } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { useDeparture, type DepartureDetail } from './data';
import { NEXT_STATUS, STATUS_ICON, STATUS_TONE, isLocked } from './lib';
import { DeleteDialog, DuplicateDialog, RescheduleDialog, StatusDialog } from './dialogs';
import { OverviewTab } from './tabs/OverviewTab';
import { TiersTab } from './tabs/TiersTab';
import { StaysTab } from './tabs/StaysTab';
import { FlightsTab } from './tabs/FlightsTab';
import { PricesTab } from './tabs/PricesTab';
import { ExtrasTab } from './tabs/ExtrasTab';
import { InventoryTab } from './tabs/InventoryTab';
import { StaffTab } from './tabs/StaffTab';
import { FilesTab } from './tabs/FilesTab';
import './departures.css';

export const DEPARTURE_TABS = ['overview', 'tiers', 'stays', 'flights', 'prices', 'extras', 'inventory', 'staff', 'files'] as const;
export type DepartureTab = (typeof DEPARTURE_TABS)[number];

const TAB_ICON: Record<DepartureTab, IconName> = {
  overview: 'clipboard', tiers: 'layers', stays: 'hotel', flights: 'flight', prices: 'grid', extras: 'gift', inventory: 'room', staff: 'users', files: 'booking',
};

/** The move that carries a departure forward from each status: the screen's main action on the overview. */
const FORWARD: Partial<Record<DepartureStatus, DepartureStatus>> = { draft: 'open', open: 'closed', closed: 'departed', departed: 'completed' };

const isTab = (value: string | null): value is DepartureTab => (DEPARTURE_TABS as readonly string[]).includes(value ?? '');

type Dialog = { kind: 'status'; to: DepartureStatus } | { kind: 'duplicate' } | { kind: 'reschedule' } | { kind: 'delete' } | null;

function Loaded({ departure }: { departure: DepartureDetail }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<Dialog>(null);
  const requested = params.get('tab');
  const tab: DepartureTab = isTab(requested) ? requested : 'overview';
  usePageTitle(`${departure.code} · ${tripTitle(departure)}`);

  const mayWrite = can('departures.write');
  const editable = mayWrite && !isLocked(departure.status);
  const forward = FORWARD[departure.status];
  // The price grid and the room inventory are typed in bulk and saved in one go: leaving their tab asks first.
  const confirm = useConfirm();
  const unsaved = useRef(false);
  const onDirtyChange = useCallback((dirty: boolean) => {
    unsaved.current = dirty;
  }, []);
  const openTab = async (next: DepartureTab) => {
    if (next === tab) return;
    if (unsaved.current && !(await confirm({ title: t('departures.unsaved.title'), message: t('common.unsaved'), confirmLabel: t('departures.unsaved.leave'), cancelLabel: t('departures.unsaved.stay'), tone: 'danger' }))) return;
    const search = new URLSearchParams(params);
    if (next === 'overview') search.delete('tab');
    else search.set('tab', next);
    setParams(search, { replace: true });
  };

  const tabs: TabItem<DepartureTab>[] = DEPARTURE_TABS.map((id) => ({
    id,
    label: t(`departures.tab.${id}`),
    icon: TAB_ICON[id],
    badge:
      id === 'tiers' ? departure.tiers.length
      : id === 'stays' ? departure.stays.length
      : id === 'flights' ? departure.flights.length
      : id === 'extras' ? departure.extras.length
      : id === 'staff' ? departure.staff.length
      : id === 'files' ? departure.summary.bookings_confirmed
      : undefined,
  }));

  // One main action per screen: the next step of the departure on the overview, a new file on the files tab;
  // every other tab has its own (add a stay, save the grid…).
  const primary =
    tab === 'overview' && mayWrite && forward ? (
      <Button variant="primary" icon={STATUS_ICON[forward]} onClick={() => setDialog({ kind: 'status', to: forward })}>
        {t(`departures.status_action.${forward}`)}
      </Button>
    ) : tab === 'files' && can('bookings.write') && departure.status === 'open' ? (
      <Button variant="primary" icon="add" to={`/bookings/new?departure_id=${departure.id}`}>
        {t('departures.files.new')}
      </Button>
    ) : null;

  return (
    <>
      <PageHeader
        title={tripTitle(departure)}
        subtitle={
          <>
            <span dir="ltr">{departure.code}</span> · {t(enumKey('departure_kind', departure.kind))} · <DateText value={departure.departs_on} /> → <DateText value={departure.returns_on} /> ·{' '}
            {t('departures.nights', { count: departure.nights })}
          </>
        }
        back={{ to: '/departures', label: t('departures.title') }}
        meta={
          <StatusPill tone={STATUS_TONE[departure.status]} icon={STATUS_ICON[departure.status]} solid>
            {t(enumKey('departure_status', departure.status))}
          </StatusPill>
        }
        actions={
          <>
            {can('rooming.read') ? (
              <Button icon="rooming" to={`/rooming/${departure.id}`}>
                {t('departures.link.rooming')}
              </Button>
            ) : null}
            {can('visa.read') ? (
              <Button icon="visa" to={`/visa/${departure.id}`}>
                {t('departures.link.visas')}
              </Button>
            ) : null}
            {departure.status !== 'draft' ? (
              <Button icon="id-card" to={`/pack/${departure.id}`}>
                {t('departures.link.pack')}
              </Button>
            ) : null}
            {departure.status !== 'draft' ? (
              <Button icon="bus" to={`/buses/${departure.id}`}>
                {t('departures.link.buses')}
              </Button>
            ) : null}
            {departure.status !== 'draft' ? (
              <Button icon="users" to={`/field/${departure.id}`}>
                {t('departures.link.field')}
              </Button>
            ) : null}
            {departure.status !== 'draft' ? (
              <Button icon="chat" to={`/messages/whatsapp/departure/${departure.id}?kind=meeting_invitation`}>
                {t('departures.link.messages')}
              </Button>
            ) : null}
            {departure.status === 'open' && can('crm.write') && can('bookings.write') ? (
              <Button icon="spreadsheet" to={`/customers/import?departure_id=${departure.id}`}>
                {t('departures.link.import')}
              </Button>
            ) : null}
            {mayWrite ? (
              <Menu
                label={t('common.actions')}
                items={[
                  { id: 'duplicate', label: t('departures.action.duplicate'), icon: 'copy', onSelect: () => setDialog({ kind: 'duplicate' }) },
                  { id: 'reschedule', label: t('departures.action.reschedule'), icon: 'calendar-range', onSelect: () => setDialog({ kind: 'reschedule' }), hidden: !editable },
                  { type: 'separator' },
                  { id: 'delete', label: t('departures.action.delete'), icon: 'delete', tone: 'danger', onSelect: () => setDialog({ kind: 'delete' }), hidden: departure.status !== 'draft' },
                ]}
              />
            ) : null}
            {primary}
          </>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={openTab} aria-label={t('departures.tabs_label')} idBase="departures-tab" />
      </PageHeader>

      {departure.status === 'cancelled' ? (
        <Alert tone="danger" title={t('departures.cancelled_banner')}>
          {departure.cancel_reason ?? ''}
        </Alert>
      ) : departure.status === 'completed' ? (
        <Alert tone="info">{t('departures.completed_banner')}</Alert>
      ) : null}

      <TabPanel id="overview" value={tab} idBase="departures-tab">
        <OverviewTab departure={departure} mayWrite={mayWrite} editable={editable} onOpenTab={openTab} onMove={(to) => setDialog({ kind: 'status', to })} />
      </TabPanel>
      <TabPanel id="tiers" value={tab} idBase="departures-tab">
        <TiersTab departure={departure} editable={editable} />
      </TabPanel>
      <TabPanel id="stays" value={tab} idBase="departures-tab">
        <StaysTab departure={departure} editable={editable} />
      </TabPanel>
      <TabPanel id="flights" value={tab} idBase="departures-tab">
        <FlightsTab departure={departure} editable={editable} />
      </TabPanel>
      <TabPanel id="prices" value={tab} idBase="departures-tab">
        <PricesTab departure={departure} editable={editable} onOpenTab={openTab} onDirtyChange={onDirtyChange} />
      </TabPanel>
      <TabPanel id="extras" value={tab} idBase="departures-tab">
        <ExtrasTab departure={departure} editable={editable} />
      </TabPanel>
      <TabPanel id="inventory" value={tab} idBase="departures-tab">
        <InventoryTab departure={departure} editable={editable} onOpenTab={openTab} onDirtyChange={onDirtyChange} />
      </TabPanel>
      <TabPanel id="staff" value={tab} idBase="departures-tab">
        <StaffTab departure={departure} editable={editable} />
      </TabPanel>
      <TabPanel id="files" value={tab} idBase="departures-tab">
        <FilesTab departure={departure} />
      </TabPanel>

      {dialog?.kind === 'status' && NEXT_STATUS[departure.status].includes(dialog.to) ? (
        <StatusDialog departure={departure} to={dialog.to} onClose={() => setDialog(null)} onOpenTab={openTab} />
      ) : null}
      {dialog?.kind === 'duplicate' ? (
        <DuplicateDialog
          departure={departure}
          onClose={() => setDialog(null)}
          onDone={(copy) => {
            setDialog(null);
            navigate(`/departures/${copy.id}`);
          }}
        />
      ) : null}
      {dialog?.kind === 'reschedule' ? <RescheduleDialog departure={departure} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'delete' ? <DeleteDialog departure={departure} onClose={() => setDialog(null)} onDone={() => navigate('/departures', { replace: true })} /> : null}
    </>
  );
}

export function DeparturePage() {
  const { t } = useI18n();
  const { id } = useParams();
  const departure = useDeparture(id);

  return (
    <QueryState
      query={departure}
      loading={
        <div className="bv-stack">
          <Skeleton variant="block" height={96} />
          <Skeleton variant="block" height={240} />
        </div>
      }
      renderError={(error, retry) => (
        <>
          <PageHeader title={t('departures.one')} back={{ to: '/departures', label: t('departures.title') }} />
          <Alert
            tone={isApiError(error) && error.status === 404 ? 'warn' : 'danger'}
            title={isApiError(error) && error.status === 404 ? t('departures.not_found') : t('common.error.load')}
            actions={
              isApiError(error) && error.status === 404 ? (
                <Button size="sm" to="/departures">
                  {t('departures.back_to_list')}
                </Button>
              ) : (
                <Button size="sm" icon="refresh" onClick={retry}>
                  {t('common.retry')}
                </Button>
              )
            }
          >
            {isApiError(error) && error.status === 404 ? t('departures.not_found_hint') : isApiError(error) && error.status === 403 ? t('error.forbidden') : t('departures.load_failed')}
          </Alert>
        </>
      )}
    >
      {(loaded) => <Loaded key={loaded.id} departure={loaded} />}
    </QueryState>
  );
}
