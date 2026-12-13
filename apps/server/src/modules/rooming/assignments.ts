// Placing travellers by hand on a draft: assign, move, unassign, swap, and recording an override on a placement.
// Each placement goes through placementProblems: what no override lifts is refused, what an override lifts needs a
// reason from a holder of rooming.override, and the reason, its author and the rules it covers are kept on the placement.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams } from '../../core/http';
import { touchedRooms } from './board';
import { checkRoom, placementProblems, type RuleOccupant, usesBed, type Violation } from './rules';
import { editablePlan, fullName, loadPlanState, occupantsByRoom, type PlanState, refreshAutoTags, ruleContext, toOccupant, toRuleRoom, type TravellerRow } from './store';

const zReason = z.string().trim().min(3).max(500);

const placeBody = z.strictObject({ traveller_id: zId, room_id: zId, override_reason: zReason.nullish() });
const unassignBody = z.strictObject({ traveller_id: zId });
const swapBody = z.strictObject({ traveller_a: zId, traveller_b: zId, override_reason: zReason.nullish() });
const overrideBody = z.strictObject({ traveller_id: zId, reason: zReason.nullable() });

/** A traveller who is roomed on this plan's stay; 404 for anyone else's, a rule code for one who no longer travels. */
function eligibleTraveller(state: PlanState, travellerId: string): TravellerRow {
  const t = state.travellers.get(travellerId);
  if (!t || !t.on_departure) throw notFound('Traveller');
  if (!state.eligibleIds.has(travellerId)) {
    throw ruleViolation('traveller_not_eligible', `${fullName(t)} is not roomed on this stay: only active travellers of confirmed files, on the stay's tier, are.`, {
      traveller_id: travellerId,
      booking_status: t.booking_status,
      traveller_status: t.traveller_status,
    });
  }
  return t;
}

function roomOf(state: PlanState, roomId: string): Row {
  const room = state.rooms.find((r) => r.id === roomId);
  if (!room) throw notFound('Room');
  return room;
}

function assertNotFrozen(room: Row): void {
  if (room.is_frozen) throw ruleViolation('room_frozen', `Room ${room.label} is frozen: unfreeze it before changing who sleeps in it.`, { room_id: room.id });
}

function placementOf(state: PlanState, t: TravellerRow): Row {
  const assignment = state.assignments.find((a) => a.booking_traveller_id === t.traveller_id);
  if (!assignment) throw ruleViolation('not_placed', `${fullName(t)} is not in a room of this plan.`, { traveller_id: t.traveller_id });
  return assignment;
}

interface Override {
  reason: string;
  codes: string[];
}

/**
 * Judges one traveller entering a room whose other occupants are `others`. Returns the override to record, or null.
 * The reason is kept only when there is something to override, and only a holder of rooming.override may give it.
 */
function judge(ctx: Ctx, state: PlanState, room: Row, others: readonly RuleOccupant[], t: TravellerRow, reason: string | null | undefined): Override | null {
  const check = placementProblems(toRuleRoom(room), [...others, toOccupant(state, t)], t.traveller_id, ruleContext(state));
  const refuse = (violations: Violation[], overridable: boolean) => {
    const first = violations[0] as Violation;
    return ruleViolation(first.code, first.message, { room_id: room.id, traveller_id: t.traveller_id, overridable, violations });
  };
  if (check.hard.length > 0) throw refuse(check.hard, false);
  if (check.needsOverride.length > 0 && !reason) throw refuse(check.needsOverride, true);
  if (!reason || check.overridable.length === 0) return null;
  ctx.require('rooming.override');
  return { reason, codes: [...new Set(check.overridable.map((v) => v.code))] };
}

function overrideColumns(ctx: Ctx, override: Override | null): Row {
  return {
    override_reason: override?.reason ?? null,
    override_by: override ? ctx.userId : null,
    override_at: override ? ctx.now : null,
    override_codes: override?.codes ?? null,
  };
}

async function auditOverride(ctx: Ctx, state: PlanState, t: TravellerRow, room: Row, override: Override | null): Promise<void> {
  if (!override) return;
  await ctx.audit('rooming.override_recorded', 'rooming_plan', state.plan.id, `Override for ${fullName(t)} in room ${room.label}: ${override.reason}`, {
    traveller_id: t.traveller_id,
    room_id: room.id,
    reason: override.reason,
    codes: override.codes,
  });
}

