// The automatic proposal: the engine as a pure function, case by case, then the endpoint on a realistic departure.
import { beforeAll, describe, expect, it } from 'vitest';
import { type EngineRoom, type EngineTraveller, type Proposal, propose, wantedSize } from '../src/modules/rooming/engine';
import type { FamilyLink, Pair } from '../src/modules/rooming/rules';
import { bornYearsAgo } from './bookings.fixtures';
import { makeAgency, makeBooking, makeDeparture, type TestAgency, type TestDeparture } from './helpers';
import { addRooms, assign, auditActions, board, createPlan, ok, refusal, relate, roomMap, setInventory, shareRequest, solo } from './rooming.fixtures';

// ── The engine alone ────────────────────────────────────────────────────────────────────────────────────────────

/** A traveller named after their id: an adult man of 40 who bought a quad, alone on his file, unless said otherwise. */
function person(name: string, over: Partial<EngineTraveller> & { file?: string } = {}): EngineTraveller {
  const { file, ...rest } = over;
  return {
    traveller_id: name,
    person_id: `p-${name}`,
    booking_id: `b-${file ?? name}`,
    booking_ref: `BV-${file ?? name}`,
    name,
    sex: 'M',
    age: 40,
    pax_type: 'adult',
    occupancy: 4,
    uses_bed: true,
    overrides: [],
    share_group: null,
    ...rest,
  };
}
const woman = (name: string, over: Partial<EngineTraveller> & { file?: string } = {}) => person(name, { sex: 'F', ...over });

function link(a: EngineTraveller, b: EngineTraveller, relation = 'spouse', back = relation): FamilyLink[] {
  return [
    { person_id: a.person_id, related_person_id: b.person_id, relation },
    { person_id: b.person_id, related_person_id: a.person_id, relation: back },
  ];
}
/** `child` is the child of `parent`. */
const childOf = (parent: EngineTraveller, child: EngineTraveller) => link(parent, child, 'child', 'parent');

interface Options {
  rooms?: EngineRoom[];
  links?: FamilyLink[];
  apart?: Pair[];
  together?: Pair[];
  history?: Pair[];
  held?: Record<number, number> | null;
}
function run(travellers: EngineTraveller[], o: Options = {}): Proposal {
  return propose({ travellers, rooms: o.rooms ?? [], context: { familyLinks: o.links ?? [], apart: o.apart ?? [] }, together: o.together ?? [], history: o.history ?? [], held: o.held ?? null });
}
/** The proposal as [size, [names…]] per room, in the order the rooms are made. */
const shape = (p: Proposal) => p.rooms.map((r) => [r.capacity, r.traveller_ids]);
const room = (id: string, capacity: number, occupants: string[] = [], over: Partial<EngineRoom> = {}): EngineRoom => ({ id, label: id, capacity, gender_tag: null, gender_tag_auto: true, frozen: false, occupant_ids: occupants, ...over });

describe('engine: the size a group is roomed in', () => {
  it('is the size most bed-users bought, the larger on a tie, and ignores travellers without a bed', () => {
    expect(wantedSize([person('a', { occupancy: 2 }), person('b', { occupancy: 2 }), person('c', { occupancy: 4 })])).toBe(2);
    expect(wantedSize([person('a', { occupancy: 2 }), person('b', { occupancy: 4 })])).toBe(4);
    expect(wantedSize([person('a', { occupancy: 3 }), person('b', { occupancy: 0, uses_bed: false, pax_type: 'child_no_bed' })])).toBe(3);
  });
});

