// Lines: everything the customer is charged for, and what each piece costs the agency. On a departure file the
// travellers' seats are `package` lines kept by travellers.ts; here are the free lines (flight, hotel, visa, fee…),
// the departure's extras, and the discount.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type BookingLineKind, formatMoney, toMad } from '@voyage/shared';
import type { Row } from '../../core/db';
import { badRequest, ruleViolation } from '../../core/errors';
import { type Ctx, route, zIdParams } from '../../core/http';
import { lineTotal } from './pricing';
import { discountBody, lineAddBody, lineCancelBody, lineParams, linePatchBody } from './schemas';
import { activeTravellers, liveSaleTotal, loadLine, loadTraveller, nextSortOrder, touchBooking } from './store';
import type { DepartureContext } from './travellers';
import { type BookingRow, isDepartureKind, type LineRow, OPEN_STATUSES, type TravellerRow } from './types';
import { closeWrite, openWrite } from './write';

export type FreeLineInput = Omit<z.infer<typeof lineAddBody>, 'version' | 'departure_extra_id' | 'traveller_id'>;
type LineChanges = Omit<z.infer<typeof linePatchBody>, 'version'>;

interface Cost {
  cost_minor: number;
  cost_currency: string;
  fx_rate: number;
  cost_mad_minor: number;
}

/**
 * What a line costs, brought to dirhams. A foreign cost needs a rate: the one sent, else the one the line already
 * carries for that currency, else the latest rate recorded for the agency.
 */
async function resolveCost(ctx: Ctx, input: { cost_minor?: number; cost_currency?: string; fx_rate?: number }, base: Cost | null, today: string): Promise<Cost> {
  const costMinor = input.cost_minor ?? base?.cost_minor ?? 0;
  const currency = input.cost_currency ?? base?.cost_currency ?? 'MAD';
  let rate = 1;
  if (currency === 'MAD') {
    if (input.fx_rate !== undefined && input.fx_rate !== 1) throw badRequest('fx_rate applies to a cost in a foreign currency');
  } else if (input.fx_rate !== undefined) {
    rate = input.fx_rate;
  } else if (base && base.cost_currency === currency) {
    rate = base.fx_rate;
  } else {
    const recorded = await ctx.db.scalar<number>('SELECT rate_to_mad FROM fx_rate WHERE currency = $1 AND valid_on <= $2 ORDER BY valid_on DESC LIMIT 1', [currency, today]);
    if (!recorded) throw ruleViolation('fx_rate_missing', `No rate is recorded for ${currency}: send fx_rate (1 ${currency} in dirhams)`, { currency });
    rate = recorded;
  }
  return { cost_minor: costMinor, cost_currency: currency, fx_rate: rate, cost_mad_minor: toMad(costMinor, rate) };
}

function isDepartureExtra(line: LineRow): boolean {
  return typeof line.details?.departure_extra_id === 'string';
}

function assertDates(startsOn: string | null | undefined, endsOn: string | null | undefined): void {
  if (startsOn && endsOn && endsOn < startsOn) throw badRequest('ends_on is before starts_on');
}

async function usableSupplier(ctx: Ctx, supplierId: string): Promise<void> {
  const supplier = await ctx.db.get('supplier', supplierId, 'Supplier');
  if (!supplier.is_active) throw ruleViolation('supplier_inactive', 'This supplier is archived', { supplier_id: supplier.id });
}

/** The traveller a line is for: an active traveller of this file, or nobody. */
export async function lineTraveller(ctx: Ctx, booking: BookingRow, travellerId: string | null | undefined): Promise<TravellerRow | null> {
  if (!travellerId) return null;
  const traveller = await loadTraveller(ctx.db, booking.id, travellerId);
  if (traveller.status !== 'active') throw ruleViolation('traveller_cancelled', 'This traveller is cancelled', { traveller_id: traveller.id });
  return traveller;
}

