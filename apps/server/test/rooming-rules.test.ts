// The rooming rules case by case, without HTTP or database: checkRoom, placementProblems, deriveGenderTag, checkPlan.
import { describe, expect, it } from 'vitest';
import {
  ageOn,
  checkPlan,
  checkRoom,
  deriveGenderTag,
  evaluatePlan,
  type FamilyLink,
  familyGroups,
  isAdult,
  isOfAge,
  mixedSexOffenders,
  placementProblems,
  type RuleContext,
  type RuleOccupant,
  type RuleRoom,
  roomsUsedBySize,
  usesBed,
  type Violation,
} from '../src/modules/rooming/rules';

function occ(id: string, over: Partial<RuleOccupant> = {}): RuleOccupant {
  return { traveller_id: id, person_id: `p-${id}`, booking_id: `b-${id}`, name: id, sex: 'M', age: 40, pax_type: 'adult', occupancy: 4, uses_bed: true, overrides: [], ...over };
}
const man = (id: string, over: Partial<RuleOccupant> = {}) => occ(id, { sex: 'M', ...over });
const woman = (id: string, over: Partial<RuleOccupant> = {}) => occ(id, { sex: 'F', ...over });
const child = (id: string, over: Partial<RuleOccupant> = {}) => occ(id, { age: 6, pax_type: 'child_with_bed', ...over });
const noBed = (id: string, over: Partial<RuleOccupant> = {}) => occ(id, { age: 3, pax_type: 'child_no_bed', occupancy: 0, uses_bed: false, ...over });

function room(capacity = 4, over: Partial<RuleRoom> = {}): RuleRoom {
  return { id: 'room-1', capacity, gender_tag: null, gender_tag_auto: true, ...over };
}
/** `b` is the <relation> of `a`, written in both directions as the application does. */
function link(a: string, b: string, relation = 'spouse', back = relation): FamilyLink[] {
  return [
    { person_id: `p-${a}`, related_person_id: `p-${b}`, relation },
    { person_id: `p-${b}`, related_person_id: `p-${a}`, relation: back },
  ];
}
const ctx = (familyLinks: FamilyLink[] = [], apart: Array<[string, string]> = []): RuleContext => ({ familyLinks, apart });
const codes = (list: Violation[]) => list.map((v) => v.code);
const only = (list: Violation[], code: string) => {
  const found = list.filter((v) => v.code === code);
  expect(found, `${code} in ${JSON.stringify(codes(list))}`).toHaveLength(1);
  return found[0] as Violation;
};

describe('helpers', () => {
  it('counts a bed for adults and children with bed only', () => {
    expect(usesBed('adult')).toBe(true);
    expect(usesBed('child_with_bed')).toBe(true);
    expect(usesBed('child_no_bed')).toBe(false);
    expect(usesBed('infant')).toBe(false);
  });

  it('computes the age in whole years on the first night', () => {
    expect(ageOn('2015-03-10', '2027-03-09')).toBe(11);
    expect(ageOn('2015-03-10', '2027-03-10')).toBe(12);
    expect(ageOn('2027-01-01', '2026-12-01')).toBe(0);
    expect(ageOn(null, '2027-03-10')).toBeNull();
  });

  it('uses the fare type when the birth date is unknown', () => {
    expect(isOfAge({ age: null, pax_type: 'adult' })).toBe(true);
    expect(isOfAge({ age: null, pax_type: 'child_with_bed' })).toBe(false);
    expect(isOfAge({ age: 12, pax_type: 'child_with_bed' })).toBe(true);
    expect(isOfAge({ age: 11, pax_type: 'adult' })).toBe(false);
    expect(isAdult({ age: 17, pax_type: 'adult' })).toBe(false);
    expect(isAdult({ age: null, pax_type: 'adult' })).toBe(true);
    expect(isAdult({ age: 30, pax_type: 'child_with_bed' })).toBe(false);
  });

  it('follows family links transitively, inside the given set only', () => {
    const a = man('a');
    const b = woman('b');
    const c = man('c');
    const links = [...link('a', 'b'), ...link('b', 'c', 'sibling')];
    const all = familyGroups([a, b, c], links);
    expect(all.get('a')).toBe(all.get('c'));
    // Without b in the room, nothing joins a and c.
    const two = familyGroups([a, c], links);
    expect(two.get('a')).not.toBe(two.get('c'));
  });
});

