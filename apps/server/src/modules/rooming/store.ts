// What every rooming endpoint starts from: the plan with its stay and departure inside the caller's branch scope,
// the travellers to room on that stay, and the plan's rooms and placements turned into what the rules judge.
import { FAMILY_RELATIONS, type PaxType, type RoomGenderTag } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx } from '../../core/http';
import { ageOn, deriveGenderTag, type FamilyLink, type Pair, type PlanInput, type RuleContext, type RuleOccupant, type RuleRoom, type Sex, usesBed } from './rules';

/** Published in one form or another and not replaced by a newer version: the list the hotel and the group work from. */
export const LIVE_STATUSES = ['published', 'sent_to_hotel', 'locked'] as const;

export function isLive(status: string): boolean {
  return (LIVE_STATUSES as readonly string[]).includes(status);
}

/** The departure, or 404 when it is another agency's or belongs to a branch this user does not work in. */
export async function loadDeparture(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const departure = await ctx.db.maybeOne(`SELECT d.* FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}`, params);
  if (!departure) throw notFound('Departure');
  return departure;
}

/** A finished or cancelled departure is a record of what happened: its rooming no longer changes. */
export function assertDepartureOpen(departure: Row): void {
  if (departure.status === 'completed' || departure.status === 'cancelled') {
    throw ruleViolation('departure_locked', `This departure is ${departure.status}: its rooming can no longer be changed.`, { status: departure.status });
  }
}

const STAY_SQL = `SELECT s.*, h.name AS hotel_name, t.code AS tier_code
  FROM departure_stay s LEFT JOIN hotel h ON h.id = s.hotel_id LEFT JOIN departure_tier t ON t.id = s.tier_id`;

export async function loadStays(db: Db, departureId: string): Promise<Row[]> {
  return db.query(`${STAY_SQL} WHERE s.departure_id = $1 ORDER BY s.seq, s.check_in, s.id`, [departureId]);
}

export async function loadStay(db: Db, departureId: string, stayId: string): Promise<Row> {
  return db.one(`${STAY_SQL} WHERE s.id = $1 AND s.departure_id = $2`, [stayId, departureId], 'Stay');
}

export interface PlanRef {
  plan: Row;
  stay: Row;
  departure: Row;
}

/** The plan with its stay and departure, or 404. `lock` serialises the changes made to one plan. */
export async function loadPlan(ctx: Ctx, planId: string, lock = false): Promise<PlanRef> {
  const params: unknown[] = [planId];
  const plan = await ctx.db.maybeOne(
    `SELECT rp.* FROM rooming_plan rp JOIN departure d ON d.id = rp.departure_id WHERE rp.id = $1${branchClause(ctx, 'd.branch_id', params)}${lock ? ' FOR UPDATE OF rp' : ''}`,
    params,
  );
  if (!plan) throw notFound('Rooming plan');
  return { plan, stay: await loadStay(ctx.db, plan.departure_id, plan.stay_id), departure: await ctx.db.get('departure', plan.departure_id, 'Departure') };
}

/** The plan locked for a change: only a draft of a departure that still runs can be edited. */
export async function editablePlan(ctx: Ctx, planId: string): Promise<PlanRef> {
  const ref = await loadPlan(ctx, planId, true);
  assertDepartureOpen(ref.departure);
  if (ref.plan.status !== 'draft') {
    throw ruleViolation('plan_not_editable', `This rooming plan is ${ref.plan.status}: only a draft can be changed. Create a new version from it.`, { status: ref.plan.status });
  }
  return ref;
}

export interface TravellerRow {
  traveller_id: string;
  booking_id: string;
  booking_ref: string;
  booking_status: string;
  traveller_status: string;
  on_departure: boolean;
  person_id: string;
  pax_type: PaxType;
  occupancy: number;
  share_group: string | null;
  is_lead: boolean;
  tier_id: string | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  sex: Sex | null;
  birth_date: string | null;
  nationality: string | null;
}

/**
 * Every traveller of the departure's files, whatever their status, plus anyone the given plans still hold.
 * The order (file by file, the lead first) is the order the board lists them and the automatic proposal takes them.
 */
export async function loadTravellers(db: Db, departureId: string, planIds: string[]): Promise<TravellerRow[]> {
  return db.query<TravellerRow>(
    `SELECT bt.id AS traveller_id, bt.booking_id, b.ref AS booking_ref, b.status AS booking_status, bt.status AS traveller_status,
            (b.departure_id = $1) AS on_departure, bt.person_id, bt.pax_type, bt.occupancy, bt.share_group, bt.is_lead,
            coalesce(bt.tier_id, b.tier_id) AS tier_id,
            p.first_name, p.last_name, p.first_name_ar, p.last_name_ar, p.sex, p.birth_date, p.nationality
     FROM booking_traveller bt
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     WHERE b.departure_id = $1 OR bt.id IN (SELECT ra.booking_traveller_id FROM room_assignment ra WHERE ra.plan_id = ANY($2::uuid[]))
     ORDER BY b.ref, bt.is_lead DESC, bt.created_at, p.last_name, p.first_name, bt.id`,
    [departureId, planIds],
  );
}

