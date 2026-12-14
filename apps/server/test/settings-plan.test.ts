// What the plan BrandHub gave an agency allows: seats (active users, active branches) are refused once full,
// files per month are counted and shown, never refused.
import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { addBookings, platformDate } from './console.fixtures';
import { type TestAgency, makeAgency, makePerson, uniq } from './helpers';

interface Limits {
  max_users?: number | null;
  max_branches?: number | null;
  max_bookings_per_month?: number | null;
}

/** Writes a plan and one period of it for the agency, the way the back office does. */
async function givePlan(a: TestAgency, limits: Limits, period: { status?: string; starts_on?: string; ends_on?: string | null; name?: string } = {}): Promise<string> {
  const name = period.name ?? 'Essentiel';
  await withOwner(async (db) => {
    const plan = await db.insert('plan', { code: uniq('plan'), name, ...limits });
    await db.insert('agency_subscription', {
      agency_id: a.agencyId,
      plan_id: plan.id,
      status: period.status ?? 'active',
      starts_on: period.starts_on ?? '2026-01-01',
      ends_on: period.ends_on ?? null,
    });
  });
  return name;
}

const newUser = (a: TestAgency, fullName = 'Salma Bennani') => a.api.post('/users', { email: `${uniq('salma')}@example.test`, full_name: fullName });
const newBranch = (a: TestAgency) => a.api.post('/branches', { code: uniq('B').slice(0, 12).toUpperCase().replace(/[^A-Z0-9]/g, ''), name: 'Agence Maârif', city: 'Casablanca' });
const activeUsers = (a: TestAgency) => a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM app_user WHERE is_active'));
const activeBranches = (a: TestAgency) => a.tenant((db) => db.scalar<number>('SELECT count(*)::int FROM branch WHERE is_active'));

describe('plan limits: users', () => {
  it('refuses a new user once the plan is full, and says how many the plan allows', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_users: 2 });

    const second = await newUser(a);
    expect(second.status).toBe(200);

    const third = await newUser(a, 'Karim Tazi');
    expect(third.status).toBe(422);
    expect(third.body.error.code).toBe('plan_user_limit');
    expect(third.body.error.details).toEqual({ limit: 2, used: 2, plan_name: 'Essentiel' });
    expect(third.body.temporary_password).toBeUndefined();

    // Nothing was written: no account, no journal line.
    expect(await activeUsers(a)).toBe(2);
    expect(await a.tenant((db) => db.scalar<number>(`SELECT count(*)::int FROM audit_log WHERE action = 'user.created'`))).toBe(1);
  });

  it('frees a seat when a user is deactivated, and refuses a reactivation that would go over', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_users: 2 });
    const first = await newUser(a);
    expect(first.status).toBe(200);

    expect((await a.api.patch(`/users/${first.body.id}`, { is_active: false })).status).toBe(200);
    const replacement = await newUser(a, 'Hind Alaoui');
    expect(replacement.status).toBe(200);

    const back = await a.api.patch(`/users/${first.body.id}`, { is_active: true });
    expect(back.status).toBe(422);
    expect(back.body.error.code).toBe('plan_user_limit');
    expect((await a.api.get(`/users/${first.body.id}`)).body.is_active).toBe(false);

    // Everything else about a person can still be changed while the plan is full.
    expect((await a.api.patch(`/users/${replacement.body.id}`, { full_name: 'Hind El Alaoui' })).status).toBe(200);
    expect((await a.api.post(`/users/${replacement.body.id}/reset-password`)).status).toBe(200);
  });

  it('gives the last seat to one of two requests that arrive together', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_users: 2 });
    const answers = await Promise.all([newUser(a, 'Un'), newUser(a, 'Deux')]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 422]);
    expect(await activeUsers(a)).toBe(2);
  });

  it('touches nobody when BrandHub moves the agency to a smaller plan: only additions stop', async () => {
    const a = await makeAgency();
    const one = await newUser(a);
    const two = await newUser(a);
    expect([one.status, two.status]).toEqual([200, 200]);

    await givePlan(a, { max_users: 2 });
    expect(await activeUsers(a)).toBe(3);
    const over = await newUser(a);
    expect(over.body.error).toMatchObject({ code: 'plan_user_limit', details: { limit: 2, used: 3 } });

    const agency = await a.api.get('/agency');
    expect(agency.body.usage.active_users).toBe(3);
    expect(agency.body.limits.max_users).toBe(2);
  });
});