describe('rule 1: over_capacity', () => {
  it('refuses more bed-users than beds, and no override lifts it', () => {
    const v = only(checkRoom(room(2), [man('a'), man('b'), man('c', { overrides: ['over_capacity'] })], ctx()), 'over_capacity');
    expect(v).toMatchObject({ level: 'blocking', overridable: false, overridden: false, blocks_publish: true, room_id: 'room-1', details: { bed_users: 3, capacity: 2 } });
    expect(v.traveller_ids).toEqual(['a', 'b', 'c']);
  });

  it('does not count children without bed and infants', () => {
    const family = [man('f', { occupancy: 2 }), woman('m', { occupancy: 2 }), noBed('k'), noBed('i', { pax_type: 'infant', age: 1 })];
    const links = [...link('f', 'm'), ...link('f', 'k', 'child', 'parent'), ...link('m', 'i', 'child', 'parent')];
    expect(checkRoom(room(2), family, ctx(links))).toEqual([]);
  });
});

describe('rule 2: mixed_sex and sex_unknown', () => {
  it('blocks a man and a woman who are not family, even on the same booking', () => {
    const v = only(checkRoom(room(2), [man('a', { booking_id: 'same', occupancy: 2 }), woman('b', { booking_id: 'same', occupancy: 2 })], ctx()), 'mixed_sex');
    expect(v).toMatchObject({ level: 'blocking', overridable: true, overridden: false, blocks_publish: true });
    expect(v.traveller_ids).toEqual(['a', 'b']);
  });

  it('accepts spouses, and a family joined through someone in the room', () => {
    expect(codes(checkRoom(room(2), [man('a', { occupancy: 2 }), woman('b', { occupancy: 2 })], ctx(link('a', 'b'))))).toEqual([]);
    const links = [...link('a', 'b'), ...link('b', 'c', 'sibling')];
    expect(codes(checkRoom(room(3), [man('a', { occupancy: 3 }), woman('b', { occupancy: 3 }), man('c', { occupancy: 3 })], ctx(links)))).toEqual([]);
  });

  it('names only the people who are mixed with someone outside their family', () => {
    const v = only(checkRoom(room(4), [man('h'), woman('w'), man('x'), man('y')], ctx(link('h', 'w'))), 'mixed_sex');
    expect(v.traveller_ids.sort()).toEqual(['w', 'x', 'y']);
  });

  it('ignores children under 12', () => {
    const links = link('m', 'k', 'child', 'parent');
    expect(codes(checkRoom(room(4), [woman('m'), woman('z'), child('k', { sex: 'M', age: 11 })], ctx(links)))).toEqual(['underfilled']);
    // At 12 the boy counts as a man: he is his mother's family, not the other woman's.
    const v = only(checkRoom(room(4), [woman('m'), woman('z'), child('k', { sex: 'M', age: 12 })], ctx(links)), 'mixed_sex');
    expect(v.traveller_ids.sort()).toEqual(['k', 'z']);
  });

  it('is overridden by the placement that accepted it, pair by pair', () => {
    const accepted = checkRoom(room(2), [man('a', { occupancy: 2 }), woman('b', { occupancy: 2, overrides: ['mixed_sex'] })], ctx());
    expect(only(accepted, 'mixed_sex')).toMatchObject({ overridden: true, blocks_publish: false, level: 'blocking' });
    // A second woman without an override of her own is still mixed with the man.
    const open = checkRoom(room(4), [man('a'), woman('b', { overrides: ['mixed_sex'] }), woman('c')], ctx());
    expect(only(open, 'mixed_sex')).toMatchObject({ overridden: false, blocks_publish: true });
    // An override recorded for another rule does not cover this one.
    const other = checkRoom(room(2), [man('a', { occupancy: 2 }), woman('b', { occupancy: 2, overrides: ['occupancy_mismatch'] })], ctx());
    expect(only(other, 'mixed_sex').overridden).toBe(false);
  });

  it('blocks a traveller whose sex is not recorded', () => {
    const v = only(checkRoom(room(4), [man('a'), occ('u', { sex: null })], ctx()), 'sex_unknown');
    expect(v).toMatchObject({ level: 'blocking', overridable: false, blocks_publish: true });
    expect(v.traveller_ids).toEqual(['u']);
  });
});

