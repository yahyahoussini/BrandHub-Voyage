// The departure day, office side and phone side: the page's data, the meetings before the trip and who came, the
// items handed to each traveller, and the Nusuk permit slots of each pilgrim. Roll calls are in rollcalls.ts.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zDate, zId, zIdParams } from '../../core/http';
import {
  editableDeparture,
  hhmm,
  listPassports,
  listRides,
  listRooms,
  listTravellers,
  loadDeparture,
  markTime,
  optText,
  ROLL_CALL_SUMMARY_SQL,
  sent,
  travellerName,
  travellersOf,
  zAt,
  zPartParams,
  zTime,
} from './shared';

export const HANDOVER_ITEMS = ['badge', 'luggage_tags', 'booklet', 'evisa_copy', 'ticket', 'insurance_certificate', 'kit', 'other'] as const;
export const PERMIT_KINDS = ['rawdah', 'umrah'] as const;
const MAX_MEETINGS = 10;

const meetingFields = {
  meeting_date: zDate,
  meeting_time: zTime,
  place: z.string().trim().min(1).max(200),
  notes: optText(1000),
};
const zMeetingCreate = z.strictObject(meetingFields);
const zMeetingPatch = z.strictObject({
  meeting_date: zDate.optional(),
  meeting_time: zTime.optional(),
  place: z.string().trim().min(1).max(200).optional(),
  notes: optText(1000).optional(),
});

const zAttendance = z.strictObject({
  marks: z
    .array(z.strictObject({ traveller_id: zId, status: z.enum(['present', 'absent', 'excused']).nullable(), at: zAt }))
    .min(1)
    .max(500),
});

const zHandover = z
  .strictObject({
    traveller_ids: z.array(zId).min(1).max(500),
    item: z.enum(HANDOVER_ITEMS),
    label: optText(80),
    note: optText(500),
    at: zAt,
  })
  .refine((v) => v.item !== 'other' || Boolean(v.label), { path: ['label'], message: 'Name the item' });

const zCancel = z.strictObject({ reason: optText(300) }).optional();

const permitWhen = {
  slot_date: zDate,
  slot_time: zTime,
  end_time: zTime.nullish(),
};
const zPermitCreate = z
  .strictObject({
    traveller_ids: z.array(zId).min(1).max(500),
    kind: z.enum(PERMIT_KINDS),
    ...permitWhen,
    reference: optText(60),
    notes: optText(300),
  })
  .refine((v) => !v.end_time || v.end_time > v.slot_time, { path: ['end_time'], message: 'The end comes after the start' });
const zPermitPatch = z
  .strictObject({
    kind: z.enum(PERMIT_KINDS).optional(),
    slot_date: zDate.optional(),
    slot_time: zTime.optional(),
    end_time: zTime.nullish(),
    reference: optText(60).optional(),
    notes: optText(300).optional(),
  })
  .refine((v) => !v.end_time || !v.slot_time || v.end_time > v.slot_time, { path: ['end_time'], message: 'The end comes after the start' });

const MEETING_SQL = `
  SELECT m.id, m.departure_id, to_char(m.meeting_date, 'YYYY-MM-DD') AS meeting_date, to_char(m.meeting_time, 'HH24:MI') AS meeting_time, m.place, m.notes,
         m.created_at, m.updated_at,
         (SELECT count(*)::int FROM meeting_attendance a WHERE a.meeting_id = m.id AND a.status = 'present') AS present,
         (SELECT count(*)::int FROM meeting_attendance a WHERE a.meeting_id = m.id AND a.status = 'absent') AS absent,
         (SELECT count(*)::int FROM meeting_attendance a WHERE a.meeting_id = m.id AND a.status = 'excused') AS excused
  FROM departure_meeting m`;

const HANDOVER_SQL = `
  SELECT h.id, h.booking_traveller_id AS traveller_id, h.item, h.label, h.note, h.handed_at, u.full_name AS handed_by_name
  FROM field_handover h LEFT JOIN app_user u ON u.id = h.handed_by`;

const PERMIT_SQL = `
  SELECT np.id, np.booking_traveller_id AS traveller_id, np.kind, to_char(np.slot_date, 'YYYY-MM-DD') AS slot_date,
         to_char(np.slot_time, 'HH24:MI') AS slot_time, to_char(np.end_time, 'HH24:MI') AS end_time, np.reference, np.notes
  FROM nusuk_permit np`;


