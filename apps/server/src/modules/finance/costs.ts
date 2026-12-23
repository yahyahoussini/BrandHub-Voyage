// What a departure costs the agency. Budget lines (is_actual = false) and actual lines (is_actual = true) live side
// by side; per kind of cost, the actual lines replace the budget as soon as there is one. total_mad_minor is always
// recomputed here from unit cost × quantity × rate, never taken from the client.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { route, zCurrency, zId, zIdParams, zMoney, zOptText, zText } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { lineAmountMinor, loadDeparture, madMinor, mustExist, resolveRate, zQuantity, zRate } from './shared';

// Identical to the CHECK constraints of departure_cost.
export const COST_KINDS = ['flight', 'hotel', 'visa', 'transfer', 'guide', 'ziyara', 'insurance', 'meal', 'marketing', 'other'] as const;
export const COST_BASES = ['per_pax', 'per_room_night', 'fixed'] as const;

const costCreate = z.strictObject({
  kind: z.enum(COST_KINDS),
  label: zText,
  supplier_id: zId.nullish(),
  basis: z.enum(COST_BASES).default('fixed'),
  unit_cost_minor: zMoney,
  currency: zCurrency.default('MAD'),
  fx_rate: zRate.optional(),
  quantity: zQuantity.optional(),
  is_actual: z.boolean().default(false),
  notes: zOptText,
});

// Written out rather than derived with .partial(): a default must not come back on every correction.
const costPatch = z.strictObject({
  kind: z.enum(COST_KINDS).optional(),
  label: zText.optional(),
  supplier_id: zId.nullish(),
  basis: z.enum(COST_BASES).optional(),
  unit_cost_minor: zMoney.optional(),
  currency: zCurrency.optional(),
  fx_rate: zRate.optional(),
  quantity: zQuantity.optional(),
  is_actual: z.boolean().optional(),
  notes: zOptText,
});

const costParams = z.object({ id: zId, costId: zId });

/** Travellers the per-traveller lines are multiplied by: active travellers of confirmed and completed bookings. */
export async function paxConfirmed(db: Db, departureId: string): Promise<number> {
  return (await db.scalar<number>('SELECT pax_confirmed FROM v_departure_summary WHERE departure_id = $1', [departureId])) ?? 0;
}

export interface CostKindSummary {
  kind: string;
  estimated_mad_minor: number;
  actual_mad_minor: number;
  /** What the P&L counts for this kind. */
  effective_mad_minor: number;
  source: 'actual' | 'estimated';
}

export interface CostSummary {
  estimated_mad_minor: number;
  actual_mad_minor: number;
  effective_mad_minor: number;
  by_kind: CostKindSummary[];
}

/** Budget, actual and what counts, per kind of cost: actual lines where a kind has any, else its budget. */
export async function costSummary(db: Db, departureId: string): Promise<CostSummary> {
  const rows = await db.query<{ kind: string; estimated_mad_minor: number; actual_mad_minor: number; has_actual: boolean }>(
    `SELECT c.kind,
            coalesce(sum(c.total_mad_minor) FILTER (WHERE NOT c.is_actual), 0)::bigint AS estimated_mad_minor,
            coalesce(sum(c.total_mad_minor) FILTER (WHERE c.is_actual), 0)::bigint AS actual_mad_minor,
            bool_or(c.is_actual) AS has_actual
     FROM departure_cost c WHERE c.departure_id = $1 GROUP BY c.kind ORDER BY c.kind`,
    [departureId],
  );
  const byKind: CostKindSummary[] = rows.map((r) => ({
    kind: r.kind,
    estimated_mad_minor: r.estimated_mad_minor,
    actual_mad_minor: r.actual_mad_minor,
    effective_mad_minor: r.has_actual ? r.actual_mad_minor : r.estimated_mad_minor,
    source: r.has_actual ? 'actual' : 'estimated',
  }));
  return {
    estimated_mad_minor: byKind.reduce((sum, k) => sum + k.estimated_mad_minor, 0),
    actual_mad_minor: byKind.reduce((sum, k) => sum + k.actual_mad_minor, 0),
    effective_mad_minor: byKind.reduce((sum, k) => sum + k.effective_mad_minor, 0),
    by_kind: byKind,
  };
}

