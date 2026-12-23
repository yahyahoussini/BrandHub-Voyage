// What a file looks like when it is read: the booking with everything its screen needs, and the list.
import type { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { branchClause, type Ctx } from '../../core/http';
import { addMonths, ageOn, daysBetween } from './dates';
import { type FeeProposal, proposeFileFee, proposeTravellerFee } from './rules';
import type { listQuery } from './schemas';
import { agencyToday, loadBooking } from './store';
import { type BookingRow, type DepartureRow, isDepartureKind, type LineRow, OPEN_STATUSES, personName, type TravellerRow } from './types';

/** What a line costs the agency, and so the margin, is shown to people who sell, who see departure costs or who keep the books. */
export function canSeeCosts(ctx: Ctx): boolean {
  return ctx.can('bookings.write') || ctx.can('departures.costs') || ctx.can('finance.read');
}

const COST_COLUMNS = ['cost_minor', 'cost_currency', 'fx_rate', 'cost_mad_minor', 'margin_minor', 'margin_source'];

function withoutCosts(row: Row): Row {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !COST_COLUMNS.includes(k)));
}

export interface Warning {
  code: 'passport_missing' | 'passport_no_expiry' | 'passport_expiring' | 'mahram_missing' | 'balance_overdue' | 'option_expiring';
  message: string;
  traveller_id?: string;
  person_id?: string;
  [detail: string]: unknown;
}

interface TravellerView extends TravellerRow {
  person: { id: string; sex: 'M' | 'F' | null; first_name: string; last_name: string; birth_date: string | null };
  passport: { id: string; number: string | null; expires_on: string | null } | null;
}

/** An option is "about to expire" in its last 24 hours. */
const OPTION_WARNING_HOURS = 24;

/** Things the agent should look at. They never block an action. */
function buildWarnings(
  ctx: Ctx,
  booking: BookingRow,
  departure: DepartureRow | null,
  travellers: TravellerView[],
  overdue: { overdue_minor: number; overdue_since: string | null },
  today: string,
): Warning[] {
  const warnings: Warning[] = [];
  if (OPEN_STATUSES.includes(booking.status)) {
    const startDay = departure?.departs_on ?? booking.travel_start ?? today;
    const returnDay = departure?.returns_on ?? booking.travel_end ?? booking.travel_start;
    const active = travellers.filter((t) => t.status === 'active');
    const onFile = new Set(active.map((t) => t.person_id));
    const months = ctx.settings.passport_min_validity_months;
    const mahramAge = ctx.settings.mahram_required_under_age;
    for (const t of active) {
      const who = { traveller_id: t.id, person_id: t.person_id };
      const name = personName(t.person);
      if (!t.passport) {
        warnings.push({ code: 'passport_missing', message: `${name}: no passport on record`, ...who });
      } else if (!t.passport.expires_on) {
        warnings.push({ code: 'passport_no_expiry', message: `${name}: the passport has no expiry date on record`, ...who, passport_id: t.passport.id });
      } else if (returnDay && t.passport.expires_on < addMonths(returnDay, months)) {
        warnings.push({
          code: 'passport_expiring',
          message: `${name}: the passport expires on ${t.passport.expires_on}, less than ${months} months after the return`,
          ...who,
          passport_id: t.passport.id,
          expires_on: t.passport.expires_on,
          must_be_valid_until: addMonths(returnDay, months),
        });
      }
      const umrah = booking.kind === 'umrah' || booking.kind === 'umrah_service';
      if (umrah && mahramAge !== null && t.person.sex === 'F' && t.person.birth_date) {
        const age = ageOn(t.person.birth_date, startDay);
        if (age < mahramAge && !(t.mahram_person_id && t.mahram_person_id !== t.person_id && onFile.has(t.mahram_person_id))) {
          warnings.push({ code: 'mahram_missing', message: `${name} (${age}) has no mahram among the travellers of this file`, ...who, age, required_under_age: mahramAge });
        }
      }
    }
  }
  if (overdue.overdue_minor > 0) {
    warnings.push({ code: 'balance_overdue', message: 'An instalment is overdue', overdue_minor: overdue.overdue_minor, overdue_since: overdue.overdue_since });
  }
  if (booking.status === 'option' && booking.option_expires_at) {
    const hoursLeft = (new Date(booking.option_expires_at).getTime() - ctx.now.getTime()) / 3_600_000;
    if (hoursLeft <= OPTION_WARNING_HOURS) {
      warnings.push({
        code: 'option_expiring',
        message: hoursLeft > 0 ? 'The option is about to expire' : 'The option has expired and no longer holds its seats',
        option_expires_at: booking.option_expires_at,
        hours_left: Math.max(Math.floor(hoursLeft), 0),
      });
    }
  }
  return warnings;
}

