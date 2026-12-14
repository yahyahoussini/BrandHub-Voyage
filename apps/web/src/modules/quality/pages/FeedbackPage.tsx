// /quality/feedback — what travellers said after their trip: every answer with its ratings and comment, a departure's
// summary (averages, spread, recommendation and response rates), and the reviews travellers agreed to publish, which
// the agency reads, publishes or hides, and answers; and the invitations: the review links handed to travellers.
// Tab, departure and the review opened are kept in the address
// (?tab=&departure_id=&review_id=), so a to-do line or an answer can lead straight to one review.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Card, DateInput, DateText, EmptyState, Field, PageHeader, Pagination, QueryState, SearchInput, Segmented, Select, Table, Tabs, TabPanel, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { REVIEW_STATUSES, useFeedback, useReviews, type Feedback, type FeedbackFilters, type Review, type ReviewFilters, type ReviewStatus } from '../data/feedback';
import { RecommendPill, ReviewStatusPill } from '../parts/pills';
import { DepartureFilter } from '../parts/pickers';
import { Rating } from '../parts/rating';
import { FeedbackDrawer } from './feedback/FeedbackDrawer';
import { InvitationsPanel } from './feedback/InvitationsPanel';
import { DepartureSummary } from './feedback/DepartureSummary';
import { ReviewDrawer } from './feedback/ReviewDrawer';
import '../quality.css';

type Tab = 'answers' | 'reviews' | 'invitations';
const TABS: readonly Tab[] = ['answers', 'reviews', 'invitations'];
const PAGE_SIZE = 25;
type ReviewState = ReviewStatus | 'all';
const REVIEW_STATES: readonly ReviewState[] = [...REVIEW_STATUSES, 'all'];

export function FeedbackPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const reviewId = params.get('review_id');
  // A link to one review needs no tab: the review is on the reviews tab.
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : reviewId ? 'reviews' : 'answers';
  const departureId = params.get('departure_id') ?? '';
  usePageTitle(t('quality.feedback.title'));

  const go = (next: { tab?: Tab; departure_id?: string; review_id?: string | null }) => {
    const merged = new URLSearchParams(params);
    if (next.tab !== undefined) {
      merged.set('tab', next.tab);
      // The review opened belongs to the reviews tab: leaving it closes it.
      if (next.tab !== 'reviews') merged.delete('review_id');
    }
    if (next.review_id !== undefined) {
      if (next.review_id === null) merged.delete('review_id');
      else merged.set('review_id', next.review_id);
    }
    if (next.departure_id !== undefined) {
      if (next.departure_id === '') merged.delete('departure_id');
      else merged.set('departure_id', next.departure_id);
    }
    setParams(merged, { replace: true });
  };

  return (
    <>
      <PageHeader title={t('quality.feedback.title')} subtitle={t('quality.feedback.subtitle')}>
        <Tabs<Tab>
          aria-label={t('quality.feedback.sections')}
          idBase="quality-feedback"
          value={tab}
          onChange={(next) => go({ tab: next })}
          tabs={TABS.map((id) => ({ id, label: t(`quality.feedback.tab_${id}`) }))}
        />
      </PageHeader>
      <TabPanel idBase="quality-feedback" id="answers" value={tab}>
        <AnswersPanel departureId={departureId} onDeparture={(id) => go({ departure_id: id })} onReview={(id) => go({ tab: 'reviews', review_id: id })} />
      </TabPanel>
      <TabPanel idBase="quality-feedback" id="reviews" value={tab}>
        <ReviewsPanel openId={reviewId} onOpen={(id) => go({ review_id: id })} />
      </TabPanel>
      <TabPanel idBase="quality-feedback" id="invitations" value={tab}>
        {tab === 'invitations' ? <InvitationsPanel /> : null}
      </TabPanel>
    </>
  );
}

function travellerName(feedback: Feedback): string {
  return [feedback.first_name, feedback.last_name].filter(Boolean).join(' ');
}

