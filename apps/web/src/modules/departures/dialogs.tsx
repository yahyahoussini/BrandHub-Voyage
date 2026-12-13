// The questions asked before a departure changes status, is copied, moved to other dates or deleted.
import { useState, type FormEvent } from 'react';
import type { DepartureStatus } from '@voyage/shared';
import { Alert, Button, ConfirmDialog, DateInput, DateText, Field, FormGrid, Input, Modal, Textarea, useToast } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { useChangeStatus, useDeleteDeparture, useDuplicateDeparture, useRescheduleDeparture, type DepartureDetail } from './data';
import { fieldErrorsOf, shiftDay, useSay } from './lib';
import type { DepartureTab } from './DeparturePage';

const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/;

/** The tab where each item of the server's checklist is fixed. */
export const READINESS_TAB: Record<string, DepartureTab> = {
  tiers: 'tiers', prices: 'prices', prices_every_tier: 'prices', capacity: 'overview', stays: 'stays', flights: 'flights', inventory: 'inventory',
  saudi_company: 'overview', nusuk_contract: 'overview', visa_deadline: 'overview',
};

export function StatusDialog({ departure, to, onClose, onOpenTab }: { departure: DepartureDetail; to: DepartureStatus; onClose: () => void; onOpenTab: (tab: DepartureTab) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const change = useChangeStatus(departure.id);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [failure, setFailure] = useState('');
  // Opening again a departure that was closed is not the first opening: other words, no checklist.
  const move = departure.status === 'closed' && to === 'open' ? 'reopen' : to;
  const blocking = departure.readiness.items.filter((item) => item.blocking && !item.ok);

  if (move === 'open' && blocking.length > 0) {
    return (
      <Modal open onClose={onClose} size="sm" title={t('departures.move.not_ready.title')} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
        <div className="bv-stack">
          <p className="departures-text">{t('departures.move.not_ready.message')}</p>
          <ul className="departures-checklist">
            {blocking.map((item) => (
              <li key={item.code} className="departures-checklist__item departures-checklist__item--blocking">
                <span className="departures-checklist__text">{t(`departures.readiness.${item.code}.missing`)}</span>
                <span />
                <Button
                  size="sm"
                  onClick={() => {
                    onClose();
                    onOpenTab(READINESS_TAB[item.code] ?? 'overview');
                  }}
                >
                  {t('departures.readiness.fix')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    );
  }

  const confirm = () => {
    if (to === 'cancelled' && reason.trim() === '') {
      setReasonError(t('departures.rule.reason_required'));
      return;
    }
    setFailure('');
    change.mutate(to === 'cancelled' ? { to, reason: reason.trim() } : { to }, {
      onSuccess: () => {
        toast.success(t(`departures.move.${move}.done`, { code: departure.code }));
        onClose();
      },
      onError: (error) => setFailure(say(error)),
    });
  };

  return (
    <ConfirmDialog
      open
      title={t(`departures.move.${move}.title`, { code: departure.code })}
      message={t(`departures.move.${move}.message`)}
      confirmLabel={t(`departures.move.${move}.confirm`)}
      cancelLabel={t('departures.move.keep')}
      tone={to === 'cancelled' ? 'danger' : 'primary'}
      busy={change.isPending}
      onConfirm={confirm}
      onCancel={onClose}
    >
      <div className="bv-stack">
        {to === 'cancelled' ? (
          <Field label={t('departures.move.cancelled.reason')} error={reasonError} required>
            <Textarea
              value={reason}
              onValueChange={(text) => {
                setReason(text);
                setReasonError('');
              }}
              maxLength={1000}
              rows={3}
            />
          </Field>
        ) : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </div>
    </ConfirmDialog>
  );
}

export function DuplicateDialog({ departure, onClose, onDone }: { departure: DepartureDetail; onClose: () => void; onDone: (copy: DepartureDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const duplicate = useDuplicateDeparture(departure.id);
  const [code, setCode] = useState('');
  const [departsOn, setDepartsOn] = useState('');
  const [title, setTitle] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (code.trim() === '') found.code = t('common.field.required');
    else if (!CODE_PATTERN.test(code.trim())) found.code = t('departures.form.code_invalid');
    else if (code.trim().toUpperCase() === departure.code) found.code = t('departures.error.code_taken');
    if (departsOn === '') found.departs_on = t('common.field.required');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    duplicate.mutate(
      { code: code.trim().toUpperCase(), departs_on: departsOn, ...(title.trim() === '' ? {} : { title: title.trim() }) },
      {
        onSuccess: (copy) => {
          toast.success(t('departures.duplicate.done', { code: copy.code }));
          onDone(copy);
        },
        onError: (error) => {
          const fields = fieldErrorsOf(error);
          if (Object.keys(fields).length > 0) setErrors(fields);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!duplicate.isPending}
      title={t('departures.duplicate.title', { code: departure.code })}
      description={t('departures.duplicate.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={duplicate.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-duplicate" icon="copy" loading={duplicate.isPending}>
            {t('departures.duplicate.confirm')}
          </Button>
        </>
      }
    >
      <form id="departures-duplicate" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('departures.duplicate.code')} hint={t('departures.form.code_hint')} error={errors.code} required>
            <Input value={code} onValueChange={(text) => setCode(text.toUpperCase())} maxLength={40} dir="ltr" autoCapitalize="characters" spellCheck={false} data-autofocus />
          </Field>
          <Field label={t('departures.duplicate.departs_on')} error={errors.departs_on} required>
            <DateInput value={departsOn} onChange={setDepartsOn} />
          </Field>
          <Field label={t('departures.duplicate.new_title')} hint={t('departures.duplicate.title_hint')} error={errors.title} span="full">
            <Input value={title} onValueChange={setTitle} maxLength={200} placeholder={departure.title} />
          </Field>
        </FormGrid>
        {departsOn ? (
          <p className="bv-muted">
            {t('departures.duplicate.trip')} <DateText value={departsOn} /> → <DateText value={shiftDay(departsOn, departure.nights)} />
          </p>
        ) : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

export function RescheduleDialog({ departure, onClose }: { departure: DepartureDetail; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const reschedule = useRescheduleDeparture(departure.id);
  const [departsOn, setDepartsOn] = useState(departure.departs_on);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (departsOn === '') {
      setError(t('common.field.required'));
      return;
    }
    if (departsOn === departure.departs_on) {
      setError(t('departures.reschedule.same_day'));
      return;
    }
    setFailure('');
    reschedule.mutate(
      { departs_on: departsOn },
      {
        onSuccess: () => {
          toast.success(t('departures.reschedule.done', { code: departure.code }));
          onClose();
        },
        onError: (problem) => setFailure(say(problem)),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!reschedule.isPending}
      size="sm"
      title={t('departures.reschedule.title', { code: departure.code })}
      description={t('departures.reschedule.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={reschedule.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="departures-reschedule" icon="calendar-range" loading={reschedule.isPending}>
            {t('departures.reschedule.confirm')}
          </Button>
        </>
      }
    >
      <form id="departures-reschedule" className="bv-stack" onSubmit={submit} noValidate>
        <Field label={t('departures.reschedule.departs_on')} error={error} required>
          <DateInput
            value={departsOn}
            onChange={(day) => {
              setDepartsOn(day);
              setError('');
            }}
            data-autofocus
          />
        </Field>
        {departsOn ? (
          <p className="bv-muted">
            {t('departures.duplicate.trip')} <DateText value={departsOn} /> → <DateText value={shiftDay(departsOn, departure.nights)} />
          </p>
        ) : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

export function DeleteDialog({ departure, onClose, onDone }: { departure: DepartureDetail; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const remove = useDeleteDeparture(departure.id);
  const [failure, setFailure] = useState('');

  return (
    <ConfirmDialog
      open
      tone="danger"
      title={t('departures.delete.title', { code: departure.code })}
      message={t('departures.delete.message')}
      confirmLabel={t('departures.delete.confirm')}
      confirmIcon="delete"
      busy={remove.isPending}
      onCancel={onClose}
      onConfirm={() => {
        setFailure('');
        remove.mutate(undefined, {
          onSuccess: () => {
            toast.success(t('departures.delete.done', { code: departure.code }));
            onDone();
          },
          onError: (error) => setFailure(say(error)),
        });
      }}
    >
      {failure ? <Alert tone="danger">{failure}</Alert> : null}
    </ConfirmDialog>
  );
}
