// Agency-side sign-in and sessions. The browser holds an opaque random token in an HttpOnly cookie;
// the database holds only its SHA-256.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type AgencySettings, type Locale, type Permission, isPermission, resolveSettings } from '@voyage/shared';
import { loadConfig } from './config';
import { withOwner } from './db';
import { AppError, tooMany, unauthorized } from './errors';
import { launchMissing, launchNeeded, newLaunch } from './launch';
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
  /** The session is locked: only the lock's own endpoints answer it (see authenticate). */
  locked: boolean;
  /** The caller does not hold the key of the launch this session was opened in (core/launch.ts). */
  relaunched: boolean;
}

export type LockReason = 'manual' | 'idle';

/** Wrong passwords accepted at the lock before the session is ended and the person has to sign in again. */
export const UNLOCK_TRIES = 5;

/** Added to the idle time before the server locks by itself: the browser reports activity once a minute, not at once. */
const IDLE_GRACE_SECONDS = 120;

/** A session seen less than this long ago is not written again. */
const SEEN_EVERY_SECONDS = 30;

export const sessionLocked = () => new AppError(423, 'session_locked', 'This session is locked. Type your password to go on.');

/** No age: the browser drops the cookie when it closes. The session itself ends on the server after SESSION_TTL_HOURS. */
export function cookieOptions() {
  return { httpOnly: true, sameSite: 'lax' as const, secure: loadConfig().cookieSecure, path: '/' };
}

const SESSION_SQL = `
  SELECT s.id AS session_id, s.locked_at, s.launch_hash, extract(epoch FROM now() - s.last_seen_at)::float8 AS quiet_seconds,
         u.id AS user_id, u.email, u.full_name, u.phone, u.locale, u.branch_id, u.must_change_password,
         a.id AS agency_id, a.slug, a.trade_name, a.legal_name, a.status AS agency_status, a.default_currency, a.default_locale, a.timezone, a.settings,
         coalesce((SELECT array_agg(DISTINCT p) FROM user_role ur JOIN role r ON r.id = ur.role_id CROSS JOIN LATERAL unnest(r.permissions) AS p WHERE ur.user_id = u.id), '{}') AS permissions,
         coalesce((SELECT bool_or(ur.branch_id IS NULL) FROM user_role ur WHERE ur.user_id = u.id), false) AS all_branches,
         coalesce((SELECT array_agg(DISTINCT ur.branch_id::text) FROM user_role ur WHERE ur.user_id = u.id AND ur.branch_id IS NOT NULL), '{}') AS branch_ids
  FROM user_session s
  JOIN app_user u ON u.id = s.user_id
  JOIN agency a ON a.id = u.agency_id
  WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.is_active`;

/**
 * Who is calling. Throws 401 when there is no valid session, 423 when the session is locked (unless the caller is
 * one of the lock's own endpoints and says allowLocked), 403 when the agency is suspended.
 *
 * A session nobody used for the agency's idle time locks here by itself: this is what closes a tab that was shut,
 * or a laptop that slept, where the browser's own idle watch could not run.
 *
 * A session tied to a launch answers only the launch that has its key: the cookie alone meets the password (423).
 */
export async function authenticate(req: FastifyRequest, options: { allowLocked?: boolean } = {}): Promise<SessionInfo> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) throw unauthorized();
  const row = await withOwner(async (db) => {
    const found = await db.maybeOne(SESSION_SQL, [sha256(token)]);
    if (!found) return found;
    found.relaunched = launchMissing(req, found.launch_hash);
    // Someone without the key is not someone at work: the idle time goes on running.
    if (found.locked_at || found.relaunched) return found;
    const idleMinutes = resolveSettings(found.settings).idle_lock_minutes;
    if (idleMinutes > 0 && found.quiet_seconds > idleMinutes * 60 + IDLE_GRACE_SECONDS) {
      await db.exec(`UPDATE user_session SET locked_at = now(), lock_reason = 'idle', unlock_failures = 0 WHERE id = $1`, [found.session_id]);
      await db.exec(
        `INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail, ip) VALUES ($1, $2, 'auth.locked', 'app_user', $2, 'Session locked after no activity', $3, $4)`,
        [found.agency_id, found.user_id, JSON.stringify({ reason: 'idle' }), clientAddress(req)],
      );
      found.locked_at = new Date();
    } else if (found.quiet_seconds > SEEN_EVERY_SECONDS) {
      await db.exec('UPDATE user_session SET last_seen_at = now() WHERE id = $1', [found.session_id]);
    }
    return found;
  });
  if (!row) throw unauthorized();
  if (row.locked_at && !options.allowLocked) throw sessionLocked();
  if (row.relaunched && !options.allowLocked) throw launchNeeded();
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
    locked: row.locked_at !== null,
    relaunched: row.relaunched,
  };
}

