import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { totpCode } from '../src/core/security';
import { deactivateAdmin } from '../src/modules/console/admins';
import { type Client, uniq } from './helpers';
import { CONSOLE, callEndpoint, consoleSignIn, expectNoSecrets, journal, makeAdmin, makeConsoleAgency, makePlan, moduleEndpoints } from './console.fixtures';

const NOWHERE = '00000000-0000-4000-8000-000000000000';
const TEMP_PASSWORD = /^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/;
const ADMIN_KEYS = ['created_at', 'email', 'full_name', 'id', 'is_active', 'last_login_at', 'must_change_password', 'must_enrol_totp', 'totp_enabled', 'updated_at'];
/** Reading endpoints of the module, to check that an administrator is let in again. */
const WORK = ['/stats', '/agencies', '/plans', '/subscriptions', '/admins', '/audit-log'];

async function tryConsoleLogin(app: any, email: string, password: string, totp?: string) {
  const res = await app.inject({
    method: 'POST',
    url: `${CONSOLE}/auth/login`,
    headers: { 'x-requested-with': 'VoyageApp', 'content-type': 'application/json' },
    payload: JSON.stringify({ email, password, ...(totp ? { totp } : {}) }),
  });
  return { status: res.statusCode as number, body: JSON.parse(res.body) };
}

/** Links an authenticator through core's two steps and returns its secret. */
async function enrolTotp(client: Client): Promise<string> {
  const start = await client.post('/auth/totp/start');
  expect(start.status).toBe(200);
  const done = await client.post('/auth/totp/enable', { code: totpCode(start.body.secret) });
  expect(done.status).toBe(200);
  return start.body.secret as string;
}

/** Every endpoint of the module but the caller's own account refuses with `code`; `id` is a real administrator they could harm. */
async function expectHeld(client: Client, code: string, id: string): Promise<void> {
  for (const endpoint of moduleEndpoints(id)) {
    const res = await callEndpoint(client, endpoint);
    const what = `${endpoint[0]} ${endpoint[1]}`;
    if (endpoint[1] === '/admins/me') {
      expect(res.status, what).toBe(200);
      continue;
    }
    expect(res.status, what).toBe(403);
    expect(res.body.error.code, what).toBe(code);
  }
}

