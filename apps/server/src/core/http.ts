// How every API endpoint is declared. A module never touches Fastify's request directly for tenant work:
// it calls route(app, { method, url, permission, body, query, params, handler }) and gets a Ctx whose
// database handle is already inside a transaction limited to the caller's agency.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { type AgencySettings, type Permission, resolveSettings } from '@voyage/shared';
import { authenticate, type SessionInfo } from './auth';
import { type Db, withTenant } from './db';
import { AppError, badRequest, conflict, forbidden } from './errors';
import { type OfflineStamp, readOfflineStamp } from './offline';

export interface Ctx {
  /** Tenant-scoped transaction. Commits when the handler returns, rolls back when it throws. */
  db: Db;
  agencyId: string;
  userId: string;
  user: SessionInfo['user'];
  agency: SessionInfo['agency'];
  settings: AgencySettings;
  permissions: Set<Permission>;
  /** null = all branches, otherwise the only branches this user works in. */
  branchIds: string[] | null;
  ip: string;
  now: Date;
  /** Set when the request carries work done offline (X-Offline-Device, X-Offline-At): the device and when it was done. */
  offline: OfflineStamp | null;
  can(permission: Permission): boolean;
  /** Throws 403 unless the user holds the permission. */
  require(permission: Permission): void;
  /** Writes one line in the agency's journal, inside the same transaction. */
  audit(action: string, entityType: string, entityId: string | null, summary?: string, detail?: Record<string, unknown>): Promise<void>;
}

type AnySchema = z.ZodTypeAny;
type Infer<S> = S extends AnySchema ? z.infer<S> : undefined;

export interface RouteDef<B extends AnySchema | undefined, Q extends AnySchema | undefined, P extends AnySchema | undefined> {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Relative to /api, e.g. '/persons/:id'. */
  url: string;
  /** One permission, or several (any of them is enough). null = any signed-in user. */
  permission: Permission | Permission[] | null;
  body?: B;
  query?: Q;
  params?: P;
  /** Largest request body in bytes, when the default (2 MB) is not right. File uploads set it. */
  bodyLimit?: number;
  handler: (ctx: Ctx, input: { body: Infer<B>; query: Infer<Q>; params: Infer<P> }, raw: { req: FastifyRequest; reply: FastifyReply }) => Promise<unknown>;
}

/** Return this from a handler to send something other than JSON (CSV export, printable HTML). */
export class RawResponse {
  constructor(
    public readonly contentType: string,
    public readonly body: string | Buffer,
    public readonly filename?: string,
  ) {}
}

// ── Shared pieces of request schemas ──
export const zId = z.string().uuid();
export const zIdParams = z.object({ id: zId });
/** A calendar day as YYYY-MM-DD. 2026-02-30 is refused: the day must exist. */
export const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a date as YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'This day does not exist in the calendar');
export const zDateTime = z.string().datetime({ offset: true });
/** Amount in minor units (centimes), integer. */
export const zMoney = z.number().int().min(0).max(1_000_000_000_000);
export const zCurrency = z.string().regex(/^[A-Z]{3}$/);
export const zText = z.string().trim().min(1).max(500);
export const zLongText = z.string().trim().max(10_000);
/** Query-string boolean: "true"/"1" or "false"/"0". */
export const zQueryBool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
export const zListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
/** Optional + nullable text that stores '' as null. */
export const zOptText = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => (v === '' ? null : v));

function parse<S extends AnySchema | undefined>(schema: S | undefined, value: unknown, where: string): Infer<S> {
  if (!schema) return undefined as Infer<S>;
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw badRequest(`Invalid ${where}`, { issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  }
  return result.data as Infer<S>;
}

/** Browsers cannot add this header from another site without a CORS preflight, which this API never grants. */
export function assertSameSite(req: FastifyRequest): void {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers['x-requested-with'] !== 'VoyageApp') throw new AppError(403, 'csrf', 'Missing X-Requested-With header');
}

export function clientIp(req: FastifyRequest): string {
  return req.ip ?? '';
}