function clientAddress(req: FastifyRequest): string {
  return req.ip ?? '';
}

/** Locks the caller's session. Already locked: nothing changes. */
export async function lockSession(session: SessionInfo, reason: LockReason, ip: string): Promise<void> {
  if (session.locked) return;
  await withOwner(async (db) => {
    const locked = await db.exec(`UPDATE user_session SET locked_at = now(), lock_reason = $2, unlock_failures = 0 WHERE id = $1 AND locked_at IS NULL`, [session.sessionId, reason]);
    if (locked === 0) return;
    await db.exec(
      `INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail, ip) VALUES ($1, $2, 'auth.locked', 'app_user', $2, $3, $4, $5)`,
      [session.agencyId, session.userId, reason === 'idle' ? 'Session locked after no activity' : 'Session locked', JSON.stringify({ reason }), ip],
    );
  });
}

/**
 * Opens a locked session again when the password is right. A wrong password is written in the journal and counted,
 * with the sign-in's own count: at UNLOCK_TRIES the session is ended (401 session_ended) and the next try is a full
 * sign-in. The password is asked even when the server does not hold the session as locked: a browser that could not
 * reach the server when it locked shows the lock all the same, and it must not open on any word.
 * Returns the key of this launch when the caller asked for one; the key of the launch before stops working.
 */
export async function unlockSession(req: FastifyRequest, reply: FastifyReply, password: string): Promise<string | null> {
  const session = await authenticate(req, { allowLocked: true });
  const ip = clientAddress(req);
  const user = await withOwner((db) => db.one('SELECT password_hash FROM app_user WHERE id = $1', [session.userId]));
  if (await verifyPassword(password, user.password_hash)) {
    const launch = newLaunch(req);
    await withOwner(async (db) => {
      await db.exec('UPDATE user_session SET locked_at = NULL, lock_reason = NULL, unlock_failures = 0, last_seen_at = now(), launch_hash = coalesce($2, launch_hash) WHERE id = $1', [
        session.sessionId,
        launch?.hash ?? null,
      ]);
      const who = [session.agencyId, session.userId, ip];
      if (session.locked) {
        await db.exec(`INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, ip) VALUES ($1, $2, 'auth.unlocked', 'app_user', $2, 'Session unlocked', $3)`, who);
      } else if (session.relaunched) {
        await db.exec(
          `INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, ip) VALUES ($1, $2, 'auth.reopened', 'app_user', $2, 'Application opened again with the password', $3)`,
          who,
        );
      }
    });
    return launch?.key ?? null;
  }
  await recordAttempt('agency', session.user.email, ip, false);
  const failures = await withOwner(async (db) => {
    const count = (await db.scalar<number>('UPDATE user_session SET unlock_failures = unlock_failures + 1 WHERE id = $1 RETURNING unlock_failures', [session.sessionId])) ?? UNLOCK_TRIES;
    const ended = count >= UNLOCK_TRIES;
    const line = [session.agencyId, session.userId, JSON.stringify({ failures: count }), ip];
    if (ended) {
      await db.exec('UPDATE user_session SET revoked_at = now() WHERE id = $1', [session.sessionId]);
      await db.exec(
        `INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail, ip) VALUES ($1, $2, 'auth.lock_ended', 'app_user', $2, 'Session ended after wrong passwords at the lock', $3, $4)`,
        line,
      );
    } else {
      await db.exec(
        `INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail, ip) VALUES ($1, $2, 'auth.unlock_failed', 'app_user', $2, 'Wrong password at the lock', $3, $4)`,
        line,
      );
    }
    return count;
  });
  if (failures >= UNLOCK_TRIES) {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    throw new AppError(401, 'session_ended', 'Too many wrong passwords. Sign in again.');
  }
  throw new AppError(400, 'bad_credentials', 'The password is not right', { tries_left: UNLOCK_TRIES - failures });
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

/** Checks the password and opens a session, tied to a launch when one is given. Returns the raw token to put in the cookie. */
export async function login(email: string, password: string, ip: string, userAgent: string | undefined, launchHash: string | null = null): Promise<string> {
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
      `INSERT INTO user_session (agency_id, user_id, token_hash, ip, user_agent, expires_at, launch_hash)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6), $7)`,
      [user.agency_id, user.id, sha256(token), ip, (userAgent ?? '').slice(0, 300), config.sessionTtlHours, launchHash],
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
