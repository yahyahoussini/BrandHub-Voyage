// Feedback invitations: one-time links the agency hands to travellers after a trip.
// The raw token is answered once, at creation; the database keeps only its SHA-256.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, RawResponse, branchClause, route, zId, zIdParams, zListQuery } from '../../core/http';
import { newToken, sha256 } from '../../core/security';
import { agencyToday } from '../../domain/clock';
import { INVITATION_STATES, INVITATION_STATE_SQL, INVITATION_TTL_DAYS, SENT_VIA, type SentVia, TRIP_LABEL_SQL, invitationMessage, likePattern } from './shared';

const PERSON_COLUMNS = 'p.id AS person_id, p.first_name, p.last_name, p.phone, p.phone2, p.whatsapp, p.email';

interface Recipient {
  booking: { id: string; ref: string; trip_label: string | null };
  travellerId: string | null;
  person: Row;
}

/**
 * An answer that carries raw tokens. route() keeps the JSON answer of a POST sent with an Idempotency-Key in the
 * database, which would store the tokens in clear; a RawResponse is not kept. Repeating the same key then answers
 * { ok: true } without issuing a second link: the token was given once, and a lost one is replaced by inviting again.
 */
function answeredOnce(result: unknown): RawResponse {
  return new RawResponse('application/json; charset=utf-8', JSON.stringify(result));
}

async function alreadyAnswered(ctx: Ctx, bookingId: string, personId: string): Promise<boolean> {
  return (await ctx.db.maybeOne('SELECT 1 FROM feedback_invitation WHERE booking_id = $1 AND person_id = $2 AND used_at IS NOT NULL LIMIT 1', [bookingId, personId])) !== null;
}

/** Creates the invitation, logs the message the agent will send by hand, and answers the raw token: the only time it exists in clear. */
async function issueInvitation(ctx: Ctx, recipient: Recipient, sentVia: SentVia | null): Promise<Row> {
  const { booking, person } = recipient;
  // Only the newest link of a person on a file works: a link sent again replaces the one that was lost.
  const replaced = await ctx.db.exec('UPDATE feedback_invitation SET expires_at = now() WHERE booking_id = $1 AND person_id = $2 AND used_at IS NULL AND expires_at > now()', [
    booking.id,
    person.person_id,
  ]);
  const token = newToken();
  const { token_hash: _hash, ...invitation } = await ctx.db.insert('feedback_invitation', {
    booking_id: booking.id,
    booking_traveller_id: recipient.travellerId,
    person_id: person.person_id,
    token_hash: sha256(token),
    sent_via: sentVia,
    sent_at: ctx.now,
    expires_at: new Date(ctx.now.getTime() + INVITATION_TTL_DAYS * 86_400_000),
    created_by: ctx.userId,
  });
  const message = invitationMessage({
    locale: ctx.agency.default_locale,
    tradeName: ctx.agency.trade_name,
    tripLabel: booking.trip_label,
    sentVia,
    person: { first_name: person.first_name, phone: person.phone, phone2: person.phone2, whatsapp: person.whatsapp, email: person.email },
  });
  // Nothing leaves the system by itself: the line records what was prepared for the agent to send by hand.
  await ctx.db.insert('message_log', {
    channel: message.channel,
    to_address: message.to_address,
    template: 'feedback_invitation',
    body: message.body,
    status: 'prepared',
    entity_type: 'feedback_invitation',
    entity_id: invitation.id,
    created_by: ctx.userId,
  });
  await ctx.audit('feedback_invitation.created', 'feedback_invitation', invitation.id, `Invitation à donner un avis — ${booking.ref}`, {
    booking_id: booking.id,
    person_id: person.person_id,
    sent_via: sentVia,
    replaced_links: replaced,
  });
  return {
    ...invitation,
    state: 'sent',
    booking_ref: booking.ref,
    trip_label: booking.trip_label,
    first_name: person.first_name,
    last_name: person.last_name,
    token,
    link_path: `/avis/${token}`,
    message,
  };
}

