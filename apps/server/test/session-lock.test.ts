// Quick lock: a session that is locked answers nothing until the password is typed again, in the agencies'
// application and in the back office alike.
import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { UNLOCK_TRIES } from '../src/core/auth';
import { CONSOLE_IDLE_LOCK_MINUTES, CONSOLE_UNLOCK_TRIES } from '../src/core/console';
import { makeAgency, makeClient, makePerson, signIn } from './helpers';
import { journal as consoleJournal, makeAdmin } from './console.fixtures';

async function agencyJournal(agencyId: string, like = 'auth.%'): Promise<Array<{ action: string; summary: string | null; detail: any }>> {
  return withOwner((db) => db.query('SELECT action, summary, detail FROM audit_log WHERE agency_id = $1 AND action LIKE $2 ORDER BY at, id', [agencyId, like]));
}

/** Moves the session's "last seen" back, as if nobody had used it for that long. */
async function quietFor(table: 'user_session' | 'platform_session', ownerColumn: string, ownerId: string, minutes: number): Promise<void> {
  await withOwner((db) => db.exec(`UPDATE ${table} SET last_seen_at = now() - make_interval(mins => $2) WHERE ${ownerColumn} = $1`, [ownerId, minutes]));
}

describe("quick lock, agencies' application", () => {
  it('a locked session answers nothing, whatever is asked, until the password is typed', async () => {
    const a = await makeAgency();
    const person = await makePerson(a);
    expect((await a.api.get(`/persons/${person.id}`)).status).toBe(200);

    const locked = await a.api.post('/auth/lock');
    expect(locked.status).toBe(200);

    // Nothing about the person, the agency or its records leaves the server.
    for (const res of [
      await a.api.get('/auth/me'),
      await a.api.get(`/persons/${person.id}`),
      await a.api.get('/persons'),
      await a.api.get('/agency'),
      await a.api.post('/persons', { first_name: 'X', last_name: 'Y' }),
      await a.api.post('/auth/alive'),
      await a.api.post('/auth/change-password', { current_password: a.password, new_password: 'another-long-password' }),
    ]) {
      expect(res.status).toBe(423);
      expect(res.body).toEqual({ error: { code: 'session_locked', message: expect.any(String) } });
    }

    // Locking twice changes nothing.
    expect((await a.api.post('/auth/lock')).status).toBe(200);

    const opened = await a.api.post('/auth/unlock', { password: a.password });
    expect(opened.status).toBe(200);
    expect((await a.api.get('/auth/me')).status).toBe(200);
    expect((await a.api.get(`/persons/${person.id}`)).status).toBe(200);

    const lines = await agencyJournal(a.agencyId);
    expect(lines.map((l) => l.action)).toEqual(['auth.login', 'auth.locked', 'auth.unlocked']);
    expect(lines[1]?.detail).toEqual({ reason: 'manual' });
  });

  it('a wrong password is refused, counted and written down; the last one ends the session', async () => {
    const a = await makeAgency();
    await a.api.post('/auth/lock');

    for (let tries = 1; tries < UNLOCK_TRIES; tries++) {
      const wrong = await a.api.post('/auth/unlock', { password: 'not-the-password' });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.code).toBe('bad_credentials');
      expect(wrong.body.error.details).toEqual({ tries_left: UNLOCK_TRIES - tries });
      expect((await a.api.get('/auth/me')).status).toBe(423);
    }
    const last = await a.api.post('/auth/unlock', { password: 'not-the-password' });
    expect(last.status).toBe(401);
    expect(last.body.error.code).toBe('session_ended');

    // Even the right password no longer opens it: the session is over.
    expect((await a.api.post('/auth/unlock', { password: a.password })).status).toBe(401);
    expect((await a.api.get('/auth/me')).status).toBe(401);

    const lines = await agencyJournal(a.agencyId);
    expect(lines.map((l) => l.action)).toEqual(['auth.login', 'auth.locked', ...Array(UNLOCK_TRIES - 1).fill('auth.unlock_failed'), 'auth.lock_ended']);
    expect(lines.at(-1)?.detail).toEqual({ failures: UNLOCK_TRIES });

    // The person signs in again in full; the wrong passwords counted against the sign-in too.
    const again = await signIn(a.app, a.ownerEmail);
    expect((await again.get('/auth/me')).status).toBe(200);
  });

  it('a right password clears the count of wrong ones', async () => {
    const a = await makeAgency();
    await a.api.post('/auth/lock');
    await a.api.post('/auth/unlock', { password: 'not-the-password' });
    expect((await a.api.post('/auth/unlock', { password: a.password })).status).toBe(200);
    await a.api.post('/auth/lock');
    const wrong = await a.api.post('/auth/unlock', { password: 'not-the-password' });
    expect(wrong.body.error.details).toEqual({ tries_left: UNLOCK_TRIES - 1 });
  });

  it('asks for the password even when the server does not hold the session as locked', async () => {
    const a = await makeAgency();
    const wrong = await a.api.post('/auth/unlock', { password: 'not-the-password' });
    expect(wrong.status).toBe(400);
    expect((await a.api.post('/auth/unlock', { password: a.password })).status).toBe(200);
    // Nothing was locked, so nothing says "unlocked".
    expect((await agencyJournal(a.agencyId)).map((l) => l.action)).toEqual(['auth.login', 'auth.unlock_failed']);
  });

  it('locks only the session that asked: another device of the same person keeps working', async () => {
    const a = await makeAgency();
    const phone = await signIn(a.app, a.ownerEmail);
    await a.api.post('/auth/lock');
    expect((await a.api.get('/auth/me')).status).toBe(423);
    expect((await phone.get('/auth/me')).status).toBe(200);
  });

  it('needs a session, the application header and a password', async () => {
    const a = await makeAgency();
    const anon = makeClient(a.app);
    expect((await anon.post('/auth/lock')).status).toBe(401);
    expect((await anon.post('/auth/unlock', { password: 'x' })).status).toBe(401);
    expect((await anon.post('/auth/alive')).status).toBe(401);
    expect((await a.api.post('/auth/unlock', {})).status).toBe(400);
    expect((await a.api.post('/auth/lock', { reason: 'because' })).status).toBe(400);
    const noHeader = await a.app.inject({ method: 'POST', url: '/api/auth/lock', headers: { cookie: a.api.cookie, 'content-type': 'application/json' }, payload: '{}' });
    expect(noHeader.statusCode).toBe(403);
    expect((await a.api.get('/auth/me')).status).toBe(200);
  });

  it('signing out works from a locked session', async () => {
    const a = await makeAgency();
    await a.api.post('/auth/lock');
    expect((await a.api.post('/auth/logout')).status).toBe(200);
    expect((await a.api.get('/auth/me')).status).toBe(401);
  });

  it('locks by itself when nobody used the session for the idle time, and says why', async () => {
    const a = await makeAgency();
    expect((await a.api.get('/auth/me')).body.agency.settings.idle_lock_minutes).toBe(10);

    // Ten minutes exactly is not yet over the limit: the browser reports activity once a minute.
    await quietFor('user_session', 'user_id', a.ownerId, 11);
    expect((await a.api.get('/auth/me')).status).toBe(200);

    await quietFor('user_session', 'user_id', a.ownerId, 13);
    expect((await a.api.get('/auth/me')).status).toBe(423);
    const lines = await agencyJournal(a.agencyId, 'auth.locked');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.detail).toEqual({ reason: 'idle' });
    expect((await a.api.post('/auth/unlock', { password: a.password })).status).toBe(200);
    expect((await a.api.get('/auth/me')).status).toBe(200);
  });

  it('the agency chooses its idle time, or none', async () => {
    const a = await makeAgency();
    expect((await a.api.patch('/agency', { settings: { idle_lock_minutes: 241 } })).status).toBe(400);
    expect((await a.api.patch('/agency', { settings: { idle_lock_minutes: -1 } })).status).toBe(400);

    expect((await a.api.patch('/agency', { settings: { idle_lock_minutes: 30 } })).status).toBe(200);
    await quietFor('user_session', 'user_id', a.ownerId, 25);
    expect((await a.api.get('/auth/me')).status).toBe(200);
    await quietFor('user_session', 'user_id', a.ownerId, 33);
    expect((await a.api.get('/auth/me')).status).toBe(423);
    await a.api.post('/auth/unlock', { password: a.password });

    expect((await a.api.patch('/agency', { settings: { idle_lock_minutes: 0 } })).status).toBe(200);
    await quietFor('user_session', 'user_id', a.ownerId, 600);
    expect((await a.api.get('/auth/me')).status).toBe(200);
  });

  it('a sign of life keeps the session open', async () => {
    const a = await makeAgency();
    await quietFor('user_session', 'user_id', a.ownerId, 9);
    expect((await a.api.post('/auth/alive')).status).toBe(200);
    const quiet = await withOwner((db) => db.scalar<number>('SELECT extract(epoch FROM now() - last_seen_at)::float8 FROM user_session WHERE user_id = $1', [a.ownerId]));
    expect(quiet).toBeLessThan(5);
  });
});

