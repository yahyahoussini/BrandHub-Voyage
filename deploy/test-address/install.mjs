#!/usr/bin/env node
// BrandHub Voyage: puts a TEST copy of the product on a fresh Ubuntu server, at one https address,
// with the fictional demonstration agency loaded, so that the screens can be opened in a real browser.
//
//   sudo node install.mjs test.voyage.brandhubos.cloud
//
// It follows docs/HOSTING.md (steps 4 to 9 and 12) with the files of deploy/server-config, and does nothing
// that guide does not describe, except that it types the commands for you:
//
//   1. checks the server, the name's DNS and the ports, before changing anything
//   2. installs the small tools (git, curl)
//   3. installs PostgreSQL 16
//   4. creates the database "voyage" and its two roles (the program's user may create neither databases nor roles)
//   5. creates the system user "voyage" (no password, cannot sign in) and, as that user, builds the checked
//      version of the program from this public repository; puts it in /opt/voyage/app, owned by root
//   6. writes the settings to /etc/voyage.env (readable by root only; the database password is made here and
//      is never shown, logged or sent anywhere)
//   7. starts the program as the user "voyage" with systemd (it starts again by itself after a reboot)
//   8. installs Caddy and puts it in front: https with a Let's Encrypt certificate that renews by itself
//   9. loads the demonstration agency and shows its owner's one-time password once
//
// The back office is NOT served by a test copy unless you ask for it (see --console-host).
// Running it a second time is safe: it keeps the database and its password and repeats only what is needed.
// Everything it runs, with the answers, goes to /var/log/voyage-test-install.log (root only, no password in it).
//
// Options:
//   --console-host NAME   also serve the back office at this second name (needs --console-ip)
//   --console-ip ADDRESS  the only public IPv4 address(es) allowed into the back office, separated by commas
//   --port NUMBER         the program's own port inside the server (default 8080; never open to the outside)
//   --ref COMMIT          build another commit or branch than the checked one
//   --no-demo             do not load the demonstration agency
//   --plain-service       start the program without the extra protection settings of voyage.service
//                         (only if the first try stopped with a "status=2xx" line; the user stays "voyage")
//   --skip-dns-check      do not stop when the name's DNS cannot be confirmed from this server
//   --yes                 do not ask "Continue?" before starting
//   --help                this text
//
// Needs: Ubuntu 22.04 or 24.04, Node 22 at /usr/bin/node (see README.md beside this file), root.
// Uses only Node's standard library.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

// ── What is installed, and where. These names are the ones of docs/HOSTING.md.
const REPO_URL = 'https://github.com/yahyahoussini/BrandHub-Voyage.git';
// The commit whose 1,471 tests, release, screens in Chrome and encrypted volume were checked on 2026-12-24.
const CHECKED_COMMIT = '031c0c329b9a215aa1616e0f81314ea6992915f5';
const ROOT_DIR = '/opt/voyage';
const APP_DIR = '/opt/voyage/app';
const PREVIOUS_DIR = '/opt/voyage/app-previous';
const BUILD_DIR = '/opt/voyage/build';
const ENV_FILE = '/etc/voyage.env';
const STATE_FILE = '/etc/voyage-test-install.json';
const SUMMARY_FILE = '/root/voyage-test-address.txt';
const LOG_FILE = '/var/log/voyage-test-install.log';
const SERVICE_FILE = '/etc/systemd/system/voyage.service';
const DROPIN_DIR = '/etc/systemd/system/voyage.service.d';
const DROPIN_FILE = '/etc/systemd/system/voyage.service.d/10-test-plain.conf';
const CLI_FILE = '/usr/local/bin/voyage-cli';
const CADDYFILE = '/etc/caddy/Caddyfile';
const CADDY_SITE_FILE = '/etc/caddy/voyage-test.caddy';
const CADDY_DEFAULT_COPY = '/etc/caddy/Caddyfile.package-default';
const CADDY_BEFORE_COPY = '/etc/caddy/Caddyfile.before-voyage-test';
const CADDY_IMPORT_LINE = 'import /etc/caddy/voyage-test.caddy';
const CADDY_KEYRING = '/usr/share/keyrings/caddy-stable-archive-keyring.gpg';
const CADDY_LIST = '/etc/apt/sources.list.d/caddy-stable.list';
const PGDG_KEY = '/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc';
const PGDG_KEY_FINGERPRINT = 'B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8';
const PGDG_SOURCES = '/etc/apt/sources.list.d/pgdg.sources';
// A name that can never exist in DNS (RFC 6761): with it as CONSOLE_HOST the back office answers nowhere.
const CLOSED_CONSOLE_HOST = 'back-office-not-served.invalid';
const PRODUCTION_NAMES = ['voyage.brandhub.ma', 'voyage.brandhubos.cloud'];
const MADE_BY = 'deploy/test-address/install.mjs';
const STEPS = 9;

class Stop extends Error {
  /** `refusal`: the installer will not do this at all, so "run it again" would be the wrong advice. */
  constructor(message, help = '', refusal = false) {
    super(message);
    this.help = help;
    this.refusal = refusal;
  }
}

// ── Talking to the person, and keeping a record ─────────────────────────────────────────────────────────────
let currentStep = 0;
let logReady = false;

function record(text) {
  if (!logReady) return;
  try {
    fs.appendFileSync(LOG_FILE, text.endsWith('\n') ? text : `${text}\n`);
  } catch {
    // The record is a help, never a reason to stop.
  }
}

function say(line = '') {
  console.log(line);
  record(line);
}

function step(title) {
  currentStep += 1;
  say('');
  say(`[${currentStep}/${STEPS}] ${title}`);
}

function ok(line) {
  say(`      ok: ${line}`);
}

function note(line) {
  say(`      note: ${line}`);
}

function openLog() {
  try {
    fs.appendFileSync(LOG_FILE, `\n===== ${new Date().toISOString()} ${MADE_BY} ${process.argv.slice(2).join(' ')} =====\n`, { mode: 0o600 });
    fs.chmodSync(LOG_FILE, 0o600);
    logReady = true;
  } catch {
    logReady = false;
  }
}

// ── Running programs ────────────────────────────────────────────────────────────────────────────────────────
/**
 * Runs a program and waits for it. Its output goes to the log file, not to the screen.
 * `input` is written to the program and never logged (this is how the database password travels).
 * `slow` prints a dot every few seconds so that a long step does not look stuck.
 */
