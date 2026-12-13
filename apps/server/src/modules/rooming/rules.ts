// The rooming rules, as pure functions: no database, no HTTP. Every endpoint and the suggestion engine go through
// checkRoom / checkPlan / placementProblems, so a rule is written once.
//
// Vocabulary
//   blocking        a placement that causes it is refused, unless the rule is overridable and the placement carries an override for it
//   warning         allowed; shown on the board
//   blocks_publish  the plan cannot be published while it stands
//   overridden      the violation still describes the room, but someone with the right accepted it, with a reason, for the travellers concerned
import type { PaxType, RoomGenderTag } from '@voyage/shared';

export type Sex = 'M' | 'F';

/** Men and women share a room freely below this age. */
export const MIXING_AGE = 12;
/** An adult who can be the family adult of a child. */
export const ADULT_AGE = 18;

export interface RuleOccupant {
  traveller_id: string;
  person_id: string;
  booking_id: string;
  /** Only used to word messages. */
  name?: string;
  sex: Sex | null;
  /** Whole years on the first night of the stay; null when the birth date is unknown. */
  age: number | null;
  pax_type: PaxType;
  /** The room size bought: 1 to 6, 0 = no bed. */
  occupancy: number;
  uses_bed: boolean;
  /** The rules knowingly overridden for this placement (room_assignment.override_codes); empty when there is no override. */
  overrides: readonly string[];
  /** No longer travels on this stay: cancelled, booking not confirmed any more, or moved to another tier. */
  gone?: boolean;
}

export interface RuleRoom {
  id: string;
  capacity: number;
  gender_tag: RoomGenderTag | null;
  /** true: the tag only describes the occupants. false: a person chose it and it limits who may enter. */
  gender_tag_auto: boolean;
}

/** One row of person_relation: related_person_id is the <relation> of person_id. Only family relations are passed in. */
export interface FamilyLink {
  person_id: string;
  related_person_id: string;
  relation: string;
}

export type Pair = readonly [string, string];

export interface RuleContext {
  familyLinks: readonly FamilyLink[];
  /** Pairs of travellers (booking_traveller ids) who asked not to share a room. */
  apart: readonly Pair[];
}

export const ROOM_VIOLATION_CODES = ['over_capacity', 'traveller_gone', 'sex_unknown', 'gender_tag', 'mixed_sex', 'child_without_family', 'apart_request', 'occupancy_mismatch', 'underfilled'] as const;
export const PLAN_VIOLATION_CODES = ['together_request', 'inventory_exceeded'] as const;
export type ViolationCode = (typeof ROOM_VIOLATION_CODES)[number] | (typeof PLAN_VIOLATION_CODES)[number];

export interface Violation {
  code: ViolationCode;
  level: 'blocking' | 'warning';
  overridable: boolean;
  overridden: boolean;
  blocks_publish: boolean;
  /** null for a plan-level violation. */
  room_id: string | null;
  /** The travellers concerned, whether or not they carry an override. */
  traveller_ids: string[];
  message: string;
  details?: Record<string, unknown>;
}

export const SIZE_NAMES: Record<number, string> = { 1: 'single', 2: 'double', 3: 'triple', 4: 'quad', 5: 'quint', 6: 'six-bed' };

export function sizeName(capacity: number): string {
  return SIZE_NAMES[capacity] ?? `${capacity}-bed`;
}

export function usesBed(paxType: PaxType): boolean {
  return paxType !== 'child_no_bed' && paxType !== 'infant';
}

/** Age in whole years on a given day; both dates are 'YYYY-MM-DD'. */
export function ageOn(birthDate: string | null | undefined, onDate: string): number | null {
  if (!birthDate) return null;
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [oy, om, od] = onDate.split('-').map(Number) as [number, number, number];
  if (![by, bm, bd, oy, om, od].every(Number.isFinite)) return null;
  const age = oy - by - (om < bm || (om === bm && od < bd) ? 1 : 0);
  return age < 0 ? 0 : age;
}

/** Counts for the rule on men and women: 12 or more. Without a birth date, the fare type decides. */
export function isOfAge(o: Pick<RuleOccupant, 'age' | 'pax_type'>): boolean {
  return o.age !== null ? o.age >= MIXING_AGE : o.pax_type === 'adult';
}

