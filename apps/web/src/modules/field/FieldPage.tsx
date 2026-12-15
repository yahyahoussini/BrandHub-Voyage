// /field/:departureId: the departure day on the guide's phone. Roll calls at the airport, on the bus and at the hotel;
// each traveller's file, phones, rooms, bus seat, permits and passport; the meetings and hand-overs before the trip;
// the Nusuk permit slots. The open tab and the open roll call live in the address, so a reload or a shared link lands
// on the same place. Server: GET /departures/:id/field and the field routes.
import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, EmptyState, IconButton, Input, PageHeader, QueryState, TabPanel, Tabs, formatDate, isApiError, type TabItem } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useFieldPage, type FieldPageData, type FieldTraveller } from './data';
import { MeetingsTab } from './Meetings';
import { PermitsTab } from './Permits';
import { RollCallsTab } from './RollCalls';
import { arabicName, fold, latinName, telHref, useSay } from './lib';
import './field.css';

type TabId = 'calls' | 'travellers' | 'meetings' | 'permits';
const TAB_IDS: TabId[] = ['calls', 'travellers', 'meetings', 'permits'];
const LOCKED = new Set(['completed', 'cancelled']);

export function FieldPage() {
  const { departureId = '' } = useParams();
  const { t } = useI18n();
  const say = useSay();
  const page = useFieldPage(departureId);
  const code = page.data?.departure.code;
  usePageTitle(code ? t('field.title_of', { code }) : t('field.title'));

  return (
    <>
      <PageHeader title={code ? t('field.title_of', { code }) : t('field.title')} subtitle={t('field.intro')} back={{ to: `/departures/${departureId}`, label: t('field.back') }} />
      <QueryState
        query={page}
        renderError={(error, retry) =>
          isApiError(error) && error.status === 404 ? (
            <EmptyState icon="search" title={t('field.not_found')} description={say(error)} action={<Button to="/departures">{t('field.back')}</Button>} />
          ) : (
            <Alert tone="danger" title={t('field.failed')} actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
              {say(error)}
            </Alert>
          )
        }
      >
        {(data) => <FieldContent data={data} />}
      </QueryState>
    </>
  );
}

function FieldContent({ data }: { data: FieldPageData }) {
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const locked = LOCKED.has(data.departure.status);
  const editable = data.can_write && !locked;
  const asked = params.get('tab') as TabId | null;
  const tab: TabId = asked && TAB_IDS.includes(asked) ? asked : 'calls';
  const openCall = tab === 'calls' ? params.get('call') : null;

  const chooseTab = (next: TabId) => setParams(next === 'calls' ? {} : { tab: next }, { replace: true });
  const openRollCall = (id: string | null) => setParams(id ? { call: id } : {}, { replace: false });

  const tabs: TabItem<TabId>[] = [
    { id: 'calls', label: t('field.tab.calls'), badge: data.roll_calls.filter((c) => !c.closed_at).length || undefined },
    { id: 'travellers', label: t('field.tab.travellers'), badge: data.travellers.length },
    { id: 'meetings', label: t('field.tab.meetings') },
    { id: 'permits', label: t('field.tab.permits'), badge: data.permits.length || undefined },
  ];

  return (
    <div className="bv-stack field-page">
      <p className="field-muted">
        {t('field.dates', { from: formatDate(data.departure.departs_on, lang, 'short'), to: formatDate(data.departure.returns_on, lang, 'short') })}
        {data.departure.meeting_point ? ` · ${t('field.meeting_point', { place: data.departure.meeting_point })}` : null}
      </p>
      {locked ? (
        <Alert tone="info" title={t('field.locked_title')}>
          {t('field.locked_text')}
        </Alert>
      ) : !data.can_write ? (
        <Alert tone="info">{t('field.read_only')}</Alert>
      ) : null}
      <Tabs tabs={tabs} value={tab} onChange={chooseTab} aria-label={t('field.tab.label')} idBase="field" />
      <TabPanel id="calls" value={tab} idBase="field">
        <RollCallsTab data={data} editable={editable} openId={openCall} onOpen={openRollCall} />
      </TabPanel>
      <TabPanel id="travellers" value={tab} idBase="field">
        <TravellersTab data={data} />
      </TabPanel>
      <TabPanel id="meetings" value={tab} idBase="field">
        <MeetingsTab data={data} editable={editable} />
      </TabPanel>
      <TabPanel id="permits" value={tab} idBase="field">
        <PermitsTab data={data} editable={editable} />
      </TabPanel>
    </div>
  );
}

/** Everything the guide may need about one traveller, found by any part of a name, the file number or a room. */
function TravellersTab({ data }: { data: FieldPageData }) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const roomsText = useMemo(() => new Map(data.travellers.map((x) => [x.id, x.rooms.map((r) => r.room).join(' ')])), [data.travellers]);
  const needle = fold(search.trim());
  const shown = needle
    ? data.travellers.filter((x) =>
        fold([x.first_name, x.last_name, x.first_name_ar ?? '', x.last_name_ar ?? '', x.booking_ref, x.group_name ?? '', roomsText.get(x.id) ?? ''].join(' ')).includes(needle),
      )
    : data.travellers;

  if (data.travellers.length === 0) return <EmptyState icon="users" title={t('field.trav.empty')} />;
  return (
    <div className="bv-stack">
      <Input type="search" value={search} onValueChange={setSearch} placeholder={t('field.trav.search')} aria-label={t('field.trav.search')} />
      <p className="field-muted" aria-live="polite">
        {t('field.trav.count', { n: shown.length })}
      </p>
      {shown.length === 0 ? (
        <EmptyState compact icon="search" title={t('field.trav.no_match')} />
      ) : (
        <ul className="field-travellers">
          {shown.map((traveller) => (
            <TravellerCard key={traveller.id} traveller={traveller} data={data} />
          ))}
        </ul>
      )}
    </div>
  );
}

