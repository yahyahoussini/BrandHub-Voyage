// What every part of the departures module starts from: loading a departure inside the caller's branch scope,
// day arithmetic on 'YYYY-MM-DD' strings, and the small request-schema pieces the routes share.
import { z } from 'zod';
import type { Db, Row } from '../../core/db';
import { notFound, ruleViolation } from '../../core/errors';
import { branchClause, type Ctx, zDate, zId, zLongText } from '../../core/http';

// Closed lists of this module's own tables (CHECK constraints of 0004). They are not in @voyage/shared's enums.
export const FLIGHT_DIRECTIONS = ['outbound', 'return', 'internal'] as const;
export const STAFF_ROLES = ['guide', 'mourchid', 'group_leader', 'doctor', 'assistant'] as const;
export const EXTRA_PER = ['person', 'booking', 'room'] as const;

const DAY_MS = 86_400_000;

function isCalendarDay(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** A date that exists: zDate alone lets '2027-02-30' through to the database. */
export const zDay = zDate.refine(isCalendarDay, 'Not a calendar date');

export const zOptLongText = zLongText.nullish().transform((v) => (v === '' ? null : v));

export const zName = z.string().trim().min(1).max(200);

export const zSortOrder = z.number().int().min(0).max(10_000);

/** `/departures/:id/<parts>/:partId` */
export const zPartParams = z.object({ id: zId, partId: zId });

export const zOptCountry = z
  .string()
  .trim()
  .regex(/^([A-Za-z]{2})?$/, 'Expected a 2-letter country code')
  .nullish()
  .transform((v) => (v ? v.toUpperCase() : v === '' ? null : v));

export const zOptPhone = z
  .string()
  .trim()
  .regex(/^$|^[+0-9 ().\-]{5,30}$/, 'Expected a phone number')
  .nullish()
  .transform((v) => (v === '' ? null : v));

/** Codes are compared as typed by people: stored in capitals so 'eco' and 'ECO' cannot both exist. */
export const zCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/, 'A code is letters, digits, dot, dash, underscore or slash (40 at most)')
  .transform((v) => v.toUpperCase());

/** Days from one 'YYYY-MM-DD' to another (positive when `to` is later). */
export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Today on the agency's own calendar, not the server's. */
export async function agencyToday(ctx: Ctx): Promise<string> {
  return (await ctx.db.scalar<string>('SELECT (now() AT TIME ZONE timezone)::date FROM agency WHERE id = $1', [ctx.agencyId])) as string;
}

/**
 * read: no lock · edit: serialises changes to one departure, so its rules (no overlap, capacity, readiness) cannot be
 * broken by two requests at once · exclusive: also holds back new bookings, for cancelling and deleting.
 */
export type Lock = 'read' | 'edit' | 'exclusive';
const LOCK_SQL: Record<Lock, string> = { read: '', edit: ' FOR NO KEY UPDATE', exclusive: ' FOR UPDATE' };

/** The departure, or 404 when it is another agency's or belongs to a branch this user does not work in. */
export async function loadDeparture(ctx: Ctx, id: string, lock: Lock = 'read'): Promise<Row> {
  const params: unknown[] = [id];
  const departure = await ctx.db.maybeOne(`SELECT d.* FROM departure d WHERE d.id = $1${branchClause(ctx, 'd.branch_id', params)}${LOCK_SQL[lock]}`, params);
  if (!departure) throw notFound('Departure');
  return departure;
}

/** A finished or cancelled departure is a record of what happened: nothing in it changes any more. */
export function assertEditable(departure: Row): void {
  if (departure.status === 'completed' || departure.status === 'cancelled') {
    throw ruleViolation('departure_locked', `This departure is ${departure.status}: it can no longer be changed.`, { status: departure.status });
  }
}

/** The departure locked for a change to it or to one of its parts. */
export async function editableDeparture(ctx: Ctx, id: string): Promise<Row> {
  const departure = await loadDeparture(ctx, id, 'edit');
  assertEditable(departure);
  return departure;
}

/** A tier, stay, flight… of this departure, or 404. */
export async function loadChild(db: Db, table: string, departureId: string, id: string, what: string): Promise<Row> {
  return db.one(`SELECT * FROM ${table} WHERE id = $1 AND departure_id = $2`, [id, departureId], what);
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

/** A catalogue record picked for a new link: this agency's, and not archived. `code` names the refusal. */
export async function usable(db: Db, table: string, id: string, what: string, code: string): Promise<Row> {
  const row = await mustExist(db, table, id, what);
  if (row.is_active === false) throw ruleViolation(code, `${what} "${row.name ?? row.full_name}" is archived. Restore it before linking it.`, { id });
  return row;
}

/** A patch without the keys the client did not send. */
export function sent(patch: Row): Row {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}

/** JSON with object keys in one order: jsonb hands keys back sorted its own way, not the way they were written. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
}

function same(stored: unknown, incoming: unknown): boolean {
  if (stored instanceof Date) return typeof incoming === 'string' && stored.getTime() === Date.parse(incoming);
  if (stored !== null && typeof stored === 'object') return canonical(stored) === canonical(incoming);
  return stored === incoming;
}

/** The keys of a patch that really change the stored row (for the journal, and to skip writes that change nothing). */
export function changedKeys(before: Row, patch: Row): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined && !same(before[k], patch[k]));
}

/** Only the keys named. */
export function pick(row: Row, keys: string[]): Row {
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
}

/** Any file at all on the departure, cancelled ones included: they keep amounts in its currency and rows that point at its tiers. */
export async function bookingCount(db: Db, departureId: string): Promise<number> {
  return (await db.scalar<number>('SELECT count(*)::int FROM booking WHERE departure_id = $1', [departureId])) ?? 0;
}

// What a room or an extra costs the agency is for people who may see costs and margins.
const COST_COLUMNS = ['cost_minor', 'cost_per_night_minor', 'cost_currency'] as const;

/** Rows as this user may see them: cost columns are left out without `departures.costs`. */
export function visibleRows(ctx: Ctx, rows: Row[]): Row[] {
  if (ctx.can('departures.costs')) return rows;
  return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => !(COST_COLUMNS as readonly string[]).includes(k))));
}

/** Writing a cost column needs `departures.costs` on top of `departures.write`. */
export function requireCostsToWrite(ctx: Ctx, body: Row): void {
  if (COST_COLUMNS.some((c) => body[c] !== undefined)) ctx.require('departures.costs');
}
