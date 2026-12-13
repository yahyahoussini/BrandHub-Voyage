// Module "files": scans and documents attached to a record (a passport scan on a person, a receipt on an expense…).
// The bytes live on disk under config.dataDir, one folder per agency; the database keeps the description.
// Endpoints and rule codes are listed in README.md beside this file.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Permission } from '@voyage/shared';
import { loadConfig } from '../../core/config';
import type { Row } from '../../core/db';
import { AppError, badRequest, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, RawResponse, route, zId, zIdParams } from '../../core/http';

const MAX_BYTES = 10 * 1024 * 1024;

interface EntityRule {
  /** The table that holds the record a file is attached to. */
  table: string;
  /** What the record is called in a "not found" answer. */
  label: string;
  read: Permission;
  write: Permission;
  /** The record belongs to a branch: a user limited to some branches reaches only theirs. */
  branchScoped: boolean;
}

// The one place that says which records take attachments and which right opens them.
const ENTITY_RULES = {
  person: { table: 'person', label: 'Person', read: 'crm.read', write: 'crm.write', branchScoped: false },
  person_document: { table: 'person_document', label: 'Document', read: 'crm.read', write: 'crm.write', branchScoped: false },
  booking: { table: 'booking', label: 'Booking', read: 'bookings.read', write: 'bookings.write', branchScoped: true },
  departure: { table: 'departure', label: 'Departure', read: 'departures.read', write: 'departures.write', branchScoped: true },
  supplier: { table: 'supplier', label: 'Supplier', read: 'catalogue.read', write: 'catalogue.write', branchScoped: false },
  supplier_invoice: { table: 'supplier_invoice', label: 'Supplier invoice', read: 'finance.read', write: 'finance.write', branchScoped: false },
  expense: { table: 'expense', label: 'Expense', read: 'finance.read', write: 'finance.write', branchScoped: true },
  payment: { table: 'payment', label: 'Payment', read: 'payments.read', write: 'payments.collect', branchScoped: true },
  incident: { table: 'incident', label: 'Incident', read: 'quality.read', write: 'quality.write', branchScoped: false },
  // No right is called "settings.read": the agency's own papers are for those who manage it. Its logo is the exception (see mayRead).
  agency: { table: 'agency', label: 'Agency', read: 'settings.manage', write: 'settings.manage', branchScoped: false },
} as const satisfies Record<string, EntityRule>;

type EntityType = keyof typeof ENTITY_RULES;
const ENTITY_TYPES = Object.keys(ENTITY_RULES) as [EntityType, ...EntityType[]];

function ruleFor(entityType: string): EntityRule | null {
  return Object.hasOwn(ENTITY_RULES, entityType) ? ENTITY_RULES[entityType as EntityType] : null;
}

interface FileType {
  mime: string;
  /** The extension given to a file that arrives without a fitting one. */
  ext: string;
  /** The extensions a name may carry for this type. */
  accepted: string[];
}

const PDF: FileType = { mime: 'application/pdf', ext: 'pdf', accepted: ['pdf'] };
const JPEG: FileType = { mime: 'image/jpeg', ext: 'jpg', accepted: ['jpg', 'jpeg'] };
const PNG: FileType = { mime: 'image/png', ext: 'png', accepted: ['png'] };
const WEBP: FileType = { mime: 'image/webp', ext: 'webp', accepted: ['webp'] };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** What the file really is, read from its first bytes. The Content-Type header and the file name are only claims. */
function sniff(bytes: Buffer): FileType | null {
  if (bytes.length >= 5 && bytes.toString('latin1', 0, 5) === '%PDF-') return PDF;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return JPEG;
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return PNG;
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return WEBP;
  return null;
}

/**
 * The name is kept to show and to download under; it never names anything on disk.
 * It ends with the extension of what the file really is, so "photo.png" holding a PDF is offered as "photo.png.pdf".
 */
