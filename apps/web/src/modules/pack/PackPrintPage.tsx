// /print/packs/:packId/:part: one part of an issued pilgrim's pack, printed from the frozen copy the pack carries,
// so a later change to the departure never changes a pack already handed out. Three parts:
// - badges: one card per traveller (photo, names in both scripts, group, guide, hotels, phones, QR code);
// - tags: the luggage tags, as many per traveller as the agency's setting says;
// - booklet: the day-by-day programme with flights, hotels, the team, useful numbers and the agency's advice.
// French and Arabic are printed whatever the screen's language. Server: GET /packs/:id, GET /packs/:id/photos/:file.
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Button, EmptyState, PrintPage, QueryState, formatDate, isApiError, type Lang, type PrintAgency } from '@voyage/ui';
import { api } from '../../core/api';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { packPhotoUrl, usePackDocument, type PackDocument, type PackSnapshot, type SnapshotStay, type SnapshotTraveller } from './data';
import { PRINT_PARTS, arabicName, contactUrl, latinName, printLangs, useSay, wordIn, type PrintPart } from './lib';
import { QrCode } from './QrCode';
import './pack.css';

function letterhead(agency: PackSnapshot['agency']): PrintAgency {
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

const isPart = (value: string): value is PrintPart => (PRINT_PARTS as readonly string[]).includes(value);

export function PackPrintPage() {
  const { packId = '', part = '' } = useParams();
  const { t } = useI18n();
  const say = useSay();
  const pack = usePackDocument(packId);
  usePageTitle(isPart(part) ? `${t(`pack.part.${part}`)} · ${pack.data?.number ?? t('pack.title')}` : t('pack.title'));

  if (!isPart(part)) return <EmptyState icon="search" title={t('pack.print.unknown_part')} description={t('pack.print.not_found_hint')} action={<Button onClick={() => window.history.back()}>{t('common.back')}</Button>} />;
  return (
    <QueryState
      query={pack}
      renderError={(error, retry) =>
        isApiError(error) && error.status === 404 ? (
          <EmptyState icon="search" title={t('pack.print.not_found')} description={t('pack.print.not_found_hint')} action={<Button onClick={() => window.history.back()}>{t('common.back')}</Button>} />
        ) : (
          <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
            {say(error)}
          </Alert>
        )
      }
    >
      {(loaded) => <PackSheet pack={loaded} part={part} />}
    </QueryState>
  );
}

/** One label in every printed language, joined: "Guide · المرشد". */
function both(langs: Lang[], key: string, vars?: Record<string, string | number>): string {
  return langs
    .map((l) => wordIn(l, key, vars))
    .filter((text, index, all) => all.indexOf(text) === index)
    .join(' · ');
}

function PackSheet({ pack, part }: { pack: PackDocument; part: PrintPart }) {
  const { lang } = useI18n();
  const langs = printLangs(lang);
  const { snapshot } = pack;
  const dates = langs.map((l) => wordIn(l, 'pack.print.dates', { from: formatDate(snapshot.departure.departs_on, l, 'short'), to: formatDate(snapshot.departure.returns_on, l, 'short') }));
  const titles = [snapshot.departure.title, snapshot.departure.title_ar].filter(Boolean).join(' · ');

  return (
    <PrintPage
      agency={letterhead(snapshot.agency)}
      title={both(langs, `pack.print.${part}_title`)}
      reference={<span dir="ltr">{snapshot.number}</span>}
      meta={
        <>
          <p>
            <span dir="ltr">{snapshot.departure.code}</span> · {titles}
          </p>
          <p>{dates.filter((text, index, all) => all.indexOf(text) === index).join(' · ')}</p>
        </>
      }
      className={`pack-print pack-print--${part}`}
    >
      {snapshot.travellers.length === 0 && part !== 'booklet' ? (
        <p>{both(langs, 'pack.print.empty')}</p>
      ) : part === 'badges' ? (
        <Badges pack={pack} langs={langs} />
      ) : part === 'tags' ? (
        <Tags snapshot={snapshot} langs={langs} />
      ) : (
        <Booklet snapshot={snapshot} langs={langs} />
      )}
    </PrintPage>
  );
}

/** A labelled line of a card: the label in every printed language, then the value. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="pack-card__line">
      <span className="pack-card__label">{label}</span> <span className="pack-card__value">{children}</span>
    </p>
  );
}

function hotelsOf(snapshot: PackSnapshot, traveller: SnapshotTraveller): SnapshotStay[] {
  const ids = new Set(traveller.stay_ids);
  return snapshot.stays.filter((stay) => ids.has(stay.id) && stay.hotel_name);
}

function Badges({ pack, langs }: { pack: PackDocument; langs: Lang[] }) {
  const { snapshot } = pack;
  const shows = snapshot.settings.badge_shows;
  const qr = shows.qr ? contactUrl(snapshot.contact_path) : null;
  return (
    <>
      <p className="pack-print__hint">{both(langs, 'pack.print.cut_hint')}</p>
      <div className="pack-cards">
        {snapshot.travellers.map((traveller) => {
          const nameAr = shows.name_ar ? arabicName(traveller) : null;
          const group = [traveller.group_name, traveller.group_name_ar].filter(Boolean).join(' · ');
          const hotels = shows.hotels ? hotelsOf(snapshot, traveller) : [];
          return (
            <article key={traveller.id} className="pack-card pack-badge bv-avoid-break">
              <header className="pack-card__band">
                <span>{snapshot.agency.trade_name}</span>
                {group ? <span>{group}</span> : null}
              </header>
              <div className="pack-badge__body">
                {shows.photo ? (
                  traveller.photo_attachment_id ? (
                    <img className="pack-badge__photo" src={packPhotoUrl(pack.id, traveller.photo_attachment_id)} alt="" />
                  ) : (
                    <span className="pack-badge__photo pack-badge__photo--empty">{both(langs, 'pack.print.no_photo')}</span>
                  )
                ) : null}
                <div className="pack-badge__who">
                  <p className="pack-badge__name" dir="ltr">
                    {latinName(traveller)}
                  </p>
                  {nameAr ? (
                    <p className="pack-badge__name pack-badge__name--ar" dir="rtl" lang="ar">
                      {nameAr}
                    </p>
                  ) : null}
                  <Line label={both(langs, 'pack.print.booking')}>
                    <span dir="ltr">{traveller.booking_ref}</span>
                  </Line>
                  {shows.guide && traveller.guide ? (
                    <Line label={both(langs, `pack.role.${traveller.guide.role}`)}>
                      {traveller.guide.name ?? ''}
                      {traveller.guide.phone ? <span dir="ltr"> {traveller.guide.phone}</span> : null}
                    </Line>
                  ) : null}
                  {hotels.map((stay) => (
                    <Line key={stay.id} label={stay.city}>
                      {stay.hotel_name}
                    </Line>
                  ))}
                </div>
                {qr ? <QrCode value={qr} label={both(langs, 'pack.print.scan')} size="18mm" className="pack-badge__qr" /> : null}
              </div>
              <footer className="pack-card__foot">
                {shows.agency_phone && snapshot.agency.phone ? (
                  <Line label={both(langs, 'pack.print.agency')}>
                    <span dir="ltr">{snapshot.agency.phone}</span>
                  </Line>
                ) : null}
                {shows.emergency_phone && snapshot.settings.emergency_phone ? (
                  <Line label={both(langs, 'pack.print.emergency')}>
                    <span dir="ltr">{snapshot.settings.emergency_phone}</span>
                  </Line>
                ) : null}
              </footer>
            </article>
          );
        })}
      </div>
    </>
  );
}

function Tags({ snapshot, langs }: { snapshot: PackSnapshot; langs: Lang[] }) {
  const total = Math.max(1, snapshot.settings.tags_per_traveller);
  const call = [snapshot.settings.emergency_phone, snapshot.agency.phone].filter((phone, index, all): phone is string => Boolean(phone) && all.indexOf(phone) === index);
  return (
    <>
      <p className="pack-print__hint">{both(langs, 'pack.print.cut_hint')}</p>
      <div className="pack-cards">
        {snapshot.travellers.flatMap((traveller) => {
          const nameAr = arabicName(traveller);
          const group = [traveller.group_name, traveller.group_name_ar].filter(Boolean).join(' · ');
          return Array.from({ length: total }, (_, index) => (
            <article key={`${traveller.id}-${index}`} className="pack-card pack-tag bv-avoid-break">
              <header className="pack-card__band">
                <span>{snapshot.agency.trade_name}</span>
                <span>{both(langs, 'pack.print.tag_of', { n: index + 1, total })}</span>
              </header>
              <p className="pack-badge__name" dir="ltr">
                {latinName(traveller)}
              </p>
              {nameAr ? (
                <p className="pack-badge__name pack-badge__name--ar" dir="rtl" lang="ar">
                  {nameAr}
                </p>
              ) : null}
              <Line label={both(langs, 'pack.print.booking')}>
                <span dir="ltr">
                  {traveller.booking_ref} · {snapshot.departure.code}
                </span>
              </Line>
              {group ? <Line label={both(langs, 'pack.print.group')}>{group}</Line> : null}
              {call.length > 0 ? (
                <footer className="pack-card__foot">
                  <p className="pack-card__line">{both(langs, 'pack.print.if_found')}</p>
                  <p className="pack-tag__phones" dir="ltr">
                    {call.join(' · ')}
                  </p>
                </footer>
              ) : null}
            </article>
          ));
        })}
      </div>
    </>
  );
}

/** A heading in every printed language. */
function Heading({ langs, k }: { langs: Lang[]; k: string }) {
  return <h2 className="pack-booklet__heading">{both(langs, k)}</h2>;
}

/** The French text and its Arabic side by side, when there is one. */
function Pair({ fr, ar }: { fr: string | null; ar: string | null }) {
  if (!fr && !ar) return null;
  return (
    <div className="pack-pair">
      {fr ? <p className="pack-pair__text">{fr}</p> : <span />}
      {ar ? (
        <p className="pack-pair__text" dir="rtl" lang="ar">
          {ar}
        </p>
      ) : null}
    </div>
  );
}

function Booklet({ snapshot, langs }: { snapshot: PackSnapshot; langs: Lang[] }) {
  const { lang } = useI18n();
  const { departure, settings } = snapshot;
  const time = (value: string | null) => (value ? formatDate(value, lang, 'datetime') : '—');
  const team = snapshot.staff.filter((member) => member.name || member.phone);
  const phones = [
    ...(snapshot.agency.phone ? [{ label: both(langs, 'pack.print.agency'), phone: snapshot.agency.phone }] : []),
    ...(settings.emergency_phone ? [{ label: both(langs, 'pack.print.emergency'), phone: settings.emergency_phone }] : []),
    ...settings.useful_phones.map((entry) => ({ label: [entry.label, entry.label_ar].filter(Boolean).join(' · '), phone: entry.phone })),
  ];

  return (
    <div className="pack-booklet">
      {departure.meeting_point ? (
        <section className="bv-avoid-break">
          <Heading langs={langs} k="pack.print.meeting_point" />
          <p>{departure.meeting_point}</p>
        </section>
      ) : null}

      {snapshot.flights.length > 0 ? (
        <section className="bv-avoid-break">
          <Heading langs={langs} k="pack.print.flights" />
          <table className="pack-table">
            <tbody>
              {snapshot.flights.map((flight) => (
                <tr key={flight.id}>
                  <th scope="row">{both(langs, `pack.print.flight_dir.${flight.direction}`)}</th>
                  <td dir="ltr">{[flight.airline_name, flight.flight_no].filter(Boolean).join(' ')}</td>
                  <td dir="ltr">
                    {flight.from_airport ?? '—'} → {flight.to_airport ?? '—'}
                  </td>
                  <td>
                    {time(flight.departs_at)} → {time(flight.arrives_at)}
                  </td>
                  <td>{flight.baggage ? `${both(langs, 'pack.print.baggage')} : ${flight.baggage}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {snapshot.stays.length > 0 ? (
        <section className="bv-avoid-break">
          <Heading langs={langs} k="pack.print.stays" />
          <table className="pack-table">
            <tbody>
              {snapshot.stays.map((stay) => (
                <tr key={stay.id}>
                  <th scope="row">{stay.city}</th>
                  <td>
                    <strong>{stay.hotel_name ?? '—'}</strong>
                    {stay.hotel_address ? <span className="pack-table__sub">{stay.hotel_address}</span> : null}
                  </td>
                  <td>
                    {formatDate(stay.check_in, lang, 'short')} → {formatDate(stay.check_out, lang, 'short')}
                  </td>
                  <td>{both(langs, 'pack.print.nights', { count: stay.nights })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <section>
        <Heading langs={langs} k="pack.print.programme" />
        {snapshot.days.length === 0 ? (
          <p>{both(langs, 'pack.print.no_programme')}</p>
        ) : (
          snapshot.days.map((day) => (
            <article key={day.day_no} className="pack-day bv-avoid-break">
              <h3 className="pack-day__title">
                <span>{both(langs, 'pack.days.day_n', { day: day.day_no })}</span>
                <span className="pack-day__date">
                  {langs
                    .map((l) => formatDate(day.date, l, 'long'))
                    .filter((text, index, all) => all.indexOf(text) === index)
                    .join(' · ')}
                </span>
                {day.city ? <span className="pack-day__city">{day.city}</span> : null}
              </h3>
              <Pair fr={day.title} ar={day.title_ar} />
              <Pair fr={day.body} ar={day.body_ar} />
            </article>
          ))
        )}
      </section>

      {team.length > 0 ? (
        <section className="bv-avoid-break">
          <Heading langs={langs} k="pack.print.team" />
          <table className="pack-table">
            <tbody>
              {team.map((member) => (
                <tr key={member.id}>
                  <th scope="row">{both(langs, `pack.role.${member.role}`)}</th>
                  <td>{member.name ?? ''}</td>
                  <td dir="ltr">{member.phone ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {phones.length > 0 ? (
        <section className="bv-avoid-break">
          <Heading langs={langs} k="pack.print.phones" />
          <table className="pack-table">
            <tbody>
              {phones.map((entry, index) => (
                <tr key={index}>
                  <th scope="row">{entry.label}</th>
                  <td dir="ltr">{entry.phone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {settings.advice || settings.advice_ar ? (
        <section>
          <Heading langs={langs} k="pack.print.advice" />
          <Pair fr={settings.advice || null} ar={settings.advice_ar || null} />
        </section>
      ) : null}

      <section className="pack-booklet__qr bv-avoid-break">
        <QrCode value={contactUrl(snapshot.contact_path)} label={both(langs, 'pack.print.scan')} size="26mm" />
        <p>
          {both(langs, 'pack.print.scan')}
          <br />
          <span dir="ltr" className="pack-booklet__url">
            {contactUrl(snapshot.contact_path)}
          </span>
        </p>
      </section>
      <p className="pack-print__issued">{both(langs, 'pack.print.issued', { number: snapshot.number, date: formatDate(snapshot.issued_at, lang, 'date') })}</p>
    </div>
  );
}
