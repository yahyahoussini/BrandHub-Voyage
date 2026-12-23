// /finance/costs — what a sale costs the agency. For a departure (?departure_id=): its budget and actual cost lines,
// what counts per kind of cost, add / edit / delete a line, per-traveller budget lines brought back to the confirmed
// travellers. For a file sold line by line (?booking_id=): each line's sale, cost and margin.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  KpiTile,
  Menu,
  Money,
  PageHeader,
  QueryState,
  Segmented,
  StatusPill,
  Table,
  enumKey,
  formatNumber,
  formatPercent,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useTripTitle } from '../../../core/tripTitle';
import type { BookingChoice, DepartureChoice } from '../data/common';
import { useDeleteCost, useDepartureCosts, useRecomputeCosts, type CostKindTotals, type CostLine } from '../data/costs';
import { useBookingMargin, type MarginLine } from '../data/profit';
import { rateText, useSay } from '../lib';
import { DeparturePicker, FreeBookingPicker } from '../parts/pickers';
import { CostForm } from './costs/CostForm';
import '../finance.css';

type Mode = 'departure' | 'booking';
const MODES: readonly Mode[] = ['departure', 'booking'];

export function CostsPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const departureId = params.get('departure_id') ?? '';
  const bookingId = params.get('booking_id') ?? '';
  const [mode, setMode] = useState<Mode>(bookingId !== '' ? 'booking' : 'departure');
  usePageTitle(t('finance.costs.title'));

  const open = (next: { departure_id?: string; booking_id?: string }) => {
    const merged = new URLSearchParams();
    if (next.departure_id) merged.set('departure_id', next.departure_id);
    if (next.booking_id) merged.set('booking_id', next.booking_id);
    setParams(merged, { replace: true });
  };

  return (
    <>
      <PageHeader title={t('finance.costs.title')} subtitle={t('finance.costs.subtitle')} />
      <div className="bv-stack">
        <Card>
          <div className="finance-filters">
            <Field label={t('finance.costs.of')} group>
              <Segmented<Mode> size="sm" value={mode} onChange={setMode} options={MODES.map((value) => ({ value, label: t(`finance.costs.mode_${value}`) }))} />
            </Field>
            {mode === 'departure' ? (
              <Field label={t('finance.departure')}>
                <DeparturePicker value={null} onChange={(picked: DepartureChoice | null) => picked && open({ departure_id: picked.id })} />
              </Field>
            ) : (
              <Field label={t('finance.booking')} hint={t('finance.costs.booking_hint')}>
                <FreeBookingPicker value={null} onChange={(picked: BookingChoice | null) => picked && open({ booking_id: picked.id })} />
              </Field>
            )}
          </div>
        </Card>
        {mode === 'departure' ? (
          departureId === '' ? (
            <EmptyState icon="departure" title={t('finance.costs.pick_departure')} description={t('finance.costs.pick_departure_text')} />
          ) : (
            <DepartureCostsView key={departureId} departureId={departureId} />
          )
        ) : bookingId === '' ? (
          <EmptyState icon="booking" title={t('finance.costs.pick_booking')} description={t('finance.costs.pick_booking_text')} />
        ) : (
          <BookingMarginView key={bookingId} bookingId={bookingId} />
        )}
      </div>
    </>
  );
}

