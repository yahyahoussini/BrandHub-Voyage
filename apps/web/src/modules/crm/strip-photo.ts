// Reading a passport's strip from a picture, in the browser, with no outside service: find the two lines of 44
// characters at the bottom of the identity page, cut each into its 44 cells, and compare every cell with the 37
// shapes the strip can hold (strip-shapes.ts, drawn from the OCR-B font the strip is printed in).
//
// The reading is believed only when the strip's own five check digits match (mrz.ts). Otherwise nothing is filled:
// the agent types the two lines. The check digits do not see everything: the names of the first line carry none, and
// in the second line a character taken for one worth ten more or less (G for 6 or Q, S for 8…) leaves every sum
// unchanged. So each character the reader hesitated on is reported, and the screen asks the agent to compare.
//
// Numbers only, no browser object: photo-image.ts turns a picked file into the grey picture this file reads.
import { parseMrz, type MrzReading } from './mrz';
import { SHAPE_COLS, SHAPE_ROWS, STRIP_SHAPES } from './strip-shapes';

/** One byte per point, rows from the top: 0 is black, 255 is white. */
export interface GrayImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** A character the reader hesitated on, and what else it may be. */
export interface StripDoubt {
  line: 1 | 2;
  /** Its place in the line, from 1 to 44. */
  place: number;
  read: string;
  other: string;
}

export type StripPhotoResult =
  /** Both lines were read and every check digit matches. `doubts` are the characters to compare with the passport first. */
  | { status: 'read'; line1: string; line2: string; reading: MrzReading; swapped: number; doubts: StripDoubt[] }
  /** Two lines that look like a strip were found, but their check digits do not match: not to be trusted. */
  | { status: 'unsure'; line1: string; line2: string }
  | { status: 'not_found' };

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
const ANY = LETTERS + DIGITS + '<';
const CELLS = 44;
const POINTS = SHAPE_COLS * SHAPE_ROWS;

/** The widest picture that is read as it is; a wider one is halved first (the strip needs no more). */
export const STRIP_PHOTO_MAX_WIDTH = 1800;
/** Under this width the characters of a whole page are too small to tell apart. */
export const STRIP_PHOTO_MIN_WIDTH = 420;

/** What the strip may hold at each place (ICAO Doc 9303, part 4): fewer shapes to tell apart, fewer mistakes. */
export function allowedAt(line: 0 | 1, position: number): string {
  if (line === 0) return position === 0 ? LETTERS : LETTERS + '<';
  if (position <= 8) return ANY;
  if (position === 9) return DIGITS;
  if (position <= 12) return LETTERS + '<';
  if (position <= 19) return DIGITS;
  if (position === 20) return 'MF<';
  if (position <= 27) return DIGITS;
  if (position <= 41) return ANY;
  if (position === 42) return DIGITS + '<';
  return DIGITS;
}

/** A second choice is tried in place of the first only when it resembles the cell nearly as much. */
const SWAP_MARGIN = 0.1;
/** No more than this many hesitant places are tried one at a time, and this many two at a time. */
const MAX_SINGLE_SWAPS = 6;
const MAX_DOUBLE_SWAPS = 4;
/** Under this average resemblance the two lines are not a strip at all. */
const MIN_RESEMBLANCE = 0.5;
/** A character whose two best shapes are this close is reported as a doubt (first line: any; second: see below). */
const DOUBT_MARGIN = 0.05;
/** In the second line, a second choice the check digits cannot tell from the first is reported from further away. */
const BLIND_MARGIN = 0.12;
/** With more doubts than this in the second line, the reading is not offered at all. */
const MAX_BLIND_DOUBTS = 4;

// ── The shapes ──────────────────────────────────────────────────────────────────────────────────────────────

interface Shape {
  char: string;
  /** The picture with its average removed and its length brought to 1: two such lists multiply into a resemblance. */
  values: Float32Array;
}

let shapes: Map<string, Shape> | null = null;

