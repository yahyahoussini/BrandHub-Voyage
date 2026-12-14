import { beforeAll, describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLE_PRESETS } from '@voyage/shared';
import { type Client, TEST_PASSWORD, type TestAgency, makeAgency, makeClient, signIn, uniq } from './helpers';

async function roleId(a: TestAgency, code: string): Promise<string> {
  return a.tenant(async (db) => (await db.one('SELECT id FROM role WHERE code = $1', [code])).id as string);
}

type RoleIds = Record<'owner' | 'director' | 'branch_manager' | 'sales_agent' | 'cashier' | 'accountant' | 'operations' | 'guide' | 'viewer', string>;

async function roleIds(a: TestAgency): Promise<RoleIds> {
  const rows = await a.tenant((db) => db.query('SELECT id, code FROM role WHERE is_system'));
  return Object.fromEntries(rows.map((r) => [r.code, r.id])) as RoleIds;
}

async function journal(a: TestAgency, action: string, entityId?: string): Promise<any[]> {
  return a.tenant((db) => db.query('SELECT * FROM audit_log WHERE action = $1 AND ($2::uuid IS NULL OR entity_id = $2) ORDER BY id', [action, entityId ?? null]));
}

/** A user created through the API with the given roles, signed in with the temporary password it was given. */
async function createUser(a: TestAgency, api: Client, roles: { role_id: string; branch_id?: string | null }[], over: Record<string, unknown> = {}) {
  const email = `${uniq('user')}@example.test`;
  const res = await api.post('/users', { email, full_name: 'Salma Bennani', roles, ...over });
  if (res.status !== 200) throw new Error(`user not created: ${res.status} ${JSON.stringify(res.body)}`);
  // The new user replaces the one-time password first, as the application makes them do, then works.
  const userApi = await signIn(a.app, email, res.body.temporary_password);
  const changed = await userApi.post('/auth/change-password', { current_password: res.body.temporary_password, new_password: TEST_PASSWORD });
  if (changed.status !== 200) throw new Error(`password not changed: ${changed.status} ${JSON.stringify(changed.body)}`);
  return { id: res.body.id as string, email, temporaryPassword: res.body.temporary_password as string, password: TEST_PASSWORD, body: res.body, api: userApi };
}

function dayInCasablanca(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date(Date.now() + offsetDays * 86400_000));
}

