// The password at every launch: the cookie alone, without the key given when the password was typed, opens nothing.
import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { sha256, totpCode } from '../src/core/security';
import { CONSOLE, makeAdmin } from './console.fixtures';
import { type ApiResponse, TEST_PASSWORD, getApp, makeAgency } from './helpers';

const NEW = { 'x-voyage-launch': 'new' };

async function send(prefix: string, method: 'GET' | 'POST', url: string, cookie: string, headers: Record<string, string> = {}, body?: unknown): Promise<ApiResponse & { cookie: string }> {
  const res = await (await getApp()).inject({
    method,
    url: `${prefix}${url}`,
    headers: { 'x-requested-with': 'VoyageApp', ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...headers },
    payload: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  return { status: res.statusCode, body: JSON.parse(res.body), cookie: String([res.headers['set-cookie']].flat()[0] ?? '') };
}

const DOORS = [
  {
    name: "agencies' application",
    prefix: '/api',
    table: 'user_session',
    me: '/auth/me',
    open: async () => {
      const a = await makeAgency();
      return { email: a.ownerEmail };
    },
  },
  {
    name: 'back office',
    prefix: CONSOLE,
    table: 'platform_session',
    me: '/agencies',
    open: async () => {
      const admin = await makeAdmin();
      return { email: admin.email, totp: totpCode(admin.totpSecret) };
    },
  },
] as const;

describe.each(DOORS)('launch key, $name', ({ prefix, table, me, open }) => {
  it('is given with the password, asked on every request, and never kept readable', async () => {
    const who = await open();
    const signedIn = await send(prefix, 'POST', '/auth/login', '', NEW, { ...who, password: TEST_PASSWORD });
    expect(signedIn.status).toBe(200);
    const key = signedIn.body.launch_key as string;
    expect(key.length).toBeGreaterThanOrEqual(32);
    // The browser drops the cookie when it closes.
    expect(signedIn.cookie).not.toMatch(/max-age|expires/i);
    const cookie = signedIn.cookie.split(';')[0] as string;

    expect((await send(prefix, 'GET', me, cookie, { 'x-voyage-launch': key })).status).toBe(200);
    for (const headers of [{}, { 'x-voyage-launch': 'new' }, { 'x-voyage-launch': `${key}x` }]) {
      const res = await send(prefix, 'GET', me, cookie, headers as Record<string, string>);
      expect(res.status).toBe(423);
      expect(res.body.error).toMatchObject({ code: 'session_locked', details: { launch: true } });
    }
    const stored = await withOwner((db) => db.query(`SELECT launch_hash FROM ${table} WHERE launch_hash = $1`, [sha256(key)]));
    expect(stored).toHaveLength(1);
  });

  it('the password gives a new key and the one before stops working; a wrong password gives none', async () => {
    const who = await open();
    const signedIn = await send(prefix, 'POST', '/auth/login', '', NEW, { ...who, password: TEST_PASSWORD });
    const cookie = signedIn.cookie.split(';')[0] as string;
    const wrong = await send(prefix, 'POST', '/auth/unlock', cookie, NEW, { password: 'not-the-password' });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect(wrong.body.launch_key).toBeUndefined();

    const again = await send(prefix, 'POST', '/auth/unlock', cookie, NEW, { password: TEST_PASSWORD });
    expect(again.status).toBe(200);
    expect(again.body.launch_key).not.toBe(signedIn.body.launch_key);
    expect((await send(prefix, 'GET', me, cookie, { 'x-voyage-launch': again.body.launch_key })).status).toBe(200);
    expect((await send(prefix, 'GET', me, cookie, { 'x-voyage-launch': signedIn.body.launch_key })).status).toBe(423);
  });
});
