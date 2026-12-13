// Opening an agency's account. The owner's temporary password is answered once by the server: it is shown in a
// window that only its own button closes, then forgotten.
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, ApiError, Button, Card, Field, FormGrid, Input, PageHeader, Select, useI18n, useToast } from '@voyage/ui';
import { OneTimeSecretDialog } from '../../components/OneTimeSecret';
import { api } from '../../core/api';
import { useChanged } from '../../core/changed';
import { conflictField, useSay } from '../../core/errors';
import { EMAIL_SHAPE, NAME_MAX, NAME_MIN, orNull } from '../../core/forms';
import { usePageTitle } from '../../core/title';
import { usePlans } from '../plans/data';
import { LICENCE_TYPES, type CreatedAgency, type LicenceType } from './data';
import { SLUG_SHAPE, slugFrom } from './identity';

type FieldName = 'trade_name' | 'legal_name' | 'slug' | 'city' | 'phone' | 'email' | 'licence_no' | 'owner_full_name' | 'owner_email' | 'trial_days';
const ORDER: readonly FieldName[] = ['trade_name', 'legal_name', 'slug', 'city', 'phone', 'email', 'licence_no', 'owner_full_name', 'owner_email', 'trial_days'];
type Problems = Partial<Record<FieldName, string>>;

const DEFAULT_TRIAL_DAYS = '14';

