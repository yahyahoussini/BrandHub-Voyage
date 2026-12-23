// Rooming plans: one per hotel stay of a departure, in versions. A draft is worked on, then published; publishing a new
// version supersedes the one before. Sent to the hotel and locked are states of a published list.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams } from '../../core/http';
import { buildBoard, evaluateState, inventoryComparison, planCounts, type PlanCounts, stayView } from './board';
import { usesBed } from './rules';
import { assertDepartureOpen, editablePlan, fullName, isEligible, isLive, LIVE_STATUSES, loadDeparture, loadHeld, loadPlan, loadPlanState, loadStay, loadStays, loadTravellers, type PlanRef, refreshAutoTags, unplacedTravellers } from './store';
import { staleness, syncDeparture } from './sync';

const zReason = z.string().trim().min(3).max(500);

const createBody = z.strictObject({ stay_id: zId, copy_from_plan_id: zId.nullish() });
const inventoryOverrideBody = z.strictObject({ reason: zReason.nullable() });

function planSummary(plan: Row | null | undefined): Row | null {
  if (!plan) return null;
  return {
    id: plan.id,
    stay_id: plan.stay_id,
    version: plan.version,
    status: plan.status,
    created_at: plan.created_at,
    published_at: plan.published_at,
    published_by: plan.published_by,
    sent_at: plan.sent_at,
    sent_by: plan.sent_by,
  };
}

const NO_COUNTS: PlanCounts = { travellers: 0, placed: 0, unplaced: 0, gone: 0, rooms: 0, rooms_used: 0, beds: 0, beds_used: 0, blocking: 0, warnings: 0 };

/** Where the rooming of a departure stands, stay by stay. */
async function overview(ctx: Ctx, departure: Row): Promise<Row> {
  const stays = await loadStays(ctx.db, departure.id);
  const plans = await ctx.db.query('SELECT * FROM rooming_plan WHERE departure_id = $1 ORDER BY version DESC', [departure.id]);
  const travellers = await loadTravellers(ctx.db, departure.id, []);
  const items: Row[] = [];
  for (const stay of stays) {
    const versions = plans.filter((p) => p.stay_id === stay.id);
    const current = versions.find((p) => p.status !== 'superseded') ?? null;
    const live = versions.find((p) => isLive(p.status)) ?? null;
    const toRoom = travellers.filter((t) => isEligible(t, stay)).length;
    let counts: PlanCounts = { ...NO_COUNTS, travellers: toRoom, unplaced: toRoom };
    let inventory: Row[];
    let canPublish = false;
    const liveState = live ? await loadPlanState(ctx.db, { plan: live, stay, departure }) : null;
    if (current) {
      const state = current.id === live?.id && liveState ? liveState : await loadPlanState(ctx.db, { plan: current, stay, departure });
      const evaluation = evaluateState(state);
      counts = planCounts(state, evaluation);
      inventory = inventoryComparison(state);
      canPublish = current.status === 'draft' && counts.unplaced === 0 && counts.placed > 0 && evaluation.blocking.length === 0;
    } else {
      const held = await loadHeld(ctx.db, stay.id);
      inventory = Object.entries(held ?? {})
        .map(([capacity, count]) => ({ capacity: Number(capacity), rooms: 0, used: 0, held: count, over: false }))
        .sort((a, b) => a.capacity - b.capacity);
    }
    const changes = liveState ? staleness(liveState) : null;
    items.push({
      stay: stayView(stay),
      current_plan: planSummary(current),
      published_plan: planSummary(live),
      versions: versions.map(planSummary),
      counts,
      inventory,
      can_publish: canPublish,
      changed_since_published: changes?.changed ?? false,
      changes: changes ? { gone: changes.gone, missing: changes.missing, bed_changed: changes.bed_changed } : null,
    });
  }
  return {
    departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, status: departure.status, departs_on: departure.departs_on, returns_on: departure.returns_on },
    stays: items,
  };
}