function assertPackageAllowed(booking: BookingRow, kind: BookingLineKind): void {
  if (kind === 'package' && isDepartureKind(booking.kind)) {
    throw ruleViolation('line_locked', "On a departure file a package line is a traveller's seat: add a traveller instead", { kind });
  }
}

/** A free line. A service of the price list, when named, gives what the caller left out (kind, label, price, cost, VAT, supplier). */
export async function addFreeLine(ctx: Ctx, booking: BookingRow, input: FreeLineInput, traveller: TravellerRow | null, today: string): Promise<LineRow> {
  const service = input.service_catalog_id ? await ctx.db.get('service_catalog', input.service_catalog_id, 'Service') : null;
  if (service && !service.is_active) throw ruleViolation('service_inactive', 'This service is archived', { service_catalog_id: service.id });
  const kind = input.kind ?? (service?.kind as BookingLineKind | undefined);
  if (!kind) throw badRequest('A line needs a kind');
  assertPackageAllowed(booking, kind);
  const label = input.label ?? (service?.name as string | undefined);
  if (!label) throw badRequest('A line needs a label');
  if (input.details && 'departure_extra_id' in input.details) throw badRequest('details.departure_extra_id is reserved: send departure_extra_id to add an extra of the departure');
  assertDates(input.starts_on, input.ends_on);

  let supplierId: string | null = null;
  if (input.supplier_id) {
    await usableSupplier(ctx, input.supplier_id);
    supplierId = input.supplier_id;
  } else if (input.supplier_id === undefined && service?.supplier_id) {
    supplierId = service.supplier_id;
  }

  const quantity = input.quantity ?? 1;
  const serviceCurrency = service ? String(service.currency).trim() : null;
  const unitPrice = input.unit_price_minor ?? (service && serviceCurrency === booking.currency ? ((service.default_price_minor as number | null) ?? 0) : 0);
  const listCost = service && input.cost_minor === undefined ? (service.default_cost_minor as number | null) : null;
  const cost = await resolveCost(
    ctx,
    listCost !== null
      ? { cost_minor: Math.round(listCost * quantity), cost_currency: input.cost_currency ?? (serviceCurrency as string), fx_rate: input.fx_rate }
      : { cost_minor: input.cost_minor, cost_currency: input.cost_currency, fx_rate: input.fx_rate },
    null,
    today,
  );
  const vatRegime = input.vat_regime ?? (service?.vat_regime as string | undefined) ?? 'margin';
  const vatRate =
    input.vat_rate_bp ?? (service?.vat_rate_bp as number | undefined) ?? (vatRegime === 'exempt' || vatRegime === 'out_of_scope' ? 0 : ctx.settings.margin_vat_rate_bp);

  return ctx.db.insert<LineRow>('booking_line', {
    booking_id: booking.id,
    traveller_id: traveller?.id ?? null,
    kind,
    service_catalog_id: service?.id ?? null,
    supplier_id: supplierId,
    label,
    details: input.details ?? {},
    quantity,
    unit_price_minor: unitPrice,
    total_minor: lineTotal(quantity, unitPrice),
    ...cost,
    vat_regime: vatRegime,
    vat_rate_bp: vatRate,
    starts_on: input.starts_on ?? null,
    ends_on: input.ends_on ?? null,
    supplier_ref: input.supplier_ref ?? null,
    sort_order: input.sort_order ?? (await nextSortOrder(ctx.db, booking.id)),
  });
}

/**
 * One of the departure's extras, at the departure's price. Without a quantity, an extra priced per person and not tied
 * to one traveller counts every active traveller of the file; anything else counts once.
 */
