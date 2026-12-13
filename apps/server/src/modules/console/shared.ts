// Pieces every console file uses: the route wrapper that holds back an administrator who still has to
// replace a temporary password or link an authenticator again, the platform's "today", and the shapes of the
// rows the console is allowed to show.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type ConsoleCtx, type ConsoleRouteDef, consoleRoute } from '../../core/console';
import type { Db, Row } from '../../core/db';
import { AppError } from '../../core/errors';

type AnySchema = z.ZodTypeAny;

/** BrandHub works on Moroccan time: "today", "this month" and date filters are read in this zone. */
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

/** SQL: a period's price brought to one month (a yearly plan is divided by twelve). `p` is the plan alias. */
export const monthlyPrice = (s: string, p: string): string => `(CASE WHEN ${p}.billing_period = 'year' THEN round(${s}.price_minor / 12.0) ELSE ${s}.price_minor END)::bigint`;

/**
 * The agency columns the console reads: the account's identity. Deliberately not `settings` (the agency's own
 * business rules) nor anything that belongs to its customers.
 */
export const AGENCY_COLUMNS = [
  'id',
  'slug',
  'legal_name',
  'trade_name',
  'status',
  'licence_type',
  'licence_no',
  'ice',
  'rc',
  'if_no',
  'patente',
  'cnss',
  'city',
  'address',
  'phone',
  'email',
  'website',
  'default_currency',
  'default_locale',
  'timezone',
  'suspended_reason',
  'created_at',
  'updated_at',
] as const;

export const agencyColumns = (alias: string): string => AGENCY_COLUMNS.map((c) => `${alias}.${c}`).join(', ');

/**
 * The period that best describes an agency right now: the one covering today, else the latest one that has
 * started, else the next one to come. Joined as `cur`, with its plan as `cp`.
 */
export const CURRENT_SUBSCRIPTION_JOIN = `
  LEFT JOIN LATERAL (
    SELECT s.id, s.plan_id, s.status, s.starts_on, s.ends_on, s.price_minor, s.currency, ${effectiveStatus('s')} AS effective_status
    FROM agency_subscription s
    WHERE s.agency_id = a.id
    ORDER BY ${coversToday('s')} DESC,
             (s.starts_on <= ${TODAY}) DESC,
             CASE WHEN s.starts_on <= ${TODAY} THEN s.starts_on END DESC NULLS LAST,
             s.starts_on ASC,
             s.created_at DESC
    LIMIT 1
  ) cur ON true
  LEFT JOIN plan cp ON cp.id = cur.plan_id`;

/** The flat columns that go with CURRENT_SUBSCRIPTION_JOIN, plus the account's counts and last sign-in. */
export const AGENCY_SUMMARY_COLUMNS = `
  cur.id AS subscription_id, cur.plan_id, cp.code AS plan_code, cp.name AS plan_name,
  cur.effective_status AS subscription_status, cur.starts_on AS subscription_starts_on, cur.ends_on AS subscription_ends_on,
  (SELECT count(*)::int FROM app_user u WHERE u.agency_id = a.id AND u.is_active) AS users_count,
  (SELECT count(*)::int FROM booking b WHERE b.agency_id = a.id) AS bookings_count,
  (SELECT max(u.last_login_at) FROM app_user u WHERE u.agency_id = a.id) AS last_login_at`;

/** One agency as the list and every agency action answer it. 404 when it does not exist. */
export async function agencySummary(db: Db, id: string): Promise<Row> {
  return db.one(`SELECT ${agencyColumns('a')}, ${AGENCY_SUMMARY_COLUMNS} FROM agency a ${CURRENT_SUBSCRIPTION_JOIN} WHERE a.id = $1`, [id], 'Agency');
}

/** Subscription rows as the console answers them: the stored row, what to show as status, and whose it is. */
export const SUBSCRIPTION_SELECT = `
  SELECT s.*, ${effectiveStatus('s')} AS effective_status,
         p.code AS plan_code, p.name AS plan_name, p.billing_period, ${monthlyPrice('s', 'p')} AS monthly_price_minor,
         a.slug AS agency_slug, a.trade_name AS agency_trade_name, a.status AS agency_status
  FROM agency_subscription s
  JOIN plan p ON p.id = s.plan_id
  JOIN agency a ON a.id = s.agency_id`;