function DepartureCostsView({ departureId }: { departureId: string }) {
  const { t, lang } = useI18n();
  const tripTitle = useTripTitle();
  const toast = useToast();
  const confirm = useConfirm();
  const costs = useDepartureCosts(departureId);
  const remove = useDeleteCost(departureId);
  const recompute = useRecomputeCosts(departureId);
  const [form, setForm] = useState<CostLine | 'new' | null>(null);
  const say = useSay();

  const askDelete = async (line: CostLine) => {
    const ok = await confirm({ title: t('finance.costs.delete_title', { label: line.label }), message: t('finance.costs.delete_text'), confirmLabel: t('common.delete'), tone: 'danger', confirmIcon: 'delete' });
    if (!ok) return;
    remove.mutate(line.id, { onSuccess: () => toast.success(t('finance.costs.deleted')), onError: (error) => toast.error(say(error)) });
  };

  const askRecompute = async (pax: number) => {
    const ok = await confirm({ title: t('finance.costs.recompute_title'), message: t('finance.costs.recompute_text', { count: pax }), confirmLabel: t('finance.costs.recompute'), confirmIcon: 'refresh' });
    if (!ok) return;
    recompute.mutate(undefined, {
      onSuccess: (result) => toast.success(result.updated === 0 ? t('finance.costs.recompute_none') : t('finance.costs.recompute_done', { count: result.updated })),
      onError: (error) => toast.error(say(error)),
    });
  };

  const lineColumns: Column<CostLine>[] = [
    {
      key: 'label',
      header: t('finance.costs.label'),
      primary: true,
      render: (line) => (
        <>
          {line.label}
          <span className="finance-sub">{[t(`finance.cost_kind.${line.kind}`), line.supplier_name].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    {
      key: 'unit',
      header: t('finance.costs.unit_cost'),
      numeric: true,
      render: (line) => (
        <>
          <Money minor={line.unit_cost_minor} currency={line.currency} />
          <span className="finance-sub">
            × {formatNumber(line.quantity, lang)} · {t(`finance.cost_basis.${line.basis}`)}
          </span>
        </>
      ),
    },
    {
      key: 'total',
      header: t('finance.costs.total_mad'),
      numeric: true,
      render: (line) => (
        <>
          <Money minor={line.total_mad_minor} />
          {line.currency !== 'MAD' ? <span className="finance-sub">{t('finance.fx.one_is', { currency: line.currency, rate: rateText(line.fx_rate, lang) })}</span> : null}
        </>
      ),
    },
    { key: 'is_actual', header: t('finance.costs.nature'), render: (line) => <StatusPill tone={line.is_actual ? 'supplier' : 'neutral'}>{t(line.is_actual ? 'finance.costs.actual' : 'finance.costs.budget')}</StatusPill> },
    {
      key: 'actions',
      header: t('common.actions'),
      hideLabelOnNarrow: true,
      align: 'end',
      render: (line) => (
        <Menu
          label={t('finance.costs.line_actions', { label: line.label })}
          items={[
            { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: () => setForm(line) },
            { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: () => void askDelete(line) },
          ]}
        />
      ),
    },
  ];

  const kindColumns: Column<CostKindTotals>[] = [
    { key: 'kind', header: t('finance.costs.kind'), primary: true, render: (row) => t(`finance.cost_kind.${row.kind}`) },
    { key: 'estimated', header: t('finance.costs.budget'), numeric: true, render: (row) => <Money minor={row.estimated_mad_minor} decimals={false} tone={row.source === 'actual' ? 'muted' : 'default'} /> },
    { key: 'actual', header: t('finance.costs.actual'), numeric: true, render: (row) => <Money minor={row.actual_mad_minor} decimals={false} tone={row.source === 'estimated' ? 'muted' : 'default'} /> },
    {
      key: 'gap',
      header: t('finance.costs.gap'),
      numeric: true,
      render: (row) => (row.source === 'actual' ? <Money minor={row.actual_mad_minor - row.estimated_mad_minor} decimals={false} signed tone={row.actual_mad_minor > row.estimated_mad_minor ? 'danger' : 'ok'} /> : '—'),
    },
    { key: 'counted', header: t('finance.costs.counted'), numeric: true, render: (row) => <Money minor={row.effective_mad_minor} decimals={false} strong /> },
    { key: 'source', header: t('finance.costs.source'), render: (row) => <StatusPill tone={row.source === 'actual' ? 'supplier' : 'neutral'}>{t(row.source === 'actual' ? 'finance.costs.actual' : 'finance.costs.budget')}</StatusPill> },
  ];

  return (
    <QueryState query={costs}>
      {(data) => {
        const budgetPerPax = data.items.some((line) => line.basis === 'per_pax' && !line.is_actual);
        return (
          <div className="bv-stack">
            <Card
              title={`${data.departure.code} · ${tripTitle(data.departure)}`}
              subtitle={`${t(enumKey('departure_status', data.departure.status))} · ${t('finance.pnl.pax_count', { count: data.pax_confirmed })}`}
              actions={
                <div className="bv-row">
                  <Button size="sm" icon="chart-line" to={`/finance/pnl?departure_id=${data.departure.id}`}>
                    {t('finance.costs.see_pnl')}
                  </Button>
                  {budgetPerPax ? (
                    <Button size="sm" icon="refresh" loading={recompute.isPending} onClick={() => void askRecompute(data.pax_confirmed)}>
                      {t('finance.costs.recompute')}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="primary" icon="add" onClick={() => setForm('new')}>
                    {t('finance.costs.add')}
                  </Button>
                </div>
              }
            >
              <div className="finance-tiles">
                <KpiTile label={t('finance.costs.total_budget')} value={<Money minor={data.totals.estimated_mad_minor} decimals={false} strong />} icon="calculator" />
                <KpiTile label={t('finance.costs.total_actual')} value={<Money minor={data.totals.actual_mad_minor} decimals={false} strong />} icon="invoice" tone="supplier" />
                <KpiTile label={t('finance.costs.total_counted')} value={<Money minor={data.totals.effective_mad_minor} decimals={false} strong />} hint={t('finance.costs.counted_hint')} icon="check" />
              </div>
            </Card>
            {data.items.length === 0 ? (
              <EmptyState
                icon="calculator"
                title={t('finance.costs.empty_title')}
                description={t('finance.costs.empty_text')}
                action={
                  <Button icon="add" onClick={() => setForm('new')}>
                    {t('finance.costs.add')}
                  </Button>
                }
              />
            ) : (
              <>
                <Card title={t('finance.costs.by_kind')} padding="none">
                  <Table caption={t('finance.costs.by_kind')} columns={kindColumns} rows={data.totals.by_kind} rowKey={(row) => row.kind} />
                </Card>
                <Card title={t('finance.costs.lines')} padding="none">
                  <Table caption={t('finance.costs.lines')} columns={lineColumns} rows={data.items} rowKey={(line) => line.id} loading={costs.isFetching} />
                </Card>
              </>
            )}
            {form !== null ? <CostForm key={form === 'new' ? 'new' : form.id} departureId={departureId} paxConfirmed={data.pax_confirmed} line={form === 'new' ? null : form} onClose={() => setForm(null)} /> : null}
          </div>
        );
      }}
    </QueryState>
  );
}

function BookingMarginView({ bookingId }: { bookingId: string }) {
  const { t, lang } = useI18n();
  const margin = useBookingMargin(bookingId);
  const say = useSay();

  const columns: Column<MarginLine>[] = [
    {
      key: 'label',
      header: t('finance.costs.label'),
      primary: true,
      render: (line) => (
        <>
          {line.label}
          <span className="finance-sub">{[t(enumKey('booking_line_kind', line.kind)), line.supplier_name].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    { key: 'sale', header: t('finance.costs.sale'), numeric: true, render: (line) => <Money minor={line.sale_mad_minor} /> },
    {
      key: 'cost',
      header: t('finance.costs.cost'),
      numeric: true,
      render: (line) => (
        <>
          <Money minor={line.cost_mad_minor} />
          {line.cost_currency && line.cost_currency !== 'MAD' && line.cost_minor !== null ? (
            <span className="finance-sub">
              <Money minor={line.cost_minor} currency={line.cost_currency} />
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'margin', header: t('finance.pnl.margin'), numeric: true, render: (line) => <Money minor={line.margin_mad_minor} strong tone={line.margin_mad_minor < 0 ? 'danger' : 'default'} /> },
  ];

  return (
    <QueryState query={margin} renderError={(error, retry) => <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>{say(error)}</Alert>}>
      {(data) => {
        const net = data.commissions.receivable_mad_minor - data.commissions.payable_mad_minor;
        return (
          <div className="bv-stack">
            <Card
              title={data.booking.ref}
              subtitle={`${t(enumKey('booking_kind', data.booking.kind))} · ${t(enumKey('booking_status', data.booking.status))}`}
              actions={
                <Button size="sm" icon="booking" to={`/bookings/${data.booking.id}`}>
                  {t('finance.costs.see_booking')}
                </Button>
              }
            >
              <div className="finance-tiles">
                <KpiTile label={t('finance.pnl.revenue')} value={<Money minor={data.revenue_mad_minor} strong />} icon="trend-up" />
                <KpiTile label={t('finance.costs.cost')} value={<Money minor={data.cost_mad_minor} strong />} icon="supplier" tone="supplier" />
                <KpiTile
                  label={t('finance.pnl.margin')}
                  value={<Money minor={data.margin_mad_minor} strong tone={data.margin_mad_minor < 0 ? 'danger' : 'default'} />}
                  hint={[data.margin_bp === null ? null : t('finance.pnl.of_revenue', { rate: formatPercent(data.margin_bp, lang) }), net !== 0 ? t('finance.costs.after_commissions') : null].filter(Boolean).join(' · ') || undefined}
                  icon={data.margin_mad_minor < 0 ? 'trend-down' : 'chart-line'}
                  tone={data.margin_mad_minor < 0 ? 'danger' : 'ok'}
                />
              </div>
            </Card>
            <Card title={t('finance.costs.booking_lines')} padding="none">
              <Table caption={t('finance.costs.booking_lines')} columns={columns} rows={data.lines} rowKey={(line) => line.id} empty={t('finance.costs.no_line')} />
            </Card>
            <p className="bv-muted">{t('finance.costs.booking_note')}</p>
          </div>
        );
      }}
    </QueryState>
  );
}
