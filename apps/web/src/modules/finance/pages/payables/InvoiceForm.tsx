// A supplier invoice received: entered, or corrected while nothing is paid on it.
import { useState, type FormEvent } from 'react';
import { Alert, Button, DateInput, Field, FormGrid, Input, Modal, MoneyInput, Textarea, todayIso, useToast } from '@voyage/ui';
import { useI18n } from '../../../../core/i18n';
import type { DepartureChoice, SupplierChoice } from '../../data/common';
import { useSaveInvoice, type InvoiceInput, type SupplierInvoice } from '../../data/suppliers';
import { CURRENCY_CODE, fieldProblems, optional, readRate, useSay } from '../../lib';
import { CurrencyRate } from '../../parts/CurrencyRate';
import { DeparturePicker, SupplierPicker } from '../../parts/pickers';

const FIELDS = ['supplier_id', 'amount_minor', 'currency', 'fx_rate', 'issued_on', 'due_on', 'number', 'label', 'departure_id', 'notes'] as const;

export function InvoiceForm({ invoice, onClose, onSaved }: { invoice: SupplierInvoice | null; onClose: () => void; onSaved?: (invoice: SupplierInvoice) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const save = useSaveInvoice();
  const [supplier, setSupplier] = useState<SupplierChoice | null>(invoice ? { id: invoice.supplier_id, name: invoice.supplier_name } : null);
  const [number, setNumber] = useState(invoice?.number ?? '');
  const [label, setLabel] = useState(invoice?.label ?? '');
  const [amount, setAmount] = useState<number | null>(invoice?.amount_minor ?? null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [currency, setCurrency] = useState(invoice?.currency ?? 'MAD');
  const [rate, setRate] = useState(invoice && invoice.currency !== 'MAD' ? String(invoice.fx_rate) : '');
  const [issuedOn, setIssuedOn] = useState(invoice?.issued_on ?? todayIso());
  const [dueOn, setDueOn] = useState(invoice?.due_on ?? '');
  const [departure, setDeparture] = useState<DepartureChoice | null>(
    invoice?.departure_id ? ({ id: invoice.departure_id, code: invoice.departure_code ?? '…', title: '' } as DepartureChoice) : null,
  );
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const say = useSay(currency);

  const clear = (name: string) => setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const typedRate = currency === 'MAD' ? { rate: undefined, invalid: false } : readRate(rate);
    if (!supplier) found.supplier_id = t('common.field.required');
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('finance.amount_required');
    if (!CURRENCY_CODE.test(currency)) found.currency = t('finance.currency_invalid');
    if (typedRate.invalid) found.fx_rate = t('finance.fx.rate_invalid');
    if (issuedOn === '') found.issued_on = t('common.field.required');
    if (dueOn !== '' && issuedOn !== '' && dueOn < issuedOn) found.due_on = t('finance.invoices.due_before_issue');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || !supplier || amount === null) return;

    const done = {
      onSuccess: (saved: SupplierInvoice) => {
        toast.success(t(invoice ? 'finance.invoices.saved' : 'finance.invoices.added'));
        onSaved?.(saved);
        onClose();
      },
      onError: (error: unknown) => {
        const { fields, unshown } = fieldProblems(error, FIELDS);
        setErrors(fields);
        if (unshown) setFailure(say(error));
      },
    };

    const full: InvoiceInput = {
      supplier_id: supplier.id,
      amount_minor: amount,
      currency,
      ...(typedRate.rate !== undefined ? { fx_rate: typedRate.rate } : {}),
      issued_on: issuedOn,
      due_on: dueOn === '' ? null : dueOn,
      number: optional(number) ?? null,
      label: optional(label) ?? null,
      departure_id: departure?.id ?? null,
      notes: optional(notes) ?? null,
    };
    if (invoice === null) {
      save.mutate({ input: full }, done);
      return;
    }
    // Only what changed is sent: an untouched foreign invoice keeps the rate it was booked at.
    const patch: Partial<InvoiceInput> = {};
    if (full.supplier_id !== invoice.supplier_id) patch.supplier_id = full.supplier_id;
    if (full.amount_minor !== invoice.amount_minor) patch.amount_minor = full.amount_minor;
    if (full.currency !== invoice.currency) patch.currency = full.currency;
    if (full.fx_rate !== undefined && full.fx_rate !== invoice.fx_rate) patch.fx_rate = full.fx_rate;
    if (full.issued_on !== invoice.issued_on) patch.issued_on = full.issued_on;
    if (full.due_on !== invoice.due_on) patch.due_on = full.due_on;
    if (full.number !== invoice.number) patch.number = full.number;
    if (full.label !== invoice.label) patch.label = full.label;
    if (full.departure_id !== invoice.departure_id) patch.departure_id = full.departure_id;
    if (full.notes !== invoice.notes) patch.notes = full.notes;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    save.mutate({ id: invoice.id, input: patch }, done);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t(invoice ? 'finance.invoices.edit_title' : 'finance.invoices.add')}
      description={invoice ? t('finance.invoices.edit_text') : undefined}
      size="lg"
      dismissable={!save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="finance-invoice-form" variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="finance-invoice-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('finance.supplier')} error={errors.supplier_id} required span="full">
            <SupplierPicker
              value={supplier}
              invalid={Boolean(errors.supplier_id)}
              onChange={(next) => {
                setSupplier(next);
                clear('supplier_id');
                if (invoice === null && next?.default_currency) setCurrency(next.default_currency);
              }}
            />
          </Field>
          <Field label={t('finance.invoices.number')} error={errors.number} hint={t('finance.invoices.number_hint')}>
            <Input value={number} dir="ltr" maxLength={60} onValueChange={(value) => { setNumber(value); clear('number'); }} />
          </Field>
          <Field label={t('finance.invoices.label')} error={errors.label}>
            <Input value={label} maxLength={200} onValueChange={(value) => { setLabel(value); clear('label'); }} />
          </Field>
          <Field label={t('common.amount')} error={errors.amount_minor} required>
            <MoneyInput value={amount} currency={currency} onChange={(minor) => { setAmount(minor); clear('amount_minor'); }} onValidityChange={setAmountInvalid} />
          </Field>
          <CurrencyRate
            currency={currency}
            onCurrency={(next) => { setCurrency(next); clear('currency'); }}
            rate={rate}
            onRate={(next) => { setRate(next); clear('fx_rate'); }}
            currencyError={errors.currency}
            rateError={errors.fx_rate}
          />
          <Field label={t('finance.invoices.issued_on')} error={errors.issued_on} required>
            <DateInput value={issuedOn} onChange={(value) => { setIssuedOn(value); clear('issued_on'); }} />
          </Field>
          <Field label={t('finance.invoices.due_on')} error={errors.due_on}>
            <DateInput value={dueOn} min={issuedOn || undefined} onChange={(value) => { setDueOn(value); clear('due_on'); }} />
          </Field>
          <Field label={t('finance.departure')} error={errors.departure_id} hint={t('finance.invoices.departure_hint')} span="full">
            <DeparturePicker value={departure} onChange={(next) => { setDeparture(next); clear('departure_id'); }} />
          </Field>
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
