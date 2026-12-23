// The door of the one back office for every BrandHub product: closed without its key, and through it an agency can be
// seen, opened, billed, suspended and let back in, by the back office's own rules, with a line in the journal.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { resetConfig } from '../src/core/config';
import { REFUSALS_PER_MINUTE } from '../src/modules/os-bridge/index';
import { expectNoSecrets, journal, makeAdmin, makeConsoleAgency, makePlan, platformDate } from './console.fixtures';
import { type ApiResponse, makePerson, makeAgency, signIn, uniq } from './helpers';

const KEY = 'test-key-of-the-shared-back-office-0123456789';
/** What Mida's client reads (server/bridge.ts in its repository), plus the three fields of the price. Nothing more may cross. */
const AGENCY_FIELDS = [
  'address', 'billing_period', 'bookings_count', 'city', 'created_at', 'email', 'ice', 'id', 'last_login_at', 'legal_name', 'phone', 'plan_code', 'plan_id', 'plan_name', 'slug', 'status',
  'subscription_currency', 'subscription_ends_on', 'subscription_id', 'subscription_price_minor', 'subscription_starts_on', 'subscription_status', 'suspended_reason', 'trade_name', 'users_count',
];

const opened: FastifyInstance[] = [];

async function appWith(settings: Record<string, string>): Promise<FastifyInstance> {
  const before = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  Object.assign(process.env, settings);
  resetConfig();
  try {
    const app = await buildApp();
    await app.ready();
    opened.push(app);
    return app;
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

async function ask(app: FastifyInstance, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = { authorization: `Bearer ${KEY}` }, remoteAddress = '198.51.100.7'): Promise<ApiResponse> {
  const res = await app.inject({
    method,
    url: `/os-api/v1/${path}`,
    remoteAddress,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    payload: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

let app: FastifyInstance;
beforeAll(async () => {
  app = await appWith({ OS_BRIDGE_KEY: KEY });
});
afterAll(async () => {
  resetConfig();
  await Promise.all(opened.map((one) => one.close()));
});

describe('the door', () => {
  it('does not exist without a key in the settings, and refuses to start with a short one', async () => {
    const closed = await appWith({ OS_BRIDGE_KEY: '' });
    expect((await ask(closed, 'GET', 'agencies')).status).toBe(404);
    await expect(appWith({ OS_BRIDGE_KEY: 'too-short' })).rejects.toThrow(/at least 32 characters/);
    resetConfig();
    app = await appWith({ OS_BRIDGE_KEY: KEY });
  });

  it('answers nobody without the exact key, and a browser session is not a key', async () => {
    const admin = await makeAdmin();
    const from = '198.51.100.20';
    for (const headers of [{}, { authorization: `Bearer ${KEY}x` }, { authorization: `Bearer ${KEY.slice(0, -1)}` }, { authorization: `Basic ${KEY}` }, { authorization: KEY }, { cookie: admin.api.cookie }]) {
      const res = await ask(app, 'GET', 'agencies', undefined, headers as Record<string, string>, from);
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toContain('items');
    }
  });

  it('stops answering an address that keeps trying keys, and goes on for the others', async () => {
    const from = '198.51.100.21';
    for (let n = 0; n < REFUSALS_PER_MINUTE; n++) expect((await ask(app, 'GET', 'agencies', undefined, { authorization: 'Bearer wrong' }, from)).status).toBe(401);
    expect((await ask(app, 'GET', 'agencies', undefined, { authorization: `Bearer ${KEY}` }, from)).status).toBe(429);
    expect((await ask(app, 'GET', 'agencies')).status).toBe(200);
  });

  it('exists only on the back office host and for the listed addresses', async () => {
    const strict = await appWith({ OS_BRIDGE_KEY: KEY, OS_BRIDGE_ALLOWED_IPS: '198.51.100.7', CONSOLE_HOST: 'office.example.test' });
    const onHost = { authorization: `Bearer ${KEY}`, host: 'office.example.test' };
    expect((await ask(strict, 'GET', 'agencies', undefined, onHost)).status).toBe(200);
    expect((await ask(strict, 'GET', 'agencies', undefined, onHost, '198.51.100.8')).status).toBe(404);
    expect((await ask(strict, 'GET', 'agencies', undefined, { ...onHost, host: 'agency.example.test' })).status).toBe(404);
    resetConfig();
    app = await appWith({ OS_BRIDGE_KEY: KEY });
  });

  it('has no way to close an agency, reset a password, or read what belongs to an agency', async () => {
    const id = (await makeAgency()).agencyId;
    for (const [method, path] of [
      ['POST', `agencies/${id}/close`],
      ['POST', `agencies/${id}/reset-owner-password`],
      ['PATCH', `agencies/${id}`],
      ['DELETE', `agencies/${id}`],
      ['GET', 'admins'],
      ['GET', 'audit-log'],
      ['GET', 'persons'],
      ['GET', 'bookings'],
    ] as const) {
      expect((await ask(app, method, path, method === 'GET' ? undefined : { reason: 'Essai' })).status, `${method} ${path}`).toBe(404);
    }
  });
});

describe('agencies, seen from the one back office', () => {
  it('gives the account, its plan and its counts, page by page, and nothing of its customers', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { name: 'Formule Atlas', price_minor: 49900 });
    const made = await makeConsoleAgency(admin, { plan_id: plan.id, trial_days: 10 });
    const one = await ask(app, 'GET', `agencies/${made.id}`);
    expect(one.status).toBe(200);
    expect(Object.keys(one.body).sort()).toEqual(AGENCY_FIELDS);
    expect(one.body).toMatchObject({ trade_name: 'Atlas Horizons', status: 'trial', plan_name: 'Formule Atlas', subscription_status: 'trial', billing_period: 'month', subscription_price_minor: 49900, subscription_currency: 'MAD', users_count: 1, bookings_count: 0 });

    const a = await makeAgency();
    const person = await makePerson(a, { last_name: uniq('Secret') });
    const seen = new Map<string, unknown>();
    let total = 0;
    for (let offset = 0; offset === 0 || offset < total; offset += 40) {
      const page = await ask(app, 'GET', `agencies?limit=40&offset=${offset}`);
      expect(page.status).toBe(200);
      total = page.body.total;
      expectNoSecrets(page.body);
      expect(JSON.stringify(page.body)).not.toContain(person.last_name);
      for (const item of page.body.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.set(item.id, item);
      }
    }
    expect(seen.size).toBe(total);
    expect(seen.has(a.agencyId) && seen.has(made.id)).toBe(true);
    expect((await ask(app, 'GET', 'agencies?limit=0')).status).toBe(400);
    expect((await ask(app, 'GET', 'agencies/not-an-id')).status).toBe(400);
  });

  it('suspends an agency at once and lets it back in, with the name of the door in the journal', async () => {
    const a = await makeAgency();
    expect((await ask(app, 'POST', `agencies/${a.agencyId}/suspend`, {})).status).toBe(400);
    const suspended = await ask(app, 'POST', `agencies/${a.agencyId}/suspend`, { reason: 'Deux échéances impayées' });
    expect(suspended.status).toBe(200);
    expect(suspended.body).toMatchObject({ id: a.agencyId, status: 'suspended', suspended_reason: 'Deux échéances impayées' });
    expect((await a.api.get('/auth/me')).status).toBe(401);
    await expect(signIn(a.app, a.ownerEmail)).rejects.toThrow();
    expect((await ask(app, 'POST', `agencies/${a.agencyId}/suspend`, { reason: 'Encore' })).body.error.code).toBe('bad_status');

    const back = await ask(app, 'POST', `agencies/${a.agencyId}/reactivate`, {});
    expect(back.body).toMatchObject({ id: a.agencyId, status: 'active', suspended_reason: null });
    expect((await (await signIn(a.app, a.ownerEmail)).get('/auth/me')).status).toBe(200);

    const lines = await journal(`target_id = $1`, [a.agencyId]);
    expect(lines.map((l: any) => l.action).sort()).toEqual(['agency.reactivated', 'agency.suspended']);
    for (const line of lines) expect(line).toMatchObject({ admin_id: null, ip: '198.51.100.7', detail: { by: 'BrandHub OS' } });
  });

  it('opens an agency whose owner signs in with the one-time password, and bills it', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { price_minor: 30000 });
    const retired = await makePlan(admin, { is_active: false });
    const plans = await ask(app, 'GET', 'plans');
    expect(plans.body.items.map((p: any) => p.id)).toContain(plan.id);
    expect(plans.body.items.map((p: any) => p.id)).not.toContain(retired.id);

    const form = { slug: uniq('os-'), legal_name: 'Rif Évasion SARL', trade_name: 'Rif Évasion', city: 'Tétouan', owner_email: `${uniq('os')}@example.test`, owner_full_name: 'Salma Idrissi', plan_id: plan.id, trial_days: 14 };
    const made = await ask(app, 'POST', 'agencies', form);
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ slug: form.slug, status: 'trial', plan_code: plan.code, owner: { email: form.owner_email, must_change_password: true } });
    expect((await (await signIn(app, form.owner_email, made.body.temporary_password)).get('/auth/me')).status).toBe(200);
    expect(JSON.stringify(await journal('target_id = $1', [made.body.id]))).not.toContain(made.body.temporary_password);
    // Asked twice (the answer was lost on the way): refused, not opened twice.
    expect((await ask(app, 'POST', 'agencies', form)).status).toBe(409);

    const period = await ask(app, 'POST', `agencies/${made.body.id}/subscriptions`, { plan_id: plan.id, starts_on: await platformDate(), ends_on: await platformDate(29), price_minor: 25000 });
    expect(period.status).toBe(200);
    expect(period.body).toMatchObject({ status: 'active', price_minor: 25000, agency_activated: true });
    expect((await ask(app, 'GET', `agencies/${made.body.id}`)).body).toMatchObject({ status: 'active', subscription_status: 'active', subscription_price_minor: 25000 });

    const late = await ask(app, 'PATCH', `subscriptions/${period.body.id}`, { status: 'past_due' });
    expect(late.body).toMatchObject({ id: period.body.id, status: 'past_due' });
    const history = await ask(app, 'GET', `agencies/${made.body.id}/subscriptions`);
    expect(history.body.total).toBe(2);
    expect(history.body.items.map((s: any) => s.status).sort()).toEqual(['cancelled', 'past_due']);
    expect((await ask(app, 'PATCH', `subscriptions/${period.body.id}`, { agency_id: made.body.id })).status).toBe(400);
  });

  it('ends a trial when asked', async () => {
    const made = await makeConsoleAgency(await makeAdmin());
    expect((await ask(app, 'POST', `agencies/${made.id}/activate`, {})).body.status).toBe('active');
    expect((await ask(app, 'POST', `agencies/${made.id}/activate`, {})).body.error.code).toBe('bad_status');
  });
});
