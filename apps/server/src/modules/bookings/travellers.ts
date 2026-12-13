// Travellers of a file. On a departure each one buys a seat (tier × room type × pax type) priced from the grid and carried
// by one `package` line; on the other kinds of sale a traveller is only a person on the file.
import type { PaxType } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { badRequest, notFound, ruleViolation } from '../../core/errors';
import type { Ctx } from '../../core/http';
import { isNoBed, loadPriceGrid, paxAgeMismatch, type PriceGrid, resolveOccupancy } from './pricing';
import { assertCapacity, assertFeeAllowed, assertNotAlreadyBooked, bedUsers, type FeeProposal, holdsSeats, proposeTravellerFee } from './rules';
import type { TravellerInput, TravellerPatch } from './schemas';
import { activeTravellers, loadDeparture, nextSortOrder } from './store';
import { type BookingRow, type DepartureRow, isDepartureKind, type LineRow, type PersonRow, personName, type TravellerRow } from './types';

export interface DepartureContext {
  departure: DepartureRow;
  tiers: Map<string, { id: string; code: string; name: string }>;
  grid: PriceGrid;
}

export async function loadDepartureContext(db: Db, departureId: string, lock: boolean): Promise<DepartureContext> {
  const departure = await loadDeparture(db, departureId, lock);
  const tiers = await db.query<{ id: string; code: string; name: string }>('SELECT id, code, name FROM departure_tier WHERE departure_id = $1 ORDER BY sort_order, name', [departureId]);
  return { departure, tiers: new Map(tiers.map((t) => [t.id, t])), grid: await loadPriceGrid(db, departureId) };
}

export interface Seat {
  pax_type: PaxType;
  occupancy: number;
  tier_id: string | null;
  price_minor: number;
}

interface SeatWish {
  pax_type?: PaxType;
  occupancy?: number;
  tier_id?: string | null;
}

/** The departure's tier when it has only one: nobody has to choose it. */
export function soleTierId(dc: DepartureContext): string | null {
  return dc.tiers.size === 1 ? ([...dc.tiers.keys()][0] ?? null) : null;
}

/** The seat asked for, at the grid's price. Refuses a tier of another departure and a combination that is not sold. */
export function priceSeat(dc: DepartureContext, defaultTierId: string | null, wish: SeatWish): Seat {
  const paxType = wish.pax_type ?? 'adult';
  const occupancy = resolveOccupancy(paxType, wish.occupancy);
  const tierId = wish.tier_id ?? defaultTierId ?? soleTierId(dc);
  if (!tierId) throw badRequest('Choose a tier (tier_id) for the file or for each traveller');
  const tier = dc.tiers.get(tierId);
  if (!tier) throw ruleViolation('tier_invalid', 'This tier does not belong to the departure', { tier_id: tierId, departure_id: dc.departure.id });
  const price = dc.grid.price(tierId, occupancy, paxType);
  if (price === null) {
    throw ruleViolation('not_sold', `${tier.name} is not sold for ${paxType} in room type ${occupancy}`, { tier_id: tierId, occupancy, pax_type: paxType });
  }
  return { pax_type: paxType, occupancy, tier_id: tierId, price_minor: price };
}

/** A traveller of a file made of free lines: a person and a pax type, nothing to price. */
function unpricedSeat(wish: SeatWish): Seat {
  if (wish.tier_id) throw badRequest('A file without a departure has no tier');
  const paxType = wish.pax_type ?? 'adult';
  return { pax_type: paxType, occupancy: resolveOccupancy(paxType, wish.occupancy, 1), tier_id: null, price_minor: 0 };
}

/** The pax type must agree with the age at departure. A holder of bookings.confirm may keep it with a reason, which is journalled. */
async function checkPaxAge(ctx: Ctx, booking: BookingRow, person: PersonRow, paxType: PaxType, departsOn: string, reason: string | null | undefined): Promise<void> {
  const mismatch = paxAgeMismatch(paxType, person.birth_date, departsOn);
  if (!mismatch) return;
  if (ctx.can('bookings.confirm') && reason) {
    await ctx.audit('booking.pax_type_overridden', 'booking', booking.id, `${booking.ref}: ${personName(person)} gardé en ${paxType} à ${mismatch.age} ans`, {
      person_id: person.id,
      pax_type: paxType,
      age: mismatch.age,
      reason,
    });
    return;
  }
  throw ruleViolation('pax_type_age', `${personName(person)} will be ${mismatch.age} at departure: that is ${mismatch.expected}, not ${paxType}`, {
    person_id: person.id,
    age: mismatch.age,
    pax_type: paxType,
    expected: mismatch.expected,
    overridable: ctx.can('bookings.confirm'),
  });
}

