// Development entry for commands: `npm run cli -- <command>` (tsx). In a release, use `node server.js <command>`.
import { runCli } from './cli-commands';
import { closePool } from './core/db';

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
