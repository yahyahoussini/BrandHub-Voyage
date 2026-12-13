// "À traiter": the to-do list. Other modules raise an item when something needs a person (domain/work-items.ts);
// here people read the list, write their own tasks, hand an item to a colleague, put it aside until later and close it.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { forbidden, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, branchClause, route, zDateTime, zId, zIdParams, zListQuery, zOptText, zQueryBool, zText } from '../../core/http';
import { ENTITY_READ, PRIORITIES, PRIORITY_RANK_SQL, canAny, workItemScope } from './shared';

const ITEM_SELECT = `
  SELECT wi.id, wi.kind, wi.title, wi.detail, wi.entity_type, wi.entity_id, wi.branch_id, wi.due_at, wi.priority, wi.status,
         wi.assigned_to, au.full_name AS assigned_to_name, wi.created_by, cu.full_name AS created_by_name,
         wi.done_by, du.full_name AS done_by_name, wi.done_at, wi.snoozed_until,
         (wi.status = 'open' AND wi.snoozed_until IS NOT NULL AND wi.snoozed_until > now()) AS is_snoozed,
         wi.created_at, wi.updated_at
  FROM work_item wi
  LEFT JOIN app_user au ON au.id = wi.assigned_to
  LEFT JOIN app_user cu ON cu.id = wi.created_by
  LEFT JOIN app_user du ON du.id = wi.done_by`;

// The records a task written by hand can point at, and the column that says which branch each belongs to.
const LINKABLE_TYPES = ['booking', 'departure', 'person', 'lead', 'payment', 'incident'] as const;
const LINKABLE: Record<(typeof LINKABLE_TYPES)[number], { table: string; branchColumn: string | null; what: string }> = {
  booking: { table: 'booking', branchColumn: 'r.branch_id', what: 'Booking' },
  departure: { table: 'departure', branchColumn: 'r.branch_id', what: 'Departure' },
  person: { table: 'person', branchColumn: null, what: 'Person' },
  lead: { table: 'lead', branchColumn: 'r.branch_id', what: 'Lead' },
  payment: { table: 'payment', branchColumn: 'r.branch_id', what: 'Payment' },
  incident: { table: 'incident', branchColumn: null, what: 'Incident' },
};

function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

async function readItem(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  return ctx.db.one(`${ITEM_SELECT} WHERE wi.id = $1${workItemScope(ctx, params)}`, params, 'Work item');
}

/** The item, locked for the change, or 404 when the caller may not see it. */
async function lockItem(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const row = await ctx.db.maybeOne(`SELECT wi.* FROM work_item wi WHERE wi.id = $1${workItemScope(ctx, params)} FOR UPDATE OF wi`, params);
  if (!row) throw notFound('Work item');
  return row;
}

function assertOpen(item: Row): void {
  if (item.status !== 'open') throw ruleViolation('bad_status', 'This item is already closed', { status: item.status });
}

async function activeUser(ctx: Ctx, userId: string): Promise<Row> {
  const user = await ctx.db.maybeOne('SELECT id, full_name, is_active FROM app_user WHERE id = $1', [userId]);
  if (!user) throw notFound('User');
  if (!user.is_active) throw ruleViolation('assignee_inactive', 'This person no longer has access to the agency');
  return user;
}

/** The branch a new task belongs to: the one asked for, else the linked record's, else the author's own. */
async function branchOfNewTask(ctx: Ctx, asked: string | null | undefined, linkedBranch: string | null | undefined): Promise<string | null> {
  if (asked === null) return null;
  if (asked !== undefined) {
    const params: unknown[] = [asked];
    const branch = await ctx.db.maybeOne(`SELECT br.id FROM branch br WHERE br.id = $1${branchClause(ctx, 'br.id', params)}`, params);
    if (!branch) throw notFound('Branch');
    return branch.id as string;
  }
  return linkedBranch ?? ctx.user.branch_id ?? null;
}

