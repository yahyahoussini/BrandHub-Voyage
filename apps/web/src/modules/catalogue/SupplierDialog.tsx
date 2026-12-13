// The form that creates or changes a supplier, with exactly the fields POST and PATCH /suppliers take.
import { useState, type FormEvent } from 'react';
import { SUPPLIER_KINDS, type SupplierKind } from '@voyage/shared';
import { Alert, Button, Field, FormGrid, Input, Modal, Select, Textarea, enumKey, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useSupplierWrites, type Supplier, type SupplierInput } from './data';
import { COUNTRY_PATTERN, EMAIL_PATTERN, IATA_PATTERN, PHONE_PATTERN, currencyOptions, fieldErrorsOf, orNull, useSay } from './lib';

export interface SupplierDialogProps {
  /** The supplier to change; null to create one. */
  supplier: Supplier | null;
  onClose: () => void;
  onSaved?: (supplier: Supplier) => void;
}

export function SupplierDialog({ supplier, onClose, onSaved }: SupplierDialogProps) {
  const { t } = useI18n();
  const { agency } = useAuth();
  const toast = useToast();
  const say = useSay();
  const { save } = useSupplierWrites();
  const [kind, setKind] = useState<SupplierKind | ''>(supplier?.kind ?? '');
  const [name, setName] = useState(supplier?.name ?? '');
  const [legalName, setLegalName] = useState(supplier?.legal_name ?? '');
  const [country, setCountry] = useState(supplier?.country ?? '');
  const [city, setCity] = useState(supplier?.city ?? '');
  const [contactName, setContactName] = useState(supplier?.contact_name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [email, setEmail] = useState(supplier?.email ?? '');
  const [iata, setIata] = useState(supplier?.iata_code ?? '');
  const [licence, setLicence] = useState(supplier?.licence_no ?? '');
  const [currency, setCurrency] = useState(supplier?.default_currency ?? agency.default_currency);
  const [paymentTerms, setPaymentTerms] = useState(supplier?.payment_terms ?? '');
  const [bankDetails, setBankDetails] = useState(supplier?.bank_details ?? '');
  const [notes, setNotes] = useState(supplier?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  // Bank details are edited only where the endpoint showed them (always on creation: there is nothing to hide yet).
  const withBank = supplier === null || 'bank_details' in supplier;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (kind === '') found.kind = t('common.field.required');
    if (name.trim() === '') found.name = t('common.field.required');
    if (country.trim() !== '' && !COUNTRY_PATTERN.test(country.trim())) found.country = t('catalogue.field.country_invalid');
    if (phone.trim() !== '' && !PHONE_PATTERN.test(phone.trim())) found.phone = t('common.field.invalid_phone');
    if (email.trim() !== '' && !EMAIL_PATTERN.test(email.trim())) found.email = t('common.field.invalid_email');
    if (iata.trim() !== '' && !IATA_PATTERN.test(iata.trim())) found.iata_code = t('catalogue.supplier.iata_invalid');
    setErrors(found);
    if (kind === '' || Object.keys(found).length > 0) return;
    setFailure('');

    const whole: SupplierInput = {
      kind,
      name: name.trim(),
      legal_name: orNull(legalName),
      country: country.trim() === '' ? null : country.trim().toUpperCase(),
      city: orNull(city),
      contact_name: orNull(contactName),
      phone: orNull(phone),
      email: email.trim() === '' ? null : email.trim().toLowerCase(),
      iata_code: iata.trim() === '' ? null : iata.trim().toUpperCase(),
      licence_no: orNull(licence),
      default_currency: currency,
      payment_terms: orNull(paymentTerms),
      bank_details: orNull(bankDetails),
      notes: orNull(notes),
    };
    let input: Partial<SupplierInput> = whole;
    if (supplier) {
      // A change sends only what changed, so a field the user did not touch is never overwritten.
      const before: Partial<Record<keyof SupplierInput, unknown>> = supplier;
      input = Object.fromEntries(Object.entries(whole).filter(([key, value]) => (key !== 'bank_details' || withBank) && value !== (before[key as keyof SupplierInput] ?? null)));
      if (Object.keys(input).length === 0) {
        onClose();
        return;
      }
    }
    save.mutate(
      { id: supplier?.id, input },
      {
        onSuccess: (saved) => {
          toast.success(supplier ? t('common.saved') : t('catalogue.supplier.created', { name: saved.name }));
          onSaved?.(saved);
          onClose();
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
      dismissable={!save.isPending}
      size="lg"
      title={supplier ? t('catalogue.supplier.edit') : t('catalogue.supplier.new')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="catalogue-supplier" icon="save" loading={save.isPending}>
            {supplier ? t('common.save') : t('catalogue.supplier.create')}
          </Button>
        </>
      }
    >
      <form id="catalogue-supplier" className="bv-stack" onSubmit={submit} noValidate aria-label={supplier ? t('catalogue.supplier.edit') : t('catalogue.supplier.new')}>
        <FormGrid columns={2}>
          <Field label={t('common.type')} error={errors.kind} required>
            <Select<SupplierKind> value={kind} onChange={setKind} placeholder={t('catalogue.choose')} options={SUPPLIER_KINDS.map((value) => ({ value, label: t(enumKey('supplier_kind', value)) }))} data-autofocus />
          </Field>
          <Field label={t('common.name')} error={errors.name} required>
            <Input value={name} onValueChange={setName} maxLength={200} />
          </Field>
          <Field label={t('catalogue.supplier.legal_name')} error={errors.legal_name}>
            <Input value={legalName} onValueChange={setLegalName} maxLength={2000} />
          </Field>
          <Field label={t('catalogue.supplier.licence_no')} hint={t('catalogue.supplier.licence_hint')} error={errors.licence_no}>
            <Input value={licence} onValueChange={setLicence} maxLength={2000} dir="ltr" />
          </Field>
          <Field label={t('common.city')} error={errors.city}>
            <Input value={city} onValueChange={setCity} maxLength={2000} />
          </Field>
          <Field label={t('common.country')} hint={t('catalogue.field.country_hint')} error={errors.country}>
            <Input value={country} onValueChange={(text) => setCountry(text.toUpperCase())} maxLength={2} dir="ltr" autoCapitalize="characters" spellCheck={false} />
          </Field>
          <Field label={t('catalogue.supplier.iata_code')} hint={t('catalogue.supplier.iata_hint')} error={errors.iata_code}>
            <Input value={iata} onValueChange={(text) => setIata(text.toUpperCase())} maxLength={8} dir="ltr" autoCapitalize="characters" spellCheck={false} />
          </Field>
          <Field label={t('catalogue.supplier.default_currency')} hint={t('catalogue.supplier.currency_hint')} error={errors.default_currency}>
            <Select value={currency} onChange={(code) => setCurrency(code === '' ? currency : code)} options={currencyOptions(supplier?.default_currency, agency.default_currency)} />
          </Field>
        </FormGrid>

        <fieldset className="catalogue-fieldset">
          <legend>{t('catalogue.supplier.contact')}</legend>
          <FormGrid columns={3}>
            <Field label={t('catalogue.supplier.contact_name')} error={errors.contact_name}>
              <Input value={contactName} onValueChange={setContactName} maxLength={2000} autoComplete="off" />
            </Field>
            <Field label={t('common.phone')} error={errors.phone}>
              <Input value={phone} onValueChange={setPhone} maxLength={30} type="tel" dir="ltr" autoComplete="off" />
            </Field>
            <Field label={t('common.email')} error={errors.email}>
              <Input value={email} onValueChange={setEmail} maxLength={200} type="email" dir="ltr" autoComplete="off" />
            </Field>
          </FormGrid>
        </fieldset>

        <FormGrid columns={2}>
          <Field label={t('catalogue.supplier.payment_terms')} hint={t('catalogue.supplier.payment_terms_hint')} error={errors.payment_terms}>
            <Textarea value={paymentTerms} onValueChange={setPaymentTerms} maxLength={2000} rows={3} />
          </Field>
          {withBank ? (
            <Field label={t('catalogue.supplier.bank_details')} hint={t('catalogue.supplier.bank_details_hint')} error={errors.bank_details}>
              <Textarea value={bankDetails} onValueChange={setBankDetails} maxLength={2000} rows={3} dir="auto" />
            </Field>
          ) : null}
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} onValueChange={setNotes} maxLength={2000} rows={2} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
