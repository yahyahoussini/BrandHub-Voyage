// The board of a rooming plan as the screen shows it: rooms with their occupants and violations, the travellers still
// to place, the plan-level violations and the comparison with the rooms held. Every write endpoint answers a piece of it.
import { INVERSE_RELATION, type PersonRelation } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { evaluatePlan, type FamilyLink, type PlanEvaluation, roomsUsedBySize, type Violation } from './rules';
import { fullName, fullNameAr, isLive, occupantsByRoom, planInput, type PlanState, ruleContext, toOccupant, type TravellerRow, unplacedTravellers } from './store';

interface FamilyTie {
  traveller_id: string;
  /** What that traveller is to this one (person_relation.relation). */
  relation: string;
}

/** The family links of one traveller towards the others of a set (a room, or everyone on the stay). */
function familyTies(me: TravellerRow, others: readonly TravellerRow[], links: readonly FamilyLink[]): FamilyTie[] {
  const out: FamilyTie[] = [];
  for (const other of others) {
    if (other.traveller_id === me.traveller_id) continue;
    const link = links.find((l) => l.person_id === me.person_id && l.related_person_id === other.person_id);
    if (link) {
      out.push({ traveller_id: other.traveller_id, relation: link.relation });
      continue;
    }
    // A relation recorded from the other side only reads the other way round from here.
    const back = links.find((l) => l.person_id === other.person_id && l.related_person_id === me.person_id);
    if (back) out.push({ traveller_id: other.traveller_id, relation: INVERSE_RELATION[back.relation as PersonRelation] ?? 'other_family' });
  }
  return out;
}

function travellerView(state: PlanState, t: TravellerRow, around: readonly TravellerRow[]): Row {
  const rule = toOccupant(state, t);
  return {
    traveller_id: t.traveller_id,
    person_id: t.person_id,
    booking_id: t.booking_id,
    booking_ref: t.booking_ref,
    name: fullName(t),
    name_ar: fullNameAr(t),
    first_name: t.first_name,
    last_name: t.last_name,
    first_name_ar: t.first_name_ar,
    last_name_ar: t.last_name_ar,
    sex: t.sex,
    birth_date: t.birth_date,
    age: rule.age,
    pax_type: t.pax_type,
    occupancy: t.occupancy,
    share_group: t.share_group,
    is_lead: t.is_lead,
    uses_bed: rule.uses_bed,
    family: familyTies(t, around, state.links),
  };
}

export interface RoomView extends Row {
  occupants: Row[];
  violations: Violation[];
}

function roomViews(state: PlanState, evaluation: PlanEvaluation): RoomView[] {
  const byRoom = new Map<string, Row[]>(state.rooms.map((r) => [r.id as string, []]));
  for (const a of state.assignments) byRoom.get(a.room_id)?.push(a);
  return state.rooms.map((room) => {
    const assignments = byRoom.get(room.id) ?? [];
    const inRoom = assignments.map((a) => state.travellers.get(a.booking_traveller_id)).filter((t): t is TravellerRow => Boolean(t));
    const occupants: Row[] = assignments.flatMap((a): Row[] => {
      const t = state.travellers.get(a.booking_traveller_id);
      if (!t) return [];
      return [
        {
          assignment_id: a.id,
          ...travellerView(state, t, inRoom),
          gone: !state.eligibleIds.has(t.traveller_id),
          override: a.override_reason ? { reason: a.override_reason, by: a.override_by, by_name: a.override_by_name ?? null, at: a.override_at, codes: a.override_codes ?? [] } : null,
        },
      ];
    });
    const bedsUsed = occupants.filter((o) => o.uses_bed && !o.gone).length;
    return { ...room, beds_used: bedsUsed, beds_free: Math.max(room.capacity - bedsUsed, 0), occupants, violations: evaluation.byRoom.get(room.id) ?? [] };
  });
}

/** Travellers still to place, grouped the way they asked to sleep: by file, then by share group inside the file. */
function unplacedGroups(state: PlanState): Row[] {
  const groups = new Map<string, Row>();
  for (const t of unplacedTravellers(state)) {
    const key = `${t.booking_id}|${t.share_group ?? ''}`;
    let group = groups.get(key);
    if (!group) {
      group = { booking_id: t.booking_id, booking_ref: t.booking_ref, share_group: t.share_group, travellers: [] };
      groups.set(key, group);
    }
    group.travellers.push(travellerView(state, t, state.eligible));
  }
  return [...groups.values()];
}

