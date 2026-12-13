// A rating of a supplier by the agency (1–5, the departure it is about, a comment). Kept as it was given: it cannot
// be changed afterwards, so the form says so.
import { useState, type FormEvent } from 'react';
import { Alert, Button, Field, FormGrid, Modal, Textarea, newIdempotencyKey, useToast } from '@voyage/ui';
import { useAuth } from '../../../../core/auth';
import { useI18n } from '../../../../core/i18n';
import type { DepartureChoice, SupplierChoice } from '../../data/common';
import { useRateSupplier } from '../../data/supplier-reviews';
import { fieldProblems, textOrNull, useSay } from '../../lib';
import { DeparturePicker, SupplierPicker } from '../../parts/pickers';
import { RatingInput } from '../../parts/rating';

const FIELDS = ['supplier_id', 'rating', 'departure_id', 'comment'] as const;

/** `supplier`: the supplier being rated when it is already known (from its line); null to pick one. */
export function RateForm({ supplier: known, onClose, onSaved }: { supplier: SupplierChoice | null; onClose: () => void; onSaved?: (supplierId: string) => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const rate = useRateSupplier();
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [supplier, setSupplier] = useState<SupplierChoice | null>(known);
  const [rating, setRating] = useState<number | null>(null);
  const [departure, setDeparture] = useState<DepartureChoice | null>(null);
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!supplier) found.supplier_id = t('common.field.required');
    if (rating === null) found.rating = t('quality.rating_required');
    setErrors(found);
    setFailure('');
    if (!supplier || rating === null) return;
    const text = textOrNull(comment);
    rate.mutate(
      { input: { supplier_id: supplier.id, rating, ...(departure ? { departure_id: departure.id } : {}), ...(text ? { comment: text } : {}) }, idempotencyKey },
      {
        onSuccess: () => {
          toast.success(t('quality.suppliers.rated', { name: supplier.name }));
          onSaved?.(supplier.id);
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, FIELDS);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={known ? t('quality.suppliers.rate_title', { name: known.name }) : t('quality.suppliers.rate')}
      description={t('quality.suppliers.rate_text')}
      dismissable={!rate.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={rate.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="quality-rate-form" variant="primary" icon="star" loading={rate.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="quality-rate-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={1}>
          {known === null ? (
            <Field label={t('quality.supplier')} error={errors.supplier_id} required>
              <SupplierPicker value={supplier} invalid={Boolean(errors.supplier_id)} onChange={(next) => { setSupplier(next); setErrors((before) => ({ ...before, supplier_id: '' })); }} />
            </Field>
          ) : null}
          <Field label={t('quality.rating')} error={errors.rating} required group>
            <RatingInput value={rating} onChange={(next) => { setRating(next); setErrors((before) => ({ ...before, rating: '' })); }} />
          </Field>
          {can('departures.read') ? (
            <Field label={t('quality.departure')} error={errors.departure_id} hint={t('quality.suppliers.departure_hint')}>
              <DeparturePicker value={departure} onChange={setDeparture} />
            </Field>
          ) : null}
          <Field label={t('common.comment')} error={errors.comment}>
            <Textarea value={comment} rows={3} maxLength={2000} onValueChange={setComment} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
