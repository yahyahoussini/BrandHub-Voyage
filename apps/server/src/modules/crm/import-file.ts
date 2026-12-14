// Reads the two kinds of file agencies keep their lists in: an Excel workbook (.xlsx) and a CSV text file.
// Nothing here knows what a person is: a file becomes sheets, a sheet becomes rows of cells, a cell is its text
// (and its day, when Excel holds it as a date). The reader is written here, with Node's own zlib, so that no outside
// library opens files strangers upload.
import zlib from 'node:zlib';

export interface Cell {
  text: string;
  /** The day (YYYY-MM-DD) when the workbook stores the cell as a date. */
  date?: string;
}

export interface Sheet {
  name: string;
  /** Row 0 is line 1 of the file. Rows end at their last filled cell; an empty line is an empty array. */
  rows: Cell[][];
}

export interface SheetFile {
  kind: 'xlsx' | 'csv';
  sheets: Sheet[];
}

export type UnreadableReason = 'old_excel' | 'not_a_spreadsheet' | 'damaged' | 'too_large' | 'empty';

/** The file cannot be read as a list; `reason` says why in a word the routes turn into a rule code. */
export class UnreadableFile extends Error {
  constructor(public readonly reason: UnreadableReason) {
    super(`Unreadable file: ${reason}`);
  }
}

/** A sheet is read up to this line and this column; a longer or wider one is refused, never cut silently. */
export const MAX_SHEET_ROWS = 20000;
export const MAX_SHEET_COLUMNS = 200;
// What a workbook may unfold to: a 5 MB upload that inflates beyond this is not a list of travellers.
const MAX_UNZIPPED_BYTES = 80 * 1024 * 1024;

const EMPTY: Cell = { text: '' };

// ───────────────────────────── zip ─────────────────────────────

interface ZipEntry {
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/** The files inside a zip archive, read from its central directory. Each is inflated only when asked for. */
class Zip {
  private readonly entries = new Map<string, ZipEntry>();
  private inflated = 0;

  constructor(private readonly bytes: Buffer) {
    const end = this.findEnd();
    const count = bytes.readUInt16LE(end + 10);
    let at = bytes.readUInt32LE(end + 16);
    // 0xFFFF / 0xFFFFFFFF announce the zip64 form: archives of more than 4 GB or 65 535 files, never a traveller list.
    if (count === 0xffff || at === 0xffffffff) throw new UnreadableFile('damaged');
    for (let i = 0; i < count; i += 1) {
      if (bytes.readUInt32LE(at) !== 0x02014b50) throw new UnreadableFile('damaged');
      const nameLength = bytes.readUInt16LE(at + 28);
      const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
      this.entries.set(name, {
        flags: bytes.readUInt16LE(at + 8),
        method: bytes.readUInt16LE(at + 10),
        compressedSize: bytes.readUInt32LE(at + 20),
        size: bytes.readUInt32LE(at + 24),
        localOffset: bytes.readUInt32LE(at + 42),
      });
      at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    }
  }

  private findEnd(): number {
    const { bytes } = this;
    // The end record is the last thing in the file, followed only by a comment of at most 65 535 bytes.
    const lowest = Math.max(0, bytes.length - 22 - 0xffff);
    for (let at = bytes.length - 22; at >= lowest; at -= 1) {
      if (bytes.readUInt32LE(at) === 0x06054b50) return at;
    }
    throw new UnreadableFile('damaged');
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The text of one file of the archive, or null when it is not there. */
  text(name: string): string | null {
    const entry = this.entries.get(name);
    if (!entry) return null;
    // Bit 0: the entry is encrypted (a workbook protected by a password).
    if (entry.flags & 1) throw new UnreadableFile('damaged');
    const { bytes } = this;
    const local = entry.localOffset;
    if (bytes.readUInt32LE(local) !== 0x04034b50) throw new UnreadableFile('damaged');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + entry.compressedSize);
    if (data.length !== entry.compressedSize) throw new UnreadableFile('damaged');
    let content: Buffer;
    if (entry.method === 0) content = data;
    else if (entry.method === 8) {
      const room = MAX_UNZIPPED_BYTES - this.inflated;
      if (room <= 0) throw new UnreadableFile('too_large');
      try {
        content = zlib.inflateRawSync(data, { maxOutputLength: room });
      } catch (err) {
        throw new UnreadableFile((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'damaged');
      }
    } else throw new UnreadableFile('damaged');
    this.inflated += content.length;
    if (this.inflated > MAX_UNZIPPED_BYTES) throw new UnreadableFile('too_large');
    return content.toString('utf8');
  }
}

// ───────────────────────────── xml ─────────────────────────────

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function codePoint(value: number): string {
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_all, entity: string) => {
    if (entity.startsWith('#x')) return codePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return codePoint(Number.parseInt(entity.slice(1), 10));
    return NAMED_ENTITIES[entity] ?? '';
  });
}

