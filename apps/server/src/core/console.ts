// BrandHub's own back office (the "console"). A separate door from the agencies' application:
// its own host name, an optional IP allow-list, its own administrators, password + authenticator code.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { assertNotThrottled, recordAttempt } from './auth';
import { loadConfig } from './config';
import { type Db, withOwner } from './db';
import { AppError, badRequest, conflict, notFound, unauthorized } from './errors';
import { assertSameSite, clientIp } from './http';
import { launchMissing, launchNeeded, newLaunch } from './launch';
import { hashPassword, newToken, newTotpSecret, passwordProblem, sha256, totpUri, verifyPassword, verifyTotp } from './security';
import { totpSecret } from './vault';

export const CONSOLE_COOKIE = 'vcsid';

export interface ConsoleCtx {
  /** Owner transaction: sees every agency. Filter deliberately. */
  db: Db;
  admin: { id: string; email: string; full_name: string; totp_enabled: boolean };
  ip: string;
  audit(action: string, targetType: string | null, targetId: string | null, detail?: Record<string, unknown>): Promise<void>;
}

type AnySchema = z.ZodTypeAny;
type Infer<S> = S extends AnySchema ? z.infer<S> : undefined;

/** The console answers only on its own host and, when a list is configured, only to listed addresses. Anything else gets a plain 404. */
export function consoleGuard(req: FastifyRequest): void {
  const config = loadConfig();
  if (config.consoleHost && requestHost(req) !== config.consoleHost) throw notFound('Page');
  if (config.consoleAllowedIps.length > 0 && !config.consoleAllowedIps.includes(clientIp(req))) throw notFound('Page');
}

/**
 * The host name the visitor asked for. Behind a proxy Fastify reads X-Forwarded-Host, which a client can pre-fill:
 * the proxy appends its own value last, so only the last entry counts. The port is dropped.
 */
export function requestHost(req: FastifyRequest): string {
  const last = (req.hostname ?? '').split(',').pop() ?? '';
  return last.trim().toLowerCase().replace(/:\d+$/, '');
}

// Hash of a password nobody knows. Checked when the e-mail is unknown, so a wrong e-mail takes as long as a wrong password.
let decoyHash: Promise<string> | null = null;
function decoy(): Promise<string> {
  decoyHash ??= hashPassword(newToken());
  return decoyHash;
}

/** No age: the browser drops the cookie when it closes. The session itself ends on the server after 8 hours. */
function consoleCookieOptions() {
  const config = loadConfig();
  return { httpOnly: true, sameSite: 'strict' as const, secure: config.cookieSecure, path: '/' };
}

interface ConsoleSession {
  sessionId: string;
  totpPassed: boolean;
  /** The session is locked: only the lock's own endpoints answer it. */
  locked: boolean;
  /** The caller does not hold the key of the launch this session was opened in (core/launch.ts). */
  relaunched: boolean;
  admin: ConsoleCtx['admin'];
}

/** The back office locks by itself after this many minutes without a key or a click. The same for every administrator. */
export const CONSOLE_IDLE_LOCK_MINUTES = 10;

/** Wrong passwords accepted at the lock before the session is ended. */
export const CONSOLE_UNLOCK_TRIES = 5;

// The browser reports activity once a minute, so the server waits a little longer than the idle time before it locks by itself.
const IDLE_GRACE_SECONDS = 120;
const SEEN_EVERY_SECONDS = 30;

/**
 * Who is calling the back office. 401 without a valid session; 423 when the session is locked, unless the caller is
 * one of the lock's own endpoints. A session nobody used for the idle time locks here by itself (a closed tab, a
 * laptop that slept).
 */