describe('engine: men and women', () => {
  it('fills rooms of the size bought four by four and leaves the rest together, part-filled', () => {
    const men = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((n) => person(n));
    const p = run(men);
    expect(shape(p)).toEqual([
      [4, ['m1', 'm2', 'm3', 'm4']],
      [4, ['m5', 'm6', 'm7']],
    ]);
    expect(p.rooms.map((r) => [r.room_id, r.flags, r.reason])).toEqual([
      [null, [], 'Men who bought a quad'],
      [null, ['underfilled'], 'Men who bought a quad. 3 of 4 beds: left part-filled rather than upgraded or mixed'],
    ]);
    expect(p.unplaced).toEqual([]);
  });

  it('never mixes: a man and a woman who are not family each get the size they bought', () => {
    const p = run([person('Hamid', { occupancy: 2 }), woman('Zahra', { occupancy: 2 })]);
    expect(shape(p)).toEqual([
      [2, ['Hamid']],
      [2, ['Zahra']],
    ]);
    expect(p.rooms.every((r) => r.flags.includes('underfilled'))).toBe(true);
  });

  it('rooms men first, then women, each sex size by size', () => {
    const p = run([woman('w4'), person('m4'), woman('w2', { occupancy: 2 }), person('m1', { occupancy: 1 })]);
    expect(shape(p)).toEqual([
      [1, ['m1']],
      [4, ['m4']],
      [2, ['w2']],
      [4, ['w4']],
    ]);
    expect(p.rooms[0]).toMatchObject({ reason: 'Men who bought a single', flags: [] });
  });

  it('never puts together two travellers who asked to be apart', () => {
    const p = run([person('a', { occupancy: 2 }), person('b', { occupancy: 2 })], { apart: [['b', 'a']] });
    expect(shape(p)).toEqual([
      [2, ['a']],
      [2, ['b']],
    ]);
    // Seven men, the second and third apart: the third opens the second room and the others fill the first.
    const men = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((n) => person(n));
    expect(shape(run(men, { apart: [['m2', 'm3']] }))).toEqual([
      [4, ['m1', 'm2', 'm4', 'm5']],
      [4, ['m3', 'm6', 'm7']],
    ]);
  });

  it('keeps a file together where that does not cost a room, and shares out the smallest group otherwise', () => {
    const people = [...['a1', 'a2', 'a3'].map((n) => person(n, { file: 'A' })), ...['b1', 'b2', 'b3'].map((n) => person(n, { file: 'B' })), ...['c1', 'c2'].map((n) => person(n, { file: 'C' }))];
    expect(shape(run(people))).toEqual([
      [4, ['a1', 'a2', 'a3', 'c1']],
      [4, ['b1', 'b2', 'b3', 'c2']],
    ]);
    // A file larger than the room is shared out, its travellers next to each other first.
    const big = ['d1', 'd2', 'd3', 'd4', 'd5'].map((n) => person(n, { file: 'D', occupancy: 2 }));
    expect(shape(run(big))).toEqual([
      [2, ['d1', 'd2']],
      [2, ['d3', 'd4']],
      [2, ['d5']],
    ]);
  });

  it('keeps together travellers who shared a room on a list issued before', () => {
    const men = ['a', 'b', 'c', 'd'].map((n) => person(n, { occupancy: 2 }));
    expect(shape(run(men))).toEqual([
      [2, ['a', 'b']],
      [2, ['c', 'd']],
    ]);
    expect(shape(run(men, { history: [['p-a', 'p-c']] }))).toEqual([
      [2, ['a', 'c']],
      [2, ['b', 'd']],
    ]);
  });

  it('gives the same proposal for the same input', () => {
    const people = [person('m1'), woman('w1'), person('m2', { occupancy: 2 }), woman('w2'), person('m3'), woman('w3', { occupancy: 1 })];
    expect(run(people)).toEqual(run(people));
  });
});