describe('settings: /agency', () => {
  let a: TestAgency;
  beforeAll(async () => {
    a = await makeAgency({ tradeName: 'Atlas Voyages' });
  });

  it('answers the identity and the resolved rules to any signed-in user', async () => {
    const res = await a.api.get('/agency');
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(a.agencyId);
    expect(res.body.trade_name).toBe('Atlas Voyages');
    expect(res.body.status).toBe('active');
    expect(res.body.default_currency).toBe('MAD');
    expect(res.body.settings.deposit_percent).toBe(50);
    expect(res.body.settings.booking_ref_prefix).toBe('BV');
    expect(res.body.settings_defaults.balance_due_days_before).toBe(15);
    expect(res.body.subscription).toBeNull();
    expect(res.body.limits).toEqual({ plan_code: null, plan_name: null, max_users: null, max_branches: null, max_bookings_per_month: null });
    expect(res.body.usage).toMatchObject({ active_users: 1, active_branches: 1, bookings_this_month: 0 });

    const guide = await a.userWithRole('guide');
    expect((await guide.api.get('/agency')).status).toBe(200);
    expect((await makeClient(a.app).get('/agency')).status).toBe(401);
  });

  it('shows the subscription BrandHub attached, read-only', async () => {
    const b = await makeAgency();
    const { withOwner } = await import('../src/core/db');
    await withOwner(async (db) => {
      const plan = await db.insert('plan', { code: uniq('plan'), name: 'Essentiel', max_users: 5, max_branches: 2 });
      await db.insert('agency_subscription', { agency_id: b.agencyId, plan_id: plan.id, status: 'active', starts_on: '2026-01-01' });
    });
    const res = await b.api.get('/agency');
    expect(res.body.subscription).toMatchObject({ status: 'active', plan_name: 'Essentiel', max_users: 5, max_branches: 2, starts_on: '2026-01-01', ends_on: null });
  });

  it('updates the profile, stores empty text as null and writes the journal', async () => {
    const res = await a.api.patch('/agency', {
      legal_name: 'Atlas Voyages SARL AU',
      trade_name: 'Atlas Voyages Fès',
      licence_type: 'ODV',
      licence_no: '12/2020',
      ice: '001234567000089',
      rc: '45678',
      if_no: '11223344',
      patente: '35791113',
      cnss: '7654321',
      address: '12 avenue Hassan II',
      city: 'Fès',
      phone: '+212 5 35 00 00 00',
      email: 'Contact@Atlas-Voyages.example',
      website: 'https://atlas-voyages.example',
      default_locale: 'ar',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ legal_name: 'Atlas Voyages SARL AU', licence_type: 'ODV', ice: '001234567000089', city: 'Fès', email: 'contact@atlas-voyages.example', default_locale: 'ar' });

    const cleared = await a.api.patch('/agency', { website: '', cnss: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.website).toBeNull();
    expect(cleared.body.cnss).toBeNull();
    expect(cleared.body.rc).toBe('45678');

    const lines = await journal(a, 'agency.updated');
    expect(lines).toHaveLength(2);
    expect(lines[0].detail.changed).toContain('ice');
    expect(lines[1].detail.changed.sort()).toEqual(['cnss', 'website']);
    expect(lines[1].user_id).toBe(a.ownerId);
  });

  it('merges the rules key by key', async () => {
    const first = await a.api.patch('/agency', { settings: { deposit_percent: 30, booking_ref_prefix: 'OM' } });
    expect(first.status).toBe(200);
    expect(first.body.settings).toMatchObject({ deposit_percent: 30, booking_ref_prefix: 'OM', balance_due_days_before: 15 });
    const second = await a.api.patch('/agency', { settings: { mahram_required_under_age: 45, stamp_duty_cash_enabled: false, document_footer: 'Licence ODV 12/2020' } });
    expect(second.status).toBe(200);
    expect(second.body.settings).toMatchObject({ deposit_percent: 30, booking_ref_prefix: 'OM', mahram_required_under_age: 45, stamp_duty_cash_enabled: false, document_footer: 'Licence ODV 12/2020' });

    // Only what was changed is stored: an untouched rule keeps following the product's default.
    const stored = await a.tenant((db) => db.scalar<Record<string, unknown>>('SELECT settings FROM agency WHERE id = $1', [a.agencyId]));
    expect(Object.keys(stored ?? {}).sort()).toEqual(['booking_ref_prefix', 'deposit_percent', 'document_footer', 'mahram_required_under_age', 'stamp_duty_cash_enabled']);
    // The next request works with the new rules.
    expect((await a.api.get('/auth/me')).body.agency.settings.deposit_percent).toBe(30);

    const lines = await journal(a, 'agency.settings_updated');
    expect(lines[0].detail.changed.deposit_percent).toEqual({ from: 50, to: 30 });

    // Saving the same value again is not a change.
    await a.api.patch('/agency', { settings: { deposit_percent: 30 } });
    expect(await journal(a, 'agency.settings_updated')).toHaveLength(2);
  });

  it('keeps the list of places where passports are stored, trimmed, and journals it only when it changes', async () => {
    const b = await makeAgency();
    expect((await b.api.get('/agency')).body.settings.passport_storage_places).toEqual([]);
    const saved = await b.api.patch('/agency', { settings: { passport_storage_places: [' Coffre ', 'Armoire 2', 'خزانة'] } });
    expect(saved.status).toBe(200);
    expect(saved.body.settings.passport_storage_places).toEqual(['Coffre', 'Armoire 2', 'خزانة']);
    expect((await b.api.get('/auth/me')).body.agency.settings.passport_storage_places).toEqual(['Coffre', 'Armoire 2', 'خزانة']);
    const lines = await journal(b, 'agency.settings_updated');
    expect(lines).toHaveLength(1);
    expect(lines[0].detail.changed.passport_storage_places).toEqual({ from: [], to: ['Coffre', 'Armoire 2', 'خزانة'] });
    // The same list sent again is not a change; another order is.
    await b.api.patch('/agency', { settings: { passport_storage_places: ['Coffre', 'Armoire 2', 'خزانة'] } });
    expect(await journal(b, 'agency.settings_updated')).toHaveLength(1);
    await b.api.patch('/agency', { settings: { passport_storage_places: ['Armoire 2', 'Coffre'] } });
    expect(await journal(b, 'agency.settings_updated')).toHaveLength(2);
  });

  it('keeps both changes when two people save different rules at the same moment', async () => {
    const b = await makeAgency();
    const [one, two] = await Promise.all([b.api.patch('/agency', { settings: { quote_valid_days: 10 } }), b.api.patch('/agency', { settings: { option_hold_hours: 24 } })]);
    expect(one.status).toBe(200);
    expect(two.status).toBe(200);
    expect((await b.api.get('/agency')).body.settings).toMatchObject({ quote_valid_days: 10, option_hold_hours: 24 });
  });

  it('refuses values outside the sane ranges and keys that are not rules', async () => {
    const bad: Record<string, unknown>[] = [
      { deposit_percent: 101 },
      { deposit_percent: -1 },
      { deposit_percent: 12.5 },
      { stamp_duty_cash_bp: 10_001 },
      { margin_vat_rate_bp: -5 },
      { balance_due_days_before: -1 },
      { quote_valid_days: -3 },
      { booking_ref_prefix: '' },
      { booking_ref_prefix: 'TOOLONG' },
      { receipt_prefix: 'r' },
      { invoice_prefix: 'F-1' },
      { stamp_duty_cash_enabled: 'yes' },
      { cash_alert_minor: 10.5 },
      { passport_min_validity_months: -1 },
      { passport_storage_places: 'Coffre' },
      { passport_storage_places: ['Coffre', ''] },
      { passport_storage_places: ['Coffre', 'coffre'] },
      { passport_storage_places: ['x'.repeat(61)] },
      { mahram_required_under_age: 0 },
      { not_a_rule: 1 },
    ];
    for (const settings of bad) {
      const res = await a.api.patch('/agency', { settings });
      expect(res.status, JSON.stringify(settings)).toBe(400);
      expect(res.body.error.code).toBe('validation');
    }
    const res = await a.api.patch('/agency', { settings: { deposit_percent: 150 } });
    expect(res.body.error.details.issues[0].path).toBe('settings.deposit_percent');
    // Nothing of a refused request is kept.
    expect((await a.api.get('/agency')).body.settings.deposit_percent).toBe(30);
  });

  it('never lets status, slug or plan be edited here', async () => {
    for (const body of [{ status: 'active' }, { slug: 'autre-agence' }, { plan: 'pro' }, { plan_id: a.agencyId }, { default_currency: 'EUR' }, { suspended_reason: null }]) {
      const res = await a.api.patch('/agency', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('validation');
    }
    for (const body of [{ ice: '12345' }, { email: 'not-an-address' }, { licence_type: 'XX' }, { default_locale: 'es' }, { legal_name: '' }, { website: 'not a site' }, { phone: 'abc' }]) {
      expect((await a.api.patch('/agency', body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('accepts as logo only an image uploaded for the agency', async () => {
    const [logo, scan] = await a.tenant(async (db) => [
      await db.insert('attachment', { entity_type: 'agency', entity_id: a.agencyId, kind: 'logo', file_name: 'logo.png', mime_type: 'image/png', size_bytes: 10, storage_key: 'k1' }),
      await db.insert('attachment', { entity_type: 'agency', entity_id: a.agencyId, kind: 'licence', file_name: 'licence.pdf', mime_type: 'application/pdf', size_bytes: 10, storage_key: 'k2' }),
    ]);
    const pdf = await a.api.patch('/agency', { logo_attachment_id: scan.id });
    expect(pdf.status).toBe(422);
    expect(pdf.body.error.code).toBe('bad_logo');
    expect((await a.api.patch('/agency', { logo_attachment_id: '6f0e2d0e-6a3a-4b53-9d0e-3c7f2f4a1b11' })).body.error.code).toBe('bad_logo');
    const ok = await a.api.patch('/agency', { logo_attachment_id: logo.id });
    expect(ok.status).toBe(200);
    expect(ok.body.logo_attachment_id).toBe(logo.id);
  });

  it('is only for those who manage the agency', async () => {
    for (const code of ['sales_agent', 'cashier', 'viewer', 'director']) {
      const user = await a.userWithRole(code);
      const res = await user.api.patch('/agency', { city: 'Rabat' });
      expect(res.status, code).toBe(403);
      expect((await user.api.get('/agency')).status, code).toBe(200);
    }
  });
});

describe('settings: /branches', () => {
  let a: TestAgency;
  beforeAll(async () => {
    a = await makeAgency();
  });

  it('creates, lists and edits branches', async () => {
    const created = await a.api.post('/branches', { code: 'fes-01', name: 'Agence Fès', city: 'Fès', phone: '' });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ code: 'FES-01', name: 'Agence Fès', city: 'Fès', phone: null, is_active: true, is_head_office: false, active_user_count: 0 });

    const dup = await a.api.post('/branches', { code: 'FES-01', name: 'Encore Fès' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate');
    expect((await a.api.post('/branches', { code: 'bad code!', name: 'X' })).status).toBe(400);
    expect((await a.api.post('/branches', { code: 'OK', name: '' })).status).toBe(400);

    const list = await a.api.get('/branches');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((b: any) => b.code)).toEqual(['SIEGE', 'FES-01']);
    expect(list.body.items[0].active_user_count).toBe(1);
    expect((await a.api.get('/branches?q=fès')).body.items).toHaveLength(1);

    const patched = await a.api.patch(`/branches/${created.body.id}`, { name: 'Agence Fès Médina', address: '3 rue Talaa Kebira' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ name: 'Agence Fès Médina', address: '3 rue Talaa Kebira', city: 'Fès' });
    expect((await journal(a, 'branch.created', created.body.id))).toHaveLength(1);
    expect((await journal(a, 'branch.updated', created.body.id))[0].detail.changed.sort()).toEqual(['address', 'name']);
  });

  it('moves the head office by naming the new one', async () => {
    const b = await makeAgency();
    const second = (await b.api.post('/branches', { code: 'RBT', name: 'Rabat' })).body;
    expect((await b.api.patch(`/branches/${second.id}`, { is_head_office: false })).status).toBe(400);
    const moved = await b.api.patch(`/branches/${second.id}`, { is_head_office: true });
    expect(moved.body.is_head_office).toBe(true);
    const list = (await b.api.get('/branches')).body.items;
    expect(list.filter((x: any) => x.is_head_office).map((x: any) => x.code)).toEqual(['RBT']);
  });

  it('never deactivates the last active branch, the head office, or a branch active users are tied to', async () => {
    const b = await makeAgency();
    const last = await b.api.post(`/branches/${b.branchId}/deactivate`);
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('last_active_branch');

    const tanger = (await b.api.post('/branches', { code: 'TNG', name: 'Tanger' })).body;
    const head = await b.api.post(`/branches/${b.branchId}/deactivate`);
    expect(head.status).toBe(422);
    expect(head.body.error.code).toBe('head_office');

    // One user works from Tanger (home branch and role limited to it), another only holds a role limited to it.
    const agent = await b.userWithRole('sales_agent', { branchId: tanger.id });
    const cashier = await b.userWithRole('cashier');
    const cashierRole = await roleId(b, 'cashier');
    expect((await b.api.put(`/users/${cashier.userId}/roles`, { roles: [{ role_id: cashierRole, branch_id: tanger.id }] })).status).toBe(200);

    const refused = await b.api.post(`/branches/${tanger.id}/deactivate`);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('branch_has_users');
    expect(refused.body.error.message).toContain('Test sales_agent');
    const named = refused.body.error.details.users;
    expect(named.map((u: any) => u.id).sort()).toEqual([agent.userId, cashier.userId].sort());
    expect(named.find((u: any) => u.id === agent.userId)).toMatchObject({ home_branch: true, role_limited_here: true, email: agent.email });
    expect(named.find((u: any) => u.id === cashier.userId)).toMatchObject({ home_branch: false, role_limited_here: true });

    // A deactivated user no longer holds the branch open; the other one is moved.
    expect((await b.api.patch(`/users/${agent.userId}`, { is_active: false })).status).toBe(200);
    expect((await b.api.post(`/branches/${tanger.id}/deactivate`)).body.error.details.users).toHaveLength(1);
    expect((await b.api.put(`/users/${cashier.userId}/roles`, { roles: [{ role_id: cashierRole, branch_id: null }] })).status).toBe(200);

    const done = await b.api.post(`/branches/${tanger.id}/deactivate`);
    expect(done.status).toBe(200);
    expect(done.body.is_active).toBe(false);
    expect(await journal(b, 'branch.deactivated', tanger.id)).toHaveLength(1);
    // Asking again changes nothing and writes nothing.
    expect((await b.api.post(`/branches/${tanger.id}/deactivate`)).status).toBe(200);
    expect(await journal(b, 'branch.deactivated', tanger.id)).toHaveLength(1);
    expect((await b.api.get('/branches?is_active=true')).body.total).toBe(1);

    // An inactive branch takes no new user, no role limit, and cannot become the head office.
    expect((await b.api.patch(`/users/${cashier.userId}`, { branch_id: tanger.id })).body.error.code).toBe('branch_inactive');
    expect((await b.api.put(`/users/${cashier.userId}/roles`, { roles: [{ role_id: cashierRole, branch_id: tanger.id }] })).body.error.code).toBe('branch_inactive');
    expect((await b.api.patch(`/branches/${tanger.id}`, { is_head_office: true })).body.error.code).toBe('branch_inactive');

    const back = await b.api.post(`/branches/${tanger.id}/activate`);
    expect(back.status).toBe(200);
    expect(back.body.is_active).toBe(true);
    expect(await journal(b, 'branch.activated', tanger.id)).toHaveLength(1);
  });

  it('is closed to roles that do not manage the agency, and to other agencies', async () => {
    for (const code of ['sales_agent', 'cashier', 'viewer']) {
      const user = await a.userWithRole(code);
      expect((await user.api.get('/branches')).status, code).toBe(403);
      expect((await user.api.post('/branches', { code: 'X1', name: 'X' })).status, code).toBe(403);
      expect((await user.api.patch(`/branches/${a.branchId}`, { name: 'X' })).status, code).toBe(403);
      expect((await user.api.post(`/branches/${a.branchId}/deactivate`)).status, code).toBe(403);
    }
    // A director manages users, so reads the branches, but does not change them.
    const director = await a.userWithRole('director');
    expect((await director.api.get('/branches')).status).toBe(200);
    expect((await director.api.post('/branches', { code: 'X2', name: 'X' })).status).toBe(403);

    const other = await makeAgency();
    expect((await other.api.patch(`/branches/${a.branchId}`, { name: 'Volée' })).status).toBe(404);
    expect((await other.api.post(`/branches/${a.branchId}/deactivate`)).status).toBe(404);
    expect((await other.api.get('/branches')).body.items.map((b: any) => b.id)).not.toContain(a.branchId);
  });
});

describe('settings: /users', () => {
  let a: TestAgency;
  let roles: RoleIds;
  beforeAll(async () => {
    a = await makeAgency();
    roles = await roleIds(a);
  });

  it('creates a user with a one-time temporary password', async () => {
    const email = `${uniq('Nadia')}@Example.test`;
    const res = await a.api.post('/users', { email, full_name: 'Nadia El Idrissi', phone: '0661000000', branch_id: a.branchId, roles: [{ role_id: roles.sales_agent, branch_id: null }] });
    expect(res.status).toBe(200);
    expect(res.body.email).toBe(email.toLowerCase());
    expect(res.body.temporary_password).toMatch(/^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/);
    expect(res.body.must_change_password).toBe(true);
    expect(res.body.is_active).toBe(true);
    expect(res.body.locale).toBe('fr');
    expect(res.body.password_hash).toBeUndefined();
    expect(res.body.roles).toEqual([{ role_id: roles.sales_agent, code: 'sales_agent', name: 'Agent commercial', is_system: true, branch_id: null }]);

    // Only the hash is stored.
    const stored = await a.tenant((db) => db.one('SELECT password_hash FROM app_user WHERE id = $1', [res.body.id]));
    expect(stored.password_hash).toMatch(/^scrypt\$/);
    expect(stored.password_hash).not.toContain(res.body.temporary_password);

    const api = await signIn(a.app, email.toLowerCase(), res.body.temporary_password);
    const me = await api.get('/auth/me');
    expect(me.body.user.must_change_password).toBe(true);
    expect(me.body.permissions).toContain('crm.write');

    const line = (await journal(a, 'user.created', res.body.id))[0];
    expect(line.detail.roles).toEqual([{ role: 'sales_agent', branch_id: null }]);
    expect(JSON.stringify(line)).not.toContain(res.body.temporary_password);

    const got = await a.api.get(`/users/${res.body.id}`);
    expect(got.status).toBe(200);
    expect(got.body.temporary_password).toBeUndefined();
    expect(got.body.active_session_count).toBe(1);
  });

  it('refuses an e-mail already used anywhere on the platform', async () => {
    const other = await makeAgency();
    const same = await a.api.post('/users', { email: a.ownerEmail.toUpperCase(), full_name: 'Deux Fois' });
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe('duplicate');
    const elsewhere = await a.api.post('/users', { email: other.ownerEmail, full_name: 'Autre Agence' });
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body.error.code).toBe('duplicate');
    expect(JSON.stringify(elsewhere.body)).not.toContain(other.agencyId);

    expect((await a.api.post('/users', { email: 'pas-une-adresse', full_name: 'Sans Adresse' })).status).toBe(400);
    expect((await a.api.post('/users', { email: `${uniq('x')}@example.test`, full_name: 'X' })).status).toBe(400);
    expect((await a.api.post('/users', { email: `${uniq('x')}@example.test`, full_name: 'Mot de Passe', password: 'choisi-par-moi' })).status).toBe(400);
    expect((await a.api.post('/users', { email: `${uniq('x')}@example.test`, full_name: 'Sans Agence', branch_id: other.branchId })).status).toBe(404);
  });

  it('does not keep a replayable copy of an answer that carries a password', async () => {
    const res = await a.api.post('/users', { email: `${uniq('idem')}@example.test`, full_name: 'Clé Répétée' }, { 'idempotency-key': uniq('k') });
    expect(res.status).toBe(400);
    const user = await createUser(a, a.api, []);
    expect((await a.api.post(`/users/${user.id}/reset-password`, {}, { 'idempotency-key': uniq('k') })).status).toBe(400);
    expect(await a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM idempotency_key'))).toBe(0);
  });

  it('lists users with their roles and filters', async () => {
    const tanger = (await a.api.post('/branches', { code: uniq('T').toUpperCase().slice(0, 10), name: 'Tanger' })).body;
    const limited = await createUser(a, a.api, [{ role_id: roles.cashier, branch_id: tanger.id }], { full_name: 'Youssef Tazi', branch_id: tanger.id });
    const list = await a.api.get('/users?limit=200');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(list.body.items.length);
    const owner = list.body.items.find((u: any) => u.id === a.ownerId);
    expect(owner.roles.map((r: any) => r.code)).toEqual(['owner']);
    expect(owner.password_hash).toBeUndefined();
    expect((await a.api.get('/users?q=tazi')).body.items.map((u: any) => u.id)).toEqual([limited.id]);
    expect((await a.api.get(`/users?branch_id=${tanger.id}`)).body.items.map((u: any) => u.id)).toEqual([limited.id]);
    expect((await a.api.get(`/users?role_id=${roles.owner}`)).body.items.map((u: any) => u.id)).toEqual([a.ownerId]);
    expect((await a.api.get('/users?is_active=false')).body.total).toBe(0);
    // The role limit reaches the session.
    expect((await limited.api.get('/auth/me')).body.branch_ids).toEqual([tanger.id]);

    // Names for pickers are open to everyone, and carry nothing else.
    const dir = await limited.api.get('/users/directory');
    expect(dir.status).toBe(200);
    expect(Object.keys(dir.body.items[0]).sort()).toEqual(['branch_id', 'full_name', 'id', 'is_active']);
    expect(dir.body.items.map((u: any) => u.id)).toContain(a.ownerId);
  });

  it('edits a user, deactivates (sessions end) and reactivates', async () => {
    const user = await createUser(a, a.api, [{ role_id: roles.viewer }]);
    const patched = await a.api.patch(`/users/${user.id}`, { full_name: 'Salma Bennani Alaoui', phone: '0662000000', locale: 'ar', branch_id: a.branchId });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ full_name: 'Salma Bennani Alaoui', phone: '0662000000', locale: 'ar', branch_id: a.branchId });
    expect((await journal(a, 'user.updated', user.id))[0].detail.changed.sort()).toEqual(['branch_id', 'full_name', 'locale', 'phone']);
    expect((await a.api.patch(`/users/${user.id}`, { branch_id: '6f0e2d0e-6a3a-4b53-9d0e-3c7f2f4a1b11' })).status).toBe(404);

    expect((await user.api.get('/auth/me')).status).toBe(200);
    const off = await a.api.patch(`/users/${user.id}`, { is_active: false });
    expect(off.status).toBe(200);
    expect(off.body.is_active).toBe(false);
    expect(off.body.active_session_count).toBe(0);
    expect((await user.api.get('/auth/me')).status).toBe(401);
    await expect(signIn(a.app, user.email, user.password)).rejects.toThrow(/sign-in failed/);
    expect(await journal(a, 'user.deactivated', user.id)).toHaveLength(1);

    const on = await a.api.patch(`/users/${user.id}`, { is_active: true });
    expect(on.body.is_active).toBe(true);
    expect(await journal(a, 'user.activated', user.id)).toHaveLength(1);
    expect((await (await signIn(a.app, user.email, user.password)).get('/auth/me')).status).toBe(200);
  });

  it('changes the address a user signs in with, and keeps both addresses in the journal', async () => {
    const user = await createUser(a, a.api, [{ role_id: roles.viewer }]);
    const next = `${uniq('next')}@example.test`;
    const changed = await a.api.patch(`/users/${user.id}`, { email: `  ${next.toUpperCase()} ` });
    expect(changed.status).toBe(200);
    expect(changed.body.email).toBe(next);
    const lines = await journal(a, 'user.email_changed', user.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].detail).toEqual({ from: user.email, to: next });
    expect(lines[0].summary).toContain(user.email);
    expect(lines[0].summary).toContain(next);
    // The address is not one of the profile fields: no second line says the profile changed.
    expect(await journal(a, 'user.updated', user.id)).toHaveLength(0);

    // The password stays. The session that was open goes on; the next sign-in uses the new address only.
    expect((await user.api.get('/auth/me')).status).toBe(200);
    await expect(signIn(a.app, user.email, user.password)).rejects.toThrow(/sign-in failed/);
    expect((await (await signIn(a.app, next, user.password)).get('/auth/me')).status).toBe(200);

    // The same address again changes nothing and writes nothing.
    expect((await a.api.patch(`/users/${user.id}`, { email: next })).status).toBe(200);
    expect(await journal(a, 'user.email_changed', user.id)).toHaveLength(1);

    // An address already used, in this agency or another, is refused as at creation, without saying where.
    const other = await makeAgency();
    for (const taken of [a.ownerEmail, other.ownerEmail]) {
      const res = await a.api.patch(`/users/${user.id}`, { email: taken });
      expect(res.status, taken).toBe(409);
      expect(res.body.error.code).toBe('duplicate');
      expect(res.body.error.details.field).toBe('email');
      expect(JSON.stringify(res.body)).not.toContain(other.agencyId);
    }
    expect((await a.api.patch(`/users/${user.id}`, { email: 'pas-une-adresse' })).status).toBe(400);
    expect((await a.api.get(`/users/${user.id}`)).body.email).toBe(next);
  });

  it('resets a password: new temporary password, every session ended', async () => {
    const user = await createUser(a, a.api, [{ role_id: roles.cashier }]);
    const second = await signIn(a.app, user.email, user.password);
    const res = await a.api.post(`/users/${user.id}/reset-password`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, id: user.id, email: user.email, sessions_revoked: 2 });
    expect(res.body.temporary_password).toMatch(/^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/);
    expect(res.body.temporary_password).not.toBe(user.temporaryPassword);
    expect((await user.api.get('/auth/me')).status).toBe(401);
    expect((await second.get('/auth/me')).status).toBe(401);
    await expect(signIn(a.app, user.email, user.password)).rejects.toThrow(/sign-in failed/);
    const again = await signIn(a.app, user.email, res.body.temporary_password);
    expect((await again.get('/auth/me')).body.user.must_change_password).toBe(true);
    const line = (await journal(a, 'user.password_reset', user.id))[0];
    expect(JSON.stringify(line)).not.toContain(res.body.temporary_password);

    const own = await a.api.post(`/users/${a.ownerId}/reset-password`);
    expect(own.status).toBe(422);
    expect(own.body.error.code).toBe('own_password');
  });

  it('replaces the roles of a user in full', async () => {
    const tanger = (await a.api.post('/branches', { code: uniq('R').toUpperCase().slice(0, 10), name: 'Rabat' })).body;
    const user = await createUser(a, a.api, [{ role_id: roles.viewer }]);
    const res = await a.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: roles.sales_agent, branch_id: tanger.id }, { role_id: roles.cashier, branch_id: null }] });
    expect(res.status).toBe(200);
    expect(res.body.roles.map((r: any) => [r.code, r.branch_id])).toEqual([['sales_agent', tanger.id], ['cashier', null]]);
    const me = await user.api.get('/auth/me');
    expect(me.body.permissions).toContain('payments.collect');
    expect(me.body.permissions).not.toContain('audit.read');
    expect((await journal(a, 'user.roles_replaced', user.id))[0].detail.roles).toEqual([{ role: 'sales_agent', branch_id: tanger.id }, { role: 'cashier', branch_id: null }]);

    const none = await a.api.put(`/users/${user.id}/roles`, { roles: [] });
    expect(none.body.roles).toEqual([]);
    expect((await user.api.get('/auth/me')).body.permissions).toEqual([]);

    const twice = await a.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: roles.viewer, branch_id: null }, { role_id: roles.viewer }] });
    expect(twice.status).toBe(400);
    expect((await a.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: '6f0e2d0e-6a3a-4b53-9d0e-3c7f2f4a1b11', branch_id: null }] })).status).toBe(404);
    expect((await a.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: roles.viewer, branch_id: '6f0e2d0e-6a3a-4b53-9d0e-3c7f2f4a1b11' }] })).status).toBe(404);
    expect((await a.api.put(`/users/${user.id}/roles`, [{ role_id: roles.viewer, branch_id: null }])).status).toBe(400);
    const other = await makeAgency();
    const foreignRole = await roleId(other, 'viewer');
    expect((await a.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: foreignRole, branch_id: null }] })).status).toBe(404);
    // A refused replacement leaves the roles as they were.
    expect((await a.api.get(`/users/${user.id}`)).body.roles).toEqual([]);

    const ownerLimited = await a.api.put(`/users/${user.id}/roles`, { roles: [{ role_id: roles.owner, branch_id: tanger.id }] });
    expect(ownerLimited.status).toBe(422);
    expect(ownerLimited.body.error.code).toBe('owner_all_branches');
  });

  it('ends the sessions of a user on request', async () => {
    const user = await createUser(a, a.api, [{ role_id: roles.viewer }]);
    const res = await a.api.post(`/users/${user.id}/revoke-sessions`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, revoked: 1 });
    expect((await user.api.get('/auth/me')).status).toBe(401);
    expect(await journal(a, 'user.sessions_revoked', user.id)).toHaveLength(1);
    // The password still works: only the open sessions ended.
    expect((await (await signIn(a.app, user.email, user.password)).get('/auth/me')).status).toBe(200);
  });

  it('protects the owner: not yourself, not your own owner role, never the last owner', async () => {
    const b = await makeAgency();
    const ids = await roleIds(b);

    const self = await b.api.patch(`/users/${b.ownerId}`, { is_active: false });
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('cannot_deactivate_self');

    const ownRole = await b.api.put(`/users/${b.ownerId}/roles`, { roles: [{ role_id: ids.director, branch_id: null }] });
    expect(ownRole.status).toBe(422);
    expect(ownRole.body.error.code).toBe('own_owner_role');
    // Adding a role beside the owner role is fine.
    expect((await b.api.put(`/users/${b.ownerId}/roles`, { roles: [{ role_id: ids.owner, branch_id: null }, { role_id: ids.cashier, branch_id: null }] })).status).toBe(200);

    // Someone who holds every right through a role of the agency's own, but is not an owner.
    const full = await b.api.post('/roles', { code: 'gerant', name: 'Gérant', permissions: [...PERMISSIONS] });
    expect(full.status).toBe(200);
    const manager = await createUser(b, b.api, [{ role_id: full.body.id }]);

    const lastByDeactivation = await manager.api.patch(`/users/${b.ownerId}`, { is_active: false });
    expect(lastByDeactivation.status).toBe(422);
    expect(lastByDeactivation.body.error.code).toBe('last_owner');
    const lastByRoles = await manager.api.put(`/users/${b.ownerId}/roles`, { roles: [{ role_id: ids.director, branch_id: null }] });
    expect(lastByRoles.status).toBe(422);
    expect(lastByRoles.body.error.code).toBe('last_owner');
    // Both refusals left the owner as they were.
    const owner = (await b.api.get(`/users/${b.ownerId}`)).body;
    expect(owner.is_active).toBe(true);
    expect(owner.roles.map((r: any) => r.code).sort()).toEqual(['cashier', 'owner']);

    // An owner who is deactivated does not count: the second owner cannot then lose the role.
    const second = await createUser(b, b.api, [{ role_id: ids.owner }]);
    expect((await second.api.patch(`/users/${b.ownerId}`, { is_active: false })).status).toBe(200);
    expect((await manager.api.put(`/users/${second.id}/roles`, { roles: [] })).body.error.code).toBe('last_owner');
    // With two active owners, one may lose the role.
    expect((await second.api.patch(`/users/${b.ownerId}`, { is_active: true })).status).toBe(200);
    expect((await second.api.put(`/users/${b.ownerId}/roles`, { roles: [{ role_id: ids.director, branch_id: null }] })).status).toBe(200);
  });

  it('does not let user management be a way up', async () => {
    const director = await a.userWithRole('director');
    const agent = await a.userWithRole('sales_agent');

    // A director manages users…
    expect((await director.api.get('/users')).status).toBe(200);
    expect((await director.api.put(`/users/${agent.userId}/roles`, { roles: [{ role_id: roles.branch_manager, branch_id: null }] })).status).toBe(200);
    // …but cannot hand out a role that holds more than they do,
    const up = await director.api.put(`/users/${agent.userId}/roles`, { roles: [{ role_id: roles.owner, branch_id: null }] });
    expect(up.status).toBe(422);
    expect(up.body.error.code).toBe('role_beyond_own_rights');
    expect(up.body.error.details.missing).toEqual(['settings.manage']);
    const created = await director.api.post('/users', { email: `${uniq('up')}@example.test`, full_name: 'Par le Haut', roles: [{ role_id: roles.owner, branch_id: null }] });
    expect(created.status).toBe(422);
    expect(created.body.error.code).toBe('role_beyond_own_rights');
    // …nor take over or disarm an account that holds more than they do.
    for (const res of [
      await director.api.post(`/users/${a.ownerId}/reset-password`),
      await director.api.patch(`/users/${a.ownerId}`, { is_active: false }),
      await director.api.patch(`/users/${a.ownerId}`, { email: `${uniq('taken')}@example.test` }),
      await director.api.put(`/users/${a.ownerId}/roles`, { roles: [] }),
      await director.api.post(`/users/${a.ownerId}/revoke-sessions`),
    ]) {
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('user_outranks_you');
    }
    expect((await a.api.get('/auth/me')).status).toBe(200);
  });

  it('is closed to roles that do not manage users, and to other agencies', async () => {
    const target = await a.userWithRole('guide');
    for (const code of ['sales_agent', 'cashier', 'viewer']) {
      const user = await a.userWithRole(code);
      expect((await user.api.get('/users')).status, code).toBe(403);
      expect((await user.api.get(`/users/${target.userId}`)).status, code).toBe(403);
      expect((await user.api.post('/users', { email: `${uniq('no')}@example.test`, full_name: 'Non Autorisé' })).status, code).toBe(403);
      expect((await user.api.patch(`/users/${target.userId}`, { full_name: 'Autre Nom' })).status, code).toBe(403);
      expect((await user.api.post(`/users/${target.userId}/reset-password`)).status, code).toBe(403);
      expect((await user.api.put(`/users/${target.userId}/roles`, { roles: [] })).status, code).toBe(403);
      expect((await user.api.post(`/users/${target.userId}/revoke-sessions`)).status, code).toBe(403);
      expect((await user.api.get('/users/directory')).status, code).toBe(200);
    }

    const other = await makeAgency();
    expect((await other.api.get(`/users/${target.userId}`)).status).toBe(404);
    expect((await other.api.patch(`/users/${target.userId}`, { full_name: 'Volé' })).status).toBe(404);
    expect((await other.api.post(`/users/${target.userId}/reset-password`)).status).toBe(404);
    expect((await other.api.put(`/users/${target.userId}/roles`, { roles: [] })).status).toBe(404);
    expect((await other.api.post(`/users/${target.userId}/revoke-sessions`)).status).toBe(404);
    expect((await other.api.get('/users?limit=500')).body.items.map((u: any) => u.id)).not.toContain(target.userId);
    expect((await target.api.get('/auth/me')).status).toBe(200);
  });
});

