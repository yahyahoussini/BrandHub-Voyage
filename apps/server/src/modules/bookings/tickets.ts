// Tickets: the numbers an airline (or a ferry, a train) gave for what a line of the file sells. A ticket hangs on one
// line and, when it is in one person's name, on that traveller. Money is not touched here: fare and taxes are what is
// printed on the ticket, for reference.
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zIdParams } from '../../core/http';
import { likePattern, readFile } from './read';
import { ticketAddBody, ticketListQuery, ticketParams, ticketPatchBody } from './schemas';
import { loadLine, loadTraveller } from './store';
import { closeWrite, openWrite } from './write';

interface TicketRow extends Row {
  id: string;
  booking_line_id: string;
  traveller_id: string | null;
  ticket_no: string;
  status: 'issued' | 'void' | 'refunded' | 'exchanged';
}

/** One number, one live ticket in the agency: it can be entered again only once the first entry is void. */
async function assertNumberFree(ctx: Ctx, ticketNo: string, exceptTicketId: string | null): Promise<void> {
  const other = await ctx.db.maybeOne<{ id: string; ref: string }>(
    `SELECT k.id, b.ref
     FROM ticket k JOIN booking_line l ON l.id = k.booking_line_id JOIN booking b ON b.id = l.booking_id
     WHERE lower(k.ticket_no) = lower($1) AND k.status <> 'void' AND ($2::uuid IS NULL OR k.id <> $2)
     LIMIT 1`,
    [ticketNo, exceptTicketId],
  );
  if (other) {
    throw ruleViolation('ticket_duplicate', `Ticket ${ticketNo} is already recorded on file ${other.ref}`, { ticket_id: other.id, booking_ref: other.ref });
  }
}

/** A line reads `ticketed` while it carries an issued ticket and `confirmed` again when none is left. */
async function syncLineStatus(db: Db, lineId: string): Promise<void> {
  await db.exec(
    `UPDATE booking_line l
     SET status = CASE WHEN x.issued THEN 'ticketed' ELSE 'confirmed' END
     FROM (SELECT EXISTS (SELECT 1 FROM ticket k WHERE k.booking_line_id = $1 AND k.status = 'issued') AS issued) x
     WHERE l.id = $1 AND l.status IN ('pending', 'confirmed', 'ticketed') AND (l.status = 'ticketed') <> x.issued`,
    [lineId],
  );
}

async function assertTravellerOfFile(ctx: Ctx, bookingId: string, travellerId: string): Promise<void> {
  const traveller = await loadTraveller(ctx.db, bookingId, travellerId);
  if (traveller.status !== 'active') throw ruleViolation('traveller_cancelled', 'This traveller is cancelled', { traveller_id: traveller.id });
}

