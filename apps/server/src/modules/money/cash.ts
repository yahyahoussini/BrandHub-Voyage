// Cash desks and cashier sessions: a session is opened with a float, takes cash in and out, and is closed with a count.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { forbidden, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zCurrency, zId, zIdParams, zListQuery, zMoney, zOptText, zQueryBool } from '../../core/http';
import { raiseWorkItem } from '../../domain/work-items';
import {
  addMovement, agencyClock, assertBranch, assertDrawerHolds, assertMaySession, assertSessionOpen, dayRangeClause, drawerMinor, likePattern, lockSession, zAmount, zDateRange,
} from './common';

const deskName = z.string().trim().min(1).max(120);

async function loadDesk(ctx: Ctx, id: string, opts: { lock?: boolean } = {}): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`SELECT d.* FROM cash_desk d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}${opts.lock ? ' FOR UPDATE' : ''}`, params, 'Cash desk');
}

/** Every branch keeps at least one working cash desk: the last one cannot be switched off or moved away. */
async function assertNotLastDeskOfBranch(db: Db, desk: Row): Promise<void> {
  if (!desk.branch_id || !desk.is_active) return;
  const others = await db.scalar<number>('SELECT count(*)::int FROM cash_desk WHERE branch_id = $1 AND is_active AND id <> $2', [desk.branch_id, desk.id]);
  if (!others) throw ruleViolation('last_desk_of_branch', 'This is the only active cash desk of its branch', { branch_id: desk.branch_id });
}

/** The whole sheet of a session: its journal, totals by kind, the cash it should hold, and the paper taken during it. */
async function sessionSheet(db: Db, session: Row): Promise<Row> {
  const movements = await db.query(
    `SELECT m.*, u.full_name AS user_name, p.receipt_no, p.payer_name, r.refund_no, e.label AS expense_label
     FROM cash_movement m
     LEFT JOIN app_user u ON u.id = m.user_id
     LEFT JOIN payment p ON p.id = m.payment_id
     LEFT JOIN refund r ON r.id = m.refund_id
     LEFT JOIN expense e ON e.id = m.expense_id
     WHERE m.cash_session_id = $1 ORDER BY m.at, m.id`,
    [session.id],
  );
  const totalsByKind = await db.query(
    `SELECT kind, count(*)::int AS count, sum(amount_minor)::bigint AS amount_minor FROM cash_movement WHERE cash_session_id = $1 GROUP BY kind ORDER BY kind`,
    [session.id],
  );
  const movementsTotal = totalsByKind.reduce((sum, row) => sum + (row.amount_minor as number), 0);
  const cashReceipts = await db.one(
    `SELECT count(*)::int AS count, coalesce(sum(amount_minor), 0)::bigint AS amount_minor, coalesce(sum(stamp_duty_minor), 0)::bigint AS stamp_duty_minor
     FROM payment WHERE cash_session_id = $1 AND method = 'cash' AND status = 'valid'`,
    [session.id],
  );
  const paperItems = await db.query(
    `SELECT id, receipt_no, method, payer_name, amount_minor, currency, received_at, reference,
            instrument_no, instrument_bank, instrument_holder, instrument_due_on, instrument_status
     FROM payment WHERE cash_session_id = $1 AND method <> 'cash' AND status = 'valid' ORDER BY method, received_at`,
    [session.id],
  );
  const byMethod = new Map<string, { method: string; count: number; amount_minor: number }>();
  for (const item of paperItems) {
    const row = byMethod.get(item.method) ?? { method: item.method as string, count: 0, amount_minor: 0 };
    row.count += 1;
    row.amount_minor += item.amount_minor as number;
    byMethod.set(item.method, row);
  }
  const people = await db.one(
    `SELECT (SELECT full_name FROM app_user WHERE id = $1) AS opened_by_name, (SELECT full_name FROM app_user WHERE id = $2) AS closed_by_name`,
    [session.opened_by, session.closed_by],
  );
  const desk = await db.one('SELECT id, name, branch_id, currency, is_active FROM cash_desk WHERE id = $1', [session.cash_desk_id], 'Cash desk');
  const { cash_desk_name: _name, cash_desk_currency: _currency, cash_desk_branch_id: _branch, ...row } = session;
  return {
    ...row,
    ...people,
    cash_desk: desk,
    movements,
    totals_by_kind: totalsByKind,
    movements_total_minor: movementsTotal,
    // Live figure; `expected_minor` is the same thing frozen at the moment of closing.
    expected_now_minor: (session.opening_float_minor as number) + movementsTotal,
    cash_receipts: cashReceipts,
    paper_by_method: [...byMethod.values()],
    paper_items: paperItems,
  };
}