async function loadTravellerViews(db: Db, bookingId: string): Promise<TravellerView[]> {
  return db.query<TravellerView>(
    `SELECT bt.*, t.code AS tier_code, t.name AS tier_name,
            jsonb_build_object('id', p.id, 'civility', p.civility, 'sex', p.sex, 'first_name', p.first_name, 'last_name', p.last_name,
              'first_name_ar', p.first_name_ar, 'last_name_ar', p.last_name_ar, 'birth_date', p.birth_date, 'nationality', p.nationality,
              'cin', p.cin, 'phone', p.phone) AS person,
            (SELECT jsonb_build_object('id', d.id, 'number', d.number, 'issuing_country', d.issuing_country, 'issued_on', d.issued_on,
                      'expires_on', d.expires_on, 'verified_at', d.verified_at)
             FROM person_document d WHERE d.person_id = bt.person_id AND d.kind = 'passport'
             ORDER BY d.expires_on DESC NULLS LAST, d.issued_on DESC NULLS LAST, d.created_at DESC LIMIT 1) AS passport
     FROM booking_traveller bt
     JOIN person p ON p.id = bt.person_id
     LEFT JOIN departure_tier t ON t.id = bt.tier_id
     WHERE bt.booking_id = $1
     ORDER BY (bt.status = 'cancelled'), bt.created_at, bt.id`,
    [bookingId],
  );
}

/** The departure's extras with how many of each this file already carries, so the screen can offer the rest. */
async function loadExtras(ctx: Ctx, departureId: string, lines: LineRow[]): Promise<Row[]> {
  const rows = await ctx.db.query(
    `SELECT id, departure_id, service_catalog_id, name, price_minor, cost_minor, per, is_optional, sort_order
     FROM departure_extra WHERE departure_id = $1 ORDER BY sort_order, lower(name), id`,
    [departureId],
  );
  const booked = new Map<string, number>();
  for (const line of lines) {
    const extraId = line.status !== 'cancelled' ? (line.details?.departure_extra_id as string | undefined) : undefined;
    if (extraId) booked.set(extraId, (booked.get(extraId) ?? 0) + line.quantity);
  }
  return rows.map((row) => ({ ...(canSeeCosts(ctx) ? row : withoutCosts(row)), booked_quantity: booked.get(row.id) ?? 0 }));
}

/**
 * GET /bookings/:id. Also what every write on a file answers, so the screen always holds the file as it now is,
 * with its new `version`.
 */