/** GET /tickets: every ticket of the files the caller may see, to find a file from a ticket number or a PNR. */
async function listTickets(ctx: Ctx, query: z.infer<typeof ticketListQuery>): Promise<{ items: Row[]; total: number }> {
  const params: unknown[] = [];
  const add = (value: unknown): string => `$${params.push(value)}`;
  let where = 'WHERE true';
  where += branchClause(ctx, 'b.branch_id', params);
  if (query.status) where += ` AND k.status = ${add(query.status)}`;
  if (query.booking_id) where += ` AND b.id = ${add(query.booking_id)}`;
  if (query.q) {
    const p = add(likePattern(query.q));
    where += ` AND (lower(k.ticket_no) LIKE ${p} OR lower(k.pnr) LIKE ${p} OR lower(k.airline) LIKE ${p} OR lower(b.ref) LIKE ${p} OR p.search_text LIKE ${p})`;
  }
  const from = `FROM ticket k
     JOIN booking_line l ON l.id = k.booking_line_id
     JOIN booking b ON b.id = l.booking_id
     LEFT JOIN booking_traveller bt ON bt.id = k.traveller_id
     LEFT JOIN person p ON p.id = bt.person_id
     LEFT JOIN person c ON c.id = b.customer_person_id
     LEFT JOIN organisation o ON o.id = b.organisation_id`;
  const total = (await ctx.db.scalar<number>(`SELECT count(*)::int ${from} ${where}`, params)) ?? 0;
  const limit = add(query.limit);
  const offset = add(query.offset);
  const items = await ctx.db.query(
    `SELECT k.*, b.id AS booking_id, b.ref AS booking_ref, b.status AS booking_status, l.kind AS line_kind, l.label AS line_label,
            nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') AS traveller_name,
            coalesce(nullif(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), ''), o.name) AS customer_name
     ${from} ${where}
     ORDER BY k.issued_on DESC NULLS LAST, k.created_at DESC, k.id LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return { items, total };
}

export function registerTicketRoutes(app: FastifyInstance): void {
  // A ticket is a purchase made for a sale that is firm: the file must be confirmed.
  route(app, {
    method: 'POST', url: '/bookings/:id/tickets', permission: 'bookings.write', params: zIdParams, body: ticketAddBody,
    handler: async (ctx, { params, body }) => {
      const { version, booking_line_id, traveller_id, ...input } = body;
      const w = await openWrite(ctx, params.id, { version, statuses: ['confirmed', 'completed'], action: 'take a ticket' });
      const line = await loadLine(ctx.db, w.booking.id, booking_line_id);
      if (line.status === 'cancelled') throw ruleViolation('line_cancelled', 'This line is cancelled', { line_id: line.id });
      // A line sold to one person carries that person's ticket unless told otherwise.
      const travellerId = traveller_id === undefined ? line.traveller_id : traveller_id;
      if (travellerId) await assertTravellerOfFile(ctx, w.booking.id, travellerId);
      const status = input.status ?? 'issued';
      if (status !== 'void') await assertNumberFree(ctx, input.ticket_no, null);

      const ticket = await ctx.db.insert<TicketRow>('ticket', {
        booking_line_id: line.id,
        traveller_id: travellerId ?? null,
        ticket_no: input.ticket_no,
        airline: input.airline ?? null,
        pnr: input.pnr ?? null,
        issued_on: input.issued_on ?? w.today,
        fare_minor: input.fare_minor ?? null,
        taxes_minor: input.taxes_minor ?? null,
        status,
        notes: input.notes ?? null,
      });
      await syncLineStatus(ctx.db, line.id);
      await ctx.audit('booking.ticket_added', 'booking', w.booking.id, `${w.booking.ref}: billet ${ticket.ticket_no} enregistré (${line.label})`, {
        ticket_id: ticket.id,
        line_id: line.id,
        traveller_id: ticket.traveller_id,
        ticket_no: ticket.ticket_no,
        pnr: ticket.pnr,
        airline: ticket.airline,
        status: ticket.status,
      });
      return closeWrite(ctx, w.booking.id, 'updated', { ticket_id: ticket.id });
    },
  });

  // Open to cancelled files too: their tickets still have to be voided or refunded.
  route(app, {
    method: 'PATCH', url: '/bookings/:id/tickets/:kid', permission: 'bookings.write', params: ticketParams, body: ticketPatchBody,
    handler: async (ctx, { params, body }) => {
      const { version, ...patch } = body;
      const w = await openWrite(ctx, params.id, { version, statuses: ['confirmed', 'completed', 'cancelled'], action: 'have a ticket changed' });
      const ticket = await ctx.db.maybeOne<TicketRow>(
        'SELECT k.* FROM ticket k JOIN booking_line l ON l.id = k.booking_line_id WHERE k.id = $1 AND l.booking_id = $2',
        [params.kid, w.booking.id],
      );
      if (!ticket) throw notFound('Ticket');
      const sent: Row = patch;
      const changed = Object.keys(sent).filter((k) => sent[k] !== undefined && sent[k] !== ticket[k]);
      if (changed.length === 0) return { ...(await readFile(ctx, w.booking.id)), ticket_id: ticket.id };

      if (changed.includes('traveller_id') && patch.traveller_id) await assertTravellerOfFile(ctx, w.booking.id, patch.traveller_id);
      const nextNo = patch.ticket_no ?? ticket.ticket_no;
      const nextStatus = patch.status ?? ticket.status;
      if (nextStatus !== 'void' && (changed.includes('ticket_no') || ticket.status === 'void')) await assertNumberFree(ctx, nextNo, ticket.id);
      if (nextStatus === 'issued' && ticket.status !== 'issued') {
        const line = await loadLine(ctx.db, w.booking.id, ticket.booking_line_id);
        if (line.status === 'cancelled') throw ruleViolation('line_cancelled', 'This line is cancelled: its ticket cannot be issued again', { line_id: line.id });
      }

      await ctx.db.update('ticket', ticket.id, Object.fromEntries(changed.map((k) => [k, sent[k]])), 'Ticket');
      await syncLineStatus(ctx.db, ticket.booking_line_id);
      await ctx.audit('booking.ticket_updated', 'booking', w.booking.id, `${w.booking.ref}: billet ${nextNo} modifié (${changed.join(', ')})`, {
        ticket_id: ticket.id,
        changed: Object.fromEntries(changed.map((k) => [k, { from: ticket[k], to: sent[k] }])),
      });
      return closeWrite(ctx, w.booking.id, 'updated', { ticket_id: ticket.id });
    },
  });

  route(app, {
    method: 'GET', url: '/tickets', permission: 'bookings.read', query: ticketListQuery,
    handler: async (ctx, { query }) => listTickets(ctx, query),
  });
}