export function registerWorkItemRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/work-items',
    permission: null,
    query: zListQuery.extend({
      scope: z.enum(['mine', 'all']).default('mine'),
      status: z.enum(['open', 'done', 'dismissed', 'all']).default('open'),
      kind: z.string().trim().min(1).max(80).optional(),
      priority: z.enum(PRIORITIES).optional(),
      entity_type: z.string().trim().min(1).max(80).optional(),
      entity_id: zId.optional(),
      assigned_to: zId.optional(),
      snoozed: zQueryBool.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${workItemScope(ctx, params)}`;
      const add = (sql: string, value: unknown) => {
        params.push(value);
        where += ` AND ${sql.replace(/\?/g, `$${params.length}`)}`;
      };
      if (query.scope === 'mine') add('wi.assigned_to = ?', ctx.userId);
      else if (query.assigned_to) add('wi.assigned_to = ?', query.assigned_to);
      if (query.status !== 'all') add('wi.status = ?', query.status);
      if (query.kind) add('wi.kind = ?', query.kind);
      if (query.priority) add('wi.priority = ?', query.priority);
      if (query.entity_type) add('wi.entity_type = ?', query.entity_type);
      if (query.entity_id) add('wi.entity_id = ?', query.entity_id);
      if (query.q) add(`(wi.title ILIKE ? OR coalesce(wi.detail, '') ILIKE ?)`, likePattern(query.q));
      if (query.snoozed !== undefined) {
        const snoozed = `(wi.status = 'open' AND wi.snoozed_until IS NOT NULL AND wi.snoozed_until > now())`;
        where += query.snoozed ? ` AND ${snoozed}` : ` AND NOT ${snoozed}`;
      }
      const total = (await ctx.db.scalar<number>(`SELECT count(*)::int FROM work_item wi ${where}`, params)) ?? 0;
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `${ITEM_SELECT} ${where}
         ORDER BY (wi.status = 'open') DESC, ${PRIORITY_RANK_SQL}, wi.due_at ASC NULLS LAST, wi.created_at DESC, wi.id
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/work-items/:id',
    permission: null,
    params: zIdParams,
    handler: async (ctx, { params }) => readItem(ctx, params.id),
  });

  route(app, {
    method: 'POST',
    url: '/work-items',
    permission: null,
    body: z
      .strictObject({
        title: zText,
        detail: zOptText,
        due_at: zDateTime.nullish(),
        priority: z.enum(PRIORITIES).default('normal'),
        assigned_to: zId.nullish(),
        branch_id: zId.nullish(),
        entity_type: z.enum(LINKABLE_TYPES).nullish(),
        entity_id: zId.nullish(),
      })
      .refine((v) => Boolean(v.entity_type) === Boolean(v.entity_id), { message: 'entity_type and entity_id go together', path: ['entity_id'] }),
    handler: async (ctx, { body }) => {
      let linkedBranch: string | null = null;
      if (body.entity_type && body.entity_id) {
        const link = LINKABLE[body.entity_type];
        if (!canAny(ctx, ENTITY_READ[body.entity_type] ?? [])) throw forbidden();
        const params: unknown[] = [body.entity_id];
        const scope = link.branchColumn ? branchClause(ctx, link.branchColumn, params) : '';
        const record = await ctx.db.maybeOne(`SELECT r.id, ${link.branchColumn ?? 'NULL::uuid'} AS branch_id FROM ${link.table} r WHERE r.id = $1${scope}`, params);
        if (!record) throw notFound(link.what);
        linkedBranch = record.branch_id ?? null;
      }
      if (body.assigned_to) await activeUser(ctx, body.assigned_to);
      const row = await ctx.db.insert('work_item', {
        kind: 'task',
        title: body.title,
        detail: body.detail ?? null,
        entity_type: body.entity_type ?? null,
        entity_id: body.entity_id ?? null,
        branch_id: await branchOfNewTask(ctx, body.branch_id, linkedBranch),
        due_at: body.due_at ?? null,
        priority: body.priority,
        assigned_to: body.assigned_to ?? null,
        created_by: ctx.userId,
      });
      await ctx.audit('work_item.created', 'work_item', row.id, row.title, {
        priority: row.priority,
        due_at: body.due_at ?? null,
        assigned_to: row.assigned_to,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
      });
      return readItem(ctx, row.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/work-items/:id/done',
    permission: null,
    params: zIdParams,
    body: z.strictObject({}),
    handler: async (ctx, { params }) => {
      const item = await lockItem(ctx, params.id);
      assertOpen(item);
      await ctx.db.exec(`UPDATE work_item SET status = 'done', done_by = $2, done_at = now(), snoozed_until = NULL WHERE id = $1`, [item.id, ctx.userId]);
      await ctx.audit('work_item.done', 'work_item', item.id, item.title, { kind: item.kind, entity_type: item.entity_type, entity_id: item.entity_id });
      return readItem(ctx, item.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/work-items/:id/dismiss',
    permission: null,
    params: zIdParams,
    body: z.strictObject({ reason: zOptText }),
    handler: async (ctx, { params, body }) => {
      const item = await lockItem(ctx, params.id);
      assertOpen(item);
      await ctx.db.exec(`UPDATE work_item SET status = 'dismissed', done_by = $2, done_at = now(), snoozed_until = NULL WHERE id = $1`, [item.id, ctx.userId]);
      await ctx.audit('work_item.dismissed', 'work_item', item.id, item.title, {
        kind: item.kind,
        entity_type: item.entity_type,
        entity_id: item.entity_id,
        reason: body.reason ?? null,
      });
      return readItem(ctx, item.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/work-items/:id/reopen',
    permission: null,
    params: zIdParams,
    body: z.strictObject({}),
    handler: async (ctx, { params }) => {
      const item = await lockItem(ctx, params.id);
      if (item.status === 'open') throw ruleViolation('bad_status', 'This item is already open', { status: item.status });
      if (item.entity_id) {
        // The module that raised it may have raised it again since: one open item per kind and record is the rule.
        const twin = await ctx.db.maybeOne(`SELECT id FROM work_item WHERE kind = $1 AND entity_id = $2 AND status = 'open' AND id <> $3 LIMIT 1`, [item.kind, item.entity_id, item.id]);
        if (twin) throw ruleViolation('already_open', 'The same item is already open', { work_item_id: twin.id });
      }
      await ctx.db.exec(`UPDATE work_item SET status = 'open', done_by = NULL, done_at = NULL WHERE id = $1`, [item.id]);
      await ctx.audit('work_item.reopened', 'work_item', item.id, item.title, { was: item.status });
      return readItem(ctx, item.id);
    },
  });

  route(app, {
    method: 'POST',
    url: '/work-items/:id/assign',
    permission: null,
    params: zIdParams,
    body: z.strictObject({ assigned_to: zId.nullable() }),
    handler: async (ctx, { params, body }) => {
      const item = await lockItem(ctx, params.id);
      assertOpen(item);
      const assignee = body.assigned_to ? await activeUser(ctx, body.assigned_to) : null;
      if ((item.assigned_to ?? null) !== (body.assigned_to ?? null)) {
        await ctx.db.exec('UPDATE work_item SET assigned_to = $2 WHERE id = $1', [item.id, body.assigned_to]);
        await ctx.audit('work_item.assigned', 'work_item', item.id, assignee ? `${item.title} → ${assignee.full_name}` : `${item.title} → personne`, {
          from: item.assigned_to ?? null,
          to: body.assigned_to,
        });
      }
      // The answer is read without the caller's limits: handing an item to a colleague may take it out of the caller's own list.
      return ctx.db.one(`${ITEM_SELECT} WHERE wi.id = $1`, [item.id], 'Work item');
    },
  });

  route(app, {
    method: 'POST',
    url: '/work-items/:id/snooze',
    permission: null,
    params: zIdParams,
    body: z.strictObject({ until: zDateTime.nullable() }),
    handler: async (ctx, { params, body }) => {
      const item = await lockItem(ctx, params.id);
      assertOpen(item);
      if (body.until !== null && new Date(body.until).getTime() <= ctx.now.getTime()) {
        throw ruleViolation('snooze_in_past', 'Choose a moment in the future');
      }
      await ctx.db.exec('UPDATE work_item SET snoozed_until = $2 WHERE id = $1', [item.id, body.until]);
      await ctx.audit(body.until ? 'work_item.snoozed' : 'work_item.unsnoozed', 'work_item', item.id, item.title, { until: body.until });
      return readItem(ctx, item.id);
    },
  });
}