function normalise(values: Float32Array): boolean {
  let mean = 0;
  for (let index = 0; index < values.length; index += 1) mean += values[index] as number;
  mean /= values.length;
  let length = 0;
  for (let index = 0; index < values.length; index += 1) {
    const centred = (values[index] as number) - mean;
    values[index] = centred;
    length += centred * centred;
  }
  length = Math.sqrt(length);
  // A cell with nothing in it (blank paper) resembles no shape.
  if (length < 1e-6 || length / Math.sqrt(values.length) < 6) return false;
  for (let index = 0; index < values.length; index += 1) values[index] = (values[index] as number) / length;
  return true;
}

function loadShapes(): Map<string, Shape> {
  if (shapes) return shapes;
  const loaded = new Map<string, Shape>();
  for (const [char, encoded] of Object.entries(STRIP_SHAPES)) {
    const bytes = atob(encoded);
    const values = new Float32Array(POINTS);
    for (let index = 0; index < POINTS; index += 1) values[index] = bytes.charCodeAt(index);
    normalise(values);
    loaded.set(char, { char, values });
  }
  shapes = loaded;
  return loaded;
}

// ── From a picture to ink ───────────────────────────────────────────────────────────────────────────────────

/** The grey picture of RGBA bytes, as a canvas gives them. */
export function grayFromRgba(rgba: ArrayLike<number>, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let index = 0, at = 0; index < data.length; index += 1, at += 4) {
    data[index] = Math.round(0.299 * (rgba[at] as number) + 0.587 * (rgba[at + 1] as number) + 0.114 * (rgba[at + 2] as number));
  }
  return { width, height, data };
}

function halved(image: GrayImage): GrayImage {
  const width = Math.floor(image.width / 2);
  const height = Math.floor(image.height / 2);
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = 2 * y * image.width + 2 * x;
      data[y * width + x] = ((image.data[at] as number) + (image.data[at + 1] as number) + (image.data[at + image.width] as number) + (image.data[at + image.width + 1] as number) + 2) >> 2;
    }
  }
  return { width, height, data };
}

function upsideDown(image: GrayImage): GrayImage {
  const data = new Uint8Array(image.data.length);
  for (let index = 0; index < data.length; index += 1) data[index] = image.data[data.length - 1 - index] as number;
  return { width: image.width, height: image.height, data };
}

/**
 * Which points are ink: darker than their surroundings by a margin, not darker than a fixed grey, so a page lit from
 * one side, or lying on a dark table, still shows its print and nothing else.
 */
function inkOf(image: GrayImage): Uint8Array {
  const { width, height, data } = image;
  const stride = width + 1;
  const sums = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += data[y * width + x] as number;
      sums[(y + 1) * stride + x + 1] = (sums[y * stride + x + 1] as number) + row;
    }
  }
  const reach = Math.max(8, Math.round(width / 32));
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - reach);
    const bottom = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - reach);
      const right = Math.min(width, x + reach + 1);
      const around = (sums[bottom * stride + right] as number) - (sums[top * stride + right] as number) - (sums[bottom * stride + left] as number) + (sums[top * stride + left] as number);
      if ((data[y * width + x] as number) * (bottom - top) * (right - left) < around * 0.85) ink[y * width + x] = 1;
    }
  }
  return ink;
}

const DEGREE = Math.PI / 180;

/**
 * How much the lines of print lean between two rows of the picture, in radians (positive: they go down to the
 * right). Lines of print that are level put their ink in few rows; the lean that packs the ink into the fewest rows
 * is the print's. Null when those rows hold too little ink to tell.
 */
