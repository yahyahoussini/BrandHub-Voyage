// /finance/pnl — what the agency earns: the profit report of a period (by departure, kind of sale or month) and the
// P&L of one departure, opened from the report or picked by name. Period, grouping and departure are kept in the
// address (?from=&to=&group=&departure_id=).
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  DateInput,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  Field,
  KpiTile,
  Money,
  PageHeader,
  QueryState,
  Segmented,
  StatusPill,
  Table,
  enumKey,
  formatDate,
  formatPercent,
  type Column,
} from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { usePageTitle } from '../../../core/title';
import { useTripTitle } from '../../../core/tripTitle';
import type { DepartureChoice } from '../data/common';
import { PROFIT_GROUPS, useDeparturePnl, useProfitReport, type DeparturePnl, type ProfitGroup, type ProfitItem } from '../data/profit';
import { yearEnd, yearStart } from '../lib';
import { DeparturePicker } from '../parts/pickers';
import '../finance.css';

export function PnlPage() {
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? yearStart();
  const to = params.get('to') ?? yearEnd();
  const groupParam = params.get('group') as ProfitGroup | null;
  const group: ProfitGroup = groupParam && PROFIT_GROUPS.includes(groupParam) ? groupParam : 'departure';
  const departureId = params.get('departure_id') ?? '';
  const badPeriod = from === '' || to === '' || from > to;
  const report = useProfitReport({ from, to, group }, !badPeriod);
  usePageTitle(t('finance.pnl.title'));

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(patch)) {
      // An emptied date stays in the address as empty, so the field does not jump back to its default while typing.
      if (value === '' && name !== 'from' && name !== 'to') next.delete(name);
      else next.set(name, value);
    }
    setParams(next, { replace: true });
  };

  const name = (item: ProfitItem): string => {
    if (group === 'kind') return t(enumKey('booking_kind', item.key));
    if (group === 'month') return formatDate(`${item.key}-01`, lang, 'month');
    return item.departure_id ? (item.label ?? item.key) : t('finance.pnl.free_files');
  };

  const columns: Column<ProfitItem>[] = [
    {
      key: 'key',
      header: t(`finance.pnl.group_${group}`),
      primary: true,
      render: (item) => (
        <>
          {name(item)}
          {group === 'departure' && item.departs_on ? (
            <span className="finance-sub">
              <DateText value={item.departs_on} />
              {item.kind ? ` · ${t(enumKey('booking_kind', item.kind))}` : ''}
            </span>
          ) : null}
        </>
      ),
    },
    { key: 'pax', header: t('finance.pnl.pax'), numeric: true, hideOnNarrow: true, render: (item) => <span className="bv-num">{item.pax}</span> },
    { key: 'revenue', header: t('finance.pnl.revenue'), numeric: true, render: (item) => <Money minor={item.revenue_mad_minor} decimals={false} /> },
    { key: 'costs', header: t('finance.pnl.costs'), numeric: true, render: (item) => <Money minor={item.costs_mad_minor + item.expenses_mad_minor} decimals={false} /> },
    {
      key: 'commissions',
      header: t('finance.pnl.commissions_net'),
      numeric: true,
      hideOnNarrow: true,
      render: (item) => <Money minor={item.commissions_receivable_mad_minor - item.commissions_payable_mad_minor} decimals={false} signed />,
    },
    { key: 'margin', header: t('finance.pnl.margin'), numeric: true, render: (item) => <Money minor={item.margin_mad_minor} decimals={false} strong tone={item.margin_mad_minor < 0 ? 'danger' : 'default'} /> },
    { key: 'margin_bp', header: t('finance.pnl.margin_rate'), numeric: true, render: (item) => <MarginRate bp={item.margin_bp} /> },
  ];

  return (
    <>
      <PageHeader title={t('finance.pnl.title')} subtitle={t('finance.pnl.subtitle')} />
      <div className="bv-stack">
        <Card>
          <div className="finance-filters">
            <Field label={t('finance.period_from')} error={from === '' ? t('common.field.required') : badPeriod && to !== '' ? t('finance.period_invalid') : undefined}>
              <DateInput value={from} onChange={(value) => set({ from: value })} />
            </Field>
            <Field label={t('finance.period_to')} error={to === '' ? t('common.field.required') : undefined}>
              <DateInput value={to} onChange={(value) => set({ to: value })} />
            </Field>
            <Field label={t('finance.pnl.group')} group>
              <Segmented<ProfitGroup> size="sm" value={group} onChange={(value) => set({ group: value })} options={PROFIT_GROUPS.map((value) => ({ value, label: t(`finance.pnl.group_${value}`) }))} />
            </Field>
            <Field label={t('finance.pnl.open_departure')}>
              <DeparturePicker value={null} onChange={(picked: DepartureChoice | null) => picked && set({ departure_id: picked.id })} />
            </Field>
          </div>
        </Card>

        {badPeriod ? null : (
          <QueryState
            query={report}
            isEmpty={(data) => data.items.length === 0}
            empty={<EmptyState icon="chart" title={t('finance.pnl.empty_title')} description={t('finance.pnl.empty_text')} />}
          >
            {(data) => (
              <>
                <div className="finance-tiles">
                  <KpiTile label={t('finance.pnl.revenue')} value={<Money minor={data.totals.revenue_mad_minor} decimals={false} strong />} hint={t('finance.pnl.pax_count', { count: data.totals.pax })} icon="trend-up" />
                  <KpiTile label={t('finance.pnl.costs')} value={<Money minor={data.totals.costs_mad_minor + data.totals.expenses_mad_minor} decimals={false} strong />} icon="supplier" tone="supplier" />
                  <KpiTile
                    label={t('finance.pnl.margin')}
                    value={<Money minor={data.totals.margin_mad_minor} decimals={false} strong tone={data.totals.margin_mad_minor < 0 ? 'danger' : 'default'} />}
                    hint={data.totals.margin_bp === null ? undefined : t('finance.pnl.of_revenue', { rate: formatPercent(data.totals.margin_bp, lang) })}
                    icon="chart-line"
                    tone={data.totals.margin_mad_minor < 0 ? 'danger' : 'ok'}
                  />
                  <KpiTile
                    label={t('finance.pnl.vat_estimate')}
                    value={<Money minor={data.totals.vat_margin_estimate_mad_minor} decimals={false} strong />}
                    hint={t('finance.pnl.vat_hint', { rate: formatPercent(data.totals.vat_margin_rate_bp, lang) })}
                    icon="calculator"
                  />
                </div>
                <Card
                  padding="none"
                  footer={
                    <p className="finance-note">
                      {t('finance.pnl.note')} <DateText value={data.as_of} />
                    </p>
                  }
                >
                  <Table
                    caption={t('finance.pnl.report')}
                    columns={columns}
                    rows={data.items}
                    rowKey={(item) => item.key}
                    loading={report.isFetching}
                    onRowClick={group === 'departure' ? (item) => item.departure_id && set({ departure_id: item.departure_id }) : undefined}
                    footer={
                      <tr className="finance-total-row">
                        <th scope="row">{t('common.total')}</th>
                        <td className="bv-num">{data.totals.pax}</td>
                        <td className="bv-num">
                          <Money minor={data.totals.revenue_mad_minor} decimals={false} />
                        </td>
                        <td className="bv-num">
                          <Money minor={data.totals.costs_mad_minor + data.totals.expenses_mad_minor} decimals={false} />
                        </td>
                        <td className="bv-num">
                          <Money minor={data.totals.commissions_receivable_mad_minor - data.totals.commissions_payable_mad_minor} decimals={false} signed />
                        </td>
                        <td className="bv-num">
                          <Money minor={data.totals.margin_mad_minor} decimals={false} strong />
                        </td>
                        <td className="bv-num">
                          <MarginRate bp={data.totals.margin_bp} />
                        </td>
                      </tr>
                    }
                  />
                </Card>
              </>
            )}
          </QueryState>
        )}
      </div>
      <DeparturePnlDrawer id={departureId} onClose={() => set({ departure_id: '' })} />
    </>
  );
}

