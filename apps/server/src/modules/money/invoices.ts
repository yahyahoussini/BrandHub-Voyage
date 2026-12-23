// Customer invoices and credit notes. An invoice is a numbered, frozen copy of what was sold: everything a reader
// needs is stored in `snapshot` at issue, so later changes to the agency, the customer or the booking never alter it.
// An issued invoice is never edited or removed; what was invoiced by mistake is taken back by a credit note.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatMoney, VAT_REGIMES, type VatRegime } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zId, zIdParams, zListQuery, zOptText } from '../../core/http';
import { nextRef } from '../../domain/sequence';
import { agencyClock, dateRangeClause, likePattern, loadBooking, owedMinor, zAmount, zDateRange } from './common';

const CREDIT_NOTE_PREFIX = 'AV';

/** What the document says about VAT. Under the margin regime the tax is never shown apart (CGI art. 125 quater). */
const VAT_MENTION: Record<VatRegime, string | null> = {
  margin: 'TVA : régime particulier de la marge des agences de voyages (article 125 quater du Code général des impôts). La taxe n’est pas mentionnée distinctement.',
  standard: null,
  exempt: 'Opération exonérée de TVA.',
  out_of_scope: 'Opération hors champ d’application de la TVA.',
};

interface InvoiceLine {
  label: string;
  quantity: number;
  unit_price_minor: number;
  total_minor: number;
  /** null: the file's discount, which follows the rates of the lines it reduces. */
  vat_rate_bp: number | null;
}

interface RateGroup {
  rate_bp: number;
  ht_minor: number;
  vat_minor: number;
  ttc_minor: number;
}

const zLine = z.strictObject({
  label: z.string().trim().min(1).max(300),
  quantity: z.number().positive().max(10_000).multipleOf(0.01).default(1),
  // Negative for a line that reduces the invoice (a commercial gesture).
  unit_price_minor: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  vat_rate_bp: z.number().int().min(0).max(10_000).optional(),
});

function roundAway(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/** Price without tax of an amount that includes it, to the centime (half up). */
function htOf(ttcMinor: number, rateBp: number): number {
  const divisor = BigInt(10_000 + rateBp);
  const abs = BigInt(Math.abs(ttcMinor));
  const ht = Number((abs * 20_000n + divisor) / (2n * divisor));
  return ttcMinor < 0 ? -ht : ht;
}

/** Shares `amount` between holders in proportion to their weights; the parts add up to the amount exactly and none exceeds its weight. */
function shareOut(amount: number, weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => Number((BigInt(amount) * BigInt(w)) / BigInt(total)));
  let left = amount - parts.reduce((s, p) => s + p, 0);
  for (let i = 0; left > 0 && i < parts.length; i += 1) {
    const room = Math.min(left, (weights[i] as number) - (parts[i] as number));
    parts[i] = (parts[i] as number) + room;
    left -= room;
  }
  return parts;
}

/** Tax-included totals per VAT rate, for the standard regime. A line without a rate (the file's discount) is spread over the others. */
function breakdownOf(lines: InvoiceLine[]): RateGroup[] {
  const byRate = new Map<number, number>();
  let unrated = 0;
  for (const line of lines) {
    if (line.vat_rate_bp === null) unrated += line.total_minor;
    else byRate.set(line.vat_rate_bp, (byRate.get(line.vat_rate_bp) ?? 0) + line.total_minor);
  }
  const rates = [...byRate.keys()].sort((x, y) => x - y);
  const gross = rates.map((r) => byRate.get(r) as number);
  const cut = unrated < 0 ? shareOut(-unrated, gross.map((g) => Math.max(g, 0))) : gross.map(() => 0);
  return rates.map((rate, i) => {
    const ttc = (gross[i] as number) - (cut[i] as number);
    const ht = htOf(ttc, rate);
    return { rate_bp: rate, ht_minor: ht, vat_minor: ttc - ht, ttc_minor: ttc };
  });
}

