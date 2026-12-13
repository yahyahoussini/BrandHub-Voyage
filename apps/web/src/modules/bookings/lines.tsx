// One line of a sale as a form: a service of the catalogue or a free line, with its sale price and, where the
// user may see costs, its cost and supplier. Used when composing an à la carte sale and on the file page.
import { AsyncSelect, DateInput, Field, FormGrid, Input, Money, MoneyInput, Select, enumKey, useI18n, type Translate } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { searchServices, searchSuppliers } from './data';
import { lineTotal, parseQuantity, parseRate, trimOrNull } from './lib';
import { WRITABLE_LINE_KINDS, type LineInput, type Service, type WritableLineKind } from './types';

export interface LineDraft {
  service: Service | null;
  kind: WritableLineKind;
  label: string;
  quantity: string;
  unit_price_minor: number | null;
  starts_on: string;
  ends_on: string;
  /** Who the line is for: '' is the whole file. The caller decides what the ids are (persons, or travellers of a file). */
  traveller: string;
  cost_minor: number | null;
  /** The cost is still the catalogue's list cost times the quantity (nobody typed another one). */
  cost_from_list: boolean;
  cost_currency: string;
  fx_rate: string;
  supplier: { id: string; name: string } | null;
  supplier_ref: string;
}

export function emptyLine(kind: WritableLineKind, currency: string): LineDraft {
  return {
    service: null,
    kind,
    label: '',
    quantity: '1',
    unit_price_minor: null,
    starts_on: '',
    ends_on: '',
    traveller: '',
    cost_minor: null,
    cost_from_list: false,
    cost_currency: currency,
    fx_rate: '',
    supplier: null,
    supplier_ref: '',
  };
}

/** What choosing a catalogue service fills in: its kind and name, its list price when it is in the file's currency, its list cost and supplier. */
export function applyService(draft: LineDraft, service: Service | null, currency: string): LineDraft {
  if (!service) return { ...draft, service: null, cost_from_list: false };
  const quantity = parseQuantity(draft.quantity) ?? 1;
  const hasListCost = typeof service.default_cost_minor === 'number';
  const kind = (WRITABLE_LINE_KINDS as readonly string[]).includes(service.kind) ? (service.kind as WritableLineKind) : draft.kind;
  return {
    ...draft,
    service,
    kind,
    label: service.name,
    unit_price_minor: service.currency === currency && service.default_price_minor !== null ? service.default_price_minor : draft.unit_price_minor,
    cost_minor: hasListCost ? Math.round((service.default_cost_minor as number) * quantity) : draft.cost_minor,
    cost_from_list: hasListCost,
    cost_currency: hasListCost ? service.currency : draft.cost_currency,
    supplier: service.supplier_id && service.supplier_name ? { id: service.supplier_id, name: service.supplier_name } : draft.supplier,
  };
}

/**
 * A new quantity. The cost is the whole line's: while it is still the catalogue's list cost times the quantity,
 * it follows the quantity; a cost typed by hand is left alone.
 */
export function withQuantity(draft: LineDraft, quantity: string): LineDraft {
  const listCost = draft.service?.default_cost_minor;
  const count = parseQuantity(quantity);
  if (draft.cost_from_list && typeof listCost === 'number' && count !== null) return { ...draft, quantity, cost_minor: Math.round(listCost * count) };
  return { ...draft, quantity };
}

export function validateLine(draft: LineDraft, t: Translate, currency: string): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!draft.label.trim()) problems.label = t('common.field.required');
  if (parseQuantity(draft.quantity) === null) problems.quantity = t('bookings.line.quantity_invalid');
  if (draft.unit_price_minor === null) problems.unit_price_minor = t('bookings.line.price_required');
  if (draft.starts_on && draft.ends_on && draft.ends_on < draft.starts_on) problems.ends_on = t('bookings.field.end_before_start');
  if (draft.cost_currency !== currency && draft.fx_rate.trim() !== '' && parseRate(draft.fx_rate) === null) problems.fx_rate = t('bookings.line.fx_rate_invalid');
  return problems;
}

