// Applies db/migrations/*.sql in name order, each in its own transaction, once.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadConfig } from './config';

export async function migrate(databaseUrl?: string, log: (msg: string) => void = () => {}): Promise<string[]> {
  const config = loadConfig();
  const client = new pg.Client({ connectionString: databaseUrl ?? config.databaseUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    // One migrator at a time, even if two server processes start together.
    await client.query('SELECT pg_advisory_lock(72727401)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await client.query('SELECT name FROM schema_migration')).rows.map((r) => r.name as string));
    const files = fs
      .readdirSync(config.migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(config.migrationsDir, file), 'utf8');
      log(`applying ${file}`);
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migration (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
      applied.push(file);
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(72727401)');
    } catch {
      /* connection already gone */
    }
    await client.end();
  }
  return applied;
}
