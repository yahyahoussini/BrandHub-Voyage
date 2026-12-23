// The door of the one back office for every BrandHub product (HRI, Voyage, Mida): a server that holds the key may
// see the agencies as accounts, open one, bill it, suspend it and let it back in. Machine to machine: no cookie, no
// browser. Every rule is the back office's own (modules/console), called from here, never written twice.
//
// What never crosses: an agency's customers, bookings or money rows; administrators; closing an agency for good and
// resetting a password, which stay in Voyage's own back office. Contract: README.md in this folder.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AGENCY_STATUSES } from '@voyage/shared';
import { loadConfig } from '../../core/config';
import { requestHost } from '../../core/console';
import { type Db, type Row, withOwner } from '../../core/db';
import { AppError, badRequest, notFound, unauthorized } from '../../core/errors';
import { clientIp, zIdParams } from '../../core/http';
import { sha256 } from '../../core/security';
import { activateAgency, agencyCreateBody, createAgency, reactivateAgency, suspendAgency } from '../console/agencies';
import { type Acting, AGENCY_SUMMARY_COLUMNS, CURRENT_SUBSCRIPTION_JOIN, SUBSCRIPTION_SELECT, zReason } from '../console/shared';
import { createSubscription, subscriptionCreateBody, subscriptionPatchBody, updateSubscription } from '../console/subscriptions';

type AnySchema = z.ZodTypeAny;
type Infer<S> = S extends AnySchema ? z.infer<S> : undefined;

/** Under this name the platform journal shows what came through this door. */
export const BRIDGE_NAME = 'BrandHub OS';

const WINDOW_MS = 60_000;
export const REQUESTS_PER_MINUTE = 240;
export const REFUSALS_PER_MINUTE = 10;

/** Counts per address over one minute. In memory: the program runs as one process. */
class Counter {
  private readonly hits = new Map<string, { since: number; count: number }>();
  constructor(private readonly max: number) {}

  private current(ip: string): number {
    const hit = this.hits.get(ip);
    return hit && Date.now() - hit.since < WINDOW_MS ? hit.count : 0;
  }

  full(ip: string): boolean {
    return this.current(ip) >= this.max;
  }

  add(ip: string): void {
    const count = this.current(ip);
    if (count > 0) (this.hits.get(ip) as { count: number }).count = count + 1;
    else {
      if (this.hits.size > 1000) for (const [key, hit] of this.hits) if (Date.now() - hit.since >= WINDOW_MS) this.hits.delete(key);
      this.hits.set(ip, { since: Date.now(), count: 1 });
    }
  }
}

function holdsKey(req: FastifyRequest, key: string): boolean {
  const given = /^Bearer (\S{1,500})$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
  // Hashes have one length, so the comparison takes the same time whatever was sent.
  return timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(key)));
}

/** The account and its current period, and nothing else. A list of columns, so that a new one never crosses by itself. */
const AGENCY_SELECT = `
  SELECT a.id, a.slug, a.legal_name, a.trade_name, a.status, a.suspended_reason, a.city, a.address, a.phone, a.email, a.ice, a.created_at,
         ${AGENCY_SUMMARY_COLUMNS},
         cp.billing_period, cur.price_minor AS subscription_price_minor, cur.currency AS subscription_currency
  FROM agency a ${CURRENT_SUBSCRIPTION_JOIN}`;

const agencyLine = (db: Db, id: string): Promise<Row> => db.one(`${AGENCY_SELECT} WHERE a.id = $1`, [id], 'Agency');

