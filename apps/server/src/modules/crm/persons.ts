// /persons: the people the agency deals with. A person is recorded once and travels many times, so creating one
// first looks for the same person under another spelling. A person is never deleted (bookings and receipts name them): they are archived.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { badRequest, conflict, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams, zListQuery, zQueryBool } from '../../core/http';
import { changedKeys, compactNumber, foldSearch, likeEscape, mustPerson, optText, personName, sqlFold, today, zCountry3, zDay, zName, zOptEmail, zOptNumber, zOptPhone } from './common';
import { DOCUMENT_ORDER, insertDocument, passportFields } from './documents';
import { assertNoDuplicate, findDuplicates } from './duplicates';
import { listRelations } from './relations';

const zBirthDate = zDay.refine((v) => v >= '1900-01-01' && v <= today(new Date()), 'A birth date is between 1900 and today');

const personFields = {
  civility: z.enum(['M', 'MME', 'MLLE', 'ENF']).nullish(),
  sex: z.enum(['M', 'F']).nullish(),
  first_name_ar: optText(100),
  last_name_ar: optText(100),
  birth_date: zBirthDate.nullish(),
  birth_place: optText(120),
  nationality: zCountry3.optional(),
  cin: zOptNumber,
  phone: zOptPhone,
  phone2: zOptPhone,
  whatsapp: zOptPhone,
  email: zOptEmail,
  address: optText(300),
  city: optText(100),
  profession: optText(120),
  emergency_name: optText(120),
  emergency_phone: zOptPhone,
  special_needs: optText(1000),
  notes: optText(2000),
  source: optText(60),
  marketing_consent: z.boolean().optional(),
  branch_id: zId.nullish(),
};

/** What describes a new person, wherever they are created from (the customers screen, or a lead that becomes a customer). */
export const newPersonFields = { first_name: zName, last_name: zName, ...personFields };

const personCreate = z.strictObject({
  ...newPersonFields,
  // The passport is usually in hand when the person is recorded: it is stored as their first document.
  passport: z.strictObject(passportFields).optional(),
  force: z.boolean().optional(),
});

const personPatch = z.strictObject({
  first_name: zName.optional(),
  last_name: zName.optional(),
  ...personFields,
  is_archived: z.boolean().optional(),
});

const SEX_OF_CIVILITY: Record<string, 'M' | 'F' | undefined> = { M: 'M', MME: 'F', MLLE: 'F' };

/** The sex a civility states ("Mme" is a woman), or undefined when it states none (a child). */
export function sexOfCivility(civility: string | null | undefined): 'M' | 'F' | undefined {
  return civility ? SEX_OF_CIVILITY[civility] : undefined;
}

/** "Mme" says the sex: it is filled in when missing, and a contradiction is refused (the rooming rules depend on it). */
function sexFor(civility: string | null | undefined, sex: string | null | undefined): string | null | undefined {
  const implied = civility ? SEX_OF_CIVILITY[civility] : undefined;
  if (!implied) return sex;
  if (sex && sex !== implied) throw ruleViolation('civility_sex_mismatch', 'The civility and the sex do not agree');
  return implied;
}

async function assertBranch(db: Db, branchId: string): Promise<void> {
  if (!(await db.maybeOne('SELECT 1 FROM branch WHERE id = $1', [branchId]))) throw notFound('Branch');
}

/**
 * Records a person after looking for the same person under another spelling: 409 `possible_duplicate` with the
 * candidates unless `force`. The one way a person is created, so every door applies the same checks.
 */
export async function createPerson(ctx: Ctx, fields: Row, options: { force: boolean; passport?: Row }): Promise<Row> {
  if (fields.branch_id) await assertBranch(ctx.db, fields.branch_id);
  const lookalikes = await assertNoDuplicate(ctx.db, { ...fields, passport_number: options.passport?.number }, options.force);
  return writePerson(ctx, fields, { passport: options.passport, detail: lookalikes.length > 0 ? { created_despite: lookalikes.map((c) => c.id) } : {} });
}

