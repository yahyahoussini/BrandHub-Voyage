// Applies db/migrations/*.sql in name order, each in its own transaction, once,
// and checks at every start that the database still has what keeps agencies apart.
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

export interface TenantSecurityFacts {
  /** Tables that carry agency_id: each one must be closed to other agencies. */
  tenantTables: number;
  /** Row-level policies written for the role voyage_tenant. */
  policies: number;
  roleExists: boolean;
  /** Whether the program's database user may switch to voyage_tenant. */
  maySwitch: boolean;
}

/**
 * What is wrong with the protection between agencies, in a sentence a person can act on; null when it is in place.
 * A database restored into a server where the role voyage_tenant was not created first looks complete (all tables,
 * all rows) but has lost every rule that keeps one agency's rows from another: the program must not serve it.
 */
export function tenantSecurityProblem(facts: TenantSecurityFacts, user: string): string | null {
  // No table yet: the migrations have not run (AUTO_MIGRATE=0 on a new database). Nothing to protect, nothing to check.
  if (facts.tenantTables === 0) return null;
  if (!facts.roleExists) {
    return (
      'The database role voyage_tenant does not exist, so no request of an agency can run. This happens when a backup is restored into a new ' +
      'PostgreSQL where the role was not created first: the restore then also lost the rules that keep agencies apart. Empty the database, ' +
      `run as a superuser: CREATE ROLE voyage_tenant NOLOGIN; GRANT voyage_tenant TO ${user}; then restore the backup again (docs/HOSTING.md: step 14.4, or the restore of the Docker section).`
    );
  }
  if (!facts.maySwitch) return `The database user ${user} may not switch to the role voyage_tenant. As a superuser run: GRANT voyage_tenant TO ${user};`;
  if (facts.policies < facts.tenantTables) {
    return (
      `Only ${facts.policies} of the ${facts.tenantTables} tables of the agencies have their protection rule (row-level security for voyage_tenant). ` +
      'The database was restored without the role voyage_tenant, or changed by hand. Restore the backup again (docs/HOSTING.md: step 14.4, or the restore of the Docker section).'
    );
  }
  return null;
}

/** Reads the facts above from the database and stops the start with a clear sentence when the protection is not in place. */
export async function assertTenantSecurity(databaseUrl?: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl ?? loadConfig().databaseUrl });
  await client.connect();
  try {
    const row = (
      await client.query(`
        SELECT current_user AS "user",
               EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voyage_tenant') AS "roleExists",
               (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_isolation' AND 'voyage_tenant' = ANY (roles)) AS "policies",
               (SELECT count(*)::int
                  FROM information_schema.columns c
                  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
                 WHERE c.table_schema = 'public' AND c.column_name = 'agency_id') AS "tenantTables"`)
    ).rows[0] as { user: string; roleExists: boolean; policies: number; tenantTables: number };
    // pg_has_role fails on a role that does not exist, so it is asked only when the role is there.
    const maySwitch = row.roleExists ? ((await client.query(`SELECT pg_has_role(current_user, 'voyage_tenant', 'SET') AS ok`)).rows[0].ok as boolean) : false;
    const problem = tenantSecurityProblem({ ...row, maySwitch }, row.user);
    if (problem) throw new Error(problem);
  } finally {
    await client.end();
  }
}
