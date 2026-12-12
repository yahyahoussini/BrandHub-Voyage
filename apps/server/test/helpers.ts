// What every test file starts from: a running app, a fresh agency of its own, and a signed-in client.
// Each call to makeAgency() creates a new, isolated agency, so test files never see each other's data.
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { type Db, withOwner, withTenant } from '../src/core/db';
import { hashPassword } from '../src/core/security';
import { provisionAgency } from '../src/domain/provision';

let appPromise: Promise<FastifyInstance> | null = null;

export function getApp(): Promise<FastifyInstance> {
  if (!appPromise) appPromise = buildApp().then(async (app) => (await app.ready(), app));
  return appPromise;
}

export function uniq(prefix = 't'): string {
  return `${prefix}${randomBytes(5).toString('hex')}`;
}

export interface ApiResponse<T = any> {
  status: number;
  body: T;
}

export interface Client {
  get<T = any>(url: string): Promise<ApiResponse<T>>;
  post<T = any>(url: string, body?: unknown, headers?: Record<string, string>): Promise<ApiResponse<T>>;
  patch<T = any>(url: string, body?: unknown): Promise<ApiResponse<T>>;
  put<T = any>(url: string, body?: unknown): Promise<ApiResponse<T>>;
  del<T = any>(url: string): Promise<ApiResponse<T>>;
  cookie: string;
}

