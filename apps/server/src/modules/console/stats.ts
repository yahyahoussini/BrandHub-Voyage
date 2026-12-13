// The numbers on the console's first screen. Counts and dates only.
import type { FastifyInstance } from 'fastify';
import { AGENCY_STATUSES, type AgencyStatus } from '@voyage/shared';
import { MONTH_START, PLATFORM_TZ, TODAY, adminRoute, coversToday, isOpen, monthlyPrice } from './shared';

const ENDING_SOON_DAYS = 30;
const MOST_ACTIVE_DAYS = 30;

export function registerStatsRoutes(app: FastifyInstance): void {
  adminRoute(app, {
    method: 'GET',
    url: '/stats',
    handler: async (ctx) => {
      const byStatusRows = await ctx.db.query<{ status: AgencyStatus; n: number }>('SELECT status, count(*)::int AS n FROM agency GROUP BY status');
      const byStatus = Object.fromEntries(AGENCY_STATUSES.map((s) => [s, 0])) as Record<AgencyStatus, number>;
      for (const row of byStatusRows) byStatus[row.status] = row.n;
      const createdThisMonth = await ctx.db.scalar<number>(`SELECT count(*)::int FROM agency WHERE created_at >= ${MONTH_START} AT TIME ZONE '${PLATFORM_TZ}'`);

      // Paid periods running today, for accounts that are not closed. One line per currency: only dirhams add up to the MAD total.
      const running = await ctx.db.query<{ currency: string; n: number; monthly_minor: number }>(
        `SELECT s.currency, count(*)::int AS n, coalesce(sum(${monthlyPrice('s', 'p')}), 0)::bigint AS monthly_minor
         FROM agency_subscription s
         JOIN plan p ON p.id = s.plan_id
         JOIN agency a ON a.id = s.agency_id
         WHERE s.status = 'active' AND ${coversToday('s')} AND a.status <> 'closed'
         GROUP BY s.currency
         ORDER BY s.currency`,
      );
      const mad = running.find((r) => r.currency === 'MAD');

      const endingSoon = await ctx.db.query(
        `SELECT s.id, s.agency_id, a.slug AS agency_slug, a.trade_name AS agency_trade_name, a.status AS agency_status,
                s.plan_id, p.code AS plan_code, p.name AS plan_name, s.status, s.starts_on, s.ends_on, s.price_minor, s.currency,
                (s.ends_on - ${TODAY}) AS days_left
         FROM agency_subscription s
         JOIN plan p ON p.id = s.plan_id
         JOIN agency a ON a.id = s.agency_id
         WHERE ${isOpen('s')} AND s.ends_on >= ${TODAY} AND s.ends_on <= ${TODAY} + ${ENDING_SOON_DAYS} AND a.status <> 'closed'
         ORDER BY s.ends_on, a.trade_name, s.id`,
      );

      const mostActive = await ctx.db.query(
        `SELECT a.id AS agency_id, a.slug, a.trade_name, a.status, count(*)::int AS bookings_created
         FROM booking b
         JOIN agency a ON a.id = b.agency_id
         WHERE b.created_at >= now() - interval '${MOST_ACTIVE_DAYS} days'
         GROUP BY a.id
         ORDER BY bookings_created DESC, a.trade_name, a.id
         LIMIT 10`,
      );

      return {
        generated_at: new Date().toISOString(),
        agencies: {
          total: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
          by_status: byStatus,
          created_this_month: createdThisMonth ?? 0,
        },
        subscriptions: {
          active_count: running.reduce((sum, r) => sum + r.n, 0),
          monthly_total_mad_minor: mad?.monthly_minor ?? 0,
          monthly_other_currencies: running.filter((r) => r.currency !== 'MAD').map((r) => ({ currency: r.currency, count: r.n, monthly_minor: r.monthly_minor })),
          ending_within_30_days_count: endingSoon.length,
          ending_within_30_days: endingSoon.slice(0, 50),
        },
        most_active_agencies: mostActive,
      };
    },
  });
}
