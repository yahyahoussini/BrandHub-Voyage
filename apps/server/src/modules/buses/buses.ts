// The coaches of a departure and who rides them. A bus serves the whole trip, or one stay (the Makkah transfers, the
// Madinah visits…). A traveller rides one bus per leg: a whole-trip bus counts for every leg. Families (one booking
// file) are kept together when the buses are filled automatically. Seat numbers are optional: a bus list may print
// "seat 12" or simply the passengers in order.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zId, zIdParams } from '../../core/http';
import {
  changedKeys,
  editableDeparture,
  legsOverlap,
  LIVE_TRAVELLER_SQL,
  listBuses,
  listSeats,
  listStaff,
  listStays,
  listTravellers,
  loadDeparture,
  pick,
  ridesOn,
  sent,
  travellerName,
  zPartParams,
} from './shared';

export const MAX_BUSES = 30;

/** Optional short text: blank means none. */
function optText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === '' ? null : v));
}

const busFields = {
  label: z.string().trim().min(1).max(40),
  label_ar: optText(40),
  stay_id: zId.nullish(),
  company: optText(120),
  plate: optText(20),
  capacity: z.number().int().min(1).max(90),
  driver_name: optText(120),
  driver_phone: z
    .string()
    .trim()
    .max(30)
    .nullish()
    .transform((v) => (v === '' ? null : v))
    .refine((v) => v == null || /^[+0-9 ().-]{3,30}$/.test(v), 'Expected a phone number'),
  guide_staff_id: zId.nullish(),
  notes: optText(1000),
  sort_order: z.number().int().min(0).max(10_000).optional(),
};
const createBody = z.strictObject(busFields);
const patchBody = z.strictObject(busFields).partial();
const travellersBody = z.strictObject({
  traveller_ids: z.array(zId).min(1).max(1000),
  /** Take the travellers off the bus they ride on the same leg, instead of refusing. */
  move: z.boolean().optional(),
});
const removeBody = z.strictObject({ traveller_ids: z.array(zId).min(1).max(1000) });
const seatsBody = z.strictObject({
  seats: z
    .array(z.strictObject({ traveller_id: zId, seat_no: z.number().int().min(1).max(90).nullable() }))
    .min(1)
    .max(90),
});
const fillBody = z.strictObject({ stay_id: zId.nullable() });

/**
 * Seats of travellers who no longer travel (cancelled seat, cancelled booking) are freed before any change, so their
 * seat number and their place count for nobody. Cancelling the traveller was the change that the journal records.
 */
async function freeCancelledSeats(db: Db, departureId: string): Promise<void> {
  await db.exec(
    `DELETE FROM bus_seat bs USING departure_bus bu
     WHERE bu.id = bs.bus_id AND bu.departure_id = $1
       AND NOT EXISTS (SELECT 1 FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
                       WHERE bt.id = bs.booking_traveller_id AND b.departure_id = $1 AND ${LIVE_TRAVELLER_SQL})`,
    [departureId],
  );
}

async function checkGuide(db: Db, departureId: string, staffId: string | null | undefined): Promise<void> {
  if (!staffId) return;
  const staff = await db.maybeOne('SELECT id FROM departure_staff WHERE id = $1 AND departure_id = $2', [staffId, departureId]);
  if (!staff) throw ruleViolation('guide_not_on_departure', 'The guide on a bus must be one of the people assigned to this departure.', { guide_staff_id: staffId });
}

async function checkStay(db: Db, departureId: string, stayId: string | null | undefined): Promise<Row | null> {
  if (!stayId) return null;
  const stay = await db.maybeOne('SELECT id, tier_id, city FROM departure_stay WHERE id = $1 AND departure_id = $2', [stayId, departureId]);
  if (!stay) throw ruleViolation('stay_not_on_departure', 'This stay is not one of this departure’s stays.', { stay_id: stayId });
  return stay;
}

async function checkLabel(db: Db, departureId: string, label: string, exceptId: string | null): Promise<void> {
  const twice = await db.maybeOne('SELECT 1 FROM departure_bus WHERE departure_id = $1 AND lower(label) = lower($2) AND id IS DISTINCT FROM $3', [departureId, label, exceptId]);
  if (twice) throw ruleViolation('bus_label_taken', `This departure already has a bus called "${label}".`, { label });
}

async function oneBus(db: Db, departureId: string, busId: string): Promise<Row> {
  const bus = (await listBuses(db, departureId)).find((b) => b.id === busId);
  if (!bus) throw notFound('Bus');
  return bus;
}

