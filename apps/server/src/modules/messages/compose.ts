// What each WhatsApp message says: who it is for, the values it carries, and the text once they are in.
// Nothing here sends anything. The agent opens WhatsApp with the text typed in and presses send there.
import {
  type Locale,
  type WhatsappMessageKind,
  fillWhatsappText,
  formatMoney,
  whatsappDigits,
  whatsappText,
} from '@voyage/shared';
import type { Row } from '../../core/db';
import { type Ctx, branchClause } from '../../core/http';
import { agencyToday } from '../../domain/clock';

/** A file counts from the moment the place is held: an option's customer is already chased for papers and money. */
export const OPEN_BOOKING_SQL = `b.status IN ('option','confirmed','completed')`;

/** Where to look: one departure's people, or one person (on one file when the screen names it). */
export type Scope = { departureId: string } | { personId: string; bookingId?: string; departureId?: string };

export interface MeetingInput {
  date?: string;
  time?: string;
  place?: string;
}

export interface Recipient {
  person_id: string;
  name: string;
  /** The number as the agency keeps it, with its "+". */
  number: string;
  /** What goes after wa.me/. */
  digits: string;
  /** false when the traveller has no usable number and the message goes to the customer of the file. */
  own: boolean;
}

export type NotApplicable = 'nothing_missing' | 'no_balance' | 'no_departure' | 'visa_not_ready';

export interface PreparedMessage {
  person_id: string;
  name: string;
  booking_id: string;
  booking_ref: string;
  traveller_id: string | null;
  departure_id: string | null;
  trip_label: string | null;
  departs_on: string | null;
  recipient: Recipient | null;
  body: string;
  /** Values the wording needs and the system does not have: the message has a hole there. */
  missing: string[];
  /** false when there is nothing to say (no paper missing, nothing left to pay…), with the reason. */
  applies: boolean;
  reason: NotApplicable | null;
}

const PERSON = (alias: string, prefix: string): string =>
  ['id', 'first_name', 'last_name', 'first_name_ar', 'last_name_ar', 'phone', 'phone2', 'whatsapp'].map((column) => `${alias}.${column} AS ${prefix}${column}`).join(', ');

const TRIP_COLUMNS = `b.id AS booking_id, b.ref AS booking_ref, b.departure_id, b.currency, b.destination_label, b.travel_start, b.travel_end,
       d.title, d.title_ar, d.departs_on, d.returns_on, d.documents_deadline, d.meeting_point`;

/** dd/mm/yyyy in the three languages: the form every Moroccan document uses, with Western digits in Arabic too. */
export function dayText(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
}

function nightsText(nights: number, locale: Locale): string {
  if (locale === 'fr') return `${nights} ${nights > 1 ? 'nuits' : 'nuit'}`;
  if (locale === 'en') return `${nights} ${nights > 1 ? 'nights' : 'night'}`;
  if (nights === 1) return 'ليلة واحدة';
  if (nights === 2) return 'ليلتان';
  return nights <= 10 ? `${nights} ليال` : `${nights} ليلة`;
}

const PROGRAMME_WORDS: Record<Locale, { out: string; back: string; flight: string; at: string; from: string; to: string; comma: string; colon: string }> = {
  fr: { out: 'Départ', back: 'Retour', flight: 'vol', at: 'à', from: 'du', to: 'au', comma: ', ', colon: ' : ' },
  ar: { out: 'المغادرة', back: 'العودة', flight: 'رحلة', at: 'على الساعة', from: 'من', to: 'إلى', comma: '، ', colon: ': ' },
  en: { out: 'Departure', back: 'Return', flight: 'flight', at: 'at', from: 'from', to: 'to', comma: ', ', colon: ': ' },
};

interface FlightRow {
  departure_id: string;
  direction: 'outbound' | 'return';
  airline_name: string | null;
  flight_no: string | null;
  from_airport: string;
  to_airport: string;
  local_time: string | null;
}

interface StayRow {
  departure_id: string;
  tier_id: string | null;
  city: string;
  hotel_name: string | null;
  check_in: string;
  check_out: string;
  nights: number;
}

/** "vol AT 250 / SV 1021 CMN → IST → JED": the legs of one direction on one line. */
function flightsText(legs: FlightRow[], locale: Locale): string {
  const words = PROGRAMME_WORDS[locale];
  const numbers = legs.map((leg) => leg.flight_no ?? leg.airline_name).filter((value): value is string => !!value);
  const first = legs[0];
  if (!first) return '';
  const airports = [first.from_airport, ...legs.map((leg) => leg.to_airport)].join(' → ');
  return `${numbers.length > 0 ? `${words.flight} ${numbers.join(' / ')} ` : ''}${airports}`;
}

