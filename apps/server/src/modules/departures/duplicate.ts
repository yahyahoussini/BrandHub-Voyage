// Two actions that move dates as a block:
//   duplicate  — next season's departure from this one: everything but the files, every date moved by the same number of days;
//   reschedule — this departure itself moved to another day, with its stays, flights and deadlines.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { route, zIdParams } from '../../core/http';
import { raiseWorkItem } from '../../domain/work-items';
import { departureDetail } from './read';
import { addDays, dayDiff, loadDeparture, zCode, zDay, zName } from './shared';

const duplicateBody = z.strictObject({
  code: zCode,
  departs_on: zDay,
  title: zName.optional(),
});

const rescheduleBody = z.strictObject({ departs_on: zDay });

const shifted = (day: string | null, days: number): string | null => (day ? addDays(day, days) : null);

/** Copies the parts of `source` under `target`, every date moved by `days`. Files, costs and rooming lists are not parts. */
async function copyParts(db: Db, source: Row, target: Row, days: number): Promise<void> {
  const ids = [source.id, target.id];
  await db.exec(
    `INSERT INTO departure_tier (agency_id, departure_id, code, name, description, sort_order)
     SELECT agency_id, $2, code, name, description, sort_order FROM departure_tier WHERE departure_id = $1`,
    ids,
  );
  // A tier keeps its code in the copy: that is how prices and stays find their new tier.
  await db.exec(
    `INSERT INTO departure_price (agency_id, departure_id, tier_id, occupancy, pax_type, price_minor)
     SELECT p.agency_id, $2, nt.id, p.occupancy, p.pax_type, p.price_minor
     FROM departure_price p
     JOIN departure_tier ot ON ot.id = p.tier_id
     JOIN departure_tier nt ON nt.departure_id = $2 AND nt.code = ot.code
     WHERE p.departure_id = $1`,
    ids,
  );
  // Stays one by one: room inventory hangs on each, and nothing but its id tells two stays apart.
  const stays = await db.query(
    `SELECT s.id, nt.id AS new_tier_id FROM departure_stay s
     LEFT JOIN departure_tier ot ON ot.id = s.tier_id
     LEFT JOIN departure_tier nt ON nt.departure_id = $2 AND nt.code = ot.code
     WHERE s.departure_id = $1 ORDER BY s.seq, s.check_in`,
    ids,
  );
  for (const stay of stays) {
    const copy = await db.one<{ id: string }>(
      `INSERT INTO departure_stay (agency_id, departure_id, tier_id, seq, city, hotel_id, check_in, check_out, meal_plan, notes)
       SELECT agency_id, $2, $3, seq, city, hotel_id, check_in + $4::int, check_out + $4::int, meal_plan, notes FROM departure_stay WHERE id = $1
       RETURNING id`,
      [stay.id, target.id, stay.new_tier_id, days],
    );
    // The rooms held are the plan for the new group; none has been handed back yet.
    await db.exec(
      `INSERT INTO departure_room_inventory (agency_id, departure_id, stay_id, room_capacity, rooms_count, rooms_released, release_date, cost_per_night_minor, cost_currency, contract_id, notes)
       SELECT agency_id, $2, $3, room_capacity, rooms_count, 0, release_date + $4::int, cost_per_night_minor, cost_currency, contract_id, notes
       FROM departure_room_inventory WHERE stay_id = $1`,
      [stay.id, target.id, copy.id, days],
    );
  }
  // The PNR is the airline's reference of one group booking: the new group will get its own.
  // Flight times move by whole 24-hour days, so the result does not depend on the time zone of the database session.
  await db.exec(
    `INSERT INTO departure_flight (agency_id, departure_id, direction, seq, airline_supplier_id, airline_name, flight_no, from_airport, to_airport, departs_at, arrives_at, seats_blocked, baggage, notes)
     SELECT agency_id, $2, direction, seq, airline_supplier_id, airline_name, flight_no, from_airport, to_airport,
            departs_at + make_interval(hours => 24 * $3::int), arrives_at + make_interval(hours => 24 * $3::int), seats_blocked, baggage, notes
     FROM departure_flight WHERE departure_id = $1`,
    [...ids, days],
  );
  await db.exec(
    `INSERT INTO departure_extra (agency_id, departure_id, service_catalog_id, name, price_minor, cost_minor, per, is_optional, sort_order)
     SELECT agency_id, $2, service_catalog_id, name, price_minor, cost_minor, per, is_optional, sort_order FROM departure_extra WHERE departure_id = $1`,
    ids,
  );
  await db.exec(
    `INSERT INTO departure_staff (agency_id, departure_id, user_id, person_id, role, full_name, phone, notes)
     SELECT agency_id, $2, user_id, person_id, role, full_name, phone, notes FROM departure_staff WHERE departure_id = $1`,
    ids,
  );
  await db.exec(
    `INSERT INTO document_requirement (agency_id, departure_id, booking_kind, code, label, label_ar, document_kind, applies_to, is_mandatory, min_validity_months, sort_order)
     SELECT agency_id, $2, booking_kind, code, label, label_ar, document_kind, applies_to, is_mandatory, min_validity_months, sort_order
     FROM document_requirement WHERE departure_id = $1`,
    ids,
  );
}

