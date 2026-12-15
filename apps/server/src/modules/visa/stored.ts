// The files the visa module keeps itself: the e-visa of a case and the insurance certificate of a traveller.
// They are rows of the shared `attachment` table, written to disk through domain/file-store like every other file,
// but under record types the files module does not serve (`visa_case`, `travel_insurance`): this module checks the
// rights and the branch, so a file is reached only through the record it belongs to.
// The type of a file is read from its first bytes, as the files module does (repeated here: a module never imports another's files).
import { createHash, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import type { Row } from '../../core/db';
import { ruleViolation } from '../../core/errors';
import type { Ctx } from '../../core/http';
import { removeStoredFile, storageKey, writeStoredFile } from '../../domain/file-store';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface FileType {
  mime: string;
  ext: string;
  accepted: string[];
}

const PDF: FileType = { mime: 'application/pdf', ext: 'pdf', accepted: ['pdf'] };
const JPEG: FileType = { mime: 'image/jpeg', ext: 'jpg', accepted: ['jpg', 'jpeg'] };
const PNG: FileType = { mime: 'image/png', ext: 'png', accepted: ['png'] };
const WEBP: FileType = { mime: 'image/webp', ext: 'webp', accepted: ['webp'] };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** What the file really is, read from its first bytes. The Content-Type header and the file name are only claims. */
export function sniff(bytes: Buffer): FileType | null {
  if (bytes.length >= 5 && bytes.toString('latin1', 0, 5) === '%PDF-') return PDF;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return JPEG;
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return PNG;
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return WEBP;
  return null;
}

/** The name kept to show and download under; it ends with the extension of what the file really is. */
export function cleanFileName(raw: string | undefined, kind: string, type: FileType): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  if (cleaned === '' || /^\.+$/.test(cleaned)) return `${kind}.${type.ext}`;
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot + 1).toLowerCase() : '';
  return type.accepted.includes(ext) ? cleaned : `${cleaned}.${type.ext}`;
}

/** The body of an upload, checked: a PDF, JPEG, PNG or WebP that is not empty. */
export function uploadedFile(body: unknown): { bytes: Buffer; type: FileType } {
  if (!Buffer.isBuffer(body)) throw ruleViolation('unsupported_file', 'Send a PDF, JPEG, PNG or WebP file');
  if (body.length === 0) throw ruleViolation('empty_file', 'The file is empty');
  const type = sniff(body);
  if (!type) throw ruleViolation('unsupported_file', 'Send a PDF, JPEG, PNG or WebP file');
  return { bytes: body, type };
}

/**
 * Writes the attachment row, then the file on disk (under a temporary name first). A failure leaves no row
 * (the request's transaction rolls back) and no half file.
 */
export async function storeFile(ctx: Ctx, entityType: 'visa_case' | 'travel_insurance', entityId: string, kind: string, fileName: string | undefined, bytes: Buffer, type: FileType): Promise<Row> {
  const id = randomUUID();
  const row = await ctx.db.insert('attachment', {
    id,
    entity_type: entityType,
    entity_id: entityId,
    kind,
    file_name: cleanFileName(fileName, kind, type),
    mime_type: type.mime,
    size_bytes: bytes.length,
    storage_key: storageKey(ctx.agencyId, id),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uploaded_by: ctx.userId,
  });
  await writeStoredFile(ctx.agencyId, id, bytes);
  return row;
}

/** Removes an attachment row and its file. The row goes first: if the request fails after, the file is still there. */
export async function dropFile(ctx: Ctx, attachmentId: string): Promise<Row | null> {
  const row = await ctx.db.maybeOne('DELETE FROM attachment WHERE id = $1 RETURNING id, agency_id, file_name, sha256', [attachmentId]);
  if (row) await removeStoredFile(row.agency_id, row.id);
  return row;
}

/** A file as the visa answers describe it (never its place on disk). */
export function fileOut(row: Row | null | undefined, prefix = 'file_'): { attachment_id: string; file_name: string; mime_type: string; size_bytes: number; uploaded_at: Date } | null {
  if (!row || !row[`${prefix}id`]) return null;
  return {
    attachment_id: row[`${prefix}id`],
    file_name: row[`${prefix}name`],
    mime_type: row[`${prefix}mime`],
    size_bytes: Number(row[`${prefix}size`]),
    uploaded_at: row[`${prefix}at`],
  };
}

/** A name safe in a zip and on any disk: Latin letters, digits, dot, dash. */
export function safeName(...parts: (string | null | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join('-')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

/**
 * A zip archive with the files stored as they are (no compression: PDFs and pictures are compressed already).
 * Names are plain ASCII, so every unzip tool reads them the same way.
 */
export function zipStore(files: { name: string; bytes: Buffer; at: Date }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'ascii');
    const crc = crc32(file.bytes) >>> 0;
    const d = file.at;
    const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
    const date = ((Math.max(d.getUTCFullYear(), 1980) - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.bytes.length, 18);
    local.writeUInt32LE(file.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(file.bytes.length, 20);
    central.writeUInt32LE(file.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, file.bytes);
    centrals.push(central, name);
    offset += local.length + name.length + file.bytes.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, end]);
}
