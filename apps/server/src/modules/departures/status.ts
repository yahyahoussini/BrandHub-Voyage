// The life of a departure: draft → open → closed → departed → completed, and cancelled from draft, open or closed.
// One addition to the straight line: a closed departure may be opened again (seats came back after a cancellation).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEPARTURE_STATUSES, type DepartureStatus } from '@voyage/shared';
import type { Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { route, zIdParams } from '../../core/http';
import { departureDetail, saleBlockers } from './read';
import { agencyToday, loadDeparture } from './shared';

const NEXT_STATUS: Record<DepartureStatus, DepartureStatus[]> = {
  draft: ['open', 'cancelled'],
  open: ['closed', 'cancelled'],
  closed: ['open', 'departed', 'cancelled'],
  departed: ['completed'],
  completed: [],
  cancelled: [],
};

const statusBody = z.strictObject({
  to: z.enum(DEPARTURE_STATUSES),
  reason: z.string().trim().max(1000).optional(),
});

export function registerStatusRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/departures/:id/status', permission: 'departures.write', params: zIdParams, body: statusBody,
    handler: async (ctx, { params, body }) => {
      // Cancelling must not race a file being confirmed: the exclusive lock makes the two wait for each other.
      const departure = await loadDeparture(ctx, params.id, body.to === 'cancelled' ? 'exclusive' : 'edit');
      const from = departure.status as DepartureStatus;
      const { to } = body;
      if (!NEXT_STATUS[from].includes(to)) {
        throw ruleViolation('bad_status', `A departure cannot go from ${from} to ${to}.`, { from, to, allowed: NEXT_STATUS[from] });
      }

      const patch: Row = { status: to };
      const detail: Row = { from, to };
      if (to === 'open') {
        const missing = await saleBlockers(ctx.db, departure);
        if (missing.length > 0) {
          throw ruleViolation('not_ready', 'This departure cannot be opened for sale yet.', { missing: missing.map(({ code, message }) => ({ code, message })) });
        }
      }
      if (to === 'departed' || to === 'completed') {
        // There is no way back from these two: they are refused until the day they describe.
        const earliest: string = to === 'departed' ? departure.departs_on : departure.returns_on;
        if ((await agencyToday(ctx)) < earliest) {
          throw ruleViolation('too_early', `This departure can be marked ${to} from ${earliest}.`, { earliest });
        }
      }
      if (to === 'cancelled') {
        if (!body.reason) throw ruleViolation('reason_required', 'Say why this departure is cancelled.');
        const files = await ctx.db.one<{ confirmed: number; pending: number }>(
          `SELECT count(*) FILTER (WHERE status IN ('confirmed', 'completed'))::int AS confirmed,
                  count(*) FILTER (WHERE status IN ('quote', 'option'))::int AS pending
           FROM booking WHERE departure_id = $1`,
          [departure.id],
        );
        if (files.confirmed > 0) {
          throw ruleViolation('has_confirmed_bookings', `${files.confirmed} confirmed file(s) travel on this departure. Cancel them first.`, { bookings: files.confirmed });
        }
        Object.assign(patch, { cancelled_at: ctx.now, cancelled_by: ctx.userId, cancel_reason: body.reason });
        Object.assign(detail, { reason: body.reason, quotes_and_options_left: files.pending });
      }

      const row = await ctx.db.update('departure', departure.id, patch, 'Departure');
      const verb = to === 'open' ? (from === 'closed' ? 'reopened' : 'opened') : to;
      await ctx.audit(`departure.${verb}`, 'departure', row.id, `${row.code} · ${row.title} : ${from} → ${to}`, detail);
      return departureDetail(ctx, row);
    },
  });
}
