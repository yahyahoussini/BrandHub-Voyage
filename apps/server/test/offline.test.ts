// Module "offline" and the core headers it relies on: devices registered per user, the key only their user gets,
// work sent late with the device and the time it was done in the journal, provisional receipt numbers that never
// clash, customer edits made on an old copy refused instead of overwriting, and what a device could not send.
import { describe, expect, it } from 'vitest';
import { makeAgency, makePerson, type Client, type TestAgency } from './helpers';
import { ADULT_MINOR, bookingWithPlan, cashBody, idem, openSession, world } from './money.fixtures';

async function register(api: Client, label = 'Chrome · Windows'): Promise<any> {
  const res = await api.post('/offline/devices', { label });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

function offlineHeaders(device: { id: string }, at: Date | string = new Date(Date.now() - 3 * 60_000)): Record<string, string> {
  return { 'X-Offline-Device': device.id, 'X-Offline-At': typeof at === 'string' ? at : at.toISOString() };
}

/** Any method, with headers, as the browser sends it. */
async function call(a: TestAgency, api: Client, method: string, url: string, body: unknown, headers: Record<string, string>): Promise<{ status: number; body: any }> {
  const res = await a.app.inject({
    method: method as any,
    url: `/api${url}`,
    headers: { 'x-requested-with': 'VoyageApp', cookie: api.cookie, 'content-type': 'application/json', ...headers },
    payload: JSON.stringify(body),
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function journal(a: TestAgency, action: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 ORDER BY id', [action]));
}

describe('offline devices', () => {
  it('registers a device with a code of its own and a key that only its user gets back, until it is revoked', async () => {
    const a = await makeAgency();
    const device = await register(a.api);
    expect(device.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
    expect(Buffer.from(device.data_key, 'base64')).toHaveLength(32);
    expect(device).toMatchObject({ label: 'Chrome · Windows', user_id: a.ownerId, revoked_at: null, offline_receipts: 0 });

    const again = await a.api.get(`/offline/devices/${device.id}/key`);
    expect(again.body).toEqual({ id: device.id, code: device.code, data_key: device.data_key });

    // A colleague on the same computer gets nothing of it, not even that it exists.
    const agent = await a.userWithRole('sales_agent');
    expect((await agent.api.get(`/offline/devices/${device.id}/key`)).status).toBe(404);
    expect((await agent.api.post(`/offline/devices/${device.id}/revoke`, {})).status).toBe(404);
    expect((await agent.api.get('/offline/devices?all=true')).body.items).toEqual([]);
    // Nor does another agency.
    const other = await makeAgency();
    expect((await other.api.get(`/offline/devices/${device.id}/key`)).status).toBe(404);

    // The owner sees every device of the agency.
    const agentDevice = await register(agent.api, 'Safari · iPhone');
    const all = await a.api.get('/offline/devices?all=true');
    expect(all.body.items.map((d: any) => [d.code, d.user_name]).sort()).toEqual(
      [[device.code, 'Propriétaire Test'], [agentDevice.code, 'Test sales_agent']].sort(),
    );
    expect((await a.api.get('/offline/devices')).body.items.map((d: any) => d.id)).toEqual([device.id]);

    // Revoked: the key is never given again, and the device can send nothing more.
    const revoked = await a.api.post(`/offline/devices/${agentDevice.id}/revoke`, { reason: 'Téléphone perdu' });
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ revoked_by: a.ownerId, revoke_reason: 'Téléphone perdu' });
    expect((await agent.api.get(`/offline/devices/${agentDevice.id}/key`)).body.error.code).toBe('device_revoked');
    const late = await call(a, agent.api, 'POST', '/persons', { first_name: 'Nadia', last_name: 'Tazi' }, offlineHeaders(agentDevice));
    expect(late.status).toBe(403);
    expect(late.body.error.code).toBe('device_revoked');
    expect((await a.api.post(`/offline/devices/${agentDevice.id}/revoke`, {})).body.error.code).toBe('device_already_revoked');

    const lines = await journal(a, 'offline_device.revoked');
    expect(lines.map((l) => [l.entity_id, l.detail.reason, l.user_id])).toEqual([[agentDevice.id, 'Téléphone perdu', a.ownerId]]);
    expect((await journal(a, 'offline_device.registered')).map((l) => l.detail.code).sort()).toEqual([device.code, agentDevice.code].sort());
  });

  it('keeps a user to ten devices and revokes those unused for weeks', async () => {
    const a = await makeAgency();
    const first = await register(a.api, 'Ancien portable');
    await a.tenant((db) => db.exec(`UPDATE offline_device SET created_at = now() - interval '60 days', last_seen_at = now() - interval '50 days' WHERE id = $1`, [first.id]));
    const made = [];
    for (let i = 0; i < 11; i += 1) made.push(await register(a.api, `Poste ${i + 1}`));
    const active = (await a.api.get('/offline/devices?active=true')).body.items;
    expect(active).toHaveLength(10);
    expect(active.map((d: any) => d.label)).not.toContain('Ancien portable');
    const revoked = (await a.api.get('/offline/devices?active=false')).body.items;
    expect(revoked.map((d: any) => d.revoke_reason).sort()).toEqual(['not used for 45 days', 'replaced by a newer device']);
    expect(new Set([first, ...made].map((d) => d.code)).size).toBe(12);
  });
});

describe('work sent late', () => {
  it('records the device and the time it was done in every journal line, and refuses a wrong or stale stamp', async () => {
    const a = await makeAgency();
    const device = await register(a.api);
    const doneAt = new Date(Date.now() - 2 * 3600_000);
    const created = await call(a, a.api, 'POST', '/persons', { first_name: 'Nadia', last_name: 'Tazi', phone: '0661000002' }, { ...offlineHeaders(device, doneAt), ...idem() });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const line = (await journal(a, 'person.created')).find((l) => l.entity_id === created.body.id);
    expect(line.detail.offline).toEqual({ device: device.code, device_id: device.id, at: doneAt.toISOString() });

    const seen = (await a.api.get('/offline/devices')).body.items[0];
    expect(new Date(seen.last_offline_at).toISOString()).toBe(doneAt.toISOString());

    // Online work says nothing of a device.
    const online = await a.api.post('/persons', { first_name: 'Karim', last_name: 'Idrissi' });
    expect((await journal(a, 'person.created')).find((l) => l.entity_id === online.body.id).detail.offline).toBeUndefined();

    const cases: Array<[Record<string, string>, number, string]> = [
      [{ 'X-Offline-Device': device.id }, 400, 'validation'],
      [offlineHeaders(device, 'hier'), 400, 'validation'],
      [offlineHeaders(device, new Date(Date.now() + 3600_000)), 400, 'validation'],
      [offlineHeaders(device, new Date(Date.now() - 31 * 86_400_000)), 422, 'offline_too_old'],
      [offlineHeaders({ id: '00000000-0000-4000-8000-000000000000' }), 403, 'device_unknown'],
    ];
    for (const [headers, status, code] of cases) {
      const res = await call(a, a.api, 'POST', '/persons', { first_name: 'Sara', last_name: 'Fassi' }, headers);
      expect([res.status, res.body.error.code]).toEqual([status, code]);
    }
    // A colleague's device is not a key either.
    const agent = await a.userWithRole('sales_agent');
    const res = await call(a, agent.api, 'POST', '/persons', { first_name: 'Sara', last_name: 'Fassi' }, offlineHeaders(device));
    expect([res.status, res.body.error.code]).toEqual([403, 'device_unknown']);
    expect((await a.api.get('/persons?q=Fassi')).body.total).toBe(0);
  });

  it('refuses a customer edit made on an old copy, and accepts it on the current one', async () => {
    const a = await makeAgency();
    const device = await register(a.api);
    const person = await makePerson(a, { first_name: 'Imane', last_name: 'Bennani', phone: '0661000001' });
    const copy = (await a.api.get(`/persons/${person.id}`)).body;

    // Someone else changes the phone while the device is offline.
    expect((await a.api.patch(`/persons/${person.id}`, { phone: '0661000009' })).status).toBe(200);
    const stale = await call(a, a.api, 'PATCH', `/persons/${person.id}`, { city: 'Fès' }, { ...offlineHeaders(device), 'X-Base-Version': new Date(copy.updated_at).toISOString() });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('conflict');
    const now = (await a.api.get(`/persons/${person.id}`)).body;
    expect(stale.body.error.details.current_version).toBe(new Date(now.updated_at).toISOString());
    expect(now.city).not.toBe('Fès');

    const fresh = await call(a, a.api, 'PATCH', `/persons/${person.id}`, { city: 'Fès' }, { ...offlineHeaders(device), 'X-Base-Version': stale.body.error.details.current_version });
    expect(fresh.status).toBe(200);
    expect(fresh.body).toMatchObject({ city: 'Fès', phone: '+212661000009' });
    expect((await call(a, a.api, 'PATCH', `/persons/${person.id}`, { city: 'Fès' }, { 'X-Base-Version': 'jamais' })).status).toBe(400);
  });
});

describe('receipts taken offline', () => {
  it('keeps the provisional number beside the legal one, never twice, and only from the device that printed it', async () => {
    const a = await makeAgency();
    const w = await world(a);
    const bk = await bookingWithPlan(w, 2);
    const session = await openSession(a.api, a.cashDeskId);
    const device = await register(a.api);
    const takenAt = new Date(Date.now() - 40 * 60_000);
    const key = idem();
    // No received_at: the money was received when the device took it, not when it reached the server.
    const body = cashBody(bk.booking.id, 100_000, { cash_session_id: session.id });
    const stamp = (no: string, d = device) => ({ ...offlineHeaders(d, takenAt), 'X-Offline-Receipt': no });

    const first = await call(a, a.api, 'POST', '/payments', body, { ...stamp(`${device.code}-1`), ...key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ offline_receipt_no: `${device.code}-1`, offline_device_id: device.id, amount_minor: 100_000 });
    expect(first.body.receipt_no).toMatch(/^R-\d{4}-00001$/);
    expect(new Date(first.body.offline_at).toISOString()).toBe(takenAt.toISOString());
    expect(new Date(first.body.received_at).toISOString()).toBe(takenAt.toISOString());

    // Sent again after a cut connection: the same receipt, not a second one.
    const replay = await call(a, a.api, 'POST', '/payments', body, { ...stamp(`${device.code}-1`), ...key });
    expect(replay.body.id).toBe(first.body.id);
    expect((await a.api.get('/payments')).body.total).toBe(1);

    // The same provisional number on a new request is refused, whatever the key.
    const twice = await call(a, a.api, 'POST', '/payments', body, { ...stamp(`${device.code}-1`), ...idem() });
    expect([twice.status, twice.body.error.code, twice.body.error.details.receipt_no]).toEqual([422, 'offline_receipt_taken', first.body.receipt_no]);

    // Another device's series, no device at all, or not a provisional number.
    const otherDevice = await register(a.api, 'Poste 2');
    const foreign = await call(a, a.api, 'POST', '/payments', body, { ...stamp(`${otherDevice.code}-1`), ...idem() });
    expect([foreign.status, foreign.body.error.code]).toEqual([422, 'offline_receipt_other_device']);
    const bare = await call(a, a.api, 'POST', '/payments', body, { 'X-Offline-Receipt': `${device.code}-2`, ...idem() });
    expect([bare.status, bare.body.error.code]).toEqual([422, 'offline_receipt_without_device']);
    const malformed = await call(a, a.api, 'POST', '/payments', body, { ...stamp('R-2026-1'), ...idem() });
    expect(malformed.status).toBe(400);

    // Two devices numbering from 1 each: two receipts, two legal numbers, in the order they reach the server.
    const second = await call(a, a.api, 'POST', '/payments', cashBody(bk.booking.id, 50_000, { cash_session_id: session.id }), { ...stamp(`${otherDevice.code}-1`, otherDevice), ...idem() });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.receipt_no).toMatch(/^R-\d{4}-00002$/);

    // A provisional number is found by the search, the printed receipt carries it, and the journal names the device.
    const found = await a.api.get(`/payments?q=${encodeURIComponent(`${device.code}-1`)}`);
    expect(found.body.items.map((p: any) => p.id)).toEqual([first.body.id]);
    expect((await a.api.get(`/payments/${first.body.id}`)).body.offline_receipt_no).toBe(`${device.code}-1`);
    const line = (await journal(a, 'payment.created')).find((l) => l.entity_id === first.body.id);
    expect(line.detail).toMatchObject({ offline_receipt_no: `${device.code}-1`, offline: { device: device.code, at: takenAt.toISOString() } });
    expect((await a.api.get('/offline/devices')).body.items.find((d: any) => d.id === device.id).offline_receipts).toBe(1);
    expect(ADULT_MINOR).toBeGreaterThan(150_000);
  });

  it('records what a device could not send, with the provisional number handed to the customer', async () => {
    const a = await makeAgency();
    const device = await register(a.api);
    const takenAt = new Date(Date.now() - 3600_000).toISOString();
    const report = {
      kind: 'payment', label: 'Reçu 1 000,00 MAD — Rachid Benali', offline_receipt_no: `${device.code}-3`,
      reason: 'Le dossier était déjà soldé', refusal_code: 'over_allocation', taken_at: takenAt,
    };
    expect((await a.api.post('/offline/discarded', report)).body.error.code).toBe('offline_device_required');
    expect((await call(a, a.api, 'POST', '/offline/discarded', { ...report, offline_receipt_no: null }, offlineHeaders(device))).body.error.code).toBe('offline_receipt_required');
    const ok = await call(a, a.api, 'POST', '/offline/discarded', report, offlineHeaders(device));
    expect(ok.status).toBe(200);
    const [line] = await journal(a, 'offline.discarded');
    expect(line).toMatchObject({ entity_type: 'offline_device', entity_id: device.id, user_id: a.ownerId });
    expect(line.detail).toMatchObject({ kind: 'payment', offline_receipt_no: `${device.code}-3`, reason: 'Le dossier était déjà soldé', refusal_code: 'over_allocation', offline: { device: device.code } });
  });
});
