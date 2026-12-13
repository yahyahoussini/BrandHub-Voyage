// A cost line of a departure: a budget estimate, or what a supplier actually billed.
import { useState, type FormEvent } from 'react';
import { Alert, Button, Field, FormGrid, Input, Modal, MoneyInput, Segmented, Select, Switch, Textarea, formatNumber, useToast } from '@voyage/ui';
import { useI18n } from '../../../../core/i18n';
import type { SupplierChoice } from '../../data/common';
import { COST_BASES, COST_KINDS, useSaveCost, type CostBasis, type CostInput, type CostKind, type CostLine } from '../../data/costs';
import { CURRENCY_CODE, fieldProblems, hasAtMostDecimals, optional, parseDecimal, readRate, useSay } from '../../lib';
import { CurrencyRate } from '../../parts/CurrencyRate';
import { SupplierPicker } from '../../parts/pickers';

const FIELDS = ['kind', 'label', 'supplier_id', 'basis', 'unit_cost_minor', 'currency', 'fx_rate', 'quantity', 'is_actual', 'notes'] as const;

export function CostForm({ departureId, paxConfirmed, line, onClose }: { departureId: string; paxConfirmed: number; line: CostLine | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const save = useSaveCost(departureId);
  const [kind, setKind] = useState<CostKind | ''>(line?.kind ?? '');
  const [label, setLabel] = useState(line?.label ?? '');
  const [supplier, setSupplier] = useState<SupplierChoice | null>(line?.supplier_id ? { id: line.supplier_id, name: line.supplier_name ?? '…' } : null);
  const [basis, setBasis] = useState<CostBasis>(line?.basis ?? 'fixed');
  const [unit, setUnit] = useState<number | null>(line?.unit_cost_minor ?? null);
  const [unitInvalid, setUnitInvalid] = useState(false);
  const [currency, setCurrency] = useState(line?.currency ?? 'MAD');
  const [rate, setRate] = useState(line && line.currency !== 'MAD' ? String(line.fx_rate) : '');
  const [quantity, setQuantity] = useState(line ? String(line.quantity) : '');
  const [actual, setActual] = useState(line?.is_actual ?? false);
  const [notes, setNotes] = useState(line?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const say = useSay(currency);

  const clear = (name: string) => setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const typedRate = currency === 'MAD' ? { rate: undefined, invalid: false } : readRate(rate);
    const typedQuantity = parseDecimal(quantity);
    if (kind === '') found.kind = t('common.field.required');
    if (label.trim() === '') found.label = t('common.field.required');
    if (unitInvalid || unit === null) found.unit_cost_minor = t('finance.costs.unit_required');
    if (!CURRENCY_CODE.test(currency)) found.currency = t('finance.currency_invalid');
    if (typedRate.invalid) found.fx_rate = t('finance.fx.rate_invalid');
    if (typedQuantity !== null && (Number.isNaN(typedQuantity) || typedQuantity > 1_000_000 || !hasAtMostDecimals(typedQuantity, 2))) found.quantity = t('finance.costs.quantity_invalid');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || kind === '' || unit === null) return;

    const full: CostInput = {
      kind,
      label: label.trim(),
      basis,
      unit_cost_minor: unit,
      currency,
      ...(typedRate.rate !== undefined ? { fx_rate: typedRate.rate } : {}),
      ...(typedQuantity !== null ? { quantity: typedQuantity } : {}),
      supplier_id: supplier?.id ?? null,
      is_actual: actual,
      notes: optional(notes) ?? null,
    };
    const done = {
      onSuccess: () => {
        toast.success(t(line ? 'finance.costs.saved' : 'finance.costs.added'));
        onClose();
      },
      onError: (error: unknown) => {
        const { fields, unshown } = fieldProblems(error, FIELDS);
        setErrors(fields);
        if (unshown) setFailure(say(error));
      },
    };
    if (line === null) {
      save.mutate({ input: full }, done);
      return;
    }
    // Only what changed is sent: an untouched foreign line keeps the rate it was entered at.
    const patch: Partial<CostInput> = {};
    if (full.kind !== line.kind) patch.kind = full.kind;
    if (full.label !== line.label) patch.label = full.label;
    if (full.basis !== line.basis) patch.basis = full.basis;
    if (full.unit_cost_minor !== line.unit_cost_minor) patch.unit_cost_minor = full.unit_cost_minor;
    if (full.currency !== line.currency) patch.currency = full.currency;
    if (full.fx_rate !== undefined && full.fx_rate !== line.fx_rate) patch.fx_rate = full.fx_rate;
    if (full.quantity !== undefined && full.quantity !== line.quantity) patch.quantity = full.quantity;
    if (full.supplier_id !== line.supplier_id) patch.supplier_id = full.supplier_id;
    if (full.is_actual !== line.is_actual) patch.is_actual = full.is_actual;
    if (full.notes !== line.notes) patch.notes = full.notes;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    save.mutate({ id: line.id, input: patch }, done);
  };

  const quantityHint =
    quantity.trim() === '' && line === null
      ? basis === 'per_pax'
        ? t('finance.costs.quantity_default_pax', { count: paxConfirmed })
        : t('finance.costs.quantity_default_one')
      : basis === 'per_room_night'
        ? t('finance.costs.quantity_room_nights')
        : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      title={t(line ? 'finance.costs.edit_title' : 'finance.costs.add')}
      size="lg"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="finance-cost-form" variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="finance-cost-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('finance.costs.kind')} error={errors.kind} required>
            <Select<CostKind>
              value={kind}
              placeholder={t('common.select')}
              onChange={(value) => { setKind(value); clear('kind'); }}
              options={COST_KINDS.map((value) => ({ value, label: t(`finance.cost_kind.${value}`) }))}
            />
          </Field>
          <Field label={t('finance.costs.label')} error={errors.label} required>
            <Input value={label} maxLength={200} data-autofocus onValueChange={(value) => { setLabel(value); clear('label'); }} />
          </Field>
          <Field label={t('finance.supplier')} error={errors.supplier_id} span="full">
            <SupplierPicker value={supplier} onChange={(next) => { setSupplier(next); clear('supplier_id'); }} />
          </Field>
          <Field label={t('finance.costs.basis')} error={errors.basis} group span="full">
            <Segmented<CostBasis> block value={basis} onChange={(next) => { setBasis(next); clear('basis'); }} options={COST_BASES.map((value) => ({ value, label: t(`finance.cost_basis.${value}`) }))} />
          </Field>
          <Field label={t('finance.costs.unit_cost')} error={errors.unit_cost_minor} required>
            <MoneyInput value={unit} currency={currency} onChange={(minor) => { setUnit(minor); clear('unit_cost_minor'); }} onValidityChange={setUnitInvalid} />
          </Field>
          <Field label={t('finance.costs.quantity')} error={errors.quantity} hint={quantityHint}>
            <Input value={quantity} inputMode="decimal" dir="ltr" maxLength={12} onValueChange={(value) => { setQuantity(value); clear('quantity'); }} />
          </Field>
          <CurrencyRate
            currency={currency}
            onCurrency={(next) => { setCurrency(next); clear('currency'); }}
            rate={rate}
            onRate={(next) => { setRate(next); clear('fx_rate'); }}
            currencyError={errors.currency}
            rateError={errors.fx_rate}
          />
          <Field label={t('finance.costs.nature')} group span="full">
            <Switch checked={actual} onChange={setActual} label={t('finance.costs.is_actual')} description={t('finance.costs.is_actual_hint')} />
          </Field>
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
          </Field>
        </FormGrid>
        {line ? <p className="bv-muted">{t('finance.costs.total_now', { total: formatNumber(line.total_mad_minor / 100, lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}</p> : null}
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
