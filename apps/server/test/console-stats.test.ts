import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { addBookings, expectNoSecrets, makeAdmin, makeConsoleAgency, makePlan, platformDate, type TestAdmin } from './console.fixtures';

// A currency no other test uses, so the lines of this file can be read exactly whatever else is running.
const TEST_CURRENCY = 'XTS';
const OPEN = ['trial', 'active', 'past_due'];

interface AgencyNumbers {
  total: number;
  by_status: Record<string, number>;
  created_this_month: number;
}

interface PeriodNumbers {
  active_count: number;
  monthly_total_mad_minor: number;
  monthly_other_currencies: { currency: string; count: number; monthly_minor: number }[];
  ending_within_30_days_count: number;
}

// What /stats should give, worked out here from the raw rows, without the module's own SQL.

async function agencyNumbers(today: string): Promise<AgencyNumbers> {
  const agencies = await withOwner((db) => db.query(`SELECT status, to_char(created_at AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM') AS month FROM agency`));
  const byStatus: Record<string, number> = { trial: 0, active: 0, suspended: 0, closed: 0 };
  for (const a of agencies) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
  return { total: agencies.length, by_status: byStatus, created_this_month: agencies.filter((a) => a.month === today.slice(0, 7)).length };
}

async function periodNumbers(today: string, in30: string): Promise<PeriodNumbers> {
  const periods = await withOwner((db) =>
    db.query(
      `SELECT s.status, s.starts_on, s.ends_on, s.price_minor, s.currency, p.billing_period
       FROM agency_subscription s JOIN plan p ON p.id = s.plan_id JOIN agency a ON a.id = s.agency_id
       WHERE a.status <> 'closed'`,
    ),
  );
  const running = periods.filter((s) => s.status === 'active' && s.starts_on <= today && (s.ends_on === null || s.ends_on >= today));
  const perMonth = (s: any): number => (s.billing_period === 'year' ? Math.round(s.price_minor / 12) : s.price_minor);
  const byCurrency = new Map<string, { count: number; monthly_minor: number }>();
  for (const s of running) {
    const line = byCurrency.get(s.currency) ?? { count: 0, monthly_minor: 0 };
    byCurrency.set(s.currency, { count: line.count + 1, monthly_minor: line.monthly_minor + perMonth(s) });
  }
  return {
    active_count: running.length,
    monthly_total_mad_minor: byCurrency.get('MAD')?.monthly_minor ?? 0,
    monthly_other_currencies: [...byCurrency.entries()]
      .filter(([currency]) => currency !== 'MAD')
      .map(([currency, line]) => ({ currency, ...line }))
      .sort((x, y) => x.currency.localeCompare(y.currency)),
    ending_within_30_days_count: periods.filter((s) => OPEN.includes(s.status) && s.ends_on !== null && s.ends_on >= today && s.ends_on <= in30).length,
  };
}

/**
 * Other test files write agencies and periods while this one reads: /stats is compared with the rows at a moment
 * when they did not move between the look before and the look after.
 */
async function statsAtRest<T>(admin: TestAdmin, rows: () => Promise<T>): Promise<{ stats: any; expected: T }> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const before = await rows();
    const res = await admin.api.get('/stats');
    expect(res.status).toBe(200);
    const after = await rows();
    if (JSON.stringify(before) === JSON.stringify(after)) return { stats: res.body, expected: before };
  }
  throw new Error('the rows never stood still long enough to compare');
}