describe('engine: groups', () => {
  it('a couple who bought a double gets a double of their own', () => {
    const h = person('Driss', { file: 'F', occupancy: 2 });
    const w = woman('Naima', { file: 'F', occupancy: 2 });
    const p = run([h, w], { links: link(h, w) });
    expect(p.rooms).toEqual([{ room_id: null, capacity: 2, traveller_ids: ['Driss', 'Naima'], reason: 'Family on file BV-F: 2 travellers in the double bought', flags: [] }]);
  });

  it('a family of five with a child without bed fills the quad it bought', () => {
    const father = person('Youssef', { file: 'F' });
    const mother = woman('Amina', { file: 'F' });
    const kids = [woman('Lina', { file: 'F', age: 9, pax_type: 'child_with_bed' }), person('Adam', { file: 'F', age: 7, pax_type: 'child_with_bed' }), person('Ilyas', { file: 'F', age: 2, pax_type: 'child_no_bed', occupancy: 0, uses_bed: false })];
    const links = [...link(father, mother), ...kids.flatMap((k) => [...childOf(father, k), ...childOf(mother, k)])];
    const p = run([father, mother, ...kids], { links });
    expect(p.rooms).toEqual([{ room_id: null, capacity: 4, traveller_ids: ['Youssef', 'Amina', 'Lina', 'Adam', 'Ilyas'], reason: 'Family on file BV-F: 5 travellers in the quad bought', flags: [] }]);
  });

  it('a couple who bought a quad shares like everyone else: he with the men, she with the women', () => {
    const h = person('Driss', { file: 'F' });
    const w = woman('Naima', { file: 'F' });
    const others = [person('m1'), person('m2'), person('m3'), woman('w1'), woman('w2'), woman('w3')];
    const p = run([h, w, ...others], { links: link(h, w) });
    expect(shape(p)).toEqual([
      [4, ['Driss', 'm1', 'm2', 'm3']],
      [4, ['Naima', 'w1', 'w2', 'w3']],
    ]);
    expect(p.rooms.every((r) => r.flags.length === 0)).toBe(true);
  });

  it('young children follow their mother into the women’s room, and a father with his son of 15 goes to the men’s', () => {
    const father = person('Omar', { file: 'F' });
    const mother = woman('Sanae', { file: 'F' });
    const boy = person('Rayan', { file: 'F', age: 6, pax_type: 'child_with_bed' });
    const teen = person('Mehdi', { file: 'F', age: 15, pax_type: 'child_with_bed' });
    const links = [...link(father, mother), ...childOf(mother, boy), ...childOf(father, boy), ...childOf(father, teen), ...childOf(mother, teen)];
    const p = run([father, mother, boy, teen, woman('w1'), woman('w2')], { links: [...links], held: null });
    // Four beds in a quad bought by four: the family fills it and stays whole.
    expect(shape(p)[0]).toEqual([4, ['Omar', 'Sanae', 'Rayan', 'Mehdi']]);

    const quint = [father, mother, boy, teen].map((m) => ({ ...m, occupancy: 5 }));
    const shared = run([...quint, woman('w1', { occupancy: 5 }), person('m1', { occupancy: 5 })], { links });
    expect(shape(shared)).toEqual([
      [5, ['Omar', 'Mehdi', 'm1']],
      [5, ['Sanae', 'Rayan', 'w1']],
    ]);
    expect(shared.rooms[0]?.reason).toBe('Men who bought a quint; family on file BV-F (2 travellers) kept together. 3 of 5 beds: left part-filled rather than upgraded or mixed');
  });

  it('a mother with a son of 13 sold as a child stays in a room of their own: he can only share with his family', () => {
    const mother = woman('Sanae', { file: 'F' });
    const son = person('Mehdi', { file: 'F', age: 13, pax_type: 'child_with_bed' });
    const p = run([mother, son, woman('w1')], { links: childOf(mother, son) });
    expect(p.rooms).toEqual([
      { room_id: null, capacity: 4, traveller_ids: ['Sanae', 'Mehdi'], reason: 'Family on file BV-F: kept together in the quad bought, a child can only share with their own family', flags: ['underfilled'] },
      { room_id: null, capacity: 4, traveller_ids: ['w1'], reason: 'Women who bought a quad. 1 of 4 beds: left part-filled rather than upgraded or mixed', flags: ['underfilled'] },
    ]);
  });

  it('a share group written on the file stays in one room, even part-filled', () => {
    const h = person('Driss', { file: 'F', share_group: 'A' });
    const w = woman('Naima', { file: 'F', share_group: 'A' });
    const p = run([h, w, person('m1')], { links: link(h, w) });
    expect(p.rooms[0]).toEqual({ room_id: null, capacity: 4, traveller_ids: ['Driss', 'Naima'], reason: 'Share group A of file BV-F: kept together in the quad bought, 2 beds free', flags: ['underfilled'] });
    expect(shape(p)[1]).toEqual([4, ['m1']]);

    // Friends of one sex are kept together and the room is completed with others.
    const friends = ['f1', 'f2', 'f3'].map((n) => person(n, { file: 'G', share_group: 'B' }));
    const q = run([person('m1'), ...friends, person('m2')]);
    expect(q.rooms).toEqual([{ room_id: null, capacity: 4, traveller_ids: ['f1', 'f2', 'f3', 'm1'], reason: 'Men who bought a quad; share group B of file BV-G kept together', flags: [] }, expect.objectContaining({ traveller_ids: ['m2'] })]);
  });

  it('a wish to be together joins two files; a wish no room could honour is left to the board', () => {
    const p = run([woman('w1'), woman('w2'), woman('w3'), woman('w4'), woman('w5')], { together: [['w5', 'w1']] });
    expect(shape(p)).toEqual([
      [4, ['w1', 'w5', 'w2', 'w3']],
      [4, ['w4']],
    ]);
    expect(p.rooms[0]?.reason).toBe('Women who bought a quad; travellers of files BV-w1, BV-w5 who asked to share kept together');
    // A man and a woman who are not family, or two travellers someone asked to keep apart, are not joined.
    expect(shape(run([person('m1', { occupancy: 2 }), woman('w1', { occupancy: 2 })], { together: [['m1', 'w1']] }))).toEqual([
      [2, ['m1']],
      [2, ['w1']],
    ]);
    expect(shape(run([person('a', { occupancy: 2 }), person('b', { occupancy: 2 })], { together: [['a', 'b']], apart: [['a', 'b']] }))).toEqual([
      [2, ['a']],
      [2, ['b']],
    ]);
  });

  it('splits a family larger than the size bought, children with a parent, and flags it', () => {
    const father = person('Omar', { file: 'F' });
    const mother = woman('Sanae', { file: 'F' });
    const kids = ['k1', 'k2', 'k3', 'k4'].map((n, i) => person(n, { file: 'F', age: 4 + i, pax_type: 'child_with_bed', sex: i % 2 ? 'F' : 'M' }));
    const links = [...link(father, mother), ...kids.flatMap((k) => [...childOf(father, k), ...childOf(mother, k)])];
    const p = run([father, mother, ...kids], { links });
    expect(p.rooms).toEqual([
      { room_id: null, capacity: 4, traveller_ids: ['Omar', 'k2', 'k4'], reason: 'Family on file BV-F (6 travellers) is larger than the quad bought: room 1 of 2', flags: ['family_split', 'underfilled'] },
      { room_id: null, capacity: 4, traveller_ids: ['Sanae', 'k1', 'k3'], reason: 'Family on file BV-F (6 travellers) is larger than the quad bought: room 2 of 2', flags: ['family_split', 'underfilled'] },
    ]);
    // Three children: each stays with a parent, so the spouses sleep in two rooms.
    expect(shape(run([father, mother, ...kids.slice(0, 3)], { links }))).toEqual([
      [4, ['Sanae', 'k1', 'k3']],
      [4, ['Omar', 'k2']],
    ]);
    // Grandparents, parents and one child: both couples stay together.
    const grandfather = person('Haj', { file: 'F' });
    const grandmother = woman('Hajja', { file: 'F' });
    const three = [father, mother, kids[0] as EngineTraveller, grandfather, grandmother];
    const tree = [...link(father, mother), ...link(grandfather, grandmother), ...childOf(grandfather, father), ...childOf(grandmother, father), ...childOf(father, kids[0] as EngineTraveller), ...childOf(mother, kids[0] as EngineTraveller)];
    expect(shape(run(three, { links: tree }))).toEqual([
      [4, ['Omar', 'Sanae', 'k1']],
      [4, ['Haj', 'Hajja']],
    ]);
  });

  it('splits a family of more than six over rooms of the size bought', () => {
    const adults = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'].map((n, i) => person(n, { file: 'F', occupancy: 6, sex: i < 4 ? 'M' : 'F' }));
    const links = adults.slice(1).flatMap((m) => link(adults[0] as EngineTraveller, m, 'sibling'));
    const p = run(adults, { links });
    // Brothers and sisters are family through the eldest: rooms without him would mix men and women who are not linked.
    expect(p.rooms.every((r) => r.flags.includes('family_split'))).toBe(true);
    expect(p.rooms.flatMap((r) => r.traveller_ids).sort()).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']);
    expect(Math.max(...p.rooms.map((r) => r.traveller_ids.length))).toBeLessThanOrEqual(6);
  });

  it('leaves for a person what it cannot room without breaking a rule, and says why', () => {
    const unknown = person('x', { sex: null });
    const orphan = person('kid', { file: 'F', age: 8, pax_type: 'child_with_bed' });
    const adult = person('uncle', { file: 'F' });
    const mixed = [person('g1', { file: 'G', share_group: 'A' }), woman('g2', { file: 'G', share_group: 'A' })];
    const p = run([unknown, adult, orphan, ...mixed]);
    expect(shape(p)).toEqual([[4, ['uncle']]]);
    expect(p.unplaced).toEqual([
      { traveller_id: 'x', code: 'sex_unknown', reason: 'Sex is not recorded: complete the person record' },
      { traveller_id: 'kid', code: 'child_without_family', reason: 'No adult of the family can be roomed with this child: record the relation on the person records, or place the child by hand with an override' },
      { traveller_id: 'g1', code: 'mixed_group', reason: 'Share group A of file BV-G has men and women who are neither spouses nor mahram of each other: record the relation, or place them by hand' },
      { traveller_id: 'g2', code: 'mixed_group', reason: 'Share group A of file BV-G has men and women who are neither spouses nor mahram of each other: record the relation, or place them by hand' },
    ]);
  });
});