export function registerDuplicateRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/departures/:id/duplicate', permission: 'departures.write', params: zIdParams, body: duplicateBody,
    handler: async (ctx, { params, body }) => {
      // Any status can be copied: last season's completed departure is the usual source.
      const source = await loadDeparture(ctx, params.id);
      const days = dayDiff(source.departs_on, body.departs_on);
      const copy = await ctx.db.insert('departure', {
        branch_id: source.branch_id,
        kind: source.kind,
        code: body.code,
        title: body.title ?? source.title,
        title_ar: source.title_ar,
        destination_country: source.destination_country,
        destination_label: source.destination_label,
        season_label: source.season_label,
        departs_on: body.departs_on,
        returns_on: addDays(source.returns_on, days),
        status: 'draft',
        capacity: source.capacity,
        min_pax: source.min_pax,
        currency: source.currency,
        deposit_percent: source.deposit_percent,
        balance_due_days_before: source.balance_due_days_before,
        cancellation_policy: source.cancellation_policy,
        saudi_company_id: source.saudi_company_id,
        nusuk_contract_id: source.nusuk_contract_id,
        visa_deadline: shifted(source.visa_deadline, days),
        documents_deadline: shifted(source.documents_deadline, days),
        description: source.description,
        inclusions: source.inclusions,
        exclusions: source.exclusions,
        meeting_point: source.meeting_point,
        notes: source.notes,
        created_by: ctx.userId,
      });
      await copyParts(ctx.db, source, copy, days);
      await ctx.audit('departure.duplicated', 'departure', copy.id, `${copy.code} · copie de ${source.code}`, { source_id: source.id, source_code: source.code, shift_days: days });
      return departureDetail(ctx, copy);
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/reschedule', permission: 'departures.write', params: zIdParams, body: rescheduleBody,
    handler: async (ctx, { params, body }) => {
      const before = await loadDeparture(ctx, params.id, 'edit');
      if (!['draft', 'open', 'closed'].includes(before.status)) {
        throw ruleViolation('bad_status', `A departure that is ${before.status} can no longer be moved.`, { status: before.status, allowed: ['draft', 'open', 'closed'] });
      }
      const days = dayDiff(before.departs_on, body.departs_on);
      if (days === 0) return departureDetail(ctx, before);

      const row = await ctx.db.update(
        'departure',
        before.id,
        {
          departs_on: body.departs_on,
          returns_on: addDays(before.returns_on, days),
          visa_deadline: shifted(before.visa_deadline, days),
          documents_deadline: shifted(before.documents_deadline, days),
        },
        'Departure',
      );
      await ctx.db.exec('UPDATE departure_stay SET check_in = check_in + $2::int, check_out = check_out + $2::int WHERE departure_id = $1', [before.id, days]);
      await ctx.db.exec(
        'UPDATE departure_flight SET departs_at = departs_at + make_interval(hours => 24 * $2::int), arrives_at = arrives_at + make_interval(hours => 24 * $2::int) WHERE departure_id = $1',
        [before.id, days],
      );
      await ctx.db.exec('UPDATE departure_room_inventory SET release_date = release_date + $2::int WHERE departure_id = $1 AND release_date IS NOT NULL', [before.id, days]);

      // Files keep their own copy of the travel dates and their payment plan: the bookings and money modules own those.
      // What this module can do is make sure someone is told to follow up with the customers.
      const files = (await ctx.db.scalar<number>(`SELECT count(*)::int FROM booking WHERE departure_id = $1 AND status IN ('quote', 'option', 'confirmed')`, [before.id])) ?? 0;
      if (files > 0) {
        await raiseWorkItem(ctx.db, {
          kind: 'departure_rescheduled',
          title: `Départ ${row.code} déplacé au ${row.departs_on} — prévenir les clients`,
          detail: `${files} dossier(s) en cours. Ancienne date : ${before.departs_on}. Les dates de voyage et les échéances des dossiers sont à revoir.`,
          entity_type: 'departure',
          entity_id: row.id,
          branch_id: row.branch_id ?? null,
          priority: 'high',
          created_by: ctx.userId,
        });
      }
      await ctx.audit('departure.rescheduled', 'departure', row.id, `${row.code} · ${row.title} : départ le ${row.departs_on} (${days > 0 ? '+' : ''}${days} j)`, {
        from: before.departs_on,
        to: row.departs_on,
        shift_days: days,
        open_files: files,
      });
      return departureDetail(ctx, row);
    },
  });
}