/** Copies rooms and placements of `source` into the new draft, for the travellers who are roomed on the new plan's stay. */
async function copyInto(ctx: Ctx, source: PlanRef, target: PlanRef): Promise<{ rooms: number; placements: number }> {
  const sameStay = source.plan.stay_id === target.plan.stay_id;
  const state = await loadPlanState(ctx.db, source);
  const copied = { rooms: 0, placements: 0 };
  for (const room of state.rooms) {
    const keep = state.assignments.filter((a) => {
      const t = state.travellers.get(a.booking_traveller_id);
      return a.room_id === room.id && t !== undefined && isEligible(t, target.stay);
    });
    // In another hotel only the groups travel: a room nobody of this stay sleeps in is not carried over.
    if (!sameStay && keep.length === 0) continue;
    const created = await ctx.db.insert('room', {
      plan_id: target.plan.id,
      label: room.label,
      capacity: room.capacity,
      gender_tag: room.gender_tag_auto === false ? room.gender_tag : null,
      gender_tag_auto: room.gender_tag_auto !== false,
      // The hotel's own room number, floor and remarks belong to that hotel.
      hotel_room_no: sameStay ? room.hotel_room_no : null,
      floor: sameStay ? room.floor : null,
      notes: sameStay ? room.notes : null,
      is_frozen: sameStay ? room.is_frozen : false,
      sort_order: room.sort_order,
      auto_reason: room.auto_reason,
      auto_made: room.auto_made === true,
    });
    copied.rooms += 1;
    for (const a of keep) {
      const t = state.travellers.get(a.booking_traveller_id);
      await ctx.db.insert('room_assignment', {
        plan_id: target.plan.id,
        room_id: created.id,
        booking_traveller_id: a.booking_traveller_id,
        uses_bed: t ? usesBed(t.pax_type) : a.uses_bed,
        // The same people share again: what was accepted for them, with its reason and author, stays accepted.
        override_reason: a.override_reason,
        override_by: a.override_by,
        override_at: a.override_at,
        override_codes: a.override_codes,
        created_by: ctx.userId,
      });
      copied.placements += 1;
    }
  }
  return copied;
}

async function boardOf(ctx: Ctx, ref: PlanRef): Promise<Row> {
  return buildBoard(ctx.db, await loadPlanState(ctx.db, ref));
}

/** A list in force (published, sent or locked) moves on to another of those states. */
async function livePlan(ctx: Ctx, planId: string, allowed: readonly string[], action: string): Promise<PlanRef> {
  const ref = await loadPlan(ctx, planId, true);
  assertDepartureOpen(ref.departure);
  if (!allowed.includes(ref.plan.status)) {
    throw ruleViolation('bad_status', `A rooming plan that is ${ref.plan.status} cannot be ${action}.`, { status: ref.plan.status, allowed });
  }
  return ref;
}