export function registerInvitationRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/feedback-invitations',
    permission: 'quality.read',
    query: zListQuery.extend({ booking_id: zId.optional(), departure_id: zId.optional(), state: z.enum(INVITATION_STATES).optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'b.branch_id', params)}`;
      if (query.booking_id) {
        params.push(query.booking_id);
        where += ` AND fi.booking_id = $${params.length}`;
      }
      if (query.departure_id) {
        params.push(query.departure_id);
        where += ` AND b.departure_id = $${params.length}`;
      }
      if (query.state) {
        params.push(query.state);
        where += ` AND ${INVITATION_STATE_SQL} = $${params.length}`;
      }
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(b.ref) LIKE $${params.length} OR lower(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')) LIKE $${params.length})`;
      }
      const from = `FROM feedback_invitation fi
        JOIN booking b ON b.id = fi.booking_id
        LEFT JOIN departure d ON d.id = b.departure_id
        LEFT JOIN person p ON p.id = fi.person_id`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int ${from} ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(
        `SELECT fi.id, fi.booking_id, fi.booking_traveller_id, fi.person_id, fi.sent_via, fi.sent_at, fi.expires_at, fi.used_at, fi.created_by, fi.created_at,
                ${INVITATION_STATE_SQL} AS state, b.ref AS booking_ref, b.departure_id, d.code AS departure_code, ${TRIP_LABEL_SQL} AS trip_label,
                p.first_name, p.last_name
         ${from} ${where}
         ORDER BY fi.created_at DESC, fi.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'POST',
    url: '/feedback-invitations',
    permission: 'quality.write',
    body: z.strictObject({ booking_id: zId, booking_traveller_id: zId.nullish(), sent_via: z.enum(SENT_VIA).nullish() }),
    handler: async (ctx, { body }) => {
      const params: unknown[] = [body.booking_id];
      const booking = await ctx.db.maybeOne(
        `SELECT b.id, b.ref, b.status, b.customer_person_id, ${TRIP_LABEL_SQL} AS trip_label
         FROM booking b LEFT JOIN departure d ON d.id = b.departure_id
         WHERE b.id = $1${branchClause(ctx, 'b.branch_id', params)}`,
        params,
      );
      if (!booking) throw notFound('Booking');
      if (booking.status !== 'confirmed' && booking.status !== 'completed') {
        throw ruleViolation('booking_not_confirmed', 'Only a confirmed or completed booking can be invited to give feedback', { status: booking.status });
      }

      let travellerId: string | null = null;
      let personId: string | null = null;
      if (body.booking_traveller_id) {
        const traveller = await ctx.db.maybeOne('SELECT id, booking_id, person_id, status FROM booking_traveller WHERE id = $1', [body.booking_traveller_id]);
        if (!traveller) throw notFound('Traveller');
        if (traveller.booking_id !== booking.id) throw ruleViolation('traveller_not_in_booking', 'This traveller is not on this booking');
        if (traveller.status !== 'active') throw ruleViolation('traveller_cancelled', 'This traveller was cancelled and did not travel');
        travellerId = traveller.id;
        personId = traveller.person_id;
      } else {
        const lead = await ctx.db.maybeOne(
          `SELECT id, person_id FROM booking_traveller WHERE booking_id = $1 AND status = 'active' ORDER BY is_lead DESC, created_at, id LIMIT 1`,
          [booking.id],
        );
        travellerId = lead?.id ?? null;
        // A file without travellers (a single service) is answered by the customer who bought it.
        personId = lead?.person_id ?? booking.customer_person_id ?? null;
      }
      if (!personId) throw ruleViolation('no_recipient', 'This booking has no traveller and no customer to invite');
      if (await alreadyAnswered(ctx, booking.id, personId)) throw ruleViolation('already_answered', 'This person already gave feedback on this booking');

      const person = await ctx.db.one(`SELECT ${PERSON_COLUMNS} FROM person p WHERE p.id = $1`, [personId], 'Person');
      return answeredOnce(await issueInvitation(ctx, { booking: { id: booking.id, ref: booking.ref, trip_label: booking.trip_label }, travellerId, person }, body.sent_via ?? null));
    },
  });

  route(app, {
    method: 'POST',
    url: '/departures/:id/feedback-invitations',
    permission: 'quality.write',
    params: zIdParams,
    body: z.strictObject({ sent_via: z.enum(SENT_VIA).nullish(), force: z.boolean().default(false) }),
    handler: async (ctx, { params, body }) => {
      const depParams: unknown[] = [params.id];
      const departure = await ctx.db.maybeOne(
        `SELECT d.id, d.code, d.title, d.status, d.returns_on FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', depParams)}`,
        depParams,
      );
      if (!departure) throw notFound('Departure');
      if (departure.status === 'cancelled') throw ruleViolation('departure_cancelled', 'This departure was cancelled: there is no trip to review');
      const today = await agencyToday(ctx.db, ctx.agencyId);
      if (!body.force && today <= departure.returns_on) {
        throw ruleViolation('trip_not_finished', 'Feedback is asked after the return date. Send force: true to invite before the group is back.', {
          returns_on: departure.returns_on,
          today,
        });
      }

      const bookingParams: unknown[] = [departure.id];
      const candidates = await ctx.db.query(
        `SELECT b.id, b.ref, lt.id AS traveller_id, ${PERSON_COLUMNS},
                EXISTS (SELECT 1 FROM feedback_invitation fi WHERE fi.booking_id = b.id AND fi.person_id = lt.person_id AND fi.used_at IS NOT NULL) AS answered,
                EXISTS (SELECT 1 FROM feedback_invitation fi WHERE fi.booking_id = b.id AND fi.person_id = lt.person_id AND fi.used_at IS NULL AND fi.expires_at > now()) AS invited
         FROM booking b
         LEFT JOIN LATERAL (
           SELECT bt.id, bt.person_id FROM booking_traveller bt
           WHERE bt.booking_id = b.id AND bt.status = 'active' ORDER BY bt.is_lead DESC, bt.created_at, bt.id LIMIT 1
         ) lt ON true
         LEFT JOIN person p ON p.id = lt.person_id
         WHERE b.departure_id = $1 AND b.status IN ('confirmed', 'completed')${branchClause(ctx, 'b.branch_id', bookingParams)}
         ORDER BY b.ref`,
        bookingParams,
      );

      const items: Row[] = [];
      const skipped: { booking_id: string; booking_ref: string; reason: 'no_traveller' | 'already_answered' | 'already_invited' }[] = [];
      for (const c of candidates) {
        // Calling this twice must not hand out a second link: a live link is replaced only one booking at a time, on purpose.
        const reason = !c.person_id ? 'no_traveller' : c.answered ? 'already_answered' : c.invited ? 'already_invited' : null;
        if (reason) {
          skipped.push({ booking_id: c.id, booking_ref: c.ref, reason });
          continue;
        }
        items.push(await issueInvitation(ctx, { booking: { id: c.id, ref: c.ref, trip_label: departure.title }, travellerId: c.traveller_id, person: c }, body.sent_via ?? null));
      }
      return answeredOnce({ departure_id: departure.id, items, total: items.length, skipped });
    },
  });
}