function leanOf(ink: Uint8Array, width: number, fromRow: number, toRow: number): number | null {
  const xs: number[] = [];
  const ys: number[] = [];
  // Every row is looked at (skipping rows would favour a lean of zero), one point in three along it.
  for (let y = fromRow; y < toRow; y += 1) {
    for (let x = y % 3; x < width; x += 3) {
      if (ink[y * width + x] === 1) {
        xs.push(x);
        ys.push(y - fromRow);
      }
    }
  }
  if (xs.length < 300) return null;
  const margin = Math.ceil(width * 0.16);
  const rows = new Float64Array(toRow - fromRow + 2 * margin);
  const packing = (angle: number): number => {
    rows.fill(0);
    const slope = Math.tan(angle);
    for (let index = 0; index < xs.length; index += 1) {
      const row = Math.round((ys[index] as number) - (xs[index] as number) * slope) + margin;
      if (row >= 0 && row < rows.length) rows[row] = (rows[row] as number) + 1;
    }
    let total = 0;
    for (let row = 0; row < rows.length; row += 1) total += (rows[row] as number) * (rows[row] as number);
    return total;
  };
  let best = 0;
  let bestPacking = -1;
  for (let step = -16; step <= 16; step += 1) {
    const value = packing(step * 0.5 * DEGREE);
    if (value > bestPacking) {
      bestPacking = value;
      best = step * 0.5 * DEGREE;
    }
  }
  const coarse = best;
  for (let step = -4; step <= 4; step += 1) {
    const angle = coarse + step * 0.1 * DEGREE;
    const value = packing(angle);
    if (value > bestPacking) {
      bestPacking = value;
      best = angle;
    }
  }
  return best;
}

/**
 * The leans worth trying: the whole picture's, then each third's from the bottom up. A page photographed from the
 * side has lines that lean differently at its top and at its bottom, and the strip is at the bottom.
 */
function leansOf(ink: Uint8Array, width: number, height: number): number[] {
  const found: number[] = [];
  const add = (lean: number | null): void => {
    if (lean !== null && !found.some((other) => Math.abs(other - lean) < 0.35 * DEGREE)) found.push(lean);
  };
  add(leanOf(ink, width, 0, height));
  const slice = Math.round(height / 3);
  if (slice >= 60) {
    for (let step = 4; step >= 0; step -= 1) {
      const from = Math.round(((height - slice) * step) / 4);
      add(leanOf(ink, width, from, from + slice));
    }
  }
  if (found.length === 0) found.push(0);
  return found.slice(0, 4);
}

function sample(image: GrayImage, x: number, y: number): number {
  const { width, height, data } = image;
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return 255;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const top = (data[y0 * width + x0] as number) * (1 - fx) + (data[y0 * width + x1] as number) * fx;
  const bottom = (data[y1 * width + x0] as number) * (1 - fx) + (data[y1 * width + x1] as number) * fx;
  return top * (1 - fy) + bottom * fy;
}

/** The same picture with its lines of print brought level. */
function levelled(image: GrayImage, lean: number): GrayImage {
  if (Math.abs(lean) < 0.0008) return image;
  const { width, height } = image;
  const data = new Uint8Array(width * height);
  const cos = Math.cos(lean);
  const sin = Math.sin(lean);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      data[y * width + x] = Math.round(sample(image, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos));
    }
  }
  return { width, height, data };
}

// ── From ink to the two lines ───────────────────────────────────────────────────────────────────────────────

