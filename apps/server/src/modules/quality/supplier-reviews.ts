// How each supplier performed, as the agency's own staff rate it after a departure.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SUPPLIER_KINDS } from '@voyage/shared';
import { notFound } from '../../core/errors';
import { route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';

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
    query: z.object({ kind: z.enum(SUPPLIER_KINDS).optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = 'WHERE true';
      if (query.kind) {
        params.push(query.kind);
        where += ` AND s.kind = $${params.length}`;
      }
      // The inner join keeps only suppliers that were rated at least once.
      const items = await ctx.db.query(
        `SELECT s.id AS supplier_id, s.name, s.kind, s.city, s.country, s.is_active,
                round(avg(sr.rating), 2) AS average, count(*)::int AS count, max(sr.at) AS last_review_at
         FROM supplier s JOIN supplier_review sr ON sr.supplier_id = s.id
         ${where}
         GROUP BY s.id
         ORDER BY avg(sr.rating) DESC, count(*) DESC, s.name`,
        params,
      );
      return { items, total: items.length };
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
        `SELECT sr.*, u.full_name AS user_name, d.code AS departure_code, d.title AS departure_title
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