async function loadPersons(db: Db, ids: string[]): Promise<Map<string, PersonRow>> {
  const unique = [...new Set(ids)];
  const rows = await db.query<PersonRow>('SELECT * FROM person WHERE id = ANY($1::uuid[])', [unique]);
  if (rows.length !== unique.length) throw notFound('Person');
  return new Map(rows.map((p) => [p.id, p]));
}

/** Keeps the traveller's `package` line equal to their seat and price; writes it when it does not exist yet. */
async function syncPackageLine(ctx: Ctx, booking: BookingRow, departure: DepartureRow, traveller: TravellerRow): Promise<void> {
  const details = { tier_id: traveller.tier_id, occupancy: traveller.occupancy, pax_type: traveller.pax_type };
  const line = await ctx.db.maybeOne<LineRow>(
    `SELECT * FROM booking_line WHERE booking_id = $1 AND traveller_id = $2 AND kind = 'package' AND status <> 'cancelled' ORDER BY created_at, id LIMIT 1`,
    [booking.id, traveller.id],
  );
  if (line) {
    await ctx.db.update('booking_line', line.id, { unit_price_minor: traveller.price_minor, total_minor: traveller.price_minor, details });
    return;
  }
  await ctx.db.insert('booking_line', {
    booking_id: booking.id,
    traveller_id: traveller.id,
    kind: 'package',
    label: `Forfait ${departure.title}`,
    details,
    quantity: 1,
    unit_price_minor: traveller.price_minor,
    total_minor: traveller.price_minor,
    vat_rate_bp: ctx.settings.margin_vat_rate_bp,
    starts_on: departure.departs_on,
    ends_on: departure.returns_on,
    status: booking.status === 'confirmed' ? 'confirmed' : 'pending',
    sort_order: await nextSortOrder(ctx.db, booking.id),
  });
}

async function setLead(db: Db, bookingId: string, travellerId: string): Promise<void> {
  await db.exec('UPDATE booking_traveller SET is_lead = (id = $2) WHERE booking_id = $1 AND (is_lead OR id = $2)', [bookingId, travellerId]);
}

/** When nobody leads the file yet and the customer travels, the customer leads. Nobody else is chosen silently. */
export async function defaultLead(db: Db, booking: Pick<BookingRow, 'id' | 'customer_person_id'>): Promise<void> {
  if (!booking.customer_person_id) return;
  await db.exec(
    `UPDATE booking_traveller SET is_lead = true
     WHERE booking_id = $1 AND person_id = $2 AND status = 'active'
       AND NOT EXISTS (SELECT 1 FROM booking_traveller x WHERE x.booking_id = $1 AND x.status = 'active' AND x.is_lead)`,
    [booking.id, booking.customer_person_id],
  );
}

/** After the lead has left a file, someone must answer for the group: the customer if travelling, else the first adult. */
async function promoteLead(db: Db, booking: BookingRow): Promise<TravellerRow | null> {
  const next = await db.maybeOne<TravellerRow>(
    `SELECT * FROM booking_traveller bt
     WHERE bt.booking_id = $1 AND bt.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM booking_traveller x WHERE x.booking_id = $1 AND x.status = 'active' AND x.is_lead)
     ORDER BY (bt.person_id = $2::uuid) DESC NULLS LAST, (bt.pax_type = 'adult') DESC, bt.created_at, bt.id LIMIT 1`,
    [booking.id, booking.customer_person_id],
  );
  if (!next) return null;
  await db.exec('UPDATE booking_traveller SET is_lead = true WHERE id = $1', [next.id]);
  return next;
}

async function checkMahram(db: Db, personId: string, mahramPersonId: string | null | undefined): Promise<void> {
  if (!mahramPersonId) return;
  if (mahramPersonId === personId) throw badRequest('A traveller cannot be their own mahram');
  await db.get('person', mahramPersonId, 'Mahram');
}

