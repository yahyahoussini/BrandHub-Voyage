// /avis/<token>: the form a traveller opens from the link the agency sent after the trip. No sign-in: the link is the
// key, it works once and until its last day. Written for a phone held in one hand.
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, ApiError, Button, Card, Checkbox, EmptyState, Field, Input, Segmented, Spinner, Textarea, formatDate } from '@voyage/ui';
import { BareLayout } from '../../../../core/BareLayout';
import { useI18n } from '../../../../core/i18n';
import { usePageTitle } from '../../../../core/title';
import { useFeedbackForm, useSendFeedback, type FeedbackForm, type FeedbackSent, type FormState } from '../../data/public';
import { fieldProblems, textOrNull, useSay } from '../../lib';
import { RatingInput } from '../../parts/rating';
import '../../quality.css';

const COMMENT_MAX = 2000;
const NAME_MAX = 80;
const SUBJECTS = ['hotel', 'transport', 'guide', 'organisation'] as const;
type Subject = (typeof SUBJECTS)[number];
const FIELDS = ['rating_overall', 'rating_hotel', 'rating_transport', 'rating_guide', 'rating_organisation', 'comment', 'would_recommend', 'consent_publish', 'display_name'] as const;

export function FeedbackFormPage() {
  const { t } = useI18n();
  const { token = '' } = useParams();
  const form = useFeedbackForm(token);
  const say = useSay();
  // What the page became after the traveller sent the form, or after the server said the link no longer works.
  const [after, setAfter] = useState<{ state: FormState; sent: FeedbackSent | null } | null>(null);
  usePageTitle(t('quality.public.form_title'));

  let content;
  if (form.isPending) {
    content = (
      <Card>
        <div className="quality-public__wait" role="status">
          <Spinner /> {t('common.loading')}
        </div>
      </Card>
    );
  } else if (form.isError) {
    const unknown = form.error instanceof ApiError && form.error.status === 404;
    content = (
      <Card>
        {unknown ? (
          <EmptyState compact icon="search" title={t('quality.public.unknown_title')} description={t('quality.public.unknown_text')} />
        ) : (
          <EmptyState
            compact
            icon="offline"
            title={t('quality.public.failed_title')}
            description={say(form.error)}
            action={
              <Button variant="primary" icon="refresh" loading={form.isRefetching} onClick={() => void form.refetch()}>
                {t('common.retry')}
              </Button>
            }
          />
        )}
      </Card>
    );
  } else {
    const agency = form.data.agency.trade_name;
    const state = after?.state ?? form.data.state;
    if (after?.sent) {
      content = (
        <Card>
          <EmptyState
            compact
            icon="success"
            title={t('quality.public.thanks_title')}
            description={t(after.sent.review_status === 'pending' ? 'quality.public.thanks_pending' : 'quality.public.thanks_text', { agency })}
          />
        </Card>
      );
    } else if (state === 'used') {
      content = (
        <Card>
          <EmptyState compact icon="success" title={t('quality.public.used_title')} description={t('quality.public.used_text', { agency })} />
        </Card>
      );
    } else if (state === 'expired') {
      content = (
        <Card>
          <EmptyState compact icon="clock" title={t('quality.public.expired_title')} description={t('quality.public.expired_text', { agency })} />
        </Card>
      );
    } else {
      content = <OpenForm token={token} form={form.data} onSent={(sent) => setAfter({ state: 'used', sent })} onClosed={(closed) => setAfter({ state: closed, sent: null })} />;
    }
  }
  return <BareLayout>{content}</BareLayout>;
}