async function readableSession(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const session = await ctx.db.one(
    `SELECT s.*, d.branch_id AS cash_desk_branch_id FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id
     WHERE s.id = $1${branchClause(ctx, 'd.branch_id', params)}`,
    params,
    'Cash session',
  );
  assertMaySession(ctx, session);
  return session;
}

export function registerCash(app: FastifyInstance): void {
  // ── Desks ──
  route(app, {
    method: 'GET', url: '/cash-desks', permission: ['cash.operate', 'cash.supervise'],
    query: zListQuery.extend({ include_inactive: zQueryBool.optional(), branch_id: zId.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'd.branch_id', params)}`;
      if (!query.include_inactive) where += ' AND d.is_active';
      if (query.branch_id) { params.push(query.branch_id); where += ` AND d.branch_id = $${params.length}`; }
      if (query.q) { params.push(likePattern(query.q)); where += ` AND lower(d.name) LIKE $${params.length}`; }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM cash_desk d ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT d.*, br.name AS branch_name,
                (SELECT json_build_object('id', s.id, 'opened_by', s.opened_by, 'opened_by_name', u.full_name, 'opened_at', s.opened_at, 'opening_float_minor', s.opening_float_minor)
                 FROM cash_session s LEFT JOIN app_user u ON u.id = s.opened_by WHERE s.cash_desk_id = d.id AND s.status = 'open') AS open_session
         FROM cash_desk d LEFT JOIN branch br ON br.id = d.branch_id
         ${where} ORDER BY d.is_active DESC, br.name NULLS FIRST, d.name LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'POST', url: '/cash-desks', permission: 'cash.supervise',
    body: z.strictObject({ name: deskName, branch_id: zId.nullish(), currency: zCurrency.optional() }),
    handler: async (ctx, { body }) => {
      // A desk stands in a branch; one created without saying where belongs to the creator's own branch.
      const branchId = body.branch_id === undefined ? ctx.user.branch_id : body.branch_id;
      await assertBranch(ctx, branchId);
      const desk = await ctx.db.insert('cash_desk', {
        name: body.name,
        branch_id: branchId,
        currency: body.currency ?? ctx.agency.default_currency,
      });
      await ctx.audit('cash_desk.created', 'cash_desk', desk.id, `Caisse « ${desk.name} » créée`, { branch_id: desk.branch_id, currency: desk.currency });
      return desk;
    },
  });

  route(app, {
    method: 'PATCH', url: '/cash-desks/:id', permission: 'cash.supervise', params: zIdParams,
    body: z.strictObject({ name: deskName.optional(), branch_id: zId.nullable().optional(), is_active: z.boolean().optional() }),
    handler: async (ctx, { params, body }) => {
      const desk = await loadDesk(ctx, params.id, { lock: true });
      const moves = body.branch_id !== undefined && body.branch_id !== desk.branch_id;
      const switchesOff = body.is_active === false && desk.is_active;
      if (moves || switchesOff) {
        const open = await ctx.db.maybeOne(`SELECT id FROM cash_session WHERE cash_desk_id = $1 AND status = 'open'`, [desk.id]);
        if (open) throw ruleViolation('session_open', 'Close the open session of this cash desk first', { cash_session_id: open.id });
        await assertNotLastDeskOfBranch(ctx.db, desk);
      }
      if (moves) await assertBranch(ctx, body.branch_id);
      const updated = await ctx.db.update('cash_desk', desk.id, body, 'Cash desk');
      await ctx.audit('cash_desk.updated', 'cash_desk', desk.id, `Caisse « ${updated.name} » modifiée`, { changes: body });
      return updated;
    },
  });

  // ── Sessions ──
  route(app, {
    method: 'POST', url: '/cash-sessions/open', permission: 'cash.operate',
    body: z.strictObject({ cash_desk_id: zId, opening_float_minor: zMoney.default(0) }),
    handler: async (ctx, { body }) => {
      const desk = await loadDesk(ctx, body.cash_desk_id, { lock: true });
      if (!desk.is_active) throw ruleViolation('desk_inactive', 'This cash desk is no longer in use', { cash_desk_id: desk.id });
      // Holding the user's own row makes two simultaneous "open" clicks queue instead of both passing the check below.
      await ctx.db.one('SELECT id FROM app_user WHERE id = $1 FOR UPDATE', [ctx.userId], 'User');
      const deskSession = await ctx.db.maybeOne(`SELECT id, opened_by FROM cash_session WHERE cash_desk_id = $1 AND status = 'open'`, [desk.id]);
      if (deskSession) throw ruleViolation('session_already_open', 'A session is already open on this cash desk', { cash_session_id: deskSession.id, opened_by: deskSession.opened_by });
      const own = await ctx.db.maybeOne(`SELECT id, cash_desk_id FROM cash_session WHERE opened_by = $1 AND status = 'open'`, [ctx.userId]);
      if (own) throw ruleViolation('user_session_already_open', 'You already have an open session on another cash desk', { cash_session_id: own.id, cash_desk_id: own.cash_desk_id });

      const session = await ctx.db.insert('cash_session', { cash_desk_id: desk.id, opened_by: ctx.userId, opened_at: ctx.now, opening_float_minor: body.opening_float_minor });
      await ctx.audit('cash_session.opened', 'cash_session', session.id, `Caisse « ${desk.name} » ouverte`, { cash_desk_id: desk.id, opening_float_minor: body.opening_float_minor });
      return sessionSheet(ctx.db, session);
    },
  });

  route(app, {
    method: 'GET', url: '/cash-sessions', permission: ['cash.operate', 'cash.supervise'],
    query: zListQuery.extend({ status: z.enum(['open', 'closed']).optional(), cash_desk_id: zId.optional(), opened_by: zId.optional(), ...zDateRange }),
    handler: async (ctx, { query }) => {
      const { tz } = await agencyClock(ctx.db, ctx.agencyId);
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'd.branch_id', params)}`;
      // Without the supervisor's right a cashier sees their own sessions only.
      const openedBy = ctx.can('cash.supervise') ? query.opened_by : ctx.userId;
      if (openedBy) { params.push(openedBy); where += ` AND s.opened_by = $${params.length}`; }
      if (query.status) { params.push(query.status); where += ` AND s.status = $${params.length}`; }
      if (query.cash_desk_id) { params.push(query.cash_desk_id); where += ` AND s.cash_desk_id = $${params.length}`; }
      where += dayRangeClause('s.opened_at', query.from, query.to, tz, params);
      if (query.q) { params.push(likePattern(query.q)); where += ` AND (lower(d.name) LIKE $${params.length} OR lower(u.full_name) LIKE $${params.length})`; }
      const from = `FROM cash_session s JOIN cash_desk d ON d.id = s.cash_desk_id LEFT JOIN app_user u ON u.id = s.opened_by`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int ${from} ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT s.*, d.name AS cash_desk_name, d.currency, d.branch_id, u.full_name AS opened_by_name,
                (SELECT full_name FROM app_user WHERE id = s.closed_by) AS closed_by_name,
                (s.opening_float_minor + coalesce((SELECT sum(m.amount_minor) FROM cash_movement m WHERE m.cash_session_id = s.id), 0))::bigint AS expected_now_minor
         ${from} ${where} ORDER BY s.opened_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET', url: '/cash-sessions/current', permission: ['cash.operate', 'cash.supervise'],
    handler: async (ctx) => {
      const session = await ctx.db.maybeOne(`SELECT * FROM cash_session WHERE opened_by = $1 AND status = 'open' ORDER BY opened_at DESC LIMIT 1`, [ctx.userId]);
      return { session: session ? await sessionSheet(ctx.db, session) : null };
    },
  });

  route(app, {
    method: 'GET', url: '/cash-sessions/:id', permission: ['cash.operate', 'cash.supervise'], params: zIdParams,
    handler: async (ctx, { params }) => sessionSheet(ctx.db, await readableSession(ctx, params.id)),
  });

  route(app, {
    method: 'POST', url: '/cash-sessions/:id/float', permission: ['cash.operate', 'cash.supervise'], params: zIdParams,
    body: z.strictObject({ direction: z.enum(['in', 'out']), amount_minor: zAmount, note: z.string().trim().min(1).max(500) }),
    handler: async (ctx, { params, body }) => {
      const session = await lockSession(ctx.db, params.id);
      assertMaySession(ctx, session);
      assertSessionOpen(session);
      if (body.direction === 'out') await assertDrawerHolds(ctx.db, session, body.amount_minor);
      const movement = await addMovement(ctx, session, body.direction === 'in' ? 'float_in' : 'float_out', body.direction === 'in' ? body.amount_minor : -body.amount_minor, {}, body.note);
      await ctx.audit(`cash_session.float_${body.direction}`, 'cash_session', session.id, `${body.direction === 'in' ? 'Apport' : 'Retrait'} de fonds: ${formatMoney(body.amount_minor, session.cash_desk_currency)}`, {
        amount_minor: body.amount_minor, note: body.note,
      });
      return { movement, expected_now_minor: await drawerMinor(ctx.db, session) };
    },
  });

  route(app, {
    method: 'POST', url: '/cash-sessions/:id/close', permission: ['cash.operate', 'cash.supervise'], params: zIdParams,
    body: z.strictObject({ counted_minor: zMoney, notes: zOptText }),
    handler: async (ctx, { params, body }) => {
      const session = await lockSession(ctx.db, params.id);
      if (session.opened_by !== ctx.userId && !ctx.can('cash.supervise')) throw forbidden('Only the person who opened this session or a supervisor closes it');
      if (session.status !== 'open') throw ruleViolation('bad_status', 'This cash session is already closed');
      const expected = await drawerMinor(ctx.db, session);
      const variance = body.counted_minor - expected;
      if (variance !== 0 && !body.notes) {
        throw ruleViolation('variance_needs_note', 'The count differs from what the drawer should hold: explain the difference', { expected_minor: expected, counted_minor: body.counted_minor, variance_minor: variance });
      }
      const closed = await ctx.db.update('cash_session', session.id, {
        status: 'closed', closed_by: ctx.userId, closed_at: ctx.now, expected_minor: expected, counted_minor: body.counted_minor, variance_minor: variance, notes: body.notes ?? null,
      }, 'Cash session');
      if (variance !== 0) {
        await raiseWorkItem(ctx.db, {
          kind: 'cash_variance',
          title: `Écart de caisse ${formatMoney(variance, session.cash_desk_currency)} — ${session.cash_desk_name}`,
          detail: body.notes ?? null,
          entity_type: 'cash_session', entity_id: session.id, branch_id: session.cash_desk_branch_id ?? null, priority: 'high', created_by: ctx.userId,
        });
      }
      await ctx.audit('cash_session.closed', 'cash_session', session.id, `Caisse « ${session.cash_desk_name} » clôturée`, {
        expected_minor: expected, counted_minor: body.counted_minor, variance_minor: variance, notes: body.notes ?? null,
      });
      return sessionSheet(ctx.db, closed);
    },
  });
}
