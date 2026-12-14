// The rules of the passport strip and of the identity photo, tested as numbers and text: no screen, no browser.
// The first strip is the specimen printed in ICAO Doc 9303 (a made-up person of the made-up country "Utopia").
import { describe, expect, it } from 'vitest';
import { compactMrzLine, mrzCheckDigit, nameFromStrip, parseMrz, sameStripName } from '../src/modules/crm/mrz';
import { MAX_ZOOM, PHOTO_FORMATS, backgroundShare, cropBox, hasWhiteBackground, isTooSmall, photoFormat } from '../src/modules/crm/photo-lib';

const TODAY = '2026-12-14';
const SPECIMEN_1 = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<';
const SPECIMEN_2 = 'L898902C36UTO7408122F1204159ZE184226B<<<<<10';

/** A second line with its five check digits worked out, so a test can state the fields and nothing else. */
function secondLine(parts: { number: string; nationality: string; birth: string; sex: string; expiry: string; personal?: string }): string {
  const number = parts.number.padEnd(9, '<');
  const personal = (parts.personal ?? '').padEnd(14, '<');
  const numberDigit = mrzCheckDigit(number);
  const birthDigit = mrzCheckDigit(parts.birth);
  const expiryDigit = mrzCheckDigit(parts.expiry);
  const personalDigit = mrzCheckDigit(personal);
  const whole = mrzCheckDigit(`${number}${numberDigit}${parts.birth}${birthDigit}${parts.expiry}${expiryDigit}${personal}${personalDigit}`);
  return `${number}${numberDigit}${parts.nationality}${parts.birth}${birthDigit}${parts.sex}${parts.expiry}${expiryDigit}${personal}${personalDigit}${whole}`;
}

const firstLine = (country: string, surname: string, given: string): string => `P<${country}${surname.replace(/ /g, '<')}<<${given.replace(/ /g, '<')}`.padEnd(44, '<');

const replaceAt = (text: string, index: number, char: string): string => text.slice(0, index) + char + text.slice(index + 1);

