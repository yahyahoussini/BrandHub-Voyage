// /settings: who the agency is (the legal mentions printed on its documents), its logo, and the rules its owner may change.
// One form, one "Enregistrer": only what changed is sent, so a rule left alone keeps following the product's default.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { PACK_ADVICE_MAX, PACK_USEFUL_PHONES_MAX, type AgencySettings, type Locale, type PackBadgeShows, type PilgrimPackSettings } from '@voyage/shared';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  DateText,
  DescriptionList,
  Field,
  FileButton,
  FormGrid,
  Input,
  LANGS,
  LANG_NAMES,
  Money,
  MoneyInput,
  PageHeader,
  QueryState,
  Select,
  Skeleton,
  Switch,
  Textarea,
  useConfirm,
  useErrorText,
  useToast,
  type Lang,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { MAX_LOGO_BYTES, useAgency, useLogoImage, useRemoveLogo, useSaveAgency, useSetLogo, type Agency, type AgencyPatch, type AgencyProfileInput, type LicenceType } from './data';
import { basisPointsToPercent, fieldPathsOf, isEmail, isPhone, isWebsite, percentToBasisPoints, textOrNull, wholeNumber } from './format';
import { Ltr, SettingsNav } from './parts';
import './settings.css';

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** The rules typed as whole numbers, with the limits the server checks. */
const NUMBER_RULES = {
  deposit_percent: { min: 0, max: 100 },
  balance_due_days_before: { min: 0, max: 365 },
  option_hold_hours: { min: 1, max: 2160 },
  quote_valid_days: { min: 0, max: 365 },
  passport_min_validity_months: { min: 0, max: 24 },
  mahram_required_under_age: { min: 1, max: 120 },
  idle_lock_minutes: { min: 0, max: 240 },
  meningitis_validity_years: { min: 1, max: 10 },
} as const;
type NumberRule = keyof typeof NUMBER_RULES;

const PREFIXES = ['booking_ref_prefix', 'receipt_prefix', 'invoice_prefix'] as const;
type Prefix = (typeof PREFIXES)[number];

const PROFILE_TEXTS = ['licence_no', 'rc', 'if_no', 'patente', 'cnss', 'address', 'city'] as const;

interface Values {
  legal_name: string;
  trade_name: string;
  licence_type: LicenceType | '';
  licence_no: string;
  ice: string;
  rc: string;
  if_no: string;
  patente: string;
  cnss: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  website: string;
  default_locale: Locale;
  deposit_percent: string;
  balance_due_days_before: string;
  option_hold_hours: string;
  quote_valid_days: string;
  passport_min_validity_months: string;
  stamp_duty_cash_enabled: boolean;
  stamp_duty_cash_bp: string;
  cash_alert_minor: number | null;
  margin_vat_rate_bp: string;
  booking_ref_prefix: string;
  receipt_prefix: string;
  invoice_prefix: string;
  document_footer: string;
  mahram_enabled: boolean;
  mahram_required_under_age: string;
  /** 0: the application never locks by itself. */
  idle_lock_minutes: string;
  meningitis_validity_years: string;
  /** One place per line. */
  passport_storage_places: string;
  /** What the badges, luggage tags and booklet of the pilgrim's pack print. */
  pack: PackValues;
}

interface PackPhoneValues {
  label: string;
  label_ar: string;
  phone: string;
}

interface PackValues {
  emergency_phone: string;
  tags_per_traveller: string;
  advice: string;
  advice_ar: string;
  useful_phones: PackPhoneValues[];
  badge_shows: PackBadgeShows;
}

const BADGE_SHOWS: readonly (keyof PackBadgeShows)[] = ['photo', 'name_ar', 'hotels', 'guide', 'agency_phone', 'emergency_phone', 'qr'];
const PACK_PATH = 'settings.pilgrim_pack';
const PACK_LABEL_MAX = 80;
const PACK_PHONE_MAX = 40;

function packValuesOf(pack: PilgrimPackSettings): PackValues {
  return {
    emergency_phone: pack.emergency_phone ?? '',
    tags_per_traveller: String(pack.tags_per_traveller),
    advice: pack.advice,
    advice_ar: pack.advice_ar,
    useful_phones: pack.useful_phones.map((row) => ({ label: row.label, label_ar: row.label_ar ?? '', phone: row.phone })),
    badge_shows: { ...pack.badge_shows },
  };
}

