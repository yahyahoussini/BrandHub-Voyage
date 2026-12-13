import { describe, expect, it } from 'vitest';
import { makeAgency } from './helpers';
import { agencyDay, bookingWithPlan, cashBody, makeBankAccount, openSession, paperBody, pay, world } from './money.fixtures';

describe('receipts summary', () => {
  it('adds up the receipts that count and the stamp duty to declare, by day, method, user or branch', async () => {
    const a = await makeAgency();
    const b = await makeAgency();
    const w = await world(a);
    const big = await bookingWithPlan(w, 2);
    const small = await bookingWithPlan(w, 1);
    const cashier = await a.userWithRole('cashier');
    const agent = await a.userWithRole('sales_agent');
    const guide = await a.userWithRole('guide');
    const account = await makeBankAccount(a);
    await openSession(cashier.api, a.cashDeskId);

    // 8 850,00 DH in cash: 22,13 DH of duty (0,25 %, rounded to the centime).
    const cash = await pay(cashier.api, cashBody(big.booking.id, 885_000));
    expect(cash.stamp_duty_minor).toBe(2_213);
    await pay(a.api, { payer_name: 'Hassan Tazi', method: 'transfer', amount_minor: 1_000_000, bank_account_id: account.id, allocations: [{ booking_id: big.booking.id, amount_minor: 1_000_000 }] });
    await pay(a.api, paperBody('cheque', small.booking.id, 300_000));
    // Neither a voided receipt nor a cheque given back was ever money received.
    const mistake = await pay(cashier.api, cashBody(small.booking.id, 400_000));
    expect((await a.api.post(`/payments/${mistake.id}/void`, { reason: 'Erreur de dossier' })).status).toBe(200);
    const givenBack = await pay(a.api, paperBody('cheque', small.booking.id, 500_000));
    expect((await a.api.post(`/payments/${givenBack.id}/instrument-status`, { to: 'returned', note: 'Rendu au client' })).status).toBe(200);

    const today = agencyDay();
    const all = { currency: 'MAD', count: 3, amount_minor: 2_185_000, stamp_duty_minor: 2_213, collected_minor: 2_187_213 };
    const byDay = await agent.api.get(`/payments/summary?from=${today}&to=${today}`);
    expect(byDay.status).toBe(200);
    expect(byDay.body).toEqual({ from: today, to: today, group: 'day', items: [{ key: today, label: today, ...all }], totals: [all] });

    const byMethod = await a.api.get(`/payments/summary?from=${agencyDay(-30)}&to=${today}&group=method`);
    expect(byMethod.body.items).toEqual([
      { key: 'cash', label: 'cash', currency: 'MAD', count: 1, amount_minor: 885_000, stamp_duty_minor: 2_213, collected_minor: 887_213 },
      { key: 'cheque', label: 'cheque', currency: 'MAD', count: 1, amount_minor: 300_000, stamp_duty_minor: 0, collected_minor: 300_000 },
      { key: 'transfer', label: 'transfer', currency: 'MAD', count: 1, amount_minor: 1_000_000, stamp_duty_minor: 0, collected_minor: 1_000_000 },
    ]);
    expect(byMethod.body.totals).toEqual([all]);

    const byUser = await a.api.get(`/payments/summary?from=${today}&to=${today}&group=user`);
    expect(byUser.body.items).toHaveLength(2);
    expect(byUser.body.items).toEqual(expect.arrayContaining([
      { key: cashier.userId, label: 'Test cashier', currency: 'MAD', count: 1, amount_minor: 885_000, stamp_duty_minor: 2_213, collected_minor: 887_213 },
      { key: a.ownerId, label: 'Propriétaire Test', currency: 'MAD', count: 2, amount_minor: 1_300_000, stamp_duty_minor: 0, collected_minor: 1_300_000 },
    ]));
    const byBranch = await a.api.get(`/payments/summary?from=${today}&to=${today}&group=branch`);
    expect(byBranch.body.items).toEqual([{ key: a.branchId, label: expect.any(String), ...all }]);

    // Another period, another agency: nothing.
    expect((await a.api.get(`/payments/summary?from=${agencyDay(-30)}&to=${agencyDay(-1)}`)).body).toMatchObject({ items: [], totals: [] });
    expect((await b.api.get(`/payments/summary?from=${today}&to=${today}&group=method`)).body).toMatchObject({ items: [], totals: [] });

    expect((await a.api.get(`/payments/summary?to=${today}`)).status).toBe(400);
    expect((await a.api.get(`/payments/summary?from=${today}&to=${agencyDay(-1)}`)).status).toBe(400);
    expect((await a.api.get(`/payments/summary?from=${today}&to=${today}&group=week`)).status).toBe(400);
    expect((await a.api.get(`/payments/summary?from=2026-02-30&to=${today}`)).status).toBe(400);
    expect((await guide.api.get(`/payments/summary?from=${today}&to=${today}`)).status).toBe(403);
  });
});