/**
 * Puts people on the file. On a departure each gets a priced seat and a package line; the departure row must be locked
 * by the caller. A person whose earlier row in this file was cancelled takes that row back instead of a second one.
 */
export async function addTravellers(ctx: Ctx, booking: BookingRow, dc: DepartureContext | null, inputs: TravellerInput[]): Promise<TravellerRow[]> {
  if (inputs.length === 0) return [];
  const personIds = inputs.map((i) => i.person_id);
  if (new Set(personIds).size !== personIds.length) throw badRequest('The same person is listed twice');
  if (inputs.filter((i) => i.is_lead === true).length > 1) throw badRequest('Only one traveller can be the lead');
  const persons = await loadPersons(ctx.db, personIds);

  const existing = await ctx.db.query<TravellerRow>('SELECT * FROM booking_traveller WHERE booking_id = $1', [booking.id]);
  const rowByPerson = new Map(existing.map((t) => [t.person_id, t]));
  for (const person of persons.values()) {
    if (rowByPerson.get(person.id)?.status === 'active') {
      throw ruleViolation('already_booked', `${personName(person)} is already a traveller of this file`, { person_id: person.id, booking_id: booking.id, booking_ref: booking.ref });
    }
  }
  if (dc) await assertNotAlreadyBooked(ctx.db, dc.departure.id, personIds, booking.id);

  const seats: Seat[] = [];
  for (const input of inputs) {
    const person = persons.get(input.person_id) as PersonRow;
    await checkMahram(ctx.db, input.person_id, input.mahram_person_id);
    if (dc) {
      const seat = priceSeat(dc, booking.tier_id, input);
      await checkPaxAge(ctx, booking, person, seat.pax_type, dc.departure.departs_on, input.age_override_reason);
      seats.push(seat);
    } else {
      seats.push(unpricedSeat(input));
    }
  }
  if (dc && holdsSeats(booking, ctx.now)) {
    await assertCapacity(ctx.db, dc.departure, booking.id, bedUsers(existing) + seats.filter((s) => s.occupancy > 0).length, ctx.now);
  }

  const rows: TravellerRow[] = [];
  for (const [index, input] of inputs.entries()) {
    const seat = seats[index] as Seat;
    const values = { ...seat, share_group: input.share_group ?? null, mahram_person_id: input.mahram_person_id ?? null, notes: input.notes ?? null, is_lead: false };
    const cancelled = rowByPerson.get(input.person_id);
    const row = cancelled
      ? await ctx.db.update<TravellerRow>('booking_traveller', cancelled.id, { ...values, status: 'active', cancelled_at: null })
      : // Rows written in one transaction share the same now(): a millisecond apart keeps them in the order they were given.
        await ctx.db.insert<TravellerRow>('booking_traveller', { booking_id: booking.id, person_id: input.person_id, ...values, created_at: new Date(ctx.now.getTime() + index) });
    if (dc) await syncPackageLine(ctx, booking, dc.departure, row);
    rows.push(row);
  }

  const lead = inputs.find((i) => i.is_lead === true);
  const leadRow = lead ? rows.find((r) => r.person_id === lead.person_id) : undefined;
  if (leadRow) await setLead(ctx.db, booking.id, leadRow.id);
  else await defaultLead(ctx.db, booking);
  return rows;
}

function assertActive(traveller: TravellerRow): void {
  if (traveller.status !== 'active') throw ruleViolation('traveller_cancelled', 'This traveller is cancelled', { traveller_id: traveller.id });
}

