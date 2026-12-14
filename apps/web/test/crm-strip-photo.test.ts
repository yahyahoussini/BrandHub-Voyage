// Reading the passport strip from a picture: the reader is given the drawn test pictures of test/fixtures/strip (made
// by scripts/make-strip-fixtures.py: invented identity pages, flat, tilted on a dark table, small, strip alone, and a
// page with no strip) and must give back exactly the two lines each one was drawn with.
// These are drawings in the strip's own font, made worse on purpose. No real passport and no real phone photo is here.
import { describe, expect, it } from 'vitest';
import { parseMrz } from '../src/modules/crm/mrz';
import { allowedAt, doubtsOf, grayFromRgba, readStripFromImage, settleLookAlikes, type GrayImage } from '../src/modules/crm/strip-photo';
import { DRAWN, grayPng } from './fixtures/strip/png';

const TODAY = '2026-12-14';

function turned(image: GrayImage): GrayImage {
  const data = new Uint8Array(image.data.length);
  for (let index = 0; index < data.length; index += 1) data[index] = image.data[data.length - 1 - index] as number;
  return { ...image, data };
}

function doubled(image: GrayImage): GrayImage {
  const width = image.width * 2;
  const height = image.height * 2;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data[y * width + x] = image.data[(y >> 1) * image.width + (x >> 1)] as number;
  return { width, height, data };
}

const expected = DRAWN;

describe('reading the strip from a picture', () => {
  for (const [name, lines] of Object.entries(expected)) {
    if (!lines) continue;
    it('reads ' + name + ' exactly as it was drawn', () => {
      const picture = grayPng(name);
      expect([picture.width, picture.height]).toEqual([lines.width, lines.height]);
      const result = readStripFromImage(picture, TODAY);
      expect(result).toMatchObject({ status: 'read', line1: lines.line1, line2: lines.line2 });
      if (result.status === 'read') {
        expect(result.reading.valid).toBe(true);
        expect(result.reading.failed).toEqual([]);
      }
    });
  }

  it('reads a picture held upside down', () => {
    const lines = expected['scan-flat.png'] as { line1: string; line2: string };
    expect(readStripFromImage(turned(grayPng('scan-flat.png')), TODAY)).toMatchObject({ status: 'read', line1: lines.line1, line2: lines.line2 });
  });

  it('reads a picture far larger than it needs', () => {
    const lines = expected['phone-table.png'] as { line1: string; line2: string };
    expect(readStripFromImage(doubled(grayPng('phone-table.png')), TODAY)).toMatchObject({ status: 'read', line1: lines.line1, line2: lines.line2 });
  });

  it('finds nothing on a page of text with no strip, on a blank picture, or on one too small', () => {
    expect(readStripFromImage(grayPng('no-strip.png'), TODAY).status).not.toBe('read');
    expect(readStripFromImage({ width: 800, height: 500, data: new Uint8Array(800 * 500).fill(255) }, TODAY)).toEqual({ status: 'not_found' });
    expect(readStripFromImage({ width: 800, height: 500, data: new Uint8Array(800 * 500) }, TODAY)).toEqual({ status: 'not_found' });
    expect(readStripFromImage({ width: 200, height: 100, data: new Uint8Array(200 * 100).fill(255) }, TODAY)).toEqual({ status: 'not_found' });
  });

  it('does not believe a strip where one digit is not the passport\'s', () => {
    // On the flat scan the second line sits on rows 301 to 321 and its 44 characters start at column 64, 19.84 apart.
    // The first digit of the birth date (a 9) is covered with a copy of the next one (a 0): every character is still
    // clear, but the birth date's check digit and the whole line's no longer match.
    const picture = grayPng('scan-flat.png');
    const changed = { ...picture, data: Uint8Array.from(picture.data) };
    const column = (place: number) => Math.round(64 + place * 19.84);
    for (let y = 296; y <= 326; y += 1) {
      for (let x = 0; x < 20; x += 1) changed.data[y * picture.width + column(13) + x] = picture.data[y * picture.width + column(14) + x] as number;
    }
    const result = readStripFromImage(changed, TODAY);
    expect(result.status).toBe('unsure');
    if (result.status === 'unsure') {
      expect(result.line2.slice(13, 19)).toBe('000215');
      expect(parseMrz(result.line1, result.line2, TODAY)?.failed).toEqual(['birth_date', 'whole']);
    }
  });
});

describe('what the strip may hold at each place', () => {
  it('keeps letters out of the dates and digits out of the country', () => {
    expect(allowedAt(0, 0)).not.toContain('0');
    expect(allowedAt(0, 5)).toContain('<');
    expect(allowedAt(0, 5)).not.toContain('5');
    expect(allowedAt(1, 0)).toContain('0');
    expect(allowedAt(1, 0)).toContain('O');
    expect(allowedAt(1, 9)).toBe('0123456789');
    expect(allowedAt(1, 11)).not.toContain('0');
    expect(allowedAt(1, 15)).toBe('0123456789');
    expect(allowedAt(1, 20)).toBe('MF<');
    expect(allowedAt(1, 30)).toContain('B');
    expect(allowedAt(1, 42)).toContain('<');
    expect(allowedAt(1, 43)).toBe('0123456789');
  });
});

