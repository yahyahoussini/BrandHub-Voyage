// The platform journal: who at BrandHub did what, to which agency, and when. Read-only.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { zDate, zId, zListQuery } from '../../core/http';
import { AUDIT_SELECT, PLATFORM_TZ, adminRoute, auditAboutAgency, likeEscape } from './shared';

const auditQuery = zListQuery.extend({
  admin_id: zId.optional(),
  /** Start of the action name: `agency.` gives every agency action, `agency.suspended` only suspensions. */
  action: z
    .string()
    .trim()
    .regex(/^[a-z0-9_.]{1,80}$/)
    .optional(),
  agency_id: zId.optional(),
  target_type: z
    .string()
    .trim()
    .regex(/^[a-z_]{1,40}$/)
    .optional(),
  target_id: zId.optional(),
  /** First and last day of the period, both included, on the platform's calendar. */
  from: zDate.optional(),
  to: zDate.optional(),
});

export function registerAuditRoutes(app: FastifyInstance): void {
  adminRoute(app, {
    method: 'GET',
    url: '/audit-log',
    query: auditQuery,
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.q) {
        params.push(`%${likeEscape(query.q.toLowerCase())}%`);
        const n = `$${params.length}`;
        where += ` AND (l.action LIKE ${n} OR ad.email LIKE ${n} OR lower(ad.full_name) LIKE ${n})`;
      }
      if (query.admin_id) {
        params.push(query.admin_id);
        where += ` AND l.admin_id = $${params.length}`;
      }
      if (query.action) {
        params.push(`${likeEscape(query.action)}%`);
        where += ` AND l.action LIKE $${params.length}`;
      }
      if (query.agency_id) {
        params.push(query.agency_id);
        where += ` AND ${auditAboutAgency(params.length)}`;
      }
      if (query.target_type) {
        params.push(query.target_type);
        where += ` AND l.target_type = $${params.length}`;
      }
      if (query.target_id) {
        params.push(query.target_id);
        where += ` AND l.target_id = $${params.length}`;
      }
      if (query.from) {
        params.push(query.from);
        where += ` AND l.at >= $${params.length}::date::timestamp AT TIME ZONE '${PLATFORM_TZ}'`;
      }
      if (query.to) {
        params.push(query.to);
        where += ` AND l.at < ($${params.length}::date + 1)::timestamp AT TIME ZONE '${PLATFORM_TZ}'`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM platform_audit_log l LEFT JOIN platform_admin ad ON ad.id = l.admin_id ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${AUDIT_SELECT} ${where} ORDER BY l.at DESC, l.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total: total ?? 0 };
    },
  });
}
