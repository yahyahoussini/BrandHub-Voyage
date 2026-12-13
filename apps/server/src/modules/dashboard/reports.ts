// Reports (reports.read). Each one answers JSON, or the same lines as a spreadsheet file with ?format=csv, is limited
// to the caller's branches, and counts with the rules of the module that owns the data: a sale is a confirmed or
// completed file, a receipt counts when it is valid and its paper did not come back unpaid, days are the agency's.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BOOKING_KINDS } from '@voyage/shared';
import { badRequest } from '../../core/errors';
import { type Ctx, branchClause, route, zDate, zId, zQueryBool } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { type Cell, addDays, basisPoints, countsAsPaid, csvAmount, csvPercent, csvResponse, dayEnd, dayStart } from './shared';

const zFormat = z.enum(['json', 'csv']).default('json');
const zPeriodQuery = z.object({ from: zDate.optional(), to: zDate.optional(), branch_id: zId.optional(), format: zFormat });

const KIND_FR: Record<string, string> = { umrah: 'Omra', organised_tour: 'Voyage organisé', alacarte: 'À la carte', umrah_service: 'Service Omra', single_service: 'Service seul' };
const METHOD_FR: Record<string, string> = { cash: 'Espèces', cheque: 'Chèque', lcn: 'LCN', transfer: 'Virement', card: 'Carte bancaire', bank_deposit: 'Versement', online: 'En ligne' };
const STATUS_FR: Record<string, string> = { confirmed: 'Confirmé', completed: 'Terminé', cancelled: 'Annulé', draft: 'Brouillon', open: 'Ouvert', closed: 'Fermé', departed: 'Parti' };

interface Period {
  from: string;
  to: string;
}

/** The period asked for, or the default one. `from` and `to` go together; the period never ends before it starts. */
function periodOf(query: { from?: string; to?: string }, fallback: Period): Period {
  if ((query.from === undefined) !== (query.to === undefined)) {
    throw badRequest('Invalid query', { issues: [{ path: query.from === undefined ? 'from' : 'to', message: 'from and to go together' }] });
  }
  const period = query.from !== undefined && query.to !== undefined ? { from: query.from, to: query.to } : fallback;
  if (period.to < period.from) throw badRequest('Invalid query', { issues: [{ path: 'to', message: 'The period ends before it starts' }] });
  return period;
}

function monthToDate(today: string): Period {
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

/** The caller's branches, narrowed to one branch when the report is asked for it. */
function branchScope(ctx: Ctx, column: string, branchId: string | undefined, params: unknown[]): string {
  let sql = branchClause(ctx, column, params);
  if (branchId) {
    params.push(branchId);
    sql += ` AND ${column} = $${params.length}`;
  }
  return sql;
}

/** ` AND column inside the period`, counted in days of the agency's clock. */
function inPeriod(column: string, period: Period, tz: string, params: unknown[]): string {
  params.push(period.from, period.to, tz);
  const n = params.length;
  return ` AND ${column} >= ${dayStart(`$${n - 2}`, `$${n}`)} AND ${column} < ${dayEnd(`$${n - 1}`, `$${n}`)}`;
}

function sumBy<T extends { currency: string }>(rows: T[], fields: (keyof T)[]): Record<string, unknown>[] {
  const totals = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const total = totals.get(row.currency) ?? { currency: row.currency, ...Object.fromEntries(fields.map((f) => [f, 0])) };
    for (const f of fields) total[f as string] = (total[f as string] as number) + (row[f] as number);
    totals.set(row.currency, total);
  }
  return [...totals.values()].sort((x, y) => String(x.currency).localeCompare(String(y.currency)));
}

// ── Sales ──

const SALES_GROUPS = ['day', 'month', 'kind', 'sales_user', 'partner', 'branch', 'departure'] as const;
type SalesGroup = (typeof SALES_GROUPS)[number];
// The day a file became a sale. A file confirmed outside the application (imported) has only its creation date.
const SOLD_AT = 'coalesce(b.confirmed_at, b.created_at)';
const SALES_HEADING: Record<SalesGroup, string> = { day: 'Jour', month: 'Mois', kind: 'Type', sales_user: 'Vendeur', partner: 'Partenaire', branch: 'Agence', departure: 'Départ' };
const SALES_NO_KEY: Record<SalesGroup, string> = { day: '', month: '', kind: '', sales_user: '(sans vendeur)', partner: '(vente directe)', branch: '(sans agence)', departure: '(hors départ)' };

