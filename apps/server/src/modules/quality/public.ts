// The two pages anyone can open without signing in: the feedback form behind a one-time link, and an agency's
// published reviews. The token (or the slug) is looked up on the owner connection; everything after that runs
// inside the agency's own tenant transaction, so row-level security still applies.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withOwner, withTenant } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { publicRoute, systemCtx } from '../../core/http';
import { sha256 } from '../../core/security';
import { raiseWorkItem } from '../../domain/work-items';
import { TRIP_LABEL_SQL } from './shared';

// Any text is accepted here so that a mistyped link answers "not found" like an unknown one, not a validation error.
const tokenParams = z.object({ token: z.string().min(1).max(300) });

const zRating = z.number().int().min(1).max(5);
const zBlankToNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const feedbackBody = z.strictObject({
  rating_overall: zRating,
  rating_hotel: zRating.nullish(),
  rating_transport: zRating.nullish(),
  rating_guide: zRating.nullish(),
  rating_organisation: zRating.nullish(),
  comment: zBlankToNull(2000),
  would_recommend: z.boolean().nullish(),
  consent_publish: z.boolean().default(false),
  display_name: zBlankToNull(80),
});

/** Public pages exist only for agencies in service: a suspended or closed agency answers "not found". */
const LIVE_AGENCY = `a.status IN ('trial', 'active')`;

function findInvitation(token: string): Promise<{ id: string; agency_id: string } | null> {
  return withOwner((db) =>
    db.maybeOne<{ id: string; agency_id: string }>(
      `SELECT fi.id, fi.agency_id FROM feedback_invitation fi JOIN agency a ON a.id = fi.agency_id WHERE fi.token_hash = $1 AND ${LIVE_AGENCY}`,
      [sha256(token)],
    ),
  );
}

