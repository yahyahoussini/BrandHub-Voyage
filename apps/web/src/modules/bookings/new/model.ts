// The creation form as data: what the agent has chosen so far, what the server will receive, and what is checked
// before each step lets go. Kept apart from the drawing so the same rules serve the screen and its tests.
import type { BookingKind, PaxType } from '@voyage/shared';
import { enumKey, type Translate } from '@voyage/ui';
import { draftTotal, lineBody, validateLine, type LineDraft } from '../lines';
import { ageOn, bandOfAge, bandOfPaxType, defaultPaxType, hasBed, parseQuantity, trimOrNull } from '../lib';
import { isDepartureSale, type CreateBookingBody, type DepartureDetail, type DepartureExtra, type Organisation, type Person, type PreviewRequest } from '../types';

export type StepId = 'sale' | 'people' | 'options' | 'lines' | 'review';

export interface TravellerDraft {
  person: Person;
  pax_type: PaxType;
  /** Beds of the room type paid (1 to 6). Not read for travellers without a bed. */
  occupancy: number;
  /** '' follows the file's tier. */
  tier_id: string;
  share_group: string;
  mahram_person_id: string;
  age_override_reason: string;
}

export interface KeyedLine {
  key: string;
  draft: LineDraft;
}

export interface SaleDraft {
  kind: BookingKind | null;
  departureId: string | null;
  tierId: string;
  travelStart: string;
  travelEnd: string;
  destination: string;
  customerKind: 'person' | 'organisation';
  customer: Person | null;
  organisation: Organisation | null;
  travellers: TravellerDraft[];
  /** person id of the lead traveller. */
  leadId: string | null;
  /** By departure extra id: whether an optional extra is taken, and the quantity typed ('' follows the server's default). */
  extras: Record<string, { on: boolean; quantity: string }>;
  lines: KeyedLine[];
  discountMinor: number | null;
  discountReason: string;
  notes: string;
  internalNotes: string;
}

export const EMPTY_SALE: SaleDraft = {
  kind: null,
  departureId: null,
  tierId: '',
  travelStart: '',
  travelEnd: '',
  destination: '',
  customerKind: 'person',
  customer: null,
  organisation: null,
  travellers: [],
  leadId: null,
  extras: {},
  lines: [],
  discountMinor: null,
  discountReason: '',
  notes: '',
  internalNotes: '',
};

export function stepsOf(sale: SaleDraft, departure: DepartureDetail | undefined): StepId[] {
  if (sale.kind && !isDepartureSale(sale.kind)) return ['sale', 'people', 'lines', 'review'];
  if (departure && departure.extras.length > 0) return ['sale', 'people', 'options', 'review'];
  return ['sale', 'people', 'review'];
}

export function priceOf(departure: DepartureDetail | undefined, tierId: string, occupancy: number, paxType: PaxType): number | null {
  const row = departure?.prices.find((p) => p.tier_id === tierId && p.occupancy === occupancy && p.pax_type === paxType);
  return row ? row.price_minor : null;
}

/** The room type proposed for a new traveller: double when the tier sells it, else the first one it sells. */
function proposedOccupancy(departure: DepartureDetail | undefined, tierId: string, paxType: PaxType): number {
  if (!hasBed(paxType)) return 0;
  const sold = (departure?.prices ?? []).filter((p) => p.tier_id === tierId && p.pax_type === paxType && p.occupancy > 0).map((p) => p.occupancy);
  if (sold.length === 0 || sold.includes(2)) return 2;
  return Math.min(...sold);
}

/** The day ages are counted on: the departure day, or the start of a free trip. */
export function ageDay(sale: SaleDraft, departure: DepartureDetail | undefined): string | null {
  return departure?.departs_on ?? (sale.travelStart || null);
}

export function newTraveller(person: Person, sale: SaleDraft, departure: DepartureDetail | undefined): TravellerDraft {
  const paxType = defaultPaxType(ageOn(person.birth_date, ageDay(sale, departure)));
  return { person, pax_type: paxType, occupancy: proposedOccupancy(departure, sale.tierId, paxType), tier_id: '', share_group: '', mahram_person_id: '', age_override_reason: '' };
}