describe('the passport strip', () => {
  it('computes a check digit with the weights 7, 3, 1', () => {
    expect(mrzCheckDigit('L898902C3')).toBe(6);
    expect(mrzCheckDigit('740812')).toBe(2);
    expect(mrzCheckDigit('120415')).toBe(9);
    expect(mrzCheckDigit('ZE184226B<<<<<')).toBe(1);
    expect(mrzCheckDigit('<<<<<<<<<<<<<<')).toBe(0);
  });

  it('reads every field of the ICAO specimen and finds its five check digits right', () => {
    const reading = parseMrz(SPECIMEN_1, SPECIMEN_2, TODAY);
    expect(reading).toEqual({
      document_code: 'P',
      issuing_country: 'UTO',
      surname: 'ERIKSSON',
      given_names: 'ANNA MARIA',
      number: 'L898902C3',
      nationality: 'UTO',
      birth_date: '1974-08-12',
      sex: 'F',
      expires_on: '2012-04-15',
      personal_number: 'ZE184226B',
      checks: { number: true, birth_date: true, expires_on: true, personal_number: true, whole: true },
      failed: [],
      valid: true,
    });
  });

  it('reads a strip typed in small letters with spaces', () => {
    const typed = `${SPECIMEN_1.toLowerCase().slice(0, 20)} ${SPECIMEN_1.toLowerCase().slice(20)}`;
    expect(compactMrzLine(typed)).toBe(SPECIMEN_1);
    expect(parseMrz(typed, ` ${SPECIMEN_2.toLowerCase()} `, TODAY)?.valid).toBe(true);
  });

  it('names the part of the strip that holds a mistyped character', () => {
    // An "8" read as a "B" in the passport number.
    const wrongNumber = parseMrz(SPECIMEN_1, replaceAt(SPECIMEN_2, 1, 'B'), TODAY);
    expect(wrongNumber?.valid).toBe(false);
    expect(wrongNumber?.failed).toEqual(['number', 'whole']);

    const wrongBirth = parseMrz(SPECIMEN_1, replaceAt(SPECIMEN_2, 14, '5'), TODAY);
    expect(wrongBirth?.failed).toEqual(['birth_date', 'whole']);

    const wrongExpiry = parseMrz(SPECIMEN_1, replaceAt(SPECIMEN_2, 22, '3'), TODAY);
    expect(wrongExpiry?.failed).toEqual(['expires_on', 'whole']);

    const wrongPersonal = parseMrz(SPECIMEN_1, replaceAt(SPECIMEN_2, 30, '7'), TODAY);
    expect(wrongPersonal?.failed).toEqual(['personal_number', 'whole']);

    // The nationality and the sex have no digit of their own; only the fields above are covered by a digit.
    const wrongLast = parseMrz(SPECIMEN_1, replaceAt(SPECIMEN_2, 43, '4'), TODAY);
    expect(wrongLast?.failed).toEqual(['whole']);
  });

  it('refuses a letter where a check digit stands', () => {
    const reading = parseMrz(SPECIMEN_1, replaceAt(SPECIMEN_2, 9, 'O'), TODAY);
    expect(reading?.checks.number).toBe(false);
  });

  it('reads two-digit years the only way that makes sense on the day of reading', () => {
    const line1 = firstLine('MAR', 'EL IDRISSI', 'SALMA');
    const old = parseMrz(line1, secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '300101', sex: 'F', expiry: '310430' }), TODAY);
    expect(old?.valid).toBe(true);
    expect(old?.birth_date).toBe('1930-01-01');
    expect(old?.expires_on).toBe('2031-04-30');

    const child = parseMrz(line1, secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '240229', sex: 'M', expiry: '290228' }), TODAY);
    expect(child?.birth_date).toBe('2024-02-29');
    expect(child?.sex).toBe('M');

    // Born later this year, read in December: still this century. Born "tomorrow": last century.
    expect(parseMrz(line1, secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '261214', sex: 'F', expiry: '311213' }), TODAY)?.birth_date).toBe('2026-12-14');
    expect(parseMrz(line1, secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '261215', sex: 'F', expiry: '311213' }), TODAY)?.birth_date).toBe('1926-12-15');

    // A passport that ran out long ago is still read in the right century.
    expect(parseMrz(line1, secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '700101', sex: 'F', expiry: '980101' }), TODAY)?.expires_on).toBe('1998-01-01');
  });

  it('does not accept a day that does not exist, even with its digit right', () => {
    const reading = parseMrz(firstLine('MAR', 'TAZI', 'OMAR'), secondLine({ number: 'CD7654321', nationality: 'MAR', birth: '740231', sex: 'M', expiry: '310430' }), TODAY);
    expect(reading?.birth_date).toBeNull();
    expect(reading?.checks.birth_date).toBe(false);
    expect(reading?.valid).toBe(false);
  });

  it('reads a strip with no personal number, with a digit or a filler as its check', () => {
    const line1 = firstLine('MAR', 'TAZI', 'OMAR');
    const withDigit = secondLine({ number: 'CD7654321', nationality: 'MAR', birth: '850610', sex: 'M', expiry: '310430' });
    expect(withDigit.charAt(42)).toBe('0');
    const reading = parseMrz(line1, withDigit, TODAY);
    expect(reading?.valid).toBe(true);
    expect(reading?.personal_number).toBe('');

    // Some countries print "<" in place of that digit; the last digit of the line is the same either way.
    expect(parseMrz(line1, replaceAt(withDigit, 42, '<'), TODAY)?.valid).toBe(true);
  });

  it('reads the sex as unknown when the strip leaves it open, and a short country code as printed', () => {
    const reading = parseMrz(firstLine('D<<', 'MUSTERMANN', 'ERIKA'), secondLine({ number: 'C01X00T47', nationality: 'D<<', birth: '640812', sex: '<', expiry: '310430' }), TODAY);
    expect(reading?.valid).toBe(true);
    expect(reading?.sex).toBeNull();
    expect(reading?.issuing_country).toBe('D');
    expect(reading?.nationality).toBe('D');
  });

  it('reads nothing from lines that are not the complete strip of a passport', () => {
    expect(parseMrz(SPECIMEN_1.slice(0, 43), SPECIMEN_2, TODAY)).toBeNull();
    expect(parseMrz(SPECIMEN_1, `${SPECIMEN_2}0`, TODAY)).toBeNull();
    expect(parseMrz(SPECIMEN_1.replace('<', '-'), SPECIMEN_2, TODAY)).toBeNull();
    // An identity card or a visa starts with another letter.
    expect(parseMrz(`I${SPECIMEN_1.slice(1)}`, SPECIMEN_2, TODAY)).toBeNull();
    expect(parseMrz(`V${SPECIMEN_1.slice(1)}`, SPECIMEN_2, TODAY)).toBeNull();
    expect(parseMrz('', '', TODAY)).toBeNull();
  });

  it('writes a name of the strip the way a record writes it, and knows the same name under another spelling', () => {
    expect(nameFromStrip('BENNANI')).toBe('Bennani');
    expect(nameFromStrip('EL IDRISSI')).toBe('El Idrissi');
    expect(nameFromStrip('AIT-BEN ALI')).toBe('Ait-Ben Ali');
    expect(nameFromStrip('')).toBe('');

    expect(sameStripName('EL FASSI', 'El Fassi')).toBe(true);
    expect(sameStripName('BENALI', 'Ben Ali')).toBe(true);
    expect(sameStripName('AIT BENHADDOU', 'Aït-Benhaddou')).toBe(true);
    expect(sameStripName('EL FASSI', 'El Fassy')).toBe(false);
  });
});

/** RGBA bytes of a picture painted by a function of (x, y). */
function picture(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue] = paint(x, y);
      pixels.set([red, green, blue, 255], (y * width + x) * 4);
    }
  }
  return pixels;
}

