// Fixtures of the bookings tests. Everything other modules own (people, passports, departures, extras, suppliers) is
// written straight to the database, never through their endpoints.
import { type TestAgency, type TestDeparture, makeDeparture, makePerson, uniq } from './helpers';

/** A date `days` away from today, as the agency's calendar counts it. */
export async function localDate(a: TestAgency, days = 0): Promise<string> {
  return a.tenant(async (db) => (await db.scalar<string>(`SELECT ((now() AT TIME ZONE 'Africa/Casablanca')::date + $1::int)::text`, [days])) as string);
}

/** A birth date that makes someone `years` old (and a few months) today and for the months to come. */
export function bornYearsAgo(years: number): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCMonth(d.getUTCMonth() - 5);
  return d.toISOString().slice(0, 10);
}

export interface Family {
  father: any;
  mother: any;
  son: any;
  daughter: any;
  little: any;
}

/** Two parents, two children old enough for a bed (9 and 7) and a three-year-old who sleeps with the parents. */
export async function makeFamily(a: TestAgency, lastName = uniq('Alaoui')): Promise<Family> {
  return {
    father: await makePerson(a, { first_name: 'Youssef', last_name: lastName, sex: 'M', birth_date: '1980-05-12', phone: '0661000001' }),
    mother: await makePerson(a, { first_name: 'Khadija', last_name: lastName, sex: 'F', birth_date: '1984-09-03', phone: '0661000002' }),
    son: await makePerson(a, { first_name: 'Adam', last_name: lastName, sex: 'M', birth_date: bornYearsAgo(9) }),
    daughter: await makePerson(a, { first_name: 'Lina', last_name: lastName, sex: 'F', birth_date: bornYearsAgo(7) }),
    little: await makePerson(a, { first_name: 'Rayan', last_name: lastName, sex: 'M', birth_date: bornYearsAgo(3) }),
  };
}

/** The family as the travellers of a file: four beds of a quad room, and the little one without a bed. */
export function familyTravellers(f: Family): Array<Record<string, unknown>> {
  return [
    { person_id: f.father.id, pax_type: 'adult', occupancy: 4, share_group: 'A' },
    { person_id: f.mother.id, pax_type: 'adult', occupancy: 4, share_group: 'A' },
    { person_id: f.son.id, pax_type: 'child_with_bed', occupancy: 4, share_group: 'A' },
    { person_id: f.daughter.id, pax_type: 'child_with_bed', occupancy: 4, share_group: 'A' },
    { person_id: f.little.id, pax_type: 'child_no_bed', share_group: 'A' },
  ];
}

/** Prices of the test departure's first tier (helpers.makeDeparture), in centimes. */
export const ECO = { single: 3_200_000, double: 1_990_000, triple: 1_850_000, quad: 1_770_000, quint: 1_690_000, childNoBed: 1_100_000, infant: 350_000 };

/** An open departure that leaves `inDays` days from the agency's today. */
export async function makeDepartureIn(a: TestAgency, inDays: number, over: Record<string, unknown> = {}): Promise<TestDeparture> {
  return makeDeparture(a, { departs_on: await localDate(a, inDays), returns_on: await localDate(a, inDays + 14), ...over });
}

export async function addPassport(a: TestAgency, personId: string, expiresOn: string | null, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) =>
    db.insert('person_document', { person_id: personId, kind: 'passport', number: uniq('PA').toUpperCase(), issuing_country: 'MAR', expires_on: expiresOn, is_primary: true, ...over }),
  );
}

/** A signed-in user holding exactly these permissions (the standard roles all give bookings.confirm with bookings.write). */
export async function userWithPermissions(a: TestAgency, permissions: string[], opts: { branchId?: string | null } = {}) {
  const code = uniq('role');
  await a.tenant((db) => db.insert('role', { code, name: `Rôle ${code}`, permissions }));
  return a.userWithRole(code, opts);
}

/** A quote for `people` adults in double rooms on the departure, created through the API. */
export async function createQuote(a: TestAgency, dep: TestDeparture, people: any[], over: Record<string, unknown> = {}): Promise<any> {
  const res = await a.api.post('/bookings', {
    kind: 'umrah',
    departure_id: dep.departure.id,
    tier_id: dep.tiers[0].id,
    customer_person_id: people[0]?.id,
    travellers: people.map((p) => ({ person_id: p.id, pax_type: 'adult', occupancy: 2 })),
    ...over,
  });
  if (res.status !== 200) throw new Error(`createQuote failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** The journal lines this module wrote about a file, oldest first (other modules react to a file's events and write their own). */
export async function auditActions(a: TestAgency, bookingId: string): Promise<string[]> {
  return a.tenant(async (db) =>
    (await db.query(`SELECT action FROM audit_log WHERE entity_type = 'booking' AND entity_id = $1 AND action LIKE 'booking.%' ORDER BY id`, [bookingId])).map((r) => r.action as string),
  );
}

/** Seats of a departure as the price preview counts them for one more adult: { capacity, taken, left, needed, enough }. */
export async function seatsOf(a: TestAgency, dep: TestDeparture): Promise<any> {
  const res = await a.api.post('/bookings/price-preview', { departure_id: dep.departure.id, tier_id: dep.tiers[0].id, travellers: [{ occupancy: 2 }] });
  if (res.status !== 200) throw new Error(`seatsOf failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.seats;
}