function salesGroup(group: SalesGroup, tz: string): { key: string; label: string } {
  switch (group) {
    case 'day':
      return { key: `to_char(${SOLD_AT} AT TIME ZONE ${tz}, 'YYYY-MM-DD')`, label: `to_char(${SOLD_AT} AT TIME ZONE ${tz}, 'YYYY-MM-DD')` };
    case 'month':
      return { key: `to_char(${SOLD_AT} AT TIME ZONE ${tz}, 'YYYY-MM')`, label: `to_char(${SOLD_AT} AT TIME ZONE ${tz}, 'YYYY-MM')` };
    case 'kind':
      return { key: 'b.kind', label: 'b.kind' };
    case 'sales_user':
      return { key: 'b.sales_user_id::text', label: 'u.full_name' };
    case 'partner':
      return { key: 'b.partner_id::text', label: 'pa.name' };
    case 'branch':
      return { key: 'b.branch_id::text', label: 'br.name' };
    case 'departure':
      return { key: 'b.departure_id::text', label: `d.code || ' — ' || d.title` };
  }
}

// ── Customer balances ──

interface AgedLine {
  due_on: string;
  remaining_minor: number;
}

interface BalanceRow {
  booking_id: string;
  ref: string;
  kind: string;
  status: string;
  branch_id: string | null;
  currency: string;
  travel_start: string | null;
  departure_id: string | null;
  departure_code: string | null;
  customer_person_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  sales_user_name: string | null;
  total_minor: number;
  paid_minor: number;
  refunded_minor: number;
  balance_minor: number;
  lines: AgedLine[];
}

const BUCKETS = ['not_due_minor', 'late_1_7_minor', 'late_8_30_minor', 'late_31_60_minor', 'late_over_60_minor'] as const;
type Bucket = (typeof BUCKETS)[number];

function bucketOf(daysLate: number): Bucket {
  if (daysLate <= 0) return 'not_due_minor';
  if (daysLate <= 7) return 'late_1_7_minor';
  if (daysLate <= 30) return 'late_8_30_minor';
  if (daysLate <= 60) return 'late_31_60_minor';
  return 'late_over_60_minor';
}

function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);
}

/**
 * Spreads what a file still owes over its open instalments, oldest first, so the columns always add up to the
 * balance. What is owed beyond the instalments (no payment plan, or a plan smaller than the file) is not due yet.
 */
function age(balanceMinor: number, lines: AgedLine[], today: string): Record<Bucket, number> & { oldest_due_on: string | null; days_late: number } {
  const aged: Record<Bucket, number> = { not_due_minor: 0, late_1_7_minor: 0, late_8_30_minor: 0, late_31_60_minor: 0, late_over_60_minor: 0 };
  let left = balanceMinor;
  let oldest: string | null = null;
  for (const line of lines) {
    if (left <= 0) break;
    const part = Math.min(line.remaining_minor, left);
    const daysLate = daysBetween(line.due_on, today);
    aged[bucketOf(daysLate)] += part;
    if (daysLate > 0 && oldest === null) oldest = line.due_on;
    left -= part;
  }
  aged.not_due_minor += Math.max(left, 0);
  return { ...aged, oldest_due_on: oldest, days_late: oldest === null ? 0 : daysBetween(oldest, today) };
}

