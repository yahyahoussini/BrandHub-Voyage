// Everything that reads a departure: its parts, its head-count and seats left, the price grid shaped for a screen,
// and `readiness` — the checklist that tells the agency what is still missing before the group can be sold and sent.
import { PAX_TYPES } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import type { Ctx } from '../../core/http';
import { visibleRows } from './shared';

// ── Head-count and seats ──
// A place is taken by a traveller who uses a bed (occupancy > 0) in a confirmed booking, or in an option that still holds.
// Infants and children without a bed take no place. An option holds only until option_expires_at; one without an expiry
// holds nothing. This is the rule the bookings module sells by (its seatsTaken): the two must count the same way,
// or the list would show places the booking screen then refuses.
// seats_left is null when the departure has no capacity set, and never below 0.
export const SUMMARY_COLUMNS = `
  s.pax_confirmed, s.pax_option, s.pax_quote, s.beds_confirmed, s.bookings_confirmed, s.sold_minor, s.paid_minor, s.balance_minor, s.bookings_cancelled, s.to_refund_minor,
  o.beds_option_held,
  CASE WHEN d.capacity IS NOT NULL THEN greatest(d.capacity - s.beds_confirmed - o.beds_option_held, 0) END AS seats_left`;

export const SUMMARY_JOINS = `
  JOIN v_departure_summary s ON s.departure_id = d.id
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS beds_option_held
    FROM booking b
    JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active' AND bt.occupancy > 0
    WHERE b.departure_id = d.id AND b.status = 'option' AND b.option_expires_at > now()
  ) o`;

/** Beds held right now: confirmed travellers plus unexpired options. What the capacity may not go below. */
export async function bedsHeld(db: Db, departureId: string): Promise<number> {
  const row = await db.one<{ held: number }>(`SELECT s.beds_confirmed + o.beds_option_held AS held FROM departure d ${SUMMARY_JOINS} WHERE d.id = $1`, [departureId], 'Departure');
  return row.held;
}

export async function departureSummary(db: Db, departureId: string): Promise<Row> {
  return db.one(`SELECT d.capacity, ${SUMMARY_COLUMNS} FROM departure d ${SUMMARY_JOINS} WHERE d.id = $1`, [departureId], 'Departure');
}

// ── Parts ──
export function listTiers(db: Db, departureId: string): Promise<Row[]> {
  return db.query('SELECT * FROM departure_tier WHERE departure_id = $1 ORDER BY sort_order, code', [departureId]);
}

export function listStays(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT s.*, t.code AS tier_code, h.name AS hotel_name, h.stars AS hotel_stars, h.distance_m AS hotel_distance_m
     FROM departure_stay s
     LEFT JOIN departure_tier t ON t.id = s.tier_id
     LEFT JOIN hotel h ON h.id = s.hotel_id
     WHERE s.departure_id = $1
     ORDER BY s.seq, s.check_in, s.created_at`,
    [departureId],
  );
}

export function listFlights(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT f.*, sup.name AS airline_supplier_name
     FROM departure_flight f
     LEFT JOIN supplier sup ON sup.id = f.airline_supplier_id
     WHERE f.departure_id = $1
     ORDER BY array_position(ARRAY['outbound','internal','return'], f.direction), f.seq, f.departs_at NULLS LAST, f.created_at`,
    [departureId],
  );
}

export function listPrices(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT p.* FROM departure_price p JOIN departure_tier t ON t.id = p.tier_id
     WHERE p.departure_id = $1
     ORDER BY t.sort_order, t.code, array_position(ARRAY['adult','child_with_bed','child_no_bed','infant'], p.pax_type), p.occupancy`,
    [departureId],
  );
}

export async function listExtras(ctx: Ctx, departureId: string): Promise<Row[]> {
  const rows = await ctx.db.query(
    `SELECT e.*, sc.code AS service_code, sc.kind AS service_kind
     FROM departure_extra e LEFT JOIN service_catalog sc ON sc.id = e.service_catalog_id
     WHERE e.departure_id = $1
     ORDER BY e.sort_order, lower(e.name), e.created_at`,
    [departureId],
  );
  return visibleRows(ctx, rows);
}

export async function listInventory(ctx: Ctx, departureId: string): Promise<Row[]> {
  const rows = await ctx.db.query(
    `SELECT i.*, s.seq AS stay_seq, s.city AS stay_city, h.name AS hotel_name,
            i.rooms_count - i.rooms_released AS rooms_held,
            (i.rooms_count - i.rooms_released) * i.room_capacity AS beds_held
     FROM departure_room_inventory i
     JOIN departure_stay s ON s.id = i.stay_id
     LEFT JOIN hotel h ON h.id = s.hotel_id
     WHERE i.departure_id = $1
     ORDER BY s.seq, s.check_in, i.room_capacity`,
    [departureId],
  );
  return visibleRows(ctx, rows);
}

export function listStaff(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT st.*, u.full_name AS user_name, nullif(concat_ws(' ', p.first_name, p.last_name), '') AS person_name,
            coalesce(st.full_name, u.full_name, nullif(concat_ws(' ', p.first_name, p.last_name), '')) AS display_name
     FROM departure_staff st
     LEFT JOIN app_user u ON u.id = st.user_id
     LEFT JOIN person p ON p.id = st.person_id
     WHERE st.departure_id = $1
     ORDER BY array_position(ARRAY['group_leader','mourchid','guide','doctor','assistant'], st.role), st.created_at`,
    [departureId],
  );
}

