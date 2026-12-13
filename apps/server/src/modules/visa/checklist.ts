// Which documents each traveller owes, and where each one stands.
// The list is always computed from the requirements that apply today (the departure's own list when it has one,
// else the agency defaults for the kind of booking), so an answer never depends on a sync having run:
// a requirement with no document_check row yet simply reads "missing" with a null id.
import type { AgencySettings, DocumentCheckStatus } from '@voyage/shared';
import type { Db } from '../../core/db';
import { LIVE_TRAVELLER_SQL, newestDocumentSql, TRAVELLER_FROM } from './shared';

/** A condition on the aliases bt (booking_traveller), b (booking), p (person), d (departure, may be null), with its parameters. */
export interface TravellerFilter {
  where: string;
  params: unknown[];
}

export const byTraveller = (id: string): TravellerFilter => ({ where: 'bt.id = $1', params: [id] });
export const byBooking = (id: string): TravellerFilter => ({ where: 'b.id = $1', params: [id] });
export const byDeparture = (id: string): TravellerFilter => ({ where: 'b.departure_id = $1', params: [id] });

// A file without dates is judged on the agency's own day (not the database server's).
const AGENCY_TODAY_SQL = `(SELECT (now() AT TIME ZONE ag.timezone)::date FROM agency ag WHERE ag.id = b.agency_id)`;

// Adult = 18 on the day of departure. Without a birth date the kind of place sold is the only clue left.
const IS_ADULT_SQL = `CASE WHEN p.birth_date IS NULL THEN bt.pax_type = 'adult'
       ELSE p.birth_date <= (coalesce(d.departs_on, b.travel_start, ${AGENCY_TODAY_SQL}) - interval '18 years')::date END`;

function travellersCte(where: string, liveOnly: boolean): string {
  return `trav AS (
    SELECT bt.id AS traveller_id, bt.person_id, bt.booking_id, b.kind AS booking_kind, b.departure_id, p.sex,
           ${IS_ADULT_SQL} AS is_adult,
           coalesce(d.returns_on, b.travel_end, d.departs_on, b.travel_start, ${AGENCY_TODAY_SQL}) AS return_on,
           EXISTS (SELECT 1 FROM document_requirement own WHERE own.departure_id = b.departure_id) AS has_own_list
    ${TRAVELLER_FROM}
    WHERE ${where}${liveOnly ? ` AND ${LIVE_TRAVELLER_SQL}` : ''}
  )`;
}

// "woman" and "man" mean adults: a girl of eight is a minor, not a woman.
const REQUIREMENT_JOIN = `JOIN document_requirement r
     ON (CASE WHEN t.has_own_list THEN r.departure_id = t.departure_id
              ELSE r.departure_id IS NULL AND r.booking_kind = t.booking_kind END)
    AND (r.applies_to = 'all'
         OR (r.applies_to = 'adult' AND t.is_adult)
         OR (r.applies_to = 'minor' AND NOT t.is_adult)
         OR (r.applies_to = 'woman' AND t.is_adult AND t.sex = 'F')
         OR (r.applies_to = 'man' AND t.is_adult AND t.sex = 'M'))`;

export interface AutoHint {
  document_kind: string;
  /** A document of that kind is on the person's file. */
  present: boolean;
  person_document_id: string | null;
  number: string | null;
  expires_on: string | null;
  /** The day the document must still be valid on: the return date, plus the months the requirement asks for. */
  required_until: string | null;
  valid: boolean;
  reason: 'not_on_file' | 'no_expiry_date' | 'expires_too_soon' | null;
}

export interface ChecklistItem {
  /** null while no document_check row exists (run the sync to create it). */
  id: string | null;
  booking_traveller_id: string;
  requirement_id: string;
  status: DocumentCheckStatus;
  person_document_id: string | null;
  note: string | null;
  checked_by: string | null;
  checked_at: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  requirement: {
    id: string;
    code: string;
    label: string;
    label_ar: string | null;
    document_kind: string | null;
    applies_to: string;
    is_mandatory: boolean;
    min_validity_months: number | null;
    sort_order: number;
  };
  auto: AutoHint | null;
}

function autoHint(row: Record<string, any>): AutoHint | null {
  if (!row.document_kind) return null;
  const present = row.doc_id !== null;
  let reason: AutoHint['reason'] = null;
  if (!present) reason = 'not_on_file';
  else if (row.document_kind === 'passport' && !row.doc_expires_on) reason = 'no_expiry_date';
  else if (row.doc_expires_on && row.required_until && row.doc_expires_on < row.required_until) reason = 'expires_too_soon';
  return {
    document_kind: row.document_kind,
    present,
    person_document_id: row.doc_id,
    number: row.doc_number,
    expires_on: row.doc_expires_on,
    required_until: row.required_until,
    valid: reason === null,
    reason,
  };
}

// A passport without its own number of months takes the agency's rule; any other document must simply outlast the trip.
function requiredUntilSql(monthsParam: string): string {
  return `CASE WHEN r.document_kind IS NULL THEN NULL
               ELSE (t.return_on + make_interval(months => coalesce(r.min_validity_months, CASE WHEN r.document_kind = 'passport' THEN ${monthsParam}::int ELSE 0 END)))::date END`;
}