/**
 * The programme as the customer reads it on a phone: the way out, each stay, the way back. The return flight has
 * no time: the system keeps one clock, the agency's, and the plane leaves by a foreign airport's.
 */
function programmeText(row: Row, flights: FlightRow[], stays: StayRow[], locale: Locale): string | null {
  if (!row.departure_id) return null;
  const words = PROGRAMME_WORDS[locale];
  const lines: string[] = [];
  const out = flights.filter((flight) => flight.departure_id === row.departure_id && flight.direction === 'outbound');
  const back = flights.filter((flight) => flight.departure_id === row.departure_id && flight.direction === 'return');
  const outTime = out[0]?.local_time ? ` ${words.at} ${out[0].local_time}` : '';
  lines.push(`${words.out}${words.colon}${dayText(row.departs_on)}${out.length > 0 ? `${words.comma}${flightsText(out, locale)}${outTime}` : ''}`);
  // A stay with no level is everyone's; a stay of a level is only for those who bought that level.
  for (const stay of stays) {
    if (stay.departure_id !== row.departure_id) continue;
    if (stay.tier_id !== null && stay.tier_id !== row.tier_id) continue;
    const hotel = stay.hotel_name ? `${stay.hotel_name}${words.comma}` : '';
    lines.push(`${stay.city}${words.colon}${hotel}${words.from} ${dayText(stay.check_in)} ${words.to} ${dayText(stay.check_out)} (${nightsText(stay.nights, locale)})`);
  }
  lines.push(`${words.back}${words.colon}${dayText(row.returns_on)}${back.length > 0 ? `${words.comma}${flightsText(back, locale)}` : ''}`);
  return lines.join('\n');
}

function personName(row: Row, prefix: string, locale: Locale): { first: string; last: string; full: string } {
  const arabic = locale === 'ar';
  const first = String((arabic && row[`${prefix}first_name_ar`]) || row[`${prefix}first_name`] || '');
  const last = String((arabic && row[`${prefix}last_name_ar`]) || row[`${prefix}last_name`] || '');
  return { first, last, full: `${first} ${last}`.trim() };
}

/** The first number WhatsApp can reach: the one kept as WhatsApp, then the phone, then the second phone. */
function usableNumber(row: Row, prefix: string): { number: string; digits: string } | null {
  for (const column of ['whatsapp', 'phone', 'phone2']) {
    const number = row[`${prefix}${column}`] as string | null;
    const digits = whatsappDigits(number);
    if (number && digits) return { number: number.trim(), digits };
  }
  return null;
}

function recipientOf(row: Row, locale: Locale): Recipient | null {
  const own = usableNumber(row, 'p_');
  if (own) return { person_id: row.p_id, name: personName(row, 'p_', locale).full, ...own, own: true };
  // A child, or a parent travelling without a phone: the customer of the file answers for them.
  if (row.c_id && row.c_id !== row.p_id) {
    const customer = usableNumber(row, 'c_');
    if (customer) return { person_id: row.c_id, name: personName(row, 'c_', locale).full, ...customer, own: false };
  }
  return null;
}

/** Every usable number a message about this person on this file may go to. The record refuses any other. */
export function allowedDigits(row: Row): string[] {
  const digits: string[] = [];
  for (const prefix of ['p_', 'c_']) {
    for (const column of ['whatsapp', 'phone', 'phone2']) {
      const found = whatsappDigits(row[`${prefix}${column}`] as string | null);
      if (found) digits.push(found);
    }
  }
  return digits;
}

/**
 * The people a kind of message is for. A balance is the customer's matter: one line per file, addressed to the
 * person who signed it. Every other message is the traveller's own: one line per active traveller.
 */
