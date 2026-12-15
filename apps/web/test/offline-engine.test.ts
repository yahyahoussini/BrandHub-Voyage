// @vitest-environment jsdom
// The offline engine (src/core/offline/engine.ts) against a small fake of the server's offline rules
// (apps/server/src/modules/offline, the X-Offline-* headers, Idempotency-Key and X-Base-Version): copies kept and
// served, changes waiting in order, provisional receipt numbers, conflicts, giving up, sign-out and a page loaded
// without the connection. The store is the in-memory one (jsdom has no IndexedDB).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Me } from '../src/core/auth';
import { createOfflineEngine, itemLabel, SESSION_KEY, type OfflineEngine } from '../src/core/offline/engine';
import { databaseName, memoryFactory } from '../src/core/offline/store';

const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256)));

interface Sent {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

class FakeServer {
  online = true;
  revoked = new Set<string>();
  devices = 0;
  sent: Sent[] = [];
  discarded: Record<string, unknown>[] = [];
  persons = new Map<string, Record<string, unknown>>([['11111111-1111-4111-8111-111111111111', { id: '11111111-1111-4111-8111-111111111111', first_name: 'Salma', last_name: 'Fictive', phone: '+212600000001', updated_at: '2026-12-01T10:00:00.000Z' }]]);
  booking = { id: '22222222-2222-4222-8222-222222222222', ref: 'V-2026-0007', version: 3, notes: 'old' };
  idempotent = new Map<string, Response>();
  receiptSeq = 0;
  failNext: number | null = null;

  fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://test.local');
    const method = (init.method ?? 'GET').toUpperCase();
    if (!this.online) throw new TypeError('Failed to fetch');
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => (headers[name] = value));
    const body = typeof init.body === 'string' && init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const path = url.pathname.replace(/^\/api/, '');
    this.sent.push({ method, path, headers, body });
    if (this.failNext !== null && method !== 'GET') {
      const status = this.failNext;
      this.failNext = null;
      return reply(status, { error: { code: status === 422 ? 'cash_session_closed' : 'internal', message: 'no' } });
    }
    const idem = headers['idempotency-key'];
    if (idem && this.idempotent.has(`${method} ${path} ${idem}`)) return (this.idempotent.get(`${method} ${path} ${idem}`) as Response).clone();
    const answer = this.route(method, path, headers, body);
    if (idem && answer.ok) this.idempotent.set(`${method} ${path} ${idem}`, answer.clone());
    return answer;
  };

  private route(method: string, path: string, headers: Record<string, string>, body: Record<string, unknown> | null): Response {
    if (method === 'POST' && path === '/offline/devices') {
      this.devices += 1;
      return reply(201, { id: `dev-${this.devices}`, code: this.devices === 1 ? 'ABCDE' : 'FGHJK', data_key: KEY });
    }
    const keyMatch = /^\/offline\/devices\/([^/]+)\/key$/.exec(path);
    if (method === 'GET' && keyMatch) {
      const id = keyMatch[1] as string;
      return this.revoked.has(id) ? reply(403, { error: { code: 'device_revoked', message: 'revoked' } }) : reply(200, { id, code: 'ABCDE', data_key: KEY });
    }
    const revokeMatch = /^\/offline\/devices\/([^/]+)\/revoke$/.exec(path);
    if (method === 'POST' && revokeMatch) {
      this.revoked.add(revokeMatch[1] as string);
      return reply(200, { ok: true });
    }
    if (method === 'POST' && path === '/offline/discarded') {
      if (!headers['x-offline-device']) return reply(422, { error: { code: 'offline_device_required', message: 'device' } });
      this.discarded.push(body ?? {});
      return reply(201, { ok: true });
    }
    if (method === 'GET' && path === '/departures') return reply(200, { items: [{ id: '33333333-3333-4333-8333-333333333333', code: 'OMRA-01' }], total: 1 });
    if (method === 'GET' && path === '/departures/33333333-3333-4333-8333-333333333333') return reply(200, { id: '33333333-3333-4333-8333-333333333333', code: 'OMRA-01' });
    if (method === 'GET' && path === '/departures/33333333-3333-4333-8333-333333333333/costs') return reply(200, { total_minor: 1 });
    if (method === 'GET' && path === '/bookings/22222222-2222-4222-8222-222222222222') return reply(200, this.booking);
    if (method === 'PATCH' && path === '/bookings/22222222-2222-4222-8222-222222222222') {
      if (body?.version !== this.booking.version) return reply(409, { error: { code: 'conflict', message: 'changed' } });
      this.booking = { ...this.booking, ...(body as object), version: this.booking.version + 1 } as FakeServer["booking"];
      return reply(200, this.booking);
    }
    if (method === 'GET' && path === '/bookings/22222222-2222-4222-8222-222222222222/account')
      return reply(200, { booking: { id: '22222222-2222-4222-8222-222222222222', ref: 'V-2026-0007', currency: 'MAD', destination_label: 'Omra janvier' }, customer: { first_name: 'Salma', last_name: 'Fictive' } });
    const personMatch = /^\/persons\/([^/]+)$/.exec(path);
    if (personMatch) {
      const person = this.persons.get(personMatch[1] as string);
      if (!person) return reply(404, { error: { code: 'not_found', message: 'none' } });
      if (method === 'GET') return reply(200, person);
      if (method === 'PATCH') {
        if (headers['x-base-version'] && headers['x-base-version'] !== person.updated_at)
          return reply(409, { error: { code: 'conflict', message: 'changed', details: { current_version: person.updated_at } } });
        const next = { ...person, ...(body as object), updated_at: new Date(Date.parse(person.updated_at as string) + 60_000).toISOString() };
        this.persons.set(person.id as string, next);
        return reply(200, next);
      }
    }
    if (method === 'POST' && path === '/persons') {
      const id = `p${this.persons.size + 1}`;
      const person = { id, ...(body as object), updated_at: new Date().toISOString() };
      this.persons.set(id, person);
      return reply(201, person);
    }
    if (method === 'POST' && path === '/payments') {
      this.receiptSeq += 1;
      return reply(201, { id: `pay-${this.receiptSeq}`, receipt_no: `R-2026-${String(this.receiptSeq).padStart(5, '0')}`, offline_receipt_no: headers['x-offline-receipt'] ?? null, offline_at: headers['x-offline-at'] ?? null });
    }
    if (method === 'POST' && path === '/rooming-plans/r1/publish') return reply(200, { ok: true });
    return reply(404, { error: { code: 'not_found', message: path } });
  }
}

