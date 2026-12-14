import fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { resetConfig } from '../src/core/config';
import { withOwner } from '../src/core/db';
import { hashPassword } from '../src/core/security';
import consoleModule from '../src/modules/console/index';
import { makeAgency, makeClient, signIn, uniq } from './helpers';
import { CONSOLE, addBookings, anonymousConsole, callEndpoint, expectNoSecrets, journal, makeAdmin, makeConsoleAgency, makePlan, moduleEndpoints, platformDate } from './console.fixtures';

const TEMP_PASSWORD = /^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/;

async function tryLogin(app: any, email: string, password: string) {
  return makeClient(app).post('/auth/login', { email, password });
}

/** A second person in the agency, written directly: `role` is one of the standard role codes. */
async function addUser(agencyId: string, role: string, over: Record<string, unknown> = {}): Promise<{ id: string; email: string }> {
  const email = `${uniq(role)}@example.test`;
  return withOwner(async (db) => {
    const user = await db.insert('app_user', { agency_id: agencyId, email, full_name: 'Salma Bennis', password_hash: await hashPassword('another-long-password'), ...over });
    const roleRow = await db.one('SELECT id FROM role WHERE agency_id = $1 AND code = $2', [agencyId, role]);
    await db.insert('user_role', { agency_id: agencyId, user_id: user.id, role_id: roleRow.id });
    return { id: user.id as string, email };
  });
}