async function consoleAuthenticate(req: FastifyRequest, options: { allowLocked?: boolean } = {}): Promise<ConsoleSession> {
  const token = req.cookies?.[CONSOLE_COOKIE];
  if (!token) throw unauthorized();
  const row = await withOwner(async (db) => {
    const found = await db.maybeOne(
      `SELECT s.id AS session_id, s.totp_passed, s.locked_at, s.launch_hash, extract(epoch FROM now() - s.last_seen_at)::float8 AS quiet_seconds,
              a.id, a.email, a.full_name, a.totp_enabled
       FROM platform_session s JOIN platform_admin a ON a.id = s.admin_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND a.is_active`,
      [sha256(token)],
    );
    if (!found) return found;
    found.relaunched = launchMissing(req, found.launch_hash);
    if (found.locked_at || found.relaunched) return found;
    if (found.quiet_seconds > CONSOLE_IDLE_LOCK_MINUTES * 60 + IDLE_GRACE_SECONDS) {
      await db.exec(`UPDATE platform_session SET locked_at = now(), lock_reason = 'idle', unlock_failures = 0 WHERE id = $1`, [found.session_id]);
      await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail, ip) VALUES ($1, 'admin.locked', 'platform_admin', $1, $2, $3)`, [
        found.id,
        JSON.stringify({ reason: 'idle' }),
        clientIp(req),
      ]);
      found.locked_at = new Date();
    } else if (found.quiet_seconds > SEEN_EVERY_SECONDS) {
      await db.exec('UPDATE platform_session SET last_seen_at = now() WHERE id = $1', [found.session_id]);
    }
    return found;
  });
  if (!row) throw unauthorized();
  if (row.locked_at && !options.allowLocked) throw new AppError(423, 'session_locked', 'This session is locked. Type your password to go on.');
  if (row.relaunched && !options.allowLocked) throw launchNeeded();
  return {
    sessionId: row.session_id,
    totpPassed: row.totp_passed,
    locked: row.locked_at !== null,
    relaunched: row.relaunched,
    admin: { id: row.id, email: row.email, full_name: row.full_name, totp_enabled: row.totp_enabled },
  };
}

function parse<S extends AnySchema | undefined>(schema: S | undefined, value: unknown, where: string): Infer<S> {
  if (!schema) return undefined as Infer<S>;
  const result = schema.safeParse(value ?? {});
  if (!result.success) throw badRequest(`Invalid ${where}`, { issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return result.data as Infer<S>;
}

export interface ConsoleRouteDef<B extends AnySchema | undefined, Q extends AnySchema | undefined, P extends AnySchema | undefined> {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Relative to /console-api. */
  url: string;
  body?: B;
  query?: Q;
  params?: P;
  handler: (ctx: ConsoleCtx, input: { body: Infer<B>; query: Infer<Q>; params: Infer<P> }, raw: { req: FastifyRequest; reply: FastifyReply }) => Promise<unknown>;
}

/** Declare a back-office endpoint. The administrator must be signed in, and past the authenticator step when they have one. */
export function consoleRoute<B extends AnySchema | undefined = undefined, Q extends AnySchema | undefined = undefined, P extends AnySchema | undefined = undefined>(
  app: FastifyInstance,
  def: ConsoleRouteDef<B, Q, P>,
): void {
  app.route({
    method: def.method,
    url: def.url,
    handler: async (req, reply) => {
      assertSameSite(req);
      const session = await consoleAuthenticate(req);
      if (session.admin.totp_enabled && !session.totpPassed) throw new AppError(401, 'totp_required', 'Enter your authenticator code');
      const input = { params: parse(def.params, req.params, 'address'), query: parse(def.query, req.query, 'query'), body: parse(def.body, req.body, 'body') };
      const ip = clientIp(req);
      const result = await withOwner(async (db) => {
        const ctx: ConsoleCtx = {
          db,
          admin: session.admin,
          ip,
          audit: async (action, targetType, targetId, detail) => {
            await db.exec('INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail, ip) VALUES ($1, $2, $3, $4, $5, $6)', [
              session.admin.id,
              action,
              targetType,
              targetId,
              JSON.stringify(detail ?? {}),
              ip,
            ]);
          },
        };
        return def.handler(ctx, input, { req, reply });
      });
      return reply.send(result === undefined || result === null ? { ok: true } : result);
    },
  });
}

/** Creates a back-office administrator. Used by the command line and by the one-time browser setup. */
export async function createPlatformAdmin(db: Db, input: { email: string; full_name: string; password: string }): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const problem = passwordProblem(input.password);
  if (problem) throw badRequest(problem);
  if (await db.maybeOne('SELECT 1 FROM platform_admin WHERE email = $1', [email])) throw conflict('An administrator with this email already exists');
  const row = await db.insert('platform_admin', { email, full_name: input.full_name, password_hash: await hashPassword(input.password) });
  return row.id as string;
}

export function registerConsoleAuthRoutes(app: FastifyInstance): void {
  // Whether the first administrator still has to be created (drives the first screen of the console).
  app.get('/auth/state', async () => {
    const config = loadConfig();
    const count = await withOwner((db) => db.scalar<number>('SELECT count(*)::int FROM platform_admin'));
    return { needs_setup: (count ?? 0) === 0, setup_enabled: config.consoleSetupCode !== '' };
  });

  // One-time: create the first administrator with the setup code from the server's environment file.
  app.post('/auth/setup', async (req) => {
    assertSameSite(req);
    const config = loadConfig();
    const body = parse(z.object({ setup_code: z.string().min(1), email: z.string().email(), full_name: z.string().trim().min(2).max(120), password: z.string().min(1).max(200) }), req.body, 'body');
    const email = body.email.toLowerCase();
    await assertNotThrottled('console', email, clientIp(req));
    if (!config.consoleSetupCode || body.setup_code !== config.consoleSetupCode) {
      await recordAttempt('console', email, clientIp(req), false);
      throw new AppError(403, 'bad_setup_code', 'The setup code is not right');
    }
    await withOwner(async (db) => {
      // Serialise concurrent setups, then check nobody got there first.
      await db.exec('LOCK TABLE platform_admin IN EXCLUSIVE MODE');
      if (((await db.scalar<number>('SELECT count(*)::int FROM platform_admin')) ?? 0) > 0) throw conflict('Setup is already done');
      const id = await createPlatformAdmin(db, body);
      await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, ip) VALUES ($1, 'admin.setup', 'platform_admin', $1, $2)`, [id, clientIp(req)]);
    });
    return { ok: true };
  });

  app.post('/auth/login', async (req, reply) => {
    assertSameSite(req);
    const body = parse(z.object({ email: z.string().email(), password: z.string().min(1).max(200), totp: z.string().max(12).optional() }), req.body, 'body');
    const email = body.email.trim().toLowerCase();
    const ip = clientIp(req);
    await assertNotThrottled('console', email, ip);
    const admin = await withOwner((db) => db.maybeOne('SELECT id, password_hash, totp_enabled, totp_secret, is_active FROM platform_admin WHERE email = $1', [email]));
    const ok = await verifyPassword(body.password, admin ? admin.password_hash : await decoy());
    if (!admin || !ok || !admin.is_active) {
      await recordAttempt('console', email, ip, false);
      throw new AppError(401, 'bad_credentials', 'Email or password is not right');
    }
    let totpPassed = false;
    if (admin.totp_enabled) {
      if (!body.totp) throw new AppError(401, 'totp_required', 'Enter your authenticator code');
      if (!verifyTotp(totpSecret.open(admin.id, admin.totp_secret), body.totp)) {
        await recordAttempt('console', email, ip, false);
        throw new AppError(401, 'bad_totp', 'The authenticator code is not right');
      }
      totpPassed = true;
    }
    const token = newToken();
    const launch = newLaunch(req);
    await withOwner(async (db) => {
      await db.exec(`INSERT INTO platform_session (admin_id, token_hash, totp_passed, ip, user_agent, expires_at, launch_hash) VALUES ($1, $2, $3, $4, $5, now() + interval '8 hours', $6)`, [
        admin.id,
        sha256(token),
        totpPassed,
        ip,
        String(req.headers['user-agent'] ?? '').slice(0, 300),
        launch?.hash ?? null,
      ]);
      await db.exec('UPDATE platform_admin SET last_login_at = now() WHERE id = $1', [admin.id]);
      await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, ip) VALUES ($1, 'admin.login', 'platform_admin', $1, $2)`, [admin.id, ip]);
    });
    await recordAttempt('console', email, ip, true);
    reply.setCookie(CONSOLE_COOKIE, token, consoleCookieOptions());
    return launch ? { ok: true, launch_key: launch.key } : { ok: true };
  });

  app.post('/auth/logout', async (req, reply) => {
    assertSameSite(req);
    const token = req.cookies?.[CONSOLE_COOKIE];
    if (token) await withOwner((db) => db.exec('UPDATE platform_session SET revoked_at = now() WHERE token_hash = $1', [sha256(token)]));
    reply.clearCookie(CONSOLE_COOKIE, { path: '/' });
    return { ok: true };
  });

  // Quick lock: the administrator steps away. The session stays, but answers nothing until the password is typed again.
  app.post('/auth/lock', async (req) => {
    assertSameSite(req);
    const body = parse(z.object({ reason: z.enum(['manual', 'idle']).default('manual') }), req.body, 'body');
    const s = await consoleAuthenticate(req, { allowLocked: true });
    if (s.locked) return { ok: true };
    await withOwner(async (db) => {
      const locked = await db.exec(`UPDATE platform_session SET locked_at = now(), lock_reason = $2, unlock_failures = 0 WHERE id = $1 AND locked_at IS NULL`, [s.sessionId, body.reason]);
      if (locked === 0) return;
      await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail, ip) VALUES ($1, 'admin.locked', 'platform_admin', $1, $2, $3)`, [
        s.admin.id,
        JSON.stringify({ reason: body.reason }),
        clientIp(req),
      ]);
    });
    return { ok: true };
  });

  // The password alone opens the lock: the authenticator was passed when this session was opened. It is asked even
  // when the server does not hold the session as locked, so a lock shown by a browser that could not reach the
  // server never opens on any word. Wrong passwords are counted with the sign-in's; at the limit the session ends.
  app.post('/auth/unlock', async (req, reply) => {
    assertSameSite(req);
    const body = parse(z.object({ password: z.string().min(1).max(200) }), req.body, 'body');
    const s = await consoleAuthenticate(req, { allowLocked: true });
    const ip = clientIp(req);
    const admin = await withOwner((db) => db.one('SELECT password_hash FROM platform_admin WHERE id = $1', [s.admin.id]));
    if (await verifyPassword(body.password, admin.password_hash)) {
      const launch = newLaunch(req);
      await withOwner(async (db) => {
        await db.exec('UPDATE platform_session SET locked_at = NULL, lock_reason = NULL, unlock_failures = 0, last_seen_at = now(), launch_hash = coalesce($2, launch_hash) WHERE id = $1', [s.sessionId, launch?.hash ?? null]);
        if (s.locked || s.relaunched) {
          await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, ip) VALUES ($1, $3, 'platform_admin', $1, $2)`, [s.admin.id, ip, s.locked ? 'admin.unlocked' : 'admin.reopened']);
        }
      });
      return launch ? { ok: true, launch_key: launch.key } : { ok: true };
    }
    await recordAttempt('console', s.admin.email, ip, false);
    const failures = await withOwner(async (db) => {
      const count = (await db.scalar<number>('UPDATE platform_session SET unlock_failures = unlock_failures + 1 WHERE id = $1 RETURNING unlock_failures', [s.sessionId])) ?? CONSOLE_UNLOCK_TRIES;
      const line = [s.admin.id, JSON.stringify({ failures: count }), ip];
      if (count >= CONSOLE_UNLOCK_TRIES) {
        await db.exec('UPDATE platform_session SET revoked_at = now() WHERE id = $1', [s.sessionId]);
        await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail, ip) VALUES ($1, 'admin.lock_ended', 'platform_admin', $1, $2, $3)`, line);
      } else {
        await db.exec(`INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail, ip) VALUES ($1, 'admin.unlock_failed', 'platform_admin', $1, $2, $3)`, line);
      }
      return count;
    });
    if (failures >= CONSOLE_UNLOCK_TRIES) {
      reply.clearCookie(CONSOLE_COOKIE, { path: '/' });
      throw new AppError(401, 'session_ended', 'Too many wrong passwords. Sign in again.');
    }
    throw new AppError(400, 'bad_credentials', 'The password is not right', { tries_left: CONSOLE_UNLOCK_TRIES - failures });
  });

  // The browser says, at most once a minute, that someone is at the keyboard.
  app.post('/auth/alive', async (req) => {
    assertSameSite(req);
    await consoleAuthenticate(req);
    return { ok: true };
  });

  app.get('/auth/me', async (req) => {
    const s = await consoleAuthenticate(req);
    if (s.admin.totp_enabled && !s.totpPassed) throw new AppError(401, 'totp_required', 'Enter your authenticator code');
    // What the administrator has to put right before working: a password someone else knows, then an authenticator.
    const state = await withOwner((db) =>
      db.one(
        `SELECT (temporary_password_hash IS NOT NULL AND temporary_password_hash = password_hash) AS must_change_password, NOT totp_enabled AS must_enrol_totp
         FROM platform_admin WHERE id = $1`,
        [s.admin.id],
      ),
    );
    return { admin: { ...s.admin, must_change_password: state.must_change_password, must_enrol_totp: state.must_enrol_totp }, idle_lock_minutes: CONSOLE_IDLE_LOCK_MINUTES };
  });

  // Start linking an authenticator app: returns the secret and the otpauth:// address to show as a QR code.
  consoleRoute(app, {
    method: 'POST',
    url: '/auth/totp/start',
    handler: async (ctx) => {
      if (ctx.admin.totp_enabled) throw conflict('An authenticator is already linked');
      const secret = newTotpSecret();
      await ctx.db.exec('UPDATE platform_admin SET totp_secret = $2 WHERE id = $1', [ctx.admin.id, totpSecret.seal(ctx.admin.id, secret)]);
      return { secret, uri: totpUri(secret, ctx.admin.email) };
    },
  });

  // Finish linking: the first valid code turns the second step on for this administrator.
  consoleRoute(app, {
    method: 'POST',
    url: '/auth/totp/enable',
    body: z.object({ code: z.string().min(6).max(12) }),
    handler: async (ctx, { body }, { req }) => {
      const admin = await ctx.db.one('SELECT totp_secret, totp_enabled FROM platform_admin WHERE id = $1', [ctx.admin.id]);
      if (admin.totp_enabled) throw conflict('An authenticator is already linked');
      if (!admin.totp_secret || !verifyTotp(totpSecret.open(ctx.admin.id, admin.totp_secret), body.code)) throw new AppError(400, 'bad_totp', 'The authenticator code is not right');
      await ctx.db.exec('UPDATE platform_admin SET totp_enabled = true WHERE id = $1', [ctx.admin.id]);
      const token = req.cookies?.[CONSOLE_COOKIE];
      if (token) await ctx.db.exec('UPDATE platform_session SET totp_passed = true WHERE token_hash = $1', [sha256(token)]);
      await ctx.audit('admin.totp_enabled', 'platform_admin', ctx.admin.id);
      return { ok: true };
    },
  });

  consoleRoute(app, {
    method: 'POST',
    url: '/auth/change-password',
    body: z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) }),
    handler: async (ctx, { body }, { req }) => {
      const problem = passwordProblem(body.new_password);
      if (problem) throw badRequest(problem);
      const admin = await ctx.db.one('SELECT password_hash FROM platform_admin WHERE id = $1', [ctx.admin.id]);
      if (!(await verifyPassword(body.current_password, admin.password_hash))) throw new AppError(400, 'bad_credentials', 'The current password is not right');
      if (await verifyPassword(body.new_password, admin.password_hash)) throw new AppError(400, 'same_password', 'Choose a password different from the current one');
      await ctx.db.exec('UPDATE platform_admin SET password_hash = $2, temporary_password_hash = NULL WHERE id = $1', [ctx.admin.id, await hashPassword(body.new_password)]);
      await ctx.audit('admin.password_changed', 'platform_admin', ctx.admin.id);
      // Other sessions of this administrator end; this one stays.
      const token = req.cookies?.[CONSOLE_COOKIE];
      await ctx.db.exec('UPDATE platform_session SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL AND token_hash <> $2', [ctx.admin.id, sha256(token ?? '')]);
      return { ok: true };
    },
  });
}
