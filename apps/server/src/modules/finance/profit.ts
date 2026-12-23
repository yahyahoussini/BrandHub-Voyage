// What the agency earns: the P&L of a departure, the margin of a file sold line by line, and the profit report.
// Everything is read, nothing is stored: revenue comes from the booking files, costs from the departure's cost lines
// (actual where a kind has any, else budget) or from the lines of a free file, commissions from their entries.
// All results are in dirhams; a file or a departure sold in another currency is converted at the newest recorded rate.
import { BOOKING_KINDS, toMad } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zDate, zIdParams } from '../../core/http';
import { agencyClock } from '../../domain/clock';
import { costSummary, effectiveCostLines } from './costs';
import { FREE_KINDS, latestRate, loadBooking, loadDeparture, madMinor } from './shared';

/** Commission really due or paid on a set of bookings: non-cancelled entries, less what is to be taken back (deductions). */
const COMMISSION_NET = (direction: 'payable' | 'receivable') =>
  `greatest(coalesce(sum(e.amount_minor) FILTER (WHERE e.direction = '${direction}' AND e.status <> 'cancelled'), 0)
          - coalesce(sum(e.amount_minor) FILTER (WHERE e.direction = '${direction}' AND e.is_deduction), 0), 0)::bigint`;

/** Expenses recorded on a departure outside its cost lines. Voided ones do not count; commissions are counted from their entries. */
const LIVE_EXPENSE = `x.voided_at IS NULL AND x.category <> 'commission'`;

/** Rates to dirhams as of a day, read once per currency. A currency without any recorded rate cannot be reported on. */
function rateBook(db: Db, on: string): (currency: string) => Promise<number> {
  const known = new Map<string, number>([['MAD', 1]]);
  return async (currency) => {
    const cached = known.get(currency);
    if (cached !== undefined) return cached;
    const found = await latestRate(db, currency, on);
    if (!found) throw ruleViolation('no_fx_rate', `No exchange rate is recorded for ${currency}: record one to read amounts in dirhams.`, { currency, on });
    known.set(currency, found.rate_to_mad);
    return found.rate_to_mad;
  };
}

/** margin × r / (1 + r): the VAT inside a margin that includes it. An estimate for steering, not a tax return. */
function vatOnMargin(marginMadMinor: number, rateBp: number): number {
  if (marginMadMinor <= 0) return 0;
  return Math.round((marginMadMinor * rateBp) / (10000 + rateBp));
}

/** A share in basis points, or null when there is nothing to divide by. */
function shareBp(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part * 10000) / whole) : null;
}

interface Unit {
  kind: string;
  day: string;
  departure_id: string | null;
  label: string | null;
  bookings: number;
  pax: number;
  revenue_mad_minor: number;
  costs_mad_minor: number;
  expenses_mad_minor: number;
  commissions_payable_mad_minor: number;
  commissions_receivable_mad_minor: number;
}

interface Line extends Omit<Unit, 'kind' | 'day' | 'departure_id' | 'label'> {
  gross_margin_mad_minor: number;
  margin_mad_minor: number;
  margin_bp: number | null;
}

function emptyLine(): Line {
  return {
    bookings: 0, pax: 0, revenue_mad_minor: 0, costs_mad_minor: 0, expenses_mad_minor: 0, commissions_payable_mad_minor: 0, commissions_receivable_mad_minor: 0,
    gross_margin_mad_minor: 0, margin_mad_minor: 0, margin_bp: null,
  };
}

function addUnit(line: Line, unit: Unit): void {
  line.bookings += unit.bookings;
  line.pax += unit.pax;
  line.revenue_mad_minor += unit.revenue_mad_minor;
  line.costs_mad_minor += unit.costs_mad_minor;
  line.expenses_mad_minor += unit.expenses_mad_minor;
  line.commissions_payable_mad_minor += unit.commissions_payable_mad_minor;
  line.commissions_receivable_mad_minor += unit.commissions_receivable_mad_minor;
  line.gross_margin_mad_minor = line.revenue_mad_minor - line.costs_mad_minor - line.expenses_mad_minor;
  line.margin_mad_minor = line.gross_margin_mad_minor - line.commissions_payable_mad_minor + line.commissions_receivable_mad_minor;
  line.margin_bp = shareBp(line.margin_mad_minor, line.revenue_mad_minor);
}

