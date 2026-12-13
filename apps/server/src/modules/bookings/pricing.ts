// How a seat on a departure is priced: one cell of the grid (tier × occupancy × pax type), or "not sold" when the cell is absent.
import type { AgencySettings, PaxType } from '@voyage/shared';
import type { Db } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { ageOn } from './dates';
import type { DepartureRow } from './types';

export function isNoBed(paxType: PaxType): boolean {
  return paxType === 'child_no_bed' || paxType === 'infant';
}

/**
 * The room type a traveller buys. Without a bed it is always 0; with a bed it is 1 to 6.
 * `fallback` serves the kinds of sale where the room type has no meaning (free lines) and nobody sends it.
 */
export function resolveOccupancy(paxType: PaxType, occupancy: number | undefined, fallback?: number): number {
  if (isNoBed(paxType)) {
    if (occupancy !== undefined && occupancy !== 0) {
      throw ruleViolation('occupancy_invalid', 'A traveller without a bed (child without bed, infant) has occupancy 0', { pax_type: paxType, occupancy });
    }
    return 0;
  }
  const value = occupancy ?? fallback;
  if (value === undefined || value < 1) {
    throw ruleViolation('occupancy_invalid', 'Choose the room type (1 to 6 beds) for a traveller with a bed', { pax_type: paxType, occupancy: occupancy ?? null });
  }
  return value;
}

export class PriceGrid {
  private readonly cells = new Map<string, number>();

  constructor(rows: { tier_id: string; occupancy: number; pax_type: string; price_minor: number }[]) {
    for (const row of rows) this.cells.set(`${row.tier_id}|${row.occupancy}|${row.pax_type}`, row.price_minor);
  }

  /** null = this combination is not sold on the departure. */
  price(tierId: string, occupancy: number, paxType: PaxType): number | null {
    return this.cells.get(`${tierId}|${occupancy}|${paxType}`) ?? null;
  }
}

export async function loadPriceGrid(db: Db, departureId: string): Promise<PriceGrid> {
  return new PriceGrid(await db.query('SELECT tier_id, occupancy, pax_type, price_minor FROM departure_price WHERE departure_id = $1', [departureId]));
}

export type AgeBand = 'infant' | 'child' | 'adult';

/** Infant under 2, child from 2 to 11, adult from 12: the bands the price grid is built on. */
export function ageBand(age: number): AgeBand {
  if (age < 2) return 'infant';
  return age < 12 ? 'child' : 'adult';
}

export function paxBand(paxType: PaxType): AgeBand {
  if (paxType === 'infant') return 'infant';
  return paxType === 'adult' ? 'adult' : 'child';
}

/** null when the age is unknown or agrees with the pax type; otherwise what the age says the traveller is. */
export function paxAgeMismatch(paxType: PaxType, birthDate: string | null, departsOn: string): { age: number; expected: AgeBand } | null {
  if (!birthDate) return null;
  const age = ageOn(birthDate, departsOn);
  const expected = ageBand(age);
  return expected === paxBand(paxType) ? null : { age, expected };
}

/** Sale amount of a line. Quantities have at most two decimals, prices are whole centimes. */
export function lineTotal(quantity: number, unitPriceMinor: number): number {
  return Math.round(quantity * unitPriceMinor);
}

/** The deposit rule of a file: the departure's when it has one, the agency's otherwise. */
export function depositRule(departure: DepartureRow | null, settings: AgencySettings): { deposit_percent: number; balance_due_days_before: number } {
  if (departure) return { deposit_percent: departure.deposit_percent, balance_due_days_before: departure.balance_due_days_before };
  return { deposit_percent: settings.deposit_percent, balance_due_days_before: settings.balance_due_days_before };
}
