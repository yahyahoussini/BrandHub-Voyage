// The automatic proposal, as a pure function: travellers and rooms in, rooms to fill or create out, each with the
// reason it was made. No database, no clock, no randomness: the same input always gives the same proposal.
//
// Order of work
//   1. Groups: a share group written on a file; a family inside a file (children with their adults); two groups
//      joined by a wish to be together; everyone else alone.
//   2. Travellers whose group is already partly placed join it when the room takes them.
//   3. Families of men and women get rooms of their own, of the size bought: whole when they fit, split when they
//      are larger than the size bought (children stay with a parent, spouses together where possible).
//      A family found from the person records that does not fill the size it bought is roomed like everyone else:
//      its men with the men, its women and young children with the women. A share group or a wish stays together.
//   4. Men, then women, size by size: rooms are filled to the size bought, files and former room-mates kept together
//      where that does not cost a room, never against a wish to be apart. Whoever is left over stays in a
//      part-filled room of the size bought.
// Every placement goes through placementProblems: the proposal never needs an override.
import { familyGroups, isAdult, isChild, isOfAge, mixedSexOffenders, type Pair, placementProblems, type RuleContext, type RuleOccupant, type Sex, sizeName } from './rules';

export interface EngineTraveller extends RuleOccupant {
  booking_ref: string;
  share_group: string | null;
}

export interface EngineRoom {
  id: string;
  label: string;
  capacity: number;
  gender_tag: 'M' | 'F' | 'FAMILY' | 'MIXED' | null;
  gender_tag_auto: boolean;
  frozen: boolean;
  /** The travellers the plan already has in the room, whether they still travel or not. */
  occupant_ids: string[];
}

export interface EngineInput {
  /** Everyone to room on the stay, placed or not, in board order, plus anyone a room still holds (`gone`). */
  travellers: EngineTraveller[];
  /** The rooms of the draft, in board order. */
  rooms: EngineRoom[];
  context: RuleContext;
  /** Pairs of travellers who asked to share. */
  together: readonly Pair[];
  /** Pairs of persons (person ids) who shared a room on a list issued before. */
  history: readonly Pair[];
  /** Rooms held by size; null when the stay has no inventory recorded. */
  held: Readonly<Record<number, number>> | null;
}

export type ProposalFlag = 'family_split' | 'group_split' | 'underfilled' | 'size_substituted' | 'inventory_exceeded';

export interface ProposedRoom {
  /** An existing room the proposal adds travellers to; null for a room to create. */
  room_id: string | null;
  capacity: number;
  /** The travellers added by the proposal, in the order to place them. */
  traveller_ids: string[];
  reason: string;
  flags: ProposalFlag[];
}

export type UnplacedCode = 'sex_unknown' | 'child_without_family' | 'mixed_group' | 'no_room_fits';

export interface ProposalUnplaced {
  traveller_id: string;
  code: UnplacedCode;
  reason: string;
}

export interface Proposal {
  rooms: ProposedRoom[];
  unplaced: ProposalUnplaced[];
}

interface Unit {
  members: EngineTraveller[];
  kind: 'share_group' | 'family' | 'single';
  /** Asked for by the travellers (share group, wish to be together): the unit is not taken apart to fill rooms. */
  explicit: boolean;
  /** Made of two groups joined by a wish. */
  joined: boolean;
}

interface WorkRoom {
  id: string | null;
  /** Unique inside one run, also for rooms to create. */
  key: string;
  label: string | null;
  capacity: number;
  gender_tag: EngineRoom['gender_tag'];
  gender_tag_auto: boolean;
  frozen: boolean;
  occupants: EngineTraveller[];
  added: EngineTraveller[];
  reasons: string[];
  /** The groups kept together in a men's or women's room, told once after the room's reason. */
  kept: string[];
  /** Remarks on the room itself (size substituted, beds free), told after the reasons. */
  notes: string[];
  flags: Set<ProposalFlag>;
  /** A room made for one family: the men's and women's rooms do not fill its free beds. */
  reserved: boolean;
}

const MAX_ROOM = 6;

