// Pieces every area of the money module needs: the booking as the caller may see it, what it owes,
// the drawer of a cash session and its journal.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { forbidden, notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, zDate } from '../../core/http';

/** A receipt counts as paid unless it is void or its paper bounced or was given back (same rule as v_booking_balance). */
export const COUNTS_AS_PAID = `p.status = 'valid' AND (p.instrument_status IS NULL OR p.instrument_status NOT IN ('bounced','returned'))`;

/** Refunds that already claim part of what was paid: asked, approved or paid out. Only a rejected one frees its amount. */
export const REFUND_CLAIMS = `('requested','approved','paid')`;

/** A real calendar day, 'YYYY-MM-DD'. The shared zDate checks the shape only and would let 2027-02-31 reach the rules. */
export const zDay = zDate.refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Not a calendar date');

export const zDateRange = { from: zDay.optional(), to: zDay.optional() };

/** A strictly positive amount in minor units. */
export const zAmount = z.number().int().min(1).max(1_000_000_000_000);

export interface AgencyClock {
  /** IANA name of the agency's time zone: a "day" in a filter or a report is a day there. */
  tz: string;
  /** Today's date in that zone, 'YYYY-MM-DD'. */
  today: string;
}

export async function agencyClock(db: Db, agencyId: string): Promise<AgencyClock> {
  return db.one<AgencyClock>(`SELECT timezone AS tz, to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS today FROM agency WHERE id = $1`, [agencyId], 'Agency');
}

/** What the user typed, as a LIKE pattern that matches it anywhere: their % and _ are searched as text, not as wildcards. */
export function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Appends "date column between from and to" to a WHERE clause. */
export function dateRangeClause(column: string, from: string | undefined, to: string | undefined, params: unknown[]): string {
  let sql = '';
  if (from) {
    params.push(from);
    sql += ` AND ${column} >= $${params.length}::date`;
  }
  if (to) {
    params.push(to);
    sql += ` AND ${column} <= $${params.length}::date`;
  }
  return sql;
}

/** Appends "instant column falls on a day between from and to, in the agency's time zone" to a WHERE clause. */
export function dayRangeClause(column: string, from: string | undefined, to: string | undefined, tz: string, params: unknown[]): string {
  let sql = '';
  if (from) {
    params.push(from, tz);
    sql += ` AND ${column} >= ($${params.length - 1}::date::timestamp AT TIME ZONE $${params.length})`;
  }
  if (to) {
    params.push(to, tz);
    sql += ` AND ${column} < (($${params.length - 1}::date + 1)::timestamp AT TIME ZONE $${params.length})`;
  }
  return sql;
}

/** The booking, if it exists in this agency and in a branch the caller works in. `lock` holds it until the transaction ends. */
export async function loadBooking(ctx: Ctx, id: string, opts: { lock?: boolean } = {}): Promise<Row> {
  const params: unknown[] = [id];
  const sql = `SELECT b.* FROM booking b WHERE b.id = $1${branchClause(ctx, 'b.branch_id', params)}${opts.lock ? ' FOR UPDATE' : ''}`;
  return ctx.db.one(sql, params, 'Booking');
}

/** Several bookings at once, locked in a fixed order so two cashiers never wait on each other in a circle. */
export async function lockBookings(ctx: Ctx, ids: string[]): Promise<Map<string, Row>> {
  const unique = [...new Set(ids)];
  const params: unknown[] = [unique];
  const rows = await ctx.db.query(`SELECT b.* FROM booking b WHERE b.id = ANY($1::uuid[])${branchClause(ctx, 'b.branch_id', params)} ORDER BY b.id FOR UPDATE`, params);
  if (rows.length !== unique.length) throw notFound('Booking');
  return new Map(rows.map((r) => [r.id as string, r]));
}