export async function loadSubjects(ctx: Ctx, kind: WhatsappMessageKind, scope: Scope): Promise<Row[]> {
  const params: unknown[] = [];
  const conditions: string[] = [OPEN_BOOKING_SQL];
  const personColumn = kind === 'balance_due' ? 'b.customer_person_id' : 'bt.person_id';
  if ('personId' in scope) {
    params.push(scope.personId);
    conditions.push(`${personColumn} = $${params.length}`);
    if (scope.bookingId) {
      params.push(scope.bookingId);
      conditions.push(`b.id = $${params.length}`);
    }
  }
  if (scope.departureId) {
    params.push(scope.departureId);
    conditions.push(`b.departure_id = $${params.length}`);
  }
  const branch = branchClause(ctx, 'b.branch_id', params);
  params.push(await agencyToday(ctx.db, ctx.agencyId));
  // The trip still to come first (the nearest), then the past ones, newest first: the file a message is most likely about.
  const order = `ORDER BY (coalesce(d.departs_on, b.travel_start) >= $${params.length}::date) DESC NULLS LAST,
       CASE WHEN coalesce(d.departs_on, b.travel_start) >= $${params.length}::date THEN coalesce(d.departs_on, b.travel_start) END ASC,
       coalesce(d.departs_on, b.travel_start) DESC NULLS LAST, b.ref, p.last_name, p.first_name, p.id`;
  if (kind === 'balance_due') {
    return ctx.db.query(
      `SELECT NULL::uuid AS traveller_id, NULL::uuid AS tier_id, ${TRIP_COLUMNS}, ${PERSON('p', 'p_')}, ${PERSON('p', 'c_')}
       FROM booking b
       JOIN person p ON p.id = b.customer_person_id
       LEFT JOIN departure d ON d.id = b.departure_id
       WHERE ${conditions.join(' AND ')}${branch}
       ${order}`,
      params,
    );
  }
  return ctx.db.query(
    `SELECT bt.id AS traveller_id, bt.tier_id, ${TRIP_COLUMNS}, ${PERSON('p', 'p_')}, ${PERSON('c', 'c_')}
     FROM booking_traveller bt
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN departure d ON d.id = b.departure_id
     WHERE bt.status = 'active' AND ${conditions.join(' AND ')}${branch}
     ${order}`,
    params,
  );
}

function group<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const list = map.get(key(row));
    if (list) list.push(row);
    else map.set(key(row), [row]);
  }
  return map;
}

/**
 * The mandatory papers each traveller still owes. Same rule as the visa desk's checklist: the departure's own list
 * when it has one, else the agency's list for that kind of file; a paper with no check yet is missing; a refused
 * paper must be brought again.
 */
async function missingPapers(ctx: Ctx, travellerIds: string[]): Promise<Map<string, Row[]>> {
  if (travellerIds.length === 0) return new Map();
  const rows = await ctx.db.query(
    `WITH trav AS (
       SELECT bt.id AS traveller_id, b.kind AS booking_kind, b.departure_id, p.sex,
              CASE WHEN p.birth_date IS NULL THEN bt.pax_type = 'adult'
                   ELSE p.birth_date <= (coalesce(d.departs_on, b.travel_start, $2::date) - interval '18 years')::date END AS is_adult,
              EXISTS (SELECT 1 FROM document_requirement own WHERE own.departure_id = b.departure_id) AS has_own_list
       FROM booking_traveller bt
       JOIN booking b ON b.id = bt.booking_id
       JOIN person p ON p.id = bt.person_id
       LEFT JOIN departure d ON d.id = b.departure_id
       WHERE bt.id = ANY($1::uuid[])
     )
     SELECT t.traveller_id, r.label, r.label_ar
     FROM trav t
     JOIN document_requirement r
       ON (CASE WHEN t.has_own_list THEN r.departure_id = t.departure_id
                ELSE r.departure_id IS NULL AND r.booking_kind = t.booking_kind END)
      AND (r.applies_to = 'all'
           OR (r.applies_to = 'adult' AND t.is_adult)
           OR (r.applies_to = 'minor' AND NOT t.is_adult)
           OR (r.applies_to = 'woman' AND t.is_adult AND t.sex = 'F')
           OR (r.applies_to = 'man' AND t.is_adult AND t.sex = 'M'))
     LEFT JOIN document_check dc ON dc.booking_traveller_id = t.traveller_id AND dc.requirement_id = r.id
     WHERE r.is_mandatory AND coalesce(dc.status, 'missing') IN ('missing', 'rejected')
     ORDER BY t.traveller_id, r.sort_order, r.label, r.id`,
    [travellerIds, await agencyToday(ctx.db, ctx.agencyId)],
  );
  return group(rows, (row) => row.traveller_id as string);
}

