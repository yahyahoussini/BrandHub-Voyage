// One traveller's answer: every rating, the comment, whether they would recommend the agency and whether they
// agreed to publication.
import { AppLink, Button, DateText, DescriptionList, Drawer } from '@voyage/ui';
import { useI18n } from '../../../../core/i18n';
import { useTripTitle } from '../../../../core/tripTitle';
import type { Feedback } from '../../data/feedback';
import { RecommendPill, ReviewStatusPill } from '../../parts/pills';
import { Rating } from '../../parts/rating';

export function FeedbackDrawer({ feedback, onClose, onReview }: { feedback: Feedback | null; onClose: () => void; onReview: (reviewId: string) => void }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const name = feedback ? [feedback.first_name, feedback.last_name].filter(Boolean).join(' ') || t('quality.feedback.unnamed') : '';
  return (
    <Drawer open={feedback !== null} onClose={onClose} title={feedback ? t('quality.feedback.answer_of', { name }) : t('quality.feedback.tab_answers')} size="md">
      {feedback ? (
        <div className="bv-stack bv-stack--lg">
          <DescriptionList
            columns={2}
            items={[
              { label: t('quality.feedback.answered_on'), value: <DateText value={feedback.submitted_at} format="datetime" /> },
              {
                label: t('quality.booking'),
                value: feedback.booking_id ? (
                  <AppLink to={`/bookings/${feedback.booking_id}`} dir="ltr">
                    {feedback.booking_ref}
                  </AppLink>
                ) : null,
                hidden: !feedback.booking_id,
              },
              {
                label: t('quality.departure'),
                value: feedback.departure_id ? (
                  <AppLink to={`/departures/${feedback.departure_id}`}>
                    <span dir="ltr">{feedback.departure_code}</span>
                    {feedback.departure_title ? ` · ${tripTitle(feedback)}` : ''}
                  </AppLink>
                ) : null,
                hidden: !feedback.departure_id,
                wide: true,
              },
              { label: t('quality.feedback.overall'), value: <Rating value={feedback.rating_overall} /> },
              { label: t('quality.feedback.rating_hotel'), value: <Rating value={feedback.rating_hotel} /> },
              { label: t('quality.feedback.rating_transport'), value: <Rating value={feedback.rating_transport} /> },
              { label: t('quality.feedback.rating_guide'), value: <Rating value={feedback.rating_guide} /> },
              { label: t('quality.feedback.rating_organisation'), value: <Rating value={feedback.rating_organisation} /> },
              { label: t('quality.feedback.recommends'), value: <RecommendPill value={feedback.would_recommend} /> },
              { label: t('common.comment'), value: feedback.comment ? <p className="quality-text">{feedback.comment}</p> : t('quality.feedback.no_text'), wide: true },
              {
                label: t('quality.feedback.publication'),
                value: feedback.consent_publish ? t('quality.feedback.consent_as', { name: feedback.display_name ?? '—' }) : t('quality.feedback.no_consent'),
                wide: true,
              },
              {
                label: t('quality.feedback.review'),
                value: feedback.review_status ? (
                  <span className="bv-row">
                    <ReviewStatusPill status={feedback.review_status} />
                    {feedback.review_id ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        trailingIcon="chevron-end"
                        onClick={() => {
                          const reviewId = feedback.review_id;
                          onClose();
                          if (reviewId) onReview(reviewId);
                        }}
                      >
                        {t('quality.feedback.open_review')}
                      </Button>
                    ) : null}
                  </span>
                ) : null,
                hidden: !feedback.review_status,
                wide: true,
              },
            ]}
          />
        </div>
      ) : null}
    </Drawer>
  );
}