export interface BookingBalance {
  booking_id: string;
  booking_ref: string;
  booking_status: string;
  currency: string;
  total_minor: number;
  paid_minor: number;
  pending_instrument_minor: number;
  refunded_minor: number;
  balance_minor: number;
}

/** Where each booking stands, straight from the shared read model. */
export async function bookingBalances(db: Db, ids: string[]): Promise<BookingBalance[]> {
  if (ids.length === 0) return [];
  return db.query<BookingBalance>(
    `SELECT v.booking_id, b.ref AS booking_ref, b.status AS booking_status, b.currency,
            v.total_minor, v.paid_minor, v.pending_instrument_minor, v.refunded_minor, v.balance_minor
     FROM v_booking_balance v JOIN booking b ON b.id = v.booking_id
     WHERE v.booking_id = ANY($1::uuid[]) ORDER BY b.ref`,
    [[...new Set(ids)]],
  );
}

export async function bookingBalance(db: Db, id: string): Promise<BookingBalance> {
  const [row] = await bookingBalances(db, [id]);
  if (!row) throw notFound('Booking');
  return row;
}

/** What the customer owes for the file: its total, or only the cancellation fee once it is cancelled. */
export function owedMinor(booking: Row): number {
  return booking.status === 'cancelled' ? (booking.cancellation_fee_minor as number) : (booking.total_minor as number);
}

export interface RefundClaims {
  /** Requested + approved + paid. */
  claimed_minor: number;
  /** Paid out only. */
  paid_out_minor: number;
}

