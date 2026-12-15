// Stays: where the group sleeps, night by night. An Umrah is often Makkah, Madinah, Makkah: three stays.
// A stay without a tier is for every tier; a stay with a tier is that tier's hotel for those nights.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MEAL_PLANS } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { route, zId, zIdParams, zOptText } from '../../core/http';
import { listStays } from './read';
import { changedKeys, editableDeparture, loadChild, loadDeparture, pick, sent, usable, zDay, zPartParams } from './shared';

const stayFields = {
  tier_id: zId.nullish(),
  city: z.string().trim().min(1).max(100),
  hotel_id: zId.nullish(),
  check_in: zDay,
  check_out: zDay,
  meal_plan: z.enum(MEAL_PLANS).optional(),
  notes: zOptText,
};
// The city may be left out when a hotel is chosen: the stay takes the hotel's.
const createBody = z.strictObject({ ...stayFields, city: stayFields.city.optional() });
const patchBody = z.strictObject(stayFields).partial();
const reorderBody = z.strictObject({ ids: z.array(zId).min(1).max(200) });

async function oneStay(db: Db, departureId: string, stayId: string): Promise<Row> {
  const stay = (await listStays(db, departureId)).find((s) => s.id === stayId);
  if (!stay) throw new Error('The stay just written cannot be read back');
  return stay;
}

/** The rules a stay must satisfy as a whole: real nights, inside the trip, and no other stay of the same travellers on the same night. */
async function checkStay(db: Db, departure: Row, stay: Row, exceptId: string | null): Promise<void> {
  if (stay.check_out <= stay.check_in) throw ruleViolation('bad_dates', 'A stay ends at least one night after it starts.');
  if (stay.check_in < departure.departs_on || stay.check_out > departure.returns_on) {
    throw ruleViolation('stay_outside_trip', `A stay must be inside the trip (${departure.departs_on} to ${departure.returns_on}).`, {
      departs_on: departure.departs_on,
      returns_on: departure.returns_on,
    });
  }
  // A stay for every tier clashes with any stay on the same nights; a tier's stay with its own tier's and with those for every tier.
  const clash = await db.maybeOne(
    `SELECT s.id, s.city, s.check_in, s.check_out, s.tier_id FROM departure_stay s
     WHERE s.departure_id = $1 AND s.id IS DISTINCT FROM $2
       AND ($3::uuid IS NULL OR s.tier_id IS NULL OR s.tier_id = $3)
       AND s.check_in < $5::date AND s.check_out > $4::date
     ORDER BY s.check_in LIMIT 1`,
    [departure.id, exceptId, stay.tier_id ?? null, stay.check_in, stay.check_out],
  );
  if (clash) {
    throw ruleViolation('stay_overlap', `These nights overlap the stay in ${clash.city} (${clash.check_in} to ${clash.check_out}).`, { stay_id: clash.id, check_in: clash.check_in, check_out: clash.check_out });
  }
}

/** Keeps seq as 1, 2, 3… in the current order, so a deleted stay leaves no hole. */
async function renumber(db: Db, departureId: string): Promise<void> {
  await db.exec(
    `UPDATE departure_stay s SET seq = o.rn
     FROM (SELECT id, row_number() OVER (ORDER BY seq, check_in, created_at)::int AS rn FROM departure_stay WHERE departure_id = $1) o
     WHERE s.id = o.id AND s.seq <> o.rn`,
    [departureId],
  );
}

export function registerStayRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/stays', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return { items: await listStays(ctx.db, departure.id) };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/stays', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      if (body.tier_id) await loadChild(ctx.db, 'departure_tier', departure.id, body.tier_id, 'Tier');
      const hotel = body.hotel_id ? await usable(ctx.db, 'hotel', body.hotel_id, 'Hotel', 'hotel_archived') : null;
      const city = body.city ?? hotel?.city;
      if (!city) throw badRequest('Give the city, or choose a hotel', { issues: [{ path: 'city', message: 'Required when no hotel is chosen' }] });
      const values = { ...body, city, departure_id: departure.id };
      await checkStay(ctx.db, departure, values, null);
      const seq = await ctx.db.scalar<number>('SELECT coalesce(max(seq), 0) + 1 FROM departure_stay WHERE departure_id = $1', [departure.id]);
      const row = await ctx.db.insert('departure_stay', { ...values, seq });
      await ctx.audit('departure.stay_added', 'departure', departure.id, `${departure.code} : séjour à ${row.city} ajouté (${row.check_in} → ${row.check_out})`, { stay_id: row.id });
      return oneStay(ctx.db, departure.id, row.id);
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/stays/reorder', permission: 'departures.write', params: zIdParams, body: reorderBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const current = (await listStays(ctx.db, departure.id)).map((s) => s.id as string);
      const wanted = new Set(body.ids);
      if (wanted.size !== body.ids.length || wanted.size !== current.length || !current.every((id) => wanted.has(id))) {
        throw ruleViolation('bad_order', 'Send every stay of the departure exactly once, in the order wanted.', { expected: current });
      }
      await ctx.db.exec(
        `UPDATE departure_stay s SET seq = o.ord::int
         FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, ord)
         WHERE s.id = o.id AND s.departure_id = $1 AND s.seq <> o.ord::int`,
        [departure.id, body.ids],
      );
      await ctx.audit('departure.stays_reordered', 'departure', departure.id, `${departure.code} : ordre des séjours modifié`, { order: body.ids });
      return { items: await listStays(ctx.db, departure.id) };
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/stays/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_stay', departure.id, params.partId, 'Stay');
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return oneStay(ctx.db, departure.id, before.id);
      if (changed.includes('tier_id') && patch.tier_id) await loadChild(ctx.db, 'departure_tier', departure.id, patch.tier_id, 'Tier');
      if (changed.includes('hotel_id') && patch.hotel_id) await usable(ctx.db, 'hotel', patch.hotel_id, 'Hotel', 'hotel_archived');
      await checkStay(ctx.db, departure, { ...before, ...patch }, before.id);
      const row = await ctx.db.update('departure_stay', before.id, pick(patch, changed), 'Stay');
      await ctx.audit('departure.stay_updated', 'departure', departure.id, `${departure.code} : séjour à ${row.city} modifié`, { stay_id: row.id, changed });
      return oneStay(ctx.db, departure.id, row.id);
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/stays/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const stay = await loadChild(ctx.db, 'departure_stay', departure.id, params.partId, 'Stay');
      // The rooming list of the stay would be deleted with it, silently.
      const roomed = await ctx.db.maybeOne('SELECT 1 FROM rooming_plan WHERE stay_id = $1 LIMIT 1', [stay.id]);
      if (roomed) throw ruleViolation('stay_in_use', 'This stay has a rooming list: delete that list first, or change the stay instead of deleting it.');
      const bussed = await ctx.db.maybeOne('SELECT 1 FROM departure_bus WHERE stay_id = $1 LIMIT 1', [stay.id]);
      if (bussed) throw ruleViolation('stay_has_buses', 'This stay has buses: delete those buses first, or change the stay instead of deleting it.');
      await ctx.db.remove('departure_stay', stay.id, 'Stay');
      await renumber(ctx.db, departure.id);
      await ctx.audit('departure.stay_deleted', 'departure', departure.id, `${departure.code} : séjour à ${stay.city} supprimé (${stay.check_in} → ${stay.check_out})`, {
        stay_id: stay.id,
        hotel_id: stay.hotel_id,
        tier_id: stay.tier_id,
      });
      return { ok: true };
    },
  });
}
