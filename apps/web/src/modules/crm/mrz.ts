// Reading the machine-readable strip of a passport: the two lines of 44 characters at the bottom of the identity page
// (ICAO Doc 9303, format TD3). What the strip says is turned into fields, and each of its five check digits is
// recomputed: a wrong digit means a character was mistyped, and the screen says which part to read again.
// Nothing here guesses: a strip that is not a passport's, or not complete, reads as null.

export type MrzPart = 'number' | 'birth_date' | 'expires_on' | 'personal_number' | 'whole';

export interface MrzReading {
  /** "P" and its subtype, without the filler: "P", "PD"… */
  document_code: string;
  /** Three letters as printed; a shorter code (Germany prints "D") keeps its length. */
  issuing_country: string;
  surname: string;
  given_names: string;
  number: string;
  nationality: string;
  /** ISO day, or null when the strip does not hold a real day. */
  birth_date: string | null;
  sex: 'M' | 'F' | null;
  expires_on: string | null;
  /** The optional number of the second line (the CIN on a Moroccan passport), '' when the strip has none. */
  personal_number: string;
  /** One verdict per check digit of the strip. */
  checks: Record<MrzPart, boolean>;
  /** The parts whose check digit does not match, in the order of the strip. */
  failed: MrzPart[];
  /** Every check digit matches and both days are real days. */
  valid: boolean;
}

const LINE = /^[A-Z0-9<]{44}$/;
const WEIGHTS = [7, 3, 1] as const;
const PARTS: readonly MrzPart[] = ['number', 'birth_date', 'expires_on', 'personal_number', 'whole'];

/** A strip line as it is compared and stored: no spaces, capitals. */
export function compactMrzLine(text: string): string {
  return text.replace(/\s/g, '').toUpperCase();
}

function valueOf(char: string): number {
  if (char === '<') return 0;
  const code = char.charCodeAt(0);
  // 0-9 count as themselves, A-Z as 10 to 35.
  return code <= 57 ? code - 48 : code - 55;
}

/** The check digit of a run of strip characters: weights 7, 3, 1 repeated, modulo 10. */
export function mrzCheckDigit(text: string): number {
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) sum += valueOf(text.charAt(index)) * (WEIGHTS[index % 3] as number);
  return sum % 10;
}

function matches(text: string, digit: string): boolean {
  return /^\d$/.test(digit) && mrzCheckDigit(text) === Number(digit);
}

function isRealDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const iso = (year: number, month: number, day: number): string => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/**
 * The strip writes years on two digits. A birth is never in the future: "30" read in 2026 is 1930. A passport lasts
 * ten years at most, so an expiry is read in the fifty years around today: "31" is 2031, "98" is 1998.
 */
function dayOf(yymmdd: string, kind: 'birth' | 'expiry', today: string): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const month = Number(yymmdd.slice(2, 4));
  const day = Number(yymmdd.slice(4, 6));
  const thisYear = Number(today.slice(0, 4));
  const century = Math.floor(thisYear / 100) * 100;
  let year = century + yy;
  if (kind === 'birth') {
    if (iso(year, month, day) > today) year -= 100;
  } else if (year > thisYear + 50) year -= 100;
  else if (year < thisYear - 50) year += 100;
  return isRealDay(year, month, day) ? iso(year, month, day) : null;
}

const words = (text: string): string => text.replace(/</g, ' ').replace(/\s+/g, ' ').trim();

/** What a passport's two strip lines say, or null when they are not the complete strip of a passport. */
export function parseMrz(line1: string, line2: string, today: string): MrzReading | null {
  const first = compactMrzLine(line1);
  const second = compactMrzLine(line2);
  if (!LINE.test(first) || !LINE.test(second) || !first.startsWith('P')) return null;

  const [surname = '', given = ''] = first.slice(5).split('<<');
  const number = second.slice(0, 9);
  const birth = second.slice(13, 19);
  const expiry = second.slice(21, 27);
  const personal = second.slice(28, 42);
  const personalDigit = second.charAt(42);
  const sex = second.charAt(20);
  const birthDate = dayOf(birth, 'birth', today);
  const expiresOn = dayOf(expiry, 'expiry', today);

  const checks: Record<MrzPart, boolean> = {
    number: matches(number, second.charAt(9)),
    birth_date: matches(birth, second.charAt(19)) && birthDate !== null,
    expires_on: matches(expiry, second.charAt(27)) && expiresOn !== null,
    // An empty personal number may carry "<" in place of its digit.
    personal_number: matches(personal, personalDigit) || (personalDigit === '<' && /^<+$/.test(personal)),
    whole: matches(second.slice(0, 10) + second.slice(13, 20) + second.slice(21, 43), second.charAt(43)),
  };
  const failed = PARTS.filter((part) => !checks[part]);

  return {
    document_code: first.slice(0, 2).replace(/</g, ''),
    issuing_country: first.slice(2, 5).replace(/</g, ''),
    surname: words(surname),
    given_names: words(given),
    number: number.replace(/</g, ''),
    nationality: second.slice(10, 13).replace(/</g, ''),
    birth_date: birthDate,
    sex: sex === 'M' || sex === 'F' ? sex : null,
    expires_on: expiresOn,
    personal_number: personal.replace(/</g, ''),
    checks,
    failed,
    valid: failed.length === 0,
  };
}

/** "BENNANI" → "Bennani", "EL IDRISSI" → "El Idrissi": how a name of the strip is written on a customer's record. */
export function nameFromStrip(text: string): string {
  return text
    .toLowerCase()
    .split(' ')
    .map((word) =>
      word
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('-'),
    )
    .join(' ');
}

/** The same name whatever its capitals, accents, hyphens and spaces: what the strip can and cannot write. */
export function sameStripName(a: string, b: string): boolean {
  const flat = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z]/g, '');
  return flat(a) === flat(b);
}