/** Two stored values hold the same thing, whatever the order of their keys. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

const MAX_PLACES = 60;
const MAX_PLACE_LENGTH = 60;

/** The lines of the box, without the empty ones. */
function placesOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function valuesOf(agency: Agency, lang: Lang): Values {
  const rules = agency.settings;
  return {
    legal_name: agency.legal_name,
    trade_name: agency.trade_name,
    licence_type: agency.licence_type ?? '',
    licence_no: agency.licence_no ?? '',
    ice: agency.ice ?? '',
    rc: agency.rc ?? '',
    if_no: agency.if_no ?? '',
    patente: agency.patente ?? '',
    cnss: agency.cnss ?? '',
    address: agency.address ?? '',
    city: agency.city ?? '',
    phone: agency.phone ?? '',
    email: agency.email ?? '',
    website: agency.website ?? '',
    default_locale: agency.default_locale,
    deposit_percent: String(rules.deposit_percent),
    balance_due_days_before: String(rules.balance_due_days_before),
    option_hold_hours: String(rules.option_hold_hours),
    quote_valid_days: String(rules.quote_valid_days),
    passport_min_validity_months: String(rules.passport_min_validity_months),
    stamp_duty_cash_enabled: rules.stamp_duty_cash_enabled,
    stamp_duty_cash_bp: basisPointsToPercent(rules.stamp_duty_cash_bp, lang),
    cash_alert_minor: rules.cash_alert_minor,
    margin_vat_rate_bp: basisPointsToPercent(rules.margin_vat_rate_bp, lang),
    booking_ref_prefix: rules.booking_ref_prefix,
    receipt_prefix: rules.receipt_prefix,
    invoice_prefix: rules.invoice_prefix,
    document_footer: rules.document_footer,
    mahram_enabled: rules.mahram_required_under_age !== null,
    mahram_required_under_age: rules.mahram_required_under_age === null ? '' : String(rules.mahram_required_under_age),
    idle_lock_minutes: String(rules.idle_lock_minutes),
    meningitis_validity_years: String(rules.meningitis_validity_years),
    passport_storage_places: rules.passport_storage_places.join('\n'),
    pack: packValuesOf(rules.pilgrim_pack),
  };
}

/** What is wrong with a field, by the server's name for it: the same sentence whether the form or the server found it. */
function problemText(path: string, t: Translate): string | null {
  const name = path.replace(/^settings\./, '');
  if (name in NUMBER_RULES) return t('settings.error.range', NUMBER_RULES[name as NumberRule]);
  if (name === 'stamp_duty_cash_bp' || name === 'margin_vat_rate_bp') return t('settings.error.percent');
  if ((PREFIXES as readonly string[]).includes(name)) return t('settings.error.prefix');
  if (name === 'cash_alert_minor') return t('common.field.invalid_amount');
  if (name === 'legal_name' || name === 'trade_name') return t('settings.error.name_length');
  if (name === 'ice') return t('settings.error.ice');
  if (name === 'phone') return t('common.field.invalid_phone');
  if (name === 'email') return t('common.field.invalid_email');
  if (name === 'website') return t('settings.error.website');
  if (name.startsWith('passport_storage_places')) return t('settings.error.places', { max: MAX_PLACES, length: MAX_PLACE_LENGTH });
  if (name.startsWith('pilgrim_pack.')) {
    const last = name.split('.').pop();
    if (last === 'emergency_phone' || last === 'phone') return t('settings.pack.error.phone');
    if (last === 'tags_per_traveller') return t('settings.pack.error.tags');
    if (last === 'label' || last === 'label_ar') return t('settings.pack.error.label');
    if (last === 'advice' || last === 'advice_ar') return t('settings.pack.error.advice', { max: PACK_ADVICE_MAX });
  }
  return null;
}

type Errors = Record<string, string>;
/** The rules this page edits. The wording of the WhatsApp messages has its own page (/settings/messages). */
type Rules = Omit<AgencySettings, 'whatsapp_templates'>;