describe('rule 3: child_without_family', () => {
  it('blocks a child, a child without bed and an infant with no adult of their family', () => {
    for (const kid of [child('k'), noBed('k'), noBed('k', { pax_type: 'infant', age: 1 })]) {
      const v = only(checkRoom(room(4), [man('a'), kid], ctx()), 'child_without_family');
      expect(v).toMatchObject({ level: 'blocking', overridable: true, overridden: false, blocks_publish: true });
      expect(v.traveller_ids).toEqual(['k']);
    }
  });

  it('accepts a child with a parent, or with an adult joined through the family in the room', () => {
    expect(codes(checkRoom(room(2), [woman('m', { occupancy: 2 }), child('k', { occupancy: 2 })], ctx(link('m', 'k', 'child', 'parent'))))).toEqual([]);
    const links = [...link('m', 'k', 'child', 'parent'), ...link('m', 'g', 'parent', 'child')];
    expect(codes(checkRoom(room(3), [woman('g', { occupancy: 3 }), woman('m', { occupancy: 3 }), child('k', { occupancy: 3 })], ctx(links)))).toEqual([]);
  });

  it('does not take a brother of 15 for the family adult', () => {
    const links = link('s', 'k', 'sibling');
    const v = only(checkRoom(room(2), [man('s', { age: 15, occupancy: 2 }), child('k', { occupancy: 2 })], ctx(links)), 'child_without_family');
    expect(v.traveller_ids).toEqual(['k']);
  });

  it('is overridden on the child itself', () => {
    const v = only(checkRoom(room(4), [man('a'), child('k', { overrides: ['child_without_family'] })], ctx()), 'child_without_family');
    expect(v).toMatchObject({ overridden: true, blocks_publish: false });
  });
});

describe('rule 4: apart_request', () => {
  it('blocks two travellers who asked to be apart, until one of the two placements accepts it', () => {
    const v = only(checkRoom(room(4), [man('a'), man('b'), man('c')], ctx([], [['c', 'a']])), 'apart_request');
    expect(v).toMatchObject({ level: 'blocking', overridable: true, overridden: false, blocks_publish: true });
    expect(v.traveller_ids).toEqual(['c', 'a']);
    const accepted = only(checkRoom(room(4), [man('a', { overrides: ['apart_request'] }), man('b'), man('c')], ctx([], [['c', 'a']])), 'apart_request');
    expect(accepted).toMatchObject({ overridden: true, blocks_publish: false });
  });

  it('says nothing when they are not in the same room', () => {
    expect(codes(checkRoom(room(2), [man('a', { occupancy: 2 }), man('b', { occupancy: 2 })], ctx([], [['a', 'z']])))).toEqual([]);
  });
});

describe('rule 5: occupancy_mismatch and underfilled', () => {
  it('warns for each traveller whose room is not the size bought, and blocks publishing until overridden', () => {
    const list = checkRoom(room(4), [man('a', { occupancy: 2 }), man('b'), man('c', { occupancy: 5, overrides: ['occupancy_mismatch'] }), man('d')], ctx());
    const found = list.filter((v) => v.code === 'occupancy_mismatch');
    expect(found.map((v) => [v.traveller_ids[0], v.level, v.overridden, v.blocks_publish, v.details])).toEqual([
      ['a', 'warning', false, true, { bought: 2, capacity: 4 }],
      ['c', 'warning', true, false, { bought: 5, capacity: 4 }],
    ]);
  });

  it('does not compare a traveller without bed', () => {
    const links = link('m', 'k', 'child', 'parent');
    expect(codes(checkRoom(room(1), [woman('m', { occupancy: 1 }), noBed('k')], ctx(links)))).toEqual([]);
  });

  it('flags free beds as a warning that never blocks', () => {
    const v = only(checkRoom(room(4), [man('a'), man('b'), man('c')], ctx()), 'underfilled');
    expect(v).toMatchObject({ level: 'warning', overridable: false, blocks_publish: false, details: { free_beds: 1 }, traveller_ids: [] });
    expect(checkRoom(room(4), [], ctx())).toEqual([]);
  });
});

