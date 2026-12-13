// Pieces shared by the creation flow and the file page: the customer picker (search, or create in place with the
// minimum identity), the organisation picker, and the note that puts a refused request into words.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Alert, AsyncSelect, Button, DateInput, DateText, Field, FormGrid, Input, Modal, Select, formatDate, todayIso, useI18n, useToast } from '@voyage/ui';
import { ApiError } from '../../core/api';
import { useAuth } from '../../core/auth';
import { createPerson, searchOrganisations, searchPersons } from './data';
import { fieldErrorsOf, personName, sayError, trimOrNull } from './lib';
import type { DuplicateCandidate, NewPersonInput, Organisation, Person } from './types';

/** A refused request as a sentence, in an alert. Nothing is drawn while there is no error. */
export function ErrorNote({ error, currency, title }: { error: unknown; currency?: string; title?: ReactNode }) {
  const { t, lang } = useI18n();
  if (!error) return null;
  return (
    <Alert tone="danger" title={title}>
      {sayError(error, t, lang, currency)}
    </Alert>
  );
}

function personLine(person: Person, t: ReturnType<typeof useI18n>['t'], lang: ReturnType<typeof useI18n>['lang']): string {
  const facts: string[] = [];
  if (person.phone) facts.push(person.phone);
  if (person.cin) facts.push(t('bookings.person.cin', { cin: person.cin }));
  if (person.birth_date) facts.push(t('bookings.person.born', { date: formatDate(person.birth_date, lang, 'date') }));
  if (person.city) facts.push(person.city);
  return facts.join(' · ');
}

export interface PersonPickerProps {
  value: Person | null;
  onChange: (person: Person | null) => void;
  /** People already chosen elsewhere in the form: they are left out of the results. */
  excludeIds?: ReadonlyArray<string>;
  placeholder?: string;
  'aria-label'?: string;
  autoFocus?: boolean;
  clearable?: boolean;
  invalid?: boolean;
}

/** Finds a customer in the agency's file, or records a new one without leaving the sale. */
export function PersonPicker({ value, onChange, excludeIds, placeholder, autoFocus, clearable, invalid, ...rest }: PersonPickerProps) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const [creating, setCreating] = useState<string | null>(null);
  const canCreate = can('crm.write');

  return (
    <>
      <AsyncSelect<Person>
        value={value}
        onChange={onChange}
        load={async (q, signal) => {
          const found = await searchPersons(q, signal);
          return excludeIds?.length ? found.filter((p) => !excludeIds.includes(p.id)) : found;
        }}
        getKey={(p) => p.id}
        getLabel={(p) => personName(p, lang)}
        renderOption={(p) => (
          <span className="bookings-option">
            <span className="bookings-option__title">{personName(p, lang)}</span>
            <span className="bookings-option__facts bv-muted">{personLine(p, t, lang)}</span>
          </span>
        )}
        onCreate={canCreate ? (q) => setCreating(q) : undefined}
        placeholder={placeholder ?? t('bookings.person.search')}
        aria-label={rest['aria-label'] ?? t('bookings.person.search_label')}
        leadingIcon="search"
        autoFocus={autoFocus}
        clearable={clearable}
        invalid={invalid}
      />
      {creating !== null && (
        <NewPersonModal
          typed={creating}
          onClose={() => setCreating(null)}
          onDone={(person) => {
            setCreating(null);
            onChange(person);
          }}
        />
      )}
    </>
  );
}

type Civility = NonNullable<NewPersonInput['civility']>;
const CIVILITIES: readonly Civility[] = ['M', 'MME', 'MLLE', 'ENF'];

/** What was typed in the search box becomes the name: digits are a phone number, the last word the family name. */
function splitTyped(typed: string): { first: string; last: string; phone: string } {
  const text = typed.trim();
  if (/^[+\d][\d\s.-]{5,}$/.test(text)) return { first: '', last: '', phone: text };
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return { first: words[0] ?? '', last: '', phone: '' };
  return { first: words.slice(0, -1).join(' '), last: words[words.length - 1] ?? '', phone: '' };
}