export async function addExtraLine(
  ctx: Ctx,
  booking: BookingRow,
  dc: DepartureContext,
  input: { departure_extra_id: string; quantity?: number },
  traveller: TravellerRow | null,
): Promise<LineRow> {
  const extra = await ctx.db.maybeOne('SELECT * FROM departure_extra WHERE id = $1 AND departure_id = $2', [input.departure_extra_id, dc.departure.id]);
  if (!extra) throw ruleViolation('extra_invalid', 'This extra does not belong to the departure of the file', { departure_extra_id: input.departure_extra_id });
  const everyone = extra.per === 'person' && !traveller ? (await activeTravellers(ctx.db, booking.id)).length : 0;
  const quantity = input.quantity ?? Math.max(everyone, 1);
  const service = await ctx.db.find('service_catalog', extra.service_catalog_id as string | null);
  const costMinor = Math.round(((extra.cost_minor as number | null) ?? 0) * quantity);
  return ctx.db.insert<LineRow>('booking_line', {
    booking_id: booking.id,
    traveller_id: traveller?.id ?? null,
    kind: 'extra',
    service_catalog_id: extra.service_catalog_id,
    supplier_id: service?.supplier_id ?? null,
    label: extra.name,
    details: { departure_extra_id: extra.id, per: extra.per },
    quantity,
    unit_price_minor: extra.price_minor,
    total_minor: lineTotal(quantity, extra.price_minor as number),
    cost_minor: costMinor,
    cost_currency: 'MAD',
    fx_rate: 1,
    cost_mad_minor: costMinor,
    vat_regime: service?.vat_regime ?? 'margin',
    vat_rate_bp: service?.vat_rate_bp ?? ctx.settings.margin_vat_rate_bp,
    starts_on: dc.departure.departs_on,
    ends_on: dc.departure.returns_on,
    // The agency itself supplies its departure's extras: they are confirmed with the file.
    status: booking.status === 'confirmed' ? 'confirmed' : 'pending',
    sort_order: await nextSortOrder(ctx.db, booking.id),
  });
}

/** Seats, penalties and discounts are written by the module itself; a cancelled line is history. */
function assertEditable(booking: BookingRow, line: LineRow): void {
  if (line.kind === 'penalty' || line.kind === 'discount' || (line.kind === 'package' && isDepartureKind(booking.kind))) {
    const message = line.kind === 'package' ? "This line is a traveller's seat: change or cancel the traveller instead" : 'This line is written by the system and cannot be changed';
    throw ruleViolation('line_locked', message, { line_id: line.id, kind: line.kind });
  }
  if (line.status === 'cancelled') throw ruleViolation('line_cancelled', 'This line is cancelled', { line_id: line.id });
}

function same(stored: unknown, incoming: unknown): boolean {
  if (stored !== null && typeof stored === 'object') return JSON.stringify(stored) === JSON.stringify(incoming);
  return stored === incoming;
}