/** Fills the wording of one kind for every subject, reading what the kind needs once for all of them. */
export async function prepareMessages(ctx: Ctx, kind: WhatsappMessageKind, locale: Locale, subjects: Row[], meeting: MeetingInput = {}): Promise<PreparedMessage[]> {
  if (subjects.length === 0) return [];
  const text = whatsappText(ctx.settings.whatsapp_templates, kind, locale);
  const agencyPhone = await ctx.db.scalar<string | null>('SELECT phone FROM agency WHERE id = $1', [ctx.agencyId]);
  const travellerIds = subjects.map((row) => row.traveller_id as string | null).filter((id): id is string => id !== null);
  const bookingIds = [...new Set(subjects.map((row) => row.booking_id as string))];
  const departureIds = [...new Set(subjects.map((row) => row.departure_id as string | null).filter((id): id is string => id !== null))];

  const papers = kind === 'missing_documents' ? await missingPapers(ctx, travellerIds) : new Map<string, Row[]>();
  const visas =
    kind === 'visa_ready' && travellerIds.length > 0
      ? group(
          await ctx.db.query(
            `SELECT booking_traveller_id, visa_no FROM visa_case
             WHERE booking_traveller_id = ANY($1::uuid[]) AND status = 'approved'
             ORDER BY decided_on DESC NULLS LAST, updated_at DESC`,
            [travellerIds],
          ),
          (row) => row.booking_traveller_id as string,
        )
      : new Map<string, Row[]>();
  const balances =
    kind === 'balance_due'
      ? new Map(
          (
            await ctx.db.query(
              `SELECT vb.booking_id, vb.balance_minor,
                      (SELECT min(s.due_on) FROM v_schedule_status s
                       WHERE s.booking_id = vb.booking_id AND s.status NOT IN ('paid','cancelled') AND s.remaining_minor > 0) AS next_due
               FROM v_booking_balance vb WHERE vb.booking_id = ANY($1::uuid[])`,
              [bookingIds],
            )
          ).map((row) => [row.booking_id as string, row]),
        )
      : new Map<string, Row>();
  let flights: FlightRow[] = [];
  let stays: StayRow[] = [];
  if (kind === 'programme' && departureIds.length > 0) {
    flights = await ctx.db.query<FlightRow>(
      `SELECT departure_id, direction, airline_name, flight_no, from_airport, to_airport,
              to_char(departs_at AT TIME ZONE $2, 'HH24:MI') AS local_time
       FROM departure_flight
       WHERE departure_id = ANY($1::uuid[]) AND direction IN ('outbound','return')
       ORDER BY departure_id, direction, seq, departs_at NULLS LAST`,
      [departureIds, ctx.agency.timezone],
    );
    stays = await ctx.db.query<StayRow>(
      `SELECT s.departure_id, s.tier_id, s.city, h.name AS hotel_name, s.check_in, s.check_out, s.nights
       FROM departure_stay s
       LEFT JOIN hotel h ON h.id = s.hotel_id
       WHERE s.departure_id = ANY($1::uuid[])
       ORDER BY s.departure_id, s.check_in, s.seq`,
      [departureIds],
    );
  }

  return subjects.map((row) => {
    const name = personName(row, 'p_', locale);
    const trip = ((locale === 'ar' && row.title_ar) || row.title || row.destination_label || null) as string | null;
    const departsOn = (row.departs_on ?? row.travel_start ?? null) as string | null;
    const values: Record<string, string | null> = {
      prenom: name.first,
      nom: name.last,
      agence: ctx.agency.trade_name,
      telephone_agence: agencyPhone,
      voyage: trip,
      date_depart: dayText(departsOn),
    };
    let reason: NotApplicable | null = null;
    if (kind === 'missing_documents') {
      const owed = papers.get(row.traveller_id) ?? [];
      if (owed.length === 0) reason = 'nothing_missing';
      values.documents = owed.map((paper) => String((locale === 'ar' && paper.label_ar) || paper.label)).join(locale === 'ar' ? '، ' : ', ');
      values.date_limite = dayText(row.documents_deadline);
    } else if (kind === 'balance_due') {
      const balance = balances.get(row.booking_id);
      const owed = Number(balance?.balance_minor ?? 0);
      if (owed <= 0) reason = 'no_balance';
      values.dossier = row.booking_ref;
      values.solde = owed > 0 ? formatMoney(owed, String(row.currency).trim()) : null;
      values.echeance = dayText(balance?.next_due as string | null);
    } else if (kind === 'meeting_invitation') {
      values.date_reunion = dayText(meeting.date);
      values.heure_reunion = meeting.time ?? null;
      values.lieu_reunion = meeting.place ?? null;
    } else if (kind === 'programme') {
      if (!row.departure_id) reason = 'no_departure';
      values.date_retour = dayText((row.returns_on ?? row.travel_end) as string | null);
      values.programme = programmeText(row, flights, stays, locale);
      values.point_rdv = row.meeting_point;
    } else {
      const visa = visas.get(row.traveller_id)?.[0];
      if (!visa) reason = 'visa_not_ready';
      values.numero_visa = (visa?.visa_no as string | null) ?? null;
    }
    const filled = fillWhatsappText(text, values);
    return {
      person_id: row.p_id,
      name: name.full,
      booking_id: row.booking_id,
      booking_ref: row.booking_ref,
      traveller_id: row.traveller_id,
      departure_id: row.departure_id,
      trip_label: trip,
      departs_on: departsOn,
      recipient: recipientOf(row, locale),
      // Nothing to say: no text is offered, so nobody is told "you still owe: ." by mistake.
      body: reason ? '' : filled.body,
      missing: reason ? [] : filled.missing,
      applies: reason === null,
      reason,
    };
  });
}
