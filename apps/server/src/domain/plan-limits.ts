// What an agency's plan allows, and the one rule that says which plan counts today.
// The back office reports usage with these pieces and the agency side refuses with them, so the two cannot disagree.
import type { Db } from '../core/db';
import { ruleViolation } from '../core/errors';

/** BrandHub works on Moroccan time: "today", "this month" and a subscription's dates are read in this zone. */
export const PLATFORM_TZ = 'Africa/Casablanca';
/** SQL for today's date on the platform. */
export const TODAY = `(now() AT TIME ZONE '${PLATFORM_TZ}')::date`;
/** SQL for the first instant of the current month on the platform, as a timestamp without zone. */
export const MONTH_START = `date_trunc('month', now() AT TIME ZONE '${PLATFORM_TZ}')`;

/** A subscription period still counts as running while its stored status is one of these. */
export const OPEN_STATUSES = ['trial', 'active', 'past_due'] as const;
const OPEN_SQL = OPEN_STATUSES.map((s) => `'${s}'`).join(', ');

/** SQL: true when the period of alias `s` is open by its stored status (whatever its dates). */
export const isOpen = (s: string): string => `${s}.status IN (${OPEN_SQL})`;

/** SQL: the status to show. A period whose end date has passed reads `expired` without anything being rewritten. */
export const effectiveStatus = (s: string): string =>
  `CASE WHEN ${isOpen(s)} AND ${s}.ends_on IS NOT NULL AND ${s}.ends_on < ${TODAY} THEN 'expired' ELSE ${s}.status END`;

/** SQL: true when the period of alias `s` is open and covers today. */
export const coversToday = (s: string): string => `(${isOpen(s)} AND ${s}.starts_on <= ${TODAY} AND (${s}.ends_on IS NULL OR ${s}.ends_on >= ${TODAY}))`;

/**
 * SQL ORDER BY that puts first the period that best describes an agency right now: the one covering today,
 * else the latest one that has started, else the next one to come.
 * A period that ended without a new one being written therefore keeps its plan's limits: an agency does not
 * become unlimited because its subscription ran out.
 */
export const currentPeriodFirst = (s: string): string => `
  ${coversToday(s)} DESC,
  (${s}.starts_on <= ${TODAY}) DESC,
  CASE WHEN ${s}.starts_on <= ${TODAY} THEN ${s}.starts_on END DESC NULLS LAST,
  ${s}.starts_on ASC,
  ${s}.created_at DESC`;

/** SQL: bookings of alias `b` created since the month began on the platform's clock. */
export const createdThisMonth = (b: string): string => `${b}.created_at >= ${MONTH_START} AT TIME ZONE '${PLATFORM_TZ}'`;

/** A limit of `null` means "no limit". Every limit is `null` for an agency BrandHub never gave a plan. */
export interface PlanLimits {
  plan_code: string | null;
  plan_name: string | null;
  max_users: number | null;
  max_branches: number | null;
  max_bookings_per_month: number | null;
}

export interface PlanUsage {
  /** 'YYYY-MM' on the platform's clock: the month `bookings_this_month` counts. */
  month: string;
  active_users: number;
  active_branches: number;
  bookings_this_month: number;
}

const NO_PLAN: PlanLimits = { plan_code: null, plan_name: null, max_users: null, max_branches: null, max_bookings_per_month: null };

/** The limits in force for the agency of a tenant transaction (row-level security keeps the read to that agency). */
export async function planLimits(db: Db): Promise<PlanLimits> {
  const row = await db.maybeOne<PlanLimits>(
    `SELECT p.code AS plan_code, p.name AS plan_name, p.max_users, p.max_branches, p.max_bookings_per_month
     FROM agency_subscription s JOIN plan p ON p.id = s.plan_id
     ORDER BY ${currentPeriodFirst('s')}
     LIMIT 1`,
  );
  return row ?? NO_PLAN;
}

/** What the agency of a tenant transaction uses today of what its plan counts. */
export async function planUsage(db: Db): Promise<PlanUsage> {
  return db.one<PlanUsage>(
    `SELECT to_char(${MONTH_START}, 'YYYY-MM') AS month,
            (SELECT count(*)::int FROM app_user WHERE is_active) AS active_users,
            (SELECT count(*)::int FROM branch WHERE is_active) AS active_branches,
            (SELECT count(*)::int FROM booking b WHERE ${createdThisMonth('b')}) AS bookings_this_month`,
  );
}

const SEATS = {
  user: { limit: 'max_users', used: 'active_users', code: 'plan_user_limit', what: 'active users' },
  branch: { limit: 'max_branches', used: 'active_branches', code: 'plan_branch_limit', what: 'active branches' },
} as const;

/**
 * Call before adding an active user or an active branch, in the transaction that adds it.
 * Refuses with 422 `plan_user_limit` / `plan_branch_limit` when the plan has no seat left.
 * People and branches already there are never touched: a smaller plan only stops additions.
 */
export async function assertPlanSeat(db: Db, seat: keyof typeof SEATS): Promise<void> {
  const { limit: limitKey, used: usedKey, code, what } = SEATS[seat];
  // Two additions at once must not each count the other as absent: the second waits for the first to commit.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan-seat:${seat}:${db.agencyId ?? ''}`]);
  const limits = await planLimits(db);
  const limit = limits[limitKey];
  if (limit === null) return;
  const used = (await planUsage(db))[usedKey];
  if (used >= limit) {
    throw ruleViolation(code, `The plan ${limits.plan_name ?? ''} allows ${limit} ${what}; ${used} are in use`.replace('  ', ' '), { limit, used, plan_name: limits.plan_name });
  }
}
