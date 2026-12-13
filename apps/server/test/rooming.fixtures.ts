// Fixtures of the rooming tests. Departures, files, people and family links are written straight to the database
// (helpers.ts), never through the endpoints of the modules that own them.
import { expect } from 'vitest';
import { type ApiResponse, type Client, makeBooking, type TestAgency, type TestBooking, type TestDeparture } from './helpers';

/** [status, error code] of an answer, for one-line refusal checks. */
export function refusal(res: ApiResponse): [number, string | undefined] {
  return [res.status, res.body?.error?.code];
}

export function ok<T = any>(res: ApiResponse<T>): T {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** `b` is the <relation> of `a`, and `a` the <back> of `b`: both directions, as the CRM writes them. */
export async function relate(a: TestAgency, personA: string, personB: string, relation = 'spouse', back = relation): Promise<void> {
  await a.tenant(async (db) => {
    await db.insert('person_relation', { person_id: personA, related_person_id: personB, relation });
    await db.insert('person_relation', { person_id: personB, related_person_id: personA, relation: back });
  });
}

/** One confirmed file with one traveller. */
export async function solo(a: TestAgency, dep: TestDeparture, sex: 'M' | 'F' | null, firstName: string, over: Record<string, unknown> = {}): Promise<any> {
  const bk = await makeBooking(a, dep, [{ sex, first_name: firstName, last_name: 'Test', ...over }]);
  return bk.travellers[0];
}

/** A married couple on one file, in the room size given (double by default), with the spouse relation recorded. */
export async function couple(a: TestAgency, dep: TestDeparture, lastName: string, occupancy = 2, over: Record<string, unknown> = {}): Promise<TestBooking & { husband: any; wife: any }> {
  const bk = await makeBooking(a, dep, [
    { sex: 'M', first_name: 'Driss', last_name: lastName, occupancy, ...over },
    { sex: 'F', first_name: 'Naima', last_name: lastName, occupancy, ...over },
  ]);
  const [husband, wife] = bk.travellers;
  await relate(a, husband.person_id, wife.person_id, 'spouse');
  return { ...bk, husband, wife };
}

/** A new draft plan for one stay of the departure (the first by default); answers the board. */
export async function createPlan(api: Client, dep: TestDeparture, stayIndex = 0, copyFrom?: string): Promise<any> {
  return ok(await api.post(`/departures/${dep.departure.id}/rooming/plans`, { stay_id: dep.stays[stayIndex].id, ...(copyFrom ? { copy_from_plan_id: copyFrom } : {}) }));
}

/** Adds rooms of one size to a draft and answers them. */
export async function addRooms(api: Client, planId: string, capacity: number, count = 1, over: Record<string, unknown> = {}): Promise<any[]> {
  return ok(await api.post(`/rooming-plans/${planId}/rooms`, { capacity, count, ...over })).rooms;
}

export async function assign(api: Client, planId: string, travellerId: string, roomId: string, overrideReason?: string): Promise<ApiResponse> {
  return api.post(`/rooming-plans/${planId}/assign`, { traveller_id: travellerId, room_id: roomId, ...(overrideReason ? { override_reason: overrideReason } : {}) });
}

export async function board(api: Client, planId: string): Promise<any> {
  return ok(await api.get(`/rooming-plans/${planId}`));
}

/** The rooms of a board as { label: [first names…] }, occupants in alphabetical order. */
export function roomMap(b: any): Record<string, string[]> {
  return Object.fromEntries(b.rooms.map((r: any) => [r.label, r.occupants.map((o: any) => o.first_name).sort()]));
}

/** Rooms held for a stay, by size: { 4: 3, 2: 2 }. */
export async function setInventory(a: TestAgency, dep: TestDeparture, stayIndex: number, held: Record<number, number>): Promise<void> {
  await a.tenant(async (db) => {
    await db.exec('DELETE FROM departure_room_inventory WHERE stay_id = $1', [dep.stays[stayIndex].id]);
    for (const [capacity, count] of Object.entries(held)) {
      await db.insert('departure_room_inventory', { departure_id: dep.departure.id, stay_id: dep.stays[stayIndex].id, room_capacity: Number(capacity), rooms_count: count });
    }
  });
}

/** The journal lines written about a plan, oldest first. */
export async function auditActions(a: TestAgency, planId: string): Promise<string[]> {
  return a.tenant(async (db) => (await db.query(`SELECT action FROM audit_log WHERE entity_type = 'rooming_plan' AND entity_id = $1 ORDER BY id`, [planId])).map((r) => r.action as string));
}

export async function shareRequest(a: TestAgency, dep: TestDeparture, travellerA: string, travellerB: string, kind: 'together' | 'apart'): Promise<any> {
  return a.tenant((db) => db.insert('room_share_request', { departure_id: dep.departure.id, traveller_id: travellerA, with_traveller_id: travellerB, kind }));
}
