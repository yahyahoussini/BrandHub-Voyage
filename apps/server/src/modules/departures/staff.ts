// The people who accompany the group: a user of the agency, a person of the customer file, or a guide known by name only.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import { route, zId, zIdParams, zOptText } from '../../core/http';
import { listStaff } from './read';
import { changedKeys, editableDeparture, loadChild, loadDeparture, mustExist, pick, sent, STAFF_ROLES, usable, zOptPhone, zPartParams } from './shared';

const staffFields = {
  role: z.enum(STAFF_ROLES),
  user_id: zId.nullish(),
  person_id: zId.nullish(),
  full_name: zOptText,
  phone: zOptPhone,
  notes: zOptText,
};
const createBody = z.strictObject(staffFields);
const patchBody = z.strictObject(staffFields).partial();

/** The rules an assignment must satisfy as a whole: someone identifiable, and not the same one twice in the same role. */
async function checkStaff(db: Db, departureId: string, staff: Row, exceptId: string | null): Promise<void> {
  if (!staff.user_id && !staff.person_id && !staff.full_name) {
    throw ruleViolation('staff_needs_identity', 'Choose a user or a person, or give the name of the guide.');
  }
  const twice = await db.maybeOne(
    `SELECT 1 FROM departure_staff
     WHERE departure_id = $1 AND role = $2 AND id IS DISTINCT FROM $3
       AND (($4::uuid IS NOT NULL AND user_id = $4) OR ($5::uuid IS NOT NULL AND person_id = $5)
            OR ($4::uuid IS NULL AND $5::uuid IS NULL AND user_id IS NULL AND person_id IS NULL AND lower(full_name) = lower($6)))
     LIMIT 1`,
    [departureId, staff.role, exceptId, staff.user_id ?? null, staff.person_id ?? null, staff.full_name ?? null],
  );
  if (twice) throw ruleViolation('already_assigned', 'This person already has this role on the departure.');
}

async function oneStaff(db: Db, departureId: string, staffId: string): Promise<Row> {
  const staff = (await listStaff(db, departureId)).find((s) => s.id === staffId);
  if (!staff) throw new Error('The assignment just written cannot be read back');
  return staff;
}

export function registerStaffRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/staff', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      return { items: await listStaff(ctx.db, departure.id) };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/staff', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      if (body.user_id) await usable(ctx.db, 'app_user', body.user_id, 'User', 'user_inactive');
      if (body.person_id) await mustExist(ctx.db, 'person', body.person_id, 'Person');
      await checkStaff(ctx.db, departure.id, body, null);
      const row = await ctx.db.insert('departure_staff', { ...body, departure_id: departure.id });
      const staff = await oneStaff(ctx.db, departure.id, row.id);
      await ctx.audit('departure.staff_assigned', 'departure', departure.id, `${departure.code} : ${staff.display_name} affecté (${staff.role})`, { staff_id: staff.id, role: staff.role });
      return staff;
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/staff/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_staff', departure.id, params.partId, 'Staff assignment');
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return oneStaff(ctx.db, departure.id, before.id);
      if (changed.includes('user_id') && patch.user_id) await usable(ctx.db, 'app_user', patch.user_id, 'User', 'user_inactive');
      if (changed.includes('person_id') && patch.person_id) await mustExist(ctx.db, 'person', patch.person_id, 'Person');
      await checkStaff(ctx.db, departure.id, { ...before, ...patch }, before.id);
      await ctx.db.update('departure_staff', before.id, pick(patch, changed), 'Staff assignment');
      const staff = await oneStaff(ctx.db, departure.id, before.id);
      await ctx.audit('departure.staff_updated', 'departure', departure.id, `${departure.code} : affectation de ${staff.display_name} modifiée`, { staff_id: staff.id, changed });
      return staff;
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/staff/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const staff = await oneStaff(ctx.db, departure.id, (await loadChild(ctx.db, 'departure_staff', departure.id, params.partId, 'Staff assignment')).id);
      await ctx.db.remove('departure_staff', staff.id, 'Staff assignment');
      await ctx.audit('departure.staff_removed', 'departure', departure.id, `${departure.code} : ${staff.display_name} retiré (${staff.role})`, { staff_id: staff.id, role: staff.role });
      return { ok: true };
    },
  });
}