/** Rooms of each size: on the plan, used (someone sleeps in them) and held. `held` is null when the stay has no inventory recorded. */
export function inventoryComparison(state: PlanState): Row[] {
  const used = roomsUsedBySize(planInput(state).rooms);
  const onPlan: Record<number, number> = {};
  for (const room of state.rooms) onPlan[room.capacity] = (onPlan[room.capacity] ?? 0) + 1;
  const sizes = new Set<number>([...Object.keys(onPlan), ...Object.keys(used), ...Object.keys(state.held ?? {})].map(Number));
  return [...sizes]
    .sort((a, b) => a - b)
    .map((capacity) => {
      const held = state.held ? (state.held[capacity] ?? 0) : null;
      return { capacity, rooms: onPlan[capacity] ?? 0, used: used[capacity] ?? 0, held, over: held !== null && (used[capacity] ?? 0) > held };
    });
}

export interface PlanCounts {
  travellers: number;
  placed: number;
  unplaced: number;
  gone: number;
  rooms: number;
  rooms_used: number;
  beds: number;
  beds_used: number;
  blocking: number;
  warnings: number;
}

export function planCounts(state: PlanState, evaluation: PlanEvaluation): PlanCounts {
  const occupants = occupantsByRoom(state);
  let placed = 0;
  let gone = 0;
  let bedsUsed = 0;
  let roomsUsed = 0;
  for (const list of occupants.values()) {
    const present = list.filter((o) => !o.gone);
    placed += present.length;
    gone += list.length - present.length;
    bedsUsed += present.filter((o) => o.uses_bed).length;
    if (present.length > 0) roomsUsed += 1;
  }
  return {
    travellers: state.eligible.length,
    placed,
    unplaced: state.eligible.length - placed,
    gone,
    rooms: state.rooms.length,
    rooms_used: roomsUsed,
    beds: state.rooms.reduce((sum, r) => sum + (r.capacity as number), 0),
    beds_used: bedsUsed,
    blocking: evaluation.blocking.length,
    warnings: evaluation.all.length - evaluation.blocking.length,
  };
}

export function evaluateState(state: PlanState): PlanEvaluation {
  return evaluatePlan(planInput(state), ruleContext(state));
}

async function userNames(db: Db, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map();
  const rows = await db.query('SELECT id, full_name FROM app_user WHERE id = ANY($1::uuid[])', [wanted]);
  return new Map(rows.map((r) => [r.id as string, r.full_name as string]));
}

export function stayView(stay: Row): Row {
  return {
    id: stay.id,
    seq: stay.seq,
    city: stay.city,
    check_in: stay.check_in,
    check_out: stay.check_out,
    nights: stay.nights,
    meal_plan: stay.meal_plan,
    tier_id: stay.tier_id,
    tier_code: stay.tier_code ?? null,
    hotel_id: stay.hotel_id,
    hotel_name: stay.hotel_name ?? null,
  };
}

/** The whole board of a plan. */
export async function buildBoard(db: Db, state: PlanState): Promise<Row> {
  const evaluation = evaluateState(state);
  const names = await userNames(db, [state.plan.created_by, state.plan.published_by, state.plan.sent_by, state.plan.inventory_override_by]);
  const counts = planCounts(state, evaluation);
  return {
    plan: {
      ...state.plan,
      created_by_name: names.get(state.plan.created_by) ?? null,
      published_by_name: names.get(state.plan.published_by) ?? null,
      sent_by_name: names.get(state.plan.sent_by) ?? null,
      inventory_override_by_name: names.get(state.plan.inventory_override_by) ?? null,
    },
    stay: stayView(state.stay),
    departure: { id: state.departure.id, code: state.departure.code, title: state.departure.title, title_ar: state.departure.title_ar, status: state.departure.status, departs_on: state.departure.departs_on, returns_on: state.departure.returns_on },
    editable: state.plan.status === 'draft' && state.departure.status !== 'completed' && state.departure.status !== 'cancelled',
    is_live: isLive(state.plan.status),
    rooms: roomViews(state, evaluation),
    unplaced: unplacedGroups(state),
    violations: evaluation.plan,
    counts,
    inventory: inventoryComparison(state),
    can_publish: state.plan.status === 'draft' && counts.unplaced === 0 && counts.placed > 0 && evaluation.blocking.length === 0,
  };
}

/** What the placement endpoints answer: the rooms they touched, refreshed, with the plan-level violations and counts. */
export function touchedRooms(state: PlanState, roomIds: Iterable<string>): Row {
  const evaluation = evaluateState(state);
  const wanted = new Set(roomIds);
  return { rooms: roomViews(state, evaluation).filter((r) => wanted.has(r.id)), violations: evaluation.plan, counts: planCounts(state, evaluation) };
}
