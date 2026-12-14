// The visa follow-up across departures in one answer: for each departure being prepared or on the way, where its
// requests stand against its deadline. The page that lists departures no longer asks the board of each one in turn.
import { DEPARTURE_KINDS, DEPARTURE_STATUSES, VISA_STATUSES, type VisaStatus } from '@voyage/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { badRequest } from '../../core/errors';
import { branchClause, route, zDate, zListQuery } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { NOT_SUBMITTED_STATUSES } from './alerts';
import { type ChainGap, evaluateChain } from './chain';
import { daysBetween, LIVE_TRAVELLER_SQL, parseEnumList } from './shared';

/** The departures whose papers still matter: on sale, closed to sales, or on the way. */
const FOLLOWED_STATUSES = ['open', 'closed', 'departed'] as const;

const progressQuery = zListQuery.extend({
  kind: z.enum(DEPARTURE_KINDS).optional(),
  /** One status or several, separated by commas. Absent = open, closed and departed. */
  status: z.string().max(100).optional(),
  /** Departures leaving on or after this day, on or before that day. */
  from: zDate.optional(),
  to: zDate.optional(),
});

function emptyCounts(): Record<VisaStatus, number> {
  return Object.fromEntries(VISA_STATUSES.map((s) => [s, 0])) as Record<VisaStatus, number>;
}

export function registerProgressRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/visa-progress', permission: 'visa.read', query: progressQuery,
    handler: async (ctx, { query }) => {
      if (query.from && query.to && query.from > query.to) throw badRequest('Invalid query', { issues: [{ path: 'from', message: 'The period ends before it starts' }] });
      const statuses = parseEnumList(query.status, DEPARTURE_STATUSES, 'status') ?? [...FOLLOWED_STATUSES];
      const params: unknown[] = [statuses];
      let where = `WHERE d.status = ANY($1::text[])${branchClause(ctx, 'd.branch_id', params)}`;
      const add = (value: unknown, sql: (p: string) => string): void => {
        params.push(value);
        where += ` AND ${sql(`$${params.length}`)}`;
      };
      if (query.q) add(`%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, (p) => `(d.code ILIKE ${p} OR d.title ILIKE ${p} OR d.title_ar ILIKE ${p})`);
      if (query.kind) add(query.kind, (p) => `d.kind = ${p}`);
      if (query.from) add(query.from, (p) => `d.departs_on >= ${p}::date`);
      if (query.to) add(query.to, (p) => `d.departs_on <= ${p}::date`);

      const total = (await ctx.db.scalar<number>(`SELECT count(*)::int FROM departure d ${where}`, params)) ?? 0;
      // Nearest first: the departure whose deadline presses most is at the top.
      const departures = await ctx.db.query(
        `SELECT d.id, d.code, d.title, d.title_ar, d.kind, d.status, d.departs_on, d.returns_on, d.visa_deadline, d.saudi_company_id, d.nusuk_contract_id
         FROM departure d ${where}
         ORDER BY d.departs_on, d.code, d.id
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      );
      const today = await agencyToday(ctx.db, ctx.agencyId);
      if (departures.length === 0) return { items: [], total, today };

      const ids = departures.map((d) => d.id as string);
      const umrahIds = departures.filter((d) => d.kind === 'umrah').map((d) => d.id as string);

      const counted = await ctx.db.query<{ departure_id: string; status: VisaStatus; count: number }>(
        `SELECT vc.departure_id, vc.status, count(*)::int AS count FROM visa_case vc WHERE vc.departure_id = ANY($1::uuid[]) GROUP BY vc.departure_id, vc.status`,
        [ids],
      );
      const counts = new Map<string, Record<VisaStatus, number>>();
      for (const row of counted) {
        const line = counts.get(row.departure_id) ?? emptyCounts();
        line[row.status] = row.count;
        counts.set(row.departure_id, line);
      }

      // Travellers of an Umrah group the sync has not given a case yet (it runs when a file is confirmed, and on demand).
      const uncovered = new Map<string, number>();
      // The chain each Umrah group depends on: the company and the contract named on the departure.
      const companies = new Map<string, Row>();
      const contracts = new Map<string, Row>();
      if (umrahIds.length > 0) {
        const rows = await ctx.db.query<{ departure_id: string; count: number }>(
          `SELECT b.departure_id, count(*)::int AS count FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
           WHERE b.departure_id = ANY($1::uuid[]) AND ${LIVE_TRAVELLER_SQL}
             AND NOT EXISTS (SELECT 1 FROM visa_case vc WHERE vc.booking_traveller_id = bt.id AND vc.kind = 'umrah')
           GROUP BY b.departure_id`,
          [umrahIds],
        );
        for (const row of rows) uncovered.set(row.departure_id, row.count);
        const companyIds = [...new Set(departures.map((d) => d.saudi_company_id as string | null).filter((id): id is string => id !== null))];
        const contractIds = [...new Set(departures.map((d) => d.nusuk_contract_id as string | null).filter((id): id is string => id !== null))];
        if (companyIds.length > 0) for (const row of await ctx.db.query('SELECT * FROM supplier WHERE id = ANY($1::uuid[])', [companyIds])) companies.set(row.id, row);
        if (contractIds.length > 0) for (const row of await ctx.db.query('SELECT * FROM supplier_contract WHERE id = ANY($1::uuid[])', [contractIds])) contracts.set(row.id, row);
      }

      const items = departures.map((d) => {
        const line = counts.get(d.id) ?? emptyCounts();
        const cases = VISA_STATUSES.reduce((sum, status) => sum + line[status], 0);
        const notSubmitted = NOT_SUBMITTED_STATUSES.reduce((sum, status) => sum + line[status], 0);
        let chain: { ok: boolean; missing: ChainGap[] } | null = null;
        if (d.kind === 'umrah') {
          const evaluated = evaluateChain(companies.get(d.saudi_company_id) ?? null, contracts.get(d.nusuk_contract_id) ?? null, d.departs_on, d.returns_on);
          chain = { ok: evaluated.ok, missing: evaluated.missing };
        }
        return {
          departure: {
            id: d.id as string,
            code: d.code as string,
            title: d.title as string,
            title_ar: d.title_ar as string | null,
            kind: d.kind as string,
            status: d.status as string,
            departs_on: d.departs_on as string,
            returns_on: d.returns_on as string,
            visa_deadline: d.visa_deadline as string | null,
            days_to_visa_deadline: d.visa_deadline ? daysBetween(today, d.visa_deadline) : null,
          },
          counts: line,
          total: cases,
          not_submitted: notSubmitted,
          travellers_without_case: uncovered.get(d.id) ?? 0,
          chain,
        };
      });
      return { items, total, today };
    },
  });
}