/** A traveller whose type does not agree with the age they will have on the day: what the server would refuse. */
export function ageMismatch(traveller: TravellerDraft, day: string | null): { age: number; expected: 'infant' | 'child' | 'adult' } | null {
  const age = ageOn(traveller.person.birth_date, day);
  if (age === null) return null;
  const expected = bandOfAge(age);
  return expected === bandOfPaxType(traveller.pax_type) ? null : { age, expected };
}

export interface ChosenExtra {
  extra: DepartureExtra;
  quantity: number;
  locked: boolean;
}

export function defaultExtraQuantity(extra: DepartureExtra, travellers: number): number {
  return extra.per === 'person' ? Math.max(travellers, 1) : 1;
}

/** The extras that go on the file: every compulsory one, and the optional ones the agent ticked. */
export function chosenExtras(sale: SaleDraft, departure: DepartureDetail | undefined): ChosenExtra[] {
  if (!departure) return [];
  const chosen: ChosenExtra[] = [];
  for (const extra of departure.extras) {
    const choice = sale.extras[extra.id];
    if (extra.is_optional && !choice?.on) continue;
    const typed = choice?.quantity.trim() ? parseQuantity(choice.quantity) : null;
    chosen.push({ extra, quantity: typed ?? defaultExtraQuantity(extra, sale.travellers.length), locked: !extra.is_optional });
  }
  return chosen;
}

export function previewRequest(sale: SaleDraft, departure: DepartureDetail | undefined): PreviewRequest | null {
  if (!sale.kind || !isDepartureSale(sale.kind) || !departure || !sale.tierId || sale.travellers.length === 0) return null;
  const extras = chosenExtras(sale, departure).map((x) => ({ departure_extra_id: x.extra.id, quantity: x.quantity }));
  return {
    departure_id: departure.id,
    tier_id: sale.tierId,
    travellers: sale.travellers.map((x) => ({ pax_type: x.pax_type, occupancy: hasBed(x.pax_type) ? x.occupancy : 0, ...(x.tier_id ? { tier_id: x.tier_id } : {}) })),
    ...(extras.length > 0 ? { extras } : {}),
  };
}

export function linesTotal(sale: SaleDraft): number {
  return sale.lines.reduce((sum, line) => sum + draftTotal(line.draft), 0);
}

export type Problems = Record<string, string>;

/** What stops a step. Keys name the field ('travellers.<person id>.age', 'lines.<key>.label'…) so the message sits under it. */
export function validateStep(step: StepId, sale: SaleDraft, departure: DepartureDetail | undefined, t: Translate, opts: { canOverrideAge: boolean; currency: string; saleTotal: number | null }): Problems {
  const problems: Problems = {};
  const onDeparture = !!sale.kind && isDepartureSale(sale.kind);
  if (step === 'sale') {
    if (!sale.kind) problems.kind = t('bookings.new.kind_required');
    else if (onDeparture) {
      if (!sale.departureId || !departure) problems.departure = t('bookings.new.departure_required');
      else if (departure.tiers.length === 0) problems.tier = t('bookings.new.no_tiers');
      else if (!sale.tierId) problems.tier = t('bookings.new.tier_required');
    } else if (sale.travelStart && sale.travelEnd && sale.travelEnd < sale.travelStart) {
      problems.travel_end = t('bookings.field.end_before_start');
    }
  }
  if (step === 'people') {
    if (onDeparture && sale.travellers.length === 0) problems.travellers = t('bookings.new.travellers_required');
    const day = ageDay(sale, departure);
    for (const traveller of sale.travellers) {
      const mismatch = onDeparture ? ageMismatch(traveller, day) : null;
      if (mismatch && !(opts.canOverrideAge && traveller.age_override_reason.trim().length >= 3)) {
        problems[`travellers.${traveller.person.id}.age`] = t(opts.canOverrideAge ? 'bookings.new.age_override_required' : 'bookings.new.age_mismatch_fix');
      }
    }
  }
  if (step === 'options') {
    for (const [extraId, choice] of Object.entries(sale.extras)) {
      if (choice.quantity.trim() !== '' && parseQuantity(choice.quantity) === null) problems[`extras.${extraId}`] = t('bookings.line.quantity_invalid');
    }
  }
  if (step === 'lines') {
    if (sale.lines.length === 0) problems.lines = t('bookings.new.lines_required');
    for (const line of sale.lines) {
      for (const [field, message] of Object.entries(validateLine(line.draft, t, opts.currency))) problems[`lines.${line.key}.${field}`] = message;
    }
  }
  if (step === 'review') {
    const amount = sale.discountMinor ?? 0;
    if (amount > 0) {
      if (sale.discountReason.trim().length < 3) problems['discount.reason'] = t('bookings.new.discount_reason_required');
      if (opts.saleTotal !== null && amount > opts.saleTotal) problems['discount.amount_minor'] = t('bookings.new.discount_too_high');
    }
  }
  return problems;
}