describe('rule 7: gender_tag', () => {
  it('a room tagged M or F by a person only takes that sex', () => {
    const v = only(checkRoom(room(4, { gender_tag: 'M', gender_tag_auto: false }), [man('a'), woman('b')], ctx(link('a', 'b'))), 'gender_tag');
    expect(v).toMatchObject({ level: 'blocking', overridable: false, blocks_publish: true, details: { gender_tag: 'M' } });
    expect(v.traveller_ids).toEqual(['b']);
    const w = only(checkRoom(room(4, { gender_tag: 'F', gender_tag_auto: false }), [man('a'), woman('b')], ctx(link('a', 'b'))), 'gender_tag');
    expect(w.traveller_ids).toEqual(['a']);
  });

  it("lets a boy under 12 follow his mother into a women's room", () => {
    const list = checkRoom(room(2, { gender_tag: 'F', gender_tag_auto: false }), [woman('m', { occupancy: 2 }), child('k', { sex: 'M', occupancy: 2 })], ctx(link('m', 'k', 'child', 'parent')));
    expect(codes(list)).toEqual([]);
  });

  it('a room tagged FAMILY takes one family', () => {
    const tagged = room(4, { gender_tag: 'FAMILY', gender_tag_auto: false });
    expect(codes(checkRoom(tagged, [man('h'), woman('w')], ctx(link('h', 'w'))))).toEqual(['underfilled']);
    const v = only(checkRoom(tagged, [man('h'), woman('w'), woman('x')], ctx(link('h', 'w'))), 'gender_tag');
    expect(v.traveller_ids).toEqual(['x']);
    expect(v.details).toEqual({ gender_tag: 'FAMILY' });
    // Two unrelated men are not one family either.
    expect(only(checkRoom(tagged, [man('a'), man('b')], ctx()), 'gender_tag').traveller_ids).toEqual(['b']);
  });

  it('a tag kept by the server does not limit who enters: the mixing rule decides', () => {
    const list = checkRoom(room(2, { gender_tag: 'M', gender_tag_auto: true }), [man('a', { occupancy: 2 }), woman('b', { occupancy: 2 })], ctx(link('a', 'b')));
    expect(codes(list)).toEqual([]);
  });

  it('derives the tag from the occupants', () => {
    const none = ctx();
    expect(deriveGenderTag([], none)).toBeNull();
    expect(deriveGenderTag([man('a'), man('b')], none)).toBe('M');
    expect(deriveGenderTag([woman('a')], none)).toBe('F');
    expect(deriveGenderTag([man('a'), woman('b')], ctx(link('a', 'b')))).toBe('FAMILY');
    expect(deriveGenderTag([man('a'), woman('b', { overrides: ['mixed_sex'] })], none)).toBe('MIXED');
    expect(deriveGenderTag([woman('m'), child('k', { sex: 'M' })], ctx(link('m', 'k', 'child', 'parent')))).toBe('F');
    expect(deriveGenderTag([man('a'), occ('u', { sex: null })], none)).toBeNull();
    expect(deriveGenderTag([man('a', { gone: true })], none)).toBeNull();
    expect(deriveGenderTag([child('b', { sex: 'M' }), child('g', { sex: 'F' })], ctx(link('b', 'g', 'sibling')))).toBe('FAMILY');
    expect(deriveGenderTag([child('b', { sex: 'M' }), child('g', { sex: 'F' })], none)).toBe('MIXED');
  });
});

describe('travellers who no longer travel', () => {
  it('reports them and leaves them out of the other rules', () => {
    const list = checkRoom(room(2), [man('a', { occupancy: 2 }), man('b', { occupancy: 2 }), woman('c', { occupancy: 2, gone: true })], ctx());
    expect(codes(list)).toEqual(['traveller_gone']);
    expect(list[0]).toMatchObject({ level: 'blocking', overridable: false, blocks_publish: true, traveller_ids: ['c'] });
    expect(roomsUsedBySize([{ room: room(2), occupants: [woman('c', { gone: true })] }])).toEqual({});
  });
});

