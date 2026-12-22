#!/usr/bin/env node
// BrandHub Voyage: removes the TEST copy that install.mjs (beside this file) put on this server.
//
//   sudo node remove.mjs test.voyage.brandhubos.cloud
//
// It only works on an installation that install.mjs made (it reads /etc/voyage-test-install.json), and it
// asks before erasing anything. What it erases, for good:
//
//   - the service "voyage" and the program in /opt/voyage
//   - the database "voyage" with everything in it, and its two roles
//   - the uploaded files in /var/lib/voyage
//   - /etc/voyage.env, the command voyage-cli, the system user "voyage"
//   - the test address in Caddy's configuration (the Caddyfile that was there before is put back)
//
// What it leaves on the server: the packages (Node, PostgreSQL, Caddy, git), Caddy's stored certificate,
// and the log /var/log/voyage-test-install.log.
//
// Options:
//   --yes     do not ask before erasing
//   --help    this text
//
// Uses only Node's standard library.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const MADE_BY = 'deploy/test-address/install.mjs';
const STATE_FILE = '/etc/voyage-test-install.json';
const SUMMARY_FILE = '/root/voyage-test-address.txt';
const ENV_FILE = '/etc/voyage.env';
const ROOT_DIR = '/opt/voyage';
const DATA_DIR = '/var/lib/voyage';
const SERVICE_FILE = '/etc/systemd/system/voyage.service';
const DROPIN_DIR = '/etc/systemd/system/voyage.service.d';
const CLI_FILE = '/usr/local/bin/voyage-cli';
const CADDYFILE = '/etc/caddy/Caddyfile';
const CADDY_SITE_FILE = '/etc/caddy/voyage-test.caddy';
const CADDY_DEFAULT_COPY = '/etc/caddy/Caddyfile.package-default';
const CADDY_BEFORE_COPY = '/etc/caddy/Caddyfile.before-voyage-test';
const CADDY_IMPORT_LINE = 'import /etc/caddy/voyage-test.caddy';

