// /customers/new and /customers/:id/edit: a person's identity in both scripts, contact details and, when new, the passport in hand.
// Creating a person the server believes is already recorded stops on the look-alikes: open one of them, or insist where the server allows it.
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  ApiError,
  Button,
  Card,
  DateInput,
  Field,
  FormGrid,
  Input,
  Modal,
  PageHeader,
  QueryState,
  Segmented,
  Select,
  Switch,
  Textarea,
  newIdempotencyKey,
  todayIso,
  useErrorText,
  useToast,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { CIVILITIES, SEXES, useCreatePerson, usePerson, useUpdatePerson, type Civility, type DuplicateCandidate, type PersonCreateInput, type PersonDetail, type PersonInput, type Sex } from './data';
import { compactMrz, compactNumber, fieldErrorsOf, isBirthDate, isEmail, isIdentityNumber, isPhone, personName, textOrNull } from './format';
import { nameFromStrip, type MrzReading } from './mrz';
import { CountrySelect, DuplicateList, candidatesOf } from './parts';
import { StripFromPhoto } from './StripFromPhoto';
import { StripReading } from './StripReading';
import './crm.css';

interface FormValues {
  civility: Civility | '';
  sex: Sex | '';
  first_name: string;
  last_name: string;
  first_name_ar: string;
  last_name_ar: string;
  birth_date: string;
  birth_place: string;
  nationality: string;
  cin: string;
  phone: string;
  phone2: string;
  whatsapp: string;
  email: string;
  address: string;
  city: string;
  profession: string;
  emergency_name: string;
  emergency_phone: string;
  special_needs: string;
  notes: string;
  source: string;
  marketing_consent: boolean;
  branch_id: string;
  passport_number: string;
  passport_expires_on: string;
  passport_issued_on: string;
  passport_issuing_country: string;
  passport_mrz_line1: string;
  passport_mrz_line2: string;
  passport_surname_latin: string;
  passport_given_names_latin: string;
}

type Errors = Partial<Record<keyof FormValues, string>>;

const SEX_OF_CIVILITY: Partial<Record<Civility, Sex>> = { M: 'M', MME: 'F', MLLE: 'F' };

function emptyValues(homeBranch: string | null): FormValues {
  return {
    civility: '',
    sex: '',
    first_name: '',
    last_name: '',
    first_name_ar: '',
    last_name_ar: '',
    birth_date: '',
    birth_place: '',
    nationality: 'MAR',
    cin: '',
    phone: '',
    phone2: '',
    whatsapp: '',
    email: '',
    address: '',
    city: '',
    profession: '',
    emergency_name: '',
    emergency_phone: '',
    special_needs: '',
    notes: '',
    source: '',
    marketing_consent: false,
    branch_id: homeBranch ?? '',
    passport_number: '',
    passport_expires_on: '',
    passport_issued_on: '',
    passport_issuing_country: 'MAR',
    passport_mrz_line1: '',
    passport_mrz_line2: '',
    passport_surname_latin: '',
    passport_given_names_latin: '',
  };
}

function valuesOf(person: PersonDetail): FormValues {
  return {
    ...emptyValues(null),
    civility: person.civility ?? '',
    sex: person.sex ?? '',
    first_name: person.first_name,
    last_name: person.last_name,
    first_name_ar: person.first_name_ar ?? '',
    last_name_ar: person.last_name_ar ?? '',
    birth_date: person.birth_date ?? '',
    birth_place: person.birth_place ?? '',
    nationality: (person.nationality ?? 'MAR').trim(),
    cin: person.cin ?? '',
    phone: person.phone ?? '',
    phone2: person.phone2 ?? '',
    whatsapp: person.whatsapp ?? '',
    email: person.email ?? '',
    address: person.address ?? '',
    city: person.city ?? '',
    profession: person.profession ?? '',
    emergency_name: person.emergency_name ?? '',
    emergency_phone: person.emergency_phone ?? '',
    special_needs: person.special_needs ?? '',
    notes: person.notes ?? '',
    source: person.source ?? '',
    marketing_consent: person.marketing_consent,
    branch_id: person.branch_id ?? '',
  };
}