function vatBlock(regime: VatRegime, groups: RateGroup[], ttcMinor: number): { vat: Row; totals: Row; htMinor: number; vatMinor: number } {
  if (regime !== 'standard') {
    // No tax appears on the document: the amount is the price, and the VAT on the margin is the agency's own computation.
    return { vat: { regime, mention: VAT_MENTION[regime], shown: false, breakdown: [] }, totals: { total_ttc_minor: ttcMinor }, htMinor: ttcMinor, vatMinor: 0 };
  }
  const htMinor = groups.reduce((s, g) => s + g.ht_minor, 0);
  const vatMinor = groups.reduce((s, g) => s + g.vat_minor, 0);
  return {
    vat: { regime, mention: VAT_MENTION[regime], shown: true, breakdown: groups },
    totals: { total_ht_minor: htMinor, vat_minor: vatMinor, total_ttc_minor: ttcMinor },
    htMinor,
    vatMinor,
  };
}

async function agencyIdentity(ctx: Ctx): Promise<Row> {
  return ctx.db.one(
    `SELECT legal_name, trade_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, address, city, phone, email, website FROM agency WHERE id = $1`,
    [ctx.agencyId],
    'Agency',
  );
}

/** Who the invoice is made out to: the organisation that buys, otherwise the person who booked. Only what an invoice shows. */
async function customerOf(ctx: Ctx, booking: Row): Promise<Row | null> {
  if (booking.organisation_id) {
    const o = await ctx.db.get('organisation', booking.organisation_id, 'Organisation');
    return { type: 'organisation', id: o.id, name: o.name, ice: o.ice, rc: o.rc, if_no: o.if_no, address: o.address, city: o.city, contact_name: o.contact_name };
  }
  if (booking.customer_person_id) {
    const p = await ctx.db.get('person', booking.customer_person_id, 'Person');
    return { type: 'person', id: p.id, name: `${p.first_name} ${p.last_name}`.trim(), civility: p.civility, address: p.address, city: p.city };
  }
  return null;
}

async function bookingFacts(ctx: Ctx, booking: Row): Promise<Row> {
  const departure = booking.departure_id ? await ctx.db.maybeOne('SELECT code, title, title_ar, departs_on, returns_on FROM departure WHERE id = $1', [booking.departure_id]) : null;
  const travellers = await ctx.db.scalar<number>(`SELECT count(*)::int FROM booking_traveller WHERE booking_id = $1`, [booking.id]);
  return {
    id: booking.id, ref: booking.ref, kind: booking.kind, status: booking.status, destination_label: booking.destination_label,
    travel_start: booking.travel_start, travel_end: booking.travel_end,
    departure_code: departure?.code ?? null, departure_title: departure?.title ?? null, departure_title_ar: departure?.title_ar ?? null, traveller_count: travellers ?? 0,
  };
}

/** Invoiced so far on a booking, net of credit notes. */
async function invoicedOn(ctx: Ctx, bookingId: string): Promise<{ invoiced_minor: number; credited_minor: number }> {
  return ctx.db.one(
    `SELECT coalesce(sum(total_ttc_minor) FILTER (WHERE kind = 'invoice'), 0)::bigint AS invoiced_minor,
            coalesce(sum(total_ttc_minor) FILTER (WHERE kind = 'credit_note'), 0)::bigint AS credited_minor
     FROM invoice WHERE booking_id = $1 AND status = 'issued'`,
    [bookingId],
  );
}

const INVOICE_LIST_SELECT = `SELECT i.id, i.kind, i.number, i.booking_id, i.person_id, i.organisation_id, i.related_invoice_id, i.issued_on, i.currency,
    i.total_ht_minor, i.vat_minor, i.total_ttc_minor, i.vat_regime, i.status, i.issued_by, i.created_at,
    b.ref AS booking_ref, i.snapshot->'customer'->>'name' AS customer_name, u.full_name AS issued_by_name, rel.number AS related_number,
    (SELECT coalesce(sum(c.total_ttc_minor), 0)::bigint FROM invoice c WHERE c.related_invoice_id = i.id AND c.kind = 'credit_note' AND c.status = 'issued') AS credited_minor
  FROM invoice i
  LEFT JOIN booking b ON b.id = i.booking_id
  LEFT JOIN app_user u ON u.id = i.issued_by
  LEFT JOIN invoice rel ON rel.id = i.related_invoice_id`;

