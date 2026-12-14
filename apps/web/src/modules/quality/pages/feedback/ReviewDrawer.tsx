// A review a traveller agreed to publish: read it, publish it on the agency's public page or hide it, and answer it.
// The drawer reads the review by its id, so it opens the same way from the list and from a link.
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, ConfirmDialog, DateText, DescriptionList, Drawer, Field, QueryState, Textarea, useToast } from '@voyage/ui';
import { useAuth } from '../../../../core/auth';
import { useI18n } from '../../../../core/i18n';
import { QUALITY } from '../../data/common';
import { useModerateReview, useReplyToReview, useReview, type Review } from '../../data/feedback';
import { textOrNull, useSay } from '../../lib';
import { ReviewStatusPill } from '../../parts/pills';
import { Rating } from '../../parts/rating';

export function ReviewDrawer({ id, known, onClose }: { id: string | null; known?: Review | null; onClose: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const found = useReview(id, known);
  // What a move answered is shown at once; the list and the review are read again behind it.
  const onChanged = (changed: Review) => queryClient.setQueryData([QUALITY, 'review', changed.id], changed);
  return (
    <Drawer open={id !== null} onClose={onClose} title={found.data ? t('quality.feedback.review_of', { name: found.data.display_name }) : t('quality.feedback.review')} size="md">
      {id !== null ? (
        <QueryState query={found}>
          {(review) => (
            <div className="bv-stack bv-stack--lg">
              <DescriptionList
                columns={2}
                items={[
                  { label: t('common.status'), value: <ReviewStatusPill status={review.status} /> },
                  { label: t('quality.rating'), value: <Rating value={review.rating} /> },
                  { label: t('quality.feedback.shown_as'), value: review.display_name },
                  { label: t('quality.feedback.trip'), value: review.trip_label },
                  { label: t('quality.feedback.text'), value: review.body ? <p className="quality-text">{review.body}</p> : t('quality.feedback.no_text'), wide: true },
                  { label: t('quality.feedback.answered_on'), value: <DateText value={review.submitted_at} /> },
                  { label: t('quality.feedback.published_on'), value: review.published_at ? <DateText value={review.published_at} /> : null, hidden: review.published_at === null },
                  { label: t('quality.feedback.moderated_by'), value: review.moderated_by_name, hidden: !review.moderated_by_name },
                  { label: t('quality.feedback.reply'), value: review.agency_reply ? <p className="quality-text">{review.agency_reply}</p> : null, wide: true, hidden: !review.agency_reply || can('quality.write') },
                ]}
              />
              {can('quality.write') ? <ReviewActions key={review.id} review={review} onChanged={onChanged} /> : null}
            </div>
          )}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

function ReviewActions({ review, onChanged }: { review: Review; onChanged: (review: Review) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const moderate = useModerateReview();
  const replyTo = useReplyToReview();
  const [reply, setReply] = useState(review.agency_reply ?? '');
  const [publishing, setPublishing] = useState(false);
  const [failure, setFailure] = useState('');

  const act = (to: 'publish' | 'hide') => {
    setFailure('');
    moderate.mutate(
      { id: review.id, to },
      {
        onSuccess: (changed) => {
          toast.success(t(to === 'publish' ? 'quality.feedback.published' : 'quality.feedback.hidden'));
          setPublishing(false);
          onChanged({ ...review, ...changed });
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  const saveReply = (event: FormEvent) => {
    event.preventDefault();
    const text = textOrNull(reply);
    if (text === (review.agency_reply ?? null)) return;
    setFailure('');
    replyTo.mutate(
      { id: review.id, reply: text },
      {
        onSuccess: (changed) => {
          toast.success(t(text ? 'quality.feedback.reply_saved' : 'quality.feedback.reply_removed'));
          onChanged({ ...review, ...changed });
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  return (
    <>
      <form className="bv-stack bv-stack--sm" onSubmit={saveReply} noValidate>
        <Field label={t('quality.feedback.reply')} hint={t('quality.feedback.reply_hint')}>
          <Textarea value={reply} rows={3} maxLength={2000} onValueChange={setReply} />
        </Field>
        <div className="bv-row bv-row--end">
          <Button type="submit" icon="send" loading={replyTo.isPending} disabled={moderate.isPending || (textOrNull(reply) ?? null) === (review.agency_reply ?? null)}>
            {t('quality.feedback.save_reply')}
          </Button>
        </div>
      </form>
      {failure && !publishing ? <Alert tone="danger">{failure}</Alert> : null}
      <div className="bv-row bv-row--end">
        {review.status !== 'hidden' ? (
          <Button icon="hide" variant={review.status === 'published' ? 'danger' : 'secondary'} loading={moderate.isPending && moderate.variables?.to === 'hide'} disabled={moderate.isPending} onClick={() => act('hide')}>
            {t('quality.feedback.hide')}
          </Button>
        ) : null}
        {review.status !== 'published' ? (
          <Button variant="primary" icon="show" disabled={moderate.isPending} onClick={() => setPublishing(true)}>
            {t('quality.feedback.publish')}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={publishing}
        title={t('quality.feedback.publish_title', { name: review.display_name })}
        message={t('quality.feedback.publish_text')}
        confirmLabel={t('quality.feedback.publish')}
        confirmIcon="show"
        busy={moderate.isPending}
        onConfirm={() => act('publish')}
        onCancel={() => {
          setPublishing(false);
          setFailure('');
        }}
      >
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </ConfirmDialog>
    </>
  );
}
