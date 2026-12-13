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
    // FORCE ends the other sessions, but a role that is not a superuser may not end an autovacuum worker busy inside
    // the database ("permission denied to terminate process", 42501), and one that starts at that moment can still
    // hold it (55006). The worker leaves by itself within seconds: try again rather than end a passing run in error.
    try {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await again.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
          break;
        } catch (error) {
          const code = (error as { code?: string }).code;
          if (attempt >= 30 || (code !== '42501' && code !== '55006')) throw error;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    } finally {
      await again.end();
      rmSync(dataDir, { recursive: true, force: true });
    }
  };
}
