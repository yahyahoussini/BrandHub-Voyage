// Printed bus lists: a numbered, frozen copy of every bus of a departure with its passengers, seat by seat, for the
// drivers, the guides and the transport company. A later change to the buses does not change a list already issued;
// the agency issues a new one.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, route, zIdParams } from '../../core/http';
import { nextRef } from '../../domain/sequence';
import { editableDeparture, legsOverlap, listBuses, listSeats, listStays, listTravellers, loadDeparture, ridesOn } from './shared';

const AGENCY_COLUMNS = `trade_name, legal_name, licence_type, licence_no, ice, rc, if_no, patente, cnss, address, city, phone, email, website, logo_attachment_id`;

const LIST_SQL = `SELECT bl.id, bl.number, bl.issued_at, bl.bus_count, bl.traveller_count, bl.departure_id, u.full_name AS issued_by_name
     FROM bus_list_document bl LEFT JOIN app_user u ON u.id = bl.issued_by`;

/** A bus list, reached only through a departure this user may open. */
async function loadList(ctx: Ctx, id: string): Promise<Row> {
  const params: unknown[] = [id];
  const list = await ctx.db.maybeOne(
    `SELECT bl.*, u.full_name AS issued_by_name FROM bus_list_document bl
     JOIN departure d ON d.id = bl.departure_id
     LEFT JOIN app_user u ON u.id = bl.issued_by
     WHERE bl.id = $1${branchClause(ctx, 'd.branch_id', params)}`,
    params,
  );
  if (!list) throw notFound('Bus list');
  return list;
}

function answer(list: Row): Row {
  return {
    id: list.id,
    number: list.number,
    issued_at: list.issued_at,
    bus_count: list.bus_count,
    traveller_count: list.traveller_count,
    issued_by_name: list.issued_by_name ?? null,
    departure_id: list.departure_id,
    snapshot: list.snapshot,
  };
}

export function registerListRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/bus-lists', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const items = await ctx.db.query(`${LIST_SQL} WHERE bl.departure_id = $1 ORDER BY bl.issued_at DESC, bl.number DESC`, [departure.id]);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/bus-lists', permission: 'departures.write', params: zIdParams, body: z.strictObject({}).optional(),
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      // One after the other: they share the transaction's one connection, which answers one query at a time.
      const stays = await listStays(ctx.db, departure.id);
      const buses = await listBuses(ctx.db, departure.id);
      const seats = await listSeats(ctx.db, departure.id);
      const travellers = await listTravellers(ctx.db, departure.id);
      const staff = await ctx.db.query(
        `SELECT st.id, st.role, st.phone, coalesce(st.full_name, u.full_name, nullif(concat_ws(' ', p.first_name, p.last_name), '')) AS name
         FROM departure_staff st LEFT JOIN app_user u ON u.id = st.user_id LEFT JOIN person p ON p.id = st.person_id
         WHERE st.departure_id = $1`,
        [departure.id],
      );
      if (buses.length === 0) throw ruleViolation('no_buses', 'This departure has no bus yet: there is no list to print.');

      const byTraveller = new Map(travellers.map((t) => [t.id, t]));
      const order = new Map(travellers.map((t, i) => [t.id, i]));
      const placedIds = new Set<string>();
      const snapshotBuses = buses.map((bus) => {
        const passengers = seats
          .filter((s) => s.bus_id === bus.id && byTraveller.has(s.traveller_id))
          .sort((a, b) => (a.seat_no ?? 999) - (b.seat_no ?? 999) || (order.get(a.traveller_id) ?? 0) - (order.get(b.traveller_id) ?? 0))
          .map((s) => {
            const t = byTraveller.get(s.traveller_id) as Row;
            placedIds.add(t.id);
            return {
              traveller_id: t.id,
              seat_no: s.seat_no,
              first_name: t.first_name,
              last_name: t.last_name,
              first_name_ar: t.first_name_ar,
              last_name_ar: t.last_name_ar,
              booking_ref: t.booking_ref,
              group_name: t.group_name,
              group_name_ar: t.group_name_ar,
              pax_type: t.pax_type,
            };
          });
        const guide = bus.guide_staff_id ? staff.find((s) => s.id === bus.guide_staff_id) : undefined;
        return {
          id: bus.id,
          label: bus.label,
          label_ar: bus.label_ar,
          stay_id: bus.stay_id,
          stay_city: bus.stay_city,
          stay_check_in: bus.stay_check_in,
          stay_check_out: bus.stay_check_out,
          company: bus.company,
          plate: bus.plate,
          capacity: bus.capacity,
          driver_name: bus.driver_name,
          driver_phone: bus.driver_phone,
          guide: guide ? { name: guide.name, role: guide.role, phone: guide.phone } : null,
          notes: bus.notes,
          passengers,
        };
      });

      // Who is on no bus for a leg that has buses: printed at the end, so nobody is forgotten at the hotel door.
      const legs: Array<{ stay_id: string | null; city: string | null }> = [{ stay_id: null, city: null }, ...stays.map((s) => ({ stay_id: s.id as string, city: s.city as string }))];
      const unplaced = legs
        .filter((leg) => buses.some((b) => b.stay_id === leg.stay_id))
        .map((leg) => {
          const stay = leg.stay_id ? (stays.find((s) => s.id === leg.stay_id) ?? null) : null;
          const missing = travellers.filter((t) => ridesOn(stay, t) && !seats.some((s) => s.traveller_id === t.id && legsOverlap(s.stay_id, leg.stay_id)));
          return { stay_id: leg.stay_id, city: leg.city, travellers: missing.map((t) => ({ traveller_id: t.id, first_name: t.first_name, last_name: t.last_name, first_name_ar: t.first_name_ar, last_name_ar: t.last_name_ar, booking_ref: t.booking_ref })) };
        })
        .filter((leg) => leg.travellers.length > 0);

      const agency = await ctx.db.one(`SELECT ${AGENCY_COLUMNS} FROM agency WHERE id = $1`, [ctx.agencyId], 'Agency');
      const issuedBy = await ctx.db.scalar<string>('SELECT full_name FROM app_user WHERE id = $1', [ctx.userId]);
      const number = await nextRef(ctx.db, 'bus_list', 'BL');
      const issuedAt = ctx.now;
      const snapshot = {
        number,
        issued_at: issuedAt.toISOString(),
        issued_by_name: issuedBy ?? null,
        agency,
        departure: {
          id: departure.id,
          code: departure.code,
          kind: departure.kind,
          title: departure.title,
          title_ar: departure.title_ar,
          departs_on: departure.departs_on,
          returns_on: departure.returns_on,
          meeting_point: departure.meeting_point,
        },
        buses: snapshotBuses,
        unplaced,
      };
      const row = await ctx.db.insert('bus_list_document', {
        departure_id: departure.id,
        number,
        issued_at: issuedAt,
        issued_by: ctx.userId,
        bus_count: buses.length,
        traveller_count: placedIds.size,
        snapshot: JSON.stringify(snapshot),
      });
      await ctx.audit('bus_list.issued', 'bus_list_document', row.id, `${departure.code} : listes de bus ${number} (${buses.length} bus, ${placedIds.size} voyageur(s))`, {
        departure_id: departure.id,
        number,
        bus_count: buses.length,
        traveller_count: placedIds.size,
      });
      return answer({ ...row, issued_by_name: issuedBy ?? null, snapshot });
    },
  });

  route(app, {
    method: 'GET', url: '/bus-lists/:id', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => answer(await loadList(ctx, params.id)),
  });
}