/** What a workbook's text says: entities decoded, Excel's own "_x000D_" escapes resolved, line ends as "\n", no control characters. */
function cleanText(raw: string): string {
  return decodeXml(raw)
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_all, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

const attrPatterns = new Map<string, RegExp>();

/** The value of an attribute inside the text of an opening tag, whatever its quotes; null when absent. */
function attr(tag: string, name: string): string | null {
  let pattern = attrPatterns.get(name);
  if (!pattern) {
    pattern = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    attrPatterns.set(name, pattern);
  }
  const found = pattern.exec(tag);
  return found ? decodeXml(found[1] ?? found[2] ?? '') : null;
}

// Tag names may carry a prefix ("x:row") in workbooks written by some tools.
const TEXT_RUN = /<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g;
const PHONETIC = /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g;

/** The text of a string item: all its runs joined, without the phonetic guides some languages add. */
function textOfRuns(inner: string): string {
  let out = '';
  for (const run of inner.replace(PHONETIC, '').matchAll(TEXT_RUN)) out += cleanText(run[1] ?? '');
  return out;
}

// ───────────────────────────── xlsx ─────────────────────────────

/** Whether a number format shows a date. The numbered ones are Excel's built-in date and time formats. */
function isDateFormat(id: number, code: string | undefined): boolean {
  if (code === undefined) return (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
  // Quoted text, [colour] and [$-locale] parts and escaped characters are not part of the pattern.
  const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  return /[dy]/i.test(bare) || (/m/i.test(bare) && !/[hs0#?]/i.test(bare));
}

/** Which cell styles (by their index) show a date. */
function dateStyles(stylesXml: string | null): boolean[] {
  if (!stylesXml) return [];
  const custom = new Map<number, string>();
  for (const tag of stylesXml.matchAll(/<(?:\w+:)?numFmt\b[^>]*>/g)) custom.set(Number(attr(tag[0], 'numFmtId')), attr(tag[0], 'formatCode') ?? '');
  const block = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(stylesXml)?.[1] ?? '';
  const styles: boolean[] = [];
  for (const tag of block.matchAll(/<(?:\w+:)?xf\b[^>]*>/g)) {
    const id = Number(attr(tag[0], 'numFmtId') ?? 0);
    styles.push(isDateFormat(id, custom.get(id)));
  }
  return styles;
}

const DAY_MS = 86400000;

/** The day an Excel serial number stands for, or null when it is outside 1900–2200. */
export function serialToDay(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial)) return null;
  const days = Math.floor(serial);
  let time: number;
  if (date1904) time = Date.UTC(1904, 0, 1) + days * DAY_MS;
  else {
    if (days < 1) return null;
    // Excel believes 1900 was a leap year: from 1 March 1900 (serial 61) every serial is one day ahead.
    time = (days > 59 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31)) + days * DAY_MS;
  }
  const date = new Date(time);
  const year = date.getUTCFullYear();
  if (Number.isNaN(time) || year < 1900 || year > 2200) return null;
  return date.toISOString().slice(0, 10);
}

/** A stored number as a person would type it: "661123456", never "6.61123456E8". */
function numberText(raw: string): string {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value)) return raw.trim();
  return String(value);
}

function columnIndex(ref: string): number {
  let index = 0;
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i) & ~0x20; // upper case
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}

