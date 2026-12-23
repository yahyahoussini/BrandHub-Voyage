// What staff do with feedback: read it, see how a departure scored, and decide which reviews are shown publicly.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, branchClause, route, zDate, zId, zIdParams, zListQuery, zOptText, zQueryBool } from '../../core/http';
import { REVIEW_STATUSES, type ReviewStatus, dayRangeClause, likePattern } from './shared';

const REVIEW_SELECT = `
  SELECT pr.*, f.rating_overall, f.comment, f.would_recommend, f.consent_publish, f.submitted_at, f.booking_id, f.departure_id,
         b.ref AS booking_ref, d.code AS departure_code, um.full_name AS moderated_by_name
  FROM public_review pr
  JOIN feedback f ON f.id = pr.feedback_id
  LEFT JOIN booking b ON b.id = f.booking_id
  LEFT JOIN departure d ON d.id = f.departure_id
  LEFT JOIN app_user um ON um.id = pr.moderated_by`;

function rate(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part * 10_000) / whole) : null;
}

// A review belongs to the branch of the file it is about, like the feedback it came from.
const REVIEW_SCOPE_FROM = `FROM public_review pr JOIN feedback f ON f.id = pr.feedback_id LEFT JOIN booking b ON b.id = f.booking_id`;

/** The review, held until the transaction ends. 404 when it is another agency's, or about a file of a branch the caller does not work in. */
async function lockReview(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const review = await ctx.db.maybeOne(
    `SELECT pr.id, pr.status, pr.display_name, f.consent_publish ${REVIEW_SCOPE_FROM} WHERE pr.id = $1${branchClause(ctx, 'b.branch_id', params)} FOR UPDATE OF pr`,
    params,
  );
  if (!review) throw notFound('Review');
  return review;
}

async function moderate(ctx: Ctx, id: string, to: ReviewStatus, allowedFrom: ReviewStatus[]): Promise<Row> {
  const review = await lockReview(ctx, id);
  if (!allowedFrom.includes(review.status)) {
    throw ruleViolation('bad_status', `A review that is ${review.status} cannot become ${to}`, { from: review.status, to });
  }
  // A review is never shown without the traveller's agreement, whatever happened to the row since.
  if (to === 'published' && !review.consent_publish) throw ruleViolation('no_consent', 'The traveller did not agree to publish this review');
  await ctx.db.update('public_review', id, { status: to, moderated_by: ctx.userId, ...(to === 'published' ? { published_at: ctx.now } : {}) }, 'Review');
  await ctx.audit(`review.${to}`, 'public_review', id, `Avis de ${review.display_name} : ${review.status} → ${to}`, { from: review.status, to });
  return ctx.db.one(`${REVIEW_SELECT} WHERE pr.id = $1`, [id], 'Review');
}

