// /print/booking-documents/:id?booking_id=… — an issued document (quote, contract, voucher, programme) drawn from the
// frozen snapshot the server stored when it was issued: whatever happened to the file since, this page does not move.
// It is written in the document's own language (right-to-left in Arabic), whatever language the user works in.
import { useLayoutEffect, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { MealPlan } from '@voyage/shared';
import { Alert, Button, EmptyState, I18nProvider, Money, PrintPage, PrintSignatures, QueryState, Skeleton, enumKey, formatDate, useI18n } from '@voyage/ui';
import { api, isApiError } from '../../core/api';
import { useTripTitle } from '../../core/tripTitle';
import './bookings.css';
import { useIssuedDocument } from './data';
import { dictionaries } from './i18n';
import { personName, sayError } from './lib';
import type { DocumentSnapshot, IssuedDocument } from './types';

const DICTIONARIES = [dictionaries];

export default function BookingDocumentPrint() {
  const outer = useI18n();
  const { t, lang } = outer;
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const bookingId = params.get('booking_id');
  const query = useIssuedDocument(bookingId, id);

  if (!bookingId) {
    return (
      <EmptyState
        icon="document"
        title={t('bookings.print.no_booking')}
        description={t('bookings.print.no_booking_hint')}
        action={
          <Button variant="secondary" icon="list" to="/bookings">
            {t('bookings.back_to_list')}
          </Button>
        }
      />
    );
  }

  return (
    <QueryState
      query={query}
      loading={<Skeleton lines={12} />}
      renderError={(error, retry) => {
        const status = isApiError(error) ? error.status : 0;
        if (status === 404) return <EmptyState icon="document" title={t('bookings.print.not_found')} description={t('bookings.print.not_found_hint')} action={<Button variant="secondary" icon="booking" to={`/bookings/${bookingId}?tab=documents`}>{t('bookings.print.back_to_file')}</Button>} />;
        if (status === 403) return <EmptyState icon="lock" title={t('bookings.file.forbidden')} description={t('bookings.file.forbidden_hint')} />;
        return (
          <Alert
            tone="danger"
            title={t('common.error.load')}
            actions={
              <Button size="sm" icon="refresh" onClick={retry}>
                {t('common.retry')}
              </Button>
            }
          >
            {sayError(error, t, lang)}
          </Alert>
        );
      }}
    >
      {(document) => (
        <DocumentLanguage lang={document.snapshot.locale ?? document.locale} outerLang={outer.lang} outerDir={outer.dir}>
          <Sheet document={document} bookingId={bookingId} />
        </DocumentLanguage>
      )}
    </QueryState>
  );
}

/** Draws its children in the document's language and gives the page back to the user's language on leaving. */
function DocumentLanguage({ lang, outerLang, outerDir, children }: { lang: 'fr' | 'ar' | 'en'; outerLang: string; outerDir: string; children: ReactNode }) {
  useLayoutEffect(
    () => () => {
      const root = window.document.documentElement;
      root.lang = outerLang;
      root.dir = outerDir;
    },
    [outerLang, outerDir],
  );
  return (
    <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={DICTIONARIES}>
      {children}
    </I18nProvider>
  );
}

function Sheet({ document, bookingId }: { document: IssuedDocument; bookingId: string }) {
  const { t, lang } = useI18n();
  const nameOfTrip = useTripTitle();
  const navigate = useNavigate();
  const snap: DocumentSnapshot = document.snapshot;
  const { booking, departure, customer, organisation } = snap;
  const currency = booking.currency;
  const withPrices = snap.kind === 'quote' || snap.kind === 'contract';
  const withIdentity = snap.kind === 'contract' || snap.kind === 'voucher';
  const day = (value: string | null | undefined, format: 'date' | 'long' | 'datetime' = 'date') => (value ? formatDate(value, lang, format) : '—');
  const title = t(`bookings.document.kind.${snap.kind}`);
  const tripTitle = departure ? nameOfTrip(departure) : null;
  const start = departure?.departs_on ?? booking.travel_start;
  const end = departure?.returns_on ?? booking.travel_end;
  const destination = departure?.destination_label ?? booking.destination_label;

  return (
    <PrintPage
      agency={{ ...snap.agency, name: snap.agency.trade_name, logo_url: snap.agency.logo_attachment_id ? api.url(`/attachments/${snap.agency.logo_attachment_id}/download`) : null }}
      title={title}
      reference={<span dir="ltr">{snap.number}</span>}
      meta={
        <>
          <p>{t('bookings.print.issued_on', { date: day(snap.issued_on, 'long') })}</p>
          <p>
            {t('bookings.print.file_ref')} <span dir="ltr">{booking.ref}</span>
          </p>
          {snap.branch && <p>{snap.branch.name}</p>}
          {booking.sales_user_name && <p>{t('bookings.print.advisor', { name: booking.sales_user_name })}</p>}
        </>
      }
      footer={snap.footer}
      onBack={() => navigate(`/bookings/${bookingId}?tab=documents`)}
    >
      {document.voided_at && <p className="bookings-doc__void">{t('bookings.print.voided', { date: day(document.voided_at) })}</p>}

      <div className="bookings-doc__parties">
        <section className="bookings-doc__block">
          <h2 className="bookings-doc__h">{t('bookings.field.customer')}</h2>
          {customer ? (
            <>
              <p className="bookings-doc__strong">{personName(customer, lang)}</p>
              {customer.cin && <p>{t('bookings.person.cin', { cin: customer.cin })}</p>}
              {customer.phone && <p dir="ltr">{customer.phone}</p>}
              {customer.email && <p dir="ltr">{customer.email}</p>}
              {(customer.address || customer.city) && <p>{[customer.address, customer.city].filter(Boolean).join(', ')}</p>}
            </>
          ) : null}
          {organisation ? (
            <>
              <p className="bookings-doc__strong">{organisation.name}</p>
              {organisation.ice && <p>ICE {organisation.ice}</p>}
              {organisation.contact_name && <p>{t('bookings.print.contact', { name: organisation.contact_name })}</p>}
              {organisation.phone && <p dir="ltr">{organisation.phone}</p>}
              {(organisation.address || organisation.city) && <p>{[organisation.address, organisation.city].filter(Boolean).join(', ')}</p>}
            </>
          ) : null}
          {!customer && !organisation && <p>—</p>}
        </section>
        <section className="bookings-doc__block">
          <h2 className="bookings-doc__h">{t('bookings.print.trip')}</h2>
          <p className="bookings-doc__strong">{tripTitle ?? destination ?? t(enumKey('booking_kind', booking.kind))}</p>
          {departure && (
            <p>
              {t(enumKey('booking_kind', booking.kind))} · <span dir="ltr">{departure.code}</span>
            </p>
          )}
          {tripTitle && destination && <p>{destination}</p>}
          {start && <p>{end ? t('bookings.date_range', { from: day(start, 'long'), to: day(end, 'long') }) : day(start, 'long')}</p>}
          {departure && <p>{t('bookings.nights', { count: departure.nights })}</p>}
          {snap.kind === 'quote' && booking.quote_valid_until && <p className="bookings-doc__strong">{t('bookings.print.valid_until', { date: day(booking.quote_valid_until, 'long') })}</p>}
        </section>
      </div>

      {snap.kind === 'programme' && departure?.description && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.print.programme')}</h2>
          <p className="bookings-prose">{departure.description}</p>
        </section>
      )}

      {snap.travellers.length > 0 && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.field.travellers')}</h2>
          <table className="bookings-doc__table">
            <thead>
              <tr>
                <th scope="col">{t('bookings.print.no')}</th>
                <th scope="col">{t('bookings.print.name')}</th>
                <th scope="col">{t('bookings.field.pax_type')}</th>
                {withIdentity && <th scope="col">{t('bookings.person.birth_date')}</th>}
                {withIdentity && <th scope="col">{t('bookings.file.traveller.passport')}</th>}
                {departure && <th scope="col">{t('bookings.print.room')}</th>}
                {withPrices && departure && (
                  <th scope="col" className="bookings-doc__num">
                    {t('common.price')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {snap.travellers.map((traveller, index) => (
                <tr key={traveller.id}>
                  <td>{index + 1}</td>
                  <td>
                    {personName(traveller, lang)}
                    {traveller.is_lead ? ` (${t('bookings.field.lead')})` : ''}
                  </td>
                  <td>{t(enumKey('pax_type', traveller.pax_type))}</td>
                  {withIdentity && <td>{day(traveller.birth_date)}</td>}
                  {withIdentity && (
                    <td>
                      {traveller.passport?.number ? <span dir="ltr">{traveller.passport.number}</span> : '—'}
                      {traveller.passport?.expires_on ? ` · ${t('bookings.file.traveller.expires')} ${day(traveller.passport.expires_on)}` : ''}
                    </td>
                  )}
                  {departure && (
                    <td>
                      {[traveller.tier_name, traveller.occupancy > 0 ? t(enumKey('occupancy', traveller.occupancy)) : null, traveller.share_group ? t('bookings.field.share_option', { group: traveller.share_group }) : null].filter(Boolean).join(' · ') || '—'}
                    </td>
                  )}
                  {withPrices && departure && (
                    <td className="bookings-doc__num">
                      <Money minor={traveller.price_minor} currency={currency} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {snap.flights.length > 0 && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.print.flights')}</h2>
          <table className="bookings-doc__table">
            <thead>
              <tr>
                <th scope="col">{t('bookings.print.flight')}</th>
                <th scope="col">{t('bookings.print.route')}</th>
                <th scope="col">{t('bookings.print.departs')}</th>
                <th scope="col">{t('bookings.print.arrives')}</th>
                <th scope="col">{t('bookings.print.baggage')}</th>
              </tr>
            </thead>
            <tbody>
              {snap.flights.map((flight) => (
                <tr key={`${flight.direction}-${flight.seq}`}>
                  <td>
                    {t(`bookings.print.direction.${flight.direction}`)}
                    {flight.airline_name || flight.flight_no ? (
                      <>
                        {' · '}
                        {flight.airline_name} <span dir="ltr">{flight.flight_no}</span>
                      </>
                    ) : null}
                  </td>
                  <td>
                    <span dir="ltr">
                      {flight.from_airport} → {flight.to_airport}
                    </span>
                  </td>
                  <td>{day(flight.departs_at, 'datetime')}</td>
                  <td>{day(flight.arrives_at, 'datetime')}</td>
                  <td>{flight.baggage ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {snap.stays.length > 0 && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.print.stays')}</h2>
          <table className="bookings-doc__table">
            <thead>
              <tr>
                <th scope="col">{t('common.city')}</th>
                <th scope="col">{t('bookings.print.hotel')}</th>
                <th scope="col">{t('bookings.print.check_in')}</th>
                <th scope="col">{t('bookings.print.check_out')}</th>
                <th scope="col">{t('bookings.print.meals')}</th>
              </tr>
            </thead>
            <tbody>
              {snap.stays.map((stay) => (
                <tr key={`${stay.seq}-${stay.tier_code ?? ''}`}>
                  <td>{stay.city}</td>
                  <td>
                    {stay.hotel_name ?? '—'}
                    {stay.hotel_stars ? ` · ${t('bookings.print.stars', { count: stay.hotel_stars })}` : ''}
                    {stay.hotel_distance_label ? ` · ${stay.hotel_distance_label}` : ''}
                  </td>
                  <td>{day(stay.check_in)}</td>
                  <td>
                    {day(stay.check_out)} ({t('bookings.nights', { count: stay.nights })})
                  </td>
                  <td>{t(enumKey('meal_plan', stay.meal_plan as MealPlan))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {snap.lines.length > 0 && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.file.tab.lines')}</h2>
          <table className="bookings-doc__table">
            <thead>
              <tr>
                <th scope="col">{t('bookings.file.line.service')}</th>
                <th scope="col">{t('bookings.print.dates')}</th>
                <th scope="col" className="bookings-doc__num">
                  {t('common.quantity')}
                </th>
                {withPrices && (
                  <th scope="col" className="bookings-doc__num">
                    {t('bookings.print.unit_price')}
                  </th>
                )}
                {withPrices && (
                  <th scope="col" className="bookings-doc__num">
                    {t('common.total')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {snap.lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    {line.label}
                    {line.traveller_name ? <span className="bookings-doc__sub"> — {line.traveller_name}</span> : null}
                  </td>
                  <td>{line.starts_on ? (line.ends_on && line.ends_on !== line.starts_on ? t('bookings.date_range', { from: day(line.starts_on), to: day(line.ends_on) }) : day(line.starts_on)) : '—'}</td>
                  <td className="bookings-doc__num">{line.quantity}</td>
                  {withPrices && (
                    <td className="bookings-doc__num">
                      <Money minor={line.unit_price_minor} currency={currency} />
                    </td>
                  )}
                  {withPrices && (
                    <td className="bookings-doc__num">
                      <Money minor={line.total_minor} currency={currency} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {withPrices && (
        <section className="bookings-doc__section bookings-doc__money">
          <dl className="bookings-totals bookings-doc__totals">
            <div className="bookings-totals__row">
              <dt>{t('bookings.file.totals.sale')}</dt>
              <dd>
                <Money minor={snap.totals.sale_minor} currency={currency} />
              </dd>
            </div>
            {snap.totals.penalties_minor > 0 && (
              <div className="bookings-totals__row">
                <dt>{t('bookings.file.totals.penalties')}</dt>
                <dd>
                  <Money minor={snap.totals.penalties_minor} currency={currency} />
                </dd>
              </div>
            )}
            {snap.totals.discount_minor > 0 && (
              <div className="bookings-totals__row">
                <dt>{t('bookings.field.discount')}</dt>
                <dd>
                  <Money minor={-snap.totals.discount_minor} currency={currency} signed />
                </dd>
              </div>
            )}
            <div className="bookings-totals__row bookings-totals__row--strong">
              <dt>{t('bookings.print.total_due')}</dt>
              <dd>
                <Money minor={snap.totals.total_minor} currency={currency} strong />
              </dd>
            </div>
            {snap.totals.paid_minor > 0 && (
              <>
                <div className="bookings-totals__row">
                  <dt>{t('bookings.print.paid_on_issue')}</dt>
                  <dd>
                    <Money minor={snap.totals.paid_minor} currency={currency} />
                  </dd>
                </div>
                <div className="bookings-totals__row bookings-totals__row--strong">
                  <dt>{t('bookings.file.balance_due')}</dt>
                  <dd>
                    <Money minor={snap.totals.balance_minor} currency={currency} strong />
                  </dd>
                </div>
              </>
            )}
          </dl>
        </section>
      )}

      {withPrices && snap.payment_plan.length > 0 && (
        <section className="bookings-doc__section bv-avoid-break">
          <h2 className="bookings-doc__h">{snap.payment_plan_is_proposal ? t('bookings.print.plan_proposed') : t('bookings.file.payments.plan')}</h2>
          <table className="bookings-doc__table">
            <thead>
              <tr>
                <th scope="col">{t('bookings.new.plan_label')}</th>
                <th scope="col">{t('bookings.new.plan_due')}</th>
                <th scope="col" className="bookings-doc__num">
                  {t('common.amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {snap.payment_plan.map((instalment) => (
                <tr key={instalment.seq}>
                  <td>{instalment.label}</td>
                  <td>{day(instalment.due_on, 'long')}</td>
                  <td className="bookings-doc__num">
                    <Money minor={instalment.amount_minor} currency={currency} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {snap.payment_plan_is_proposal && <p className="bookings-doc__sub">{t('bookings.print.plan_proposed_note')}</p>}
        </section>
      )}

      {withPrices && snap.cancellation_policy.length > 0 && (
        <section className="bookings-doc__section bv-avoid-break">
          <h2 className="bookings-doc__h">{t('bookings.print.cancellation')}</h2>
          <ul className="bookings-doc__list">
            {snap.cancellation_policy.map((step) => (
              <li key={step.days_before}>{t('bookings.print.cancellation_step', { days: step.days_before, percent: step.percent })}</li>
            ))}
          </ul>
        </section>
      )}

      {departure?.inclusions && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.print.inclusions')}</h2>
          <p className="bookings-prose">{departure.inclusions}</p>
        </section>
      )}
      {departure?.exclusions && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.print.exclusions')}</h2>
          <p className="bookings-prose">{departure.exclusions}</p>
        </section>
      )}
      {departure?.meeting_point && snap.kind !== 'quote' && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('bookings.print.meeting_point')}</h2>
          <p className="bookings-prose">{departure.meeting_point}</p>
        </section>
      )}
      {booking.notes && (
        <section className="bookings-doc__section">
          <h2 className="bookings-doc__h">{t('common.notes')}</h2>
          <p className="bookings-prose">{booking.notes}</p>
        </section>
      )}

      {(snap.kind === 'quote' || snap.kind === 'contract') && (
        <>
          <p className="bookings-doc__sub bookings-doc__agree">{t(snap.kind === 'contract' ? 'bookings.print.agree_contract' : 'bookings.print.agree_quote')}</p>
          {document.signed_at && document.signed_by_name && <p className="bookings-doc__strong">{t('bookings.print.signed', { name: document.signed_by_name, date: day(document.signed_at, 'long') })}</p>}
          <PrintSignatures labels={[t('bookings.print.sign_customer'), t('bookings.print.sign_agency')]} />
        </>
      )}
    </PrintPage>
  );
}
