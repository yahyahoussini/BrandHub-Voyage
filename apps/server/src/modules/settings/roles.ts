// /roles and /permissions: bundles of rights. The standard roles created with every agency are read-only;
// an agency adds its own beside them.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS, type Permission, ROLE_PRESETS } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { type Ctx, route, zIdParams } from '../../core/http';
import { optText } from './common';
import { permissionCatalogue } from './permission-labels';

const zPermissions = z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length);

const roleCreate = z.strictObject({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Expected 2 to 40 characters among a-z, 0-9 and _, starting with a letter'),
  name: z.string().trim().min(1).max(80),
  name_ar: optText(80),
  name_en: optText(80),
  permissions: zPermissions,
});

const rolePatch = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  name_ar: optText(80),
  name_en: optText(80),
  permissions: zPermissions.optional(),
});

const ROLE_SQL = `
  SELECT r.*, (SELECT count(DISTINCT ur.user_id)::int FROM user_role ur WHERE ur.role_id = r.id) AS user_count
  FROM role r`;

/** Standard roles store only their French name: their Arabic and English names come from the presets. */
function present(row: Row): Row {
  const preset = row.is_system ? ROLE_PRESETS.find((p) => p.code === row.code) : undefined;
  return { ...row, name_ar: row.name_ar ?? preset?.name.ar ?? null, name_en: row.name_en ?? preset?.name.en ?? null };
}

async function readRole(db: Db, id: string): Promise<Row> {
  return present(await db.one(`${ROLE_SQL} WHERE r.id = $1`, [id], 'Role'));
}

/** Same order as the shared list, without repeats, so two roles with the same rights compare equal. */
function canonical(permissions: Permission[]): Permission[] {
  const wanted = new Set(permissions);
  return PERMISSIONS.filter((p) => wanted.has(p));
}

/** Editing a role must not be a way to obtain rights one does not hold. */
function assertWithinOwnRights(ctx: Ctx, permissions: Permission[]): void {
  const missing = permissions.filter((p) => !ctx.can(p));
  if (missing.length > 0) throw ruleViolation('role_beyond_own_rights', 'A role cannot hold rights you do not have yourself', { missing });
}

export function registerRoleRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/roles',
    permission: ['settings.manage', 'users.manage'],
    handler: async (ctx) => {
      const rows = await ctx.db.query(`${ROLE_SQL} ORDER BY r.is_system DESC, r.name, r.id`);
      // Standard roles first, from the widest to the narrowest as the product lists them; then the agency's own by name.
      const rank = (row: Row) => (row.is_system ? ROLE_PRESETS.findIndex((p) => p.code === row.code) : ROLE_PRESETS.length);
      const items = rows.map(present).sort((x, y) => rank(x) - rank(y));
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'GET',
    url: '/permissions',
    permission: ['settings.manage', 'users.manage'],
    handler: async () => ({ groups: permissionCatalogue() }),
  });

  route(app, {
    method: 'POST',
    url: '/roles',
    permission: 'settings.manage',
    body: roleCreate,
    handler: async (ctx, { body }) => {
      const permissions = canonical(body.permissions);
      assertWithinOwnRights(ctx, permissions);
      const row = await ctx.db.insert('role', { ...body, permissions, is_system: false });
      await ctx.audit('role.created', 'role', row.id, row.name, { code: row.code, permissions });
      return readRole(ctx.db, row.id);
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/roles/:id',
    permission: 'settings.manage',
    params: zIdParams,
    body: rolePatch,
    handler: async (ctx, { params, body }) => {
      const current = await ctx.db.get('role', params.id, 'Role');
      if (current.is_system) throw ruleViolation('system_role', 'Standard roles cannot be changed. Create your own role instead.');
      const before = current.permissions as string[];
      const permissions = body.permissions ? canonical(body.permissions) : undefined;
      const added = permissions ? permissions.filter((p) => !before.includes(p)) : [];
      const removed = permissions ? before.filter((p) => !(permissions as string[]).includes(p)) : [];
      // Only what is added is weighed: taking a right away, or keeping one that was already there, gives nobody anything.
      assertWithinOwnRights(ctx, added);
      const row = await ctx.db.update('role', params.id, { ...body, permissions }, 'Role');
      const renamed = (['name', 'name_ar', 'name_en'] as const).filter((key) => body[key] !== undefined && body[key] !== current[key]);
      if (added.length > 0 || removed.length > 0 || renamed.length > 0) {
        await ctx.audit('role.updated', 'role', row.id, row.name, { added, removed, renamed });
      }
      return readRole(ctx.db, row.id);
    },
  });

  route(app, {
    method: 'DELETE',
    url: '/roles/:id',
    permission: 'settings.manage',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      // Deleting a role removes its assignments with it: hold the row so nobody is given the role between the check and the delete.
      await ctx.db.query('SELECT id FROM role WHERE id = $1 FOR UPDATE', [params.id]);
      const role = await readRole(ctx.db, params.id);
      if (role.is_system) throw ruleViolation('system_role', 'Standard roles cannot be deleted');
      if (role.user_count > 0) throw ruleViolation('role_in_use', `${role.user_count} user(s) still hold this role`, { user_count: role.user_count });
      await ctx.db.remove('role', params.id, 'Role');
      await ctx.audit('role.deleted', 'role', params.id, role.name, { code: role.code });
      return { ok: true };
    },
  });
}