describe('quick lock, back office', () => {
  it('a locked session answers nothing until the password is typed', async () => {
    const admin = await makeAdmin();
    const me = await admin.api.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.idle_lock_minutes).toBe(CONSOLE_IDLE_LOCK_MINUTES);

    expect((await admin.api.post('/auth/lock')).status).toBe(200);
    for (const res of [await admin.api.get('/auth/me'), await admin.api.get('/agencies'), await admin.api.get('/stats'), await admin.api.get('/admins/me'), await admin.api.post('/auth/alive')]) {
      expect(res.status).toBe(423);
      expect(res.body).toEqual({ error: { code: 'session_locked', message: expect.any(String) } });
    }
    expect((await admin.api.post('/auth/lock')).status).toBe(200);

    const wrong = await admin.api.post('/auth/unlock', { password: 'not-the-password' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details).toEqual({ tries_left: CONSOLE_UNLOCK_TRIES - 1 });

    expect((await admin.api.post('/auth/unlock', { password: admin.password })).status).toBe(200);
    expect((await admin.api.get('/agencies')).status).toBe(200);
    expect((await consoleJournal('admin_id = $1', [admin.id])).map((l) => l.action)).toEqual(['admin.login', 'admin.locked', 'admin.unlock_failed', 'admin.unlocked']);
  });

  it('too many wrong passwords end the session', async () => {
    const admin = await makeAdmin();
    await admin.api.post('/auth/lock');
    for (let tries = 1; tries < CONSOLE_UNLOCK_TRIES; tries++) expect((await admin.api.post('/auth/unlock', { password: 'not-the-password' })).status).toBe(400);
    const last = await admin.api.post('/auth/unlock', { password: 'not-the-password' });
    expect(last.status).toBe(401);
    expect(last.body.error.code).toBe('session_ended');
    expect((await admin.api.post('/auth/unlock', { password: admin.password })).status).toBe(401);
    expect((await consoleJournal('admin_id = $1', [admin.id])).at(-1)?.action).toBe('admin.lock_ended');
  });

  it('locks by itself after the idle time', async () => {
    const admin = await makeAdmin();
    await quietFor('platform_session', 'admin_id', admin.id, CONSOLE_IDLE_LOCK_MINUTES + 1);
    expect((await admin.api.get('/auth/me')).status).toBe(200);
    await quietFor('platform_session', 'admin_id', admin.id, CONSOLE_IDLE_LOCK_MINUTES + 3);
    expect((await admin.api.get('/agencies')).status).toBe(423);
    const lines = await consoleJournal('admin_id = $1', [admin.id]);
    expect(lines.at(-1)?.action).toBe('admin.locked');
    expect(lines.at(-1)?.detail).toEqual({ reason: 'idle' });
    expect((await admin.api.post('/auth/unlock', { password: admin.password })).status).toBe(200);
  });

  it('needs a session and the application header', async () => {
    const admin = await makeAdmin();
    const anon = makeClient(admin.app, '', '/console-api');
    expect((await anon.post('/auth/lock')).status).toBe(401);
    expect((await anon.post('/auth/unlock', { password: 'x' })).status).toBe(401);
    const noHeader = await admin.app.inject({ method: 'POST', url: '/console-api/auth/lock', headers: { cookie: admin.api.cookie, 'content-type': 'application/json' }, payload: '{}' });
    expect(noHeader.statusCode).toBe(403);
    expect((await admin.api.get('/auth/me')).status).toBe(200);
  });
});