/** Checks the form and turns it into what the server stores. */
function read(values: Values, t: Translate): { errors: Errors; profile: AgencyProfileInput; rules: Rules } {
  const errors: Errors = {};
  const flag = (path: string) => {
    errors[path] = problemText(path, t) ?? t('common.field.required');
  };

  for (const name of ['legal_name', 'trade_name'] as const) {
    if (values[name].trim() === '') errors[name] = t('common.field.required');
    else if (values[name].trim().length < 2) flag(name);
  }
  const ice = values.ice.replace(/\s/g, '');
  if (ice !== '' && !/^\d{15}$/.test(ice)) flag('ice');
  if (values.phone.trim() !== '' && !isPhone(values.phone)) flag('phone');
  if (values.email.trim() !== '' && !isEmail(values.email)) flag('email');
  if (values.website.trim() !== '' && !isWebsite(values.website)) flag('website');

  const whole = (name: NumberRule): number => {
    const value = wholeNumber(values[name]);
    const { min, max } = NUMBER_RULES[name];
    if (value === null || value < min || value > max) flag(`settings.${name}`);
    return value ?? 0;
  };
  const percent = (name: 'stamp_duty_cash_bp' | 'margin_vat_rate_bp'): number => {
    const value = percentToBasisPoints(values[name]);
    if (value === null || value > 10_000) flag(`settings.${name}`);
    return value ?? 0;
  };
  const prefix = (name: Prefix): string => {
    const value = values[name].trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(value)) flag(`settings.${name}`);
    return value;
  };
  if (values.cash_alert_minor === null) errors['settings.cash_alert_minor'] = t('common.field.required');
  const places = placesOf(values.passport_storage_places);
  if (places.length > MAX_PLACES || places.some((place) => place.length > MAX_PLACE_LENGTH) || new Set(places.map((place) => place.toLowerCase())).size !== places.length) {
    flag('settings.passport_storage_places');
  }

  const pack = values.pack;
  const packPhone = (path: string, text: string): string => {
    const value = text.trim();
    if (!isPhone(value) || value.length > PACK_PHONE_MAX) flag(path);
    return value;
  };
  const tags = wholeNumber(pack.tags_per_traveller);
  if (tags === null || tags < 1 || tags > 6) flag(`${PACK_PATH}.tags_per_traveller`);
  for (const name of ['advice', 'advice_ar'] as const) if (pack[name].trim().length > PACK_ADVICE_MAX) flag(`${PACK_PATH}.${name}`);
  const usefulPhones = pack.useful_phones
    .filter((row) => row.label.trim() !== '' || row.label_ar.trim() !== '' || row.phone.trim() !== '')
    .map((row, index) => {
      const at = `${PACK_PATH}.useful_phones.${index}`;
      const label = row.label.trim();
      const labelAr = row.label_ar.trim();
      if (label === '') errors[`${at}.label`] = t('common.field.required');
      else if (label.length > PACK_LABEL_MAX) flag(`${at}.label`);
      if (labelAr.length > PACK_LABEL_MAX) flag(`${at}.label_ar`);
      return { label, label_ar: labelAr === '' ? null : labelAr, phone: packPhone(`${at}.phone`, row.phone) };
    });
  const pilgrimPack: PilgrimPackSettings = {
    emergency_phone: pack.emergency_phone.trim() === '' ? null : packPhone(`${PACK_PATH}.emergency_phone`, pack.emergency_phone),
    advice: pack.advice.trim(),
    advice_ar: pack.advice_ar.trim(),
    useful_phones: usefulPhones.slice(0, PACK_USEFUL_PHONES_MAX),
    badge_shows: { ...pack.badge_shows },
    tags_per_traveller: tags ?? 1,
  };

  const rules: Rules = {
    deposit_percent: whole('deposit_percent'),
    balance_due_days_before: whole('balance_due_days_before'),
    option_hold_hours: whole('option_hold_hours'),
    quote_valid_days: whole('quote_valid_days'),
    stamp_duty_cash_enabled: values.stamp_duty_cash_enabled,
    stamp_duty_cash_bp: percent('stamp_duty_cash_bp'),
    cash_alert_minor: values.cash_alert_minor ?? 0,
    margin_vat_rate_bp: percent('margin_vat_rate_bp'),
    booking_ref_prefix: prefix('booking_ref_prefix'),
    receipt_prefix: prefix('receipt_prefix'),
    invoice_prefix: prefix('invoice_prefix'),
    document_footer: values.document_footer.trim(),
    mahram_required_under_age: values.mahram_enabled ? whole('mahram_required_under_age') : null,
    passport_min_validity_months: whole('passport_min_validity_months'),
    passport_storage_places: places,
    idle_lock_minutes: whole('idle_lock_minutes'),
    meningitis_validity_years: whole('meningitis_validity_years'),
    pilgrim_pack: pilgrimPack,
  };

  const profile: AgencyProfileInput = {
    legal_name: values.legal_name.trim(),
    trade_name: values.trade_name.trim(),
    licence_type: values.licence_type === '' ? null : values.licence_type,
    licence_no: textOrNull(values.licence_no),
    ice: ice === '' ? null : ice,
    rc: textOrNull(values.rc),
    if_no: textOrNull(values.if_no),
    patente: textOrNull(values.patente),
    cnss: textOrNull(values.cnss),
    address: textOrNull(values.address),
    city: textOrNull(values.city),
    phone: textOrNull(values.phone),
    email: values.email.trim() === '' ? null : values.email.trim().toLowerCase(),
    website: textOrNull(values.website),
    default_locale: values.default_locale,
  };
  return { errors, profile, rules };
}

/** Only what differs from what the server holds. */
function changesOf(agency: Agency, profile: AgencyProfileInput, rules: Rules): AgencyPatch {
  const patch: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(profile)) if (value !== agency[name as keyof AgencyProfileInput]) patch[name] = value;
  const changed: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(rules)) {
    const held = agency.settings[name as keyof AgencySettings];
    // A list or a group of rules is compared by what it holds; a group is sent whole.
    if (!sameValue(value, held)) changed[name] = value;
  }
  if (Object.keys(changed).length > 0) patch.settings = changed;
  return patch as AgencyPatch;
}