describe('placementProblems', () => {
  it('refuses outright what no override lifts', () => {
    const full = placementProblems(room(2), [man('a', { occupancy: 2 }), man('b', { occupancy: 2 }), man('c', { occupancy: 2 })], 'c', ctx());
    expect(codes(full.hard)).toEqual(['over_capacity']);
    expect(full.needsOverride).toEqual([]);
    const unknown = placementProblems(room(4), [man('a'), occ('u', { sex: null })], 'u', ctx());
    expect(codes(unknown.hard)).toEqual(['sex_unknown']);
    const tagged = placementProblems(room(4, { gender_tag: 'F', gender_tag_auto: false }), [woman('a'), man('b')], 'b', ctx());
    expect(codes(tagged.hard)).toEqual(['gender_tag']);
  });

  it('lets a child without bed into a full room', () => {
    const links = link('m', 'k', 'child', 'parent');
    const check = placementProblems(room(2), [woman('m', { occupancy: 2 }), woman('z', { occupancy: 2 }), noBed('k')], 'k', ctx(links));
    expect(check).toEqual({ hard: [], needsOverride: [], overridable: [] });
  });

  it('asks for an override for the overridable rules that concern the traveller placed', () => {
    const check = placementProblems(room(4), [man('a'), man('b'), woman('w', { occupancy: 2 })], 'w', ctx([], [['w', 'b']]));
    expect(codes(check.hard)).toEqual([]);
    expect(codes(check.needsOverride)).toEqual(['mixed_sex', 'apart_request']);
    expect(codes(check.overridable)).toEqual(['mixed_sex', 'apart_request', 'occupancy_mismatch']);
  });

  it('a wrong room size alone is allowed, and can be covered by the override', () => {
    const check = placementProblems(room(4), [man('a'), man('b', { occupancy: 2 })], 'b', ctx());
    expect(check.hard).toEqual([]);
    expect(check.needsOverride).toEqual([]);
    expect(codes(check.overridable)).toEqual(['occupancy_mismatch']);
  });

  it("does not lean on the overrides of the people already there, nor on someone else's problem", () => {
    // The woman accepted sharing with the first man; a second man still needs his own override.
    const second = placementProblems(room(4), [man('a'), woman('w', { overrides: ['mixed_sex'] }), man('b')], 'b', ctx());
    expect(codes(second.needsOverride)).toEqual(['mixed_sex']);
    // An unrelated child already in the room is not the newcomer's violation.
    const beside = placementProblems(room(4), [woman('a'), child('k'), woman('b')], 'b', ctx());
    expect(beside).toEqual({ hard: [], needsOverride: [], overridable: [] });
  });
});

describe('plan-level rules', () => {
  const r = (id: string, capacity: number, occupants: RuleOccupant[]) => ({ room: room(capacity, { id }), occupants });
  const base = { unplaced: [] as string[], together: [] as Array<[string, string]>, held: null, inventoryOverridden: false };

  it('together_request: warns while the two are in different rooms or one of them waits', () => {
    const rooms = [r('r1', 4, [man('a')]), r('r2', 4, [man('b')])];
    const apart = only(checkPlan({ ...base, rooms, together: [['a', 'b']] }), 'together_request');
    expect(apart).toMatchObject({ level: 'warning', overridable: false, blocks_publish: false, room_id: null, traveller_ids: ['a', 'b'] });
    const waiting = checkPlan({ ...base, rooms: [r('r1', 4, [man('a')])], unplaced: ['b'], together: [['a', 'b']] });
    expect(codes(waiting)).toEqual(['together_request']);
  });

  it('together_request: silent when they share, when neither is placed, or when one no longer travels', () => {
    expect(checkPlan({ ...base, rooms: [r('r1', 4, [man('a'), man('b')])], together: [['a', 'b']] })).toEqual([]);
    expect(checkPlan({ ...base, rooms: [], unplaced: ['a', 'b'], together: [['a', 'b']] })).toEqual([]);
    expect(checkPlan({ ...base, rooms: [r('r1', 4, [man('a')])], together: [['a', 'b']] })).toEqual([]);
    expect(checkPlan({ ...base, rooms: [r('r1', 4, [man('a')]), r('r2', 4, [man('b', { gone: true })])], together: [['a', 'b']] })).toEqual([]);
  });

  it('inventory_exceeded: rooms of a size used against rooms held', () => {
    const rooms = [r('q1', 4, [man('a')]), r('q2', 4, [man('b')]), r('q3', 4, []), r('d1', 2, [man('c', { occupancy: 2 })])];
    expect(roomsUsedBySize(rooms)).toEqual({ 2: 1, 4: 2 });
    expect(checkPlan({ ...base, rooms })).toEqual([]);
    expect(checkPlan({ ...base, rooms, held: { 2: 1, 4: 2 } })).toEqual([]);
    const over = checkPlan({ ...base, rooms, held: { 4: 1 } });
    expect(over.map((v) => [v.code, v.level, v.overridden, v.blocks_publish, v.details])).toEqual([
      ['inventory_exceeded', 'warning', false, true, { capacity: 2, used: 1, held: 0 }],
      ['inventory_exceeded', 'warning', false, true, { capacity: 4, used: 2, held: 1 }],
    ]);
    const accepted = checkPlan({ ...base, rooms, held: { 4: 1 }, inventoryOverridden: true });
    expect(accepted.every((v) => v.overridden && !v.blocks_publish && v.overridable)).toBe(true);
  });

  it('evaluatePlan gathers room and plan violations and what stops publishing', () => {
    const rooms = [r('r1', 2, [man('a', { occupancy: 2 }), woman('b', { occupancy: 2 })]), r('r2', 4, [man('c'), man('d'), man('e')])];
    const result = evaluatePlan({ ...base, rooms, together: [['a', 'c']], held: { 2: 1, 4: 0 } }, ctx());
    expect(codes(result.byRoom.get('r1') ?? [])).toEqual(['mixed_sex']);
    expect(codes(result.byRoom.get('r2') ?? [])).toEqual(['underfilled']);
    expect(codes(result.plan)).toEqual(['together_request', 'inventory_exceeded']);
    expect(codes(result.all)).toEqual(['mixed_sex', 'underfilled', 'together_request', 'inventory_exceeded']);
    expect(codes(result.blocking)).toEqual(['mixed_sex', 'inventory_exceeded']);
  });
});