export function registerPublicRoutes(app: FastifyInstance): void {
  publicRoute(app, {
    method: 'GET',
    url: '/public/feedback/:token',
    params: tokenParams,
    handler: async ({ params }) => {
      const found = await findInvitation(params.token);
      if (!found) throw notFound('Invitation');
      return withTenant(found.agency_id, null, async (db) => {
        const row = await db.one(
          `SELECT CASE WHEN fi.used_at IS NOT NULL THEN 'used' WHEN fi.expires_at <= now() THEN 'expired' ELSE 'open' END AS state,
                  fi.expires_at, a.trade_name, a.default_locale, p.first_name, ${TRIP_LABEL_SQL} AS trip_label
           FROM feedback_invitation fi
           JOIN agency a ON a.id = fi.agency_id
           JOIN booking b ON b.id = fi.booking_id
           LEFT JOIN departure d ON d.id = b.departure_id
           LEFT JOIN person p ON p.id = fi.person_id
           WHERE fi.id = $1`,
          [found.id],
          'Invitation',
        );
        return {
          state: row.state,
          expires_at: row.expires_at,
          agency: { trade_name: row.trade_name, default_locale: row.default_locale },
          trip_label: row.trip_label,
          first_name: row.first_name,
        };
      });
    },
  });

  publicRoute(app, {
    method: 'POST',
    url: '/public/feedback/:token',
    params: tokenParams,
    body: feedbackBody,
    handler: async ({ params, body }) => {
      const found = await findInvitation(params.token);
      if (!found) throw notFound('Invitation');
      return withTenant(found.agency_id, null, async (db) => {
        // The row lock makes two submissions of the same link wait for each other: the second one finds it used.
        const invitation = await db.one(
          `SELECT fi.id, fi.booking_id, fi.person_id, fi.used_at, (fi.expires_at <= now()) AS is_expired,
                  b.ref, b.branch_id, b.departure_id, ${TRIP_LABEL_SQL} AS trip_label
           FROM feedback_invitation fi
           JOIN booking b ON b.id = fi.booking_id
           LEFT JOIN departure d ON d.id = b.departure_id
           WHERE fi.id = $1
           FOR UPDATE OF fi`,
          [found.id],
          'Invitation',
        );
        if (invitation.used_at) throw ruleViolation('already_used', 'This feedback link has already been used');
        if (invitation.is_expired) throw ruleViolation('invitation_expired', 'This feedback link has expired');
        if (body.consent_publish && !body.display_name) {
          throw ruleViolation('display_name_required', 'Choose the name to show next to your review');
        }

        const feedback = await db.insert('feedback', {
          booking_id: invitation.booking_id,
          departure_id: invitation.departure_id,
          person_id: invitation.person_id,
          invitation_id: invitation.id,
          rating_overall: body.rating_overall,
          rating_hotel: body.rating_hotel ?? null,
          rating_transport: body.rating_transport ?? null,
          rating_guide: body.rating_guide ?? null,
          rating_organisation: body.rating_organisation ?? null,
          comment: body.comment,
          would_recommend: body.would_recommend ?? null,
          consent_publish: body.consent_publish,
          display_name: body.display_name,
        });
        await db.exec('UPDATE feedback_invitation SET used_at = now() WHERE id = $1', [invitation.id]);

        // Consent only makes the review a candidate: the agency reads it before anything is shown.
        let reviewStatus: 'pending' | null = null;
        if (body.consent_publish && body.display_name) {
          await db.insert('public_review', {
            feedback_id: feedback.id,
            display_name: body.display_name,
            body: body.comment ?? '',
            rating: body.rating_overall,
            trip_label: invitation.trip_label,
            status: 'pending',
          });
          reviewStatus = 'pending';
        }

        if (body.rating_overall <= 2) {
          await raiseWorkItem(db, {
            kind: 'low_rating',
            title: `Avis négatif (${body.rating_overall}/5) — ${invitation.ref}`,
            detail: body.comment ? body.comment.slice(0, 300) : null,
            entity_type: 'booking',
            entity_id: invitation.booking_id,
            branch_id: invitation.branch_id,
            due_at: new Date(),
            priority: 'high',
          });
        }

        const work = await systemCtx(db, found.agency_id);
        await work.audit('feedback.submitted', 'feedback', feedback.id, `Avis reçu (${body.rating_overall}/5) — ${invitation.ref}`, {
          booking_id: invitation.booking_id,
          invitation_id: invitation.id,
          rating_overall: body.rating_overall,
          consent_publish: body.consent_publish,
        });
        return { ok: true, state: 'used', review_status: reviewStatus };
      });
    },
  });

  publicRoute(app, {
    method: 'GET',
    url: '/public/agencies/:slug/reviews',
    params: z.object({ slug: z.string().min(1).max(60) }),
    query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), offset: z.coerce.number().int().min(0).default(0) }),
    handler: async ({ params, query }) => {
      const agency = await withOwner((db) =>
        db.maybeOne<{ id: string; slug: string; trade_name: string }>(`SELECT a.id, a.slug, a.trade_name FROM agency a WHERE a.slug = $1 AND ${LIVE_AGENCY}`, [params.slug.toLowerCase()]),
      );
      if (!agency) throw notFound('Agency');
      return withTenant(agency.id, null, async (db) => {
        // Published by the agency AND agreed by the traveller: both, always.
        const published = `FROM public_review pr JOIN feedback f ON f.id = pr.feedback_id WHERE pr.status = 'published' AND f.consent_publish`;
        const stats = await db.one<{ count: number; average: number | null }>(`SELECT count(*)::int AS count, round(avg(pr.rating), 2) AS average ${published}`);
        // Only what the traveller chose to show: no name from the file, no booking, no exact date.
        const items = await db.query(
          `SELECT pr.id, pr.display_name, pr.rating, pr.body, pr.trip_label, pr.agency_reply,
                  to_char(f.submitted_at AT TIME ZONE (SELECT a.timezone FROM agency a WHERE a.id = pr.agency_id), 'YYYY-MM') AS month
           ${published}
           ORDER BY pr.published_at DESC NULLS LAST, pr.id LIMIT $1 OFFSET $2`,
          [query.limit, query.offset],
        );
        return { agency: { slug: agency.slug, trade_name: agency.trade_name }, average: stats.average, count: stats.count, items, total: stats.count };
      });
    },
  });
}
