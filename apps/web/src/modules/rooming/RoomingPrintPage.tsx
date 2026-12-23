// /print/rooming/:planId — the rooming list the hotel receives: rooms in label order, who sleeps in each, with
// what the reception asks for (names in both scripts, sex, birth date, nationality, passport). Landscape A4.
// Server: GET /rooming-plans/:id/list, GET /agency for the letterhead.
import { useParams } from 'react-router-dom';
import { Alert, Button, DateText, PrintPage, QueryState, enumKey, saveBlob, useToast, type PrintAgency } from '@voyage/ui';
import { api } from '../../core/api';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { downloadCsv, useAgencyIdentity, useRoomingList, type AgencyIdentity, type RoomingList } from './data';
import { roomingErrorText } from './words';
import './rooming.css';

function letterhead(agency: AgencyIdentity): PrintAgency {
  return {
    name: agency.trade_name,
    legal_name: agency.legal_name,
    address: agency.address,
    city: agency.city,
    phone: agency.phone,
    email: agency.email,
    website: agency.website,
    licence_type: agency.licence_type,
    licence_no: agency.licence_no,
    ice: agency.ice,
    rc: agency.rc,
    if_no: agency.if_no,
    patente: agency.patente,
    cnss: agency.cnss,
    logo_url: agency.logo_attachment_id ? api.url(`/attachments/${agency.logo_attachment_id}/download`) : null,
  };
}

export function RoomingPrintPage() {
  const { planId } = useParams();
  const { t } = useI18n();
  const list = useRoomingList(planId);
  const agency = useAgencyIdentity();
  usePageTitle(list.data ? t('rooming.print.title_of', { code: list.data.departure.code, city: list.data.stay.city }) : t('rooming.print.title'));
  return <QueryState query={list}>{(loaded) => <QueryState query={agency}>{(identity) => <RoomingListDocument list={loaded} agency={identity} />}</QueryState>}</QueryState>;
}

function RoomingListDocument({ list, agency }: { list: RoomingList; agency: AgencyIdentity }) {
  const { t, has } = useI18n();
  const tripTitle = useTripTitle();
  const toast = useToast();
  const { plan, stay, departure, rooms, totals } = list;
  const official = plan.status !== 'draft' && plan.status !== 'superseded';

  const csv = () =>
    downloadCsv(plan.id).then(
      ({ blob, filename }) => saveBlob(blob, filename ?? `rooming-${departure.code}-${stay.city}-v${plan.version}.csv`),
      (error: unknown) => toast.error(roomingErrorText(error, t, has)),
    );

  return (
    <PrintPage
      agency={letterhead(agency)}
      title={t('rooming.print.title')}
      orientation="landscape"
      reference={
        <span dir="ltr">
          {departure.code} · {stay.city} · v{plan.version}
        </span>
      }
      meta={
        <>
          <p>
            {stay.hotel_name ?? stay.city} · <DateText value={stay.check_in} /> → <DateText value={stay.check_out} /> · {t('rooming.nights_count', { count: stay.nights })}
            {stay.meal_plan ? ` · ${t(enumKey('meal_plan', stay.meal_plan))}` : ''}
          </p>
          <p>
            {tripTitle(departure)} · {t(enumKey('rooming_plan_status', plan.status))}
            {plan.published_at ? (
              <>
                {' '}
                · {t('rooming.print.published_on')} <DateText value={plan.published_at} />
              </>
            ) : null}
          </p>
        </>
      }
      footer={agency.settings?.document_footer || undefined}
      actions={
        <Button icon="download" onClick={() => void csv()}>
          {t('rooming.csv')}
        </Button>
      }
    >
      {official ? null : (
        <Alert tone="warn" title={t(plan.status === 'draft' ? 'rooming.print.draft' : 'rooming.print.superseded')}>
          {t('rooming.print.not_official')}
        </Alert>
      )}
      {plan.notes ? <p>{plan.notes}</p> : null}
      {rooms.length === 0 ? (
        <p>{t('rooming.print.empty')}</p>
      ) : (
        <table className="rooming-print-table">
          <caption className="bv-sr-only">{t('rooming.print.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('rooming.print.room')}</th>
              <th scope="col">{t('rooming.print.type')}</th>
              <th scope="col">{t('rooming.print.name')}</th>
              <th scope="col">{t('rooming.print.name_ar')}</th>
              <th scope="col">{t('rooming.print.sex')}</th>
              <th scope="col">{t('rooming.print.birth_date')}</th>
              <th scope="col">{t('rooming.print.nationality')}</th>
              <th scope="col">{t('rooming.print.passport')}</th>
              <th scope="col">{t('rooming.print.bed')}</th>
              <th scope="col">{t('rooming.print.file')}</th>
            </tr>
          </thead>
          {rooms.map((room) => (
            <tbody key={room.room_id} className="bv-avoid-break">
              {room.occupants.map((o, index) => (
                <tr key={o.traveller_id}>
                  {index === 0 ? (
                    <th scope="rowgroup" rowSpan={room.occupants.length} className="rooming-print-table__room">
                      <span dir="ltr">{room.label}</span>
                      {room.hotel_room_no ? <span className="rooming-print-table__sub">{t('rooming.hotel_room_no', { number: room.hotel_room_no })}</span> : null}
                      {room.floor ? <span className="rooming-print-table__sub">{t('rooming.floor', { floor: room.floor })}</span> : null}
                      {room.notes ? <span className="rooming-print-table__sub">{room.notes}</span> : null}
                    </th>
                  ) : null}
                  {index === 0 ? (
                    <td rowSpan={room.occupants.length}>
                      {t(enumKey('occupancy', room.capacity))}
                      {room.gender_tag ? <span className="rooming-print-table__sub">{t(enumKey('room_gender_tag', room.gender_tag))}</span> : null}
                    </td>
                  ) : null}
                  <td>
                    <span dir="ltr">
                      {o.last_name.toUpperCase()} {o.first_name}
                    </span>
                  </td>
                  <td dir="rtl" lang="ar">
                    {[o.last_name_ar, o.first_name_ar].filter(Boolean).join(' ') || '—'}
                  </td>
                  <td>{o.sex ? t(`rooming.sex.${o.sex}`) : '—'}</td>
                  <td>
                    <DateText value={o.birth_date} format="short" />
                  </td>
                  <td>{o.nationality ?? '—'}</td>
                  <td dir="ltr">{o.passport_number ?? '—'}</td>
                  <td>{o.uses_bed ? t('common.yes') : t('rooming.print.no_bed')}</td>
                  <td dir="ltr">{o.booking_ref}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
      <p className="rooming-print-totals">
        {t('rooming.print.totals', { rooms: totals.rooms, travellers: totals.travellers, beds: totals.beds_used, men: totals.men, women: totals.women })}
        {totals.by_size.length > 0 ? ` · ${totals.by_size.map((line) => `${line.rooms} × ${t(enumKey('occupancy', line.capacity))}`).join(' · ')}` : ''}
      </p>
    </PrintPage>
  );
}
