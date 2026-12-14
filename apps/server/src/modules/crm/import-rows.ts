// From the lines of an uploaded list to people: each line is read with the columns the agency matched, and what cannot
// be read is said, line by line. Nothing here touches the database; import.ts compares the people read with those recorded.
import type { PersonRelation } from '@voyage/shared';
import type { Cell } from './import-file';
import type { ImportField, ImportPurpose } from './import-fields';
import { cleanCell, isArabic, type RelationRead, readCivility, readCountry, readDay, readEmail, readIdNumber, readPhones, readRelation, readRoom, readSex, splitFullName } from './import-values';
import { sexOfCivility } from './persons';

/** Something a person should know about a line. An error keeps the line out; a warning does not. */
export interface Problem {
  code: string;
  field?: ImportField;
}

export interface ReadPassport {
  number: string;
  expires_on: string;
  issued_on?: string;
  issuing_country?: string;
}

/** One line of the list, as understood. */
export interface ReadLine {
  /** The line number in the sheet, as Excel shows it. */
  line: number;
  /** What the file says in each matched column, for the person checking the preview. */
  cells: Partial<Record<ImportField, string>>;
  /** The fields of the person. Empty of meaning when `errors` is not empty. */
  person: Record<string, string | null>;
  passport: ReadPassport | null;
  /** The passport number the line gives, also when the passport itself cannot be recorded (no expiry): it still says who this is. */
  passport_number: string | null;
  /** The family or file this line belongs to, as a key that compares equal for every line of the group. */
  family: string | null;
  relation: PersonRelation | 'head' | null;
  /** The room asked for, as its number of beds (0 = no bed of their own). */
  room: number | null;
  errors: Problem[];
  warnings: Problem[];
}

const TEXT_LIMITS: Partial<Record<ImportField, number>> = {
  last_name: 100,
  first_name: 100,
  last_name_ar: 100,
  first_name_ar: 100,
  birth_place: 120,
  address: 300,
  city: 100,
  profession: 120,
  emergency_name: 120,
  special_needs: 1000,
  notes: 2000,
};

const PLAIN_TEXT_FIELDS: ImportField[] = ['birth_place', 'address', 'city', 'profession', 'emergency_name', 'special_needs', 'notes'];

export interface ReadContext {
  purpose: ImportPurpose;
  /** Today's date where the agency is. */
  today: string;
}

