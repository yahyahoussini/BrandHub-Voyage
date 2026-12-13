// The test run's database: the server's own global setup is reused as it is (a throwaway database, every
// migration applied, dropped afterwards). Only its last step is given a second chance here.
//
// The drop is DROP DATABASE … WITH (FORCE). PostgreSQL refuses that to a role that is not a superuser for as
// long as one of the server's own maintenance workers (autovacuum, busy on a database that has just received
// thousands of rows) is inside it: "permission denied to terminate process". The worker leaves by itself within
// seconds, so the drop is simply tried again; otherwise a run whose tests all passed would end in an error and
// leave its database and its uploaded files behind.
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname } from 'node:path';
import pg from 'pg';
import serverSetup from '../../server/test/global-setup';

const INSUFFICIENT_PRIVILEGE = '42501';
const TRIES = 30;

function isWorkerInTheWay(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === INSUFFICIENT_PRIVILEGE;
}

async function dropWhenFree(databaseUrl: string): Promise<void> {
  const target = new URL(databaseUrl);
  const name = target.pathname.slice(1);
  if (!/^voyage_test_[a-z0-9_]+$/.test(name)) throw new Error(`[e2e] refusing to drop "${name}": not a test run's database`);
  const admin = new URL(databaseUrl);
  admin.pathname = '/postgres';
  for (let attempt = 1; ; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const client = new pg.Client({ connectionString: admin.toString() });
    await client.connect();
    try {
      await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      return;
    } catch (error) {
      if (!isWorkerInTheWay(error) || attempt >= TRIES) throw error;
    } finally {
      await client.end();
    }
  }
}

export default async function setup(): Promise<() => Promise<void>> {
  const teardown = await serverSetup();
  const databaseUrl = process.env.DATABASE_URL;
  const dataDir = process.env.DATA_DIR;
  return async () => {
    try {
      await teardown();
    } catch (error) {
      if (!isWorkerInTheWay(error) || !databaseUrl) throw error;
      await dropWhenFree(databaseUrl);
      // The server's teardown stopped at the drop, before removing the run's uploaded files.
      if (dataDir && dirname(dataDir) === tmpdir() && basename(dataDir).startsWith('voyage-test-data-')) rmSync(dataDir, { recursive: true, force: true });
    }
  };
}