/** Sold as a child or an infant: must sleep in a room with an adult of their family. */
export function isChild(o: Pick<RuleOccupant, 'pax_type'>): boolean {
  return o.pax_type !== 'adult';
}

/** Can be the family adult of a child. */
export function isAdult(o: Pick<RuleOccupant, 'age' | 'pax_type'>): boolean {
  return o.pax_type === 'adult' && (o.age === null || o.age >= ADULT_AGE);
}

/**
 * Family groups among a set of travellers: two travellers are in the same group when a chain of family links
 * joins them through people of the set only. Returns the group number of each traveller.
 */
export function familyGroups(members: ReadonlyArray<Pick<RuleOccupant, 'traveller_id' | 'person_id'>>, links: readonly FamilyLink[]): Map<string, number> {
  const parent = members.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root] as number;
    while (parent[i] !== root) {
      const next = parent[i] as number;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const byPerson = new Map<string, number[]>();
  members.forEach((m, i) => {
    const list = byPerson.get(m.person_id);
    if (list) {
      // The same person booked twice is one person.
      union(list[0] as number, i);
      list.push(i);
    } else byPerson.set(m.person_id, [i]);
  });
  for (const link of links) {
    const a = byPerson.get(link.person_id);
    const b = byPerson.get(link.related_person_id);
    if (a && b) union(a[0] as number, b[0] as number);
  }
  const out = new Map<string, number>();
  members.forEach((m, i) => out.set(m.traveller_id, find(i)));
  return out;
}

function names(list: ReadonlyArray<RuleOccupant>): string {
  return list.map((o) => o.name ?? o.traveller_id).join(', ');
}

/** Relations that let a man and a woman share a room: spouses and mahram (close blood relatives, or recorded as such). */
const MAHRAM_RELATIONS = new Set(['spouse', 'parent', 'child', 'sibling', 'grandparent', 'grandchild', 'mahram']);
const LINEAGE_RELATIONS = new Set(['parent', 'child', 'grandparent', 'grandchild']);

const personPair = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * The pairs of persons who may share a room although one is a man and the other a woman: spouses, the close blood
 * relatives above, and the in-laws who are mahram (a spouse's parent or grandparent, a child's or grandchild's
 * spouse). Not by chain: a brother-in-law and a sister-in-law are one family for keeping a group together, but not
 * mahram, so they do not share a room.
 */
export function mahramPairs(links: readonly FamilyLink[]): Set<string> {
  const pairs = new Set<string>();
  const spouses = new Map<string, Set<string>>();
  const lineage = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, a: string, b: string) => {
    (map.get(a) ?? map.set(a, new Set()).get(a))?.add(b);
    (map.get(b) ?? map.set(b, new Set()).get(b))?.add(a);
  };
  for (const link of links) {
    if (link.person_id === link.related_person_id) continue;
    if (MAHRAM_RELATIONS.has(link.relation)) pairs.add(personPair(link.person_id, link.related_person_id));
    if (link.relation === 'spouse') add(spouses, link.person_id, link.related_person_id);
    if (LINEAGE_RELATIONS.has(link.relation)) add(lineage, link.person_id, link.related_person_id);
  }
  // Brothers and sisters: a sister of my brother is my sister, and two children of one parent are siblings, even
  // when only some of those links were recorded. A link reads "related_person_id is <relation> of person_id".
  const sibling = new Map<string, string>();
  const root = (x: string): string => {
    let r = x;
    while (sibling.has(r) && sibling.get(r) !== r) r = sibling.get(r) as string;
    return r;
  };
  const join = (a: string, b: string) => {
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) sibling.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  const childrenOf = new Map<string, string[]>();
  for (const link of links) {
    if (link.relation === 'sibling') join(link.person_id, link.related_person_id);
    const [parent, child] = link.relation === 'child' ? [link.person_id, link.related_person_id] : link.relation === 'parent' ? [link.related_person_id, link.person_id] : [null, null];
    if (parent && child && parent !== child) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), child]);
  }
  for (const children of childrenOf.values()) for (const child of children.slice(1)) join(children[0] as string, child);
  const bySiblings = new Map<string, string[]>();
  for (const person of new Set(links.flatMap((l) => [l.person_id, l.related_person_id]))) {
    const r = root(person);
    bySiblings.set(r, [...(bySiblings.get(r) ?? []), person]);
  }
  for (const group of bySiblings.values()) {
    for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) pairs.add(personPair(group[i] as string, group[j] as string));
  }

  for (const [person, partners] of spouses) {
    for (const partner of partners) {
      for (const relative of lineage.get(partner) ?? []) if (relative !== person) pairs.add(personPair(person, relative));
    }
  }
  return pairs;
}