/** A line of print: its rows and columns, ends included. */
interface Band {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const heightOf = (band: Band): number => band.bottom - band.top + 1;
const widthOf = (band: Band): number => band.right - band.left + 1;

/** Within some rows, the longest stretch of columns that hold ink with no gap wider than a character or so. */
function stretchOf(ink: Uint8Array, width: number, top: number, bottom: number): { left: number; right: number } | null {
  const rows = bottom - top + 1;
  const need = Math.max(1, Math.round(rows * 0.12));
  const gap = Math.round(rows * 1.3);
  let best: { left: number; right: number; filled: number } | null = null;
  let left = -1;
  let last = -1;
  let filled = 0;
  const close = () => {
    if (left >= 0 && (!best || filled > best.filled)) best = { left, right: last, filled };
    left = -1;
    filled = 0;
  };
  for (let x = 0; x < width; x += 1) {
    let count = 0;
    for (let y = top; y <= bottom; y += 1) count += ink[y * width + x] as number;
    if (count < need) continue;
    if (left >= 0 && x - last > gap) close();
    if (left < 0) left = x;
    last = x;
    filled += 1;
  }
  close();
  const found = best as { left: number; right: number; filled: number } | null;
  return found ? { left: found.left, right: found.right } : null;
}

/**
 * Where a line of print really lies between its two ends: the little lean it still has (a page seen from the side),
 * and its first and last row of ink at its middle column.
 */
interface Lie {
  left: number;
  right: number;
  centre: number;
  /** Rows gained per column to the right. */
  slope: number;
  top: number;
  bottom: number;
}

function lieOf(ink: Uint8Array, width: number, height: number, band: Band): Lie | null {
  const rows = heightOf(band);
  const span = widthOf(band);
  const centre = (band.left + band.right) / 2;
  const from = Math.max(0, band.top - rows);
  const to = Math.min(height - 1, band.bottom + rows);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = from; y <= to; y += 1) {
    for (let x = band.left; x <= band.right; x += 1) {
      if (ink[y * width + x] === 1) {
        xs.push(x - centre);
        ys.push(y - from);
      }
    }
  }
  if (xs.length < 60) return null;
  const reach = Math.ceil(span * 0.03) + 2;
  const profile = new Float64Array(to - from + 1 + 2 * reach);
  const fill = (slope: number): number => {
    profile.fill(0);
    for (let index = 0; index < xs.length; index += 1) {
      const row = Math.round((ys[index] as number) - (xs[index] as number) * slope) + reach;
      if (row >= 0 && row < profile.length) profile[row] = (profile[row] as number) + 1;
    }
    let total = 0;
    for (let row = 0; row < profile.length; row += 1) total += (profile[row] as number) * (profile[row] as number);
    return total;
  };
  let slope = 0;
  let best = -1;
  for (let step = -24; step <= 24; step += 1) {
    const value = fill(step * 0.002);
    if (value > best) {
      best = value;
      slope = step * 0.002;
    }
  }
  fill(slope);
  const need = Math.max(2, span * 0.035);
  let middle = -1;
  for (let y = band.top; y <= band.bottom; y += 1) {
    const row = y - from + reach;
    if (middle < 0 || (profile[row] as number) > (profile[middle] as number)) middle = row;
  }
  if (middle < 0 || (profile[middle] as number) < need) return null;
  let top = middle;
  while (top - 1 >= 0 && (profile[top - 1] as number) >= need) top -= 1;
  let bottom = middle;
  while (bottom + 1 < profile.length && (profile[bottom + 1] as number) >= need) bottom += 1;
  return { left: band.left, right: band.right, centre, slope, top: top - reach + from, bottom: bottom - reach + from };
}

/** Every line of print that has the proportions of a strip line: 44 characters, about forty times wider than high. */
function stripLikeLines(ink: Uint8Array, width: number, height: number): Lie[] {
  const rowInk = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    let total = 0;
    for (let x = 0; x < width; x += 1) total += ink[y * width + x] as number;
    rowInk[y] = total;
  }
  const seen = new Set<string>();
  const lines: Lie[] = [];
  // Several levels: clutter beside the page (a table's edge, a thumb) raises every row by the same amount.
  for (const level of [0.025, 0.05, 0.08, 0.12, 0.18, 0.25]) {
    const need = level * width;
    let start = -1;
    for (let y = 0; y <= height; y += 1) {
      const inked = y < height && (rowInk[y] as number) >= need;
      if (inked && start < 0) start = y;
      if (!inked && start >= 0) {
        const rows = y - start;
        if (rows >= 5 && rows <= height / 3) {
          const stretch = stretchOf(ink, width, start, y - 1);
          const lie = stretch ? lieOf(ink, width, height, { top: start, bottom: y - 1, ...stretch }) : null;
          if (lie) {
            const tall = lie.bottom - lie.top + 1;
            const proportion = (lie.right - lie.left + 1) / tall;
            const key = [Math.round(lie.top / 2), Math.round(lie.bottom / 2), Math.round(lie.left / 4), Math.round(lie.right / 4)].join(':');
            if (proportion >= 26 && proportion <= 60 && tall >= 7 && !seen.has(key)) {
              seen.add(key);
              lines.push(lie);
            }
          }
        }
        start = -1;
      }
    }
  }
  return lines;
}

