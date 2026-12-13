// Moving one visa case, or a batch of a departure's cases, to the next status. Each move asks for exactly the fields
// the server takes for it (FIELDS_FOR in cases.ts); a refused batch lists every traveller in the way, in words.
import { useState, type FormEvent } from 'react';
import type { VisaStatus } from '@voyage/shared';
import { Alert, Button, DateInput, Field, FormGrid, Input, Modal, Textarea, enumKey, todayIso, useI18n, useToast } from '@voyage/ui';
import { useBulkMove, useMoveCase, type BulkMoveInput, type MoveFields, type VisaCase } from './data';
import { FIELDS_FOR, MOVE_ICON, bulkFailures, ruleSentence, travellerName, useSay } from './lib';

interface Values {
  application_ref: string;
  submitted_on: string;
  visa_no: string;
  issued_on: string;
  decided_on: string;
  enter_by: string;
  max_stay_days: string;
  reason: string;
  /** By case id, in a batch: the visa numbers (approving) or the application references (submitting). */
  per_case: Record<string, string>;
}

function initialValues(to: VisaStatus, cases: VisaCase[]): Values {
  const only = cases.length === 1 ? cases[0] : undefined;
  return {
    application_ref: only?.application_ref ?? '',
    submitted_on: to === 'submitted' ? (only?.submitted_on ?? todayIso()) : '',
    visa_no: only?.visa_no ?? '',
    issued_on: only?.issued_on ?? '',
    decided_on: '',
    enter_by: only?.enter_by ?? '',
    max_stay_days: only?.max_stay_days ? String(only.max_stay_days) : '',
    reason: '',
    per_case: Object.fromEntries(cases.map((c) => [c.id, (to === 'approved' ? c.visa_no : to === 'submitted' ? c.application_ref : null) ?? ''])),
  };
}

export interface MoveDialogProps {
  to: VisaStatus;
  /** One case: the case's own move. Several: a batch of one departure. */
  cases: VisaCase[];
  departureId?: string;
  onClose: () => void;
  onDone?: () => void;
}