/**
 * Who is roomed on a stay: active travellers of confirmed files (a completed file is a confirmed file whose trip has
 * ended: its travellers keep their rooms), on the stay's tier when the stay belongs to one.
 */
export function isEligible(t: TravellerRow, stay: Row): boolean {
  return (
    t.on_departure &&
    (t.booking_status === 'confirmed' || t.booking_status === 'completed') &&
    t.traveller_status === 'active' &&
    (stay.tier_id === null || stay.tier_id === undefined || t.tier_id === stay.tier_id)
  );
}

export async function loadFamilyLinks(db: Db, personIds: string[]): Promise<FamilyLink[]> {
  if (personIds.length === 0) return [];
  return db.query<FamilyLink & Row>(
    `SELECT person_id, related_person_id, relation FROM person_relation
     WHERE relation = ANY($1::text[]) AND person_id = ANY($2::uuid[]) AND related_person_id = ANY($2::uuid[])
     ORDER BY person_id, related_person_id, relation`,
    [FAMILY_RELATIONS, personIds],
  );
}

export async function loadShareRequests(db: Db, departureId: string): Promise<Row[]> {
  return db.query('SELECT * FROM room_share_request WHERE departure_id = $1 ORDER BY created_at, id', [departureId]);
}

/** Rooms held for the stay by size, or null when no inventory is recorded for it (nothing to compare with). */
export async function loadHeld(db: Db, stayId: string): Promise<Record<number, number> | null> {
  const rows = await db.query('SELECT room_capacity, rooms_count - rooms_released AS held FROM departure_room_inventory WHERE stay_id = $1', [stayId]);
  if (rows.length === 0) return null;
  return Object.fromEntries(rows.map((r) => [r.room_capacity as number, r.held as number]));
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Rooms as people read them: by their place on the board, then by label with numbers in numeric order (QUAD-2 before QUAD-10). */
export function byRoomOrder(a: Row, b: Row): number {
  return a.sort_order - b.sort_order || collator.compare(a.label, b.label) || (a.id < b.id ? -1 : 1);
}

export function byLabel(a: Row, b: Row): number {
  return collator.compare(a.label, b.label) || (a.id < b.id ? -1 : 1);
}

export async function loadRooms(db: Db, planId: string): Promise<Row[]> {
  return (await db.query('SELECT * FROM room WHERE plan_id = $1', [planId])).sort(byRoomOrder);
}

export async function loadAssignments(db: Db, planId: string): Promise<Row[]> {
  return db.query(
    `SELECT ra.*, u.full_name AS override_by_name FROM room_assignment ra LEFT JOIN app_user u ON u.id = ra.override_by
     WHERE ra.plan_id = $1 ORDER BY ra.created_at, ra.id`,
    [planId],
  );
}

/** Everything the rules need about one plan, read once. */
export interface PlanState extends PlanRef {
  rooms: Row[];
  assignments: Row[];
  /** Every traveller of the departure (and anyone still placed), by id. */
  travellers: Map<string, TravellerRow>;
  /** The travellers to room on this stay, in board order. */
  eligible: TravellerRow[];
  eligibleIds: Set<string>;
  links: FamilyLink[];
  requests: Row[];
  held: Record<number, number> | null;
}

export async function loadPlanState(db: Db, ref: PlanRef): Promise<PlanState> {
  const travellers = await loadTravellers(db, ref.departure.id, [ref.plan.id]);
  const eligible = travellers.filter((t) => isEligible(t, ref.stay));
  return {
    ...ref,
    rooms: await loadRooms(db, ref.plan.id),
    assignments: await loadAssignments(db, ref.plan.id),
    travellers: new Map(travellers.map((t) => [t.traveller_id, t])),
    eligible,
    eligibleIds: new Set(eligible.map((t) => t.traveller_id)),
    links: await loadFamilyLinks(db, [...new Set(travellers.map((t) => t.person_id))]),
    requests: await loadShareRequests(db, ref.departure.id),
    held: await loadHeld(db, ref.stay.id),
  };
}

export function fullName(t: Pick<TravellerRow, 'first_name' | 'last_name'>): string {
  return `${t.first_name} ${t.last_name}`.trim();
}

export function fullNameAr(t: Pick<TravellerRow, 'first_name_ar' | 'last_name_ar'>): string | null {
  const name = `${t.first_name_ar ?? ''} ${t.last_name_ar ?? ''}`.trim();
  return name === '' ? null : name;
}

/** A traveller as the rules see them on this stay. `assignment` carries the overrides of their placement, if any. */
export function toOccupant(state: Pick<PlanState, 'stay' | 'eligibleIds'>, t: TravellerRow, assignment?: Row | null): RuleOccupant {
  return {
    traveller_id: t.traveller_id,
    person_id: t.person_id,
    booking_id: t.booking_id,
    name: fullName(t),
    sex: t.sex,
    age: ageOn(t.birth_date, state.stay.check_in),
    pax_type: t.pax_type,
    occupancy: t.occupancy,
    uses_bed: usesBed(t.pax_type),
    overrides: (assignment?.override_codes as string[] | null | undefined) ?? [],
    gone: !state.eligibleIds.has(t.traveller_id),
  };
}

export function toRuleRoom(room: Row): RuleRoom {
  return { id: room.id, capacity: room.capacity, gender_tag: (room.gender_tag as RoomGenderTag | null) ?? null, gender_tag_auto: room.gender_tag_auto !== false };
}

function pairs(requests: Row[], kind: string): Pair[] {
  return requests.filter((r) => r.kind === kind).map((r) => [r.traveller_id as string, r.with_traveller_id as string] as const);
}

export function ruleContext(state: Pick<PlanState, 'links' | 'requests'>): RuleContext {
  return { familyLinks: state.links, apart: pairs(state.requests, 'apart') };
}

export function togetherPairs(state: Pick<PlanState, 'requests'>): Pair[] {
  return pairs(state.requests, 'together');
}

/** The occupants of each room as the rules see them, by room id (rooms without anyone have an empty list). */
export function occupantsByRoom(state: PlanState): Map<string, RuleOccupant[]> {
  const out = new Map<string, RuleOccupant[]>(state.rooms.map((r) => [r.id as string, []]));
  for (const a of state.assignments) {
    const t = state.travellers.get(a.booking_traveller_id);
    if (t) out.get(a.room_id)?.push(toOccupant(state, t, a));
  }
  return out;
}

export function unplacedTravellers(state: PlanState): TravellerRow[] {
  const placed = new Set(state.assignments.map((a) => a.booking_traveller_id as string));
  return state.eligible.filter((t) => !placed.has(t.traveller_id));
}

export function planInput(state: PlanState): PlanInput {
  const occupants = occupantsByRoom(state);
  return {
    rooms: state.rooms.map((room) => ({ room: toRuleRoom(room), occupants: occupants.get(room.id) ?? [] })),
    unplaced: unplacedTravellers(state).map((t) => t.traveller_id),
    together: togetherPairs(state),
    held: state.held,
    inventoryOverridden: Boolean(state.plan.inventory_override_reason),
  };
}

/**
 * Keeps the tags the server owns in step with the occupants (M, F, FAMILY, MIXED, or empty for an empty room),
 * in the database and in `state`. Tags chosen by a person are left alone.
 */
export async function refreshAutoTags(db: Db, state: PlanState, roomIds?: Iterable<string>): Promise<void> {
  const occupants = occupantsByRoom(state);
  const context = ruleContext(state);
  const wanted = roomIds ? new Set(roomIds) : null;
  for (const room of state.rooms) {
    if (room.gender_tag_auto === false || (wanted && !wanted.has(room.id))) continue;
    const tag = deriveGenderTag(occupants.get(room.id) ?? [], context);
    if (tag !== (room.gender_tag ?? null)) {
      await db.exec('UPDATE room SET gender_tag = $2 WHERE id = $1', [room.id, tag]);
      room.gender_tag = tag;
    }
  }
}

const LABEL_PREFIX: Record<number, string> = { 1: 'SGL', 2: 'DBL', 3: 'TPL', 4: 'QUAD', 5: 'QUINT', 6: 'SEXT' };

/** The next free labels for rooms of one size, as hotels write them: DBL-01, DBL-02, QUAD-01… */
export function nextLabels(taken: Iterable<string>, capacity: number, count: number, base?: string): string[] {
  const used = new Set([...taken].map((l) => l.toLowerCase()));
  const prefix = base ?? LABEL_PREFIX[capacity] ?? `R${capacity}`;
  const out: string[] = [];
  for (let n = 1; out.length < count; n += 1) {
    const label = `${prefix}-${String(n).padStart(2, '0')}`;
    if (!used.has(label.toLowerCase())) {
      used.add(label.toLowerCase());
      out.push(label);
    }
  }
  return out;
}