function run(command, args, options = {}) {
  const { cwd = '/', env = process.env, input, slow = false, quiet = false } = options;
  return new Promise((resolve) => {
    if (!quiet) record(`$ ${command} ${args.join(' ')}`);
    let out = '';
    let dots = null;
    let dotted = false;
    let child;
    try {
      child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ status: 127, out: String(err.message) });
      return;
    }
    if (slow) {
      dots = setInterval(() => {
        process.stdout.write(dotted ? '.' : '      .');
        dotted = true;
      }, 4000);
    }
    const endDots = () => {
      if (dots) clearInterval(dots);
      if (dotted) process.stdout.write('\n');
      dots = null;
      dotted = false;
    };
    const take = (chunk) => {
      const text = chunk.toString('utf8');
      out += text;
      if (!quiet) record(text);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (err) => {
      endDots();
      resolve({ status: 127, out: `${out}${err.message}` });
    });
    child.on('close', (code, signal) => {
      endDots();
      resolve({ status: code ?? (signal ? 128 : 1), out });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

function lastLines(text, count) {
  return text.trimEnd().split('\n').slice(-count).join('\n');
}

/** Runs a program that must succeed; otherwise stops with the end of what it printed. */
async function must(what, command, args, options = {}) {
  const result = await run(command, args, options);
  if (result.status !== 0) {
    throw new Stop(`${what} did not work (${command} ended with code ${result.status}).\n\n${lastLines(result.out, 25)}`, options.help ?? '');
  }
  return result.out;
}

async function has(command) {
  const result = await run('sh', ['-c', `command -v ${command}`], { quiet: true });
  return result.status === 0;
}

const APT_ENV = { ...process.env, DEBIAN_FRONTEND: 'noninteractive', NEEDRESTART_MODE: 'a', APT_LISTCHANGES_FRONTEND: 'none' };
const APT_WAIT = ['-o', 'DPkg::Lock::Timeout=300'];

function aptUpdate(what = 'Refreshing the list of packages') {
  return must(what, 'apt-get', [...APT_WAIT, 'update'], { env: APT_ENV, slow: true });
}

function aptInstall(packages, what) {
  return must(what, 'apt-get', [...APT_WAIT, '-o', 'Dpkg::Options::=--force-confold', 'install', '-y', '--no-install-recommends', ...packages], { env: APT_ENV, slow: true });
}

function asUser(user, command, args) {
  return ['runuser', ['-u', user, '--', command, ...args]];
}

// ── Small readers ───────────────────────────────────────────────────────────────────────────────────────────
function readIfThere(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function readState() {
  const text = readIfThere(STATE_FILE);
  if (text === null) return null;
  try {
    const state = JSON.parse(text);
    return state && state.made_by === MADE_BY ? state : null;
  } catch {
    return null;
  }
}

/** What this run knows about the installation. Saved at once, so that a run that is cut off can be continued. */
let memory = null;

function remember(patch) {
  memory = { ...memory, ...patch, made_by: MADE_BY, updated_at: new Date().toISOString() };
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(memory, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(STATE_FILE, 0o600);
}

function osRelease() {
  const values = {};
  for (const line of (readIfThere('/etc/os-release') ?? '').split('\n')) {
    const cut = line.indexOf('=');
    if (cut > 0) values[line.slice(0, cut)] = line.slice(cut + 1).replace(/^"|"$/g, '');
  }
  return values;
}

function memoryMb() {
  const text = readIfThere('/proc/meminfo') ?? '';
  const kb = (name) => Number((text.match(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm')) ?? [])[1] ?? 0);
  return Math.round((kb('MemTotal') + kb('SwapTotal')) / 1024);
}

function isPrivateV4(address) {
  const [a, b] = address.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}

function localAddresses() {
  const v4 = [];
  const v6 = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.internal) continue;
      if (entry.family === 'IPv4') v4.push(entry.address);
      else if (entry.family === 'IPv6' && !entry.address.toLowerCase().startsWith('fe80')) v6.push(entry.address.toLowerCase());
    }
  }
  return { v4, v6 };
}

function portInUse(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => resolve(err.code === 'EADDRINUSE'));
    server.once('listening', () => server.close(() => resolve(false)));
    server.listen(port, host);
  });
}

/** The program listening on a port, as `ss` names it, or '' when that cannot be known. */
async function listenerOf(port) {
  const result = await run('ss', ['-H', '-ltnp', `sport = :${port}`], { quiet: true });
  if (result.status !== 0) return '';
  return (result.out.match(/users:\(\("([^"]+)"/) ?? [])[1] ?? '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function healthInside(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) });
    const body = await response.text();
    return response.status === 200 && body.includes('"ok":true');
  } catch {
    return false;
  }
}

/** Asks this server's own Caddy for https://NAME/healthz and checks the certificate like a browser would. */
function healthOutside(name) {
  return new Promise((resolve) => {
    const request = https.request({ host: '127.0.0.1', port: 443, servername: name, path: '/healthz', method: 'GET', headers: { Host: name }, timeout: 8000 }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve(response.statusCode === 200 && body.includes('"ok":true') ? { ok: true } : { ok: false, why: `it answered ${response.statusCode}` }));
    });
    request.on('timeout', () => request.destroy(new Error('no answer in 8 seconds')));
    request.on('error', (err) => resolve({ ok: false, why: plainTlsReason(err) }));
    request.end();
  });
}

function plainTlsReason(err) {
  const text = `${err.code ?? ''} ${err.message ?? ''}`;
  if (/ECONNREFUSED/.test(text)) return 'Caddy is not listening on port 443';
  if (/alert internal error|EPROTO|ERR_SSL/.test(text)) return 'Caddy has no certificate for this name yet';
  if (/SELF_SIGNED|UNABLE_TO_VERIFY|CERT_|certificate/i.test(text)) return `the certificate is not one a browser trusts (${err.code ?? err.message})`;
  return text.trim().slice(0, 160);
}

/** The error lines of Caddy's log, shortened: what it says about why a certificate did not come. */
function caddyErrors(logText) {
  const found = [];
  for (const line of logText.split('\n')) {
    const at = line.indexOf('{"level":"error"');
    if (at === -1) continue;
    try {
      const entry = JSON.parse(line.slice(at));
      found.push(`${entry.msg ?? ''}: ${String(entry.error ?? '').replace(/\s+/g, ' ')}`.slice(0, 260));
    } catch {
      found.push(line.slice(at, at + 260));
    }
  }
  return [...new Set(found)].slice(-4);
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

// ── What was asked ──────────────────────────────────────────────────────────────────────────────────────────
const NAME_SHAPE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function helpText() {
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
  return lines
    .slice(0, lines.findIndex((line) => !line.startsWith('//')))
    .map((line) => line.replace(/^\/\/ ?/, ''))
    .join('\n');
}

function parseArgs(argv) {
  const options = { domain: '', consoleHost: '', consoleIps: [], port: 8080, ref: CHECKED_COMMIT, demo: true, plainService: false, skipDns: false, yes: false, help: false };
  const args = [...argv];
  const value = (flag) => {
    const v = args.shift();
    if (v === undefined || v.startsWith('--')) throw new Stop(`${flag} needs a value. See: node install.mjs --help`);
    return v;
  };
  while (args.length) {
    const arg = args.shift();
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--console-host') options.consoleHost = value(arg).toLowerCase();
    else if (arg === '--console-ip') options.consoleIps = value(arg).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--port') options.port = Number(value(arg));
    else if (arg === '--ref') options.ref = value(arg);
    else if (arg === '--no-demo') options.demo = false;
    else if (arg === '--plain-service') options.plainService = true;
    else if (arg === '--skip-dns-check') options.skipDns = true;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg.startsWith('-')) throw new Stop(`Unknown option ${arg}. See: node install.mjs --help`);
    else if (!options.domain) options.domain = arg.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    else throw new Stop(`Only one address can be given (got "${options.domain}" and "${arg}").`);
  }
  if (options.help) return options;

  if (!options.domain) throw new Stop('Give the test address, for example:\n\n    sudo node install.mjs test.voyage.brandhubos.cloud');
  if (!NAME_SHAPE.test(options.domain)) throw new Stop(`"${options.domain}" is not a host name. Example: test.voyage.brandhubos.cloud (no https://, no path).`);
  if (PRODUCTION_NAMES.includes(options.domain) || PRODUCTION_NAMES.includes(options.consoleHost)) {
    throw new Stop(`${PRODUCTION_NAMES.join(' and ')} are the real names of docs/HOSTING.md.\nThis installer makes a TEST copy with demonstration data: give it a test name, for example test.voyage.brandhubos.cloud.`);
  }
  if (options.consoleHost) {
    if (!NAME_SHAPE.test(options.consoleHost)) throw new Stop(`"${options.consoleHost}" is not a host name.`);
    if (options.consoleHost === options.domain) throw new Stop('The back office needs a second name, different from the test address.');
    if (options.consoleIps.length === 0) throw new Stop('--console-host needs --console-ip with your own public IP address: the back office is never open to everybody.');
  } else if (options.consoleIps.length) {
    throw new Stop('--console-ip only has a meaning with --console-host.');
  }
  for (const ip of options.consoleIps) {
    if (!net.isIPv4(ip)) throw new Stop(`"${ip}" is not an IPv4 address (example: 203.0.113.10).`);
    if (isPrivateV4(ip)) throw new Stop(`${ip} is a private address: every visitor behind a proxy could look like it. Give your public address.`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535 || options.port === 5432) throw new Stop('--port must be a number between 1024 and 65535 (and not 5432).');
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(options.ref)) throw new Stop('--ref must be a commit, a branch or a tag of the repository.');
  return options;
}

// ── Step 1: look before touching anything ───────────────────────────────────────────────────────────────────
async function checkName(name, options, local) {
  let v4 = [];
  let v6 = [];
  try {
    v4 = await dns.resolve4(name);
  } catch (err) {
    // "No such name" and "no A record" are answers. Anything else means this server could not ask at all.
    if (!['ENOTFOUND', 'ENODATA'].includes(err.code)) {
      if (!options.skipDns) {
        throw new Stop(`This server could not ask DNS about ${name} (${err.code ?? err.message}), so it cannot confirm that the name points here.`, 'Nothing was changed. Try again in a minute. (To go on without this check: add --skip-dns-check.)');
      }
      note(`DNS could not be asked about ${name} (${err.code ?? err.message}). --skip-dns-check: going on anyway`);
      return;
    }
  }
  try {
    v6 = (await dns.resolve6(name)).map((a) => a.toLowerCase());
  } catch {
    // No AAAA record is the expected case.
  }
  const mine = local.v4.find((a) => !isPrivateV4(a));
  const problems = [];
  if (v4.length === 0) {
    problems.push(`DNS has no A record for ${name} yet.\nAdd one in the DNS of your domain: type A, value = this server's public IPv4 address${mine ? ` (${mine})` : ''}. Wait a few minutes, then run the same command again.`);
  } else if (!v4.some((a) => local.v4.includes(a))) {
    if (mine) {
      problems.push(
        `${name} points to ${v4.join(', ')}, and this server is ${mine}.\nCorrect the A record (value = ${mine}), wait a few minutes, then run the same command again.\nIf your DNS provider "proxies" the name (Cloudflare's orange cloud), switch that off for this name ("DNS only").`,
      );
    } else {
      note(`${name} points to ${v4.join(', ')}. This server only knows its private address (${local.v4.join(', ') || 'none'}), so it cannot confirm that this is its public one.`);
    }
  }
  const strayV6 = v6.filter((a) => !local.v6.includes(a));
  if (strayV6.length) {
    problems.push(`${name} also has an IPv6 record (AAAA: ${strayV6.join(', ')}) that is not this server.\nLet's Encrypt checks the IPv6 address first, so the certificate would be refused. Remove the AAAA record for this name.`);
  }
  if (problems.length) {
    if (!options.skipDns) throw new Stop(problems.join('\n\n'), 'Nothing was changed on the server. (To go on anyway: add --skip-dns-check.)');
    for (const problem of problems) note(`${problem.split('\n')[0]} (--skip-dns-check: going on anyway)`);
  } else if (v4.some((a) => local.v4.includes(a))) {
    ok(`${name} points to this server (${v4.join(', ')})`);
  }
}

async function preflight(options, state) {
  step('Checking this server (nothing is changed in this step)');

  if (process.getuid?.() !== 0) throw new Stop('Run it as root:\n\n    sudo node install.mjs ' + options.domain);

  const release = osRelease();
  if (release.ID !== 'ubuntu') throw new Stop(`This installer is written for Ubuntu 22.04 or 24.04. This server says: ${release.PRETTY_NAME ?? 'unknown system'}.`);
  if (['22.04', '24.04'].includes(release.VERSION_ID)) ok(release.PRETTY_NAME);
  else if (Number.parseFloat(release.VERSION_ID) > 24.04) note(`${release.PRETTY_NAME}: newer than the versions this was written for (22.04 and 24.04). Going on.`);
  else throw new Stop(`${release.PRETTY_NAME} is too old: Ubuntu 22.04 or 24.04 is needed.`);

  if (!['x64', 'arm64'].includes(process.arch)) throw new Stop(`This processor type (${process.arch}) was not planned for: x64 or arm64 is needed.`);
  if (!fs.existsSync('/run/systemd/system')) throw new Stop('This server does not run systemd, which starts the program and restarts it after a reboot. A usual Ubuntu VPS does.');

  const nodeHelp =
    'Install Node 22 (NodeSource\'s package), then run the same command again:\n\n' +
    '    curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh\n' +
    '    sudo -E bash /tmp/nodesource_setup.sh\n' +
    '    sudo apt-get install -y nodejs';
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Stop(`Node 22 or newer is needed; this is ${process.version}.`, nodeHelp);
  const systemNode = await run('/usr/bin/node', ['--version'], { quiet: true });
  if (systemNode.status !== 0 || Number(systemNode.out.trim().replace(/^v/, '').split('.')[0]) < 22) {
    throw new Stop(`The service file starts the program with /usr/bin/node, and Node 22 is not there (found: ${systemNode.status === 0 ? systemNode.out.trim() : 'nothing'}).`, nodeHelp);
  }
  if (!(await has('npm'))) throw new Stop('npm is missing. NodeSource\'s nodejs package brings it.', nodeHelp);
  ok(`Node ${systemNode.out.trim()} at /usr/bin/node`);

  const memory = memoryMb();
  if (memory < 1500) throw new Stop(`This server has ${memory} MB of memory (swap included). Building the program needs about 1 GB free: take a server with 2 GB or more.`);
  const free = fs.statfsSync('/');
  const freeGb = (free.bavail * free.bsize) / 1024 ** 3;
  if (freeGb < 3) throw new Stop(`Only ${freeGb.toFixed(1)} GB of disk is free; 3 GB or more is needed.`);
  ok(`${memory} MB of memory, ${freeGb.toFixed(0)} GB of disk free`);

  if (!state) {
    const found = [ENV_FILE, APP_DIR, SERVICE_FILE].filter((p) => fs.existsSync(p));
    if (found.length) {
      throw new Stop(
        `BrandHub Voyage is already on this server (${found.join(', ')}), and this installer did not put it there.\nIt will not touch an installation it did not make.`,
        'For a test copy, use a server without BrandHub Voyage. For the real installation, see docs/HOSTING.md step 15 (updating).',
      );
    }
  } else {
    ok(`a test copy made by this installer is here (${state.domain}, since ${String(state.installed_at).slice(0, 10)}): it will be brought up to date`);
  }

  const local = localAddresses();
  await checkName(options.domain, options, local);
  if (options.consoleHost) await checkName(options.consoleHost, options, local);

  // A Caddy that already runs here keeps the two web ports: the test address is added to it.
  const caddyRuns = (await has('caddy')) && (await run('systemctl', ['is-active', 'caddy'], { quiet: true })).out.trim() === 'active';
  for (const port of [80, 443]) {
    if (!(await portInUse(port, '0.0.0.0'))) continue;
    const who = await listenerOf(port);
    if (who === 'caddy' || (who === '' && caddyRuns)) continue;
    throw new Stop(
      `Port ${port} is already used on this server${who ? ` by "${who}"` : ' by another program'}.\nThis installer puts its own web server (Caddy) on ports 80 and 443, so it needs them free.`,
      'Nothing was changed. On a server that already runs a web server, the test address has to be added to that web server by hand: docs/HOSTING.md step 9, path B, shows the nginx files.',
    );
  }
  if (!state && (await portInUse(options.port, '127.0.0.1'))) {
    const who = await listenerOf(options.port);
    throw new Stop(`Port ${options.port} is already used on this server${who ? ` by "${who}"` : ''}. The program needs one free port inside the server.`, `Nothing was changed. Choose another one, for example: --port ${options.port + 1}`);
  }
  ok(`ports 80 and 443 are ${caddyRuns ? 'held by the Caddy that already runs here' : 'free for the web server'}, port ${options.port} ${state ? 'stays' : 'is free'} for the program`);
}

// ── Steps 2 and 3: packages ────────────────────────────────────────────────────────────────────────────────────────
async function installBasics() {
  step('Installing the small tools (git, curl, certificates)');
  // A package installation that was cut off earlier (lost connection) is finished first.
  await run('dpkg', ['--configure', '-a'], { env: APT_ENV });
  await aptUpdate();
  await aptInstall(['git', 'curl', 'ca-certificates', 'gnupg', 'openssl'], 'Installing git, curl and gnupg');
  ok('installed');
}

async function postgresPort() {
  const result = await run('pg_lsclusters', ['-h'], { quiet: true });
  if (result.status !== 0) return null;
  for (const line of result.out.split('\n')) {
    const [version, cluster, port] = line.trim().split(/\s+/);
    if (version === '16' && cluster === 'main') return Number(port);
  }
  return null;
}

async function installPostgres(state) {
  step('Installing PostgreSQL 16');
  let port = await postgresPort();
  let installedHere = state?.postgres_installed_by_us ?? false;
  if (port === null) {
    const policy = await run('apt-cache', ['policy', 'postgresql-16'], { quiet: true });
    const candidate = (policy.out.match(/Candidate:\s*(\S+)/) ?? [])[1] ?? '(none)';
    if (candidate === '(none)') {
      // Ubuntu's own PostgreSQL is another version here (22.04 has 14): PostgreSQL's own repository, set up
      // the way postgresql.org documents it ("Manual Repository Configuration").
      const codename = osRelease().VERSION_CODENAME;
      if (!codename) throw new Stop('The Ubuntu code name could not be read from /etc/os-release.');
      note('Ubuntu does not carry PostgreSQL 16 for this version: adding PostgreSQL\'s own package source (apt.postgresql.org)');
      fs.mkdirSync(path.dirname(PGDG_KEY), { recursive: true });
      await must('Fetching the PostgreSQL repository key', 'curl', ['-fsSL', '-o', PGDG_KEY, 'https://www.postgresql.org/media/keys/ACCC4CF8.asc']);
      const shown = await must('Reading the PostgreSQL repository key', 'gpg', ['--batch', '--show-keys', '--with-colons', PGDG_KEY]);
      if (!shown.includes(`:${PGDG_KEY_FINGERPRINT}:`)) {
        fs.rmSync(PGDG_KEY, { force: true });
        throw new Stop('The key that came back is not the PostgreSQL repository key (its fingerprint differs). It was removed and nothing was installed from it.');
      }
      const architecture = (await must('Asking dpkg for the architecture', 'dpkg', ['--print-architecture'])).trim();
      fs.writeFileSync(PGDG_SOURCES, `Types: deb\nURIs: https://apt.postgresql.org/pub/repos/apt\nSuites: ${codename}-pgdg\nArchitectures: ${architecture}\nComponents: main\nSigned-By: ${PGDG_KEY}\n`);
      await aptUpdate('Refreshing the list of packages with PostgreSQL\'s source');
    }
    await aptInstall(['postgresql-16'], 'Installing PostgreSQL 16');
    installedHere = true;
    port = await postgresPort();
    if (port === null) throw new Stop('PostgreSQL 16 was installed but its database cluster "16 main" is not there (pg_lsclusters does not list it).');
  }
  await run('systemctl', ['enable', 'postgresql']);
  await must('Starting PostgreSQL', 'systemctl', ['start', 'postgresql']);
  // The cluster needs a moment before it accepts connections.
  let answers = false;
  for (let i = 0; i < 30 && !answers; i += 1) {
    answers = (await run(...asUser('postgres', 'psql', ['-p', String(port), '-X', '-At', '-c', 'select 1']), { quiet: true })).status === 0;
    if (!answers) await sleep(1000);
  }
  if (!answers) throw new Stop(`PostgreSQL 16 does not answer on port ${port}.`, 'See: sudo systemctl status postgresql@16-main --no-pager');
  ok(`PostgreSQL 16 answers on port ${port}${installedHere ? '' : ' (it was already installed)'}`);
  return { port, installedHere };
}

// ── Step 4: the database ────────────────────────────────────────────────────────────────────────────────────
async function sqlValue(port, sql) {
  const out = await must('Asking PostgreSQL', ...asUser('postgres', 'psql', ['-p', String(port), '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql]));
  return out.trim();
}

async function prepareDatabase(port, state, claim) {
  step('Creating the database and its user');
  const roleThere = (await sqlValue(port, "select count(*) from pg_roles where rolname = 'voyage'")) === '1';
  const tenantThere = (await sqlValue(port, "select count(*) from pg_roles where rolname = 'voyage_tenant'")) === '1';
  const databaseThere = (await sqlValue(port, "select count(*) from pg_database where datname = 'voyage'")) === '1';
  if (!state && (roleThere || databaseThere)) {
    throw new Stop('This PostgreSQL already has a database or a user named "voyage", and this installer did not create it.\nIt will not touch data it did not make.', 'For a test copy, use a server without BrandHub Voyage.', true);
  }
  // From here the installation is this installer's: a second run carries on instead of refusing it.
  claim();

  // The password: kept when this installer already wrote one, made here otherwise. Hex, so it needs no escaping.
  const known = (readIfThere(ENV_FILE) ?? '').match(/^DATABASE_URL=postgres:\/\/voyage:([0-9a-f]{32,})@/m);
  const password = state && known ? known[1] : crypto.randomBytes(24).toString('hex');

  const statements = [];
  if (!roleThere) statements.push('CREATE ROLE voyage LOGIN;');
  if (!tenantThere) statements.push('CREATE ROLE voyage_tenant NOLOGIN;');
  statements.push('GRANT voyage_tenant TO voyage;');
  statements.push(`ALTER ROLE voyage PASSWORD '${password}';`);
  // The statements travel on the program's input, so the password is never on a command line or in the log.
  await must('Creating the database user', ...asUser('postgres', 'psql', ['-p', String(port), '-X', '-q', '-v', 'ON_ERROR_STOP=1']), { input: `${statements.join('\n')}\n` });
  if (!databaseThere) await must('Creating the database', ...asUser('postgres', 'createdb', ['-p', String(port), '-O', 'voyage', 'voyage']));

  const who = await must('Signing in to the database as the program will', 'psql', ['-h', '127.0.0.1', '-p', String(port), '-U', 'voyage', '-d', 'voyage', '-X', '-At', '-c', 'select current_user'], {
    env: { ...process.env, PGPASSWORD: password },
    help: 'PostgreSQL refused the program\'s user over 127.0.0.1. On a fresh Ubuntu this works as installed; this server\'s pg_hba.conf was changed.',
  });
  if (who.trim() !== 'voyage') throw new Stop('The database did not answer as the user "voyage".');
  const rights = await sqlValue(port, "select rolcreatedb::int + rolcreaterole::int + rolsuper::int from pg_roles where rolname = 'voyage'");
  ok(`database "voyage" ${databaseThere ? 'kept' : 'created'}; its user signs in and may create ${rights === '0' ? 'neither databases nor roles' : 'MORE THAN IT SHOULD (it was changed by hand)'}`);
  return password;
}

// ── Step 5: the user and the program ──────────────────────────────────────────────────────────────────
async function ensureUser() {
  if ((await run('id', ['voyage'], { quiet: true })).status === 0) return false;
  await must('Creating the system user "voyage"', 'useradd', ['--system', '--user-group', '--no-create-home', '--shell', '/usr/sbin/nologin', 'voyage']);
  return true;
}

function installedCommit() {
  return ((readIfThere(path.join(APP_DIR, 'VERSION')) ?? '').match(/^commit: (\S+)/m) ?? [])[1] ?? '';
}

async function buildProgram(options, state) {
  step('Building the program from the public repository');
  const created = await ensureUser();
  ok(`system user "voyage" ${created ? 'created (no password, cannot sign in)' : 'is there'}`);

  const wanted = /^[0-9a-f]{40}$/.test(options.ref) ? options.ref.slice(0, 12) : '';
  if (state && wanted && installedCommit() === wanted && fs.existsSync(path.join(APP_DIR, 'node_modules')) && fs.existsSync(path.join(APP_DIR, 'server.js'))) {
    ok(`version ${wanted} is already in ${APP_DIR}: not built again`);
    return wanted;
  }

  const source = path.join(BUILD_DIR, 'src');
  const home = path.join(BUILD_DIR, 'home');
  const out = path.join(BUILD_DIR, 'release');
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  for (const dir of [source, home, out]) fs.mkdirSync(dir, { recursive: true });
  await must('Giving the build folder to the user "voyage"', 'chown', ['-R', 'voyage:voyage', BUILD_DIR]);
  fs.chmodSync(ROOT_DIR, 0o755);

  // The build runs as the unprivileged user "voyage", never as root: it runs the build tools' own scripts.
  const buildEnv = { ...process.env, HOME: home, npm_config_cache: path.join(home, '.npm'), npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', CI: '1' };
  const build = (what, command, args, slow = false) => must(what, ...asUser('voyage', command, args), { cwd: source, env: buildEnv, slow });

  await build('Preparing the source folder', 'git', ['init', '-q', '.']);
  await build('Naming the repository', 'git', ['remote', 'add', 'origin', REPO_URL]);
  await build(`Fetching ${options.ref} from ${REPO_URL}`, 'git', ['fetch', '-q', '--depth', '1', 'origin', options.ref], true);
  await build('Taking that version', 'git', ['checkout', '-q', '--detach', 'FETCH_HEAD']);
  const commit = (await build('Reading the commit', 'git', ['rev-parse', 'HEAD'])).trim();
  if (/^[0-9a-f]{40}$/.test(options.ref) && commit !== options.ref) throw new Stop(`The repository answered with commit ${commit}, not the one asked for (${options.ref}). Nothing was installed.`);
  ok(`source fetched: commit ${commit.slice(0, 12)}${commit === CHECKED_COMMIT ? ' (the checked version)' : ' (NOT the version that was checked on 2026-12-23)'}`);

  say('      installing the build tools and building (2 to 5 minutes on a small server)');
  await build('Installing the build tools (npm ci)', 'npm', ['ci', '--no-audit', '--no-fund'], true);
  await build('Building the release', 'npm', ['run', 'release', '--', '--no-archive', '--release-dir', out], true);

  const made = path.join(out, 'brandhub-voyage');
  const version = readIfThere(path.join(made, 'VERSION')) ?? '';
  if (!fs.existsSync(path.join(made, 'server.js')) || !version.includes('back office app: included')) throw new Stop('The build finished but the release folder is not complete (server.js or the back office app is missing).');

  // Put it in place the way docs/HOSTING.md step 15 does: the program that was there is kept beside the new one.
  await run('systemctl', ['stop', 'voyage']);
  if (fs.existsSync(APP_DIR)) {
    fs.rmSync(PREVIOUS_DIR, { recursive: true, force: true });
    fs.renameSync(APP_DIR, PREVIOUS_DIR);
  }
  fs.cpSync(made, APP_DIR, { recursive: true });
  await must('Giving the program folder to root', 'chown', ['-R', 'root:root', APP_DIR]);
  await must('Closing the program folder to changes', 'chmod', ['-R', 'go-w', APP_DIR]);
  // The five packages the program needs at run time, at the exact versions of the release's lock file.
  // None of them has an install script (checked for this version); --ignore-scripts keeps it so.
  await must('Installing the packages the program needs', 'npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: APP_DIR,
    env: { ...process.env, npm_config_update_notifier: 'false' },
    slow: true,
  });
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  const migrations = (version.match(/^database migrations: (\d+)/m) ?? [])[1] ?? '?';
  ok(`release ${version.split('\n')[0].replace('BrandHub Voyage ', '')} installed in ${APP_DIR} (${migrations} database migrations, back office app included)`);
  return commit.slice(0, 12);
}

// ── Step 6: the settings ────────────────────────────────────────────────────────────────────────────────────
function setLine(text, name, value) {
  const line = `${name}=${value}`;
  const shape = new RegExp(`^${name}=.*$`, 'm');
  return shape.test(text) ? text.replace(shape, () => line) : `${text.trimEnd()}\n${line}\n`;
}

function writeSettings(options, password, databasePort) {
  step('Writing the settings');
  const example = readIfThere(path.join(APP_DIR, 'server-config', 'voyage.env.example'));
  if (example === null) throw new Stop(`${APP_DIR}/server-config/voyage.env.example is missing from the release.`);
  let text = example;
  // Made here once and kept by every later run: files already encrypted with it must go on opening.
  const dataKey = (readIfThere(ENV_FILE)?.match(/^DATA_KEY=([0-9a-f]{64})$/m) ?? [])[1] ?? crypto.randomBytes(32).toString('hex');
  text = setLine(text, 'DATA_KEY', dataKey);
  text = setLine(text, 'PORT', String(options.port));
  text = setLine(text, 'DATABASE_URL', `postgres://voyage:${password}@127.0.0.1:${databasePort}/voyage`);
  text = setLine(text, 'AGENCY_HOST', options.domain);
  // Without --console-host the back office answers on a name that cannot exist, to nobody: a test copy does not serve it.
  text = setLine(text, 'CONSOLE_HOST', options.consoleHost || CLOSED_CONSOLE_HOST);
  text = setLine(text, 'CONSOLE_ALLOWED_IPS', options.consoleHost ? options.consoleIps.join(',') : '127.0.0.1');
  text = setLine(text, 'CONSOLE_SETUP_CODE', '');
  const header =
    `# Written by ${MADE_BY} on ${new Date().toISOString().slice(0, 10)} for the TEST address ${options.domain}.\n` +
    '# Running the installer again rewrites this file (it keeps the database password and the data key).\n\n';
  fs.writeFileSync(ENV_FILE, header + text, { mode: 0o600 });
  fs.chownSync(ENV_FILE, 0, 0);
  fs.chmodSync(ENV_FILE, 0o600);
  ok(`${ENV_FILE} written, readable by root only`);
  ok(options.consoleHost ? `back office: served at ${options.consoleHost}, for ${options.consoleIps.join(', ')} only` : 'back office: not served by this test copy');
}

// ── Step 7: the service ─────────────────────────────────────────────────────────────────────────────────────
const PLAIN_DROPIN = `# Written by ${MADE_BY} --plain-service.
# The protection settings of voyage.service that depend on what the server's kernel allows are switched off here,
# because the program did not start with them on this server. It still runs as the user "voyage", without
# any privilege (NoNewPrivileges and the empty capability set of voyage.service stay).
# To try the full protection again: delete this file, then
#     sudo systemctl daemon-reload && sudo systemctl restart voyage
[Service]
ProtectSystem=false
ProtectHome=false
PrivateTmp=false
PrivateDevices=false
ProtectProc=default
ProtectKernelTunables=false
ProtectKernelModules=false
ProtectKernelLogs=false
ProtectControlGroups=false
ProtectClock=false
ProtectHostname=false
RestrictNamespaces=false
RestrictRealtime=false
RestrictSUIDSGID=false
LockPersonality=false
RestrictAddressFamilies=
SystemCallArchitectures=
`;

async function startService(options) {
  step('Starting the program as a service');
  fs.copyFileSync(path.join(APP_DIR, 'server-config', 'voyage.service'), SERVICE_FILE);
  fs.chmodSync(SERVICE_FILE, 0o644);
  fs.copyFileSync(path.join(APP_DIR, 'server-config', 'voyage-cli.sh'), CLI_FILE);
  fs.chmodSync(CLI_FILE, 0o755);
  if (options.plainService) {
    fs.mkdirSync(DROPIN_DIR, { recursive: true });
    fs.writeFileSync(DROPIN_FILE, PLAIN_DROPIN, { mode: 0o644 });
    note('--plain-service: started WITHOUT the extra protection settings of voyage.service (still as the user "voyage")');
  } else {
    fs.rmSync(DROPIN_FILE, { force: true });
  }
  await must('Telling systemd about the service', 'systemctl', ['daemon-reload']);
  await must('Making the service start at boot', 'systemctl', ['enable', 'voyage']);
  const started = await run('systemctl', ['restart', 'voyage']);

  let alive = false;
  for (let i = 0; i < 45 && !alive; i += 1) {
    alive = await healthInside(options.port);
    if (!alive) await sleep(2000);
  }
  if (!alive) {
    const status = await run('systemctl', ['status', 'voyage', '--no-pager', '-n', '0']);
    const log = await run('journalctl', ['-u', 'voyage', '-n', '40', '--no-pager']);
    const protection = /status=2\d\d\//.test(status.out);
    throw new Stop(
      `The program did not answer on http://127.0.0.1:${options.port}/healthz after 90 seconds${started.status === 0 ? '' : ' (systemctl could not start it)'}.\n\n${lastLines(status.out, 12)}\n\n${lastLines(log.out, 25)}`,
      protection
        ? 'A "status=2xx" line means systemd could not apply a protection setting of voyage.service on this server.\nRun the same command again with --plain-service added, and tell your engineer which line it was: it matters for the real installation.'
        : 'docs/HOSTING.md step 8 lists what each message in this log means.',
    );
  }
  const user = await run('systemctl', ['show', 'voyage', '-p', 'User', '--value'], { quiet: true });
  ok(`the program answers on 127.0.0.1:${options.port} (inside the server only), as the user "${user.out.trim() || 'voyage'}"`);
  ok('it starts again by itself after a reboot (systemctl enable)');
}

// ── Step 8: Caddy and the certificate ───────────────────────────────────────────────────────────────────────
/** The two blocks are the ones of deploy/server-config/Caddyfile, with the test names. */
function caddySite(options) {
  const proxy = `\treverse_proxy 127.0.0.1:${options.port} {\n\t\theader_up X-Forwarded-For {remote_host}\n\t\theader_up X-Forwarded-Host {host}\n\t}\n`;
  let text =
    `# BrandHub Voyage, TEST address. Written by ${MADE_BY}: run the installer again to change it.\n` +
    '# The two "header_up" lines replace whatever a visitor sent in those headers with what Caddy itself saw:\n' +
    '# the program believes them (TRUST_PROXY=1), so they must never come from the visitor.\n\n' +
    `${options.domain} {\n\tencode zstd gzip\n\n` +
    '\t# The program accepts files up to 10 MB; a little above, so that a slightly larger file gets the application\'s own message.\n' +
    `\trequest_body {\n\t\tmax_size 11MB\n\t}\n\n${proxy}}\n`;
  if (options.consoleHost) {
    text +=
      `\n# The back office: only the listed address(es) get in; everybody else gets "403 Forbidden".\n` +
      `${options.consoleHost} {\n\tencode zstd gzip\n\n\theader X-Robots-Tag "noindex, nofollow, noarchive"\n\n` +
      `\t@not_me not remote_ip ${options.consoleIps.join(' ')}\n\trespond @not_me "Forbidden" 403\n\n${proxy}}\n`;
  }
  return text;
}

async function installCaddy() {
  // Caddy's own package source, with the lines of caddyserver.com/docs/install ("Debian, Ubuntu, Raspbian").
  const tmpKey = path.join(os.tmpdir(), `caddy-key-${process.pid}.asc`);
  const official = async () => {
    await aptInstall(['debian-keyring', 'debian-archive-keyring', 'apt-transport-https', 'curl', 'gnupg'], 'Installing what Caddy\'s package source needs');
    await must('Fetching the key of Caddy\'s package source', 'curl', ['-1sLf', '-o', tmpKey, 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key']);
    await must('Storing the key', 'gpg', ['--batch', '--yes', '--dearmor', '-o', CADDY_KEYRING, tmpKey]);
    await must('Fetching the address of Caddy\'s package source', 'curl', ['-1sLf', '-o', CADDY_LIST, 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt']);
    fs.chmodSync(CADDY_KEYRING, 0o644);
    fs.chmodSync(CADDY_LIST, 0o644);
    await aptUpdate('Refreshing the list of packages with Caddy\'s source');
    await aptInstall(['caddy'], 'Installing Caddy');
  };
  try {
    await official();
    fs.rmSync(tmpKey, { force: true });
    return 'its own package source (caddyserver.com)';
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    fs.rmSync(tmpKey, { force: true });
    record(`Caddy's own package source did not work: ${err.message}`);
    note('Caddy\'s own package source did not answer: taking Ubuntu\'s own Caddy package instead');
    fs.rmSync(CADDY_LIST, { force: true });
    fs.rmSync(CADDY_KEYRING, { force: true });
    await aptUpdate();
    await aptInstall(['caddy'], 'Installing Caddy (Ubuntu\'s package)');
    return 'Ubuntu\'s own package';
  }
}

async function setUpCaddy(options, state) {
  step('Putting Caddy in front, with an https certificate');
  let installedHere = state?.caddy?.installed_by_us ?? false;
  if (!(await has('caddy'))) {
    const from = await installCaddy();
    installedHere = true;
    remember({ caddy: { installed_by_us: true, mode: 'own' } });
    ok(`Caddy installed from ${from}`);
  }
  const versionOut = await must('Asking Caddy for its version', 'caddy', ['version']);
  ok(`Caddy ${versionOut.trim().split(/\s+/)[0]}`);

  // A Caddy this installer installed gets a Caddyfile of its own (the package's welcome page is kept as a copy).
  // A Caddy that was already here keeps its Caddyfile: one "import" line is added at its end.
  const mode = state?.caddy?.mode ?? (installedHere ? 'own' : 'import');
  const before = readIfThere(CADDYFILE);
  const site = caddySite(options);
  const restore = [];
  if (mode === 'own') {
    if (before !== null && !before.includes(MADE_BY) && !fs.existsSync(CADDY_DEFAULT_COPY)) fs.writeFileSync(CADDY_DEFAULT_COPY, before);
    fs.mkdirSync(path.dirname(CADDYFILE), { recursive: true });
    fs.writeFileSync(CADDYFILE, site, { mode: 0o644 });
    fs.rmSync(CADDY_SITE_FILE, { force: true });
    restore.push([CADDYFILE, before]);
  } else {
    const siteBefore = readIfThere(CADDY_SITE_FILE);
    fs.writeFileSync(CADDY_SITE_FILE, site, { mode: 0o644 });
    restore.push([CADDY_SITE_FILE, siteBefore]);
    if (before === null || !before.split('\n').some((line) => line.trim() === CADDY_IMPORT_LINE)) {
      if (before !== null && !fs.existsSync(CADDY_BEFORE_COPY)) fs.writeFileSync(CADDY_BEFORE_COPY, before);
      fs.writeFileSync(CADDYFILE, `${(before ?? '').trimEnd()}\n\n# BrandHub Voyage test address (${MADE_BY})\n${CADDY_IMPORT_LINE}\n`, { mode: 0o644 });
      restore.push([CADDYFILE, before]);
    }
  }
  const check = await run('caddy', ['validate', '--config', CADDYFILE, '--adapter', 'caddyfile']);
  if (check.status !== 0) {
    for (const [file, text] of restore) {
      if (text === null) fs.rmSync(file, { force: true });
      else fs.writeFileSync(file, text);
    }
    throw new Stop(`Caddy refused its configuration, so the files were put back as they were.\n\n${lastLines(check.out, 15)}`);
  }
  ok(mode === 'own' ? `${CADDYFILE} written and accepted by Caddy` : `${CADDY_SITE_FILE} written; one "import" line added to the Caddyfile that was here (copy kept as ${CADDY_BEFORE_COPY})`);

  // A firewall that is switched on gets the two web ports. One that is off is left off: switching a firewall on
  // from a script can cut the SSH connection of a server whose SSH port was moved.
  const firewall = await run('ufw', ['status'], { quiet: true });
  if (firewall.status === 0 && /Status: active/.test(firewall.out)) {
    await must('Opening port 80 in the firewall', 'ufw', ['allow', '80/tcp']);
    await must('Opening port 443 in the firewall', 'ufw', ['allow', '443/tcp']);
    ok('firewall (ufw) is on: ports 80 and 443 opened');
  } else {
    note('the ufw firewall is not switched on, and this installer leaves it so. The program\'s own port and the database listen inside the server only.');
  }

  // The ports are open before Caddy asks for the certificate: Let's Encrypt comes in through them.
  await run('systemctl', ['enable', 'caddy']);
  const active = (await run('systemctl', ['is-active', 'caddy'], { quiet: true })).out.trim() === 'active';
  await must(active ? 'Loading the new configuration into Caddy' : 'Starting Caddy', 'systemctl', [active ? 'reload' : 'start', 'caddy'], { help: 'See: sudo journalctl -u caddy -n 40 --no-pager' });

  say('      waiting for the certificate (Caddy asks Let\'s Encrypt; usually under a minute)');
  const names = [options.domain, ...(options.consoleHost ? [options.consoleHost] : [])];
  remember({ caddy: { installed_by_us: installedHere, mode } });
  const result = { https: true, why: '' };
  // Two minutes in all, whatever the number of names: Caddy asks for their certificates at the same time.
  const until = Date.now() + 120_000;
  for (const name of names) {
    let answer = { ok: false, why: '' };
    let dotted = false;
    for (;;) {
      answer = await healthOutside(name);
      // The back office name answers 403 to this server itself: a 403 over a valid certificate is the proof here.
      if (!answer.ok && name === options.consoleHost && /answered 40[34]/.test(answer.why)) answer = { ok: true };
      if (answer.ok || Date.now() >= until) break;
      process.stdout.write(dotted ? '.' : '      .');
      dotted = true;
      await sleep(3000);
    }
    if (dotted) process.stdout.write('\n');
    if (answer.ok) ok(`https://${name} answers with a valid certificate`);
    else {
      result.https = false;
      result.why = answer.why;
      note(`https://${name} does not answer correctly yet (${answer.why})`);
    }
  }
  if (!result.https) {
    const log = await run('journalctl', ['-u', 'caddy', '-n', '60', '--no-pager', '-o', 'cat'], { quiet: true });
    const errors = caddyErrors(log.out);
    if (errors.length) {
      say('      what Caddy says about it:');
      for (const line of errors) say(`        - ${line}`);
    }
  }
  return result;
}

// ── Step 9: the demonstration agency ────────────────────────────────────────────────────────────────────────
async function loadDemo(options) {
  step('Loading the demonstration agency');
  if (!options.demo) {
    note('--no-demo: not loaded. Later: sudo SEED_DEMO_ALLOW=1 voyage-cli seed-demo | tail -n 5');
    return { loaded: false, lines: [] };
  }
  // The program refuses demonstration data on a production server unless this is said on purpose (docs/HOSTING.md step 12).
  const result = await run(CLI_FILE, ['seed-demo'], { env: { ...process.env, SEED_DEMO_ALLOW: '1' }, slow: true, quiet: true });
  const lines = result.out.trimEnd().split('\n');
  // The one-time password is for the screen (and the summary file kept for root), never for the log.
  record(lines.filter((line) => !/usage unique|one-time password/i.test(line)).slice(-12).join('\n'));
  if (result.status !== 0) {
    note('the demonstration agency could NOT be loaded. The program itself is installed and running. The end of what it said:');
    say(lastLines(result.out.replace(/^.*(usage unique|one-time password).*$/gim, ''), 8));
    return { loaded: false, failed: true, lines: [] };
  }
  if (/already exists/.test(result.out)) {
    ok('the demonstration agency is already there: nothing was changed');
    return { loaded: true, already: true, lines: [] };
  }
  const owner = (result.out.match(/^Propriétaire : (.+)$/m) ?? [])[1] ?? '';
  const password = (result.out.match(/^Mot de passe à usage unique : (.+)$/m) ?? [])[1] ?? '';
  ok('"Al Manar Voyages (démonstration)" loaded: fictional customers, departures, bookings and payments');
  return { loaded: true, owner, password, lines };
}

// ── The plan, the summary, and the run ──────────────────────────────────────────────────────────────────────
function showPlan(options, state) {
  say('BrandHub Voyage: test address installer');
  say('');
  say(`  Address        https://${options.domain}`);
  say(`  Back office    ${options.consoleHost ? `https://${options.consoleHost} (for ${options.consoleIps.join(', ')} only)` : 'not served by this test copy'}`);
  say(`  Version        commit ${options.ref.slice(0, 12)}${options.ref === CHECKED_COMMIT ? ' (the one checked on 2026-12-23)' : ' (not the checked one)'}`);
  say(`  Demo agency    ${options.demo ? 'loaded (fictional data)' : 'not loaded'}`);
  say('');
  say(state ? '  A test copy made by this installer is already here: it is brought up to date. The database is kept.' : '  This installs, on this server: git, PostgreSQL 16, Caddy; the program in /opt/voyage/app; its settings in');
  if (!state) say('  /etc/voyage.env; a database "voyage"; a system user "voyage"; a service "voyage".');
  say('  Package sources added when needed: Caddy\'s own (dl.cloudsmith.io), and PostgreSQL\'s on Ubuntu 22.04.');
  say('  Caddy gets the https certificate from Let\'s Encrypt. Using it means accepting the Let\'s Encrypt Subscriber');
  say('  Agreement (https://letsencrypt.org/repository/): that agreement is yours, as the owner of the name.');
}

function summary(options, commit, web, demo) {
  const lines = [];
  const add = (line = '') => lines.push(line);
  add('─────────────────────────────────────────────────────────────────────────────');
  add(web.https ? 'BrandHub Voyage is live on the test address.' : 'BrandHub Voyage is installed and running, but https does not answer yet.');
  add('');
  add(`  Address       https://${options.domain}`);
  add(`  Health check  https://${options.domain}/healthz   must show {"ok":true}`);
  if (options.consoleHost) add(`  Back office   https://${options.consoleHost}   (from ${options.consoleIps.join(', ')} only)`);
  add(`  Version       commit ${commit}`);
  add('');
  if (demo.owner) {
    add('  Demonstration agency: sign in on the address above with');
    add(`      e-mail              ${demo.owner}`);
    add(`      one-time password   ${demo.password}`);
    add('  It asks you to choose a new password at the first sign-in. It is shown this once;');
    add(`  the same lines are kept for you in ${SUMMARY_FILE} (root only): delete that file afterwards.`);
  } else if (demo.already) {
    add(`  Demonstration agency: already loaded earlier. Its first sign-in lines are in ${SUMMARY_FILE} if that file is still there.`);
  } else if (demo.failed) {
    add('  Demonstration agency: NOT loaded (see above). Try again: sudo SEED_DEMO_ALLOW=1 voyage-cli seed-demo | tail -n 5');
  } else {
    add('  Demonstration agency: not loaded (--no-demo).');
  }
  if (options.consoleHost) {
    add('');
    add('  Back office, first administrator (prints a one-time password once):');
    add('      sudo voyage-cli create-admin YOU@EXAMPLE.COM "Your Name"');
  }
  if (!web.https) {
    add('');
    add(`  https does not answer correctly yet: ${web.why}`);
    add('  The usual causes: the DNS record is new and has not spread yet; ports 80 and 443 are closed in your');
    add('  provider\'s firewall panel; the name is "proxied" by the DNS provider. Caddy keeps trying by itself.');
    add('  Its log: sudo journalctl -u caddy -n 40 --no-pager      Running this installer again is safe.');
  }
  add('');
  add('  The program\'s log     sudo journalctl -u voyage -n 60 --no-pager');
  add('  Stop / start          sudo systemctl stop voyage      sudo systemctl start voyage');
  add('  Settings              /etc/voyage.env (root only)');
  add('  Remove this test copy remove.mjs, beside this installer in the repository (deploy/test-address/README.md says how)');
  add('  What was run          /var/log/voyage-test-install.log');
  add('─────────────────────────────────────────────────────────────────────────────');
  return lines.join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return 0;
  }
  // sudo keeps a short PATH on some systems: the system folders are added, nothing is removed.
  process.env.PATH = [...new Set([...(process.env.PATH ?? '').split(':').filter(Boolean), '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'])].join(':');
  if (process.getuid?.() === 0) openLog();
  const state = readState();
  memory = state;

  showPlan(options, state);
  await preflight(options, state);

  if (!options.yes) {
    say('');
    if (!process.stdin.isTTY) throw new Stop('Nothing was changed. To run it without the question "Continue?", add --yes.');
    const answer = await ask('Continue? Type yes and press Enter: ');
    if (!/^y(es)?$/i.test(answer)) {
      say('Nothing was changed.');
      return 0;
    }
  }

  await installBasics();
  const database = await installPostgres(state);
  const claim = () =>
    remember({
      domain: options.domain,
      console_host: options.consoleHost,
      port: options.port,
      database_port: database.port,
      postgres_installed_by_us: database.installedHere,
      installed_at: state?.installed_at ?? new Date().toISOString(),
      plain_service: options.plainService,
    });
  const password = await prepareDatabase(database.port, state, claim);
  const commit = await buildProgram(options, state);
  remember({ commit });
  writeSettings(options, password, database.port);
  await startService(options);
  const web = await setUpCaddy(options, state);
  const demo = await loadDemo(options);

  const text = summary(options, commit, web, demo);
  console.log(`\n${text}`);
  // The log gets the summary without the one-time password; root's own file gets it whole, when there is one.
  record(text.replace(/^(\s+one-time password\s+).*$/m, '$1(shown on screen only)'));
  if (demo.owner) {
    fs.writeFileSync(SUMMARY_FILE, `${text}\n`, { mode: 0o600 });
    fs.chmodSync(SUMMARY_FILE, 0o600);
  }
  return web.https && !demo.failed ? 0 : 3;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    if (err instanceof Stop) {
      const where = currentStep ? ` at step ${currentStep} of ${STEPS}` : '';
      const text = `\nSTOPPED${where}: ${err.message}${err.help ? `\n\n${err.help}` : ''}\n${currentStep > 1 && !err.refusal ? '\nRunning the same command again is safe: it carries on from what is already done.\n' : ''}`;
      console.error(text);
      record(text);
      process.exit(1);
    }
    console.error(err);
    record(String(err?.stack ?? err));
    process.exit(2);
  });
