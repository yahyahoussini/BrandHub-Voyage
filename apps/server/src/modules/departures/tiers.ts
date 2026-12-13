// Tiers: the hotel levels a departure is sold in (Économique, Confort…). Prices and tier-specific stays hang on them.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ruleViolation } from '../../core/errors';
import { route, zIdParams, zOptText } from '../../core/http';
import { assertStillSellable, listTiers } from './read';
import { changedKeys, editableDeparture, loadChild, loadDeparture, pick, zCode, zName, zPartParams, zSortOrder } from './shared';

const tierBody = z.strictObject({
  code: zCode,
  name: zName,
  description: zOptText,
  sort_order: zSortOrder.optional(),
});

export function registerTierRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/tiers', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return { items: await listTiers(ctx.db, departure.id) };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/tiers', permission: 'departures.write', params: zIdParams, body: tierBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const sortOrder = body.sort_order ?? (await ctx.db.scalar<number>('SELECT coalesce(max(sort_order), 0) + 1 FROM departure_tier WHERE departure_id = $1', [departure.id]));
      const row = await ctx.db.insert('departure_tier', { ...body, departure_id: departure.id, sort_order: sortOrder });
      await ctx.audit('departure.tier_added', 'departure', departure.id, `${departure.code} : niveau ${row.code} ajouté`, { tier_id: row.id, code: row.code });
      return row;
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/tiers/:partId', permission: 'departures.write', params: zPartParams, body: tierBody.partial(),
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_tier', departure.id, params.partId, 'Tier');
      const changed = changedKeys(before, body);
      if (changed.length === 0) return before;
      const row = await ctx.db.update('departure_tier', before.id, pick(body, changed), 'Tier');
      await ctx.audit('departure.tier_updated', 'departure', departure.id, `${departure.code} : niveau ${row.code} modifié`, { tier_id: row.id, changed });
      return row;
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/tiers/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const tier = await loadChild(ctx.db, 'departure_tier', departure.id, params.partId, 'Tier');
      // Cancelled files count too: they keep the tier they were sold in.
      const used = await ctx.db.scalar<number>(
        `SELECT count(DISTINCT b.id)::int FROM booking b LEFT JOIN booking_traveller bt ON bt.booking_id = b.id
         WHERE b.departure_id = $1 AND (b.tier_id = $2 OR bt.tier_id = $2)`,
        [departure.id, tier.id],
      );
      if (used) throw ruleViolation('tier_in_use', `${used} booking file(s) use the tier ${tier.code}: it cannot be deleted.`, { bookings: used });
      // Its stays would take their rooming lists with them.
      const roomed = await ctx.db.maybeOne('SELECT 1 FROM rooming_plan rp JOIN departure_stay s ON s.id = rp.stay_id WHERE s.tier_id = $1 LIMIT 1', [tier.id]);
      if (roomed) throw ruleViolation('stay_in_use', `A stay of the tier ${tier.code} has a rooming list: delete that list before the tier.`);
      await ctx.db.remove('departure_tier', tier.id, 'Tier');
      // Its prices and its own stays went with it.
      await assertStillSellable(ctx.db, departure);
      await ctx.audit('departure.tier_deleted', 'departure', departure.id, `${departure.code} : niveau ${tier.code} supprimé`, { tier_id: tier.id, code: tier.code, name: tier.name });
      return { ok: true };
    },
  });
}