/** Pairs of lines that sit one under the other as the two lines of a strip do, the lowest on the page first. */
function stripPairs(lines: Lie[]): Array<[Lie, Lie]> {
  const pairs: Array<[Lie, Lie]> = [];
  for (const upper of lines) {
    for (const lower of lines) {
      if (lower.top <= upper.bottom) continue;
      const rows = Math.max(upper.bottom - upper.top, lower.bottom - lower.top) + 1;
      if (Math.abs(upper.bottom - upper.top - (lower.bottom - lower.top)) > rows * 0.3) continue;
      if (Math.abs(upper.left - lower.left) > rows * 1.5 || Math.abs(upper.right - lower.right) > rows * 1.5) continue;
      const between = lower.top - upper.bottom;
      if (between < rows * 0.5 || between > rows * 3) continue;
      pairs.push([upper, lower]);
    }
  }
  return pairs.sort((a, b) => b[1].bottom - a[1].bottom).slice(0, 10);
}

// ── From a line to its 44 characters ────────────────────────────────────────────────────────────────────────

interface Choice {
  char: string;
  score: number;
}

interface LineRead {
  text: string;
  /** For each of the 44 places, the shapes it may hold, the most resembling first. */
  ranked: Choice[][];
  /** Average resemblance of the first choices. */
  resemblance: number;
}

/**
 * Where each of the 44 cells of a line begins and ends. Characters of a strip are evenly spaced, so 45 cuts, evenly
 * spaced, must all fall in the white between characters: the spacing, the start, and a slight widening from one end
 * to the other (a page photographed a little from the side) are chosen so the cuts cross the least ink.
 */
function cutsOf(ink: Uint8Array, width: number, height: number, lie: Lie): Float64Array | null {
  const span = lie.right - lie.left + 1;
  const guess = span / 43.75;
  const from = Math.max(0, Math.floor(lie.left - guess * 1.5));
  const to = Math.min(width - 1, Math.ceil(lie.right + guess * 1.5));
  const columns = new Float64Array(to - from + 1);
  for (let x = from; x <= to; x += 1) {
    const shift = (x - lie.centre) * lie.slope;
    const first = Math.max(0, Math.round(lie.top + shift));
    const last = Math.min(height - 1, Math.round(lie.bottom + shift));
    let total = 0;
    for (let y = first; y <= last; y += 1) total += ink[y * width + x] as number;
    columns[x - from] = total;
  }
  // The same counts spread over a fifth of a character each way: a cut is best not only clear of ink but far from
  // it. Without this, a long run of fillers (narrow, with wide gaps) lets the cuts drift until they split characters.
  const spread = Math.max(1, Math.round(guess * 0.2));
  const near = new Float64Array(columns.length);
  let running = 0;
  for (let x = -spread; x < columns.length; x += 1) {
    if (x + spread < columns.length) running += columns[x + spread] as number;
    if (x - spread - 1 >= 0) running -= columns[x - spread - 1] as number;
    if (x >= 0) near[x] = running / (2 * spread + 1);
  }
  const inkAt = (x: number): number => {
    const at = x - from;
    if (at < 0 || at > columns.length - 1) return 0;
    const low = Math.floor(at);
    const high = Math.min(columns.length - 1, low + 1);
    const part = at - low;
    return (columns[low] as number) * (1 - part) + (columns[high] as number) * part + (near[low] as number) * (1 - part) + (near[high] as number) * part;
  };
  let best: { cost: number; start: number; pitch: number; widening: number } | null = null;
  const pitchStep = Math.max(0.02, guess / 600);
  for (let pitch = span / 44.9; pitch <= span / 42.6; pitch += pitchStep) {
    for (let widening = -0.06; widening <= 0.0601; widening += 0.01) {
      for (let start = lie.left - pitch * 0.6; start <= lie.left + 0.5; start += 0.5) {
        if (start + CELLS * pitch < lie.right - 0.5) continue;
        let cost = 0;
        for (let k = 0; k <= CELLS; k += 1) {
          const cut = start + pitch * (k + (widening * k * (k - CELLS)) / 86);
          cost += inkAt(cut - 1) + 2 * inkAt(cut) + inkAt(cut + 1);
        }
        if (!best || cost < best.cost) best = { cost, start, pitch, widening };
      }
    }
  }
  const chosen = best as { cost: number; start: number; pitch: number; widening: number } | null;
  if (!chosen) return null;
  const cuts = new Float64Array(CELLS + 1);
  for (let k = 0; k <= CELLS; k += 1) cuts[k] = chosen.start + chosen.pitch * (k + (chosen.widening * k * (k - CELLS)) / 86);
  return cuts;
}

