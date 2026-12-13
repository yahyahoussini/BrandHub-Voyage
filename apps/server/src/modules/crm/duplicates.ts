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
