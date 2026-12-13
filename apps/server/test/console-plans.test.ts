import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { uniq } from './helpers';
import { expectNoSecrets, journal, makeAdmin, makeConsoleAgency, makePlan, platformDate } from './console.fixtures';

const NOWHERE = '00000000-0000-4000-8000-000000000000';

describe('console: plans', () => {
  it('creates a plan with its price, limits and features, and applies the defaults', async () => {
    const admin = await makeAdmin();
    const code = uniq('pro-');
    const res = await admin.api.post('/plans', {
      code,
      name: 'Pro',
      price_minor: 119900,
      currency: 'MAD',
      billing_period: 'month',
      max_users: 10,
      max_branches: 3,
      max_bookings_per_month: 400,
      features: { rooming: true, exports: ['csv', 'pdf'], support: { hours: '9-18' } },
      is_active: true,
      sort_order: 20,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      code,
      name: 'Pro',
      price_minor: 119900,
      currency: 'MAD',
      billing_period: 'month',
      max_users: 10,
      max_branches: 3,
      max_bookings_per_month: 400,
      features: { rooming: true, exports: ['csv', 'pdf'], support: { hours: '9-18' } },
      is_active: true,
      sort_order: 20,
      monthly_price_minor: 119900,
      subscriptions_count: 0,
      agencies_count: 0,
    });
    expect(Object.keys(res.body).sort()).toEqual(
      ['agencies_count', 'billing_period', 'code', 'created_at', 'currency', 'features', 'id', 'is_active', 'max_bookings_per_month', 'max_branches', 'max_users', 'monthly_price_minor', 'name', 'price_minor', 'sort_order', 'subscriptions_count', 'updated_at'],
    );
    const [line] = await journal(`action = 'plan.created' AND target_id = $1`, [res.body.id]);
    expect(line).toMatchObject({ admin_id: admin.id, target_type: 'plan', detail: { code, name: 'Pro', price_minor: 119900, currency: 'MAD', billing_period: 'month' } });

    const bare = await admin.api.post('/plans', { code: uniq('base-'), name: 'Essentiel', price_minor: 0 });
    expect(bare.status).toBe(200);
    expect(bare.body).toMatchObject({ currency: 'MAD', billing_period: 'month', max_users: null, max_branches: null, max_bookings_per_month: null, features: {}, is_active: true, sort_order: 0, monthly_price_minor: 0 });

    // A yearly price is brought to one month for the totals.
    const yearly = await makePlan(admin, { price_minor: 1000000, billing_period: 'year' });
    expect(yearly).toMatchObject({ billing_period: 'year', price_minor: 1000000, monthly_price_minor: 83333 });

    expect((await admin.api.get(`/plans/${res.body.id}`)).body).toEqual(res.body);
    expect((await admin.api.get(`/plans/${NOWHERE}`)).status).toBe(404);
  });

  it('refuses a plan that is not well formed or whose code is taken', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin);
    const good = { name: 'Formule', price_minor: 1000 };

    const taken = await admin.api.post('/plans', { ...good, code: plan.code });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'conflict', details: { field: 'code' } });

    for (const bad of [
      { ...good, code: 'Pro Max' },
      { ...good, code: 'x' },
      { ...good, code: uniq('p-'), price_minor: -1 },
      { ...good, code: uniq('p-'), price_minor: 10.5 },
      { ...good, code: uniq('p-'), currency: 'dirham' },
      { ...good, code: uniq('p-'), billing_period: 'week' },
      { ...good, code: uniq('p-'), max_users: 0 },
      { ...good, code: uniq('p-'), max_bookings_per_month: 2.5 },
      { ...good, code: uniq('p-'), features: ['rooming'] },
      { ...good, code: uniq('p-'), unknown: true },
      { code: uniq('p-'), price_minor: 1000 },
      { code: uniq('p-'), name: 'Sans prix' },
    ]) {
      const res = await admin.api.post('/plans', bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body.error.code).toBe('validation');
    }
  });

  it('lists plans in their sort order with search and the active filter', async () => {
    const admin = await makeAdmin();
    const mark = uniq('gamme');
    const second = await makePlan(admin, { code: `${mark}-b`, name: 'Gamme B', sort_order: 2 });
    const first = await makePlan(admin, { code: `${mark}-a`, name: 'Gamme A', sort_order: 1 });
    const retired = await makePlan(admin, { code: `${mark}-c`, name: 'Gamme C', sort_order: 3, is_active: false });

    const all = await admin.api.get(`/plans?q=${mark}`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    expect(all.body.items.map((p: any) => p.id)).toEqual([first.id, second.id, retired.id]);
    expect((await admin.api.get(`/plans?q=${mark}&is_active=true`)).body.items.map((p: any) => p.id)).toEqual([first.id, second.id]);
    expect((await admin.api.get(`/plans?q=${mark}&is_active=false`)).body.items.map((p: any) => p.id)).toEqual([retired.id]);
    expect((await admin.api.get(`/plans?q=${mark}&limit=1&offset=1`)).body).toMatchObject({ total: 3, items: [{ id: second.id }] });
    expect((await admin.api.get('/plans?is_active=maybe')).status).toBe(400);
    expectNoSecrets(all.body);
  });

  it('changes a plan, journals what changed, and keeps prices already sold', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { price_minor: 49900, max_users: 5, features: { rooming: false } });
    const other = await makePlan(admin);
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id });

    const res = await admin.api.patch(`/plans/${plan.id}`, { name: 'Formule Plus', price_minor: 59900, max_users: null, max_branches: 2, features: { rooming: true }, sort_order: 7 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: plan.id, code: plan.code, name: 'Formule Plus', price_minor: 59900, monthly_price_minor: 59900, max_users: null, max_branches: 2, features: { rooming: true }, sort_order: 7, subscriptions_count: 1, agencies_count: 1 });
    const lines = await journal(`action = 'plan.updated' AND target_id = $1`, [plan.id]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ admin_id: admin.id, detail: { code: plan.code } });
    expect(lines[0].detail.changes).toEqual({
      name: { from: 'Formule Test', to: 'Formule Plus' },
      price_minor: { from: 49900, to: 59900 },
      max_users: { from: 5, to: null },
      max_branches: { from: null, to: 2 },
      features: { from: { rooming: false }, to: { rooming: true } },
      sort_order: { from: 0, to: 7 },
    });
    // The period written at the old price keeps it.
    const period = await withOwner((db) => db.one('SELECT price_minor FROM agency_subscription WHERE id = $1', [agency.subscription_id]));
    expect(period.price_minor).toBe(49900);

    // The same values again: nothing changes, nothing is journalled.
    expect((await admin.api.patch(`/plans/${plan.id}`, { name: 'Formule Plus', features: { rooming: true } })).status).toBe(200);
    expect(await journal(`action = 'plan.updated' AND target_id = $1`, [plan.id])).toHaveLength(1);

    const taken = await admin.api.patch(`/plans/${plan.id}`, { code: other.code });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'conflict', details: { field: 'code' } });
    expect((await admin.api.patch(`/plans/${plan.id}`, { max_users: 0 })).status).toBe(400);
    expect((await admin.api.patch(`/plans/${plan.id}`, { id: NOWHERE })).status).toBe(400);
    expect((await admin.api.patch(`/plans/${NOWHERE}`, { name: 'Personne' })).status).toBe(404);

    // Month or year decides how every period on the plan is read: fixed once the plan has periods.
    const reprice = await admin.api.patch(`/plans/${plan.id}`, { billing_period: 'year' });
    expect(reprice.status).toBe(422);
    expect(reprice.body.error.code).toBe('plan_in_use');
    expect((await admin.api.patch(`/plans/${other.id}`, { billing_period: 'year', code: uniq('annuel-') })).body).toMatchObject({ billing_period: 'year' });
  });

  it('deletes a plan nobody used, and only switches off a plan in use', async () => {
    const admin = await makeAdmin();
    const unused = await makePlan(admin);
    const used = await makePlan(admin);
    const agency = await makeConsoleAgency(admin, { plan_id: used.id });

    const gone = await admin.api.del(`/plans/${unused.id}`);
    expect(gone.status).toBe(200);
    expect(gone.body).toEqual({ ok: true, outcome: 'deleted' });
    expect((await admin.api.get(`/plans/${unused.id}`)).status).toBe(404);
    expect((await admin.api.del(`/plans/${unused.id}`)).status).toBe(404);
    expect(await journal(`action = 'plan.deleted' AND target_id = $1`, [unused.id])).toHaveLength(1);

    const kept = await admin.api.del(`/plans/${used.id}`);
    expect(kept.status).toBe(200);
    expect(kept.body).toEqual({ ok: true, outcome: 'deactivated' });
    expect((await admin.api.get(`/plans/${used.id}`)).body).toMatchObject({ is_active: false, subscriptions_count: 1, agencies_count: 1 });
    // The agency's history still has its plan.
    expect((await admin.api.get(`/agencies/${agency.id}`)).body.subscriptions[0]).toMatchObject({ plan_id: used.id, plan_code: used.code });
    // Asking again changes nothing and journals nothing more.
    expect((await admin.api.del(`/plans/${used.id}`)).body).toEqual({ ok: true, outcome: 'deactivated' });
    const lines = await journal(`action = 'plan.deactivated' AND target_id = $1`, [used.id]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ admin_id: admin.id, detail: { code: used.code, reason: 'in_use' } });

    // A plan that is switched off is no longer given to anyone…
    const refused = await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: used.id, starts_on: await platformDate(20) });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('plan_inactive');
    // …until it is switched on again.
    expect((await admin.api.patch(`/plans/${used.id}`, { is_active: true })).body.is_active).toBe(true);
    expect((await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: used.id, starts_on: await platformDate(20) })).status).toBe(200);
  });
});