function AnswersPanel({ departureId, onDeparture, onReview }: { departureId: string; onDeparture: (id: string) => void; onReview: (id: string) => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [filters, setFilters] = useState<Omit<FeedbackFilters, 'departure_id'>>({ q: '', rating_max: '', would_recommend: '', from: '', to: '', limit: PAGE_SIZE, offset: 0 });
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const answers = useFeedback({ ...filters, departure_id: departureId }, !badPeriod);
  const [open, setOpen] = useState<Feedback | null>(null);
  const change = (patch: Partial<FeedbackFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  const filtered = filters.q !== '' || filters.rating_max !== '' || filters.would_recommend !== '' || filters.from !== '' || filters.to !== '' || departureId !== '';

  const columns: Column<Feedback>[] = [
    { key: 'submitted_at', header: t('quality.feedback.answered_on'), render: (feedback) => <DateText value={feedback.submitted_at} /> },
    {
      key: 'traveller',
      header: t('quality.traveller'),
      primary: true,
      render: (feedback) => (
        <>
          {travellerName(feedback) || t('quality.feedback.unnamed')}
          <span className="quality-sub">{[feedback.booking_ref, feedback.departure_code].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    { key: 'rating_overall', header: t('quality.feedback.overall'), render: (feedback) => <Rating value={feedback.rating_overall} /> },
    { key: 'would_recommend', header: t('quality.feedback.recommends'), hideOnNarrow: true, render: (feedback) => <RecommendPill value={feedback.would_recommend} /> },
    { key: 'comment', header: t('common.comment'), hideOnNarrow: true, render: (feedback) => (feedback.comment ? <span className="quality-clip">{feedback.comment}</span> : <span className="bv-muted">—</span>) },
    { key: 'review', header: t('quality.feedback.review'), hideOnNarrow: true, render: (feedback) => (feedback.review_status ? <ReviewStatusPill status={feedback.review_status} /> : <span className="bv-muted">—</span>) },
  ];

  return (
    <div className="bv-stack">
      <Card>
        <div className="quality-filters">
          <div className="quality-filters__wide">
            <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('quality.feedback.search')} aria-label={t('quality.feedback.search')} />
          </div>
          {can('departures.read') ? (
            <Field label={t('quality.departure')}>
              <DepartureFilter departureId={departureId} onChange={(id) => { onDeparture(id); change({}); }} />
            </Field>
          ) : null}
          <Field label={t('quality.feedback.overall')}>
            <Select<FeedbackFilters['rating_max']>
              value={filters.rating_max}
              placeholder={t('quality.feedback.any_rating')}
              onChange={(rating_max) => change({ rating_max })}
              options={(['2', '3', '4'] as const).map((value) => ({ value, label: t('quality.feedback.at_most', { value }) }))}
            />
          </Field>
          <Field label={t('quality.feedback.recommends')}>
            <Select<FeedbackFilters['would_recommend']>
              value={filters.would_recommend}
              placeholder={t('quality.feedback.any_answer')}
              onChange={(would_recommend) => change({ would_recommend })}
              options={[
                { value: 'true', label: t('common.yes') },
                { value: 'false', label: t('common.no') },
              ]}
            />
          </Field>
          <Field label={t('quality.period_from')}>
            <DateInput value={filters.from} onChange={(from) => change({ from })} />
          </Field>
          <Field label={t('quality.period_to')} error={badPeriod ? t('quality.period_invalid') : undefined}>
            <DateInput value={filters.to} min={filters.from || undefined} onChange={(to) => change({ to })} />
          </Field>
        </div>
      </Card>
      {departureId !== '' ? <DepartureSummary departureId={departureId} /> : null}
      {badPeriod ? null : (
        <QueryState
          query={answers}
          isEmpty={(list) => list.total === 0 && !filtered}
          empty={<EmptyState icon="feedback" title={t('quality.feedback.empty_title')} description={t('quality.feedback.empty_text')} />}
        >
          {(list) => (
            <Card
              padding="none"
              footer={
                <div className="bv-row bv-row--between">
                  <p className="quality-note">{t('quality.feedback.count', { count: list.total })}</p>
                  <Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />
                </div>
              }
            >
              <Table
                caption={t('quality.feedback.tab_answers')}
                columns={columns}
                rows={list.items}
                rowKey={(feedback) => feedback.id}
                loading={answers.isFetching}
                empty={t('quality.no_match')}
                onRowClick={setOpen}
              />
            </Card>
          )}
        </QueryState>
      )}
      <FeedbackDrawer feedback={open} onClose={() => setOpen(null)} onReview={onReview} />
    </div>
  );
}

function ReviewsPanel({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<ReviewFilters>({ q: '', status: 'pending', limit: PAGE_SIZE, offset: 0 });
  const reviews = useReviews(filters);
  // The line that was pressed, shown in the drawer while the review is read again by its id.
  const [known, setKnown] = useState<Review | null>(null);
  const change = (patch: Partial<ReviewFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));

  const columns: Column<Review>[] = [
    { key: 'submitted_at', header: t('quality.feedback.answered_on'), render: (review) => <DateText value={review.submitted_at} /> },
    {
      key: 'display_name',
      header: t('quality.feedback.shown_as'),
      primary: true,
      render: (review) => (
        <>
          {review.display_name}
          <span className="quality-sub">{[review.trip_label, review.booking_ref].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    { key: 'rating', header: t('quality.rating'), render: (review) => <Rating value={review.rating} /> },
    { key: 'body', header: t('quality.feedback.text'), hideOnNarrow: true, render: (review) => (review.body ? <span className="quality-clip">{review.body}</span> : <span className="bv-muted">{t('quality.feedback.no_text')}</span>) },
    { key: 'status', header: t('common.status'), render: (review) => <ReviewStatusPill status={review.status} /> },
  ];

  return (
    <div className="bv-stack">
      <PublicPageCard />
      <Card>
        <div className="quality-filters">
          <div className="quality-filters__wide">
            <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('quality.feedback.search_reviews')} aria-label={t('quality.feedback.search_reviews')} />
          </div>
          <div className="quality-filters__wide">
            <Field label={t('common.status')} group>
              <Segmented<ReviewState>
                size="sm"
                value={filters.status === '' ? 'all' : filters.status}
                onChange={(next) => change({ status: next === 'all' ? '' : next })}
                options={REVIEW_STATES.map((value) => ({ value, label: t(`quality.review_status.${value}`) }))}
              />
            </Field>
          </div>
        </div>
      </Card>
      <QueryState
        query={reviews}
        isEmpty={(list) => list.total === 0 && filters.q === '' && filters.status === ''}
        empty={<EmptyState icon="star" title={t('quality.feedback.reviews_empty_title')} description={t('quality.feedback.reviews_empty_text')} />}
      >
        {(list) => (
          <Card
            padding="none"
            footer={
              <div className="bv-row bv-row--between">
                <p className="quality-note">{t('quality.feedback.reviews_count', { count: list.total })}</p>
                <Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />
              </div>
            }
          >
            <Table
              caption={t('quality.feedback.tab_reviews')}
              columns={columns}
              rows={list.items}
              rowKey={(review) => review.id}
              loading={reviews.isFetching}
              empty={filters.status === 'pending' && filters.q === '' ? t('quality.feedback.none_pending') : t('quality.no_match')}
              onRowClick={(review) => {
                setKnown(review);
                onOpen(review.id);
              }}
            />
          </Card>
        )}
      </QueryState>
      <ReviewDrawer id={openId} known={known} onClose={() => onOpen(null)} />
    </div>
  );
}

/** Where the published reviews show to anyone: the address to hand to customers. */
function PublicPageCard() {
  const { t } = useI18n();
  const { agency } = useAuth();
  const toast = useToast();
  const path = `/agences/${agency.slug}/avis`;
  const address = `${typeof window !== 'undefined' ? window.location.origin : ''}${path}`;
  const copy = () => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard) {
      toast.warning(t('quality.invitations.copy_failed'));
      return;
    }
    clipboard.writeText(address).then(
      () => toast.success(t('common.copied')),
      () => toast.warning(t('quality.invitations.copy_failed')),
    );
  };
  return (
    <Card soft title={t('quality.feedback.public_page')} subtitle={t('quality.feedback.public_page_text')}>
      <div className="bv-row bv-row--between">
        <span className="quality-invite__link" dir="ltr">
          {address}
        </span>
        <div className="bv-row">
          <Button size="sm" icon="copy" onClick={copy}>
            {t('quality.feedback.public_page_copy')}
          </Button>
          <a className="quality-public-link" href={path} target="_blank" rel="noreferrer noopener">
            {t('quality.feedback.public_page_open')}
          </a>
        </div>
      </div>
    </Card>
  );
}