describe('who may share a room across sexes', () => {
  const offenders = mixedSexOffenders;
  const one = (id: string, sex: 'M' | 'F', age = 40) => ({ traveller_id: id, person_id: id, name: id, sex, age, pax_type: 'adult', occupancy: 4, uses_bed: true, overrides: [], gone: false }) as any;
  const link = (a: string, b: string, relation: string, back = relation) => [
    { person_id: a, related_person_id: b, relation },
    { person_id: b, related_person_id: a, relation: back },
  ];
  const mixed = (people: any[], links: any[]) => offenders(people, links).map((o: any) => o.traveller_id).sort();

  it('lets spouses, close blood relatives and mahram in-laws share', () => {
    expect(mixed([one('h', 'M'), one('w', 'F')], link('h', 'w', 'spouse'))).toEqual([]);
    expect(mixed([one('b', 'M'), one('s', 'F')], link('b', 's', 'sibling'))).toEqual([]);
    // Father-in-law and daughter-in-law: the wife of his son.
    expect(mixed([one('fil', 'M'), one('dil', 'F')], [...link('fil', 'son', 'child', 'parent'), ...link('son', 'dil', 'spouse')])).toEqual([]);
    // A brother and sister recorded only as children of the same mother.
    expect(mixed([one('b', 'M'), one('s', 'F')], [...link('mum', 'b', 'child', 'parent'), ...link('mum', 's', 'child', 'parent')])).toEqual([]);
    expect(mixed([one('u', 'M'), one('n', 'F')], link('u', 'n', 'mahram'))).toEqual([]);
  });

  it('does not let a brother-in-law and sister-in-law, or cousins, share, even inside one family', () => {
    // He is the husband of her sister: one family for keeping the group together, not mahram.
    const links = [...link('h', 'w', 'spouse'), ...link('w', 'sis', 'sibling')];
    expect(mixed([one('h', 'M'), one('sis', 'F')], links)).toEqual(['h', 'sis']);
    expect(mixed([one('h', 'M'), one('w', 'F'), one('sis', 'F')], links)).toEqual(['h', 'sis']);
    expect(mixed([one('c1', 'M'), one('c2', 'F')], link('c1', 'c2', 'other_family'))).toEqual(['c1', 'c2']);
    expect(mixed([one('g', 'M'), one('ward', 'F', 20)], link('g', 'ward', 'ward', 'guardian'))).toEqual(['g', 'ward']);
    // Children under 12 are not concerned.
    expect(mixed([one('h', 'M'), one('girl', 'F', 9)], [])).toEqual([]);
  });
});
