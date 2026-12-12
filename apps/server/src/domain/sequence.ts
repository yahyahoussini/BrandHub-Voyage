// Gapless numbers per agency, scope and year. Taken inside the caller's transaction, so a rolled-back
// operation does not burn a number.
import type { Db } from '../core/db';

export async function nextNumber(db: Db, scope: string, year: number = new Date().getFullYear()): Promise<number> {
  if (!db.agencyId) throw new Error('nextNumber needs a tenant transaction');
  const row = await db.one<{ value: number }>(
    `INSERT INTO sequence_counter (agency_id, scope, year, next_value) VALUES ($1, $2, $3, 2)
     ON CONFLICT (agency_id, scope, year) DO UPDATE SET next_value = sequence_counter.next_value + 1
     RETURNING next_value - 1 AS value`,
    [db.agencyId, scope, year],
  );
  return row.value;
}

/** nextRef(db, 'booking', 'BV') -> "BV-2026-00042" */
export async function nextRef(db: Db, scope: string, prefix: string, year: number = new Date().getFullYear(), pad = 5): Promise<string> {
  const n = await nextNumber(db, scope, year);
  return `${prefix}-${year}-${String(n).padStart(pad, '0')}`;
}
