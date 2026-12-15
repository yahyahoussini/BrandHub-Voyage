// The e-visa: the file the issuer sends once a visa is granted (the Umrah visa is only this file). One per visa case.
// Kept one by one, or dropped in bulk on a departure: each file is matched to its traveller by the passport number
// found in its name, or in the text of the PDF when the PDF holds its text plainly. Nothing is guessed: a file that
// names no passport of the group, or several, is handed back for a person to place.
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { type Ctx, RawResponse, route, zIdParams } from '../../core/http';
import { agencyToday } from '../../domain/clock';
import { readStoredFile } from '../../domain/file-store';
import { applyAlerts } from './alerts';
import { CASE_SELECT, caseOut, loadCase } from './cases';
import { displayName, isLiveTraveller, loadDeparture } from './shared';
import { dropFile, MAX_FILE_BYTES, safeName, storeFile, type FileType, uploadedFile, zipStore } from './stored';
import { VISA_KINDS } from './sync';

/** A visa is granted or about to be: the only states in which its file can arrive. */
const EVISA_STATUSES = ['submitted', 'approved'];

const uploadQuery = z.object({ file_name: z.string().trim().min(1).max(200).optional() });
const matchQuery = uploadQuery.extend({ kind: z.enum(VISA_KINDS).optional() });

/** Letters and digits only, in capitals: "ab 123-4567" and "AB1234567" are the same passport. */
export function passportKey(value: string | null | undefined): string {
  return (value ?? '').normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const MIN_PASSPORT_KEY = 5;
const MAX_STREAMS = 400;
const MAX_INFLATED = 30 * 1024 * 1024;

/**
 * The text a PDF shows, as far as it can be read without a PDF library: the file itself and every compressed stream
 * opened, each read twice (as written, and with only the strings between brackets joined, since a number is often
 * written in pieces). Text drawn with an embedded font's own codes cannot be read this way; such a file is placed by
 * its name or by hand.
 */
export function pdfText(bytes: Buffer): string[] {
  const chunks: string[] = [bytes.toString('latin1')];
  const raw = chunks[0] as string;
  let inflated = 0;
  let from = 0;
  for (let n = 0; n < MAX_STREAMS; n += 1) {
    const at = raw.indexOf('stream', from);
    if (at < 0) break;
    from = at + 6;
    if (raw.slice(at - 3, at) === 'end') continue;
    let start = at + 6;
    if (raw[start] === '\r') start += 1;
    if (raw[start] === '\n') start += 1;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    from = end + 9;
    try {
      const text = inflateSync(bytes.subarray(start, end), { maxOutputLength: 8 * 1024 * 1024 }).toString('latin1');
      inflated += text.length;
      chunks.push(text);
      if (inflated > MAX_INFLATED) break;
    } catch {
      // Not a compressed stream (a picture, a font): nothing to read in it.
    }
  }
  const strings = chunks.map((chunk) => (chunk.match(/\(((?:\\.|[^\\)])*)\)/g) ?? []).map((s) => s.slice(1, -1)).join(''));
  return [...chunks, ...strings].map((chunk) => passportKey(chunk));
}

interface Candidate {
  id: string;
  key: string;
}

/** The cases whose passport the file names: by its name first, then by its text. */
export function matchFile(fileName: string | undefined, bytes: Buffer, type: FileType, candidates: Candidate[]): { by: 'file_name' | 'content' | null; ids: string[] } {
  const usable = candidates.filter((c) => c.key.length >= MIN_PASSPORT_KEY);
  const name = passportKey(fileName);
  const byName = [...new Set(usable.filter((c) => name.includes(c.key)).map((c) => c.id))];
  if (byName.length > 0) return { by: 'file_name', ids: byName };
  if (type.mime !== 'application/pdf') return { by: null, ids: [] };
  const texts = pdfText(bytes);
  const byText = [...new Set(usable.filter((c) => texts.some((text) => text.includes(c.key))).map((c) => c.id))];
  return byText.length > 0 ? { by: 'content', ids: byText } : { by: null, ids: [] };
}

