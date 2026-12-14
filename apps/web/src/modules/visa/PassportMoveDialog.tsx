// Recording one movement for the selected passports: taken in, put away, sent to the partner, handed to the guide,
// given back, or declared lost. One action is one hand-over: the family's or the group's slip is printed from it.
// The server refuses the whole batch when one passport is not where the movement needs it, and says whose.
import { useState, type FormEvent } from 'react';
import type { PassportAction } from '@voyage/shared';
import { Alert, Button, Field, FormGrid, Input, Modal, Select, Textarea, enumKey, isApiError, useI18n, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useMovePassports, type PassportHolder, type PassportMoveResult, type PassportRow } from './data';
import { useSay } from './lib';
import { ACTION_ICON, NEEDS_COUNTERPARTY, TAKES_PLACE, personName } from './passport-lib';

export interface PassportMoveDialogProps {
  action: PassportAction;
  rows: PassportRow[];
  onClose: () => void;
  onDone: (result: PassportMoveResult) => void;
}

interface Refused {
  person_id: string;
  name: string;
  holder: PassportHolder;
}

/** The persons of a `not_in_custody` / `already_in_custody` refusal. */
function refusedPersons(error: unknown): Refused[] | null {
  if (!isApiError(error) || (error.code !== 'not_in_custody' && error.code !== 'already_in_custody')) return null;
  const details = typeof error.details === 'object' && error.details !== null ? (error.details as { persons?: unknown }) : {};
  return Array.isArray(details.persons) ? (details.persons as Refused[]) : null;
}

export function PassportMoveDialog({ action, rows, onClose, onDone }: PassportMoveDialogProps) {
  const { t } = useI18n();
  const { settings, can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const move = useMovePassports();
  const places = settings.passport_storage_places;
  const takesPlace = TAKES_PLACE.includes(action);
  const takesCounterparty = NEEDS_COUNTERPARTY.includes(action) || action === 'returned_from_partner';
  const [location, setLocation] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const refused = refusedPersons(failure);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (NEEDS_COUNTERPARTY.includes(action) && counterparty.trim() === '') found.counterparty = t(action === 'handed_to_guide' ? 'visa.passports.form.guide_required' : 'visa.passports.form.partner_required');
    if (action === 'stored' && location.trim() === '') found.location = t('visa.passports.form.place_required');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    // From a departure's page each row is a traveller of that departure: the line then keeps the booking file, which
    // the slip prints. From the agency's list a row is a person, with no file to name.
    const travellers = rows.map((row) => row.booking_traveller_id);
    const who = travellers.every((id): id is string => id !== null) ? { traveller_ids: travellers } : { person_ids: rows.map((row) => row.person_id) };
    move.mutate(
      {
        ...who,
        action,
        ...(takesCounterparty && counterparty.trim() !== '' ? { counterparty: counterparty.trim() } : {}),
        ...(takesPlace && location.trim() !== '' ? { location: location.trim() } : {}),
        ...(note.trim() !== '' ? { note: note.trim() } : {}),
      },
      {
        onSuccess: (result) => {
          toast.success(t('visa.passports.move.done', { count: result.moved, action: t(enumKey('passport_action', action)) }));
          onDone(result);
          onClose();
        },
        onError: setFailure,
      },
    );
  };

  const shown = rows.slice(0, 12);
  return (
    <Modal
      open
      onClose={onClose}
      title={t(`visa.passports.action.${action}`)}
      description={t('visa.passports.move.for', { count: rows.length })}
      size="md"
      dismissable={!move.isPending}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={move.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant={action === 'lost' ? 'danger' : 'primary'} icon={ACTION_ICON[action]} type="submit" form="passport-move-form" loading={move.isPending}>
            {t(`visa.passports.action.${action}`)}
          </Button>
        </>
      }
    >
      <form id="passport-move-form" className="bv-stack" onSubmit={submit} noValidate>
        {failure !== null ? (
          <Alert tone="danger" title={refused ? t(isApiError(failure) && failure.code === 'already_in_custody' ? 'visa.passports.refused.already_in_custody' : 'visa.passports.refused.not_in_custody') : undefined}>
            {refused ? (
              <ul className="visa-failures">
                {refused.map((person) => (
                  <li key={person.person_id}>
                    {person.name} : {t(`visa.passports.holder.${person.holder}`)}
                  </li>
                ))}
              </ul>
            ) : (
              say(failure)
            )}
          </Alert>
        ) : null}
        {action === 'lost' ? <Alert tone="warn">{t('visa.passports.lost.warning')}</Alert> : null}
        <p className="visa-passport-names">
          {shown.map((row) => personName(row)).join(' · ')}
          {rows.length > shown.length ? ` · ${t('visa.passports.move.and_more', { count: rows.length - shown.length })}` : ''}
        </p>
        <FormGrid columns={1}>
          {takesCounterparty ? (
            <Field
              label={t(action === 'handed_to_guide' ? 'visa.passports.form.guide' : 'visa.passports.form.partner')}
              required={NEEDS_COUNTERPARTY.includes(action)}
              error={errors.counterparty}
              hint={action === 'returned_from_partner' ? t('visa.passports.form.partner_back_hint') : undefined}
            >
              <Input
                name="counterparty"
                value={counterparty}
                maxLength={200}
                onValueChange={(value) => {
                  setCounterparty(value);
                  setErrors((before) => ({ ...before, counterparty: '' }));
                }}
              />
            </Field>
          ) : null}
          {takesPlace ? (
            <Field
              label={t('visa.passports.form.place')}
              required={action === 'stored'}
              error={errors.location}
              hint={places.length === 0 ? t(can('settings.manage') ? 'visa.passports.form.place_free_admin' : 'visa.passports.form.place_free') : undefined}
            >
              {places.length > 0 ? (
                <Select
                  name="location"
                  value={location}
                  onChange={(value) => {
                    setLocation(value);
                    setErrors((before) => ({ ...before, location: '' }));
                  }}
                  placeholder={t(action === 'stored' ? 'visa.passports.form.place_choose' : 'visa.passports.form.place_none')}
                  options={places.map((place) => ({ value: place, label: place }))}
                />
              ) : (
                <Input
                  name="location"
                  value={location}
                  maxLength={200}
                  onValueChange={(value) => {
                    setLocation(value);
                    setErrors((before) => ({ ...before, location: '' }));
                  }}
                />
              )}
            </Field>
          ) : null}
          <Field label={t('visa.passports.form.note')}>
            <Textarea name="note" value={note} maxLength={2000} rows={2} onValueChange={setNote} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
