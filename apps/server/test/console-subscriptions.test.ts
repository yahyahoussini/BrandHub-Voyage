import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { signIn, uniq } from './helpers';
import { expectNoSecrets, journal, makeAdmin, makeConsoleAgency, makePlan, platformDate } from './console.fixtures';

const NOWHERE = '00000000-0000-4000-8000-000000000000';

async function storedPeriod(id: string): Promise<any> {
  return withOwner((db) => db.one('SELECT status, starts_on, ends_on, price_minor, currency, notes FROM agency_subscription WHERE id = $1', [id]));
}

describe('console: opening a subscription period', () => {
  it('closes the running period the day before and leaves a trial running until the paid period starts', async () => {
    const admin = await makeAdmin();
    const trialPlan = await makePlan(admin, { price_minor: 49900 });
    const paidPlan = await makePlan(admin, { price_minor: 89900, name: 'Formule Pro' });
    const agency = await makeConsoleAgency(admin, { plan_id: trialPlan.id });
    const [today, d4, d5, d14, d35] = await Promise.all([0, 4, 5, 14, 35].map((n) => platformDate(n)));
    expect(await storedPeriod(agency.subscription_id)).toMatchObject({ status: 'trial', starts_on: today, ends_on: d14 });

    const res = await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: paidPlan.id, starts_on: d5, ends_on: d35, notes: 'Virement reçu' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      agency_id: agency.id,
      plan_id: paidPlan.id,
      status: 'active',
      effective_status: 'active',
      starts_on: d5,
      ends_on: d35,
      price_minor: 89900,
      currency: 'MAD',
      notes: 'Virement reçu',
      plan_code: paidPlan.code,
      plan_name: 'Formule Pro',
      billing_period: 'month',
      monthly_price_minor: 89900,
      agency_slug: agency.slug,
      agency_trade_name: agency.trade_name,
      agency_status: 'trial',
      closed_subscription_ids: [agency.subscription_id],
      replaced_subscription_ids: [],
      agency_activated: false,
    });
    expect(Object.keys(res.body).sort()).toEqual(
      ['agency_activated', 'agency_id', 'agency_slug', 'agency_status', 'agency_trade_name', 'billing_period', 'closed_subscription_ids', 'created_at', 'currency', 'effective_status', 'ends_on', 'id', 'monthly_price_minor', 'notes', 'plan_code', 'plan_id', 'plan_name', 'price_minor', 'replaced_subscription_ids', 'starts_on', 'status', 'updated_at'],
    );
    // The trial now stops the day before; until then it is still the agency's current period.
    expect(await storedPeriod(agency.subscription_id)).toMatchObject({ status: 'trial', starts_on: today, ends_on: d4 });
    const account = await admin.api.get(`/agencies/${agency.id}`);
    expect(account.body).toMatchObject({ status: 'trial', subscription_id: agency.subscription_id, subscription_status: 'trial', subscription_ends_on: d4 });
    expect(account.body.subscriptions.map((s: any) => s.id)).toEqual([res.body.id, agency.subscription_id]);

    const [line] = await journal(`action = 'subscription.created' AND target_id = $1`, [res.body.id]);
    expect(line).toMatchObject({
      admin_id: admin.id,
      target_type: 'agency_subscription',
      detail: { agency_id: agency.id, plan_code: paidPlan.code, status: 'active', starts_on: d5, ends_on: d35, price_minor: 89900, currency: 'MAD', closed_subscription_ids: [agency.subscription_id], replaced_subscription_ids: [] },
    });
    expect(await journal(`action = 'agency.activated' AND target_id = $1`, [agency.id])).toHaveLength(0);
  });

  it('replaces a period that starts the same day, and a paid period that has started ends the trial', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { price_minor: 49900 });
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id });
    const [today, d29, d30] = await Promise.all([0, 29, 30].map((n) => platformDate(n)));

    const paid = await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: plan.id, starts_on: today, price_minor: 45000, status: 'active' });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: 'active', starts_on: today, ends_on: null, price_minor: 45000, agency_status: 'active', closed_subscription_ids: [], replaced_subscription_ids: [agency.subscription_id], agency_activated: true });
    // The trial never ran alone: it is cancelled, not shortened.
    expect(await storedPeriod(agency.subscription_id)).toMatchObject({ status: 'cancelled' });
    expect((await admin.api.get(`/agencies/${agency.id}`)).body).toMatchObject({ status: 'active', subscription_id: paid.body.id, subscription_status: 'active' });
    const [activated] = await journal(`action = 'agency.activated' AND target_id = $1`, [agency.id]);
    expect(activated).toMatchObject({ admin_id: admin.id, detail: { previous_status: 'trial', subscription_id: paid.body.id } });
    const own = await withOwner((db) => db.query(`SELECT action FROM audit_log WHERE agency_id = $1 AND action = 'platform.account_activated'`, [agency.id]));
    expect(own).toHaveLength(1);

    // Renewal: the open-ended period ends the day before the next one starts.
    const next = await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: plan.id, starts_on: d30, status: 'trial' });
    expect(next.status).toBe(200);
    expect(next.body).toMatchObject({ status: 'trial', price_minor: 49900, closed_subscription_ids: [paid.body.id], replaced_subscription_ids: [], agency_activated: false, agency_status: 'active' });
    expect(await storedPeriod(paid.body.id)).toMatchObject({ status: 'active', ends_on: d29 });
  });

  it('refuses a period that cannot be written', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin);
    const retired = await makePlan(admin, { is_active: false });
    const agency = await makeConsoleAgency(admin);
    const [today, d5, d9, d10, d20] = await Promise.all([0, 5, 9, 10, 20].map((n) => platformDate(n)));
    const url = `/agencies/${agency.id}/subscriptions`;

    const backwards = await admin.api.post(url, { plan_id: plan.id, starts_on: d10, ends_on: d9 });
    expect(backwards.status).toBe(422);
    expect(backwards.body.error).toMatchObject({ code: 'bad_period', details: { starts_on: d10, ends_on: d9 } });
    const off = await admin.api.post(url, { plan_id: retired.id, starts_on: today });
    expect(off.status).toBe(422);
    expect(off.body.error.code).toBe('plan_inactive');
    expect((await admin.api.post(url, { plan_id: NOWHERE, starts_on: today })).status).toBe(404);
    expect((await admin.api.post(`/agencies/${NOWHERE}/subscriptions`, { plan_id: plan.id, starts_on: today })).status).toBe(404);
    for (const bad of [
      { plan_id: plan.id },
      { starts_on: today },
      { plan_id: plan.id, starts_on: '2027-02-30' },
      { plan_id: plan.id, starts_on: '13/12/2026' },
      { plan_id: plan.id, starts_on: today, status: 'cancelled' },
      { plan_id: plan.id, starts_on: today, status: 'expired' },
      { plan_id: plan.id, starts_on: today, price_minor: -5 },
      { plan_id: plan.id, starts_on: today, agency_id: agency.id },
    ]) {
      expect((await admin.api.post(url, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await withOwner((db) => db.scalar<number>('SELECT count(*)::int FROM agency_subscription WHERE agency_id = $1', [agency.id]))).toBe(0);

    // A one-day period is a period. An open period that starts later, inside the new one, is in the way.
    const later = await admin.api.post(url, { plan_id: plan.id, starts_on: d10, ends_on: d10 });
    expect(later.status).toBe(200);
    const across = await admin.api.post(url, { plan_id: plan.id, starts_on: d5 });
    expect(across.status).toBe(422);
    expect(across.body.error).toMatchObject({ code: 'period_overlap', details: { subscription_id: later.body.id, starts_on: d10, ends_on: d10 } });
    expect((await admin.api.post(url, { plan_id: plan.id, starts_on: d5, ends_on: d20 })).body.error.code).toBe('period_overlap');
    // Ending before it starts is fine.
    const before = await admin.api.post(url, { plan_id: plan.id, starts_on: d5, ends_on: d9 });
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ closed_subscription_ids: [], replaced_subscription_ids: [] });
  });
});