describe('console: creating an agency', () => {
  it('creates the account with a trial period, and the owner signs in on /api with the one-time password', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { max_users: 5 });
    const slug = uniq('atlas-');
    const ownerEmail = `${uniq('gerant')}@example.test`;
    const res = await admin.api.post('/agencies', {
      slug,
      legal_name: 'Atlas Horizons SARL',
      trade_name: 'Atlas Horizons',
      city: 'Marrakech',
      phone: '0524000000',
      email: '',
      licence_type: 'ODV',
      licence_no: 'ODV-0000',
      owner_email: ownerEmail.toUpperCase(),
      owner_full_name: 'Yassine El Amrani',
      plan_id: plan.id,
      trial_days: 10,
    });
    expect(res.status).toBe(200);
    const created = res.body;
    expect(created).toMatchObject({
      slug,
      legal_name: 'Atlas Horizons SARL',
      trade_name: 'Atlas Horizons',
      status: 'trial',
      city: 'Marrakech',
      email: null,
      licence_type: 'ODV',
      plan_id: plan.id,
      plan_code: plan.code,
      plan_name: plan.name,
      subscription_status: 'trial',
      subscription_starts_on: await platformDate(0),
      subscription_ends_on: await platformDate(10),
      users_count: 1,
      bookings_count: 0,
      last_login_at: null,
      owner: { email: ownerEmail, full_name: 'Yassine El Amrani', must_change_password: true },
    });
    expect(created.temporary_password).toMatch(TEMP_PASSWORD);
    expect(created.settings).toBeUndefined();
    expectNoSecrets(created);

    // Stored only as a hash, and written to neither journal.
    const stored = await withOwner((db) => db.one('SELECT password_hash, must_change_password FROM app_user WHERE id = $1', [created.owner.id]));
    expect(stored.password_hash.startsWith('scrypt$')).toBe(true);
    expect(stored.password_hash).not.toContain(created.temporary_password);
    expect(stored.must_change_password).toBe(true);
    const leaked = await withOwner(async (db) => ({
      platform: await db.scalar<number>(`SELECT count(*)::int FROM platform_audit_log WHERE detail::text LIKE '%' || $1 || '%'`, [created.temporary_password]),
      agency: await db.scalar<number>(`SELECT count(*)::int FROM audit_log WHERE agency_id = $2 AND (detail::text LIKE '%' || $1 || '%' OR summary LIKE '%' || $1 || '%')`, [created.temporary_password, created.id]),
    }));
    expect(leaked).toEqual({ platform: 0, agency: 0 });

    const lines = await journal(`action = 'agency.created' AND target_id = $1`, [created.id]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ admin_id: admin.id, target_type: 'agency' });
    expect(lines[0].detail).toMatchObject({ slug, owner_email: ownerEmail, plan_code: plan.code, trial_days: 10 });

    // The owner really gets in, and is told to choose a password.
    const owner = await signIn(admin.app, ownerEmail, created.temporary_password);
    const me = await owner.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ email: ownerEmail, must_change_password: true });
    expect(me.body.agency).toMatchObject({ id: created.id, slug, status: 'trial' });
    expect(me.body.permissions).toContain('bookings.confirm');
    expect(me.body.branches).toHaveLength(1);
    // The agency sees in its own journal that BrandHub created the account.
    const own = await withOwner((db) => db.query(`SELECT action, user_id FROM audit_log WHERE agency_id = $1 AND action LIKE 'platform.%'`, [created.id]));
    expect(own).toEqual([{ action: 'platform.account_created', user_id: null }]);
  });

  it('creates without a plan (no period) and with trial_days 0 (active at once)', async () => {
    const admin = await makeAdmin();
    const bare = await makeConsoleAgency(admin);
    expect(bare).toMatchObject({ status: 'trial', plan_id: null, plan_code: null, subscription_id: null, subscription_status: null, subscription_ends_on: null });

    const plan = await makePlan(admin, { price_minor: 120000 });
    const paid = await makeConsoleAgency(admin, { plan_id: plan.id, trial_days: 0 });
    expect(paid).toMatchObject({ status: 'active', plan_id: plan.id, subscription_status: 'active', subscription_starts_on: await platformDate(0), subscription_ends_on: null });
    const period = await withOwner((db) => db.one('SELECT status, price_minor, currency FROM agency_subscription WHERE id = $1', [paid.subscription_id]));
    expect(period).toMatchObject({ status: 'active', price_minor: 120000, currency: 'MAD' });

    // Default trial: 14 days.
    const trial = await makeConsoleAgency(admin, { plan_id: plan.id });
    expect(trial).toMatchObject({ status: 'trial', subscription_status: 'trial', subscription_ends_on: await platformDate(14) });
  });

  it('refuses what cannot be created', async () => {
    const admin = await makeAdmin();
    const first = await makeConsoleAgency(admin);
    const base = { legal_name: 'Rif Voyages SARL', trade_name: 'Rif Voyages', owner_full_name: 'Karim Tazi' };

    const sameSlug = await admin.api.post('/agencies', { ...base, slug: first.slug, owner_email: `${uniq('o')}@example.test` });
    expect(sameSlug.status).toBe(409);
    expect(sameSlug.body.error).toMatchObject({ code: 'conflict', details: { field: 'slug' } });

    const sameEmail = await admin.api.post('/agencies', { ...base, slug: uniq('rif-'), owner_email: first.owner.email });
    expect(sameEmail.status).toBe(409);
    expect(sameEmail.body.error).toMatchObject({ code: 'conflict', details: { field: 'owner_email' } });

    for (const slug of ['Rif', 'ab', '-rif-', 'rif voyages', 'rif_voyages']) {
      const bad = await admin.api.post('/agencies', { ...base, slug, owner_email: `${uniq('o')}@example.test` });
      expect(bad.status, slug).toBe(400);
      expect(bad.body.error.code).toBe('validation');
    }
    const badEmail = await admin.api.post('/agencies', { ...base, slug: uniq('rif-'), owner_email: 'not-an-email' });
    expect(badEmail.status).toBe(400);
    const unknownField = await admin.api.post('/agencies', { ...base, slug: uniq('rif-'), owner_email: `${uniq('o')}@example.test`, status: 'active' });
    expect(unknownField.status).toBe(400);
    const trialWithoutPlan = await admin.api.post('/agencies', { ...base, slug: uniq('rif-'), owner_email: `${uniq('o')}@example.test`, trial_days: 30 });
    expect(trialWithoutPlan.status).toBe(400);

    const noPlan = await admin.api.post('/agencies', { ...base, slug: uniq('rif-'), owner_email: `${uniq('o')}@example.test`, plan_id: '00000000-0000-4000-8000-000000000000' });
    expect(noPlan.status).toBe(404);
    const retired = await makePlan(admin, { is_active: false });
    const offPlan = await admin.api.post('/agencies', { ...base, slug: uniq('rif-'), owner_email: `${uniq('o')}@example.test`, plan_id: retired.id });
    expect(offPlan.status).toBe(422);
    expect(offPlan.body.error.code).toBe('plan_inactive');
  });
});