/** The bus with its passengers, as the screen shows it after a change. */
async function busWithPassengers(db: Db, departureId: string, busId: string): Promise<Row> {
  const bus = await oneBus(db, departureId, busId);
  const seats = (await listSeats(db, departureId)).filter((s) => s.bus_id === busId);
  return { ...bus, passengers: seats.map((s) => ({ traveller_id: s.traveller_id, seat_no: s.seat_no })) };
}

function legLabel(bus: Row): string {
  return bus.stay_id ? `${bus.stay_city}` : 'tout le voyage';
}

/** The travellers asked for, who must all really travel on this departure. */
async function liveTravellers(db: Db, departureId: string, ids: string[]): Promise<Row[]> {
  const all = await listTravellers(db, departureId);
  const byId = new Map(all.map((t) => [t.id, t]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) throw ruleViolation('traveller_not_on_departure', 'Some of these travellers do not travel on this departure.', { traveller_ids: missing });
  return ids.map((id) => byId.get(id) as Row);
}

/** The lowest seat numbers still free on a bus, as many as asked (fewer when the numbered seats run out). */
function freeSeatNumbers(capacity: number, taken: Set<number>, howMany: number): number[] {
  const free: number[] = [];
  for (let n = 1; n <= capacity && free.length < howMany; n += 1) if (!taken.has(n)) free.push(n);
  return free;
}

/**
 * Puts travellers on a bus, lowest free seats first, in the order given. The caller has checked the leg, the room and
 * that none of them already rides another bus on that leg.
 */
async function board(db: Db, bus: Row, travellerIds: string[], seats: Row[]): Promise<void> {
  const taken = new Set<number>(seats.filter((s) => s.bus_id === bus.id && s.seat_no !== null).map((s) => Number(s.seat_no)));
  const numbers = freeSeatNumbers(Number(bus.capacity), taken, travellerIds.length);
  for (const [i, travellerId] of travellerIds.entries()) {
    await db.insert('bus_seat', { bus_id: bus.id, booking_traveller_id: travellerId, seat_no: numbers[i] ?? null });
  }
}

export function registerBusRoutes(app: FastifyInstance): void {
  // Everything the buses page needs: the legs, the buses with their passengers, every traveller with the legs they
  // ride and the bus they are on, the team (for the guide on board) and the lists already printed.
  route(app, {
    method: 'GET', url: '/departures/:id/buses', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      // One after the other: they share the transaction's one connection, which answers one query at a time.
      const stays = await listStays(ctx.db, departure.id);
      const buses = await listBuses(ctx.db, departure.id);
      const seats = await listSeats(ctx.db, departure.id);
      const travellers = await listTravellers(ctx.db, departure.id);
      const staff = await listStaff(ctx.db, departure.id);
      const lists = await ctx.db.query(
        `SELECT bl.id, bl.number, bl.issued_at, bl.bus_count, bl.traveller_count, u.full_name AS issued_by_name
         FROM bus_list_document bl LEFT JOIN app_user u ON u.id = bl.issued_by
         WHERE bl.departure_id = $1 ORDER BY bl.issued_at DESC, bl.number DESC`,
        [departure.id],
      );
      const tiers = await ctx.db.query('SELECT id, name FROM departure_tier WHERE departure_id = $1', [departure.id]);
      const tierName = new Map(tiers.map((t) => [t.id, t.name]));
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, kind: departure.kind, status: departure.status, departs_on: departure.departs_on, returns_on: departure.returns_on },
        stays,
        buses: buses.map((b) => ({ ...b, passengers: seats.filter((s) => s.bus_id === b.id).map((s) => ({ traveller_id: s.traveller_id, seat_no: s.seat_no })) })),
        travellers: travellers.map((t) => ({
          id: t.id,
          booking_id: t.booking_id,
          booking_ref: t.booking_ref,
          pax_type: t.pax_type,
          first_name: t.first_name,
          last_name: t.last_name,
          first_name_ar: t.first_name_ar,
          last_name_ar: t.last_name_ar,
          tier_id: t.tier_id,
          tier_name: t.tier_id ? (tierName.get(t.tier_id) ?? null) : null,
          group_id: t.group_id,
          group_name: t.group_name,
          stay_ids: stays.filter((s) => ridesOn(s, t)).map((s) => s.id),
          rides: seats.filter((s) => s.traveller_id === t.id).map((s) => ({ bus_id: s.bus_id, stay_id: s.stay_id, seat_no: s.seat_no })),
        })),
        staff,
        lists,
      };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/buses', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await checkLabel(ctx.db, departure.id, body.label, null);
      await checkStay(ctx.db, departure.id, body.stay_id);
      await checkGuide(ctx.db, departure.id, body.guide_staff_id);
      const count = (await ctx.db.scalar<number>('SELECT count(*)::int FROM departure_bus WHERE departure_id = $1', [departure.id])) ?? 0;
      if (count >= MAX_BUSES) throw ruleViolation('too_many_buses', `A departure has ${MAX_BUSES} buses at most.`, { max: MAX_BUSES });
      const row = await ctx.db.insert('departure_bus', {
        departure_id: departure.id,
        stay_id: body.stay_id ?? null,
        label: body.label,
        label_ar: body.label_ar ?? null,
        company: body.company ?? null,
        plate: body.plate ?? null,
        capacity: body.capacity,
        driver_name: body.driver_name ?? null,
        driver_phone: body.driver_phone ?? null,
        guide_staff_id: body.guide_staff_id ?? null,
        notes: body.notes ?? null,
        sort_order: body.sort_order ?? count,
      });
      const bus = await busWithPassengers(ctx.db, departure.id, row.id);
      await ctx.audit('departure.bus_created', 'departure', departure.id, `${departure.code} : bus « ${bus.label} » ajouté (${bus.capacity} places, ${legLabel(bus)})`, {
        bus_id: bus.id,
        stay_id: bus.stay_id,
        capacity: bus.capacity,
      });
      return bus;
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/buses/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await freeCancelledSeats(ctx.db, departure.id);
      const before = await oneBus(ctx.db, departure.id, params.partId);
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return busWithPassengers(ctx.db, departure.id, before.id);
      if (changed.includes('label')) await checkLabel(ctx.db, departure.id, patch.label, before.id);
      if (changed.includes('guide_staff_id')) await checkGuide(ctx.db, departure.id, patch.guide_staff_id);
      if (changed.includes('stay_id')) {
        await checkStay(ctx.db, departure.id, patch.stay_id);
        if (before.passenger_count > 0) {
          throw ruleViolation('bus_not_empty', 'Take the passengers off this bus before moving it to another leg of the trip.', { passenger_count: before.passenger_count });
        }
      }
      if (changed.includes('capacity')) {
        if (patch.capacity < before.passenger_count) {
          throw ruleViolation('capacity_below_passengers', `${before.passenger_count} travellers already ride this bus: it cannot have fewer seats.`, { passenger_count: before.passenger_count, capacity: patch.capacity });
        }
        const highest = (await ctx.db.scalar<number | null>('SELECT max(seat_no)::int FROM bus_seat WHERE bus_id = $1', [before.id])) ?? 0;
        if (highest > patch.capacity) {
          throw ruleViolation('capacity_below_seats', `Seat ${highest} is taken: move that traveller to a lower seat first.`, { highest_seat: highest, capacity: patch.capacity });
        }
      }
      await ctx.db.update('departure_bus', before.id, pick(patch, changed), 'Bus');
      const bus = await busWithPassengers(ctx.db, departure.id, before.id);
      await ctx.audit('departure.bus_updated', 'departure', departure.id, `${departure.code} : bus « ${bus.label} » modifié`, { bus_id: bus.id, changed });
      return bus;
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/buses/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      await freeCancelledSeats(ctx.db, departure.id);
      const bus = await oneBus(ctx.db, departure.id, params.partId);
      if (bus.passenger_count > 0) {
        throw ruleViolation('bus_not_empty', `${bus.passenger_count} travellers ride this bus: take them off it first.`, { passenger_count: bus.passenger_count });
      }
      await ctx.db.remove('departure_bus', bus.id, 'Bus');
      await ctx.audit('departure.bus_deleted', 'departure', departure.id, `${departure.code} : bus « ${bus.label} » supprimé`, { bus_id: bus.id });
      return { ok: true };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/buses/:partId/passengers', permission: 'departures.write', params: zPartParams, body: travellersBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await freeCancelledSeats(ctx.db, departure.id);
      const bus = await oneBus(ctx.db, departure.id, params.partId);
      const stay = bus.stay_id ? await checkStay(ctx.db, departure.id, bus.stay_id) : null;
      const travellers = await liveTravellers(ctx.db, departure.id, [...new Set(body.traveller_ids)]);

      const offLeg = travellers.filter((t) => !ridesOn(stay, t));
      if (offLeg.length > 0) {
        throw ruleViolation('not_on_this_leg', 'Some of these travellers do not stay in this part of the trip (another package tier).', { traveller_ids: offLeg.map((t) => t.id) });
      }

      const seats = await listSeats(ctx.db, departure.id);
      const already = new Set(seats.filter((s) => s.bus_id === bus.id).map((s) => s.traveller_id));
      const boarding = travellers.filter((t) => !already.has(t.id));
      const elsewhere = seats.filter((s) => s.bus_id !== bus.id && boarding.some((t) => t.id === s.traveller_id) && legsOverlap(s.stay_id, bus.stay_id));
      if (elsewhere.length > 0 && !body.move) {
        throw ruleViolation('already_on_a_bus', 'Some of these travellers already ride another bus on this part of the trip.', {
          traveller_ids: [...new Set(elsewhere.map((s) => s.traveller_id))],
        });
      }
      const free = Number(bus.capacity) - Number(bus.passenger_count);
      if (boarding.length > free) {
        throw ruleViolation('bus_full', `This bus has ${free} free seat(s) for ${boarding.length} traveller(s).`, { capacity: bus.capacity, free, asked: boarding.length });
      }
      if (boarding.length === 0) return busWithPassengers(ctx.db, departure.id, bus.id);

      if (elsewhere.length > 0) await ctx.db.exec('DELETE FROM bus_seat WHERE id = ANY($1::uuid[])', [elsewhere.map((s) => s.id)]);
      await board(ctx.db, bus, boarding.map((t) => t.id), seats);
      const result = await busWithPassengers(ctx.db, departure.id, bus.id);
      await ctx.audit('departure.bus_boarded', 'departure', departure.id, `${departure.code} : ${boarding.length} voyageur(s) placé(s) dans le bus « ${bus.label} »`, {
        bus_id: bus.id,
        traveller_ids: boarding.map((t) => t.id),
        moved_from: [...new Set(elsewhere.map((s) => s.bus_id))],
      });
      return result;
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/buses/:partId/remove', permission: 'departures.write', params: zPartParams, body: removeBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await freeCancelledSeats(ctx.db, departure.id);
      const bus = await oneBus(ctx.db, departure.id, params.partId);
      const ids = [...new Set(body.traveller_ids)];
      const removed = await ctx.db.query<{ booking_traveller_id: string }>(
        'DELETE FROM bus_seat WHERE bus_id = $1 AND booking_traveller_id = ANY($2::uuid[]) RETURNING booking_traveller_id',
        [bus.id, ids],
      );
      if (removed.length > 0) {
        await ctx.audit('departure.bus_unboarded', 'departure', departure.id, `${departure.code} : ${removed.length} voyageur(s) retiré(s) du bus « ${bus.label} »`, {
          bus_id: bus.id,
          traveller_ids: removed.map((r) => r.booking_traveller_id),
        });
      }
      return { ...(await busWithPassengers(ctx.db, departure.id, bus.id)), removed: removed.length };
    },
  });

  // Seat numbers, for some or all passengers of one bus. Two travellers may swap seats in one request.
  route(app, {
    method: 'PUT', url: '/departures/:id/buses/:partId/seats', permission: 'departures.write', params: zPartParams, body: seatsBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await freeCancelledSeats(ctx.db, departure.id);
      const bus = await oneBus(ctx.db, departure.id, params.partId);
      const onBus = (await ctx.db.query('SELECT id, booking_traveller_id, seat_no FROM bus_seat WHERE bus_id = $1', [bus.id])) as Row[];
      const byTraveller = new Map(onBus.map((s) => [s.booking_traveller_id, s]));

      const ids = body.seats.map((s) => s.traveller_id);
      const notOnBus = ids.filter((id) => !byTraveller.has(id));
      if (notOnBus.length > 0) throw ruleViolation('traveller_not_on_bus', 'Some of these travellers do not ride this bus.', { traveller_ids: notOnBus });
      if (new Set(ids).size !== ids.length) throw ruleViolation('traveller_not_on_bus', 'A traveller is named twice.', { traveller_ids: ids });
      const outOfRange = body.seats.filter((s) => s.seat_no !== null && s.seat_no > Number(bus.capacity));
      if (outOfRange.length > 0) {
        throw ruleViolation('seat_out_of_range', `This bus has ${bus.capacity} seats.`, { capacity: bus.capacity, seat_nos: outOfRange.map((s) => s.seat_no) });
      }
      const numbers = body.seats.map((s) => s.seat_no).filter((n): n is number => n !== null);
      const twice = numbers.filter((n, i) => numbers.indexOf(n) !== i);
      if (twice.length > 0) throw ruleViolation('seat_twice', `Seat ${twice[0]} is given to two travellers.`, { seat_nos: [...new Set(twice)] });
      const keptByOthers = new Map(onBus.filter((s) => !ids.includes(s.booking_traveller_id) && s.seat_no !== null).map((s) => [Number(s.seat_no), s.booking_traveller_id]));
      const clash = numbers.filter((n) => keptByOthers.has(n));
      if (clash.length > 0) {
        throw ruleViolation('seat_taken', `Seat ${clash[0]} is already taken on this bus.`, { seat_nos: clash, traveller_ids: clash.map((n) => keptByOthers.get(n)) });
      }

      const changes = body.seats.filter((s) => (byTraveller.get(s.traveller_id)?.seat_no ?? null) !== s.seat_no);
      if (changes.length > 0) {
        // Free the old numbers first, so two travellers can swap.
        await ctx.db.exec('UPDATE bus_seat SET seat_no = NULL, updated_at = now() WHERE bus_id = $1 AND booking_traveller_id = ANY($2::uuid[])', [bus.id, changes.map((c) => c.traveller_id)]);
        for (const c of changes) {
          if (c.seat_no !== null) await ctx.db.exec('UPDATE bus_seat SET seat_no = $3, updated_at = now() WHERE bus_id = $1 AND booking_traveller_id = $2', [bus.id, c.traveller_id, c.seat_no]);
        }
        await ctx.audit('departure.bus_seats_changed', 'departure', departure.id, `${departure.code} : places changées dans le bus « ${bus.label} » (${changes.length})`, {
          bus_id: bus.id,
          seats: changes.map((c) => ({ traveller_id: c.traveller_id, from: byTraveller.get(c.traveller_id)?.seat_no ?? null, to: c.seat_no })),
        });
      }
      return busWithPassengers(ctx.db, departure.id, bus.id);
    },
  });

  // Fills the buses of one leg with the travellers not yet placed on it: one booking file (a family) at a time, never
  // split, in the order of the lists (group, then booking file), each family in the first bus with room for all of it.
  route(app, {
    method: 'POST', url: '/departures/:id/buses/fill', permission: 'departures.write', params: zIdParams, body: fillBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await freeCancelledSeats(ctx.db, departure.id);
      const stay = await checkStay(ctx.db, departure.id, body.stay_id);
      const legBuses = (await listBuses(ctx.db, departure.id)).filter((b) => b.stay_id === (body.stay_id ?? null));
      if (legBuses.length === 0) throw ruleViolation('no_buses_on_leg', 'Add a bus for this part of the trip first.', { stay_id: body.stay_id });

      const seats = await listSeats(ctx.db, departure.id);
      const travellers = await listTravellers(ctx.db, departure.id);
      const placed = new Set(seats.filter((s) => legsOverlap(s.stay_id, body.stay_id ?? null)).map((s) => s.traveller_id));
      const waiting = travellers.filter((t) => ridesOn(stay, t) && !placed.has(t.id));

      const families: Row[][] = [];
      const familyOf = new Map<string, Row[]>();
      for (const t of waiting) {
        let family = familyOf.get(t.booking_id);
        if (!family) {
          family = [];
          familyOf.set(t.booking_id, family);
          families.push(family);
        }
        family.push(t);
      }

      const room = new Map(legBuses.map((b) => [b.id, Number(b.capacity) - Number(b.passenger_count)]));
      const plan = new Map<string, string[]>();
      const leftOut: Row[] = [];
      for (const family of families) {
        const bus = legBuses.find((b) => (room.get(b.id) ?? 0) >= family.length);
        if (!bus) {
          leftOut.push({ booking_id: family[0]?.booking_id, booking_ref: family[0]?.booking_ref, travellers: family.length, names: family.map(travellerName) });
          continue;
        }
        room.set(bus.id, (room.get(bus.id) ?? 0) - family.length);
        plan.set(bus.id, [...(plan.get(bus.id) ?? []), ...family.map((t) => t.id)]);
      }

      let boarded = 0;
      for (const bus of legBuses) {
        const ids = plan.get(bus.id);
        if (!ids || ids.length === 0) continue;
        await board(ctx.db, bus, ids, seats);
        boarded += ids.length;
      }
      if (boarded > 0) {
        await ctx.audit('departure.buses_filled', 'departure', departure.id, `${departure.code} : ${boarded} voyageur(s) placé(s) automatiquement (${stay ? stay.city : 'tout le voyage'})`, {
          stay_id: body.stay_id,
          boarded,
          per_bus: Object.fromEntries([...plan.entries()].map(([id, list]) => [id, list.length])),
          left_out: leftOut.map((f) => ({ booking_id: f.booking_id, travellers: f.travellers })),
        });
      }
      return { ok: true, boarded, left_out: leftOut, already_placed: placed.size };
    },
  });
}

