// The check the program makes at every start: the database must still have what keeps agencies apart.
// It exists because a backup restored into a PostgreSQL without the role voyage_tenant looks complete and is not.
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { assertTenantSecurity, tenantSecurityProblem } from '../src/core/migrate';
import { getApp, uniq } from './helpers';

const sound = { tenantTables: 70, policies: 70, roleExists: true, maySwitch: true };

describe('the sentence for each thing that can be missing', () => {
  it('says nothing when everything is in place', () => {
    expect(tenantSecurityProblem(sound, 'voyage')).toBeNull();
  });

  it('says nothing on a database that has no table yet', () => {
    expect(tenantSecurityProblem({ tenantTables: 0, policies: 0, roleExists: false, maySwitch: false }, 'voyage')).toBeNull();
  });

  it('names the missing role, the lines to run and the restore to do again', () => {
    const problem = tenantSecurityProblem({ ...sound, policies: 0, roleExists: false, maySwitch: false }, 'voyage');
    expect(problem).toContain('role voyage_tenant does not exist');
    expect(problem).toContain('CREATE ROLE voyage_tenant NOLOGIN; GRANT voyage_tenant TO voyage;');
    expect(problem).toContain('restore the backup again');
  });

  it('names the grant when the user may not switch to the role', () => {
    expect(tenantSecurityProblem({ ...sound, maySwitch: false }, 'app_login')).toBe(
      'The database user app_login may not switch to the role voyage_tenant. As a superuser run: GRANT voyage_tenant TO app_login;',
    );
  });

  it('counts the tables left without their rule', () => {
    const problem = tenantSecurityProblem({ ...sound, policies: 3 }, 'voyage');
    expect(problem).toContain('Only 3 of the 70 tables');
  });
});

describe('against a real database', () => {
  const base = new URL(process.env.DATABASE_URL as string);
  const scratch = uniq('voyage_check_');
  const scratchUrl = (() => {
    const url = new URL(base.toString());
    url.pathname = `/${scratch}`;
    return url.toString();
  })();
  const admin = async (sql: string, database = 'postgres'): Promise<void> => {
    const url = new URL(base.toString());
    url.pathname = `/${database}`;
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };

  afterAll(async () => {
    await admin(`DROP DATABASE IF EXISTS ${scratch}`);
  });

  it('accepts the database the migrations made', async () => {
    await getApp();
    await expect(assertTenantSecurity()).resolves.toBeUndefined();
  });

  it('refuses a database whose tables lost their rules, as after a restore without the role', async () => {
    await admin(`CREATE DATABASE ${scratch}`);
    // What such a restore leaves behind: the tables with their rows, row-level security switched on, and not one rule.
    await admin(
      `CREATE TABLE agency (id uuid PRIMARY KEY);
       CREATE TABLE person (id uuid PRIMARY KEY, agency_id uuid NOT NULL);
       CREATE TABLE booking (id uuid PRIMARY KEY, agency_id uuid NOT NULL);
       ALTER TABLE person ENABLE ROW LEVEL SECURITY;
       ALTER TABLE booking ENABLE ROW LEVEL SECURITY;`,
      scratch,
    );
    await expect(assertTenantSecurity(scratchUrl)).rejects.toThrow('Only 0 of the 2 tables');
    await admin(`CREATE POLICY tenant_isolation ON person FOR ALL TO voyage_tenant USING (true)`, scratch);
    await expect(assertTenantSecurity(scratchUrl)).rejects.toThrow('Only 1 of the 2 tables');
    await admin(`CREATE POLICY tenant_isolation ON booking FOR ALL TO voyage_tenant USING (true)`, scratch);
    await expect(assertTenantSecurity(scratchUrl)).resolves.toBeUndefined();
  });
});
