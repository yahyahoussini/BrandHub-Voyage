// A payment made to a supplier: against one of its unpaid invoices, or as an advance matched to an invoice later.
import { useState, type FormEvent } from 'react';
import { OUT_METHODS, formatMoney, type OutMethod } from '@voyage/shared';
import { Alert, Button, DateInput, Field, FormGrid, Input, Modal, MoneyInput, Segmented, Select, Textarea, enumKey, formatDate, todayIso, useToast } from '@voyage/ui';
import { newIdempotencyKey } from '../../../../core/api';
import { useI18n } from '../../../../core/i18n';
import { bankAccountName, useBankAccounts, type SupplierChoice } from '../../data/common';
import { useCreatePayment, useUnpaidInvoices, type PaymentInput, type SupplierInvoice, type SupplierPaymentDetail } from '../../data/suppliers';
import { CURRENCY_CODE, fieldProblems, optional, readRate, useSay } from '../../lib';
import { CurrencyRate } from '../../parts/CurrencyRate';
import { SupplierPicker } from '../../parts/pickers';

const FIELDS = ['supplier_id', 'supplier_invoice_id', 'amount_minor', 'method', 'currency', 'fx_rate', 'paid_on', 'bank_account_id', 'reference', 'exchange_file_ref', 'notes'] as const;

export interface PaymentPreset {
  supplier?: SupplierChoice;
  invoice?: SupplierInvoice;
}

/** "F-2027-118 · Hôtel Dar Al Eiman — reste 12 000,00 SAR (échéance 10 févr. 2027)". */
function invoiceName(invoice: SupplierInvoice, t: (key: string, vars?: Record<string, string>) => string, lang: Parameters<typeof formatDate>[1]): string {
  const name = [invoice.number, invoice.label].filter(Boolean).join(' · ') || t('finance.invoices.without_number', { day: formatDate(invoice.issued_on, lang) });
  const due = invoice.due_on ? t('finance.invoices.due_short', { day: formatDate(invoice.due_on, lang) }) : '';
  return `${name} — ${t('finance.invoices.left_short', { amount: formatMoney(invoice.remaining_minor, invoice.currency) })}${due ? ` (${due})` : ''}`;
}

