// Room inventory: the rooms the agency holds at a hotel for one stay, by room size. Rooming may not use more.
// rooms_released counts the rooms handed back to the hotel; release_date is the day unsold rooms go back.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zCurrency, zId, zIdParams, zMoney, zOptText } from '../../core/http';
import { listInventory, listStays } from './read';
import { changedKeys, editableDeparture, loadDeparture, mustExist, pick, requireCostsToWrite, sent, zDay } from './shared';

const zLine = z.strictObject({
  stay_id: zId,
  room_capacity: z.number().int().min(1).max(6),
  rooms_count: z.number().int().min(0).max(5000),
  rooms_released: z.number().int().min(0).max(5000).optional(),
  release_date: zDay.nullish(),
  cost_per_night_minor: zMoney.nullish(),
  cost_currency: zCurrency.optional(),
  contract_id: zId.nullish(),
  notes: zOptText,
});
const inventoryBody = z.strictObject({ items: z.array(zLine).max(600) });

const keyOf = (line: { stay_id: string; room_capacity: number }): string => `${line.stay_id}|${line.room_capacity}`;

export function registerInventoryRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/inventory', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return { items: await listInventory(ctx, departure.id) };
    },
  });

  // The list sent is the whole inventory: a (stay, room size) that is not in it is removed.
  // For a line that already exists, a field that is not sent keeps its value (costs stay when the sender may not see them).
  route(app, {
    method: 'PUT', url: '/departures/:id/inventory', permission: 'departures.write', params: zIdParams, body: inventoryBody,
    handler: async (ctx, { params, body }) => {
      for (const line of body.items) requireCostsToWrite(ctx, line);
      const departure = await editableDeparture(ctx, params.id);
      const stayIds = new Set((await listStays(ctx.db, departure.id)).map((s) => s.id as string));
      const seen = new Set<string>();
      for (const [index, line] of body.items.entries()) {
        if (!stayIds.has(line.stay_id)) throw notFound('Stay');
        if (seen.has(keyOf(line))) throw ruleViolation('duplicate_line', 'The same stay and room size is sent twice.', { index, stay_id: line.stay_id, room_capacity: line.room_capacity });
        seen.add(keyOf(line));
      }

      const existing = new Map<string, Row>();
      for (const row of await ctx.db.query('SELECT * FROM departure_room_inventory WHERE departure_id = $1', [departure.id])) existing.set(keyOf(row as { stay_id: string; room_capacity: number }), row);
      const counts = { added: 0, changed: 0, removed: 0 };
      const contractsChecked = new Set<string>();
      for (const [index, line] of body.items.entries()) {
        const before = existing.get(keyOf(line));
        existing.delete(keyOf(line));
        const patch = sent(line);
        const next: Row = { rooms_released: 0, ...before, ...patch };
        if (next.rooms_released > next.rooms_count) {
          throw ruleViolation('released_over_count', 'More rooms released than rooms held.', { index, stay_id: line.stay_id, room_capacity: line.room_capacity, rooms_count: next.rooms_count, rooms_released: next.rooms_released });
        }
        if (line.contract_id && line.contract_id !== before?.contract_id && !contractsChecked.has(line.contract_id)) {
          await mustExist(ctx.db, 'supplier_contract', line.contract_id, 'Contract');
          contractsChecked.add(line.contract_id);
        }
        if (!before) {
          await ctx.db.insert('departure_room_inventory', { ...patch, departure_id: departure.id });
          counts.added += 1;
          continue;
        }
        const changed = changedKeys(before, patch);
        if (changed.length > 0) {
          await ctx.db.update('departure_room_inventory', before.id, pick(patch, changed), 'Inventory line');
          counts.changed += 1;
        }
      }
      for (const row of existing.values()) {
        await ctx.db.remove('departure_room_inventory', row.id, 'Inventory line');
        counts.removed += 1;
      }
      if (counts.added + counts.changed + counts.removed > 0) {
        const held = await ctx.db.one<{ rooms: number; beds: number }>(
          `SELECT coalesce(sum(rooms_count - rooms_released), 0)::int AS rooms, coalesce(sum((rooms_count - rooms_released) * room_capacity), 0)::int AS beds
           FROM departure_room_inventory WHERE departure_id = $1`,
          [departure.id],
        );
        await ctx.audit('departure.inventory_replaced', 'departure', departure.id, `${departure.code} : chambres enregistrées (${held.rooms} tenues)`, { ...counts, rooms_held: held.rooms });
      }
      return { items: await listInventory(ctx, departure.id) };
    },
  });
}