function fail(message) {
  console.error(`\nSTOPPED: ${message}\n`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: '/', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], input: options.input ?? '' });
  return { ok: !result.error && result.status === 0, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

function done(line) {
  console.log(`  removed: ${line}`);
}

function kept(line) {
  console.log(`  NOT removed: ${line}`);
}

function ask(question) {
  return new Promise((resolve) => {
    const reader = readline.createInterface({ input: process.stdin, output: process.stdout });
    reader.question(question, (answer) => {
      reader.close();
      resolve(answer.trim());
    });
  });
}

function readIfThere(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function removeFromCaddy(state) {
  if (!fs.existsSync(CADDYFILE)) return;
  const before = fs.readFileSync(CADDYFILE, 'utf8');
  const siteBefore = readIfThere(CADDY_SITE_FILE);
  if (state.caddy?.mode === 'own') {
    // The package's own Caddyfile (its welcome page on port 80) is put back; without a copy, an empty configuration.
    const original = readIfThere(CADDY_DEFAULT_COPY);
    fs.writeFileSync(CADDYFILE, original ?? `# The BrandHub Voyage test address was removed on ${new Date().toISOString().slice(0, 10)}. Nothing is served.\n`);
  } else {
    const lines = before.split('\n').filter((line) => line.trim() !== CADDY_IMPORT_LINE && !line.includes(`BrandHub Voyage test address (${MADE_BY})`));
    fs.writeFileSync(CADDYFILE, `${lines.join('\n').trimEnd()}\n`);
  }
  fs.rmSync(CADDY_SITE_FILE, { force: true });
  const check = run('caddy', ['validate', '--config', CADDYFILE, '--adapter', 'caddyfile']);
  if (!check.ok) {
    fs.writeFileSync(CADDYFILE, before);
    if (siteBefore !== null) fs.writeFileSync(CADDY_SITE_FILE, siteBefore);
    kept(`the test address in Caddy's configuration (Caddy refused the file without it, so it was put back): ${check.out.split('\n').slice(-2).join(' ')}`);
    return;
  }
  const reload = run('systemctl', ['reload', 'caddy']);
  fs.rmSync(CADDY_DEFAULT_COPY, { force: true });
  fs.rmSync(CADDY_BEFORE_COPY, { force: true });
  done(`the test address from Caddy's configuration${reload.ok ? '' : ' (Caddy was not running, so there was nothing to reload)'}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
    console.log(lines.slice(0, lines.findIndex((line) => !line.startsWith('//'))).map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return;
  }
  const yes = args.includes('--yes') || args.includes('-y');
  const domain = (args.find((a) => !a.startsWith('-')) ?? '').toLowerCase();
  if (process.getuid?.() !== 0) fail('Run it as root: sudo node remove.mjs YOUR-TEST-ADDRESS');

  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    state = null;
  }
  if (!state || state.made_by !== MADE_BY) {
    fail(`There is no test copy made by install.mjs on this server (${STATE_FILE} is missing).\nThis script removes nothing else: a real installation is never touched by it.`);
  }
  if (!domain) fail(`Give the test address, to be sure of the server you are on:\n\n    sudo node remove.mjs ${state.domain}`);
  if (domain !== state.domain) fail(`This server's test copy is ${state.domain}, not ${domain}. Nothing was removed.`);

  console.log(`This erases the BrandHub Voyage TEST copy at ${state.domain} from this server, for good:`);
  console.log('the program, the database "voyage" with everything in it, the uploaded files and the settings.');
  console.log('The packages (Node, PostgreSQL, Caddy) stay installed.\n');
  if (!yes) {
    if (!process.stdin.isTTY) fail('Nothing was removed. To run it without the question, add --yes.');
    const answer = await ask('Type REMOVE and press Enter to go on: ');
    if (answer !== 'REMOVE') {
      console.log('Nothing was removed.');
      return;
    }
  }

  run('systemctl', ['disable', '--now', 'voyage']);
  fs.rmSync(SERVICE_FILE, { force: true });
  fs.rmSync(DROPIN_DIR, { recursive: true, force: true });
  run('systemctl', ['daemon-reload']);
  run('systemctl', ['reset-failed', 'voyage']);
  done('the service "voyage"');

  removeFromCaddy(state);

  const port = String(state.database_port ?? 5432);
  const psql = (sql) => run('runuser', ['-u', 'postgres', '--', 'psql', '-p', port, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql]);
  const dropped = run('runuser', ['-u', 'postgres', '--', 'dropdb', '-p', port, '--if-exists', '--force', 'voyage']);
  if (dropped.ok) done('the database "voyage"');
  else kept(`the database "voyage": ${dropped.out.split('\n').slice(-1)[0]}`);
  const roles = dropped.ok ? [psql('DROP ROLE IF EXISTS voyage'), psql('DROP ROLE IF EXISTS voyage_tenant')] : [];
  if (roles.length && roles.every((r) => r.ok)) done('the database roles "voyage" and "voyage_tenant"');
  else if (roles.length) kept(`a database role: ${roles.find((r) => !r.ok).out.split('\n').slice(-1)[0]}`);

  fs.rmSync(ROOT_DIR, { recursive: true, force: true });
  done(`the program (${ROOT_DIR})`);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  done(`the uploaded files (${DATA_DIR})`);
  fs.rmSync(ENV_FILE, { force: true });
  fs.rmSync(CLI_FILE, { force: true });
  fs.rmSync(SUMMARY_FILE, { force: true });
  done(`${ENV_FILE}, ${CLI_FILE} and ${SUMMARY_FILE}`);

  if (run('id', ['voyage']).ok) {
    const user = run('userdel', ['voyage']);
    if (user.ok) done('the system user "voyage"');
    else kept(`the system user "voyage": ${user.out.split('\n').slice(-1)[0]}`);
  }
  fs.rmSync(STATE_FILE, { force: true });

  console.log('\nThe test copy is gone. Still on the server: the packages (Node, PostgreSQL, Caddy, git),');
  console.log("Caddy's stored certificate, and the log /var/log/voyage-test-install.log.");
  console.log('The DNS record of the test address is yours to remove, in the DNS of your domain.');
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
