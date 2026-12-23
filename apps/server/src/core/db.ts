// Database access. Two ways in, and only two:
//   withTenant(agencyId, userId, fn) — one transaction that can see only that agency's rows (row-level security);
//   withOwner(fn)                    — one transaction with no tenant limit: sign-in lookups, the console, jobs.
import pg from 'pg';
import { loadConfig } from './config';
import { AppError, notFound } from './errors';

// bigint and numeric come back as JS numbers (amounts stay far below 2^53), dates stay 'YYYY-MM-DD' strings.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    const config = loadConfig();
    pool = new pg.Pool({ connectionString: config.databaseUrl, max: config.env === 'test' ? 5 : 20, idleTimeoutMillis: 30_000 });
    pool.on('error', (err) => console.error('[db] idle client error', err.message));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
// Columns stored as jsonb: JS values written to them are serialised as JSON (arrays included).
const JSON_COLUMNS = new Set(['settings', 'features', 'detail', 'details', 'payload', 'snapshot', 'cancellation_policy', 'response_body']);

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Unsafe SQL identifier: ${name}`);
  return `"${name}"`;
}

function encode(column: string, value: unknown): unknown {
  if (value !== null && value !== undefined && JSON_COLUMNS.has(column) && typeof value === 'object') return JSON.stringify(value);
  return value;
}

export type Row = Record<string, any>;

export class Db {
  constructor(
    private readonly client: pg.PoolClient,
    /** Set for tenant transactions; insert() fills agency_id with it. */
    public readonly agencyId: string | null,
  ) {}

  async query<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
    try {
      const res = await this.client.query(text, params as any[]);
      return res.rows as T[];
    } catch (err) {
      throw translatePgError(err);
    }
  }

  /** Exactly one row, or 404. */
  async one<T extends Row = Row>(text: string, params: unknown[] = [], what = 'Record'): Promise<T> {
    const rows = await this.query<T>(text, params);
    if (rows.length === 0) throw notFound(what);
    return rows[0] as T;
  }

  async maybeOne<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(text, params);
    return (rows[0] as T | undefined) ?? null;
  }

  /** Runs a statement and returns the number of rows it touched. */
  async exec(text: string, params: unknown[] = []): Promise<number> {
    try {
      const res = await this.client.query(text, params as any[]);
      return res.rowCount ?? 0;
    } catch (err) {
      throw translatePgError(err);
    }
  }

  /** Single value of the first row, e.g. a count. */
  async scalar<T = unknown>(text: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query(text, params);
    const first = rows[0];
    if (!first) return null;
    return Object.values(first)[0] as T;
  }

  /** INSERT … RETURNING *. Undefined values are skipped (database defaults apply). agency_id is filled in tenant transactions. */
  async insert<T extends Row = Row>(table: string, values: Row): Promise<T> {
    const data: Row = { ...values };
    if (this.agencyId && data.agency_id === undefined) data.agency_id = this.agencyId;
    const columns = Object.keys(data).filter((k) => data[k] !== undefined);
    if (columns.length === 0) {
      return this.one<T>(`INSERT INTO ${ident(table)} DEFAULT VALUES RETURNING *`);
    }
    const placeholders = columns.map((_, i) => `$${i + 1}`);
    const params = columns.map((c) => encode(c, data[c]));
    return this.one<T>(`INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`, params);
  }

  /** UPDATE … WHERE id = $id RETURNING *. Undefined values are left untouched; null sets NULL. 404 when the row is not visible. */
  async update<T extends Row = Row>(table: string, id: string, patch: Row, what = 'Record'): Promise<T> {
    const columns = Object.keys(patch).filter((k) => patch[k] !== undefined && k !== 'id' && k !== 'agency_id');
    if (columns.length === 0) return this.get<T>(table, id, what);
    const sets = columns.map((c, i) => `${ident(c)} = $${i + 2}`);
    const params = [id, ...columns.map((c) => encode(c, patch[c]))];
    return this.one<T>(`UPDATE ${ident(table)} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params, what);
  }

  async get<T extends Row = Row>(table: string, id: string, what = 'Record'): Promise<T> {
    return this.one<T>(`SELECT * FROM ${ident(table)} WHERE id = $1`, [id], what);
  }

  async find<T extends Row = Row>(table: string, id: string | null | undefined): Promise<T | null> {
    if (!id) return null;
    return this.maybeOne<T>(`SELECT * FROM ${ident(table)} WHERE id = $1`, [id]);
  }

  async remove(table: string, id: string, what = 'Record'): Promise<void> {
    const n = await this.exec(`DELETE FROM ${ident(table)} WHERE id = $1`, [id]);
    if (n === 0) throw notFound(what);
  }
}

/** Turn the database's own refusals into API errors the client can understand. */
function translatePgError(err: unknown): unknown {
  const e = err as { code?: string; constraint?: string; detail?: string; message?: string; table?: string };
  switch (e?.code) {
    case '23505':
      return new AppError(409, 'duplicate', 'A record with the same value already exists', { constraint: e.constraint });
    case '23503':
      return new AppError(409, 'still_referenced', 'This record is linked to other records', { constraint: e.constraint });
    case '23514':
      return new AppError(422, 'check_failed', 'A value is outside what is allowed', { constraint: e.constraint });
    case '23502':
      return new AppError(400, 'validation', 'A required value is missing', { detail: e.message });
    case '22P02':
    case '22007':
    case '22008':
      return new AppError(400, 'validation', 'A value has the wrong format');
    case '42501':
      return new AppError(403, 'forbidden', 'This change is not allowed');
    case '40001':
    case '40P01':
      return new AppError(409, 'retry', 'Someone else changed this at the same time. Try again.');
    default:
      return err;
  }
}

async function run<T>(fn: (db: Db) => Promise<T>, agencyId: string | null, userId: string | null): Promise<T> {
  const client = await getPool().connect();
  // The pool listens for errors only on idle connections. A connection that dies while checked out (database
  // restarted, backend killed) emits 'error' on the client: without a listener that would stop the whole process.
  // The failure itself reaches the caller through the query that was running.
  let lost: Error | undefined;
  const onError = (err: Error) => {
    lost = err;
  };
  client.on('error', onError);
  // A connection whose ROLLBACK failed is in an unknown state: it is destroyed, never handed to the next request.
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    if (agencyId) {
      await client.query('SET LOCAL ROLE voyage_tenant');
      await client.query(`SELECT set_config('app.agency_id', $1, true), set_config('app.user_id', $2, true)`, [agencyId, userId ?? '']);
    }
    const result = await fn(new Db(client, agencyId));
    // A rule looked at when the transaction ends (the lines of a receipt) refuses here.
    await client.query('COMMIT').catch((err: unknown) => {
      throw translatePgError(err);
    });
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw err;
  } finally {
    // RESET ROLE is implied by the end of the transaction (SET LOCAL).
    client.removeListener('error', onError);
    client.release(broken ?? lost);
  }
}

/** A transaction that sees only one agency's rows. Everything inside commits together or not at all. */
export function withTenant<T>(agencyId: string, userId: string | null, fn: (db: Db) => Promise<T>): Promise<T> {
  if (!agencyId) throw new Error('withTenant needs an agency id');
  return run(fn, agencyId, userId);
}

/** A transaction with no tenant limit. Every query must filter by agency itself. Never expose it to tenant request data unfiltered. */
export function withOwner<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return run(fn, null, null);
}
