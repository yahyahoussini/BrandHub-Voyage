// Exchange rates: one rate per currency and day, the newest on or before a date, the dirham fixed at 1.
import { beforeAll, describe, expect, it } from 'vitest';
import { agencyDay, auditActions, refusal } from './finance.fixtures';
import { makeAgency, type TestAgency } from './helpers';

describe('finance: exchange rates', () => {
  let a: TestAgency;

  beforeAll(async () => {
    a = await makeAgency();
  });

  it('records a rate per currency and day, and the same day again corrects it', async () => {
    const first = await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.61, valid_on: agencyDay(-10), source: 'Bank Al-Maghrib' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ currency: 'SAR', rate_to_mad: 2.61, valid_on: agencyDay(-10), source: 'Bank Al-Maghrib' });

    const again = await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.63, valid_on: agencyDay(-10) });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.rate_to_mad).toBe(2.63);
    expect(again.body.source).toBeNull();
    expect(await auditActions(a, first.body.id)).toEqual(['fx_rate.set', 'fx_rate.set']);

    // Without a day the rate is today's, on the agency's calendar.
    const today = await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.7 });
    expect(today.body.valid_on).toBe(agencyDay());

    const list = await a.api.get('/fx-rates?currency=SAR');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((r: any) => r.valid_on)).toEqual([agencyDay(), agencyDay(-10)]);

    const ranged = await a.api.get(`/fx-rates?from=${agencyDay(-20)}&to=${agencyDay(-5)}`);
    expect(ranged.body.items.map((r: any) => r.rate_to_mad)).toEqual([2.63]);
  });

  it('answers the newest rate on or before a date, and 1 for the dirham', async () => {
    await a.api.post('/fx-rates', { currency: 'EUR', rate_to_mad: 10.8, valid_on: agencyDay(-30) });
    await a.api.post('/fx-rates', { currency: 'EUR', rate_to_mad: 10.95, valid_on: agencyDay(-3) });

    const between = await a.api.get(`/fx-rates/latest?currency=EUR&on=${agencyDay(-4)}`);
    expect(between.body).toMatchObject({ currency: 'EUR', rate_to_mad: 10.8, valid_on: agencyDay(-30), on: agencyDay(-4) });

    const sameDay = await a.api.get(`/fx-rates/latest?currency=EUR&on=${agencyDay(-3)}`);
    expect(sameDay.body.rate_to_mad).toBe(10.95);

    const now = await a.api.get('/fx-rates/latest?currency=EUR');
    expect(now.body).toMatchObject({ rate_to_mad: 10.95, on: agencyDay() });

    expect(refusal(await a.api.get(`/fx-rates/latest?currency=EUR&on=${agencyDay(-31)}`))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.get('/fx-rates/latest?currency=USD'))).toEqual([404, 'not_found']);

    const mad = await a.api.get(`/fx-rates/latest?currency=MAD&on=${agencyDay(-400)}`);
    expect(mad.body).toMatchObject({ currency: 'MAD', rate_to_mad: 1, id: null });
  });

  it('refuses what is not a rate', async () => {
    expect(refusal(await a.api.post('/fx-rates', { currency: 'MAD', rate_to_mad: 1 }))).toEqual([422, 'mad_rate_fixed']);
    expect(refusal(await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 0 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/fx-rates', { currency: 'sar', rate_to_mad: 2.6 }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.6, valid_on: '2026-02-30' }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.6, extra: true }))).toEqual([400, 'validation']);
    expect(refusal(await a.api.get(`/fx-rates?from=${agencyDay()}&to=${agencyDay(-1)}`))).toEqual([400, 'validation']);
  });

  it('deletes a rate entered by mistake', async () => {
    const rate = (await a.api.post('/fx-rates', { currency: 'TRY', rate_to_mad: 0.24, valid_on: agencyDay(-1) })).body;
    expect((await a.api.del(`/fx-rates/${rate.id}`)).body).toEqual({ ok: true });
    expect(refusal(await a.api.get('/fx-rates/latest?currency=TRY'))).toEqual([404, 'not_found']);
    expect(refusal(await a.api.del(`/fx-rates/${rate.id}`))).toEqual([404, 'not_found']);
    expect(await auditActions(a, rate.id)).toEqual(['fx_rate.set', 'fx_rate.deleted']);
  });

  it('is read with finance.read and written with finance.write only', async () => {
    const viewer = await a.userWithRole('viewer');
    expect((await viewer.api.get('/fx-rates')).status).toBe(200);
    expect((await viewer.api.get('/fx-rates/latest?currency=MAD')).status).toBe(200);
    expect((await viewer.api.post('/fx-rates', { currency: 'SAR', rate_to_mad: 2.6 })).status).toBe(403);

    const cashier = await a.userWithRole('cashier');
    expect((await cashier.api.get('/fx-rates')).status).toBe(403);

    const accountant = await a.userWithRole('accountant');
    expect((await accountant.api.post('/fx-rates', { currency: 'AED', rate_to_mad: 2.72 })).status).toBe(200);
  });

  it('keeps each agency to its own rates', async () => {
    const mine = (await a.api.post('/fx-rates', { currency: 'USD', rate_to_mad: 9.9, valid_on: agencyDay(-2) })).body;
    const other = await makeAgency();
    expect((await other.api.get('/fx-rates')).body.total).toBe(0);
    expect(refusal(await other.api.get('/fx-rates/latest?currency=USD'))).toEqual([404, 'not_found']);
    expect(refusal(await other.api.del(`/fx-rates/${mine.id}`))).toEqual([404, 'not_found']);
    // The same currency and day in another agency is another row.
    expect((await other.api.post('/fx-rates', { currency: 'USD', rate_to_mad: 10.1, valid_on: agencyDay(-2) })).body.id).not.toBe(mine.id);
    expect((await a.api.get('/fx-rates/latest?currency=USD')).body.rate_to_mad).toBe(9.9);
  });
});