describe('engine: the rooms of the draft and the rooms held', () => {
  it('never touches a frozen room, completes a part-filled room first and uses empty rooms before making new ones', () => {
    const men = ['in1', 'in2', 'fz', 'm1', 'm2', 'm3', 'm4'].map((n) => person(n));
    const rooms = [room('frozen', 4, ['fz'], { frozen: true }), room('partial', 4, ['in1', 'in2']), room('empty', 4), room('ladies', 4, [], { gender_tag: 'F', gender_tag_auto: false })];
    const p = run(men, { rooms });
    expect(p.rooms.map((r) => [r.room_id, r.traveller_ids])).toEqual([
      ['partial', ['m1', 'm2']],
      ['empty', ['m3', 'm4']],
    ]);
    expect(p.rooms[1]?.flags).toEqual(['underfilled']);
  });

  it('a traveller whose family or group is already placed joins them when the room takes them', () => {
    const h = person('Driss', { file: 'F', occupancy: 2 });
    const w = woman('Naima', { file: 'F', occupancy: 2 });
    const p = run([h, w], { links: link(h, w), rooms: [room('r1', 2, ['Naima'])] });
    expect(p.rooms).toEqual([{ room_id: 'r1', capacity: 2, traveller_ids: ['Driss'], reason: 'Driss joined the rest of the family in this room', flags: [] }]);
    // When the room is full, or frozen, he is roomed with the men.
    expect(run([h, w, woman('w1', { occupancy: 2 })], { links: link(h, w), rooms: [room('r1', 2, ['Naima', 'w1'])] }).rooms).toMatchObject([{ room_id: null, capacity: 2, traveller_ids: ['Driss'] }]);
    expect(run([h, w], { links: link(h, w), rooms: [room('r1', 2, ['Naima'], { frozen: true })] }).rooms).toMatchObject([{ room_id: null, capacity: 2, traveller_ids: ['Driss'] }]);
  });

  it('prefers the sizes the hotel still holds, a larger room before a smaller one, and says when it goes beyond them', () => {
    const men = ['m1', 'm2', 'm3', 'm4', 'm5'].map((n) => person(n));
    expect(shape(run(men, { held: { 4: 2 } }))).toEqual([
      [4, ['m1', 'm2', 'm3', 'm4']],
      [4, ['m5']],
    ]);
    const larger = run(men, { held: { 4: 1, 3: 1, 5: 1 } });
    expect(larger.rooms[1]).toEqual({ room_id: null, capacity: 5, traveller_ids: ['m5'], reason: 'Men who bought a quad. No quad is left in the rooms held: a quint is used. 1 of 5 beds: left part-filled rather than upgraded or mixed', flags: ['size_substituted', 'underfilled'] });
    const smaller = run(men, { held: { 4: 1, 3: 1 } });
    expect(smaller.rooms[1]).toMatchObject({ capacity: 3, traveller_ids: ['m5'], flags: ['size_substituted', 'underfilled'] });
    const beyond = run(men, { held: { 4: 1 } });
    expect(beyond.rooms[1]).toEqual({ room_id: null, capacity: 4, traveller_ids: ['m5'], reason: 'Men who bought a quad. No room of a fitting size is left in the rooms held: one more quad is needed. 1 of 4 beds: left part-filled rather than upgraded or mixed', flags: ['inventory_exceeded', 'underfilled'] });
    // Rooms already used count against the rooms held.
    const used = run([person('in'), ...men.slice(0, 2)], { held: { 4: 1, 2: 1 }, rooms: [room('r1', 4, ['in'], { frozen: true })] });
    expect(shape(used)).toEqual([[2, ['m1', 'm2']]]);
  });
});