function meetingDateInRange(departure: Row, date: string): void {
  if (date > String(departure.returns_on)) {
    throw ruleViolation('meeting_after_return', 'A meeting before the trip cannot be after its return.', { returns_on: departure.returns_on });
  }
}

function permitInTrip(departure: Row, date: string): void {
  if (date < String(departure.departs_on) || date > String(departure.returns_on)) {
    throw ruleViolation('permit_outside_trip', 'A permit slot falls between the departure and the return.', { departs_on: departure.departs_on, returns_on: departure.returns_on });
  }
}

async function readMeeting(ctx: { db: { maybeOne: (sql: string, params: unknown[]) => Promise<Row | null> } }, departureId: string, meetingId: string): Promise<Row> {
  const meeting = await ctx.db.maybeOne(`${MEETING_SQL} WHERE m.id = $1 AND m.departure_id = $2`, [meetingId, departureId]);
  if (!meeting) throw notFound('Meeting');
  return meeting;
}

export function registerFieldRoutes(app: FastifyInstance): void {
  // ── The page ──
  route(app, {
    method: 'GET', url: '/departures/:id/field', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      // One after the other: they share the transaction's one connection, which answers one query at a time.
      const stays = await ctx.db.query(
        `SELECT st.id, st.seq, st.city, to_char(st.check_in, 'YYYY-MM-DD') AS check_in, to_char(st.check_out, 'YYYY-MM-DD') AS check_out, h.name AS hotel_name
         FROM departure_stay st LEFT JOIN hotel h ON h.id = st.hotel_id WHERE st.departure_id = $1 ORDER BY st.seq, st.check_in, st.id`,
        [departure.id],
      );
      const groups = await ctx.db.query('SELECT id, name, name_ar FROM departure_group WHERE departure_id = $1 ORDER BY sort_order, lower(name), id', [departure.id]);
      const buses = await ctx.db.query(
        `SELECT bu.id, bu.label, bu.label_ar, bu.stay_id, bu.capacity FROM departure_bus bu LEFT JOIN departure_stay st ON st.id = bu.stay_id
         WHERE bu.departure_id = $1 ORDER BY st.seq NULLS FIRST, bu.sort_order, lower(bu.label), bu.id`,
        [departure.id],
      );
      const travellers = await listTravellers(ctx.db, departure.id);
      const rooms = await listRooms(ctx.db, departure.id);
      const rides = await listRides(ctx.db, departure.id);
      const meetings = await ctx.db.query(`${MEETING_SQL} WHERE m.departure_id = $1 ORDER BY m.meeting_date, m.meeting_time, m.created_at`, [departure.id]);
      const attendance = await ctx.db.query(
        `SELECT a.meeting_id, a.booking_traveller_id AS traveller_id, a.status, a.marked_at, u.full_name AS marked_by_name
         FROM meeting_attendance a JOIN departure_meeting m ON m.id = a.meeting_id LEFT JOIN app_user u ON u.id = a.marked_by
         WHERE m.departure_id = $1`,
        [departure.id],
      );
      const handovers = await ctx.db.query(`${HANDOVER_SQL} WHERE h.departure_id = $1 AND h.cancelled_at IS NULL ORDER BY h.handed_at, h.id`, [departure.id]);
      const rollCalls = await ctx.db.query(`${ROLL_CALL_SUMMARY_SQL} WHERE rc.departure_id = $1 ORDER BY rc.started_at DESC, rc.id`, [departure.id]);
      const permits = await ctx.db.query(`${PERMIT_SQL} WHERE np.departure_id = $1 ORDER BY np.slot_date, np.slot_time, np.kind, np.id`, [departure.id]);
      const passports = await listPassports(ctx.db, travellers.map((t) => t.person_id));
      const passportOf = new Map(passports.map((p) => [p.person_id, { holder: p.holder, last_action: p.last_action, last_at: p.last_at }]));
      return {
        departure: {
          id: departure.id,
          code: departure.code,
          title: departure.title,
          title_ar: departure.title_ar,
          kind: departure.kind,
          status: departure.status,
          departs_on: departure.departs_on,
          returns_on: departure.returns_on,
          meeting_point: departure.meeting_point,
        },
        stays,
        groups,
        buses,
        travellers: travellers.map(({ tier_id: _tier, ...t }) => ({
          ...t,
          rooms: rooms.filter((r) => r.traveller_id === t.id).map(({ traveller_id: _id, ...r }) => r),
          rides: rides.filter((r) => r.traveller_id === t.id).map(({ traveller_id: _id, ...r }) => r),
          passport: passportOf.get(t.person_id) ?? null,
        })),
        meetings,
        attendance,
        handovers,
        roll_calls: rollCalls,
        permits,
        can_write: ctx.can('departures.field') && departure.status !== 'completed' && departure.status !== 'cancelled',
      };
    },
  });

  // ── Meetings before the trip ──
  route(app, {
    method: 'POST', url: '/departures/:id/meetings', permission: 'departures.field', params: zIdParams, body: zMeetingCreate,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      meetingDateInRange(departure, body.meeting_date);
      const count = await ctx.db.scalar<number>('SELECT count(*)::int FROM departure_meeting WHERE departure_id = $1', [departure.id]);
      if ((count ?? 0) >= MAX_MEETINGS) throw ruleViolation('too_many_meetings', `A departure has at most ${MAX_MEETINGS} meetings.`, { max: MAX_MEETINGS });
      const row = await ctx.db.insert('departure_meeting', { departure_id: departure.id, ...body, created_by: ctx.userId });
      await ctx.audit('departure.meeting_created', 'departure', departure.id, `Réunion du ${body.meeting_date} à ${body.meeting_time} (${body.place})`, { meeting_id: row.id, ...body });
      return readMeeting(ctx, departure.id, row.id);
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/meetings/:partId', permission: 'departures.field', params: zPartParams, body: zMeetingPatch,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await readMeeting(ctx, departure.id, params.partId);
      const patch = sent(body);
      if (patch.meeting_date) meetingDateInRange(departure, patch.meeting_date);
      const changed = Object.keys(patch).filter((k) => patch[k] !== before[k]);
      if (changed.length === 0) return before;
      await ctx.db.update('departure_meeting', params.partId, { ...patch, updated_at: ctx.now });
      await ctx.audit('departure.meeting_updated', 'departure', departure.id, `Réunion modifiée : ${changed.join(', ')}`, {
        meeting_id: params.partId,
        from: Object.fromEntries(changed.map((k) => [k, before[k]])),
        to: Object.fromEntries(changed.map((k) => [k, patch[k]])),
      });
      return readMeeting(ctx, departure.id, params.partId);
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/meetings/:partId', permission: 'departures.field', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const meeting = await readMeeting(ctx, departure.id, params.partId);
      if (meeting.present + meeting.absent + meeting.excused > 0) {
        throw ruleViolation('meeting_has_attendance', 'Attendance was taken at this meeting: it stays on record.', { marked: meeting.present + meeting.absent + meeting.excused });
      }
      await ctx.db.remove('departure_meeting', meeting.id);
      await ctx.audit('departure.meeting_deleted', 'departure', departure.id, `Réunion du ${meeting.meeting_date} supprimée`, { meeting_id: meeting.id, meeting_date: meeting.meeting_date, place: meeting.place });
      return { ok: true };
    },
  });

  route(app, {
    method: 'PUT', url: '/departures/:id/meetings/:partId/attendance', permission: 'departures.field', params: zPartParams, body: zAttendance,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const meeting = await readMeeting(ctx, departure.id, params.partId);
      await travellersOf(ctx.db, departure.id, body.marks.map((m) => m.traveller_id));
      const changes: Array<{ traveller_id: string; from: string | null; to: string | null }> = [];
      for (const mark of body.marks) {
        const at = markTime(ctx, mark.at);
        const current = await ctx.db.maybeOne('SELECT id, status FROM meeting_attendance WHERE meeting_id = $1 AND booking_traveller_id = $2', [meeting.id, mark.traveller_id]);
        if ((current?.status ?? null) === mark.status) continue;
        if (mark.status === null) {
          await ctx.db.exec('DELETE FROM meeting_attendance WHERE id = $1', [current?.id]);
        } else if (current) {
          await ctx.db.exec('UPDATE meeting_attendance SET status = $2, marked_at = $3, marked_by = $4 WHERE id = $1', [current.id, mark.status, at, ctx.userId]);
        } else {
          await ctx.db.insert('meeting_attendance', { meeting_id: meeting.id, booking_traveller_id: mark.traveller_id, status: mark.status, marked_at: at, marked_by: ctx.userId });
        }
        changes.push({ traveller_id: mark.traveller_id, from: current?.status ?? null, to: mark.status });
      }
      if (changes.length > 0) {
        await ctx.audit('departure.attendance_marked', 'departure', departure.id, `Présence à la réunion du ${meeting.meeting_date} : ${changes.length} voyageur(s)`, { meeting_id: meeting.id, changes });
      }
      return { ...(await readMeeting(ctx, departure.id, meeting.id)), changed: changes.length };
    },
  });

  // ── Items handed to the travellers ──
  route(app, {
    method: 'POST', url: '/departures/:id/handovers', permission: 'departures.field', params: zIdParams, body: zHandover,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const travellers = await travellersOf(ctx.db, departure.id, body.traveller_ids);
      const at = markTime(ctx, body.at);
      const label = body.item === 'other' ? body.label : null;
      const already = await ctx.db.query(
        `SELECT booking_traveller_id AS id FROM field_handover WHERE booking_traveller_id = ANY($1::uuid[]) AND item = $2
           AND lower(coalesce(label, '')) = lower(coalesce($3::text, '')) AND cancelled_at IS NULL`,
        [travellers.map((t) => t.id), body.item, label],
      );
      const skip = new Set(already.map((r) => r.id));
      const created: string[] = [];
      for (const traveller of travellers) {
        if (skip.has(traveller.id)) continue;
        const row = await ctx.db.insert('field_handover', {
          departure_id: departure.id,
          booking_traveller_id: traveller.id,
          item: body.item,
          label,
          note: body.note ?? null,
          handed_at: at,
          handed_by: ctx.userId,
        });
        created.push(row.id);
      }
      if (created.length > 0) {
        await ctx.audit('departure.items_handed', 'departure', departure.id, `Remis : ${label ?? body.item} à ${created.length} voyageur(s)`, {
          item: body.item,
          label,
          handover_ids: created,
          traveller_ids: travellers.filter((t) => !skip.has(t.id)).map((t) => t.id),
        });
      }
      return {
        handed: created.length,
        already_handed: travellers.filter((t) => skip.has(t.id)).map((t) => ({ traveller_id: t.id, name: travellerName(t) })),
        items: created.length > 0 ? await ctx.db.query(`${HANDOVER_SQL} WHERE h.id = ANY($1::uuid[]) ORDER BY h.id`, [created]) : [],
      };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/handovers/:partId/cancel', permission: 'departures.field', params: zPartParams, body: zCancel,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const handover = await ctx.db.maybeOne('SELECT * FROM field_handover WHERE id = $1 AND departure_id = $2', [params.partId, departure.id]);
      if (!handover) throw notFound('Hand-over');
      if (handover.cancelled_at) throw ruleViolation('handover_cancelled', 'This hand-over was already cancelled.');
      await ctx.db.exec('UPDATE field_handover SET cancelled_at = $2, cancelled_by = $3, cancel_reason = $4 WHERE id = $1', [handover.id, ctx.now, ctx.userId, body?.reason ?? null]);
      await ctx.audit('departure.handover_cancelled', 'departure', departure.id, `Remise annulée : ${handover.label ?? handover.item}`, {
        handover_id: handover.id,
        traveller_id: handover.booking_traveller_id,
        item: handover.item,
        reason: body?.reason ?? null,
      });
      return { ok: true };
    },
  });

  // ── Nusuk permit slots ──
  route(app, {
    method: 'POST', url: '/departures/:id/permits', permission: 'departures.field', params: zIdParams, body: zPermitCreate,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      permitInTrip(departure, body.slot_date);
      const travellers = await travellersOf(ctx.db, departure.id, body.traveller_ids);
      const taken = await ctx.db.query(
        `SELECT np.booking_traveller_id AS id FROM nusuk_permit np WHERE np.booking_traveller_id = ANY($1::uuid[]) AND np.kind = $2 AND np.slot_date = $3 AND np.slot_time = $4`,
        [travellers.map((t) => t.id), body.kind, body.slot_date, body.slot_time],
      );
      if (taken.length > 0) {
        const names = travellers.filter((t) => taken.some((r) => r.id === t.id)).map(travellerName);
        throw ruleViolation('permit_taken', 'Some of these pilgrims already have this slot.', { names: names.join(', '), traveller_ids: taken.map((r) => r.id) });
      }
      const ids: string[] = [];
      for (const traveller of travellers) {
        const row = await ctx.db.insert('nusuk_permit', {
          departure_id: departure.id,
          booking_traveller_id: traveller.id,
          kind: body.kind,
          slot_date: body.slot_date,
          slot_time: body.slot_time,
          end_time: body.end_time ?? null,
          reference: body.reference ?? null,
          notes: body.notes ?? null,
          created_by: ctx.userId,
        });
        ids.push(row.id);
      }
      await ctx.audit('departure.permits_recorded', 'departure', departure.id, `Permis ${body.kind} du ${body.slot_date} à ${body.slot_time} : ${ids.length} pèlerin(s)`, {
        permit_ids: ids,
        kind: body.kind,
        slot_date: body.slot_date,
        slot_time: body.slot_time,
        traveller_ids: travellers.map((t) => t.id),
      });
      return { recorded: ids.length, items: await ctx.db.query(`${PERMIT_SQL} WHERE np.id = ANY($1::uuid[]) ORDER BY np.id`, [ids]) };
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/permits/:partId', permission: 'departures.field', params: zPartParams, body: zPermitPatch,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await ctx.db.maybeOne(`${PERMIT_SQL} WHERE np.id = $1 AND np.departure_id = $2`, [params.partId, departure.id]);
      if (!before) throw notFound('Permit');
      const patch = sent(body);
      const next = { ...before, ...patch };
      if (patch.slot_date) permitInTrip(departure, patch.slot_date);
      if (next.end_time && hhmm(next.end_time)! <= hhmm(next.slot_time)!) {
        throw ruleViolation('end_before_start', 'The end of the slot comes after its start.');
      }
      const changed = Object.keys(patch).filter((k) => patch[k] !== before[k]);
      if (changed.length === 0) return before;
      if (patch.kind || patch.slot_date || patch.slot_time) {
        const clash = await ctx.db.maybeOne(
          'SELECT id FROM nusuk_permit WHERE booking_traveller_id = $1 AND kind = $2 AND slot_date = $3 AND slot_time = $4 AND id <> $5',
          [before.traveller_id, next.kind, next.slot_date, next.slot_time, before.id],
        );
        if (clash) {
          const who = await ctx.db.one('SELECT p.first_name, p.last_name FROM booking_traveller bt JOIN person p ON p.id = bt.person_id WHERE bt.id = $1', [before.traveller_id], 'Traveller');
          throw ruleViolation('permit_taken', 'This pilgrim already has this slot.', { names: travellerName(who), traveller_ids: [before.traveller_id] });
        }
      }
      await ctx.db.update('nusuk_permit', before.id, { ...patch, updated_at: ctx.now });
      await ctx.audit('departure.permit_updated', 'departure', departure.id, `Permis modifié : ${changed.join(', ')}`, {
        permit_id: before.id,
        traveller_id: before.traveller_id,
        from: Object.fromEntries(changed.map((k) => [k, before[k]])),
        to: Object.fromEntries(changed.map((k) => [k, patch[k]])),
      });
      return ctx.db.one(`${PERMIT_SQL} WHERE np.id = $1`, [before.id], 'Permit');
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/permits/:partId', permission: 'departures.field', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const permit = await ctx.db.maybeOne(`${PERMIT_SQL} WHERE np.id = $1 AND np.departure_id = $2`, [params.partId, departure.id]);
      if (!permit) throw notFound('Permit');
      await ctx.db.remove('nusuk_permit', permit.id);
      await ctx.audit('departure.permit_deleted', 'departure', departure.id, `Permis ${permit.kind} du ${permit.slot_date} à ${permit.slot_time} supprimé`, {
        permit_id: permit.id,
        traveller_id: permit.traveller_id,
        kind: permit.kind,
        slot_date: permit.slot_date,
        slot_time: permit.slot_time,
      });
      return { ok: true };
    },
  });
}