/** A client that talks to the app in-process. `cookieHeader` carries the session. Paths are given without the /api prefix. */
export function makeClient(app: FastifyInstance, cookieHeader = '', prefix = '/api'): Client {
  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResponse> => {
    const res = await app.inject({
      method: method as any,
      url: `${prefix}${url}`,
      headers: { 'x-requested-with': 'VoyageApp', ...(cookieHeader ? { cookie: cookieHeader } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let parsed: any = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : null;
    } catch {
      parsed = res.body;
    }
    return { status: res.statusCode, body: parsed };
  };
  return {
    cookie: cookieHeader,
    get: (url) => call('GET', url),
    post: (url, body, headers) => call('POST', url, body ?? {}, headers),
    patch: (url, body) => call('PATCH', url, body ?? {}),
    put: (url, body) => call('PUT', url, body ?? {}),
    del: (url) => call('DELETE', url),
  };
}

export interface TestAgency {
  app: FastifyInstance;
  agencyId: string;
  branchId: string;
  ownerId: string;
  cashDeskId: string;
  ownerEmail: string;
  password: string;
  /** Signed in as the owner (every permission). */
  api: Client;
  /** Run SQL inside this agency's tenant transaction (row-level security applies). */
  tenant<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** Create another user with one of the standard roles and return a signed-in client. */
  userWithRole(roleCode: string, opts?: { branchId?: string | null }): Promise<{ api: Client; userId: string; email: string }>;
}

export const TEST_PASSWORD = 'correct-horse-battery';

export async function signIn(app: FastifyInstance, email: string, password = TEST_PASSWORD): Promise<Client> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-requested-with': 'VoyageApp', 'content-type': 'application/json' }, payload: JSON.stringify({ email, password }) });
  if (res.statusCode !== 200) throw new Error(`sign-in failed for ${email}: ${res.statusCode} ${res.body}`);
  const setCookie = res.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const cookie = String(raw).split(';')[0] as string;
  return makeClient(app, cookie);
}

export async function makeAgency(overrides: { tradeName?: string } = {}): Promise<TestAgency> {
  const app = await getApp();
  const slug = uniq('ag-');
  const ownerEmail = `${uniq('owner')}@example.test`;
  const result = await withOwner((db) =>
    provisionAgency(db, {
      slug,
      legal_name: `${overrides.tradeName ?? 'Agence Test'} SARL`,
      trade_name: overrides.tradeName ?? 'Agence Test',
      city: 'Casablanca',
      status: 'active',
      owner: { email: ownerEmail, full_name: 'Propriétaire Test', password: TEST_PASSWORD },
    }),
  );
  const api = await signIn(app, ownerEmail);
  const agency: TestAgency = {
    app,
    agencyId: result.agency_id,
    branchId: result.branch_id,
    ownerId: result.owner_user_id,
    cashDeskId: result.cash_desk_id,
    ownerEmail,
    password: TEST_PASSWORD,
    api,
    tenant: (fn) => withTenant(result.agency_id, result.owner_user_id, fn),
    userWithRole: async (roleCode, opts = {}) => {
      const email = `${uniq(roleCode)}@example.test`;
      const userId = await withTenant(result.agency_id, result.owner_user_id, async (db) => {
        const role = await db.one('SELECT id FROM role WHERE code = $1', [roleCode], 'Role');
        const user = await db.insert('app_user', { email, full_name: `Test ${roleCode}`, password_hash: await hashPassword(TEST_PASSWORD), branch_id: opts.branchId ?? result.branch_id });
        await db.insert('user_role', { user_id: user.id, role_id: role.id, branch_id: opts.branchId ?? null });
        return user.id as string;
      });
      return { api: await signIn(app, email), userId, email };
    },
  };
  return agency;
}

// ── Ready-made records, written straight to the database so a module's tests do not depend on other modules' routes ──

export async function makePerson(a: TestAgency, over: Record<string, unknown> = {}): Promise<any> {
  return a.tenant((db) => db.insert('person', { first_name: 'Ahmed', last_name: uniq('Test'), sex: 'M', birth_date: '1980-05-12', nationality: 'MAR', phone: '0600000000', ...over }));
}

export interface TestDeparture {
  departure: any;
  tiers: any[];
  stays: any[];
  hotelMakkah: any;
  hotelMadinah: any;
}

/** An open Umrah departure 60 days out: 2 tiers, 2 stays (Makkah 10 nights, Madinah 4), a full price grid for 1..5 beds. */
export async function makeDeparture(a: TestAgency, over: Record<string, unknown> = {}): Promise<TestDeparture> {
  return a.tenant(async (db) => {
    const start = new Date(Date.now() + 60 * 86400_000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const plus = (days: number) => iso(new Date(start.getTime() + days * 86400_000));
    const hotelMakkah = await db.insert('hotel', { name: 'Hôtel Test Makkah', city: 'Makkah', country: 'SA', stars: 4, distance_m: 450 });
    const hotelMadinah = await db.insert('hotel', { name: 'Hôtel Test Madinah', city: 'Madinah', country: 'SA', stars: 4, distance_m: 200 });
    const departure = await db.insert('departure', {
      kind: 'umrah',
      code: uniq('OMRA-'),
      title: 'Omra test',
      destination_country: 'SA',
      departs_on: iso(start),
      returns_on: plus(14),
      status: 'open',
      capacity: 45,
      deposit_percent: 50,
      balance_due_days_before: 15,
      cancellation_policy: [
        { days_before: 30, percent: 25 },
        { days_before: 15, percent: 50 },
        { days_before: 7, percent: 100 },
      ],
      ...over,
    });
    const tiers = [
      await db.insert('departure_tier', { departure_id: departure.id, code: 'ECO', name: 'Économique', sort_order: 1 }),
      await db.insert('departure_tier', { departure_id: departure.id, code: 'CONF', name: 'Confort', sort_order: 2 }),
    ];
    const stays = [
      await db.insert('departure_stay', { departure_id: departure.id, seq: 1, city: 'Makkah', hotel_id: hotelMakkah.id, check_in: iso(start), check_out: plus(10), meal_plan: 'BB' }),
      await db.insert('departure_stay', { departure_id: departure.id, seq: 2, city: 'Madinah', hotel_id: hotelMadinah.id, check_in: plus(10), check_out: plus(14), meal_plan: 'BB' }),
    ];
    // Adult prices per bed count, in dirhams: single is dearest, five-bed cheapest.
    const adult: Record<number, number> = { 1: 32000, 2: 19900, 3: 18500, 4: 17700, 5: 16900 };
    for (const [i, tier] of tiers.entries()) {
      for (const [occ, price] of Object.entries(adult)) {
        const p = (price + i * 2400) * 100;
        await db.insert('departure_price', { departure_id: departure.id, tier_id: tier.id, occupancy: Number(occ), pax_type: 'adult', price_minor: p });
        await db.insert('departure_price', { departure_id: departure.id, tier_id: tier.id, occupancy: Number(occ), pax_type: 'child_with_bed', price_minor: p });
      }
      await db.insert('departure_price', { departure_id: departure.id, tier_id: tier.id, occupancy: 0, pax_type: 'child_no_bed', price_minor: 1100000 });
      await db.insert('departure_price', { departure_id: departure.id, tier_id: tier.id, occupancy: 0, pax_type: 'infant', price_minor: 350000 });
    }
    return { departure, tiers, stays, hotelMakkah, hotelMadinah };
  });
}

export interface TestBooking {
  booking: any;
  travellers: any[];
}

/**
 * A booking on a departure, written directly: one traveller per entry, each with a 'package' line at the grid price.
 * `travellers` gives person overrides plus optional pax_type / occupancy / share_group.
 */
export async function makeBooking(
  a: TestAgency,
  dep: TestDeparture,
  travellers: Array<Record<string, unknown>> = [{}],
  over: Record<string, unknown> = {},
): Promise<TestBooking> {
  return a.tenant(async (db) => {
    const tier = dep.tiers[0];
    const { nextRef } = await import('../src/domain/sequence');
    const { recomputeBookingTotal } = await import('../src/domain/booking-total');
    const people: any[] = [];
    for (const t of travellers) {
      const { pax_type: _p, occupancy: _o, share_group: _s, person_id, ...personOver } = t as any;
      people.push(person_id ? await db.get('person', person_id) : await db.insert('person', { first_name: 'Voyageur', last_name: uniq('T'), sex: 'M', birth_date: '1975-01-01', ...personOver }));
    }
    const booking = await db.insert('booking', {
      branch_id: a.branchId,
      ref: await nextRef(db, 'booking', 'BV'),
      kind: 'umrah',
      status: 'confirmed',
      departure_id: dep.departure.id,
      tier_id: tier.id,
      customer_person_id: people[0].id,
      sales_user_id: a.ownerId,
      travel_start: dep.departure.departs_on,
      travel_end: dep.departure.returns_on,
      confirmed_at: new Date().toISOString(),
      created_by: a.ownerId,
      ...over,
    });
    const rows: any[] = [];
    for (const [i, t] of travellers.entries()) {
      const paxType = (t.pax_type as string) ?? 'adult';
      const occupancy = (t.occupancy as number) ?? (paxType === 'child_no_bed' || paxType === 'infant' ? 0 : 4);
      const price = await db.maybeOne('SELECT price_minor FROM departure_price WHERE departure_id = $1 AND tier_id = $2 AND occupancy = $3 AND pax_type = $4', [dep.departure.id, tier.id, occupancy, paxType]);
      const priceMinor = price?.price_minor ?? 0;
      const traveller = await db.insert('booking_traveller', {
        booking_id: booking.id,
        person_id: people[i].id,
        pax_type: paxType,
        occupancy,
        tier_id: tier.id,
        share_group: (t.share_group as string) ?? null,
        is_lead: i === 0,
        price_minor: priceMinor,
      });
      await db.insert('booking_line', { booking_id: booking.id, traveller_id: traveller.id, kind: 'package', label: `Forfait ${dep.departure.title}`, quantity: 1, unit_price_minor: priceMinor, total_minor: priceMinor, status: 'confirmed', sort_order: i });
      rows.push({ ...traveller, person: people[i] });
    }
    await recomputeBookingTotal(db, booking.id);
    return { booking: await db.get('booking', booking.id), travellers: rows };
  });
}