/** After a change by hand: tags follow the occupants, and the rooms no longer are what the automatic proposal explained. */
async function settle(ctx: Ctx, state: PlanState, roomIds: string[]): Promise<Row> {
  const fresh = await loadPlanState(ctx.db, state);
  await ctx.db.exec('UPDATE room SET auto_reason = NULL WHERE id = ANY($1::uuid[]) AND auto_reason IS NOT NULL', [roomIds]);
  for (const room of fresh.rooms) if (roomIds.includes(room.id)) room.auto_reason = null;
  await refreshAutoTags(ctx.db, fresh, roomIds);
  return touchedRooms(fresh, roomIds);
}

export function registerAssignmentRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/rooming-plans/:id/assign', permission: 'rooming.write', params: zIdParams, body: placeBody,
    handler: async (ctx, { params, body }) => {
      const state = await loadPlanState(ctx.db, await editablePlan(ctx, params.id));
      const t = eligibleTraveller(state, body.traveller_id);
      const room = roomOf(state, body.room_id);
      const already = state.assignments.find((a) => a.booking_traveller_id === t.traveller_id);
      if (already) throw ruleViolation('already_placed', `${fullName(t)} is already in a room of this plan: move them instead.`, { traveller_id: t.traveller_id, room_id: already.room_id });
      assertNotFrozen(room);
      const override = judge(ctx, state, room, occupantsByRoom(state).get(room.id) ?? [], t, body.override_reason);
      // Rule 8: one room per traveller and per plan. The database has the last word if two requests race.
      const inserted = await ctx.db.maybeOne(
        `INSERT INTO room_assignment (agency_id, plan_id, room_id, booking_traveller_id, uses_bed, override_reason, override_by, override_at, override_codes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (plan_id, booking_traveller_id) DO NOTHING RETURNING id`,
        [ctx.agencyId, state.plan.id, room.id, t.traveller_id, usesBed(t.pax_type), override?.reason ?? null, override ? ctx.userId : null, override ? ctx.now : null, override?.codes ?? null, ctx.userId],
      );
      if (!inserted) throw ruleViolation('already_placed', `${fullName(t)} is already in a room of this plan: move them instead.`, { traveller_id: t.traveller_id });
      await ctx.audit('rooming.assigned', 'rooming_plan', state.plan.id, `${fullName(t)} placed in room ${room.label}`, { traveller_id: t.traveller_id, room_id: room.id, overridden: override?.codes ?? [] });
      await auditOverride(ctx, state, t, room, override);
      return settle(ctx, state, [room.id]);
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/move', permission: 'rooming.write', params: zIdParams, body: placeBody,
    handler: async (ctx, { params, body }) => {
      const state = await loadPlanState(ctx.db, await editablePlan(ctx, params.id));
      const t = eligibleTraveller(state, body.traveller_id);
      const assignment = placementOf(state, t);
      const from = roomOf(state, assignment.room_id);
      const to = roomOf(state, body.room_id);
      if (from.id === to.id) throw ruleViolation('already_placed', `${fullName(t)} is already in room ${to.label}.`, { traveller_id: t.traveller_id, room_id: to.id });
      assertNotFrozen(from);
      assertNotFrozen(to);
      // What was accepted for the old room says nothing about the new one.
      const override = judge(ctx, state, to, occupantsByRoom(state).get(to.id) ?? [], t, body.override_reason);
      await ctx.db.update('room_assignment', assignment.id, { room_id: to.id, uses_bed: usesBed(t.pax_type), ...overrideColumns(ctx, override) }, 'Placement');
      await ctx.audit('rooming.moved', 'rooming_plan', state.plan.id, `${fullName(t)} moved from room ${from.label} to room ${to.label}`, {
        traveller_id: t.traveller_id,
        from_room_id: from.id,
        room_id: to.id,
        overridden: override?.codes ?? [],
      });
      await auditOverride(ctx, state, t, to, override);
      return settle(ctx, state, [from.id, to.id]);
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/unassign', permission: 'rooming.write', params: zIdParams, body: unassignBody,
    handler: async (ctx, { params, body }) => {
      const state = await loadPlanState(ctx.db, await editablePlan(ctx, params.id));
      // Someone who no longer travels can always be taken out of their room.
      const t = state.travellers.get(body.traveller_id);
      if (!t) throw notFound('Traveller');
      const assignment = placementOf(state, t);
      const room = roomOf(state, assignment.room_id);
      assertNotFrozen(room);
      await ctx.db.remove('room_assignment', assignment.id, 'Placement');
      await ctx.audit('rooming.unassigned', 'rooming_plan', state.plan.id, `${fullName(t)} taken out of room ${room.label}`, { traveller_id: t.traveller_id, room_id: room.id });
      return settle(ctx, state, [room.id]);
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/swap', permission: 'rooming.write', params: zIdParams, body: swapBody,
    handler: async (ctx, { params, body }) => {
      const state = await loadPlanState(ctx.db, await editablePlan(ctx, params.id));
      const a = eligibleTraveller(state, body.traveller_a);
      const b = eligibleTraveller(state, body.traveller_b);
      const placeA = placementOf(state, a);
      const placeB = placementOf(state, b);
      const roomA = roomOf(state, placeA.room_id);
      const roomB = roomOf(state, placeB.room_id);
      if (roomA.id === roomB.id) throw ruleViolation('same_room', `${fullName(a)} and ${fullName(b)} are in the same room: there is nothing to swap.`, { room_id: roomA.id });
      assertNotFrozen(roomA);
      assertNotFrozen(roomB);
      const occupants = occupantsByRoom(state);
      const without = (roomId: string, travellerId: string) => (occupants.get(roomId) ?? []).filter((o) => o.traveller_id !== travellerId);
      const overrideB = judge(ctx, state, roomA, without(roomA.id, a.traveller_id), b, body.override_reason);
      const overrideA = judge(ctx, state, roomB, without(roomB.id, b.traveller_id), a, body.override_reason);
      await ctx.db.update('room_assignment', placeA.id, { room_id: roomB.id, uses_bed: usesBed(a.pax_type), ...overrideColumns(ctx, overrideA) }, 'Placement');
      await ctx.db.update('room_assignment', placeB.id, { room_id: roomA.id, uses_bed: usesBed(b.pax_type), ...overrideColumns(ctx, overrideB) }, 'Placement');
      await ctx.audit('rooming.swapped', 'rooming_plan', state.plan.id, `${fullName(a)} (room ${roomA.label}) and ${fullName(b)} (room ${roomB.label}) swapped`, {
        traveller_a: a.traveller_id,
        traveller_b: b.traveller_id,
        room_a: roomA.id,
        room_b: roomB.id,
      });
      await auditOverride(ctx, state, a, roomB, overrideA);
      await auditOverride(ctx, state, b, roomA, overrideB);
      return settle(ctx, state, [roomA.id, roomB.id]);
    },
  });

  // An override on a placement that is already made: a wrong room size to accept before publishing, or a rule that
  // came to apply after the traveller was placed. `reason: null` withdraws the override.
  route(app, {
    method: 'POST', url: '/rooming-plans/:id/override', permission: 'rooming.override', params: zIdParams, body: overrideBody,
    handler: async (ctx, { params, body }) => {
      const state = await loadPlanState(ctx.db, await editablePlan(ctx, params.id));
      const t = eligibleTraveller(state, body.traveller_id);
      const assignment = placementOf(state, t);
      const room = roomOf(state, assignment.room_id);
      assertNotFrozen(room);
      if (body.reason === null) {
        if (assignment.override_reason) {
          await ctx.db.update('room_assignment', assignment.id, overrideColumns(ctx, null), 'Placement');
          await ctx.audit('rooming.override_withdrawn', 'rooming_plan', state.plan.id, `Override withdrawn for ${fullName(t)} in room ${room.label}`, {
            traveller_id: t.traveller_id,
            room_id: room.id,
            reason: assignment.override_reason,
            codes: assignment.override_codes ?? [],
          });
        }
        return settleOverride(ctx, state, room.id);
      }
      const open = checkRoom(toRuleRoom(room), occupantsByRoom(state).get(room.id) ?? [], ruleContext(state)).filter((v) => v.overridable && !v.overridden && v.traveller_ids.includes(t.traveller_id));
      if (open.length === 0) throw ruleViolation('nothing_to_override', `No rule that can be overridden stands against ${fullName(t)} in room ${room.label}.`, { traveller_id: t.traveller_id, room_id: room.id });
      const override: Override = { reason: body.reason, codes: [...new Set([...((assignment.override_codes as string[] | null) ?? []), ...open.map((v) => v.code)])] };
      await ctx.db.update('room_assignment', assignment.id, overrideColumns(ctx, override), 'Placement');
      await auditOverride(ctx, state, t, room, { reason: override.reason, codes: open.map((v) => v.code) });
      return settleOverride(ctx, state, room.id);
    },
  });
}

/** An override changes no occupant: the room keeps the explanation of the automatic proposal, only its tag may move. */
async function settleOverride(ctx: Ctx, state: PlanState, roomId: string): Promise<Row> {
  const fresh = await loadPlanState(ctx.db, state);
  await refreshAutoTags(ctx.db, fresh, [roomId]);
  return touchedRooms(fresh, [roomId]);
}
