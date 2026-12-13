// Pieces the four catalogue resources share: field schemas, list filters, reference checks and delete-or-archive.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { AppError, notFound, ruleViolation } from '../../core/errors';
import { type Ctx, zDate } from '../../core/http';

function isCalendarDay(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** A date that exists: zDate alone lets '2027-02-30' through to the database. */
export const zDay = zDate.refine(isCalendarDay, 'Not a calendar date');

export const zName = z.string().trim().min(1).max(200);

export const zCountry = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, 'Expected a 2-letter country code')
  .transform((v) => v.toUpperCase());

// Forms send '' for an empty field: these store it as NULL, like zOptText does for free text.
export const zOptCountry = z
  .string()
  .trim()
  .regex(/^([A-Za-z]{2})?$/, 'Expected a 2-letter country code')
  .nullish()
  .transform((v) => (v ? v.toUpperCase() : v === '' ? null : v));

export const zOptEmail = z
  .string()
  .trim()
  .max(200)
  .regex(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Expected an e-mail address')
  .nullish()
  .transform((v) => (v ? v.toLowerCase() : v === '' ? null : v));

export const zOptPhone = z
  .string()
  .trim()
  .regex(/^$|^[+0-9 ().\-]{5,30}$/, 'Expected a phone number')
  .nullish()
  .transform((v) => (v === '' ? null : v));

export const zOptUrl = z
  .string()
  .trim()
  .max(500)
  .regex(/^$|^https?:\/\/\S+$/, 'Expected a link starting with http:// or https://')
  .nullish()
  .transform((v) => (v === '' ? null : v));

/** Builds "WHERE a AND b" with numbered parameters. */
export class Filters {
  readonly params: unknown[] = [];
  private readonly parts: string[] = [];

  /** `sql` receives the placeholder of `value`, e.g. (p) => `s.kind = ${p}`. */
  add(value: unknown, sql: (placeholder: string) => string): void {
    this.params.push(value);
    this.parts.push(sql(`$${this.params.length}`));
  }

  /** Case-insensitive "contains" over several columns. */
  search(q: string | undefined, columns: string[]): void {
    if (!q) return;
    this.add(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, (p) => `(${columns.map((c) => `${c} ILIKE ${p}`).join(' OR ')})`);
  }

  get where(): string {
    return this.parts.length ? `WHERE ${this.parts.join(' AND ')}` : '';
  }

  /** Appends LIMIT/OFFSET parameters and returns the clause. */
  page(limit: number, offset: number): string {
    this.params.push(limit, offset);
    return `LIMIT $${this.params.length - 1} OFFSET $${this.params.length}`;
  }
}

/**
 * An id the client sent must be a row of this agency. The foreign key alone is not enough:
 * its check does not go through row-level security, so it would accept another agency's id.
 */
export async function mustExist(db: Db, table: string, id: string, what: string): Promise<Row> {
  const row = await db.find(table, id);
  if (!row) throw notFound(what);
  return row;
}

/** A supplier picked for a new link: this agency's, and not archived. */
export async function usableSupplier(db: Db, id: string): Promise<Row> {
  const supplier = await mustExist(db, 'supplier', id, 'Supplier');
  if (!supplier.is_active) throw ruleViolation('supplier_archived', `${supplier.name} is archived. Restore it before linking new records to it.`);
  return supplier;
}

/** A patch without the keys the client did not send. */
export function sent(patch: Row): Row {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

/** The keys of a patch that really change the stored row (for the journal). */
export function changedKeys(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined && patch[k] !== before[k]);
}

/**
 * DELETE for a record that carries is_active: removed when nothing points at it, archived otherwise.
 * The database decides what "points at it" means, so tables added later are covered without a list here.
 * `alsoKeeps` names child rows that would vanish with the record (ON DELETE CASCADE) and are worth keeping.
 */
export async function deleteOrArchive(ctx: Ctx, table: string, id: string, what: string, alsoKeeps: string[] = []): Promise<{ row: Row; deleted: boolean }> {
  const row = await ctx.db.get(table, id, what);
  for (const sql of alsoKeeps) {
    if (await ctx.db.maybeOne(sql, [id])) return { row: await ctx.db.update(table, id, { is_active: false }, what), deleted: false };
  }
  await ctx.db.exec('SAVEPOINT catalogue_delete');
  try {
    await ctx.db.remove(table, id, what);
    await ctx.db.exec('RELEASE SAVEPOINT catalogue_delete');
    return { row, deleted: true };
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== 'still_referenced') throw err;
    await ctx.db.exec('ROLLBACK TO SAVEPOINT catalogue_delete');
    return { row: await ctx.db.update(table, id, { is_active: false }, what), deleted: false };
  }
}
