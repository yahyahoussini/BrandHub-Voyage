// Small pieces every area of the commissions module needs.
import type { Db, Row } from '../../core/db';
import { forbidden, notFound, ruleViolation } from '../../core/errors';
import type { Ctx } from '../../core/http';

/** What the user typed, as a LIKE pattern that matches it anywhere: their % and _ are searched as text, not as wildcards. */
export function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Foreign keys are checked by the database without row-level security, so an id of another agency would pass.
 * Every id received from a client is therefore read through the tenant transaction first: 404 when it is not ours.
 */
export async function mustExist(db: Db, table: string, id: string | null | undefined, what: string): Promise<Row | null> {
  if (!id) return null;
  return db.get(table, id, what);
}

/** Rates, amounts and notes of partners are shown to people who work with commissions only. */
export function seesCommissions(ctx: Ctx): boolean {
  return ctx.can('commissions.read') || ctx.can('commissions.manage');
}

export interface EarnerRef {
  partner_id?: string | null;
  user_id?: string | null;
  supplier_id?: string | null;
}

/** The name of whoever earns: the partner, the user or the supplier. */
export async function earnerName(db: Db, ref: EarnerRef): Promise<string> {
  if (ref.partner_id) return (await db.scalar<string>('SELECT name FROM partner WHERE id = $1', [ref.partner_id])) ?? '';
  if (ref.user_id) return (await db.scalar<string>('SELECT full_name FROM app_user WHERE id = $1', [ref.user_id])) ?? '';
  if (ref.supplier_id) return (await db.scalar<string>('SELECT name FROM supplier WHERE id = $1', [ref.supplier_id])) ?? '';
  return '';
}

// ── The drawer. These tables belong to the money module; the rules below are the same as there:
//    a cashier works in the session they opened (a supervisor may act in someone else's), a closed session takes
//    nothing more, cash cannot leave a drawer that does not hold it, and amounts are signed (negative = cash leaves).

const SESSION_SQL = `SELECT s.*, d.name AS cash_desk_name, d.currency AS cash_desk_currency, d.branch_id AS cash_desk_branch_id
  FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id`;

/** The open session cash comes out of: the one named, or the caller's own. Held until the transaction ends. */
export async function sessionForCash(ctx: Ctx, cashSessionId: string | null | undefined): Promise<Row> {
  if (cashSessionId) {
    const session = await ctx.db.maybeOne(`${SESSION_SQL} WHERE s.id = $1 FOR UPDATE OF s`, [cashSessionId]);
    if (!session) throw notFound('Cash session');
    if (ctx.branchIds && session.cash_desk_branch_id && !ctx.branchIds.includes(session.cash_desk_branch_id)) throw notFound('Cash session');
    if (session.opened_by !== ctx.userId && !ctx.can('cash.supervise')) throw forbidden('This cash session belongs to someone else');
    if (session.status !== 'open') throw ruleViolation('session_closed', 'This cash session is closed', { cash_session_id: session.id });
    return session;
  }
  const own = await ctx.db.maybeOne(`${SESSION_SQL} WHERE s.opened_by = $1 AND s.status = 'open' ORDER BY s.opened_at DESC LIMIT 1 FOR UPDATE OF s`, [ctx.userId]);
  if (!own) throw ruleViolation('no_open_session', 'Open a cash session first');
  return own;
}

/** The session open right now on the desk of another session (whoever opened it), held until the transaction ends, or null. */
export async function openSessionOfSameDesk(db: Db, cashSessionId: string): Promise<{ session: Row | null; cashDeskId: string }> {
  const original = await db.one('SELECT cash_desk_id FROM cash_session WHERE id = $1', [cashSessionId], 'Cash session');
  const session = await db.maybeOne(`${SESSION_SQL} WHERE s.cash_desk_id = $1 AND s.status = 'open' FOR UPDATE OF s`, [original.cash_desk_id]);
  return { session, cashDeskId: original.cash_desk_id as string };
}

/** Cash cannot be handed over if the drawer does not hold it: opening float plus every movement of the session. */
export async function assertDrawerHolds(db: Db, session: Row, amountMinor: number): Promise<void> {
  const moved = await db.scalar<number>('SELECT coalesce(sum(amount_minor), 0)::bigint FROM cash_movement WHERE cash_session_id = $1', [session.id]);
  const held = (session.opening_float_minor as number) + (moved ?? 0);
  if (amountMinor > held) {
    throw ruleViolation('not_enough_cash', 'The drawer does not hold that much cash', { drawer_minor: held, requested_minor: amountMinor });
  }
}
