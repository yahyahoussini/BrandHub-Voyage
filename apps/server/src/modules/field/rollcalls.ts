// Roll calls: at the airport, on a bus, at a hotel door. Starting one freezes the list of who is expected; the guide
// marks each traveller here or absent on the phone, and closes the call when the group leaves. Marks sent late by a
// phone on a weak connection keep the time they were made, and an older mark never overwrites a newer one.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams } from '../../core/http';
import { editableDeparture, listRides, listTravellers, loadDeparture, markTime, ROLL_CALL_SUMMARY_SQL, travellerName, zAt } from './shared';

export const ROLL_CALL_KINDS = ['airport', 'bus', 'hotel', 'other'] as const;
const MAX_ROLL_CALLS = 300;

const zStart = z
  .strictObject({
    kind: z.enum(ROLL_CALL_KINDS),
    label: z.string().trim().min(1).max(80),
    bus_id: zId.nullish(),
    stay_id: zId.nullish(),
    group_id: zId.nullish(),
  })
  .refine((v) => v.kind !== 'bus' || Boolean(v.bus_id), { path: ['bus_id'], message: 'Choose the bus' });

const zMarks = z.strictObject({
  marks: z.array(z.strictObject({ traveller_id: zId, status: z.enum(['waiting', 'here', 'absent']), at: zAt })).min(1).max(500),
});

/** The roll call and its departure, or 404 when the departure is out of this user's reach. */
async function loadCall(ctx: Ctx, id: string, edit: boolean): Promise<{ call: Row; departure: Row }> {
  const call = await ctx.db.maybeOne(`SELECT * FROM roll_call WHERE id = $1${edit ? ' FOR UPDATE' : ''}`, [id]);
  if (!call) throw notFound('Roll call');
  try {
    const departure = edit ? await editableDeparture(ctx, call.departure_id) : await loadDeparture(ctx, call.departure_id);
    return { call, departure };
  } catch (err) {
    // A departure of another branch: the roll call does not exist for this user.
    if ((err as { status?: number }).status === 404) throw notFound('Roll call');
    throw err;
  }
}

async function readCall(ctx: Ctx, id: string): Promise<Row> {
  const call = await ctx.db.one(`${ROLL_CALL_SUMMARY_SQL} WHERE rc.id = $1`, [id], 'Roll call');
  const entries = await ctx.db.query(
    `SELECT e.booking_traveller_id AS traveller_id, e.status, e.marked_at, u.full_name AS marked_by_name, e.sort_order,
            b.ref AS booking_ref, bt.pax_type, bt.is_lead, p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.phone,
            CASE WHEN cp.id IS DISTINCT FROM p.id THEN cp.phone END AS file_phone,
            CASE WHEN cp.id IS DISTINCT FROM p.id THEN nullif(concat_ws(' ', upper(cp.last_name), cp.first_name), '') END AS file_contact,
            g.name AS group_name, g.name_ar AS group_name_ar,
            (SELECT bs.seat_no FROM bus_seat bs WHERE bs.bus_id = rc.bus_id AND bs.booking_traveller_id = e.booking_traveller_id) AS seat_no
     FROM roll_call_entry e
     JOIN roll_call rc ON rc.id = e.roll_call_id
     JOIN booking_traveller bt ON bt.id = e.booking_traveller_id
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN person cp ON cp.id = b.customer_person_id
     LEFT JOIN departure_group g ON g.id = bt.departure_group_id
     LEFT JOIN app_user u ON u.id = e.marked_by
     WHERE e.roll_call_id = $1
     ORDER BY e.sort_order, e.id`,
    [id],
  );
  const extra = await ctx.db.one('SELECT departure_id, closed_by, (SELECT full_name FROM app_user WHERE id = closed_by) AS closed_by_name FROM roll_call WHERE id = $1', [id]);
  return { ...call, departure_id: extra.departure_id, closed_by_name: extra.closed_by_name, entries };
}

