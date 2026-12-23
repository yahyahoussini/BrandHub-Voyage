// What the server answers, typed from its handlers (apps/server/src/modules/bookings, crm, catalogue, departures, money).
// Field names are the table columns; computed fields sit beside them. Nothing here is renamed.
import type { BookingKind, BookingLineKind, BookingLineStatus, BookingStatus, DepartureKind, DepartureStatus, Locale, PaxType, PaymentMethod, RefundStatus, ServiceKind, VatRegime } from '@voyage/shared';

export type TicketStatus = 'issued' | 'void' | 'refunded' | 'exchanged';
export const TICKET_STATUSES: readonly TicketStatus[] = ['issued', 'void', 'refunded', 'exchanged'];

export type DocumentKind = 'quote' | 'contract' | 'voucher' | 'programme';
export const DOCUMENT_KINDS: readonly DocumentKind[] = ['quote', 'contract', 'voucher', 'programme'];

/** Line kinds a person may write (`discount` and `penalty` are written by the server). */
export const WRITABLE_LINE_KINDS = [
  'flight', 'hotel', 'visa', 'transfer', 'insurance', 'ziyara', 'guide', 'meal', 'train', 'excursion', 'ferry', 'car_rental', 'package', 'extra', 'supplement', 'fee', 'other',
] as const satisfies readonly BookingLineKind[];
export type WritableLineKind = (typeof WRITABLE_LINE_KINDS)[number];

export const DEPARTURE_SALE_KINDS: readonly BookingKind[] = ['umrah', 'organised_tour'];
export function isDepartureSale(kind: BookingKind): kind is 'umrah' | 'organised_tour' {
  return kind === 'umrah' || kind === 'organised_tour';
}

export const OPEN_STATUSES: readonly BookingStatus[] = ['quote', 'option', 'confirmed'];

// ── crm ──
export interface Person {
  id: string;
  civility: 'M' | 'MME' | 'MLLE' | 'ENF' | null;
  sex: 'M' | 'F' | null;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  birth_date: string | null;
  nationality?: string | null;
  cin: string | null;
  phone: string | null;
  city?: string | null;
}

export interface DuplicateCandidate extends Person {
  is_archived: boolean;
  created_at: string;
  reasons: string[];
}

export interface NewPersonInput {
  first_name: string;
  last_name: string;
  civility?: 'M' | 'MME' | 'MLLE' | 'ENF';
  birth_date?: string;
  phone?: string;
  cin?: string;
  passport?: { number: string; expires_on: string };
  force?: boolean;
}

export interface Organisation {
  id: string;
  kind: string;
  name: string;
  ice: string | null;
  city: string | null;
  phone: string | null;
}

export interface Lead {
  id: string;
  person_id: string | null;
  full_name: string;
  interest_kind: string | null;
  departure_id: string | null;
  status: string;
  person: Person | null;
}

// ── catalogue ──
export interface Service {
  id: string;
  kind: ServiceKind;
  code: string | null;
  name: string;
  default_price_minor: number | null;
  default_cost_minor: number | null;
  currency: string;
  vat_regime: VatRegime;
  supplier_id: string | null;
  supplier_name: string | null;
  is_active: boolean;
}

export interface Supplier {
  id: string;
  kind: string;
  name: string;
  city: string | null;
  default_currency: string;
  is_active: boolean;
}

// ── departures ──
export interface DepartureListItem {
  id: string;
  kind: DepartureKind;
  code: string;
  title: string;
  title_ar: string | null;
  status: DepartureStatus;
  destination_label: string | null;
  departs_on: string;
  returns_on: string;
  nights: number;
  capacity: number | null;
  currency: string;
  seats_left: number | null;
  price_from_minor: number | null;
  tier_count: number;
}

export interface DepartureTier {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
}

export interface DeparturePrice {
  tier_id: string;
  occupancy: number;
  pax_type: PaxType;
  price_minor: number;
}

export interface DepartureExtra {
  id: string;
  name: string;
  price_minor: number;
  per: 'person' | 'booking' | 'room';
  is_optional: boolean;
  sort_order: number;
}

export interface DepartureDetail extends Omit<DepartureListItem, 'seats_left' | 'price_from_minor' | 'tier_count'> {
  deposit_percent: number;
  balance_due_days_before: number;
  tiers: DepartureTier[];
  prices: DeparturePrice[];
  extras: DepartureExtra[];
  summary: { capacity: number | null; seats_left: number | null };
}