/** The server's name for each field → the field of this form. */
const SERVER_FIELDS: Record<string, keyof FormValues> = {
  'passport.number': 'passport_number',
  'passport.expires_on': 'passport_expires_on',
  'passport.issued_on': 'passport_issued_on',
  'passport.issuing_country': 'passport_issuing_country',
  'passport.mrz_line1': 'passport_mrz_line1',
  'passport.mrz_line2': 'passport_mrz_line2',
};

/** One page for both "new" (/customers/new) and "edit" (/customers/:id/edit). */
export function CustomerFormPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const person = usePerson(id);
  const title = id === undefined ? t('crm.customers.new') : person.data ? t('crm.customer.edit_title', { name: personName(person.data) }) : t('crm.customer.edit');
  usePageTitle(title);

  return (
    <>
      <PageHeader title={title} back={id === undefined ? { to: '/customers', label: t('crm.customers.title') } : { to: `/customers/${id}`, label: t('crm.customer.back_to_file') }} />
      {id === undefined ? <CustomerForm initial={emptyValues(user.branch_id)} /> : <QueryState query={person}>{(loaded) => <CustomerForm key={loaded.id} id={loaded.id} initial={valuesOf(loaded)} />}</QueryState>}
    </>
  );
}

function CustomerForm({ id, initial }: { id?: string; initial: FormValues }) {
  const { t } = useI18n();
  const { branches } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const say = useErrorText();
  const create = useCreatePerson();
  const update = useUpdatePerson(id ?? '');
  const isNew = id === undefined;
  const saving = create.isPending || update.isPending;
  // One key for the whole life of the form: a second click or a retry never records the person twice.
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [values, setValues] = useState<FormValues>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [lookalikes, setLookalikes] = useState<DuplicateCandidate[] | null>(null);
  const [sameCin, setSameCin] = useState<DuplicateCandidate[]>([]);
  const showBranch = branches.length > 1;

  const set = <K extends keyof FormValues>(name: K, value: FormValues[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  // "Mme" says the sex, and the server refuses a contradiction: the two fields follow each other.
  const setCivility = (civility: Civility | '') => {
    const implied = civility === '' ? undefined : SEX_OF_CIVILITY[civility];
    setValues((before) => ({ ...before, civility, sex: implied ?? before.sex }));
    setErrors((before) => ({ ...before, civility: undefined, sex: undefined }));
  };
  const setSex = (sex: Sex) => {
    setValues((before) => {
      const implied = before.civility === '' ? undefined : SEX_OF_CIVILITY[before.civility];
      return { ...before, sex, civility: implied && implied !== sex ? '' : before.civility };
    });
    setErrors((before) => ({ ...before, civility: undefined, sex: undefined }));
  };

  // The strip names the person and the passport at once: both halves of the form are filled, for the user to read over.
  const fillFromStrip = (read: MrzReading) => {
    setValues((before) => {
      const impliedSex = before.civility === '' ? undefined : SEX_OF_CIVILITY[before.civility];
      return {
        ...before,
        last_name: nameFromStrip(read.surname) || before.last_name,
        first_name: nameFromStrip(read.given_names) || before.first_name,
        birth_date: read.birth_date ?? before.birth_date,
        sex: read.sex ?? before.sex,
        // A civility that says the other sex is taken off: the server refuses the contradiction.
        civility: read.sex && impliedSex && impliedSex !== read.sex ? '' : before.civility,
        nationality: /^[A-Z]{3}$/.test(read.nationality) ? read.nationality : before.nationality,
        cin: before.cin === '' && read.nationality === 'MAR' && isIdentityNumber(read.personal_number) ? read.personal_number : before.cin,
        passport_number: read.number,
        passport_expires_on: read.expires_on ?? before.passport_expires_on,
        passport_issuing_country: /^[A-Z]{3}$/.test(read.issuing_country) ? read.issuing_country : before.passport_issuing_country,
        passport_surname_latin: read.surname,
        passport_given_names_latin: read.given_names,
      };
    });
    setErrors({});
    toast.info(t('crm.strip.filled_person'));
  };

  const check = (): Errors => {
    const found: Errors = {};
    const required = t('common.field.required');
    if (values.first_name.trim() === '') found.first_name = required;
    if (values.last_name.trim() === '') found.last_name = required;
    if (values.birth_date !== '' && !isBirthDate(values.birth_date)) found.birth_date = t('crm.error.birth_date');
    if (!/^[A-Z]{3}$/.test(values.nationality)) found.nationality = t('crm.error.country');
    if (values.cin.trim() !== '' && !isIdentityNumber(values.cin)) found.cin = t('crm.error.identity_number');
    for (const name of ['phone', 'phone2', 'whatsapp', 'emergency_phone'] as const) {
      if (values[name].trim() !== '' && !isPhone(values[name])) found[name] = t('common.field.invalid_phone');
    }
    if (values.email.trim() !== '' && !isEmail(values.email)) found.email = t('common.field.invalid_email');
    if (isNew && (values.passport_number.trim() !== '' || values.passport_expires_on !== '' || values.passport_issued_on !== '')) {
      if (values.passport_number.trim() === '') found.passport_number = t('crm.error.passport_number_required');
      else if (!isIdentityNumber(values.passport_number)) found.passport_number = t('crm.error.identity_number');
      if (values.passport_expires_on === '') found.passport_expires_on = t('crm.error.passport_expiry_required');
      else if (values.passport_issued_on !== '' && values.passport_expires_on <= values.passport_issued_on) found.passport_expires_on = t('crm.error.expiry_after_issue');
      if (values.passport_issuing_country !== '' && !/^[A-Z]{3}$/.test(values.passport_issuing_country)) found.passport_issuing_country = t('crm.error.country');
    }
    if (isNew) {
      for (const name of ['passport_mrz_line1', 'passport_mrz_line2'] as const) {
        const line = compactMrz(values[name]);
        if (line !== '' && !/^[A-Z0-9<]{44}$/.test(line)) found[name] = t('crm.error.mrz');
      }
      // The strip is stored with a passport: without a number there is no passport to store it on.
      if (found.passport_number === undefined && values.passport_number.trim() === '' && (compactMrz(values.passport_mrz_line1) !== '' || compactMrz(values.passport_mrz_line2) !== '')) {
        found.passport_number = t('crm.error.passport_number_required');
      }
    }
    return found;
  };

  const body = (): PersonInput => ({
    first_name: values.first_name.trim(),
    last_name: values.last_name.trim(),
    civility: values.civility === '' ? null : values.civility,
    sex: values.sex === '' ? null : values.sex,
    first_name_ar: textOrNull(values.first_name_ar),
    last_name_ar: textOrNull(values.last_name_ar),
    birth_date: values.birth_date === '' ? null : values.birth_date,
    birth_place: textOrNull(values.birth_place),
    nationality: values.nationality,
    cin: values.cin.trim() === '' ? null : compactNumber(values.cin),
    phone: textOrNull(values.phone),
    phone2: textOrNull(values.phone2),
    whatsapp: textOrNull(values.whatsapp),
    email: textOrNull(values.email),
    address: textOrNull(values.address),
    city: textOrNull(values.city),
    profession: textOrNull(values.profession),
    emergency_name: textOrNull(values.emergency_name),
    emergency_phone: textOrNull(values.emergency_phone),
    special_needs: textOrNull(values.special_needs),
    notes: textOrNull(values.notes),
    source: textOrNull(values.source),
    marketing_consent: values.marketing_consent,
    // Without the field on screen the branch is left to the server (new: the user's own; edit: unchanged).
    ...(showBranch ? { branch_id: values.branch_id === '' ? null : values.branch_id } : {}),
  });

  const onError = (error: unknown) => {
    if (error instanceof ApiError) {
      // No connection: the customer waits on this device and is sent when it returns (the offline page lists it).
      if (error.code === 'queued_offline') {
        toast.info(t('error.queued_offline'));
        navigate('/offline');
        return;
      }
      if (error.code === 'possible_duplicate') {
        setLookalikes(candidatesOf(error.details));
        return;
      }
      // Two persons never share a CIN, whatever the user answers to the look-alikes.
      if (error.code === 'duplicate' && (error.details as { field?: unknown } | null)?.field === 'cin') {
        setLookalikes(null);
        setSameCin(candidatesOf(error.details));
        setErrors((before) => ({ ...before, cin: t('crm.error.cin_taken') }));
        return;
      }
      const mapped: Errors = {};
      for (const [path, message] of Object.entries(fieldErrorsOf(error, t))) {
        const name = SERVER_FIELDS[path] ?? (path in values ? (path as keyof FormValues) : undefined);
        if (name) mapped[name] = message;
      }
      if (Object.keys(mapped).length > 0) {
        setLookalikes(null);
        setErrors(mapped);
        setFailure(say(error));
        return;
      }
    }
    setLookalikes(null);
    setFailure(say(error));
  };

  const send = (force: boolean) => {
    setFailure(null);
    setSameCin([]);
    if (!isNew) {
      update.mutate(body(), {
        onSuccess: (saved) => {
          toast.success(t('common.saved'));
          navigate(`/customers/${saved.id}`);
        },
        onError,
      });
      return;
    }
    const input: PersonCreateInput = { ...body() };
    if (values.passport_number.trim() !== '') {
      input.passport = {
        number: compactNumber(values.passport_number),
        expires_on: values.passport_expires_on,
        issued_on: values.passport_issued_on === '' ? null : values.passport_issued_on,
        issuing_country: values.passport_issuing_country === '' ? null : values.passport_issuing_country,
        ...(compactMrz(values.passport_mrz_line1) !== '' ? { mrz_line1: compactMrz(values.passport_mrz_line1) } : {}),
        ...(compactMrz(values.passport_mrz_line2) !== '' ? { mrz_line2: compactMrz(values.passport_mrz_line2) } : {}),
        ...(values.passport_surname_latin !== '' ? { surname_latin: values.passport_surname_latin } : {}),
        ...(values.passport_given_names_latin !== '' ? { given_names_latin: values.passport_given_names_latin } : {}),
      };
    }
    if (force) input.force = true;
    create.mutate(
      { input, idempotencyKey },
      {
        onSuccess: (saved) => {
          toast.success(t('crm.customer.created', { name: personName(saved) }));
          navigate(`/customers/${saved.id}`, { replace: true });
        },
        onError,
      },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFailure(t('crm.error.check_form'));
      return;
    }
    send(false);
  };

  // A look-alike holding the same CIN cannot be overridden: the server would refuse `force`.
  const blocked = (lookalikes ?? []).some((candidate) => candidate.reasons.includes('cin'));

  return (
    <>
      <form className="bv-stack bv-stack--lg" onSubmit={submit} noValidate>
        {failure ? (
          <Alert tone="danger" onDismiss={() => setFailure(null)}>
            {failure}
          </Alert>
        ) : null}

        <Card title={t('crm.customer.section.identity')}>
          <FormGrid columns={2}>
            <Field label={t('crm.field.civility')} error={errors.civility}>
              <Select<Civility> value={values.civility} onChange={setCivility} placeholder={t('crm.civility.none')} options={CIVILITIES.map((value) => ({ value, label: t(`crm.civility.${value}`) }))} />
            </Field>
            <Field label={t('crm.field.sex')} error={errors.sex} hint={t('crm.hint.sex')} group>
              <Segmented<Sex> value={values.sex === '' ? null : values.sex} onChange={setSex} options={SEXES.map((value) => ({ value, label: t(`crm.sex.${value}`) }))} />
            </Field>
            <Field label={t('crm.field.first_name')} error={errors.first_name} required>
              <Input name="first_name" value={values.first_name} onValueChange={(value) => set('first_name', value)} maxLength={100} autoComplete="off" autoFocus={isNew} />
            </Field>
            <Field label={t('crm.field.last_name')} error={errors.last_name} required hint={t('crm.hint.latin_name')}>
              <Input name="last_name" value={values.last_name} onValueChange={(value) => set('last_name', value)} maxLength={100} autoComplete="off" />
            </Field>
            <Field label={t('crm.field.first_name_ar')} error={errors.first_name_ar}>
              <Input name="first_name_ar" lang="ar" dir="rtl" value={values.first_name_ar} onValueChange={(value) => set('first_name_ar', value)} maxLength={100} autoComplete="off" />
            </Field>
            <Field label={t('crm.field.last_name_ar')} error={errors.last_name_ar}>
              <Input name="last_name_ar" lang="ar" dir="rtl" value={values.last_name_ar} onValueChange={(value) => set('last_name_ar', value)} maxLength={100} autoComplete="off" />
            </Field>
            <Field label={t('crm.field.birth_date')} error={errors.birth_date}>
              <DateInput name="birth_date" value={values.birth_date} onChange={(day) => set('birth_date', day)} min="1900-01-01" max={todayIso()} />
            </Field>
            <Field label={t('crm.field.birth_place')} error={errors.birth_place}>
              <Input name="birth_place" value={values.birth_place} onValueChange={(value) => set('birth_place', value)} maxLength={120} />
            </Field>
            <Field label={t('crm.field.nationality')} error={errors.nationality} required>
              <CountrySelect value={values.nationality} onChange={(code) => set('nationality', code)} />
            </Field>
            <Field label={t('crm.field.cin')} error={errors.cin} hint={t('crm.hint.cin')}>
              <Input name="cin" dir="ltr" value={values.cin} onValueChange={(value) => set('cin', value)} maxLength={40} autoComplete="off" autoCapitalize="characters" />
            </Field>
            <Field label={t('crm.field.profession')} error={errors.profession}>
              <Input name="profession" value={values.profession} onValueChange={(value) => set('profession', value)} maxLength={120} />
            </Field>
          </FormGrid>
          {sameCin.length > 0 ? (
            <Alert tone="warn" title={t('crm.error.cin_taken')}>
              <DuplicateList
                candidates={sameCin}
                action={(candidate) => (
                  <Button size="sm" icon="user" to={`/customers/${candidate.id}`}>
                    {t('crm.duplicate.open')}
                  </Button>
                )}
              />
            </Alert>
          ) : null}
        </Card>

        {isNew ? (
          <Card title={t('crm.customer.section.passport')} subtitle={t('crm.customer.section.passport_hint')}>
            <FormGrid columns={2}>
              <Field label={t('crm.field.passport_number')} error={errors.passport_number}>
                <Input name="passport_number" dir="ltr" value={values.passport_number} onValueChange={(value) => set('passport_number', value)} maxLength={40} autoComplete="off" autoCapitalize="characters" />
              </Field>
              <Field label={t('crm.field.expires_on')} error={errors.passport_expires_on}>
                <DateInput name="passport_expires_on" value={values.passport_expires_on} onChange={(day) => set('passport_expires_on', day)} />
              </Field>
              <Field label={t('crm.field.issued_on')} error={errors.passport_issued_on}>
                <DateInput name="passport_issued_on" value={values.passport_issued_on} onChange={(day) => set('passport_issued_on', day)} max={todayIso()} />
              </Field>
              <Field label={t('crm.field.issuing_country')} error={errors.passport_issuing_country}>
                <CountrySelect optional value={values.passport_issuing_country} onChange={(code) => set('passport_issuing_country', code)} />
              </Field>
              <div className="bv-span-full">
                <StripFromPhoto
                  onRead={(line1, line2) => {
                    set('passport_mrz_line1', line1);
                    set('passport_mrz_line2', line2);
                  }}
                />
              </div>
              <Field label={t('crm.document.mrz_line1')} error={errors.passport_mrz_line1} hint={t('crm.strip.type_hint')} span="full">
                <Input name="passport_mrz_line1" dir="ltr" value={values.passport_mrz_line1} onValueChange={(value) => set('passport_mrz_line1', value.toUpperCase())} maxLength={60} autoComplete="off" spellCheck={false} />
              </Field>
              <Field label={t('crm.document.mrz_line2')} error={errors.passport_mrz_line2} span="full">
                <Input name="passport_mrz_line2" dir="ltr" value={values.passport_mrz_line2} onValueChange={(value) => set('passport_mrz_line2', value.toUpperCase())} maxLength={60} autoComplete="off" spellCheck={false} />
              </Field>
              <div className="bv-span-full">
                <StripReading line1={values.passport_mrz_line1} line2={values.passport_mrz_line2} onFill={fillFromStrip} />
              </div>
            </FormGrid>
          </Card>
        ) : null}

        <Card title={t('crm.customer.section.contact')}>
          <FormGrid columns={2}>
            <Field label={t('common.phone')} error={errors.phone} hint={t('crm.hint.phone')}>
              <Input name="phone" type="tel" dir="ltr" value={values.phone} onValueChange={(value) => set('phone', value)} maxLength={40} autoComplete="off" />
            </Field>
            <Field label={t('crm.field.phone2')} error={errors.phone2}>
              <Input name="phone2" type="tel" dir="ltr" value={values.phone2} onValueChange={(value) => set('phone2', value)} maxLength={40} autoComplete="off" />
            </Field>
            <Field label={t('crm.field.whatsapp')} error={errors.whatsapp}>
              <Input name="whatsapp" type="tel" dir="ltr" value={values.whatsapp} onValueChange={(value) => set('whatsapp', value)} maxLength={40} autoComplete="off" />
            </Field>
            <Field label={t('common.email')} error={errors.email}>
              <Input name="email" type="email" dir="ltr" value={values.email} onValueChange={(value) => set('email', value)} maxLength={200} autoComplete="off" />
            </Field>
            <Field label={t('common.address')} error={errors.address} span="full">
              <Input name="address" value={values.address} onValueChange={(value) => set('address', value)} maxLength={300} />
            </Field>
            <Field label={t('common.city')} error={errors.city}>
              <Input name="city" value={values.city} onValueChange={(value) => set('city', value)} maxLength={100} />
            </Field>
            <Field label={t('crm.field.emergency_name')} error={errors.emergency_name}>
              <Input name="emergency_name" value={values.emergency_name} onValueChange={(value) => set('emergency_name', value)} maxLength={120} />
            </Field>
            <Field label={t('crm.field.emergency_phone')} error={errors.emergency_phone}>
              <Input name="emergency_phone" type="tel" dir="ltr" value={values.emergency_phone} onValueChange={(value) => set('emergency_phone', value)} maxLength={40} autoComplete="off" />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('crm.customer.section.follow_up')}>
          <FormGrid columns={2}>
            <Field label={t('crm.field.source')} error={errors.source} hint={t('crm.hint.source')}>
              <Input name="source" value={values.source} onValueChange={(value) => set('source', value)} maxLength={60} />
            </Field>
            {showBranch ? (
              <Field label={t('common.branch')} error={errors.branch_id}>
                <Select value={values.branch_id} onChange={(value) => set('branch_id', value)} placeholder={t('crm.branch.none')} options={branches.map((branch) => ({ value: branch.id, label: branch.name }))} />
              </Field>
            ) : null}
            <Field label={t('crm.field.special_needs')} error={errors.special_needs} hint={t('crm.hint.special_needs')} span="full">
              <Textarea name="special_needs" value={values.special_needs} onValueChange={(value) => set('special_needs', value)} maxLength={1000} rows={2} />
            </Field>
            <Field label={t('common.notes')} error={errors.notes} span="full">
              <Textarea name="notes" value={values.notes} onValueChange={(value) => set('notes', value)} maxLength={2000} />
            </Field>
            <Field label={t('crm.field.marketing_consent')} group span="full">
              <Switch checked={values.marketing_consent} onChange={(checked) => set('marketing_consent', checked)} label={t('crm.consent.label')} description={t('crm.consent.hint')} />
            </Field>
          </FormGrid>
        </Card>

        <div className="bv-row bv-row--end">
          <Button variant="ghost" to={isNew ? '/customers' : `/customers/${id}`}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" icon="save" loading={saving}>
            {t(isNew ? 'crm.customer.create' : 'common.save')}
          </Button>
        </div>
      </form>

      <Modal
        open={lookalikes !== null}
        onClose={() => setLookalikes(null)}
        size="lg"
        dismissable={!saving}
        title={t('crm.duplicate.title')}
        description={t(blocked ? 'crm.duplicate.text_blocked' : 'crm.duplicate.text')}
        footer={
          <>
            <Button onClick={() => setLookalikes(null)} disabled={saving}>
              {t('crm.duplicate.back')}
            </Button>
            {blocked ? null : (
              <Button variant="danger" icon="user-add" loading={saving} onClick={() => send(true)}>
                {t('crm.duplicate.force')}
              </Button>
            )}
          </>
        }
      >
        <DuplicateList
          candidates={lookalikes ?? []}
          action={(candidate) => (
            <Button size="sm" icon="user" to={`/customers/${candidate.id}`}>
              {t('crm.duplicate.open')}
            </Button>
          )}
        />
      </Modal>
    </>
  );
}