/** The line as the server reads it. Costs are sent only by a form that shows them. */
export function lineBody(draft: LineDraft, withCosts: boolean, currency: string): LineInput & { kind: WritableLineKind; label: string } {
  const body: LineInput & { kind: WritableLineKind; label: string } = {
    kind: draft.kind,
    label: draft.label.trim(),
    quantity: parseQuantity(draft.quantity) ?? 1,
    unit_price_minor: draft.unit_price_minor ?? 0,
    starts_on: draft.starts_on || null,
    ends_on: draft.ends_on || null,
  };
  if (draft.service) body.service_catalog_id = draft.service.id;
  if (withCosts) {
    body.cost_minor = draft.cost_minor ?? 0;
    body.cost_currency = draft.cost_currency;
    const rate = draft.cost_currency !== currency ? parseRate(draft.fx_rate) : null;
    if (rate !== null) body.fx_rate = rate;
    body.supplier_id = draft.supplier?.id ?? null;
    body.supplier_ref = trimOrNull(draft.supplier_ref);
  }
  return body;
}

export function draftTotal(draft: LineDraft): number {
  return lineTotal(parseQuantity(draft.quantity) ?? 0, draft.unit_price_minor ?? 0);
}

const COST_CURRENCIES = ['MAD', 'SAR', 'EUR', 'USD', 'AED', 'TRY'];

export interface LineFieldsProps {
  draft: LineDraft;
  onChange: (draft: LineDraft) => void;
  errors: Record<string, string>;
  /** The file's currency: sale prices are in it. */
  currency: string;
  /** Draws the cost, its currency and rate, the supplier and its reference. */
  showCosts: boolean;
  /** The people a line can be tied to. Empty: the field is not drawn. */
  travellers: ReadonlyArray<{ id: string; label: string }>;
  /** Kinds left out of the list (a package cannot be written on a departure file). */
  withoutKinds?: ReadonlyArray<WritableLineKind>;
  /** A line that came from a departure's extra keeps its kind. */
  lockKind?: boolean;
}

