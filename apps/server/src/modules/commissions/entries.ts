// The commissions of booking files: read them, and bring them in line with a file (or with every file of a departure).
// The same recompute runs by itself whenever a booking changes or its payments change (see index.ts).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { badRequest } from '../../core/errors';
import { branchClause, type Ctx, route, zCurrency, zDate, zId, zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { likePattern } from './shared';
import { syncBookingCommissions } from './sync';

export const ENTRY_SELECT = `SELECT e.*, b.ref AS booking_ref, b.kind AS booking_kind, b.status AS booking_status, b.currency, b.departure_id, b.travel_start,
    nullif(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name, d.code AS departure_code,
    p.name AS partner_name, u.full_name AS user_name, s.name AS supplier_name, coalesce(p.name, u.full_name, s.name) AS earner_name,
    r.name AS rule_name, st.number AS settlement_number, st.status AS settlement_status
  FROM commission_entry e
  JOIN booking b ON b.id = e.booking_id
  LEFT JOIN person c ON c.id = b.customer_person_id
  LEFT JOIN departure d ON d.id = b.departure_id
  LEFT JOIN partner p ON p.id = e.partner_id
  LEFT JOIN app_user u ON u.id = e.user_id
  LEFT JOIN supplier s ON s.id = e.supplier_id
  LEFT JOIN commission_rule r ON r.id = e.rule_id
  LEFT JOIN commission_settlement st ON st.id = e.settlement_id`;

/** What the next statement of an earner would take: earned commissions and deductions not yet on any statement. */
const SETTLEABLE = `(e.settlement_id IS NULL AND ((e.status = 'earned' AND e.amount_minor > 0) OR e.is_deduction))`;

/** The booking, if it exists in this agency and in a branch the caller works in. */
async function loadBooking(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(
    `SELECT b.id, b.ref, b.kind, b.status, b.currency, b.departure_id, b.total_minor, b.partner_id, b.sales_user_id, vb.paid_minor, vb.balance_minor,
            p.name AS partner_name, u.full_name AS sales_user_name
     FROM booking b JOIN v_booking_balance vb ON vb.booking_id = b.id
     LEFT JOIN partner p ON p.id = b.partner_id LEFT JOIN app_user u ON u.id = b.sales_user_id
     WHERE b.id = $1${branchClause(ctx, 'b.branch_id', params)}`,
    params,
    'Booking',
  );
}

interface SideTotals {
  pending_minor: number;
  earned_minor: number;
  settled_minor: number;
  to_deduct_minor: number;
  deducted_minor: number;
  /** What the file really costs (payable) or brings (receivable) in commissions: everything not cancelled, less deductions. */
  net_minor: number;
}

function sideTotals(entries: Row[], direction: string): SideTotals {
  const totals: SideTotals = { pending_minor: 0, earned_minor: 0, settled_minor: 0, to_deduct_minor: 0, deducted_minor: 0, net_minor: 0 };
  for (const entry of entries) {
    if (entry.direction !== direction) continue;
    const amount = entry.amount_minor as number;
    if (entry.is_deduction) {
      if (entry.settlement_status === 'paid') totals.deducted_minor += amount;
      else totals.to_deduct_minor += amount;
    } else if (entry.status === 'pending') totals.pending_minor += amount;
    else if (entry.status === 'earned') totals.earned_minor += amount;
    else if (entry.status === 'settled') totals.settled_minor += amount;
  }
  totals.net_minor = totals.pending_minor + totals.earned_minor + totals.settled_minor - totals.to_deduct_minor - totals.deducted_minor;
  return totals;
}

async function bookingCommissions(ctx: Ctx, bookingId: string): Promise<{ booking: Row; items: Row[]; totals: { payable: SideTotals; receivable: SideTotals } }> {
  const booking = await loadBooking(ctx, bookingId);
  const items = await ctx.db.query(`${ENTRY_SELECT} WHERE e.booking_id = $1 ORDER BY e.direction, e.created_at, e.id`, [booking.id]);
  return { booking, items, totals: { payable: sideTotals(items, 'payable'), receivable: sideTotals(items, 'receivable') } };
}

export function registerEntryRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/bookings/:id/commissions', permission: ['commissions.read', 'commissions.manage'], params: zIdParams,
    handler: async (ctx, { params }) => bookingCommissions(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/commissions/recompute', permission: 'commissions.manage', params: zIdParams, body: z.strictObject({}),
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id);
      const { changed } = await syncBookingCommissions(ctx, booking.id);
      return { changed, ...(await bookingCommissions(ctx, booking.id)) };
    },
  });

  route(app, {
    method: 'POST', url: '/commission-entries/recompute', permission: 'commissions.manage', body: z.strictObject({ departure_id: zId }),
    handler: async (ctx, { body }) => {
      // After the costs of a departure changed, margin commissions of its files are brought up to date in one go.
      const params: unknown[] = [body.departure_id];
      const departure = await ctx.db.one(`SELECT d.id, d.code FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}`, params, 'Departure');
      const bookings = await ctx.db.query<{ id: string }>(
        `SELECT b.id FROM booking b WHERE b.departure_id = $1
           AND (b.status IN ('confirmed', 'completed') OR EXISTS (SELECT 1 FROM commission_entry e WHERE e.booking_id = b.id)) ORDER BY b.created_at, b.id`,
        [departure.id],
      );
      let changed = 0;
      let touched = 0;
      for (const booking of bookings) {
        const result = await syncBookingCommissions(ctx, booking.id);
        changed += result.changed;
        if (result.changed > 0) touched += 1;
      }
      return { departure_id: departure.id, bookings: bookings.length, bookings_changed: touched, changed };
    },
  });

  route(app, {
    method: 'GET', url: '/commission-entries', permission: ['commissions.read', 'commissions.manage'],
    query: zListQuery.extend({
      direction: z.enum(['payable', 'receivable']).optional(),
      status: z.enum(['pending', 'earned', 'settled', 'cancelled']).optional(),
      partner_id: zId.optional(),
      user_id: zId.optional(),
      supplier_id: zId.optional(),
      booking_id: zId.optional(),
      departure_id: zId.optional(),
      settlement_id: zId.optional(),
      settleable: zQueryBool.optional(),
      deductions: zQueryBool.optional(),
      from: zDate.optional(),
      to: zDate.optional(),
    }),
    handler: async (ctx, { query }) => {
      if (query.from && query.to && query.from > query.to) throw badRequest('Invalid query', { issues: [{ path: 'from', message: 'The period ends before it starts' }] });
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'b.branch_id', params)}`;
      const eq = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      eq('e.direction', query.direction);
      eq('e.partner_id', query.partner_id);
      eq('e.user_id', query.user_id);
      eq('e.supplier_id', query.supplier_id);
      eq('e.booking_id', query.booking_id);
      eq('b.departure_id', query.departure_id);
      eq('e.settlement_id', query.settlement_id);
      eq('e.is_deduction', query.deductions);
      // A deduction is stored as 'cancelled': asking for a status means real commissions in that status.
      if (query.status) {
        params.push(query.status);
        where += ` AND e.status = $${params.length} AND NOT e.is_deduction`;
      }
      if (query.settleable !== undefined) where += query.settleable ? ` AND ${SETTLEABLE}` : ` AND NOT ${SETTLEABLE}`;
      if (query.from) {
        params.push(query.from);
        where += ` AND (e.earned_at AT TIME ZONE ag.timezone)::date >= $${params.length}::date`;
      }
      if (query.to) {
        params.push(query.to);
        where += ` AND (e.earned_at AT TIME ZONE ag.timezone)::date <= $${params.length}::date`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(b.ref) LIKE $${params.length} OR lower(concat_ws(' ', c.first_name, c.last_name)) LIKE $${params.length} OR lower(coalesce(p.name, u.full_name, s.name, '')) LIKE $${params.length})`;
      }
      const from = `${ENTRY_SELECT} JOIN agency ag ON ag.id = e.agency_id ${where}`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM (${from}) x`, params);
      const totals = await ctx.db.query(
        `SELECT x.currency, x.direction, x.status, x.is_deduction, count(*)::int AS count, sum(x.amount_minor)::bigint AS amount_minor
         FROM (${from}) x GROUP BY x.currency, x.direction, x.status, x.is_deduction ORDER BY x.currency, x.direction, x.is_deduction, x.status`,
        params,
      );
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${from} ORDER BY e.created_at DESC, e.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total, totals };
    },
  });

  // What is to settle, one line per earner, direction and currency. The sums are made here, over every commission that
  // waits: no beneficiary is cut short however many lines there are. A line is what POST /commission-settlements takes
  // for { direction, <earner>_id, currency }.
  route(app, {
    method: 'GET', url: '/commission-entries/due', permission: ['commissions.read', 'commissions.manage'],
    query: zListQuery.extend({ direction: z.enum(['payable', 'receivable']).optional(), currency: zCurrency.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE ${SETTLEABLE}${branchClause(ctx, 'b.branch_id', params)}`;
      if (query.direction) {
        params.push(query.direction);
        where += ` AND e.direction = $${params.length}`;
      }
      if (query.currency) {
        params.push(query.currency);
        where += ` AND b.currency = $${params.length}`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND lower(coalesce(p.name, u.full_name, s.name, '')) LIKE $${params.length}`;
      }
      const grouped = `
        SELECT CASE WHEN e.partner_id IS NOT NULL THEN 'partner' WHEN e.user_id IS NOT NULL THEN 'user' ELSE 'supplier' END AS earner_kind,
               coalesce(e.partner_id, e.user_id, e.supplier_id) AS earner_id, coalesce(p.name, u.full_name, s.name) AS earner_name,
               e.direction, b.currency, count(DISTINCT e.booking_id)::int AS files, (count(*) FILTER (WHERE NOT e.is_deduction))::int AS entries,
               coalesce(sum(e.amount_minor) FILTER (WHERE NOT e.is_deduction), 0)::bigint AS earned_minor,
               coalesce(sum(e.amount_minor) FILTER (WHERE e.is_deduction), 0)::bigint AS deductions_minor
        FROM commission_entry e
        JOIN booking b ON b.id = e.booking_id
        LEFT JOIN partner p ON p.id = e.partner_id
        LEFT JOIN app_user u ON u.id = e.user_id
        LEFT JOIN supplier s ON s.id = e.supplier_id
        ${where}
        GROUP BY 1, 2, 3, e.direction, b.currency`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM (${grouped}) g`, params);
      // What changes hands: a line whose deductions outweigh what was earned waits, it does not lower the others.
      const totals = await ctx.db.query(
        `SELECT g.direction, g.currency, count(*)::int AS beneficiaries, sum(g.earned_minor - g.deductions_minor)::bigint AS due_minor
         FROM (${grouped}) g WHERE g.earned_minor - g.deductions_minor > 0
         GROUP BY g.direction, g.currency ORDER BY g.direction, g.currency`,
        params,
      );
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT g.*, (g.earned_minor - g.deductions_minor)::bigint AS due_minor
         FROM (${grouped}) g
         ORDER BY g.direction, g.earned_minor - g.deductions_minor DESC, g.earner_name, g.earner_id, g.currency
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total, totals };
    },
  });
}