async function patchLine(ctx: Ctx, booking: BookingRow, line: LineRow, patch: LineChanges, today: string): Promise<{ line: LineRow; changed: string[] }> {
  assertEditable(booking, line);
  // `ticketed` follows the line's tickets: it is not taken off by hand while one is still issued.
  if (patch.status !== undefined && patch.status !== 'ticketed' && line.status === 'ticketed') await assertNoLiveTicket(ctx, line);
  const extra = isDepartureExtra(line);
  const next: Row = {
    label: patch.label,
    vat_regime: patch.vat_regime,
    vat_rate_bp: patch.vat_rate_bp,
    starts_on: patch.starts_on,
    ends_on: patch.ends_on,
    supplier_ref: patch.supplier_ref,
    sort_order: patch.sort_order,
    status: patch.status,
  };
  if (patch.kind !== undefined && patch.kind !== line.kind) {
    if (extra) throw ruleViolation('line_locked', "An extra of the departure keeps its kind", { line_id: line.id, kind: line.kind });
    assertPackageAllowed(booking, patch.kind);
    next.kind = patch.kind;
  }
  if (patch.details !== undefined) {
    if (!extra && 'departure_extra_id' in patch.details) throw badRequest('details.departure_extra_id is reserved');
    // The link to the departure's extra is not the caller's to rewrite.
    next.details = extra ? { ...patch.details, departure_extra_id: line.details.departure_extra_id, per: line.details.per } : patch.details;
  }
  if (patch.supplier_id !== undefined) {
    if (patch.supplier_id && patch.supplier_id !== line.supplier_id) await usableSupplier(ctx, patch.supplier_id);
    next.supplier_id = patch.supplier_id;
  }
  if (patch.service_catalog_id !== undefined) {
    if (patch.service_catalog_id) await ctx.db.get('service_catalog', patch.service_catalog_id, 'Service');
    next.service_catalog_id = patch.service_catalog_id;
  }
  if (patch.traveller_id !== undefined) next.traveller_id = (await lineTraveller(ctx, booking, patch.traveller_id))?.id ?? null;
  if (patch.quantity !== undefined || patch.unit_price_minor !== undefined) {
    next.quantity = patch.quantity ?? line.quantity;
    next.unit_price_minor = patch.unit_price_minor ?? line.unit_price_minor;
    next.total_minor = lineTotal(next.quantity, next.unit_price_minor);
  }
  if (patch.cost_minor !== undefined || patch.cost_currency !== undefined || patch.fx_rate !== undefined) {
    Object.assign(next, await resolveCost(ctx, patch, { ...line, cost_currency: String(line.cost_currency).trim() }, today));
  }
  assertDates(next.starts_on === undefined ? line.starts_on : next.starts_on, next.ends_on === undefined ? line.ends_on : next.ends_on);

  const changed = Object.keys(next).filter((k) => next[k] !== undefined && !same(line[k], next[k]));
  if (changed.length === 0) return { line, changed };
  const updated = await ctx.db.update<LineRow>('booking_line', line.id, Object.fromEntries(changed.map((k) => [k, next[k]])), 'Line');
  return { line: updated, changed };
}

/** A line with a live ticket is a purchase already made: the ticket is voided or refunded first. */
async function assertNoLiveTicket(ctx: Ctx, line: LineRow): Promise<void> {
  const issued = await ctx.db.scalar<number>(`SELECT count(*)::int FROM ticket WHERE booking_line_id = $1 AND status = 'issued'`, [line.id]);
  if (issued) throw ruleViolation('line_has_tickets', 'This line has issued tickets: void or refund them first', { line_id: line.id, tickets: issued });
}

/** The discount of the whole file. 0 removes it. It can never exceed what is sold. */
export async function applyDiscount(ctx: Ctx, booking: BookingRow, amountMinor: number, reason: string | null | undefined): Promise<void> {
  if (amountMinor > 0 && !reason) throw badRequest('Give the reason of the discount');
  const sale = await liveSaleTotal(ctx.db, booking.id);
  if (amountMinor > sale.sale_minor) {
    throw ruleViolation('discount_too_high', 'The discount cannot be more than what is sold', { amount_minor: amountMinor, sale_minor: sale.sale_minor });
  }
  await touchBooking(ctx.db, booking.id, { discount_minor: amountMinor, discount_reason: amountMinor > 0 ? reason : null });
}

