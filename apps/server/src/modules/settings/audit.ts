// /audit-log: the journal of who did what. Read-only: the database itself refuses changes to it.
// Every line answers its action twice: the code the server wrote ("booking.confirmed") and its label in the three languages.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { route, zDate, zDateTime, zId, zListQuery } from '../../core/http';
import { actionCatalogue, actionLabel } from './audit-labels';
import { likeEscape } from './common';

// A day ('YYYY-MM-DD', read in the agency's time zone) or an exact instant.
const zDayOrInstant = z.union([zDate, zDateTime]);
const isDay = (value: string) => value.length === 10;

const auditQuery = zListQuery.extend({
  entity_type: z.string().trim().min(1).max(60).optional(),
  entity_id: zId.optional(),
  user_id: zId.optional(),
  action: z.string().trim().min(1).max(80).optional(),
  from: zDayOrInstant.optional(),
  to: zDayOrInstant.optional(),
});

export function registerAuditRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/audit-log',
    permission: 'audit.read',
    query: auditQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      const add = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      let where = 'WHERE true';
      if (query.entity_type) where += ` AND l.entity_type = ${add(query.entity_type)}`;
      if (query.entity_id) where += ` AND l.entity_id = ${add(query.entity_id)}`;
      if (query.user_id) where += ` AND l.user_id = ${add(query.user_id)}`;
      if (query.action) where += ` AND l.action LIKE ${add(`${likeEscape(query.action)}%`)}`;
      if (query.q) where += ` AND lower(coalesce(l.summary, '')) LIKE ${add(`%${likeEscape(query.q.toLowerCase())}%`)}`;
      // Asked only when a filter is a day: a parameter the statement does not use would be refused by the database.
      const zone = async () => add((await ctx.db.scalar<string>('SELECT timezone FROM agency WHERE id = $1', [ctx.agencyId])) ?? 'Africa/Casablanca');
      if (query.from) {
        where += isDay(query.from) ? ` AND l.at >= (${add(query.from)}::date::timestamp AT TIME ZONE ${await zone()})` : ` AND l.at >= ${add(query.from)}::timestamptz`;
      }
      if (query.to) {
        // A day given as the end of the period is included whole.
        where += isDay(query.to) ? ` AND l.at < ((${add(query.to)}::date + 1)::timestamp AT TIME ZONE ${await zone()})` : ` AND l.at <= ${add(query.to)}::timestamptz`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM audit_log l ${where}`, params);
      const limit = add(query.limit);
      const offset = add(query.offset);
      const items = await ctx.db.query(
        `SELECT l.id, l.at, l.user_id, u.full_name AS user_name, l.action, l.entity_type, l.entity_id, l.summary, l.detail, l.ip
         FROM audit_log l LEFT JOIN app_user u ON u.id = l.user_id
         ${where}
         ORDER BY l.at DESC, l.id DESC LIMIT ${limit} OFFSET ${offset}`,
        params,
      );
      return { items: items.map((line) => ({ ...line, action_label: actionLabel(line.action) })), total };
    },
  });

  // The actions a journal can hold, with their labels: what the journal screen offers to filter on.
  route(app, {
    method: 'GET',
    url: '/audit-log/actions',
    permission: 'audit.read',
    handler: async () => {
      const items = actionCatalogue();
      return { items, total: items.length };
    },
  });
}
