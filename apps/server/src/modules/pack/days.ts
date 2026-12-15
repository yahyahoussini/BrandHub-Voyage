// The programme of a departure, day by day: what the booklet prints for each day (city, title, visits), in French and
// in Arabic. Day 1 is the departure day; the last day is the return day.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zIdParams } from '../../core/http';
import { changedKeys, editableDeparture, listDays, loadChild, loadDeparture, pick, sent, zPartParams } from './shared';

const blankToNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : v === '' ? null : v));

const dayFields = {
  day_no: z.number().int().min(1).max(120),
  city: blankToNull(100),
  title: z.string().trim().min(1).max(200),
  title_ar: blankToNull(200),
  body: blankToNull(4000),
  body_ar: blankToNull(4000),
};
const createBody = z.strictObject(dayFields);
const patchBody = z.strictObject(dayFields).partial();

/** A day of the programme falls between the departure day and the return day. */
function checkDayNo(departure: Row, dayNo: number): void {
  const last = Number(departure.nights) + 1;
  if (dayNo > last) throw ruleViolation('day_outside_trip', `This departure lasts ${last} day(s): day ${dayNo} is after the return.`, { day_no: dayNo, last_day: last });
}

async function checkFree(db: Db, departureId: string, dayNo: number, exceptId: string | null): Promise<void> {
  const taken = await db.maybeOne('SELECT 1 FROM departure_day WHERE departure_id = $1 AND day_no = $2 AND id IS DISTINCT FROM $3', [departureId, dayNo, exceptId]);
  if (taken) throw ruleViolation('day_taken', `Day ${dayNo} is already in the programme.`, { day_no: dayNo });
}

async function oneDay(db: Db, departureId: string, dayId: string): Promise<Row> {
  const day = (await listDays(db, departureId)).find((d) => d.id === dayId);
  if (!day) throw notFound('Programme day');
  return day;
}

export function registerDayRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/days', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const items = await listDays(ctx.db, departure.id);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/days', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      checkDayNo(departure, body.day_no);
      await checkFree(ctx.db, departure.id, body.day_no, null);
      const row = await ctx.db.insert('departure_day', {
        departure_id: departure.id,
        day_no: body.day_no,
        city: body.city ?? null,
        title: body.title,
        title_ar: body.title_ar ?? null,
        body: body.body ?? null,
        body_ar: body.body_ar ?? null,
      });
      const day = await oneDay(ctx.db, departure.id, row.id);
      await ctx.audit('departure.day_created', 'departure', departure.id, `${departure.code} : jour ${day.day_no} ajouté au programme`, { day_id: day.id, day_no: day.day_no });
      return day;
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/days/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_day', departure.id, params.partId, 'Programme day');
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return oneDay(ctx.db, departure.id, before.id);
      if (changed.includes('day_no')) {
        checkDayNo(departure, patch.day_no);
        await checkFree(ctx.db, departure.id, patch.day_no, before.id);
      }
      await ctx.db.update('departure_day', before.id, pick(patch, changed), 'Programme day');
      const day = await oneDay(ctx.db, departure.id, before.id);
      await ctx.audit('departure.day_updated', 'departure', departure.id, `${departure.code} : jour ${day.day_no} du programme modifié`, { day_id: day.id, changed });
      return day;
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/days/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const day = await oneDay(ctx.db, departure.id, (await loadChild(ctx.db, 'departure_day', departure.id, params.partId, 'Programme day')).id);
      await ctx.db.remove('departure_day', day.id, 'Programme day');
      await ctx.audit('departure.day_deleted', 'departure', departure.id, `${departure.code} : jour ${day.day_no} retiré du programme`, { day_id: day.id, day_no: day.day_no });
      return { ok: true };
    },
  });
}
