import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { newTotpSecret, totpCode, verifyTotp } from '../src/core/security';
import { buildDefaultSchedule } from '../src/domain/schedule';
import { nextRef } from '../src/domain/sequence';
import { getApp, makeAgency, makeBooking, makeClient, makeDeparture, makePerson } from './helpers';

describe('sign-in and sessions', () => {
  it('signs in, returns the profile and signs out', async () => {
    const a = await makeAgency();
    const me = await a.api.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(a.ownerEmail);
    expect(me.body.agency.id).toBe(a.agencyId);
    expect(me.body.permissions).toContain('bookings.confirm');
    expect(me.body.branches).toHaveLength(1);
    expect(me.body.agency.settings.deposit_percent).toBe(50);

    const out = await a.api.post('/auth/logout');
    expect(out.status).toBe(200);
    expect((await a.api.get('/auth/me')).status).toBe(401);
  });

  it('refuses a wrong password and requests without the app header', async () => {
    const a = await makeAgency();
    const anon = makeClient(a.app);
    const bad = await anon.post('/auth/login', { email: a.ownerEmail, password: 'not-the-password' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('bad_credentials');
    const noHeader = await a.app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email: a.ownerEmail, password: a.password }) });
    expect(noHeader.statusCode).toBe(403);
  });

  it('locks out after repeated failures', async () => {
    const a = await makeAgency();
    const anon = makeClient(a.app);
    for (let i = 0; i < 8; i++) await anon.post('/auth/login', { email: a.ownerEmail, password: 'wrong-password-x' });
    const res = await anon.post('/auth/login', { email: a.ownerEmail, password: a.password });
    expect(res.status).toBe(429);
  });

  it('changes the password', async () => {
    const a = await makeAgency();
    const short = await a.api.post('/auth/change-password', { current_password: a.password, new_password: 'short' });
    expect(short.status).toBe(400);
    const ok = await a.api.post('/auth/change-password', { current_password: a.password, new_password: 'a-much-longer-password' });
    expect(ok.status).toBe(200);
    const anon = makeClient(a.app);
    expect((await anon.post('/auth/login', { email: a.ownerEmail, password: 'a-much-longer-password' })).status).toBe(200);
  });

  it('blocks a suspended agency', async () => {
    const a = await makeAgency();
    await withOwner((db) => db.exec(`UPDATE agency SET status = 'suspended' WHERE id = $1`, [a.agencyId]));
    const res = await a.api.get('/auth/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('agency_suspended');
  });
});

describe('tenant isolation', () => {
  it('one agency cannot see or change another agency rows', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const person = await makePerson(a, { last_name: 'Privé' });
    const seenByB = await b.tenant((db) => db.query('SELECT id FROM person WHERE id = $1', [person.id]));
    expect(seenByB).toHaveLength(0);
    const changed = await b.tenant((db) => db.exec(`UPDATE person SET last_name = 'Volé' WHERE id = $1`, [person.id]));
    expect(changed).toBe(0);
    // Writing a row for another agency is refused by the database itself.
    await expect(b.tenant((db) => db.exec(`INSERT INTO person (agency_id, first_name, last_name) VALUES ($1, 'X', 'Y')`, [a.agencyId]))).rejects.toMatchObject({ status: 403 });
    // The tenant role cannot touch platform tables or its own status.
    await expect(a.tenant((db) => db.query('SELECT * FROM platform_admin'))).rejects.toMatchObject({ status: 403 });
    await expect(a.tenant((db) => db.exec(`UPDATE agency SET status = 'active' WHERE id = $1`, [a.agencyId]))).rejects.toMatchObject({ status: 403 });
    // The journal cannot be rewritten.
    await expect(a.tenant((db) => db.exec('DELETE FROM audit_log'))).rejects.toMatchObject({ status: 403 });
  });
});

describe('shared helpers', () => {
  it('numbers without gaps per agency', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const refs = await a.tenant(async (db) => [await nextRef(db, 'booking', 'BV', 2026), await nextRef(db, 'booking', 'BV', 2026), await nextRef(db, 'receipt', 'R', 2026)]);
    expect(refs).toEqual(['BV-2026-00001', 'BV-2026-00002', 'R-2026-00001']);
    expect(await b.tenant((db) => nextRef(db, 'booking', 'BV', 2026))).toBe('BV-2026-00001');
    // A rolled-back transaction does not burn a number.
    await expect(a.tenant(async (db) => { await nextRef(db, 'booking', 'BV', 2026); throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await a.tenant((db) => nextRef(db, 'booking', 'BV', 2026))).toBe('BV-2026-00003');
  });

  it('builds the default payment plan', () => {
    const today = new Date('2026-12-01T10:00:00Z');
    expect(buildDefaultSchedule({ totalMinor: 1990000, depositPercent: 50, balanceDueDaysBefore: 15, travelStart: '2027-02-10', today })).toEqual([
      { seq: 1, label: 'Acompte', due_on: '2026-12-01', amount_minor: 995000 },
      { seq: 2, label: 'Solde', due_on: '2027-01-26', amount_minor: 995000 },
    ]);
    // Departure too close: everything is due now.
    expect(buildDefaultSchedule({ totalMinor: 1990000, depositPercent: 50, balanceDueDaysBefore: 15, travelStart: '2026-12-10', today })).toEqual([
      { seq: 1, label: 'Total', due_on: '2026-12-01', amount_minor: 1990000 },
    ]);
  });

  it('computes and verifies authenticator codes', () => {
    // RFC 6238 test vector (SHA-1, secret "12345678901234567890"): at T=59s the 8-digit code is 94287082, so 6 digits = 287082.
    expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
    const secret = newTotpSecret();
    expect(verifyTotp(secret, totpCode(secret))).toBe(true);
    expect(verifyTotp(secret, '000000')).toBe(totpCode(secret) === '000000');
  });

  it('fixtures build a priced booking and the balance view reads it', async () => {
    const a = await makeAgency();
    const dep = await makeDeparture(a);
    const bk = await makeBooking(a, dep, [{ sex: 'M' }, { sex: 'F', share_group: 'A' }, { pax_type: 'infant' }]);
    expect(bk.travellers).toHaveLength(3);
    expect(bk.booking.total_minor).toBe(1770000 * 2 + 350000);
    const bal = await a.tenant((db) => db.one('SELECT * FROM v_booking_balance WHERE booking_id = $1', [bk.booking.id]));
    expect(bal.balance_minor).toBe(bk.booking.total_minor);
    const sum = await a.tenant((db) => db.one('SELECT * FROM v_departure_summary WHERE departure_id = $1', [dep.departure.id]));
    expect(sum.pax_confirmed).toBe(3);
    expect(sum.beds_confirmed).toBe(2);
  });
});

describe('server basics', () => {
  it('answers the health check and 404s unknown API paths as JSON', async () => {
    const app = await getApp();
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error.code).toBe('not_found');
  });

  it('replays a POST that carries the same Idempotency-Key', async () => {
    const a = await makeAgency();
    const first = await a.api.post('/auth/change-password', { current_password: a.password, new_password: 'a-much-longer-password' }, { 'idempotency-key': 'k1' });
    expect(first.status).toBe(200);
    // Same key and body: answered from the stored result even though the current password no longer matches.
    const again = await a.api.post('/auth/change-password', { current_password: a.password, new_password: 'a-much-longer-password' }, { 'idempotency-key': 'k1' });
    expect(again.status).toBe(200);
    const other = await a.api.post('/auth/change-password', { current_password: 'x', new_password: 'another-long-password' }, { 'idempotency-key': 'k1' });
    expect(other.status).toBe(409);
  });
});