export async function readFile(ctx: Ctx, id: string): Promise<Row> {
  const db = ctx.db;
  const booking = await loadBooking(ctx, id);
  const today = await agencyToday(db, ctx.agencyId);
  const showCosts = canSeeCosts(ctx);

  const customer = booking.customer_person_id
    ? await db.maybeOne(
        `SELECT id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, cin, phone, whatsapp, email, address, city FROM person WHERE id = $1`,
        [booking.customer_person_id],
      )
    : null;
  const organisation = booking.organisation_id
    ? await db.maybeOne('SELECT id, kind, name, ice, rc, if_no, address, city, contact_name, phone, email FROM organisation WHERE id = $1', [booking.organisation_id])
    : null;
  const departure = booking.departure_id
    ? await db.maybeOne<DepartureRow>(
        `SELECT id, kind, code, title, title_ar, status, destination_label, departs_on, returns_on, nights, capacity, currency,
                deposit_percent, balance_due_days_before, cancellation_policy
         FROM departure WHERE id = $1`,
        [booking.departure_id],
      )
    : null;
  const tier = booking.tier_id ? await db.maybeOne('SELECT id, code, name FROM departure_tier WHERE id = $1', [booking.tier_id]) : null;
  const partner = booking.partner_id ? await db.maybeOne('SELECT id, kind, name, phone FROM partner WHERE id = $1', [booking.partner_id]) : null;
  const salesUser = booking.sales_user_id ? await db.maybeOne('SELECT id, full_name FROM app_user WHERE id = $1', [booking.sales_user_id]) : null;
  const branch = booking.branch_id ? await db.maybeOne('SELECT id, code, name FROM branch WHERE id = $1', [booking.branch_id]) : null;

  const travellers = await loadTravellerViews(db, id);
  const lines = await db.query<LineRow>(
    `SELECT l.*, s.name AS supplier_name FROM booking_line l LEFT JOIN supplier s ON s.id = l.supplier_id
     WHERE l.booking_id = $1 ORDER BY l.sort_order, l.created_at, l.id`,
    [id],
  );
  const tickets = await db.query(
    `SELECT k.*, l.label AS line_label, nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') AS traveller_name
     FROM ticket k
     JOIN booking_line l ON l.id = k.booking_line_id
     LEFT JOIN booking_traveller bt ON bt.id = k.traveller_id
     LEFT JOIN person p ON p.id = bt.person_id
     WHERE l.booking_id = $1 ORDER BY k.created_at, k.id`,
    [id],
  );
  const documents = await listDocuments(db, id);
  const balance = await db.one(
    'SELECT total_minor, paid_minor, pending_instrument_minor, refunded_minor, balance_minor FROM v_booking_balance WHERE booking_id = $1',
    [id],
    'Booking',
  );
  const overdue = await db.one<{ overdue_minor: number; overdue_since: string | null }>(
    `SELECT coalesce(sum(remaining_minor), 0)::bigint AS overdue_minor, min(due_on) AS overdue_since
     FROM v_schedule_status WHERE booking_id = $1 AND status = 'overdue' AND remaining_minor > 0`,
    [id],
  );

  const live = lines.filter((l) => l.status !== 'cancelled');
  const sale = live.filter((l) => l.kind !== 'penalty').reduce((sum, l) => sum + l.total_minor, 0);
  const penalties = live.filter((l) => l.kind === 'penalty').reduce((sum, l) => sum + l.total_minor, 0);
  const costMad = live.reduce((sum, l) => sum + l.cost_mad_minor, 0);
  // Costs are kept in dirhams: a margin only means something on a file sold in dirhams. A seat on a departure costs
  // what the departure costs, shared over its travellers: its package line carries no cost of its own, so neither it nor
  // the file shows a margin here (the departure's P&L does).
  const marginKnown = booking.currency === 'MAD';
  const seatOnDeparture = booking.departure_id !== null && live.some((l) => l.kind === 'package');
  const totals: Row = {
    sale_minor: sale,
    penalties_minor: penalties,
    discount_minor: booking.discount_minor,
    total_minor: booking.total_minor,
    cost_mad_minor: costMad,
    margin_minor: marginKnown && !seatOnDeparture ? booking.total_minor - costMad : null,
    margin_source: seatOnDeparture ? 'departure' : 'file',
  };

  // What a cancellation would keep if it were done today: shown in the cancel dialogs before anything is posted.
  const open = OPEN_STATUSES.includes(booking.status);
  const fileProposal: FeeProposal | null = open ? proposeFileFee(booking, departure, { sale_minor: sale, penalties_minor: penalties }, today) : null;
  const ownLines = new Map<string, number>();
  for (const l of live) if (l.traveller_id && l.kind !== 'penalty') ownLines.set(l.traveller_id, (ownLines.get(l.traveller_id) ?? 0) + l.total_minor);
  const startDay = departure?.departs_on ?? booking.travel_start;

  return {
    ...booking,
    is_departure_sale: isDepartureKind(booking.kind),
    customer,
    organisation,
    departure: departure ? { ...departure, days_before: daysBetween(today, departure.departs_on) } : null,
    tier,
    partner,
    sales_user: salesUser,
    branch,
    travellers: travellers.map((t) => ({
      ...t,
      age_at_departure: t.person.birth_date && startDay ? ageOn(t.person.birth_date, startDay) : null,
      cancellation: open && t.status === 'active' ? proposeTravellerFee(booking, departure, t, ownLines.get(t.id) ?? 0, today) : null,
    })),
    lines: lines.map((l) => {
      const row = { ...l, margin_minor: marginKnown && l.kind !== 'package' ? l.total_minor - l.cost_mad_minor : null };
      return showCosts ? row : withoutCosts(row);
    }),
    extras: departure ? await loadExtras(ctx, departure.id, lines) : [],
    tickets,
    documents,
    balance: { ...balance, ...overdue },
    totals: showCosts ? totals : withoutCosts(totals),
    cancellation: fileProposal,
    warnings: buildWarnings(ctx, booking, departure, travellers, overdue, today),
  };
}

