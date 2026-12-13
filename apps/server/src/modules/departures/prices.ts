// The price grid: tier × people per room (1 to 6) × kind of traveller. A cell that is absent is "not sold".
// Writing the grid only ever touches departure_price: files already sold keep the price they were sold at.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PAX_TYPES } from '@voyage/shared';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams, zMoney } from '../../core/http';
import { assertStillSellable, listPrices, listTiers, priceGrid } from './read';
import { editableDeparture, loadDeparture } from './shared';

const cellKey = { tier_id: zId, pax_type: z.enum(PAX_TYPES), occupancy: z.number().int().min(0).max(6) };
const zCell = z.strictObject({ ...cellKey, price_minor: zMoney });
// 4 tiers × 14 cells is a large grid already; the cap only stops nonsense.
const gridBody = z.strictObject({ cells: z.array(zCell).max(500) });
/** price_minor null takes the cell out of the grid: not sold any more. */
const cellBody = z.strictObject({ ...cellKey, price_minor: zMoney.nullable() });

type CellKey = { tier_id: string; pax_type: string; occupancy: number };
const keyOf = (c: CellKey): string => `${c.tier_id}|${c.pax_type}|${c.occupancy}`;

/** A traveller without a bed (child without bed, infant) is priced once, at occupancy 0; one with a bed per room size, 1 to 6. */
function occupancyFits(cell: CellKey): boolean {
  const noBed = cell.pax_type === 'child_no_bed' || cell.pax_type === 'infant';
  return noBed ? cell.occupancy === 0 : cell.occupancy >= 1;
}

async function checkCells(ctx: Ctx, departure: Row, cells: CellKey[]): Promise<void> {
  const tierIds = new Set((await listTiers(ctx.db, departure.id)).map((t) => t.id as string));
  if (cells.some((c) => !tierIds.has(c.tier_id))) throw notFound('Tier');
  const wrong = cells.map((c, index) => ({ index, ...c })).filter((c) => !occupancyFits(c));
  if (wrong.length > 0) {
    throw ruleViolation('bad_occupancy', 'Occupancy is 0 for a child without bed and an infant, and 1 to 6 for an adult and a child with bed.', { cells: wrong });
  }
  const seen = new Set<string>();
  for (const [index, cell] of cells.entries()) {
    if (seen.has(keyOf(cell))) throw ruleViolation('duplicate_cell', 'The same cell (tier, traveller kind, occupancy) is sent twice.', { index, ...cell });
    seen.add(keyOf(cell));
  }
}

export function registerPriceRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/prices', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => priceGrid(ctx.db, await loadDeparture(ctx, params.id)),
  });

  route(app, {
    method: 'PUT', url: '/departures/:id/prices', permission: 'departures.write', params: zIdParams, body: gridBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await checkCells(ctx, departure, body.cells);
      const wanted = new Map(body.cells.map((c) => [keyOf(c), c]));
      const counts = { added: 0, changed: 0, removed: 0 };
      // Row by row rather than delete-and-insert: an unchanged cell keeps its id and its dates.
      for (const row of await listPrices(ctx.db, departure.id)) {
        const cell = wanted.get(keyOf(row as CellKey));
        wanted.delete(keyOf(row as CellKey));
        if (!cell) {
          await ctx.db.remove('departure_price', row.id, 'Price');
          counts.removed += 1;
        } else if (cell.price_minor !== row.price_minor) {
          await ctx.db.update('departure_price', row.id, { price_minor: cell.price_minor }, 'Price');
          counts.changed += 1;
        }
      }
      for (const cell of wanted.values()) {
        await ctx.db.insert('departure_price', { departure_id: departure.id, ...cell });
        counts.added += 1;
      }
      if (counts.added + counts.changed + counts.removed > 0) {
        await assertStillSellable(ctx.db, departure);
        await ctx.audit('departure.prices_replaced', 'departure', departure.id, `${departure.code} : grille de prix enregistrée (${body.cells.length} prix)`, counts);
      }
      return priceGrid(ctx.db, departure);
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/prices', permission: 'departures.write', params: zIdParams, body: cellBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await checkCells(ctx, departure, [body]);
      const before = await ctx.db.maybeOne('SELECT * FROM departure_price WHERE departure_id = $1 AND tier_id = $2 AND pax_type = $3 AND occupancy = $4', [
        departure.id,
        body.tier_id,
        body.pax_type,
        body.occupancy,
      ]);
      const from: number | null = before?.price_minor ?? null;
      if (from !== body.price_minor) {
        if (body.price_minor === null) await ctx.db.remove('departure_price', before?.id, 'Price');
        else if (before) await ctx.db.update('departure_price', before.id, { price_minor: body.price_minor }, 'Price');
        else await ctx.db.insert('departure_price', { departure_id: departure.id, ...body });
        await assertStillSellable(ctx.db, departure);
        await ctx.audit('departure.price_set', 'departure', departure.id, `${departure.code} : prix ${body.pax_type} × ${body.occupancy} ${body.price_minor === null ? 'retiré' : 'modifié'}`, {
          tier_id: body.tier_id,
          pax_type: body.pax_type,
          occupancy: body.occupancy,
          from,
          to: body.price_minor,
        });
      }
      return priceGrid(ctx.db, departure);
    },
  });
}
