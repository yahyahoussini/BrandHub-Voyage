// Creates a fresh database for the test run, applies every migration to it, and drops it afterwards.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://voyage:voyage@127.0.0.1:5432/postgres';

export default async function setup() {
  const name = `voyage_test_${process.pid}_${Date.now().toString(36)}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  process.env.NODE_ENV = 'test';
  process.env.SCRYPT_N = '1024';
  process.env.LOG_LEVEL = 'silent';
  process.env.AUTO_MIGRATE = '0';
  delete process.env.CONSOLE_HOST;
  delete process.env.CONSOLE_ALLOWED_IPS;
  process.env.CONSOLE_SETUP_CODE = 'test-setup-code';
  // Uploaded files of a test run never land inside the repository.
  const dataDir = mkdtempSync(join(tmpdir(), 'voyage-test-data-'));
  process.env.DATA_DIR = dataDir;

  const { migrate } = await import('../src/core/migrate');
  await migrate(url.toString());

  return async () => {
    const { closePool } = await import('../src/core/db');
    await closePool();
    const again = new pg.Client({ connectionString: ADMIN_URL });
    await again.connect();
    await again.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await again.end();
    rmSync(dataDir, { recursive: true, force: true });
  };
}
