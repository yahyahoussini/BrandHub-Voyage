// /person-imports: bringing people in from an Excel or CSV file. The customer list an agency kept before, or the
// traveller list of one departure. Four steps: the file is uploaded and kept; its columns are matched to fields (the
// agency's answers are remembered); a preview says, line by line, what was understood, what is wrong and who is already
// recorded; and only a confirmation writes anything. A person already recorded is completed, never created twice.
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PersonRelation } from '@voyage/shared';
import type { Row } from '../../core/db';
import { AppError, badRequest, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, route, zId, zIdParams } from '../../core/http';
import { readStoredFile, removeStoredFile, storageKey, writeStoredFile } from '../../domain/file-store';
import { departureDesk, type DepartureLook, type SeatWish } from '../../domain/hooks';
import { compactNumber, personName, phoneTail, today } from './common';
import { insertDocument } from './documents';
import { type Comparable, DuplicateIndex, type DuplicateReason } from './duplicates';
import { type Cell, readSheetFile, type Sheet, type SheetFile, UnreadableFile } from './import-file';
import { fieldsFor, guessHeaderRow, guessMapping, headerKey, type ImportField, type ImportPurpose, isImportField, type RememberedTitles } from './import-fields';
import { type Problem, type ReadLine, readList } from './import-rows';
import { sexOfCivility, writePerson } from './persons';
import { linkPersons } from './relations';

const MAX_BYTES = 5 * 1024 * 1024;
/** People in one file. A larger list is cut in two by the person who sends it, not silently by the program. */
export const MAX_IMPORT_LINES = 5000;
/** A file of the bookings module takes at most this many travellers. */
const MAX_GROUP = 60;
const MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv' } as const;
const STRONG: DuplicateReason[] = ['cin', 'passport', 'name_birth_date'];

interface ImportOptions {
  /** The room type of a traveller whose line names none (a departure's list). */
  default_occupancy?: number;
  /** The tier every traveller of the list buys, when the departure sells several. */
  default_tier_id?: string | null;
}

interface ImportRow extends Row {
  id: string;
  status: 'draft' | 'confirmed';
  purpose: ImportPurpose;
  departure_id: string | null;
  file_name: string;
  attachment_id: string;
  sheet_name: string;
  header_row: number;
  mapping: (ImportField | null)[];
  options: ImportOptions;
}

// ───────────────────────────── the file ─────────────────────────────

const UNREADABLE: Record<string, string> = {
  old_excel: 'This is an Excel 97-2003 file (.xls): save it as .xlsx or .csv and send it again',
  not_a_spreadsheet: 'This file is not an Excel (.xlsx) or CSV list',
  damaged: 'This file is damaged or protected by a password',
  too_large: 'This file is too large to be read',
  empty: 'This file holds no line',
};

function parse(bytes: Buffer): SheetFile {
  try {
    return readSheetFile(bytes);
  } catch (err) {
    if (err instanceof UnreadableFile) throw ruleViolation('unreadable_file', UNREADABLE[err.reason] ?? 'This file cannot be read', { reason: err.reason });
    throw err;
  }
}

async function openFile(ctx: Ctx, imp: ImportRow): Promise<SheetFile> {
  const bytes = await readStoredFile(ctx.agencyId, imp.attachment_id);
  if (!bytes) throw notFound('File');
  return parse(bytes);
}

function sheetOf(file: SheetFile, name: string): Sheet {
  const sheet = file.sheets.find((s) => s.name === name) ?? file.sheets[0];
  if (!sheet) throw ruleViolation('unreadable_file', UNREADABLE.empty as string, { reason: 'empty' });
  return sheet;
}

async function remembered(ctx: Ctx): Promise<RememberedTitles> {
  const rows = await ctx.db.query<{ header_key: string; field: string | null }>('SELECT header_key, field FROM import_mapping');
  return new Map(rows.map((row) => [row.header_key, row.field as ImportField | null]));
}

