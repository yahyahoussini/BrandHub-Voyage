// /persons/:id/relations: who is what to whom (spouse, parent, mahram…). The rooming rules and the mahram check read these rows.
// A row says "related_person is the <relation> of person"; every relation is stored from both sides.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { INVERSE_RELATION, PERSON_RELATIONS, type PersonRelation } from '@voyage/shared';
import type { Db, Row } from '../../core/db';
import { AppError, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams } from '../../core/http';
import { mustPerson, optText, personName } from './common';

/**
 * What `person` is to the other one, when the other one is `relation` to `person`.
 * The shared list answers, except for a ward: whoever looks after a ward is their mahram if a man, their guardian otherwise.
 */
function inverseFor(relation: PersonRelation, person: Row): PersonRelation {
  if (relation === 'ward') return person.sex === 'M' ? 'mahram' : 'guardian';
  return INVERSE_RELATION[relation];
}

/** Every relation the other side may have been written with. */
function mirrorsOf(relation: PersonRelation): PersonRelation[] {
  return relation === 'ward' ? ['mahram', 'guardian'] : [INVERSE_RELATION[relation]];
}

const RELATION_SQL = `
  SELECT r.id, r.person_id, r.related_person_id, r.relation, r.notes, r.created_at,
         o.id AS o_id, o.first_name AS o_first_name, o.last_name AS o_last_name, o.first_name_ar AS o_first_name_ar, o.last_name_ar AS o_last_name_ar,
         o.sex AS o_sex, o.birth_date AS o_birth_date, o.phone AS o_phone, o.is_archived AS o_is_archived
  FROM person_relation r
  JOIN person o ON o.id = CASE WHEN r.person_id = $1 THEN r.related_person_id ELSE r.person_id END
  WHERE r.person_id = $1 OR r.related_person_id = $1
  ORDER BY r.created_at, r.id`;

function other(row: Row): Row {
  return {
    id: row.o_id,
    first_name: row.o_first_name,
    last_name: row.o_last_name,
    first_name_ar: row.o_first_name_ar,
    last_name_ar: row.o_last_name_ar,
    sex: row.o_sex,
    birth_date: row.o_birth_date,
    phone: row.o_phone,
    is_archived: row.o_is_archived,
  };
}

/**
 * The relations of a person, each with the other person's name. Rows are normally stored from both sides; a row that
 * exists only from the other side (written by an import, say) is read from there and marked `inferred`.
 */
export async function listRelations(db: Db, person: Row): Promise<Row[]> {
  const rows = await db.query(RELATION_SQL, [person.id]);
  const own = rows.filter((r) => r.person_id === person.id);
  const items = own.map((r) => ({ id: r.id, person_id: r.person_id, related_person_id: r.related_person_id, relation: r.relation, notes: r.notes, created_at: r.created_at, inferred: false, related_person: other(r) }));
  for (const r of rows.filter((x) => x.person_id !== person.id)) {
    const relation = inverseFor(r.relation, { sex: r.o_sex });
    if (own.some((x) => x.related_person_id === r.person_id && mirrorsOf(r.relation).includes(x.relation))) continue;
    items.push({ id: r.id, person_id: person.id, related_person_id: r.person_id, relation, notes: r.notes, created_at: r.created_at, inferred: true, related_person: other(r) });
  }
  return items;
}

/**
 * Records that `related` is the `relation` of `person`, from both sides, with its journal line.
 * null when this very link is already recorded. A mahram is a man: the Umrah rules that read this relation rely on it.
 */
export async function linkPersons(ctx: Ctx, person: Row, related: Row, relation: PersonRelation, notes: string | null | undefined, detail: Row = {}): Promise<{ row: Row; inverse: PersonRelation } | null> {
  if (related.id === person.id) throw ruleViolation('self_relation', 'A person cannot be related to themselves');
  if (relation === 'mahram' && related.sex === 'F') throw ruleViolation('mahram_must_be_male', 'A mahram is a man');
  const inverse = inverseFor(relation, person);
  const same = await ctx.db.maybeOne('SELECT id FROM person_relation WHERE person_id = $1 AND related_person_id = $2 AND relation = $3', [person.id, related.id, relation]);
  if (same) return null;

  const row = await ctx.db.insert('person_relation', { person_id: person.id, related_person_id: related.id, relation, notes });
  // The other side may already be there (the same link recorded under another name, like guardian and mahram).
  await ctx.db.exec(
    `INSERT INTO person_relation (agency_id, person_id, related_person_id, relation, notes) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (person_id, related_person_id, relation) DO NOTHING`,
    [ctx.agencyId, related.id, person.id, inverse, notes ?? null],
  );
  await ctx.audit('person.relation_added', 'person', person.id, `${personName(related)} → ${relation} of ${personName(person)}`, {
    related_person_id: related.id,
    relation,
    inverse_relation: inverse,
    ...detail,
  });
  return { row, inverse };
}

const relationCreate = z.strictObject({
  related_person_id: zId,
  relation: z.enum(PERSON_RELATIONS),
  notes: optText(500),
});

export function registerRelationRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/persons/:id/relations',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const items = await listRelations(ctx.db, await mustPerson(ctx.db, params.id));
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST',
    url: '/persons/:id/relations',
    permission: 'crm.write',
    params: zIdParams,
    body: relationCreate,
    handler: async (ctx, { params, body }) => {
      const person = await mustPerson(ctx.db, params.id);
      if (body.related_person_id === person.id) throw ruleViolation('self_relation', 'A person cannot be related to themselves');
      const related = await ctx.db.find('person', body.related_person_id);
      if (!related) throw notFound('Related person');
      const link = await linkPersons(ctx, person, related, body.relation, body.notes);
      if (!link) {
        const same = await ctx.db.one('SELECT id FROM person_relation WHERE person_id = $1 AND related_person_id = $2 AND relation = $3', [person.id, related.id, body.relation]);
        throw new AppError(409, 'duplicate', 'This relation is already recorded', { relation_id: same.id });
      }
      const items = await listRelations(ctx.db, person);
      return { ...(items.find((item) => item.id === link.row.id) as Row), inverse_relation: link.inverse };
    },
  });

  route(app, {
    method: 'DELETE',
    url: '/persons/:id/relations/:relationId',
    permission: 'crm.write',
    params: z.object({ id: zId, relationId: zId }),
    handler: async (ctx, { params }) => {
      await mustPerson(ctx.db, params.id);
      const row = await ctx.db.maybeOne('SELECT * FROM person_relation WHERE id = $1 AND (person_id = $2 OR related_person_id = $2)', [params.relationId, params.id]);
      if (!row) throw notFound('Relation');
      await ctx.db.remove('person_relation', row.id, 'Relation');
      // The other side goes with it, unless another relation between the same two people still stands on it.
      const remaining = await ctx.db.query<{ relation: PersonRelation }>('SELECT relation FROM person_relation WHERE person_id = $1 AND related_person_id = $2', [row.person_id, row.related_person_id]);
      const removed: PersonRelation[] = [];
      for (const mirror of mirrorsOf(row.relation)) {
        if (remaining.some((r) => mirrorsOf(r.relation).includes(mirror))) continue;
        const n = await ctx.db.exec('DELETE FROM person_relation WHERE person_id = $1 AND related_person_id = $2 AND relation = $3', [row.related_person_id, row.person_id, mirror]);
        if (n > 0) removed.push(mirror);
      }
      await ctx.audit('person.relation_removed', 'person', row.person_id, row.relation, { related_person_id: row.related_person_id, relation: row.relation, inverse_removed: removed });
      return { ok: true };
    },
  });
}