describe('console: reading agencies', () => {
  it('lists with search and filters, each line with its plan, period, counts and last sign-in', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin);
    const mark = uniq('zagora');
    const a = await makeConsoleAgency(admin, { slug: `${mark}-a`, trade_name: 'Zagora Évasion', plan_id: plan.id });
    const b = await makeConsoleAgency(admin, { slug: `${mark}-b`, trade_name: 'Zagora Tours' });
    await signIn(admin.app, a.owner.email, a.temporary_password);
    await addBookings(a.id, 3);
    await admin.api.post(`/agencies/${b.id}/suspend`, { reason: 'Dossier incomplet' });

    const all = await admin.api.get(`/agencies?q=${mark}`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    // Most recent first.
    expect(all.body.items.map((i: any) => i.id)).toEqual([b.id, a.id]);
    const lineA = all.body.items[1];
    expect(lineA).toMatchObject({ slug: a.slug, status: 'trial', plan_code: plan.code, subscription_status: 'trial', subscription_ends_on: await platformDate(14), users_count: 1, bookings_count: 3 });
    expect(typeof lineA.last_login_at).toBe('string');
    expect(all.body.items[0]).toMatchObject({ status: 'suspended', suspended_reason: 'Dossier incomplet', plan_code: null, bookings_count: 0, last_login_at: null });
    expectNoSecrets(all.body);

    expect((await admin.api.get(`/agencies?q=${mark}&status=suspended`)).body.items.map((i: any) => i.id)).toEqual([b.id]);
    expect((await admin.api.get(`/agencies?q=${mark}&plan_id=${plan.id}`)).body.items.map((i: any) => i.id)).toEqual([a.id]);
    expect((await admin.api.get(`/agencies?q=${encodeURIComponent('ZAGORA ÉVASION')}`)).body.items.map((i: any) => i.id)).toContain(a.id);
    const paged = await admin.api.get(`/agencies?q=${mark}&limit=1&offset=1`);
    expect(paged.body.total).toBe(2);
    expect(paged.body.items.map((i: any) => i.id)).toEqual([a.id]);
    // A search character that LIKE would read as a wildcard matches nothing by itself.
    expect((await admin.api.get(`/agencies?q=${mark}%25`)).body.total).toBe(0);
    expect((await admin.api.get('/agencies?status=nope')).status).toBe(400);
  });

  it('shows one agency: identity, users, twelve months of counts, periods and journal, and none of its business rows', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin);
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id });
    const cashier = await addUser(agency.id, 'cashier');
    await addBookings(agency.id, 4);
    await addBookings(agency.id, 2, `now() - interval '40 days'`);
    await signIn(admin.app, agency.owner.email, agency.temporary_password);

    const res = await admin.api.get(`/agencies/${agency.id}`);
    expect(res.status).toBe(200);
    const d = res.body;
    expect(d).toMatchObject({ id: agency.id, slug: agency.slug, status: 'trial', plan_code: plan.code, branches_count: 1, users_count: 2, bookings_count: 6 });
    expect(d.users).toHaveLength(2);
    expect(d.users[0]).toMatchObject({ id: agency.owner.id, email: agency.owner.email, is_owner: true, roles: ['owner'], is_active: true, must_change_password: true });
    expect(typeof d.users[0].last_login_at).toBe('string');
    expect(d.users[1]).toMatchObject({ id: cashier.id, is_owner: false, roles: ['cashier'], last_login_at: null });

    expect(d.usage_by_month).toHaveLength(12);
    const thisMonth = (await platformDate(0)).slice(0, 7);
    expect(d.usage_by_month[11].month).toBe(thisMonth);
    expect(d.usage_by_month.map((m: any) => m.month)).toEqual([...d.usage_by_month.map((m: any) => m.month)].sort());
    expect(d.usage_by_month.reduce((sum: number, m: any) => sum + m.bookings_created, 0)).toBe(6);
    expect(d.usage_by_month[11].bookings_created).toBeGreaterThanOrEqual(4);
    expect(d.usage_by_month[11].sign_ins).toBe(1);
    expect(d.usage_by_month[11].customers_created).toBe(0);

    expect(d.subscriptions).toHaveLength(1);
    expect(d.subscriptions[0]).toMatchObject({ agency_id: agency.id, plan_id: plan.id, plan_code: plan.code, status: 'trial', effective_status: 'trial' });
    expect(d.audit.map((l: any) => l.action)).toContain('agency.created');
    expect(d.audit[0]).toMatchObject({ admin_id: admin.id, admin_email: admin.email, admin_full_name: 'Admin Test' });
    // Accounts, counts and dates only.
    expect(d.settings).toBeUndefined();
    expect(d.bookings).toBeUndefined();
    expectNoSecrets(d);

    expect((await admin.api.get('/agencies/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await admin.api.get('/agencies/not-an-id')).status).toBe(400);
  });

  it('reports usage against the plan limits without enforcing them', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { max_users: 1, max_branches: 1, max_bookings_per_month: 5 });
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id });
    await addUser(agency.id, 'sales_agent');
    await addUser(agency.id, 'cashier', { is_active: false });
    await addBookings(agency.id, 3);
    await addBookings(agency.id, 9, `now() - interval '45 days'`);

    const res = await admin.api.get(`/agencies/${agency.id}/usage`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      agency_id: agency.id,
      month: (await platformDate(0)).slice(0, 7),
      plan_id: plan.id,
      plan_code: plan.code,
      plan_name: plan.name,
      subscription_status: 'trial',
      users: { used: 2, limit: 1, over: true },
      branches: { used: 1, limit: 1, over: false },
      bookings_this_month: { used: 3, limit: 5, over: false },
      enforced: { users: true, branches: true, bookings_this_month: false },
    });

    const bare = await makeConsoleAgency(admin);
    const none = await admin.api.get(`/agencies/${bare.id}/usage`);
    expect(none.body).toMatchObject({ plan_id: null, plan_code: null, subscription_status: null, users: { used: 1, limit: null, over: false }, branches: { used: 1, limit: null, over: false }, bookings_this_month: { used: 0, limit: null, over: false } });
    expect((await admin.api.get('/agencies/00000000-0000-4000-8000-000000000000/usage')).status).toBe(404);
  });
});