describe('settings: /roles and /permissions', () => {
  let a: TestAgency;
  beforeAll(async () => {
    a = await makeAgency();
  });

  it('lists the standard roles with their three names and user counts', async () => {
    await a.userWithRole('cashier');
    const res = await a.api.get('/roles');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(ROLE_PRESETS.length);
    expect(res.body.items.map((r: any) => r.code)).toEqual(ROLE_PRESETS.map((p) => p.code));
    const owner = res.body.items.find((r: any) => r.code === 'owner');
    expect(owner).toMatchObject({ name: 'Propriétaire', name_ar: 'المالك', name_en: 'Owner', is_system: true, user_count: 1 });
    expect(owner.permissions).toEqual([...PERMISSIONS]);
    expect(res.body.items.find((r: any) => r.code === 'cashier').user_count).toBe(1);
    expect(res.body.items.find((r: any) => r.code === 'guide').user_count).toBe(0);
  });

  it('creates, edits and deletes a role of the agency', async () => {
    const created = await a.api.post('/roles', { code: 'Chef_Visa', name: 'Responsable visas', name_ar: 'مسؤول التأشيرات', name_en: '', permissions: ['visa.write', 'crm.read', 'visa.read', 'visa.read'] });
    expect(created.status).toBe(200);
    // Rights come back in the product's order, once each.
    expect(created.body).toMatchObject({ code: 'chef_visa', name: 'Responsable visas', name_ar: 'مسؤول التأشيرات', name_en: null, is_system: false, user_count: 0, permissions: ['crm.read', 'visa.read', 'visa.write'] });

    const dup = await a.api.post('/roles', { code: 'chef_visa', name: 'Encore', permissions: [] });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate');
    expect((await a.api.post('/roles', { code: 'owner', name: 'Faux propriétaire', permissions: [] })).status).toBe(409);
    expect((await a.api.post('/roles', { code: 'x', name: 'Trop court', permissions: [] })).status).toBe(400);
    expect((await a.api.post('/roles', { code: 'pirate', name: 'Pirate', permissions: ['bookings.read', 'everything.do'] })).status).toBe(400);
    expect((await a.api.post('/roles', { code: 'systeme', name: 'Système', permissions: [], is_system: true })).status).toBe(400);

    const patched = await a.api.patch(`/roles/${created.body.id}`, { name_en: 'Visa lead', permissions: ['crm.read', 'visa.read', 'bookings.read'] });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ name_en: 'Visa lead', permissions: ['crm.read', 'bookings.read', 'visa.read'] });
    expect((await a.api.patch(`/roles/${created.body.id}`, { code: 'autre' })).status).toBe(400);
    const line = (await journal(a, 'role.updated', created.body.id))[0];
    expect(line.detail).toEqual({ added: ['bookings.read'], removed: ['visa.write'], renamed: ['name_en'] });
    // Nothing changed, nothing written.
    await a.api.patch(`/roles/${created.body.id}`, { name_en: 'Visa lead' });
    expect(await journal(a, 'role.updated', created.body.id)).toHaveLength(1);

    // The change reaches whoever holds the role at their next request.
    const holder = await createUser(a, a.api, [{ role_id: created.body.id }]);
    expect((await holder.api.get('/auth/me')).body.permissions).toEqual(['bookings.read', 'crm.read', 'visa.read']);
    expect((await a.api.get('/roles')).body.items.find((r: any) => r.id === created.body.id).user_count).toBe(1);

    const used = await a.api.del(`/roles/${created.body.id}`);
    expect(used.status).toBe(422);
    expect(used.body.error.code).toBe('role_in_use');
    expect(used.body.error.details.user_count).toBe(1);
    expect((await a.api.put(`/users/${holder.id}/roles`, { roles: [] })).status).toBe(200);
    const gone = await a.api.del(`/roles/${created.body.id}`);
    expect(gone.status).toBe(200);
    expect(gone.body).toEqual({ ok: true });
    expect((await a.api.del(`/roles/${created.body.id}`)).status).toBe(404);
    expect(await journal(a, 'role.deleted', created.body.id)).toHaveLength(1);
  });

  it('keeps the standard roles read-only', async () => {
    const viewer = await roleId(a, 'viewer');
    const patch = await a.api.patch(`/roles/${viewer}`, { permissions: [...PERMISSIONS] });
    expect(patch.status).toBe(422);
    expect(patch.body.error.code).toBe('system_role');
    expect((await a.api.patch(`/roles/${viewer}`, { name: 'Autre nom' })).body.error.code).toBe('system_role');
    const del = await a.api.del(`/roles/${viewer}`);
    expect(del.status).toBe(422);
    expect(del.body.error.code).toBe('system_role');
    expect((await a.api.get('/roles')).body.total).toBeGreaterThanOrEqual(ROLE_PRESETS.length);
  });

  it('does not let a role be a way to rights its author lacks', async () => {
    const b = await makeAgency();
    const partial = await b.api.post('/roles', { code: 'admin_local', name: 'Admin local', permissions: ['settings.manage', 'users.manage', 'crm.read', 'crm.write'] });
    const admin = await createUser(b, b.api, [{ role_id: partial.body.id }]);

    const beyond = await admin.api.post('/roles', { code: 'tout', name: 'Tout', permissions: ['crm.read', 'payments.void'] });
    expect(beyond.status).toBe(422);
    expect(beyond.body.error.code).toBe('role_beyond_own_rights');
    expect(beyond.body.error.details.missing).toEqual(['payments.void']);

    const within = await admin.api.post('/roles', { code: 'accueil', name: 'Accueil', permissions: ['crm.read'] });
    expect(within.status).toBe(200);
    const widened = await admin.api.patch(`/roles/${within.body.id}`, { permissions: ['crm.read', 'finance.write'] });
    expect(widened.status).toBe(422);
    expect(widened.body.error.code).toBe('role_beyond_own_rights');

    // A right that was already in the role is not weighed again when something else is edited.
    const caisse = await b.api.post('/roles', { code: 'caisse_plus', name: 'Caisse plus', permissions: ['payments.read', 'payments.collect'] });
    const kept = await admin.api.patch(`/roles/${caisse.body.id}`, { permissions: ['payments.read', 'payments.collect', 'crm.read'] });
    expect(kept.status).toBe(200);
    expect(kept.body.permissions).toEqual(['crm.read', 'payments.read', 'payments.collect']);
  });

  it('answers the catalogue of rights with labels in three languages', async () => {
    const res = await a.api.get('/permissions');
    expect(res.status).toBe(200);
    const all = res.body.groups.flatMap((g: any) => g.permissions);
    expect(all.map((p: any) => p.code).sort()).toEqual([...PERMISSIONS].sort());
    for (const group of res.body.groups) {
      expect(group.label.fr && group.label.ar && group.label.en, group.id).toBeTruthy();
      for (const p of group.permissions) expect(p.label.fr && p.label.ar && p.label.en, p.code).toBeTruthy();
    }
    expect(res.body.groups[0]).toMatchObject({ id: 'admin', label: { fr: 'Administration' } });
  });

  it('is closed to roles that do not manage the agency, and to other agencies', async () => {
    const custom = await a.api.post('/roles', { code: 'stagiaire', name: 'Stagiaire', permissions: ['crm.read'] });
    for (const code of ['sales_agent', 'cashier', 'viewer']) {
      const user = await a.userWithRole(code);
      expect((await user.api.get('/roles')).status, code).toBe(403);
      expect((await user.api.get('/permissions')).status, code).toBe(403);
      expect((await user.api.post('/roles', { code: 'libre', name: 'Libre', permissions: [] })).status, code).toBe(403);
      expect((await user.api.patch(`/roles/${custom.body.id}`, { name: 'Autre' })).status, code).toBe(403);
      expect((await user.api.del(`/roles/${custom.body.id}`)).status, code).toBe(403);
    }
    // A director gives roles, so reads them, but does not define them.
    const director = await a.userWithRole('director');
    expect((await director.api.get('/roles')).status).toBe(200);
    expect((await director.api.get('/permissions')).status).toBe(200);
    expect((await director.api.post('/roles', { code: 'libre', name: 'Libre', permissions: [] })).status).toBe(403);

    const other = await makeAgency();
    expect((await other.api.patch(`/roles/${custom.body.id}`, { name: 'Volé' })).status).toBe(404);
    expect((await other.api.del(`/roles/${custom.body.id}`)).status).toBe(404);
    expect((await other.api.get('/roles')).body.items.map((r: any) => r.id)).not.toContain(custom.body.id);
  });
});