export function registerRollCallRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/departures/:id/roll-calls', permission: 'departures.field', params: zIdParams, body: zStart,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const count = (await ctx.db.scalar<number>('SELECT count(*)::int FROM roll_call WHERE departure_id = $1', [departure.id])) ?? 0;
      if (count >= MAX_ROLL_CALLS) throw ruleViolation('too_many_roll_calls', `A departure keeps at most ${MAX_ROLL_CALLS} roll calls.`, { max: MAX_ROLL_CALLS });

      let travellers = await listTravellers(ctx.db, departure.id);
      let busId: string | null = null;
      let seatOf = new Map<string, number | null>();
      if (body.kind === 'bus') {
        const bus = await ctx.db.maybeOne('SELECT id FROM departure_bus WHERE id = $1 AND departure_id = $2', [body.bus_id, departure.id]);
        if (!bus) throw ruleViolation('bus_not_on_departure', 'This bus is not one of the departure’s buses.');
        if (body.group_id) throw ruleViolation('group_with_bus', 'A bus roll call takes everyone on the bus: choose no group.');
        busId = bus.id;
        const rides = (await listRides(ctx.db, departure.id)).filter((r) => r.bus_id === bus.id);
        seatOf = new Map(rides.map((r) => [r.traveller_id, r.seat_no]));
        travellers = travellers.filter((t) => seatOf.has(t.id));
      }
      if (body.stay_id) {
        if (body.kind !== 'hotel') throw ruleViolation('stay_only_for_hotel', 'A stay is chosen only for a hotel roll call.');
        const stay = await ctx.db.maybeOne('SELECT id FROM departure_stay WHERE id = $1 AND departure_id = $2', [body.stay_id, departure.id]);
        if (!stay) throw ruleViolation('stay_not_on_departure', 'This stay is not one of the departure’s stays.');
        travellers = travellers.filter((t) => (t.stay_ids as string[]).includes(stay.id));
      }
      if (body.group_id) {
        const group = await ctx.db.maybeOne('SELECT id FROM departure_group WHERE id = $1 AND departure_id = $2', [body.group_id, departure.id]);
        if (!group) throw ruleViolation('group_not_on_departure', 'This group is not one of the departure’s groups.');
        travellers = travellers.filter((t) => t.group_id === group.id);
      }
      if (travellers.length === 0) throw ruleViolation('nobody_expected', 'Nobody is expected for this roll call.');
      if (busId) {
        // On a bus, the list follows the seats, travellers without a number last, in the order of the lists.
        travellers = travellers
          .map((t, i) => ({ t, i, seat: seatOf.get(t.id) ?? null }))
          .sort((a, b) => (a.seat ?? 1e6) - (b.seat ?? 1e6) || a.i - b.i)
          .map((x) => x.t);
      }

      const call = await ctx.db.insert('roll_call', {
        departure_id: departure.id,
        kind: body.kind,
        bus_id: busId,
        label: body.label,
        started_at: ctx.now,
        started_by: ctx.userId,
      });
      await ctx.db.exec(
        `INSERT INTO roll_call_entry (agency_id, roll_call_id, booking_traveller_id, sort_order)
         SELECT $1, $2, t.id, t.ord FROM unnest($3::uuid[]) WITH ORDINALITY AS t(id, ord)`,
        [call.agency_id, call.id, travellers.map((t) => t.id)],
      );
      await ctx.audit('departure.roll_call_started', 'departure', departure.id, `Appel « ${body.label} » : ${travellers.length} voyageur(s) attendu(s)`, {
        roll_call_id: call.id,
        kind: body.kind,
        bus_id: busId,
        stay_id: body.stay_id ?? null,
        group_id: body.group_id ?? null,
        expected: travellers.length,
      });
      return readCall(ctx, call.id);
    },
  });

  route(app, {
    method: 'GET', url: '/roll-calls/:id', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { call } = await loadCall(ctx, params.id, false);
      return readCall(ctx, call.id);
    },
  });

  route(app, {
    method: 'POST', url: '/roll-calls/:id/marks', permission: 'departures.field', params: zIdParams, body: zMarks,
    handler: async (ctx, { params, body }) => {
      const { call, departure } = await loadCall(ctx, params.id, true);
      if (call.closed_at) throw ruleViolation('roll_call_closed', 'This roll call is closed: start a new one.');
      const entries = await ctx.db.query('SELECT booking_traveller_id AS id, status, marked_at FROM roll_call_entry WHERE roll_call_id = $1', [call.id]);
      const byId = new Map(entries.map((e) => [e.id, e]));
      const stranger = [...new Set(body.marks.map((m) => m.traveller_id))].filter((id) => !byId.has(id));
      if (stranger.length > 0) throw ruleViolation('traveller_not_on_call', 'Some of these travellers are not on this roll call.', { traveller_ids: stranger });

      const changes: Array<{ traveller_id: string; from: string; to: string; at: string }> = [];
      const stale: string[] = [];
      // In the order they were made, so the last mark of a traveller wins.
      const marks = body.marks.map((m) => ({ ...m, when: markTime(ctx, m.at) })).sort((a, b) => a.when.getTime() - b.when.getTime());
      for (const mark of marks) {
        const entry = byId.get(mark.traveller_id)!;
        if (entry.marked_at && new Date(entry.marked_at).getTime() > mark.when.getTime()) {
          stale.push(mark.traveller_id);
          continue;
        }
        if (entry.status === mark.status) continue;
        await ctx.db.exec('UPDATE roll_call_entry SET status = $3, marked_at = $4, marked_by = $5 WHERE roll_call_id = $1 AND booking_traveller_id = $2', [
          call.id,
          mark.traveller_id,
          mark.status,
          mark.when,
          ctx.userId,
        ]);
        changes.push({ traveller_id: mark.traveller_id, from: entry.status, to: mark.status, at: mark.when.toISOString() });
        byId.set(mark.traveller_id, { ...entry, status: mark.status, marked_at: mark.when });
      }
      if (changes.length > 0) {
        await ctx.audit('departure.roll_call_marked', 'departure', departure.id, `Appel « ${call.label} » : ${changes.length} pointage(s)`, { roll_call_id: call.id, changes });
      }
      return { ...(await readCall(ctx, call.id)), changed: changes.length, kept_newer: [...new Set(stale)] };
    },
  });

  route(app, {
    method: 'POST', url: '/roll-calls/:id/close', permission: 'departures.field', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { call, departure } = await loadCall(ctx, params.id, true);
      if (call.closed_at) throw ruleViolation('roll_call_already_closed', 'This roll call is already closed.');
      await ctx.db.exec('UPDATE roll_call SET closed_at = $2, closed_by = $3 WHERE id = $1', [call.id, ctx.now, ctx.userId]);
      const result = await readCall(ctx, call.id);
      const missing = (result.entries as Row[]).filter((e) => e.status !== 'here');
      await ctx.audit('departure.roll_call_closed', 'departure', departure.id, `Appel « ${call.label} » clos : ${result.here}/${result.expected} présent(s)`, {
        roll_call_id: call.id,
        expected: result.expected,
        here: result.here,
        not_here: missing.map((e) => ({ traveller_id: e.traveller_id, name: travellerName(e), status: e.status })),
      });
      return result;
    },
  });
}