function assertMayHoldEvisa(c: Row): void {
  if (c.status === 'cancelled') throw ruleViolation('case_closed', 'A cancelled visa case keeps no new file. Reopen it first.', { visa_case_id: c.id });
  if (!EVISA_STATUSES.includes(c.status)) {
    throw ruleViolation('evisa_not_expected', `${displayName(c)}: an e-visa is kept once the request is submitted or the visa granted (the case is ${c.status}).`, { visa_case_id: c.id, status: c.status });
  }
  if (!isLiveTraveller(c.traveller_status, c.booking_status)) throw ruleViolation('not_travelling', `${displayName(c)} no longer travels.`, { visa_case_id: c.id });
}

/** Keeps the file on the case; the file it replaces goes. */
async function attach(ctx: Ctx, c: Row, fileName: string | undefined, bytes: Buffer, type: FileType, matchedBy: string | null): Promise<void> {
  const before = c.evisa_attachment_id ? await ctx.db.maybeOne('SELECT id, sha256, file_name FROM attachment WHERE id = $1', [c.evisa_attachment_id]) : null;
  const row = await storeFile(ctx, 'visa_case', c.id, 'evisa', fileName, bytes, type);
  await ctx.db.update('visa_case', c.id, { evisa_attachment_id: row.id }, 'Visa case');
  if (before) await dropFile(ctx, before.id);
  await ctx.audit('visa_case.evisa_attached', 'visa_case', c.id, `E-visa de ${displayName(c)} (${c.booking_ref}) : ${row.file_name}`, {
    attachment_id: row.id,
    file_name: row.file_name,
    sha256: row.sha256,
    size_bytes: row.size_bytes,
    matched_by: matchedBy,
    replaced: before ? { file_name: before.file_name, sha256: before.sha256 } : null,
  });
}

async function fresh(ctx: Ctx, id: string) {
  const today = await agencyToday(ctx.db, ctx.agencyId);
  const c = await loadCase(ctx, id);
  await applyAlerts(ctx, [c], today);
  return caseOut(c, today);
}

