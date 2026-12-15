import type { WhatsappTemplates } from './messages';

/** What the badges of the pilgrim's pack show: each piece can be left out until the agency has settled its badge. */
export interface PackBadgeShows {
  photo: boolean;
  name_ar: boolean;
  hotels: boolean;
  guide: boolean;
  agency_phone: boolean;
  emergency_phone: boolean;
  qr: boolean;
}

/** A phone number printed in the pilgrim's booklet: the consulate, the Saudi partner, the emergency services. */
export interface PackUsefulPhone {
  label: string;
  label_ar: string | null;
  phone: string;
}

/** The pilgrim's pack: badges, luggage tags and the day-by-day booklet of a departure. */
export interface PilgrimPackSettings {
  /** The number a traveller calls when something goes wrong, day and night. Printed on badges and in the booklet. */
  emergency_phone: string | null;
  /** The agency's advice to its travellers, printed in the booklet, in French and in Arabic. */
  advice: string;
  advice_ar: string;
  useful_phones: PackUsefulPhone[];
  badge_shows: PackBadgeShows;
  /** How many luggage tags are printed for each traveller. */
  tags_per_traveller: number;
}

export const PACK_USEFUL_PHONES_MAX = 12;
export const PACK_ADVICE_MAX = 3000;

export const DEFAULT_PILGRIM_PACK: PilgrimPackSettings = {
  emergency_phone: null,
  advice: '',
  advice_ar: '',
  useful_phones: [],
  badge_shows: { photo: true, name_ar: true, hotels: true, guide: true, agency_phone: true, emergency_phone: true, qr: true },
  tags_per_traveller: 2,
};

// Rules an agency owner can change. Stored in agency.settings (jsonb); anything missing falls back to these defaults.

export interface AgencySettings {
  /** Deposit asked at confirmation, in % of the total. Common practice in Morocco: 50. */
  deposit_percent: number;
  /** The balance is due this many days before departure. */
  balance_due_days_before: number;
  /** How long an option holds places before it lapses, in hours. */
  option_hold_hours: number;
  /** How long a quote stays valid, in days. */
  quote_valid_days: number;
  /** Droit de timbre on cash receipts, added on top and paid by the customer. */
  stamp_duty_cash_enabled: boolean;
  /** In basis points: 25 = 0.25 %. */
  stamp_duty_cash_bp: number;
  /** Warn before taking more than this in cash for one booking (minor units). 20 000 DH by default. */
  cash_alert_minor: number;
  /** VAT rate applied to the margin under the travel-agency margin regime, in basis points. */
  margin_vat_rate_bp: number;
  /** Prefixes for numbered documents. */
  booking_ref_prefix: string;
  receipt_prefix: string;
  invoice_prefix: string;
  /** Printed at the foot of receipts and contracts. */
  document_footer: string;
  /** Umrah: require a recorded mahram for women under this age. null = no rule (current Saudi practice does not require one). */
  mahram_required_under_age: number | null;
  /** Passport must stay valid this many months after the return date. */
  passport_min_validity_months: number;
  /** Saudi Arabia: how many years a meningitis ACWY certificate stays valid for the agency (3 for the older vaccine, 5 for the conjugate one). */
  meningitis_validity_years: number;
  /** Where the agency keeps the passports it holds (safe, cupboard, box 1…): the list offered when a passport is received or put away. */
  passport_storage_places: string[];
  /** The agency's own wording of the WhatsApp messages it sends by hand, per kind and language. Empty: the product's wording. */
  whatsapp_templates: WhatsappTemplates;
  /** The application locks by itself after this many minutes without a key or a click; the password opens it again. 0: never. */
  idle_lock_minutes: number;
  /** What the pilgrim's pack prints. */
  pilgrim_pack: PilgrimPackSettings;
}

export const DEFAULT_AGENCY_SETTINGS: AgencySettings = {
  deposit_percent: 50,
  balance_due_days_before: 15,
  option_hold_hours: 48,
  quote_valid_days: 7,
  stamp_duty_cash_enabled: true,
  stamp_duty_cash_bp: 25,
  cash_alert_minor: 2_000_000,
  margin_vat_rate_bp: 2000,
  booking_ref_prefix: 'BV',
  receipt_prefix: 'R',
  invoice_prefix: 'F',
  document_footer: '',
  mahram_required_under_age: null,
  passport_min_validity_months: 6,
  meningitis_validity_years: 3,
  passport_storage_places: [],
  whatsapp_templates: {},
  idle_lock_minutes: 10,
  pilgrim_pack: DEFAULT_PILGRIM_PACK,
};

export function resolveSettings(stored: Partial<AgencySettings> | null | undefined): AgencySettings {
  const merged = { ...DEFAULT_AGENCY_SETTINGS, ...(stored ?? {}) };
  // A pack stored before a piece was added keeps the default for that piece.
  const pack = { ...DEFAULT_PILGRIM_PACK, ...(stored?.pilgrim_pack ?? {}) };
  return { ...merged, pilgrim_pack: { ...pack, badge_shows: { ...DEFAULT_PILGRIM_PACK.badge_shows, ...(stored?.pilgrim_pack?.badge_shows ?? {}) } } };
}

/** Saudi Arabia: the meningitis vaccine must be given at least this many days before arrival. */
export const MENINGITIS_MIN_DAYS_BEFORE_ARRIVAL = 10;
