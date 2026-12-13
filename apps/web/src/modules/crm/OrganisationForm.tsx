// The form of an organisation, in a dialog: used to create one from the list and to edit one from its page.
import { useId, useState, type FormEvent } from 'react';
import { Alert, Button, Field, FormGrid, Input, Modal, Select, Textarea, newIdempotencyKey, useErrorText, useToast } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { fieldErrorsOf, isEmail, isPhone, textOrNull } from './format';
import { ORGANISATION_KINDS, useSaveOrganisation, type OrganisationDetail, type OrganisationInput, type OrganisationKind } from './organisationsData';

type Values = Record<Exclude<keyof OrganisationInput, 'kind'>, string> & { kind: OrganisationKind };
type Errors = Partial<Record<keyof Values, string>>;

function valuesOf(organisation: OrganisationDetail | null): Values {
  return {
    name: organisation?.name ?? '',
    kind: organisation?.kind ?? 'company',
    ice: organisation?.ice ?? '',
    rc: organisation?.rc ?? '',
    if_no: organisation?.if_no ?? '',
    address: organisation?.address ?? '',
    city: organisation?.city ?? '',
    contact_name: organisation?.contact_name ?? '',
    phone: organisation?.phone ?? '',
    email: organisation?.email ?? '',
    notes: organisation?.notes ?? '',
  };
}

export function OrganisationForm({ organisation, onClose, onSaved }: { organisation: OrganisationDetail | null; onClose: () => void; onSaved: (saved: OrganisationDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const save = useSaveOrganisation(organisation?.id);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [values, setValues] = useState<Values>(() => valuesOf(organisation));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);

  const set = <K extends keyof Values>(name: K, value: Values[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (values.name.trim() === '') found.name = t('common.field.required');
    if (values.ice.trim() !== '' && !/^\d{15}$/.test(values.ice.replace(/\s/g, ''))) found.ice = t('crm.organisation.error.ice');
    if (values.phone.trim() !== '' && !isPhone(values.phone)) found.phone = t('common.field.invalid_phone');
    if (values.email.trim() !== '' && !isEmail(values.email)) found.email = t('common.field.invalid_email');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;

    const input: OrganisationInput = {
      name: values.name.trim(),
      kind: values.kind,
      ice: values.ice.trim() === '' ? null : values.ice.replace(/\s/g, ''),
      rc: textOrNull(values.rc),
      if_no: textOrNull(values.if_no),
      address: textOrNull(values.address),
      city: textOrNull(values.city),
      contact_name: textOrNull(values.contact_name),
      phone: textOrNull(values.phone),
      email: textOrNull(values.email),
      notes: textOrNull(values.notes),
    };
    save.mutate(
      { input, idempotencyKey },
      {
        onSuccess: (saved) => {
          toast.success(t(organisation ? 'common.saved' : 'crm.organisation.created', { name: saved.name }));
          onSaved(saved);
        },
        onError: (error) => {
          const mapped: Errors = {};
          for (const [path, message] of Object.entries(fieldErrorsOf(error, t))) if (path in values) mapped[path as keyof Values] = path === 'ice' ? t('crm.organisation.error.ice') : message;
          setErrors(mapped);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      dismissable={!save.isPending}
      title={organisation ? t('crm.organisation.edit_title', { name: organisation.name }) : t('crm.organisations.new')}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('common.name')} error={errors.name} required>
            <Input name="name" data-autofocus value={values.name} onValueChange={(value) => set('name', value)} maxLength={200} autoComplete="off" />
          </Field>
          <Field label={t('common.type')} error={errors.kind}>
            <Select<OrganisationKind> value={values.kind} onChange={(kind) => kind !== '' && set('kind', kind)} options={ORGANISATION_KINDS.map((value) => ({ value, label: t(`crm.organisation.kind.${value}`) }))} />
          </Field>
          <Field label={t('crm.organisation.ice')} error={errors.ice} hint={t('crm.organisation.ice_hint')}>
            <Input name="ice" dir="ltr" inputMode="numeric" value={values.ice} onValueChange={(value) => set('ice', value)} maxLength={20} autoComplete="off" />
          </Field>
          <Field label={t('crm.organisation.rc')} error={errors.rc}>
            <Input name="rc" dir="ltr" value={values.rc} onValueChange={(value) => set('rc', value)} maxLength={60} autoComplete="off" />
          </Field>
          <Field label={t('crm.organisation.if_no')} error={errors.if_no}>
            <Input name="if_no" dir="ltr" value={values.if_no} onValueChange={(value) => set('if_no', value)} maxLength={60} autoComplete="off" />
          </Field>
          <Field label={t('common.city')} error={errors.city}>
            <Input name="city" value={values.city} onValueChange={(value) => set('city', value)} maxLength={100} />
          </Field>
          <Field label={t('common.address')} error={errors.address} span="full">
            <Input name="address" value={values.address} onValueChange={(value) => set('address', value)} maxLength={300} />
          </Field>
          <Field label={t('crm.organisation.contact_name')} error={errors.contact_name} hint={t('crm.organisation.contact_hint')}>
            <Input name="contact_name" value={values.contact_name} onValueChange={(value) => set('contact_name', value)} maxLength={120} />
          </Field>
          <Field label={t('common.phone')} error={errors.phone}>
            <Input name="phone" type="tel" dir="ltr" value={values.phone} onValueChange={(value) => set('phone', value)} maxLength={30} />
          </Field>
          <Field label={t('common.email')} error={errors.email}>
            <Input name="email" type="email" dir="ltr" value={values.email} onValueChange={(value) => set('email', value)} maxLength={200} autoCapitalize="none" />
          </Field>
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea name="notes" value={values.notes} onValueChange={(value) => set('notes', value)} maxLength={2000} rows={3} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