export function registerReportRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/reports/sales',
    permission: 'reports.read',
    query: zPeriodQuery.extend({
      group: z.enum(SALES_GROUPS).default('day'),
      kind: z.enum(BOOKING_KINDS).optional(),
      sales_user_id: zId.optional(),
      partner_id: zId.optional(),
      departure_id: zId.optional(),
    }),
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const period = periodOf(query, monthToDate(today));
      const params: unknown[] = [];
      let where = `WHERE b.status IN ('confirmed','completed')${inPeriod(SOLD_AT, period, ctx.agency.timezone, params)}${branchScope(ctx, 'b.branch_id', query.branch_id, params)}`;
      const filter = (column: string, value: unknown) => {
        if (value === undefined) return;
        params.push(value);
        where += ` AND ${column} = $${params.length}`;
      };
      filter('b.kind', query.kind);
      filter('b.sales_user_id', query.sales_user_id);
      filter('b.partner_id', query.partner_id);
      filter('b.departure_id', query.departure_id);
      const chronological = query.group === 'day' || query.group === 'month';
      // Only the groups by date read the time zone: a parameter the statement never uses is refused by the database.
      if (chronological) params.push(ctx.agency.timezone);
      const by = salesGroup(query.group, `$${params.length}`);
      const items = await ctx.db.query<{ key: string | null; label: string | null; currency: string; files: number; travellers: number; amount_minor: number; discount_minor: number }>(
        `WITH sold AS (
           SELECT ${by.key} AS key, ${by.label} AS label, b.currency, b.total_minor, b.discount_minor,
                  (SELECT count(*) FROM booking_traveller bt WHERE bt.booking_id = b.id AND bt.status = 'active') AS travellers
           FROM booking b
           LEFT JOIN app_user u ON u.id = b.sales_user_id
           LEFT JOIN partner pa ON pa.id = b.partner_id
           LEFT JOIN branch br ON br.id = b.branch_id
           LEFT JOIN departure d ON d.id = b.departure_id
           ${where}
         )
         SELECT key, max(label) AS label, currency, count(*)::int AS files, sum(travellers)::int AS travellers,
                sum(total_minor)::bigint AS amount_minor, sum(discount_minor)::bigint AS discount_minor
         FROM sold
         GROUP BY key, currency
         ORDER BY ${chronological ? 'key, currency' : 'currency, sum(total_minor) DESC, max(label) NULLS LAST, key'}`,
        params,
      );
      const totals = sumBy(items, ['files', 'travellers', 'amount_minor', 'discount_minor']);
      if (query.format === 'csv') {
        const label = (r: (typeof items)[number]): string => {
          if (r.key === null) return SALES_NO_KEY[query.group];
          return query.group === 'kind' ? (KIND_FR[r.key] ?? r.key) : (r.label ?? r.key);
        };
        return csvResponse(
          `ventes_${period.from}_${period.to}.csv`,
          [SALES_HEADING[query.group], 'Devise', 'Dossiers', 'Voyageurs', 'Montant', 'Remises'],
          [
            ...items.map((r): Cell[] => [label(r), r.currency, r.files, r.travellers, csvAmount(r.amount_minor), csvAmount(r.discount_minor)]),
            ...totals.map((t): Cell[] => ['Total', t.currency as string, t.files as number, t.travellers as number, csvAmount(t.amount_minor as number), csvAmount(t.discount_minor as number)]),
          ],
        );
      }
      return { ...period, group: query.group, items, totals };
    },
  });

  route(app, {
    method: 'GET',
    url: '/reports/receipts',
    permission: 'reports.read',
    query: zPeriodQuery,
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const period = periodOf(query, monthToDate(today));
      const params: unknown[] = [ctx.agency.timezone];
      const where = `WHERE ${countsAsPaid('p')}${inPeriod('p.received_at', period, ctx.agency.timezone, params)}${branchScope(ctx, 'p.branch_id', query.branch_id, params)}`;
      const items = await ctx.db.query<{ day: string; method: string; currency: string; count: number; amount_minor: number; stamp_duty_minor: number; collected_minor: number }>(
        `SELECT to_char(p.received_at AT TIME ZONE $1, 'YYYY-MM-DD') AS day, p.method, p.currency, count(*)::int AS count,
                sum(p.amount_minor)::bigint AS amount_minor, sum(p.stamp_duty_minor)::bigint AS stamp_duty_minor,
                sum(p.amount_minor + p.stamp_duty_minor)::bigint AS collected_minor
         FROM payment p
         ${where}
         GROUP BY 1, p.method, p.currency
         ORDER BY 1, p.method, p.currency`,
        params,
      );
      const totals = sumBy(items, ['count', 'amount_minor', 'stamp_duty_minor', 'collected_minor']);
      if (query.format === 'csv') {
        return csvResponse(
          `encaissements_${period.from}_${period.to}.csv`,
          ['Jour', 'Mode', 'Devise', 'Reçus', 'Montant', 'Droit de timbre', 'Total encaissé'],
          [
            ...items.map((r): Cell[] => [r.day, METHOD_FR[r.method] ?? r.method, r.currency, r.count, csvAmount(r.amount_minor), csvAmount(r.stamp_duty_minor), csvAmount(r.collected_minor)]),
            ...totals.map((t): Cell[] => ['Total', '', t.currency as string, t.count as number, csvAmount(t.amount_minor as number), csvAmount(t.stamp_duty_minor as number), csvAmount(t.collected_minor as number)]),
          ],
        );
      }
      return { ...period, items, totals };
    },
  });

  route(app, {
    method: 'GET',
    url: '/reports/customer-balances',
    permission: 'reports.read',
    query: z.object({ branch_id: zId.optional(), departure_id: zId.optional(), late_only: zQueryBool.optional(), format: zFormat }),
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const params: unknown[] = [];
      let where = `WHERE b.status IN ('confirmed','completed','cancelled')${branchScope(ctx, 'b.branch_id', query.branch_id, params)}`;
      if (query.departure_id) {
        params.push(query.departure_id);
        where += ` AND b.departure_id = $${params.length}`;
      }
      const rows = await ctx.db.query<BalanceRow>(
        `SELECT b.id AS booking_id, b.ref, b.kind, b.status, b.branch_id, b.currency, b.travel_start, b.departure_id, d.code AS departure_code,
                b.customer_person_id, coalesce(nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), o.name) AS customer_name,
                coalesce(c.phone, o.phone) AS customer_phone, u.full_name AS sales_user_name,
                v.total_minor, v.paid_minor, v.refunded_minor, v.balance_minor,
                coalesce((
                  SELECT json_agg(json_build_object('due_on', s.due_on, 'remaining_minor', s.remaining_minor) ORDER BY s.due_on, s.seq)
                  FROM v_schedule_status s
                  WHERE s.booking_id = b.id AND NOT s.is_cancelled AND s.remaining_minor > 0
                ), '[]'::json) AS lines
         FROM booking b
         JOIN v_booking_balance v ON v.booking_id = b.id AND v.balance_minor > 0
         LEFT JOIN person c ON c.id = b.customer_person_id
         LEFT JOIN organisation o ON o.id = b.organisation_id
         LEFT JOIN departure d ON d.id = b.departure_id
         LEFT JOIN app_user u ON u.id = b.sales_user_id
         ${where}
         ORDER BY b.ref`,
        params,
      );
      const items = rows
        .map(({ lines, ...file }) => {
          const aged = age(file.balance_minor, lines, today);
          return { ...file, ...aged, late_minor: file.balance_minor - aged.not_due_minor };
        })
        .filter((r) => !query.late_only || r.late_minor > 0)
        // Whoever is latest comes first; among files that are not late, the largest balance.
        .sort((x, y) => y.days_late - x.days_late || y.balance_minor - x.balance_minor || x.ref.localeCompare(y.ref));
      const totals = sumBy(items, ['balance_minor', ...BUCKETS, 'late_minor']).map((t) => ({ ...t, files: items.filter((r) => r.currency === t.currency).length }));
      if (query.format === 'csv') {
        const amounts = (r: object): Cell[] => ['balance_minor', ...BUCKETS].map((field) => csvAmount((r as Record<string, number>)[field]));
        return csvResponse(
          `soldes-clients_${today}.csv`,
          ['Dossier', 'Client', 'Téléphone', 'Départ', 'Date de voyage', 'Statut', 'Vendeur', 'Devise', 'Total', 'Payé', 'Reste dû', 'Non échu', '1 à 7 j', '8 à 30 j', '31 à 60 j', 'Plus de 60 j', 'Plus ancienne échéance', 'Jours de retard'],
          [
            ...items.map((r): Cell[] => [
              r.ref, r.customer_name, r.customer_phone, r.departure_code, r.travel_start, STATUS_FR[r.status] ?? r.status, r.sales_user_name, r.currency,
              csvAmount(r.total_minor), csvAmount(r.paid_minor - r.refunded_minor), ...amounts(r), r.oldest_due_on, r.days_late,
            ]),
            ...totals.map((t): Cell[] => ['Total', '', '', '', '', '', '', (t as { currency?: string }).currency, '', '', ...amounts(t), '', '']),
          ],
        );
      }
      return { as_of: today, items, totals };
    },
  });

  route(app, {
    method: 'GET',
    url: '/reports/departures-fill',
    permission: 'reports.read',
    query: zPeriodQuery.extend({ kind: z.enum(['umrah', 'organised_tour']).optional() }),
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const period = periodOf(query, { from: today, to: addDays(today, 90) });
      const params: unknown[] = [period.from, period.to];
      let where = `WHERE d.status <> 'cancelled' AND d.departs_on >= $1::date AND d.departs_on <= $2::date${branchScope(ctx, 'd.branch_id', query.branch_id, params)}`;
      if (query.kind) {
        params.push(query.kind);
        where += ` AND d.kind = $${params.length}`;
      }
      const rows = await ctx.db.query(
        `SELECT d.id AS departure_id, d.code, d.title, d.kind, d.status, d.branch_id, br.name AS branch_name, d.departs_on, d.returns_on, d.capacity,
                v.pax_confirmed, v.pax_option, v.pax_quote, v.beds_confirmed, coalesce(h.beds, 0)::int AS beds_option_held
         FROM departure d
         JOIN v_departure_summary v ON v.departure_id = d.id
         LEFT JOIN branch br ON br.id = d.branch_id
         LEFT JOIN LATERAL (
           SELECT count(*) AS beds
           FROM booking b
           JOIN booking_traveller bt ON bt.booking_id = b.id AND bt.status = 'active' AND bt.occupancy > 0
           WHERE b.departure_id = d.id AND b.status = 'option' AND b.option_expires_at > now()
         ) h ON true
         ${where}
         ORDER BY d.departs_on, d.code`,
        params,
      );
      const items = rows.map((d) => {
        const taken = (d.beds_confirmed as number) + (d.beds_option_held as number);
        const capacity = d.capacity as number | null;
        return { ...d, seats_taken: taken, seats_left: capacity === null ? null : Math.max(capacity - taken, 0), fill_rate_bp: basisPoints(taken, capacity) } as Record<string, any>;
      });
      // Capacity, seats and the fill rate add up the departures that have a capacity; head-counts add up all of them.
      const withCapacity = items.filter((d) => d.capacity !== null);
      const capacity = withCapacity.reduce((n, d) => n + d.capacity, 0);
      const taken = withCapacity.reduce((n, d) => n + d.seats_taken, 0);
      const totals = {
        departures: items.length,
        capacity,
        seats_taken: taken,
        seats_left: withCapacity.reduce((n, d) => n + d.seats_left, 0),
        fill_rate_bp: basisPoints(taken, capacity),
        pax_confirmed: items.reduce((n, d) => n + d.pax_confirmed, 0),
        beds_confirmed: items.reduce((n, d) => n + d.beds_confirmed, 0),
        beds_option_held: items.reduce((n, d) => n + d.beds_option_held, 0),
      };
      if (query.format === 'csv') {
        return csvResponse(
          `remplissage-departs_${period.from}_${period.to}.csv`,
          ['Code', 'Départ', 'Type', 'Statut', 'Agence', 'Date de départ', 'Date de retour', 'Capacité', 'Voyageurs confirmés', 'Places vendues', 'Places en option', 'Places restantes', 'Remplissage (%)'],
          [
            ...items.map((d): Cell[] => [
              d.code, d.title, KIND_FR[d.kind] ?? d.kind, STATUS_FR[d.status] ?? d.status, d.branch_name, d.departs_on, d.returns_on, d.capacity,
              d.pax_confirmed, d.beds_confirmed, d.beds_option_held, d.seats_left, csvPercent(d.fill_rate_bp),
            ]),
            ['Total', '', '', '', '', '', '', totals.capacity, totals.pax_confirmed, totals.beds_confirmed, totals.beds_option_held, totals.seats_left, csvPercent(totals.fill_rate_bp)],
          ],
        );
      }
      return { ...period, items, totals };
    },
  });

  route(app, {
    method: 'GET',
    url: '/reports/cash-over-threshold',
    permission: 'reports.read',
    query: zPeriodQuery,
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const period = periodOf(query, monthToDate(today));
      const threshold = ctx.settings.cash_alert_minor;
      // One payer = the person named on the receipts or, when none is named, the same name typed on them (as the money module counts).
      const payerKey = `coalesce(p.payer_person_id::text, 'name:' || lower(btrim(p.payer_name)))`;
      const params: unknown[] = [threshold];
      const scope = `${inPeriod('agg.reached_at', period, ctx.agency.timezone, params)}${branchScope(ctx, 'b.branch_id', query.branch_id, params)}`;
      // A threshold of 0 means the agency switched the alert off: nobody reaches it.
      const items = threshold <= 0 ? [] : await ctx.db.query(
        `WITH cash AS (
           SELECT pa.booking_id, ${payerKey} AS payer_key, p.payer_person_id, p.payer_name, p.id AS payment_id, p.received_at, pa.amount_minor,
                  sum(pa.amount_minor) OVER (PARTITION BY pa.booking_id, ${payerKey} ORDER BY p.received_at, p.id, pa.id) AS running_minor
           FROM payment_allocation pa
           JOIN payment p ON p.id = pa.payment_id
           WHERE p.status = 'valid' AND p.method = 'cash'
         ), agg AS (
           SELECT booking_id, payer_key, (array_agg(payer_person_id))[1] AS payer_person_id, (array_agg(btrim(payer_name) ORDER BY received_at DESC))[1] AS payer_name,
                  sum(amount_minor)::bigint AS cash_minor, count(DISTINCT payment_id)::int AS receipts,
                  min(received_at) FILTER (WHERE running_minor >= $1) AS reached_at, max(received_at) AS last_received_at
           FROM cash
           GROUP BY booking_id, payer_key
           HAVING sum(amount_minor) >= $1
         )
         SELECT agg.booking_id, b.ref AS booking_ref, b.kind AS booking_kind, b.status AS booking_status, b.branch_id, b.currency,
                agg.payer_person_id, coalesce(nullif(btrim(concat_ws(' ', pe.first_name, pe.last_name)), ''), agg.payer_name) AS payer_name, pe.cin AS payer_cin,
                agg.cash_minor, agg.receipts, agg.reached_at, agg.last_received_at
         FROM agg
         JOIN booking b ON b.id = agg.booking_id
         LEFT JOIN person pe ON pe.id = agg.payer_person_id
         WHERE true${scope}
         ORDER BY agg.reached_at DESC, b.ref`,
        params,
      );
      if (query.format === 'csv') {
        const local = new Intl.DateTimeFormat('fr-FR', { timeZone: ctx.agency.timezone, dateStyle: 'short', timeStyle: 'short' });
        return csvResponse(
          `especes-seuil_${period.from}_${period.to}.csv`,
          ['Payeur', 'CIN', 'Dossier', 'Devise', 'Espèces reçues', 'Seuil', 'Reçus', 'Seuil atteint le', 'Dernier reçu le'],
          items.map((r): Cell[] => [
            r.payer_name, r.payer_cin, r.booking_ref, r.currency, csvAmount(r.cash_minor), csvAmount(threshold), r.receipts,
            local.format(r.reached_at as Date), local.format(r.last_received_at as Date),
          ]),
        );
      }
      return { ...period, threshold_minor: threshold, items };
    },
  });

  route(app, {
    method: 'GET',
    url: '/reports/stamp-duty',
    permission: 'reports.read',
    query: zPeriodQuery,
    handler: async (ctx, { query }) => {
      const today = await agencyToday(ctx.db, ctx.agencyId);
      const period = periodOf(query, { from: `${today.slice(0, 4)}-01-01`, to: today });
      const params: unknown[] = [ctx.agency.timezone];
      const where = `WHERE ${countsAsPaid('p')} AND (p.method = 'cash' OR p.stamp_duty_minor > 0)${inPeriod('p.received_at', period, ctx.agency.timezone, params)}${branchScope(ctx, 'p.branch_id', query.branch_id, params)}`;
      const items = await ctx.db.query<{ month: string; currency: string; receipts: number; cash_minor: number; stamp_duty_minor: number }>(
        `SELECT to_char(p.received_at AT TIME ZONE $1, 'YYYY-MM') AS month, p.currency, count(*)::int AS receipts,
                sum(p.amount_minor)::bigint AS cash_minor, sum(p.stamp_duty_minor)::bigint AS stamp_duty_minor
         FROM payment p
         ${where}
         GROUP BY 1, p.currency
         ORDER BY 1, p.currency`,
        params,
      );
      const totals = sumBy(items, ['receipts', 'cash_minor', 'stamp_duty_minor']);
      if (query.format === 'csv') {
        return csvResponse(
          `droit-de-timbre_${period.from}_${period.to}.csv`,
          ['Mois', 'Devise', 'Reçus en espèces', 'Espèces encaissées', 'Droit de timbre'],
          [
            ...items.map((r): Cell[] => [r.month, r.currency, r.receipts, csvAmount(r.cash_minor), csvAmount(r.stamp_duty_minor)]),
            ...totals.map((t): Cell[] => ['Total', t.currency as string, t.receipts as number, csvAmount(t.cash_minor as number), csvAmount(t.stamp_duty_minor as number)]),
          ],
        );
      }
      return { ...period, items, totals };
    },
  });
}