describe('the identity photo', () => {
  it('offers the three formats, each with its size', () => {
    expect(PHOTO_FORMATS.map((format) => format.id)).toEqual(['id_35x45', 'sa_evisa', 'square_51']);
    // 35 × 45 mm at 600 dots per inch.
    expect(photoFormat('id_35x45')).toMatchObject({ width: 826, height: 1062 });
    expect(photoFormat('sa_evisa')).toEqual({ id: 'sa_evisa', width: 200, height: 200, maxBytes: 100_000 });
    expect(photoFormat('square_51')).toMatchObject({ width: 1200, height: 1200 });
  });

  it('keeps the largest frame of the format the picture holds, in its middle', () => {
    const box = cropBox(4000, 3000, photoFormat('id_35x45'), 1, 0.5, 0.5);
    expect(box.height).toBe(3000);
    expect(box.width).toBeCloseTo((3000 * 826) / 1062, 6);
    expect(box.x).toBeCloseTo((4000 - box.width) / 2, 6);
    expect(box.y).toBe(0);

    // A tall picture and a square format: the width decides.
    expect(cropBox(600, 2000, photoFormat('square_51'), 1, 0.5, 0.5)).toEqual({ x: 0, y: 700, width: 600, height: 600 });
  });

  it('zooms into a smaller part and slides it without ever leaving the picture', () => {
    const format = photoFormat('square_51');
    expect(cropBox(2000, 1000, format, 2, 0, 0)).toEqual({ x: 0, y: 0, width: 500, height: 500 });
    expect(cropBox(2000, 1000, format, 2, 1, 1)).toEqual({ x: 1500, y: 500, width: 500, height: 500 });
    // Values out of range are brought back in.
    expect(cropBox(2000, 1000, format, 2, 7, -3)).toEqual({ x: 1500, y: 0, width: 500, height: 500 });
    expect(cropBox(2000, 1000, format, 0.2, 0.5, 0.5).width).toBe(1000);
    expect(cropBox(2000, 1000, format, 99, 0.5, 0.5).width).toBe(1000 / MAX_ZOOM);
  });

  it('warns when the kept part is less than half the size the format prints', () => {
    const format = photoFormat('id_35x45');
    expect(isTooSmall({ x: 0, y: 0, width: 412, height: 530 }, format)).toBe(true);
    expect(isTooSmall({ x: 0, y: 0, width: 413, height: 531 }, format)).toBe(false);
    expect(isTooSmall({ x: 0, y: 0, width: 150, height: 150 }, photoFormat('sa_evisa'))).toBe(false);
  });

  it('finds a white background white, whatever stands in the middle of the picture', () => {
    const width = 60;
    const height = 77;
    const white = picture(width, height, () => [250, 250, 248]);
    expect(backgroundShare(white, width, height)).toBe(1);
    expect(hasWhiteBackground(white, width, height)).toBe(true);

    // Dark hair and a dark jacket in the middle and at the bottom: the corners are still the wall.
    const portrait = picture(width, height, (x, y) => (x > 15 && x < 45 && y > 5 ? [40, 30, 25] : y > 50 ? [20, 20, 60] : [245, 245, 245]));
    expect(hasWhiteBackground(portrait, width, height)).toBe(true);
  });

  it('finds a coloured, grey or cream wall not white', () => {
    const width = 60;
    const height = 77;
    expect(hasWhiteBackground(picture(width, height, () => [70, 110, 200]), width, height)).toBe(false);
    expect(hasWhiteBackground(picture(width, height, () => [150, 150, 150]), width, height)).toBe(false);
    expect(hasWhiteBackground(picture(width, height, () => [255, 240, 200]), width, height)).toBe(false);
    expect(backgroundShare(picture(width, height, () => [70, 110, 200]), width, height)).toBe(0);
  });

  it('lets a small shadow in one corner pass, and not a wall that is half in the dark', () => {
    const width = 100;
    const height = 100;
    // The corners watched are 14 pixels wide and 22 high on each side: 616 pixels. A shadow of 4 × 10 covers 40 of them.
    const smallShadow = picture(width, height, (x, y) => (x < 4 && y < 10 ? [120, 120, 120] : [248, 248, 248]));
    expect(backgroundShare(smallShadow, width, height)).toBeCloseTo(1 - 40 / 616, 6);
    expect(hasWhiteBackground(smallShadow, width, height)).toBe(true);

    const halfDark = picture(width, height, (x) => (x < 50 ? [110, 110, 110] : [248, 248, 248]));
    expect(backgroundShare(halfDark, width, height)).toBeCloseTo(0.5, 6);
    expect(hasWhiteBackground(halfDark, width, height)).toBe(false);
  });

  it('judges nothing from an empty picture', () => {
    expect(backgroundShare(new Uint8ClampedArray(0), 0, 0)).toBe(0);
  });
});