/** Two travellers of 12 or more, a man and a woman, who are neither the same person nor spouses or mahram. */
function clash(a: RuleOccupant, b: RuleOccupant, mahram: Set<string>): boolean {
  if (a.sex === null || b.sex === null || a.sex === b.sex || !isOfAge(a) || !isOfAge(b)) return false;
  return a.person_id !== b.person_id && !mahram.has(personPair(a.person_id, b.person_id));
}

/** Men and women of 12 or more who share the room with someone of the other sex who is not their spouse or mahram. */
export function mixedSexOffenders<T extends RuleOccupant>(present: readonly T[], links: readonly FamilyLink[]): T[] {
  const mahram = mahramPairs(links);
  return present.filter((o) => present.some((p) => clash(o, p, mahram)));
}

/** Occupants of a room tagged FAMILY who are not part of its family (the largest family group; the first one on a tie). */
function outsideTheFamily(present: readonly RuleOccupant[], groups: Map<string, number>): RuleOccupant[] {
  const sizes = new Map<number, number>();
  for (const o of present) {
    const g = groups.get(o.traveller_id) as number;
    sizes.set(g, (sizes.get(g) ?? 0) + 1);
  }
  let family = -1;
  let best = 0;
  for (const o of present) {
    const g = groups.get(o.traveller_id) as number;
    const size = sizes.get(g) as number;
    if (size > best) {
      best = size;
      family = g;
    }
  }
  return present.filter((o) => groups.get(o.traveller_id) !== family);
}

/**
 * Every rule that can be judged by looking at one room. `occupants` is everyone the plan puts in the room.
 * Travellers who no longer travel are reported (`traveller_gone`) and left out of the other rules.
 */
