// /agences/<slug>/avis: the reviews an agency published, for anyone who has the address. Only what each traveller
// agreed to show: a display name, the overall rating, the comment, the trip and the month, and the agency's reply.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, Button, Card, EmptyState, Pagination, Spinner, formatDate, formatNumber } from '@voyage/ui';
import { BareLayout } from '../../../../core/BareLayout';
import { useI18n } from '../../../../core/i18n';
import { usePageTitle } from '../../../../core/title';
import { PUBLIC_REVIEWS_PAGE, usePublicReviews, type PublicReview } from '../../data/public';
import { useSay } from '../../lib';
import { Rating } from '../../parts/rating';
import '../../quality.css';

export function AgencyReviewsPage() {
  const { t, lang } = useI18n();
  const { slug = '' } = useParams();
  const [offset, setOffset] = useState(0);
  const reviews = usePublicReviews(slug, offset);
  const say = useSay();
  const agency = reviews.data?.agency.trade_name;
  usePageTitle(agency ? t('quality.public.reviews_of', { agency }) : t('quality.public.reviews_title'));

  let content;
  if (reviews.isPending) {
    content = (
      <Card>
        <div className="quality-public__wait" role="status">
          <Spinner /> {t('common.loading')}
        </div>
      </Card>
    );
  } else if (reviews.isError) {
    const unknown = reviews.error instanceof ApiError && reviews.error.status === 404;
    content = (
      <Card>
        {unknown ? (
          <EmptyState compact icon="search" title={t('quality.public.reviews_unknown_title')} description={t('quality.public.reviews_unknown_text')} />
        ) : (
          <EmptyState
            compact
            icon="offline"
            title={t('quality.public.failed_title')}
            description={say(reviews.error)}
            action={
              <Button variant="primary" icon="refresh" loading={reviews.isRefetching} onClick={() => void reviews.refetch()}>
                {t('common.retry')}
              </Button>
            }
          />
        )}
      </Card>
    );
  } else {
    const { data } = reviews;
    const name = data.agency.trade_name;
    content = (
      <div className="quality-public-reviews">
        <header className="quality-public__head">
          <h1 className="bare__title">{t('quality.public.reviews_of', { agency: name })}</h1>
          {data.count > 0 && data.average !== null ? (
            <p className="quality-public-reviews__summary">
              <Rating value={data.average} />
              <span>{t('quality.public.reviews_summary', { count: data.count, average: formatNumber(data.average, lang, { maximumFractionDigits: 2 }) })}</span>
            </p>
          ) : null}
          <p className="quality-note">{t('quality.public.reviews_note')}</p>
        </header>
        {data.items.length === 0 ? (
          <Card>
            <EmptyState compact icon="star" title={t('quality.public.reviews_empty_title')} description={t('quality.public.reviews_empty_text', { agency: name })} />
          </Card>
        ) : (
          <>
            <ul className="quality-public-reviews__list" aria-label={t('quality.public.reviews_list')}>
              {data.items.map((review) => (
                <li key={review.id}>
                  <ReviewCard review={review} agency={name} />
                </li>
              ))}
            </ul>
            {data.total > PUBLIC_REVIEWS_PAGE ? (
              <Pagination
                total={data.total}
                limit={PUBLIC_REVIEWS_PAGE}
                offset={offset}
                onChange={(next) => {
                  setOffset(next);
                  window.scrollTo({ top: 0 });
                }}
              />
            ) : null}
          </>
        )}
      </div>
    );
  }
  return <BareLayout wide>{content}</BareLayout>;
}

function ReviewCard({ review, agency }: { review: PublicReview; agency: string }) {
  const { t, lang } = useI18n();
  const month = formatDate(`${review.month}-01`, lang, 'month');
  return (
    <Card>
      <article className="quality-public-review">
        <header className="quality-public-review__head">
          <strong>{review.display_name}</strong>
          <Rating value={review.rating} />
        </header>
        <p className="quality-note">{review.trip_label ? `${review.trip_label} · ${month}` : month}</p>
        {review.body.trim() === '' ? <p className="quality-note">{t('quality.public.no_comment')}</p> : <p className="quality-text">{review.body}</p>}
        {review.agency_reply ? (
          <div className="quality-public-review__reply">
            <strong>{t('quality.public.reply', { agency })}</strong>
            <p className="quality-text">{review.agency_reply}</p>
          </div>
        ) : null}
      </article>
    </Card>
  );
}
