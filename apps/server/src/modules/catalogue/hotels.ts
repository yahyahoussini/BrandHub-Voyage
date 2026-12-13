// Hotels the agency lodges its travellers in. For Makkah and Madinah the distance to the Haram is the first thing customers ask.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { route, zId, zIdParams, zListQuery, zOptText, zQueryBool } from '../../core/http';
import { changedKeys, deleteOrArchive, Filters, usableSupplier, zCountry, zName, zOptUrl } from './shared';

const hotelBody = z.strictObject({
  supplier_id: zId.nullish(),
  name: zName,
  city: z.string().trim().min(1).max(100),
  country: zCountry.optional(),
  stars: z.number().int().min(1).max(5).nullish(),
  distance_m: z.number().int().min(0).max(100_000).nullish(),
  distance_label: zOptText,
  address: zOptText,
  map_url: zOptUrl,
  notes: zOptText,
});

const listQuery = zListQuery.extend({
  city: z.string().trim().min(1).max(100).optional(),
  country: z.string().trim().length(2).optional(),
  supplier_id: zId.optional(),
  max_distance_m: z.coerce.number().int().min(0).optional(),
  active: zQueryBool.optional(),
});

const SELECT_HOTEL = 'SELECT h.*, s.name AS supplier_name FROM hotel h LEFT JOIN supplier s ON s.id = h.supplier_id';

export function registerHotelRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/hotels', permission: 'catalogue.read', query: listQuery,
    handler: async (ctx, { query }) => {
      const f = new Filters();
      f.search(query.q, ['h.name', 'h.city', 'h.address']);
      if (query.city) f.add(query.city, (p) => `lower(h.city) = lower(${p})`);
      if (query.country) f.add(query.country.toUpperCase(), (p) => `h.country = ${p}`);
      if (query.supplier_id) f.add(query.supplier_id, (p) => `h.supplier_id = ${p}`);
      if (query.max_distance_m !== undefined) f.add(query.max_distance_m, (p) => `h.distance_m <= ${p}`);
      if (query.active !== undefined) f.add(query.active, (p) => `h.is_active = ${p}`);
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM hotel h ${f.where}`, f.params);
      const items = await ctx.db.query(`${SELECT_HOTEL} ${f.where} ORDER BY lower(h.city), lower(h.name), h.id ${f.page(query.limit, query.offset)}`, f.params);
      return { items, total };
    },
  });

  // The cities that have hotels, for the list's filter.
  route(app, {
    method: 'GET', url: '/hotels/cities', permission: 'catalogue.read',
    handler: async (ctx) => ({
      items: await ctx.db.query('SELECT city, country, count(*)::int AS hotels FROM hotel WHERE is_active GROUP BY city, country ORDER BY lower(city), country'),
    }),
  });

  route(app, {
    method: 'GET', url: '/hotels/:id', permission: 'catalogue.read', params: zIdParams,
    handler: async (ctx, { params }) => ctx.db.one(`${SELECT_HOTEL} WHERE h.id = $1`, [params.id], 'Hotel'),
  });

  route(app, {
    method: 'POST', url: '/hotels', permission: 'catalogue.write', body: hotelBody,
    handler: async (ctx, { body }) => {
      if (body.supplier_id) await usableSupplier(ctx.db, body.supplier_id);
      // Most hotels an Umrah agency records are in Saudi Arabia.
      const row = await ctx.db.insert('hotel', { ...body, country: body.country ?? 'SA' });
      await ctx.audit('hotel.created', 'hotel', row.id, `${row.name} · ${row.city}`);
      return ctx.db.one(`${SELECT_HOTEL} WHERE h.id = $1`, [row.id], 'Hotel');
    },
  });

  route(app, {
    method: 'PATCH', url: '/hotels/:id', permission: 'catalogue.write', params: zIdParams, body: hotelBody.partial(),
    handler: async (ctx, { params, body }) => {
      const before = await ctx.db.get('hotel', params.id, 'Hotel');
      const changed = changedKeys(before, body);
      if (changed.length > 0) {
        if (body.supplier_id && body.supplier_id !== before.supplier_id) await usableSupplier(ctx.db, body.supplier_id);
        const row = await ctx.db.update('hotel', params.id, body, 'Hotel');
        await ctx.audit('hotel.updated', 'hotel', row.id, `${row.name} · ${row.city}`, { changed });
      }
      return ctx.db.one(`${SELECT_HOTEL} WHERE h.id = $1`, [params.id], 'Hotel');
    },
  });

  for (const [verb, isActive] of [['archive', false], ['restore', true]] as const) {
    route(app, {
      method: 'POST', url: `/hotels/:id/${verb}`, permission: 'catalogue.write', params: zIdParams,
      handler: async (ctx, { params }) => {
        const before = await ctx.db.get('hotel', params.id, 'Hotel');
        if (before.is_active !== isActive) {
          await ctx.db.update('hotel', params.id, { is_active: isActive }, 'Hotel');
          await ctx.audit(isActive ? 'hotel.restored' : 'hotel.archived', 'hotel', before.id, `${before.name} · ${before.city}`);
        }
        return ctx.db.one(`${SELECT_HOTEL} WHERE h.id = $1`, [params.id], 'Hotel');
      },
    });
  }

  route(app, {
    method: 'DELETE', url: '/hotels/:id', permission: 'catalogue.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const { row, deleted } = await deleteOrArchive(ctx, 'hotel', params.id, 'Hotel');
      await ctx.audit(deleted ? 'hotel.deleted' : 'hotel.archived', 'hotel', row.id, `${row.name} · ${row.city}`, deleted ? {} : { reason: 'still referenced' });
      return { ok: true, deleted, archived: !deleted };
    },
  });
}