function cleanFileName(raw: string | undefined, kind: string, type: FileType): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned === '' || /^\.+$/.test(cleaned)) return `${kind}.${type.ext}`;
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot + 1).toLowerCase() : '';
  return type.accepted.includes(ext) ? cleaned : `${cleaned}.${type.ext}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where a file lives, relative to the data folder. Built from the two ids only, never from anything a client sent. */
function storageKey(agencyId: string, attachmentId: string): string {
  if (!UUID.test(agencyId) || !UUID.test(attachmentId)) throw new Error('Storage keys are built from ids only');
  return `${agencyId.toLowerCase()}/${attachmentId.toLowerCase()}`;
}

function diskPath(agencyId: string, attachmentId: string): string {
  return path.join(loadConfig().dataDir, ...storageKey(agencyId, attachmentId).split('/'));
}

/**
 * Where the record a file hangs on stands for this caller: `reachable`, `elsewhere` (it belongs to a branch the caller
 * does not work in) or `gone` (no such record in this agency; row-level security hides every other agency's).
 */
async function entityState(ctx: Ctx, rule: EntityRule, entityId: string): Promise<'reachable' | 'elsewhere' | 'gone'> {
  const row = await ctx.db.maybeOne(`SELECT ${rule.branchScoped ? 'branch_id' : 'NULL::uuid AS branch_id'} FROM ${rule.table} WHERE id = $1`, [entityId]);
  if (!row) return 'gone';
  if (ctx.branchIds && row.branch_id && !ctx.branchIds.includes(row.branch_id)) return 'elsewhere';
  return 'reachable';
}

async function assertEntityReachable(ctx: Ctx, rule: EntityRule, entityId: string): Promise<void> {
  if ((await entityState(ctx, rule, entityId)) !== 'reachable') throw notFound(rule.label);
}

/** The logo is printed on every receipt and contract, so whoever is signed in may fetch it, whatever their role. */
async function logoId(ctx: Ctx): Promise<string | null> {
  return ctx.db.scalar<string>('SELECT logo_attachment_id FROM agency WHERE id = $1', [ctx.agencyId]);
}

async function mayRead(ctx: Ctx, rule: EntityRule, row: Row): Promise<boolean> {
  if (ctx.can(rule.read)) return true;
  return row.entity_type === 'agency' && row.id === (await logoId(ctx));
}

const ATTACHMENT_SQL = `
  SELECT a.id, a.agency_id, a.entity_type, a.entity_id, a.kind, a.file_name, a.mime_type, a.size_bytes, a.sha256, a.uploaded_by, a.created_at,
         u.full_name AS uploaded_by_name
  FROM attachment a LEFT JOIN app_user u ON u.id = a.uploaded_by`;

const zEntityType = z.enum(ENTITY_TYPES);
const zKind = z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Expected a short lower-case word, e.g. passport_scan');

/** `agency` needs no id (there is only one); every other type does. */
function entityIdOf(ctx: Ctx, entityType: EntityType, given: string | undefined): string {
  if (entityType === 'agency') {
    if (given && given !== ctx.agencyId) throw notFound('Agency');
    return ctx.agencyId;
  }
  if (!given) throw badRequest('entity_id is required');
  return given;
}

const unsupported = () => ruleViolation('unsupported_file', 'Only PDF, JPEG, PNG and WebP files are accepted, sent as the raw request body');

export default async function filesModule(app: FastifyInstance): Promise<void> {
  // Fastify refuses an oversized or oddly typed body before any handler runs. Give those two refusals a stable code,
  // and hand everything else to the server's own error handler.
  app.setErrorHandler((err: { code?: string }) => {
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') throw new AppError(413, 'file_too_large', 'The file is larger than 10 MB', { max_bytes: MAX_BYTES });
    if (err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') throw unsupported();
    throw err;
  });

  route(app, {
    method: 'POST',
    url: '/attachments',
    permission: null,
    bodyLimit: MAX_BYTES,
    query: z.object({
      entity_type: zEntityType,
      entity_id: zId.optional(),
      kind: zKind.optional(),
      file_name: z.string().trim().min(1).max(200).optional(),
    }),
    handler: async (ctx, { query }, { req }) => {
      const rule = ENTITY_RULES[query.entity_type];
      ctx.require(rule.write);
      const entityId = entityIdOf(ctx, query.entity_type, query.entity_id);
      await assertEntityReachable(ctx, rule, entityId);

      // Anything but a Buffer was read by another parser (JSON, text): it is not one of the accepted files.
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes)) throw unsupported();
      if (bytes.length === 0) throw ruleViolation('empty_file', 'The file is empty');
      const type = sniff(bytes);
      if (!type) throw unsupported();

      const id = randomUUID();
      const kind = query.kind ?? 'file';
      const row = await ctx.db.insert('attachment', {
        id,
        entity_type: query.entity_type,
        entity_id: entityId,
        kind,
        file_name: cleanFileName(query.file_name, kind, type),
        mime_type: type.mime,
        size_bytes: bytes.length,
        storage_key: storageKey(ctx.agencyId, id),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        uploaded_by: ctx.userId,
      });
      await ctx.audit('attachment.uploaded', 'attachment', id, row.file_name, { entity_type: query.entity_type, entity_id: entityId, kind, size_bytes: bytes.length });

      // Written last, and under a temporary name first: a failure leaves no row (the transaction rolls back) and no half file.
      const target = diskPath(ctx.agencyId, id);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(`${target}.part`, bytes, { mode: 0o600 });
      await fs.rename(`${target}.part`, target);

      return ctx.db.one(`${ATTACHMENT_SQL} WHERE a.id = $1`, [id], 'Attachment');
    },
  });

  route(app, {
    method: 'GET',
    url: '/attachments',
    permission: null,
    query: z.object({ entity_type: zEntityType, entity_id: zId.optional(), kind: zKind.optional() }),
    handler: async (ctx, { query }) => {
      const rule = ENTITY_RULES[query.entity_type];
      // Without the right, the only thing to see is the agency's logo.
      const logoOnly = !ctx.can(rule.read);
      if (logoOnly && query.entity_type !== 'agency') ctx.require(rule.read);
      const entityId = entityIdOf(ctx, query.entity_type, query.entity_id);
      await assertEntityReachable(ctx, rule, entityId);
      const params: unknown[] = [query.entity_type, entityId];
      let where = 'WHERE a.entity_type = $1 AND a.entity_id = $2';
      if (query.kind) {
        params.push(query.kind);
        where += ` AND a.kind = $${params.length}`;
      }
      if (logoOnly) {
        params.push(await logoId(ctx));
        where += ` AND a.id = $${params.length}`;
      }
      const items = await ctx.db.query(`${ATTACHMENT_SQL} ${where} ORDER BY a.created_at DESC, a.id`, params);
      return { items, total: items.length };
    },
  });

  route(app, {
    method: 'GET',
    url: '/attachments/:id/download',
    permission: null,
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const row = await ctx.db.get('attachment', params.id, 'Attachment');
      const rule = ruleFor(row.entity_type);
      if (!rule || !row.entity_id) throw notFound('Attachment');
      if (!(await mayRead(ctx, rule, row))) ctx.require(rule.read);
      await assertEntityReachable(ctx, rule, row.entity_id);
      let bytes: Buffer;
      try {
        bytes = await fs.readFile(diskPath(row.agency_id, row.id));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw notFound('File');
        throw err;
      }
      return new RawResponse(row.mime_type, bytes, row.file_name);
    },
  });

  route(app, {
    method: 'DELETE',
    url: '/attachments/:id',
    permission: null,
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const row = await ctx.db.get('attachment', params.id, 'Attachment');
      const rule = ruleFor(row.entity_type);
      if (!rule || !row.entity_id) throw notFound('Attachment');
      ctx.require(rule.write);
      // A file whose record was deleted since can still be removed: it would otherwise stay on disk for ever.
      if ((await entityState(ctx, rule, row.entity_id)) === 'elsewhere') throw notFound(rule.label);

      // The logo is the one reference the database does not guard with a foreign key.
      if (row.entity_type === 'agency') await ctx.db.exec('UPDATE agency SET logo_attachment_id = NULL WHERE id = $1 AND logo_attachment_id = $2', [ctx.agencyId, row.id]);
      // A file still named by a record (a passport's scan, an expense's receipt) is refused by the database: 409 still_referenced.
      await ctx.db.remove('attachment', row.id, 'Attachment');
      await ctx.audit('attachment.deleted', 'attachment', row.id, row.file_name, { entity_type: row.entity_type, entity_id: row.entity_id, kind: row.kind, sha256: row.sha256 });
      await fs.rm(diskPath(row.agency_id, row.id), { force: true });
      return { ok: true };
    },
  });
}