async function invoiceView(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const invoice = await ctx.db.one(
    `SELECT i.*, b.ref AS booking_ref, u.full_name AS issued_by_name
     FROM invoice i LEFT JOIN booking b ON b.id = i.booking_id LEFT JOIN app_user u ON u.id = i.issued_by
     WHERE i.id = $1${branchClause(ctx, 'b.branch_id', params)}`,
    params,
    'Invoice',
  );
  if (invoice.kind === 'credit_note') {
    const related = await ctx.db.maybeOne('SELECT id, number, issued_on, total_ttc_minor, status FROM invoice WHERE id = $1', [invoice.related_invoice_id]);
    return { ...invoice, related_invoice: related };
  }
  const creditNotes = await ctx.db.query(
    `SELECT c.id, c.number, c.issued_on, c.total_ht_minor, c.vat_minor, c.total_ttc_minor, c.status, c.snapshot->>'reason' AS reason
     FROM invoice c WHERE c.related_invoice_id = $1 AND c.kind = 'credit_note' ORDER BY c.number`,
    [invoice.id],
  );
  const credited = creditNotes.filter((c) => c.status === 'issued').reduce((s, c) => s + (c.total_ttc_minor as number), 0);
  return { ...invoice, credit_notes: creditNotes, credited_minor: credited, remaining_minor: (invoice.total_ttc_minor as number) - credited };
}

