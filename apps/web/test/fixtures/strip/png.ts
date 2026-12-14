// Opens the drawn test pictures of this folder (8-bit grey PNG files, not interlaced, made by
// scripts/make-strip-fixtures.py) without a browser: the tests of the strip reader and of the passport screens use them.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GrayImage } from '../../../src/modules/crm/strip-photo';

// The page's own URL class stands in for node's under jsdom, so the folder is found from the plain address.
const folder = join(dirname(fileURLToPath(String(import.meta.url))), '/');

/** What each picture was drawn with: its two lines, or null for the page with no strip. */
export const DRAWN = JSON.parse(readFileSync(folder + 'expected.json', 'utf8')) as Record<string, { line1: string; line2: string; width: number; height: number } | null>;

/** The grey picture of an 8-bit grey PNG file that is not interlaced: all the test pictures are. */
export function grayPng(name: string): GrayImage {
  const file = readFileSync(folder + name);
  if (file.subarray(1, 4).toString('latin1') !== 'PNG') throw new Error(`${name} is not a PNG file`);
  let width = 0;
  let height = 0;
  const packed: Buffer[] = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    const kind = file.subarray(at + 4, at + 8).toString('latin1');
    const body = file.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      // 8 bits, grey, no interlacing.
      if (body[8] !== 8 || body[9] !== 0 || body[12] !== 0) throw new Error(`${name} is not an 8-bit grey picture without interlacing`);
    }
    if (kind === 'IDAT') packed.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(packed));
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (width + 1)] as number;
    for (let x = 0; x < width; x += 1) {
      const value = raw[y * (width + 1) + 1 + x] as number;
      const left = x > 0 ? (data[y * width + x - 1] as number) : 0;
      const up = y > 0 ? (data[(y - 1) * width + x] as number) : 0;
      const corner = x > 0 && y > 0 ? (data[(y - 1) * width + x - 1] as number) : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        guess = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      data[y * width + x] = (value + guess) & 255;
    }
  }
  return { width, height, data };
}

/** The same picture as the RGBA bytes a canvas gives. */
export function rgbaOf(image: GrayImage): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(image.width * image.height * 4);
  for (let index = 0; index < image.data.length; index += 1) {
    const value = image.data[index] as number;
    data.set([value, value, value, 255], index * 4);
  }
  return { width: image.width, height: image.height, data };
}