function trimRow(row: Cell[]): Cell[] {
  let end = row.length;
  while (end > 0 && (row[end - 1]?.text ?? '').trim() === '') end -= 1;
  const out = row.slice(0, end);
  for (let i = 0; i < out.length; i += 1) if (!out[i]) out[i] = EMPTY;
  return out;
}

const ROW = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
const CELL = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
const VALUE = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/;
const INLINE = /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/;

function readSheet(xml: string, strings: string[], styles: boolean[], date1904: boolean): Cell[][] {
  const rows: Cell[][] = [];
  let line = 0;
  for (const rowMatch of xml.matchAll(ROW)) {
    const given = Number(attr(rowMatch[1] ?? '', 'r'));
    line = Number.isInteger(given) && given > line ? given : line + 1;
    if (line > MAX_SHEET_ROWS) throw new UnreadableFile('too_large');
    const cells: Cell[] = [];
    let column = -1;
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(CELL)) {
      const tag = cellMatch[1] ?? '';
      const ref = attr(tag, 'r');
      column = ref ? columnIndex(ref) : column + 1;
      if (column < 0) continue;
      if (column >= MAX_SHEET_COLUMNS) throw new UnreadableFile('too_large');
      const inner = cellMatch[2] ?? '';
      const type = attr(tag, 't') ?? 'n';
      const raw = VALUE.exec(inner)?.[1] ?? '';
      let cell: Cell;
      if (type === 's') cell = { text: strings[Number(raw)] ?? '' };
      else if (type === 'inlineStr') cell = { text: textOfRuns(INLINE.exec(inner)?.[1] ?? '') };
      else if (type === 'str') cell = { text: cleanText(raw) };
      else if (type === 'e') cell = EMPTY;
      else if (type === 'd') {
        const day = /^\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
        cell = day ? { text: day, date: day } : { text: cleanText(raw) };
      } else if (type === 'b') cell = { text: raw.trim() };
      else {
        const text = numberText(decodeXml(raw));
        const day = styles[Number(attr(tag, 's') ?? -1)] === true && text !== '' ? serialToDay(Number(text), date1904) : null;
        cell = day ? { text: day, date: day } : { text };
      }
      cells[column] = cell;
    }
    while (rows.length < line - 1) rows.push([]);
    rows.push(trimRow(cells));
  }
  while (rows.length > 0 && (rows[rows.length - 1] as Cell[]).length === 0) rows.pop();
  return rows;
}

/** Where a relationship of the workbook points, as a path inside the archive. */
function workbookTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts: string[] = ['xl'];
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

