// Request shapes of the bookings module. Bodies are strict: an unknown field is a 400.
// Fields that are optional in a PATCH carry no zod default here (a default would be applied on every partial update);
// defaults are decided in the handlers.
import { z } from 'zod';
import { BOOKING_KINDS, BOOKING_STATUSES, type BookingLineKind, LOCALES, PAX_TYPES, VAT_REGIMES } from '@voyage/shared';
import { zCurrency, zDate, zDateTime, zId, zListQuery, zLongText, zMoney, zOptText, zQueryBool } from '../../core/http';

/** Line kinds a person may write. `discount` goes through POST /bookings/:id/discount, `penalty` is written by cancellations. */
export const WRITABLE_LINE_KINDS = [
  'package', 'flight', 'hotel', 'visa', 'transfer', 'insurance', 'ziyara', 'guide', 'meal', 'train', 'excursion', 'ferry', 'car_rental', 'extra', 'supplement', 'fee', 'other',
] as const satisfies readonly BookingLineKind[];

export const TICKET_STATUSES = ['issued', 'void', 'refunded', 'exchanged'] as const;
export const DOCUMENT_KINDS = ['quote', 'contract', 'voucher', 'programme'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

const emptyToNull = (v: string | null | undefined) => (v === '' ? null : v);
/** The version the client last read. When it is sent and the file has moved since, the answer is 409 `conflict`. */
const zVersion = z.number().int().min(1).optional();
const zNotes = zLongText.nullish().transform(emptyToNull);
const zShortText = z.string().trim().max(60).nullish().transform(emptyToNull);
const zReason = z.string().trim().min(3).max(500);
const zQuantity = z
  .number()
  .positive()
  .max(100_000)
  .refine((q) => Math.abs(q * 100 - Math.round(q * 100)) < 1e-6, 'At most two decimals');

// ── Travellers ──
const travellerFields = {
  pax_type: z.enum(PAX_TYPES).optional(),
  occupancy: z.number().int().min(0).max(6).optional(),
  tier_id: zId.nullish(),
  share_group: zShortText,
  is_lead: z.boolean().optional(),
  mahram_person_id: zId.nullish(),
  notes: zOptText,
  /** Why the pax type is kept although it does not agree with the person's age. Only read from holders of bookings.confirm. */
  age_override_reason: zOptText,
};
export const travellerInput = z.strictObject({ person_id: zId, ...travellerFields });
export type TravellerInput = z.infer<typeof travellerInput>;
export const travellerAddBody = travellerInput.extend({ version: zVersion });
export const travellerPatchBody = z.strictObject({ ...travellerFields, version: zVersion });
export type TravellerPatch = z.infer<typeof travellerPatchBody>;
export const travellerPriceBody = z.strictObject({ price_minor: zMoney, reason: zReason, version: zVersion });
export const travellerReplaceBody = z.strictObject({ person_id: zId, reason: zOptText, age_override_reason: zOptText, version: zVersion });

// ── Lines ──
const lineFields = {
  label: z.string().trim().min(1).max(300).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
  quantity: zQuantity.optional(),
  unit_price_minor: zMoney.optional(),
  /** What the whole line costs the agency, in cost_currency. */
  cost_minor: zMoney.optional(),
  cost_currency: zCurrency.optional(),
  /** 1 unit of cost_currency = fx_rate MAD. */
  fx_rate: z.number().positive().max(1_000_000).optional(),
  supplier_id: zId.nullish(),
  service_catalog_id: zId.nullish(),
  vat_regime: z.enum(VAT_REGIMES).optional(),
  vat_rate_bp: z.number().int().min(0).max(10_000).optional(),
  starts_on: zDate.nullish(),
  ends_on: zDate.nullish(),
  supplier_ref: zOptText,
  sort_order: z.number().int().min(0).max(100_000).optional(),
};
/** A line given while the file is being created: its traveller, if any, is named by person. */
export const lineInput = z.strictObject({ kind: z.enum(WRITABLE_LINE_KINDS), ...lineFields, person_id: zId.nullish() });
export const extraInput = z.strictObject({ departure_extra_id: zId, quantity: zQuantity.optional(), person_id: zId.nullish() });
/** Either a free line (kind + label + price) or one of the departure's extras (departure_extra_id + quantity). */
export const lineAddBody = z.strictObject({
  kind: z.enum(WRITABLE_LINE_KINDS).optional(),
  departure_extra_id: zId.optional(),
  ...lineFields,
  traveller_id: zId.nullish(),
  version: zVersion,
});
export const linePatchBody = z.strictObject({
  kind: z.enum(WRITABLE_LINE_KINDS).optional(),
  ...lineFields,
  traveller_id: zId.nullish(),
  status: z.enum(['pending', 'confirmed', 'ticketed']).optional(),
  version: zVersion,
});
export const lineCancelBody = z.strictObject({ reason: zReason, version: zVersion });
export const discountBody = z.strictObject({ amount_minor: zMoney, reason: zOptText, version: zVersion });

// ── The file ──
export const previewBody = z.strictObject({
  departure_id: zId,
  tier_id: zId.optional(),
  travellers: z
    .array(z.strictObject({ pax_type: z.enum(PAX_TYPES).optional(), occupancy: z.number().int().min(0).max(6).optional(), tier_id: zId.nullish() }))
    .min(1)
    .max(60),
  extras: z.array(z.strictObject({ departure_extra_id: zId, quantity: zQuantity.optional() })).max(50).optional(),
});

export const createBody = z.strictObject({
  kind: z.enum(BOOKING_KINDS),
  status: z.enum(['quote', 'option']).optional(),
  departure_id: zId.optional(),
  tier_id: zId.optional(),
  customer_person_id: zId.nullish(),
  organisation_id: zId.nullish(),
  partner_id: zId.nullish(),
  sales_user_id: zId.optional(),
  lead_id: zId.nullish(),
  travellers: z.array(travellerInput).max(60).optional(),
  extras: z.array(extraInput).max(50).optional(),
  lines: z.array(lineInput).max(100).optional(),
  discount: z.strictObject({ amount_minor: zMoney, reason: zReason }).optional(),
  travel_start: zDate.nullish(),
  travel_end: zDate.nullish(),
  destination_label: zOptText,
  quote_valid_until: zDate.nullish(),
  source: zShortText,
  notes: zNotes,
  internal_notes: zNotes,
});

export const bookingPatchBody = z.strictObject({
  version: z.number().int().min(1),
  notes: zNotes,
  internal_notes: zNotes,
  partner_id: zId.nullish(),
  sales_user_id: zId.optional(),
  customer_person_id: zId.nullish(),
  organisation_id: zId.nullish(),
  travel_start: zDate.nullish(),
  travel_end: zDate.nullish(),
  destination_label: zOptText,
  quote_valid_until: zDate.nullish(),
  source: zShortText,
});

export const listQuery = zListQuery.extend({
  /** One status or several separated by commas. */
  status: z
    .string()
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(BOOKING_STATUSES)).min(1))
    .optional(),
  kind: z.enum(BOOKING_KINDS).optional(),
  departure_id: zId.optional(),
  partner_id: zId.optional(),
  sales_user_id: zId.optional(),
  customer_person_id: zId.optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  date_field: z.enum(['created_at', 'travel_start']).optional(),
  with_balance: zQueryBool.optional(),
});