async function departurePnl(ctx: Ctx, departureId: string) {
  const departure = await loadDeparture(ctx, departureId);
  const { today } = await agencyClock(ctx.db, ctx.agencyId);
  const book = rateBook(ctx.db, today);
  const rate = await book(departure.currency);
  const mad = (minor: number) => madMinor(minor, rate);

  const sold = await ctx.db.one<{ sales_minor: number; cancellation_fees_minor: number; bookings: number; bookings_cancelled_with_fee: number; payable_minor: number; receivable_minor: number }>(
    `SELECT coalesce(sum(b.total_minor) FILTER (WHERE b.status IN ('confirmed', 'completed')), 0)::bigint AS sales_minor,
            coalesce(sum(b.cancellation_fee_minor) FILTER (WHERE b.status = 'cancelled'), 0)::bigint AS cancellation_fees_minor,
            (count(*) FILTER (WHERE b.status IN ('confirmed', 'completed')))::int AS bookings,
            (count(*) FILTER (WHERE b.status = 'cancelled' AND b.cancellation_fee_minor > 0))::int AS bookings_cancelled_with_fee,
            coalesce((SELECT ${COMMISSION_NET('payable')} FROM commission_entry e JOIN booking eb ON eb.id = e.booking_id WHERE eb.departure_id = $1), 0)::bigint AS payable_minor,
            coalesce((SELECT ${COMMISSION_NET('receivable')} FROM commission_entry e JOIN booking eb ON eb.id = e.booking_id WHERE eb.departure_id = $1), 0)::bigint AS receivable_minor
     FROM booking b WHERE b.departure_id = $1`,
    [departure.id],
  );
  const heads = await ctx.db.one<{ pax_confirmed: number; beds_confirmed: number }>('SELECT pax_confirmed, beds_confirmed FROM v_departure_summary WHERE departure_id = $1', [departure.id], 'Departure');
  const costs = await costSummary(ctx.db, departure.id);
  const lines = await effectiveCostLines(ctx.db, departure.id);
  let expensesMad = 0;
  for (const row of await ctx.db.query<{ currency: string; amount_minor: number }>(
    `SELECT x.currency, sum(x.amount_minor)::bigint AS amount_minor FROM expense x WHERE x.departure_id = $1 AND ${LIVE_EXPENSE} GROUP BY x.currency`,
    [departure.id],
  )) {
    expensesMad += madMinor(row.amount_minor, await book(row.currency));
  }

  const pax = heads.pax_confirmed;
  const salesMad = mad(sold.sales_minor);
  const feesMad = mad(sold.cancellation_fees_minor);
  const revenueMad = salesMad + feesMad;
  const payableMad = mad(sold.payable_minor);
  const receivableMad = mad(sold.receivable_minor);
  const grossMargin = revenueMad - costs.effective_mad_minor - expensesMad;
  const margin = grossMargin - payableMad + receivableMad;

  // Break-even: how many travellers, at the average price sold so far, cover what does not depend on their number.
  // Per-traveller cost lines and commissions follow the travellers; room nights, fixed lines and expenses do not.
  const perPaxLines = lines.filter((l) => l.basis === 'per_pax');
  const variablePerPax = perPaxLines.reduce((sum, l) => sum + toMad(l.unit_cost_minor, l.fx_rate), 0);
  const fixedCosts = costs.effective_mad_minor - perPaxLines.reduce((sum, l) => sum + l.total_mad_minor, 0) + expensesMad;
  const averagePrice = pax > 0 ? Math.round(salesMad / pax) : null;
  const commissionPerPax = pax > 0 ? Math.round((payableMad - receivableMad) / pax) : 0;
  const contribution = averagePrice === null ? null : averagePrice - variablePerPax - commissionPerPax;
  const toCover = Math.max(fixedCosts - feesMad, 0);
  const breakEvenPax = contribution !== null && contribution > 0 ? Math.ceil(toCover / contribution) : null;

  return {
    departure: {
      id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, kind: departure.kind, status: departure.status,
      departs_on: departure.departs_on, returns_on: departure.returns_on, currency: departure.currency, capacity: departure.capacity, min_pax: departure.min_pax,
    },
    as_of: today,
    pax_confirmed: pax,
    beds_confirmed: heads.beds_confirmed,
    bookings_confirmed: sold.bookings,
    bookings_cancelled_with_fee: sold.bookings_cancelled_with_fee,
    fill_rate_bp: departure.capacity ? shareBp(heads.beds_confirmed, departure.capacity) : null,
    revenue: {
      currency: departure.currency,
      fx_rate: rate,
      sales_minor: sold.sales_minor,
      cancellation_fees_minor: sold.cancellation_fees_minor,
      total_minor: sold.sales_minor + sold.cancellation_fees_minor,
      sales_mad_minor: salesMad,
      cancellation_fees_mad_minor: feesMad,
      total_mad_minor: revenueMad,
    },
    costs,
    expenses_mad_minor: expensesMad,
    commissions: { payable_minor: sold.payable_minor, receivable_minor: sold.receivable_minor, payable_mad_minor: payableMad, receivable_mad_minor: receivableMad },
    gross_margin_mad_minor: grossMargin,
    margin_mad_minor: margin,
    margin_bp: shareBp(margin, revenueMad),
    margin_per_pax_mad_minor: pax > 0 ? Math.round(margin / pax) : null,
    break_even: {
      pax: breakEvenPax,
      fixed_costs_mad_minor: fixedCosts,
      cancellation_fees_mad_minor: feesMad,
      average_price_mad_minor: averagePrice,
      variable_cost_per_pax_mad_minor: variablePerPax,
      commission_per_pax_mad_minor: commissionPerPax,
      contribution_per_pax_mad_minor: contribution,
    },
    vat_margin_rate_bp: ctx.settings.margin_vat_rate_bp,
    vat_margin_estimate_mad_minor: vatOnMargin(margin, ctx.settings.margin_vat_rate_bp),
  };
}