/** Reads one line. `cells` holds the text of each matched column; a column that is not matched is not in it. */
export function readLine(line: number, source: Partial<Record<ImportField, Cell>>, context: ReadContext): ReadLine {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const person: Record<string, string | null> = {};
  const cells: Partial<Record<ImportField, string>> = {};
  for (const [field, cell] of Object.entries(source) as [ImportField, Cell][]) {
    const text = cleanCell(cell.text);
    if (text !== '') cells[field] = text.length > 200 ? `${text.slice(0, 200)}…` : text;
  }
  const text = (field: ImportField): string => cleanCell(source[field]?.text ?? '');
  const thisYear = Number(context.today.slice(0, 4));

  // ── Names ──
  let lastName = text('last_name');
  let firstName = text('first_name');
  if (!lastName || !firstName) {
    const whole = text('full_name');
    const wholeFirst = text('full_name_first');
    const split = whole ? splitFullName(whole, 'last_first') : wholeFirst ? splitFullName(wholeFirst, 'first_last') : null;
    if (split) {
      if (!lastName && !firstName && split.guessed) warnings.push({ code: 'name_split_guessed', field: whole ? 'full_name' : 'full_name_first' });
      lastName ||= split.last_name;
      firstName ||= split.first_name;
    }
  }
  if (!lastName || !firstName) errors.push({ code: 'name_incomplete', field: !lastName ? 'last_name' : 'first_name' });
  let lastNameAr = text('last_name_ar');
  let firstNameAr = text('first_name_ar');
  // Names written in Arabic in the main columns are the Arabic names; they stay in the main columns too, which cannot be
  // empty, until someone types the Latin spelling of the passport.
  if (lastName && firstName && (isArabic(lastName) || isArabic(firstName))) {
    lastNameAr ||= isArabic(lastName) ? lastName : '';
    firstNameAr ||= isArabic(firstName) ? firstName : '';
    warnings.push({ code: 'latin_name_missing', field: 'last_name' });
  }
  person.last_name = lastName || null;
  person.first_name = firstName || null;
  person.last_name_ar = lastNameAr || null;
  person.first_name_ar = firstNameAr || null;

  // ── Civility and sex ──
  const civility = readCivility(text('civility'));
  if (civility === null) warnings.push({ code: 'civility_unreadable', field: 'civility' });
  person.civility = civility ?? null;
  let sex = readSex(text('sex'));
  const sexUnreadable = sex === null;
  if (sexUnreadable) warnings.push({ code: 'sex_unreadable', field: 'sex' });
  const implied = sexOfCivility(civility);
  if (sex && implied && sex !== implied) errors.push({ code: 'civility_sex_mismatch', field: 'sex' });
  sex ??= implied;
  if (!sex && !sexUnreadable) warnings.push({ code: 'sex_missing', field: 'sex' });
  person.sex = sex ?? null;

  // ── Birth ──
  const birth = source.birth_date ? readDay(source.birth_date, { twoDigitYear: 'past', thisYear }) : { kind: 'empty' as const };
  person.birth_date = null;
  if (birth.kind === 'bad') errors.push({ code: 'birth_date_unreadable', field: 'birth_date' });
  else if (birth.kind === 'year') warnings.push({ code: 'birth_year_only', field: 'birth_date' });
  else if (birth.kind === 'empty') warnings.push({ code: 'birth_date_missing', field: 'birth_date' });
  else if (birth.day < '1900-01-01' || birth.day > context.today) errors.push({ code: 'birth_date_out_of_range', field: 'birth_date' });
  else person.birth_date = birth.day;

  // ── Nationality: a word that names no country is not replaced by a guess ──
  const nationality = readCountry(text('nationality'));
  if (nationality === null) errors.push({ code: 'nationality_unreadable', field: 'nationality' });
  else if (nationality) person.nationality = nationality;

  // ── Numbers. A word where the number should be ("néant", "en cours") means there is none; a number that cannot be one is an error. ──
  const idNumber = (field: ImportField, code: string): string | null => {
    const raw = text(field);
    const value = readIdNumber(raw);
    if (value === null) (/\d/.test(raw) || /[٠-٩۰-۹]/.test(raw) ? errors : warnings).push({ code, field });
    return value ?? null;
  };
  person.cin = idNumber('cin', 'cin_unreadable');

  // ── Phones ──
  const phones = readPhones(source.phone?.text ?? '');
  if (phones.bad) warnings.push({ code: 'phone_unreadable', field: 'phone' });
  const single = (field: ImportField): string | null => {
    const read = readPhones(source[field]?.text ?? '');
    if (read.bad) warnings.push({ code: 'phone_unreadable', field });
    return read.phones[0] ?? null;
  };
  person.phone = phones.phones[0] ?? null;
  person.phone2 = single('phone2') ?? phones.phones[1] ?? null;
  if (person.phone2 === person.phone) person.phone2 = null;
  person.whatsapp = single('whatsapp');
  person.emergency_phone = single('emergency_phone');
  const email = readEmail(text('email'));
  if (email === null) warnings.push({ code: 'email_unreadable', field: 'email' });
  person.email = email ?? null;

  // ── Plain text ──
  for (const field of PLAIN_TEXT_FIELDS) person[field] = text(field) || null;
  for (const [field, limit] of Object.entries(TEXT_LIMITS) as [ImportField, number][]) {
    if ((person[field]?.length ?? 0) > limit) errors.push({ code: 'too_long', field });
  }

  // ── Passport: recorded only whole, with its number and its expiry date ──
  let passport: ReadPassport | null = null;
  const passportNumber = idNumber('passport_number', 'passport_number_unreadable');
  const expiry = source.passport_expires_on ? readDay(source.passport_expires_on, { twoDigitYear: 'future', thisYear }) : { kind: 'empty' as const };
  if (expiry.kind === 'bad' || expiry.kind === 'year') errors.push({ code: 'passport_expiry_unreadable', field: 'passport_expires_on' });
  else if (passportNumber && expiry.kind === 'empty') warnings.push({ code: 'passport_no_expiry', field: 'passport_expires_on' });
  else if (!passportNumber && expiry.kind === 'day') {
    if (!errors.some((e) => e.code === 'passport_number_unreadable')) warnings.push({ code: 'passport_no_number', field: 'passport_number' });
  } else if (passportNumber && expiry.kind === 'day') {
    passport = { number: passportNumber, expires_on: expiry.day };
    if (expiry.day < context.today) warnings.push({ code: 'passport_expired', field: 'passport_expires_on' });
    const issued = source.passport_issued_on ? readDay(source.passport_issued_on, { twoDigitYear: 'past', thisYear }) : { kind: 'empty' as const };
    if (issued.kind === 'day' && issued.day < expiry.day) passport.issued_on = issued.day;
    else if (issued.kind !== 'empty') warnings.push({ code: 'passport_issue_unreadable', field: 'passport_issued_on' });
    const country = readCountry(text('passport_country'));
    if (country === null) warnings.push({ code: 'passport_country_unreadable', field: 'passport_country' });
    else if (country) passport.issuing_country = country;
  }

  // ── Family and link ──
  const group = text('family_group');
  const family = group ? group.toLowerCase() : null;
  let relation: RelationRead | null = null;
  const link = readRelation(text('relation'));
  if (link === null) warnings.push({ code: 'relation_unreadable', field: 'relation' });
  else if (link && !family) warnings.push({ code: 'relation_without_family', field: 'relation' });
  else if (link === 'mahram' && sex === 'F') warnings.push({ code: 'mahram_must_be_male', field: 'relation' });
  else if (link) relation = link;

  // ── Room (a departure's list) ──
  let room: number | null = null;
  if (context.purpose === 'departure') {
    const asked = readRoom(text('room'));
    if (asked === null) errors.push({ code: 'room_unreadable', field: 'room' });
    else room = asked ?? null;
  }

  return { line, cells, person, passport, passport_number: passportNumber ?? null, family, relation, room, errors, warnings };
}

export interface ReadList {
  lines: ReadLine[];
  /** Lines of the sheet under the titles that hold nothing in the matched columns: they are passed over. */
  empty: number;
}

/** Reads every line under the title line. `mapping` gives, column by column, the field it fills (null = left out). */
export function readList(rows: Cell[][], headerRow: number, mapping: (ImportField | null)[], context: ReadContext): ReadList {
  const lines: ReadLine[] = [];
  let empty = 0;
  for (let index = headerRow; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    const source: Partial<Record<ImportField, Cell>> = {};
    let filled = false;
    for (const [column, field] of mapping.entries()) {
      const cell = row[column];
      if (!field || !cell) continue;
      source[field] = cell;
      if (cell.text.trim() !== '') filled = true;
    }
    if (!filled) {
      empty += 1;
      continue;
    }
    lines.push(readLine(index + 1, source, context));
  }
  return { lines, empty };
}