export function registerFeedbackRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/feedback',
    permission: 'quality.read',
    query: zListQuery.extend({
      departure_id: zId.optional(),
      booking_id: zId.optional(),
      rating_max: z.coerce.number().int().min(1).max(5).optional(),
      from: zDate.optional(),
      to: zDate.optional(),
      would_recommend: zQueryBool.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'b.branch_id', params)}`;
      if (query.departure_id) {
        params.push(query.departure_id);
        where += ` AND f.departure_id = $${params.length}`;
      }
      if (query.booking_id) {
        params.push(query.booking_id);
        where += ` AND f.booking_id = $${params.length}`;
      }
      if (query.rating_max !== undefined) {
        params.push(query.rating_max);
        where += ` AND f.rating_overall <= $${params.length}`;
      }
      if (query.would_recommend !== undefined) {
        params.push(query.would_recommend);
        where += ` AND f.would_recommend = $${params.length}`;
      }
      // A day in the filter is a day on the agency's calendar.
      where += dayRangeClause('f.submitted_at', params, ctx.agency.timezone, query.from, query.to);
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(coalesce(f.comment, '')) LIKE $${params.length} OR lower(coalesce(b.ref, '')) LIKE $${params.length}
                        OR lower(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')) LIKE $${params.length})`;
      }
      const from = `FROM feedback f
        LEFT JOIN booking b ON b.id = f.booking_id
        LEFT JOIN departure d ON d.id = f.departure_id
        LEFT JOIN person p ON p.id = f.person_id
        LEFT JOIN public_review pr ON pr.feedback_id = f.id`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int ${from} ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT f.*, b.ref AS booking_ref, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, p.first_name, p.last_name,
                pr.id AS review_id, pr.status AS review_status
         ${from} ${where}
         ORDER BY f.submitted_at DESC, f.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/departures/:id/feedback-summary',
    permission: 'quality.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const depParams: unknown[] = [params.id];
      const departure = await ctx.db.maybeOne(`SELECT d.id, d.code, d.title, d.title_ar FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', depParams)}`, depParams);
      if (!departure) throw notFound('Departure');
      const s = await ctx.db.one(
        `SELECT count(*)::int AS count,
                round(avg(f.rating_overall), 2) AS overall, round(avg(f.rating_hotel), 2) AS hotel, round(avg(f.rating_transport), 2) AS transport,
                round(avg(f.rating_guide), 2) AS guide, round(avg(f.rating_organisation), 2) AS organisation,
                count(*) FILTER (WHERE f.would_recommend IS NOT NULL)::int AS recommend_answers,
                count(*) FILTER (WHERE f.would_recommend)::int AS recommend_yes,
                count(*) FILTER (WHERE f.rating_overall = 1)::int AS r1, count(*) FILTER (WHERE f.rating_overall = 2)::int AS r2,
                count(*) FILTER (WHERE f.rating_overall = 3)::int AS r3, count(*) FILTER (WHERE f.rating_overall = 4)::int AS r4,
                count(*) FILTER (WHERE f.rating_overall = 5)::int AS r5
         FROM feedback f WHERE f.departure_id = $1`,
        [departure.id],
      );
      // A link sent again to the same person is still one person asked: count people, not links.
      const inv = await ctx.db.one<{ invited: number; responded: number }>(
        `SELECT count(DISTINCT fi.booking_id::text || ':' || coalesce(fi.person_id::text, fi.id::text))::int AS invited,
                count(DISTINCT fi.booking_id::text || ':' || coalesce(fi.person_id::text, fi.id::text)) FILTER (WHERE fi.used_at IS NOT NULL)::int AS responded
         FROM feedback_invitation fi JOIN booking b ON b.id = fi.booking_id WHERE b.departure_id = $1`,
        [departure.id],
      );
      return {
        departure_id: departure.id,
        departure_code: departure.code,
        departure_title: departure.title,
        departure_title_ar: departure.title_ar,
        count: s.count,
        averages: { overall: s.overall, hotel: s.hotel, transport: s.transport, guide: s.guide, organisation: s.organisation },
        rating_distribution: { 1: s.r1, 2: s.r2, 3: s.r3, 4: s.r4, 5: s.r5 },
        recommend_answers: s.recommend_answers,
        recommend_yes: s.recommend_yes,
        recommend_rate_bp: rate(s.recommend_yes, s.recommend_answers),
        invitations: inv.invited,
        responses: inv.responded,
        response_rate_bp: rate(inv.responded, inv.invited),
      };
    },
  });

  route(app, {
    method: 'GET',
    url: '/reviews',
    permission: 'quality.read',
    query: zListQuery.extend({ status: z.enum(REVIEW_STATUSES).optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'b.branch_id', params)}`;
      if (query.status) {
        params.push(query.status);
        where += ` AND pr.status = $${params.length}`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(pr.display_name) LIKE $${params.length} OR lower(pr.body) LIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int ${REVIEW_SCOPE_FROM} ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${REVIEW_SELECT} ${where} ORDER BY pr.created_at DESC, pr.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  // One review, for a screen opened from a link (a to-do line, the journal) rather than from the list.
  route(app, {
    method: 'GET',
    url: '/reviews/:id',
    permission: 'quality.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const scope: unknown[] = [params.id];
      const review = await ctx.db.maybeOne(`${REVIEW_SELECT} WHERE pr.id = $1${branchClause(ctx, 'b.branch_id', scope)}`, scope);
      if (!review) throw notFound('Review');
      return review;
    },
  });

  route(app, {
    method: 'POST',
    url: '/reviews/:id/publish',
    permission: 'quality.write',
    params: zIdParams,
    handler: async (ctx, { params }) => moderate(ctx, params.id, 'published', ['pending', 'hidden']),
  });

  route(app, {
    method: 'POST',
    url: '/reviews/:id/hide',
    permission: 'quality.write',
    params: zIdParams,
    handler: async (ctx, { params }) => moderate(ctx, params.id, 'hidden', ['pending', 'published']),
  });

  route(app, {
    method: 'POST',
    url: '/reviews/:id/reply',
    permission: 'quality.write',
    params: zIdParams,
    body: z.strictObject({ agency_reply: zOptText }),
    handler: async (ctx, { params, body }) => {
      const reply = body.agency_reply ?? null;
      await lockReview(ctx, params.id);
      await ctx.db.update('public_review', params.id, { agency_reply: reply, moderated_by: ctx.userId }, 'Review');
      await ctx.audit(reply ? 'review.replied' : 'review.reply_removed', 'public_review', params.id, reply ? "Réponse de l'agence à un avis" : "Réponse de l'agence retirée");
      return ctx.db.one(`${REVIEW_SELECT} WHERE pr.id = $1`, [params.id], 'Review');
    },
  });
}