describe('plan limits: branches', () => {
  it('refuses a new branch, and the reopening of a closed one, once the plan is full', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_branches: 2 });

    const second = await newBranch(a);
    expect(second.status).toBe(200);
    const third = await newBranch(a);
    expect(third.status).toBe(422);
    expect(third.body.error.code).toBe('plan_branch_limit');
    expect(third.body.error.details).toEqual({ limit: 2, used: 2, plan_name: 'Essentiel' });
    expect(await activeBranches(a)).toBe(2);

    expect((await a.api.post(`/branches/${second.body.id}/deactivate`)).status).toBe(200);
    const other = await newBranch(a);
    expect(other.status).toBe(200);

    const reopen = await a.api.post(`/branches/${second.body.id}/activate`);
    expect(reopen.status).toBe(422);
    expect(reopen.body.error.code).toBe('plan_branch_limit');
    expect(await a.tenant((db) => db.scalar<number>(`SELECT count(*)::int FROM audit_log WHERE action = 'branch.activated'`))).toBe(0);

    // Activating a branch that is already active asks for no seat.
    expect((await a.api.post(`/branches/${other.body.id}/activate`)).status).toBe(200);
  });
});

describe('plan limits: which plan counts', () => {
  it('sets no limit for an agency without a plan, or on a plan without limits', async () => {
    const bare = await makeAgency();
    expect((await newUser(bare)).status).toBe(200);
    expect((await newBranch(bare)).status).toBe(200);
    expect((await bare.api.get('/agency')).body.limits).toEqual({ plan_code: null, plan_name: null, max_users: null, max_branches: null, max_bookings_per_month: null });

    const free = await makeAgency();
    await givePlan(free, {}, { name: 'Illimité' });
    expect((await newUser(free)).status).toBe(200);
    expect((await newBranch(free)).status).toBe(200);
    expect((await free.api.get('/agency')).body.limits).toMatchObject({ plan_name: 'Illimité', max_users: null, max_branches: null });
  });

  it('keeps the limits of a period that ended while BrandHub has written no new one', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_users: 1 }, { starts_on: await platformDate(-60), ends_on: await platformDate(-1), name: 'Découverte' });

    const agency = await a.api.get('/agency');
    // Nothing covers today, so the agency is shown no subscription, yet it has not become unlimited.
    expect(agency.body.subscription).toBeNull();
    expect(agency.body.limits).toMatchObject({ plan_name: 'Découverte', max_users: 1 });
    expect((await newUser(a)).body.error).toMatchObject({ code: 'plan_user_limit', details: { limit: 1, used: 1, plan_name: 'Découverte' } });
  });

  it('follows the period that covers today, not an older or a coming one', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_users: 1 }, { starts_on: await platformDate(-90), ends_on: await platformDate(-31), name: 'Ancienne' });
    await givePlan(a, { max_users: 3 }, { starts_on: await platformDate(-30), ends_on: await platformDate(30), name: 'Actuelle' });
    await givePlan(a, { max_users: 1 }, { starts_on: await platformDate(31), name: 'Prochaine' });

    expect((await a.api.get('/agency')).body.limits).toMatchObject({ plan_name: 'Actuelle', max_users: 3 });
    expect((await newUser(a)).status).toBe(200);
    expect((await newUser(a)).status).toBe(200);
    expect((await newUser(a)).body.error).toMatchObject({ code: 'plan_user_limit', details: { limit: 3, used: 3, plan_name: 'Actuelle' } });
  });

  it("never reads another agency's plan", async () => {
    const tight = await makeAgency();
    const roomy = await makeAgency();
    await givePlan(tight, { max_users: 1 });
    expect((await newUser(tight)).status).toBe(422);
    expect((await newUser(roomy)).status).toBe(200);
    expect((await roomy.api.get('/agency')).body.limits.max_users).toBeNull();
  });
});

describe('plan limits: files per month', () => {
  it('counts the files created this month, shows the limit, and never refuses a sale', async () => {
    const a = await makeAgency();
    await givePlan(a, { max_bookings_per_month: 2 });
    await addBookings(a.agencyId, 2);
    await addBookings(a.agencyId, 5, `now() - interval '45 days'`);

    const before = await a.api.get('/agency');
    expect(before.body.limits.max_bookings_per_month).toBe(2);
    expect(before.body.usage).toEqual({ month: (await platformDate(0)).slice(0, 7), active_users: 1, active_branches: 1, bookings_this_month: 2 });

    // The limit is reached: the sale goes through all the same. BrandHub sees it in its usage report.
    const customer = await makePerson(a);
    const sold = await a.api.post('/bookings', { kind: 'single_service', customer_person_id: customer.id, destination_label: 'Paris' });
    expect(sold.status).toBe(200);
    expect((await a.api.get('/agency')).body.usage.bookings_this_month).toBe(3);
  });
});