export function makeCtx(db: Db, session: SessionInfo, ip: string, offline: OfflineStamp | null = null): Ctx {
  // Work done offline says so in every line it writes: which device, and when it was done there.
  const offlineDetail = offline ? { offline: { device: offline.code, device_id: offline.deviceId, at: offline.at.toISOString() } } : {};
  const ctx: Ctx = {
    db,
    agencyId: session.agencyId,
    userId: session.userId,
    user: session.user,
    agency: session.agency,
    settings: session.agency.settings,
    permissions: session.permissions,
    branchIds: session.branchIds,
    ip,
    now: new Date(),
    offline,
    can: (permission) => session.permissions.has(permission),
    require: (permission) => {
      if (!session.permissions.has(permission)) throw forbidden();
    },
    audit: async (action, entityType, entityId, summary, detail) => {
      await db.exec(
        `INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail, ip) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [session.agencyId, session.userId, action, entityType, entityId, summary ?? null, JSON.stringify({ ...(detail ?? {}), ...offlineDetail }), ip],
      );
    },
  };
  return ctx;
}

/**
 * What a piece of work needs when it may run without a signed-in person: scheduled jobs and reactions to events.
 * Every Ctx is a WorkCtx, so shared logic written against WorkCtx serves both requests and jobs.
 */
export interface WorkCtx {
  db: Db;
  agencyId: string;
  /** null when the system acts by itself. */
  userId: string | null;
  settings: AgencySettings;
  now: Date;
  audit(action: string, entityType: string, entityId: string | null, summary?: string, detail?: Record<string, unknown>): Promise<void>;
}

/** The context of work the system does by itself. Use inside withTenant(agencyId, null, …). */
export async function systemCtx(db: Db, agencyId: string): Promise<WorkCtx> {
  const raw = await db.scalar<Record<string, unknown>>('SELECT settings FROM agency WHERE id = $1', [agencyId]);
  return {
    db,
    agencyId,
    userId: null,
    settings: resolveSettings(raw ?? {}),
    now: new Date(),
    audit: async (action, entityType, entityId, summary, detail) => {
      await db.exec(`INSERT INTO audit_log (agency_id, user_id, action, entity_type, entity_id, summary, detail) VALUES ($1, NULL, $2, $3, $4, $5, $6)`, [
        agencyId,
        action,
        entityType,
        entityId,
        summary ?? null,
        JSON.stringify(detail ?? {}),
      ]);
    },
  };
}

function send(reply: FastifyReply, result: unknown): FastifyReply {
  if (result instanceof RawResponse) {
    reply.header('content-type', result.contentType);
    if (result.filename) {
      // Old browsers read the plain name; the others read the second form, which keeps Arabic and accented names.
      const plain = result.filename.replace(/[^\w.\-]/g, '_');
      const full = encodeURIComponent(result.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
      reply.header('content-disposition', `attachment; filename="${plain}"; filename*=UTF-8''${full}`);
    }
    return reply.send(result.body);
  }
  return reply.send(result === undefined || result === null ? { ok: true } : result);
}

/** The only endpoints a user who must replace a temporary password can call (sign-in, sign-out and /auth/me are outside route()). */
const PASSWORD_CHANGE_OPEN = new Set(['POST /auth/change-password', 'PATCH /auth/me']);

/** response_status stored for an answer whose body held a temporary password and was therefore not kept. */
const SECRET_WITHHELD = 299;

const SECRET_KEYS = new Set(['temporary_password', 'password', 'one_time_password', 'data_key', 'launch_key']);
export function carriesSecret(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => carriesSecret(v, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(([k, v]) => (SECRET_KEYS.has(k) && v != null) || carriesSecret(v, depth + 1));
}

/** Declare a tenant endpoint. See docs/ENGINEERING.md. */
export function route<B extends AnySchema | undefined = undefined, Q extends AnySchema | undefined = undefined, P extends AnySchema | undefined = undefined>(
  app: FastifyInstance,
  def: RouteDef<B, Q, P>,
): void {
  app.route({
    method: def.method,
    url: def.url,
    ...(def.bodyLimit ? { bodyLimit: def.bodyLimit } : {}),
    handler: async (req, reply) => {
      assertSameSite(req);
      const session = await authenticate(req);
      // A user on a password someone else gave them (new account, reset) does nothing until they choose their own.
      if (session.user.must_change_password && !PASSWORD_CHANGE_OPEN.has(`${def.method} ${def.url}`)) {
        throw new AppError(403, 'password_change_required', 'Replace your temporary password before going on');
      }
      if (def.permission !== null) {
        const needed = Array.isArray(def.permission) ? def.permission : [def.permission];
        if (!needed.some((p) => session.permissions.has(p))) throw forbidden();
      }
      const input = {
        params: parse(def.params, req.params, 'address'),
        query: parse(def.query, req.query, 'query'),
        body: parse(def.body, req.body, 'body'),
      };
      const idemKey = def.method === 'POST' ? (req.headers['idempotency-key'] as string | undefined) : undefined;
      const result = await withTenant(session.agencyId, session.userId, async (db) => {
        const offline = await readOfflineStamp(db, session, req, new Date());
        const ctx = makeCtx(db, session, clientIp(req), offline);
        if (!idemKey) return def.handler(ctx, input, { req, reply });

        // Same key + same request = the stored answer, without acting twice.
        if (idemKey.length > 120) throw badRequest('Idempotency-Key is too long');
        const requestHash = createHash('sha256').update(JSON.stringify([req.url, req.body ?? null])).digest('hex');
        const claimed = await db.maybeOne(
          `INSERT INTO idempotency_key (agency_id, key, user_id, method, path, request_hash) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (agency_id, key) DO NOTHING RETURNING key`,
          [session.agencyId, idemKey, session.userId, def.method, req.url, requestHash],
        );
        if (!claimed) {
          const prior = await db.one('SELECT request_hash, response_status, response_body FROM idempotency_key WHERE agency_id = $1 AND key = $2', [session.agencyId, idemKey]);
          if (prior.request_hash !== requestHash) throw conflict('This Idempotency-Key was already used for a different request');
          if (prior.response_status === SECRET_WITHHELD) throw new AppError(409, 'secret_not_kept', 'This was already done; the temporary password it returned is not kept');
          return prior.response_body ?? { ok: true };
        }
        const fresh = await def.handler(ctx, input, { req, reply });
        if (!(fresh instanceof RawResponse)) {
          // An answer that carries a one-time password is not written to the database: a replay is told so instead.
          const secret = carriesSecret(fresh);
          await db.exec('UPDATE idempotency_key SET response_status = $3, response_body = $4 WHERE agency_id = $1 AND key = $2', [
            session.agencyId,
            idemKey,
            secret ? SECRET_WITHHELD : 200,
            secret ? null : JSON.stringify(fresh ?? { ok: true }),
          ]);
        }
        return fresh;
      });
      return send(reply, result);
    },
  });
}

export interface PublicRouteDef<B extends AnySchema | undefined, Q extends AnySchema | undefined, P extends AnySchema | undefined> {
  method: 'GET' | 'POST';
  url: string;
  body?: B;
  query?: Q;
  params?: P;
  handler: (input: { body: Infer<B>; query: Infer<Q>; params: Infer<P> }, raw: { req: FastifyRequest; reply: FastifyReply }) => Promise<unknown>;
}

// A small in-memory brake for endpoints anyone on the internet can call.
const publicHits = new Map<string, { count: number; resetAt: number }>();
function publicBrake(ip: string, limit = 60): void {
  const now = Date.now();
  const entry = publicHits.get(ip);
  if (!entry || entry.resetAt < now) {
    publicHits.set(ip, { count: 1, resetAt: now + 60_000 });
    if (publicHits.size > 10_000) for (const [k, v] of publicHits) if (v.resetAt < now) publicHits.delete(k);
    return;
  }
  entry.count += 1;
  if (entry.count > limit) throw new AppError(429, 'too_many_requests', 'Too many requests. Try again in a minute.');
}

/** An endpoint with no sign-in (feedback form by link, public reviews). The handler opens its own transaction. */
export function publicRoute<B extends AnySchema | undefined = undefined, Q extends AnySchema | undefined = undefined, P extends AnySchema | undefined = undefined>(
  app: FastifyInstance,
  def: PublicRouteDef<B, Q, P>,
): void {
  app.route({
    method: def.method,
    url: def.url,
    handler: async (req, reply) => {
      publicBrake(clientIp(req));
      const input = {
        params: parse(def.params, req.params, 'address'),
        query: parse(def.query, req.query, 'query'),
        body: parse(def.body, req.body, 'body'),
      };
      return send(reply, await def.handler(input, { req, reply }));
    },
  });
}

/** Adds ` AND (col = ANY($n) OR col IS NULL)` when the user is limited to some branches; '' otherwise. Pushes its parameter. */
export function branchClause(ctx: Ctx, column: string, params: unknown[]): string {
  if (!ctx.branchIds) return '';
  params.push(ctx.branchIds);
  return ` AND (${column} = ANY($${params.length}::uuid[]) OR ${column} IS NULL)`;
}

/** Fastify error handler shared by the whole server. */
export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'validation', message: 'Invalid input', details: { issues: err.issues } } });
    }
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
    if (status >= 400 && status < 500) {
      return reply.status(status).send({ error: { code: status === 404 ? 'not_found' : 'bad_request', message: err.message ?? 'Bad request' } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong on our side' } });
  });
}
