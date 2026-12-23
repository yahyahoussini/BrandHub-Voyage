// Process entry point: `node dist/server.js` starts the server; `node dist/server.js <command>` runs a command.
import { buildApp } from './app';
import { runCli } from './cli-commands';
import { loadConfig } from './core/config';
import { closePool, withOwner } from './core/db';
import { assertTenantSecurity, migrate } from './core/migrate';
import { assertVault } from './core/vault';
import { jobNames, startJobs, stopJobs } from './domain/jobs';

async function start(): Promise<void> {
  const config = loadConfig();
  if (config.autoMigrate) {
    const applied = await migrate(undefined, (m) => console.log(`[migrate] ${m}`));
    if (applied.length) console.log(`[migrate] ${applied.length} migration(s) applied`);
  }
  // A restored database can look complete and still have lost the rules between agencies: never serve that.
  await assertTenantSecurity();
  // Nor with the wrong data key, nor, on a real server, without one: files would be written in clear.
  await withOwner((db) => assertVault(db, config.env === 'production'));
  if (config.env === 'production') {
    if (!config.consoleHost) console.warn('[config] CONSOLE_HOST is not set: the back office is reachable on every host name under /console/.');
    if (config.consoleAllowedIps.length === 0) console.warn('[config] CONSOLE_ALLOWED_IPS is empty: the back office is not limited to your own address.');
  }
  const app = await buildApp();
  await app.listen({ host: config.host, port: config.port });
  startJobs((m) => console.warn(m));
  if (jobNames().length) console.log(`[jobs] ${jobNames().join(', ')}`);
  const stop = async (signal: string) => {
    console.log(`[server] ${signal} received, closing`);
    stopJobs();
    await app.close();
    await closePool();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

const command = process.argv[2];
if (command && command !== 'serve') {
  runCli(process.argv.slice(2))
    .then(async (code) => {
      await closePool();
      process.exit(code);
    })
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : err);
      await closePool();
      process.exit(1);
    });
} else {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