// ── The endpoint ────────────────────────────────────────────────────────────────────────────────────────────────

let a: TestAgency;

beforeAll(async () => {
  a = await makeAgency();
});

describe('the reasons in three languages', () => {
  const family = [person('Ali', { file: 'F1', occupancy: 2 }), woman('Hiba', { file: 'F1', occupancy: 2 })];
  const input = (locale?: 'fr' | 'ar' | 'en') => ({
    travellers: [...family, person('Solo', { occupancy: 4 })],
    rooms: [] as EngineRoom[],
    context: { familyLinks: [{ person_id: 'p-Ali', related_person_id: 'p-Hiba', relation: 'spouse' }] as FamilyLink[], apart: [] as Pair[] },
    together: [] as Pair[],
    history: [] as Pair[],
    held: null,
    ...(locale ? { locale } : {}),
  });
  it('writes them in the language asked, English by default', () => {
    const reasons = (locale?: 'fr' | 'ar' | 'en') => propose(input(locale)).rooms.map((r) => r.reason);
    expect(reasons()).toEqual(reasons('en'));
    expect(reasons('en').join(' | ')).toMatch(/bought/);
    const fr = reasons('fr').join(' | ');
    expect(fr).toMatch(/achetée/);
    expect(fr).not.toMatch(/bought|travellers|Men who/);
    const ar = reasons('ar').join(' | ');
    expect(ar).toMatch(/[\u0600-\u06FF]/);
    expect(ar).not.toMatch(/bought|travellers|Men who|achetée/);
  });
});