export function MoveDialog({ to, cases, departureId, onClose, onDone }: MoveDialogProps) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const say = useSay();
  const first = cases[0] as VisaCase;
  const single = useMoveCase(first.id);
  const bulk = useBulkMove(departureId ?? first.departure_id ?? '');
  const isBatch = cases.length > 1 || departureId !== undefined;
  const pending = single.isPending || bulk.isPending;
  const [values, setValues] = useState<Values>(() => initialValues(to, cases));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const today = todayIso();
  const fields = FIELDS_FOR[to];
  const moving = cases.filter((c) => c.status !== to);

  const set = (name: keyof Omit<Values, 'per_case'>, value: string) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: '' }));
  };
  const setPerCase = (id: string, value: string) => {
    setValues((before) => ({ ...before, per_case: { ...before.per_case, [id]: value } }));
    setErrors((before) => ({ ...before, [`per_case.${id}`]: '' }));
  };

  const validate = (): Record<string, string> => {
    const found: Record<string, string> = {};
    for (const name of ['submitted_on', 'issued_on', 'decided_on'] as const) {
      if (fields.includes(name) && values[name] !== '' && values[name] > today) found[name] = t('visa.form.not_after_today');
    }
    if (to === 'submitted' && !isBatch && values.application_ref.trim() === '' && values.submitted_on === '') found.application_ref = t('visa.form.ref_or_day');
    if (to === 'approved') {
      if (values.issued_on === '') found.issued_on = t('common.field.required');
      if (values.max_stay_days !== '') {
        const days = Number(values.max_stay_days);
        if (!Number.isInteger(days) || days < 1 || days > 3650) found.max_stay_days = t('visa.form.stay_days_invalid');
      }
      if (!isBatch && values.visa_no.trim() === '') found.visa_no = t('common.field.required');
      if (isBatch) for (const c of moving) if (values.per_case[c.id]?.trim() === '' && !c.visa_no) found[`per_case.${c.id}`] = t('common.field.required');
    }
    if (to === 'rejected' && values.reason.trim() === '') found.reason = t('visa.form.reason_required');
    return found;
  };

  /** Only the fields of this move, and only those filled in: the server refuses a field that does not belong. */
  const sharedFields = (): MoveFields => {
    const out: MoveFields = {};
    const text = (name: 'application_ref' | 'reason' | 'visa_no') => values[name].trim();
    if (fields.includes('application_ref') && text('application_ref') !== '') out.application_ref = text('application_ref');
    if (fields.includes('reason') && text('reason') !== '') out.reason = text('reason');
    for (const name of ['submitted_on', 'issued_on', 'decided_on', 'enter_by'] as const) if (fields.includes(name) && values[name] !== '') out[name] = values[name];
    if (fields.includes('max_stay_days') && values.max_stay_days !== '') out.max_stay_days = Number(values.max_stay_days);
    return out;
  };

  const finish = (message: string) => {
    toast.success(message);
    onDone?.();
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    if (!isBatch) {
      const body: MoveFields & { to: VisaStatus } = { to, ...sharedFields() };
      if (fields.includes('visa_no') && values.visa_no.trim() !== '') body.visa_no = values.visa_no.trim();
      single.mutate(body, { onSuccess: () => finish(t('visa.move.done_one', { status: t(enumKey('visa_status', to)) })), onError: setFailure });
      return;
    }
    const input: BulkMoveInput = { ids: cases.map((c) => c.id), to, ...sharedFields() };
    const perCase = Object.fromEntries(
      moving.map((c) => [c.id, values.per_case[c.id]?.trim() ?? ''] as const).filter(([, value]) => value !== ''),
    );
    if (to === 'approved' && Object.keys(perCase).length > 0) input.visa_numbers = perCase;
    if (to === 'submitted' && Object.keys(perCase).length > 0) input.application_refs = perCase;
    bulk.mutate(input, {
      onSuccess: (result) =>
        finish(
          result.unchanged.length > 0
            ? `${t('visa.move.done_many', { count: result.changed })} ${t('visa.move.unchanged', { count: result.unchanged.length })}`
            : t('visa.move.done_many', { count: result.changed }),
        ),
      onError: setFailure,
    });
  };

  const failures = bulkFailures(failure);
  const title = `${t(`visa.move.verb.${to}`)} · ${isBatch ? t('visa.selected', { count: moving.length }) : travellerName(first.traveller)}`;
  const perCaseLabel = to === 'approved' ? t('visa.field.visa_no') : t('visa.field.application_ref');

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={t(`visa.move.hint.${to}`)}
      size={isBatch && (to === 'approved' || to === 'submitted') ? 'lg' : 'md'}
      dismissable={!pending}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="visa-move-form" variant={to === 'cancelled' || to === 'rejected' ? 'danger' : 'primary'} icon={MOVE_ICON[to]} loading={pending}>
            {t(`visa.move.verb.${to}`)}
          </Button>
        </>
      }
    >
      <form id="visa-move-form" className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? (
          <Alert tone="danger" title={failures ? t('visa.move.refused_title', { count: failures.length }) : undefined}>
            {failures ? (
              <ul className="visa-failures">
                {failures.map((line) => (
                  <li key={line.id}>
                    <strong>{line.traveller}</strong> <span dir="ltr">({line.booking_ref})</span> : {ruleSentence(line.code, line.details ?? {}, t, lang) ?? line.message}
                  </li>
                ))}
              </ul>
            ) : (
              say(failure)
            )}
          </Alert>
        ) : null}

        {fields.length > 0 ? (
          <FormGrid columns={2}>
            {fields.includes('application_ref') ? (
              <Field label={isBatch ? t('visa.field.application_ref_shared') : t('visa.field.application_ref')} error={errors.application_ref} hint={isBatch ? t('visa.form.shared_ref_hint') : undefined}>
                <Input value={values.application_ref} onValueChange={(value) => set('application_ref', value)} maxLength={100} dir="ltr" />
              </Field>
            ) : null}
            {fields.includes('submitted_on') ? (
              <Field label={t('visa.field.submitted_on')} error={errors.submitted_on}>
                <DateInput value={values.submitted_on} onChange={(value) => set('submitted_on', value)} max={today} />
              </Field>
            ) : null}
            {fields.includes('visa_no') && !isBatch ? (
              <Field label={t('visa.field.visa_no')} error={errors.visa_no} required>
                <Input value={values.visa_no} onValueChange={(value) => set('visa_no', value)} maxLength={100} dir="ltr" />
              </Field>
            ) : null}
            {fields.includes('issued_on') ? (
              <Field label={t('visa.field.issued_on')} error={errors.issued_on} required>
                <DateInput value={values.issued_on} onChange={(value) => set('issued_on', value)} max={today} />
              </Field>
            ) : null}
            {fields.includes('decided_on') ? (
              <Field label={t('visa.field.decided_on')} error={errors.decided_on} hint={t(to === 'approved' ? 'visa.form.decided_default_issue' : 'visa.form.decided_default_today')}>
                <DateInput value={values.decided_on} onChange={(value) => set('decided_on', value)} max={today} />
              </Field>
            ) : null}
            {fields.includes('enter_by') ? (
              <Field label={t('visa.field.enter_by')} error={errors.enter_by}>
                <DateInput value={values.enter_by} onChange={(value) => set('enter_by', value)} />
              </Field>
            ) : null}
            {fields.includes('max_stay_days') ? (
              <Field label={t('visa.field.max_stay_days')} error={errors.max_stay_days}>
                <Input value={values.max_stay_days} onValueChange={(value) => set('max_stay_days', value)} inputMode="numeric" trailing={t('visa.unit.days')} />
              </Field>
            ) : null}
            {fields.includes('reason') ? (
              <Field label={t(to === 'rejected' ? 'visa.field.rejection_reason' : 'visa.field.cancel_reason')} error={errors.reason} required={to === 'rejected'} span="full">
                <Textarea value={values.reason} onValueChange={(value) => set('reason', value)} maxLength={1000} />
              </Field>
            ) : null}
          </FormGrid>
        ) : null}

        {isBatch && (to === 'approved' || to === 'submitted') && moving.length > 0 ? (
          <fieldset className="visa-per-case">
            <legend>{to === 'approved' ? t('visa.form.numbers_legend') : t('visa.form.refs_legend')}</legend>
            {moving.map((c) => (
              <Field key={c.id} label={`${travellerName(c.traveller)} · ${perCaseLabel}`} error={errors[`per_case.${c.id}`]} required={to === 'approved' && !c.visa_no}>
                <Input value={values.per_case[c.id] ?? ''} onValueChange={(value) => setPerCase(c.id, value)} maxLength={100} dir="ltr" size="sm" />
              </Field>
            ))}
          </fieldset>
        ) : null}

        {isBatch && moving.length < cases.length ? <p className="bv-muted">{t('visa.move.already_there', { count: cases.length - moving.length })}</p> : null}
      </form>
    </Modal>
  );
}