export function LineFields({ draft, onChange, errors, currency, showCosts, travellers, withoutKinds, lockKind }: LineFieldsProps) {
  const { t } = useI18n();
  const { can } = useAuth();
  const set = (patch: Partial<LineDraft>) => onChange({ ...draft, ...patch });
  const kinds = WRITABLE_LINE_KINDS.filter((k) => !withoutKinds?.includes(k) || k === draft.kind);
  const currencies = COST_CURRENCIES.includes(draft.cost_currency) ? COST_CURRENCIES : [...COST_CURRENCIES, draft.cost_currency];
  const total = draftTotal(draft);

  return (
    <div className="bv-stack">
      {can('catalogue.read') && !lockKind && (
        <Field label={t('bookings.line.service')} hint={t('bookings.line.service_hint')}>
          <AsyncSelect<Service>
            value={draft.service}
            onChange={(service) => onChange(applyService(draft, service, currency))}
            load={(q, signal) => searchServices(q, signal)}
            getKey={(s) => s.id}
            getLabel={(s) => s.name}
            renderOption={(s) => (
              <span className="bookings-option">
                <span className="bookings-option__title">{s.name}</span>
                <span className="bookings-option__facts bv-muted">
                  {[t(enumKey('service_kind', s.kind)), s.code, s.supplier_name].filter(Boolean).join(' · ')}
                  {s.default_price_minor !== null ? (
                    <>
                      {' · '}
                      <Money minor={s.default_price_minor} currency={s.currency} />
                    </>
                  ) : null}
                </span>
              </span>
            )}
            placeholder={t('bookings.line.service_search')}
            leadingIcon="service"
          />
        </Field>
      )}
      <FormGrid columns={2}>
        <Field label={t('bookings.line.kind')} required>
          <Select<WritableLineKind>
            value={draft.kind}
            onChange={(kind) => kind && set({ kind })}
            disabled={lockKind}
            options={kinds.map((k) => ({ value: k, label: t(enumKey('booking_line_kind', k)) }))}
          />
        </Field>
        <Field label={t('bookings.line.label')} required error={errors.label}>
          <Input value={draft.label} onValueChange={(label) => set({ label })} placeholder={t('bookings.line.label_placeholder')} maxLength={300} />
        </Field>
        <Field label={t('bookings.line.quantity')} required error={errors.quantity}>
          <Input value={draft.quantity} onValueChange={(quantity) => onChange(withQuantity(draft, quantity))} inputMode="decimal" dir="ltr" className="bv-num" />
        </Field>
        <Field label={t('bookings.line.unit_price')} required error={errors.unit_price_minor}>
          <MoneyInput value={draft.unit_price_minor} onChange={(unit_price_minor) => set({ unit_price_minor })} currency={currency} />
        </Field>
        <Field label={t('bookings.line.starts_on')} error={errors.starts_on}>
          <DateInput value={draft.starts_on} onChange={(starts_on) => set({ starts_on })} />
        </Field>
        <Field label={t('bookings.line.ends_on')} error={errors.ends_on}>
          <DateInput value={draft.ends_on} onChange={(ends_on) => set({ ends_on })} min={draft.starts_on || undefined} />
        </Field>
        {travellers.length > 0 && (
          <Field label={t('bookings.line.for_traveller')}>
            <Select value={draft.traveller} onChange={(traveller) => set({ traveller })} placeholder={t('bookings.line.for_everyone')} options={travellers.map((x) => ({ value: x.id, label: x.label }))} />
          </Field>
        )}
        <Field label={t('bookings.line.total')}>
          <output className="bookings-output">
            <Money minor={total} currency={currency} strong />
          </output>
        </Field>
      </FormGrid>

      {showCosts && (
        <fieldset className="bookings-fieldset">
          <legend className="bookings-fieldset__legend">{t('bookings.line.cost_title')}</legend>
          <FormGrid columns={2}>
            <Field label={t('bookings.line.cost')} error={errors.cost_minor}>
              <MoneyInput value={draft.cost_minor} onChange={(cost_minor) => set({ cost_minor, cost_from_list: false })} currency={draft.cost_currency} />
            </Field>
            <Field label={t('bookings.line.cost_currency')}>
              <Select value={draft.cost_currency} onChange={(code) => code && set({ cost_currency: code, cost_from_list: false })} options={currencies.map((code) => ({ value: code, label: code === 'MAD' ? 'MAD (DH)' : code }))} />
            </Field>
            {draft.cost_currency !== currency && (
              <Field label={t('bookings.line.fx_rate', { currency: draft.cost_currency })} hint={t('bookings.line.fx_rate_hint')} error={errors.fx_rate}>
                <Input value={draft.fx_rate} onValueChange={(fx_rate) => set({ fx_rate })} inputMode="decimal" dir="ltr" className="bv-num" />
              </Field>
            )}
            <Field label={t('bookings.line.supplier')} error={errors.supplier_id}>
              <AsyncSelect<{ id: string; name: string }>
                value={draft.supplier}
                onChange={(supplier) => set({ supplier })}
                load={async (q, signal) => (can('catalogue.read') ? searchSuppliers(q, signal) : [])}
                getKey={(s) => s.id}
                getLabel={(s) => s.name}
                placeholder={t('bookings.line.supplier_search')}
                disabled={!can('catalogue.read')}
              />
            </Field>
            <Field label={t('bookings.line.supplier_ref')} error={errors.supplier_ref}>
              <Input value={draft.supplier_ref} onValueChange={(supplier_ref) => set({ supplier_ref })} dir="ltr" maxLength={120} />
            </Field>
            {draft.cost_currency === currency && draft.cost_minor !== null && (
              <Field label={t('bookings.line.margin')}>
                <output className="bookings-output">
                  <Money minor={total - draft.cost_minor} currency={currency} tone={total - draft.cost_minor < 0 ? 'danger' : 'default'} signed />
                </output>
              </Field>
            )}
          </FormGrid>
        </fieldset>
      )}
    </div>
  );
}
