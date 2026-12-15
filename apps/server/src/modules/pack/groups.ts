// Groups inside a departure (Groupe A, Groupe B…): each one walks with its own guide, and its name is printed on the
// badges and luggage tags of its travellers. A traveller belongs to one group or none.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { route, zId, zIdParams } from '../../core/http';
import { changedKeys, editableDeparture, LIVE_TRAVELLER_SQL, listGroups, loadChild, loadDeparture, pick, sent, zPartParams, zSortOrder } from './shared';

const zGroupName = z.string().trim().min(1).max(60);
const zOptGroupNameAr = z
  .string()
  .trim()
  .max(60)
  .nullish()
  .transform((v) => (v ? v : v === '' ? null : v));

const groupFields = {
  name: zGroupName,
  name_ar: zOptGroupNameAr,
  guide_staff_id: zId.nullish(),
  sort_order: zSortOrder.optional(),
};
const createBody = z.strictObject(groupFields);
const patchBody = z.strictObject(groupFields).partial();
const assignBody = z.strictObject({
  group_id: zId.nullable(),
  traveller_ids: z.array(zId).min(1).max(1000),
});

/** The guide of a group is someone assigned to this same departure. */
async function checkGuide(db: Db, departureId: string, staffId: string | null | undefined): Promise<void> {
  if (!staffId) return;
  const staff = await db.maybeOne('SELECT id FROM departure_staff WHERE id = $1 AND departure_id = $2', [staffId, departureId]);
  if (!staff) throw ruleViolation('guide_not_on_departure', 'The guide of a group must be one of the people assigned to this departure.', { guide_staff_id: staffId });
}

async function checkName(db: Db, departureId: string, name: string, exceptId: string | null): Promise<void> {
  const twice = await db.maybeOne('SELECT 1 FROM departure_group WHERE departure_id = $1 AND lower(name) = lower($2) AND id IS DISTINCT FROM $3', [departureId, name, exceptId]);
  if (twice) throw ruleViolation('group_name_taken', `This departure already has a group called "${name}".`, { name });
}

async function oneGroup(db: Db, departureId: string, groupId: string): Promise<Row> {
  const group = (await listGroups(db, departureId)).find((g) => g.id === groupId);
  if (!group) throw notFound('Group');
  return group;
}

export function registerGroupRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET', url: '/departures/:id/groups', permission: 'departures.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const items = await listGroups(ctx.db, departure.id);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/groups', permission: 'departures.write', params: zIdParams, body: createBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      await checkName(ctx.db, departure.id, body.name, null);
      await checkGuide(ctx.db, departure.id, body.guide_staff_id);
      const count = (await ctx.db.scalar<number>('SELECT count(*)::int FROM departure_group WHERE departure_id = $1', [departure.id])) ?? 0;
      if (count >= 50) throw ruleViolation('too_many_groups', 'A departure has 50 groups at most.');
      const row = await ctx.db.insert('departure_group', {
        departure_id: departure.id,
        name: body.name,
        name_ar: body.name_ar ?? null,
        guide_staff_id: body.guide_staff_id ?? null,
        sort_order: body.sort_order ?? count,
      });
      const group = await oneGroup(ctx.db, departure.id, row.id);
      await ctx.audit('departure.group_created', 'departure', departure.id, `${departure.code} : groupe « ${group.name} » créé`, { group_id: group.id, guide_staff_id: group.guide_staff_id });
      return group;
    },
  });

  route(app, {
    method: 'PATCH', url: '/departures/:id/groups/:partId', permission: 'departures.write', params: zPartParams, body: patchBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const before = await loadChild(ctx.db, 'departure_group', departure.id, params.partId, 'Group');
      const patch = sent(body);
      const changed = changedKeys(before, patch);
      if (changed.length === 0) return oneGroup(ctx.db, departure.id, before.id);
      if (changed.includes('name')) await checkName(ctx.db, departure.id, patch.name, before.id);
      if (changed.includes('guide_staff_id')) await checkGuide(ctx.db, departure.id, patch.guide_staff_id);
      await ctx.db.update('departure_group', before.id, pick(patch, changed), 'Group');
      const group = await oneGroup(ctx.db, departure.id, before.id);
      await ctx.audit('departure.group_updated', 'departure', departure.id, `${departure.code} : groupe « ${group.name} » modifié`, { group_id: group.id, changed });
      return group;
    },
  });

  route(app, {
    method: 'DELETE', url: '/departures/:id/groups/:partId', permission: 'departures.write', params: zPartParams,
    handler: async (ctx, { params }) => {
      const departure = await editableDeparture(ctx, params.id);
      const group = await oneGroup(ctx.db, departure.id, (await loadChild(ctx.db, 'departure_group', departure.id, params.partId, 'Group')).id);
      // Its travellers stay on the departure, without a group (the foreign key sets theirs to null).
      const released = (await ctx.db.scalar<number>('SELECT count(*)::int FROM booking_traveller WHERE departure_group_id = $1', [group.id])) ?? 0;
      await ctx.db.remove('departure_group', group.id, 'Group');
      await ctx.audit('departure.group_deleted', 'departure', departure.id, `${departure.code} : groupe « ${group.name} » supprimé`, { group_id: group.id, travellers_released: released });
      return { ok: true, travellers_released: released };
    },
  });

  route(app, {
    method: 'POST', url: '/departures/:id/groups/assign', permission: 'departures.write', params: zIdParams, body: assignBody,
    handler: async (ctx, { params, body }) => {
      const departure = await editableDeparture(ctx, params.id);
      const ids = [...new Set(body.traveller_ids)];
      let group: Row | null = null;
      if (body.group_id) group = await oneGroup(ctx.db, departure.id, (await loadChild(ctx.db, 'departure_group', departure.id, body.group_id, 'Group')).id);
      // Only travellers who really travel on this departure: a cancelled seat or another departure's traveller is refused.
      const found = await ctx.db.query<{ id: string; departure_group_id: string | null }>(
        `SELECT bt.id, bt.departure_group_id FROM booking_traveller bt JOIN booking b ON b.id = bt.booking_id
         WHERE bt.id = ANY($1::uuid[]) AND b.departure_id = $2 AND ${LIVE_TRAVELLER_SQL}`,
        [ids, departure.id],
      );
      if (found.length !== ids.length) {
        const known = new Set(found.map((f) => f.id));
        throw ruleViolation('traveller_not_on_departure', 'Some of these travellers do not travel on this departure.', { traveller_ids: ids.filter((id) => !known.has(id)) });
      }
      const moving = found.filter((f) => f.departure_group_id !== (group?.id ?? null)).map((f) => f.id);
      if (moving.length > 0) {
        await ctx.db.exec('UPDATE booking_traveller SET departure_group_id = $1 WHERE id = ANY($2::uuid[])', [group?.id ?? null, moving]);
        const summary = group ? `${moving.length} voyageur(s) placé(s) dans le groupe « ${group.name} »` : `${moving.length} voyageur(s) retiré(s) de leur groupe`;
        await ctx.audit('departure.group_assigned', 'departure', departure.id, `${departure.code} : ${summary}`, { group_id: group?.id ?? null, traveller_ids: moving });
      }
      return { ok: true, changed: moving.length, groups: await listGroups(ctx.db, departure.id) };
    },
  });
}