/** Changes a traveller. When the seat itself changes (pax type, room type, tier) the price is taken again from the grid. */
export async function patchTraveller(ctx: Ctx, booking: BookingRow, dc: DepartureContext | null, traveller: TravellerRow, patch: TravellerPatch): Promise<TravellerRow> {
  assertActive(traveller);
  const changes: Row = { share_group: patch.share_group, notes: patch.notes };
  let seatChanged = false;

  if (patch.pax_type !== undefined || patch.occupancy !== undefined || patch.tier_id !== undefined) {
    const paxType = patch.pax_type ?? traveller.pax_type;
    // Moving between "with a bed" and "without" needs a room type of its own; otherwise the current one stays.
    const currentOccupancy = isNoBed(paxType) === isNoBed(traveller.pax_type) ? traveller.occupancy : undefined;
    const wish: SeatWish = { pax_type: paxType, occupancy: patch.occupancy ?? currentOccupancy, tier_id: patch.tier_id === undefined ? traveller.tier_id : patch.tier_id };
    const seat = dc ? priceSeat(dc, booking.tier_id, wish) : unpricedSeat(wish);
    seatChanged = seat.pax_type !== traveller.pax_type || seat.occupancy !== traveller.occupancy || seat.tier_id !== traveller.tier_id;
    if (seatChanged) {
      if (dc && seat.pax_type !== traveller.pax_type) {
        const person = await ctx.db.get<PersonRow>('person', traveller.person_id, 'Person');
        await checkPaxAge(ctx, booking, person, seat.pax_type, dc.departure.departs_on, patch.age_override_reason);
      }
      if (dc && seat.occupancy > 0 && traveller.occupancy === 0 && holdsSeats(booking, ctx.now)) {
        await assertCapacity(ctx.db, dc.departure, booking.id, bedUsers(await activeTravellers(ctx.db, booking.id)) + 1, ctx.now);
      }
      Object.assign(changes, seat);
    }
  }
  if (patch.mahram_person_id !== undefined) {
    await checkMahram(ctx.db, traveller.person_id, patch.mahram_person_id);
    changes.mahram_person_id = patch.mahram_person_id;
  }
  if (patch.is_lead === false) changes.is_lead = false;

  const updated = await ctx.db.update<TravellerRow>('booking_traveller', traveller.id, changes, 'Traveller');
  if (dc && seatChanged) await syncPackageLine(ctx, booking, dc.departure, updated);
  if (patch.is_lead === true) await setLead(ctx.db, booking.id, traveller.id);
  return { ...updated, is_lead: patch.is_lead ?? updated.is_lead };
}

/** A price agreed outside the grid. It holds until the seat itself is changed. */
export async function setTravellerPrice(ctx: Ctx, booking: BookingRow, departure: DepartureRow, traveller: TravellerRow, priceMinor: number): Promise<TravellerRow> {
  assertActive(traveller);
  const updated = await ctx.db.update<TravellerRow>('booking_traveller', traveller.id, { price_minor: priceMinor }, 'Traveller');
  await syncPackageLine(ctx, booking, departure, updated);
  return updated;
}

async function ownLinesTotal(db: Db, bookingId: string, travellerId: string): Promise<number> {
  const total = await db.scalar<number>(
    `SELECT coalesce(sum(total_minor), 0)::bigint FROM booking_line WHERE booking_id = $1 AND traveller_id = $2 AND status <> 'cancelled' AND kind <> 'penalty'`,
    [bookingId, travellerId],
  );
  return total ?? 0;
}

/** What cancelling this traveller today would keep, by the departure's scale. Read by the file screen before the action. */
export async function travellerFeeProposal(db: Db, booking: BookingRow, departure: DepartureRow | null, traveller: TravellerRow, today: string): Promise<FeeProposal> {
  return proposeTravellerFee(booking, departure, traveller, await ownLinesTotal(db, booking.id, traveller.id), today);
}

export interface TravellerCancellation {
  fee_minor: number;
  proposal: FeeProposal;
  person: PersonRow;
  new_lead: TravellerRow | null;
}

/**
 * One traveller leaves and the file lives on. Their lines are cancelled; the fee kept, if any, becomes a `penalty` line
 * so the file's total stays the sum of its lines.
 */
