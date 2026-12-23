// The form of a lead, in a dialog: "new lead" from the list (or from a customer's file) and "edit" from the lead's page.
import { useId, useState, type FormEvent } from 'react';
import { LEAD_SOURCES, type LeadSource } from '@voyage/shared';
import { Alert, Button, Field, FormGrid, Input, Modal, MoneyInput, Select, Textarea, enumKey, newIdempotencyKey, todayIso, useErrorText, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import type { Person } from './data';
import { fieldErrorsOf, fromInstant, isPhone, personName, textOrNull, toInstant } from './format';
import { ColleagueSelect, DateTimeField, DeparturePicker } from './leadParts';
import { INTEREST_KINDS, useCreateLead, useUpdateLead, type DepartureOption, type InterestKind, type Lead, type LeadInput } from './leadsData';
import { PersonPicker } from './parts';

interface Values {
  person: Person | null;
  full_name: string;
  phone: string;
  interest_kind: InterestKind | '';
  interest_detail: string;
  departure: DepartureOption | null;
  pax_count: string;
  budget_minor: number | null;
  source: LeadSource;
  assigned_to: string;
  next_day: string;
  next_time: string;
  notes: string;
  branch_id: string;
}

type Errors = Partial<Record<keyof Values | 'next_action_at', string>>;

function valuesOf(lead: Lead | null, person: Person | null, userId: string, branchId: string | null): Values {
  const next = fromInstant(lead?.next_action_at);
  return {
    person,
    full_name: lead?.full_name ?? (person ? personName(person) : ''),
    phone: lead?.phone ?? person?.phone ?? '',
    interest_kind: lead?.interest_kind ?? '',
    interest_detail: lead?.interest_detail ?? '',
    departure: lead?.departure_id ? { id: lead.departure_id, code: lead.departure_code ?? '', title: lead.departure_title ?? '', title_ar: lead.departure_title_ar, departs_on: lead.departure_departs_on } : null,
    pax_count: lead?.pax_count ? String(lead.pax_count) : '',
    budget_minor: lead?.budget_minor ?? null,
    source: lead?.source ?? 'walk_in',
    assigned_to: lead ? (lead.assigned_to ?? '') : userId,
    next_day: next.day,
    next_time: next.time,
    notes: lead?.notes ?? '',
    branch_id: lead ? (lead.branch_id ?? '') : (branchId ?? ''),
  };
}

/**
 * `lead`: the lead to edit, or null for a new one. `person`: the customer a new lead is opened for (from their file).
 * The customer a lead is linked to is not changed here: that is "convert" on the lead's page.
 */
export function LeadForm({ lead, person = null, onClose, onSaved }: { lead: Lead | null; person?: Person | null; onClose: () => void; onSaved: (saved: Lead) => void }) {
  const { t } = useI18n();
  const { user, agency, branches, can } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const formId = useId();
  const create = useCreateLead();
  const update = useUpdateLead(lead?.id ?? '');
  const saving = create.isPending || update.isPending;
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [values, setValues] = useState<Values>(() => valuesOf(lead, person, user.id, user.branch_id));
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [budgetInvalid, setBudgetInvalid] = useState(false);
  const isNew = lead === null;
  const showBranch = branches.length > 1;

  const set = <K extends keyof Values>(name: K, value: Values[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: undefined }));
  };

  // Choosing a known customer fills what is still empty; what was typed is kept.
  const setPerson = (next: Person | null) => {
    setValues((before) => ({ ...before, person: next, full_name: next && before.full_name.trim() === '' ? personName(next) : before.full_name, phone: next && before.phone.trim() === '' ? (next.phone ?? '') : before.phone }));
    setErrors((before) => ({ ...before, person: undefined, full_name: undefined, phone: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (values.full_name.trim() === '') found.full_name = t('common.field.required');
    // A name alone cannot be called back: the server asks for a phone unless the lead is a known customer.
    if (values.phone.trim() === '' && !values.person && !lead?.person_id) found.phone = t('crm.lead.error.phone_required');
    else if (values.phone.trim() !== '' && !isPhone(values.phone)) found.phone = t('common.field.invalid_phone');
    const pax = values.pax_count.trim() === '' ? null : Number(values.pax_count);
    if (pax !== null && (!Number.isInteger(pax) || pax < 1 || pax > 1000)) found.pax_count = t('crm.lead.error.pax_count');
    if (budgetInvalid) found.budget_minor = t('common.field.invalid_amount');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;

    const input: LeadInput = {
      full_name: values.full_name.trim(),
      phone: textOrNull(values.phone),
      interest_kind: values.interest_kind === '' ? null : values.interest_kind,
      interest_detail: textOrNull(values.interest_detail),
      departure_id: values.departure?.id ?? null,
      pax_count: pax,
      budget_minor: values.budget_minor,
      source: values.source,
      assigned_to: values.assigned_to === '' ? null : values.assigned_to,
      next_action_at: toInstant(values.next_day, values.next_time),
      notes: textOrNull(values.notes),
      ...(isNew && values.person ? { person_id: values.person.id } : {}),
      ...(showBranch ? { branch_id: values.branch_id === '' ? null : values.branch_id } : {}),
    };
    const done = {
      onSuccess: (saved: Lead) => {
        toast.success(t(isNew ? 'crm.lead.created' : 'common.saved'));
        onSaved(saved);
      },
      onError: (error: unknown) => {
        const mapped: Errors = {};
        for (const [path, message] of Object.entries(fieldErrorsOf(error, t))) {
          if (path === 'departure_id') mapped.departure = message;
          else if (path === 'next_action_at') mapped.next_action_at = message;
          else if (path in values) mapped[path as keyof Values] = message;
        }
        setErrors(mapped);
        setFailure(say(error));
      },
    };
    if (isNew) create.mutate({ input, idempotencyKey }, done);
    else update.mutate(input, done);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      dismissable={!saving}
      title={lead ? t('crm.lead.edit_title', { name: lead.full_name }) : t('crm.leads.new')}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={2}>
          {isNew ? (
            <Field label={t('crm.lead.known_customer')} hint={t('crm.lead.known_customer_hint')} error={errors.person} span="full">
              <PersonPicker value={values.person} onChange={setPerson} />
            </Field>
          ) : null}
          <Field label={t('common.full_name')} error={errors.full_name} required>
            <Input name="full_name" data-autofocus value={values.full_name} onValueChange={(value) => set('full_name', value)} maxLength={200} autoComplete="off" />
          </Field>
          <Field label={t('common.phone')} error={errors.phone} required={!values.person && !lead?.person_id}>
            <Input name="phone" type="tel" dir="ltr" value={values.phone} onValueChange={(value) => set('phone', value)} maxLength={30} autoComplete="off" />
          </Field>
          <Field label={t('crm.lead.interest_kind')} error={errors.interest_kind}>
            <Select<InterestKind> value={values.interest_kind} onChange={(kind) => set('interest_kind', kind)} placeholder={t('crm.lead.interest_none')} options={INTEREST_KINDS.map((value) => ({ value, label: t(`crm.interest.${value}`) }))} />
          </Field>
          <Field label={t('crm.field.source')} error={errors.source}>
            <Select<LeadSource> value={values.source} onChange={(source) => source !== '' && set('source', source)} options={LEAD_SOURCES.map((value) => ({ value, label: t(enumKey('lead_source', value)) }))} />
          </Field>
          <Field label={t('crm.lead.interest_detail')} error={errors.interest_detail} hint={t('crm.lead.interest_detail_hint')} span="full">
            <Textarea name="interest_detail" value={values.interest_detail} onValueChange={(value) => set('interest_detail', value)} maxLength={500} rows={2} />
          </Field>
          {can('departures.read') ? (
            <Field label={t('crm.lead.departure')} error={errors.departure} span="full">
              <DeparturePicker value={values.departure} onChange={(departure) => set('departure', departure)} />
            </Field>
          ) : null}
          <Field label={t('crm.lead.pax_count')} error={errors.pax_count}>
            <Input name="pax_count" type="number" inputMode="numeric" min={1} max={1000} step={1} value={values.pax_count} onValueChange={(value) => set('pax_count', value)} />
          </Field>
          <Field label={t('crm.lead.budget')} error={errors.budget_minor} hint={t('crm.lead.budget_hint')}>
            <MoneyInput value={values.budget_minor} onChange={(minor) => set('budget_minor', minor)} onValidityChange={setBudgetInvalid} currency={agency.default_currency} />
          </Field>
          <Field label={t('crm.lead.assigned_to')} error={errors.assigned_to}>
            <ColleagueSelect value={values.assigned_to} onChange={(userId) => set('assigned_to', userId)} placeholder={t('crm.lead.unassigned')} />
          </Field>
          <Field label={t('crm.lead.next_action')} error={errors.next_action_at} hint={t('crm.lead.next_action_hint')} group>
            <DateTimeField
              day={values.next_day}
              time={values.next_time}
              min={isNew ? todayIso() : undefined}
              labels={{ day: t('crm.lead.next_action_day'), time: t('crm.lead.next_action_time') }}
              onChange={(day, time) => {
                setValues((before) => ({ ...before, next_day: day, next_time: day === '' ? '' : time }));
                setErrors((before) => ({ ...before, next_action_at: undefined }));
              }}
            />
          </Field>
          {showBranch ? (
            <Field label={t('common.branch')} error={errors.branch_id}>
              <Select value={values.branch_id} onChange={(branchId) => set('branch_id', branchId)} placeholder={t('crm.branch.none')} options={branches.map((branch) => ({ value: branch.id, label: branch.name }))} />
            </Field>
          ) : null}
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea name="notes" value={values.notes} onValueChange={(value) => set('notes', value)} maxLength={2000} rows={3} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