/** An explanation followed by the product's own value for the rule. */
function Help({ text, standard }: { text: string; standard?: ReactNode }) {
  const { t } = useI18n();
  return (
    <>
      {text}
      {standard === undefined ? null : (
        <>
          {' '}
          <span className="bv-nowrap">
            {t('settings.rules.default')} {standard}
          </span>
        </>
      )}
    </>
  );
}

export function AgencyPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const agency = useAgency();
  usePageTitle(t('settings.agency.title'));

  return (
    <>
      <PageHeader title={t('settings.agency.title')} subtitle={agency.data?.trade_name ?? t('settings.agency.subtitle')}>
        <SettingsNav />
      </PageHeader>
      <QueryState query={agency}>{(data) => (can('settings.manage') ? <AgencyEditor agency={data} /> : <AgencyFacts agency={data} />)}</QueryState>
    </>
  );
}

/** For those who manage users or read the journal but not the agency: its identity, to read. */
function AgencyFacts({ agency }: { agency: Agency }) {
  const { t } = useI18n();
  return (
    <div className="bv-stack">
      <Alert tone="info">{t('settings.agency.read_only')}</Alert>
      <Card title={t('settings.identity.title')}>
        <DescriptionList
          columns={2}
          items={[
            { label: t('settings.identity.trade_name'), value: agency.trade_name },
            { label: t('settings.identity.legal_name'), value: agency.legal_name },
            { label: t('settings.identity.licence'), value: agency.licence_no ? <Ltr>{[agency.licence_type, agency.licence_no].filter(Boolean).join(' ')}</Ltr> : null },
            { label: t('settings.identity.ice'), value: <Ltr>{agency.ice}</Ltr> },
            { label: t('settings.identity.rc'), value: <Ltr>{agency.rc}</Ltr> },
            { label: t('settings.identity.if_no'), value: <Ltr>{agency.if_no}</Ltr> },
            { label: t('settings.identity.patente'), value: <Ltr>{agency.patente}</Ltr> },
            { label: t('settings.identity.cnss'), value: <Ltr>{agency.cnss}</Ltr> },
            { label: t('common.city'), value: agency.city },
            { label: t('common.phone'), value: <Ltr>{agency.phone}</Ltr> },
            { label: t('common.email'), value: <Ltr>{agency.email}</Ltr> },
            { label: t('settings.identity.website'), value: <Ltr>{agency.website}</Ltr> },
            { label: t('common.address'), value: agency.address, wide: true },
          ]}
        />
      </Card>
    </div>
  );
}

