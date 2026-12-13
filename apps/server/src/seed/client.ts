// The seed talks to the server the way the browser does: in-process requests with the session cookie, the
// X-Requested-With header and an Idempotency-Key on every POST. Nothing here knows a table.
import type { FastifyInstance } from 'fastify';
import { withOwner } from '../core/db';

/** A request the server refused. The seed stops on the first one: it means two modules do not agree. */
export class SeedRefusal extends Error {
  constructor(
    public readonly method: string,
    public readonly address: string,
    public readonly sent: unknown,
    public readonly status: number,
    public readonly answer: unknown,
    public readonly as: string,
  ) {
    super(
      [
        `The demo seed was refused: ${method} ${address} answered ${status} (signed in as ${as}).`,
        `Sent: ${sent === undefined ? '(no body)' : JSON.stringify(sent)}`,
        `Received: ${typeof answer === 'string' ? answer : JSON.stringify(answer)}`,
      ].join('\n'),
    );
    this.name = 'SeedRefusal';
  }
}

export interface PostOptions {
  /** false for the two endpoints that refuse an Idempotency-Key because their answer carries a password. */
  idempotencyKey?: boolean;
}

export interface SeedClient {
  /** Who this client is signed in as (an e-mail), for error messages. */
  readonly as: string;
  get<T = any>(address: string): Promise<T>;
  post<T = any>(address: string, body?: unknown, options?: PostOptions): Promise<T>;
  patch<T = any>(address: string, body?: unknown): Promise<T>;
  put<T = any>(address: string, body?: unknown): Promise<T>;
}

/** Hands out the Idempotency-Key of each POST of one seed run: one counter for every client, so no key is used twice. */
export class KeyRing {
  private count = 0;
  constructor(private readonly prefix: string) {}
  next(): string {
    this.count += 1;
    return `${this.prefix}-${String(this.count).padStart(5, '0')}`;
  }
  get used(): number {
    return this.count;
  }
}

function parseBody(raw: string): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Signs in through POST /api/auth/login and returns a client that carries the session cookie. Addresses are given without /api. */
export async function signIn(app: FastifyInstance, keys: KeyRing, email: string, password: string): Promise<SeedClient> {
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { 'x-requested-with': 'VoyageApp', 'content-type': 'application/json' },
    payload: JSON.stringify({ email, password }),
  });
  if (login.statusCode < 200 || login.statusCode > 299) {
    // The password is never repeated in an error message.
    throw new SeedRefusal('POST', '/api/auth/login', { email, password: '(not shown)' }, login.statusCode, parseBody(login.body), email);
  }
  const setCookie = login.headers['set-cookie'];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(';')[0] as string;

  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', address: string, body: unknown, withKey: boolean): Promise<any> => {
    const headers: Record<string, string> = { 'x-requested-with': 'VoyageApp', cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (withKey) headers['idempotency-key'] = keys.next();
    const res = await app.inject({ method, url: `/api${address}`, headers, payload: body !== undefined ? JSON.stringify(body) : undefined });
    const answer = parseBody(res.body);
    if (res.statusCode < 200 || res.statusCode > 299) throw new SeedRefusal(method, `/api${address}`, body, res.statusCode, answer, email);
    return answer;
  };

  // The demo's accounts all start on one-time passwords, and the server holds such an account back until the password
  // is replaced. The seed works as each person on the password it will print, so it lifts that hold while it works;
  // the seed puts it back on every demo account when it finishes (see markOneTimePasswords).
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-requested-with': 'VoyageApp', cookie } });
  const user = (parseBody(me.body) as { user?: { id: string; must_change_password: boolean } } | null)?.user;
  if (user?.must_change_password) await withOwner((db) => db.exec('UPDATE app_user SET must_change_password = false WHERE id = $1', [user.id]));

  return {
    as: email,
    get: (address) => call('GET', address, undefined, false),
    post: (address, body, options) => call('POST', address, body ?? {}, options?.idempotencyKey !== false),
    patch: (address, body) => call('PATCH', address, body ?? {}, false),
    put: (address, body) => call('PUT', address, body ?? {}, false),
  };
}

/** Marks every account of the agency as working on a one-time password again: each person must choose their own at first sign-in. */
export async function markOneTimePasswords(agencyId: string): Promise<void> {
  await withOwner((db) => db.exec('UPDATE app_user SET must_change_password = true WHERE agency_id = $1', [agencyId]));
}
