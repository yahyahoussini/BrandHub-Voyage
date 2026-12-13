// Documents handed to the customer: quote (devis), contract (bulletin d'inscription), voucher, programme. Each takes its
// own number and a snapshot of everything it prints at the moment it is issued. Whatever the file, the customer or the
// departure become afterwards, a document already in the customer's hands reads the same.
import type { FastifyInstance } from 'fastify';
import type { BookingStatus } from '@voyage/shared';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zIdParams } from '../../core/http';
import { buildDefaultSchedule, type ScheduleLine } from '../../domain/schedule';
import { nextRef } from '../../domain/sequence';
import { depositRule } from './pricing';
import { listDocuments, readFile } from './read';
import { type DocumentKind, documentBody, documentParams, documentSignBody, documentVoidBody } from './schemas';
import { agencyToday, assertStatus, loadBooking } from './store';
import type { BookingRow, CancellationStep, DepartureRow } from './types';

/** Each kind of document has its own sequence (scope = the kind) and prefix: DV-2026-00012, CT-2026-00007… */
const PREFIXES: Record<DocumentKind, string> = { quote: 'DV', contract: 'CT', voucher: 'VO', programme: 'PR' };

/** When each document makes sense: a quote while the sale is open, a voucher once it is firm, nothing for a cancelled file. */
const ISSUED_IN: Record<DocumentKind, BookingStatus[]> = {
  quote: ['quote', 'option', 'confirmed'],
  contract: ['quote', 'option', 'confirmed', 'completed'],
  voucher: ['confirmed', 'completed'],
  programme: ['quote', 'option', 'confirmed', 'completed'],
};

/** Documents the customer signs: the contract, and the quote accepted in writing ("bon pour accord"). */
const SIGNABLE: DocumentKind[] = ['quote', 'contract'];

function pick(row: Row | null | undefined, keys: string[]): Row | null {
  if (!row) return null;
  return Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));
}

/**
 * Everything a document prints, copied now. Built from the file as its screen shows it, plus what only paper needs:
 * the agency's identity and legal numbers, hotels, flights, the payment plan, the cancellation scale, the footer.
 * It never carries what the sale costs the agency.
 */