/** The lines the P&L counts (same rule as costSummary), for the split between fixed and per-traveller costs. */
export async function effectiveCostLines(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT c.* FROM departure_cost c
     WHERE c.departure_id = $1
       AND c.is_actual = EXISTS (SELECT 1 FROM departure_cost a WHERE a.departure_id = c.departure_id AND a.kind = c.kind AND a.is_actual)`,
    [departureId],
  );
}

async function listCosts(db: Db, departureId: string): Promise<Row[]> {
  return db.query(
    `SELECT c.*, s.name AS supplier_name FROM departure_cost c LEFT JOIN supplier s ON s.id = c.supplier_id
     WHERE c.departure_id = $1 ORDER BY c.is_actual, c.kind, c.created_at, c.id`,
    [departureId],
  );
}

function totalMadMinor(unitCostMinor: number, quantity: number, rate: number): number {
  return madMinor(lineAmountMinor(unitCostMinor, quantity), rate);
}

export function registerCostRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/costs', permission: 'departures.costs', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return {
        departure: { id: departure.id, code: departure.code, title: departure.title, title_ar: departure.title_ar, status: departure.status },
        pax_confirmed: await paxConfirmed(ctx.db, departure.id),
        items: await listCosts(ctx.db, departure.id),
        totals: await costSummary(ctx.db, departure.id),
      };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/costs', permission: 'departures.costs', params: zIdParams, body: costCreate,
    handler: async (ctx, { params, body }) => {
      const departure = await loadDeparture(ctx, params.id);
      await mustExist(ctx.db, 'supplier', body.supplier_id, 'Supplier');
      const rate = await resolveRate(ctx.db, body.currency, body.fx_rate, await agencyToday(ctx.db, ctx.agencyId));
      // A per-traveller line without a quantity starts at the number of confirmed travellers.
      const quantity = body.quantity ?? (body.basis === 'per_pax' ? await paxConfirmed(ctx.db, departure.id) : 1);
      const row = await ctx.db.insert('departure_cost', {
        departure_id: departure.id,
        supplier_id: body.supplier_id ?? null,
        kind: body.kind,
        label: body.label,
        basis: body.basis,
        unit_cost_minor: body.unit_cost_minor,
        currency: body.currency,
        fx_rate: rate,
        quantity,
        total_mad_minor: totalMadMinor(body.unit_cost_minor, quantity, rate),
        is_actual: body.is_actual,
        notes: body.notes,
      });
      await ctx.audit('departure_cost.created', 'departure_cost', row.id, `${departure.code}: ${row.label}`, {
        departure_id: departure.id, kind: row.kind, is_actual: row.is_actual, total_mad_minor: row.total_mad_minor,
      });
      return row;
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/costs/:costId', permission: 'departures.costs', params: costParams, body: costPatch,
    handler: async (ctx, { params, body }) => {
      const departure = await loadDeparture(ctx, params.id);
      const before = await ctx.db.one('SELECT * FROM departure_cost WHERE id = $1 AND departure_id = $2 FOR UPDATE', [params.costId, departure.id], 'Cost line');
      await mustExist(ctx.db, 'supplier', body.supplier_id, 'Supplier');
      const currency = body.currency ?? (before.currency as string);
      // Changing the currency without giving a rate takes the newest recorded one; otherwise the line keeps its rate.
      const rate =
        body.fx_rate !== undefined || currency !== before.currency
          ? await resolveRate(ctx.db, currency, body.fx_rate, await agencyToday(ctx.db, ctx.agencyId))
          : currency === 'MAD' ? 1 : (before.fx_rate as number);
      const unit = body.unit_cost_minor ?? (before.unit_cost_minor as number);
      const quantity = body.quantity ?? (before.quantity as number);
      const row = await ctx.db.update(
        'departure_cost',
        before.id,
        {
          kind: body.kind,
          label: body.label,
          supplier_id: body.supplier_id,
          basis: body.basis,
          unit_cost_minor: unit,
          currency,
          fx_rate: rate,
          quantity,
          total_mad_minor: totalMadMinor(unit, quantity, rate),
          is_actual: body.is_actual,
          notes: body.notes,
        },
        'Cost line',
      );
      await ctx.audit('departure_cost.updated', 'departure_cost', row.id, `${departure.code}: ${row.label}`, {
        departure_id: departure.id, before_total_mad_minor: before.total_mad_minor, total_mad_minor: row.total_mad_minor, is_actual: row.is_actual,
      });
      return row;
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/costs/:costId', permission: 'departures.costs', params: costParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const row = await ctx.db.one('SELECT * FROM departure_cost WHERE id = $1 AND departure_id = $2', [params.costId, departure.id], 'Cost line');
      await ctx.db.remove('departure_cost', row.id, 'Cost line');
      await ctx.audit('departure_cost.deleted', 'departure_cost', row.id, `${departure.code}: ${row.label}`, {
        departure_id: departure.id, kind: row.kind, is_actual: row.is_actual, total_mad_minor: row.total_mad_minor,
      });
      return { ok: true };
    },
  });

  // Budget lines per traveller follow the bookings. An actual line says what a supplier really billed, so it is left alone.
  route(app, {
    method: 'POST', url: '/departures/:id/costs/recompute', permission: 'departures.costs', params: zIdParams, body: z.strictObject({}),
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const pax = await paxConfirmed(ctx.db, departure.id);
      const lines = await ctx.db.query(`SELECT * FROM departure_cost WHERE departure_id = $1 AND basis = 'per_pax' AND NOT is_actual ORDER BY id FOR UPDATE`, [departure.id]);
      let updated = 0;
      for (const line of lines) {
        const total = totalMadMinor(line.unit_cost_minor, pax, line.fx_rate);
        if (line.quantity === pax && line.total_mad_minor === total) continue;
        await ctx.db.update('departure_cost', line.id, { quantity: pax, total_mad_minor: total });
        updated += 1;
      }
      if (updated > 0) {
        await ctx.audit('departure_cost.recomputed', 'departure', departure.id, `${departure.code}: ${updated} ligne(s) par voyageur à ${pax} voyageur(s)`, { pax_confirmed: pax, updated });
      }
      return { updated, pax_confirmed: pax, items: await listCosts(ctx.db, departure.id), totals: await costSummary(ctx.db, departure.id) };
    },
  });
}