export function NewPersonModal({ typed, onClose, onDone }: { typed: string; onClose: () => void; onDone: (person: Person) => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const start = splitTyped(typed);
  const [civility, setCivility] = useState<Civility | ''>('');
  const [firstName, setFirstName] = useState(start.first);
  const [lastName, setLastName] = useState(start.last);
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState(start.phone);
  const [cin, setCin] = useState('');
  const [passportNo, setPassportNo] = useState('');
  const [passportExpiry, setPassportExpiry] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [candidates, setCandidates] = useState<DuplicateCandidate[] | null>(null);
  const [saving, setSaving] = useState(false);

  // A new search term means a new person: nothing typed for the previous one is kept.
  useEffect(() => setCandidates(null), [firstName, lastName, birthDate, phone, cin]);

  const send = async (force: boolean) => {
    const problems: Record<string, string> = {};
    if (!firstName.trim()) problems.first_name = t('common.field.required');
    if (!lastName.trim()) problems.last_name = t('common.field.required');
    if (birthDate && birthDate > todayIso()) problems.birth_date = t('common.field.invalid_date');
    if ((passportNo.trim() === '') !== (passportExpiry === '')) problems['passport.number'] = t('bookings.person.passport_both');
    setErrors(problems);
    setFailure(null);
    if (Object.keys(problems).length > 0) return;

    const input: NewPersonInput = { first_name: firstName.trim(), last_name: lastName.trim() };
    if (civility) input.civility = civility;
    if (birthDate) input.birth_date = birthDate;
    const phoneText = trimOrNull(phone);
    if (phoneText) input.phone = phoneText;
    const cinText = trimOrNull(cin);
    if (cinText) input.cin = cinText;
    if (passportNo.trim() && passportExpiry) input.passport = { number: passportNo.trim(), expires_on: passportExpiry };
    if (force) input.force = true;

    setSaving(true);
    try {
      const person = await createPerson(input);
      toast.success(t('bookings.person.created'));
      onDone(person);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'possible_duplicate') {
        const found = (error.details as { candidates?: DuplicateCandidate[] } | null)?.candidates ?? [];
        setCandidates(found);
      } else if (error instanceof ApiError && error.code === 'duplicate') {
        setErrors({ cin: sayError(error, t, lang) });
      } else {
        const fields = fieldErrorsOf(error);
        if (Object.keys(fields).length > 0) setErrors(fields);
        else setFailure(error);
      }
    } finally {
      setSaving(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void send(false);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('bookings.person.new_title')}
      description={t('bookings.person.new_description')}
      size="md"
      dismissable={!saving}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          {candidates === null && (
            <Button variant="primary" type="submit" form="bookings-new-person" loading={saving} icon="user-add">
              {t('bookings.person.create')}
            </Button>
          )}
        </>
      }
    >
      <form id="bookings-new-person" onSubmit={submit} noValidate className="bv-stack">
        <ErrorNote error={failure} />
        <FormGrid columns={2}>
          <Field label={t('bookings.person.civility')}>
            <Select<Civility> value={civility} onChange={setCivility} placeholder={t('common.none')} options={CIVILITIES.map((c) => ({ value: c, label: t(`bookings.person.civility.${c}`) }))} />
          </Field>
          <Field label={t('bookings.person.birth_date')} hint={t('bookings.person.birth_date_hint')} error={errors.birth_date}>
            <DateInput value={birthDate} onChange={setBirthDate} max={todayIso()} />
          </Field>
          <Field label={t('bookings.person.first_name')} required error={errors.first_name}>
            <Input value={firstName} onValueChange={setFirstName} autoComplete="off" data-autofocus maxLength={100} />
          </Field>
          <Field label={t('bookings.person.last_name')} required error={errors.last_name}>
            <Input value={lastName} onValueChange={setLastName} autoComplete="off" maxLength={100} />
          </Field>
          <Field label={t('common.phone')} error={errors.phone}>
            <Input value={phone} onValueChange={setPhone} type="tel" inputMode="tel" dir="ltr" autoComplete="off" maxLength={40} />
          </Field>
          <Field label={t('bookings.person.cin_label')} error={errors.cin}>
            <Input value={cin} onValueChange={setCin} dir="ltr" autoComplete="off" maxLength={40} />
          </Field>
          <Field label={t('bookings.person.passport_no')} error={errors['passport.number']}>
            <Input value={passportNo} onValueChange={setPassportNo} dir="ltr" autoComplete="off" maxLength={40} />
          </Field>
          <Field label={t('bookings.person.passport_expiry')} error={errors['passport.expires_on']}>
            <DateInput value={passportExpiry} onChange={setPassportExpiry} />
          </Field>
        </FormGrid>

        {candidates !== null && (
          <Alert tone="warn" title={t('bookings.person.duplicate_title')}>
            <div className="bv-stack bv-stack--sm">
              <p>{t('bookings.person.duplicate_text')}</p>
              <ul className="bookings-candidates">
                {candidates.map((candidate) => (
                  <li key={candidate.id} className="bookings-candidates__item">
                    <span className="bookings-option">
                      <span className="bookings-option__title">
                        {personName(candidate, lang)}
                        {candidate.is_archived ? ` (${t('bookings.person.archived')})` : ''}
                      </span>
                      <span className="bookings-option__facts bv-muted">
                        {personLine(candidate, t, lang)}
                        {candidate.created_at ? (
                          <>
                            {' · '}
                            {t('common.created_at')} <DateText value={candidate.created_at} />
                          </>
                        ) : null}
                      </span>
                    </span>
                    <Button size="sm" variant="secondary" onClick={() => onDone(candidate)} disabled={saving}>
                      {t('bookings.person.use_this')}
                    </Button>
                  </li>
                ))}
              </ul>
              <div>
                <Button size="sm" variant="ghost" icon="user-add" onClick={() => void send(true)} loading={saving}>
                  {t('bookings.person.create_anyway')}
                </Button>
              </div>
            </div>
          </Alert>
        )}
      </form>
    </Modal>
  );
}

export function OrganisationPicker({ value, onChange }: { value: Organisation | null; onChange: (organisation: Organisation | null) => void }) {
  const { t } = useI18n();
  return (
    <AsyncSelect<Organisation>
      value={value}
      onChange={onChange}
      load={(q, signal) => searchOrganisations(q, signal)}
      getKey={(o) => o.id}
      getLabel={(o) => o.name}
      renderOption={(o) => (
        <span className="bookings-option">
          <span className="bookings-option__title">{o.name}</span>
          <span className="bookings-option__facts bv-muted">{[o.city, o.phone, o.ice ? `ICE ${o.ice}` : null].filter(Boolean).join(' · ')}</span>
        </span>
      )}
      placeholder={t('bookings.organisation.search')}
      aria-label={t('bookings.field.organisation')}
      leadingIcon="search"
    />
  );
}
