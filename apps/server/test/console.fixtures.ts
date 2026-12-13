// What the console tests start from: a signed-in back-office administrator, agencies and plans created through
// the console itself, and a check that an answer carries no secret.
import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { createPlatformAdmin } from '../src/core/console';
import { withOwner } from '../src/core/db';
import { newTotpSecret, totpCode } from '../src/core/security';
import { type Client, TEST_PASSWORD, getApp, makeClient, uniq } from './helpers';

export const CONSOLE = '/console-api';

/** Signs in to the back office; throws when the sign-in is refused. */
export async function consoleSignIn(app: FastifyInstance, email: string, password = TEST_PASSWORD, totp?: string): Promise<Client> {
  const res = await app.inject({
    method: 'POST',
    url: `${CONSOLE}/auth/login`,
    headers: { 'x-requested-with': 'VoyageApp', 'content-type': 'application/json' },
    payload: JSON.stringify({ email, password, ...(totp ? { totp } : {}) }),
  });
  if (res.statusCode !== 200) throw new Error(`console sign-in failed for ${email}: ${res.statusCode} ${res.body}`);
  const setCookie = res.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return makeClient(app, String(raw).split(';')[0] as string, CONSOLE);
}

export interface TestAdmin {
  app: FastifyInstance;
  id: string;
  email: string;
  password: string;
  /** The authenticator every administrator must have linked before working. */
  totpSecret: string;
  api: Client;
}

/** A back-office administrator written straight to the database (the browser setup works only for the very first one), then signed in. */
export async function makeAdmin(fullName = 'Admin Test'): Promise<TestAdmin> {
  const app = await getApp();
  const email = `${uniq('admin')}@example.test`;
  const totpSecret = newTotpSecret();
  const id = await withOwner(async (db) => {
    const adminId = await createPlatformAdmin(db, { email, full_name: fullName, password: TEST_PASSWORD });
    await db.exec('UPDATE platform_admin SET totp_secret = $2, totp_enabled = true WHERE id = $1', [adminId, totpSecret]);
    return adminId;
  });
  return { app, id, email, password: TEST_PASSWORD, totpSecret, api: await consoleSignIn(app, email, TEST_PASSWORD, totpCode(totpSecret)) };
}

/** A client with no console session. */
export async function anonymousConsole(): Promise<Client> {
  return makeClient(await getApp(), '', CONSOLE);
}

export type EndpointCall = [method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown];

/**
 * Every endpoint of the console module, each with a body that passes validation, so that what answers is the
 * door (sign-in, account hold) and not the form. `id` stands in for any record.
 */
export function moduleEndpoints(id = '00000000-0000-4000-8000-000000000000'): EndpointCall[] {
  return [
    ['GET', '/stats'],
    ['GET', '/agencies'],
    ['POST', '/agencies', { slug: uniq('porte-'), legal_name: 'Porte SARL', trade_name: 'Porte', owner_email: `${uniq('porte')}@example.test`, owner_full_name: 'Amal Porte' }],
    ['GET', `/agencies/${id}`],
    ['PATCH', `/agencies/${id}`, { city: 'Tanger' }],
    ['POST', `/agencies/${id}/activate`],
    ['POST', `/agencies/${id}/suspend`, { reason: 'Essai de porte' }],
    ['POST', `/agencies/${id}/reactivate`],
    ['POST', `/agencies/${id}/close`, { reason: 'Essai de porte' }],
    ['POST', `/agencies/${id}/reset-owner-password`],
    ['GET', `/agencies/${id}/usage`],
    ['POST', `/agencies/${id}/subscriptions`, { plan_id: id, starts_on: '2027-01-01' }],
    ['GET', '/plans'],
    ['POST', '/plans', { code: uniq('porte-'), name: 'Porte', price_minor: 100 }],
    ['GET', `/plans/${id}`],
    ['PATCH', `/plans/${id}`, { name: 'Porte' }],
    ['DELETE', `/plans/${id}`],
    ['GET', '/subscriptions'],
    ['GET', `/subscriptions/${id}`],
    ['PATCH', `/subscriptions/${id}`, { notes: 'Porte' }],
    ['GET', '/admins/me'],
    ['GET', '/admins'],
    ['POST', '/admins', { email: `${uniq('porte')}@example.test`, full_name: 'Amal Porte' }],
    ['POST', `/admins/${id}/deactivate`],
    ['POST', `/admins/${id}/reactivate`],
    ['POST', `/admins/${id}/reset-totp`],
    ['POST', `/admins/${id}/reset-password`],
    ['GET', '/audit-log'],
  ];
}

export function callEndpoint(client: Client, [method, url, body]: EndpointCall): Promise<{ status: number; body: any }> {
  if (method === 'GET') return client.get(url);
  if (method === 'DELETE') return client.del(url);
  return method === 'PATCH' ? client.patch(url, body) : client.post(url, body);
}

/** A date on the platform's calendar, `offsetDays` from today. */
export async function platformDate(offsetDays = 0): Promise<string> {
  return (await withOwner((db) => db.scalar<string>(`SELECT (now() AT TIME ZONE 'Africa/Casablanca')::date + $1::int`, [offsetDays]))) as string;
}

export async function makePlan(admin: TestAdmin, over: Record<string, unknown> = {}): Promise<any> {
  const res = await admin.api.post('/plans', { code: uniq('plan-'), name: 'Formule Test', price_minor: 49900, ...over });
  if (res.status !== 200) throw new Error(`plan not created: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** An agency created through the console. The answer carries the owner's one-time password. */
export async function makeConsoleAgency(admin: TestAdmin, over: Record<string, unknown> = {}): Promise<any> {
  const res = await admin.api.post('/agencies', {
    slug: uniq('agence-'),
    legal_name: 'Atlas Horizons SARL',
    trade_name: 'Atlas Horizons',
    city: 'Marrakech',
    licence_type: 'ODV',
    owner_email: `${uniq('gerant')}@example.test`,
    owner_full_name: 'Yassine El Amrani',
    ...over,
  });
  if (res.status !== 200) throw new Error(`agency not created: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** Booking rows written directly, to give the counts something to count. `createdAt` is SQL for the creation instant. */
export async function addBookings(agencyId: string, count: number, createdAt = 'now()'): Promise<void> {
  await withOwner((db) =>
    db.exec(
      `INSERT INTO booking (agency_id, ref, kind, status, created_at)
       SELECT $1, 'CT-' || gen_random_uuid(), 'single_service', 'quote', ${createdAt} FROM generate_series(1, $2::int)`,
      [agencyId, count],
    ),
  );
}

/** Walks an answer and fails on anything that looks like a stored secret. */
export function expectNoSecrets(value: unknown, path = 'body'): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    expect(value.startsWith('scrypt$'), `${path} holds a password hash`).toBe(false);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => expectNoSecrets(v, `${path}[${i}]`));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      expect(/password_hash|totp_secret|token_hash/.test(key), `${path}.${key} must not be answered`).toBe(false);
      expectNoSecrets(v, `${path}.${key}`);
    }
  }
}

/** Platform journal lines read straight from the table. */
export async function journal(where: string, params: unknown[]): Promise<any[]> {
  return withOwner((db) => db.query(`SELECT * FROM platform_audit_log WHERE ${where} ORDER BY id`, params));
}
