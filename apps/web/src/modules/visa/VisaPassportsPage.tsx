// /visa/:departureId/passports — the passports of one departure: every traveller, whether the agency ever took their
// passport or not, where each passport is, and the hand-overs of the group (received, put away, sent to the partner,
// handed to the guide, given back), each with its slip.
import { useParams } from 'react-router-dom';
import { Alert, Button, DateText, EmptyState, PageHeader, QueryState, isApiError, useI18n } from '@voyage/ui';
import { usePageTitle } from '../../core/title';
import { useTripTitle } from '../../core/tripTitle';
import { useDepartureVisas } from './data';
import { PassportsBoard } from './PassportsBoard';

export function VisaPassportsPage() {
  const { departureId } = useParams();
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  // The departure's own facts come with its visa board: one request the visa page has usually made already.
  const board = useDepartureVisas(departureId);
  usePageTitle(board.data ? `${t('visa.passports.title')} · ${tripTitle(board.data.departure)}` : t('visa.passports.title'));

  return (
    <QueryState
      query={board}
      renderError={(error, retry) => (
        <>
          <PageHeader title={t('visa.passports.title')} back={{ to: '/visa', label: t('visa.back') }} />
          {isApiError(error) && error.status === 404 ? (
            <EmptyState icon="search" title={t('visa.departure.not_found')} description={t('visa.departure.not_found_hint')} action={<Button to="/visa">{t('visa.back')}</Button>} />
          ) : (
            <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
              {t('visa.departure.load_failed')}
            </Alert>
          )}
        </>
      )}
    >
      {({ departure }) => (
        <>
          <PageHeader
            title={t('visa.passports.title_of', { title: tripTitle(departure) })}
            subtitle={
              <>
                <span dir="ltr">{departure.code}</span> · <DateText value={departure.departs_on} /> → <DateText value={departure.returns_on} />
              </>
            }
            back={{ to: `/visa/${departure.id}`, label: t('visa.passports.back_to_visas') }}
          />
          <PassportsBoard departureId={departure.id} />
        </>
      )}
    </QueryState>
  );
}