function AgencyEditor({ agency }: { agency: Agency }) {
  const { t, lang } = useI18n();
  const { refresh } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const save = useSaveAgency();
  const formRef = useRef<HTMLFormElement>(null);
  const baseline = useMemo(() => valuesOf(agency, lang), [agency, lang]);
  const [values, setValues] = useState<Values>(baseline);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [refused, setRefused] = useState(0);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const standard = agency.settings_defaults;
  const currency = agency.default_currency;
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);

  // After a refusal the first field at fault takes the focus: the form is long and the field may be off screen.
  useEffect(() => {
    if (refused > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);

  const set = <K extends keyof Values>(name: K, value: Values[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => {
      const next = { ...before };
      delete next[name];
      delete next[`settings.${name}`];
      return next;
    });
  };

  /** Changes the pack section, and forgets the problem found on the field that changed. */
  const setPack = (path: string, change: (pack: PackValues) => PackValues) => {
    setValues((before) => ({ ...before, pack: change(before.pack) }));
    setErrors((before) => {
      const next = { ...before };
      delete next[`${PACK_PATH}.${path}`];
      return next;
    });
  };
  const packText = (name: 'emergency_phone' | 'tags_per_traveller', value: string) => setPack(name, (pack) => ({ ...pack, [name]: value }));
  const phoneRow = (index: number, name: keyof PackPhoneValues, value: string) =>
    setPack(`useful_phones.${index}.${name}`, (pack) => ({ ...pack, useful_phones: pack.useful_phones.map((row, at) => (at === index ? { ...row, [name]: value } : row)) }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = read(values, t);
    if (amountInvalid) result.errors['settings.cash_alert_minor'] = t('common.field.invalid_amount');
    setErrors(result.errors);
    setFailure(null);
    if (Object.keys(result.errors).length > 0) {
      setFailure(t('settings.agency.fix_fields'));
      setRefused((count) => count + 1);
      return;
    }
    const patch = changesOf(agency, result.profile, result.rules);
    if (Object.keys(patch).length === 0) {
      toast.info(t('settings.agency.nothing_changed'));
      return;
    }
    save.mutate(patch, {
      onSuccess: (saved) => {
        setValues(valuesOf(saved, lang));
        toast.success(t('common.saved'));
        // The shell and the other screens read the rules from the session: load it again so they follow at once.
        void refresh();
      },
      onError: (error) => {
        const found: Errors = {};
        for (const path of fieldPathsOf(error)) found[path] = problemText(path, t) ?? say(error);
        setErrors(found);
        setFailure(say(error));
        setRefused((count) => count + 1);
      },
    });
  };

  const text = (name: (typeof PROFILE_TEXTS)[number] | 'legal_name' | 'trade_name' | 'ice' | 'phone' | 'email' | 'website', label: string, options: { max: number; ltr?: boolean; required?: boolean; hint?: string; type?: 'tel' | 'email' | 'url'; wide?: boolean } = { max: 60 }) => (
    <Field label={label} error={errors[name]} hint={options.hint} required={options.required} span={options.wide ? 'full' : undefined}>
      <Input name={name} type={options.type} dir={options.ltr ? 'ltr' : undefined} value={values[name]} onValueChange={(value) => set(name, value)} maxLength={options.max} autoComplete="off" autoCapitalize={options.ltr ? 'none' : undefined} />
    </Field>
  );

  const whole = (name: NumberRule, unit: string, disabled = false) => (
    <Field
      label={t(`settings.rules.${name}`)}
      error={errors[`settings.${name}`]}
      required={!disabled}
      hint={<Help text={t(`settings.rules.${name}.help`)} standard={standard[name] === null ? t('settings.rules.no_rule') : `${standard[name]} ${unit}`} />}
    >
      <Input name={name} dir="ltr" inputMode="numeric" value={values[name]} onValueChange={(value) => set(name, value)} maxLength={4} trailing={unit} disabled={disabled} autoComplete="off" />
    </Field>
  );

  const percent = (name: 'stamp_duty_cash_bp' | 'margin_vat_rate_bp', disabled = false) => (
    <Field label={t(`settings.rules.${name}`)} error={errors[`settings.${name}`]} required={!disabled} hint={<Help text={t(`settings.rules.${name}.help`)} standard={`${basisPointsToPercent(standard[name], lang)} %`} />}>
      <Input name={name} dir="ltr" inputMode="decimal" value={values[name]} onValueChange={(value) => set(name, value)} maxLength={6} trailing="%" disabled={disabled} autoComplete="off" />
    </Field>
  );

  const prefix = (name: Prefix) => (
    <Field label={t(`settings.rules.${name}`)} error={errors[`settings.${name}`]} required hint={<Help text={t(`settings.rules.${name}.help`)} standard={<Ltr>{standard[name]}</Ltr>} />}>
      <Input name={name} dir="ltr" value={values[name]} onValueChange={(value) => set(name, value.toUpperCase())} maxLength={6} autoComplete="off" autoCapitalize="characters" />
    </Field>
  );

  return (
    <div className="bv-stack bv-stack--lg">
      <form ref={formRef} className="bv-stack bv-stack--lg" onSubmit={submit} noValidate aria-label={t('settings.agency.title')}>
        <Card title={t('settings.identity.title')} subtitle={t('settings.identity.subtitle')}>
          <FormGrid columns={2}>
            {text('trade_name', t('settings.identity.trade_name'), { max: 200, required: true, hint: t('settings.identity.trade_name.help') })}
            {text('legal_name', t('settings.identity.legal_name'), { max: 200, required: true, hint: t('settings.identity.legal_name.help') })}
            <Field label={t('settings.identity.licence_type')} hint={t('settings.identity.licence_type.help')}>
              <Select<LicenceType>
                value={values.licence_type}
                onChange={(next) => set('licence_type', next)}
                placeholder={t('settings.identity.licence_none')}
                options={[
                  { value: 'ODV', label: t('settings.identity.licence_odv') },
                  { value: 'DV', label: t('settings.identity.licence_dv') },
                ]}
              />
            </Field>
            {text('licence_no', t('settings.identity.licence_no'), { max: 60, ltr: true })}
            {text('ice', t('settings.identity.ice'), { max: 20, ltr: true, hint: t('settings.identity.ice.help') })}
            {text('rc', t('settings.identity.rc'), { max: 60, ltr: true })}
            {text('if_no', t('settings.identity.if_no'), { max: 60, ltr: true })}
            {text('patente', t('settings.identity.patente'), { max: 60, ltr: true })}
            {text('cnss', t('settings.identity.cnss'), { max: 60, ltr: true })}
          </FormGrid>
        </Card>

        <Card title={t('settings.contact.title')} subtitle={t('settings.contact.subtitle')}>
          <FormGrid columns={2}>
            {text('address', t('common.address'), { max: 300, wide: true })}
            {text('city', t('common.city'), { max: 100 })}
            {text('phone', t('common.phone'), { max: 40, ltr: true, type: 'tel' })}
            {text('email', t('common.email'), { max: 200, ltr: true, type: 'email' })}
            {text('website', t('settings.identity.website'), { max: 200, ltr: true, type: 'url' })}
            <Field label={t('settings.identity.default_locale')} hint={t('settings.identity.default_locale.help')}>
              <Select<Locale> value={values.default_locale} onChange={(next) => next !== '' && set('default_locale', next)} options={LANGS.map((value) => ({ value, label: LANG_NAMES[value] }))} />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('settings.rules.sales.title')} subtitle={t('settings.rules.sales.subtitle')}>
          <FormGrid columns={2}>
            {whole('deposit_percent', '%')}
            {whole('balance_due_days_before', t('settings.unit.days'))}
            {whole('option_hold_hours', t('settings.unit.hours'))}
            {whole('quote_valid_days', t('settings.unit.days'))}
          </FormGrid>
        </Card>

        <Card title={t('settings.rules.money.title')} subtitle={t('settings.rules.money.subtitle')}>
          <FormGrid columns={2}>
            <Field label={t('settings.rules.stamp_duty_cash_enabled')} group span="full" hint={<Help text={t('settings.rules.stamp_duty_cash_enabled.help')} standard={t(standard.stamp_duty_cash_enabled ? 'common.enabled' : 'common.disabled')} />}>
              <Switch name="stamp_duty_cash_enabled" checked={values.stamp_duty_cash_enabled} onChange={(checked) => set('stamp_duty_cash_enabled', checked)} label={t('settings.rules.stamp_duty_cash_enabled.label')} />
            </Field>
            {percent('stamp_duty_cash_bp', !values.stamp_duty_cash_enabled)}
            {percent('margin_vat_rate_bp')}
            <Field
              label={t('settings.rules.cash_alert_minor')}
              error={errors['settings.cash_alert_minor']}
              required
              hint={<Help text={t('settings.rules.cash_alert_minor.help')} standard={<Money minor={standard.cash_alert_minor} currency={currency} decimals={false} />} />}
            >
              <MoneyInput name="cash_alert_minor" value={values.cash_alert_minor} onChange={(minor) => set('cash_alert_minor', minor)} currency={currency} onValidityChange={setAmountInvalid} />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('settings.rules.documents.title')} subtitle={t('settings.rules.documents.subtitle')}>
          <FormGrid columns={3}>
            {prefix('booking_ref_prefix')}
            {prefix('receipt_prefix')}
            {prefix('invoice_prefix')}
            <Field label={t('settings.rules.document_footer')} error={errors['settings.document_footer']} span="full" hint={t('settings.rules.document_footer.help')}>
              <Textarea name="document_footer" value={values.document_footer} onValueChange={(value) => set('document_footer', value)} maxLength={1000} rows={3} />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('settings.rules.security.title')} subtitle={t('settings.rules.security.subtitle')}>
          <FormGrid columns={2}>{whole('idle_lock_minutes', t('settings.unit.minutes'))}</FormGrid>
        </Card>

        <Card title={t('settings.rules.travellers.title')} subtitle={t('settings.rules.travellers.subtitle')}>
          <FormGrid columns={2}>
            {whole('passport_min_validity_months', t('settings.unit.months'))}
            {whole('meningitis_validity_years', t('settings.unit.years'))}
            <Field label={t('settings.rules.mahram')} group hint={t('settings.rules.mahram.help')}>
              <Switch
                name="mahram_enabled"
                checked={values.mahram_enabled}
                onChange={(checked) => {
                  set('mahram_enabled', checked);
                  if (checked && values.mahram_required_under_age === '') set('mahram_required_under_age', '45');
                }}
                label={t('settings.rules.mahram.label')}
              />
            </Field>
            {values.mahram_enabled ? whole('mahram_required_under_age', t('settings.unit.years')) : null}
            <Field label={t('settings.rules.passport_storage_places')} error={errors['settings.passport_storage_places']} span="full" hint={t('settings.rules.passport_storage_places.help')}>
              <Textarea name="passport_storage_places" value={values.passport_storage_places} onValueChange={(value) => set('passport_storage_places', value)} rows={4} />
            </Field>
          </FormGrid>
        </Card>

        <Card title={t('settings.pack.title')} subtitle={t('settings.pack.intro')}>
          <FormGrid columns={2}>
            <Field label={t('settings.pack.emergency_phone')} error={errors[`${PACK_PATH}.emergency_phone`]}>
              <Input name="pack_emergency_phone" type="tel" dir="ltr" value={values.pack.emergency_phone} onValueChange={(value) => packText('emergency_phone', value)} maxLength={PACK_PHONE_MAX} autoComplete="off" />
            </Field>
            <Field label={t('settings.pack.tags_per_traveller')} error={errors[`${PACK_PATH}.tags_per_traveller`]} required>
              <Input name="pack_tags_per_traveller" dir="ltr" inputMode="numeric" value={values.pack.tags_per_traveller} onValueChange={(value) => packText('tags_per_traveller', value)} maxLength={1} autoComplete="off" />
            </Field>
            <Field label={t('settings.pack.badge_shows')} group span="full">
              <div className="settings-checks">
                {BADGE_SHOWS.map((key) => (
                  <Checkbox
                    key={key}
                    name={`pack_show_${key}`}
                    checked={values.pack.badge_shows[key]}
                    onChange={(checked) => setPack(`badge_shows.${key}`, (pack) => ({ ...pack, badge_shows: { ...pack.badge_shows, [key]: checked } }))}
                    label={t(`settings.pack.show.${key}`)}
                  />
                ))}
              </div>
            </Field>
            {(['advice', 'advice_ar'] as const).map((name) => (
              <Field key={name} label={t(`settings.pack.${name}`)} error={errors[`${PACK_PATH}.${name}`]} span="full">
                <Textarea name={`pack_${name}`} dir={name === 'advice_ar' ? 'rtl' : undefined} value={values.pack[name]} onValueChange={(value) => setPack(name, (pack) => ({ ...pack, [name]: value }))} maxLength={PACK_ADVICE_MAX} rows={4} />
              </Field>
            ))}
          </FormGrid>
          <fieldset className="settings-phones">
            <legend>{t('settings.pack.phones')}</legend>
            <p className="bv-muted">{t('settings.pack.phones_hint', { max: PACK_USEFUL_PHONES_MAX })}</p>
            {values.pack.useful_phones.map((row, index) => {
              const at = `${PACK_PATH}.useful_phones.${index}`;
              const n = index + 1;
              return (
                <div key={index} className="settings-phones__row" role="group" aria-label={t('settings.pack.phone_row', { n })}>
                  <FormGrid columns={3}>
                    <Field label={t('settings.pack.phone_label')} error={errors[`${at}.label`]} required>
                      <Input name={`pack_phone_${n}_label`} value={row.label} onValueChange={(value) => phoneRow(index, 'label', value)} maxLength={PACK_LABEL_MAX} autoComplete="off" />
                    </Field>
                    <Field label={t('settings.pack.phone_label_ar')} error={errors[`${at}.label_ar`]}>
                      <Input name={`pack_phone_${n}_label_ar`} dir="rtl" value={row.label_ar} onValueChange={(value) => phoneRow(index, 'label_ar', value)} maxLength={PACK_LABEL_MAX} autoComplete="off" />
                    </Field>
                    <Field label={t('settings.pack.phone_number')} error={errors[`${at}.phone`]} required>
                      <Input name={`pack_phone_${n}_phone`} type="tel" dir="ltr" value={row.phone} onValueChange={(value) => phoneRow(index, 'phone', value)} maxLength={PACK_PHONE_MAX} autoComplete="off" />
                    </Field>
                  </FormGrid>
                  <Button
                    variant="ghost"
                    icon="delete"
                    onClick={() =>
                      setValues((before) => ({ ...before, pack: { ...before.pack, useful_phones: before.pack.useful_phones.filter((_, at2) => at2 !== index) } }))
                    }
                  >
                    {t('settings.pack.phone_remove', { n })}
                  </Button>
                </div>
              );
            })}
            {values.pack.useful_phones.length < PACK_USEFUL_PHONES_MAX ? (
              <Button icon="add" onClick={() => setValues((before) => ({ ...before, pack: { ...before.pack, useful_phones: [...before.pack.useful_phones, { label: '', label_ar: '', phone: '' }] } }))}>
                {t('settings.pack.phone_add')}
              </Button>
            ) : null}
          </fieldset>
        </Card>

        <div className="settings-savebar">
          <div className="bv-grow">{failure ? <Alert tone="danger">{failure}</Alert> : <span className="settings-savebar__state">{t(dirty ? 'settings.agency.unsaved' : 'settings.agency.up_to_date')}</span>}</div>
          {dirty ? (
            <Button
              icon="undo"
              disabled={save.isPending}
              onClick={() => {
                setValues(baseline);
                setErrors({});
                setFailure(null);
              }}
            >
              {t('settings.agency.discard')}
            </Button>
          ) : null}
          <Button type="submit" variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>

      <LogoCard agency={agency} />
      <PlanCard agency={agency} />
    </div>
  );
}