const SHIFTS = [-1, 0, 1] as const;
const NO_SHIFT = [0] as const;
const FOUR_PARTS = [0.25, 0.75] as const;
const ONE_PART = [0.5] as const;

/**
 * The 44 characters of a line. `careful` looks at each cell nine times, moved a little each way (the cuts and the
 * rows are never exact) and at four points per square; otherwise once and at one point, to compare ways of cutting.
 */
function readLine(image: GrayImage, lie: Lie, cuts: Float64Array, line: 0 | 1, careful: boolean): LineRead | null {
  const known = loadShapes();
  const rows = lie.bottom - lie.top + 1;
  const cell = new Float32Array(POINTS);
  const ranked: Choice[][] = [];
  const shifts = careful ? SHIFTS : NO_SHIFT;
  const parts = careful ? FOUR_PARTS : ONE_PART;
  let text = '';
  let total = 0;
  for (let k = 0; k < CELLS; k += 1) {
    const left = cuts[k] as number;
    const right = cuts[k + 1] as number;
    const stepX = (right - left) / SHAPE_COLS;
    const stepY = rows / SHAPE_ROWS;
    const top = lie.top + ((left + right) / 2 - lie.centre) * lie.slope;
    const allowed = allowedAt(line, k);
    const best = new Map<string, number>();
    for (const moveX of shifts) {
      for (const moveY of shifts) {
        for (let row = 0; row < SHAPE_ROWS; row += 1) {
          for (let column = 0; column < SHAPE_COLS; column += 1) {
            let dark = 0;
            for (const partY of parts) {
              for (const partX of parts) {
                dark += 255 - sample(image, left + (column + partX + moveX * 0.75) * stepX, top + (row + partY + moveY * 0.75) * stepY);
              }
            }
            cell[row * SHAPE_COLS + column] = dark / (parts.length * parts.length);
          }
        }
        if (!normalise(cell)) continue;
        for (const char of allowed) {
          const shape = known.get(char) as Shape;
          let score = 0;
          for (let index = 0; index < POINTS; index += 1) score += (cell[index] as number) * (shape.values[index] as number);
          if (score > (best.get(char) ?? -1)) best.set(char, score);
        }
      }
    }
    const choices = [...best.entries()].map(([char, score]) => ({ char, score })).sort((a, b) => b.score - a.score);
    if (choices.length === 0) return null;
    ranked.push(choices);
    text += (choices[0] as Choice).char;
    total += (choices[0] as Choice).score;
  }
  return { text, ranked, resemblance: total / CELLS };
}

function moved(cuts: Float64Array, by: number): Float64Array {
  return cuts.map((cut) => cut + by);
}

/**
 * A line's 44 characters, read the best way found. The cuts: its own, or the other line's (the two lines of a strip
 * are printed cell above cell; `ahead` is how far this line starts to the right of the other). The rows: the first
 * and last row of ink are only roughly known (a line that ends in fillers shows little ink at its top and bottom),
 * so they are moved a little each way and the rows that make the characters most resemble the shapes are kept.
 */
