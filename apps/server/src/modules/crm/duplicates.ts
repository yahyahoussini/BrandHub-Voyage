// "Is this person already recorded?" — asked before a person is created, and on demand while the form is being filled.
import type { Db, Row } from '../../core/db';
import { AppError } from '../../core/errors';
import { compactNumber, foldText, nameKey, phoneTail, sqlPhoneTail } from './common';

export type DuplicateReason = 'cin' | 'passport' | 'name_birth_date' | 'phone_first_name';

export interface DuplicateProbe {
  first_name?: string | null;
  last_name?: string | null;
  birth_date?: string | null;
  cin?: string | null;
  phone?: string | null;
  passport_number?: string | null;
  /** Leave this person out (checking an existing record against the others). */
  exclude_id?: string | null;
}

export interface DuplicateCandidate extends Row {
  reasons: DuplicateReason[];
}

const MAX_CANDIDATES = 20;

/** People of the agency who look like the one described, archived ones included, each with why. Strongest match first. */
export async function findDuplicates(db: Db, probe: DuplicateProbe): Promise<DuplicateCandidate[]> {
  const reasons = new Map<string, Set<DuplicateReason>>();
  const note = (id: string, reason: DuplicateReason) => {
    if (id === probe.exclude_id) return;
    if (!reasons.has(id)) reasons.set(id, new Set());
    (reasons.get(id) as Set<DuplicateReason>).add(reason);
  };

  if (probe.cin) {
    for (const row of await db.query(`SELECT id FROM person WHERE upper(regexp_replace(cin, '[\\s.-]', '', 'g')) = $1`, [compactNumber(probe.cin)])) note(row.id, 'cin');
  }
  if (probe.passport_number) {
    const rows = await db.query(`SELECT DISTINCT person_id FROM person_document WHERE kind = 'passport' AND upper(regexp_replace(number, '[\\s.-]', '', 'g')) = $1`, [
      compactNumber(probe.passport_number),
    ]);
    for (const row of rows) note(row.person_id, 'passport');
  }
  if (probe.first_name && probe.last_name && probe.birth_date) {
    // Few people share a birth date inside one agency: the names are compared here, where accents and word order can be ignored.
    const key = nameKey(probe.first_name, probe.last_name);
    for (const row of await db.query('SELECT id, first_name, last_name FROM person WHERE birth_date = $1', [probe.birth_date])) {
      if (nameKey(row.first_name, row.last_name) === key) note(row.id, 'name_birth_date');
    }
  }
  if (probe.first_name && probe.phone && phoneTail(probe.phone).length >= 6) {
    const first = foldText(probe.first_name);
    const rows = await db.query(
      `SELECT id, first_name FROM person WHERE $1 IN (${sqlPhoneTail('phone')}, ${sqlPhoneTail('phone2')}, ${sqlPhoneTail('whatsapp')})`,
      [phoneTail(probe.phone)],
    );
    for (const row of rows) if (foldText(row.first_name) === first) note(row.id, 'phone_first_name');
  }
  if (reasons.size === 0) return [];

  const people = await db.query(
    `SELECT id, civility, sex, first_name, last_name, first_name_ar, last_name_ar, birth_date, cin, phone, city, is_archived, created_at
     FROM person WHERE id = ANY($1::uuid[]) ORDER BY last_name, first_name, id`,
    [[...reasons.keys()]],
  );
  return people
    .map((person) => ({ ...person, reasons: [...(reasons.get(person.id) as Set<DuplicateReason>)] }))
    .sort((x, y) => y.reasons.length - x.reasons.length)
    .slice(0, MAX_CANDIDATES);
}

/**
 * Stops the creation of a person who seems to exist already, unless the caller has seen the candidates and insists (`force`).
 * Two people cannot hold the same CIN whatever the caller says: the database has a unique index on it.
 */
export async function assertNoDuplicate(db: Db, probe: DuplicateProbe, force: boolean): Promise<DuplicateCandidate[]> {
  const candidates = await findDuplicates(db, probe);
  if (candidates.length === 0) return [];
  if (!force) throw new AppError(409, 'possible_duplicate', 'This person may already be recorded', { candidates });
  const sameCin = candidates.filter((c) => c.reasons.includes('cin'));
  if (sameCin.length > 0) throw new AppError(409, 'duplicate', 'Another person already has this CIN', { field: 'cin', candidates: sameCin });
  return candidates;
}

