// Agency-side sign-in and sessions. The browser holds an opaque random token in an HttpOnly cookie;
// the database holds only its SHA-256.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type AgencySettings, type Locale, type Permission, isPermission, resolveSettings } from '@voyage/shared';
import { loadConfig } from './config';
import { withOwner } from './db';
import { AppError, tooMany, unauthorized } from './errors';
import { newToken, sha256, verifyPassword } from './security';

export const SESSION_COOKIE = 'vsid';

export interface SessionInfo {
  sessionId: string;
  userId: string;
  agencyId: string;
  user: { id: string; email: string; full_name: string; phone: string | null; locale: Locale; branch_id: string | null; must_change_password: boolean };
  agency: {
    id: string;
    slug: string;
    trade_name: string;
    legal_name: string;
    status: string;
    default_currency: string;
    default_locale: Locale;
    /** IANA name, e.g. Africa/Casablanca: the agency's day starts and ends by this clock, not the server's. */
    timezone: string;
    settings: AgencySettings;
  };
  permissions: Set<Permission>;
  /** null = every branch; otherwise the branches the user's roles are limited to. */
  branchIds: string[] | null;
}

export function cookieOptions() {
  const config = loadConfig();
  return { httpOnly: true, sameSite: 'lax' as const, secure: config.cookieSecure, path: '/', maxAge: config.sessionTtlHours * 3600 };
}

const SESSION_SQL = `
  SELECT s.id AS session_id, s.last_seen_at,
         u.id AS user_id, u.email, u.full_name, u.phone, u.locale, u.branch_id, u.must_change_password,
         a.id AS agency_id, a.slug, a.trade_name, a.legal_name, a.status AS agency_status, a.default_currency, a.default_locale, a.timezone, a.settings,
         coalesce((SELECT array_agg(DISTINCT p) FROM user_role ur JOIN role r ON r.id = ur.role_id CROSS JOIN LATERAL unnest(r.permissions) AS p WHERE ur.user_id = u.id), '{}') AS permissions,
         coalesce((SELECT bool_or(ur.branch_id IS NULL) FROM user_role ur WHERE ur.user_id = u.id), false) AS all_branches,
         coalesce((SELECT array_agg(DISTINCT ur.branch_id::text) FROM user_role ur WHERE ur.user_id = u.id AND ur.branch_id IS NOT NULL), '{}') AS branch_ids
  FROM user_session s
  JOIN app_user u ON u.id = s.user_id
  JOIN agency a ON a.id = u.agency_id
  WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.is_active`;

/** Who is calling. Throws 401 when there is no valid session, 403 when the agency is suspended. */
export async function authenticate(req: FastifyRequest): Promise<SessionInfo> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) throw unauthorized();
  const row = await withOwner(async (db) => {
    const found = await db.maybeOne(SESSION_SQL, [sha256(token)]);
    if (found && Date.now() - new Date(found.last_seen_at).getTime() > 5 * 60_000) {
      await db.exec('UPDATE user_session SET last_seen_at = now() WHERE id = $1', [found.session_id]);
    }
    return found;
  });
  if (!row) throw unauthorized();
  if (row.agency_status === 'suspended') throw new AppError(403, 'agency_suspended', 'This agency account is suspended. Contact BrandHub.');
  if (row.agency_status === 'closed') throw new AppError(403, 'agency_closed', 'This agency account is closed.');
  const permissions = new Set<Permission>((row.permissions as string[]).filter(isPermission));
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    agencyId: row.agency_id,
    user: { id: row.user_id, email: row.email, full_name: row.full_name, phone: row.phone ?? null, locale: row.locale, branch_id: row.branch_id, must_change_password: row.must_change_password },
    agency: {
      id: row.agency_id,
      slug: row.slug,
      trade_name: row.trade_name,
      legal_name: row.legal_name,
      status: row.agency_status,
      default_currency: (row.default_currency as string).trim(),
      default_locale: row.default_locale,
      timezone: row.timezone,
      settings: resolveSettings(row.settings),
    },
    permissions,
    branchIds: row.all_branches ? null : (row.branch_ids as string[]),
  };
}

/** Slow down guessing: too many recent failures for this email or from this address stops further tries for a while. */
export async function assertNotThrottled(scope: 'agency' | 'console', email: string, ip: string): Promise<void> {
  const row = await withOwner((db) =>
    db.one(
      `SELECT
         (SELECT count(*) FROM login_attempt WHERE scope = $1 AND email = $2 AND NOT success AND at > now() - interval '15 minutes')::int AS by_email,
         (SELECT count(*) FROM login_attempt WHERE scope = $1 AND ip = $3 AND NOT success AND at > now() - interval '15 minutes')::int AS by_ip`,
      [scope, email, ip],
    ),
  );
  if (row.by_email >= 8 || row.by_ip >= 40) throw tooMany();
}

export async function recordAttempt(scope: 'agency' | 'console', email: string, ip: string, success: boolean): Promise<void> {
  await withOwner((db) => db.exec('INSERT INTO login_attempt (scope, email, ip, success) VALUES ($1, $2, $3, $4)', [scope, email, ip, success]));
}

/** Checks the password and opens a session. Returns the raw token to put in the cookie. */
export async function login(email: string, password: string, ip: string, userAgent: string | undefined): Promise<string> {
  const normalized = email.trim().toLowerCase();
  await assertNotThrottled('agency', normalized, ip);
  const user = await withOwner((db) =>
    db.maybeOne(
      `SELECT u.id, u.agency_id, u.password_hash, u.is_active, a.status AS agency_status
       FROM app_user u JOIN agency a ON a.id = u.agency_id WHERE u.email = $1`,
      [normalized],
    ),
  );
  // Same work whether or not the email exists, so timing does not reveal it.
  const ok = user ? await verifyPassword(password, user.password_hash) : await verifyPassword(password, DUMMY_HASH).then(() => false);
  if (!user || !ok || !user.is_active) {
    await recordAttempt('agency', normalized, ip, false);
    throw new AppError(401, 'bad_credentials', 'Email or password is not right');
  }
  if (user.agency_status === 'suspended') throw new AppError(403, 'agency_suspended', 'This agency account is suspended. Contact BrandHub.');
  if (user.agency_status === 'closed') throw new AppError(403, 'agency_closed', 'This agency account is closed.');
  const token = newToken();
  const config = loadConfig();
  await withOwner(async (db) => {
    await db.exec(
      `INSERT INTO user_session (agency_id, user_id, token_hash, ip, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6))`,
      [user.agency_id, user.id, sha256(token), ip, (userAgent ?? '').slice(0, 300), config.sessionTtlHours],
    );
    await db.exec('UPDATE app_user SET last_login_at = now(), failed_logins = 0 WHERE id = $1', [user.id]);
    await db.exec(`INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, ip) VALUES ($1, $2, 'auth.login', 'app_user', $2, 'Signed in', $3)`, [user.agency_id, user.id, ip]);
  });
  await recordAttempt('agency', normalized, ip, true);
  return token;
}

// A valid-looking hash of a random password, used only to spend the same time on unknown emails.
const DUMMY_HASH = 'scrypt$1024$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export async function logout(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) await withOwner((db) => db.exec('UPDATE user_session SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha256(token)]));
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Ends every session of a user, e.g. after a password change or when the account is disabled. */
export async function revokeUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
  await withOwner((db) =>
    db.exec('UPDATE user_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id <> $2::uuid)', [userId, exceptSessionId ?? null]),
  );
}