function bestRead(image: GrayImage, lie: Lie, own: Float64Array | null, others: Float64Array | null, ahead: number, line: 0 | 1): LineRead | null {
  const candidates: Float64Array[] = [];
  if (own) candidates.push(own);
  if (others) for (const by of [ahead, ahead - 1.5, ahead + 1.5]) candidates.push(moved(others, by));
  let cuts: Float64Array | null = null;
  let quickest = -1;
  for (const candidate of candidates) {
    const read = readLine(image, lie, candidate, line, false);
    if (read && read.resemblance > quickest) {
      quickest = read.resemblance;
      cuts = candidate;
    }
  }
  if (!cuts) return null;
  const unit = (lie.bottom - lie.top + 1) / SHAPE_ROWS;
  let fitted = lie;
  for (let up = -3; up <= 3; up += 1) {
    for (let down = -3; down <= 3; down += 1) {
      if (up === 0 && down === 0) continue;
      const trial = { ...lie, top: lie.top + up * unit, bottom: lie.bottom + down * unit };
      const read = readLine(image, trial, cuts, line, false);
      if (read && read.resemblance > quickest) {
        quickest = read.resemblance;
        fitted = trial;
      }
    }
  }
  return readLine(image, fitted, cuts, line, true);
}

// ── From the 88 characters to a reading that is believed ────────────────────────────────────────────────────

function replaced(text: string, at: number, char: string): string {
  return text.slice(0, at) + char + text.slice(at + 1);
}

/** What a character counts for in the strip's sums: 0 to 9, A is 10… Z is 35, the filler 0. */
function worth(char: string): number {
  if (char === '<') return 0;
  const code = char.charCodeAt(0);
  return code <= 57 ? code - 48 : code - 55;
}

/**
 * When the check digits do not match, the second line is tried again with a character's second choice in place of
 * the first (O for 0, B for 8…), one place or two at a time, and only where the second choice resembled the cell
 * nearly as much. A trial is kept only when every check digit of the strip then matches, and only when it is the one
 * trial that does.
 *
 * The check digits catch one wrong character, not every pair of them: two mistakes can cancel each other. So a
 * reading is always shown to the agent, who compares it with the passport before anything is saved.
 */
export function settleLookAlikes(line1: string, second: Pick<LineRead, 'text' | 'ranked'>, today: string): { line2: string; reading: MrzReading; swapped: number } | null {
  const first = parseMrz(line1, second.text, today);
  if (first?.valid) return { line2: second.text, reading: first, swapped: 0 };
  if (!first) return null;
  const places: Array<{ at: number; char: string; margin: number }> = [];
  second.ranked.forEach((choices, at) => {
    const chosen = choices[0] as Choice;
    for (const other of choices.slice(1, 3)) {
      // A second choice worth ten more or less changes no sum: trying it cannot make the check digits match.
      if (chosen.score - other.score <= SWAP_MARGIN && (worth(other.char) - worth(chosen.char)) % 10 !== 0) places.push({ at, char: other.char, margin: chosen.score - other.score });
    }
  });
  places.sort((a, b) => a.margin - b.margin);
  // Every trial of one place, then of two, is made: when two different trials both satisfy the check digits, the
  // check digits cannot tell which is the passport's, and nothing is believed.
  const found = new Map<string, { line2: string; reading: MrzReading; swapped: number }>();
  const attempt = (line2: string, swapped: number): void => {
    if (found.has(line2)) return;
    const reading = parseMrz(line1, line2, today);
    if (reading?.valid) found.set(line2, { line2, reading, swapped });
  };
  const singles = places.slice(0, MAX_SINGLE_SWAPS);
  for (const one of singles) attempt(replaced(second.text, one.at, one.char), 1);
  const doubles = places.slice(0, MAX_DOUBLE_SWAPS);
  for (let a = 0; a < doubles.length; a += 1) {
    for (let b = a + 1; b < doubles.length; b += 1) {
      const one = doubles[a] as (typeof doubles)[number];
      const two = doubles[b] as (typeof doubles)[number];
      if (one.at !== two.at) attempt(replaced(replaced(second.text, one.at, one.char), two.at, two.char), 2);
    }
  }
  if (found.size !== 1) return null;
  return [...found.values()][0] ?? null;
}

/**
 * The characters to compare with the passport before anything else.
 * First line: no check digit covers it, so every hesitation counts, and so does a letter standing after the names
 * have ended (surname, two fillers, given names, then fillers only).
 * Second line: the hesitations the check digits cannot settle, a second choice worth ten more or less than the first
 * (6, G and Q; 8 and S; 0, A, K, U and the filler…), and a character standing after the optional number has ended.
 */