const beds = (list: readonly RuleOccupant[]): number => list.filter((m) => !m.gone && m.uses_bed).length;
const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The size a group is roomed in: the size most of its bed-users bought; the larger one on a tie. */
export function wantedSize(members: readonly RuleOccupant[]): number {
  const counts = new Map<number, number>();
  for (const m of members) {
    if (m.uses_bed && m.occupancy >= 1 && m.occupancy <= MAX_ROOM) counts.set(m.occupancy, (counts.get(m.occupancy) ?? 0) + 1);
  }
  let best = 0;
  let votes = 0;
  for (const [size, count] of counts) {
    if (count > votes || (count === votes && size > best)) {
      best = size;
      votes = count;
    }
  }
  return best > 0 ? best : Math.min(MAX_ROOM, Math.max(1, beds(members)));
}

function fileOf(members: readonly EngineTraveller[]): string {
  const refs = [...new Set(members.map((m) => m.booking_ref))];
  return refs.length === 1 ? `file ${refs[0]}` : `files ${refs.join(', ')}`;
}

function unitName(unit: Unit): string {
  const first = unit.members[0] as EngineTraveller;
  if (unit.joined) return `travellers of ${fileOf(unit.members)} who asked to share`;
  if (unit.kind === 'share_group') return `share group ${first.share_group ?? ''} of ${fileOf(unit.members)}`.replace('  ', ' ');
  if (unit.kind === 'family') return `family on ${fileOf(unit.members)}`;
  return `${first.name ?? 'traveller'} (${fileOf(unit.members)})`;
}

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function propose(input: EngineInput): Proposal {
  const { context } = input;
  const links = context.familyLinks;
  const order = new Map(input.travellers.map((t, i) => [t.traveller_id, i]));
  const byId = new Map(input.travellers.map((t) => [t.traveller_id, t]));
  const first = (members: readonly EngineTraveller[]): number => Math.min(...members.map((m) => order.get(m.traveller_id) ?? 0));
  const inOrder = (members: EngineTraveller[]): EngineTraveller[] => [...members].sort((a, b) => (order.get(a.traveller_id) ?? 0) - (order.get(b.traveller_id) ?? 0));

  const rooms: WorkRoom[] = input.rooms.map((r) => ({
    id: r.id,
    key: r.id,
    label: r.label,
    capacity: r.capacity,
    gender_tag: r.gender_tag,
    gender_tag_auto: r.gender_tag_auto,
    frozen: r.frozen,
    occupants: r.occupant_ids.flatMap((id) => byId.get(id) ?? []),
    added: [],
    reasons: [],
    kept: [],
    notes: [],
    flags: new Set<ProposalFlag>(),
    reserved: false,
  }));
  const roomOf = new Map<string, WorkRoom>();
  for (const room of rooms) for (const o of room.occupants) roomOf.set(o.traveller_id, room);

  const unplaced: ProposalUnplaced[] = [];
  const leave = (members: readonly EngineTraveller[], code: UnplacedCode, reason: string): void => {
    for (const m of members) unplaced.push({ traveller_id: m.traveller_id, code, reason });
  };

  // ── Rooms ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const fits = (room: WorkRoom, members: readonly EngineTraveller[]): boolean => {
    const after = [...room.occupants, ...members];
    if (beds(after) > room.capacity) return false;
    const rule = { id: room.key, capacity: room.capacity, gender_tag: room.gender_tag, gender_tag_auto: room.gender_tag_auto };
    return members.every((m) => {
      const check = placementProblems(rule, after, m.traveller_id, context);
      return check.hard.length === 0 && check.needsOverride.length === 0;
    });
  };
  /** Why a group cannot be roomed even alone in a room of this size. */
  const obstacle = (members: readonly EngineTraveller[], capacity: number): string => {
    if (beds(members) > capacity) return `${beds(members)} beds are needed and a ${sizeName(capacity)} has ${capacity}`;
    const rule = { id: 'probe', capacity, gender_tag: null, gender_tag_auto: true };
    for (const m of members) {
      const check = placementProblems(rule, members, m.traveller_id, context);
      const found = check.hard[0] ?? check.needsOverride[0];
      if (found) return found.message;
    }
    return 'no room takes them without breaking a rule';
  };
  const put = (room: WorkRoom, members: readonly EngineTraveller[], reason: string): void => {
    for (const m of members) {
      room.occupants.push(m);
      room.added.push(m);
      roomOf.set(m.traveller_id, room);
    }
    if (!room.reasons.includes(reason)) room.reasons.push(reason);
  };

  const used: Record<number, number> = {};
  for (const room of rooms) if (room.occupants.some((o) => !o.gone)) used[room.capacity] = (used[room.capacity] ?? 0) + 1;
  const left = (capacity: number): number => (input.held ? (input.held[capacity] ?? 0) - (used[capacity] ?? 0) : Number.POSITIVE_INFINITY);
  let created = 0;

  /**
   * An empty room for a group that wants size `wanted`: an empty room of the draft first, then a new one of that
   * size while the hotel still holds one, then the nearest size still held, and only then a room beyond the rooms held.
   */
  const open = (members: readonly EngineTraveller[], wanted: number): WorkRoom | null => {
    const need = beds(members);
    const reuse = (capacity: number): WorkRoom | null => rooms.find((r) => !r.frozen && r.capacity === capacity && r.occupants.length === 0 && fits(r, members)) ?? null;
    const make = (capacity: number, ...flags: ProposalFlag[]): WorkRoom => {
      created += 1;
      const room: WorkRoom = { id: null, key: `new-${created}`, label: null, capacity, gender_tag: null, gender_tag_auto: true, frozen: false, occupants: [], added: [], reasons: [], kept: [], notes: [], flags: new Set(flags), reserved: false };
      rooms.push(room);
      return room;
    };
    const take = (room: WorkRoom): WorkRoom => {
      used[room.capacity] = (used[room.capacity] ?? 0) + 1;
      return room;
    };
    if (need > wanted) return null;
    const own = reuse(wanted);
    if (own) return take(own);
    const probe: WorkRoom = { id: null, key: 'probe', label: null, capacity: wanted, gender_tag: null, gender_tag_auto: true, frozen: false, occupants: [], added: [], reasons: [], kept: [], notes: [], flags: new Set(), reserved: false };
    if (!fits(probe, members)) return null;
    if (left(wanted) > 0) return take(make(wanted));
    const sizes = [1, 2, 3, 4, 5, 6];
    const larger = sizes.filter((s) => s > wanted && left(s) > 0)[0];
    const smaller = sizes.filter((s) => s < wanted && s >= need && left(s) > 0).pop();
    const other = larger ?? smaller;
    if (other !== undefined) {
      const room = reuse(other) ?? make(other);
      room.flags.add('size_substituted');
      room.notes.push(`No ${sizeName(wanted)} is left in the rooms held: a ${sizeName(other)} is used`);
      return take(room);
    }
    const room = make(wanted, 'inventory_exceeded');
    room.notes.push(`No room of a fitting size is left in the rooms held: one more ${sizeName(wanted)} is needed`);
    return take(room);
  };

  // ── 1. Groups ─────────────────────────────────────────────────────────────────────────────────────────────────
  const known = input.travellers.filter((t) => !t.gone);
  const waiting = known.filter((t) => !roomOf.has(t.traveller_id));
  leave(
    waiting.filter((t) => t.sex === null),
    'sex_unknown',
    'Sex is not recorded: complete the person record',
  );
  const people = known.filter((t) => t.sex !== null);

  let units: Unit[] = [];
  const byBooking = new Map<string, EngineTraveller[]>();
  for (const t of people) byBooking.set(t.booking_id, [...(byBooking.get(t.booking_id) ?? []), t]);
  for (const members of byBooking.values()) {
    const shared = new Map<string, EngineTraveller[]>();
    const rest: EngineTraveller[] = [];
    for (const m of members) {
      if (m.share_group) shared.set(m.share_group, [...(shared.get(m.share_group) ?? []), m]);
      else rest.push(m);
    }
    for (const group of shared.values()) units.push({ members: group, kind: group.length > 1 ? 'share_group' : 'single', explicit: group.length > 1, joined: false });
    const groups = familyGroups(rest, links);
    const families = new Map<number, EngineTraveller[]>();
    for (const m of rest) {
      const g = groups.get(m.traveller_id) as number;
      families.set(g, [...(families.get(g) ?? []), m]);
    }
    for (const family of families.values()) units.push({ members: family, kind: family.length > 1 ? 'family' : 'single', explicit: false, joined: false });
  }

  const apart = new Set(context.apart.map(([a, b]) => pairKey(a, b)));
  const hasApart = (members: readonly EngineTraveller[]): boolean => members.some((a, i) => members.slice(i + 1).some((b) => apart.has(pairKey(a.traveller_id, b.traveller_id))));
  const wishes = input.together
    .filter(([a, b]) => order.has(a) && order.has(b))
    .map(([a, b]) => ((order.get(a) as number) <= (order.get(b) as number) ? ([a, b] as const) : ([b, a] as const)))
    .sort((x, y) => (order.get(x[0]) as number) - (order.get(y[0]) as number) || (order.get(x[1]) as number) - (order.get(y[1]) as number));
  for (const [a, b] of wishes) {
    const ua = units.find((u) => u.members.some((m) => m.traveller_id === a));
    const ub = units.find((u) => u.members.some((m) => m.traveller_id === b));
    if (!ua || !ub || ua === ub) continue;
    const members = inOrder([...ua.members, ...ub.members]);
    // A wish joins two groups only when one room can take them all without breaking a rule.
    if (hasApart(members) || beds(members) > MAX_ROOM || mixedSexOffenders(members, links).length > 0) continue;
    const kind = ua.kind === 'family' && ub.kind === 'family' && new Set(familyGroups(members, links).values()).size === 1 ? 'family' : 'share_group';
    units = units.filter((u) => u !== ua && u !== ub);
    units.push({ members, kind, explicit: true, joined: true });
  }
  units.sort((x, y) => first(x.members) - first(y.members));

  // ── 2. Travellers whose group is already partly placed ────────────────────────────────────────────────────────
  const toPlace: Unit[] = [];
  for (const unit of units) {
    const rest = unit.members.filter((m) => !roomOf.has(m.traveller_id));
    if (rest.length === 0) continue;
    if (rest.length < unit.members.length) {
      const anchors = [...new Set(unit.members.flatMap((m) => roomOf.get(m.traveller_id) ?? []))];
      const anchor = anchors.length === 1 ? (anchors[0] as WorkRoom) : null;
      if (anchor && !anchor.frozen && fits(anchor, rest)) {
        put(anchor, rest, `${capitalise(rest.map((m) => m.name ?? 'a traveller').join(', '))} joined the rest of the ${unit.kind === 'family' ? 'family' : 'group'} in this room`);
        continue;
      }
      toPlace.push({ ...unit, members: rest, kind: rest.length > 1 ? unit.kind : 'single', explicit: unit.explicit && rest.length > 1 });
      continue;
    }
    toPlace.push(unit);
  }

  // ── 3. What each group becomes ────────────────────────────────────────────────────────────────────────────────
  interface Atom {
    members: EngineTraveller[];
    /** Why these travellers are kept together, for the room's reason; null for a traveller alone. */
    note: string | null;
    split: boolean;
  }
  const pools = new Map<string, { sex: Sex; size: number; atoms: Atom[] }>();
  const toPool = (members: EngineTraveller[], size: number, note: string | null, split = false): void => {
    const ofAge = members.filter(isOfAge);
    const sex = ((ofAge[0] ?? members[0]) as EngineTraveller).sex as Sex;
    const key = `${sex}${size}`;
    if (!pools.has(key)) pools.set(key, { sex, size, atoms: [] });
    pools.get(key)?.atoms.push({ members, note, split });
  };

  const spouses = (a: EngineTraveller, b: EngineTraveller): boolean =>
    links.some((l) => l.relation === 'spouse' && ((l.person_id === a.person_id && l.related_person_id === b.person_id) || (l.person_id === b.person_id && l.related_person_id === a.person_id)));
  const parentOf = (adult: EngineTraveller, child: EngineTraveller): boolean =>
    links.some(
      (l) => (l.relation === 'parent' && l.person_id === child.person_id && l.related_person_id === adult.person_id) || (l.relation === 'child' && l.person_id === adult.person_id && l.related_person_id === child.person_id),
    );

  /**
   * Parts of at most `size` beds for a group too large for one room: spouses together when the children still fit
   * next to a parent, otherwise each parent with some of the children. `stranded`: children no part could take.
   */
  const split = (members: EngineTraveller[], size: number): { parts: EngineTraveller[][]; stranded: EngineTraveller[] } => {
    const groups = familyGroups(members, links);
    const grown = members.filter((m) => !isChild(m));
    const children = members.filter(isChild);
    const arrange = (couplesTogether: boolean): { blocks: EngineTraveller[][]; stranded: EngineTraveller[] } => {
      const blocks: EngineTraveller[][] = [];
      const taken = new Set<string>();
      for (const a of grown) {
        if (taken.has(a.traveller_id)) continue;
        taken.add(a.traveller_id);
        const spouse = couplesTogether && size >= 2 ? grown.find((b) => !taken.has(b.traveller_id) && spouses(a, b)) : undefined;
        if (spouse) taken.add(spouse.traveller_id);
        blocks.push(spouse ? [a, spouse] : [a]);
      }
      const stranded: EngineTraveller[] = [];
      for (const child of children) {
        const candidates = blocks
          .map((block, index) => ({ block, index }))
          .filter(({ block }) => block.some((m) => isAdult(m) && groups.get(m.traveller_id) === groups.get(child.traveller_id)))
          .filter(({ block }) => beds(block) + (child.uses_bed ? 1 : 0) <= size)
          .map(({ block, index }) => ({
            block,
            index,
            parent: block.some((m) => isAdult(m) && parentOf(m, child)) ? 0 : 1,
            mother: block.some((m) => isAdult(m) && m.sex === 'F' && parentOf(m, child)) ? 0 : 1,
          }))
          .sort((x, y) => x.parent - y.parent || beds(x.block) - beds(y.block) || x.mother - y.mother || x.index - y.index);
        const home = candidates[0];
        if (home) home.block.push(child);
        else stranded.push(child);
      }
      return { blocks, stranded };
    };
    let arrangement = arrange(true);
    if (arrangement.stranded.length > 0) {
      const apartCouples = arrange(false);
      if (apartCouples.stranded.length < arrangement.stranded.length) arrangement = apartCouples;
    }
    // First fit, largest block first: two blocks share a part only when a room would take them together.
    const parts: EngineTraveller[][] = [];
    const sorted = arrangement.blocks.map((block, index) => ({ block, index })).sort((x, y) => beds(y.block) - beds(x.block) || x.index - y.index);
    for (const { block } of sorted) {
      const probe = (part: EngineTraveller[]): WorkRoom => ({ id: null, key: 'probe', label: null, capacity: size, gender_tag: null, gender_tag_auto: true, frozen: false, occupants: part, added: [], reasons: [], kept: [], notes: [], flags: new Set(), reserved: false });
      const home = parts.find((part) => fits(probe(part), block));
      if (home) home.push(...block);
      else parts.push([...block]);
    }
    return { parts: parts.map(inOrder), stranded: arrangement.stranded };
  };

  /** A room of its own for one family (or one part of it). */
  const ownRoom = (members: EngineTraveller[], size: number, reason: string, ...flags: ProposalFlag[]): void => {
    const room = open(members, size);
    if (!room) {
      leave(members, 'no_room_fits', capitalise(obstacle(members, size)));
      return;
    }
    room.reserved = true;
    for (const flag of flags) room.flags.add(flag);
    if (beds(members) < room.capacity) room.flags.add('underfilled');
    put(room, members, reason);
  };

  for (const unit of toPlace) {
    // Children travel with an adult of their family: one who has none in the group is left for a person to place.
    const groups = familyGroups(unit.members, links);
    const alone = unit.members.filter((c) => isChild(c) && !unit.members.some((m) => m !== c && isAdult(m) && groups.get(m.traveller_id) === groups.get(c.traveller_id)));
    leave(alone, 'child_without_family', 'No adult of the family can be roomed with this child: record the relation on the person records, or place the child by hand with an override');
    const members = unit.members.filter((m) => !alone.includes(m));
    if (members.length === 0) continue;
    const name = unitName({ ...unit, members });
    if (mixedSexOffenders(members, links).length > 0) {
      leave(members, 'mixed_group', `${capitalise(name)} has men and women who are not recorded as one family: record the relation, or place them by hand`);
      continue;
    }
    if (hasApart(members)) {
      // Two travellers of one group asked to be apart: the group is not kept. Its children are left for a person to place.
      for (const m of members.filter((x) => !isChild(x))) toPool([m], wantedSize([m]), null);
      leave(members.filter(isChild), 'no_room_fits', `Travellers of ${name} asked to be apart: place the children by hand`);
      continue;
    }
    const size = wantedSize(members);
    const need = beds(members);
    const sexes = new Set(members.filter(isOfAge).map((m) => m.sex));
    const kept = members.length > 1 ? name : null;

    if (sexes.size <= 1) {
      if (need <= size) {
        toPool(members, size, kept);
        continue;
      }
      const { parts, stranded } = split(members, size);
      leave(stranded, 'no_room_fits', `No bed is left next to an adult of the family in a ${sizeName(size)}: the size bought is too small for ${name}`);
      for (const part of parts) toPool(part, size, `${name}, larger than the ${sizeName(size)} bought and split over ${parts.length} rooms`, true);
      continue;
    }

    // Men and women of one family.
    if (need > size) {
      const { parts, stranded } = split(members, size);
      leave(stranded, 'no_room_fits', `No bed is left next to an adult of the family in a ${sizeName(size)}: the size bought is too small for ${name}`);
      parts.forEach((part, i) => ownRoom(part, size, `${capitalise(name)} (${members.length} travellers) is larger than the ${sizeName(size)} bought: room ${i + 1} of ${parts.length}`, 'family_split'));
      continue;
    }
    if (need === size) {
      ownRoom(members, size, `${capitalise(name)}: ${members.length} travellers in the ${sizeName(size)} bought`);
      continue;
    }
    if (unit.explicit) {
      ownRoom(members, size, `${capitalise(name)}: kept together in the ${sizeName(size)} bought, ${size - need} bed${size - need > 1 ? 's' : ''} free`);
      continue;
    }
    // A family that does not fill the size it bought shares like everyone else: men with men, women with women.
    // Children under 12 go with the women of the family when there is an adult among them, otherwise with the men.
    const sides: Record<Sex, EngineTraveller[]> = { M: members.filter((m) => isOfAge(m) && m.sex === 'M'), F: members.filter((m) => isOfAge(m) && m.sex === 'F') };
    const young = members.filter((m) => !isOfAge(m));
    const carer: Sex | null = sides.F.some(isAdult) ? 'F' : sides.M.some(isAdult) ? 'M' : null;
    const cared = (side: EngineTraveller[]): boolean => !side.some(isChild) || side.some(isAdult);
    if ((young.some(isChild) && carer === null) || !cared(sides.M) || !cared(sides.F)) {
      ownRoom(members, size, `${capitalise(name)}: kept together in the ${sizeName(size)} bought, a child can only share with their own family`);
      continue;
    }
    if (carer) sides[carer] = inOrder([...sides[carer], ...young]);
    else for (const m of young) sides[m.sex as Sex].push(m);
    for (const side of [sides.M, sides.F]) {
      if (side.length > 0) toPool(inOrder(side), size, side.length > 1 ? `${name} (${side.length} travellers)` : null);
    }
  }

  // ── 4. Men's and women's rooms, size by size ──────────────────────────────────────────────────────────────────
  const shared = new Set(input.history.map(([a, b]) => pairKey(a, b)));
  const poolList = [...pools.values()].sort((x, y) => (x.sex === y.sex ? x.size - y.size : x.sex === 'M' ? -1 : 1));
  for (const pool of poolList) {
    const who = pool.sex === 'M' ? 'Men' : 'Women';
    const base = `${who} who bought a ${sizeName(pool.size)}`;
    const atoms = pool.atoms.sort((x, y) => first(x.members) - first(y.members));

    // Travellers who go well together: the same file, or a room shared before.
    const cluster = atoms.map((_, i) => i);
    const find = (i: number): number => {
      let root = i;
      while (cluster[root] !== root) root = cluster[root] as number;
      return root;
    };
    for (let i = 0; i < atoms.length; i += 1) {
      for (let j = i + 1; j < atoms.length; j += 1) {
        const a = atoms[i] as Atom;
        const b = atoms[j] as Atom;
        const sameFile = a.members.some((m) => b.members.some((n) => n.booking_id === m.booking_id));
        const before = a.members.some((m) => b.members.some((n) => shared.has(pairKey(m.person_id, n.person_id))));
        if (sameFile || before) cluster[find(j)] = find(i);
      }
    }
    const clusters = new Map<number, Atom[]>();
    atoms.forEach((atom, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), atom]));
    const all = (list: Atom[]): EngineTraveller[] => list.flatMap((atom) => atom.members);
    const ordered = [...clusters.values()].sort((x, y) => beds(all(y)) - beds(all(x)) || first(all(x)) - first(all(y)));

    const sexOf = (room: WorkRoom): string | null => {
      if (!room.gender_tag_auto && (room.gender_tag === 'M' || room.gender_tag === 'F')) return room.gender_tag;
      const present = room.occupants.filter((o) => !o.gone && isOfAge(o));
      return present.length > 0 && present.every((o) => o.sex === pool.sex) ? pool.sex : null;
    };
    const free = (room: WorkRoom): number => room.capacity - beds(room.occupants);
    const openRooms = rooms.filter((r) => !r.frozen && !r.reserved && r.capacity === pool.size && r.occupants.length > 0 && free(r) > 0 && sexOf(r) === pool.sex);
    const total = beds(all(atoms));
    const target = openRooms.length + Math.ceil(Math.max(0, total - openRooms.reduce((sum, r) => sum + free(r), 0)) / pool.size);
    const place = (room: WorkRoom, list: Atom[]): void => {
      for (const atom of list) {
        if (atom.split) room.flags.add('group_split');
        if (atom.note && !room.kept.includes(atom.note)) room.kept.push(atom.note);
        put(room, atom.members, base);
      }
    };

    // Whole groups first, in the tightest room that takes them, without opening more rooms than the beds need.
    const later: Atom[][] = [];
    for (const list of ordered) {
      const members = all(list);
      const home = openRooms.filter((r) => fits(r, members)).sort((x, y) => free(x) - free(y))[0];
      if (home) {
        place(home, list);
        continue;
      }
      const room = openRooms.length < target && beds(members) <= pool.size ? open(members, pool.size) : null;
      if (room) {
        openRooms.push(room);
        place(room, list);
      } else later.push(list);
    }
    // Then the groups that have to be shared out, traveller by traveller (kept groups stay whole), next to their own first.
    for (const list of later) {
      const mates = new Set(all(list).map((m) => m.traveller_id));
      for (const atom of [...list].sort((x, y) => beds(y.members) - beds(x.members) || first(x.members) - first(y.members))) {
        const near = (room: WorkRoom): number => room.occupants.filter((o) => mates.has(o.traveller_id)).length;
        const home = openRooms
          .map((room, index) => ({ room, index }))
          .filter(({ room }) => fits(room, atom.members))
          .sort((x, y) => near(y.room) - near(x.room) || free(x.room) - free(y.room) || x.index - y.index)[0];
        if (home) {
          place(home.room, [atom]);
          continue;
        }
        const room = open(atom.members, pool.size);
        if (room) {
          openRooms.push(room);
          place(room, [atom]);
        } else leave(atom.members, 'no_room_fits', capitalise(obstacle(atom.members, pool.size)));
      }
    }
    for (const room of openRooms) {
      if (room.added.length > 0 && free(room) > 0) {
        room.flags.add('underfilled');
        room.notes.push(`${beds(room.occupants)} of ${room.capacity} beds: left part-filled rather than upgraded or mixed`);
      }
    }
  }

  unplaced.sort((x, y) => (order.get(x.traveller_id) ?? 0) - (order.get(y.traveller_id) ?? 0));
  return {
    rooms: rooms
      .filter((room) => room.added.length > 0)
      .map((room) => {
        const last = room.reasons.length - 1;
        const reasons = room.reasons.map((reason, i) => (i === last && room.kept.length > 0 ? `${reason}; ${room.kept.join(', ')} kept together` : reason));
        return { room_id: room.id, capacity: room.capacity, traveller_ids: room.added.map((m) => m.traveller_id), reason: [...reasons, ...room.notes].join('. '), flags: [...room.flags].sort() };
      }),
    unplaced,
  };
}
