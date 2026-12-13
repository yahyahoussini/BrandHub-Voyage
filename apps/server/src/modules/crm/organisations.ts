// /organisations: companies, associations and schools that buy for a group. Archived rather than deleted once a booking names them.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { route, zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { changedKeys, likeEscape, optText, zOptEmail, zOptPhone } from './common';

const KINDS = ['company', 'association', 'school', 'administration', 'agency', 'other'] as const;

const fields = {
  kind: z.enum(KINDS).optional(),
  ice: optText(20).refine((v) => v == null || /^\d{15}$/.test(v), 'An ICE has 15 digits'),
  rc: optText(60),
  if_no: optText(60),
  address: optText(300),
  city: optText(100),
  contact_name: optText(120),
  phone: zOptPhone,
  email: zOptEmail,
  notes: optText(2000),
};

const zOrgName = z.string().trim().min(1).max(200);
const organisationCreate = z.strictObject({ name: zOrgName, ...fields });
const organisationPatch = z.strictObject({ name: zOrgName.optional(), ...fields, is_archived: z.boolean().optional() });

async function readOrganisation(db: Db, id: string): Promise<Row> {
  return db.one(`SELECT o.*, (SELECT count(*)::int FROM booking b WHERE b.organisation_id = o.id) AS booking_count FROM organisation o WHERE o.id = $1`, [id], 'Organisation');
}

export function registerOrganisationRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/organisations',
    permission: 'crm.read',
    query: zListQuery.extend({ kind: z.enum(KINDS).optional(), city: z.string().trim().max(100).optional(), is_archived: zQueryBool.optional() }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [query.is_archived ?? false];
      let where = 'WHERE o.is_archived = $1';
      if (query.kind) {
        params.push(query.kind);
        where += ` AND o.kind = $${params.length}`;
      }
      if (query.city) {
        params.push(query.city);
        where += ` AND lower(o.city) = lower($${params.length})`;
      }
      if (query.q) {
        params.push(`%${likeEscape(query.q)}%`);
        where += ` AND (o.name ILIKE $${params.length} OR o.contact_name ILIKE $${params.length} OR o.ice ILIKE $${params.length} OR o.phone ILIKE $${params.length} OR o.email ILIKE $${params.length})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM organisation o ${where}`, params);
      params.push(query.limit, query.offset);
      const items = await ctx.db.query(`SELECT o.* FROM organisation o ${where} ORDER BY o.name, o.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/organisations/:id',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => readOrganisation(ctx.db, params.id),
  });

  route(app, {
    method: 'POST',
    url: '/organisations',
    permission: 'crm.write',
    body: organisationCreate,
    handler: async (ctx, { body }) => {
      const row = await ctx.db.insert('organisation', body);
      await ctx.audit('organisation.created', 'organisation', row.id, row.name, { kind: row.kind });
      return readOrganisation(ctx.db, row.id);
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/organisations/:id',
    permission: 'crm.write',
    params: zIdParams,
    body: organisationPatch,
    handler: async (ctx, { params, body }) => {
      const current = await ctx.db.get('organisation', params.id, 'Organisation');
      const row = await ctx.db.update('organisation', params.id, body, 'Organisation');
      const changed = changedKeys(current, body);
      if (changed.includes('is_archived')) await ctx.audit(row.is_archived ? 'organisation.archived' : 'organisation.restored', 'organisation', row.id, row.name);
      const edited = changed.filter((key) => key !== 'is_archived');
      if (edited.length > 0) await ctx.audit('organisation.updated', 'organisation', row.id, row.name, { changed: edited });
      return readOrganisation(ctx.db, row.id);
    },
  });

  route(app, {
    method: 'DELETE',
    url: '/organisations/:id',
    permission: 'crm.write',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const row = await ctx.db.get('organisation', params.id, 'Organisation');
      // An organisation a booking or an invoice names is refused by the database (409 still_referenced): archive it instead.
      await ctx.db.remove('organisation', params.id, 'Organisation');
      await ctx.audit('organisation.deleted', 'organisation', row.id, row.name);
      return { ok: true };
    },
  });
}