async function bookingMargin(ctx: Ctx, bookingId: string) {
  const booking = await loadBooking(ctx, bookingId);
  if (!(FREE_KINDS as readonly string[]).includes(booking.kind)) {
    throw ruleViolation('not_a_free_file', 'A seat on a departure has no margin of its own: read the P&L of its departure', { kind: booking.kind, departure_id: booking.departure_id });
  }
  const { today } = await agencyClock(ctx.db, ctx.agencyId);
  const rate = await rateBook(ctx.db, today)(booking.currency);
  const rows = await ctx.db.query(
    `SELECT l.id, l.kind, l.label, l.status, l.quantity, l.total_minor, l.cost_minor, l.cost_currency, l.fx_rate, l.cost_mad_minor, l.supplier_id, s.name AS supplier_name
     FROM booking_line l LEFT JOIN supplier s ON s.id = l.supplier_id
     WHERE l.booking_id = $1 AND l.status <> 'cancelled' ORDER BY l.sort_order, l.created_at, l.id`,
    [booking.id],
  );
  const lines: Row[] = rows.map((l) => {
    const saleMad = madMinor(l.total_minor, rate);
    return { ...l, sale_mad_minor: saleMad, margin_mad_minor: saleMad - (l.cost_mad_minor as number) };
  });
  const commissions = await ctx.db.one<{ payable_minor: number; receivable_minor: number }>(
    `SELECT ${COMMISSION_NET('payable')} AS payable_minor, ${COMMISSION_NET('receivable')} AS receivable_minor FROM commission_entry e WHERE e.booking_id = $1`,
    [booking.id],
  );
  // What the customer owes for the file: its lines less the discount, or the fee kept once it is cancelled.
  const revenueMad = madMinor(booking.total_minor, rate);
  const costMad = lines.reduce((sum, l) => sum + (l.cost_mad_minor as number), 0);
  const payableMad = madMinor(commissions.payable_minor, rate);
  const receivableMad = madMinor(commissions.receivable_minor, rate);
  const grossMargin = revenueMad - costMad;
  const margin = grossMargin - payableMad + receivableMad;
  return {
    booking: {
      id: booking.id, ref: booking.ref, kind: booking.kind, status: booking.status, currency: booking.currency, travel_start: booking.travel_start,
      total_minor: booking.total_minor, discount_minor: booking.discount_minor, cancellation_fee_minor: booking.cancellation_fee_minor,
    },
    fx_rate: rate,
    lines,
    sale_minor: lines.filter((l) => l.kind !== 'penalty').reduce((sum, l) => sum + (l.total_minor as number), 0),
    penalties_minor: lines.filter((l) => l.kind === 'penalty').reduce((sum, l) => sum + (l.total_minor as number), 0),
    discount_minor: booking.discount_minor,
    revenue_mad_minor: revenueMad,
    cost_mad_minor: costMad,
    commissions: { payable_minor: commissions.payable_minor, receivable_minor: commissions.receivable_minor, payable_mad_minor: payableMad, receivable_mad_minor: receivableMad },
    gross_margin_mad_minor: grossMargin,
    margin_mad_minor: margin,
    margin_bp: shareBp(margin, revenueMad),
    vat_margin_rate_bp: ctx.settings.margin_vat_rate_bp,
    vat_margin_estimate_mad_minor: vatOnMargin(margin, ctx.settings.margin_vat_rate_bp),
  };
}

