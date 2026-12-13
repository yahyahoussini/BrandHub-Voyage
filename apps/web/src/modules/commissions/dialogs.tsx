// Paying a settlement and voiding one: the two moves of a statement once it is drawn up.
import { useState } from 'react';
import { Alert, Button, ConfirmDialog, DateInput, DescriptionList, Field, FormGrid, Input, Modal, Money, Select, Textarea, newIdempotencyKey, todayIso, useI18n, useToast } from '@voyage/ui';
import { PAY_METHODS, usePaySettlement, useVoidSettlement, type PayMethod, type Settlement } from './data';
import { useSay } from './lib';

export function PayDialog({ settlement, onClose }: { settlement: Settlement; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const pay = usePaySettlement(settlement.id);
  // One key per form: a second press after a lost answer replays the payment instead of paying twice.
  const [idempotencyKey] = useState(() => newIdempotencyKey());
  const zero = settlement.total_minor === 0;
  // Cash leaves the drawer only for what the agency pays; a statement worth nothing is closed by offset only.
  const methods = PAY_METHODS.filter((method) => (zero ? method === 'offset' : settlement.direction === 'payable' || method !== 'cash'));
  const [method, setMethod] = useState<PayMethod | ''>(zero ? 'offset' : '');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const today = todayIso();

  const submit = () => {
    const found: Record<string, string> = {};
    if (method === '') found.method = t('common.field.required');
    if (paidOn === '') found.paid_on = t('common.field.required');
    else if (paidOn > today) found.paid_on = t('commissions.form.not_after_today');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0 || method === '') return;
    pay.mutate(
      { input: { method, paid_on: paidOn, ...(reference.trim() !== '' ? { reference: reference.trim() } : {}) }, idempotencyKey },
      {
        onSuccess: () => {
          toast.success(t(settlement.direction === 'payable' ? 'commissions.pay.done_payable' : 'commissions.pay.done_receivable', { number: settlement.number }));
          onClose();
        },
        onError: setFailure,
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t(settlement.direction === 'payable' ? 'commissions.pay.title_payable' : 'commissions.pay.title_receivable', { number: settlement.number })}
      dismissable={!pay.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={pay.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="payment" loading={pay.isPending} onClick={submit}>
            {t(settlement.direction === 'payable' ? 'commissions.pay.confirm_payable' : 'commissions.pay.confirm_receivable')}
          </Button>
        </>
      }
    >
      <div className="bv-stack">
        <DescriptionList
          layout="inline"
          columns={1}
          items={[
            { label: t('commissions.col.earner'), value: settlement.earner_name },
            { label: t('commissions.settlement.earned'), value: <Money minor={settlement.earned_minor} currency={settlement.currency ?? undefined} /> },
            { label: t('commissions.settlement.deductions'), value: <Money minor={settlement.deductions_minor} currency={settlement.currency ?? undefined} />, hidden: settlement.deductions_minor === 0 },
            { label: t('common.total'), value: <Money minor={settlement.total_minor} currency={settlement.currency ?? undefined} strong /> },
          ]}
        />
        {failure !== null ? <Alert tone="danger">{say(failure)}</Alert> : null}
        <FormGrid columns={2}>
          <Field label={t('commissions.field.method')} error={errors.method} required>
            <Select<PayMethod>
              value={method}
              onChange={setMethod}
              placeholder={t('common.select')}
              options={methods.map((value) => ({ value, label: t(`commissions.method.${value}`) }))}
            />
          </Field>
          <Field label={t('commissions.field.paid_on')} error={errors.paid_on} required>
            <DateInput value={paidOn} onChange={setPaidOn} max={today} />
          </Field>
          <Field label={t('common.reference')} hint={t('commissions.pay.reference_hint')} span="full">
            <Input value={reference} onValueChange={setReference} maxLength={120} dir="ltr" />
          </Field>
        </FormGrid>
        {method !== '' ? <p className="bv-muted">{t(`commissions.pay.method_hint.${method}`)}</p> : null}
      </div>
    </Modal>
  );
}

export function VoidDialog({ settlement, onClose }: { settlement: Settlement; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const cancel = useVoidSettlement(settlement.id);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  return (
    <ConfirmDialog
      open
      tone="danger"
      title={t('commissions.void.title', { number: settlement.number })}
      message={t(settlement.status === 'paid' ? 'commissions.void.message_paid' : 'commissions.void.message_draft')}
      confirmLabel={t('commissions.void.confirm')}
      busy={cancel.isPending}
      onCancel={onClose}
      onConfirm={() => {
        if (reason.trim().length < 3) {
          setError(t('commissions.form.reason_short'));
          return;
        }
        cancel.mutate(reason.trim(), {
          onSuccess: () => {
            toast.success(t('commissions.void.done', { number: settlement.number }));
            onClose();
          },
          onError: (failure) => setError(say(failure)),
        });
      }}
    >
      <Field label={t('common.reason')} error={error} required>
        <Textarea value={reason} onValueChange={(value) => { setReason(value); setError(''); }} maxLength={500} />
      </Field>
    </ConfirmDialog>
  );
}