export function registerLineRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/bookings/:id/lines', permission: 'bookings.write', params: zIdParams, body: lineAddBody,
    handler: async (ctx, { params, body }) => {
      const { version, departure_extra_id, traveller_id, ...input } = body;
      const w = await openWrite(ctx, params.id, { version, statuses: OPEN_STATUSES, action: 'take a new line', departure: 'changes' });
      const traveller = await lineTraveller(ctx, w.booking, traveller_id);
      let line: LineRow;
      if (departure_extra_id) {
        if (!w.dc) throw ruleViolation('extra_invalid', 'Only a file sold on a departure can take one of its extras', { departure_extra_id });
        const others = Object.entries(input).filter(([k, v]) => k !== 'quantity' && v !== undefined).map(([k]) => k);
        if (others.length > 0) throw badRequest('An extra of the departure takes only quantity and traveller_id', { fields: others });
        line = await addExtraLine(ctx, w.booking, w.dc, { departure_extra_id, quantity: input.quantity }, traveller);
      } else {
        line = await addFreeLine(ctx, w.booking, input, traveller, w.today);
      }
      await ctx.audit('booking.line_added', 'booking', w.booking.id, `${w.booking.ref}: ligne ajoutée — ${line.label}`, {
        line_id: line.id,
        kind: line.kind,
        quantity: line.quantity,
        total_minor: line.total_minor,
        cost_mad_minor: line.cost_mad_minor,
      });
      return closeWrite(ctx, w.booking.id, 'updated', { line_id: line.id });
    },
  });

  route(app, {
    method: 'PATCH', url: '/bookings/:id/lines/:lid', permission: 'bookings.write', params: lineParams, body: linePatchBody,
    handler: async (ctx, { params, body }) => {
      const { version, ...patch } = body;
      const w = await openWrite(ctx, params.id, { version, statuses: OPEN_STATUSES, action: 'have its lines changed', departure: 'changes' });
      const before = await loadLine(ctx.db, w.booking.id, params.lid);
      const { line, changed } = await patchLine(ctx, w.booking, before, patch, w.today);
      if (changed.length > 0) {
        await ctx.audit('booking.line_updated', 'booking', w.booking.id, `${w.booking.ref}: ligne modifiée — ${line.label}`, {
          line_id: line.id,
          changed,
          total_minor: { from: before.total_minor, to: line.total_minor },
        });
      }
      return closeWrite(ctx, w.booking.id, 'updated', { line_id: line.id });
    },
  });

  // Only a quote forgets a line. Once the file is an option or confirmed, the line is cancelled and stays visible.
  route(app, {
    method: 'DELETE', url: '/bookings/:id/lines/:lid', permission: 'bookings.write', params: lineParams,
    query: z.object({ version: z.coerce.number().int().min(1).optional() }),
    handler: async (ctx, { params, query }) => {
      const w = await openWrite(ctx, params.id, { version: query.version, statuses: ['quote'], action: 'have a line deleted (cancel the line instead)', departure: 'changes' });
      const line = await loadLine(ctx.db, w.booking.id, params.lid);
      assertEditable(w.booking, line);
      await ctx.db.remove('booking_line', line.id, 'Line');
      await ctx.audit('booking.line_deleted', 'booking', w.booking.id, `${w.booking.ref}: ligne supprimée — ${line.label}`, {
        line_id: line.id,
        kind: line.kind,
        total_minor: line.total_minor,
      });
      return closeWrite(ctx, w.booking.id, 'updated');
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/lines/:lid/cancel', permission: 'bookings.write', params: lineParams, body: lineCancelBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: OPEN_STATUSES, action: 'have a line cancelled', departure: 'changes' });
      const line = await loadLine(ctx.db, w.booking.id, params.lid);
      assertEditable(w.booking, line);
      await assertNoLiveTicket(ctx, line);
      await ctx.db.update('booking_line', line.id, { status: 'cancelled' }, 'Line');
      await ctx.audit('booking.line_cancelled', 'booking', w.booking.id, `${w.booking.ref}: ligne annulée — ${line.label}`, {
        line_id: line.id,
        kind: line.kind,
        total_minor: line.total_minor,
        reason: body.reason,
      });
      return closeWrite(ctx, w.booking.id, 'updated', { line_id: line.id });
    },
  });

  route(app, {
    method: 'POST', url: '/bookings/:id/discount', permission: 'bookings.discount', params: zIdParams, body: discountBody,
    handler: async (ctx, { params, body }) => {
      const w = await openWrite(ctx, params.id, { version: body.version, statuses: OPEN_STATUSES, action: 'be discounted', departure: 'changes' });
      await applyDiscount(ctx, w.booking, body.amount_minor, body.reason);
      await ctx.audit('booking.discount_set', 'booking', w.booking.id, `${w.booking.ref}: remise ${formatMoney(body.amount_minor, w.booking.currency)}`, {
        from_minor: w.booking.discount_minor,
        to_minor: body.amount_minor,
        reason: body.reason ?? null,
      });
      return closeWrite(ctx, w.booking.id, 'updated');
    },
  });
}