function reply(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function me(userId = 'u1'): Me {
  return {
    user: { id: userId, first_name: 'Nadia', last_name: 'Test' },
    agency: { id: 'a1', name: 'Agence Fictive' },
    permissions: [],
    branch_ids: null,
    branches: [],
    server_time: new Date().toISOString(),
  } as unknown as Me;
}

let server: FakeServer;
let engine: OfflineEngine;

function newEngine(): OfflineEngine {
  return createOfflineEngine({ prefix: '/api', network: () => server.fetch, factory: memoryFactory });
}

async function json(response: Response): Promise<any> {
  return response.json();
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return engine.fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

function patch(path: string, body: unknown): Promise<Response> {
  return engine.fetch(`/api${path}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

const payment = (amount: number) => ({ amount_minor: amount, method: 'cash', allocations: [{ booking_id: '22222222-2222-4222-8222-222222222222', amount_minor: amount }] });

beforeEach(async () => {
  delete (globalThis as { __bvOfflineDisk?: unknown }).__bvOfflineDisk;
  window.sessionStorage.clear();
  server = new FakeServer();
  engine = newEngine();
});

afterEach(() => {
  engine.retire();
});

describe('before a session is open', () => {
  it('passes everything straight to the network and queues nothing', async () => {
    server.online = false;
    await expect(post('/persons', { first_name: 'Ali' })).rejects.toThrow(TypeError);
    expect(engine.getSnapshot()).toMatchObject({ ready: false, waiting: 0 });
  });
});

describe('copies of the pages', () => {
  it('keeps what was read and serves it, with its time, when the network fails', async () => {
    await engine.start(me());
    expect(engine.getSnapshot()).toMatchObject({ ready: true, device: { id: 'dev-1', code: 'ABCDE' } });
    const live = await json(await engine.fetch('/api/departures?limit=100'));
    await engine.idle();
    server.online = false;
    const response = await engine.fetch('/api/departures?limit=100');
    expect(response.headers.get('x-offline-copy')).toBeTruthy();
    expect(await json(response)).toEqual(live);
    expect(engine.getSnapshot()).toMatchObject({ online: false });
    expect(engine.getSnapshot().copyAt).toBe(response.headers.get('x-offline-copy'));
    // The query in another order is the same page.
    await expect(engine.fetch('/api/departures?limit=100&')).resolves.toBeInstanceOf(Response);
  });

  it('keeps the first page of a session, read while the device is still being registered', async () => {
    const starting = engine.start(me());
    const read = engine.fetch('/api/departures');
    await starting;
    await read;
    await engine.idle();
    server.online = false;
    expect((await engine.fetch('/api/departures')).headers.get('x-offline-copy')).toBeTruthy();
  });

  it('never keeps costs and margins, and fails as before for a page never read', async () => {
    await engine.start(me());
    await engine.fetch('/api/departures/33333333-3333-4333-8333-333333333333/costs');
    await engine.idle();
    server.online = false;
    await expect(engine.fetch('/api/departures/33333333-3333-4333-8333-333333333333/costs')).rejects.toThrow(TypeError);
    await expect(engine.fetch('/api/departures/d9')).rejects.toThrow(TypeError);
  });

  it('keeps copies sealed: the disk holds no readable record', async () => {
    await engine.start(me());
    await engine.fetch('/api/persons/11111111-1111-4111-8111-111111111111');
    await engine.idle();
    const disk = JSON.stringify((globalThis as { __bvOfflineDisk?: unknown }).__bvOfflineDisk, (_k, v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? '[bytes]' : v));
    expect(disk).not.toContain('Salma');
    expect(disk).not.toContain('+212600000001');
  });
});

describe('changes made without the connection', () => {
  it('queues a new customer with its key, then sends it once, in order, when the connection returns', async () => {
    await engine.start(me());
    server.online = false;
    const response = await post('/persons', { first_name: 'Karim', last_name: 'Exemple', phone: '+212600000002' });
    expect(response.status).toBe(503);
    const error = (await json(response)).error;
    expect(error).toMatchObject({ code: 'queued_offline', details: { kind: 'customer' } });
    const second = await post('/persons', { first_name: 'Hiba', last_name: 'Exemple' });
    expect((await json(second)).error.code).toBe('queued_offline');
    expect(engine.getSnapshot()).toMatchObject({ waiting: 2 });
    expect(itemLabel(engine.getSnapshot().items[0] as never)).toBe('Karim Exemple');

    server.online = true;
    await engine.replay();
    const creates = server.sent.filter((s) => s.method === 'POST' && s.path === '/persons');
    expect(creates.map((s) => s.body?.first_name)).toEqual(['Karim', 'Hiba']);
    expect(creates[0]?.headers['idempotency-key']).toBeTruthy();
    expect(creates[0]?.headers['x-offline-device']).toBe('dev-1');
    expect(Date.parse(creates[0]?.headers['x-offline-at'] as string)).not.toBeNaN();
    expect(engine.getSnapshot()).toMatchObject({ waiting: 0, toReview: 0 });
    expect(engine.getSnapshot().items.every((item) => item.status === 'sent')).toBe(true);
    expect(engine.getSnapshot().lastSyncAt).toBeTruthy();
  });

  it('keeps the key of the first try, so a lost answer never makes a second customer', async () => {
    await engine.start(me());
    const first = server.fetch;
    let calls = 0;
    // The first try reaches the server, the answer is lost on the way back.
    server.fetch = async (input, init) => {
      const answer = await first(input, init);
      if ((init?.method ?? 'GET') === 'POST' && calls++ === 0) {
        server.online = false;
        throw new TypeError('Failed to fetch');
      }
      return answer;
    };
    const response = await post('/persons', { first_name: 'Omar' });
    expect((await json(response)).error.code).toBe('queued_offline');
    server.online = true;
    await engine.replay();
    const keys = server.sent.filter((s) => s.method === 'POST' && s.path === '/persons').map((s) => s.headers['idempotency-key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect([...server.persons.values()].filter((p) => p.first_name === 'Omar')).toHaveLength(1);
  });

  it('answers "needs the connection" for what must not wait', async () => {
    await engine.start(me());
    server.online = false;
    const response = await post('/rooming-plans/r1/publish', {});
    expect(response.status).toBe(503);
    expect((await json(response)).error.code).toBe('needs_connection');
    // An edit on a record never read on this device: nobody could tell what it overwrites.
    expect((await json(await patch('/persons/99999999-9999-4999-8999-999999999999', { first_name: 'X' }))).error.code).toBe('needs_connection');
    expect(engine.getSnapshot().waiting).toBe(0);
  });

  it('numbers payments in the device series and gets the legal number on sending', async () => {
    await engine.start(me());
    await engine.fetch('/api/bookings/22222222-2222-4222-8222-222222222222/account');
    await engine.idle();
    server.online = false;
    const one = (await json(await post('/payments', payment(50_000)))).error;
    const two = (await json(await post('/payments', payment(25_000)))).error;
    expect(one.details.offline_receipt_no).toBe('ABCDE-1');
    expect(two.details.offline_receipt_no).toBe('ABCDE-2');
    const item = engine.item(one.details.item_id);
    expect(item?.context).toMatchObject({ booking_ref: 'V-2026-0007', customer_name: 'Salma Fictive', currency: 'MAD' });
    expect(itemLabel(item as never)).toBe('ABCDE-1 · 500.00 MAD · V-2026-0007 · Salma Fictive');

    server.online = true;
    await engine.replay();
    const sent = server.sent.filter((s) => s.path === '/payments');
    expect(sent.map((s) => s.headers['x-offline-receipt'])).toEqual(['ABCDE-1', 'ABCDE-2']);
    expect(engine.item(one.details.item_id)?.result).toMatchObject({ receipt_no: 'R-2026-00001', offline_receipt_no: 'ABCDE-1' });
  });

  it('needs the booking account on the device to take a payment', async () => {
    await engine.start(me());
    server.online = false;
    expect((await json(await post('/payments', payment(1000)))).error.code).toBe('needs_connection');
  });

  it('never lets a new change overtake one waiting before it', async () => {
    await engine.start(me());
    server.online = false;
    await post('/persons', { first_name: 'Premier' });
    server.online = true;
    const response = await post('/persons', { first_name: 'Second' });
    expect(response.status).toBe(201);
    const order = server.sent.filter((s) => s.method === 'POST' && s.path === '/persons').map((s) => s.body?.first_name);
    expect(order).toEqual(['Premier', 'Second']);
  });

  it('waits on a server error and lists a refusal for a decision', async () => {
    await engine.start(me());
    await engine.fetch('/api/bookings/22222222-2222-4222-8222-222222222222/account');
    await engine.idle();
    server.online = false;
    const queued = (await json(await post('/payments', payment(1000)))).error;
    server.online = true;
    server.failNext = 500;
    await engine.replay();
    expect(engine.item(queued.details.item_id)).toMatchObject({ status: 'waiting', tries: 1 });
    server.failNext = 422;
    await engine.replay();
    expect(engine.item(queued.details.item_id)).toMatchObject({ status: 'refused', lastError: { status: 422, code: 'cash_session_closed' } });
    expect(engine.getSnapshot()).toMatchObject({ waiting: 0, toReview: 1 });
    await engine.retry(queued.details.item_id);
    expect(engine.item(queued.details.item_id)?.status).toBe('sent');
  });
});

describe('a change that clashes with someone else’s', () => {
  async function queuedEdit(): Promise<string> {
    await engine.start(me());
    await engine.fetch('/api/persons/11111111-1111-4111-8111-111111111111');
    await engine.idle();
    server.online = false;
    const response = await patch('/persons/11111111-1111-4111-8111-111111111111', { phone: '+212600000099' });
    const id = (await json(response)).error.details.item_id as string;
    expect(engine.item(id)?.baseVersion).toBe('2026-12-01T10:00:00.000Z');
    return id;
  }

  it('sends an edit on the version it was made on', async () => {
    const id = await queuedEdit();
    server.online = true;
    await engine.replay();
    expect(server.sent.find((s) => s.method === 'PATCH')?.headers['x-base-version']).toBe('2026-12-01T10:00:00.000Z');
    expect(engine.item(id)?.status).toBe('sent');
    expect(server.persons.get('11111111-1111-4111-8111-111111111111')?.phone).toBe('+212600000099');
  });

  it('shows both versions, then writes mine over theirs when asked', async () => {
    const id = await queuedEdit();
    server.persons.set('11111111-1111-4111-8111-111111111111', { ...(server.persons.get('11111111-1111-4111-8111-111111111111') as object), phone: '+212600000055', updated_at: '2026-12-02T09:00:00.000Z' });
    server.online = true;
    await engine.replay();
    expect(engine.item(id)).toMatchObject({ status: 'conflict', theirs: { phone: '+212600000055' }, before: { phone: '+212600000001' } });
    expect(engine.getSnapshot().toReview).toBe(1);
    const firstKey = engine.item(id)?.idempotencyKey;
    await engine.resolve(id, 'mine');
    expect(engine.item(id)?.status).toBe('sent');
    expect(engine.item(id)?.idempotencyKey).not.toBe(firstKey);
    expect(server.persons.get('11111111-1111-4111-8111-111111111111')?.phone).toBe('+212600000099');
  });

  it('keeps theirs with a line in the journal', async () => {
    const id = await queuedEdit();
    server.persons.set('11111111-1111-4111-8111-111111111111', { ...(server.persons.get('11111111-1111-4111-8111-111111111111') as object), phone: '+212600000055', updated_at: '2026-12-02T09:00:00.000Z' });
    server.online = true;
    await engine.replay();
    await engine.resolve(id, 'theirs');
    expect(engine.item(id)).toBeUndefined();
    expect(server.discarded[0]).toMatchObject({ kind: 'customer_edit', reason: 'kept_theirs', refusal_code: 'conflict' });
    expect(server.persons.get('11111111-1111-4111-8111-111111111111')?.phone).toBe('+212600000055');
  });

  it('counts the same change made elsewhere as sent', async () => {
    const id = await queuedEdit();
    server.persons.set('11111111-1111-4111-8111-111111111111', { ...(server.persons.get('11111111-1111-4111-8111-111111111111') as object), phone: '+212600000099', updated_at: '2026-12-02T09:00:00.000Z' });
    server.online = true;
    await engine.replay();
    expect(engine.item(id)?.status).toBe('sent');
  });

  it('queues a booking edit only with the version it was made on', async () => {
    await engine.start(me());
    await engine.fetch('/api/bookings/22222222-2222-4222-8222-222222222222');
    await engine.idle();
    server.online = false;
    expect((await json(await patch('/bookings/22222222-2222-4222-8222-222222222222', { notes: 'no version' }))).error.code).toBe('needs_connection');
    const queued = (await json(await patch('/bookings/22222222-2222-4222-8222-222222222222', { notes: 'new', version: 3 }))).error;
    server.booking = { ...server.booking, notes: 'theirs', version: 4 };
    server.online = true;
    await engine.replay();
    expect(engine.item(queued.details.item_id)?.status).toBe('conflict');
    await engine.resolve(queued.details.item_id, 'mine');
    expect(server.booking).toMatchObject({ notes: 'new', version: 5 });
  });
});

describe('giving up a change', () => {
  it('needs the connection, so the journal always gets the provisional number', async () => {
    await engine.start(me());
    await engine.fetch('/api/bookings/22222222-2222-4222-8222-222222222222/account');
    await engine.idle();
    server.online = false;
    const queued = (await json(await post('/payments', payment(1000)))).error;
    await expect(engine.discard(queued.details.item_id, 'wrong amount')).rejects.toMatchObject({ code: 'needs_connection' });
    expect(engine.item(queued.details.item_id)).toBeDefined();
    server.online = true;
    server.failNext = 422;
    await engine.replay();
    await engine.discard(queued.details.item_id, 'wrong amount');
    expect(server.discarded[0]).toMatchObject({ kind: 'payment', offline_receipt_no: 'ABCDE-1', reason: 'wrong amount', refusal_code: 'cash_session_closed' });
    expect(engine.item(queued.details.item_id)).toBeUndefined();
  });
});

describe('the session on this device', () => {
  it('comes back in the same window when a page loads without the connection, with what waits', async () => {
    await engine.start(me());
    await engine.fetch('/api/departures');
    await engine.idle();
    server.online = false;
    await post('/persons', { first_name: 'Attente' });
    engine.retire();

    engine = newEngine();
    const back = await engine.resume();
    expect(back?.user.id).toBe('u1');
    expect(engine.getSnapshot()).toMatchObject({ ready: true, online: false, waiting: 1, device: { code: 'ABCDE' } });
    expect((await engine.fetch('/api/departures')).headers.get('x-offline-copy')).toBeTruthy();
    server.online = true;
    await engine.replay();
    expect(engine.getSnapshot().waiting).toBe(0);
  });

  it('cannot come back in another window: the key stays with the window that signed in', async () => {
    await engine.start(me());
    engine.retire();
    window.sessionStorage.removeItem(SESSION_KEY);
    engine = newEngine();
    expect(await engine.resume()).toBeNull();
    expect(engine.getSnapshot().ready).toBe(false);
  });

  it('keeps the same device on the next sign-in, and a new one once revoked', async () => {
    await engine.start(me());
    await engine.start(me());
    expect(server.devices).toBe(1);
    server.revoked.add('dev-1');
    await engine.start(me());
    expect(server.devices).toBe(2);
    expect(engine.getSnapshot().device).toEqual({ id: 'dev-2', code: 'FGHJK' });
  });

  it('closes everything on a lock and opens it again on the next start', async () => {
    await engine.start(me());
    engine.suspend();
    expect(engine.getSnapshot().ready).toBe(false);
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
    await engine.start(me());
    expect(engine.getSnapshot().ready).toBe(true);
  });

  it('revokes the device and deletes its store on sign-out', async () => {
    await engine.start(me());
    await engine.fetch('/api/departures');
    await engine.idle();
    await engine.wipe();
    expect(server.revoked.has('dev-1')).toBe(true);
    expect(await memoryFactory.list()).not.toContain(databaseName('a1', 'u1'));
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(engine.getSnapshot().ready).toBe(false);
  });

  it('deletes another user’s store at sign-in, unless changes of theirs still wait', async () => {
    await engine.start(me('u1'));
    server.online = false;
    await post('/persons', { first_name: 'Waits' });
    server.online = true;
    engine.suspend();
    await engine.start(me('u2'));
    expect(await memoryFactory.list()).toContain(databaseName('a1', 'u1'));
    engine.suspend();
    // u1 again: their change goes, and their store has nothing left waiting.
    await engine.start(me('u1'));
    await engine.idle();
    expect(engine.getSnapshot().waiting).toBe(0);
    engine.suspend();
    await engine.start(me('u2'));
    expect(await memoryFactory.list()).not.toContain(databaseName('a1', 'u1'));
  });

  it('saves the counter pages for offline use', async () => {
    await engine.start(me());
    const progress: number[] = [];
    const result = await engine.saveForOffline((done) => progress.push(done));
    expect(result.saved).toBeGreaterThan(0);
    expect(progress.at(-1)).toBe(progress.length);
    server.online = false;
    expect((await engine.fetch('/api/departures/33333333-3333-4333-8333-333333333333')).status).toBe(200);
  });
});