function TravellerCard({ traveller, data }: { traveller: FieldTraveller; data: FieldPageData }) {
  const { t, lang } = useI18n();
  const arabic = arabicName(traveller);
  const group = lang === 'ar' ? traveller.group_name_ar ?? traveller.group_name : traveller.group_name;
  const stays = data.stays.filter((stay) => traveller.stay_ids.includes(stay.id));
  const handed = data.handovers.filter((h) => h.traveller_id === traveller.id);
  const permits = data.permits.filter((p) => p.traveller_id === traveller.id);
  const busLabel = (id: string) => {
    const bus = data.buses.find((b) => b.id === id);
    if (!bus) return '—';
    return lang === 'ar' ? bus.label_ar ?? bus.label : bus.label;
  };

  return (
    <li>
      <Card>
        <div className="field-traveller">
          <div className="field-name">
            <strong dir="ltr">{latinName(traveller)}</strong>
            {arabic ? (
              <span dir="rtl" lang="ar">
                {arabic}
              </span>
            ) : null}
            <span className="field-muted">
              <span dir="ltr">{t('field.trav.file', { ref: traveller.booking_ref })}</span>
              {group ? ` · ${group}` : null}
              {traveller.is_lead ? (
                <>
                  {' '}
                  <Badge tone="info">{t('field.trav.lead')}</Badge>
                </>
              ) : null}
            </span>
          </div>
          <div className="field-actions">
            {traveller.phone ? <IconButton icon="phone" label={`${latinName(traveller)} · ${traveller.phone}`} to={telHref(traveller.phone)} /> : null}
          </div>
        </div>

        <dl className="field-facts">
          <dt>{t('field.trav.phones')}</dt>
          <dd>
            {traveller.phone || traveller.file_phone ? (
              <>
                {traveller.phone ? (
                  <a href={telHref(traveller.phone)} dir="ltr">
                    {traveller.phone}
                  </a>
                ) : null}
                {traveller.file_phone ? (
                  <span>
                    {traveller.phone ? ' · ' : null}
                    {traveller.file_contact ? `${t('field.trav.file_contact', { name: traveller.file_contact })} ` : null}
                    <a href={telHref(traveller.file_phone)} dir="ltr">
                      {traveller.file_phone}
                    </a>
                  </span>
                ) : null}
              </>
            ) : (
              '—'
            )}
          </dd>

          <dt>{t('field.trav.rooms')}</dt>
          <dd>
            {stays.length === 0 ? (
              '—'
            ) : (
              <ul className="field-lines">
                {stays.map((stay) => {
                  const room = traveller.rooms.find((r) => r.stay_id === stay.id);
                  return (
                    <li key={stay.id}>
                      {room ? (
                        <>
                          {t('field.trav.room', { city: stay.city, room: room.room })}
                          {room.floor ? `, ${t('field.trav.floor', { floor: room.floor })}` : null}
                          {room.plan_status === 'draft' ? (
                            <>
                              {' '}
                              <Badge tone="warn">{t('field.trav.room_draft')}</Badge>
                            </>
                          ) : null}
                        </>
                      ) : (
                        t('field.trav.no_room', { city: stay.city })
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </dd>

          <dt>{t('field.trav.buses')}</dt>
          <dd>
            {traveller.rides.length === 0 ? (
              t('field.trav.no_bus')
            ) : (
              <ul className="field-lines">
                {traveller.rides.map((ride) => (
                  <li key={`${ride.bus_id}-${ride.stay_id ?? 'trip'}`}>
                    {ride.seat_no === null ? busLabel(ride.bus_id) : t('field.trav.bus_seat', { bus: busLabel(ride.bus_id), seat: ride.seat_no })}
                  </li>
                ))}
              </ul>
            )}
          </dd>

          <dt>{t('field.passport.label')}</dt>
          <dd>{traveller.passport ? t(`field.passport.${traveller.passport.holder}`) : t('field.passport.none')}</dd>

          <dt>{t('field.trav.handed')}</dt>
          <dd>{handed.length === 0 ? t('field.trav.nothing_handed') : handed.map((h) => (h.item === 'other' && h.label ? h.label : t(`field.item.${h.item}`))).join(', ')}</dd>

          {permits.length > 0 ? (
            <>
              <dt>{t('field.trav.permits')}</dt>
              <dd>
                <ul className="field-lines">
                  {permits.map((p) => (
                    <li key={p.id}>
                      {t(`field.permit.${p.kind}`)} · <span dir="ltr">{formatDate(p.slot_date, lang, 'short')} {p.slot_time}{p.end_time ? `–${p.end_time}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          ) : null}
        </dl>
      </Card>
    </li>
  );
}