async function buildSnapshot(ctx: Ctx, booking: BookingRow, doc: { kind: DocumentKind; number: string; locale: string; issuedAt: Date }): Promise<Row> {
  const db = ctx.db;
  const file = await readFile(ctx, booking.id);
  const today = await agencyToday(db, ctx.agencyId);
  const agency = await db.one(
    `SELECT legal_name, trade_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, address, city, phone, email, website, logo_attachment_id
     FROM agency WHERE id = $1`,
    [ctx.agencyId],
    'Agency',
  );
  const branch = booking.branch_id ? await db.maybeOne('SELECT code, name, city, address, phone FROM branch WHERE id = $1', [booking.branch_id]) : null;
  const issuer = await db.maybeOne('SELECT id, full_name FROM app_user WHERE id = $1', [ctx.userId]);

  const travellers = (file.travellers as Row[]).filter((t) => t.status === 'active');
  const travellerNames = new Map(travellers.map((t) => [t.id as string, `${t.person.first_name} ${t.person.last_name}`.trim()]));
  const tierIds = [...new Set([booking.tier_id, ...travellers.map((t) => t.tier_id as string | null)].filter((id): id is string => Boolean(id)))];

  const departure = booking.departure_id
    ? await db.maybeOne(
        `SELECT id, kind, code, title, title_ar, destination_country, destination_label, season_label, departs_on, returns_on, nights,
                description, inclusions, exclusions, meeting_point, cancellation_policy
         FROM departure WHERE id = $1`,
        [booking.departure_id],
      )
    : null;
  const tiers = departure ? await db.query('SELECT code, name, description FROM departure_tier WHERE id = ANY($1::uuid[]) ORDER BY sort_order, name', [tierIds]) : [];
  // Stays common to every tier, and those of the tiers this file bought.
  const stays = departure
    ? await db.query(
        `SELECT s.seq, s.city, s.check_in, s.check_out, s.nights, s.meal_plan, t.code AS tier_code,
                h.name AS hotel_name, h.stars AS hotel_stars, h.distance_m AS hotel_distance_m, h.distance_label AS hotel_distance_label, h.address AS hotel_address
         FROM departure_stay s
         LEFT JOIN hotel h ON h.id = s.hotel_id
         LEFT JOIN departure_tier t ON t.id = s.tier_id
         WHERE s.departure_id = $1 AND (s.tier_id IS NULL OR s.tier_id = ANY($2::uuid[]))
         ORDER BY s.seq, s.check_in, t.sort_order NULLS FIRST, s.id`,
        [departure.id, tierIds],
      )
    : [];
  const flights = departure
    ? await db.query(
        `SELECT f.direction, f.seq, coalesce(f.airline_name, a.name) AS airline_name, f.flight_no, f.from_airport, f.to_airport,
                f.departs_at, f.arrives_at, to_jsonb(f)->>'baggage' AS baggage
         FROM departure_flight f LEFT JOIN supplier a ON a.id = f.airline_supplier_id
         WHERE f.departure_id = $1
         ORDER BY array_position(ARRAY['outbound', 'internal', 'return'], f.direction), f.seq, f.departs_at NULLS LAST, f.id`,
        [departure.id],
      )
    : [];

  // The plan the customer agreed to if the file has one; otherwise the plan confirmation would write, marked as a proposal.
  const livePlan = await db.query<ScheduleLine>('SELECT seq, label, due_on, amount_minor FROM payment_schedule WHERE booking_id = $1 AND NOT is_cancelled ORDER BY seq, due_on, id', [booking.id]);
  const rule = depositRule((file.departure as DepartureRow | null) ?? null, ctx.settings);
  const plan = livePlan.length > 0
    ? livePlan
    : buildDefaultSchedule({
        totalMinor: booking.total_minor,
        depositPercent: rule.deposit_percent,
        balanceDueDaysBefore: rule.balance_due_days_before,
        travelStart: booking.travel_start,
        today: new Date(`${today}T00:00:00Z`),
      });
  const scale = ((departure?.cancellation_policy as CancellationStep[] | undefined) ?? [])
    .map((step) => ({ days_before: Number(step.days_before), percent: Number(step.percent) }))
    .filter((step) => Number.isFinite(step.days_before) && Number.isFinite(step.percent))
    .sort((x, y) => y.days_before - x.days_before);

  return {
    kind: doc.kind,
    number: doc.number,
    locale: doc.locale,
    issued_at: doc.issuedAt.toISOString(),
    issued_on: today,
    issued_by: issuer,
    agency,
    branch,
    booking: {
      ...pick(file, ['id', 'ref', 'kind', 'status', 'currency', 'travel_start', 'travel_end', 'destination_label', 'quote_valid_until', 'option_expires_at', 'confirmed_at', 'created_at', 'notes']),
      sales_user_name: file.sales_user?.full_name ?? null,
      partner_name: file.partner?.name ?? null,
    },
    customer: pick(file.customer, ['id', 'civility', 'first_name', 'last_name', 'first_name_ar', 'last_name_ar', 'cin', 'phone', 'email', 'address', 'city']),
    organisation: pick(file.organisation, ['id', 'kind', 'name', 'ice', 'rc', 'if_no', 'address', 'city', 'contact_name', 'phone', 'email']),
    travellers: travellers.map((t) => ({
      ...pick(t, ['id', 'person_id', 'is_lead', 'pax_type', 'occupancy', 'share_group', 'tier_code', 'tier_name', 'price_minor', 'age_at_departure']),
      ...pick(t.person, ['civility', 'sex', 'first_name', 'last_name', 'first_name_ar', 'last_name_ar', 'birth_date', 'nationality']),
      passport: pick(t.passport, ['number', 'issuing_country', 'expires_on']),
    })),
    departure: departure ? { ...pick(departure, ['id', 'kind', 'code', 'title', 'title_ar', 'destination_country', 'destination_label', 'season_label', 'departs_on', 'returns_on', 'nights', 'description', 'inclusions', 'exclusions', 'meeting_point']), tiers } : null,
    stays,
    flights,
    lines: (file.lines as Row[])
      .filter((l) => l.status !== 'cancelled')
      .map((l) => ({
        ...pick(l, ['id', 'kind', 'label', 'details', 'quantity', 'unit_price_minor', 'total_minor', 'starts_on', 'ends_on', 'status']),
        traveller_name: l.traveller_id ? (travellerNames.get(l.traveller_id) ?? null) : null,
      })),
    totals: {
      ...pick(file.totals, ['sale_minor', 'penalties_minor', 'discount_minor', 'total_minor']),
      ...pick(file.balance, ['paid_minor', 'balance_minor']),
    },
    payment_plan: plan.map((p) => ({ seq: p.seq, label: p.label, due_on: p.due_on, amount_minor: p.amount_minor })),
    payment_plan_is_proposal: livePlan.length === 0,
    cancellation_policy: scale,
    footer: ctx.settings.document_footer,
  };
}