export function checkRoom(room: RuleRoom, occupants: readonly RuleOccupant[], context: RuleContext): Violation[] {
  const out: Violation[] = [];
  const gone = occupants.filter((o) => o.gone);
  const present = occupants.filter((o) => !o.gone);
  const groups = familyGroups(present, context.familyLinks);
  const mahram = mahramPairs(context.familyLinks);
  const ids = (list: readonly RuleOccupant[]) => list.map((o) => o.traveller_id);
  const blocking = (code: ViolationCode, list: readonly RuleOccupant[], message: string, details?: Record<string, unknown>): Violation => ({
    code,
    level: 'blocking',
    overridable: false,
    overridden: false,
    blocks_publish: true,
    room_id: room.id,
    traveller_ids: ids(list),
    message,
    ...(details ? { details } : {}),
  });
  const overridable = (code: ViolationCode, level: 'blocking' | 'warning', list: readonly RuleOccupant[], overridden: boolean, message: string, details?: Record<string, unknown>): Violation => ({
    code,
    level,
    overridable: true,
    overridden,
    blocks_publish: !overridden,
    room_id: room.id,
    traveller_ids: ids(list),
    message,
    ...(details ? { details } : {}),
  });
  const accepted = (o: RuleOccupant, code: ViolationCode) => o.overrides.includes(code);

  // 1. Beds.
  const bedUsers = present.filter((o) => o.uses_bed);
  if (bedUsers.length > room.capacity) {
    out.push(blocking('over_capacity', bedUsers, `${bedUsers.length} travellers need a bed in a room of ${room.capacity}`, { bed_users: bedUsers.length, capacity: room.capacity }));
  }

  if (gone.length > 0) out.push(blocking('traveller_gone', gone, `No longer travelling on this stay: ${names(gone)}`));

  const unknown = present.filter((o) => o.sex === null);
  if (unknown.length > 0) out.push(blocking('sex_unknown', unknown, `Sex is not recorded for ${names(unknown)}: complete the person record`));

  // 7. A tag chosen by a person limits who may enter. Children under 12 follow their family whatever the tag.
  if (!room.gender_tag_auto && (room.gender_tag === 'M' || room.gender_tag === 'F')) {
    const wrong = present.filter((o) => o.sex !== null && o.sex !== room.gender_tag && isOfAge(o));
    if (wrong.length > 0) {
      out.push(blocking('gender_tag', wrong, `${names(wrong)} cannot be placed in a ${room.gender_tag === 'M' ? "men's" : "women's"} room`, { gender_tag: room.gender_tag }));
    }
  }
  if (!room.gender_tag_auto && room.gender_tag === 'FAMILY') {
    const outsiders = outsideTheFamily(present, groups);
    if (outsiders.length > 0) out.push(blocking('gender_tag', outsiders, `A family room takes one family: ${names(outsiders)} are not related to the others`, { gender_tag: 'FAMILY' }));
  }

  // 2. Men and women. Overridden when every man-woman pair outside one family has a placement that accepted it.
  const mixed = present.filter((o) => present.some((p) => clash(o, p, mahram)));
  if (mixed.length > 0) {
    const open = mixed.some((o) => !accepted(o, 'mixed_sex') && mixed.some((p) => !accepted(p, 'mixed_sex') && clash(o, p, mahram)));
    out.push(overridable('mixed_sex', 'blocking', mixed, !open, `Men and women who are neither spouses nor mahram share this room: ${names(mixed)}`));
  }

  // 3. Children sleep with an adult of their family.
  for (const child of present.filter(isChild)) {
    const group = groups.get(child.traveller_id);
    const hasFamilyAdult = present.some((o) => o !== child && isAdult(o) && groups.get(o.traveller_id) === group);
    if (!hasFamilyAdult) {
      out.push(overridable('child_without_family', 'blocking', [child], accepted(child, 'child_without_family'), `${child.name ?? 'A child'} has no adult of their family in this room`));
    }
  }

  // 4. Asked to be apart.
  const byId = new Map(present.map((o) => [o.traveller_id, o]));
  for (const [a, b] of context.apart) {
    const first = byId.get(a);
    const second = byId.get(b);
    if (first && second && first !== second) {
      out.push(overridable('apart_request', 'blocking', [first, second], accepted(first, 'apart_request') || accepted(second, 'apart_request'), `${names([first, second])} asked not to share a room`));
    }
  }

  // 5. The room size paid for.
  for (const o of bedUsers) {
    if (o.occupancy >= 1 && o.occupancy !== room.capacity) {
      out.push(
        overridable('occupancy_mismatch', 'warning', [o], accepted(o, 'occupancy_mismatch'), `${o.name ?? 'A traveller'} bought a ${sizeName(o.occupancy)} and is in a ${sizeName(room.capacity)}`, {
          bought: o.occupancy,
          capacity: room.capacity,
        }),
      );
    }
  }

  if (bedUsers.length > 0 && bedUsers.length < room.capacity) {
    const free = room.capacity - bedUsers.length;
    out.push({
      code: 'underfilled',
      level: 'warning',
      overridable: false,
      overridden: false,
      blocks_publish: false,
      room_id: room.id,
      traveller_ids: [],
      message: `${free} bed${free > 1 ? 's' : ''} free`,
      details: { free_beds: free },
    });
  }
  return out;
}

export interface PlacementCheck {
  /** Blocking violations no override lifts (beds, unknown sex, the room's own tag): the placement is refused. */
  hard: Violation[];
  /** Blocking violations a recorded override lifts: the placement is refused without one. */
  needsOverride: Violation[];
  /** Everything an override recorded with this placement covers: the ones above and the warnings that block publishing. */
  overridable: Violation[];
}

/**
 * What stands in the way of one traveller being in a room. `occupantsAfter` is the room with the traveller in it.
 * A placement cannot lean on the overrides of the people already there: only violations that concern the traveller
 * count, judged as if nobody in the room carried an override.
 */
export function placementProblems(room: RuleRoom, occupantsAfter: readonly RuleOccupant[], travellerId: string, context: RuleContext): PlacementCheck {
  const raw = checkRoom(
    room,
    occupantsAfter.map((o) => ({ ...o, overrides: [] })),
    context,
  );
  const mine = raw.filter((v) => v.traveller_ids.includes(travellerId));
  return {
    hard: mine.filter((v) => v.level === 'blocking' && !v.overridable),
    needsOverride: mine.filter((v) => v.level === 'blocking' && v.overridable),
    overridable: mine.filter((v) => v.overridable),
  };
}

/**
 * The tag that describes a room's occupants: M, F, FAMILY (men and women of one family), MIXED (mixed by override),
 * or null when it cannot be said. Children under 12 do not decide it while someone of 12 or more is in the room.
 */
