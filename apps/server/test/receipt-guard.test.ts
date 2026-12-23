// The database's own guard on receipts (migration 0290): what a receipt says cannot be rewritten, even by a statement
// that goes round the program. Statements run as the agency's role and as the owner of the database.
import { describe, expect, it } from 'vitest';
import { withOwner } from '../src/core/db';
import { makeAgency, type TestAgency } from './helpers';
import { ADULT_MINOR, bookingWithPlan, cashBody, idem, makeBankAccount, movementsOf, openSession, paperBody, pay, world } from './money.fixtures';

const TAKEN = 100_000;

/** The name of the rule that refused the statement; fails the test when it went through. */
async function refusedBy(run: Promise<unknown>): Promise<string | undefined> {
  const error = await run.then(
    () => null,
    (e: { code?: string; details?: { constraint?: string } }) => e,
  );
  expect(error, 'the statement went through').not.toBeNull();
  expect(error?.code).toBe('check_failed');
  return error?.details?.constraint;
}

/** The agency's own role may not run this statement at all; the owner of the database may, and the guard stops it. */
async function refusedToBoth(a: TestAgency, sql: string, params: unknown[], constraint: string): Promise<void> {
  await expect(a.tenant((db) => db.exec(sql, params))).rejects.toMatchObject({ code: 'forbidden' });
  expect(await refusedBy(withOwner((db) => db.exec(sql, params)))).toBe(constraint);
}

function both(a: TestAgency, sql: string, params: unknown[]) {
  return [() => a.tenant((db) => db.exec(sql, params)), () => withOwner((db) => db.exec(sql, params))];
}

async function cashReceipt() {
  const a = await makeAgency();
  const w = await world(a);
  const bk = await bookingWithPlan(w);
  const session = await openSession(a.api, a.cashDeskId);
  const receipt = await pay(a.api, cashBody(bk.booking.id, TAKEN));
  return { a, w, bk, session, receipt };
}

describe('the database guards receipts', () => {
  it('refuses to change what a receipt says, to the agency and to the owner of the database', async () => {
    const { a, receipt } = await cashReceipt();
    for (const change of [
      'amount_minor = amount_minor - 1', 'amount_minor = amount_minor + 1', 'stamp_duty_minor = 0', `payer_name = 'Autre'`, `receipt_no = 'R-2026-99999'`,
      `currency = 'EUR'`, `method = 'transfer'`, `received_at = received_at - interval '1 day'`, 'received_by = NULL',
    ]) {
      for (const attempt of both(a, `UPDATE payment SET ${change} WHERE id = $1`, [receipt.id])) expect(await refusedBy(attempt()), change).toBe('payment_frozen');
    }
    await refusedToBoth(a, 'DELETE FROM payment WHERE id = $1', [receipt.id], 'payment_never_deleted');
    expect((await a.api.get(`/payments/${receipt.id}`)).body).toMatchObject({ amount_minor: TAKEN, payer_name: 'Rachid Benali', receipt_no: receipt.receipt_no, status: 'valid' });
  });

  it('makes a receipt void once, with a reason and a time, then never touches it again', async () => {
    const { a, receipt } = await cashReceipt();
    expect(await refusedBy(a.tenant((db) => db.exec(`UPDATE payment SET status = 'void' WHERE id = $1`, [receipt.id])))).toBe('payment_void_reason');
    expect(await refusedBy(a.tenant((db) => db.exec(`UPDATE payment SET status = 'void', voided_at = now(), void_reason = '  ' WHERE id = $1`, [receipt.id])))).toBe('payment_void_reason');
    const voided = await a.api.post(`/payments/${receipt.id}/void`, { reason: 'Erreur de saisie' }, idem());
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    for (const change of [`status = 'valid'`, `void_reason = 'Autre motif'`, 'voided_at = now()', `notes = 'x'`]) {
      expect(await refusedBy(a.tenant((db) => db.exec(`UPDATE payment SET ${change} WHERE id = $1`, [receipt.id]))), change).toBe('payment_void_final');
    }
  });

  it('keeps which file a receipt pays, and never lets its lines add up to more than the receipt', async () => {
    const { a, w, bk, receipt } = await cashReceipt();
    const other = await bookingWithPlan(w);
    const line = receipt.allocations[0].id as string;
    expect(await refusedBy(a.tenant((db) => db.exec('UPDATE payment_allocation SET booking_id = $2 WHERE id = $1', [line, other.booking.id])))).toBe('payment_allocation_frozen');
    expect(await refusedBy(a.tenant((db) => db.exec('UPDATE payment_allocation SET amount_minor = amount_minor + 1 WHERE id = $1', [line])))).toBe('payment_allocation_frozen');
    await refusedToBoth(a, 'DELETE FROM payment_allocation WHERE id = $1', [line], 'payment_allocation_never_deleted');
    expect(await refusedBy(a.tenant((db) => db.insert('payment_allocation', { payment_id: receipt.id, booking_id: bk.booking.id, amount_minor: 1 })))).toBe('payment_allocation_total');
    // Splitting a line over two instalments keeps the sum: that goes through.
    await a.tenant(async (db) => {
      await db.exec('UPDATE payment_allocation SET amount_minor = $2 WHERE id = $1', [line, TAKEN - 40_000]);
      await db.insert('payment_allocation', { payment_id: receipt.id, booking_id: bk.booking.id, amount_minor: 40_000 });
    });
    // So does a change of the plan, which moves money between instalments.
    expect((await a.api.post(`/bookings/${bk.booking.id}/schedule/reset`)).status).toBe(200);
    expect((await a.api.get(`/bookings/${bk.booking.id}/account`)).body).toMatchObject({ paid_minor: TAKEN, balance_minor: ADULT_MINOR - TAKEN });
  });

  it('only adds to the journal of a cash drawer', async () => {
    const { a, session } = await cashReceipt();
    const before = await movementsOf(a, session.id);
    expect(before.length).toBeGreaterThan(0);
    for (const attempt of both(a, 'UPDATE cash_movement SET amount_minor = 1 WHERE cash_session_id = $1', [session.id])) expect(await refusedBy(attempt())).toBe('cash_movement_append_only');
    await refusedToBoth(a, 'DELETE FROM cash_movement WHERE cash_session_id = $1', [session.id], 'cash_movement_append_only');
    expect(await movementsOf(a, session.id)).toEqual(before);
  });

  it('still lets a cheque live its life, and fixes the account of a transfer', async () => {
    const { a, bk } = await cashReceipt();
    const account = await makeBankAccount(a);
    const second = await makeBankAccount(a);
    const cheque = await pay(a.api, paperBody('cheque', bk.booking.id, 50_000));
    await a.tenant((db) => db.exec(`UPDATE payment SET instrument_status = 'deposited', bank_account_id = $2 WHERE id = $1`, [cheque.id, account.id]));
    await a.tenant((db) => db.exec(`UPDATE payment SET instrument_status = 'bounced' WHERE id = $1`, [cheque.id]));
    const transfer = await pay(a.api, { ...cashBody(bk.booking.id, 30_000), method: 'transfer', bank_account_id: account.id, reference: 'VIR 1' });
    expect(await refusedBy(a.tenant((db) => db.exec('UPDATE payment SET bank_account_id = $2 WHERE id = $1', [transfer.id, second.id])))).toBe('payment_frozen');
  });
});
