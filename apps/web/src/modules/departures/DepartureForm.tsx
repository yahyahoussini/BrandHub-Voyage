// The departure's own fields, for "new departure" (the whole form is sent) and for "edit" (only what changed is sent).
// Fields are exactly those of the handler's body (apps/server/src/modules/departures/departures.ts).
import { useState, type FormEvent, type ReactNode } from 'react';
import { DEPARTURE_KINDS, type DepartureKind } from '@voyage/shared';
import { AsyncSelect, Alert, Button, Card, DateInput, DateText, Field, FormGrid, IconButton, Input, Segmented, Select, Textarea, enumKey, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import {
  loadNusukContracts,
  loadSuppliers,
  useCreateDeparture,
  useUpdateDeparture,
  type ContractOption,
  type DepartureDetail,
  type DepartureInput,
  type PolicyStep,
  type SupplierOption,
} from './data';
import { currencyOptions, dayDiff, fieldErrorsOf, useSay } from './lib';

const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/;
const MAX_POLICY_STEPS = 12;

interface PolicyRow {
  days: string;
  percent: string;
}

interface FormValues {
  kind: DepartureKind;
  code: string;
  title: string;
  title_ar: string;
  branch_id: string;
  destination_country: string;
  destination_label: string;
  season_label: string;
  departs_on: string;
  returns_on: string;
  capacity: string;
  min_pax: string;
  currency: string;
  deposit_percent: string;
  balance_due_days_before: string;
  policy: PolicyRow[];
  company: Pick<SupplierOption, 'id' | 'name'> | null;
  contract: Pick<ContractOption, 'id' | 'reference' | 'season_label' | 'starts_on' | 'ends_on'> | null;
  visa_deadline: string;
  documents_deadline: string;
  description: string;
  inclusions: string;
  exclusions: string;
  meeting_point: string;
  notes: string;
}

/** A whole number typed in a box: the number, null when left empty, or 'invalid'. */
function wholeNumber(text: string, min: number, max: number): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const value = Number(trimmed);
  return value >= min && value <= max ? value : 'invalid';
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

function startValues(initial: DepartureDetail | undefined, defaults: { currency: string; deposit: number; balanceDays: number; branchId: string }): FormValues {
  if (!initial) {
    return {
      kind: 'umrah', code: '', title: '', title_ar: '', branch_id: defaults.branchId, destination_country: 'SA', destination_label: '', season_label: '',
      departs_on: '', returns_on: '', capacity: '', min_pax: '', currency: defaults.currency, deposit_percent: String(defaults.deposit),
      balance_due_days_before: String(defaults.balanceDays), policy: [], company: null, contract: null, visa_deadline: '', documents_deadline: '',
      description: '', inclusions: '', exclusions: '', meeting_point: '', notes: '',
    };
  }
  return {
    kind: initial.kind,
    code: initial.code,
    title: initial.title,
    title_ar: initial.title_ar ?? '',
    branch_id: initial.branch_id ?? '',
    destination_country: initial.destination_country ?? '',
    destination_label: initial.destination_label ?? '',
    season_label: initial.season_label ?? '',
    departs_on: initial.departs_on,
    returns_on: initial.returns_on,
    capacity: initial.capacity === null ? '' : String(initial.capacity),
    min_pax: initial.min_pax === null ? '' : String(initial.min_pax),
    currency: initial.currency,
    deposit_percent: String(initial.deposit_percent),
    balance_due_days_before: String(initial.balance_due_days_before),
    policy: initial.cancellation_policy.map((step) => ({ days: String(step.days_before), percent: String(step.percent) })),
    company: initial.saudi_company,
    contract: initial.nusuk_contract,
    visa_deadline: initial.visa_deadline ?? '',
    documents_deadline: initial.documents_deadline ?? '',
    description: initial.description ?? '',
    inclusions: initial.inclusions ?? '',
    exclusions: initial.exclusions ?? '',
    meeting_point: initial.meeting_point ?? '',
    notes: initial.notes ?? '',
  };
}

function contractLabel(contract: NonNullable<FormValues['contract']>): string {
  return [contract.reference, contract.season_label].filter(Boolean).join(' · ') || '—';
}

export interface DepartureFormProps {
  /** The departure being edited; left out for a new one. */
  initial?: DepartureDetail;
  onSaved: (departure: DepartureDetail) => void;
  onCancel: () => void;
  /** Around each group of fields: cards on the "new" page, plain blocks inside the edit dialog. */
  layout?: 'page' | 'dialog';
}

export function DepartureForm({ initial, onSaved, onCancel, layout = 'page' }: DepartureFormProps) {
  const { t } = useI18n();
  const { can, agency, settings, branches, branchIds, user } = useAuth();
  const toast = useToast();
  const say = useSay();
  const create = useCreateDeparture();
  const update = useUpdateDeparture(initial?.id ?? '');
  const saving = create.isPending || update.isPending;
  const seesCatalogue = can('catalogue.read');

  // A user limited to some branches may only file a departure under one of them (rule `branch_not_allowed`).
  const myBranches = branches.filter((branch) => branch.is_active && (branchIds === null || branchIds.includes(branch.id)));
  const [values, setValues] = useState<FormValues>(() =>
    startValues(initial, {
      currency: agency.default_currency,
      deposit: settings.deposit_percent,
      balanceDays: settings.balance_due_days_before,
      branchId: branchIds !== null ? (user.branch_id && branchIds.includes(user.branch_id) ? user.branch_id : (branchIds[0] ?? '')) : '',
    }),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const set = <K extends keyof FormValues>(name: K, value: FormValues[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));
  };
  const setPolicy = (index: number, patch: Partial<PolicyRow>) => {
    set('policy', values.policy.map((row, at) => (at === index ? { ...row, ...patch } : row)));
    setErrors((before) => (before.cancellation_policy ? { ...before, cancellation_policy: '' } : before));
  };

  const nights = values.departs_on && values.returns_on ? dayDiff(values.departs_on, values.returns_on) : null;

  /** Checks the form the way the server will, and builds the body; null when something is wrong. */
  const build = (): DepartureInput | null => {
    const found: Record<string, string> = {};
    const required = t('common.field.required');
    if (!CODE_PATTERN.test(values.code.trim())) found.code = values.code.trim() === '' ? required : t('departures.form.code_invalid');
    if (values.title.trim() === '') found.title = required;
    if (values.departs_on === '') found.departs_on = required;
    if (values.returns_on === '') found.returns_on = required;
    else if (values.departs_on !== '' && values.returns_on < values.departs_on) found.returns_on = t('departures.form.return_before_departure');
    if (values.destination_country.trim() !== '' && !/^[A-Za-z]{2}$/.test(values.destination_country.trim())) found.destination_country = t('departures.form.country_invalid');

    const capacity = wholeNumber(values.capacity, 0, 10_000);
    const minPax = wholeNumber(values.min_pax, 0, 10_000);
    const deposit = wholeNumber(values.deposit_percent, 0, 100);
    const balanceDays = wholeNumber(values.balance_due_days_before, 0, 365);
    if (capacity === 'invalid') found.capacity = t('departures.form.number_invalid', { min: 0, max: 10_000 });
    if (minPax === 'invalid') found.min_pax = t('departures.form.number_invalid', { min: 0, max: 10_000 });
    else if (typeof minPax === 'number' && typeof capacity === 'number' && minPax > capacity) found.min_pax = t('departures.rule.min_pax_over_capacity');
    if (deposit === 'invalid' || deposit === null) found.deposit_percent = t('departures.form.number_invalid', { min: 0, max: 100 });
    if (balanceDays === 'invalid' || balanceDays === null) found.balance_due_days_before = t('departures.form.number_invalid', { min: 0, max: 365 });

    for (const field of ['visa_deadline', 'documents_deadline'] as const) {
      if (values[field] !== '' && values.departs_on !== '' && values[field] > values.departs_on) found[field] = t('departures.form.deadline_after_departure');
    }

    const steps: PolicyStep[] = [];
    for (const row of values.policy) {
      const days = wholeNumber(row.days, 0, 730);
      const percent = wholeNumber(row.percent, 0, 100);
      if (typeof days !== 'number' || typeof percent !== 'number') found.cancellation_policy = t('departures.form.policy_invalid');
      else if (steps.some((step) => step.days_before === days)) found.cancellation_policy = t('departures.rule.bad_cancellation_policy');
      else steps.push({ days_before: days, percent });
    }

    setErrors(found);
    if (Object.keys(found).length > 0) return null;
    return {
      kind: values.kind,
      code: values.code.trim().toUpperCase(),
      title: values.title.trim(),
      title_ar: orNull(values.title_ar),
      branch_id: values.branch_id === '' ? null : values.branch_id,
      destination_country: values.destination_country.trim() === '' ? null : values.destination_country.trim().toUpperCase(),
      destination_label: orNull(values.destination_label),
      season_label: orNull(values.season_label),
      departs_on: values.departs_on,
      returns_on: values.returns_on,
      capacity: capacity as number | null,
      min_pax: minPax as number | null,
      currency: values.currency,
      deposit_percent: deposit as number,
      balance_due_days_before: balanceDays as number,
      // Stored furthest first, as the server keeps it: an unchanged scale then compares equal.
      cancellation_policy: [...steps].sort((a, b) => b.days_before - a.days_before),
      // Only an Umrah has a Saudi company and a Nusuk contract (rule `umrah_only`); the server clears them itself on a change of kind.
      ...(values.kind === 'umrah' ? { saudi_company_id: values.company?.id ?? null, nusuk_contract_id: values.contract?.id ?? null } : {}),
      visa_deadline: values.visa_deadline === '' ? null : values.visa_deadline,
      documents_deadline: values.documents_deadline === '' ? null : values.documents_deadline,
      description: orNull(values.description),
      inclusions: orNull(values.inclusions),
      exclusions: orNull(values.exclusions),
      meeting_point: orNull(values.meeting_point),
      notes: orNull(values.notes),
    };
  };

  const fail = (error: unknown) => {
    // A refused field is marked where it is; the sentence is said too, since the field may be further up the form.
    const fields = fieldErrorsOf(error);
    if (Object.keys(fields).length > 0) setErrors(fields);
    toast.error(say(error));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body = build();
    if (!body) return;
    if (!initial) {
      create.mutate(body, {
        onSuccess: (departure) => {
          toast.success(t('departures.form.created', { code: departure.code }));
          onSaved(departure);
        },
        onError: fail,
      });
      return;
    }
    // Only what changed is sent, so a rule about a field the person did not touch can never refuse the save.
    const before = initial as unknown as Record<string, unknown>;
    const patch = Object.fromEntries(Object.entries(body).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key] ?? null))) as Partial<DepartureInput>;
    if (Object.keys(patch).length === 0) {
      onCancel();
      return;
    }
    update.mutate(patch, {
      onSuccess: (departure) => {
        toast.success(t('common.saved'));
        onSaved(departure);
      },
      onError: fail,
    });
  };

  const group = (title: string, children: ReactNode, subtitle?: string) =>
    layout === 'page' ? (
      <Card title={title} subtitle={subtitle}>
        {children}
      </Card>
    ) : (
      <fieldset className="departures-fieldset">
        <legend>{title}</legend>
        {subtitle ? <p className="bv-muted">{subtitle}</p> : null}
        {children}
      </fieldset>
    );

  return (
    <form className="bv-stack" onSubmit={submit} noValidate aria-label={initial ? t('departures.form.edit_title') : t('departures.new')}>
      {group(
        t('departures.form.section.trip'),
        <FormGrid columns={2}>
          <Field label={t('common.type')} error={errors.kind} group span="full">
            <Segmented<DepartureKind> value={values.kind} onChange={(kind) => set('kind', kind)} options={DEPARTURE_KINDS.map((value) => ({ value, label: t(enumKey('departure_kind', value)) }))} />
          </Field>
          <Field label={t('departures.field.code')} hint={t('departures.form.code_hint')} error={errors.code} required>
            <Input value={values.code} onValueChange={(code) => set('code', code.toUpperCase())} maxLength={40} dir="ltr" autoCapitalize="characters" spellCheck={false} autoFocus={!initial} data-autofocus />
          </Field>
          <Field label={t('departures.field.title')} error={errors.title} required>
            <Input value={values.title} onValueChange={(title) => set('title', title)} maxLength={200} />
          </Field>
          <Field label={t('departures.field.title_ar')} error={errors.title_ar}>
            <Input value={values.title_ar} onValueChange={(title) => set('title_ar', title)} maxLength={200} dir="rtl" lang="ar" />
          </Field>
          <Field label={t('departures.field.season_label')} hint={t('departures.form.season_hint')} error={errors.season_label}>
            <Input value={values.season_label} onValueChange={(season) => set('season_label', season)} maxLength={100} />
          </Field>
          <Field label={t('departures.field.destination_label')} error={errors.destination_label}>
            <Input value={values.destination_label} onValueChange={(label) => set('destination_label', label)} maxLength={200} />
          </Field>
          <Field label={t('departures.field.destination_country')} hint={t('departures.form.country_hint')} error={errors.destination_country}>
            <Input value={values.destination_country} onValueChange={(country) => set('destination_country', country.toUpperCase())} maxLength={2} dir="ltr" autoCapitalize="characters" spellCheck={false} />
          </Field>
          {myBranches.length > 0 ? (
            <Field label={t('common.branch')} error={errors.branch_id}>
              <Select
                value={values.branch_id}
                onChange={(branch) => set('branch_id', branch)}
                placeholder={branchIds === null ? t('departures.form.no_branch') : undefined}
                options={myBranches.map((branch) => ({ value: branch.id, label: branch.name }))}
              />
            </Field>
          ) : null}
        </FormGrid>,
      )}

      {group(
        t('departures.form.section.dates'),
        <FormGrid columns={2}>
          <Field label={t('departures.field.departs_on')} error={errors.departs_on} required>
            <DateInput value={values.departs_on} onChange={(day) => set('departs_on', day)} />
          </Field>
          <Field
            label={t('departures.field.returns_on')}
            error={errors.returns_on}
            hint={nights !== null && nights >= 0 ? t('departures.nights', { count: nights }) : undefined}
            required
          >
            <DateInput value={values.returns_on} onChange={(day) => set('returns_on', day)} min={values.departs_on || undefined} />
          </Field>
          <Field label={t('departures.field.capacity')} hint={t('departures.form.capacity_hint')} error={errors.capacity}>
            <Input value={values.capacity} onValueChange={(capacity) => set('capacity', capacity)} inputMode="numeric" dir="ltr" maxLength={5} />
          </Field>
          <Field label={t('departures.field.min_pax')} hint={t('departures.form.min_pax_hint')} error={errors.min_pax}>
            <Input value={values.min_pax} onValueChange={(pax) => set('min_pax', pax)} inputMode="numeric" dir="ltr" maxLength={5} />
          </Field>
          <Field label={t('departures.field.documents_deadline')} error={errors.documents_deadline}>
            <DateInput value={values.documents_deadline} onChange={(day) => set('documents_deadline', day)} max={values.departs_on || undefined} />
          </Field>
          <Field label={t('departures.field.visa_deadline')} error={errors.visa_deadline}>
            <DateInput value={values.visa_deadline} onChange={(day) => set('visa_deadline', day)} max={values.departs_on || undefined} />
          </Field>
        </FormGrid>,
      )}

      {group(
        t('departures.form.section.sale'),
        <div className="bv-stack">
          <FormGrid columns={3}>
            <Field label={t('common.currency')} hint={t('departures.form.currency_hint')} error={errors.currency} required>
              <Select value={values.currency} onChange={(currency) => currency !== '' && set('currency', currency)} options={currencyOptions(agency.default_currency, initial?.currency)} />
            </Field>
            <Field label={t('departures.field.deposit_percent')} hint={t('departures.form.deposit_hint')} error={errors.deposit_percent} required>
              <Input value={values.deposit_percent} onValueChange={(percent) => set('deposit_percent', percent)} inputMode="numeric" dir="ltr" maxLength={3} trailing="%" />
            </Field>
            <Field label={t('departures.field.balance_due_days_before')} hint={t('departures.form.balance_hint')} error={errors.balance_due_days_before} required>
              <Input value={values.balance_due_days_before} onValueChange={(days) => set('balance_due_days_before', days)} inputMode="numeric" dir="ltr" maxLength={3} trailing={t('departures.unit.days')} />
            </Field>
          </FormGrid>
          <Field label={t('departures.field.cancellation_policy')} hint={t('departures.form.policy_hint')} error={errors.cancellation_policy} group>
            <div className="bv-stack bv-stack--sm">
              {values.policy.map((row, index) => (
                <div className="departures-policy-row" key={index}>
                  <Input
                    value={row.days}
                    onValueChange={(days) => setPolicy(index, { days })}
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={3}
                    trailing={t('departures.form.policy_days')}
                    aria-label={t('departures.form.policy_days_label', { step: index + 1 })}
                  />
                  <Input
                    value={row.percent}
                    onValueChange={(percent) => setPolicy(index, { percent })}
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={3}
                    trailing={t('departures.form.policy_percent')}
                    aria-label={t('departures.form.policy_percent_label', { step: index + 1 })}
                  />
                  <IconButton icon="delete" label={t('departures.form.policy_remove', { step: index + 1 })} onClick={() => set('policy', values.policy.filter((_, at) => at !== index))} />
                </div>
              ))}
              {values.policy.length < MAX_POLICY_STEPS ? (
                <div>
                  <Button size="sm" icon="add" onClick={() => set('policy', [...values.policy, { days: '', percent: '' }])}>
                    {t('departures.form.policy_add')}
                  </Button>
                </div>
              ) : null}
            </div>
          </Field>
        </div>,
      )}

      {values.kind === 'umrah'
        ? group(
            t('departures.form.section.umrah'),
            seesCatalogue ? (
              <FormGrid columns={2}>
                <Field label={t('departures.field.saudi_company')} hint={t('departures.form.company_hint')} error={errors.saudi_company_id}>
                  <AsyncSelect<Pick<SupplierOption, 'id' | 'name'>>
                    value={values.company}
                    onChange={(company) => {
                      // A contract belongs to one company: changing the company drops the contract of the other one.
                      setValues((before) => ({ ...before, company, contract: company?.id === before.company?.id ? before.contract : null }));
                      setErrors((before) => ({ ...before, saudi_company_id: '', nusuk_contract_id: '' }));
                    }}
                    load={loadSuppliers('saudi_umrah_company')}
                    getKey={(company) => company.id}
                    getLabel={(company) => company.name}
                    leadingIcon="supplier"
                    placeholder={t('departures.form.company_placeholder')}
                  />
                </Field>
                <Field
                  label={t('departures.field.nusuk_contract')}
                  hint={values.departs_on === '' ? t('departures.form.contract_needs_date') : t('departures.form.contract_hint')}
                  error={errors.nusuk_contract_id}
                >
                  <AsyncSelect<NonNullable<FormValues['contract']> & Partial<Pick<ContractOption, 'supplier_id' | 'supplier_name'>>>
                    value={values.contract}
                    onChange={(contract) => {
                      // Choosing a contract chooses its company, as the server does.
                      setValues((before) => ({
                        ...before,
                        contract,
                        company: contract?.supplier_id && contract.supplier_name ? { id: contract.supplier_id, name: contract.supplier_name } : before.company,
                      }));
                      setErrors((before) => ({ ...before, nusuk_contract_id: '' }));
                    }}
                    load={loadNusukContracts(values.departs_on, values.company?.id ?? null)}
                    getKey={(contract) => contract.id}
                    getLabel={contractLabel}
                    renderOption={(contract) => (
                      <span className="departures-option">
                        <span>{contractLabel(contract)}</span>
                        <span className="bv-muted">
                          {contract.supplier_name ? `${contract.supplier_name} · ` : ''}
                          <DateText value={contract.starts_on} /> → <DateText value={contract.ends_on} />
                        </span>
                      </span>
                    )}
                    disabled={values.departs_on === ''}
                    leadingIcon="contract"
                    placeholder={t('departures.form.contract_placeholder')}
                  />
                </Field>
              </FormGrid>
            ) : (
              <Alert tone="info">{t('departures.form.umrah_needs_catalogue')}</Alert>
            ),
            t('departures.form.umrah_subtitle'),
          )
        : null}

      {group(
        t('departures.form.section.texts'),
        <FormGrid columns={2}>
          <Field label={t('common.description')} error={errors.description} span="full">
            <Textarea value={values.description} onValueChange={(text) => set('description', text)} maxLength={10_000} rows={3} />
          </Field>
          <Field label={t('departures.field.inclusions')} error={errors.inclusions}>
            <Textarea value={values.inclusions} onValueChange={(text) => set('inclusions', text)} maxLength={10_000} rows={4} />
          </Field>
          <Field label={t('departures.field.exclusions')} error={errors.exclusions}>
            <Textarea value={values.exclusions} onValueChange={(text) => set('exclusions', text)} maxLength={10_000} rows={4} />
          </Field>
          <Field label={t('departures.field.meeting_point')} error={errors.meeting_point}>
            <Input value={values.meeting_point} onValueChange={(text) => set('meeting_point', text)} maxLength={2000} />
          </Field>
          <Field label={t('departures.field.notes')} hint={t('departures.form.notes_hint')} error={errors.notes}>
            <Textarea value={values.notes} onValueChange={(text) => set('notes', text)} maxLength={2000} rows={2} />
          </Field>
        </FormGrid>,
      )}

      <div className="bv-row bv-row--end departures-form-actions">
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" icon="save" loading={saving}>
          {initial ? t('common.save') : t('departures.form.create')}
        </Button>
      </div>
    </form>
  );
}