// ── Price grid ──
const OCCUPANCIES = [1, 2, 3, 4, 5, 6] as const;

/**
 * The grid as a screen draws it: one block per tier; `adult` and `child_with_bed` are six cells for rooms of 1 to 6 beds,
 * `child_no_bed` and `infant` one cell each. null = not sold in that combination.
 */
export async function priceGrid(db: Db, departure: Row): Promise<Row> {
  const tiers = await listTiers(db, departure.id);
  const prices = await listPrices(db, departure.id);
  const cell = (tierId: string, paxType: string, occupancy: number): number | null =>
    prices.find((p) => p.tier_id === tierId && p.pax_type === paxType && p.occupancy === occupancy)?.price_minor ?? null;
  return {
    departure_id: departure.id,
    currency: departure.currency,
    occupancies: [...OCCUPANCIES],
    pax_types: [...PAX_TYPES],
    tiers: tiers.map((t) => ({
      tier_id: t.id,
      code: t.code,
      name: t.name,
      sort_order: t.sort_order,
      adult: OCCUPANCIES.map((o) => cell(t.id, 'adult', o)),
      child_with_bed: OCCUPANCIES.map((o) => cell(t.id, 'child_with_bed', o)),
      child_no_bed: cell(t.id, 'child_no_bed', 0),
      infant: cell(t.id, 'infant', 0),
    })),
  };
}

// ── Readiness ──
export interface ReadinessItem {
  code: string;
  ok: boolean;
  /** true = the departure cannot be opened for sale (or stay open) while this is missing. */
  blocking: boolean;
  message: string;
}

/** What a departure must have to be on sale: somewhere to put people, a price to charge, a number of places. */
function saleItems(departure: Row, tierCount: number, adultPriceCount: number): ReadinessItem[] {
  return [
    { code: 'tiers', blocking: true, ok: tierCount > 0, message: tierCount > 0 ? `${tierCount} tier(s).` : 'Add at least one tier (hotel level).' },
    { code: 'prices', blocking: true, ok: adultPriceCount > 0, message: adultPriceCount > 0 ? 'Adult prices are set.' : 'Set at least one adult price.' },
    {
      code: 'capacity',
      blocking: true,
      ok: (departure.capacity ?? 0) > 0,
      message: (departure.capacity ?? 0) > 0 ? `${departure.capacity} places.` : 'Set the number of places (capacity).',
    },
  ];
}

/** The sale requirements that are not met, straight from the database. */
export async function saleBlockers(db: Db, departure: Row): Promise<ReadinessItem[]> {
  const counts = await db.one<{ tiers: number; adult_prices: number }>(
    `SELECT (SELECT count(*)::int FROM departure_tier WHERE departure_id = $1) AS tiers,
            (SELECT count(*)::int FROM departure_price WHERE departure_id = $1 AND pax_type = 'adult') AS adult_prices`,
    [departure.id],
  );
  return saleItems(departure, counts.tiers, counts.adult_prices).filter((i) => !i.ok);
}

/** After a change to an open departure: it must still be sellable, otherwise the change is refused (close it first). */
export async function assertStillSellable(db: Db, departure: Row): Promise<void> {
  if (departure.status !== 'open') return;
  const missing = await saleBlockers(db, departure);
  if (missing.length > 0) {
    throw ruleViolation('not_ready', 'An open departure must keep at least one tier, one adult price and its capacity. Close it before removing them.', {
      missing: missing.map(({ code, message }) => ({ code, message })),
    });
  }
}

/** First night of the trip that no stay of this tier covers, or null when every night has a bed. */
function firstUncoveredNight(departure: Row, stays: Row[], tierId: string | null): string | null {
  const applicable = stays.filter((s) => s.tier_id === null || s.tier_id === tierId).sort((x, y) => (x.check_in < y.check_in ? -1 : 1));
  let covered: string = departure.departs_on;
  for (const stay of applicable) {
    if (stay.check_in > covered) break;
    if (stay.check_out > covered) covered = stay.check_out;
  }
  return covered < departure.returns_on ? covered : null;
}

interface Parts {
  tiers: Row[];
  stays: Row[];
  flights: Row[];
  prices: Row[];
  inventory: Row[];
  nusukContract: Row | null;
}