// ── bookings: price preview ──
export interface PlanLine {
  seq: number;
  label: string;
  due_on: string;
  amount_minor: number;
}

export interface PreviewRequest {
  departure_id: string;
  tier_id?: string;
  travellers: { pax_type: PaxType; occupancy: number; tier_id?: string }[];
  extras?: { departure_extra_id: string; quantity?: number }[];
}

export interface PricePreview {
  departure: { id: string; code: string; title: string; title_ar?: string | null; status: DepartureStatus; departs_on: string; returns_on: string; currency: string };
  sellable: boolean;
  travellers: { index: number; pax_type: PaxType; occupancy: number; tier_id: string; tier_code: string; tier_name: string; price_minor: number | null; not_sold: boolean }[];
  extras: { departure_extra_id: string; name: string; per: string; quantity: number; unit_price_minor: number; total_minor: number }[];
  not_sold: boolean;
  travellers_total_minor: number;
  extras_total_minor: number;
  total_minor: number;
  deposit_percent: number;
  balance_due_days_before: number;
  deposit_minor: number;
  balance_minor: number;
  balance_due_on: string | null;
  payment_plan: PlanLine[];
  seats: { capacity: number | null; taken: number; left: number | null; needed: number; enough: boolean };
}

// ── bookings: creation ──
export interface TravellerInput {
  person_id: string;
  pax_type?: PaxType;
  occupancy?: number;
  tier_id?: string | null;
  share_group?: string | null;
  is_lead?: boolean;
  mahram_person_id?: string | null;
  notes?: string | null;
  age_override_reason?: string | null;
}

export interface LineInput {
  kind?: WritableLineKind;
  label?: string;
  quantity?: number;
  unit_price_minor?: number;
  cost_minor?: number;
  cost_currency?: string;
  fx_rate?: number;
  supplier_id?: string | null;
  service_catalog_id?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
  supplier_ref?: string | null;
}

export interface CreateBookingBody {
  kind: BookingKind;
  departure_id?: string;
  tier_id?: string;
  customer_person_id?: string | null;
  organisation_id?: string | null;
  lead_id?: string | null;
  travellers?: TravellerInput[];
  extras?: { departure_extra_id: string; quantity?: number }[];
  lines?: (LineInput & { kind: WritableLineKind; person_id?: string | null })[];
  discount?: { amount_minor: number; reason: string };
  travel_start?: string | null;
  travel_end?: string | null;
  destination_label?: string | null;
  notes?: string | null;
  internal_notes?: string | null;
}

// ── bookings: the file ──
export interface FeeProposal {
  days_before: number | null;
  percent: number;
  base_minor: number;
  fee_minor: number;
  max_fee_minor: number;
}

export interface FileTraveller {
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
  cancelled_at: string | null;
  cancel_fee_minor: number;
  notes: string | null;
  tier_code: string | null;
  tier_name: string | null;
  person: Person;
  passport: { id: string; number: string | null; issuing_country: string | null; issued_on: string | null; expires_on: string | null; verified_at: string | null } | null;
  age_at_departure: number | null;
  cancellation: FeeProposal | null;
}

export interface FileLine {
  id: string;
  booking_id: string;
  traveller_id: string | null;
  kind: BookingLineKind;
  service_catalog_id: string | null;
  supplier_id: string | null;
  label: string;
  details: Record<string, unknown>;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  starts_on: string | null;
  ends_on: string | null;
  status: BookingLineStatus;
  supplier_ref: string | null;
  sort_order: number;
  supplier_name: string | null;
  /** Costs are left out by the server for callers who may not see them. */
  cost_minor?: number;
  cost_currency?: string;
  fx_rate?: number;
  cost_mad_minor?: number;
  margin_minor?: number | null;
}

export interface FileExtra {
  id: string;
  name: string;
  price_minor: number;
  per: 'person' | 'booking' | 'room';
  is_optional: boolean;
  sort_order: number;
  booked_quantity: number;
}

export interface FileTicket {
  id: string;
  booking_line_id: string;
  traveller_id: string | null;
  ticket_no: string;
  pnr: string | null;
  airline: string | null;
  issued_on: string | null;
  fare_minor: number | null;
  taxes_minor: number | null;
  status: TicketStatus;
  notes: string | null;
  line_label: string;
  traveller_name: string | null;
}