/** One item per requirement that applies to each traveller of the filter, in the order of the checklist. */
export async function loadChecklist(db: Db, settings: AgencySettings, filter: TravellerFilter, liveOnly: boolean): Promise<ChecklistItem[]> {
  const months = `$${filter.params.length + 1}`;
  const rows = await db.query(
    `WITH ${travellersCte(filter.where, liveOnly)}
     SELECT t.traveller_id,
            r.id AS requirement_id, r.code, r.label, r.label_ar, r.document_kind, r.applies_to, r.is_mandatory, r.min_validity_months, r.sort_order,
            dc.id AS check_id, coalesce(dc.status, 'missing') AS status, dc.person_document_id, dc.note, dc.checked_by, dc.checked_at,
            dc.created_at AS check_created_at, dc.updated_at AS check_updated_at,
            doc.id AS doc_id, doc.number AS doc_number, doc.expires_on AS doc_expires_on,
            ${requiredUntilSql(months)} AS required_until
     FROM trav t
     ${REQUIREMENT_JOIN}
     LEFT JOIN document_check dc ON dc.booking_traveller_id = t.traveller_id AND dc.requirement_id = r.id
     LEFT JOIN LATERAL (${newestDocumentSql('t.person_id', 'r.document_kind')}) doc ON true
     ORDER BY t.traveller_id, r.sort_order, r.label, r.id`,
    [...filter.params, settings.passport_min_validity_months],
  );
  return rows.map((row) => ({
    id: row.check_id,
    booking_traveller_id: row.traveller_id,
    requirement_id: row.requirement_id,
    status: row.status,
    person_document_id: row.person_document_id,
    note: row.note,
    checked_by: row.checked_by,
    checked_at: row.checked_at,
    created_at: row.check_created_at,
    updated_at: row.check_updated_at,
    requirement: {
      id: row.requirement_id,
      code: row.code,
      label: row.label,
      label_ar: row.label_ar,
      document_kind: row.document_kind,
      applies_to: row.applies_to,
      is_mandatory: row.is_mandatory,
      min_validity_months: row.min_validity_months,
      sort_order: row.sort_order,
    },
    auto: autoHint(row),
  }));
}

/** Creates the document_check rows that are missing for travellers who really travel. Returns how many. */
export async function ensureChecks(db: Db, filter: TravellerFilter): Promise<number> {
  const agency = `$${filter.params.length + 1}`;
  return db.exec(
    `WITH ${travellersCte(filter.where, true)}
     INSERT INTO document_check (agency_id, booking_traveller_id, requirement_id)
     SELECT ${agency}::uuid, t.traveller_id, r.id FROM trav t ${REQUIREMENT_JOIN}
     ON CONFLICT (booking_traveller_id, requirement_id) DO NOTHING`,
    [...filter.params, db.agencyId],
  );
}

/** A check nobody acted on: it carries no status, note, document or signature. Safe to drop and to recreate. */
export const UNTOUCHED_CHECK_SQL = `dc.status = 'missing' AND dc.note IS NULL AND dc.person_document_id IS NULL AND dc.checked_at IS NULL`;

/**
 * Removes checks nobody ever touched for requirements that no longer apply (the list changed, the traveller
 * cancelled). A check someone acted on is kept as history; it simply no longer counts.
 */
export async function pruneChecks(db: Db, filter: TravellerFilter): Promise<number> {
  return db.exec(
    `WITH ${travellersCte(filter.where, true)},
     applicable AS (SELECT t.traveller_id, r.id AS requirement_id FROM trav t ${REQUIREMENT_JOIN})
     DELETE FROM document_check dc
     USING booking_traveller bt
     JOIN booking b ON b.id = bt.booking_id
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN departure d ON d.id = b.departure_id
     WHERE dc.booking_traveller_id = bt.id AND ${filter.where}
       AND ${UNTOUCHED_CHECK_SQL}
       AND NOT EXISTS (SELECT 1 FROM applicable a WHERE a.traveller_id = dc.booking_traveller_id AND a.requirement_id = dc.requirement_id)`,
    filter.params,
  );
}

/** A mandatory document is settled once a person verified it or waived it. "Received" is not yet checked. */
export const SETTLED_STATUSES: readonly DocumentCheckStatus[] = ['verified', 'waived'];

export interface Completeness {
  mandatory_total: number;
  mandatory_done: number;
  complete: boolean;
  /** The mandatory documents still in the way. */
  blocking: { requirement_id: string; code: string; label: string; status: DocumentCheckStatus }[];
}

export function completeness(items: ChecklistItem[]): Completeness {
  const mandatory = items.filter((i) => i.requirement.is_mandatory);
  const blocking = mandatory
    .filter((i) => !SETTLED_STATUSES.includes(i.status))
    .map((i) => ({ requirement_id: i.requirement_id, code: i.requirement.code, label: i.requirement.label, status: i.status }));
  return { mandatory_total: mandatory.length, mandatory_done: mandatory.length - blocking.length, complete: blocking.length === 0, blocking };
}

export function groupByTraveller(items: ChecklistItem[]): Map<string, ChecklistItem[]> {
  const groups = new Map<string, ChecklistItem[]>();
  for (const item of items) {
    const list = groups.get(item.booking_traveller_id);
    if (list) list.push(item);
    else groups.set(item.booking_traveller_id, [item]);
  }
  return groups;
}