// ── Status actions ──
export const versionBody = z.strictObject({ version: zVersion });
export const cancelBody = z.strictObject({ reason: zReason, fee_minor: zMoney.optional(), version: zVersion });

// ── Tickets ──
const ticketFields = {
  traveller_id: zId.nullish(),
  airline: zShortText,
  pnr: zShortText,
  issued_on: zDate.nullish(),
  fare_minor: zMoney.nullish(),
  taxes_minor: zMoney.nullish(),
  status: z.enum(TICKET_STATUSES).optional(),
  notes: zOptText,
};
const zTicketNo = z.string().trim().min(3).max(40);
export const ticketAddBody = z.strictObject({ booking_line_id: zId, ticket_no: zTicketNo, ...ticketFields, version: zVersion });
export const ticketPatchBody = z.strictObject({ ticket_no: zTicketNo.optional(), ...ticketFields, version: zVersion });
export const ticketListQuery = zListQuery.extend({ status: z.enum(TICKET_STATUSES).optional(), booking_id: zId.optional() });

// ── Documents ──
export const documentBody = z.strictObject({ kind: z.enum(DOCUMENT_KINDS), locale: z.enum(LOCALES).optional() });
export const documentSignBody = z.strictObject({ signed_by_name: z.string().trim().min(2).max(200), signed_at: zDateTime.optional() });
export const documentVoidBody = z.strictObject({ reason: zReason });

// ── Addresses ──
export const travellerParams = z.object({ id: zId, tid: zId });
export const lineParams = z.object({ id: zId, lid: zId });
export const ticketParams = z.object({ id: zId, kid: zId });
export const documentParams = z.object({ id: zId, did: zId });
