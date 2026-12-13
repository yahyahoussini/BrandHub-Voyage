// /persons/:id/documents: the identity papers of a person (passport, CIN, vaccination…) and the passport validity check
// the booking, visa and rooming screens ask for.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERSON_DOCUMENT_KINDS } from '@voyage/shared';
import type { Row } from '../../core/db';
import { AppError, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams } from '../../core/http';
import { changedKeys, mustPerson, optText, personName, today, zCountry3, zDay, zOptNumber } from './common';

// The machine-readable zone: capitals, digits and "<". A passport has two lines of 44; cards have lines of 30 or 36.
const zMrzLine = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v == null ? v : v === '' ? null : v.replace(/\s/g, '').toUpperCase()))
  .refine((v) => v == null || /^[A-Z0-9<]{30,44}$/.test(v), 'Expected 30 to 44 characters among A-Z, 0-9 and <');

/** What can be said of a passport when a person is created with it; the document endpoints add the rest. */
export const passportFields = {
  number: zOptNumber,
  issuing_country: zCountry3.nullish(),
  issued_on: zDay.nullish(),
  expires_on: zDay.nullish(),
  surname_latin: optText(100),
  given_names_latin: optText(100),
  mrz_line1: zMrzLine,
  mrz_line2: zMrzLine,
};

const documentFields = {
  ...passportFields,
  is_primary: z.boolean().optional(),
  attachment_id: zId.nullish(),
  notes: optText(1000),
};

const documentCreate = z.strictObject({ kind: z.enum(PERSON_DOCUMENT_KINDS), ...documentFields });
const documentPatch = z.strictObject({ kind: z.enum(PERSON_DOCUMENT_KINDS).optional(), ...documentFields });
const docParams = z.object({ id: zId, docId: zId });

/** Passports first, the main one of each kind first, then the one that expires last. */
export const DOCUMENT_ORDER = `ORDER BY (kind = 'passport') DESC, kind, is_primary DESC, expires_on DESC NULLS LAST, created_at DESC, id`;

/** The rules a document must meet whatever the way it is written (created, patched, or created with the person). */
function assertDocumentRules(doc: Row): void {
  if (doc.kind === 'passport') {
    if (!doc.number || !doc.expires_on) throw ruleViolation('passport_incomplete', 'A passport needs its number and its expiry date');
    for (const line of [doc.mrz_line1, doc.mrz_line2]) {
      if (line && line.length !== 44) throw ruleViolation('bad_mrz', 'Each line of a passport MRZ has 44 characters');
    }
  }
  if (doc.issued_on && doc.expires_on && doc.expires_on <= doc.issued_on) throw ruleViolation('bad_dates', 'A document expires after it is issued');
}

/** The scan named by a document is a file uploaded for that person or for that document, never someone else's. */
async function assertAttachment(ctx: Ctx, attachmentId: string, personId: string, documentId: string | null): Promise<void> {
  const file = await ctx.db.maybeOne('SELECT entity_type, entity_id FROM attachment WHERE id = $1', [attachmentId]);
  const ofPerson = file?.entity_type === 'person' && file.entity_id === personId;
  const ofDocument = documentId !== null && file?.entity_type === 'person_document' && file.entity_id === documentId;
  if (!ofPerson && !ofDocument) throw ruleViolation('bad_attachment', 'The scan must be a file uploaded for this person or this document');
}

async function assertNotRecordedTwice(ctx: Ctx, personId: string, kind: string, number: string | null | undefined, exceptId: string | null): Promise<void> {
  if (!number) return;
  const twin = await ctx.db.maybeOne('SELECT id FROM person_document WHERE person_id = $1 AND kind = $2 AND upper(number) = $3 AND ($4::uuid IS NULL OR id <> $4)', [personId, kind, number, exceptId]);
  if (twin) throw new AppError(409, 'duplicate', 'This document is already recorded for this person', { document_id: twin.id });
}

/** One main document per kind and person. */
async function demoteOthers(ctx: Ctx, personId: string, kind: string, keepId: string): Promise<void> {
  await ctx.db.exec('UPDATE person_document SET is_primary = false WHERE person_id = $1 AND kind = $2 AND id <> $3 AND is_primary', [personId, kind, keepId]);
}

export async function insertDocument(ctx: Ctx, person: Row, fields: Row): Promise<Row> {
  assertDocumentRules(fields);
  if (fields.attachment_id) await assertAttachment(ctx, fields.attachment_id, person.id, null);
  await assertNotRecordedTwice(ctx, person.id, fields.kind, fields.number, null);
  const row = await ctx.db.insert('person_document', { ...fields, person_id: person.id });
  if (row.is_primary) await demoteOthers(ctx, person.id, row.kind, row.id);
  await ctx.audit('person.document_added', 'person_document', row.id, `${personName(person)} · ${row.kind}${row.number ? ` ${row.number}` : ''}`, { person_id: person.id, kind: row.kind });
  return row;
}