describe('console: administrators', () => {
  it('lists administrators, marks the caller, and answers the caller alone on /admins/me', async () => {
    const boss = await makeAdmin('Hind Berrada');
    const colleague = await makeAdmin('Omar Chraibi');

    const me = await boss.api.get('/admins/me');
    expect(me.status).toBe(200);
    expect(Object.keys(me.body).sort()).toEqual(ADMIN_KEYS);
    expect(me.body).toMatchObject({ id: boss.id, email: boss.email, full_name: 'Hind Berrada', totp_enabled: true, is_active: true, must_change_password: false, must_enrol_totp: false });
    expect(typeof me.body.last_login_at).toBe('string');

    const list = await boss.api.get(`/admins?q=${boss.email}`);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ id: boss.id, is_self: true }] });
    expect(Object.keys(list.body.items[0]).sort()).toEqual([...ADMIN_KEYS, 'is_self'].sort());
    const other = await boss.api.get(`/admins?q=${encodeURIComponent('omar chraibi')}&limit=500`);
    expect(other.body.items.find((a: any) => a.id === colleague.id)).toMatchObject({ email: colleague.email, is_self: false });
    const everyone = await boss.api.get('/admins?limit=500&is_active=true');
    expect(everyone.body.items.map((a: any) => a.id)).toEqual(expect.arrayContaining([boss.id, colleague.id]));
    expect(everyone.body.items.every((a: any) => a.is_active)).toBe(true);
    expect((await boss.api.get(`/admins?q=${boss.email}&is_active=false`)).body.total).toBe(0);
    expectNoSecrets(everyone.body);
  });

  it('creates an administrator whose one-time password must be replaced before any work', async () => {
    const boss = await makeAdmin();
    const email = `${uniq('nadia')}@example.test`;
    const res = await boss.api.post('/admins', { email: email.toUpperCase(), full_name: 'Nadia Lahlou' });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([...ADMIN_KEYS, 'temporary_password'].sort());
    expect(res.body).toMatchObject({ email, full_name: 'Nadia Lahlou', totp_enabled: false, is_active: true, last_login_at: null, must_change_password: true, must_enrol_totp: true });
    expect(res.body.temporary_password).toMatch(TEMP_PASSWORD);
    expectNoSecrets(res.body);
    const stored = await withOwner((db) => db.one('SELECT password_hash, temporary_password_hash FROM platform_admin WHERE id = $1', [res.body.id]));
    expect(stored.password_hash.startsWith('scrypt$')).toBe(true);
    expect(stored.temporary_password_hash).toBe(stored.password_hash);
    const [line] = await journal(`action = 'admin.created' AND target_id = $1`, [res.body.id]);
    expect(line).toMatchObject({ admin_id: boss.id, target_type: 'platform_admin', detail: { email, full_name: 'Nadia Lahlou' } });
    expect(await withOwner((db) => db.scalar<number>(`SELECT count(*)::int FROM platform_audit_log WHERE detail::text LIKE '%' || $1 || '%'`, [res.body.temporary_password]))).toBe(0);

    const again = await boss.api.post('/admins', { email, full_name: 'Nadia Lahlou' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('conflict');
    for (const bad of [{ email: 'nadia', full_name: 'Nadia Lahlou' }, { email: `${uniq('x')}@example.test`, full_name: 'N' }, { email: `${uniq('x')}@example.test` }, { email: `${uniq('x')}@example.test`, full_name: 'Nadia Lahlou', password: 'choose-my-own-password' }]) {
      expect((await boss.api.post('/admins', bad)).status, JSON.stringify(bad)).toBe(400);
    }

    // The newcomer gets in, sees their own account, and nothing else until they have chosen a password.
    const newcomer = await consoleSignIn(boss.app, email, res.body.temporary_password);
    expect((await newcomer.get('/auth/me')).status).toBe(200);
    expect((await newcomer.get('/admins/me')).body).toMatchObject({ id: res.body.id, must_change_password: true, must_enrol_totp: true });
    await expectHeld(newcomer, 'password_change_required', boss.id);
    // None of those calls did anything: the colleague they aimed at is untouched, and they wrote no journal line.
    expect((await boss.api.get('/admins/me')).body).toMatchObject({ is_active: true, must_change_password: false, must_enrol_totp: false });
    expect((await journal('admin_id = $1', [res.body.id])).map((l) => l.action)).toEqual(['admin.login']);

    const changed = await newcomer.post('/auth/change-password', { current_password: res.body.temporary_password, new_password: 'un-mot-de-passe-choisi' });
    expect(changed.status).toBe(200);
    expect((await newcomer.get('/admins/me')).body.must_change_password).toBe(false);
    // Then the authenticator: no administrator works on a password alone.
    await expectHeld(newcomer, 'totp_enrolment_required', boss.id);
    await enrolTotp(newcomer);
    for (const url of WORK) expect((await newcomer.get(url)).status, url).toBe(200);
    expect((await boss.api.get(`/admins?q=${email}`)).body.items[0]).toMatchObject({ must_change_password: false, is_self: false });
  });

  it('deactivates a colleague (signed out, sign-in refused) and reactivates them, never oneself', async () => {
    const boss = await makeAdmin();
    const colleague = await makeAdmin('Reda Alaoui');

    const self = await boss.api.post(`/admins/${boss.id}/deactivate`);
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('not_yourself');

    const off = await boss.api.post(`/admins/${colleague.id}/deactivate`);
    expect(off.status).toBe(200);
    expect(Object.keys(off.body).sort()).toEqual(ADMIN_KEYS);
    expect(off.body).toMatchObject({ id: colleague.id, is_active: false });
    expect((await colleague.api.get('/admins/me')).status).toBe(401);
    expect((await colleague.api.get('/auth/me')).status).toBe(401);
    expect((await colleague.api.get('/agencies')).status).toBe(401);
    const refused = await tryConsoleLogin(boss.app, colleague.email, colleague.password);
    expect(refused.status).toBe(401);
    expect(refused.body.error.code).toBe('bad_credentials');
    expect(await withOwner((db) => db.scalar<number>('SELECT count(*)::int FROM platform_session WHERE admin_id = $1 AND revoked_at IS NULL', [colleague.id]))).toBe(0);
    expect((await boss.api.get(`/admins?q=${colleague.email}&is_active=false`)).body.total).toBe(1);

    const twice = await boss.api.post(`/admins/${colleague.id}/deactivate`);
    expect(twice.status).toBe(422);
    expect(twice.body.error.code).toBe('bad_status');
    // Nothing is handed to an account that is switched off.
    for (const verb of ['reset-password', 'reset-totp']) {
      const res = await boss.api.post(`/admins/${colleague.id}/${verb}`);
      expect(res.status, verb).toBe(422);
      expect(res.body.error.code, verb).toBe('admin_inactive');
    }

    const on = await boss.api.post(`/admins/${colleague.id}/reactivate`);
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ id: colleague.id, is_active: true });
    const onTwice = await boss.api.post(`/admins/${colleague.id}/reactivate`);
    expect(onTwice.status).toBe(422);
    expect(onTwice.body.error.code).toBe('bad_status');
    // The sessions ended at deactivation stay ended; the password still works.
    expect((await colleague.api.get('/admins/me')).status).toBe(401);
    const back = await consoleSignIn(boss.app, colleague.email, colleague.password, totpCode(colleague.totpSecret));
    expect((await back.get('/stats')).status).toBe(200);

    for (const verb of ['deactivate', 'reactivate', 'reset-password', 'reset-totp']) {
      expect((await boss.api.post(`/admins/${NOWHERE}/${verb}`)).status, verb).toBe(404);
      expect((await boss.api.post(`/admins/not-an-id/${verb}`)).status, verb).toBe(400);
    }
    const lines = await journal(`target_type = 'platform_admin' AND target_id = $1 AND admin_id = $2`, [colleague.id, boss.id]);
    expect(lines.map((l) => l.action)).toEqual(['admin.deactivated', 'admin.reactivated']);
    expect(lines[0].detail).toEqual({ email: colleague.email, sessions_revoked: 1 });
  });

  it('never deactivates the last active administrator', async () => {
    const boss = await makeAdmin();
    const colleague = await makeAdmin();
    // The case the rule exists for: the caller was switched off between signing in and acting, and nobody else is left.
    // Other test files create administrators too, so the situation is built inside a transaction that is rolled back.
    const attempt = withOwner(async (db) => {
      // No administrator is added by another test file while this one counts them.
      await db.exec('LOCK TABLE platform_admin IN SHARE ROW EXCLUSIVE MODE');
      await db.exec('UPDATE platform_admin SET is_active = false WHERE id <> $1', [colleague.id]);
      return deactivateAdmin(db, colleague.id, boss.id);
    });
    await expect(attempt).rejects.toMatchObject({ status: 422, code: 'last_admin' });
    await expect(withOwner((db) => deactivateAdmin(db, boss.id, boss.id))).rejects.toMatchObject({ status: 422, code: 'not_yourself' });
    await expect(withOwner((db) => deactivateAdmin(db, NOWHERE, boss.id))).rejects.toMatchObject({ status: 404 });

    // Nothing of the above was kept.
    const both = await withOwner((db) => db.query('SELECT id FROM platform_admin WHERE id = ANY($1::uuid[]) AND is_active', [[boss.id, colleague.id]]));
    expect(both).toHaveLength(2);
    expect((await colleague.api.get('/admins/me')).status).toBe(200);
    // With someone else still active the same call goes through.
    expect(await withOwner((db) => deactivateAdmin(db, colleague.id, boss.id))).toEqual({ sessions_revoked: 1 });
    expect((await colleague.api.get('/admins/me')).status).toBe(401);
  });

  it("resets a colleague's password: one-time, signed out, held until replaced", async () => {
    const boss = await makeAdmin();
    const colleague = await makeAdmin('Imane Kettani');

    const self = await boss.api.post(`/admins/${boss.id}/reset-password`);
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('not_yourself');

    const res = await boss.api.post(`/admins/${colleague.id}/reset-password`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([...ADMIN_KEYS, 'temporary_password'].sort());
    expect(res.body).toMatchObject({ id: colleague.id, must_change_password: true });
    expect(res.body.temporary_password).toMatch(TEMP_PASSWORD);
    expectNoSecrets(res.body);
    const [line] = await journal(`action = 'admin.password_reset' AND target_id = $1`, [colleague.id]);
    expect(line).toMatchObject({ admin_id: boss.id, detail: { email: colleague.email, sessions_revoked: 1 } });
    expect(JSON.stringify(line.detail)).not.toContain(res.body.temporary_password);

    expect((await colleague.api.get('/admins/me')).status).toBe(401);
    expect((await tryConsoleLogin(boss.app, colleague.email, colleague.password)).status).toBe(401);
    // The authenticator is untouched by a password reset: the code is still asked.
    const fresh = await consoleSignIn(boss.app, colleague.email, res.body.temporary_password, totpCode(colleague.totpSecret));
    await expectHeld(fresh, 'password_change_required', boss.id);
    expect((await fresh.post('/auth/change-password', { current_password: res.body.temporary_password, new_password: 'encore-un-autre-secret' })).status).toBe(200);
    expect((await fresh.get('/stats')).status).toBe(200);
  });

  it("resets a colleague's authenticator: they must link one again before any work", async () => {
    const boss = await makeAdmin();
    const colleague = await makeAdmin('Mehdi Fassi');
    const firstSecret = colleague.totpSecret;
    expect((await colleague.api.get('/admins/me')).body).toMatchObject({ totp_enabled: true, must_enrol_totp: false });
    expect((await colleague.api.get('/stats')).status).toBe(200);

    const self = await boss.api.post(`/admins/${boss.id}/reset-totp`);
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('not_yourself');

    const res = await boss.api.post(`/admins/${colleague.id}/reset-totp`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(ADMIN_KEYS);
    expect(res.body).toMatchObject({ id: colleague.id, totp_enabled: false, must_enrol_totp: true, must_change_password: false });
    expect(JSON.stringify(res.body)).not.toContain(firstSecret);
    expect(await withOwner((db) => db.one('SELECT totp_secret, totp_enabled, must_enrol_totp FROM platform_admin WHERE id = $1', [colleague.id]))).toEqual({ totp_secret: null, totp_enabled: false, must_enrol_totp: true });
    const [line] = await journal(`action = 'admin.totp_reset' AND target_id = $1`, [colleague.id]);
    expect(line).toMatchObject({ admin_id: boss.id, detail: { email: colleague.email, was_enabled: true, sessions_revoked: 1 } });
    expect(JSON.stringify(line.detail)).not.toContain(firstSecret);
    expect((await colleague.api.get('/admins/me')).status).toBe(401);

    // Next sign-in: the password alone opens a session that can do one thing here, link an authenticator again.
    const fresh = await consoleSignIn(boss.app, colleague.email, colleague.password);
    expect((await fresh.get('/admins/me')).body).toMatchObject({ totp_enabled: false, must_enrol_totp: true });
    await expectHeld(fresh, 'totp_enrolment_required', boss.id);
    expect((await boss.api.get('/admins/me')).body).toMatchObject({ is_active: true, must_change_password: false, must_enrol_totp: false });

    const secondSecret = await enrolTotp(fresh);
    expect(secondSecret).not.toBe(firstSecret);
    expect((await fresh.get('/admins/me')).body).toMatchObject({ totp_enabled: true, must_enrol_totp: false });
    for (const url of WORK) expect((await fresh.get(url)).status, url).toBe(200);
    // From now on the code is asked again at sign-in.
    const noCode = await tryConsoleLogin(boss.app, colleague.email, colleague.password);
    expect(noCode.status).toBe(401);
    expect(noCode.body.error.code).toBe('totp_required');
    const withCode = await consoleSignIn(boss.app, colleague.email, colleague.password, totpCode(secondSecret));
    expect((await withCode.get('/stats')).status).toBe(200);
  });

  it('asks for the password first, then the authenticator, when a colleague reset both', async () => {
    const boss = await makeAdmin();
    const colleague = await makeAdmin();
    const totp = await boss.api.post(`/admins/${colleague.id}/reset-totp`);
    expect(totp.body).toMatchObject({ totp_enabled: false, must_enrol_totp: true });
    expect((await journal(`action = 'admin.totp_reset' AND target_id = $1`, [colleague.id]))[0].detail).toMatchObject({ was_enabled: true });
    const pwd = await boss.api.post(`/admins/${colleague.id}/reset-password`);
    expect(pwd.body).toMatchObject({ must_change_password: true, must_enrol_totp: true });

    const fresh = await consoleSignIn(boss.app, colleague.email, pwd.body.temporary_password);
    expect((await fresh.get('/admins/me')).body).toMatchObject({ must_change_password: true, must_enrol_totp: true });
    await expectHeld(fresh, 'password_change_required', boss.id);
    expect((await fresh.post('/auth/change-password', { current_password: pwd.body.temporary_password, new_password: 'mon-nouveau-mot-de-passe' })).status).toBe(200);
    await expectHeld(fresh, 'totp_enrolment_required', boss.id);
    await enrolTotp(fresh);
    expect((await fresh.get('/admins/me')).body).toMatchObject({ must_change_password: false, must_enrol_totp: false, totp_enabled: true });
    expect((await fresh.get('/stats')).status).toBe(200);
  });

  it('never answers a password hash, an authenticator secret or a session token', async () => {
    const boss = await makeAdmin();
    const secret = boss.totpSecret;
    const plan = await makePlan(boss);
    const agency = await makeConsoleAgency(boss, { plan_id: plan.id });
    const colleague = await boss.api.post('/admins', { email: `${uniq('sara')}@example.test`, full_name: 'Sara Idrissi' });
    await boss.api.post(`/admins/${colleague.body.id}/reset-password`);
    await boss.api.post(`/agencies/${agency.id}/reset-owner-password`);
    const token = boss.api.cookie.split('=')[1] as string;

    for (const url of [
      '/admins/me',
      '/admins?limit=500',
      '/agencies?limit=500',
      `/agencies/${agency.id}`,
      `/agencies/${agency.id}/usage`,
      '/plans?limit=500',
      `/plans/${plan.id}`,
      '/subscriptions?limit=500',
      `/subscriptions/${agency.subscription_id}`,
      '/audit-log?limit=500',
      `/audit-log?agency_id=${agency.id}`,
      `/audit-log?admin_id=${boss.id}`,
      '/stats',
    ]) {
      const res = await boss.api.get(url);
      expect(res.status, url).toBe(200);
      expectNoSecrets(res.body, url);
      const text = JSON.stringify(res.body);
      expect(text.includes('scrypt$'), `${url} holds a password hash`).toBe(false);
      expect(text.includes(secret), `${url} holds an authenticator secret`).toBe(false);
      expect(text.includes(token), `${url} holds a session token`).toBe(false);
    }
  });
});
