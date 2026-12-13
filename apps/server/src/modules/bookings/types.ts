// Row shapes the bookings module reads and writes. Field names are the table columns (db/migrations/0004, 0005).
import type { BookingKind, BookingLineKind, BookingLineStatus, BookingStatus, DepartureKind, DepartureStatus, PaxType } from '@voyage/shared';
import type { Row } from '../../core/db';

export interface BookingRow extends Row {
  id: string;
  branch_id: string | null;
  ref: string;
  kind: BookingKind;
  status: BookingStatus;
  departure_id: string | null;
  tier_id: string | null;
  customer_person_id: string | null;
  organisation_id: string | null;
  partner_id: string | null;
  sales_user_id: string | null;
  currency: string;
  total_minor: number;
  discount_minor: number;
  option_expires_at: Date | null;
  cancellation_fee_minor: number;
  travel_start: string | null;
  travel_end: string | null;
  version: number;
}

export interface TravellerRow extends Row {
  id: string;
  booking_id: string;
  person_id: string;
  pax_type: PaxType;
  occupancy: number;
  tier_id: string | null;
  share_group: string | null;
  is_lead: boolean;
  price_minor: number;
  mahram_person_id: string | null;
  status: 'active' | 'cancelled';
  cancel_fee_minor: number;
}

export interface LineRow extends Row {
  id: string;
  booking_id: string;
  traveller_id: string | null;
  kind: BookingLineKind;
  label: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  cost_minor: number;
  cost_currency: string;
  fx_rate: number;
  cost_mad_minor: number;
  status: BookingLineStatus;
  sort_order: number;
}

export interface CancellationStep {
  days_before: number;
  percent: number;
}

export interface DepartureRow extends Row {
  id: string;
  kind: DepartureKind;
  code: string;
  title: string;
  status: DepartureStatus;
  departs_on: string;
  returns_on: string;
  capacity: number | null;
  currency: string;
  deposit_percent: number;
  balance_due_days_before: number;
  cancellation_policy: CancellationStep[];
}

export interface PersonRow extends Row {
  id: string;
  first_name: string;
  last_name: string;
  sex: 'M' | 'F' | null;
  birth_date: string | null;
}

/** Seats on a departure, priced from its grid. The other three kinds are made of free lines. */
export function isDepartureKind(kind: BookingKind): kind is 'umrah' | 'organised_tour' {
  return kind === 'umrah' || kind === 'organised_tour';
}

export function personName(person: { first_name: string; last_name: string }): string {
  return `${person.first_name} ${person.last_name}`.trim();
}

/** Statuses in which the file can still be worked on. */
export const OPEN_STATUSES: BookingStatus[] = ['quote', 'option', 'confirmed'];
