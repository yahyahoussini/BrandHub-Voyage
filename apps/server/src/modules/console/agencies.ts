// Agencies as accounts: create, identify, suspend, reactivate, close, and help an owner back in.
// The console reads counts and dates about an agency's work, never its customers, bookings or money rows.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AGENCY_STATUSES } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { badRequest, conflict, notFound, ruleViolation } from '../../core/errors';
import { zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { loadConfig } from '../../core/config';
import { hashPassword, temporaryPassword } from '../../core/security';
import { createdThisMonth } from '../../domain/plan-limits';
import { provisionAgency } from '../../domain/provision';
import {
  type Acting,
  AGENCY_COLUMNS,
  AGENCY_SUMMARY_COLUMNS,
  AUDIT_SELECT,
  CURRENT_SUBSCRIPTION_JOIN,
  MONTH_START,
  PLATFORM_TZ,
  SUBSCRIPTION_SELECT,
  TODAY,
  adminRoute,
  agencyColumns,
  agencyJournal,
  agencySummary,
  auditAboutAgency,
  isOpen,
  likeEscape,
  zEmail,
  zOptEmail,
  zPersonName,
  zReason,
  zSlug,
} from './shared';

const DEFAULT_TRIAL_DAYS = 14;

const zName = z.string().trim().min(1).max(200);
const zLicence = z.enum(['ODV', 'DV']);

export const agencyCreateBody = z.strictObject({
  slug: zSlug,
  legal_name: zName,
  trade_name: zName,
  city: zOptText,
  phone: zOptText,
  email: zOptEmail,
  licence_type: zLicence.nullish(),
  licence_no: zOptText,
  owner_email: zEmail,
  owner_full_name: zPersonName,
  plan_id: zId.nullish(),
  trial_days: z.number().int().min(0).max(365).optional(),
});

const identityBody = z.strictObject({
  slug: zSlug.optional(),
  legal_name: zName.optional(),
  trade_name: zName.optional(),
  licence_type: zLicence.nullish(),
  licence_no: zOptText,
  ice: zOptText,
  rc: zOptText,
  if_no: zOptText,
  patente: zOptText,
  cnss: zOptText,
  city: zOptText,
  address: zOptText,
  phone: zOptText,
  email: zOptEmail,
  website: zOptText,
});

/**
 * The account row, locked so two administrators cannot change its state at the same moment. NO KEY UPDATE: the
 * agency's own people keep writing their rows (which only reference the agency) while the console holds it.
 */
async function lockAgency(db: Db, id: string): Promise<Row> {
  return db.one(`SELECT ${AGENCY_COLUMNS.join(', ')} FROM agency WHERE id = $1 FOR NO KEY UPDATE`, [id], 'Agency');
}

async function revokeAgencySessions(db: Db, agencyId: string): Promise<number> {
  return db.exec('UPDATE user_session SET revoked_at = now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM app_user WHERE agency_id = $1)', [agencyId]);
}

function assertNotClosed(agency: Row): void {
  if (agency.status === 'closed') throw ruleViolation('agency_closed', 'This agency account is closed: it can no longer be changed');
}

async function activeOwners(db: Db, agencyId: string): Promise<Row[]> {
  return db.query(
    `SELECT u.id, u.email, u.full_name
     FROM app_user u
     WHERE u.agency_id = $1 AND u.is_active
       AND EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.agency_id = $1 AND r.code = 'owner')
     ORDER BY u.created_at, u.id`,
    [agencyId],
  );
}

export async function createAgency(ctx: Acting, body: z.infer<typeof agencyCreateBody>): Promise<Row> {
  if (await ctx.db.maybeOne('SELECT 1 FROM agency WHERE slug = $1', [body.slug])) throw conflict('This agency address is already taken', { field: 'slug' });
  if (await ctx.db.maybeOne('SELECT 1 FROM app_user WHERE email = $1', [body.owner_email])) throw conflict('This email already signs in to an agency', { field: 'owner_email' });

  let plan: Row | null = null;
  if (body.plan_id) {
    plan = await ctx.db.maybeOne('SELECT id, code, price_minor, currency, is_active FROM plan WHERE id = $1', [body.plan_id]);
    if (!plan) throw notFound('Plan');
    if (!plan.is_active) throw ruleViolation('plan_inactive', 'This plan is no longer offered');
  } else if (body.trial_days !== undefined) {
    // Without a plan there is no period to carry the trial's end date.
    throw badRequest('trial_days needs plan_id');
  }
  const trialDays = plan ? (body.trial_days ?? DEFAULT_TRIAL_DAYS) : null;
  const startsActive = trialDays === 0;

  const password = temporaryPassword();
  const created = await provisionAgency(ctx.db, {
    slug: body.slug,
    legal_name: body.legal_name,
    trade_name: body.trade_name,
    city: body.city ?? null,
    phone: body.phone ?? null,
    email: body.email ?? null,
    licence_type: body.licence_type ?? null,
    licence_no: body.licence_no ?? null,
    status: startsActive ? 'active' : 'trial',
    owner: { email: body.owner_email, full_name: body.owner_full_name, password, must_change_password: true },
  });

  let subscriptionId: string | null = null;
  if (plan && trialDays !== null) {
    subscriptionId = await ctx.db.scalar<string>(
      `INSERT INTO agency_subscription (agency_id, plan_id, status, starts_on, ends_on, price_minor, currency)
       VALUES ($1, $2, $3, ${TODAY}, CASE WHEN $4::int > 0 THEN ${TODAY} + $4::int END, $5, $6) RETURNING id`,
      [created.agency_id, plan.id, startsActive ? 'active' : 'trial', trialDays, plan.price_minor, plan.currency],
    );
  }

  // The one-time password goes to the administrator's screen only: not to the journal, not to any log.
  await ctx.audit('agency.created', 'agency', created.agency_id, {
    slug: body.slug,
    trade_name: body.trade_name,
    owner_user_id: created.owner_user_id,
    owner_email: body.owner_email,
    plan_code: plan?.code ?? null,
    trial_days: trialDays,
    subscription_id: subscriptionId,
  });
  await agencyJournal(ctx.db, created.agency_id, 'platform.account_created', 'Account created by BrandHub');

  return {
    ...(await agencySummary(ctx.db, created.agency_id)),
    owner: { id: created.owner_user_id, email: body.owner_email, full_name: body.owner_full_name, must_change_password: true },
    temporary_password: password,
    sign_in_url: agencySignInUrl(),
  };
}

/** Where the agency's people sign in, to hand over with a one-time password; null when AGENCY_HOST is not set. */
function agencySignInUrl(): string | null {
  const { agencyHost } = loadConfig();
  return agencyHost ? `https://${agencyHost}/` : null;
}

async function agencyDetail(db: Db, id: string): Promise<Row> {
  const agency = await agencySummary(db, id);
  const branchesCount = await db.scalar<number>('SELECT count(*)::int FROM branch WHERE agency_id = $1 AND is_active', [id]);
  const users = await db.query(
    `SELECT u.id, u.email, u.full_name, u.is_active, u.must_change_password, u.last_login_at, u.created_at,
            coalesce((SELECT array_agg(DISTINCT r.code ORDER BY r.code) FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = u.id), '{}') AS roles,
            EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'owner') AS is_owner
     FROM app_user u
     WHERE u.agency_id = $1
     ORDER BY is_owner DESC, u.is_active DESC, u.full_name, u.id`,
    [id],
  );
  // Twelve months of activity, counts only.
  const usageByMonth = await db.query(
    `SELECT to_char(m.month_start, 'YYYY-MM') AS month,
            (SELECT count(*)::int FROM booking b WHERE b.agency_id = $1 AND b.created_at >= m.from_at AND b.created_at < m.to_at) AS bookings_created,
            (SELECT count(*)::int FROM person pe WHERE pe.agency_id = $1 AND pe.created_at >= m.from_at AND pe.created_at < m.to_at) AS customers_created,
            (SELECT count(*)::int FROM audit_log l WHERE l.agency_id = $1 AND l.action = 'auth.login' AND l.at >= m.from_at AND l.at < m.to_at) AS sign_ins
     FROM (
       SELECT g AS month_start, g AT TIME ZONE '${PLATFORM_TZ}' AS from_at, (g + interval '1 month') AT TIME ZONE '${PLATFORM_TZ}' AS to_at
       FROM generate_series(${MONTH_START} - interval '11 months', ${MONTH_START}, interval '1 month') AS g
     ) m
     ORDER BY m.month_start`,
    [id],
  );
  const subscriptions = await db.query(`${SUBSCRIPTION_SELECT} WHERE s.agency_id = $1 ORDER BY s.starts_on DESC, s.created_at DESC`, [id]);
  const audit = await db.query(`${AUDIT_SELECT} WHERE ${auditAboutAgency(1)} ORDER BY l.at DESC, l.id DESC LIMIT 20`, [id]);
  return { ...agency, branches_count: branchesCount ?? 0, users, usage_by_month: usageByMonth, subscriptions, audit };
}

function usageLine(used: number, limit: number | null): { used: number; limit: number | null; over: boolean } {
  return { used, limit, over: limit !== null && used > limit };
}

export async function activateAgency(ctx: Acting, id: string): Promise<Row> {
  const agency = await lockAgency(ctx.db, id);
  if (agency.status !== 'trial') throw ruleViolation('bad_status', 'Only an agency on trial can be made active', { status: agency.status });
  await ctx.db.exec(`UPDATE agency SET status = 'active' WHERE id = $1`, [id]);
  await ctx.audit('agency.activated', 'agency', id, { previous_status: 'trial' });
  await agencyJournal(ctx.db, id, 'platform.account_activated', 'Trial ended: account made active by BrandHub');
  return agencySummary(ctx.db, id);
}

export async function suspendAgency(ctx: Acting, id: string, reason: string): Promise<Row> {
  const agency = await lockAgency(ctx.db, id);
  if (agency.status !== 'trial' && agency.status !== 'active') throw ruleViolation('bad_status', 'Only a trial or active agency can be suspended', { status: agency.status });
  await ctx.db.exec(`UPDATE agency SET status = 'suspended', suspended_reason = $2 WHERE id = $1`, [id, reason]);
  const sessionsRevoked = await revokeAgencySessions(ctx.db, id);
  await ctx.audit('agency.suspended', 'agency', id, { reason: reason, previous_status: agency.status, sessions_revoked: sessionsRevoked });
  await agencyJournal(ctx.db, id, 'platform.account_suspended', 'Account suspended by BrandHub');
  return agencySummary(ctx.db, id);
}

export async function reactivateAgency(ctx: Acting, id: string, wanted?: 'trial' | 'active'): Promise<Row> {
  const agency = await lockAgency(ctx.db, id);
  if (agency.status !== 'suspended') throw ruleViolation('bad_status', 'Only a suspended agency can be reactivated', { status: agency.status });
  // Back on trial only when its current period is a running trial; the administrator may say otherwise.
  const current = await agencySummary(ctx.db, id);
  const status = wanted ?? (current.subscription_status === 'trial' ? 'trial' : 'active');
  await ctx.db.exec('UPDATE agency SET status = $2, suspended_reason = NULL WHERE id = $1', [id, status]);
  await ctx.audit('agency.reactivated', 'agency', id, { status, suspended_reason: agency.suspended_reason });
  await agencyJournal(ctx.db, id, 'platform.account_reactivated', 'Account reactivated by BrandHub');
  return agencySummary(ctx.db, id);
}

export function registerAgencyRoutes(app: FastifyInstance): void {
  adminRoute(app, {
    method: 'GET',
    url: '/agencies',
    query: zListQuery.extend({ status: z.enum(AGENCY_STATUSES).optional(), plan_id: zId.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        const n = `$${params.length}`;
        where += ` AND (a.slug LIKE ${n} OR lower(a.trade_name) LIKE ${n} OR lower(a.legal_name) LIKE ${n} OR lower(coalesce(a.city, '')) LIKE ${n} OR lower(coalesce(a.email, '')) LIKE ${n} OR lower(coalesce(a.licence_no, '')) LIKE ${n})`;
      }
      if (query.status) {
        params.push(query.status);
        where += ` AND a.status = $${params.length}`;
      }
      if (query.plan_id) {
        params.push(query.plan_id);
        where += ` AND cur.plan_id = $${params.length}`;
      }
      const from = `FROM agency a ${CURRENT_SUBSCRIPTION_JOIN} ${where}`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int ${from}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT ${agencyColumns('a')}, ${AGENCY_SUMMARY_COLUMNS} ${from} ORDER BY a.created_at DESC, a.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total: total ?? 0 };
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies',
    body: agencyCreateBody,
    handler: async (ctx, { body }) => createAgency(ctx, body),
  });

  adminRoute(app, {
    method: 'GET',
    url: '/agencies/:id',
    params: zIdParams,
    handler: async (ctx, { params }) => agencyDetail(ctx.db, params.id),
  });

  adminRoute(app, {
    method: 'PATCH',
    url: '/agencies/:id',
    params: zIdParams,
    body: identityBody,
    handler: async (ctx, { params, body }) => {
      const before = await lockAgency(ctx.db, params.id);
      assertNotClosed(before);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const patch: Row = {};
      for (const [key, value] of Object.entries(body)) {
        if (value === undefined || before[key] === value) continue;
        patch[key] = value;
        changes[key] = { from: before[key], to: value };
      }
      if (Object.keys(patch).length === 0) return agencySummary(ctx.db, params.id);
      if (patch.slug && (await ctx.db.maybeOne('SELECT 1 FROM agency WHERE slug = $1 AND id <> $2', [patch.slug, params.id]))) {
        throw conflict('This agency address is already taken', { field: 'slug' });
      }
      await ctx.db.update('agency', params.id, patch, 'Agency');
      await ctx.audit('agency.updated', 'agency', params.id, { changes });
      await agencyJournal(ctx.db, params.id, 'platform.account_updated', `Account details updated by BrandHub: ${Object.keys(changes).join(', ')}`);
      return agencySummary(ctx.db, params.id);
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies/:id/activate',
    params: zIdParams,
    handler: async (ctx, { params }) => activateAgency(ctx, params.id),
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies/:id/suspend',
    params: zIdParams,
    body: z.strictObject({ reason: zReason }),
    handler: async (ctx, { params, body }) => suspendAgency(ctx, params.id, body.reason),
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies/:id/reactivate',
    params: zIdParams,
    body: z.strictObject({ status: z.enum(['trial', 'active']).optional() }),
    handler: async (ctx, { params, body }) => reactivateAgency(ctx, params.id, body.status),
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies/:id/close',
    params: zIdParams,
    body: z.strictObject({ reason: zReason }),
    handler: async (ctx, { params, body }) => {
      const agency = await lockAgency(ctx.db, params.id);
      if (agency.status === 'closed') throw ruleViolation('bad_status', 'This agency is already closed', { status: agency.status });
      await ctx.db.exec(`UPDATE agency SET status = 'closed', suspended_reason = $2 WHERE id = $1`, [params.id, body.reason]);
      const sessionsRevoked = await revokeAgencySessions(ctx.db, params.id);
      // A closed account has no running subscription: periods still running or to come are cancelled, past ones stay as history.
      const cancelled = await ctx.db.query(
        `UPDATE agency_subscription s
         SET status = 'cancelled',
             ends_on = CASE WHEN s.starts_on <= ${TODAY} THEN ${TODAY} ELSE s.ends_on END
         WHERE s.agency_id = $1 AND ${isOpen('s')} AND (s.ends_on IS NULL OR s.ends_on >= ${TODAY})
         RETURNING s.id`,
        [params.id],
      );
      await ctx.audit('agency.closed', 'agency', params.id, {
        reason: body.reason,
        previous_status: agency.status,
        sessions_revoked: sessionsRevoked,
        subscriptions_cancelled: cancelled.map((r) => r.id),
      });
      await agencyJournal(ctx.db, params.id, 'platform.account_closed', 'Account closed by BrandHub');
      return agencySummary(ctx.db, params.id);
    },
  });

  adminRoute(app, {
    method: 'POST',
    url: '/agencies/:id/reset-owner-password',
    params: zIdParams,
    body: z.strictObject({ user_id: zId.optional() }),
    handler: async (ctx, { params, body }) => {
      const agency = await lockAgency(ctx.db, params.id);
      assertNotClosed(agency);
      const owners = await activeOwners(ctx.db, params.id);
      if (owners.length === 0) throw ruleViolation('no_active_owner', 'This agency has no active owner to reset');
      let owner: Row | undefined;
      if (body.user_id) {
        owner = owners.find((o) => o.id === body.user_id);
        if (!owner) throw ruleViolation('not_active_owner', 'This user is not an active owner of this agency');
      } else {
        if (owners.length > 1) throw ruleViolation('owner_choice_required', 'This agency has several owners: choose one', { owners });
        owner = owners[0] as Row;
      }
      const password = temporaryPassword();
      await ctx.db.exec('UPDATE app_user SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL WHERE id = $1', [
        owner.id,
        await hashPassword(password),
      ]);
      const sessionsRevoked = await ctx.db.exec('UPDATE user_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [owner.id]);
      await ctx.audit('agency.owner_password_reset', 'agency', params.id, { user_id: owner.id, email: owner.email, sessions_revoked: sessionsRevoked });
      await agencyJournal(ctx.db, params.id, 'platform.owner_password_reset', `Password of ${owner.full_name} reset by BrandHub`);
      return { user: { id: owner.id, email: owner.email, full_name: owner.full_name, must_change_password: true }, temporary_password: password, sign_in_url: agencySignInUrl() };
    },
  });

  adminRoute(app, {
    method: 'GET',
    url: '/agencies/:id/usage',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const row = await ctx.db.one(
        `SELECT cur.plan_id, cp.code AS plan_code, cp.name AS plan_name, cur.effective_status AS subscription_status,
                cp.max_users, cp.max_branches, cp.max_bookings_per_month,
                to_char(${MONTH_START}, 'YYYY-MM') AS month,
                (SELECT count(*)::int FROM app_user u WHERE u.agency_id = a.id AND u.is_active) AS users,
                (SELECT count(*)::int FROM branch br WHERE br.agency_id = a.id AND br.is_active) AS branches,
                (SELECT count(*)::int FROM booking b WHERE b.agency_id = a.id AND ${createdThisMonth('b')}) AS bookings_this_month
         FROM agency a ${CURRENT_SUBSCRIPTION_JOIN}
         WHERE a.id = $1`,
        [params.id],
        'Agency',
      );
      return {
        agency_id: params.id,
        month: row.month,
        plan_id: row.plan_id,
        plan_code: row.plan_code,
        plan_name: row.plan_name,
        subscription_status: row.subscription_status,
        users: usageLine(row.users, row.max_users ?? null),
        branches: usageLine(row.branches, row.max_branches ?? null),
        bookings_this_month: usageLine(row.bookings_this_month, row.max_bookings_per_month ?? null),
        // Seats are refused on the agency side once the plan is full; files per month are counted and shown, never refused.
        enforced: { users: true, branches: true, bookings_this_month: false },
      };
    },
  });
}
