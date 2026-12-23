// A departure's feedback at a glance: how many answered, the averages by subject, the spread of overall ratings,
// and the share who would recommend the agency.
import { AppLink, Card, KpiTile, QueryState, formatNumber, formatPercent } from '@voyage/ui';
import { useI18n } from '../../../../core/i18n';
import { useTripTitle } from '../../../../core/tripTitle';
import { useFeedbackSummary, type FeedbackSummary } from '../../data/feedback';
import { Rating } from '../../parts/rating';

const SUBJECTS = ['hotel', 'transport', 'guide', 'organisation'] as const;
const STEPS = ['5', '4', '3', '2', '1'] as const;

export function DepartureSummary({ departureId }: { departureId: string }) {
  const summary = useFeedbackSummary(departureId);
  return <QueryState query={summary}>{(loaded) => <SummaryView summary={loaded} />}</QueryState>;
}

function SummaryView({ summary }: { summary: FeedbackSummary }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const most = Math.max(1, ...STEPS.map((step) => summary.rating_distribution[step] ?? 0));
  return (
    <Card
      title={
        <AppLink to={`/departures/${summary.departure_id}`}>
          <span dir="ltr">{summary.departure_code}</span>
          {summary.departure_title ? ` · ${tripTitle(summary)}` : ''}
        </AppLink>
      }
    >
      <div className="bv-stack">
        <div className="quality-tiles">
          <KpiTile label={t('quality.feedback.overall')} value={<Rating value={summary.averages.overall} />} hint={t('quality.feedback.count', { count: summary.count })} icon="star" />
          <KpiTile
            label={t('quality.feedback.recommend_rate')}
            value={formatPercent(summary.recommend_rate_bp, lang)}
            hint={t('quality.feedback.recommend_of', { yes: formatNumber(summary.recommend_yes, lang), answers: formatNumber(summary.recommend_answers, lang) })}
            icon="thumbs-up"
            tone={summary.recommend_rate_bp !== null && summary.recommend_rate_bp < 7000 ? 'warn' : 'ok'}
          />
          <KpiTile
            label={t('quality.feedback.response_rate')}
            value={formatPercent(summary.response_rate_bp, lang)}
            hint={t('quality.feedback.responses_of', { responses: formatNumber(summary.responses, lang), invitations: formatNumber(summary.invitations, lang) })}
            icon="feedback"
          />
        </div>
        <div className="quality-summary">
          <section className="bv-stack bv-stack--sm" aria-labelledby="quality-summary-subjects">
            <h3 id="quality-summary-subjects" className="quality-h3">
              {t('quality.feedback.by_subject')}
            </h3>
            <dl className="quality-subjects">
              {SUBJECTS.map((subject) => (
                <div key={subject} className="quality-subjects__row">
                  <dt>{t(`quality.feedback.rating_${subject}`)}</dt>
                  <dd>
                    <Rating value={summary.averages[subject]} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="bv-stack bv-stack--sm" aria-labelledby="quality-summary-spread">
            <h3 id="quality-summary-spread" className="quality-h3">
              {t('quality.feedback.spread')}
            </h3>
            <ul className="quality-bars">
              {STEPS.map((step) => {
                const count = summary.rating_distribution[step] ?? 0;
                return (
                  <li key={step} className="quality-bars__row">
                    <span>{`${step} ★`}</span>
                    <span className="quality-bars__track" aria-hidden="true">
                      <span className="quality-bars__fill" style={{ inlineSize: `${(count / most) * 100}%` }} />
                    </span>
                    <span className="quality-rating__value">{t('quality.feedback.answers_short', { count })}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </Card>
  );
}