describe('console: platform numbers', () => {
  it('counts agencies, running paid periods with their monthly total, what ends soon, and the most active agencies', async () => {
    const admin = await makeAdmin();
    const monthly = await makePlan(admin, { price_minor: 30000, currency: TEST_CURRENCY });
    const yearly = await makePlan(admin, { price_minor: 1200000, currency: TEST_CURRENCY, billing_period: 'year' });
    const dirhams = await makePlan(admin, { price_minor: 77700 });
    const [d_40, d_1, d1, d31] = await Promise.all([-40, -1, 1, 31].map((n) => platformDate(n)));
    const today = await platformDate(0);
    const d30 = await platformDate(30);
    const open = async (agencyId: string, body: Record<string, unknown>): Promise<any> => {
      const res = await admin.api.post(`/agencies/${agencyId}/subscriptions`, body);
      expect(res.status).toBe(200);
      return res.body;
    };

    // Running and paid: counted. One monthly, one yearly (ending today), one in dirhams on a suspended account.
    const paidMonthly = await makeConsoleAgency(admin, { trade_name: 'Oasis Monthly' });
    await open(paidMonthly.id, { plan_id: monthly.id, starts_on: d_40 });
    const paidYearly = await makeConsoleAgency(admin, { trade_name: 'Oasis Yearly' });
    const endsToday = await open(paidYearly.id, { plan_id: yearly.id, starts_on: d_40, ends_on: today });
    const suspended = await makeConsoleAgency(admin);
    await open(suspended.id, { plan_id: dirhams.id, starts_on: today });
    await admin.api.post(`/agencies/${suspended.id}/suspend`, { reason: 'Contrôle' });
    // Not counted: a trial, a period that starts tomorrow, one that ended yesterday, a past-due one, and a closed account's.
    const onTrial = await makeConsoleAgency(admin, { plan_id: monthly.id, trial_days: 3 });
    const future = await makeConsoleAgency(admin);
    await open(future.id, { plan_id: monthly.id, starts_on: d1, ends_on: d31 });
    const lapsed = await makeConsoleAgency(admin);
    const lapsedPeriod = await open(lapsed.id, { plan_id: monthly.id, starts_on: d_40, ends_on: d_1 });
    const late = await makeConsoleAgency(admin);
    const latePeriod = await open(late.id, { plan_id: monthly.id, starts_on: d_40, ends_on: d1 });
    expect((await admin.api.patch(`/subscriptions/${latePeriod.id}`, { status: 'past_due' })).status).toBe(200);
    const closed = await makeConsoleAgency(admin);
    const closedPeriod = await open(closed.id, { plan_id: monthly.id, starts_on: d_40, ends_on: d1 });
    await admin.api.post(`/agencies/${closed.id}/close`, { reason: 'Fin de contrat' });

    await addBookings(paidMonthly.id, 900);
    await addBookings(paidYearly.id, 600);
    await addBookings(paidYearly.id, 2000, `now() - interval '31 days'`);

    const { stats: first, expected: agencies } = await statsAtRest(admin, () => agencyNumbers(today));
    expect(Object.keys(first).sort()).toEqual(['agencies', 'generated_at', 'most_active_agencies', 'subscriptions']);
    expect(Number.isNaN(Date.parse(first.generated_at))).toBe(false);
    expectNoSecrets(first);

    // Agencies.
    expect(first.agencies).toEqual(agencies);
    expect(Object.keys(first.agencies.by_status).sort()).toEqual(['active', 'closed', 'suspended', 'trial']);
    expect(first.agencies.total).toBe(first.agencies.by_status.trial + first.agencies.by_status.active + first.agencies.by_status.suspended + first.agencies.by_status.closed);
    expect(first.agencies.total).toBeGreaterThanOrEqual(8);
    expect(first.agencies.created_this_month).toBeGreaterThanOrEqual(8);
    expect(first.agencies.by_status.closed).toBeGreaterThanOrEqual(1);
    expect(first.agencies.by_status.suspended).toBeGreaterThanOrEqual(1);

    const { stats, expected } = await statsAtRest(admin, () => periodNumbers(today, d30));
    // Running paid periods and what they bring in a month.
    const subs = stats.subscriptions;
    expect(Object.keys(subs).sort()).toEqual(['active_count', 'ending_within_30_days', 'ending_within_30_days_count', 'monthly_other_currencies', 'monthly_total_mad_minor']);
    expect(subs.active_count).toBe(expected.active_count);
    expect(subs.monthly_total_mad_minor).toBe(expected.monthly_total_mad_minor);
    expect(subs.monthly_total_mad_minor).toBeGreaterThanOrEqual(77700);
    expect(subs.monthly_other_currencies).toEqual(expected.monthly_other_currencies);
    // Exactly this file's two: 300.00 a month, and 12 000.00 a year brought to 1 000.00 a month.
    expect(subs.monthly_other_currencies.find((c: any) => c.currency === TEST_CURRENCY)).toEqual({ currency: TEST_CURRENCY, count: 2, monthly_minor: 130000 });
    expect(subs.active_count).toBeGreaterThanOrEqual(3);

    // Ending within 30 days: open periods only, soonest first, with the days left.
    expect(subs.ending_within_30_days_count).toBe(expected.ending_within_30_days_count);
    expect(subs.ending_within_30_days.length).toBe(Math.min(subs.ending_within_30_days_count, 50));
    const ends = subs.ending_within_30_days.map((s: any) => s.ends_on);
    expect(ends).toEqual([...ends].sort());
    const soon = (id: string): any => subs.ending_within_30_days.find((s: any) => s.id === id);
    expect(soon(endsToday.id)).toEqual({
      id: endsToday.id,
      agency_id: paidYearly.id,
      agency_slug: paidYearly.slug,
      agency_trade_name: 'Oasis Yearly',
      agency_status: 'active',
      plan_id: yearly.id,
      plan_code: yearly.code,
      plan_name: yearly.name,
      status: 'active',
      starts_on: d_40,
      ends_on: today,
      price_minor: 1200000,
      currency: TEST_CURRENCY,
      days_left: 0,
    });
    expect(soon(latePeriod.id)).toMatchObject({ status: 'past_due', days_left: 1 });
    expect(soon(onTrial.subscription_id)).toMatchObject({ status: 'trial', days_left: 3, agency_status: 'trial' });
    expect(soon(lapsedPeriod.id)).toBeUndefined();
    expect(soon(closedPeriod.id)).toBeUndefined();
    expect(subs.ending_within_30_days.some((s: any) => s.agency_id === future.id)).toBe(false);

    // The most active: by bookings created in the last 30 days, a count and nothing else.
    const top = stats.most_active_agencies;
    expect(top.length).toBeGreaterThanOrEqual(2);
    expect(top.length).toBeLessThanOrEqual(10);
    expect(top[0]).toEqual({ agency_id: paidMonthly.id, slug: paidMonthly.slug, trade_name: 'Oasis Monthly', status: 'active', bookings_created: 900 });
    expect(top[1]).toEqual({ agency_id: paidYearly.id, slug: paidYearly.slug, trade_name: 'Oasis Yearly', status: 'active', bookings_created: 600 });
    const counts = top.map((t: any) => t.bookings_created);
    expect(counts).toEqual([...counts].sort((x, y) => y - x));
  });

  it('keeps the list of most active agencies to ten', async () => {
    const admin = await makeAdmin();
    for (let i = 0; i < 11; i++) {
      const agency = await makeConsoleAgency(admin);
      await addBookings(agency.id, 1);
    }
    const stats = (await admin.api.get('/stats')).body;
    expect(stats.most_active_agencies).toHaveLength(10);
  });
});