async function loadDocument(ctx: Ctx, bookingId: string, documentId: string, lock = false): Promise<Row> {
  const doc = await ctx.db.maybeOne(
    `SELECT d.*, u.full_name AS issued_by_name FROM contract_document d LEFT JOIN app_user u ON u.id = d.issued_by
     WHERE d.id = $1 AND d.booking_id = $2${lock ? ' FOR UPDATE OF d' : ''}`,
    [documentId, bookingId],
  );
  if (!doc) throw notFound('Document');
  return doc;
}

function assertNotVoided(doc: Row): void {
  if (doc.voided_at) throw ruleViolation('document_voided', `Document ${doc.number} was voided`, { document_id: doc.id, voided_at: doc.voided_at });
}

export function registerDocumentRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/bookings/:id/documents', permission: 'bookings.write', params: zIdParams, body: documentBody,
    handler: async (ctx, { params, body }) => {
      // The row is locked so the snapshot is not taken in the middle of somebody else's change to the file.
      const booking = await loadBooking(ctx, params.id, { lock: true });
      assertStatus(booking, ISSUED_IN[body.kind], `get a ${body.kind} document`);
      if (body.kind === 'contract' && !booking.customer_person_id && !booking.organisation_id) {
        throw ruleViolation('no_customer', 'Choose the customer of the file before issuing its contract', { booking_id: booking.id });
      }
      const number = await nextRef(ctx.db, body.kind, PREFIXES[body.kind]);
      const locale = body.locale ?? ctx.agency.default_locale;
      const snapshot = await buildSnapshot(ctx, booking, { kind: body.kind, number, locale, issuedAt: ctx.now });
      const doc = await ctx.db.insert('contract_document', { booking_id: booking.id, kind: body.kind, number, issued_at: ctx.now, issued_by: ctx.userId, locale, snapshot });
      await ctx.audit('booking.document_issued', 'booking', booking.id, `${booking.ref}: document ${number} émis (${body.kind})`, {
        document_id: doc.id,
        kind: body.kind,
        number,
        locale,
        total_minor: booking.total_minor,
      });
      return loadDocument(ctx, booking.id, doc.id);
    },
  });

  route(app, {
    method: 'GET', url: '/bookings/:id/documents', permission: 'bookings.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id);
      const items = await listDocuments(ctx.db, booking.id);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'GET', url: '/bookings/:id/documents/:did', permission: 'bookings.read', params: documentParams,
    handler: async (ctx, { params }) => {
      const booking = await loadBooking(ctx, params.id);
      return loadDocument(ctx, booking.id, params.did);
    },
  });

  // The customer signed the paper: who signed and when is kept beside the frozen content.
  route(app, {
    method: 'POST', url: '/bookings/:id/documents/:did/sign', permission: 'bookings.write', params: documentParams, body: documentSignBody,
    handler: async (ctx, { params, body }) => {
      const booking = await loadBooking(ctx, params.id);
      const doc = await loadDocument(ctx, booking.id, params.did, true);
      assertNotVoided(doc);
      if (!SIGNABLE.includes(doc.kind)) throw ruleViolation('not_signable', `A ${doc.kind} is not signed by the customer`, { document_id: doc.id, kind: doc.kind });
      if (doc.signed_at) throw ruleViolation('document_signed', `Document ${doc.number} is already signed`, { document_id: doc.id, signed_at: doc.signed_at });
      const signedAt = body.signed_at ? new Date(body.signed_at) : ctx.now;
      await ctx.db.update('contract_document', doc.id, { signed_at: signedAt, signed_by_name: body.signed_by_name }, 'Document');
      await ctx.audit('booking.document_signed', 'booking', booking.id, `${booking.ref}: document ${doc.number} signé par ${body.signed_by_name}`, {
        document_id: doc.id,
        number: doc.number,
        signed_by_name: body.signed_by_name,
        signed_at: signedAt.toISOString(),
      });
      return loadDocument(ctx, booking.id, doc.id);
    },
  });

  // A document issued by mistake or replaced by a newer one. Its number is never given again.
  route(app, {
    method: 'POST', url: '/bookings/:id/documents/:did/void', permission: 'bookings.write', params: documentParams, body: documentVoidBody,
    handler: async (ctx, { params, body }) => {
      const booking = await loadBooking(ctx, params.id);
      const doc = await loadDocument(ctx, booking.id, params.did, true);
      assertNotVoided(doc);
      await ctx.db.update('contract_document', doc.id, { voided_at: ctx.now }, 'Document');
      await ctx.audit('booking.document_voided', 'booking', booking.id, `${booking.ref}: document ${doc.number} annulé`, {
        document_id: doc.id,
        number: doc.number,
        kind: doc.kind,
        was_signed: Boolean(doc.signed_at),
        reason: body.reason,
      });
      return loadDocument(ctx, booking.id, doc.id);
    },
  });
}