describe('POST /rooming-plans/:id/auto on a realistic departure', () => {
  let dep: TestDeparture;
  let planId: string;
  const men: any[] = [];
  const women: any[] = [];

  beforeAll(async () => {
    dep = await makeDeparture(a);
    // Two couples who bought doubles.
    for (const [husband, wife, name] of [
      ['Hamid', 'Zahra', 'Alaoui'],
      ['Karim', 'Loubna', 'Berrada'],
    ] as const) {
      const bk = await makeBooking(a, dep, [
        { sex: 'M', first_name: husband, last_name: name, occupancy: 2 },
        { sex: 'F', first_name: wife, last_name: name, occupancy: 2 },
      ]);
      await relate(a, bk.travellers[0].person_id, bk.travellers[1].person_id, 'spouse');
    }
    // A family of five who bought a quad: the youngest has no bed.
    const family = await makeBooking(a, dep, [
      { sex: 'M', first_name: 'Youssef', last_name: 'Chraibi' },
      { sex: 'F', first_name: 'Amina', last_name: 'Chraibi' },
      { sex: 'F', first_name: 'Lina', last_name: 'Chraibi', pax_type: 'child_with_bed', birth_date: bornYearsAgo(9) },
      { sex: 'M', first_name: 'Adam', last_name: 'Chraibi', pax_type: 'child_with_bed', birth_date: bornYearsAgo(7) },
      { sex: 'M', first_name: 'Ilyas', last_name: 'Chraibi', pax_type: 'child_no_bed', birth_date: bornYearsAgo(2) },
    ]);
    const [father, mother, ...kids] = family.travellers;
    await relate(a, father.person_id, mother.person_id, 'spouse');
    for (const kid of kids) {
      await relate(a, father.person_id, kid.person_id, 'child', 'parent');
      await relate(a, mother.person_id, kid.person_id, 'child', 'parent');
    }
    // Seven men and five women travelling alone who bought quads, and one man who bought a single.
    for (const name of ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7']) men.push(await solo(a, dep, 'M', name));
    for (const name of ['W1', 'W2', 'W3', 'W4', 'W5']) women.push(await solo(a, dep, 'F', name));
    await solo(a, dep, 'M', 'Single', { occupancy: 1 });
    // M2 and M3 asked to be apart; W1 and W5, on two files, asked to share.
    await shareRequest(a, dep, men[1].id, men[2].id, 'apart');
    await shareRequest(a, dep, women[4].id, women[0].id, 'together');
    await setInventory(a, dep, 0, { 1: 1, 2: 2, 4: 5 });
    planId = (await createPlan(a.api, dep)).plan.id;
  });

  const expected = {
    'DBL-01': ['Hamid', 'Zahra'],
    'DBL-02': ['Karim', 'Loubna'],
    'QUAD-01': ['Adam', 'Amina', 'Ilyas', 'Lina', 'Youssef'],
    'QUAD-02': ['M1', 'M2', 'M4', 'M5'],
    'QUAD-03': ['M3', 'M6', 'M7'],
    'QUAD-04': ['W1', 'W2', 'W3', 'W5'],
    'QUAD-05': ['W4'],
    'SGL-01': ['Single'],
  };

  // The agency's users work in French: the reasons stored on the rooms are in their language.
  it('rooms everyone: exact rooms, tags, reasons and flags', async () => {
    const res = ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' }));
    expect(roomMap(res)).toEqual(expected);
    expect(Object.fromEntries(res.rooms.map((r: any) => [r.label, r.gender_tag]))).toEqual({ 'DBL-01': 'FAMILY', 'DBL-02': 'FAMILY', 'QUAD-01': 'FAMILY', 'QUAD-02': 'M', 'QUAD-03': 'M', 'QUAD-04': 'F', 'QUAD-05': 'F', 'SGL-01': 'M' });
    expect(res.rooms.every((r: any) => r.gender_tag_auto === true && r.auto_made === true && r.is_frozen === false)).toBe(true);
    expect(res.counts).toMatchObject({ travellers: 22, placed: 22, unplaced: 0, rooms: 8, rooms_used: 8, beds: 25, beds_used: 21, blocking: 0, warnings: 2 });
    expect(res.unplaced).toEqual([]);
    expect(res.violations).toEqual([]);
    expect(res.can_publish).toBe(true);
    expect(res.inventory).toEqual([
      { capacity: 1, rooms: 1, used: 1, held: 1, over: false },
      { capacity: 2, rooms: 2, used: 2, held: 2, over: false },
      { capacity: 4, rooms: 5, used: 5, held: 5, over: false },
    ]);
    // The only remarks: two part-filled rooms.
    expect(res.rooms.flatMap((r: any) => r.violations.map((v: any) => [r.label, v.code, v.level]))).toEqual([
      ['QUAD-03', 'underfilled', 'warning'],
      ['QUAD-05', 'underfilled', 'warning'],
    ]);
    const family = res.rooms.find((r: any) => r.label === 'QUAD-01');
    expect(family).toMatchObject({ beds_used: 4, beds_free: 0 });
    expect(family.auto_reason).toMatch(/^Famille du dossier BV-\d{4}-\d{5} : 5 voyageurs dans la chambre quadruple achetée$/);
    expect(res.rooms.find((r: any) => r.label === 'DBL-01').auto_reason).toMatch(/^Famille du dossier BV-\d{4}-\d{5} : 2 voyageurs dans la chambre double achetée$/);
    expect(res.rooms.find((r: any) => r.label === 'QUAD-02').auto_reason).toBe('Hommes ayant acheté une chambre quadruple');
    expect(res.rooms.find((r: any) => r.label === 'QUAD-03').auto_reason).toBe('Hommes ayant acheté une chambre quadruple. 3 lits sur 4 : laissée incomplète plutôt que surclassée ou mixte');
    expect(res.rooms.find((r: any) => r.label === 'QUAD-04').auto_reason).toMatch(/^Femmes ayant acheté une chambre quadruple ; voyageurs des dossiers BV-\S+, BV-\S+ qui ont demandé à partager gardés ensemble$/);
    expect(res.rooms.find((r: any) => r.label === 'SGL-01').auto_reason).toBe('Hommes ayant acheté une chambre individuelle');

    expect(res.proposal).toMatchObject({ mode: 'all', placed: 22, rooms_created: 8, cleared: { placements: 0, rooms: 0 }, unplaced: [] });
    expect(res.proposal.rooms.map((r: any) => [r.label, r.capacity, r.created, r.traveller_ids.length, r.flags])).toEqual([
      ['DBL-01', 2, true, 2, []],
      ['DBL-02', 2, true, 2, []],
      ['QUAD-01', 4, true, 5, []],
      ['SGL-01', 1, true, 1, []],
      ['QUAD-02', 4, true, 4, []],
      ['QUAD-03', 4, true, 3, ['underfilled']],
      ['QUAD-04', 4, true, 4, []],
      ['QUAD-05', 4, true, 1, ['underfilled']],
    ]);
    expect(await auditActions(a, planId)).toEqual(['rooming.plan_created', 'rooming.auto_proposed']);
    // No placement of the proposal carries an override.
    expect(await a.tenant((db) => db.scalar('SELECT count(*)::int FROM room_assignment WHERE plan_id = $1 AND override_reason IS NOT NULL', [planId]))).toBe(0);
  });

  it('proposes the same rooms again, replacing its own', async () => {
    const again = ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' }));
    expect(roomMap(again)).toEqual(expected);
    expect(again.proposal).toMatchObject({ placed: 22, rooms_created: 8, cleared: { placements: 22, rooms: 8 } });
    expect(again.counts.rooms).toBe(8);
  });

  it('keeps frozen rooms and rooms a person added, and only fills what is left', async () => {
    // By hand: the single is frozen, M7 and W4 are taken out, and a quad is added.
    const before = await board(a.api, planId);
    const single = before.rooms.find((r: any) => r.label === 'SGL-01');
    const lonely = before.rooms.find((r: any) => r.label === 'QUAD-05');
    ok(await a.api.patch(`/rooms/${single.id}`, { is_frozen: true, hotel_room_no: '101' }));
    ok(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: women[3].id }));
    ok(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[6].id }));
    const [mine] = await addRooms(a.api, planId, 4, 1, { label: 'Étage 3' });

    const partial = ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'unplaced' }));
    expect(partial.proposal).toMatchObject({ mode: 'unplaced', placed: 2, rooms_created: 0, cleared: { placements: 0, rooms: 0 } });
    // M7 goes back next to M3 and M6; W4 takes the first empty quad in board order, the one added by hand.
    expect(partial.proposal.rooms.map((r: any) => [r.label, r.created, r.traveller_ids])).toEqual([
      ['Étage 3', false, [women[3].id]],
      ['QUAD-03', false, [men[6].id]],
    ]);
    expect(roomMap(partial)).toEqual({ ...expected, 'QUAD-05': [], 'Étage 3': ['W4'] });
    expect(lonely.occupants).toHaveLength(1);

    const all = ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' }));
    // Its own rooms are replaced; the frozen single and the room added by hand stay, and the hand-made quad is used first.
    expect(all.proposal.cleared).toEqual({ placements: 21, rooms: 7 });
    expect(all.rooms.find((r: any) => r.id === single.id)).toMatchObject({ is_frozen: true, hotel_room_no: '101', label: 'SGL-01' });
    expect(all.rooms.find((r: any) => r.id === single.id).occupants.map((o: any) => o.first_name)).toEqual(['Single']);
    expect(all.rooms.find((r: any) => r.id === lonely.id)).toBeUndefined();
    expect(roomMap(all)).toEqual({
      'DBL-01': ['Hamid', 'Zahra'],
      'DBL-02': ['Karim', 'Loubna'],
      'Étage 3': ['Adam', 'Amina', 'Ilyas', 'Lina', 'Youssef'],
      'QUAD-01': ['M1', 'M2', 'M4', 'M5'],
      'QUAD-02': ['M3', 'M6', 'M7'],
      'QUAD-03': ['W1', 'W2', 'W3', 'W5'],
      'QUAD-04': ['W4'],
      'SGL-01': ['Single'],
    });
    expect(all.rooms.find((r: any) => r.id === mine.id)).toMatchObject({ auto_made: false, gender_tag: 'FAMILY' });
    expect(all.counts).toMatchObject({ placed: 22, unplaced: 0, blocking: 0 });
  });

  it('a change by hand removes the explanation of the rooms touched', async () => {
    const b = await board(a.api, planId);
    const from = b.rooms.find((r: any) => r.label === 'QUAD-02');
    const to = b.rooms.find((r: any) => r.label === 'QUAD-01');
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/move`, { traveller_id: men[6].id, room_id: to.id }))).toEqual([422, 'over_capacity']);
    ok(await a.api.post(`/rooming-plans/${planId}/unassign`, { traveller_id: men[6].id }));
    const after = await board(a.api, planId);
    expect(after.rooms.find((r: any) => r.id === from.id).auto_reason).toBeNull();
    expect(after.rooms.find((r: any) => r.id === to.id).auto_reason).toBe('Hommes ayant acheté une chambre quadruple');
  });

  it('refuses a bad mode, a reader, and a plan that is no longer a draft', async () => {
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/auto`, {}))).toEqual([400, 'validation']);
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'everything' }))).toEqual([400, 'validation']);
    const guide = await a.userWithRole('guide');
    expect((await guide.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' })).status).toBe(403);
    const other = await makeAgency();
    expect(refusal(await other.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' }))).toEqual([404, 'not_found']);

    ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'unplaced' }));
    ok(await a.api.post(`/rooming-plans/${planId}/publish`));
    expect(refusal(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' }))).toEqual([422, 'plan_not_editable']);
  });
});