describe('console: changing an agency', () => {
  it('updates identity fields and journals what changed', async () => {
    const admin = await makeAdmin();
    const agency = await makeConsoleAgency(admin);
    const other = await makeConsoleAgency(admin);
    const newSlug = uniq('souss-');

    const res = await admin.api.patch(`/agencies/${agency.id}`, { slug: newSlug, trade_name: 'Souss Voyages', ice: '001234567000089', city: '', email: 'Contact@Souss.example', licence_type: null });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: agency.id, slug: newSlug, trade_name: 'Souss Voyages', ice: '001234567000089', city: null, email: 'contact@souss.example', licence_type: null, legal_name: agency.legal_name });
    expectNoSecrets(res.body);

    const lines = await journal(`action = 'agency.updated' AND target_id = $1`, [agency.id]);
    expect(lines).toHaveLength(1);
    expect(lines[0].admin_id).toBe(admin.id);
    expect(lines[0].detail.changes).toMatchObject({ slug: { from: agency.slug, to: newSlug }, city: { from: 'Marrakech', to: null }, licence_type: { from: 'ODV', to: null } });
    expect(Object.keys(lines[0].detail.changes).sort()).toEqual(['city', 'email', 'ice', 'licence_type', 'slug', 'trade_name']);

    // Sending the same values again changes nothing and writes nothing.
    expect((await admin.api.patch(`/agencies/${agency.id}`, { trade_name: 'Souss Voyages' })).status).toBe(200);
    expect(await journal(`action = 'agency.updated' AND target_id = $1`, [agency.id])).toHaveLength(1);

    const taken = await admin.api.patch(`/agencies/${agency.id}`, { slug: other.slug });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'conflict', details: { field: 'slug' } });
    // Status, settings and money rules are not identity: refused as unknown fields.
    expect((await admin.api.patch(`/agencies/${agency.id}`, { status: 'active' })).status).toBe(400);
    expect((await admin.api.patch(`/agencies/${agency.id}`, { settings: {} })).status).toBe(400);
    expect((await admin.api.patch(`/agencies/${agency.id}`, { legal_name: '' })).status).toBe(400);
    expect((await admin.api.patch('/agencies/00000000-0000-4000-8000-000000000000', { city: 'Agadir' })).status).toBe(404);
  });

  it('suspends (users signed out, sign-in refused), reactivates, and closes for good', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin);
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id });
    const owner = await signIn(admin.app, agency.owner.email, agency.temporary_password);
    const second = await addUser(agency.id, 'sales_agent');
    const sales = await signIn(admin.app, second.email, 'another-long-password');
    expect((await owner.get('/auth/me')).status).toBe(200);

    expect((await admin.api.post(`/agencies/${agency.id}/suspend`, {})).status).toBe(400);
    expect((await admin.api.post(`/agencies/${agency.id}/suspend`, { reason: ' ' })).status).toBe(400);
    const suspended = await admin.api.post(`/agencies/${agency.id}/suspend`, { reason: 'Impayé depuis 60 jours' });
    expect(suspended.status).toBe(200);
    expect(suspended.body).toMatchObject({ id: agency.id, status: 'suspended', suspended_reason: 'Impayé depuis 60 jours' });

    // Every session of the agency is ended, and nobody gets back in.
    expect((await owner.get('/auth/me')).status).toBe(401);
    expect((await sales.get('/auth/me')).status).toBe(401);
    const refused = await tryLogin(admin.app, agency.owner.email, agency.temporary_password);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('agency_suspended');
    const open = await withOwner((db) => db.scalar<number>('SELECT count(*)::int FROM user_session WHERE agency_id = $1 AND revoked_at IS NULL', [agency.id]));
    expect(open).toBe(0);

    const again = await admin.api.post(`/agencies/${agency.id}/suspend`, { reason: 'Encore' });
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe('bad_status');
    const notTrial = await admin.api.post(`/agencies/${agency.id}/activate`);
    expect(notTrial.status).toBe(422);
    expect(notTrial.body.error.code).toBe('bad_status');

    const back = await admin.api.post(`/agencies/${agency.id}/reactivate`);
    expect(back.status).toBe(200);
    // Its period is still a running trial, so it goes back on trial.
    expect(back.body).toMatchObject({ status: 'trial', suspended_reason: null });
    // The old sessions stay ended; a fresh sign-in works.
    expect((await owner.get('/auth/me')).status).toBe(401);
    const ownerAgain = await signIn(admin.app, agency.owner.email, agency.temporary_password);
    expect((await ownerAgain.get('/auth/me')).status).toBe(200);
    const twice = await admin.api.post(`/agencies/${agency.id}/reactivate`);
    expect(twice.status).toBe(422);
    expect(twice.body.error.code).toBe('bad_status');

    // A period already agreed for later, to see what closing does to it.
    const later = await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: plan.id, starts_on: await platformDate(20), ends_on: await platformDate(50) });
    expect(later.status).toBe(200);

    expect((await admin.api.post(`/agencies/${agency.id}/close`, {})).status).toBe(400);
    const closed = await admin.api.post(`/agencies/${agency.id}/close`, { reason: "Cessation d'activité" });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ status: 'closed', suspended_reason: "Cessation d'activité", subscription_id: agency.subscription_id, subscription_status: 'cancelled', subscription_ends_on: await platformDate(0) });
    // The running period stops today, the one to come never starts; both stay as history.
    const periods = await withOwner((db) => db.query('SELECT id, status, starts_on, ends_on FROM agency_subscription WHERE agency_id = $1 ORDER BY starts_on', [agency.id]));
    expect(periods).toEqual([
      { id: agency.subscription_id, status: 'cancelled', starts_on: await platformDate(0), ends_on: await platformDate(0) },
      { id: later.body.id, status: 'cancelled', starts_on: await platformDate(20), ends_on: await platformDate(50) },
    ]);
    expect((await ownerAgain.get('/auth/me')).status).toBe(401);
    const shut = await tryLogin(admin.app, agency.owner.email, agency.temporary_password);
    expect(shut.status).toBe(403);
    expect(shut.body.error.code).toBe('agency_closed');

    // Closed is final here.
    for (const [verb, body] of [['reactivate', {}], ['suspend', { reason: 'Trop tard' }], ['close', { reason: 'Encore' }], ['activate', {}]] as const) {
      const res = await admin.api.post(`/agencies/${agency.id}/${verb}`, body);
      expect(res.status, verb).toBe(422);
      expect(res.body.error.code, verb).toBe('bad_status');
    }
    for (const res of [
      await admin.api.patch(`/agencies/${agency.id}`, { city: 'Agadir' }),
      await admin.api.post(`/agencies/${agency.id}/reset-owner-password`, {}),
      await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: plan.id, starts_on: await platformDate(1) }),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('agency_closed');
    }
    // The data stays.
    const kept = await withOwner((db) => db.one('SELECT (SELECT count(*)::int FROM app_user WHERE agency_id = $1) AS users, (SELECT count(*)::int FROM branch WHERE agency_id = $1) AS branches', [agency.id]));
    expect(kept).toEqual({ users: 2, branches: 1 });
    expect((await admin.api.get(`/agencies/${agency.id}`)).body.status).toBe('closed');

    const actions = (await journal(`target_type = 'agency' AND target_id = $1`, [agency.id])).map((l) => l.action);
    expect(actions).toEqual(['agency.created', 'agency.suspended', 'agency.reactivated', 'agency.closed']);
    const [suspendLine] = await journal(`action = 'agency.suspended' AND target_id = $1`, [agency.id]);
    expect(suspendLine).toMatchObject({ admin_id: admin.id, detail: { reason: 'Impayé depuis 60 jours', previous_status: 'trial', sessions_revoked: 2 } });
    const [closeLine] = await journal(`action = 'agency.closed' AND target_id = $1`, [agency.id]);
    expect(closeLine.detail).toMatchObject({ reason: "Cessation d'activité", previous_status: 'trial', sessions_revoked: 1 });
    expect([...closeLine.detail.subscriptions_cancelled].sort()).toEqual([agency.subscription_id, later.body.id].sort());
    // The agency's own journal says BrandHub acted, without saying who or why.
    const own = await withOwner((db) => db.query(`SELECT action, user_id, summary FROM audit_log WHERE agency_id = $1 AND action LIKE 'platform.%' ORDER BY id`, [agency.id]));
    expect(own.map((l) => l.action)).toEqual(['platform.account_created', 'platform.account_suspended', 'platform.account_reactivated', 'platform.account_closed']);
    expect(own.every((l) => l.user_id === null && !String(l.summary).includes('Impayé'))).toBe(true);
  });

  it('ends a trial by hand, reactivates an active agency as active, and lets the administrator choose', async () => {
    const admin = await makeAdmin();
    const agency = await makeConsoleAgency(admin);
    const active = await admin.api.post(`/agencies/${agency.id}/activate`);
    expect(active.status).toBe(200);
    expect(active.body.status).toBe('active');
    expect((await admin.api.post(`/agencies/${agency.id}/activate`)).body.error.code).toBe('bad_status');
    expect(await journal(`action = 'agency.activated' AND target_id = $1`, [agency.id])).toHaveLength(1);

    await admin.api.post(`/agencies/${agency.id}/suspend`, { reason: 'Contrôle du dossier' });
    expect((await admin.api.post(`/agencies/${agency.id}/reactivate`)).body.status).toBe('active');
    await admin.api.post(`/agencies/${agency.id}/suspend`, { reason: 'Contrôle du dossier' });
    expect((await admin.api.post(`/agencies/${agency.id}/reactivate`, { status: 'trial' })).body.status).toBe('trial');
    expect((await admin.api.post(`/agencies/${agency.id}/reactivate`, { status: 'closed' })).status).toBe(400);
  });

  it('resets the password of a chosen active owner and signs that owner out', async () => {
    const admin = await makeAdmin();
    const agency = await makeConsoleAgency(admin);
    const owner = await signIn(admin.app, agency.owner.email, agency.temporary_password);

    const res = await admin.api.post(`/agencies/${agency.id}/reset-owner-password`);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: agency.owner.id, email: agency.owner.email, full_name: 'Yassine El Amrani', must_change_password: true });
    expect(res.body.temporary_password).toMatch(TEMP_PASSWORD);
    expect(res.body.temporary_password).not.toBe(agency.temporary_password);
    // No AGENCY_HOST in the tests: the console is not told an address it would have to guess.
    expect(res.body.sign_in_url).toBeNull();
    expect(agency.sign_in_url).toBeNull();
    expectNoSecrets(res.body);

    expect((await owner.get('/auth/me')).status).toBe(401);
    const old = await tryLogin(admin.app, agency.owner.email, agency.temporary_password);
    expect(old.status).toBe(401);
    const fresh = await signIn(admin.app, agency.owner.email, res.body.temporary_password);
    expect((await fresh.get('/auth/me')).body.user.must_change_password).toBe(true);

    const [line] = await journal(`action = 'agency.owner_password_reset' AND target_id = $1`, [agency.id]);
    expect(line).toMatchObject({ admin_id: admin.id, detail: { user_id: agency.owner.id, email: agency.owner.email, sessions_revoked: 1 } });
    expect(JSON.stringify(line.detail)).not.toContain(res.body.temporary_password);

    // Several owners: the administrator has to say which one.
    const coOwner = await addUser(agency.id, 'owner');
    const sales = await addUser(agency.id, 'sales_agent');
    const stranger = await makeAgency();
    const choose = await admin.api.post(`/agencies/${agency.id}/reset-owner-password`, {});
    expect(choose.status).toBe(422);
    expect(choose.body.error.code).toBe('owner_choice_required');
    expect(choose.body.error.details.owners.map((o: any) => o.id)).toEqual([agency.owner.id, coOwner.id]);
    expectNoSecrets(choose.body);
    for (const userId of [sales.id, stranger.ownerId]) {
      const wrong = await admin.api.post(`/agencies/${agency.id}/reset-owner-password`, { user_id: userId });
      expect(wrong.status).toBe(422);
      expect(wrong.body.error.code).toBe('not_active_owner');
    }
    const chosen = await admin.api.post(`/agencies/${agency.id}/reset-owner-password`, { user_id: coOwner.id });
    expect(chosen.status).toBe(200);
    expect(chosen.body.user.id).toBe(coOwner.id);
    await signIn(admin.app, coOwner.email, chosen.body.temporary_password);
    // The other owner keeps their session and password.
    expect((await fresh.get('/auth/me')).status).toBe(200);
    // The stranger's owner was never touched.
    expect((await stranger.api.get('/auth/me')).status).toBe(200);

    await withOwner((db) => db.exec('UPDATE app_user SET is_active = false WHERE agency_id = $1', [agency.id]));
    const nobody = await admin.api.post(`/agencies/${agency.id}/reset-owner-password`, {});
    expect(nobody.status).toBe(422);
    expect(nobody.body.error.code).toBe('no_active_owner');
  });
});