/**
 * Writes the person, their passport and the journal line. The caller has already looked for the same person under
 * another spelling: the form does it one person at a time (createPerson), an import for the whole list at once.
 */
export async function writePerson(ctx: Ctx, fields: Row, options: { passport?: Row; detail: Row }): Promise<Row> {
  const row = await ctx.db.insert('person', {
    ...fields,
    sex: sexFor(fields.civility, fields.sex),
    branch_id: fields.branch_id ?? ctx.user.branch_id,
    consent_at: fields.marketing_consent ? ctx.now : undefined,
    created_by: ctx.userId,
  });
  if (options.passport) await insertDocument(ctx, row, { kind: 'passport', is_primary: true, ...options.passport });
  await ctx.audit('person.created', 'person', row.id, personName(row), options.detail);
  return row;
}

const COUNTS_SQL = `
  SELECT (SELECT count(*)::int FROM booking b WHERE b.customer_person_id = $1) AS bookings_as_customer,
         (SELECT count(DISTINCT t.booking_id)::int FROM booking_traveller t WHERE t.person_id = $1) AS bookings_as_traveller,
         (SELECT count(*)::int FROM payment pay WHERE pay.payer_person_id = $1 AND pay.status = 'valid') AS payments,
         (SELECT count(*)::int FROM lead l WHERE l.person_id = $1) AS leads,
         (SELECT count(*)::int FROM attachment a WHERE a.entity_type = 'person' AND a.entity_id = $1) AS attachments`;

async function readPerson(ctx: Ctx, id: string): Promise<Row> {
  const person = await mustPerson(ctx.db, id);
  return {
    ...person,
    documents: await ctx.db.query(`SELECT * FROM person_document WHERE person_id = $1 ${DOCUMENT_ORDER}`, [id]),
    relations: await listRelations(ctx.db, person),
    counts: await ctx.db.one(COUNTS_SQL, [id]),
  };
}

const duplicatesQuery = z.object({
  first_name: z.string().trim().max(100).optional(),
  last_name: z.string().trim().max(100).optional(),
  birth_date: zDay.optional(),
  cin: z.string().trim().max(40).optional(),
  phone: z.string().trim().max(40).optional(),
  passport_number: z.string().trim().max(40).optional(),
  exclude_id: zId.optional(),
});