export async function refundClaims(db: Db, bookingId: string, exceptRefundId: string | null = null): Promise<RefundClaims> {
  return db.one<RefundClaims>(
    `SELECT coalesce(sum(amount_minor) FILTER (WHERE status IN ${REFUND_CLAIMS}), 0)::bigint AS claimed_minor,
            coalesce(sum(amount_minor) FILTER (WHERE status = 'paid'), 0)::bigint AS paid_out_minor
     FROM refund WHERE booking_id = $1 AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [bookingId, exceptRefundId],
  );
}

// ── Cash sessions and the drawer ──

const SESSION_SQL = `SELECT s.*, d.name AS cash_desk_name, d.currency AS cash_desk_currency, d.branch_id AS cash_desk_branch_id
  FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id`;

/** A session by id, held until the transaction ends so a close and a movement never cross. 404 when it is not this agency's. */
export async function lockSession(db: Db, id: string): Promise<Row> {
  return db.one(`${SESSION_SQL} WHERE s.id = $1 FOR UPDATE OF s`, [id], 'Cash session');
}

/** The caller's own open session, locked, or null. */
export async function callerOpenSession(ctx: Ctx): Promise<Row | null> {
  return ctx.db.maybeOne(`${SESSION_SQL} WHERE s.opened_by = $1 AND s.status = 'open' ORDER BY s.opened_at DESC LIMIT 1 FOR UPDATE OF s`, [ctx.userId]);
}

/** The session open on a desk right now (whoever opened it), locked, or null. */
export async function openSessionOfDesk(db: Db, cashDeskId: string): Promise<Row | null> {
  return db.maybeOne(`${SESSION_SQL} WHERE s.cash_desk_id = $1 AND s.status = 'open' FOR UPDATE OF s`, [cashDeskId]);
}

export function assertSessionOpen(session: Row): void {
  if (session.status !== 'open') throw ruleViolation('session_closed', 'This cash session is closed', { cash_session_id: session.id });
}

/** A cashier works in the session they opened; only a supervisor may act in someone else's. */
export function assertMaySession(ctx: Ctx, session: Row): void {
  if (session.opened_by !== ctx.userId && !ctx.can('cash.supervise')) throw forbidden('This cash session belongs to someone else');
}

/**
 * The open session cash goes into or comes out of: the one named, or the caller's own.
 * `no_open_session` when none is named and the caller has none open.
 */
export async function sessionForCash(ctx: Ctx, cashSessionId: string | null | undefined): Promise<Row> {
  if (cashSessionId) {
    const session = await lockSession(ctx.db, cashSessionId);
    // A supervisor limited to some branches does not reach into the drawer of another one.
    if (ctx.branchIds && session.cash_desk_branch_id && !ctx.branchIds.includes(session.cash_desk_branch_id)) throw notFound('Cash session');
    assertMaySession(ctx, session);
    assertSessionOpen(session);
    return session;
  }
  const own = await callerOpenSession(ctx);
  if (!own) throw ruleViolation('no_open_session', 'Open a cash session first');
  return own;
}

/** Cash the drawer should hold now: the opening float plus every movement of the session. */
export async function drawerMinor(db: Db, session: Row): Promise<number> {
  const moved = await db.scalar<number>('SELECT coalesce(sum(amount_minor), 0)::bigint FROM cash_movement WHERE cash_session_id = $1', [session.id]);
  return (session.opening_float_minor as number) + (moved ?? 0);
}

/** Cash cannot be handed over if the drawer does not hold it. */
export async function assertDrawerHolds(db: Db, session: Row, amountMinor: number): Promise<void> {
  const held = await drawerMinor(db, session);
  if (amountMinor > held) {
    throw ruleViolation('not_enough_cash', 'The drawer does not hold that much cash', { drawer_minor: held, requested_minor: amountMinor });
  }
}

export type MovementKind = 'payment_in' | 'payment_void' | 'refund_out' | 'expense_out' | 'deposit_to_bank' | 'float_in' | 'float_out' | 'adjustment';

/** One line in the drawer's journal. `amountMinor` is signed: positive enters the drawer, negative leaves it. */
export async function addMovement(
  ctx: Ctx,
  session: Row,
  kind: MovementKind,
  amountMinor: number,
  link: { payment_id?: string; refund_id?: string; expense_id?: string; bank_deposit_id?: string } = {},
  note: string | null = null,
): Promise<Row> {
  return ctx.db.insert('cash_movement', { cash_session_id: session.id, kind, amount_minor: amountMinor, ...link, note, at: ctx.now, user_id: ctx.userId });
}

/**
 * Foreign keys are checked by the database without row-level security, so an id of another agency would pass.
 * Every id received from a client is therefore read through the tenant transaction first: 404 when it is not ours.
 */
export async function mustExist(db: Db, table: string, id: string | null | undefined, what: string): Promise<Row | null> {
  if (!id) return null;
  return db.get(table, id, what);
}

/** A branch of this agency the caller works in. */
export async function assertBranch(ctx: Ctx, branchId: string | null | undefined): Promise<void> {
  if (!branchId) return;
  if (!(await ctx.db.find('branch', branchId))) throw notFound('Branch');
  if (ctx.branchIds && !ctx.branchIds.includes(branchId)) throw forbidden('You do not work in this branch');
}

/** A bank account of this agency that can still be used. */
export async function usableBankAccount(db: Db, id: string, currency: string | null = null): Promise<Row> {
  const account = await db.get('bank_account', id, 'Bank account');
  if (!account.is_active) throw ruleViolation('bank_account_inactive', 'This bank account is no longer in use', { bank_account_id: id });
  if (currency && account.currency !== currency) {
    throw ruleViolation('currency_mismatch', `This bank account is in ${account.currency}, not ${currency}`, { expected: currency, got: account.currency });
  }
  return account;
}

/** What happened to one record, from the journal: who, when, why. Receipts, cheques and refunds show it. */
export async function journalOf(db: Db, entityType: string, entityId: string): Promise<Row[]> {
  return db.query(
    `SELECT l.at, l.action, l.summary, l.detail, l.user_id, u.full_name AS user_name
     FROM audit_log l LEFT JOIN app_user u ON u.id = l.user_id
     WHERE l.entity_type = $1 AND l.entity_id = $2 ORDER BY l.at, l.id`,
    [entityType, entityId],
  );
}