describe('settling look-alike characters with the check digits', () => {
  const line1 = 'P<MAROUBOSSI<<SOLOMON<ISIDORE<<<<<<<<<<<<<<<';
  const line2 = 'OB0158S502MAR0111089M3501014BO80151S<<<<<<68';
  /** A reading of the second line where every place is sure, except the ones given: [place, what was read, how close the right one was]. */
  const read = (wrong: Array<[number, string, number]>) => {
    let text = line2;
    const ranked = [...line2].map((char) => [{ char, score: 0.9 }]);
    for (const [at, char, margin] of wrong) {
      text = text.slice(0, at) + char + text.slice(at + 1);
      ranked[at] = [{ char, score: 0.9 }, { char: line2[at] as string, score: 0.9 - margin }];
    }
    return { text, ranked };
  };

  it('keeps a reading whose check digits already match', () => {
    expect(parseMrz(line1, line2, TODAY)?.valid).toBe(true);
    expect(settleLookAlikes(line1, read([]), TODAY)).toMatchObject({ line2, swapped: 0 });
  });

  it('puts back one look-alike, then two, when the check digits then match', () => {
    expect(settleLookAlikes(line1, read([[0, '0', 0.03]]), TODAY)).toMatchObject({ line2, swapped: 1 });
    expect(settleLookAlikes(line1, read([[1, '8', 0.02], [29, '0', 0.05]]), TODAY)).toMatchObject({ line2, swapped: 2 });
  });

  it('never swaps a character that was read clearly, nor tries a second choice the check digits cannot tell apart', () => {
    // The right character resembled the cell far less than what was read: it is not tried.
    expect(settleLookAlikes(line1, read([[0, '0', 0.3]]), TODAY)).toBeNull();
    // The M of the country read as a W, with a second choice worth ten less (C for M would be the same): swapping
    // one for the other changes no sum, so it is not a trial, and the wrong date beside it is left unsettled.
    const blind = read([[13, '8', 0.3]]);
    blind.ranked[10] = [{ char: 'M', score: 0.9 }, { char: 'W', score: 0.89 }];
    expect(settleLookAlikes(line1, blind, TODAY)).toBeNull();
  });

  it('gives up on three mistakes rather than guess', () => {
    expect(settleLookAlikes(line1, read([[0, '0', 0.02], [1, '8', 0.02], [29, '0', 0.02]]), TODAY)).toBeNull();
  });

  it('believes nothing when two different trials both satisfy the check digits', () => {
    // The O of the personal number was read as a 0, nearly a tie. Turning it back is the one trial that matches.
    expect(settleLookAlikes(line1, read([[29, '0', 0.02]]), TODAY)).toMatchObject({ line2, swapped: 1 });
    // If the true 0 two places further was nearly read as a Q as well, turning that one instead weighs the same in
    // the sums (72 and 182 both end the same way): two different lines match, the check digits cannot tell which is
    // the passport's, and nothing is believed.
    const tie = read([[29, '0', 0.02]]);
    tie.ranked[31] = [{ char: '0', score: 0.9 }, { char: 'Q', score: 0.89 }];
    const other = tie.text.slice(0, 31) + 'Q' + tie.text.slice(32);
    expect(parseMrz(line1, other, TODAY)?.valid).toBe(true);
    expect(settleLookAlikes(line1, tie, TODAY)).toBeNull();
  });
});

describe('the characters to compare with the passport', () => {
  const sure = (text: string) => ({ text, ranked: [...text].map((char) => [{ char, score: 0.9 }, { char: char === 'X' ? 'K' : 'X', score: 0.5 }]) });
  const line1 = 'P<MAROUBOSSI<<SOLOMON<ISIDORE<<<<<<<<<<<<<<<';
  const line2 = 'OB0158S502MAR0111089M3501014BO80151S<<<<<<68';

  it('reports nothing when every character was read clearly', () => {
    expect(doubtsOf(sure(line1), sure(line2), line2)).toEqual([]);
  });

  it('reports any hesitation in the names, which no check digit covers', () => {
    const first = sure(line1);
    first.ranked[6] = [{ char: 'U', score: 0.8 }, { char: 'O', score: 0.78 }];
    expect(doubtsOf(first, sure(line2), line2)).toEqual([{ line: 1, place: 7, read: 'U', other: 'O' }]);
  });

  it('reports a letter standing after the names have ended, however clearly it was read', () => {
    const first = sure(line1.slice(0, 40) + 'K<<W');
    expect(doubtsOf(first, sure(line2), line2)).toEqual([
      { line: 1, place: 41, read: 'K', other: '<' },
      { line: 1, place: 44, read: 'W', other: '<' },
    ]);
  });

  it('reports, in the second line, only what the check digits cannot settle: a second choice worth ten more or less', () => {
    const second = sure(line2);
    // S or 8: worth 28 and 8, no sum changes. Reported, even from a little further away.
    second.ranked[6] = [{ char: 'S', score: 0.8 }, { char: '8', score: 0.72 }];
    // B or 8: worth 11 and 8, the check digits tell them apart. Not reported.
    second.ranked[1] = [{ char: 'B', score: 0.8 }, { char: '8', score: 0.79 }];
    expect(doubtsOf(sure(line1), second, line2)).toEqual([{ line: 2, place: 7, read: 'S', other: '8' }]);
  });

  it('reports a character standing after the optional number has ended', () => {
    // A K is worth 20 and a filler 0: the check digits see no difference.
    const changed = line2.slice(0, 40) + 'K' + line2.slice(41);
    expect(doubtsOf(sure(line1), sure(changed), changed)).toEqual([{ line: 2, place: 41, read: 'K', other: '<' }]);
  });
});

describe('the grey picture of a canvas', () => {
  it('weighs red, green and blue as the eye does', () => {
    const gray = grayFromRgba([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255], 2, 2);
    expect([...gray.data]).toEqual([255, 0, 76, 150]);
    expect([gray.width, gray.height]).toEqual([2, 2]);
  });
});