async function profitUnits(ctx: Ctx, from: string, to: string, tz: string, today: string): Promise<Unit[]> {
  const book = rateBook(ctx.db, today);
  const units: Unit[] = [];

  const depParams: unknown[] = [from, to];
  const departures = await ctx.db.query(
    `SELECT d.id, d.code, d.title, d.title_ar, d.kind, d.departs_on, d.currency,
            coalesce(r.sales_minor, 0)::bigint AS sales_minor, coalesce(r.fees_minor, 0)::bigint AS fees_minor, coalesce(r.bookings, 0)::int AS bookings,
            coalesce(r.payable_minor, 0)::bigint AS payable_minor, coalesce(r.receivable_minor, 0)::bigint AS receivable_minor,
            (SELECT count(*)::int FROM booking pb JOIN booking_traveller t ON t.booking_id = pb.id AND t.status = 'active'
              WHERE pb.departure_id = d.id AND pb.status IN ('confirmed', 'completed')) AS pax,
            coalesce((SELECT sum(c.total_mad_minor) FROM departure_cost c
              WHERE c.departure_id = d.id
                AND c.is_actual = EXISTS (SELECT 1 FROM departure_cost a WHERE a.departure_id = c.departure_id AND a.kind = c.kind AND a.is_actual)), 0)::bigint AS costs_mad_minor
     FROM departure d
     LEFT JOIN LATERAL (
       SELECT sum(b.total_minor) FILTER (WHERE b.status IN ('confirmed', 'completed')) AS sales_minor,
              sum(b.cancellation_fee_minor) FILTER (WHERE b.status = 'cancelled') AS fees_minor,
              count(*) FILTER (WHERE b.status IN ('confirmed', 'completed')) AS bookings,
              (SELECT ${COMMISSION_NET('payable')} FROM commission_entry e JOIN booking eb ON eb.id = e.booking_id WHERE eb.departure_id = d.id) AS payable_minor,
              (SELECT ${COMMISSION_NET('receivable')} FROM commission_entry e JOIN booking eb ON eb.id = e.booking_id WHERE eb.departure_id = d.id) AS receivable_minor
       FROM booking b WHERE b.departure_id = d.id
     ) r ON true
     WHERE d.departs_on BETWEEN $1::date AND $2::date${branchClause(ctx, 'd.branch_id', depParams)}
     ORDER BY d.departs_on, d.code`,
    depParams,
  );
  const expenses = await ctx.db.query<{ departure_id: string; currency: string; amount_minor: number }>(
    `SELECT x.departure_id, x.currency, sum(x.amount_minor)::bigint AS amount_minor
     FROM expense x WHERE x.departure_id = ANY($1::uuid[]) AND ${LIVE_EXPENSE} GROUP BY x.departure_id, x.currency`,
    [departures.map((d) => d.id)],
  );
  const expenseOf = new Map<string, number>();
  for (const x of expenses) expenseOf.set(x.departure_id, (expenseOf.get(x.departure_id) ?? 0) + madMinor(x.amount_minor, await book(x.currency)));
  for (const d of departures) {
    const expensesMad = expenseOf.get(d.id) ?? 0;
    // A departure nothing was sold on and nothing was spent for says nothing about profit.
    if (d.sales_minor === 0 && d.fees_minor === 0 && d.costs_mad_minor === 0 && expensesMad === 0) continue;
    const rate = await book(d.currency);
    units.push({
      kind: d.kind, day: d.departs_on, departure_id: d.id, label: `${d.code} · ${d.title}`, bookings: d.bookings, pax: d.pax,
      revenue_mad_minor: madMinor(d.sales_minor + d.fees_minor, rate), costs_mad_minor: d.costs_mad_minor, expenses_mad_minor: expensesMad,
      commissions_payable_mad_minor: madMinor(d.payable_minor, rate), commissions_receivable_mad_minor: madMinor(d.receivable_minor, rate),
    });
  }

  // Files sold line by line count on the day the trip starts; without one, on the day they were confirmed.
  const fileParams: unknown[] = [from, to, tz, [...FREE_KINDS]];
  const files = await ctx.db.query(
    `SELECT f.* FROM (
       SELECT b.id, b.kind, b.currency, b.status, b.total_minor,
              coalesce(b.travel_start, (coalesce(b.confirmed_at, b.created_at) AT TIME ZONE $3)::date) AS day,
              (SELECT count(*)::int FROM booking_traveller t WHERE t.booking_id = b.id AND t.status = 'active') AS pax,
              coalesce((SELECT sum(l.cost_mad_minor) FROM booking_line l WHERE l.booking_id = b.id AND l.status <> 'cancelled'), 0)::bigint AS costs_mad_minor,
              (SELECT ${COMMISSION_NET('payable')} FROM commission_entry e WHERE e.booking_id = b.id) AS payable_minor,
              (SELECT ${COMMISSION_NET('receivable')} FROM commission_entry e WHERE e.booking_id = b.id) AS receivable_minor
       FROM booking b
       WHERE b.kind = ANY($4::text[]) AND (b.status IN ('confirmed', 'completed') OR (b.status = 'cancelled' AND b.cancellation_fee_minor > 0))${branchClause(ctx, 'b.branch_id', fileParams)}
     ) f WHERE f.day BETWEEN $1::date AND $2::date`,
    fileParams,
  );
  for (const f of files) {
    const rate = await book(f.currency);
    units.push({
      kind: f.kind, day: f.day, departure_id: null, label: null, bookings: f.status === 'cancelled' ? 0 : 1, pax: f.pax,
      revenue_mad_minor: madMinor(f.total_minor, rate), costs_mad_minor: f.costs_mad_minor, expenses_mad_minor: 0,
      commissions_payable_mad_minor: madMinor(f.payable_minor, rate), commissions_receivable_mad_minor: madMinor(f.receivable_minor, rate),
    });
  }
  return units;
}