/** The request body of POST /bookings. Fields the agent left empty are left out: the server has its own defaults. */
export function createBody(sale: SaleDraft, departure: DepartureDetail | undefined, opts: { leadId: string | null; canOverrideAge: boolean; withCosts: boolean; currency: string }): CreateBookingBody {
  const kind = sale.kind as BookingKind;
  const onDeparture = isDepartureSale(kind);
  const body: CreateBookingBody = { kind };

  if (onDeparture && departure) {
    body.departure_id = departure.id;
    if (sale.tierId) body.tier_id = sale.tierId;
    const extras = chosenExtras(sale, departure).map((x) => ({ departure_extra_id: x.extra.id, quantity: x.quantity }));
    if (extras.length > 0) body.extras = extras;
  } else {
    if (sale.travelStart) body.travel_start = sale.travelStart;
    if (sale.travelEnd) body.travel_end = sale.travelEnd;
    const destination = trimOrNull(sale.destination);
    if (destination) body.destination_label = destination;
  }

  if (sale.customer) body.customer_person_id = sale.customer.id;
  if (sale.customerKind === 'organisation' && sale.organisation) body.organisation_id = sale.organisation.id;
  if (opts.leadId) body.lead_id = opts.leadId;

  if (sale.travellers.length > 0) {
    const day = ageDay(sale, departure);
    const onFile = new Set(sale.travellers.map((x) => x.person.id));
    body.travellers = sale.travellers.map((x) => {
      const traveller: NonNullable<CreateBookingBody['travellers']>[number] = { person_id: x.person.id, pax_type: x.pax_type, is_lead: sale.leadId === x.person.id };
      if (onDeparture) {
        traveller.occupancy = hasBed(x.pax_type) ? x.occupancy : 0;
        if (x.tier_id) traveller.tier_id = x.tier_id;
        if (x.share_group) traveller.share_group = x.share_group;
        if (x.mahram_person_id && onFile.has(x.mahram_person_id)) traveller.mahram_person_id = x.mahram_person_id;
        const reason = trimOrNull(x.age_override_reason);
        if (opts.canOverrideAge && reason && ageMismatch(x, day)) traveller.age_override_reason = reason;
      }
      return traveller;
    });
  }

  if (!onDeparture && sale.lines.length > 0) {
    const onFile = new Set(sale.travellers.map((x) => x.person.id));
    body.lines = sale.lines.map(({ draft }) => ({
      ...lineBody(draft, opts.withCosts, opts.currency),
      ...(draft.traveller && onFile.has(draft.traveller) ? { person_id: draft.traveller } : {}),
    }));
  }

  if ((sale.discountMinor ?? 0) > 0) body.discount = { amount_minor: sale.discountMinor as number, reason: sale.discountReason.trim() };
  const notes = trimOrNull(sale.notes);
  if (notes) body.notes = notes;
  const internal = trimOrNull(sale.internalNotes);
  if (internal) body.internal_notes = internal;
  return body;
}

/** Where a field refused by the server lives, so the form can open the right step: 'lines.0.label' → 'lines'. */
export function stepOfServerField(path: string, steps: StepId[]): StepId {
  const head = path.split('.')[0] ?? '';
  if (head === 'travellers' || head === 'customer_person_id' || head === 'organisation_id') return 'people';
  if (head === 'lines' && steps.includes('lines')) return 'lines';
  if (head === 'extras' && steps.includes('options')) return 'options';
  if (head === 'kind' || head === 'departure_id' || head === 'tier_id' || head === 'travel_start' || head === 'travel_end' || head === 'destination_label') return 'sale';
  return 'review';
}

export function paxTypeOptions(t: Translate): { value: PaxType; label: string }[] {
  return (['adult', 'child_with_bed', 'child_no_bed', 'infant'] as const).map((value) => ({ value, label: t(enumKey('pax_type', value)) }));
}
