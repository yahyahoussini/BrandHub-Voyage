// /persons/:id/history: everything the agency has done with a person — bookings as customer or traveller, payments made, leads.
// Read straight from the other modules' tables; nothing is stored here.
import type { FastifyInstance } from 'fastify';
import { branchClause, route, zIdParams } from '../../core/http';
import { mustPerson } from './common';

export function registerHistoryRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/persons/:id/history',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      await mustPerson(ctx.db, params.id);

      // Bookings and payments keep their own rights and branch limits: the customer file is not a side door to them.
      let bookings = null;
      if (ctx.can('bookings.read')) {
        const p: unknown[] = [params.id];
        bookings = await ctx.db.query(
          `SELECT b.id, b.ref, b.kind, b.status, b.branch_id, b.total_minor, b.currency, b.travel_start, b.travel_end, b.created_at,
                  (b.customer_person_id = $1) AS is_customer,
                  (t.id IS NOT NULL) AS is_traveller, t.status AS traveller_status, t.pax_type,
                  b.departure_id, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, d.departs_on, d.returns_on
           FROM booking b
           LEFT JOIN booking_traveller t ON t.booking_id = b.id AND t.person_id = $1
           LEFT JOIN departure d ON d.id = b.departure_id
           WHERE (b.customer_person_id = $1 OR t.id IS NOT NULL)${branchClause(ctx, 'b.branch_id', p)}
           ORDER BY coalesce(b.travel_start, b.created_at::date) DESC, b.created_at DESC, b.id`,
          p,
        );
      }

      let payments = null;
      if (ctx.can('payments.read')) {
        const p: unknown[] = [params.id];
        payments = await ctx.db.query(
          `SELECT pay.id, pay.receipt_no, pay.method, pay.amount_minor, pay.currency, pay.stamp_duty_minor, pay.received_at, pay.status,
                  pay.instrument_status, pay.payer_name, pay.branch_id
           FROM payment pay
           WHERE pay.payer_person_id = $1${branchClause(ctx, 'pay.branch_id', p)}
           ORDER BY pay.received_at DESC, pay.id`,
          p,
        );
      }

      const p: unknown[] = [params.id];
      const leads = await ctx.db.query(
        `SELECT l.id, l.full_name, l.status, l.source, l.interest_kind, l.interest_detail, l.departure_id, l.pax_count, l.next_action_at, l.booking_id,
                l.assigned_to, l.branch_id, l.created_at
         FROM lead l
         WHERE l.person_id = $1${branchClause(ctx, 'l.branch_id', p)}
         ORDER BY l.created_at DESC, l.id`,
        p,
      );

      return { bookings, payments, leads };
    },
  });
}
