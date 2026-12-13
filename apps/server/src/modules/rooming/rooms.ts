// The rooms of a draft plan: 1 to 6 beds, a label, and a gender tag that the server keeps in step with the occupants
// unless a person chooses it. A frozen room keeps its occupants, its size and its tag until it is unfrozen.
import { ROOM_GENDER_TAGS } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zIdParams, zOptText } from '../../core/http';
import { touchedRooms } from './board';
import { checkRoom, sizeName } from './rules';
import { editablePlan, loadPlanState, nextLabels, occupantsByRoom, type PlanState, refreshAutoTags, ruleContext, toRuleRoom } from './store';

const zLabel = z.string().trim().min(1).max(40);
const zCapacity = z.number().int().min(1).max(6);
const zTag = z.enum(ROOM_GENDER_TAGS);
const zShortText = z
  .string()
  .trim()
  .max(40)
  .nullish()
  .transform((v) => (v === '' ? null : v));

const createBody = z.strictObject({
  capacity: zCapacity,
  label: zLabel.optional(),
  gender_tag: zTag.nullish(),
  count: z.number().int().min(1).max(60).default(1),
  hotel_room_no: zShortText,
  floor: zShortText,
  notes: zOptText,
});

const patchBody = z.strictObject({
  label: zLabel.optional(),
  capacity: zCapacity.optional(),
  // null hands the tag back to the server, which sets it from the occupants.
  gender_tag: zTag.nullish(),
  hotel_room_no: zShortText,
  floor: zShortText,
  is_frozen: z.boolean().optional(),
  notes: zOptText,
  sort_order: z.number().int().min(0).max(10_000).optional(),
});

/** The plan of a room, locked for a change, with the room. 404 when the room is not this agency's. */
async function editableRoom(ctx: Ctx, roomId: string): Promise<{ state: PlanState; room: Row }> {
  const found = await ctx.db.maybeOne('SELECT plan_id FROM room WHERE id = $1', [roomId]);
  if (!found) throw notFound('Room');
  const state = await loadPlanState(ctx.db, await editablePlan(ctx, found.plan_id));
  const room = state.rooms.find((r) => r.id === roomId);
  if (!room) throw notFound('Room');
  return { state, room };
}

function frozen(room: Row) {
  return ruleViolation('room_frozen', `Room ${room.label} is frozen: unfreeze it before changing it.`, { room_id: room.id });
}

export function registerRoomRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/rooming-plans/:id/rooms', permission: 'rooming.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const ref = await editablePlan(ctx, params.id);
      // A mixed room is itself the exception to rule 2: only someone who may override declares one.
      if (body.gender_tag === 'MIXED') ctx.require('rooming.override');
      const state = await loadPlanState(ctx.db, ref);
      const taken = state.rooms.map((r) => r.label as string);
      let labels: string[];
      if (body.label && body.count === 1) {
        if (taken.some((l) => l.toLowerCase() === body.label?.toLowerCase())) throw ruleViolation('label_taken', `A room is already called ${body.label} on this plan.`, { label: body.label });
        labels = [body.label];
      } else {
        labels = nextLabels(taken, body.capacity, body.count, body.label);
      }
      const ids: string[] = [];
      for (const label of labels) {
        const room = await ctx.db.insert('room', {
          plan_id: ref.plan.id,
          label,
          capacity: body.capacity,
          gender_tag: body.gender_tag ?? null,
          gender_tag_auto: !body.gender_tag,
          hotel_room_no: body.count === 1 ? body.hotel_room_no : null,
          floor: body.floor,
          notes: body.notes,
        });
        ids.push(room.id);
      }
      await ctx.audit('rooming.rooms_added', 'rooming_plan', ref.plan.id, `${labels.length} ${sizeName(body.capacity)} room(s) added: ${labels.join(', ')}`, {
        capacity: body.capacity,
        gender_tag: body.gender_tag ?? null,
        room_ids: ids,
      });
      return touchedRooms(await loadPlanState(ctx.db, ref), ids);
    },
  });

  route(app, {
    method: 'PATCH', url: '/rooms/:id', permission: 'rooming.write', params: zIdParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const { state, room } = await editableRoom(ctx, params.id);
      const patch: Row = {};
      for (const key of ['label', 'capacity', 'hotel_room_no', 'floor', 'is_frozen', 'notes', 'sort_order'] as const) {
        if (body[key] !== undefined && body[key] !== room[key]) patch[key] = body[key];
      }
      if (body.gender_tag !== undefined) {
        const auto = body.gender_tag === null;
        if (auto !== (room.gender_tag_auto !== false) || (!auto && body.gender_tag !== room.gender_tag)) {
          patch.gender_tag_auto = auto;
          patch.gender_tag = body.gender_tag;
        }
      }
      if (Object.keys(patch).length === 0) return touchedRooms(state, [room.id]);

      // Frozen: who sleeps there, the size and the tag stay as they are. The hotel's number and remarks can still be noted.
      const staysFrozen = room.is_frozen && patch.is_frozen !== false;
      if (staysFrozen && ('capacity' in patch || 'gender_tag' in patch)) throw frozen(room);
      if (patch.gender_tag === 'MIXED') ctx.require('rooming.override');
      if (patch.label !== undefined && state.rooms.some((r) => r.id !== room.id && (r.label as string).toLowerCase() === (patch.label as string).toLowerCase())) {
        throw ruleViolation('label_taken', `A room is already called ${patch.label} on this plan.`, { label: patch.label });
      }

      if ('capacity' in patch || 'gender_tag' in patch) {
        // The room as it would be must still hold its occupants: beds, and the tag a person chooses.
        const next = toRuleRoom({ ...room, ...patch });
        const refused = checkRoom(next, occupantsByRoom(state).get(room.id) ?? [], ruleContext(state)).find((v) => v.code === 'over_capacity' || v.code === 'gender_tag');
        if (refused) throw ruleViolation(refused.code, refused.message, { violations: [refused] });
      }

      Object.assign(room, await ctx.db.update('room', room.id, patch, 'Room'));
      await refreshAutoTags(ctx.db, state, [room.id]);
      await ctx.audit('rooming.room_updated', 'rooming_plan', state.plan.id, `Room ${room.label} updated`, { room_id: room.id, changed: Object.keys(patch) });
      return touchedRooms(state, [room.id]);
    },
  });

  route(app, {
    method: 'DELETE', url: '/rooms/:id', permission: 'rooming.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { state, room } = await editableRoom(ctx, params.id);
      if (room.is_frozen) throw frozen(room);
      const occupants = state.assignments.filter((a) => a.room_id === room.id).length;
      if (occupants > 0) throw ruleViolation('room_not_empty', `Room ${room.label} still has ${occupants} occupant(s): move them first.`, { room_id: room.id, occupants });
      await ctx.db.remove('room', room.id, 'Room');
      await ctx.audit('rooming.room_deleted', 'rooming_plan', state.plan.id, `Room ${room.label} deleted`, { room_id: room.id, capacity: room.capacity });
      return { ok: true };
    },
  });
}
