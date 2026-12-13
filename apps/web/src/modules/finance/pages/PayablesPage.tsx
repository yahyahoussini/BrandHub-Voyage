// /finance/payables — what the agency owes its suppliers: debt by supplier and age, the supplier invoices received,
// and the payments made to suppliers (record, match an advance to an invoice, reverse). Tab and supplier are kept in
// the address (?tab=owed|invoices|payments&supplier_id=…).
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { OUT_METHODS, type OutMethod } from '@voyage/shared';
import {
  Button,
  Card,
  DateInput,
  DateText,
  EmptyState,
  Field,
  KpiTile,
  Money,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  Select,
  Table,
  Tabs,
  TabPanel,
  enumKey,
  todayIso,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import {
  INVOICE_STATUSES,
  usePayables,
  useSupplierInvoices,
  useSupplierPayments,
  type InvoiceFilters,
  type InvoiceStatusFilter,
  type PayableItem,
  type PaymentFilters,
  type PaymentState,
  type SupplierInvoice,
  type SupplierPayment,
} from '../data/suppliers';
import { SupplierFilter } from '../parts/pickers';
import { InvoiceDrawer, PaymentDrawer } from './payables/drawers';
import { InvoiceForm } from './payables/InvoiceForm';
import { PaymentForm, type PaymentPreset } from './payables/PaymentForm';
import { InvoiceStatusPill, LatePill, PaymentStatePill } from './payables/pills';
import '../finance.css';

type Tab = 'owed' | 'invoices' | 'payments';
const TABS: readonly Tab[] = ['owed', 'invoices', 'payments'];
const PAGE_SIZE = 25;
const PAYMENT_STATES: readonly PaymentState[] = ['live', 'reversed', 'all'];
const DAY_MS = 86_400_000;

/** Whole days from `from` to `to`, both 'YYYY-MM-DD'. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function PayablesPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = tabParam && TABS.includes(tabParam) ? tabParam : 'owed';
  const supplierId = params.get('supplier_id') ?? '';
  const mayWrite = can('finance.write');
  const [paying, setPaying] = useState<PaymentPreset | null>(null);
  const [editing, setEditing] = useState<SupplierInvoice | 'new' | null>(null);
  const [openInvoice, setOpenInvoice] = useState<string | null>(null);
  const [openPayment, setOpenPayment] = useState<string | null>(null);
  usePageTitle(t('finance.payables.title'));

  const go = (next: { tab?: Tab; supplier_id?: string }) => {
    const merged = new URLSearchParams(params);
    if (next.tab !== undefined) merged.set('tab', next.tab);
    if (next.supplier_id !== undefined) {
      if (next.supplier_id === '') merged.delete('supplier_id');
      else merged.set('supplier_id', next.supplier_id);
    }
    setParams(merged, { replace: true });
  };

  return (
    <>
      <PageHeader
        title={t('finance.payables.title')}
        subtitle={t('finance.payables.subtitle')}
        actions={
          mayWrite ? (
            <>
              <Button icon="invoice" onClick={() => setEditing('new')}>
                {t('finance.invoices.add')}
              </Button>
              <Button variant="primary" icon="payment" onClick={() => setPaying({})}>
                {t('finance.payments.add')}
              </Button>
            </>
          ) : undefined
        }
      >
        <Tabs<Tab>
          aria-label={t('finance.payables.sections')}
          idBase="finance-payables"
          value={tab}
          onChange={(next) => go({ tab: next })}
          tabs={TABS.map((id) => ({ id, label: t(`finance.payables.tab_${id}`) }))}
        />
      </PageHeader>

      <TabPanel idBase="finance-payables" id="owed" value={tab}>
        <OwedPanel supplierId={supplierId} onSupplier={(id) => go({ supplier_id: id })} onOpen={(id) => go({ tab: 'invoices', supplier_id: id })} />
      </TabPanel>
      <TabPanel idBase="finance-payables" id="invoices" value={tab}>
        <InvoicesPanel supplierId={supplierId} onSupplier={(id) => go({ supplier_id: id })} onOpen={setOpenInvoice} />
      </TabPanel>
      <TabPanel idBase="finance-payables" id="payments" value={tab}>
        <PaymentsPanel supplierId={supplierId} onSupplier={(id) => go({ supplier_id: id })} onOpen={setOpenPayment} />
      </TabPanel>

      <InvoiceDrawer
        id={openInvoice}
        onClose={() => setOpenInvoice(null)}
        onPay={(invoice) => setPaying({ invoice })}
        onEdit={(invoice) => {
          setOpenInvoice(null);
          setEditing(invoice);
        }}
        onOpenPayment={(id) => {
          setOpenInvoice(null);
          setOpenPayment(id);
        }}
      />
      <PaymentDrawer id={openPayment} onClose={() => setOpenPayment(null)} />
      {editing !== null ? (
        <InvoiceForm key={editing === 'new' ? 'new' : editing.id} invoice={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(saved) => setOpenInvoice(saved.id)} />
      ) : null}
      {paying !== null ? <PaymentForm preset={paying} onClose={() => setPaying(null)} /> : null}
    </>
  );
}

function OwedPanel({ supplierId, onSupplier, onOpen }: { supplierId: string; onSupplier: (id: string) => void; onOpen: (supplierId: string) => void }) {
  const { t } = useI18n();
  const payables = usePayables(supplierId);

  const columns: Column<PayableItem>[] = [
    {
      key: 'supplier_name',
      header: t('finance.supplier'),
      primary: true,
      render: (item) => (
        <>
          {item.supplier_name}
          <span className="finance-sub">
            {t('finance.payables.invoices_count', { count: item.invoices })}
            {item.by_currency.map((part) => (
              <span key={part.currency} className="finance-sub__part">
                {' · '}
                <Money minor={part.remaining_minor} currency={part.currency} />
              </span>
            ))}
          </span>
        </>
      ),
    },
    { key: 'oldest_due_on', header: t('finance.payables.oldest_due'), hideOnNarrow: true, render: (item) => <DateText value={item.oldest_due_on} /> },
    { key: 'not_due', header: t('finance.payables.not_due'), numeric: true, render: (item) => <Money minor={item.not_due_mad_minor} decimals={false} tone={item.not_due_mad_minor === 0 ? 'muted' : 'default'} /> },
    { key: 'late_0_30', header: t('finance.payables.late_0_30'), numeric: true, render: (item) => <Money minor={item.late_0_30_mad_minor} decimals={false} tone={item.late_0_30_mad_minor === 0 ? 'muted' : 'warn'} /> },
    { key: 'late_31_60', header: t('finance.payables.late_31_60'), numeric: true, render: (item) => <Money minor={item.late_31_60_mad_minor} decimals={false} tone={item.late_31_60_mad_minor === 0 ? 'muted' : 'danger'} /> },
    { key: 'late_over_60', header: t('finance.payables.late_over_60'), numeric: true, render: (item) => <Money minor={item.late_over_60_mad_minor} decimals={false} tone={item.late_over_60_mad_minor === 0 ? 'muted' : 'danger'} /> },
    { key: 'total', header: t('finance.payables.total'), numeric: true, render: (item) => <Money minor={item.total_mad_minor} decimals={false} strong /> },
    { key: 'advances', header: t('finance.payables.advances'), numeric: true, hideOnNarrow: true, render: (item) => <Money minor={item.advances_mad_minor} decimals={false} tone={item.advances_mad_minor === 0 ? 'muted' : 'default'} /> },
  ];

  return (
    <div className="bv-stack">
      <Card>
        <div className="finance-filters">
          <div className="finance-filters__wide">
            <Field label={t('finance.supplier')}>
              <SupplierFilter supplierId={supplierId} onChange={onSupplier} />
            </Field>
          </div>
        </div>
      </Card>
      <QueryState
        query={payables}
        isEmpty={(data) => data.items.length === 0}
        empty={<EmptyState icon="check-all" title={t('finance.payables.empty_title')} description={t('finance.payables.empty_text')} />}
      >
        {(data) => {
          const late = data.totals.late_0_30_mad_minor + data.totals.late_31_60_mad_minor + data.totals.late_over_60_mad_minor;
          return (
            <>
              <div className="finance-tiles">
                <KpiTile label={t('finance.payables.total_owed')} value={<Money minor={data.totals.total_mad_minor} decimals={false} strong />} hint={t('finance.payables.invoices_count', { count: data.totals.invoices })} icon="supplier" tone="supplier" />
                <KpiTile label={t('finance.payables.late_total')} value={<Money minor={late} decimals={false} strong />} icon="clock" tone={late > 0 ? 'danger' : 'ok'} />
                <KpiTile label={t('finance.payables.late_over_60')} value={<Money minor={data.totals.late_over_60_mad_minor} decimals={false} strong />} icon="warning" tone={data.totals.late_over_60_mad_minor > 0 ? 'danger' : 'neutral'} />
                <KpiTile label={t('finance.payables.advances')} value={<Money minor={data.totals.advances_mad_minor} decimals={false} strong />} hint={t('finance.payables.advances_hint')} icon="wallet" />
              </div>
              <Card padding="none" footer={<p className="finance-note">{t('finance.payables.in_mad_note')} <DateText value={data.as_of} /></p>}>
                <Table
                  caption={t('finance.payables.tab_owed')}
                  columns={columns}
                  rows={data.items}
                  rowKey={(item) => item.supplier_id}
                  loading={payables.isFetching}
                  onRowClick={(item) => onOpen(item.supplier_id)}
                />
              </Card>
            </>
          );
        }}
      </QueryState>
    </div>
  );
}

function InvoicesPanel({ supplierId, onSupplier, onOpen }: { supplierId: string; onSupplier: (id: string) => void; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<Omit<InvoiceFilters, 'supplier_id'>>({ q: '', status: 'unpaid', due_before: '', limit: PAGE_SIZE, offset: 0 });
  const invoices = useSupplierInvoices({ ...filters, supplier_id: supplierId });
  const change = (patch: Partial<InvoiceFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));
  const today = todayIso();

  const columns: Column<SupplierInvoice>[] = [
    { key: 'issued_on', header: t('finance.invoices.issued_on'), render: (invoice) => <DateText value={invoice.issued_on} /> },
    {
      key: 'supplier_name',
      header: t('finance.supplier'),
      primary: true,
      render: (invoice) => (
        <>
          {invoice.supplier_name}
          <span className="finance-sub">{[invoice.number, invoice.label, invoice.departure_code].filter(Boolean).join(' · ') || t('finance.invoices.no_number')}</span>
        </>
      ),
    },
    {
      key: 'due_on',
      header: t('finance.invoices.due_on'),
      render: (invoice) => {
        const due = invoice.due_on ?? invoice.issued_on;
        const late = (invoice.status === 'open' || invoice.status === 'partial') && due < today ? daysBetween(due, today) : 0;
        return (
          <span className="finance-due">
            <DateText value={invoice.due_on} />
            {late > 0 ? <LatePill days={late} /> : null}
          </span>
        );
      },
    },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (invoice) => <Money minor={invoice.amount_minor} currency={invoice.currency} tone={invoice.status === 'void' ? 'muted' : 'default'} /> },
    { key: 'remaining_minor', header: t('finance.invoices.remaining'), numeric: true, render: (invoice) => <Money minor={invoice.remaining_minor} currency={invoice.currency} tone={invoice.remaining_minor > 0 ? 'warn' : 'muted'} /> },
    { key: 'status', header: t('common.status'), render: (invoice) => <InvoiceStatusPill status={invoice.status} /> },
  ];

  const statusOptions: { value: Exclude<InvoiceStatusFilter, ''>; label: string }[] = [
    { value: 'unpaid', label: t('finance.invoice_status.unpaid') },
    ...INVOICE_STATUSES.map((value) => ({ value, label: t(`finance.invoice_status.${value}`) })),
  ];

  return (
    <div className="bv-stack">
      <Card>
        <div className="finance-filters">
          <div className="finance-filters__wide">
            <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('finance.invoices.search')} aria-label={t('finance.invoices.search')} />
          </div>
          <Field label={t('finance.supplier')}>
            <SupplierFilter supplierId={supplierId} onChange={onSupplier} />
          </Field>
          <Field label={t('common.status')}>
            <Select<Exclude<InvoiceStatusFilter, ''>> value={filters.status} placeholder={t('finance.all_statuses')} onChange={(status) => change({ status })} options={statusOptions} />
          </Field>
          <Field label={t('finance.invoices.due_before')}>
            <DateInput value={filters.due_before} onChange={(due_before) => change({ due_before })} />
          </Field>
        </div>
      </Card>
      <QueryState
        query={invoices}
        isEmpty={(list) => list.total === 0 && filters.q === '' && supplierId === '' && filters.due_before === '' && filters.status === ''}
        empty={<EmptyState icon="invoice" title={t('finance.invoices.empty_title')} description={t('finance.invoices.empty_text')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table
              caption={t('finance.payables.tab_invoices')}
              columns={columns}
              rows={list.items}
              rowKey={(invoice) => invoice.id}
              loading={invoices.isFetching}
              empty={t('finance.no_match')}
              onRowClick={(invoice) => onOpen(invoice.id)}
            />
          </Card>
        )}
      </QueryState>
    </div>
  );
}

function PaymentsPanel({ supplierId, onSupplier, onOpen }: { supplierId: string; onSupplier: (id: string) => void; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const [filters, setFilters] = useState<Omit<PaymentFilters, 'supplier_id'>>({ q: '', method: '', state: 'live', from: '', to: '', limit: PAGE_SIZE, offset: 0 });
  const badPeriod = filters.from !== '' && filters.to !== '' && filters.from > filters.to;
  const payments = useSupplierPayments({ ...filters, supplier_id: supplierId }, !badPeriod);
  const change = (patch: Partial<PaymentFilters>) => setFilters((before) => ({ ...before, ...patch, offset: 0 }));

  const columns: Column<SupplierPayment>[] = [
    { key: 'paid_on', header: t('finance.payments.paid_on'), render: (payment) => <DateText value={payment.paid_on} /> },
    {
      key: 'supplier_name',
      header: t('finance.supplier'),
      primary: true,
      render: (payment) => (
        <>
          {payment.supplier_name}
          <span className="finance-sub">{payment.supplier_invoice_id ? [payment.invoice_number, payment.invoice_label].filter(Boolean).join(' · ') || t('finance.invoices.no_number') : t('finance.payments.advance')}</span>
        </>
      ),
    },
    { key: 'method', header: t('finance.method'), render: (payment) => t(enumKey('out_method', payment.method)) },
    { key: 'reference', header: t('common.reference'), hideOnNarrow: true, render: (payment) => (payment.reference ? <span dir="ltr">{payment.reference}</span> : '—') },
    { key: 'amount_minor', header: t('common.amount'), numeric: true, render: (payment) => <Money minor={payment.amount_minor} currency={payment.currency} tone={payment.reversed_at ? 'muted' : 'default'} /> },
    { key: 'state', header: t('common.status'), render: (payment) => <PaymentStatePill reversed={payment.reversed_at !== null} /> },
  ];

  return (
    <div className="bv-stack">
      <Card>
        <div className="finance-filters">
          <div className="finance-filters__wide">
            <SearchInput value={filters.q} onChange={(q) => change({ q })} placeholder={t('finance.payments.search')} aria-label={t('finance.payments.search')} />
          </div>
          <Field label={t('finance.supplier')}>
            <SupplierFilter supplierId={supplierId} onChange={onSupplier} />
          </Field>
          <Field label={t('finance.method')}>
            <Select<OutMethod> value={filters.method} placeholder={t('finance.all_methods')} onChange={(method) => change({ method })} options={OUT_METHODS.map((value) => ({ value, label: t(enumKey('out_method', value)) }))} />
          </Field>
          <Field label={t('finance.period_from')} error={badPeriod ? t('finance.period_invalid') : undefined}>
            <DateInput value={filters.from} onChange={(from) => change({ from })} />
          </Field>
          <Field label={t('finance.period_to')}>
            <DateInput value={filters.to} onChange={(to) => change({ to })} />
          </Field>
          <Field label={t('common.status')} group>
            <Segmented<PaymentState> size="sm" value={filters.state} onChange={(state) => change({ state })} options={PAYMENT_STATES.map((value) => ({ value, label: t(`finance.payments.filter_${value}`) }))} />
          </Field>
        </div>
      </Card>
      <QueryState
        query={payments}
        isEmpty={(list) => list.total === 0 && filters.q === '' && supplierId === '' && filters.method === '' && filters.from === '' && filters.to === ''}
        empty={<EmptyState icon="payment" title={t('finance.payments.empty_title')} description={t('finance.payments.empty_text')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={filters.limit} offset={filters.offset} onChange={(offset) => setFilters((before) => ({ ...before, offset }))} />}>
            <Table
              caption={t('finance.payables.tab_payments')}
              columns={columns}
              rows={list.items}
              rowKey={(payment) => payment.id}
              loading={payments.isFetching}
              empty={t('finance.no_match')}
              onRowClick={(payment) => onOpen(payment.id)}
            />
          </Card>
        )}
      </QueryState>
    </div>
  );
}
