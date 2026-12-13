// Pieces every area of the finance module needs: exchange rates, amounts in dirhams, the departure or booking as the
// caller may see it, and the drawer a cash payment comes out of.
import { toMad } from '@voyage/shared';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { badRequest, forbidden, notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx } from '../../core/http';

/** Bookings whose margin is read from their own lines (no departure behind them). */
export const FREE_KINDS = ['alacarte', 'umrah_service', 'single_service'] as const;

/** A strictly positive amount in minor units. */
export const zAmount = z.number().int().min(1).max(1_000_000_000_000);

/** "1 unit of the currency = rate MAD", as stored in numeric(18,8). */
export const zRate = z.number().min(0.00000001).max(1_000_000);

/** Up to two decimals, as stored in numeric(12,2). */
export const zQuantity = z
  .number()
  .min(0)
  .max(1_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'At most two decimals');

/** What the user typed, as a LIKE pattern that matches it anywhere: their % and _ are searched as text, not as wildcards. */
export function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** A document of the agency is never dated after the agency's own today. */
export function assertNotInFuture(day: string, today: string, field: string): void {
  if (day > today) throw badRequest('Invalid body', { issues: [{ path: field, message: 'This date is in the future' }] });
}

/**
 * Foreign keys are checked by the database without row-level security, so an id of another agency would pass.
 * Every id received from a client is therefore read through the tenant transaction first: 404 when it is not ours.
 */
export async function mustExist(db: Db, table: string, id: string | null | undefined, what: string): Promise<Row | null> {
  if (!id) return null;
  return db.get(table, id, what);
}

export interface RateOnDay {
  id: string | null;
  currency: string;
  rate_to_mad: number;
  valid_on: string | null;
  source: string | null;
}

/** The newest rate recorded on or before the day. The dirham is always 1. Null when nothing is recorded. */
export async function latestRate(db: Db, currency: string, on: string): Promise<RateOnDay | null> {
  if (currency === 'MAD') return { id: null, currency, rate_to_mad: 1, valid_on: on, source: 'fixed' };
  return db.maybeOne<RateOnDay>(
    `SELECT id, currency, rate_to_mad, valid_on, source FROM fx_rate WHERE currency = $1 AND valid_on <= $2::date ORDER BY valid_on DESC LIMIT 1`,
    [currency, on],
  );
}

/** The rate a document is booked at: 1 for dirhams, the one given, else the newest recorded on or before its day. */
export async function resolveRate(db: Db, currency: string, given: number | null | undefined, on: string): Promise<number> {
  if (currency === 'MAD') return 1;
  if (given !== null && given !== undefined) return given;
  const found = await latestRate(db, currency, on);
  if (!found) {
    throw ruleViolation('no_fx_rate', `No exchange rate is recorded for ${currency} on or before ${on}. Give the rate or record one first.`, { currency, on });
  }
  return found.rate_to_mad;
}

/** unit × quantity in minor units, rounded half up to the centime. Exact: the quantity is taken in hundredths. */
export function lineAmountMinor(unitMinor: number, quantity: number): number {
  const hundredths = BigInt(Math.round(quantity * 100));
  const amount = (BigInt(unitMinor) * hundredths + 50n) / 100n;
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw badRequest('This amount is too large');
  return Number(amount);
}

/** A foreign amount in dirhams at a rate, refused when it leaves the range amounts are kept exact in. */
export function madMinor(amountMinor: number, rate: number): number {
  const mad = toMad(amountMinor, rate);
  if (!Number.isSafeInteger(mad)) throw badRequest('This amount is too large');
  return mad;
}

/** The departure, if it exists in this agency and in a branch the caller works in. */
export async function loadDeparture(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`SELECT d.* FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}`, params, 'Departure');
}

/** The booking, if it exists in this agency and in a branch the caller works in. */
export async function loadBooking(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`SELECT b.* FROM booking b WHERE b.id = $1${branchClause(ctx, 'b.branch_id', params)}`, params, 'Booking');
}

// ── The drawer. These tables belong to the money module; the rules below are the same as there:
//    a cashier works in the session they opened (a supervisor may act in someone else's), a closed session takes
//    nothing more, cash cannot leave a drawer that does not hold it, and amounts are signed (negative = cash leaves).

const SESSION_SQL = `SELECT s.*, d.name AS cash_desk_name, d.currency AS cash_desk_currency, d.branch_id AS cash_desk_branch_id
  FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id`;

/** The open session cash comes out of or goes back into: the one named, or the caller's own. Held until the transaction ends. */
export async function sessionForCash(ctx: Ctx, cashSessionId: string | null | undefined): Promise<Row> {
  if (cashSessionId) {
    const session = await ctx.db.maybeOne(`${SESSION_SQL} WHERE s.id = $1 FOR UPDATE OF s`, [cashSessionId]);
    if (!session) throw notFound('Cash session');
    // A supervisor limited to some branches does not reach into the drawer of another one.
    if (ctx.branchIds && session.cash_desk_branch_id && !ctx.branchIds.includes(session.cash_desk_branch_id)) throw notFound('Cash session');
    if (session.opened_by !== ctx.userId && !ctx.can('cash.supervise')) throw forbidden('This cash session belongs to someone else');
    if (session.status !== 'open') throw ruleViolation('session_closed', 'This cash session is closed', { cash_session_id: session.id });
    return session;
  }
  const own = await ctx.db.maybeOne(`${SESSION_SQL} WHERE s.opened_by = $1 AND s.status = 'open' ORDER BY s.opened_at DESC LIMIT 1 FOR UPDATE OF s`, [ctx.userId]);
  if (!own) throw ruleViolation('no_open_session', 'Open a cash session first');
  return own;
}

/** The session open on a desk right now (whoever opened it), held until the transaction ends, or null. */
export async function openSessionOfDesk(db: Db, cashDeskId: string): Promise<Row | null> {
  return db.maybeOne(`${SESSION_SQL} WHERE s.cash_desk_id = $1 AND s.status = 'open' FOR UPDATE OF s`, [cashDeskId]);
}

/** Cash cannot be handed over if the drawer does not hold it: opening float plus every movement of the session. */
export async function assertDrawerHolds(db: Db, session: Row, amountMinor: number): Promise<void> {
  const moved = await db.scalar<number>('SELECT coalesce(sum(amount_minor), 0)::bigint FROM cash_movement WHERE cash_session_id = $1', [session.id]);
  const held = (session.opening_float_minor as number) + (moved ?? 0);
  if (amountMinor > held) {
    throw ruleViolation('not_enough_cash', 'The drawer does not hold that much cash', { drawer_minor: held, requested_minor: amountMinor });
  }
}

/** A bank account of this agency that can still be used. */
export async function usableBankAccount(db: Db, id: string): Promise<Row> {
  const account = await db.get('bank_account', id, 'Bank account');
  if (!account.is_active) throw ruleViolation('bank_account_inactive', 'This bank account is no longer in use', { bank_account_id: id });
  return account;
}
