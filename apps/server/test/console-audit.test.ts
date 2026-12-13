import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { expectNoSecrets, makeAdmin, makeConsoleAgency, makePlan, platformDate } from './console.fixtures';

const LINE_KEYS = ['action', 'admin_email', 'admin_full_name', 'admin_id', 'at', 'detail', 'id', 'ip', 'target_id', 'target_type'];
const actions = (body: any): string[] => body.items.map((l: any) => l.action);

describe('console: the platform journal', () => {
  it('tells who did what, newest first, and filters by administrator, action, agency, target and words', async () => {
    const hind = await makeAdmin('Hind Berrada');
    const omar = await makeAdmin('Omar Chraibi');
    const plan = await makePlan(hind);
    const a = await makeConsoleAgency(hind, { plan_id: plan.id });
    const b = await makeConsoleAgency(omar);
    await hind.api.post(`/agencies/${a.id}/suspend`, { reason: 'Vérification du dossier' });
    await omar.api.post(`/agencies/${a.id}/reactivate`);
    const sub = (await hind.api.post(`/agencies/${a.id}/subscriptions`, { plan_id: plan.id, starts_on: await platformDate(20) })).body;
    await hind.api.patch(`/subscriptions/${sub.id}`, { notes: 'Facture envoyée' });

    const mine = await hind.api.get(`/audit-log?admin_id=${hind.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.total).toBe(6);
    expect(actions(mine.body)).toEqual(['subscription.updated', 'subscription.created', 'agency.suspended', 'agency.created', 'plan.created', 'admin.login']);
    for (const line of mine.body.items) {
      expect(Object.keys(line).sort()).toEqual(LINE_KEYS);
      expect(line).toMatchObject({ admin_id: hind.id, admin_email: hind.email, admin_full_name: 'Hind Berrada' });
      expect(Number.isNaN(Date.parse(line.at))).toBe(false);
    }
    expect(mine.body.items[2]).toMatchObject({ target_type: 'agency', target_id: a.id, detail: { reason: 'Vérification du dossier', previous_status: 'trial' } });
    expect(mine.body.items[0]).toMatchObject({ target_type: 'agency_subscription', target_id: sub.id, detail: { agency_id: a.id, changes: { notes: { from: null, to: 'Facture envoyée' } } } });
    expectNoSecrets(mine.body);

    // The start of the action name: a family, or one action.
    expect(actions((await hind.api.get(`/audit-log?admin_id=${hind.id}&action=agency.`)).body)).toEqual(['agency.suspended', 'agency.created']);
    expect(actions((await hind.api.get(`/audit-log?admin_id=${hind.id}&action=agency.suspended`)).body)).toEqual(['agency.suspended']);
    expect(actions((await hind.api.get(`/audit-log?admin_id=${hind.id}&action=subscription`)).body)).toEqual(['subscription.updated', 'subscription.created']);
    expect((await hind.api.get(`/audit-log?admin_id=${hind.id}&action=agency_`)).body.total).toBe(0);

    // Everything about one agency, whoever did it: the account itself and its periods.
    const aboutA = await omar.api.get(`/audit-log?agency_id=${a.id}`);
    expect(actions(aboutA.body)).toEqual(['subscription.updated', 'subscription.created', 'agency.reactivated', 'agency.suspended', 'agency.created']);
    expect(aboutA.body.items.map((l: any) => l.admin_id)).toEqual([hind.id, hind.id, omar.id, hind.id, hind.id]);
    expect(aboutA.body.items[2]).toMatchObject({ admin_email: omar.email, admin_full_name: 'Omar Chraibi' });
    const aboutB = await hind.api.get(`/audit-log?agency_id=${b.id}`);
    expect(aboutB.body).toMatchObject({ total: 1, items: [{ action: 'agency.created', admin_id: omar.id, target_id: b.id }] });
    expect(actions((await hind.api.get(`/audit-log?agency_id=${a.id}&admin_id=${omar.id}`)).body)).toEqual(['agency.reactivated']);

    expect(actions((await hind.api.get(`/audit-log?target_type=agency_subscription&target_id=${sub.id}`)).body)).toEqual(['subscription.updated', 'subscription.created']);
    expect(actions((await hind.api.get(`/audit-log?target_type=plan&target_id=${plan.id}`)).body)).toEqual(['plan.created']);
    expect((await hind.api.get(`/audit-log?target_type=plan&target_id=${a.id}`)).body.total).toBe(0);

    expect((await hind.api.get(`/audit-log?q=${encodeURIComponent(hind.email.toUpperCase())}`)).body.total).toBe(6);
    expect(actions((await hind.api.get(`/audit-log?admin_id=${hind.id}&q=suspend`)).body)).toEqual(['agency.suspended']);
    const page = await hind.api.get(`/audit-log?admin_id=${hind.id}&limit=2&offset=1`);
    expect(page.body.total).toBe(6);
    expect(actions(page.body)).toEqual(['subscription.created', 'agency.suspended']);

    for (const bad of ['admin_id=hind', 'agency_id=1', 'action=Agency.', 'action=agency%25', 'target_type=Plan', 'from=2026-13-01', 'to=hier', 'limit=0', 'limit=501']) {
      expect((await hind.api.get(`/audit-log?${bad}`)).status, bad).toBe(400);
    }
  });

  it("filters by period on the platform's calendar, first and last day included", async () => {
    const admin = await makeAdmin();
    const [d_11, d_10, d_9, yesterday, today, tomorrow] = await Promise.all([-11, -10, -9, -1, 0, 1].map((n) => platformDate(n)));
    // Half past midnight in Casablanca, ten days ago: still the day before on a UTC clock.
    await withOwner((db) =>
      db.exec(
        `INSERT INTO platform_audit_log (admin_id, at, action, target_type, target_id, detail)
         VALUES ($1, ($2::date + time '00:30') AT TIME ZONE 'Africa/Casablanca', 'test.past_line', 'platform_admin', $1, '{}')`,
        [admin.id, d_10],
      ),
    );
    const of = async (query: string): Promise<string[]> => actions((await admin.api.get(`/audit-log?admin_id=${admin.id}&${query}`)).body);

    expect(await of(`from=${today}&to=${today}`)).toEqual(['admin.login']);
    expect(await of(`from=${tomorrow}`)).toEqual([]);
    expect(await of(`to=${yesterday}`)).toEqual(['test.past_line']);
    expect(await of(`from=${d_10}&to=${d_10}`)).toEqual(['test.past_line']);
    expect(await of(`from=${d_10}`)).toEqual(['admin.login', 'test.past_line']);
    expect(await of(`from=${d_9}`)).toEqual(['admin.login']);
    expect(await of(`to=${d_11}`)).toEqual([]);
    expect(await of(`from=${today}&to=${d_10}`)).toEqual([]);
  });
});