export interface FileDocument {
  id: string;
  booking_id: string;
  kind: DocumentKind;
  number: string;
  issued_at: string;
  issued_by: string | null;
  issued_by_name: string | null;
  locale: Locale;
  signed_at: string | null;
  signed_by_name: string | null;
  attachment_id: string | null;
  voided_at: string | null;
  created_at: string;
}

export type WarningCode = 'passport_missing' | 'passport_no_expiry' | 'passport_expiring' | 'mahram_missing' | 'balance_overdue' | 'option_expiring';

export interface FileWarning {
  code: WarningCode;
  message: string;
  traveller_id?: string;
  person_id?: string;
  expires_on?: string;
  must_be_valid_until?: string;
  age?: number;
  required_under_age?: number;
  overdue_minor?: number;
  overdue_since?: string | null;
  option_expires_at?: string;
  hours_left?: number;
}

export interface BookingFile {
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
  lead_id: string | null;
  currency: string;
  total_minor: number;
  discount_minor: number;
  discount_reason: string | null;
  quote_valid_until: string | null;
  option_expires_at: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancellation_fee_minor: number;
  travel_start: string | null;
  travel_end: string | null;
  destination_label: string | null;
  source: string | null;
  notes: string | null;
  internal_notes: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  is_departure_sale: boolean;
  customer: (Person & { whatsapp: string | null; email: string | null; address: string | null; city: string | null }) | null;
  organisation: { id: string; kind: string; name: string; ice: string | null; rc: string | null; if_no: string | null; address: string | null; city: string | null; contact_name: string | null; phone: string | null; email: string | null } | null;
  departure: {
    id: string;
    kind: DepartureKind;
    code: string;
    title: string;
    title_ar: string | null;
    status: DepartureStatus;
    destination_label: string | null;
    departs_on: string;
    returns_on: string;
    nights: number;
    capacity: number | null;
    currency: string;
    deposit_percent: number;
    balance_due_days_before: number;
    cancellation_policy: { days_before: number; percent: number }[];
    days_before: number;
  } | null;
  tier: { id: string; code: string; name: string } | null;
  partner: { id: string; kind: string; name: string; phone: string | null } | null;
  sales_user: { id: string; full_name: string } | null;
  branch: { id: string; code: string; name: string } | null;
  travellers: FileTraveller[];
  lines: FileLine[];
  extras: FileExtra[];
  tickets: FileTicket[];
  documents: FileDocument[];
  balance: { total_minor: number; paid_minor: number; pending_instrument_minor: number; refunded_minor: number; balance_minor: number; overdue_minor: number; overdue_since: string | null };
  totals: { sale_minor: number; penalties_minor: number; discount_minor: number; total_minor: number; cost_mad_minor?: number; margin_minor?: number | null };
  cancellation: FeeProposal | null;
  warnings: FileWarning[];
}

// ── bookings: the list ──
export interface BookingListItem {
  id: string;
  ref: string;
  kind: BookingKind;
  status: BookingStatus;
  currency: string;
  total_minor: number;
  travel_start: string | null;
  travel_end: string | null;
  destination_label: string | null;
  created_at: string;
  customer_name: string | null;
  customer_phone: string | null;
  departure_code: string | null;
  departure_title: string | null;
  departure_title_ar?: string | null;
  sales_user_name: string | null;
  partner_name: string | null;
  pax_count: number;
  paid_minor: number;
  refunded_minor: number;
  balance_minor: number;
}

export interface TicketListItem extends Omit<FileTicket, 'line_label'> {
  booking_id: string;
  booking_ref: string;
  booking_status: BookingStatus;
  line_kind: BookingLineKind;
  line_label: string;
  customer_name: string | null;
}

export interface DirectoryUser {
  id: string;
  full_name: string;
  branch_id: string | null;
  is_active: boolean;
}