export function registerPlanRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/rooming', permission: 'rooming.read', params: zIdParams,
    handler: async (ctx, { params }) => overview(ctx, await loadDeparture(ctx, params.id)),
  });

  route(app, {
    method: 'POST', url: '/departures/:id/rooming/plans', permission: 'rooming.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await loadDeparture(ctx, params.id);
      assertDepartureOpen(departure);
      const stay = await loadStay(ctx.db, departure.id, body.stay_id);
      const versions = await ctx.db.query('SELECT id, version, status FROM rooming_plan WHERE stay_id = $1 ORDER BY version DESC FOR UPDATE', [stay.id]);
      const draft = versions.find((p) => p.status === 'draft');
      if (draft) throw ruleViolation('draft_exists', 'This stay already has a draft: work on it, or delete it first.', { plan_id: draft.id, version: draft.version });
      const locked = versions.find((p) => p.status === 'locked');
      if (locked) throw ruleViolation('plan_locked', 'The rooming list of this stay is locked: unlock it before preparing a new version.', { plan_id: locked.id, version: locked.version });

      let source: PlanRef | null = null;
      if (body.copy_from_plan_id) {
        source = await loadPlan(ctx, body.copy_from_plan_id);
        if (source.plan.departure_id !== departure.id) throw notFound('Rooming plan');
      }
      const plan = await ctx.db.insert('rooming_plan', { departure_id: departure.id, stay_id: stay.id, version: ((versions[0]?.version as number | undefined) ?? 0) + 1, status: 'draft', created_by: ctx.userId });
      const target: PlanRef = { plan, stay, departure };
      const copied = source ? await copyInto(ctx, source, target) : { rooms: 0, placements: 0 };
      const state = await loadPlanState(ctx.db, target);
      await refreshAutoTags(ctx.db, state);
      await ctx.audit('rooming.plan_created', 'rooming_plan', plan.id, `Rooming ${stay.city} v${plan.version} created${source ? ` from v${source.plan.version} (${source.stay.city})` : ''}`, {
        departure_id: departure.id,
        stay_id: stay.id,
        version: plan.version,
        copy_from_plan_id: source?.plan.id ?? null,
        ...copied,
      });
      return buildBoard(ctx.db, state);
    },
  });

  route(app, {
    method: 'GET', url: '/rooming-plans/:id', permission: 'rooming.read', params: zIdParams,
    handler: async (ctx, { params }) => boardOf(ctx, await loadPlan(ctx, params.id)),
  });

  // A draft made by mistake. A list that was published is part of the record and stays.
  route(app, {
    method: 'DELETE', url: '/rooming-plans/:id', permission: 'rooming.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const ref = await editablePlan(ctx, params.id);
      await ctx.db.remove('rooming_plan', ref.plan.id, 'Rooming plan');
      await ctx.audit('rooming.plan_deleted', 'rooming_plan', ref.plan.id, `Draft rooming ${ref.stay.city} v${ref.plan.version} deleted`, { departure_id: ref.departure.id, stay_id: ref.stay.id, version: ref.plan.version });
      return { ok: true };
    },
  });

  // The publish check, without publishing.
  route(app, {
    method: 'POST', url: '/rooming-plans/:id/validate', permission: 'rooming.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const state = await loadPlanState(ctx.db, await loadPlan(ctx, params.id));
      const evaluation = evaluateState(state);
      const unplaced = unplacedTravellers(state).map((t) => ({ traveller_id: t.traveller_id, name: fullName(t), booking_ref: t.booking_ref }));
      const counts = planCounts(state, evaluation);
      return {
        ready: evaluation.blocking.length === 0 && unplaced.length === 0 && counts.placed > 0,
        blocking: evaluation.blocking,
        warnings: evaluation.all.filter((v) => !v.blocks_publish),
        unplaced,
        counts,
      };
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/publish', permission: 'rooming.publish', params: zIdParams,
    handler: async (ctx, { params }) => {
      const ref = await loadPlan(ctx, params.id, true);
      assertDepartureOpen(ref.departure);
      if (ref.plan.status !== 'draft') throw ruleViolation('bad_status', `A rooming plan that is ${ref.plan.status} cannot be published.`, { status: ref.plan.status, allowed: ['draft'] });
      const state = await loadPlanState(ctx.db, ref);
      const evaluation = evaluateState(state);
      const unplaced = unplacedTravellers(state);
      if (evaluation.blocking.length > 0 || unplaced.length > 0 || state.assignments.length === 0) {
        const parts = [
          ...(evaluation.blocking.length > 0 ? [`${evaluation.blocking.length} violation(s) to resolve or override`] : []),
          ...(unplaced.length > 0 ? [`${unplaced.length} traveller(s) without a room`] : []),
          ...(state.assignments.length === 0 ? ['nobody is placed'] : []),
        ];
        throw ruleViolation('plan_not_ready', `This rooming plan cannot be published yet: ${parts.join(', ')}.`, {
          violations: evaluation.blocking,
          unplaced: unplaced.map((t) => ({ traveller_id: t.traveller_id, name: fullName(t), booking_ref: t.booking_ref })),
        });
      }
      const previous = await ctx.db.query('SELECT id, version, status FROM rooming_plan WHERE stay_id = $1 AND status = ANY($2::text[]) FOR UPDATE', [ref.stay.id, LIVE_STATUSES]);
      const locked = previous.find((p) => p.status === 'locked');
      if (locked) throw ruleViolation('plan_locked', 'The rooming list of this stay is locked: unlock it before publishing a new version.', { plan_id: locked.id, version: locked.version });
      await ctx.db.exec(`UPDATE rooming_plan SET status = 'superseded' WHERE id = ANY($1::uuid[])`, [previous.map((p) => p.id)]);
      // The list is issued with the beds of today's fare types.
      await ctx.db.exec(
        `UPDATE room_assignment ra SET uses_bed = (bt.pax_type IN ('adult', 'child_with_bed'))
         FROM booking_traveller bt WHERE bt.id = ra.booking_traveller_id AND ra.plan_id = $1`,
        [ref.plan.id],
      );
      ref.plan = await ctx.db.update('rooming_plan', ref.plan.id, { status: 'published', published_at: ctx.now, published_by: ctx.userId }, 'Rooming plan');
      await ctx.audit('rooming.plan_published', 'rooming_plan', ref.plan.id, `Rooming ${ref.stay.city} v${ref.plan.version} published`, {
        departure_id: ref.departure.id,
        stay_id: ref.stay.id,
        version: ref.plan.version,
        superseded: previous.map((p) => p.id),
        rooms: evaluation.byRoom.size,
        travellers: state.assignments.length,
      });
      // The reminder to reissue the list is answered once no published list of the departure is out of date.
      await syncDeparture(ctx, ref.departure.id);
      return boardOf(ctx, ref);
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/send-to-hotel', permission: 'rooming.publish', params: zIdParams,
    handler: async (ctx, { params }) => {
      const ref = await livePlan(ctx, params.id, ['published'], 'sent to the hotel');
      ref.plan = await ctx.db.update('rooming_plan', ref.plan.id, { status: 'sent_to_hotel', sent_at: ctx.now, sent_by: ctx.userId }, 'Rooming plan');
      await ctx.audit('rooming.plan_sent', 'rooming_plan', ref.plan.id, `Rooming ${ref.stay.city} v${ref.plan.version} sent to the hotel`, { departure_id: ref.departure.id, hotel_id: ref.stay.hotel_id });
      return boardOf(ctx, ref);
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/lock', permission: 'rooming.publish', params: zIdParams,
    handler: async (ctx, { params }) => {
      const ref = await livePlan(ctx, params.id, ['published', 'sent_to_hotel'], 'locked');
      ref.plan = await ctx.db.update('rooming_plan', ref.plan.id, { status: 'locked' }, 'Rooming plan');
      await ctx.audit('rooming.plan_locked', 'rooming_plan', ref.plan.id, `Rooming ${ref.stay.city} v${ref.plan.version} locked`, { departure_id: ref.departure.id });
      return boardOf(ctx, ref);
    },
  });

  route(app, {
    method: 'POST', url: '/rooming-plans/:id/unlock', permission: 'rooming.publish', params: zIdParams,
    handler: async (ctx, { params }) => {
      const ref = await livePlan(ctx, params.id, ['locked'], 'unlocked');
      // Back to what it was before the lock: a list the hotel has received stays "sent".
      ref.plan = await ctx.db.update('rooming_plan', ref.plan.id, { status: ref.plan.sent_at ? 'sent_to_hotel' : 'published' }, 'Rooming plan');
      await ctx.audit('rooming.plan_unlocked', 'rooming_plan', ref.plan.id, `Rooming ${ref.stay.city} v${ref.plan.version} unlocked`, { departure_id: ref.departure.id });
      return boardOf(ctx, ref);
    },
  });

  // Rule 6: more rooms used than held may be published only when someone with the right says why. `reason: null` withdraws it.
  route(app, {
    method: 'POST', url: '/rooming-plans/:id/inventory-override', permission: 'rooming.override', params: zIdParams, body: inventoryOverrideBody,
    handler: async (ctx, { params, body }) => {
      const ref = await editablePlan(ctx, params.id);
      const state = await loadPlanState(ctx.db, ref);
      if (body.reason === null) {
        if (!ref.plan.inventory_override_reason) return buildBoard(ctx.db, state);
        state.plan = await ctx.db.update('rooming_plan', ref.plan.id, { inventory_override_reason: null, inventory_override_by: null, inventory_override_at: null }, 'Rooming plan');
        await ctx.audit('rooming.inventory_override_withdrawn', 'rooming_plan', ref.plan.id, `Inventory override withdrawn on rooming ${ref.stay.city} v${ref.plan.version}`);
        return buildBoard(ctx.db, state);
      }
      const exceeded = evaluateState(state).plan.filter((v) => v.code === 'inventory_exceeded');
      if (exceeded.length === 0) throw ruleViolation('nothing_to_override', 'This plan does not use more rooms than the rooms held.');
      state.plan = await ctx.db.update('rooming_plan', ref.plan.id, { inventory_override_reason: body.reason, inventory_override_by: ctx.userId, inventory_override_at: ctx.now }, 'Rooming plan');
      await ctx.audit('rooming.inventory_overridden', 'rooming_plan', ref.plan.id, `Rooms beyond the rooms held accepted on rooming ${ref.stay.city} v${ref.plan.version}: ${body.reason}`, {
        reason: body.reason,
        exceeded: exceeded.map((v) => v.details),
      });
      return buildBoard(ctx.db, state);
    },
  });
}