describe('console: reading and changing periods', () => {
  it('shows a period past its end date as expired, on read, and suspends nobody', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin);
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id });
    const [d_30, d_1] = await Promise.all([-30, -1].map((n) => platformDate(n)));

    const res = await admin.api.patch(`/subscriptions/${agency.subscription_id}`, { starts_on: d_30, ends_on: d_1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: agency.subscription_id, status: 'trial', effective_status: 'expired', starts_on: d_30, ends_on: d_1 });
    // Stored as it was: only the reading changes.
    expect(await storedPeriod(agency.subscription_id)).toMatchObject({ status: 'trial' });
    expect((await admin.api.get(`/subscriptions/${agency.subscription_id}`)).body.effective_status).toBe('expired');

    const expired = await admin.api.get(`/subscriptions?agency_id=${agency.id}&status=expired`);
    expect(expired.body).toMatchObject({ total: 1, items: [{ id: agency.subscription_id, status: 'trial', effective_status: 'expired' }] });
    expect((await admin.api.get(`/subscriptions?agency_id=${agency.id}&status=trial`)).body.total).toBe(0);

    // The agency itself is untouched: still on trial, its owner still signs in. A person decides what happens next.
    const account = await admin.api.get(`/agencies/${agency.id}`);
    expect(account.body).toMatchObject({ status: 'trial', subscription_status: 'expired', subscription_ends_on: d_1 });
    const owner = await signIn(admin.app, agency.owner.email, agency.temporary_password);
    expect((await owner.get('/auth/me')).status).toBe(200);
    expect((await admin.api.get(`/agencies/${agency.id}/usage`)).body.subscription_status).toBe('expired');
  });

  it('changes dates, price, status and notes, journals the changes, and keeps open periods apart', async () => {
    const admin = await makeAdmin();
    const plan = await makePlan(admin, { price_minor: 49900 });
    const agency = await makeConsoleAgency(admin, { plan_id: plan.id, trial_days: 9 });
    const [today, d9, d10, d15, d40, d60] = await Promise.all([0, 9, 10, 15, 40, 60].map((n) => platformDate(n)));
    const first = agency.subscription_id;
    const second = (await admin.api.post(`/agencies/${agency.id}/subscriptions`, { plan_id: plan.id, starts_on: d10, ends_on: d40 })).body;
    expect(second.closed_subscription_ids).toEqual([]);

    const res = await admin.api.patch(`/subscriptions/${second.id}`, { ends_on: d60, price_minor: 39900, currency: 'EUR', status: 'past_due', notes: 'Remise accordée' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: second.id, starts_on: d10, ends_on: d60, price_minor: 39900, currency: 'EUR', status: 'past_due', effective_status: 'past_due', notes: 'Remise accordée', monthly_price_minor: 39900 });
    expect(res.body.closed_subscription_ids).toBeUndefined();
    const lines = await journal(`action = 'subscription.updated' AND target_id = $1`, [second.id]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ admin_id: admin.id, target_type: 'agency_subscription' });
    expect(lines[0].detail).toEqual({
      agency_id: agency.id,
      changes: {
        ends_on: { from: d40, to: d60 },
        price_minor: { from: 49900, to: 39900 },
        currency: { from: 'MAD', to: 'EUR' },
        status: { from: 'active', to: 'past_due' },
        notes: { from: null, to: 'Remise accordée' },
      },
    });
    // The same values again: nothing is written.
    expect((await admin.api.patch(`/subscriptions/${second.id}`, { ends_on: d60, status: 'past_due' })).status).toBe(200);
    expect(await journal(`action = 'subscription.updated' AND target_id = $1`, [second.id])).toHaveLength(1);
    expect((await admin.api.patch(`/subscriptions/${second.id}`, { notes: '', ends_on: null })).body).toMatchObject({ notes: null, ends_on: null });

    // Two open periods of one agency never cover the same day.
    const stretch = await admin.api.patch(`/subscriptions/${first}`, { ends_on: d15 });
    expect(stretch.status).toBe(422);
    expect(stretch.body.error).toMatchObject({ code: 'period_overlap', details: { subscription_id: second.id, starts_on: d10, ends_on: null } });
    expect((await admin.api.patch(`/subscriptions/${first}`, { ends_on: null })).body.error.code).toBe('period_overlap');
    expect((await admin.api.patch(`/subscriptions/${second.id}`, { starts_on: d9 })).body.error.code).toBe('period_overlap');
    expect(await storedPeriod(first)).toMatchObject({ starts_on: today, ends_on: d9 });
    // Once one of them is cancelled the other may take the days; the cancelled one cannot simply be reopened over it.
    const cancelled = await admin.api.patch(`/subscriptions/${second.id}`, { status: 'cancelled' });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', effective_status: 'cancelled' });
    expect((await admin.api.patch(`/subscriptions/${first}`, { ends_on: d15 })).status).toBe(200);
    expect((await admin.api.patch(`/subscriptions/${second.id}`, { status: 'active' })).body.error.code).toBe('period_overlap');
    expect((await admin.api.patch(`/subscriptions/${second.id}`, { status: 'active', starts_on: d40 })).body).toMatchObject({ status: 'active', starts_on: d40 });

    const backwards = await admin.api.patch(`/subscriptions/${first}`, { ends_on: await platformDate(-1) });
    expect(backwards.status).toBe(422);
    expect(backwards.body.error.code).toBe('bad_period');
    // `expired` is read, never written; the plan and the agency of a period do not change.
    for (const bad of [{ status: 'expired' }, { plan_id: plan.id }, { agency_id: agency.id }, { price_minor: 1.5 }, { starts_on: null }, { ends_on: 'demain' }]) {
      expect((await admin.api.patch(`/subscriptions/${first}`, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await admin.api.patch(`/subscriptions/${NOWHERE}`, { notes: 'Personne' })).status).toBe(404);
    expect((await admin.api.get(`/subscriptions/${NOWHERE}`)).status).toBe(404);

    // Nothing about a closed agency changes any more.
    await admin.api.post(`/agencies/${agency.id}/close`, { reason: 'Fin de contrat' });
    const frozen = await admin.api.patch(`/subscriptions/${first}`, { notes: 'Trop tard' });
    expect(frozen.status).toBe(422);
    expect(frozen.body.error.code).toBe('agency_closed');
  });

  it('lists periods by agency, plan, shown status and end date', async () => {
    const admin = await makeAdmin();
    const mark = uniq('draa');
    const planA = await makePlan(admin, { code: `${mark}-a` });
    const planB = await makePlan(admin, { code: `${mark}-b`, price_minor: 1200000, billing_period: 'year' });
    const [d_20, d_2, d1, d3, d11] = await Promise.all([-20, -2, 1, 3, 11].map((n) => platformDate(n)));
    const x = await makeConsoleAgency(admin, { plan_id: planA.id });
    const y = await makeConsoleAgency(admin);
    const z = await makeConsoleAgency(admin);
    const ySub = (await admin.api.post(`/agencies/${y.id}/subscriptions`, { plan_id: planB.id, starts_on: d_20, ends_on: d3 })).body;
    const zOld = (await admin.api.post(`/agencies/${z.id}/subscriptions`, { plan_id: planB.id, starts_on: d_20, ends_on: d_2 })).body;
    const zSub = (await admin.api.post(`/agencies/${z.id}/subscriptions`, { plan_id: planA.id, starts_on: d_2, ends_on: d1, status: 'trial' })).body;
    expect(ySub.monthly_price_minor).toBe(100000);

    const all = await admin.api.get(`/subscriptions?q=${mark}`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(4);
    // Latest start first; of two that start the same day, the one written last.
    expect(all.body.items.map((s: any) => s.id)).toEqual([x.subscription_id, zSub.id, zOld.id, ySub.id]);
    expectNoSecrets(all.body);

    expect((await admin.api.get(`/subscriptions?agency_id=${z.id}`)).body.items.map((s: any) => s.id)).toEqual([zSub.id, zOld.id]);
    expect((await admin.api.get(`/subscriptions?plan_id=${planB.id}`)).body.total).toBe(2);
    expect((await admin.api.get(`/subscriptions?q=${mark}&status=expired`)).body.items.map((s: any) => s.id)).toEqual([zOld.id]);
    expect((await admin.api.get(`/subscriptions?q=${mark}&status=active`)).body.items.map((s: any) => s.id)).toEqual([ySub.id]);
    expect((await admin.api.get(`/subscriptions?q=${mark}&status=trial`)).body.items.map((s: any) => s.id)).toEqual([x.subscription_id, zSub.id]);
    expect((await admin.api.get(`/subscriptions?q=${x.slug}`)).body.items.map((s: any) => s.id)).toEqual([x.subscription_id]);

    // What ends before a day: soonest first; a period with no end never matches.
    const ending = await admin.api.get(`/subscriptions?q=${mark}&ending_before=${d11}`);
    expect(ending.body.items.map((s: any) => s.id)).toEqual([zOld.id, zSub.id, ySub.id]);
    expect((await admin.api.get(`/subscriptions?q=${mark}&ending_before=${d3}`)).body.items.map((s: any) => s.id)).toEqual([zOld.id, zSub.id]);
    expect((await admin.api.get(`/subscriptions?q=${mark}&ending_before=${d11}&status=active`)).body.items.map((s: any) => s.id)).toEqual([ySub.id]);
    expect((await admin.api.get(`/subscriptions?q=${mark}&ending_before=${d11}&limit=1&offset=1`)).body).toMatchObject({ total: 3, items: [{ id: zSub.id }] });

    expect((await admin.api.get('/subscriptions?ending_before=bientot')).status).toBe(400);
    expect((await admin.api.get('/subscriptions?status=paid')).status).toBe(400);
    expect((await admin.api.get('/subscriptions?agency_id=x')).status).toBe(400);
  });
});