// ── bookings: an issued document ──
export interface DocumentSnapshot {
  kind: DocumentKind;
  number: string;
  locale: Locale;
  issued_at: string;
  issued_on: string;
  issued_by: { id: string; full_name: string } | null;
  agency: {
    legal_name: string | null;
    trade_name: string;
    licence_type: string | null;
    licence_no: string | null;
    ice: string | null;
    rc: string | null;
    if_no: string | null;
    patente: string | null;
    cnss: string | null;
    address: string | null;
    city: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
    logo_attachment_id: string | null;
  };
  branch: { code: string; name: string; city: string | null; address: string | null; phone: string | null } | null;
  booking: {
    id: string;
    ref: string;
    kind: BookingKind;
    status: BookingStatus;
    currency: string;
    travel_start: string | null;
    travel_end: string | null;
    destination_label: string | null;
    quote_valid_until: string | null;
    option_expires_at: string | null;
    confirmed_at: string | null;
    created_at: string;
    notes: string | null;
    sales_user_name: string | null;
    partner_name: string | null;
  };
  customer: { id: string; civility: string | null; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null; cin: string | null; phone: string | null; email: string | null; address: string | null; city: string | null } | null;
  organisation: { id: string; kind: string; name: string; ice: string | null; rc: string | null; if_no: string | null; address: string | null; city: string | null; contact_name: string | null; phone: string | null; email: string | null } | null;
  travellers: {
    id: string;
    person_id: string;
    is_lead: boolean;
    pax_type: PaxType;
    occupancy: number;
    share_group: string | null;
    tier_code: string | null;
    tier_name: string | null;
    price_minor: number;
    age_at_departure: number | null;
    civility: string | null;
    sex: 'M' | 'F' | null;
    first_name: string;
    last_name: string;
    first_name_ar: string | null;
    last_name_ar: string | null;
    birth_date: string | null;
    nationality: string | null;
    passport: { number: string | null; issuing_country: string | null; expires_on: string | null } | null;
  }[];
  departure: {
    id: string;
    kind: DepartureKind;
    code: string;
    title: string;
    title_ar: string | null;
    destination_country: string | null;
    destination_label: string | null;
    season_label: string | null;
    departs_on: string;
    returns_on: string;
    nights: number;
    description: string | null;
    inclusions: string | null;
    exclusions: string | null;
    meeting_point: string | null;
    tiers: { code: string; name: string; description: string | null }[];
  } | null;
  stays: { seq: number; city: string; check_in: string; check_out: string; nights: number; meal_plan: string; tier_code: string | null; hotel_name: string | null; hotel_stars: number | null; hotel_distance_m: number | null; hotel_distance_label: string | null; hotel_address: string | null }[];
  flights: { direction: 'outbound' | 'internal' | 'return'; seq: number; airline_name: string | null; flight_no: string | null; from_airport: string; to_airport: string; departs_at: string | null; arrives_at: string | null; baggage: string | null }[];
  lines: { id: string; kind: BookingLineKind; label: string; details: Record<string, unknown> | null; quantity: number; unit_price_minor: number; total_minor: number; starts_on: string | null; ends_on: string | null; status: BookingLineStatus; traveller_name: string | null }[];
  totals: { sale_minor: number; penalties_minor: number; discount_minor: number; total_minor: number; paid_minor: number; balance_minor: number };
  payment_plan: PlanLine[];
  payment_plan_is_proposal: boolean;
  cancellation_policy: { days_before: number; percent: number }[];
  footer: string | null;
}

export interface IssuedDocument extends FileDocument {
  snapshot: DocumentSnapshot;
}

// ── money: the booking's account ──
export interface AccountInstalment {
  id: string;
  seq: number;
  label: string;
  due_on: string;
  amount_minor: number;
  is_cancelled: boolean;
  paid_minor: number;
  remaining_minor: number;
  status: 'due' | 'partial' | 'paid' | 'overdue' | 'cancelled';
}

export interface AccountReceipt {
  id: string;
  receipt_no: string;
  received_at: string;
  method: PaymentMethod;
  status: 'valid' | 'void';
  instrument_status: string | null;
  payer_name: string | null;
  amount_minor: number;
  currency: string;
  received_by_name: string | null;
  allocated_minor: number;
  counts_as_paid: boolean;
}

export interface BookingAccount {
  total_minor: number;
  paid_minor: number;
  pending_instrument_minor: number;
  refunded_minor: number;
  balance_minor: number;
  refundable_minor: number;
  schedule: AccountInstalment[];
  plan_total_minor: number;
  plan_in_sync: boolean;
  receipts: AccountReceipt[];
  refunds: { id: string; refund_no: string; amount_minor: number; currency: string; status: RefundStatus; reason: string; requested_at: string }[];
  invoices: { id: string; kind: 'invoice' | 'credit_note'; number: string; issued_on: string; currency: string; total_ttc_minor: number; status: string }[];
}