export function doubtsOf(first: Pick<LineRead, 'text' | 'ranked'>, second: Pick<LineRead, 'ranked'>, line2: string): StripDoubt[] {
  const doubts: StripDoubt[] = [];
  const surnameEnd = first.text.indexOf('<<', 5);
  const namesEnd = surnameEnd < 0 ? -1 : first.text.indexOf('<<', surnameEnd + 2);
  first.ranked.forEach((choices, at) => {
    const [best, next] = choices;
    if (!best) return;
    if (next && best.score - next.score < DOUBT_MARGIN) doubts.push({ line: 1, place: at + 1, read: best.char, other: next.char });
    else if (namesEnd >= 0 && at > namesEnd && best.char !== '<') doubts.push({ line: 1, place: at + 1, read: best.char, other: '<' });
  });
  const optionalEnd = line2.indexOf('<', 28);
  second.ranked.forEach((choices, at) => {
    const read = line2.charAt(at);
    const chosen = choices.find((choice) => choice.char === read) ?? (choices[0] as Choice);
    for (const other of choices) {
      if (other.char === read) continue;
      if (chosen.score - other.score >= BLIND_MARGIN) break;
      if ((worth(other.char) - worth(read)) % 10 === 0) {
        doubts.push({ line: 2, place: at + 1, read, other: other.char });
        return;
      }
    }
    if (optionalEnd >= 28 && at > optionalEnd && at <= 41 && read !== '<') doubts.push({ line: 2, place: at + 1, read, other: '<' });
  });
  return doubts;
}

function readUpright(image: GrayImage, today: string): StripPhotoResult {
  const flatInk = inkOf(image);
  let unsure: { line1: string; line2: string; resemblance: number } | null = null;
  for (const lean of leansOf(flatInk, image.width, image.height)) {
    const level = levelled(image, lean);
    const ink = level === image ? flatInk : inkOf(level);
    const lines = stripLikeLines(ink, level.width, level.height);
    for (const [upper, lower] of stripPairs(lines)) {
      const upperCuts = cutsOf(ink, level.width, level.height, upper);
      const lowerCuts = cutsOf(ink, level.width, level.height, lower);
      const second = bestRead(level, lower, lowerCuts, upperCuts, lower.left - upper.left, 1);
      const first = bestRead(level, upper, upperCuts, lowerCuts, upper.left - lower.left, 0);
      if (!first || !second) continue;
      const resemblance = (first.resemblance + second.resemblance) / 2;
      if (resemblance < MIN_RESEMBLANCE || !first.text.startsWith('P')) continue;
      const settled = settleLookAlikes(first.text, second, today);
      if (settled) {
        const doubts = doubtsOf(first, second, settled.line2);
        // Too many places the check digits cannot vouch for: the picture is not good enough to offer anything.
        if (doubts.filter((doubt) => doubt.line === 2).length <= MAX_BLIND_DOUBTS) {
          return { status: 'read', line1: first.text, line2: settled.line2, reading: settled.reading, swapped: settled.swapped, doubts };
        }
      }
      if (!unsure || resemblance > unsure.resemblance) unsure = { line1: first.text, line2: second.text, resemblance };
    }
  }
  const kept = unsure as { line1: string; line2: string } | null;
  return kept ? { status: 'unsure', line1: kept.line1, line2: kept.line2 } : { status: 'not_found' };
}

/**
 * The strip of the passport shown in a picture, the right way up or upside down. `today` ('YYYY-MM-DD') is what the
 * strip's two-digit years are read against.
 */
export function readStripFromImage(picture: GrayImage, today: string): StripPhotoResult {
  let image = picture;
  while (image.width > STRIP_PHOTO_MAX_WIDTH) image = halved(image);
  if (image.width < STRIP_PHOTO_MIN_WIDTH || image.height < 40) return { status: 'not_found' };
  const upright = readUpright(image, today);
  if (upright.status === 'read') return upright;
  const turned = readUpright(upsideDown(image), today);
  if (turned.status === 'read') return turned;
  return upright.status === 'unsure' ? upright : turned;
}