async function mustDocument(ctx: Ctx, personId: string, docId: string): Promise<Row> {
  await mustPerson(ctx.db, personId);
  const row = await ctx.db.maybeOne('SELECT * FROM person_document WHERE id = $1 AND person_id = $2', [docId, personId]);
  if (!row) throw notFound('Document');
  return row;
}

const passportCheckQuery = z.object({
  on: zDay.optional(),
  months: z.coerce.number().int().min(0).max(120).optional(),
});

export function registerDocumentRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'GET',
    url: '/persons/:id/documents',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      await mustPerson(ctx.db, params.id);
      const items = await ctx.db.query(`SELECT * FROM person_document WHERE person_id = $1 ${DOCUMENT_ORDER}`, [params.id]);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'POST',
    url: '/persons/:id/documents',
    permission: 'crm.write',
    params: zIdParams,
    body: documentCreate,
    handler: async (ctx, { params, body }) => insertDocument(ctx, await mustPerson(ctx.db, params.id), body),
  });

  route(app, {
    method: 'PATCH',
    url: '/persons/:id/documents/:docId',
    permission: 'crm.write',
    params: docParams,
    body: documentPatch,
    handler: async (ctx, { params, body }) => {
      const current = await mustDocument(ctx, params.id, params.docId);
      const sent = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
      const merged = { ...current, ...sent };
      assertDocumentRules(merged);
      if (body.attachment_id && body.attachment_id !== current.attachment_id) await assertAttachment(ctx, body.attachment_id, params.id, current.id);
      if (merged.number !== current.number || merged.kind !== current.kind) await assertNotRecordedTwice(ctx, params.id, merged.kind, merged.number, current.id);
      const row = await ctx.db.update('person_document', current.id, sent, 'Document');
      if (row.is_primary) await demoteOthers(ctx, params.id, row.kind, row.id);
      const changed = changedKeys(current, sent);
      if (changed.length > 0) await ctx.audit('person.document_updated', 'person_document', row.id, `${row.kind}${row.number ? ` ${row.number}` : ''}`, { person_id: params.id, changed });
      return row;
    },
  });

  route(app, {
    method: 'DELETE',
    url: '/persons/:id/documents/:docId',
    permission: 'crm.write',
    params: docParams,
    handler: async (ctx, { params }) => {
      const doc = await mustDocument(ctx, params.id, params.docId);
      // Files uploaded for the document itself would be left without an owner: they are removed first, through /attachments.
      const files = await ctx.db.scalar<number>(`SELECT count(*)::int FROM attachment WHERE entity_type = 'person_document' AND entity_id = $1`, [doc.id]);
      if (files) throw ruleViolation('document_has_files', 'Delete the files attached to this document first', { files });
      // A document a visa file or a document check points at is refused by the database: 409 still_referenced.
      await ctx.db.remove('person_document', doc.id, 'Document');
      await ctx.audit('person.document_deleted', 'person_document', doc.id, `${doc.kind}${doc.number ? ` ${doc.number}` : ''}`, { person_id: params.id, kind: doc.kind });
      return { ok: true };
    },
  });

  route(app, {
    method: 'GET',
    url: '/persons/:id/passport-check',
    permission: 'crm.read',
    params: zIdParams,
    query: passportCheckQuery,
    handler: async (ctx, { params, query }) => {
      await mustPerson(ctx.db, params.id);
      const on = query.on ?? today(ctx.now);
      const months = query.months ?? ctx.settings.passport_min_validity_months;
      // The newest passport is the one that expires last.
      const passport = await ctx.db.maybeOne(`SELECT * FROM person_document WHERE person_id = $1 AND kind = 'passport' ORDER BY expires_on DESC NULLS LAST, created_at DESC, id LIMIT 1`, [params.id]);
      // The calendar arithmetic is the database's (31 January + 1 month = end of February).
      const requiredUntil = (await ctx.db.scalar<string>('SELECT ($1::date + make_interval(months => $2::int))::date', [on, months])) as string;
      const expiresOn: string | null = passport?.expires_on ?? null;
      let reason: 'no_passport' | 'no_expiry_date' | 'expired' | 'expires_too_soon' | null = null;
      if (!passport) reason = 'no_passport';
      else if (!expiresOn) reason = 'no_expiry_date';
      else if (expiresOn < on) reason = 'expired';
      else if (expiresOn < requiredUntil) reason = 'expires_too_soon';
      return { ok: reason === null, passport, expires_on: expiresOn, reason, on, months, required_until: requiredUntil };
    },
  });
}