describe('POST /rooming-plans/:id/auto: what it leaves to a person', () => {
  it('answers who it could not room and why, and goes beyond the rooms held only when no size is left', async () => {
    const dep = await makeDeparture(a);
    const unknown = await solo(a, dep, null, 'Inconnu');
    const bk = await makeBooking(a, dep, [
      { sex: 'F', first_name: 'Tante', last_name: 'Sans Lien' },
      { sex: 'F', first_name: 'Petite', last_name: 'Sans Lien', pax_type: 'child_with_bed', birth_date: bornYearsAgo(6) },
    ]);
    for (const name of ['A', 'B', 'C', 'D', 'E']) await solo(a, dep, 'M', name);
    await setInventory(a, dep, 0, { 4: 1 });
    const planId = (await createPlan(a.api, dep)).plan.id;
    const res = ok(await a.api.post(`/rooming-plans/${planId}/auto`, { mode: 'all' }));

    expect(res.proposal.unplaced).toEqual([
      { traveller_id: unknown.id, code: 'sex_unknown', reason: 'Sex is not recorded: complete the person record', name: 'Inconnu Test', booking_ref: expect.stringMatching(/^BV-/) },
      { traveller_id: bk.travellers[1].id, code: 'child_without_family', reason: expect.stringContaining('No adult of the family'), name: 'Petite Sans Lien', booking_ref: expect.stringMatching(/^BV-/) },
    ]);
    expect(res.counts).toMatchObject({ travellers: 8, placed: 6, unplaced: 2 });
    expect(res.can_publish).toBe(false);
    // One quad held: the men take it; the fifth man and the aunt need two more.
    expect(res.proposal.rooms.map((r: any) => [r.capacity, r.traveller_ids.length, r.flags])).toEqual([
      [4, 4, []],
      [4, 1, ['inventory_exceeded', 'underfilled']],
      [4, 1, ['inventory_exceeded', 'underfilled']],
    ]);
    expect(res.violations.map((v: any) => [v.code, v.details])).toEqual([['inventory_exceeded', { capacity: 4, used: 3, held: 1 }]]);

    // The child is placed by hand next to her aunt, with the reason kept.
    const aunt = res.rooms.find((r: any) => r.occupants.some((o: any) => o.first_name === 'Tante'));
    expect(refusal(await assign(a.api, planId, bk.travellers[1].id, aunt.id))).toEqual([422, 'child_without_family']);
    ok(await assign(a.api, planId, bk.travellers[1].id, aunt.id, 'Nièce de Mme Tante, lien non enregistré'));
  });

  it('keeps the room-mates of a list already issued for another stay', async () => {
    const dep = await makeDeparture(a);
    const people: any[] = [];
    for (const name of ['A', 'B', 'C', 'D']) people.push(await solo(a, dep, 'M', name, { occupancy: 2 }));
    const makkah = (await createPlan(a.api, dep)).plan.id;
    const [r1, r2] = await addRooms(a.api, makkah, 2, 2);
    ok(await assign(a.api, makkah, people[0].id, r1.id));
    ok(await assign(a.api, makkah, people[2].id, r1.id));
    ok(await assign(a.api, makkah, people[1].id, r2.id));
    ok(await assign(a.api, makkah, people[3].id, r2.id));
    // While Makkah is a draft it is no history: Madinah pairs the files in order.
    const madinah = (await createPlan(a.api, dep, 1)).plan.id;
    expect(roomMap(ok(await a.api.post(`/rooming-plans/${madinah}/auto`, { mode: 'all' })))).toEqual({ 'DBL-01': ['A', 'B'], 'DBL-02': ['C', 'D'] });
    ok(await a.api.post(`/rooming-plans/${makkah}/publish`));
    expect(roomMap(ok(await a.api.post(`/rooming-plans/${madinah}/auto`, { mode: 'all' })))).toEqual({ 'DBL-01': ['A', 'C'], 'DBL-02': ['B', 'D'] });
  });
});
