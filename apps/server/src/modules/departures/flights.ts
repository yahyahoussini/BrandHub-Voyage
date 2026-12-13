// Group flights: the outbound, the return, and any internal leg (Jeddah–Madinah). Times are instants with their offset.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { route, zDateTime, zId, zIdParams, zOptText } from '../../core/http';
import { listFlights } from './read';
import { changedKeys, editableDeparture, FLIGHT_DIRECTIONS, loadChild, loadDeparture, pick, sent, usable, zPartParams } from './shared';

const DAY_MS = 86_400_000;

// An airport as agencies write it: the IATA code (stored in capitals), or a name when the code is not known.
const zAirport = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .transform((v) => (/^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : v));

/** Optional short reference typed in any case, stored in capitals ('' → null). */
const zOptRef = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v.toUpperCase() : v === '' ? null : v));

const flightFields = {
  direction: z.enum(FLIGHT_DIRECTIONS),
  seq: z.number().int().min(1).max(20).optional(),
  airline_supplier_id: zId.nullish(),
  airline_name: zOptText,
  flight_no: zOptRef(12),
  from_airport: zAirport,
  to_airport: zAirport,
  departs_at: zDateTime.nullish(),
  arrives_at: zDateTime.nullish(),
  baggage: zOptText,
  pnr: zOptRef(20),
  seats_blocked: z.number().int().min(0).max(10_000).nullish(),
  notes: zOptText,
};
const createBody = z.strictObject(flightFields);
const patchBody = z.strictObject(flightFields).partial();

function instant(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.getTime() : Date.parse(String(value));
}

/** The rules a flight must satisfy as a whole. */
function checkFlight(departure: Row, flight: Row): void {
  const departs = instant(flight.departs_at);
  const arrives = instant(flight.arrives_at);
  if (departs !== null && arrives !== null && arrives <= departs) throw ruleViolation('bad_times', 'The flight lands before it takes off.');
  // A day of margin on each side absorbs time zones and night flights; anything further is a typing mistake (wrong month, wrong year).
  const earliest = Date.parse(`${departure.departs_on}T00:00:00Z`) - DAY_MS;
  const latest = Date.parse(`${departure.returns_on}T00:00:00Z`) + 2 * DAY_MS;
  for (const at of [departs, arrives]) {
    if (at !== null && (at < earliest || at > latest)) {
      throw ruleViolation('flight_outside_trip', `A flight of this departure is between ${departure.departs_on} and ${departure.returns_on}.`, {
        departs_on: departure.departs_on,
        returns_on: departure.returns_on,
      });
    }
  }
}

const DIRECTION_FR: Record<string, string> = { outbound: 'aller', return: 'retour', internal: 'intérieur' };

/** "aller AT1250 CMN–JED", for the journal. */
function flightLabel(flight: Row): string {
  return [DIRECTION_FR[flight.direction], flight.flight_no, `${flight.from_airport}–${flight.to_airport}`].filter(Boolean).join(' ');
}

async function oneFlight(db: Db, departureId: string, flightId: string): Promise<Row> {
  const flight = (await listFlights(db, departureId)).find((f) => f.id === flightId);
  if (!flight) throw new Error('The flight just written cannot be read back');
  return flight;
}

export function registerFlightRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/flights', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return { items: await listFlights(ctx.db, departure.id) };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/flights', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const airline = body.airline_supplier_id ? await usable(ctx.db, 'supplier', body.airline_supplier_id, 'Supplier', 'supplier_archived') : null;
      checkFlight(departure, body);
      const seq = body.seq ?? (await ctx.db.scalar<number>('SELECT coalesce(max(seq), 0) + 1 FROM departure_flight WHERE departure_id = $1 AND direction = $2', [departure.id, body.direction]));
      const row = await ctx.db.insert('departure_flight', { ...body, seq, airline_name: body.airline_name ?? airline?.name ?? null, departure_id: departure.id });
      await ctx.audit('departure.flight_added', 'departure', departure.id, `${departure.code} : vol ${flightLabel(row)} ajouté`, {
        flight_id: row.id,
      });
      return oneFlight(ctx.db, departure.id, row.id);
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/flights/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_flight', departure.id, params.partId, 'Flight');
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return oneFlight(ctx.db, departure.id, before.id);
      if (changed.includes('airline_supplier_id') && patch.airline_supplier_id) await usable(ctx.db, 'supplier', patch.airline_supplier_id, 'Supplier', 'supplier_archived');
      checkFlight(departure, { ...before, ...patch });
      const row = await ctx.db.update('departure_flight', before.id, pick(patch, changed), 'Flight');
      await ctx.audit('departure.flight_updated', 'departure', departure.id, `${departure.code} : vol ${flightLabel(row)} modifié`, { flight_id: row.id, changed });
      return oneFlight(ctx.db, departure.id, row.id);
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/flights/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const flight = await loadChild(ctx.db, 'departure_flight', departure.id, params.partId, 'Flight');
      await ctx.db.remove('departure_flight', flight.id, 'Flight');
      await ctx.audit('departure.flight_deleted', 'departure', departure.id, `${departure.code} : vol ${flightLabel(flight)} supprimé`, {
        flight_id: flight.id,
        flight_no: flight.flight_no,
        pnr: flight.pnr,
      });
      return { ok: true };
    },
  });
}