describe('settings: /audit-log', () => {
  it('reads the journal newest first, with names and filters', async () => {
    const a = await makeAgency();
    const director = await a.userWithRole('director');
    const branch = (await a.api.post('/branches', { code: 'AGA', name: 'Agadir' })).body;
    await a.api.patch(`/branches/${branch.id}`, { city: 'Agadir' });
    const created = await director.api.post('/users', { email: `${uniq('audit')}@example.test`, full_name: 'Khadija Amrani' });
    expect(created.status).toBe(200);

    const all = await a.api.get('/audit-log');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(all.body.items.length);
    const ids = all.body.items.map((l: any) => l.id);
    expect(ids).toEqual([...ids].sort((x, y) => y - x));
    expect(all.body.items[0]).toMatchObject({ action: 'user.created', entity_type: 'app_user', entity_id: created.body.id, user_id: director.userId, user_name: 'Test director', summary: expect.stringContaining('Khadija Amrani') });

    const byEntity = await a.api.get(`/audit-log?entity_type=branch&entity_id=${branch.id}`);
    expect(byEntity.body.items.map((l: any) => l.action)).toEqual(['branch.updated', 'branch.created']);
    expect(byEntity.body.items[0].user_name).toBe('Propriétaire Test');
    expect(byEntity.body.items[0].detail.changed).toEqual(['city']);

    expect((await a.api.get('/audit-log?entity_type=branch')).body.total).toBe(2);
    expect((await a.api.get(`/audit-log?user_id=${director.userId}`)).body.items.every((l: any) => l.user_id === director.userId)).toBe(true);
    expect((await a.api.get(`/audit-log?user_id=${director.userId}&action=user.`)).body.total).toBe(1);
    // `action` is a prefix, read literally.
    expect((await a.api.get('/audit-log?action=branch.')).body.total).toBe(2);
    expect((await a.api.get('/audit-log?action=branch.cre')).body.total).toBe(1);
    expect((await a.api.get('/audit-log?action=created')).body.total).toBe(0);
    expect((await a.api.get('/audit-log?action=branch%25')).body.total).toBe(0);
    expect((await a.api.get('/audit-log?q=agadir')).body.total).toBe(2);

    const today = dayInCasablanca();
    expect((await a.api.get(`/audit-log?entity_type=branch&from=${today}&to=${today}`)).body.total).toBe(2);
    expect((await a.api.get(`/audit-log?entity_type=branch&to=${dayInCasablanca(-1)}`)).body.total).toBe(0);
    expect((await a.api.get(`/audit-log?entity_type=branch&from=${dayInCasablanca(1)}`)).body.total).toBe(0);
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const inAnHour = new Date(Date.now() + 3600_000).toISOString();
    expect((await a.api.get(`/audit-log?entity_type=branch&from=${hourAgo}&to=${inAnHour}`)).body.total).toBe(2);
    expect((await a.api.get(`/audit-log?entity_type=branch&from=${inAnHour}`)).body.total).toBe(0);

    const page = await a.api.get('/audit-log?limit=1&offset=1');
    expect(page.body.items).toHaveLength(1);
    expect(page.body.items[0].id).toBe(ids[1]);
    expect(page.body.total).toBe(all.body.total);

    expect((await a.api.get('/audit-log?entity_id=pas-un-id')).status).toBe(400);
    expect((await a.api.get('/audit-log?from=hier')).status).toBe(400);
  });

  it('answers each line with its label in three languages, and the list of actions', async () => {
    const a = await makeAgency();
    await a.api.post('/branches', { code: 'FES', name: 'Fès' });
    const lines = await a.api.get('/audit-log?action=branch.created');
    expect(lines.body.items).toHaveLength(1);
    expect(lines.body.items[0].action).toBe('branch.created');
    expect(lines.body.items[0].action_label).toEqual({ fr: 'Succursale créée', ar: 'إنشاء فرع', en: 'Branch created' });

    // A line whose action this version does not write still reads: its label is null and the code is shown as is.
    await a.tenant((db) => db.exec(`INSERT INTO audit_log (agency_id, action, entity_type, summary) VALUES ($1, 'legacy.thing_done', 'legacy', 'Ancienne ligne')`, [a.agencyId]));
    const old = await a.api.get('/audit-log?action=legacy.');
    expect(old.body.items).toHaveLength(1);
    expect(old.body.items[0].action_label).toBeNull();

    const actions = await a.api.get('/audit-log/actions');
    expect(actions.status).toBe(200);
    expect(actions.body.total).toBe(actions.body.items.length);
    const codes: string[] = actions.body.items.map((item: any) => item.action);
    expect(codes).toEqual([...codes].sort());
    expect(new Set(codes).size).toBe(codes.length);
    for (const known of ['auth.login', 'booking.confirmed', 'departure.reopened', 'payment.instrument_bounced', 'platform.account_suspended', 'user.email_changed']) expect(codes).toContain(known);
    for (const item of actions.body.items) expect(item.label.fr && item.label.ar && item.label.en, item.action).toBeTruthy();
    expect(actions.body.items.find((item: any) => item.action === 'booking.confirmed').label).toEqual({ fr: 'Dossier confirmé', ar: 'تأكيد ملف حجز', en: 'Booking confirmed' });

    // The list is read with the journal: same right.
    const agent = await a.userWithRole('sales_agent');
    expect((await agent.api.get('/audit-log/actions')).status).toBe(403);
    expect((await (await a.userWithRole('viewer')).api.get('/audit-log/actions')).status).toBe(200);
    expect((await makeClient(a.app).get('/audit-log/actions')).status).toBe(401);
  });

  it('needs audit.read and never shows another agency', async () => {
    const a = await makeAgency();
    await a.api.post('/branches', { code: 'OUJ', name: 'Oujda' });
    for (const code of ['sales_agent', 'cashier']) {
      const user = await a.userWithRole(code);
      expect((await user.api.get('/audit-log')).status, code).toBe(403);
    }
    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get('/audit-log?entity_type=branch')).body.total).toBe(1);

    const other = await makeAgency();
    const seen = await other.api.get('/audit-log?limit=500');
    expect(seen.status).toBe(200);
    expect(seen.body.items.every((l: any) => l.entity_type !== 'branch')).toBe(true);
    expect(seen.body.items.some((l: any) => l.summary?.includes('Oujda'))).toBe(false);
  });
});
