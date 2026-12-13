// The detail of a supplier invoice and of a supplier payment, with what may still be done to each.
import { useState } from 'react';
import { formatMoney } from '@voyage/shared';
import { Alert, AppLink, Button, DateText, DescriptionList, Drawer, Field, Money, QueryState, Select, Table, enumKey, formatDate, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../../../core/auth';
import { useI18n } from '../../../../core/i18n';
import {
  useAllocatePayment,
  useReversePayment,
  useSupplierInvoice,
  useSupplierPayment,
  useUnpaidInvoices,
  useVoidInvoice,
  type SupplierInvoice,
  type SupplierPayment,
} from '../../data/suppliers';
import { rateText, useSay } from '../../lib';
import { ReasonDialog } from '../../parts/ReasonDialog';
import { InvoiceStatusPill, PaymentStatePill } from './pills';

export function InvoiceDrawer({
  id,
  onClose,
  onPay,
  onEdit,
  onOpenPayment,
}: {
  id: string | null;
  onClose: () => void;
  onPay: (invoice: SupplierInvoice) => void;
  onEdit: (invoice: SupplierInvoice) => void;
  onOpenPayment: (id: string) => void;
}) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const invoice = useSupplierInvoice(id);
  const voidInvoice = useVoidInvoice();
  const [voiding, setVoiding] = useState(false);
  const [failure, setFailure] = useState('');
  const say = useSay(invoice.data?.currency);
  const mayWrite = can('finance.write');

  const paymentColumns: Column<SupplierPayment>[] = [
    { key: 'paid_on', header: t('finance.payments.paid_on'), render: (payment) => <DateText value={payment.paid_on} /> },
    { key: 'method', header: t('finance.method'), primary: true, render: (payment) => t(enumKey('out_method', payment.method)) },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (payment) => <Money minor={payment.amount_minor} currency={payment.currency} tone={payment.reversed_at ? 'muted' : 'default'} /> },
    { key: 'state', header: t('common.status'), render: (payment) => <PaymentStatePill reversed={payment.reversed_at !== null} /> },
  ];

  return (
    <Drawer open={id !== null} onClose={onClose} title={t('finance.invoices.detail')} size="lg">
      {id !== null ? (
        <QueryState query={invoice}>
          {(loaded) => (
            <div className="bv-stack bv-stack--lg">
              {loaded.status === 'void' ? (
                <Alert tone="danger" title={t('finance.invoices.voided_title')}>
                  <DateText value={loaded.voided_at} format="datetime" />
                  {loaded.void_reason ? ` — ${loaded.void_reason}` : ''}
                </Alert>
              ) : null}
              <DescriptionList
                columns={2}
                items={[
                  { label: t('finance.supplier'), value: loaded.supplier_name, wide: true },
                  { label: t('finance.invoices.number'), value: loaded.number ? <span dir="ltr">{loaded.number}</span> : null },
                  { label: t('finance.invoices.label'), value: loaded.label },
                  { label: t('finance.invoices.issued_on'), value: <DateText value={loaded.issued_on} /> },
                  { label: t('finance.invoices.due_on'), value: loaded.due_on ? <DateText value={loaded.due_on} /> : null },
                  { label: t('common.amount'), value: <Money minor={loaded.amount_minor} currency={loaded.currency} strong /> },
                  {
                    label: t('finance.in_dirhams'),
                    value: (
                      <>
                        <Money minor={loaded.amount_mad_minor} />
                        {loaded.currency !== 'MAD' ? <span className="finance-sub">{t('finance.fx.one_is', { currency: loaded.currency, rate: rateText(loaded.fx_rate, lang) })}</span> : null}
                      </>
                    ),
                  },
                  { label: t('common.paid'), value: <Money minor={loaded.paid_minor} currency={loaded.currency} /> },
                  { label: t('finance.invoices.remaining'), value: <Money minor={loaded.remaining_minor} currency={loaded.currency} tone={loaded.remaining_minor > 0 ? 'warn' : 'default'} /> },
                  { label: t('common.status'), value: <InvoiceStatusPill status={loaded.status} /> },
                  { label: t('finance.departure'), value: loaded.departure_code ? <span dir="ltr">{loaded.departure_code}</span> : null, hidden: !loaded.departure_id },
                  {
                    label: t('finance.booking'),
                    value: loaded.booking_id ? (
                      <AppLink to={`/bookings/${loaded.booking_id}`} dir="ltr">
                        {loaded.booking_ref}
                      </AppLink>
                    ) : null,
                    hidden: !loaded.booking_id,
                  },
                  { label: t('common.notes'), value: loaded.notes, wide: true, hidden: !loaded.notes },
                ]}
              />
              <section className="bv-stack bv-stack--sm" aria-label={t('finance.invoices.payments')}>
                <h3 className="finance-h3">{t('finance.invoices.payments')}</h3>
                <Table
                  caption={t('finance.invoices.payments')}
                  columns={paymentColumns}
                  rows={loaded.payments}
                  rowKey={(payment) => payment.id}
                  dense
                  empty={t('finance.invoices.no_payment')}
                  onRowClick={(payment) => onOpenPayment(payment.id)}
                />
              </section>
              {mayWrite && loaded.status !== 'void' ? (
                <div className="bv-row bv-row--end">
                  <Button variant="danger" icon="block" onClick={() => setVoiding(true)}>
                    {t('finance.invoices.void')}
                  </Button>
                  {loaded.status === 'open' ? (
                    <Button icon="edit" onClick={() => onEdit(loaded)}>
                      {t('common.edit')}
                    </Button>
                  ) : null}
                  {loaded.status === 'open' || loaded.status === 'partial' ? (
                    <Button variant="primary" icon="payment" onClick={() => onPay(loaded)}>
                      {t('finance.invoices.pay')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {voiding ? (
                <ReasonDialog
                  title={t('finance.invoices.void_title', { name: loaded.number ?? loaded.label ?? loaded.supplier_name })}
                  message={t('finance.invoices.void_text')}
                  confirmLabel={t('finance.invoices.void')}
                  confirmIcon="block"
                  busy={voidInvoice.isPending}
                  failure={failure}
                  onCancel={() => {
                    setVoiding(false);
                    setFailure('');
                  }}
                  onConfirm={(reason) =>
                    voidInvoice.mutate(
                      { id: loaded.id, reason },
                      {
                        onSuccess: () => {
                          toast.success(t('finance.invoices.void_done'));
                          setVoiding(false);
                          setFailure('');
                        },
                        onError: (error) => setFailure(say(error)),
                      },
                    )
                  }
                />
              ) : null}
            </div>
          )}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

export function PaymentDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const payment = useSupplierPayment(id);
  const reverse = useReversePayment();
  const allocate = useAllocatePayment();
  const [reversing, setReversing] = useState(false);
  const [failure, setFailure] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [allocateError, setAllocateError] = useState('');
  const loadedPayment = payment.data;
  const free = loadedPayment !== undefined && loadedPayment.supplier_invoice_id === null && loadedPayment.reversed_at === null;
  const mayWrite = can('finance.write');
  const unpaid = useUnpaidInvoices(loadedPayment?.supplier_id ?? '', free && mayWrite);
  const say = useSay(loadedPayment?.currency);

  return (
    <Drawer open={id !== null} onClose={onClose} title={t('finance.payments.detail')} size="md">
      {id !== null ? (
        <QueryState query={payment}>
          {(loaded) => {
            // An advance goes only to an invoice of the same supplier, in its currency, with enough left to pay.
            const fitting = (unpaid.data?.items ?? []).filter((item) => item.currency === loaded.currency && item.remaining_minor >= loaded.amount_minor);
            return (
              <div className="bv-stack bv-stack--lg">
                {loaded.reversed_at ? (
                  <Alert tone="danger" title={t('finance.payments.reversed_title')}>
                    <DateText value={loaded.reversed_at} format="datetime" />
                    {loaded.reverse_reason ? ` — ${loaded.reverse_reason}` : ''}
                  </Alert>
                ) : null}
                <DescriptionList
                  columns={2}
                  items={[
                    { label: t('finance.supplier'), value: loaded.supplier_name, wide: true },
                    { label: t('common.amount'), value: <Money minor={loaded.amount_minor} currency={loaded.currency} strong /> },
                    {
                      label: t('finance.in_dirhams'),
                      value: (
                        <>
                          <Money minor={loaded.amount_mad_minor} />
                          {loaded.currency !== 'MAD' ? <span className="finance-sub">{t('finance.fx.one_is', { currency: loaded.currency, rate: rateText(loaded.fx_rate, lang) })}</span> : null}
                        </>
                      ),
                    },
                    { label: t('finance.payments.paid_on'), value: <DateText value={loaded.paid_on} format="long" /> },
                    { label: t('finance.method'), value: t(enumKey('out_method', loaded.method)) },
                    { label: t('finance.payments.bank_account'), value: loaded.bank_account_label, hidden: !loaded.bank_account_label },
                    { label: t('common.reference'), value: loaded.reference ? <span dir="ltr">{loaded.reference}</span> : null, hidden: !loaded.reference },
                    { label: t('finance.payments.exchange_file_ref'), value: loaded.exchange_file_ref ? <span dir="ltr">{loaded.exchange_file_ref}</span> : null, hidden: !loaded.exchange_file_ref },
                    {
                      label: t('finance.payments.invoice'),
                      value: loaded.supplier_invoice_id ? (
                        <>
                          {[loaded.invoice_number, loaded.invoice_label].filter(Boolean).join(' · ') || '—'}
                          {loaded.invoice_status ? (
                            <span className="finance-sub">
                              {t(`finance.invoice_status.${loaded.invoice_status}`)}
                              {loaded.invoice_remaining_minor !== null ? ` · ${t('finance.invoices.left_short', { amount: formatMoney(loaded.invoice_remaining_minor, loaded.currency) })}` : ''}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        t('finance.payments.advance')
                      ),
                      wide: true,
                    },
                    { label: t('finance.departure'), value: loaded.departure_code ? <span dir="ltr">{loaded.departure_code}</span> : null, hidden: !loaded.departure_code },
                    { label: t('finance.payments.by'), value: loaded.user_name },
                    { label: t('common.status'), value: <PaymentStatePill reversed={loaded.reversed_at !== null} /> },
                    { label: t('common.notes'), value: loaded.notes, wide: true, hidden: !loaded.notes },
                  ]}
                />
                {mayWrite && free ? (
                  <div className="finance-box bv-stack bv-stack--sm">
                    <Field
                      label={t('finance.payments.allocate_label')}
                      hint={fitting.length === 0 && !unpaid.isPending ? t('finance.payments.allocate_none') : t('finance.payments.allocate_hint')}
                      error={allocateError || (unpaid.isError ? say(unpaid.error) : '')}
                    >
                      <Select
                        value={invoiceId}
                        placeholder={t('common.select')}
                        disabled={unpaid.isPending || fitting.length === 0}
                        options={fitting.map((item) => ({
                          value: item.id,
                          label: `${[item.number, item.label].filter(Boolean).join(' · ') || formatDate(item.issued_on, lang)} — ${t('finance.invoices.left_short', { amount: formatMoney(item.remaining_minor, item.currency) })}`,
                        }))}
                        onChange={(value) => {
                          setInvoiceId(value);
                          setAllocateError('');
                        }}
                      />
                    </Field>
                    <div className="bv-row bv-row--end">
                      <Button
                        icon="link"
                        loading={allocate.isPending}
                        disabled={invoiceId === ''}
                        onClick={() =>
                          allocate.mutate(
                            { id: loaded.id, invoiceId },
                            {
                              onSuccess: () => {
                                toast.success(t('finance.payments.allocated'));
                                setInvoiceId('');
                              },
                              onError: (error) => setAllocateError(say(error)),
                            },
                          )
                        }
                      >
                        {t('finance.payments.allocate')}
                      </Button>
                    </div>
                  </div>
                ) : null}
                {mayWrite && loaded.reversed_at === null ? (
                  <div className="bv-row bv-row--end">
                    <Button variant="danger" icon="undo" onClick={() => setReversing(true)}>
                      {t('finance.payments.reverse')}
                    </Button>
                  </div>
                ) : null}
                {reversing ? (
                  <ReasonDialog
                    title={t('finance.payments.reverse_title', { amount: formatMoney(loaded.amount_minor, loaded.currency), name: loaded.supplier_name })}
                    message={t(loaded.method === 'cash' ? 'finance.payments.reverse_text_cash' : 'finance.payments.reverse_text')}
                    confirmLabel={t('finance.payments.reverse')}
                    confirmIcon="undo"
                    busy={reverse.isPending}
                    failure={failure}
                    onCancel={() => {
                      setReversing(false);
                      setFailure('');
                    }}
                    onConfirm={(reason) =>
                      reverse.mutate(
                        { id: loaded.id, reason },
                        {
                          onSuccess: () => {
                            toast.success(t('finance.payments.reversed'));
                            setReversing(false);
                            setFailure('');
                          },
                          onError: (error) => setFailure(say(error)),
                        },
                      )
                    }
                  />
                ) : null}
              </div>
            );
          }}
        </QueryState>
      ) : null}
    </Drawer>
  );
}
