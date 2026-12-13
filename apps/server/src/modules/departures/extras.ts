// Extras: what a traveller may add to the package (wheelchair, extra night, excursion, Kaaba-view supplement…),
// or what every traveller pays on top (is_optional false). A file copies the price when the extra is added to it.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { badRequest } from '../../core/errors';
import { type Ctx, route, zId, zIdParams, zMoney } from '../../core/http';
import { listExtras } from './read';
import { changedKeys, editableDeparture, EXTRA_PER, loadChild, loadDeparture, pick, requireCostsToWrite, sent, usable, zName, zPartParams, zSortOrder } from './shared';

const extraFields = {
  service_catalog_id: zId.nullish(),
  name: zName,
  price_minor: zMoney,
  cost_minor: zMoney.nullish(),
  per: z.enum(EXTRA_PER),
  is_optional: z.boolean(),
  sort_order: zSortOrder,
};
// On create everything but the link may be left out: the name and the amounts then come from the price list.
const createBody = z.strictObject(extraFields).partial();
const patchBody = z.strictObject(extraFields).partial();

/** The extra as the list shows it: with its service's code and kind, and without its cost for those who may not see costs. */
async function oneExtra(ctx: Ctx, departureId: string, extraId: string): Promise<Row> {
  const extra = (await listExtras(ctx, departureId)).find((e) => e.id === extraId);
  if (!extra) throw new Error('The extra just written cannot be read back');
  return extra;
}

export function registerExtraRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/extras', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return { items: await listExtras(ctx, departure.id) };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/extras', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      requireCostsToWrite(ctx, body);
      const departure = await editableDeparture(ctx, params.id);
      const service = body.service_catalog_id ? await usable(ctx.db, 'service_catalog', body.service_catalog_id, 'Service', 'service_archived') : null;
      const name = body.name ?? service?.name;
      if (!name) throw badRequest('Give the name, or choose a service of the price list', { issues: [{ path: 'name', message: 'Required when no service is chosen' }] });
      // The price list's amounts are only meaningful in its own currency.
      const defaults = service && service.currency === departure.currency ? service : null;
      const sortOrder = body.sort_order ?? (await ctx.db.scalar<number>('SELECT coalesce(max(sort_order), 0) + 1 FROM departure_extra WHERE departure_id = $1', [departure.id]));
      const row = await ctx.db.insert('departure_extra', {
        ...body,
        departure_id: departure.id,
        name,
        price_minor: body.price_minor ?? defaults?.default_price_minor ?? 0,
        cost_minor: body.cost_minor !== undefined ? body.cost_minor : (defaults?.default_cost_minor ?? null),
        sort_order: sortOrder,
      });
      await ctx.audit('departure.extra_added', 'departure', departure.id, `${departure.code} : supplément « ${row.name} » ajouté`, { extra_id: row.id, price_minor: row.price_minor, per: row.per });
      return oneExtra(ctx, departure.id, row.id);
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/extras/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      requireCostsToWrite(ctx, body);
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_extra', departure.id, params.partId, 'Extra');
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return oneExtra(ctx, departure.id, before.id);
      if (changed.includes('service_catalog_id') && patch.service_catalog_id) await usable(ctx.db, 'service_catalog', patch.service_catalog_id, 'Service', 'service_archived');
      const row = await ctx.db.update('departure_extra', before.id, pick(patch, changed), 'Extra');
      await ctx.audit('departure.extra_updated', 'departure', departure.id, `${departure.code} : supplément « ${row.name} » modifié`, {
        extra_id: row.id,
        changed,
        ...(changed.includes('price_minor') ? { price_from: before.price_minor, price_to: row.price_minor } : {}),
      });
      return oneExtra(ctx, departure.id, row.id);
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/extras/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const extra = await loadChild(ctx.db, 'departure_extra', departure.id, params.partId, 'Extra');
      // Files that took this extra hold their own line with the price they were sold at: nothing of theirs goes with it.
      await ctx.db.remove('departure_extra', extra.id, 'Extra');
      await ctx.audit('departure.extra_deleted', 'departure', departure.id, `${departure.code} : supplément « ${extra.name} » supprimé`, { extra_id: extra.id, price_minor: extra.price_minor });
      return { ok: true };
    },
  });
}
