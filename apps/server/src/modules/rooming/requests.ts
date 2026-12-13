// Wishes of two travellers of a departure: to share a room (`together`) or not to (`apart`). They hold for every
// stay of the departure. `apart` is a rule of the board (blocking unless overridden); `together` is a reminder on
// the plan, and joins the two groups in the automatic proposal.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zId, zIdParams, zOptText } from '../../core/http';
import { assertDepartureOpen, loadDeparture } from './store';

const createBody = z.strictObject({ traveller_a: zId, traveller_b: zId, kind: z.enum(['together', 'apart']), note: zOptText });
const deleteParams = z.object({ id: zId, requestId: zId });

const REQUEST_SQL = `
  SELECT r.id, r.departure_id, r.traveller_id AS traveller_a, r.with_traveller_id AS traveller_b, r.kind, r.note, r.created_by, r.created_at,
         trim(pa.first_name || ' ' || pa.last_name) AS traveller_a_name, trim(pb.first_name || ' ' || pb.last_name) AS traveller_b_name,
         ba.ref AS booking_a_ref, bb.ref AS booking_b_ref, u.full_name AS created_by_name
  FROM room_share_request r
  JOIN booking_traveller ta ON ta.id = r.traveller_id
  JOIN booking ba ON ba.id = ta.booking_id
  JOIN person pa ON pa.id = ta.person_id
  JOIN booking_traveller tb ON tb.id = r.with_traveller_id
  JOIN booking bb ON bb.id = tb.booking_id
  JOIN person pb ON pb.id = tb.person_id
  LEFT JOIN app_user u ON u.id = r.created_by`;

/** A traveller of one of the departure's files who still travels. */
async function travellerOf(db: Db, departureId: string, travellerId: string): Promise<Row> {
  const t = await db.maybeOne(
    `SELECT bt.id, bt.status, b.status AS booking_status, trim(p.first_name || ' ' || p.last_name) AS name
     FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id JOIN person p ON p.id = bt.person_id
     WHERE bt.id = $1 AND b.departure_id = $2`,
    [travellerId, departureId],
  );
  if (!t) throw notFound('Traveller');
  if (t.status !== 'active' || t.booking_status === 'cancelled') {
    throw ruleViolation('traveller_not_eligible', `${t.name} no longer travels on this departure.`, { traveller_id: travellerId, booking_status: t.booking_status, traveller_status: t.status });
  }
  return t;
}

export function registerShareRequestRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/share-requests', permission: 'rooming.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const items = await ctx.db.query(`${REQUEST_SQL} WHERE r.departure_id = $1 ORDER BY r.created_at, r.id`, [departure.id]);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/share-requests', permission: 'rooming.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await loadDeparture(ctx, params.id);
      assertDepartureOpen(departure);
      if (body.traveller_a === body.traveller_b) throw ruleViolation('same_traveller', 'A wish needs two different travellers.');
      const a = await travellerOf(ctx.db, departure.id, body.traveller_a);
      const b = await travellerOf(ctx.db, departure.id, body.traveller_b);
      // One wish per pair, whichever of the two is named first.
      const existing = await ctx.db.maybeOne(
        `SELECT id, kind FROM room_share_request
         WHERE departure_id = $1 AND ((traveller_id = $2 AND with_traveller_id = $3) OR (traveller_id = $3 AND with_traveller_id = $2))`,
        [departure.id, body.traveller_a, body.traveller_b],
      );
      if (existing) {
        throw ruleViolation('duplicate_request', `${a.name} and ${b.name} already have a wish recorded (${existing.kind}): delete it first to change it.`, { request_id: existing.id, kind: existing.kind });
      }
      const created = await ctx.db.insert('room_share_request', {
        departure_id: departure.id,
        traveller_id: body.traveller_a,
        with_traveller_id: body.traveller_b,
        kind: body.kind,
        note: body.note ?? null,
        created_by: ctx.userId,
      });
      await ctx.audit('rooming.share_request_added', 'departure', departure.id, `${a.name} and ${b.name}: ${body.kind === 'together' ? 'wish to share a room' : 'not to share a room'}`, {
        request_id: created.id,
        traveller_a: body.traveller_a,
        traveller_b: body.traveller_b,
        kind: body.kind,
      });
      return ctx.db.one(`${REQUEST_SQL} WHERE r.id = $1`, [created.id]);
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/share-requests/:requestId', permission: 'rooming.write', params: deleteParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      assertDepartureOpen(departure);
      const request = await ctx.db.maybeOne('SELECT * FROM room_share_request WHERE id = $1 AND departure_id = $2', [params.requestId, departure.id]);
      if (!request) throw notFound('Share request');
      await ctx.db.remove('room_share_request', request.id, 'Share request');
      await ctx.audit('rooming.share_request_removed', 'departure', departure.id, `Wish removed (${request.kind})`, {
        request_id: request.id,
        traveller_a: request.traveller_id,
        traveller_b: request.with_traveller_id,
        kind: request.kind,
      });
      return { ok: true };
    },
  });
}
