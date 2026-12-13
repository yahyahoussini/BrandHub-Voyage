// The security fixes of 2026-12-13: proxy trust, host reading, back-office accounts held until they have their own
// password and an authenticator, one-time passwords never kept for replays, agency accounts held server-side until
// the temporary password is replaced, and broken database connections never handed to the next request.
import type { FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli-commands';
import { proxyTrust } from '../src/core/config';
import { createPlatformAdmin, requestHost } from '../src/core/console';
import { withOwner } from '../src/core/db';
import { carriesSecret } from '../src/core/http';
import { newTotpSecret, totpCode } from '../src/core/security';
import { CONSOLE, consoleSignIn, makeAdmin } from './console.fixtures';
import { TEST_PASSWORD, getApp, makeAgency, makeClient, signIn, uniq } from './helpers';

async function rawConsoleLogin(email: string, password: string, totp?: string) {
  const app = await getApp();
  const res = await app.inject({
    method: 'POST',
    url: `${CONSOLE}/auth/login`,
    headers: { 'x-requested-with': 'VoyageApp', 'content-type': 'application/json' },
    payload: JSON.stringify({ email, password, ...(totp ? { totp } : {}) }),
  });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

describe('proxy trust and host names', () => {
  it('reads TRUST_PROXY as a number of proxies, never as "trust anyone"', () => {
    expect(proxyTrust(undefined, true)).toBe(1);
    expect(proxyTrust(undefined, false)).toBe(false);
    expect(proxyTrust('', true)).toBe(1);
    for (const v of ['1', 'true', 'TRUE', 'yes', 'on']) expect(proxyTrust(v, false), v).toBe(1);
    for (const v of ['0', 'false', 'no', 'off']) expect(proxyTrust(v, true), v).toBe(false);
    expect(proxyTrust('2', false)).toBe(2);
    expect(proxyTrust('99', false)).toBe(10);
    expect(proxyTrust('10.0.0.1, 10.0.0.2', false)).toEqual(['10.0.0.1', '10.0.0.2']);
  });

  it('takes the host name the last proxy wrote, without the port', () => {
    const host = (hostname: string) => requestHost({ hostname } as FastifyRequest);
    expect(host('Voyage.BrandHubOS.cloud')).toBe('voyage.brandhubos.cloud');
    expect(host('voyage.brandhub.ma:443')).toBe('voyage.brandhub.ma');
    // A visitor who pre-fills X-Forwarded-Host gets their value first; the proxy's own comes last and wins.
    expect(host('voyage.brandhubos.cloud, voyage.brandhub.ma')).toBe('voyage.brandhub.ma');
  });

  it('believes a forwarded address only from the one proxy in front', async () => {
    const app = await getApp();
    // The test server trusts no proxy: X-Forwarded-For is ignored and the agencies' API answers as usual.
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { 'x-forwarded-for': '203.0.113.9' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('back office accounts', () => {
  it('holds an administrator without an authenticator until they link one', async () => {
    const email = `${uniq('nototp')}@example.test`;
    await withOwner((db) => createPlatformAdmin(db, { email, full_name: 'Sans Code', password: TEST_PASSWORD }));
    const api = await consoleSignIn(await getApp(), email);
    const me = await api.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.admin).toMatchObject({ email, totp_enabled: false, must_change_password: false, must_enrol_totp: true });
    for (const url of ['/stats', '/agencies', '/plans', '/admins', '/audit-log']) {
      const res = await api.get(url);
      expect(res.status, url).toBe(403);
      expect(res.body.error.code, url).toBe('totp_enrolment_required');
    }
    // Linking one is still possible, and opens the back office.
    const start = await api.post('/auth/totp/start');
    expect(start.status).toBe(200);
    expect((await api.post('/auth/totp/enable', { code: totpCode(start.body.secret) })).status).toBe(200);
    expect((await api.get('/auth/me')).body.admin).toMatchObject({ totp_enabled: true, must_enrol_totp: false });
    expect((await api.get('/stats')).status).toBe(200);
  });

  it('refuses the same password, clears the temporary one and ends the other sessions', async () => {
    const boss = await makeAdmin();
    const other = await consoleSignIn(boss.app, boss.email, TEST_PASSWORD, totpCode(boss.totpSecret));
    const same = await boss.api.post('/auth/change-password', { current_password: TEST_PASSWORD, new_password: TEST_PASSWORD });
    expect(same.status).toBe(400);
    expect(same.body.error.code).toBe('same_password');

    await withOwner((db) => db.exec('UPDATE platform_admin SET temporary_password_hash = password_hash WHERE id = $1', [boss.id]));
    expect((await boss.api.get('/auth/me')).body.admin.must_change_password).toBe(true);
    const changed = await boss.api.post('/auth/change-password', { current_password: TEST_PASSWORD, new_password: 'un-tout-autre-secret' });
    expect(changed.status).toBe(200);
    const stored = await withOwner((db) => db.one('SELECT temporary_password_hash FROM platform_admin WHERE id = $1', [boss.id]));
    expect(stored.temporary_password_hash).toBeNull();
    expect((await boss.api.get('/auth/me')).body.admin.must_change_password).toBe(false);
    expect((await other.get('/auth/me')).status).toBe(401);
  });

  it('answers an unknown e-mail exactly like a wrong password', async () => {
    const unknown = await rawConsoleLogin(`${uniq('nobody')}@example.test`, 'n-importe-quoi-123');
    const boss = await makeAdmin();
    const wrong = await rawConsoleLogin(boss.email, 'pas-le-bon-mot-de-passe');
    expect(unknown).toEqual(wrong);
    expect(unknown).toEqual({ status: 401, body: { error: { code: 'bad_credentials', message: 'Email or password is not right' } } });
  });

  it('create-admin on the command line gives a one-time password and asks for an authenticator', async () => {
    const email = `${uniq('cli')}@example.test`;
    const printed: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      printed.push(String(line));
    });
    try {
      expect(await runCli(['create-admin', email, 'Admin Ligne'])).toBe(0);
    } finally {
      spy.mockRestore();
    }
    const password = (printed.find((l) => l.startsWith('One-time password: ')) ?? '').replace('One-time password: ', '');
    expect(password).not.toBe('');
    const api = await consoleSignIn(await getApp(), email, password);
    expect((await api.get('/auth/me')).body.admin).toMatchObject({ must_change_password: true, must_enrol_totp: true });
    expect((await api.get('/stats')).body.error.code).toBe('password_change_required');
    const line = await withOwner((db) => db.one(`SELECT admin_id, detail FROM platform_audit_log WHERE action = 'admin.created' AND target_id = (SELECT id FROM platform_admin WHERE email = $1)`, [email]));
    expect(line).toEqual({ admin_id: null, detail: { by: 'command line' } });
  });

  it('asks for the code at sign-in once an authenticator is linked', async () => {
    const boss = await makeAdmin();
    expect((await rawConsoleLogin(boss.email, TEST_PASSWORD)).body.error.code).toBe('totp_required');
    expect((await rawConsoleLogin(boss.email, TEST_PASSWORD, '000000')).body.error.code).toMatch(/bad_totp|totp_required/);
    expect((await rawConsoleLogin(boss.email, TEST_PASSWORD, totpCode(boss.totpSecret))).status).toBe(200);
    expect(newTotpSecret()).not.toBe(boss.totpSecret);
  });
});

describe('agency accounts on a temporary password', () => {
  it('can only change the password, until they do', async () => {
    const a = await makeAgency();
    const email = `${uniq('temp')}@example.test`;
    const created = await a.api.post('/users', { email, full_name: 'Karima Ziani', roles: [] });
    expect(created.status).toBe(200);
    const temp = created.body.temporary_password as string;
    const user = await signIn(a.app, email, temp);

    expect((await user.get('/auth/me')).body.user.must_change_password).toBe(true);
    for (const url of ['/persons', '/bookings', '/users/directory', '/agency']) {
      const res = await user.get(url);
      expect(res.status, url).toBe(403);
      expect(res.body.error.code, url).toBe('password_change_required');
    }
    // Choosing a language is allowed, so the forced page shows in the right one.
    expect((await user.patch('/auth/me', { locale: 'ar' })).status).toBe(200);
    const same = await user.post('/auth/change-password', { current_password: temp, new_password: temp });
    expect(same.body.error.code).toBe('same_password');
    expect((await user.post('/auth/change-password', { current_password: temp, new_password: TEST_PASSWORD })).status).toBe(200);
    expect((await user.get('/auth/me')).body.user.must_change_password).toBe(false);
    expect((await user.get('/agency')).status).toBe(200);
  });
});

describe('idempotency and secrets', () => {
  it('spots an answer that carries a one-time password, at any depth', () => {
    expect(carriesSecret({ id: 'x', temporary_password: 'abcd-efgh' })).toBe(true);
    expect(carriesSecret({ owner: { temporary_password: 'abcd-efgh' } })).toBe(true);
    expect(carriesSecret([{ ok: true }, { password: 'x' }])).toBe(true);
    expect(carriesSecret({ id: 'x', temporary_password: null })).toBe(false);
    expect(carriesSecret({ id: 'x', must_change_password: true })).toBe(false);
    expect(carriesSecret(null)).toBe(false);
  });
});

describe('database connections', () => {
  it('drops a connection that died inside a transaction and keeps serving, without stopping the process', async () => {
    await expect(withOwner((db) => db.exec('SELECT pg_terminate_backend(pg_backend_pid())'))).rejects.toThrow();
    // Every later transaction gets a working connection.
    for (let i = 0; i < 12; i += 1) expect(await withOwner((db) => db.scalar<number>('SELECT 1'))).toBe(1);
    const anon = makeClient(await getApp());
    expect((await anon.get('/auth/me')).status).toBe(401);
  });
});