export function PaymentForm({ preset, onClose, onSaved }: { preset: PaymentPreset; onClose: () => void; onSaved?: (payment: SupplierPaymentDetail) => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const create = useCreatePayment();
  // Created once per form: a second press, or a retry after a lost answer, never pays twice.
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [supplier, setSupplier] = useState<SupplierChoice | null>(preset.supplier ?? (preset.invoice ? { id: preset.invoice.supplier_id, name: preset.invoice.supplier_name } : null));
  const [invoiceId, setInvoiceId] = useState(preset.invoice?.id ?? '');
  const [amount, setAmount] = useState<number | null>(preset.invoice?.remaining_minor ?? null);
  const [amountInvalid, setAmountInvalid] = useState(false);
  const [ownCurrency, setOwnCurrency] = useState(preset.invoice?.currency ?? preset.supplier?.default_currency ?? 'MAD');
  const [rate, setRate] = useState('');
  const [method, setMethod] = useState<OutMethod>('transfer');
  const [accountId, setAccountId] = useState('');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [exchangeRef, setExchangeRef] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const unpaid = useUnpaidInvoices(supplier?.id ?? '');
  // The invoice chosen: from the list once it is loaded, else the one the form was opened on.
  const invoice = invoiceId === '' ? null : (unpaid.data?.items.find((item) => item.id === invoiceId) ?? (preset.invoice?.id === invoiceId ? preset.invoice : null));
  // A payment against an invoice is in the invoice's currency.
  const currency = invoice?.currency ?? ownCurrency;
  const cash = method === 'cash';
  const accounts = useBankAccounts(currency, !cash && CURRENCY_CODE.test(currency));
  const say = useSay(currency);

  const clear = (name: string) => setErrors((before) => (before[name] ? { ...before, [name]: '' } : before));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const typedRate = currency === 'MAD' ? { rate: undefined, invalid: false } : readRate(rate);
    if (!supplier) found.supplier_id = t('common.field.required');
    if (amountInvalid || amount === null || amount < 1) found.amount_minor = t('finance.amount_required');
    else if (invoice && amount > invoice.remaining_minor) found.amount_minor = t('finance.payments.over_remaining', { remaining: formatMoney(invoice.remaining_minor, invoice.currency) });
    if (!CURRENCY_CODE.test(currency)) found.currency = t('finance.currency_invalid');
    if (typedRate.invalid) found.fx_rate = t('finance.fx.rate_invalid');
    if (paidOn === '') found.paid_on = t('common.field.required');
    else if (paidOn > todayIso()) found.paid_on = t('finance.not_in_future');
    setErrors(found);
    setFailure('');
    if (Object.keys(found).length > 0 || !supplier || amount === null) return;

    const input: PaymentInput = {
      supplier_id: supplier.id,
      amount_minor: amount,
      method,
      currency,
      paid_on: paidOn,
      ...(invoice ? { supplier_invoice_id: invoice.id } : {}),
      ...(typedRate.rate !== undefined ? { fx_rate: typedRate.rate } : {}),
      ...(!cash && accountId !== '' ? { bank_account_id: accountId } : {}),
      reference: optional(reference),
      exchange_file_ref: currency !== 'MAD' ? optional(exchangeRef) : undefined,
      notes: optional(notes),
    };
    create.mutate(
      { input, idempotencyKey },
      {
        onSuccess: (payment) => {
          toast.success(t('finance.payments.added'));
          onSaved?.(payment);
          onClose();
        },
        onError: (error) => {
          const { fields, unshown } = fieldProblems(error, FIELDS);
          setErrors(fields);
          if (unshown) setFailure(say(error));
        },
      },
    );
  };

  const invoiceOptions = (unpaid.data?.items ?? []).map((item) => ({ value: item.id, label: invoiceName(item, t, lang) }));
  if (preset.invoice && !invoiceOptions.some((option) => option.value === preset.invoice?.id) && supplier?.id === preset.invoice.supplier_id) {
    invoiceOptions.unshift({ value: preset.invoice.id, label: invoiceName(preset.invoice, t, lang) });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t('finance.payments.add')}
      description={t('finance.payments.add_text')}
      size="lg"
      dismissable={!create.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="finance-payment-form" variant="primary" icon="payment" loading={create.isPending}>
            {t('finance.payments.record')}
          </Button>
        </>
      }
    >
      <form id="finance-payment-form" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('finance.supplier')} error={errors.supplier_id} required span="full">
            <SupplierPicker
              value={supplier}
              invalid={Boolean(errors.supplier_id)}
              disabled={preset.invoice !== undefined}
              onChange={(next) => {
                setSupplier(next);
                setInvoiceId('');
                clear('supplier_id');
                if (next?.default_currency) setOwnCurrency(next.default_currency);
              }}
            />
          </Field>
          <Field
            label={t('finance.payments.invoice')}
            error={errors.supplier_invoice_id || (unpaid.isError ? say(unpaid.error) : '')}
            hint={invoice ? undefined : t('finance.payments.advance_hint')}
            span="full"
          >
            <Select
              value={invoiceId}
              disabled={!supplier || unpaid.isPending || preset.invoice !== undefined}
              placeholder={t('finance.payments.no_invoice')}
              options={invoiceOptions}
              onChange={(value) => {
                setInvoiceId(value);
                clear('supplier_invoice_id');
                const chosen = unpaid.data?.items.find((item) => item.id === value);
                if (chosen) setAmount(chosen.remaining_minor);
              }}
            />
          </Field>
          <Field label={t('common.amount')} error={errors.amount_minor} required>
            <MoneyInput value={amount} currency={currency} onChange={(minor) => { setAmount(minor); clear('amount_minor'); }} onValidityChange={setAmountInvalid} />
          </Field>
          <CurrencyRate
            currency={currency}
            currencyLocked={invoice !== null}
            currencyHint={invoice ? t('finance.payments.currency_of_invoice') : undefined}
            onCurrency={(next) => { setOwnCurrency(next); setAccountId(''); clear('currency'); }}
            rate={rate}
            onRate={(next) => { setRate(next); clear('fx_rate'); }}
            currencyError={errors.currency}
            rateError={errors.fx_rate}
          />
          <Field label={t('finance.method')} error={errors.method} group span="full">
            <Segmented<OutMethod>
              block
              value={method}
              onChange={(next) => { setMethod(next); setAccountId(''); clear('method'); }}
              options={OUT_METHODS.map((value) => ({ value, label: t(enumKey('out_method', value)) }))}
            />
          </Field>
          {cash ? (
            <div className="bv-span-full">
              <Alert tone="info">{t('finance.payments.cash_hint')}</Alert>
            </div>
          ) : (
            <Field label={t('finance.payments.bank_account')} error={errors.bank_account_id || (accounts.isError ? say(accounts.error) : '')} span="full">
              <Select
                value={accountId}
                placeholder={t('finance.payments.no_account')}
                disabled={accounts.isPending}
                options={(accounts.data?.items ?? []).map((account) => ({ value: account.id, label: bankAccountName(account) }))}
                onChange={(value) => { setAccountId(value); clear('bank_account_id'); }}
              />
            </Field>
          )}
          <Field label={t('finance.payments.paid_on')} error={errors.paid_on} required>
            <DateInput value={paidOn} max={todayIso()} onChange={(value) => { setPaidOn(value); clear('paid_on'); }} />
          </Field>
          <Field label={t('common.reference')} error={errors.reference} hint={t('finance.payments.reference_hint')}>
            <Input value={reference} dir="ltr" maxLength={120} onValueChange={(value) => { setReference(value); clear('reference'); }} />
          </Field>
          {currency !== 'MAD' ? (
            <Field label={t('finance.payments.exchange_file_ref')} error={errors.exchange_file_ref} hint={t('finance.payments.exchange_file_hint')} span="full">
              <Input value={exchangeRef} dir="ltr" maxLength={120} onValueChange={(value) => { setExchangeRef(value); clear('exchange_file_ref'); }} />
            </Field>
          ) : null}
          <Field label={t('common.notes')} error={errors.notes} span="full">
            <Textarea value={notes} rows={2} maxLength={2000} onValueChange={setNotes} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
