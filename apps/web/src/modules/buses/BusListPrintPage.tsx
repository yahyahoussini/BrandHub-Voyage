// /print/bus-lists/:listId: the bus lists of a departure, printed from the frozen copy the list carries, so a later
// change to the buses never changes a list already handed to a driver. One page per bus: the bus, its part of the
// trip, the company, plate, driver and guide, then the passengers by seat with a box to tick at boarding. Travellers
// with no bus come last, so nobody is forgotten at the hotel door. French and Arabic are printed whatever the
// screen's language. Server: GET /bus-lists/:id.
import { Fragment, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Button, EmptyState, PageBreak, PrintPage, QueryState, formatDate, isApiError, type Lang, type PrintAgency } from '@voyage/ui';
import { api } from '../../core/api';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useBusList, type BusList, type BusListSnapshot, type ListBus } from './data';
import { arabicName, latinName, printLangs, useSay, wordIn } from './lib';
import './buses.css';

function letterhead(agency: BusListSnapshot['agency']): PrintAgency {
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

export function BusListPrintPage() {
  const { listId = '' } = useParams();
  const { t } = useI18n();
  const say = useSay();
  const list = useBusList(listId);
  usePageTitle(list.data ? `${t('buses.print.title')} · ${list.data.number}` : t('buses.print.title'));

  return (
    <QueryState
      query={list}
      renderError={(error, retry) =>
        isApiError(error) && error.status === 404 ? (
          <EmptyState icon="search" title={t('buses.print.not_found')} description={t('buses.print.not_found_hint')} action={<Button onClick={() => window.history.back()}>{t('common.back')}</Button>} />
        ) : (
          <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
            {say(error)}
          </Alert>
        )
      }
    >
      {(loaded) => <BusListSheet list={loaded} />}
    </QueryState>
  );
}

/** One label in every printed language, joined: "Chauffeur · السائق". */
function both(langs: Lang[], key: string, vars?: Record<string, string | number>): string {
  return langs
    .map((l) => wordIn(l, key, vars))
    .filter((text, index, all) => all.indexOf(text) === index)
    .join(' · ');
}

function legOf(bus: Pick<ListBus, 'stay_city' | 'stay_check_in' | 'stay_check_out'>, langs: Lang[]): string {
  if (!bus.stay_city) return both(langs, 'buses.print.whole_trip');
  const [first] = langs as [Lang];
  const from = bus.stay_check_in ? formatDate(bus.stay_check_in, first, 'short') : '';
  const to = bus.stay_check_out ? formatDate(bus.stay_check_out, first, 'short') : '';
  return `${bus.stay_city} · ${both(langs, 'buses.print.dates', { from, to })}`;
}

function BusListSheet({ list }: { list: BusList }) {
  const { lang } = useI18n();
  const langs = printLangs(lang);
  const { snapshot } = list;
  const dates = langs.map((l) => wordIn(l, 'buses.print.dates', { from: formatDate(snapshot.departure.departs_on, l, 'short'), to: formatDate(snapshot.departure.returns_on, l, 'short') }));
  const titles = [snapshot.departure.title, snapshot.departure.title_ar].filter(Boolean).join(' · ');
  const issuedOn = formatDate(snapshot.issued_at, langs[0] as Lang, 'datetime');

  return (
    <PrintPage
      agency={letterhead(snapshot.agency)}
      title={both(langs, 'buses.print.title')}
      reference={<span dir="ltr">{snapshot.number}</span>}
      meta={
        <>
          <p>
            <span dir="ltr">{snapshot.departure.code}</span> · {titles}
          </p>
          <p>{dates.filter((text, index, all) => all.indexOf(text) === index).join(' · ')}</p>
        </>
      }
      footer={snapshot.issued_by_name ? both(langs, 'buses.print.issued', { date: issuedOn, name: snapshot.issued_by_name }) : both(langs, 'buses.print.issued_no_name', { date: issuedOn })}
      className="buses-print"
    >
      {snapshot.buses.map((bus, index) => (
        <Fragment key={bus.id}>
          {index > 0 ? <PageBreak /> : null}
          <BusSheet bus={bus} langs={langs} />
        </Fragment>
      ))}
      {snapshot.unplaced.length > 0 ? (
        <>
          <PageBreak />
          <section className="buses-print__bus">
            <h2 className="buses-print__title">{both(langs, 'buses.print.unplaced')}</h2>
            {snapshot.unplaced.map((leg) => (
              <div key={leg.stay_id ?? 'whole'} className="buses-print__unplaced">
                <h3>{leg.city ?? both(langs, 'buses.print.whole_trip')}</h3>
                <table className="buses-print__table">
                  <thead>
                    <tr>
                      <th scope="col">{both(langs, 'buses.print.no')}</th>
                      <th scope="col">{both(langs, 'buses.print.name')}</th>
                      <th scope="col">{wordIn('ar', 'buses.print.name_ar')}</th>
                      <th scope="col">{both(langs, 'buses.print.booking')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leg.travellers.map((traveller, row) => (
                      <tr key={traveller.traveller_id}>
                        <td className="bv-num">{row + 1}</td>
                        <td dir="ltr">{latinName(traveller)}</td>
                        <td dir="rtl" lang="ar">
                          {arabicName(traveller) ?? ''}
                        </td>
                        <td dir="ltr">{traveller.booking_ref}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        </>
      ) : null}
    </PrintPage>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="buses-print__line">
      <span className="buses-print__label">{label}</span> <span>{children}</span>
    </p>
  );
}

function BusSheet({ bus, langs }: { bus: ListBus; langs: Lang[] }) {
  const roleOf = (role: string) => both(langs, `buses.role.${role}`);
  return (
    <section className="buses-print__bus" aria-label={bus.label}>
      <h2 className="buses-print__title">
        {bus.label}
        {bus.label_ar ? (
          <span dir="rtl" lang="ar">
            {' · '}
            {bus.label_ar}
          </span>
        ) : null}
      </h2>
      <div className="buses-print__details">
        <Detail label={both(langs, 'buses.field.leg')}>{legOf(bus, langs)}</Detail>
        {bus.company ? <Detail label={both(langs, 'buses.print.company')}>{bus.company}</Detail> : null}
        {bus.plate ? (
          <Detail label={both(langs, 'buses.print.plate')}>
            <span dir="ltr">{bus.plate}</span>
          </Detail>
        ) : null}
        {bus.driver_name || bus.driver_phone ? (
          <Detail label={both(langs, 'buses.print.driver')}>
            {bus.driver_name ?? ''} {bus.driver_phone ? <span dir="ltr">{bus.driver_phone}</span> : null}
          </Detail>
        ) : null}
        {bus.guide ? (
          <Detail label={both(langs, 'buses.print.guide')}>
            {bus.guide.name ?? ''} ({roleOf(bus.guide.role)}) {bus.guide.phone ? <span dir="ltr">{bus.guide.phone}</span> : null}
          </Detail>
        ) : null}
        <Detail label={both(langs, 'buses.print.seats')}>{both(langs, 'buses.print.count', { count: bus.passengers.length, capacity: bus.capacity })}</Detail>
      </div>
      {bus.passengers.length === 0 ? (
        <p>{both(langs, 'buses.print.empty_bus')}</p>
      ) : (
        <table className="buses-print__table">
          <thead>
            <tr>
              <th scope="col">{both(langs, 'buses.print.no')}</th>
              <th scope="col">{both(langs, 'buses.print.seat')}</th>
              <th scope="col">{both(langs, 'buses.print.name')}</th>
              <th scope="col">{wordIn('ar', 'buses.print.name_ar')}</th>
              <th scope="col">{both(langs, 'buses.print.booking')}</th>
              <th scope="col">{both(langs, 'buses.print.group')}</th>
              <th scope="col">{both(langs, 'buses.print.check')}</th>
            </tr>
          </thead>
          <tbody>
            {bus.passengers.map((passenger, row) => (
              <tr key={passenger.traveller_id}>
                <td className="bv-num">{row + 1}</td>
                <td className="bv-num">{passenger.seat_no ?? ''}</td>
                <td dir="ltr">{latinName(passenger)}</td>
                <td dir="rtl" lang="ar">
                  {arabicName(passenger) ?? ''}
                </td>
                <td dir="ltr">{passenger.booking_ref}</td>
                <td>{[passenger.group_name, passenger.group_name_ar].filter(Boolean).join(' · ')}</td>
                <td className="buses-print__box" aria-hidden="true" />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bus.notes ? <p className="buses-print__notes">{bus.notes}</p> : null}
    </section>
  );
}