/** What is compared of a person, whether they are in the database or on a line of a list being imported. */
export interface Comparable {
  first_name?: string | null;
  last_name?: string | null;
  birth_date?: string | null;
  cin?: string | null;
  phone?: string | null;
  phone2?: string | null;
  whatsapp?: string | null;
  passports?: string[];
}

/**
 * The same four questions as findDuplicates, answered from memory for a whole list: every person of the agency is read
 * once, and each line of the list is added as it is read, so the same person twice in one file is seen too.
 * A reference is a person's id, or whatever the caller names a line that is not a person yet.
 */
export class DuplicateIndex {
  private readonly cins = new Map<string, string>();
  private readonly passports = new Map<string, Set<string>>();
  private readonly nameBirths = new Map<string, Set<string>>();
  private readonly phoneFirsts = new Map<string, Set<string>>();

  /** Every person of the agency, archived ones included. */
  static async load(db: Db): Promise<DuplicateIndex> {
    const index = new DuplicateIndex();
    const passports = new Map<string, string[]>();
    for (const row of await db.query(`SELECT person_id, number FROM person_document WHERE kind = 'passport' AND number IS NOT NULL AND number <> ''`)) {
      if (!passports.has(row.person_id)) passports.set(row.person_id, []);
      (passports.get(row.person_id) as string[]).push(row.number);
    }
    for (const row of await db.query('SELECT id, first_name, last_name, birth_date, cin, phone, phone2, whatsapp FROM person')) {
      index.add(row.id, { ...row, passports: passports.get(row.id) });
    }
    return index;
  }

  private static note(map: Map<string, Set<string>>, key: string, ref: string): void {
    if (!map.has(key)) map.set(key, new Set());
    (map.get(key) as Set<string>).add(ref);
  }

  private static keys(person: Comparable): { cin: string | null; passports: string[]; nameBirth: string | null; phoneFirsts: string[] } {
    const first = person.first_name ? foldText(person.first_name) : '';
    const tails = [person.phone, person.phone2, person.whatsapp].map((phone) => (phone ? phoneTail(phone) : '')).filter((tail) => tail.length >= 6);
    return {
      cin: person.cin ? compactNumber(person.cin) : null,
      passports: (person.passports ?? []).map(compactNumber).filter(Boolean),
      nameBirth: person.first_name && person.last_name && person.birth_date ? `${person.birth_date}|${nameKey(person.first_name, person.last_name)}` : null,
      phoneFirsts: first ? [...new Set(tails)].map((tail) => `${tail}|${first}`) : [],
    };
  }

  /** Makes a person findable under `ref`. Adding more about the same reference later only adds ways to find it. */
  add(ref: string, person: Comparable): void {
    const keys = DuplicateIndex.keys(person);
    if (keys.cin && !this.cins.has(keys.cin)) this.cins.set(keys.cin, ref);
    for (const passport of keys.passports) DuplicateIndex.note(this.passports, passport, ref);
    if (keys.nameBirth) DuplicateIndex.note(this.nameBirths, keys.nameBirth, ref);
    for (const key of keys.phoneFirsts) DuplicateIndex.note(this.phoneFirsts, key, ref);
  }

  /** Who looks like this person, each with why. The strongest reasons come first: CIN, passport, name and birth date, phone and first name. */
  find(person: Comparable): { ref: string; reasons: DuplicateReason[] }[] {
    const keys = DuplicateIndex.keys(person);
    const found = new Map<string, DuplicateReason[]>();
    const note = (ref: string | undefined, reason: DuplicateReason) => {
      if (!ref) return;
      if (!found.has(ref)) found.set(ref, []);
      const reasons = found.get(ref) as DuplicateReason[];
      if (!reasons.includes(reason)) reasons.push(reason);
    };
    if (keys.cin) note(this.cins.get(keys.cin), 'cin');
    for (const passport of keys.passports) for (const ref of this.passports.get(passport) ?? []) note(ref, 'passport');
    if (keys.nameBirth) for (const ref of this.nameBirths.get(keys.nameBirth) ?? []) note(ref, 'name_birth_date');
    for (const key of keys.phoneFirsts) for (const ref of this.phoneFirsts.get(key) ?? []) note(ref, 'phone_first_name');
    return [...found].map(([ref, reasons]) => ({ ref, reasons }));
  }

  /** Who holds this CIN, if anyone: the database lets one person only hold it. */
  cinHolder(cin: string): string | undefined {
    return this.cins.get(compactNumber(cin));
  }
}