export function AgencyCreatePage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const changed = useChanged();
  const toast = useToast();
  const say = useSay();
  const plans = usePlans();
  const [values, setValues] = useState<Record<FieldName, string>>({
    trade_name: '',
    legal_name: '',
    slug: '',
    city: '',
    phone: '',
    email: '',
    licence_no: '',
    owner_full_name: '',
    owner_email: '',
    trial_days: DEFAULT_TRIAL_DAYS,
  });
  const [licenceType, setLicenceType] = useState<LicenceType | ''>('');
  const [planId, setPlanId] = useState('');
  /** Until the person writes an identifier themselves, it follows the trade name. */
  const [slugTyped, setSlugTyped] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedAgency | null>(null);
  const form = useRef<HTMLFormElement>(null);
  usePageTitle(t('agencies.create.title'));

  const set = (name: FieldName) => (value: string) => {
    setValues((before) => {
      const next = { ...before, [name]: value };
      if (name === 'trade_name' && !slugTyped) next.slug = slugFrom(value);
      return next;
    });
    setProblems((before) => ({ ...before, [name]: undefined, ...(name === 'trade_name' && !slugTyped ? { slug: undefined } : {}) }));
  };

  const check = (): Problems => {
    const found: Problems = {};
    const ownerName = values.owner_full_name.trim();
    const ownerEmail = values.owner_email.trim();
    const email = values.email.trim();
    if (values.trade_name.trim() === '') found.trade_name = 'agencies.error.trade_name';
    if (values.legal_name.trim() === '') found.legal_name = 'agencies.error.legal_name';
    if (!SLUG_SHAPE.test(values.slug.trim())) found.slug = 'agencies.error.slug';
    if (email !== '' && !EMAIL_SHAPE.test(email)) found.email = 'console.email_invalid';
    if (ownerName.length < NAME_MIN || ownerName.length > NAME_MAX) found.owner_full_name = 'console.name_invalid';
    if (ownerEmail === '') found.owner_email = 'console.email_required';
    else if (!EMAIL_SHAPE.test(ownerEmail)) found.owner_email = 'console.email_invalid';
    if (planId !== '' && !/^(?:\d|[1-9]\d|[12]\d\d|3[0-5]\d|36[0-5])$/.test(values.trial_days.trim())) found.trial_days = 'agencies.error.trial_days';
    return found;
  };

  const show = (found: Problems) => {
    setProblems(found);
    const first = ORDER.find((name) => found[name]);
    if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = check();
    show(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const answer = await api.post<CreatedAgency>('/agencies', {
        slug: values.slug.trim(),
        legal_name: values.legal_name.trim(),
        trade_name: values.trade_name.trim(),
        city: orNull(values.city),
        phone: orNull(values.phone),
        email: orNull(values.email),
        licence_type: licenceType === '' ? null : licenceType,
        licence_no: orNull(values.licence_no),
        owner_email: values.owner_email.trim(),
        owner_full_name: values.owner_full_name.trim(),
        ...(planId === '' ? {} : { plan_id: planId, trial_days: Number(values.trial_days.trim()) }),
      });
      changed();
      setCreated(answer);
    } catch (error) {
      const taken = conflictField(error);
      if (taken === 'slug') show({ slug: 'agencies.error.slug_taken' });
      else if (taken === 'owner_email') show({ owner_email: 'agencies.error.owner_email_taken' });
      else if (error instanceof ApiError && error.fieldErrors && ORDER.some((name) => error.fieldErrors?.[name])) {
        // The server found a value the form let through: said under the field, in the server's words.
        const fromServer: Problems = {};
        for (const name of ORDER) if (error.fieldErrors[name]) fromServer[name] = error.fieldErrors[name];
        show(fromServer);
      } else setFailure(error);
    } finally {
      setBusy(false);
    }
  };

  /** A problem is a dictionary key (the form's own checks) or, from the server, a sentence. */
  const text = (name: FieldName) => {
    const problem = problems[name];
    return problem ? t(problem) : undefined;
  };

  const activePlans = (plans.data ?? []).filter((plan) => plan.is_active);

  return (
    <div className="bv-stack bv-stack--lg con-narrow">
      <PageHeader title={t('agencies.create.title')} subtitle={t('agencies.create.subtitle')} back={{ to: '/agencies', label: t('agencies.title') }} />
      <form ref={form} className="bv-stack bv-stack--lg" onSubmit={submit} noValidate>
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}

        <Card title={t('agencies.create.section.agency')}>
          <FormGrid columns={2}>
            <Field label={t('agencies.field.trade_name')} error={text('trade_name')} required>
              <Input name="trade_name" maxLength={200} value={values.trade_name} onValueChange={set('trade_name')} autoFocus />
            </Field>
            <Field label={t('agencies.field.legal_name')} error={text('legal_name')} required>
              <Input name="legal_name" maxLength={200} value={values.legal_name} onValueChange={set('legal_name')} />
            </Field>
            <Field label={t('agencies.field.slug')} hint={t('agencies.field.slug_hint')} error={text('slug')} required span="full">
              <Input
                name="slug"
                dir="ltr"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={50}
                value={values.slug}
                onValueChange={(value) => {
                  setSlugTyped(true);
                  set('slug')(value.toLowerCase());
                }}
              />
            </Field>
            <Field label={t('common.city')} error={text('city')}>
              <Input name="city" maxLength={120} value={values.city} onValueChange={set('city')} />
            </Field>
            <Field label={t('common.phone')} error={text('phone')}>
              <Input name="phone" type="tel" dir="ltr" maxLength={40} value={values.phone} onValueChange={set('phone')} />
            </Field>
            <Field label={t('agencies.field.agency_email')} error={text('email')}>
              <Input name="email" type="email" dir="ltr" autoCapitalize="none" spellCheck={false} maxLength={200} value={values.email} onValueChange={set('email')} />
            </Field>
            <Field label={t('agencies.field.licence_type')}>
              <Select<LicenceType>
                name="licence_type"
                value={licenceType}
                onChange={setLicenceType}
                placeholder={t('agencies.field.licence_none')}
                options={LICENCE_TYPES.map((value) => ({ value, label: t(`agencies.field.licence.${value}`) }))}
              />
            </Field>
            <Field label={t('agencies.field.licence_no')} error={text('licence_no')}>
              <Input name="licence_no" dir="ltr" maxLength={60} value={values.licence_no} onValueChange={set('licence_no')} />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('agencies.create.section.owner')} subtitle={t('agencies.create.section.owner_text')}>
          <FormGrid columns={2}>
            <Field label={t('agencies.field.owner_name')} error={text('owner_full_name')} required>
              <Input name="owner_full_name" maxLength={NAME_MAX} value={values.owner_full_name} onValueChange={set('owner_full_name')} />
            </Field>
            <Field label={t('agencies.field.owner_email')} hint={t('agencies.field.owner_email_hint')} error={text('owner_email')} required>
              <Input name="owner_email" type="email" dir="ltr" autoCapitalize="none" spellCheck={false} maxLength={200} value={values.owner_email} onValueChange={set('owner_email')} />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('agencies.create.section.plan')}>
          <FormGrid columns={2}>
            <Field label={t('agencies.field.plan')}>
              <Select<string>
                name="plan_id"
                value={planId}
                onChange={setPlanId}
                placeholder={t('agencies.field.plan_none')}
                options={activePlans.map((plan) => ({ value: plan.id, label: plan.name }))}
              />
            </Field>
            {planId !== '' ? (
              <Field label={t('agencies.field.trial_days')} hint={t('agencies.field.trial_hint')} error={text('trial_days')} required>
                <Input name="trial_days" dir="ltr" inputMode="numeric" maxLength={3} value={values.trial_days} onValueChange={set('trial_days')} />
              </Field>
            ) : null}
          </FormGrid>
          {plans.isError ? <p className="con-card-note bv-muted">{say(plans.error)}</p> : planId === '' ? <p className="con-card-note bv-muted">{t('agencies.create.no_plan_note')}</p> : null}
        </Card>

        <div className="bv-row bv-row--end">
          <Button to="/agencies">
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" icon="add" loading={busy}>
            {t('agencies.create.submit')}
          </Button>
        </div>
      </form>

      <OneTimeSecretDialog
        title={t('agencies.secret.owner_title')}
        secret={created ? { name: created.owner.full_name, email: created.owner.email, password: created.temporary_password, signInUrl: created.sign_in_url } : null}
        onClose={() => {
          if (!created) return;
          // Leaving the page drops the answer, and the password with it.
          toast.success(t('agencies.create.done', { name: created.trade_name }));
          navigate(`/agencies/${created.id}`, { replace: true });
        }}
      />
    </div>
  );
}