/** Platform journal lines with the administrator's name beside them. */
export const AUDIT_SELECT = `
  SELECT l.id, l.at, l.admin_id, ad.email AS admin_email, ad.full_name AS admin_full_name,
         l.action, l.target_type, l.target_id, l.detail, l.ip
  FROM platform_audit_log l
  LEFT JOIN platform_admin ad ON ad.id = l.admin_id`;

/** SQL: journal lines about one agency (the agency itself, or anything that carries its id in detail). `$n` is the agency id. */
export const auditAboutAgency = (n: number): string => `((l.target_type = 'agency' AND l.target_id = $${n}::uuid) OR l.detail->>'agency_id' = $${n}::text)`;

/** The agency's own journal also tells it when BrandHub acted on its account (who at BrandHub stays in the platform journal). */
export async function agencyJournal(db: Db, agencyId: string, action: string, summary: string): Promise<void> {
  await db.exec(`INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail) VALUES ($1, NULL, $2, 'agency', $1, $3, $4)`, [
    agencyId,
    action,
    summary,
    JSON.stringify({ by: 'BrandHub' }),
  ]);
}

/** Escapes a value for use inside LIKE … ESCAPE '\'. */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Today's date on the platform, as 'YYYY-MM-DD'. */
export async function platformToday(db: Db): Promise<string> {
  return (await db.scalar<string>(`SELECT ${TODAY}`)) as string;
}

/**
 * SQL for the two things that hold an administrator (alias `a`) back. Both are computed, so nothing has to clear them:
 * core's change-password writes a new password_hash, core's authenticator enrolment sets totp_enabled.
 * Every administrator works with an authenticator: one without it (first setup, command line, reset) is held back
 * until they link one, so a stolen password alone never opens the back office.
 */
export const ADMIN_STATE_COLUMNS = `
  (a.temporary_password_hash IS NOT NULL AND a.temporary_password_hash = a.password_hash) AS must_change_password,
  (NOT a.totp_enabled) AS must_enrol_totp`;

/** Refuses the request while the administrator still works on a password someone else knows, or has to link an authenticator again. */
async function assertAccountReady(ctx: ConsoleCtx): Promise<void> {
  const row = await ctx.db.one(`SELECT ${ADMIN_STATE_COLUMNS} FROM platform_admin a WHERE a.id = $1`, [ctx.admin.id], 'Administrator');
  if (row.must_change_password) throw new AppError(403, 'password_change_required', 'Replace your temporary password before working in the back office');
  if (row.must_enrol_totp) throw new AppError(403, 'totp_enrolment_required', 'Link your authenticator app again before working in the back office');
}

/**
 * Declares an endpoint of this module: consoleRoute (signed-in administrator, authenticator step passed) plus the
 * account check above. The sign-in routes in core stay reachable so the administrator can put things right.
 */
export function adminRoute<B extends AnySchema | undefined = undefined, Q extends AnySchema | undefined = undefined, P extends AnySchema | undefined = undefined>(
  app: FastifyInstance,
  def: ConsoleRouteDef<B, Q, P>,
): void {
  consoleRoute(app, {
    ...def,
    handler: async (ctx, input, raw) => {
      await assertAccountReady(ctx);
      return def.handler(ctx, input, raw);
    },
  });
}

// ── Request pieces shared by several files ──
export const zSlug = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, 'Use 3 to 50 lowercase letters, digits or hyphens, not starting or ending with a hyphen');
export const zEmail = z.string().trim().toLowerCase().email().max(200);
/** Optional e-mail of a form: '' and null both mean "none". */
export const zOptEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .nullish()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => v == null || z.email().safeParse(v).success, 'Invalid e-mail address');
export const zPersonName = z.string().trim().min(2).max(120);
export const zReason = z.string().trim().min(3).max(500);