function readXlsx(bytes: Buffer): SheetFile {
  const zip = new Zip(bytes);
  const workbook = zip.text('xl/workbook.xml');
  // A zip that is not a workbook: a Word file, an OpenDocument sheet, any archive.
  if (workbook === null) throw new UnreadableFile('not_a_spreadsheet');

  const targets = new Map<string, string>();
  for (const tag of (zip.text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    const id = attr(tag[0], 'Id');
    const target = attr(tag[0], 'Target');
    if (id && target) targets.set(id, workbookTarget(target));
  }
  const strings: string[] = [];
  for (const item of (zip.text('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)) strings.push(textOfRuns(item[1] ?? ''));
  const styles = dateStyles(zip.text('xl/styles.xml'));
  const prTag = /<(?:\w+:)?workbookPr\b[^>]*>/.exec(workbook)?.[0] ?? '';
  const date1904 = ['1', 'true'].includes(attr(prTag, 'date1904') ?? '');

  const sheets: Sheet[] = [];
  for (const tag of workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    // Hidden sheets hold lists of choices and workings, not the list the agency means.
    if ((attr(tag[0], 'state') ?? 'visible') !== 'visible') continue;
    const path = targets.get(attr(tag[0], 'r:id') ?? '');
    const xml = path ? zip.text(path) : null;
    // A chart sheet has no rows: it is left out.
    if (xml === null || !/<(?:\w+:)?worksheet\b/.test(xml)) continue;
    sheets.push({ name: attr(tag[0], 'name') ?? `Sheet ${sheets.length + 1}`, rows: readSheet(xml, strings, styles, date1904) });
  }
  if (sheets.length === 0) throw new UnreadableFile('empty');
  return { kind: 'xlsx', sheets };
}

// ───────────────────────────── csv ─────────────────────────────

/** Bytes that are not UTF-8 come from Excel on Windows: French (1252) or Arabic (1256) code page. */
function decodeText(bytes: Buffer): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.toString('utf8', 3);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Arabic words are runs of letters above 0xC0; in French those bytes are single accented letters among plain ones.
    let run = 0;
    let longRuns = 0;
    for (const byte of bytes) {
      run = byte >= 0xc0 ? run + 1 : 0;
      if (run === 3) longRuns += 1;
    }
    return new TextDecoder(longRuns >= 3 ? 'windows-1256' : 'windows-1252').decode(bytes);
  }
}

const DELIMITERS = [';', ',', '\t', '|'] as const;

/** The separator of a CSV text: the one that cuts its first lines into the most columns, the same number each time. */
function guessDelimiter(text: string): string {
  const lines = text.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '').slice(0, 10);
  let best: string = ';';
  let bestScore = 0;
  for (const delimiter of DELIMITERS) {
    const counts = lines.map((line) => {
      let count = 0;
      let quoted = false;
      for (const char of line) {
        if (char === '"') quoted = !quoted;
        else if (char === delimiter && !quoted) count += 1;
      }
      return count;
    });
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const steady = counts.filter((count) => count === first).length;
    const score = first * steady;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

function parseCsv(text: string, delimiter: string): Cell[][] {
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const endField = () => {
    if (row.length >= MAX_SHEET_COLUMNS) throw new UnreadableFile('too_large');
    row.push({ text: wasQuoted ? field : field.trim() });
    field = '';
    wasQuoted = false;
  };
  const endRow = () => {
    endField();
    if (rows.length >= MAX_SHEET_ROWS) throw new UnreadableFile('too_large');
    rows.push(trimRow(row));
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
    } else if (char === '"' && field.trim() === '') {
      quoted = true;
      wasQuoted = true;
      field = '';
    } else if (char === delimiter) endField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
    } else field += char;
  }
  if (field !== '' || row.length > 0) endRow();
  while (rows.length > 0 && (rows[rows.length - 1] as Cell[]).length === 0) rows.pop();
  return rows;
}

function readCsv(bytes: Buffer): SheetFile {
  const utf16 = bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
  // A zero byte in anything but UTF-16 means a program's file, not text.
  if (!utf16 && bytes.includes(0)) throw new UnreadableFile('not_a_spreadsheet');
  let text = decodeText(bytes).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  // Excel writes "sep=;" on a first line of its own to name the separator.
  let delimiter: string | null = null;
  const hint = /^sep=(.)\r?\n/i.exec(text);
  if (hint) {
    delimiter = hint[1] as string;
    text = text.slice(hint[0].length);
  }
  const rows = parseCsv(text, delimiter ?? guessDelimiter(text));
  if (rows.length === 0) throw new UnreadableFile('empty');
  return { kind: 'csv', sheets: [{ name: 'CSV', rows }] };
}

// ───────────────────────────── entry ─────────────────────────────

const startsWith = (bytes: Buffer, ...signature: number[]): boolean => signature.every((byte, i) => bytes[i] === byte);

/**
 * Reads an uploaded list. The kind is decided from the file's first bytes, never from its name:
 * a zip is a workbook, an old ".xls" or a password-protected workbook is refused with its own reason, anything else is read as CSV text.
 */
export function readSheetFile(bytes: Buffer): SheetFile {
  if (bytes.length === 0) throw new UnreadableFile('empty');
  try {
    if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04)) return readXlsx(bytes);
    // The container of Excel 97–2003 files, and of workbooks locked with a password.
    if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw new UnreadableFile('old_excel');
    if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46) || startsWith(bytes, 0xff, 0xd8, 0xff) || startsWith(bytes, 0x89, 0x50, 0x4e, 0x47) || startsWith(bytes, 0x50, 0x4b)) {
      throw new UnreadableFile('not_a_spreadsheet');
    }
    return readCsv(bytes);
  } catch (err) {
    if (err instanceof UnreadableFile) throw err;
    // A read past the end of the buffer: the archive's own figures are wrong.
    if (err instanceof RangeError) throw new UnreadableFile('damaged');
    throw err;
  }
}
