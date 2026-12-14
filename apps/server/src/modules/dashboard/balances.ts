// What customers still owe, file by file, aged against each file's payment plan. One reading for two doors: the
// report (reports.read: the whole list, also as a spreadsheet) and the balances page of whoever collects payments
// (payments.read: searched and cut into pages). Both show the same lines and the same sums as the home figures.
import type { FastifyInstance } from 'fastify';
import { type Ctx, branchClause, route, zId, zListQuery, zQueryBool } from '../../core/http';
import { agencyToday } from '../../domain/clock';

interface AgedLine {
  due_on: string;
  remaining_minor: number;
}

interface BalanceRow {
  booking_id: string;
  ref: string;
  kind: string;
  status: string;
  branch_id: string | null;
  currency: string;
  travel_start: string | null;
  departure_id: string | null;
  departure_code: string | null;
  customer_person_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  sales_user_id: string | null;
  sales_user_name: string | null;
  total_minor: number;
  paid_minor: number;
  refunded_minor: number;
  balance_minor: number;
  lines: AgedLine[];
}

export const BUCKETS = ['not_due_minor', 'late_1_7_minor', 'late_8_30_minor', 'late_31_60_minor', 'late_over_60_minor'] as const;
type Bucket = (typeof BUCKETS)[number];
type Aged = Record<Bucket, number> & { oldest_due_on: string | null; days_late: number };

/** One file that owes something: the file, its balance spread over the five columns, and how late it is. */
export type AgedBalance = Omit<BalanceRow, 'lines'> & Aged & { late_minor: number };

export interface BalanceFilter {
  branch_id?: string;
  departure_id?: string;
  sales_user_id?: string;
  /** File reference, customer or organisation name, phone, departure code. */
  q?: string;
  late_only?: boolean;
}

function bucketOf(daysLate: number): Bucket {
  if (daysLate <= 0) return 'not_due_minor';
  if (daysLate <= 7) return 'late_1_7_minor';
  if (daysLate <= 30) return 'late_8_30_minor';
  if (daysLate <= 60) return 'late_31_60_minor';
  return 'late_over_60_minor';
}

function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);
}

/**
 * Spreads what a file still owes over its open instalments, oldest first, so the columns always add up to the
 * balance. What is owed beyond the instalments (no payment plan, or a plan smaller than the file) is not due yet.
 */
function age(balanceMinor: number, lines: AgedLine[], today: string): Aged {
  const aged: Record<Bucket, number> = { not_due_minor: 0, late_1_7_minor: 0, late_8_30_minor: 0, late_31_60_minor: 0, late_over_60_minor: 0 };
  let left = balanceMinor;
  let oldest: string | null = null;
  for (const line of lines) {
    if (left <= 0) break;
    const part = Math.min(line.remaining_minor, left);
    const daysLate = daysBetween(line.due_on, today);
    aged[bucketOf(daysLate)] += part;
    if (daysLate > 0 && oldest === null) oldest = line.due_on;
    left -= part;
  }
  aged.not_due_minor += Math.max(left, 0);
  return { ...aged, oldest_due_on: oldest, days_late: oldest === null ? 0 : daysBetween(oldest, today) };
}

/** Every file of the caller's branches that owes something. Whoever is latest comes first; among files that are not late, the largest balance. */
export async function agedBalances(ctx: Ctx, filter: BalanceFilter, today: string): Promise<AgedBalance[]> {
  const params: unknown[] = [];
  let where = `WHERE b.status IN ('confirmed','completed','cancelled')${branchClause(ctx, 'b.branch_id', params)}`;
  const equals = (column: string, value: unknown): void => {
    if (value === undefined) return;
    params.push(value);
    where += ` AND ${column} = $${params.length}`;
  };
  equals('b.branch_id', filter.branch_id);
  equals('b.departure_id', filter.departure_id);
  equals('b.sales_user_id', filter.sales_user_id);
  if (filter.q) {
    params.push(`%${filter.q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    const p = `$${params.length}`;
    where += ` AND (lower(b.ref) LIKE ${p} OR lower(concat_ws(' ', c.first_name, c.last_name)) LIKE ${p} OR lower(coalesce(o.name, '')) LIKE ${p}
                 OR coalesce(c.phone, o.phone, '') LIKE ${p} OR lower(coalesce(d.code, '')) LIKE ${p})`;
  }
  const rows = await ctx.db.query<BalanceRow>(
    `SELECT b.id AS booking_id, b.ref, b.kind, b.status, b.branch_id, b.currency, b.travel_start, b.departure_id, d.code AS departure_code,
            b.customer_person_id, coalesce(nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), o.name) AS customer_name,
            coalesce(c.phone, o.phone) AS customer_phone, b.sales_user_id, u.full_name AS sales_user_name,
            v.total_minor, v.paid_minor, v.refunded_minor, v.balance_minor,
            coalesce((
              SELECT json_agg(json_build_object('due_on', s.due_on, 'remaining_minor', s.remaining_minor) ORDER BY s.due_on, s.seq)
              FROM v_schedule_status s
              WHERE s.booking_id = b.id AND NOT s.is_cancelled AND s.remaining_minor > 0
            ), '[]'::json) AS lines
     FROM booking b
     JOIN v_booking_balance v ON v.booking_id = b.id AND v.balance_minor > 0
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id
     LEFT JOIN departure d ON d.id = b.departure_id
     LEFT JOIN app_user u ON u.id = b.sales_user_id
     ${where}
     ORDER BY b.ref`,
    params,
  );
  return rows
    .map(({ lines, ...file }) => {
      const aged = age(file.balance_minor, lines, today);
      return { ...file, ...aged, late_minor: file.balance_minor - aged.not_due_minor };
    })
    .filter((r) => !filter.late_only || r.late_minor > 0)
    .sort((x, y) => y.days_late - x.days_late || y.balance_minor - x.balance_minor || x.ref.localeCompare(y.ref));
}

const SUMMED = ['balance_minor', ...BUCKETS, 'late_minor'] as const;
export type BalanceTotals = { currency: string; files: number } & Record<(typeof SUMMED)[number], number>;

/** Per currency: the same amount columns added up, and how many files owe. */
export function balanceTotals(items: AgedBalance[]): BalanceTotals[] {
  const totals = new Map<string, BalanceTotals>();
  for (const item of items) {
    const total = totals.get(item.currency) ?? { currency: item.currency, files: 0, balance_minor: 0, not_due_minor: 0, late_1_7_minor: 0, late_8_30_minor: 0, late_31_60_minor: 0, late_over_60_minor: 0, late_minor: 0 };
    total.files += 1;
    for (const field of SUMMED) total[field] += item[field];
    totals.set(item.currency, total);
  }
  return [...totals.values()].sort((x, y) => x.currency.localeCompare(y.currency));
}

export function registerBalanceRoutes(app: FastifyInstance): void {
  // The page behind the "still owed" and "overdue" figures of the home screen: the same people may open it.
  route(app, {
    method: 'GET',
    url: '/customer-balances',
    permission: ['payments.read', 'reports.read'],
    query: zListQuery.extend({ branch_id: zId.optional(), departure_id: zId.optional(), sales_user_id: zId.optional(), late_only: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const all = await agedBalances(ctx, query, today);
      // The sums speak of every file the filter keeps, not of the page shown.
      return { as_of: today, items: all.slice(query.offset, query.offset + query.limit), total: all.length, totals: balanceTotals(all) };
    },
  });
}