function OpenForm({ token, form, onSent, onClosed }: { token: string; form: FeedbackForm; onSent: (sent: FeedbackSent) => void; onClosed: (state: 'used' | 'expired') => void }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const send = useSendFeedback(token);
  const agency = form.agency.trade_name;

  const [overall, setOverall] = useState<number | null>(null);
  const [ratings, setRatings] = useState<Record<Subject, number | null>>({ hotel: null, transport: null, guide: null, organisation: null });
  const [recommend, setRecommend] = useState<'yes' | 'no' | null>(null);
  const [comment, setComment] = useState('');
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState(form.first_name ?? '');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (overall === null) found.rating_overall = t('common.required');
    if (consent && name.trim() === '') found.display_name = t('quality.public.display_name_required');
    setProblems(found);
    if (Object.keys(found).length > 0 || overall === null) {
      setFailure(t('quality.public.check_form'));
      return;
    }
    setFailure(null);
    send.mutate(
      {
        rating_overall: overall,
        rating_hotel: ratings.hotel,
        rating_transport: ratings.transport,
        rating_guide: ratings.guide,
        rating_organisation: ratings.organisation,
        comment: textOrNull(comment),
        would_recommend: recommend === null ? null : recommend === 'yes',
        consent_publish: consent,
        // A name is only kept with the consent it goes with.
        display_name: consent ? textOrNull(name) : null,
      },
      {
        onSuccess: onSent,
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'already_used') return onClosed('used');
          if (error instanceof ApiError && error.code === 'invitation_expired') return onClosed('expired');
          if (error instanceof ApiError && error.code === 'display_name_required') {
            setProblems({ display_name: t('quality.public.display_name_required') });
            setFailure(t('quality.public.check_form'));
            return;
          }
          if (error instanceof ApiError && error.status === 400) {
            const { fields, unshown } = fieldProblems(error, FIELDS);
            setProblems(fields);
            setFailure(unshown ? say(error) : t('quality.public.check_form'));
            return;
          }
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Card>
      <form className="quality-public" onSubmit={submit} noValidate>
        <header className="quality-public__head">
          <h1 className="bare__title">{t('quality.public.form_title')}</h1>
          <p className="quality-public__lead">
            {form.first_name ? t('quality.public.hello', { name: form.first_name }) : t('quality.public.hello_plain')}{' '}
            {form.trip_label ? t('quality.public.intro_trip', { agency, trip: form.trip_label }) : t('quality.public.intro', { agency })}
          </p>
          <p className="quality-note">{t('quality.public.valid_until', { date: formatDate(form.expires_at, lang, 'long') })}</p>
        </header>

        <Field group required label={t('quality.public.overall')} hint={t('quality.public.overall_hint')} error={problems.rating_overall}>
          <RatingInput value={overall} onChange={setOverall} />
        </Field>

        <fieldset className="quality-public__more">
          <legend>{t('quality.public.details')}</legend>
          {SUBJECTS.map((subject) => {
            const label = t(`quality.public.${subject}`);
            return (
              <Field key={subject} group label={label} error={problems[`rating_${subject}`]}>
                <div className="quality-public__rate">
                  <RatingInput value={ratings[subject]} onChange={(value) => setRatings((now) => ({ ...now, [subject]: value }))} />
                  {ratings[subject] !== null ? (
                    <Button variant="ghost" size="sm" aria-label={t('quality.public.clear_of', { subject: label })} onClick={() => setRatings((now) => ({ ...now, [subject]: null }))}>
                      {t('quality.public.clear')}
                    </Button>
                  ) : null}
                </div>
              </Field>
            );
          })}
        </fieldset>

        <Field group label={t('quality.public.recommend')} error={problems.would_recommend}>
          <Segmented<'yes' | 'no'>
            value={recommend}
            onChange={setRecommend}
            options={[
              { value: 'yes', label: t('common.yes') },
              { value: 'no', label: t('common.no') },
            ]}
          />
        </Field>

        <Field label={t('quality.public.comment')} hint={t('quality.public.comment_hint', { left: COMMENT_MAX - comment.length })} error={problems.comment}>
          <Textarea rows={5} maxLength={COMMENT_MAX} value={comment} onValueChange={setComment} />
        </Field>

        <div className="quality-public__consent">
          <Checkbox checked={consent} onChange={setConsent} label={t('quality.public.consent')} description={t('quality.public.consent_hint')} />
          {consent ? (
            <Field required label={t('quality.public.display_name')} hint={t('quality.public.display_name_hint')} error={problems.display_name}>
              <Input maxLength={NAME_MAX} value={name} onValueChange={setName} autoComplete="off" />
            </Field>
          ) : null}
        </div>

        {failure ? <Alert tone="danger">{failure}</Alert> : null}

        <Button type="submit" variant="primary" size="lg" block loading={send.isPending}>
          {t('quality.public.send')}
        </Button>
      </form>
    </Card>
  );
}