export function deriveGenderTag(occupants: readonly RuleOccupant[], context: RuleContext): RoomGenderTag | null {
  const present = occupants.filter((o) => !o.gone);
  if (present.length === 0 || present.some((o) => o.sex === null)) return null;
  const ofAge = present.filter(isOfAge);
  const sexes = new Set((ofAge.length > 0 ? ofAge : present).map((o) => o.sex));
  if (sexes.size === 1) return [...sexes][0] as Sex;
  if (mixedSexOffenders(present, context.familyLinks).length > 0) return 'MIXED';
  // Boys and girls under 12 alone are a family room only when they are one family.
  return ofAge.length > 0 || new Set(familyGroups(present, context.familyLinks).values()).size === 1 ? 'FAMILY' : 'MIXED';
}

export interface PlanInput {
  rooms: ReadonlyArray<{ room: RuleRoom; occupants: readonly RuleOccupant[] }>;
  /** Travellers who should be roomed on this stay and are in no room. */
  unplaced: readonly string[];
  /** Pairs of travellers who asked to share a room. */
  together: readonly Pair[];
  /** Rooms held by size (rooms_count − rooms_released). null: the stay has no inventory recorded, nothing to compare with. */
  held: Readonly<Record<number, number>> | null;
  /** The plan carries an inventory override with its reason. */
  inventoryOverridden: boolean;
}

/** Rooms that have at least one traveller still travelling, counted by size. */
export function roomsUsedBySize(rooms: PlanInput['rooms']): Record<number, number> {
  const used: Record<number, number> = {};
  for (const { room, occupants } of rooms) {
    if (occupants.some((o) => !o.gone)) used[room.capacity] = (used[room.capacity] ?? 0) + 1;
  }
  return used;
}

/** The rules that need the whole plan: wishes to be together, and rooms used against rooms held. */
export function checkPlan(input: PlanInput): Violation[] {
  const out: Violation[] = [];
  const roomOf = new Map<string, string>();
  for (const { room, occupants } of input.rooms) for (const o of occupants) if (!o.gone) roomOf.set(o.traveller_id, room.id);
  const waiting = new Set(input.unplaced);

  for (const [a, b] of input.together) {
    const ra = roomOf.get(a);
    const rb = roomOf.get(b);
    // Nothing to say while neither is placed, or when one of them no longer travels.
    if ((!ra && !rb) || (!ra && !waiting.has(a)) || (!rb && !waiting.has(b)) || ra === rb) continue;
    out.push({
      code: 'together_request',
      level: 'warning',
      overridable: false,
      overridden: false,
      blocks_publish: false,
      room_id: null,
      traveller_ids: [a, b],
      message: ra && rb ? 'Two travellers who asked to share are in different rooms' : 'Two travellers asked to share and only one of them is placed',
    });
  }

  if (input.held) {
    const used = roomsUsedBySize(input.rooms);
    for (const capacity of Object.keys(used).map(Number).sort((x, y) => x - y)) {
      const count = used[capacity] as number;
      const held = input.held[capacity] ?? 0;
      if (count > held) {
        out.push({
          code: 'inventory_exceeded',
          level: 'warning',
          overridable: true,
          overridden: input.inventoryOverridden,
          blocks_publish: !input.inventoryOverridden,
          room_id: null,
          traveller_ids: [],
          message: `${count} ${sizeName(capacity)} room${count > 1 ? 's' : ''} used, ${held} held`,
          details: { capacity, used: count, held },
        });
      }
    }
  }
  return out;
}

export interface PlanEvaluation {
  /** Violations of each room, by room id (rooms without violations have an empty list). */
  byRoom: Map<string, Violation[]>;
  plan: Violation[];
  all: Violation[];
  /** What must be resolved or overridden before publishing. */
  blocking: Violation[];
}

export function evaluatePlan(input: PlanInput, context: RuleContext): PlanEvaluation {
  const byRoom = new Map<string, Violation[]>();
  const all: Violation[] = [];
  for (const { room, occupants } of input.rooms) {
    const found = checkRoom(room, occupants, context);
    byRoom.set(room.id, found);
    all.push(...found);
  }
  const plan = checkPlan(input);
  all.push(...plan);
  return { byRoom, plan, all, blocking: all.filter((v) => v.blocks_publish) };
}