/** A margin rate in words beside its sign: a loss is said, not only coloured. */
function MarginRate({ bp }: { bp: number | null }) {
  const { lang } = useI18n();
  if (bp === null) return <span className="bv-muted">—</span>;
  return <span className={bp < 0 ? 'finance-loss' : undefined}>{formatPercent(bp, lang)}</span>;
}

function DeparturePnlDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const pnl = useDeparturePnl(id);
  return (
    <Drawer open={id !== ''} onClose={onClose} title={pnl.data ? `${pnl.data.departure.code} · ${tripTitle(pnl.data.departure)}` : t('finance.pnl.departure_title')} size="lg">
      {id !== '' ? <QueryState query={pnl}>{(data) => <DeparturePnlView pnl={data} />}</QueryState> : null}
    </Drawer>
  );
}

export function DeparturePnlView({ pnl }: { pnl: DeparturePnl }) {
  const { t, lang } = useI18n();
  const loss = pnl.margin_mad_minor < 0;
  const commissionsNet = pnl.commissions.receivable_mad_minor - pnl.commissions.payable_mad_minor;
  return (
    <div className="bv-stack bv-stack--lg">
      <div className="bv-row">
        <StatusPill tone="info">{t(enumKey('departure_status', pnl.departure.status))}</StatusPill>
        <span className="bv-muted">
          <DateText value={pnl.departure.departs_on} />
          {pnl.departure.returns_on ? (
            <>
              {' → '}
              <DateText value={pnl.departure.returns_on} />
            </>
          ) : null}
        </span>
      </div>
      <div className="finance-tiles">
        <KpiTile label={t('finance.pnl.revenue')} value={<Money minor={pnl.revenue.total_mad_minor} decimals={false} strong />} hint={t('finance.pnl.pax_count', { count: pnl.pax_confirmed })} icon="trend-up" />
        <KpiTile
          label={t('finance.pnl.margin')}
          value={<Money minor={pnl.margin_mad_minor} decimals={false} strong tone={loss ? 'danger' : 'default'} />}
          hint={pnl.margin_bp === null ? undefined : t('finance.pnl.of_revenue', { rate: formatPercent(pnl.margin_bp, lang) })}
          icon={loss ? 'trend-down' : 'chart-line'}
          tone={loss ? 'danger' : 'ok'}
        />
        <KpiTile
          label={t('finance.pnl.break_even')}
          value={pnl.break_even.pax === null ? '—' : t('finance.pnl.pax_count', { count: pnl.break_even.pax })}
          hint={pnl.break_even.pax === null ? t('finance.pnl.break_even_none') : pnl.break_even.pax <= pnl.pax_confirmed ? t('finance.pnl.break_even_reached') : t('finance.pnl.break_even_missing', { count: pnl.break_even.pax - pnl.pax_confirmed })}
          icon="target"
          tone={pnl.break_even.pax !== null && pnl.break_even.pax <= pnl.pax_confirmed ? 'ok' : 'warn'}
        />
      </div>
      {loss ? <Alert tone="danger">{t('finance.pnl.loss_text')}</Alert> : null}

      <section className="bv-stack bv-stack--sm">
        <h3 className="finance-h3">{t('finance.pnl.statement')}</h3>
        <DescriptionList
          columns={1}
          layout="inline"
          items={[
            {
              label: t('finance.pnl.sales'),
              value: (
                <>
                  <Money minor={pnl.revenue.sales_mad_minor} />
                  {pnl.revenue.currency !== 'MAD' ? <span className="finance-sub"><Money minor={pnl.revenue.sales_minor} currency={pnl.revenue.currency} /></span> : null}
                </>
              ),
            },
            { label: t('finance.pnl.cancellation_fees', { count: pnl.bookings_cancelled_with_fee }), value: <Money minor={pnl.revenue.cancellation_fees_mad_minor} />, hidden: pnl.revenue.cancellation_fees_mad_minor === 0 },
            { label: t('finance.pnl.revenue'), value: <Money minor={pnl.revenue.total_mad_minor} strong /> },
            ...pnl.costs.by_kind.map((kind) => ({
              label: `${t(`finance.cost_kind.${kind.kind}`)} · ${t(kind.source === 'actual' ? 'finance.costs.source_actual' : 'finance.costs.source_estimated')}`,
              value: <Money minor={-kind.effective_mad_minor} />,
            })),
            { label: t('finance.pnl.expenses'), value: <Money minor={-pnl.expenses_mad_minor} />, hidden: pnl.expenses_mad_minor === 0 },
            { label: t('finance.pnl.gross_margin'), value: <Money minor={pnl.gross_margin_mad_minor} strong /> },
            { label: t('finance.pnl.commissions_net'), value: <Money minor={commissionsNet} signed />, hidden: commissionsNet === 0 },
            { label: t('finance.pnl.margin'), value: <Money minor={pnl.margin_mad_minor} strong tone={loss ? 'danger' : 'default'} /> },
          ]}
        />
      </section>

      <section className="bv-stack bv-stack--sm">
        <h3 className="finance-h3">{t('finance.pnl.figures')}</h3>
        <DescriptionList
          columns={2}
          items={[
            { label: t('finance.pnl.bookings'), value: <span className="bv-num">{pnl.bookings_confirmed}</span> },
            { label: t('finance.pnl.fill_rate'), value: pnl.fill_rate_bp === null ? null : `${formatPercent(pnl.fill_rate_bp, lang)} (${pnl.beds_confirmed}/${pnl.departure.capacity ?? '—'})` },
            { label: t('finance.pnl.margin_per_pax'), value: <Money minor={pnl.margin_per_pax_mad_minor} /> },
            { label: t('finance.pnl.average_price'), value: <Money minor={pnl.break_even.average_price_mad_minor} /> },
            { label: t('finance.pnl.fixed_costs'), value: <Money minor={pnl.break_even.fixed_costs_mad_minor} /> },
            { label: t('finance.pnl.variable_per_pax'), value: <Money minor={pnl.break_even.variable_cost_per_pax_mad_minor + pnl.break_even.commission_per_pax_mad_minor} /> },
            { label: t('finance.pnl.contribution_per_pax'), value: <Money minor={pnl.break_even.contribution_per_pax_mad_minor} /> },
            {
              label: t('finance.pnl.vat_estimate'),
              value: (
                <>
                  <Money minor={pnl.vat_margin_estimate_mad_minor} />
                  <span className="finance-sub">{t('finance.pnl.vat_hint', { rate: formatPercent(pnl.vat_margin_rate_bp, lang) })}</span>
                </>
              ),
            },
          ]}
        />
      </section>
      <p className="bv-muted">
        {t('finance.pnl.drawer_note')} <DateText value={pnl.as_of} />
      </p>
      <div className="bv-row bv-row--end">
        <Button icon="calculator" to={`/finance/costs?departure_id=${pnl.departure.id}`}>
          {t('finance.pnl.see_costs')}
        </Button>
        <Button icon="departure" to={`/departures/${pnl.departure.id}`}>
          {t('finance.pnl.see_departure')}
        </Button>
      </div>
    </div>
  );
}