export async function cancelTraveller(
  ctx: Ctx,
  booking: BookingRow,
  departure: DepartureRow | null,
  traveller: TravellerRow,
  input: { fee_minor?: number; today: string },
): Promise<TravellerCancellation> {
  assertActive(traveller);
  if (isDepartureKind(booking.kind) && (await activeTravellers(ctx.db, booking.id)).length <= 1) {
    throw ruleViolation('last_traveller', 'This is the last traveller of the file: cancel the file instead', { traveller_id: traveller.id });
  }
  const proposal = await travellerFeeProposal(ctx.db, booking, departure, traveller, input.today);
  const fee = input.fee_minor ?? proposal.fee_minor;
  assertFeeAllowed(fee, proposal);
  const person = await ctx.db.get<PersonRow>('person', traveller.person_id, 'Person');

  await ctx.db.exec(`UPDATE booking_line SET status = 'cancelled' WHERE booking_id = $1 AND traveller_id = $2 AND status <> 'cancelled' AND kind <> 'penalty'`, [booking.id, traveller.id]);
  if (fee > 0) {
    await ctx.db.insert('booking_line', {
      booking_id: booking.id,
      traveller_id: traveller.id,
      kind: 'penalty',
      label: `Frais d'annulation — ${personName(person)}`,
      quantity: 1,
      unit_price_minor: fee,
      total_minor: fee,
      status: 'confirmed',
      sort_order: await nextSortOrder(ctx.db, booking.id),
    });
  }
  const kept = await ctx.db.scalar<number>(
    `SELECT coalesce(sum(total_minor), 0)::bigint FROM booking_line WHERE booking_id = $1 AND traveller_id = $2 AND kind = 'penalty' AND status <> 'cancelled'`,
    [booking.id, traveller.id],
  );
  await ctx.db.update('booking_traveller', traveller.id, { status: 'cancelled', cancelled_at: ctx.now, cancel_fee_minor: kept ?? 0, is_lead: false }, 'Traveller');
  const newLead = traveller.is_lead ? await promoteLead(ctx.db, booking) : null;
  return { fee_minor: fee, proposal, person, new_lead: newLead };
}

export interface TravellerReplacement {
  successor: TravellerRow;
  from: PersonRow;
  to: PersonRow;
}

/**
 * Name change: another person takes the seat as it is (tier, room type, share group, lead, price and lines). The person
 * who leaves keeps a cancelled row without fee, so papers and visa prepared in their name are never read as the newcomer's.
 */
export async function replaceTraveller(
  ctx: Ctx,
  booking: BookingRow,
  dc: DepartureContext | null,
  traveller: TravellerRow,
  input: { person_id: string; age_override_reason?: string | null },
): Promise<TravellerReplacement> {
  assertActive(traveller);
  if (input.person_id === traveller.person_id) throw badRequest('This person already holds the seat');
  const to = await ctx.db.get<PersonRow>('person', input.person_id, 'Person');
  const from = await ctx.db.get<PersonRow>('person', traveller.person_id, 'Person');
  const earlier = await ctx.db.maybeOne<TravellerRow>('SELECT * FROM booking_traveller WHERE booking_id = $1 AND person_id = $2', [booking.id, to.id]);
  if (earlier?.status === 'active') {
    throw ruleViolation('already_booked', `${personName(to)} is already a traveller of this file`, { person_id: to.id, booking_id: booking.id, booking_ref: booking.ref });
  }
  if (dc) {
    await assertNotAlreadyBooked(ctx.db, dc.departure.id, [to.id], booking.id);
    await checkPaxAge(ctx, booking, to, traveller.pax_type, dc.departure.departs_on, input.age_override_reason);
  }

  const seat = {
    pax_type: traveller.pax_type,
    occupancy: traveller.occupancy,
    tier_id: traveller.tier_id,
    share_group: traveller.share_group,
    price_minor: traveller.price_minor,
    is_lead: traveller.is_lead,
    mahram_person_id: null,
    notes: null,
  };
  // The leaver's row is closed first, so the file never has two leads or two holders of one seat.
  await ctx.db.update('booking_traveller', traveller.id, { status: 'cancelled', cancelled_at: ctx.now, is_lead: false }, 'Traveller');
  const successor = earlier
    ? await ctx.db.update<TravellerRow>('booking_traveller', earlier.id, { ...seat, status: 'active', cancelled_at: null })
    : await ctx.db.insert<TravellerRow>('booking_traveller', { booking_id: booking.id, person_id: to.id, ...seat, created_at: traveller.created_at });
  await ctx.db.exec(`UPDATE booking_line SET traveller_id = $3 WHERE booking_id = $1 AND traveller_id = $2 AND status <> 'cancelled' AND kind <> 'penalty'`, [
    booking.id,
    traveller.id,
    successor.id,
  ]);
  return { successor, from, to };
}