export function registerInvoices(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/invoices', permission: ['payments.read', 'finance.read'],
    query: zListQuery.extend({
      kind: z.enum(['invoice', 'credit_note']).optional(),
      booking_id: zId.optional(),
      vat_regime: z.enum(VAT_REGIMES).optional(),
      ...zDateRange,
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      let where = `WHERE true${branchClause(ctx, 'b.branch_id', params)}`;
      const eq = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      eq('i.kind', query.kind);
      eq('i.booking_id', query.booking_id);
      eq('i.vat_regime', query.vat_regime);
      where += dateRangeClause('i.issued_on', query.from, query.to, params);
      if (query.q) {
        params.push(likePattern(query.q));
        where += ` AND (lower(i.number) LIKE $${params.length} OR lower(b.ref) LIKE $${params.length} OR lower(coalesce(i.snapshot->'customer'->>'name', '')) LIKE $${params.length})`;
      }
      const from = 'FROM invoice i LEFT JOIN booking b ON b.id = i.booking_id';
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int ${from} ${where}`, params);
      const totals = await ctx.db.query(
        `SELECT i.kind, i.currency, count(*)::int AS count, sum(i.total_ht_minor)::bigint AS total_ht_minor, sum(i.vat_minor)::bigint AS vat_minor,
                sum(i.total_ttc_minor)::bigint AS total_ttc_minor
         ${from} ${where} AND i.status = 'issued' GROUP BY i.kind, i.currency ORDER BY i.kind DESC, i.currency`,
        params,
      );
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`${INVOICE_LIST_SELECT} ${where} ORDER BY i.issued_on DESC, i.number DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total, totals };
    },
  });

  route(app, {
    method: 'GET', url: '/invoices/:id', permission: ['payments.read', 'finance.read'], params: zIdParams,
    handler: async (ctx, { params }) => invoiceView(ctx, params.id),
  });

  route(app, {
    method: 'POST', url: '/invoices', permission: ['finance.write', 'payments.collect'],
    body: z.strictObject({
      booking_id: zId,
      lines: z.array(zLine).min(1).max(200).optional(),
      vat_regime: z.enum(VAT_REGIMES).optional(),
      notes: zOptText,
    }),
    handler: async (ctx, { body }) => {
      // The booking is held so two invoices issued at once cannot both fit under its total.
      const booking = await loadBooking(ctx, body.booking_id, { lock: true });
      const owed = owedMinor(booking);
      if (!['confirmed', 'completed', 'cancelled'].includes(booking.status) || owed <= 0) {
        throw ruleViolation(
          'booking_not_invoiceable',
          booking.status === 'cancelled' ? 'This cancelled booking keeps no fee: there is nothing to invoice' : 'Only a confirmed booking with an amount to pay can be invoiced',
          { status: booking.status, owed_minor: owed },
        );
      }

      const cancelled = booking.status === 'cancelled';
      const sold = await ctx.db.query(
        `SELECT label, quantity, unit_price_minor, total_minor, vat_regime, vat_rate_bp, status FROM booking_line WHERE booking_id = $1 ORDER BY sort_order, created_at, id`,
        [booking.id],
      );
      // A cancelled file kept a fee on what had been sold: its lines, now cancelled, still say under which regime.
      const live = cancelled ? sold : sold.filter((l) => l.status !== 'cancelled');
      const regimes = [...new Set(live.map((l) => l.vat_regime as VatRegime))];
      // The booking's own lines carry their regime; a regime is only chosen for lines written for the invoice, or for a cancellation fee.
      if (body.vat_regime && !body.lines && !cancelled) {
        throw badRequest('Invalid body', { issues: [{ path: 'vat_regime', message: 'Only with lines: the lines of the booking carry their own regime' }] });
      }
      // A file with no line left to tell (a fee kept on an emptied booking) falls under the regime lines get by default.
      const regime = body.vat_regime ?? (regimes.length > 1 ? undefined : (regimes[0] ?? 'margin'));
      if (!regime) {
        throw ruleViolation(
          'mixed_vat_regime',
          'This booking holds services under several VAT regimes: issue one invoice per regime, giving its lines and its vat_regime',
          { regimes },
        );
      }
      const ratesOfRegime = [...new Set(live.filter((l) => l.vat_regime === regime).map((l) => l.vat_rate_bp as number))];
      const defaultRate = ratesOfRegime.length === 1 ? (ratesOfRegime[0] as number) : ctx.settings.margin_vat_rate_bp;

      let lines: InvoiceLine[];
      if (body.lines) {
        lines = body.lines.map((l) => ({
          label: l.label,
          quantity: l.quantity,
          unit_price_minor: l.unit_price_minor,
          total_minor: roundAway((Math.round(l.quantity * 100) * l.unit_price_minor) / 100),
          vat_rate_bp: l.vat_rate_bp ?? defaultRate,
        }));
      } else if (cancelled) {
        lines = [{ label: `Frais d’annulation — dossier ${booking.ref}`, quantity: 1, unit_price_minor: owed, total_minor: owed, vat_rate_bp: defaultRate }];
      } else {
        lines = live.map((l) => ({ label: l.label, quantity: l.quantity, unit_price_minor: l.unit_price_minor, total_minor: l.total_minor, vat_rate_bp: l.vat_rate_bp }));
        if (booking.discount_minor > 0) {
          lines.push({ label: booking.discount_reason ? `Remise — ${booking.discount_reason}` : 'Remise', quantity: 1, unit_price_minor: -booking.discount_minor, total_minor: -booking.discount_minor, vat_rate_bp: null });
        }
      }
      const ttc = lines.reduce((s, l) => s + l.total_minor, 0);
      if (ttc <= 0) throw ruleViolation('nothing_to_invoice', 'The lines of an invoice must add up to an amount above zero', { total_ttc_minor: ttc });

      const before = await invoicedOn(ctx, booking.id);
      const remaining = owed - (before.invoiced_minor - before.credited_minor);
      if (ttc > remaining) {
        throw ruleViolation(
          'over_invoiced',
          `This booking can still be invoiced for ${formatMoney(Math.max(remaining, 0), booking.currency)} at most`,
          { owed_minor: owed, invoiced_minor: before.invoiced_minor, credited_minor: before.credited_minor, remaining_minor: Math.max(remaining, 0), requested_minor: ttc },
        );
      }

      const { today } = await agencyClock(ctx.db, ctx.agencyId);
      const agency = await agencyIdentity(ctx);
      const customer = await customerOf(ctx, booking);
      const { vat, totals, htMinor, vatMinor } = vatBlock(regime, regime === 'standard' ? breakdownOf(lines) : [], ttc);
      const shownLines = regime === 'standard' ? lines : lines.map(({ vat_rate_bp: _rate, ...line }) => line);
      // Numbered last, and in the year of the invoice's own date: a refused invoice never takes a number.
      const number = await nextRef(ctx.db, 'invoice', ctx.settings.invoice_prefix, Number(today.slice(0, 4)));
      const invoice = await ctx.db.insert('invoice', {
        kind: 'invoice',
        number,
        booking_id: booking.id,
        person_id: booking.organisation_id ? null : booking.customer_person_id,
        organisation_id: booking.organisation_id,
        issued_on: today,
        currency: booking.currency,
        total_ht_minor: htMinor,
        vat_minor: vatMinor,
        total_ttc_minor: ttc,
        vat_regime: regime,
        status: 'issued',
        snapshot: {
          agency, customer, booking: await bookingFacts(ctx, booking), lines: shownLines, vat, totals,
          notes: body.notes ?? null, footer: ctx.settings.document_footer, issued_by_name: ctx.user.full_name,
        },
        issued_by: ctx.userId,
      });
      await ctx.audit('invoice.issued', 'invoice', invoice.id, `Facture ${number} — ${formatMoney(ttc, booking.currency)} (dossier ${booking.ref})`, {
        booking_id: booking.id, total_ttc_minor: ttc, vat_regime: regime, custom_lines: Boolean(body.lines),
      });

      const warnings: Row[] = [];
      if (!agency.ice) warnings.push({ code: 'agency_ice_missing', message: 'The agency has no ICE on record: the invoice was issued without it' });
      if (customer?.type === 'organisation' && !customer.ice) warnings.push({ code: 'customer_ice_missing', message: 'This organisation has no ICE on record: the invoice was issued without it' });
      return { ...(await invoiceView(ctx, invoice.id)), warnings };
    },
  });

  route(app, {
    method: 'POST', url: '/invoices/:id/credit-note', permission: 'finance.write', params: zIdParams,
    body: z.strictObject({ reason: z.string().trim().min(3).max(500), amount_minor: zAmount.optional() }),
    handler: async (ctx, { params, body }) => {
      const lockParams: unknown[] = [params.id];
      const invoice = await ctx.db.one(
        `SELECT i.* FROM invoice i LEFT JOIN booking b ON b.id = i.booking_id WHERE i.id = $1${branchClause(ctx, 'b.branch_id', lockParams)} FOR UPDATE OF i`,
        lockParams,
        'Invoice',
      );
      if (invoice.kind !== 'invoice') throw ruleViolation('not_an_invoice', 'A credit note is issued against an invoice, not against another credit note');
      if (invoice.status !== 'issued') throw ruleViolation('bad_status', 'This invoice is not an issued invoice', { status: invoice.status });

      const earlier = await ctx.db.query(
        `SELECT total_ttc_minor, snapshot->'vat'->'breakdown' AS breakdown FROM invoice WHERE related_invoice_id = $1 AND kind = 'credit_note' AND status = 'issued'`,
        [invoice.id],
      );
      const credited = earlier.reduce((s, c) => s + (c.total_ttc_minor as number), 0);
      const remaining = (invoice.total_ttc_minor as number) - credited;
      const amount = body.amount_minor ?? remaining;
      if (amount <= 0 || amount > remaining) {
        throw ruleViolation(
          'credit_note_too_high',
          remaining > 0 ? `This invoice can still be credited for ${formatMoney(remaining, invoice.currency)} at most` : 'This invoice is already credited in full',
          { invoice_minor: invoice.total_ttc_minor, credited_minor: credited, remaining_minor: remaining, requested_minor: amount },
        );
      }

      const regime = invoice.vat_regime as VatRegime;
      let groups: RateGroup[] = [];
      if (regime === 'standard') {
        // What is left of the invoice at each rate, after the credit notes already issued against it.
        const open = ((invoice.snapshot?.vat?.breakdown ?? []) as RateGroup[]).map((g) => {
          const taken = earlier.flatMap((c) => (c.breakdown ?? []) as RateGroup[]).filter((x) => x.rate_bp === g.rate_bp);
          return {
            rate_bp: g.rate_bp,
            ht_minor: g.ht_minor - taken.reduce((s, x) => s + x.ht_minor, 0),
            vat_minor: g.vat_minor - taken.reduce((s, x) => s + x.vat_minor, 0),
            ttc_minor: g.ttc_minor - taken.reduce((s, x) => s + x.ttc_minor, 0),
          };
        });
        if (amount === remaining) {
          // The last credit note takes exactly what is left, so invoice and credit notes cancel out to the centime.
          groups = open.filter((g) => g.ttc_minor !== 0);
        } else {
          const parts = shareOut(amount, open.map((g) => Math.max(g.ttc_minor, 0)));
          groups = open
            .map((g, i) => {
              const ttc = parts[i] as number;
              const vat = Math.min(ttc - Math.min(htOf(ttc, g.rate_bp), g.ht_minor), g.vat_minor);
              return { rate_bp: g.rate_bp, ht_minor: ttc - vat, vat_minor: vat, ttc_minor: ttc };
            })
            .filter((g) => g.ttc_minor !== 0);
        }
      }
      const { vat, totals, htMinor, vatMinor } = vatBlock(regime, groups, amount);

      const { today } = await agencyClock(ctx.db, ctx.agencyId);
      const full = amount === (invoice.total_ttc_minor as number);
      const line = { label: `${full ? 'Avoir sur facture' : 'Avoir partiel sur facture'} ${invoice.number} — ${body.reason}`, quantity: 1, unit_price_minor: amount, total_minor: amount };
      const number = await nextRef(ctx.db, 'credit_note', CREDIT_NOTE_PREFIX, Number(today.slice(0, 4)));
      const creditNote = await ctx.db.insert('invoice', {
        kind: 'credit_note',
        number,
        booking_id: invoice.booking_id,
        person_id: invoice.person_id,
        organisation_id: invoice.organisation_id,
        related_invoice_id: invoice.id,
        issued_on: today,
        currency: invoice.currency,
        total_ht_minor: htMinor,
        vat_minor: vatMinor,
        total_ttc_minor: amount,
        vat_regime: regime,
        status: 'issued',
        snapshot: {
          // The parties as the invoice named them: a credit note answers that document, not today's records.
          agency: invoice.snapshot?.agency ?? null, customer: invoice.snapshot?.customer ?? null, booking: invoice.snapshot?.booking ?? null,
          related_invoice: { id: invoice.id, number: invoice.number, issued_on: invoice.issued_on, total_ttc_minor: invoice.total_ttc_minor },
          reason: body.reason, lines: [line], vat, totals,
          footer: ctx.settings.document_footer, issued_by_name: ctx.user.full_name,
        },
        issued_by: ctx.userId,
      });
      await ctx.audit('credit_note.issued', 'invoice', creditNote.id, `Avoir ${number} — ${formatMoney(amount, invoice.currency)} sur facture ${invoice.number}`, {
        related_invoice_id: invoice.id, booking_id: invoice.booking_id, total_ttc_minor: amount, reason: body.reason,
      });
      return invoiceView(ctx, creditNote.id);
    },
  });
}
