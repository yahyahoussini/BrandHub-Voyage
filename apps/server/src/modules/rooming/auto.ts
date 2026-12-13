// POST /rooming-plans/:id/auto: runs the automatic proposal (engine.ts) on a draft and writes what it proposes.
// Frozen rooms are never touched. `all` starts again from the frozen rooms and the empty rooms a person added;
// `unplaced` keeps every placement and only rooms the travellers who have none.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { route, zIdParams } from '../../core/http';
import { buildBoard } from './board';
import { type EngineInput, type EngineTraveller, propose } from './engine';
import { type Pair, usesBed } from './rules';
import { editablePlan, fullName, LIVE_STATUSES, loadPlanState, nextLabels, type PlanState, refreshAutoTags, ruleContext, togetherPairs, toOccupant } from './store';

const autoBody = z.strictObject({ mode: z.enum(['all', 'unplaced']) });

/** Pairs of persons of this plan who shared a room on a list in force: another stay of this departure, or an earlier trip. */
async function loadShareHistory(db: Db, state: PlanState): Promise<Pair[]> {
  const persons = [...new Set(state.eligible.map((t) => t.person_id))];
  if (persons.length < 2) return [];
  const rows = await db.query(
    `SELECT DISTINCT bt1.person_id AS a, bt2.person_id AS b
     FROM room_assignment ra1
     JOIN room_assignment ra2 ON ra2.room_id = ra1.room_id AND ra2.id <> ra1.id
     JOIN rooming_plan rp ON rp.id = ra1.plan_id
     JOIN booking_traveller bt1 ON bt1.id = ra1.booking_traveller_id
     JOIN booking_traveller bt2 ON bt2.id = ra2.booking_traveller_id
     WHERE rp.status = ANY($2::text[]) AND rp.id <> $3
       AND bt1.person_id = ANY($1::uuid[]) AND bt2.person_id = ANY($1::uuid[]) AND bt1.person_id < bt2.person_id
     ORDER BY 1, 2`,
    [persons, [...LIVE_STATUSES], state.plan.id],
  );
  return rows.map((r) => [r.a as string, r.b as string] as const);
}

export function engineInput(state: PlanState, history: Pair[]): EngineInput {
  const placement = new Map(state.assignments.map((a) => [a.booking_traveller_id as string, a]));
  const traveller = (id: string): EngineTraveller[] => {
    const t = state.travellers.get(id);
    return t ? [{ ...toOccupant(state, t, placement.get(id)), booking_ref: t.booking_ref, share_group: t.share_group }] : [];
  };
  const stillPlaced = state.assignments.map((a) => a.booking_traveller_id as string).filter((id) => !state.eligibleIds.has(id));
  return {
    travellers: [...state.eligible.map((t) => t.traveller_id), ...stillPlaced].flatMap(traveller),
    rooms: state.rooms.map((room) => ({
      id: room.id,
      label: room.label,
      capacity: room.capacity,
      gender_tag: room.gender_tag ?? null,
      gender_tag_auto: room.gender_tag_auto !== false,
      frozen: room.is_frozen === true,
      occupant_ids: state.assignments.filter((a) => a.room_id === room.id).map((a) => a.booking_traveller_id as string),
    })),
    context: ruleContext(state),
    together: togetherPairs(state),
    history,
    held: state.held,
  };
}

export function registerAutoRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/rooming-plans/:id/auto', permission: 'rooming.write', params: zIdParams, body: autoBody,
    handler: async (ctx, { params, body }) => {
      const ref = await editablePlan(ctx, params.id);
      const cleared = { placements: 0, rooms: 0 };
      if (body.mode === 'all') {
        cleared.placements = await ctx.db.exec('DELETE FROM room_assignment ra USING room r WHERE r.id = ra.room_id AND ra.plan_id = $1 AND NOT r.is_frozen', [ref.plan.id]);
        cleared.rooms = await ctx.db.exec('DELETE FROM room WHERE plan_id = $1 AND NOT is_frozen AND auto_made', [ref.plan.id]);
        await ctx.db.exec('UPDATE room SET auto_reason = NULL WHERE plan_id = $1 AND NOT is_frozen AND auto_reason IS NOT NULL', [ref.plan.id]);
      }
      const state = await loadPlanState(ctx.db, ref);
      // The reasons are stored on the rooms as text, in the language of the person who asks for the proposal.
      const proposal = propose({ ...engineInput(state, await loadShareHistory(ctx.db, state)), locale: ctx.user.locale });

      const labels = state.rooms.map((r) => r.label as string);
      const filled: Row[] = [];
      let placed = 0;
      let created = 0;
      for (const proposed of proposal.rooms) {
        let room = state.rooms.find((r) => r.id === proposed.room_id);
        if (room) {
          await ctx.db.exec('UPDATE room SET auto_reason = $2 WHERE id = $1', [room.id, proposed.reason]);
        } else {
          const [label] = nextLabels(labels, proposed.capacity, 1);
          labels.push(label as string);
          room = await ctx.db.insert('room', { plan_id: ref.plan.id, label, capacity: proposed.capacity, gender_tag: null, gender_tag_auto: true, auto_made: true, auto_reason: proposed.reason });
          created += 1;
        }
        for (const travellerId of proposed.traveller_ids) {
          const t = state.travellers.get(travellerId);
          await ctx.db.insert('room_assignment', { plan_id: ref.plan.id, room_id: room.id, booking_traveller_id: travellerId, uses_bed: t ? usesBed(t.pax_type) : true, created_by: ctx.userId });
          placed += 1;
        }
        filled.push({ room_id: room.id, label: room.label, capacity: room.capacity, created: proposed.room_id === null, traveller_ids: proposed.traveller_ids, reason: proposed.reason, flags: proposed.flags });
      }

      const fresh = await loadPlanState(ctx.db, ref);
      await refreshAutoTags(ctx.db, fresh);
      await ctx.audit(
        'rooming.auto_proposed',
        'rooming_plan',
        ref.plan.id,
        `Automatic proposal (${body.mode}) on rooming ${ref.stay.city} v${ref.plan.version}: ${placed} traveller(s) placed in ${filled.length} room(s), ${proposal.unplaced.length} left to place by hand`,
        { mode: body.mode, placed, rooms_filled: filled.length, rooms_created: created, cleared, unplaced: proposal.unplaced.length },
      );
      return {
        ...(await buildBoard(ctx.db, fresh)),
        proposal: {
          mode: body.mode,
          placed,
          rooms_created: created,
          cleared,
          rooms: filled,
          unplaced: proposal.unplaced.map((u) => {
            const t = state.travellers.get(u.traveller_id);
            return { ...u, name: t ? fullName(t) : null, booking_ref: t?.booking_ref ?? null };
          }),
        },
      };
    },
  });
}