/** The file name is kept to show and to download under; it never names anything on disk. */
function cleanFileName(raw: string, kind: 'xlsx' | 'csv'): string {
  const base = (raw.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (base === '' || /^\.+$/.test(base)) return `liste.${kind}`;
  return base.toLowerCase().endsWith(`.${kind}`) || (kind === 'csv' && /\.(txt|tsv)$/i.test(base)) ? base : `${base}.${kind}`;
}

async function loadImport(ctx: Ctx, id: string, lock = false): Promise<ImportRow> {
  const row = await ctx.db.maybeOne<ImportRow>(`SELECT * FROM person_import WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!row) throw notFound('Import');
  // A list of travellers shows who travels on a departure: it takes the right to read files as well.
  if (row.purpose === 'departure') ctx.require('bookings.read');
  return row;
}

function assertDraft(imp: ImportRow): void {
  if (imp.status !== 'draft') throw ruleViolation('import_closed', 'This import is confirmed: nothing more can be changed in it');
}

// ───────────────────────────── a departure's list ─────────────────────────────

interface Prices {
  look: DepartureLook;
  tierId: string | null;
  tierProblem: 'tier_missing' | null;
  /** `${pax_type}|${occupancy}` → price, or null when that seat is not sold. */
  cells: Map<string, number | null>;
}

const PRICED: SeatWish[] = [
  ...[1, 2, 3, 4, 5, 6].flatMap((occupancy) => [
    { pax_type: 'adult' as const, occupancy },
    { pax_type: 'child_with_bed' as const, occupancy },
  ]),
  { pax_type: 'child_no_bed', occupancy: 0 },
  { pax_type: 'infant', occupancy: 0 },
];

/** The departure, its tiers and the price of every seat of the tier the list buys; and who already travels on it. */
async function loadPrices(ctx: Ctx, imp: ImportRow, personIds: string[]): Promise<Prices> {
  const tier = imp.options.default_tier_id ?? null;
  const look = await departureDesk().look(
    ctx,
    imp.departure_id as string,
    PRICED.map((wish) => ({ ...wish, tier_id: tier })),
    personIds,
  );
  const cells = new Map<string, number | null>();
  for (const [index, wish] of PRICED.entries()) cells.set(`${wish.pax_type}|${wish.occupancy}`, look.seats[index]?.price_minor ?? null);
  const first = look.seats[0];
  return { look, tierId: first?.tier_id ?? null, tierProblem: first?.problem === 'tier_missing' || first?.problem === 'tier_invalid' ? 'tier_missing' : null, cells };
}

interface Seat extends SeatWish {
  price_minor: number;
}

/** The seat a line buys, or the reason it cannot be sold. The age is counted on the day of departure. */
function seatFor(line: ReadLine, birthDate: string | null, imp: ImportRow, prices: Prices): { seat: Seat | null; problem: Problem | null } {
  if (prices.tierProblem) return { seat: null, problem: { code: 'tier_missing' } };
  const paxType = departureDesk().paxType(birthDate, prices.look.departure.departs_on, line.room !== 0);
  if (line.room === 0 && paxType === 'adult') return { seat: null, problem: { code: 'no_bed_adult', field: 'room' } };
  const occupancy = paxType === 'infant' || paxType === 'child_no_bed' ? 0 : (line.room ?? imp.options.default_occupancy ?? 2);
  const price = prices.cells.get(`${paxType}|${occupancy}`);
  if (price === null || price === undefined) return { seat: null, problem: { code: 'not_sold', field: 'room' } };
  return { seat: { pax_type: paxType, occupancy, tier_id: prices.tierId, price_minor: price }, problem: null };
}

// ───────────────────────────── who is already recorded ─────────────────────────────

function comparable(line: ReadLine): Comparable {
  return { ...line.person, passports: line.passport_number ? [line.passport_number] : [] };
}

type Suggestion = 'create' | 'merge' | 'decide' | 'none';

/**
 * What the program would do with a line. One person found for a strong reason (same CIN, same passport, same names and
 * birth date): the line completes that person. A phone and a first name in common, or two different people found: a
 * person decides. `target` is who the line would complete.
 */
function suggest(candidates: { ref: string; reasons: DuplicateReason[] }[]): { suggestion: Suggestion; target: string | null } {
  if (candidates.length === 0) return { suggestion: 'create', target: null };
  const strong = candidates.filter((c) => c.reasons.some((reason) => STRONG.includes(reason)));
  if (strong.length === 1) return { suggestion: 'merge', target: (strong[0] as { ref: string }).ref };
  return { suggestion: 'decide', target: null };
}

const FILLABLE = [
  'civility',
  'sex',
  'first_name_ar',
  'last_name_ar',
  'birth_date',
  'birth_place',
  'cin',
  'phone',
  'phone2',
  'whatsapp',
  'email',
  'address',
  'city',
  'profession',
  'emergency_name',
  'emergency_phone',
  'special_needs',
  'notes',
] as const;

interface MergePlan {
  /** What the line adds to the person: only fields the person does not have yet. */
  patch: Row;
  /** Fields where the list says something else than the record. The record is kept. */
  differs: string[];
  addPassport: boolean;
}

const sameText = (a: unknown, b: unknown): boolean => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** A line never overwrites what is recorded: it fills what is empty, and says where it disagrees. */
function planMerge(current: Row, currentPassports: string[], line: ReadLine, index: DuplicateIndex | null): MergePlan {
  const patch: Row = {};
  const differs: string[] = [];
  const held = [current.phone, current.phone2, current.whatsapp].filter(Boolean).map((phone) => phoneTail(phone as string));
  for (const field of FILLABLE) {
    const value = line.person[field];
    if (value == null || value === '') continue;
    const now = patch[field] ?? current[field];
    if (field === 'phone' || field === 'phone2') {
      // A number the person does not have yet goes in the first free place; one they have changes nothing.
      if (held.includes(phoneTail(value))) continue;
      const free = !(patch.phone ?? current.phone) ? 'phone' : !(patch.phone2 ?? current.phone2) ? 'phone2' : null;
      if (free) {
        patch[free] = value;
        held.push(phoneTail(value));
      } else differs.push(field);
      continue;
    }
    if (now != null && now !== '') {
      const same = field === 'cin' ? compactNumber(String(now)) === compactNumber(value) : field === 'whatsapp' || field === 'emergency_phone' ? phoneTail(String(now)) === phoneTail(value) : sameText(now, value);
      if (!same) differs.push(field);
      continue;
    }
    // The sex and the civility must go on agreeing, and a CIN belongs to one person only.
    if (field === 'sex' && sexOfCivility(patch.civility ?? current.civility) && sexOfCivility(patch.civility ?? current.civility) !== value) continue;
    if (field === 'civility' && current.sex && sexOfCivility(value) && sexOfCivility(value) !== current.sex) {
      differs.push(field);
      continue;
    }
    if (field === 'cin') {
      const holder = index?.cinHolder(value);
      if (holder && holder !== current.id) {
        differs.push(field);
        continue;
      }
    }
    patch[field] = value;
  }
  if (!sameText(current.first_name, line.person.first_name) || !sameText(current.last_name, line.person.last_name)) {
    const swapped = sameText(current.first_name, line.person.last_name) && sameText(current.last_name, line.person.first_name);
    if (!swapped) differs.push('name');
  }
  if (line.person.nationality && line.person.nationality !== current.nationality) differs.push('nationality');
  const addPassport = line.passport !== null && !currentPassports.map(compactNumber).includes(compactNumber(line.passport.number));
  return { patch, differs, addPassport };
}

const PERSON_SUMMARY = 'id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, phone2, whatsapp, city, is_archived';

async function loadPeople(ctx: Ctx, ids: string[]): Promise<{ people: Map<string, Row>; passports: Map<string, string[]> }> {
  const people = new Map<string, Row>();
  const passports = new Map<string, string[]>();
  if (ids.length === 0) return { people, passports };
  for (const row of await ctx.db.query(`SELECT * FROM person WHERE id = ANY($1::uuid[])`, [ids])) people.set(row.id, row);
  for (const row of await ctx.db.query(`SELECT person_id, number FROM person_document WHERE kind = 'passport' AND number IS NOT NULL AND person_id = ANY($1::uuid[])`, [ids])) {
    if (!passports.has(row.person_id)) passports.set(row.person_id, []);
    (passports.get(row.person_id) as string[]).push(row.number);
  }
  return { people, passports };
}

const isLineRef = (ref: string): boolean => ref.startsWith('line:');
const lineOfRef = (ref: string): number => Number(ref.slice(5));

// ───────────────────────────── the preview ─────────────────────────────

interface PreviewLine extends ReadLine {
  suggestion: Suggestion;
  candidates: { person_id: string | null; line: number | null; reasons: DuplicateReason[]; person: Row | null }[];
  merge: { person_id: string | null; line: number | null; fills: string[]; differs: string[]; adds_passport: boolean } | null;
  seat: Seat | null;
  booked: { booking_id: string; ref: string } | null;
}

interface Preview {
  lines: PreviewLine[];
  empty: number;
  departure: { seats_left: number | null; seats_needed: number; files: number; total_minor: number; currency: string } | null;
}

function mappingProblems(imp: ImportRow): string[] {
  const has = (field: ImportField) => imp.mapping.includes(field);
  const named = (has('last_name') && has('first_name')) || has('full_name') || has('full_name_first');
  return named ? [] : ['name_missing'];
}

async function buildPreview(ctx: Ctx, imp: ImportRow, sheet: Sheet): Promise<Preview> {
  const list = readList(sheet.rows, imp.header_row, imp.mapping, { purpose: imp.purpose, today: today(ctx.now) });
  const index = await DuplicateIndex.load(ctx.db);
  const judged = list.lines.map((line) => {
    if (line.errors.length > 0) return { line, suggestion: 'none' as Suggestion, target: null as string | null, found: [] as { ref: string; reasons: DuplicateReason[] }[] };
    const found = index.find(comparable(line));
    const { suggestion, target } = suggest(found);
    index.add(target ?? `line:${line.line}`, comparable(line));
    return { line, suggestion, target, found };
  });

  const ids = [...new Set(judged.flatMap((j) => j.found.map((c) => c.ref)).filter((ref) => !isLineRef(ref)))];
  const { people, passports } = await loadPeople(ctx, ids);
  const byLine = new Map(list.lines.map((line) => [line.line, line]));
  const prices = imp.purpose === 'departure' ? await loadPrices(ctx, imp, ids) : null;
  const booked = new Map((prices?.look.booked ?? []).map((b) => [b.person_id, b]));

  const sizes = new Map<string, number>();
  for (const { line } of judged) if (line.family && line.errors.length === 0) sizes.set(line.family, (sizes.get(line.family) ?? 0) + 1);

  const lines: PreviewLine[] = judged.map(({ line, suggestion, target, found }) => {
    const candidates = found.map((c) => ({
      person_id: isLineRef(c.ref) ? null : c.ref,
      line: isLineRef(c.ref) ? lineOfRef(c.ref) : null,
      reasons: c.reasons,
      person: isLineRef(c.ref) ? summaryOfLine(byLine.get(lineOfRef(c.ref))) : summaryOfPerson(people.get(c.ref)),
    }));
    let merge: PreviewLine['merge'] = null;
    const current = target && !isLineRef(target) ? people.get(target) : undefined;
    if (target && current) {
      const plan = planMerge(current, passports.get(current.id) ?? [], line, null);
      merge = { person_id: current.id, line: null, fills: Object.keys(plan.patch), differs: plan.differs, adds_passport: plan.addPassport };
    } else if (target) merge = { person_id: null, line: lineOfRef(target), fills: [], differs: [], adds_passport: false };

    const out: PreviewLine = { ...line, errors: [...line.errors], warnings: [...line.warnings], suggestion, candidates, merge, seat: null, booked: null };
    if (prices && out.errors.length === 0) {
      if (line.family && (sizes.get(line.family) ?? 0) > MAX_GROUP) out.errors.push({ code: 'group_too_large', field: 'family_group' });
      const { seat, problem } = seatFor(line, line.person.birth_date ?? (current?.birth_date as string | undefined) ?? null, imp, prices);
      if (problem) out.errors.push(problem);
      out.seat = seat;
      if (!line.person.birth_date && !current?.birth_date) out.warnings.push({ code: 'age_unknown', field: 'birth_date' });
      const already = current ? booked.get(current.id) : undefined;
      if (already) {
        out.booked = { booking_id: already.booking_id, ref: already.ref };
        out.warnings.push({ code: 'already_booked' });
      }
      if (out.errors.length > 0) out.suggestion = 'none';
    }
    return out;
  });

  let departure: Preview['departure'] = null;
  if (prices) {
    const seated = lines.filter((l) => l.errors.length === 0 && l.seat && !l.booked);
    const groups = new Set(seated.map((l) => l.family ?? `line:${l.line}`));
    departure = {
      seats_left: prices.look.seats_left,
      seats_needed: seated.filter((l) => (l.seat as Seat).occupancy > 0).length,
      files: groups.size,
      total_minor: seated.reduce((sum, l) => sum + (l.seat as Seat).price_minor, 0),
      currency: prices.look.departure.currency,
    };
  }
  return { lines, empty: list.empty, departure };
}

function summaryOfPerson(person: Row | undefined): Row | null {
  if (!person) return null;
  const { id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived } = person;
  return { id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived };
}

function summaryOfLine(line: ReadLine | undefined): Row | null {
  if (!line) return null;
  const { civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city } = line.person;
  return { id: null, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived: false };
}

function countPreview(preview: Preview): Row {
  const { lines } = preview;
  return {
    lines: lines.length,
    empty: preview.empty,
    errors: lines.filter((l) => l.errors.length > 0).length,
    warnings: lines.filter((l) => l.errors.length === 0 && l.warnings.length > 0).length,
    duplicates: lines.filter((l) => l.candidates.length > 0).length,
    create: lines.filter((l) => l.suggestion === 'create').length,
    merge: lines.filter((l) => l.suggestion === 'merge').length,
    decide: lines.filter((l) => l.suggestion === 'decide').length,
  };
}

// ───────────────────────────── what the import screens read ─────────────────────────────

const SAMPLE_LINES = 3;

async function describe(ctx: Ctx, imp: ImportRow, file?: SheetFile): Promise<Row> {
  const base: Row = {
    id: imp.id,
    status: imp.status,
    purpose: imp.purpose,
    departure_id: imp.departure_id,
    file_name: imp.file_name,
    file_kind: imp.file_kind,
    attachment_id: imp.attachment_id,
    sheet_name: imp.sheet_name,
    header_row: imp.header_row,
    options: imp.options,
    created_at: imp.created_at,
    created_by: imp.created_by,
    created_by_name: imp.created_by ? await ctx.db.scalar<string>('SELECT full_name FROM app_user WHERE id = $1', [imp.created_by]) : null,
    confirmed_at: imp.confirmed_at,
    fields: fieldsFor(imp.purpose),
    departure: null,
  };
  if (imp.departure_id) {
    const look = await departureDesk().look(ctx, imp.departure_id, [], []);
    base.departure = { ...look.departure, tiers: look.tiers, sellable: look.sellable, seats_left: look.seats_left };
  }
  if (imp.status === 'confirmed') {
    const result = imp.result as { counts: Row; files: Row[] };
    return { ...base, counts: result.counts, files: result.files };
  }
  const sheetFile = file ?? (await openFile(ctx, imp));
  const sheet = sheetOf(sheetFile, imp.sheet_name);
  const titles = sheet.rows[imp.header_row - 1] ?? [];
  const width = Math.max(titles.length, imp.mapping.length);
  const columns = Array.from({ length: width }, (_, index) => ({
    index,
    title: (titles[index]?.text ?? '').trim(),
    field: imp.mapping[index] ?? null,
    samples: sheet.rows
      .slice(imp.header_row)
      .map((row) => (row[index]?.date ?? row[index]?.text ?? '').trim())
      .filter(Boolean)
      .slice(0, SAMPLE_LINES)
      .map((text) => (text.length > 80 ? `${text.slice(0, 80)}…` : text)),
  })).filter((column) => column.title !== '' || column.samples.length > 0 || column.field !== null);
  return {
    ...base,
    sheets: sheetFile.sheets.map((s) => ({ name: s.name, lines: s.rows.length })),
    columns,
    mapping_problems: mappingProblems(imp),
  };
}

/** The sheet that looks most like a list of people: the first one whose titles the program knows best. */
function pickSheet(file: SheetFile, purpose: ImportPurpose, known: RememberedTitles): { sheet: Sheet; headerRow: number; mapping: (ImportField | null)[] } {
  let best: { sheet: Sheet; headerRow: number; mapping: (ImportField | null)[]; score: number } | null = null;
  for (const sheet of file.sheets) {
    if (sheet.rows.length === 0) continue;
    const headerRow = guessHeaderRow(sheet.rows, purpose, known);
    const mapping = guessMapping(sheet.rows[headerRow - 1] ?? [], purpose, known);
    const score = mapping.filter(Boolean).length;
    if (!best || score > best.score) best = { sheet, headerRow, mapping, score };
  }
  if (!best) throw ruleViolation('unreadable_file', UNREADABLE.empty as string, { reason: 'empty' });
  return best;
}

function assertSize(sheet: Sheet, headerRow: number): void {
  const lines = sheet.rows.length - headerRow;
  if (lines > MAX_IMPORT_LINES) {
    throw ruleViolation('too_many_rows', `A list holds at most ${MAX_IMPORT_LINES} people: cut this one in several files`, { max: MAX_IMPORT_LINES, lines });
  }
}

// ───────────────────────────── confirming ─────────────────────────────

const zDecision = z.strictObject({
  action: z.enum(['create', 'merge', 'skip']),
  /** With `merge`: the person the line completes… */
  person_id: zId.optional(),
  /** …or the earlier line of the same list it repeats. */
  line: z.number().int().min(1).optional(),
});
type Decision = z.infer<typeof zDecision>;

interface Outcome {
  line: number;
  name: string;
  outcome: 'created' | 'merged' | 'skipped' | 'error';
  person_id?: string;
  problems?: string[];
  booking_id?: string;
  booking_ref?: string;
}

async function confirm(ctx: Ctx, imp: ImportRow, sheet: Sheet, decisions: Record<string, Decision>): Promise<Row> {
  const list = readList(sheet.rows, imp.header_row, imp.mapping, { purpose: imp.purpose, today: today(ctx.now) });
  if (list.lines.length === 0) throw ruleViolation('nothing_to_import', 'No line of this list can be read with the columns chosen');
  const index = await DuplicateIndex.load(ctx.db);
  const prices = imp.purpose === 'departure' ? await loadPrices(ctx, imp, []) : null;
  if (prices && !prices.look.sellable) throw ruleViolation('departure_not_open', `Departure ${prices.look.departure.code} is not open for sale`, { departure_id: imp.departure_id, departure_status: prices.look.departure.status });

  const outcomes: Outcome[] = [];
  const personOfLine = new Map<number, Row>();
  const seatOfLine = new Map<number, Seat>();
  const missing: number[] = [];
  const invalid: { line: number; reason: string }[] = [];
  const detail = { import_id: imp.id };
  const counts = { lines: list.lines.length, created: 0, merged: 0, skipped: 0, errors: 0, passports_added: 0, relations_added: 0, files_opened: 0, travellers_added: 0, already_booked: 0 };
  const sizes = new Map<string, number>();
  for (const line of list.lines) if (line.family && line.errors.length === 0) sizes.set(line.family, (sizes.get(line.family) ?? 0) + 1);

  for (const line of list.lines) {
    const name = `${line.person.first_name ?? ''} ${line.person.last_name ?? ''}`.trim();
    const fail = (problems: Problem[]) => {
      counts.errors += 1;
      outcomes.push({ line: line.line, name, outcome: 'error', problems: problems.map((p) => p.code) });
    };
    if (line.errors.length > 0) {
      fail(line.errors);
      continue;
    }
    if (prices && line.family && (sizes.get(line.family) ?? 0) > MAX_GROUP) {
      fail([{ code: 'group_too_large' }]);
      continue;
    }

    // Who the line is, decided by the person who checked the preview, or by the program where there is no doubt.
    const found = index.find(comparable(line));
    const decision = decisions[String(line.line)];
    let action: 'create' | 'merge' | 'skip';
    let targetId: string | null = null;
    if (decision) {
      action = decision.action;
      if (action === 'merge') {
        targetId = decision.person_id ?? (decision.line ? (personOfLine.get(decision.line)?.id ?? null) : null);
        if (!targetId || !found.some((c) => c.ref === targetId)) {
          invalid.push({ line: line.line, reason: 'not_a_candidate' });
          continue;
        }
      }
    } else {
      const suggested = suggest(found);
      if (suggested.suggestion === 'decide') {
        missing.push(line.line);
        continue;
      }
      action = suggested.suggestion === 'merge' ? 'merge' : 'create';
      targetId = suggested.target;
    }
    if (action === 'skip') {
      counts.skipped += 1;
      outcomes.push({ line: line.line, name, outcome: 'skipped' });
      continue;
    }
    if (action === 'create' && found.some((c) => c.reasons.includes('cin'))) {
      invalid.push({ line: line.line, reason: 'cin_taken' });
      continue;
    }
    if (missing.length > 0 || invalid.length > 0) continue; // nothing will be kept: no need to write further

    const current = action === 'merge' ? await ctx.db.find('person', targetId as string) : null;
    if (action === 'merge' && !current) {
      invalid.push({ line: line.line, reason: 'not_a_candidate' });
      continue;
    }
    if (prices) {
      const { seat, problem } = seatFor(line, line.person.birth_date ?? (current?.birth_date as string | undefined) ?? null, imp, prices);
      if (problem || !seat) {
        fail([problem ?? { code: 'not_sold' }]);
        continue;
      }
      seatOfLine.set(line.line, seat);
    }

    if (current) {
      const held = await ctx.db.query<{ number: string; expires_on: string | null }>(`SELECT number, expires_on FROM person_document WHERE person_id = $1 AND kind = 'passport' AND number IS NOT NULL`, [current.id]);
      const plan = planMerge(current, held.map((d) => d.number), line, index);
      let person = current;
      const changed = Object.keys(plan.patch);
      if (changed.length > 0) {
        person = await ctx.db.update('person', current.id, plan.patch, 'Person');
        await ctx.audit('person.updated', 'person', person.id, personName(person), { changed, ...detail, line: line.line });
      }
      if (plan.addPassport && line.passport) {
        // The passport that expires last is the one in use.
        const newest = held.every((d) => !d.expires_on || d.expires_on < (line.passport?.expires_on ?? ''));
        await insertDocument(ctx, person, { kind: 'passport', is_primary: newest, ...line.passport });
        counts.passports_added += 1;
      }
      index.add(person.id, comparable(line));
      personOfLine.set(line.line, person);
      counts.merged += 1;
      outcomes.push({ line: line.line, name, outcome: 'merged', person_id: person.id });
    } else {
      const fields: Row = {};
      for (const [key, value] of Object.entries(line.person)) if (value !== null && value !== '') fields[key] = value;
      const person = await writePerson(ctx, fields, { passport: line.passport ?? undefined, detail: { ...detail, line: line.line } });
      if (line.passport) counts.passports_added += 1;
      index.add(person.id, comparable(line));
      personOfLine.set(line.line, person);
      counts.created += 1;
      outcomes.push({ line: line.line, name, outcome: 'created', person_id: person.id });
    }
  }

  if (missing.length > 0) throw ruleViolation('decisions_missing', 'Some lines look like a person already recorded: say for each whether it is the same person', { lines: missing.slice(0, 200), count: missing.length });
  if (invalid.length > 0) throw ruleViolation('decision_invalid', 'Some decisions cannot be applied', { lines: invalid.slice(0, 200), count: invalid.length });

  // ── Families: the first line of a group, or the one marked as its head, is who the others are related to ──
  const groups = new Map<string, ReadLine[]>();
  for (const line of list.lines) {
    if (!personOfLine.has(line.line)) continue;
    const key = line.family ?? `line:${line.line}`;
    if (!groups.has(key)) groups.set(key, []);
    (groups.get(key) as ReadLine[]).push(line);
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const headLine = members.find((m) => m.relation === 'head') ?? (members[0] as ReadLine);
    const head = personOfLine.get(headLine.line) as Row;
    for (const member of members) {
      const related = personOfLine.get(member.line) as Row;
      if (member === headLine || related.id === head.id || member.relation === 'head') continue;
      // In a customer list a group is a family even when no word says how; on a traveller list it is only a file.
      const relation: PersonRelation | null = member.relation ?? (imp.purpose === 'customers' ? 'other_family' : null);
      if (!relation || (relation === 'mahram' && related.sex === 'F')) continue;
      if (await linkPersons(ctx, head, related, relation, null, { ...detail, line: member.line })) counts.relations_added += 1;
    }
  }

  // ── A departure's list: one quote file per group, opened by the bookings module's own code ──
  const files: Row[] = [];
  if (prices) {
    const ids = [...new Set([...personOfLine.values()].map((p) => p.id as string))];
    const booked = new Map((await departureDesk().look(ctx, imp.departure_id as string, [], ids)).booked.map((b) => [b.person_id, b]));
    const outcomeOf = new Map(outcomes.map((o) => [o.line, o]));
    for (const members of groups.values()) {
      const seen = new Set<string>();
      const travellers: { line: ReadLine; person: Row; seat: Seat }[] = [];
      for (const member of members) {
        const person = personOfLine.get(member.line) as Row;
        const already = booked.get(person.id);
        if (already) {
          counts.already_booked += 1;
          Object.assign(outcomeOf.get(member.line) as Outcome, { booking_id: already.booking_id, booking_ref: already.ref, problems: ['already_booked'] });
          continue;
        }
        if (seen.has(person.id)) continue;
        seen.add(person.id);
        travellers.push({ line: member, person, seat: seatOfLine.get(member.line) as Seat });
      }
      if (travellers.length === 0) continue;
      // The file is in the name of the head of the group when they travel, else of the first adult.
      const customer = travellers.find((t) => t.line.relation === 'head') ?? travellers.find((t) => t.seat.pax_type === 'adult') ?? (travellers[0] as { person: Row });
      let file: { id: string; ref: string; total_minor: number };
      try {
        file = await departureDesk().open(ctx, imp.departure_id as string, {
          customer_person_id: customer.person.id,
          travellers: travellers.map((t) => ({ person_id: t.person.id, pax_type: t.seat.pax_type, occupancy: t.seat.occupancy, tier_id: t.seat.tier_id })),
          source: 'import',
          internal_notes: `Import ${imp.file_name}`,
        });
      } catch (err) {
        if (err instanceof AppError && err.status < 500) {
          throw ruleViolation('file_refused', `The file of line ${travellers[0]?.line.line} cannot be opened: ${err.message}`, { lines: travellers.map((t) => t.line.line), code: err.code, details: err.details });
        }
        throw err;
      }
      counts.files_opened += 1;
      counts.travellers_added += travellers.length;
      files.push({ booking_id: file.id, ref: file.ref, travellers: travellers.length, total_minor: file.total_minor, customer: personName(customer.person) });
      for (const t of travellers) Object.assign(outcomeOf.get(t.line.line) as Outcome, { booking_id: file.id, booking_ref: file.ref });
    }
  }

  const result = { counts, lines: outcomes, files };
  await ctx.db.exec(`UPDATE person_import SET status = 'confirmed', result = $2, confirmed_by = $3, confirmed_at = $4 WHERE id = $1`, [imp.id, JSON.stringify(result), ctx.userId, ctx.now]);
  await ctx.audit('person_import.confirmed', 'person_import', imp.id, `${imp.file_name}: ${counts.created} créé(s), ${counts.merged} complété(s), ${counts.errors} en erreur`, {
    file_name: imp.file_name,
    purpose: imp.purpose,
    departure_id: imp.departure_id,
    ...counts,
  });
  return result;
}

// ───────────────────────────── routes ─────────────────────────────

const zPurpose = z.enum(['customers', 'departure']);
const zFilter = z.enum(['all', 'errors', 'warnings', 'duplicates', 'decide', 'created', 'merged', 'skipped']);

const mappingBody = z.strictObject({
  sheet_name: z.string().min(1).max(200).optional(),
  header_row: z.number().int().min(1).max(20000).optional(),
  columns: z.array(z.string().max(40).nullable()).max(200).optional(),
  options: z.strictObject({ default_occupancy: z.number().int().min(1).max(6).optional(), default_tier_id: zId.nullish() }).optional(),
  /** Keep what each column title means for the agency's next list. On by default. */
  remember: z.boolean().optional(),
});

export function registerImportRoutes(app: FastifyInstance): void {
  // Fastify refuses an oversized body before any handler runs: give that refusal the code the screens know.
  app.setErrorHandler((err: { code?: string }) => {
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') throw new AppError(413, 'file_too_large', 'The file is larger than 5 MB', { max_bytes: MAX_BYTES });
    throw err;
  });

  route(app, {
    method: 'POST',
    url: '/person-imports',
    permission: 'crm.write',
    bodyLimit: MAX_BYTES,
    query: z.object({ file_name: z.string().trim().min(1).max(200), purpose: zPurpose.default('customers'), departure_id: zId.optional() }),
    handler: async (ctx, { query }, { req }) => {
      if ((query.purpose === 'departure') !== Boolean(query.departure_id)) throw badRequest('A traveller list is imported onto a departure: send purpose=departure with departure_id, or neither');
      const options: ImportOptions = {};
      if (query.departure_id) {
        // Travellers get a file on the departure: the same rights and the same rule as opening files by hand.
        ctx.require('bookings.write');
        const look = await departureDesk().look(ctx, query.departure_id, [], []);
        if (!look.sellable) throw ruleViolation('departure_not_open', `Departure ${look.departure.code} is not open for sale`, { departure_id: look.departure.id, departure_status: look.departure.status });
        options.default_occupancy = 2;
        options.default_tier_id = look.tiers.length === 1 ? (look.tiers[0]?.id ?? null) : null;
      }
      // Anything but a Buffer was read by another parser (JSON, text): it was not sent as a file.
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes)) throw ruleViolation('unreadable_file', UNREADABLE.not_a_spreadsheet as string, { reason: 'not_a_spreadsheet' });
      const file = parse(bytes);
      const picked = pickSheet(file, query.purpose, await remembered(ctx));
      assertSize(picked.sheet, picked.headerRow);

      const id = randomUUID();
      const attachmentId = randomUUID();
      const fileName = cleanFileName(query.file_name, file.kind);
      await ctx.db.insert('attachment', {
        id: attachmentId,
        entity_type: 'person_import',
        entity_id: id,
        kind: 'import_list',
        file_name: fileName,
        mime_type: MIME[file.kind],
        size_bytes: bytes.length,
        storage_key: storageKey(ctx.agencyId, attachmentId),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        uploaded_by: ctx.userId,
      });
      const imp = await ctx.db.insert<ImportRow>('person_import', {
        id,
        purpose: query.purpose,
        departure_id: query.departure_id ?? null,
        file_name: fileName,
        file_kind: file.kind,
        attachment_id: attachmentId,
        sheet_name: picked.sheet.name,
        header_row: picked.headerRow,
        mapping: JSON.stringify(picked.mapping),
        options: JSON.stringify(options),
        created_by: ctx.userId,
      });
      await ctx.audit('person_import.uploaded', 'person_import', id, fileName, { purpose: query.purpose, departure_id: query.departure_id ?? null, size_bytes: bytes.length, lines: picked.sheet.rows.length - picked.headerRow });
      // Written last: a failure before leaves no row (the transaction rolls back) and no file.
      await writeStoredFile(ctx.agencyId, attachmentId, bytes);
      return describe(ctx, imp, file);
    },
  });

  route(app, {
    method: 'GET',
    url: '/person-imports',
    permission: 'crm.read',
    query: z.object({
      status: z.enum(['draft', 'confirmed']).optional(),
      departure_id: zId.optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    }),
    handler: async (ctx, { query }) => {
      const params: unknown[] = [];
      const add = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      let where = 'WHERE true';
      if (query.status) where += ` AND i.status = ${add(query.status)}`;
      if (query.departure_id) where += ` AND i.departure_id = ${add(query.departure_id)}`;
      // Traveller lists show who travels: they are listed only for those who may read files.
      if (!ctx.can('bookings.read')) where += ` AND i.purpose = 'customers'`;
      const total = await ctx.db.scalar<number>(`SELECT count(*)::int FROM person_import i ${where}`, params);
      const items = await ctx.db.query(
        `SELECT i.id, i.status, i.purpose, i.departure_id, d.code AS departure_code, d.title AS departure_title, d.title_ar AS departure_title_ar, i.file_name, i.file_kind, i.attachment_id,
                i.created_at, i.created_by, u.full_name AS created_by_name, i.confirmed_at, i.result->'counts' AS counts
         FROM person_import i LEFT JOIN app_user u ON u.id = i.created_by LEFT JOIN departure d ON d.id = i.departure_id
         ${where} ORDER BY i.created_at DESC, i.id LIMIT ${add(query.limit)} OFFSET ${add(query.offset)}`,
        params,
      );
      return { items, total };
    },
  });

  route(app, {
    method: 'GET',
    url: '/person-imports/:id',
    permission: 'crm.read',
    params: zIdParams,
    handler: async (ctx, { params }) => describe(ctx, await loadImport(ctx, params.id)),
  });

  route(app, {
    method: 'PUT',
    url: '/person-imports/:id/mapping',
    permission: 'crm.write',
    params: zIdParams,
    body: mappingBody,
    handler: async (ctx, { params, body }) => {
      const imp = await loadImport(ctx, params.id, true);
      assertDraft(imp);
      const file = await openFile(ctx, imp);
      const known = await remembered(ctx);
      const patch: Row = {};

      if (body.sheet_name !== undefined && !file.sheets.some((s) => s.name === body.sheet_name)) throw ruleViolation('sheet_unknown', 'This file has no sheet of that name', { sheet_name: body.sheet_name });
      const sheet = sheetOf(file, body.sheet_name ?? imp.sheet_name);
      const moved = sheet.name !== imp.sheet_name || (body.header_row !== undefined && body.header_row !== imp.header_row);
      const headerRow = body.header_row ?? (sheet.name !== imp.sheet_name ? guessHeaderRow(sheet.rows, imp.purpose, known) : imp.header_row);
      if (headerRow > Math.max(sheet.rows.length, 1)) throw ruleViolation('header_row_invalid', 'The title line is below the last line of the sheet', { header_row: headerRow, lines: sheet.rows.length });
      assertSize(sheet, headerRow);
      const titles = sheet.rows[headerRow - 1] ?? [];

      let mapping = imp.mapping;
      if (body.columns) {
        const seen = new Set<string>();
        mapping = body.columns.map((field) => {
          if (field === null) return null;
          if (!isImportField(field, imp.purpose)) throw ruleViolation('field_unknown', `"${field}" is not a field a column can fill`, { field });
          if (seen.has(field)) throw ruleViolation('field_twice', 'Two columns fill the same field', { field });
          seen.add(field);
          return field;
        });
      } else if (moved) mapping = guessMapping(titles, imp.purpose, known);

      if (body.options) {
        if (imp.purpose !== 'departure' && Object.keys(body.options).length > 0) throw badRequest('Room type and tier are chosen for a traveller list only');
        const options: ImportOptions = { ...imp.options, ...body.options };
        if (options.default_tier_id) {
          const look = await departureDesk().look(ctx, imp.departure_id as string, [], []);
          if (!look.tiers.some((tier) => tier.id === options.default_tier_id)) throw ruleViolation('tier_invalid', 'This tier does not belong to the departure', { tier_id: options.default_tier_id });
        }
        patch.options = JSON.stringify(options);
      }
      patch.sheet_name = sheet.name;
      patch.header_row = headerRow;
      patch.mapping = JSON.stringify(mapping);
      const saved = await ctx.db.update<ImportRow>('person_import', imp.id, patch, 'Import');

      // What each title means is kept for the agency's next list, whatever the column it stands in then.
      if (body.columns && body.remember !== false) {
        let changed = 0;
        for (const [column, field] of mapping.entries()) {
          const key = headerKey(titles[column]?.text ?? '');
          if (key === '' || (known.has(key) && known.get(key) === field)) continue;
          // A title the program reads by itself, left as it reads it, needs no memory.
          if (!known.has(key) && guessMapping([titles[column] as Cell], imp.purpose, new Map())[0] === field) continue;
          await ctx.db.exec(
            `INSERT INTO import_mapping (agency_id, header_key, field, updated_by) VALUES ($1, $2, $3, $4)
             ON CONFLICT (agency_id, header_key) DO UPDATE SET field = EXCLUDED.field, updated_by = EXCLUDED.updated_by`,
            [ctx.agencyId, key, field, ctx.userId],
          );
          changed += 1;
        }
        if (changed > 0) await ctx.audit('import_mapping.saved', 'person_import', imp.id, `${changed} titre(s) de colonne mémorisé(s)`, { titles: changed });
      }
      return describe(ctx, saved, file);
    },
  });

  route(app, {
    method: 'GET',
    url: '/person-imports/:id/rows',
    permission: 'crm.read',
    params: zIdParams,
    query: z.object({ filter: zFilter.default('all'), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
    handler: async (ctx, { params, query }) => {
      const imp = await loadImport(ctx, params.id);
      if (imp.status === 'confirmed') {
        const result = imp.result as { counts: Row; lines: Outcome[] };
        const wanted: Record<string, (o: Outcome) => boolean> = {
          errors: (o) => o.outcome === 'error',
          warnings: (o) => o.outcome !== 'error' && (o.problems?.length ?? 0) > 0,
          created: (o) => o.outcome === 'created',
          merged: (o) => o.outcome === 'merged',
          skipped: (o) => o.outcome === 'skipped',
        };
        const lines = wanted[query.filter] ? result.lines.filter(wanted[query.filter] as (o: Outcome) => boolean) : result.lines;
        return { status: imp.status, counts: result.counts, items: lines.slice(query.offset, query.offset + query.limit), total: lines.length };
      }
      const preview = await buildPreview(ctx, imp, sheetOf(await openFile(ctx, imp), imp.sheet_name));
      const wanted: Record<string, (l: PreviewLine) => boolean> = {
        errors: (l) => l.errors.length > 0,
        warnings: (l) => l.errors.length === 0 && l.warnings.length > 0,
        duplicates: (l) => l.candidates.length > 0,
        decide: (l) => l.suggestion === 'decide',
        created: (l) => l.suggestion === 'create',
        merged: (l) => l.suggestion === 'merge',
        skipped: () => false,
      };
      const lines = wanted[query.filter] ? preview.lines.filter(wanted[query.filter] as (l: PreviewLine) => boolean) : preview.lines;
      return {
        status: imp.status,
        counts: countPreview(preview),
        mapping_problems: mappingProblems(imp),
        departure: preview.departure,
        items: lines.slice(query.offset, query.offset + query.limit),
        total: lines.length,
      };
    },
  });

  route(app, {
    method: 'POST',
    url: '/person-imports/:id/confirm',
    permission: 'crm.write',
    params: zIdParams,
    body: z.strictObject({ decisions: z.record(z.string().regex(/^\d{1,6}$/), zDecision).optional() }),
    handler: async (ctx, { params, body }) => {
      const imp = await loadImport(ctx, params.id, true);
      assertDraft(imp);
      if (imp.purpose === 'departure') ctx.require('bookings.write');
      if (mappingProblems(imp).length > 0) throw ruleViolation('mapping_incomplete', 'Say which column holds the family name and which the first name (or the full name)', { missing: mappingProblems(imp) });
      const result = await confirm(ctx, imp, sheetOf(await openFile(ctx, imp), imp.sheet_name), body.decisions ?? {});
      return { ...(await describe(ctx, await loadImport(ctx, imp.id))), counts: result.counts, files: result.files };
    },
  });

  route(app, {
    method: 'DELETE',
    url: '/person-imports/:id',
    permission: 'crm.write',
    params: zIdParams,
    handler: async (ctx, { params }) => {
      const imp = await loadImport(ctx, params.id, true);
      // A confirmed import is the record of where people came from: it stays, with its file.
      assertDraft(imp);
      await ctx.db.remove('person_import', imp.id, 'Import');
      await ctx.db.remove('attachment', imp.attachment_id, 'Attachment');
      await ctx.audit('person_import.discarded', 'person_import', imp.id, imp.file_name, { purpose: imp.purpose, departure_id: imp.departure_id });
      await removeStoredFile(ctx.agencyId, imp.attachment_id);
      return { ok: true };
    },
  });
}