export function registerProfitRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/pnl', permission: 'departures.costs', params: zIdParams,
    handler: async (ctx, { params }) => departurePnl(ctx, params.id),
  });

  route(app, {
    method: 'GET', url: '/bookings/:id/margin', permission: 'departures.costs', params: zIdParams,
    handler: async (ctx, { params }) => bookingMargin(ctx, params.id),
  });

  route(app, {
    method: 'GET', url: '/reports/profit', permission: 'departures.costs',
    query: z.object({ from: zDate.optional(), to: zDate.optional(), group: z.enum(['departure', 'kind', 'month']).default('departure') }),
    handler: async (ctx, { query }) => {
      const { tz, today } = await agencyClock(ctx.db, ctx.agencyId);
      // Without dates: the agency's current calendar year.
      const from = query.from ?? `${today.slice(0, 4)}-01-01`;
      const to = query.to ?? `${today.slice(0, 4)}-12-31`;
      if (from > to) throw badRequest('"from" is after "to"');
      const units = await profitUnits(ctx, from, to, tz, today);

      const groups = new Map<string, { key: string; label: string | null; departure_id: string | null; kind: string | null; day: string | null; line: Line }>();
      for (const unit of units) {
        const key = query.group === 'kind' ? unit.kind : query.group === 'month' ? unit.day.slice(0, 7) : (unit.departure_id ?? 'free_files');
        let group = groups.get(key);
        if (!group) {
          group = {
            key,
            label: query.group === 'departure' ? unit.label : null,
            departure_id: query.group === 'departure' ? unit.departure_id : null,
            kind: query.group === 'month' ? null : query.group === 'kind' || unit.departure_id ? unit.kind : null,
            day: query.group === 'departure' && unit.departure_id ? unit.day : null,
            line: emptyLine(),
          };
          groups.set(key, group);
        }
        addUnit(group.line, unit);
      }
      const order = (key: string) => (BOOKING_KINDS as readonly string[]).indexOf(key);
      const sorted = [...groups.values()].sort((x, y) => {
        if (query.group === 'kind') return order(x.key) - order(y.key);
        if (query.group === 'month') return x.key.localeCompare(y.key);
        // Departures in the order they leave; the files sold line by line close the list.
        if (!x.departure_id || !y.departure_id) return x.departure_id ? -1 : y.departure_id ? 1 : 0;
        return `${x.day} ${x.label}`.localeCompare(`${y.day} ${y.label}`);
      });
      const totals = emptyLine();
      for (const unit of units) addUnit(totals, unit);
      return {
        from,
        to,
        group: query.group,
        as_of: today,
        items: sorted.map((g) => ({ key: g.key, label: g.label, departure_id: g.departure_id, kind: g.kind, departs_on: g.day, ...g.line })),
        totals: { ...totals, vat_margin_rate_bp: ctx.settings.margin_vat_rate_bp, vat_margin_estimate_mad_minor: vatOnMargin(totals.margin_mad_minor, ctx.settings.margin_vat_rate_bp) },
      };
    },
  });
}