export function buildReadiness(departure: Row, parts: Parts): { can_open: boolean; complete: boolean; items: ReadinessItem[] } {
  const { tiers, stays, flights, prices, inventory, nusukContract } = parts;
  const adultPrices = prices.filter((p) => p.pax_type === 'adult');
  const items = saleItems(departure, tiers.length, adultPrices.length);
  const advise = (code: string, ok: boolean, message: string): void => void items.push({ code, ok, blocking: false, message });

  const unpriced = tiers.filter((t) => !adultPrices.some((p) => p.tier_id === t.id));
  advise(
    'prices_every_tier',
    tiers.length > 0 && unpriced.length === 0,
    tiers.length === 0 ? 'No tier to price yet.' : unpriced.length === 0 ? 'Every tier has an adult price.' : `No adult price for: ${unpriced.map((t) => t.code).join(', ')}.`,
  );

  const gaps = (tiers.length > 0 ? tiers : [{ id: null, code: null }])
    .map((t) => ({ tier: t.code as string | null, night: firstUncoveredNight(departure, stays, t.id) }))
    .filter((g) => g.night !== null);
  advise(
    'stays',
    gaps.length === 0,
    gaps.length === 0 ? 'Stays cover every night of the trip.' : `No stay for the night of ${gaps.map((g) => (g.tier ? `${g.night} (${g.tier})` : g.night)).join(', ')}.`,
  );

  const missingFlights = (['outbound', 'return'] as const).filter((d) => !flights.some((f) => f.direction === d));
  advise('flights', missingFlights.length === 0, missingFlights.length === 0 ? 'Outbound and return flights are recorded.' : `Missing flight: ${missingFlights.join(', ')}.`);

  const roomless = stays.filter((s) => !inventory.some((i) => i.stay_id === s.id && i.rooms_count - i.rooms_released > 0));
  advise(
    'inventory',
    stays.length > 0 && roomless.length === 0,
    stays.length === 0 ? 'No stay to hold rooms for yet.' : roomless.length === 0 ? 'Rooms are held for every stay.' : `No rooms held for: ${roomless.map((s) => `${s.city} (${s.check_in})`).join(', ')}.`,
  );

  if (departure.kind === 'umrah') {
    advise('saudi_company', departure.saudi_company_id !== null, departure.saudi_company_id !== null ? 'Saudi Umrah company chosen.' : 'Choose the Saudi Umrah company.');
    let nusukProblem: string | null = null;
    if (!nusukContract) nusukProblem = 'Choose the Nusuk contract the visas will be requested under.';
    else if (nusukContract.status !== 'active') nusukProblem = `The Nusuk contract is ${nusukContract.status}, not active.`;
    else if ((nusukContract.starts_on && nusukContract.starts_on > departure.departs_on) || (nusukContract.ends_on && nusukContract.ends_on < departure.returns_on)) {
      nusukProblem = `The Nusuk contract (${nusukContract.starts_on ?? '…'} to ${nusukContract.ends_on ?? '…'}) does not cover the travel dates.`;
    }
    advise('nusuk_contract', nusukProblem === null, nusukProblem ?? 'The Nusuk contract is valid on the travel dates.');
    advise('visa_deadline', departure.visa_deadline !== null, departure.visa_deadline !== null ? `Visa deadline: ${departure.visa_deadline}.` : 'Set the visa deadline.');
  }

  return { can_open: items.every((i) => i.ok || !i.blocking), complete: items.every((i) => i.ok), items };
}

/** GET /departures/:id — the departure with everything its screen shows. */
export async function departureDetail(ctx: Ctx, departure: Row): Promise<Row> {
  const tiers = await listTiers(ctx.db, departure.id);
  const stays = await listStays(ctx.db, departure.id);
  const flights = await listFlights(ctx.db, departure.id);
  const prices = await listPrices(ctx.db, departure.id);
  const inventory = await listInventory(ctx, departure.id);
  const nusukContract = await ctx.db.find('supplier_contract', departure.nusuk_contract_id);
  const saudiCompany = await ctx.db.find('supplier', departure.saudi_company_id);
  return {
    ...departure,
    saudi_company: saudiCompany && { id: saudiCompany.id, name: saudiCompany.name, is_active: saudiCompany.is_active },
    nusuk_contract: nusukContract && {
      id: nusukContract.id,
      reference: nusukContract.reference,
      season_label: nusukContract.season_label,
      starts_on: nusukContract.starts_on,
      ends_on: nusukContract.ends_on,
      status: nusukContract.status,
    },
    tiers,
    stays,
    flights,
    prices,
    extras: await listExtras(ctx, departure.id),
    inventory,
    staff: await listStaff(ctx.db, departure.id),
    summary: await departureSummary(ctx.db, departure.id),
    readiness: buildReadiness(departure, { tiers, stays, flights, prices, inventory, nusukContract }),
  };
}
