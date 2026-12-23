// How each supplier performed, as the agency's own staff rate it after a departure.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUPPLIER_KINDS } from '@voyage/shared';
import { notFound } from '../../core/errors';
import { route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { foldedPattern, sqlFold } from './shared';

/** A supplier whose average is under this mark is one "to watch". */
const WATCH_BELOW = 3;

export function registerSupplierReviewRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST',
    url: '/supplier-reviews',
    permission: 'quality.write',
    body: z.strictObject({ supplier_id: zId, departure_id: zId.nullish(), rating: z.number().int().min(1).max(5), comment: zOptText }),
    handler: async (ctx, { body }) => {
      // Foreign keys do not see row-level security: another agency's id must be refused here.
      const supplier = await ctx.db.find('supplier', body.supplier_id);
      if (!supplier) throw notFound('Supplier');
      if (body.departure_id && !(await ctx.db.find('departure', body.departure_id))) throw notFound('Departure');
      const review = await ctx.db.insert('supplier_review', {
        supplier_id: supplier.id,
        departure_id: body.departure_id ?? null,
        rating: body.rating,
        comment: body.comment ?? null,
        user_id: ctx.userId,
        at: ctx.now,
      });
      await ctx.audit('supplier_review.created', 'supplier_review', review.id, `${supplier.name} noté ${review.rating}/5`, {
        supplier_id: supplier.id,
        departure_id: review.departure_id,
        rating: review.rating,
      });
      return review;
    },
  });

  route(app, {
    method: 'GET',
    url: '/supplier-reviews/ranking',
    permission: 'quality.read',
    query: zListQuery.extend({ kind: z.enum(SUPPLIER_KINDS).optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.kind) {
        params.push(query.kind);
        where += ` AND s.kind = $${params.length}`;
      }
      if (query.q) {
        // Accents do not count: "eiman" finds "Éiman".
        params.push(foldedPattern(query.q));
        where += ` AND (${sqlFold('s.name')} LIKE $${params.length} OR ${sqlFold("coalesce(s.city, '')")} LIKE $${params.length})`;
      }
      // The inner join keeps only suppliers that were rated at least once.
      const ranked = `
        SELECT s.id AS supplier_id, s.name, s.kind, s.city, s.country, s.is_active,
               avg(sr.rating) AS exact_average, count(*)::int AS count, max(sr.at) AS last_review_at
        FROM supplier s JOIN supplier_review sr ON sr.supplier_id = s.id
        ${where}
        GROUP BY s.id`;
      // The figures above the list speak of every supplier the filter keeps, not of the page shown.
      const summary = await ctx.db.one<{ suppliers: number; reviews: number; average: number | null; to_watch: number }>(
        `SELECT count(*)::int AS suppliers, coalesce(sum(r.count), 0)::int AS reviews,
                round(sum(r.exact_average * r.count) / nullif(sum(r.count), 0), 2) AS average,
                count(*) FILTER (WHERE r.exact_average < ${WATCH_BELOW})::int AS to_watch
         FROM (${ranked}) r`,
        params,
      );
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT r.supplier_id, r.name, r.kind, r.city, r.country, r.is_active, round(r.exact_average, 2) AS average, r.count, r.last_review_at
         FROM (${ranked}) r
         ORDER BY r.exact_average DESC, r.count DESC, r.name, r.supplier_id
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total: summary.suppliers, summary: { ...summary, watch_below: WATCH_BELOW } };
    },
  });

  route(app, {
    method: 'GET',
    url: '/suppliers/:id/reviews',
    permission: 'quality.read',
    params: zIdParams,
    query: zListQuery,
    handler: async (ctx, { params, query }) => {
      const supplier = await ctx.db.maybeOne('SELECT id, name, kind FROM supplier WHERE id = $1', [params.id]);
      if (!supplier) throw notFound('Supplier');
      const stats = await ctx.db.one<{ count: number; average: number | null }>(
        'SELECT count(*)::int AS count, round(avg(rating), 2) AS average FROM supplier_review WHERE supplier_id = $1',
        [supplier.id],
      );
      const items = await ctx.db.query(
        `SELECT sr.*, u.full_name AS user_name, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar
         FROM supplier_review sr
         LEFT JOIN app_user u ON u.id = sr.user_id
         LEFT JOIN departure d ON d.id = sr.departure_id
         WHERE sr.supplier_id = $1
         ORDER BY sr.at DESC, sr.id LIMIT $2 OFFSET $3`,
        [supplier.id, query.limit, query.offset],
      );
      return { supplier, average: stats.average, count: stats.count, items, total: stats.count };
    },
  });
}