const EXTENSION: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function registerEvisaRoutes(app: FastifyInstance): void {
  route(app, {
    method: 'POST', url: '/visa-cases/:id/evisa', permission: 'visa.write', params: zIdParams, query: uploadQuery, bodyLimit: MAX_FILE_BYTES,
    handler: async (ctx, { params, query }, { req }) => {
      const { bytes, type } = uploadedFile(req.body);
      const c = await loadCase(ctx, params.id, true);
      assertMayHoldEvisa(c);
      await attach(ctx, c, query.file_name, bytes, type, null);
      return fresh(ctx, c.id);
    },
  });

  route(app, {
    method: 'GET', url: '/visa-cases/:id/evisa', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const c = await loadCase(ctx, params.id);
      if (!c.evisa_file_id) throw notFound('E-visa');
      const bytes = await readStoredFile(ctx.agencyId, c.evisa_file_id);
      if (!bytes) throw notFound('File');
      return new RawResponse(c.evisa_file_mime, bytes, c.evisa_file_name);
    },
  });

  route(app, {
    method: 'DELETE', url: '/visa-cases/:id/evisa', permission: 'visa.write', params: zIdParams,
    handler: async (ctx, { params }) => {
      const c = await loadCase(ctx, params.id, true);
      if (!c.evisa_attachment_id) throw notFound('E-visa');
      await ctx.db.update('visa_case', c.id, { evisa_attachment_id: null }, 'Visa case');
      const gone = await dropFile(ctx, c.evisa_attachment_id);
      await ctx.audit('visa_case.evisa_removed', 'visa_case', c.id, `E-visa de ${displayName(c)} (${c.booking_ref}) retiré : ${gone?.file_name ?? ''}`, {
        file_name: gone?.file_name ?? null,
        sha256: gone?.sha256 ?? null,
      });
      return fresh(ctx, c.id);
    },
  });

  // One file of a bulk drop. The screen sends the files one after the other and keeps those handed back.
  route(app, {
    method: 'POST', url: '/departures/:id/visas/evisa-match', permission: 'visa.write', params: zIdParams, query: matchQuery, bodyLimit: MAX_FILE_BYTES,
    handler: async (ctx, { params, query }, { req }) => {
      const { bytes, type } = uploadedFile(req.body);
      const departure = await loadDeparture(ctx, params.id);
      const cases = await ctx.db.query(
        `${CASE_SELECT} WHERE vc.departure_id = $1 AND vc.status <> 'cancelled' AND ($2::text IS NULL OR vc.kind = $2)
         ORDER BY p.last_name, p.first_name, vc.kind, vc.id`,
        [departure.id, query.kind ?? null],
      );
      const match = matchFile(query.file_name, bytes, type, cases.map((c) => ({ id: c.id, key: passportKey(c.passport_no) })));
      const today = await agencyToday(ctx.db, ctx.agencyId);
      if (match.ids.length !== 1) {
        const found = cases.filter((c) => match.ids.includes(c.id));
        return {
          status: match.ids.length === 0 ? 'unmatched' : 'ambiguous',
          matched_by: match.by,
          case: null,
          candidates: found.map((c) => ({ visa_case_id: c.id, traveller: displayName(c), passport_no: c.passport_no, kind: c.kind })),
        };
      }
      const c = await loadCase(ctx, match.ids[0] as string, true);
      const sha = createHash('sha256').update(bytes).digest('hex');
      if (c.evisa_file_id) {
        const stored = await ctx.db.scalar<string>('SELECT sha256 FROM attachment WHERE id = $1', [c.evisa_file_id]);
        // The same file sent twice changes nothing; another file over a kept one waits for a person to say "replace".
        return { status: stored === sha ? 'already_attached' : 'already_has_evisa', matched_by: match.by, case: caseOut(c, today), candidates: [] };
      }
      try {
        assertMayHoldEvisa(c);
      } catch (err) {
        return { status: 'not_expected', matched_by: match.by, case: caseOut(c, today), candidates: [], reason: (err as { code?: string }).code ?? null };
      }
      await attach(ctx, c, query.file_name, bytes, type, match.by);
      return { status: 'attached', matched_by: match.by, case: await fresh(ctx, c.id), candidates: [] };
    },
  });

  // Every e-visa of the group in one download, named so they print in the order of the list.
  route(app, {
    method: 'GET', url: '/departures/:id/visas/evisas.zip', permission: 'visa.read', params: zIdParams,
    handler: async (ctx, { params }) => {
      const departure = await loadDeparture(ctx, params.id);
      const rows = await ctx.db.query(
        `${CASE_SELECT} WHERE vc.departure_id = $1 AND vc.status <> 'cancelled' AND vc.evisa_attachment_id IS NOT NULL
         ORDER BY p.last_name, p.first_name, vc.kind, vc.id`,
        [departure.id],
      );
      if (rows.length === 0) throw ruleViolation('no_evisa', 'No e-visa is kept for this departure yet.');
      const width = String(rows.length).length < 3 ? 3 : String(rows.length).length;
      const files: { name: string; bytes: Buffer; at: Date }[] = [];
      for (const [i, c] of rows.entries()) {
        const bytes = await readStoredFile(ctx.agencyId, c.evisa_file_id);
        if (!bytes) throw ruleViolation('evisa_file_missing', `The e-visa file of ${displayName(c)} is no longer on the server's disk: send it again.`, { visa_case_id: c.id });
        const base = safeName(String(i + 1).padStart(width, '0'), c.last_name, c.first_name, c.passport_no) || `${i + 1}`;
        files.push({ name: `${base}.${EXTENSION[c.evisa_file_mime] ?? 'bin'}`, bytes, at: new Date(c.evisa_file_at) });
      }
      return new RawResponse('application/zip', zipStore(files), `${safeName('e-visas', departure.code) || 'e-visas'}.zip`);
    },
  });
}