/** A blob as an address an <img> can show, released when it is no longer drawn. */
function useObjectUrl(blob: Blob | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return undefined;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

function LogoCard({ agency }: { agency: Agency }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const titleId = useId();
  const logoId = agency.logo_attachment_id;
  const image = useLogoImage(logoId);
  const url = useObjectUrl(logoId ? image.data : undefined);
  const setLogo = useSetLogo();
  const removeLogo = useRemoveLogo();

  const remove = async () => {
    if (!logoId) return;
    const sure = await confirm({ title: t('settings.logo.remove_title'), message: t('settings.logo.remove_message'), confirmLabel: t('settings.logo.remove'), tone: 'danger', confirmIcon: 'delete' });
    if (!sure) return;
    removeLogo.mutate(logoId, { onSuccess: () => toast.success(t('settings.logo.removed')), onError: (error) => toast.error(error) });
  };

  return (
    <Card title={<span id={titleId}>{t('settings.logo.title')}</span>} subtitle={t('settings.logo.subtitle')}>
      <div className="settings-logo" role="group" aria-labelledby={titleId}>
        <div className="settings-logo__frame">
          {!logoId ? t('settings.logo.none') : url ? <img src={url} alt={t('settings.logo.alt', { name: agency.trade_name })} /> : image.isError ? t('settings.logo.unreadable') : <Skeleton />}
        </div>
        <div className="settings-logo__side">
          <p className="bv-muted">{t('settings.logo.help')}</p>
          <div className="bv-row">
            <FileButton
              accept="image/png,image/jpeg,image/webp"
              maxBytes={MAX_LOGO_BYTES}
              icon="upload"
              loading={setLogo.isPending}
              disabled={removeLogo.isPending}
              onReject={() => toast.warning(t('settings.logo.too_large'))}
              onFile={(file) => setLogo.mutate({ file, previousId: logoId }, { onSuccess: () => toast.success(t('settings.logo.saved')), onError: (error) => toast.error(error) })}
            >
              {t(logoId ? 'settings.logo.replace' : 'settings.logo.choose')}
            </FileButton>
            {logoId ? (
              <Button variant="ghost" icon="delete" onClick={remove} loading={removeLogo.isPending} disabled={setLogo.isPending}>
                {t('settings.logo.remove')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}

/** What BrandHub set for the agency: shown, never changed from here. */
function PlanCard({ agency }: { agency: Agency }) {
  const { t, has } = useI18n();
  const plan = agency.subscription;
  const { limits, usage } = agency;
  // A seat limit that is reached stops additions; the monthly files are only counted, so going over is a notice.
  const within = (used: number, limit: number | null, kind: 'seat' | 'count') => {
    if (limit === null) return t('settings.plan.unlimited', { used });
    const note = kind === 'seat' ? (used >= limit ? 'full' : null) : used > limit ? 'over' : null;
    return (
      <span className="settings-plan-use">
        {t('settings.plan.used_of', { used, limit })}
        {note ? <Badge tone="warn">{t(`settings.plan.${note}`)}</Badge> : null}
      </span>
    );
  };
  const full = (limits.max_users !== null && usage.active_users >= limits.max_users) || (limits.max_branches !== null && usage.active_branches >= limits.max_branches);
  const status = plan ? (has(`settings.plan.status.${plan.status}`) ? t(`settings.plan.status.${plan.status}`) : plan.status) : null;

  return (
    <Card title={t('settings.plan.title')} subtitle={t('settings.plan.subtitle')}>
      <DescriptionList
        columns={3}
        items={[
          { label: t('settings.plan.name'), value: plan ? plan.plan_name : t('settings.plan.none') },
          { label: t('common.status'), value: status, hidden: !plan },
          {
            label: t('settings.plan.period'),
            hidden: !plan,
            value: plan ? (
              <>
                <DateText value={plan.starts_on} /> – {plan.ends_on ? <DateText value={plan.ends_on} /> : t('settings.plan.no_end')}
              </>
            ) : null,
          },
          { label: t('settings.plan.users'), value: within(usage.active_users, limits.max_users, 'seat') },
          { label: t('settings.plan.branches'), value: within(usage.active_branches, limits.max_branches, 'seat') },
          { label: t('settings.plan.bookings'), value: within(usage.bookings_this_month, limits.max_bookings_per_month, 'count') },
          { label: t('common.currency'), value: <Ltr>{agency.default_currency}</Ltr> },
          { label: t('settings.plan.timezone'), value: <Ltr>{agency.timezone}</Ltr> },
        ]}
      />
      {!plan && limits.plan_name ? <p className="settings-plan-note">{t('settings.plan.ended', { plan_name: limits.plan_name })}</p> : null}
      {full ? <p className="settings-plan-note">{t('settings.plan.full_note')}</p> : null}
    </Card>
  );
}