function parse<S extends AnySchema | undefined>(schema: S | undefined, value: unknown, where: string): Infer<S> {
  if (!schema) return undefined as Infer<S>;
  const result = schema.safeParse(value ?? {});
  if (!result.success) throw badRequest(`Invalid ${where}`, { issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return result.data as Infer<S>;
}

interface BridgeRoute<B extends AnySchema | undefined, Q extends AnySchema | undefined, P extends AnySchema | undefined> {
  method: 'GET' | 'POST' | 'PATCH';
  url: string;
  body?: B;
  query?: Q;
  params?: P;
  handler: (ctx: Acting, input: { body: Infer<B>; query: Infer<Q>; params: Infer<P> }) => Promise<unknown>;
}

function bridgeRoute<B extends AnySchema | undefined = undefined, Q extends AnySchema | undefined = undefined, P extends AnySchema | undefined = undefined>(app: FastifyInstance, def: BridgeRoute<B, Q, P>): void {
  app.route({
    method: def.method,
    url: def.url,
    handler: async (req) => {
      const input = { params: parse(def.params, req.params, 'address'), query: parse(def.query, req.query, 'query'), body: parse(def.body, req.body, 'body') };
      const ip = clientIp(req);
      return withOwner((db) =>
        def.handler(
          {
            db,
            audit: async (action, targetType, targetId, detail) => {
              await db.exec('INSERT INTO platform_audit_log (admin_id, action, target_type, target_id, detail, ip) VALUES (NULL, $1, $2, $3, $4, $5)', [
                action,
                targetType,
                targetId,
                JSON.stringify({ ...detail, by: BRIDGE_NAME }),
                ip,
              ]);
            },
          },
          input,
        ),
      );
    },
  });
}

export default async function osBridgeModule(app: FastifyInstance): Promise<void> {
  const requests = new Counter(REQUESTS_PER_MINUTE);
  const refusals = new Counter(REFUSALS_PER_MINUTE);

  app.addHook('onRequest', async (req) => {
    const config = loadConfig();
    const ip = clientIp(req);
    // Same host as the back office, and to any address that is not on the list this door does not exist.
    if (config.consoleHost && requestHost(req) !== config.consoleHost) throw notFound('Page');
    if (config.osBridgeAllowedIps.length > 0 && !config.osBridgeAllowedIps.includes(ip)) throw notFound('Page');
    if (refusals.full(ip) || requests.full(ip)) throw new AppError(429, 'too_many_requests', 'Too many requests. Try again in a minute.');
    requests.add(ip);
    if (!holdsKey(req, config.osBridgeKey)) {
      refusals.add(ip);
      throw unauthorized();
    }
  });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
  });

  bridgeRoute(app, {
    method: 'GET',
    url: '/agencies',
    query: z.object({ limit: z.coerce.number().int().min(1).max(500).default(50), offset: z.coerce.number().int().min(0).default(0), status: z.enum(AGENCY_STATUSES).optional() }),
    handler: async ({ db }, { query }) => {
      const total = await db.scalar<number>('SELECT count(*)::int FROM agency WHERE ($1::text IS NULL OR status = $1)', [query.status ?? null]);
      // Oldest first: an agency opened while the pages are being read lands at the end and moves nobody.
      const items = await db.query(`${AGENCY_SELECT} WHERE ($1::text IS NULL OR a.status = $1) ORDER BY a.created_at, a.id LIMIT $2 OFFSET $3`, [query.status ?? null, query.limit, query.offset]);
      return { items, total: total ?? 0 };
    },
  });

  bridgeRoute(app, { method: 'GET', url: '/agencies/:id', params: zIdParams, handler: async ({ db }, { params }) => agencyLine(db, params.id) });

  bridgeRoute(app, {
    method: 'POST',
    url: '/agencies',
    body: agencyCreateBody,
    handler: async (ctx, { body }) => {
      const created = await createAgency(ctx, body);
      // The owner's one-time password is in this answer only: whoever opened the agency hands it over.
      return { ...(await agencyLine(ctx.db, created.id)), owner: created.owner, temporary_password: created.temporary_password, sign_in_url: created.sign_in_url };
    },
  });

  bridgeRoute(app, {
    method: 'POST',
    url: '/agencies/:id/suspend',
    params: zIdParams,
    body: z.strictObject({ reason: zReason }),
    handler: async (ctx, { params, body }) => {
      await suspendAgency(ctx, params.id, body.reason);
      return agencyLine(ctx.db, params.id);
    },
  });

  bridgeRoute(app, {
    method: 'POST',
    url: '/agencies/:id/reactivate',
    params: zIdParams,
    body: z.strictObject({}),
    handler: async (ctx, { params }) => {
      await reactivateAgency(ctx, params.id);
      return agencyLine(ctx.db, params.id);
    },
  });

  bridgeRoute(app, {
    method: 'POST',
    url: '/agencies/:id/activate',
    params: zIdParams,
    body: z.strictObject({}),
    handler: async (ctx, { params }) => {
      await activateAgency(ctx, params.id);
      return agencyLine(ctx.db, params.id);
    },
  });

  bridgeRoute(app, {
    method: 'GET',
    url: '/plans',
    handler: async ({ db }) => {
      const items = await db.query(
        `SELECT p.id, p.code, p.name, p.price_minor, p.currency, p.billing_period, p.max_users, p.max_branches, p.max_bookings_per_month
         FROM plan p WHERE p.is_active ORDER BY p.sort_order, p.name, p.id`,
      );
      return { items, total: items.length };
    },
  });

  bridgeRoute(app, {
    method: 'GET',
    url: '/agencies/:id/subscriptions',
    params: zIdParams,
    handler: async ({ db }, { params }) => {
      await db.one('SELECT id FROM agency WHERE id = $1', [params.id], 'Agency');
      const items = await db.query(`${SUBSCRIPTION_SELECT} WHERE s.agency_id = $1 ORDER BY s.starts_on DESC, s.created_at DESC, s.id`, [params.id]);
      return { items, total: items.length };
    },
  });

  bridgeRoute(app, { method: 'POST', url: '/agencies/:id/subscriptions', params: zIdParams, body: subscriptionCreateBody, handler: async (ctx, { params, body }) => createSubscription(ctx, params.id, body) });

  bridgeRoute(app, { method: 'PATCH', url: '/subscriptions/:id', params: zIdParams, body: subscriptionPatchBody, handler: async (ctx, { params, body }) => updateSubscription(ctx, params.id, body) });
}