/** Documents of a file without their snapshot (the frozen content is read one document at a time). */
export async function listDocuments(db: Db, bookingId: string): Promise<Row[]> {
  return db.query(
    `SELECT d.id, d.booking_id, d.kind, d.number, d.issued_at, d.issued_by, u.full_name AS issued_by_name, d.locale,
            d.signed_at, d.signed_by_name, d.attachment_id, d.voided_at, d.created_at
     FROM contract_document d LEFT JOIN app_user u ON u.id = d.issued_by
     WHERE d.booking_id = $1 ORDER BY d.issued_at DESC, d.number DESC`,
    [bookingId],
  );
}

/** A search word as a LIKE pattern over lower-cased text, its own % and _ taken literally. */
export function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** GET /bookings. */
export async function listFiles(ctx: Ctx, query: z.infer<typeof listQuery>): Promise<{ items: Row[]; total: number }> {
  const params: unknown[] = [];
  const add = (value: unknown): string => `$${params.push(value)}`;
  let where = 'WHERE true';
  where += branchClause(ctx, 'b.branch_id', params);
  if (query.status) where += ` AND b.status = ANY(${add(query.status)}::text[])`;
  if (query.kind) where += ` AND b.kind = ${add(query.kind)}`;
  if (query.departure_id) where += ` AND b.departure_id = ${add(query.departure_id)}`;
  if (query.partner_id) where += ` AND b.partner_id = ${add(query.partner_id)}`;
  if (query.sales_user_id) where += ` AND b.sales_user_id = ${add(query.sales_user_id)}`;
  if (query.customer_person_id) where += ` AND b.customer_person_id = ${add(query.customer_person_id)}`;
  if (query.date_field === 'travel_start') {
    if (query.from) where += ` AND b.travel_start >= ${add(query.from)}::date`;
    if (query.to) where += ` AND b.travel_start <= ${add(query.to)}::date`;
  } else if (query.from || query.to) {
    // created_at is an instant: the day it falls on is the agency's day, not the server's.
    const tz = add((await ctx.db.scalar<string>('SELECT timezone FROM agency WHERE id = $1', [ctx.agencyId])) ?? 'Africa/Casablanca');
    if (query.from) where += ` AND b.created_at >= (${add(query.from)}::date::timestamp AT TIME ZONE ${tz}::text)`;
    if (query.to) where += ` AND b.created_at < ((${add(query.to)}::date + 1)::timestamp AT TIME ZONE ${tz}::text)`;
  }
  if (query.q) {
    const p = add(likePattern(query.q));
    where += ` AND (lower(b.ref) LIKE ${p} OR c.search_text LIKE ${p} OR lower(o.name) LIKE ${p})`;
  }
  if (query.with_balance) where += ' AND vb.balance_minor > 0';

  const from = `FROM booking b
     JOIN v_booking_balance vb ON vb.booking_id = b.id
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id
     LEFT JOIN departure d ON d.id = b.departure_id
     LEFT JOIN app_user u ON u.id = b.sales_user_id
     LEFT JOIN partner pr ON pr.id = b.partner_id`;
  const total = (await ctx.db.scalar<number>(`SELECT count(*)::int ${from} ${where}`, params)) ?? 0;
  const limit = add(query.limit);
  const offset = add(query.offset);
  const items = await ctx.db.query(
    `SELECT b.*,
            coalesce(nullif(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), ''), o.name) AS customer_name,
            c.phone AS customer_phone,
            d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar,
            u.full_name AS sales_user_name, pr.name AS partner_name,
            (SELECT count(*)::int FROM booking_traveller bt WHERE bt.booking_id = b.id AND bt.status = 'active') AS pax_count,
            vb.paid_minor, vb.refunded_minor, vb.balance_minor
     ${from} ${where}
     ORDER BY b.created_at DESC, b.ref DESC LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return { items, total };
}