describe('console: who may call it', () => {
  it('walks, in these tests, exactly the endpoints the module declares', async () => {
    const probe = fastify();
    const declared: string[] = [];
    probe.addHook('onRoute', (r) => {
      for (const method of [r.method].flat()) if (method !== 'HEAD') declared.push(`${method} ${r.url}`);
    });
    await probe.register(consoleModule);
    await probe.ready();
    await probe.close();
    const walked = moduleEndpoints(':id').map(([method, url]) => `${method} ${url}`);
    expect(walked.sort()).toEqual(declared.sort());
    expect(new Set(walked).size).toBe(walked.length);
  });

  it('answers nothing without a console session: no cookie, a tenant cookie, or a tenant token dressed as a console cookie', async () => {
    const tenant = await makeAgency();
    const admin = await makeAdmin();
    const agency = await makeConsoleAgency(admin);
    const anonymous = await anonymousConsole();
    const withTenantCookie = makeClient(tenant.app, tenant.api.cookie, CONSOLE);
    const dressedUp = makeClient(tenant.app, tenant.api.cookie.replace('vsid=', 'vcsid='), CONSOLE);
    expect(tenant.api.cookie.startsWith('vsid=')).toBe(true);

    for (const client of [anonymous, withTenantCookie, dressedUp]) {
      // Every endpoint of the module, aimed at a real agency.
      for (const endpoint of moduleEndpoints(agency.id)) {
        const res = await callEndpoint(client, endpoint);
        expect(res.status, `${endpoint[0]} ${endpoint[1]}`).toBe(401);
        expect(res.body.error.code).toBe('unauthorized');
      }
    }
    // Nothing happened to the agency they aimed at.
    expect((await admin.api.get(`/agencies/${agency.id}`)).body).toMatchObject({ status: 'trial', city: 'Marrakech', suspended_reason: null });
    expect((await journal(`target_type = 'agency' AND target_id = $1`, [agency.id])).map((l) => l.action)).toEqual(['agency.created']);

    // And the other way round: a console session is nobody on the agencies' API.
    expect((await makeClient(admin.app, admin.api.cookie).get('/auth/me')).status).toBe(401);
    expect((await makeClient(admin.app, admin.api.cookie.replace('vcsid=', 'vsid=')).get('/auth/me')).status).toBe(401);

    // A write without the application header is refused before anything else.
    const noHeader = await admin.app.inject({ method: 'POST', url: `${CONSOLE}/agencies/${agency.id}/suspend`, headers: { cookie: admin.api.cookie, 'content-type': 'application/json' }, payload: JSON.stringify({ reason: 'Sans en-tête' }) });
    expect(noHeader.statusCode).toBe(403);
    expect(JSON.parse(noHeader.body).error.code).toBe('csrf');
  });
});

describe('the address handed over with a one-time password', () => {
  it('is the agency application on AGENCY_HOST, when the server knows it', async () => {
    const admin = await makeAdmin();
    const agency = await makeConsoleAgency(admin);
    process.env.AGENCY_HOST = 'Voyage.Example.Test';
    resetConfig();
    try {
      const res = await admin.api.post(`/agencies/${agency.id}/reset-owner-password`);
      expect(res.status).toBe(200);
      expect(res.body.sign_in_url).toBe('https://voyage.example.test/');
    } finally {
      delete process.env.AGENCY_HOST;
      resetConfig();
    }
  });
});
