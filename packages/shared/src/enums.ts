// The closed lists the database enforces with CHECK constraints. Keep them identical to db/migrations.

export const LOCALES = ['fr', 'ar', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const BOOKING_KINDS = ['umrah', 'organised_tour', 'alacarte', 'umrah_service', 'single_service'] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];

export const BOOKING_STATUSES = ['quote', 'option', 'confirmed', 'cancelled', 'completed'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const DEPARTURE_KINDS = ['umrah', 'organised_tour'] as const;
export type DepartureKind = (typeof DEPARTURE_KINDS)[number];

export const DEPARTURE_STATUSES = ['draft', 'open', 'closed', 'departed', 'completed', 'cancelled'] as const;
export type DepartureStatus = (typeof DEPARTURE_STATUSES)[number];

export const PAX_TYPES = ['adult', 'child_with_bed', 'child_no_bed', 'infant'] as const;
export type PaxType = (typeof PAX_TYPES)[number];

export const MEAL_PLANS = ['RO', 'BB', 'HB', 'FB', 'AI'] as const;
export type MealPlan = (typeof MEAL_PLANS)[number];

export const SUPPLIER_KINDS = ['airline', 'hotel', 'saudi_umrah_company', 'dmc', 'transport', 'consolidator', 'wholesaler', 'visa_service', 'insurance', 'guide', 'restaurant', 'other'] as const;
export type SupplierKind = (typeof SUPPLIER_KINDS)[number];

export const SUPPLIER_CONTRACT_KINDS = ['nusuk_agent', 'hotel_allotment', 'flight_block', 'transport', 'ground_services', 'general'] as const;
export type SupplierContractKind = (typeof SUPPLIER_CONTRACT_KINDS)[number];

export const SERVICE_KINDS = ['flight', 'hotel', 'visa', 'transfer', 'insurance', 'ziyara', 'guide', 'meal', 'train', 'excursion', 'ferry', 'car_rental', 'package', 'fee', 'other'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const BOOKING_LINE_KINDS = ['package', 'flight', 'hotel', 'visa', 'transfer', 'insurance', 'ziyara', 'guide', 'meal', 'train', 'excursion', 'ferry', 'car_rental', 'extra', 'supplement', 'fee', 'discount', 'penalty', 'other'] as const;
export type BookingLineKind = (typeof BOOKING_LINE_KINDS)[number];

export const BOOKING_LINE_STATUSES = ['pending', 'confirmed', 'ticketed', 'cancelled'] as const;
export type BookingLineStatus = (typeof BOOKING_LINE_STATUSES)[number];

export const VAT_REGIMES = ['margin', 'standard', 'exempt', 'out_of_scope'] as const;
export type VatRegime = (typeof VAT_REGIMES)[number];

export const PAYMENT_METHODS = ['cash', 'cheque', 'lcn', 'transfer', 'card', 'bank_deposit', 'online'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const INSTRUMENT_STATUSES = ['in_hand', 'deposited', 'cleared', 'bounced', 'returned'] as const;
export type InstrumentStatus = (typeof INSTRUMENT_STATUSES)[number];

export const OUT_METHODS = ['cash', 'cheque', 'transfer', 'card'] as const;
export type OutMethod = (typeof OUT_METHODS)[number];

export const REFUND_STATUSES = ['requested', 'approved', 'paid', 'rejected'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const EXPENSE_CATEGORIES = ['rent', 'salaries', 'utilities', 'marketing', 'transport', 'office', 'taxes', 'bank_fees', 'commission', 'supplier', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const PERSON_DOCUMENT_KINDS = ['passport', 'cin', 'residence_card', 'vaccination', 'photo', 'family_book', 'marriage_certificate', 'birth_certificate', 'parental_authorisation', 'other'] as const;
export type PersonDocumentKind = (typeof PERSON_DOCUMENT_KINDS)[number];

export const PERSON_RELATIONS = ['spouse', 'parent', 'child', 'sibling', 'grandparent', 'grandchild', 'mahram', 'ward', 'guardian', 'other_family'] as const;
export type PersonRelation = (typeof PERSON_RELATIONS)[number];

// What the other person is to you, seen from their side.
export const INVERSE_RELATION: Record<PersonRelation, PersonRelation> = {
  spouse: 'spouse',
  parent: 'child',
  child: 'parent',
  sibling: 'sibling',
  grandparent: 'grandchild',
  grandchild: 'grandparent',
  mahram: 'ward',
  ward: 'mahram',
  guardian: 'ward',
  other_family: 'other_family',
};

// Relations that allow a man and a woman to share a room without an override.
export const FAMILY_RELATIONS: PersonRelation[] = ['spouse', 'parent', 'child', 'sibling', 'grandparent', 'grandchild', 'mahram', 'ward', 'guardian', 'other_family'];

export const LEAD_STATUSES = ['new', 'contacted', 'quoted', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_SOURCES = ['walk_in', 'phone', 'whatsapp', 'facebook', 'instagram', 'tiktok', 'website', 'referral', 'partner', 'other'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const VISA_STATUSES = ['not_started', 'documents_pending', 'ready_to_submit', 'submitted', 'approved', 'rejected', 'cancelled'] as const;
export type VisaStatus = (typeof VISA_STATUSES)[number];

export const DOCUMENT_CHECK_STATUSES = ['missing', 'received', 'verified', 'rejected', 'waived'] as const;
export type DocumentCheckStatus = (typeof DOCUMENT_CHECK_STATUSES)[number];

export const PASSPORT_ACTIONS = ['received_from_customer', 'sent_to_partner', 'returned_from_partner', 'handed_to_guide', 'returned_to_customer', 'lost', 'stored'] as const;
export type PassportAction = (typeof PASSPORT_ACTIONS)[number];

export const ROOMING_PLAN_STATUSES = ['draft', 'published', 'sent_to_hotel', 'locked', 'superseded'] as const;
export type RoomingPlanStatus = (typeof ROOMING_PLAN_STATUSES)[number];

export const ROOM_GENDER_TAGS = ['M', 'F', 'FAMILY', 'MIXED'] as const;
export type RoomGenderTag = (typeof ROOM_GENDER_TAGS)[number];

export const PARTNER_KINDS = ['mandoub', 'reseller_agency', 'referrer', 'corporate', 'staff'] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];

export const COMMISSION_BASES = ['percent_of_sale', 'percent_of_margin', 'fixed_per_pax', 'fixed_per_booking'] as const;
export type CommissionBasis = (typeof COMMISSION_BASES)[number];

export const INCIDENT_CATEGORIES = ['flight', 'hotel', 'visa', 'health', 'lost_document', 'lost_luggage', 'transport', 'payment', 'complaint', 'other'] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];

export const INCIDENT_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const AGENCY_STATUSES = ['trial', 'active', 'suspended', 'closed'] as const;
export type AgencyStatus = (typeof AGENCY_STATUSES)[number];

// Room names by number of beds, as Moroccan agencies say them.
export const OCCUPANCY_LABELS: Record<number, { fr: string; ar: string; en: string }> = {
  0: { fr: 'Sans lit', ar: 'بدون سرير', en: 'No bed' },
  1: { fr: 'Single', ar: 'فردية', en: 'Single' },
  2: { fr: 'Double', ar: 'ثنائية', en: 'Double' },
  3: { fr: 'Triple', ar: 'ثلاثية', en: 'Triple' },
  4: { fr: 'Quadruple', ar: 'رباعية', en: 'Quad' },
  5: { fr: 'Quintuple', ar: 'خماسية', en: 'Quint' },
  6: { fr: 'Sextuple', ar: 'سداسية', en: 'Six-bed' },
};