export function registerPersonRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/persons',
    permission: 'crm.read',
    query: zListQuery.extend({
      is_archived: zQueryBool.optional(),
      sex: z.enum(['M', 'F']).optional(),
      city: z.string().trim().max(100).optional(),
      nationality: zCountry3.optional(),
      source: z.string().trim().max(60).optional(),
      branch_id: zId.optional(),
      marketing_consent: zQueryBool.optional(),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      const add = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      let where = `WHERE p.is_archived = ${add(query.is_archived ?? false)}`;
      if (query.sex) where += ` AND p.sex = ${add(query.sex)}`;
      if (query.city) where += ` AND lower(p.city) = lower(${add(query.city)})`;
      if (query.nationality) where += ` AND p.nationality = ${add(query.nationality)}`;
      if (query.source) where += ` AND p.source = ${add(query.source)}`;
      if (query.branch_id) where += ` AND p.branch_id = ${add(query.branch_id)}`;
      if (query.marketing_consent !== undefined) where += ` AND p.marketing_consent = ${add(query.marketing_consent)}`;
      if (query.q) {
        // Every word must be found in the names, CIN, phone or e-mail…
        const words = foldSearch(query.q).split(/\s+/).filter(Boolean).slice(0, 8);
        const any = [words.map((w) => `${sqlFold('p.search_text')} LIKE ${add(`%${likeEscape(w)}%`)}`).join(' AND ')];
        // …or the whole of it is a CIN or a document number, typed with or without spaces…
        const compact = compactNumber(query.q);
        if (compact.length >= 3) {
          const like = add(`%${likeEscape(compact)}%`);
          any.push(`upper(regexp_replace(coalesce(p.cin, ''), '[\\s.-]', '', 'g')) LIKE ${like}`);
          any.push(`EXISTS (SELECT 1 FROM person_document d WHERE d.person_id = p.id AND upper(regexp_replace(coalesce(d.number, ''), '[\\s.-]', '', 'g')) LIKE ${like})`);
        }
        // …or a phone number, in whichever form it was typed: 0661…, +212 661… and 00212661… are the same digits.
        const digits = query.q.replace(/\D/g, '');
        if (/^[+\d\s().\-/]+$/.test(query.q) && digits.length >= 4) {
          const core = digits.replace(/^00/, '').replace(/^212/, '').replace(/^0/, '');
          if (core.length >= 3) any.push(`regexp_replace(concat_ws(' ', p.phone, p.phone2, p.whatsapp), '[^0-9 ]', '', 'g') LIKE ${add(`%${core}%`)}`);
        }
        where += ` AND (${any.map((clause) => `(${clause})`).join(' OR ')})`;
      }
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM person p ${where}`, params);
      const items = await ctx.db.query(`SELECT p.* FROM person p ${where} ORDER BY p.last_name, p.first_name, p.id LIMIT ${add(query.limit)} OFFSET ${add(query.offset)}`, params);
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/persons/duplicates',
    permission: 'crm.read',
    query: duplicatesQuery,
    handler: async (ctx, { query }) => {
      const candidates = await findDuplicates(ctx.db, query);
      return { candidates, total: candidates.length };
    },
  });

  route(app, {
    method: 'GET',
    url: '/persons/:id',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => readPerson(ctx, params.id),
  });

  route(app, {
    method: 'POST',
    url: '/persons',
    permission: 'crm.write',
    body: personCreate,
    handler: async (ctx, { body }) => {
      const { force, passport, ...fields } = body;
      const row = await createPerson(ctx, fields, { force: force === true, passport });
      return readPerson(ctx, row.id);
    },
  });

  route(app, {
    method: 'PATCH',
    url: '/persons/:id',
    permission: 'crm.write',
    params: zIdParams,
    body: personPatch,
    handler: async (ctx, { params, body }, { req }) => {
      const current = await mustPerson(ctx.db, params.id);
      // A change made offline names the copy it was made on (X-Base-Version: the record's updated_at then). When the
      // record moved since, nothing is overwritten: the device shows both versions and the person decides.
      const base = req.headers['x-base-version'];
      if (typeof base === 'string' && base !== '') {
        const baseAt = new Date(base);
        if (Number.isNaN(baseAt.getTime())) throw badRequest('X-Base-Version is not a date and time');
        const currentAt = new Date(current.updated_at as string | Date);
        if (Math.abs(currentAt.getTime() - baseAt.getTime()) >= 1) {
          throw conflict('This customer was changed by someone else since this copy was saved', { current_version: currentAt.toISOString() });
        }
      }
      const patch: Row = { ...body };
      if (body.civility !== undefined || body.sex !== undefined) {
        patch.sex = sexFor(body.civility === undefined ? current.civility : body.civility, body.sex === undefined ? current.sex : body.sex);
      }
      if (body.branch_id && body.branch_id !== current.branch_id) await assertBranch(ctx.db, body.branch_id);
      // The date of the consent follows the consent itself.
      if (body.marketing_consent !== undefined && body.marketing_consent !== current.marketing_consent) patch.consent_at = body.marketing_consent ? ctx.now : null;

      const changed = changedKeys(current, patch).filter((key) => key !== 'consent_at');
      const row = await ctx.db.update('person', params.id, patch, 'Person');
      if (changed.includes('is_archived')) await ctx.audit(row.is_archived ? 'person.archived' : 'person.restored', 'person', row.id, personName(row));
      const edited = changed.filter((key) => key !== 'is_archived');
      if (edited.length > 0) await ctx.audit('person.updated', 'person', row.id, personName(row), { changed: edited });
      return readPerson(ctx, row.id);
    },
  });
}
