// /contact/:key: the page a badge's QR code opens, for anyone who holds the badge (the traveller, a hotel desk, a
// passer-by who found a lost pilgrim). It shows only what the agency published for the trip: the agency, the
// emergency number, the guides and the hotels. No traveller's name or data is ever on it, and once the trip is over
// (30 days after the return) or cancelled, only the agency's contacts remain. Server: GET /public/departures/:key/contact.
import { useParams } from 'react-router-dom';
import { ApiError, Button, Card, EmptyState, Spinner, formatDate } from '@voyage/ui';
import { BareLayout } from '../../core/BareLayout';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { usePublicContact, type PublicContact } from './data';
import { telOf, useSay } from './lib';
import './pack.css';

function Phone({ phone }: { phone: string }) {
  const { t } = useI18n();
  return (
    <a className="pack-public__phone" href={telOf(phone)} aria-label={t('pack.public.call', { phone })} dir="ltr">
      {phone}
    </a>
  );
}

export function ContactPage() {
  const { t } = useI18n();
  const { key = '' } = useParams();
  const contact = usePublicContact(key);
  const say = useSay();
  usePageTitle(contact.data ? `${t('pack.public.title')} · ${contact.data.agency.trade_name}` : t('pack.public.title'));

  let content;
  if (contact.isPending) {
    content = (
      <Card>
        <div className="pack-public__wait" role="status">
          <Spinner /> {t('common.loading')}
        </div>
      </Card>
    );
  } else if (contact.isError) {
    const unknown = contact.error instanceof ApiError && (contact.error.status === 404 || contact.error.status === 400);
    content = (
      <Card>
        {unknown ? (
          <EmptyState compact icon="search" title={t('pack.public.unknown_title')} description={t('pack.public.unknown_text')} />
        ) : (
          <EmptyState
            compact
            icon="offline"
            title={t('pack.public.failed_title')}
            description={say(contact.error)}
            action={
              <Button variant="primary" icon="refresh" loading={contact.isRefetching} onClick={() => void contact.refetch()}>
                {t('common.retry')}
              </Button>
            }
          />
        )}
      </Card>
    );
  } else {
    content = <ContactContent data={contact.data} />;
  }
  return <BareLayout>{content}</BareLayout>;
}

function ContactContent({ data }: { data: PublicContact }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const { agency, departure } = data;
  const title = departure ? tripTitle(departure) : null;

  return (
    <div className="bv-stack pack-public">
      <header>
        <h1 className="bare__title">{agency.trade_name}</h1>
        {departure && title ? (
          <p className="pack-public__trip">
            {title} · {formatDate(departure.departs_on, lang, 'short')} → {formatDate(departure.returns_on, lang, 'short')}
          </p>
        ) : (
          <p className="bv-muted">{t('pack.public.over')}</p>
        )}
      </header>

      {data.emergency_phone ? (
        <Card soft title={t('pack.public.emergency')}>
          <Phone phone={data.emergency_phone} />
        </Card>
      ) : null}

      {departure && departure.guides.some((guide) => guide.phone || guide.name) ? (
        <Card title={t('pack.public.guides')}>
          <ul className="pack-public__list">
            {departure.guides.map((guide, index) => (
              <li key={index}>
                <span>
                  {guide.name ?? ''} <span className="bv-muted">· {t(`pack.role.${guide.role}`)}</span>
                </span>
                {guide.phone ? <Phone phone={guide.phone} /> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {departure && departure.hotels.length > 0 ? (
        <Card title={t('pack.public.hotels')}>
          <ul className="pack-public__list">
            {departure.hotels.map((hotel, index) => (
              <li key={index}>
                <span className="pack-two-lines">
                  <span>
                    <strong>{hotel.name}</strong> <span className="bv-muted">· {hotel.city}</span>
                  </span>
                  {hotel.address ? <span className="bv-muted">{hotel.address}</span> : null}
                </span>
                {hotel.map_url && /^https:\/\//.test(hotel.map_url) ? (
                  <a href={hotel.map_url} target="_blank" rel="noopener noreferrer">
                    {t('pack.public.map')}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card title={t('pack.public.agency')}>
        <ul className="pack-public__list">
          {agency.phone ? (
            <li>
              <span>{t('common.phone')}</span>
              <Phone phone={agency.phone} />
            </li>
          ) : null}
          {agency.email ? (
            <li>
              <span>{t('common.email')}</span>
              <a href={`mailto:${agency.email}`} dir="ltr">
                {agency.email}
              </a>
            </li>
          ) : null}
          {agency.website && /^https?:\/\//.test(agency.website) ? (
            <li>
              <span>{t('pack.public.website')}</span>
              <a href={agency.website} target="_blank" rel="noopener noreferrer" dir="ltr">
                {agency.website.replace(/^https?:\/\//, '')}
              </a>
            </li>
          ) : null}
          {agency.city ? (
            <li>
              <span>{t('pack.days.city')}</span>
              <span>{agency.city}</span>
            </li>
          ) : null}
        </ul>
      </Card>

      {data.useful_phones.length > 0 ? (
        <Card title={t('pack.public.phones')}>
          <ul className="pack-public__list">
            {data.useful_phones.map((entry, index) => (
              <li key={index}>
                <span>{lang === 'ar' && entry.label_ar ? entry.label_ar : entry.label}</span>
                <Phone phone={entry.phone} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <p className="bv-muted pack-public__note">{t('pack.public.note')}</p>
    </div>
  );
}
