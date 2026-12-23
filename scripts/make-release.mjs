#!/usr/bin/env node
// Makes a release of BrandHub Voyage: one folder (and one archive of it) that a server can run with
// Node 22 and PostgreSQL 16, laid out the way apps/server/src/core/config.ts looks for things next to server.js.
//
//   npm run release                              build everything into the usual dist folders, then assemble
//   npm run release -- --work-dir /tmp/work      build into a private folder (nobody's dist folder is touched)
//   npm run release -- --without-console         TEST release without the back office app
//   npm run release -- --release-dir /tmp/out    write the release somewhere else than ./release
//   npm run release -- --no-archive              assemble the folder only (used inside the container build)
//
// Uses only Node's standard library, the build tools already installed in node_modules (vite, esbuild)
// and the system's `zip` (or `tar` when there is no zip).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE_NAME = 'brandhub-voyage';

class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message);
}

function say(message) {
  console.log(`[release] ${message}`);
}

function parseArgs(argv) {
  const options = { withoutConsole: false, workDir: null, releaseDir: path.join(root, 'release'), archive: true, help: false };
  const args = [...argv];
  const value = (flag, inline) => {
    const v = inline ?? args.shift();
    if (!v || v.startsWith('--')) fail(`${flag} needs a folder, for example: ${flag} /tmp/voyage-release-work`);
    return path.resolve(v);
  };
  while (args.length) {
    const arg = args.shift();
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    if (flag === '--without-console') options.withoutConsole = true;
    else if (flag === '--work-dir') options.workDir = value(flag, inline);
    else if (flag === '--release-dir') options.releaseDir = value(flag, inline);
    else if (flag === '--no-archive') options.archive = false;
    else if (flag === '--help' || flag === '-h') options.help = true;
    else fail(`Unknown option ${arg}. Options: --without-console, --work-dir <folder>, --release-dir <folder>, --no-archive`);
  }
  return options;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Runs a program and stops the release when it fails. Output goes straight to the terminal. */
function run(what, command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) fail(`${what}: could not start ${command} (${result.error.message})`);
  if (result.status !== 0) fail(`${what} failed (exit code ${result.status ?? `signal ${result.signal}`}). Nothing was released.`);
}

/** Runs a program quietly; returns its output, or null when it is missing or fails. */
function capture(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim();
}

function findViteConfig(appDir) {
  return ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'].map((f) => path.join(appDir, f)).find((f) => fs.existsSync(f)) ?? null;
}

function buildBrowserApp(label, appDir, privateOut) {
  const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  say(`building ${label}${privateOut ? ` into ${privateOut}` : ''}`);
  const args = [vite, 'build'];
  if (privateOut) args.push('--outDir', privateOut, '--emptyOutDir');
  run(`The build of ${label}`, process.execPath, args, appDir);
  const out = privateOut ?? path.join(appDir, 'dist');
  if (!fs.existsSync(path.join(out, 'index.html'))) fail(`The build of ${label} finished but ${path.join(out, 'index.html')} is missing.`);
  return out;
}

async function buildServer(privateOut) {
  const serverDir = path.join(root, 'apps', 'server');
  if (!privateOut) {
    say('building the server bundle (apps/server/build.mjs)');
    run('The build of the server', process.execPath, ['build.mjs'], serverDir);
    return path.join(serverDir, 'dist', 'server.js');
  }
  // Same settings as apps/server/build.mjs, with another output file. If that file changes, change this too.
  say(`building the server bundle into ${privateOut}`);
  const { build } = await import('esbuild');
  const outfile = path.join(privateOut, 'server.js');
  await build({
    absWorkingDir: serverDir,
    entryPoints: ['src/main.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    packages: 'external',
    sourcemap: true,
    alias: { '@voyage/shared': '../../packages/shared/src/index.ts' },
    logLevel: 'info',
  });
  return outfile;
}

/** The npm packages the bundle really imports at run time (everything else is inside server.js). */
async function externalPackages(serverFile) {
  const { build } = await import('esbuild');
  const result = await build({ entryPoints: [serverFile], bundle: true, write: false, metafile: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent' });
  const names = new Set();
  for (const input of Object.values(result.metafile.inputs)) {
    for (const imported of input.imports) {
      if (!imported.external) continue;
      const spec = imported.path;
      if (spec.startsWith('node:') || builtinModules.includes(spec)) continue;
      names.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
    }
  }
  return [...names].sort();
}

/** Where a package required from `fromKey` is found in the lock file: the nearest node_modules going up, as Node does. */
function lockKeyFor(packages, fromKey, name) {
  let dir = fromKey;
  for (;;) {
    const candidate = `${dir ? `${dir}/` : ''}node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (dir === '') return null;
    const cut = dir.lastIndexOf('/');
    dir = cut === -1 ? '' : dir.slice(0, cut);
  }
}

/**
 * The server's run-time dependencies at the exact versions of the repository's lock file, and a lock file
 * for the release holding only those packages and what they need (so the server installs what was tested).
 */
function releaseDependencies(version) {
  const serverWorkspace = 'apps/server';
  const serverPackage = readJson(path.join(root, serverWorkspace, 'package.json'));
  const lockFile = path.join(root, 'package-lock.json');
  if (!fs.existsSync(lockFile)) fail('package-lock.json is missing at the repository root: the exact versions cannot be known.');
  const lock = readJson(lockFile);
  const packages = lock.packages ?? {};
  if (lock.lockfileVersion < 2 || Object.keys(packages).length === 0) fail(`package-lock.json has format ${lock.lockfileVersion}; format 2 or 3 is needed.`);

  const exact = {};
  const subset = {};
  const queue = [];
  for (const name of Object.keys(serverPackage.dependencies ?? {}).sort()) {
    const key = lockKeyFor(packages, serverWorkspace, name);
    if (!key) fail(`The server depends on ${name} but the lock file does not have it. Run "npm install" at the repository root, then release again.`);
    if (packages[key].link) fail(`The server's run-time dependency ${name} is a workspace package: it cannot be installed on a server. Bundle it instead.`);
    const installed = path.join(root, key, 'package.json');
    if (fs.existsSync(installed) && readJson(installed).version !== packages[key].version) {
      fail(`node_modules has ${name} ${readJson(installed).version} but the lock file says ${packages[key].version}. Run "npm ci" at the repository root, then release again.`);
    }
    exact[name] = packages[key].version;
    queue.push(key);
  }

  let lockUsable = true;
  while (queue.length) {
    const key = queue.shift();
    // The release has no workspaces: a package the lock keeps under apps/server/node_modules moves to node_modules.
    const releaseKey = key.startsWith(`${serverWorkspace}/`) ? key.slice(serverWorkspace.length + 1) : key;
    if (subset[releaseKey]) {
      if (subset[releaseKey].__from !== key) lockUsable = false;
      continue;
    }
    const entry = packages[key];
    const { dev: _dev, devOptional: _devOptional, ...kept } = entry;
    subset[releaseKey] = { ...kept, __from: key };
    const hard = entry.dependencies ?? {};
    for (const name of Object.keys({ ...hard, ...(entry.optionalDependencies ?? {}), ...(entry.peerDependencies ?? {}) })) {
      const target = lockKeyFor(packages, key, name);
      if (target && !packages[target].link) queue.push(target);
      else if (name in hard) fail(`The lock file is incomplete: ${key} needs ${name}. Run "npm install" at the repository root, then release again.`);
    }
  }

  const manifest = {
    name: `${RELEASE_NAME}-release`,
    version,
    private: true,
    description: 'BrandHub Voyage, built. Install the dependencies with "npm install --omit=dev", start with "node server.js". See HOSTING-STEPS.md.',
    type: 'module',
    engines: { node: '>=22' },
    scripts: { start: 'node server.js' },
    dependencies: exact,
  };
  if (!lockUsable) return { manifest, lock: null };

  const lockPackages = { '': { name: manifest.name, version, dependencies: exact, engines: manifest.engines } };
  for (const key of Object.keys(subset).sort()) {
    const { __from: _from, ...entry } = subset[key];
    lockPackages[key] = entry;
  }
  return { manifest, lock: { name: manifest.name, version, lockfileVersion: 3, requires: true, packages: lockPackages } };
}

/** Asks npm whether the release's lock file is complete and agrees with its package.json. Installs nothing. */
function lockFileProblem(releaseFolder) {
  const viaNpmRun = process.env.npm_execpath && fs.existsSync(process.env.npm_execpath) && /npm-cli\.js$/.test(process.env.npm_execpath);
  const [command, prefix] = viaNpmRun ? [process.execPath, [process.env.npm_execpath]] : ['npm', []];
  const result = spawnSync(command, [...prefix, 'ls', '--all', '--omit=dev', '--package-lock-only'], { cwd: releaseFolder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) return `npm could not be started to check it (${result.error.message})`;
  if (result.status !== 0) return (result.stderr || result.stdout || 'npm ls reported a problem').trim().split('\n').slice(0, 6).join(' | ');
  return null;
}

function describeCommit() {
  const fromEnvironment = (process.env.VOYAGE_COMMIT ?? '').trim();
  if (fromEnvironment) return fromEnvironment;
  const commit = capture('git', ['rev-parse', '--short=12', 'HEAD']);
  if (!commit) return 'unknown (not built from a git checkout)';
  const changes = capture('git', ['status', '--porcelain']);
  return changes ? `${commit} plus changes that were not committed` : commit;
}

function copyFolder(from, to) {
  fs.cpSync(from, to, { recursive: true, dereference: true });
}

function sha256Of(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function makeArchive(releaseDir, baseName) {
  const programExists = (name, probe) => spawnSync(name, [probe], { stdio: 'ignore' }).error === undefined;
  let archive;
  if (programExists('zip', '-v')) {
    archive = path.join(releaseDir, `${baseName}.zip`);
    // zip adds to an existing archive: start from nothing so no file of an older release stays inside.
    fs.rmSync(archive, { force: true });
    run('Making the zip file', 'zip', ['-r', '-q', '-X', archive, RELEASE_NAME], releaseDir);
  } else if (programExists('tar', '--version')) {
    say('this machine has no "zip" program: making a .tar.gz instead');
    archive = path.join(releaseDir, `${baseName}.tar.gz`);
    fs.rmSync(archive, { force: true });
    run('Making the tar.gz file', 'tar', ['-czf', archive, RELEASE_NAME], releaseDir);
  } else {
    fail('This machine has neither "zip" nor "tar": the release folder is ready but no archive was made. Install one of them, or pass --no-archive.');
  }
  const sum = sha256Of(archive);
  fs.writeFileSync(`${archive}.sha256`, `${sum}  ${path.basename(archive)}\n`);
  return { archive, sum };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    // The help text is the comment at the top of this file.
    const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
    console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < 22) fail(`Node 22 or newer is needed to build; this is ${process.version}.`);
  for (const tool of ['vite', 'esbuild']) {
    if (!fs.existsSync(path.join(root, 'node_modules', tool))) fail(`node_modules/${tool} is missing. Run "npm install" at the repository root first.`);
  }
  const version = readJson(path.join(root, 'package.json')).version;
  const configDir = path.join(root, 'deploy', 'server-config');
  const guide = path.join(root, 'docs', 'HOSTING.md');
  const migrationsDir = path.join(root, 'db', 'migrations');
  if (!fs.existsSync(configDir)) fail('deploy/server-config is missing: the release would have no server files.');
  if (!fs.existsSync(guide)) fail('docs/HOSTING.md is missing: the release would have no hosting steps.');

  const consoleDir = path.join(root, 'apps', 'console');
  if (!options.withoutConsole && !findViteConfig(consoleDir)) {
    fail(
      'The back office app (apps/console) has no vite config yet, so it cannot be built and a complete release cannot be made.\n' +
        '          Run this again when it is there. For a TEST release without the back office: npm run release -- --without-console',
    );
  }
  if (options.withoutConsole) say('--without-console: this is a TEST release, the back office screens are NOT in it');

  const webOut = buildBrowserApp("the agencies' app (apps/web)", path.join(root, 'apps', 'web'), options.workDir && path.join(options.workDir, 'web'));
  const consoleOut = options.withoutConsole ? null : buildBrowserApp('the back office app (apps/console)', consoleDir, options.workDir && path.join(options.workDir, 'console'));
  const serverFile = await buildServer(options.workDir && path.join(options.workDir, 'server'));

  // ── Assemble: the names web, console and migrations are the ones core/config.ts looks for beside server.js.
  const folder = path.join(options.releaseDir, RELEASE_NAME);
  say(`assembling ${folder}`);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(serverFile, path.join(folder, 'server.js'));
  if (fs.existsSync(`${serverFile}.map`)) fs.copyFileSync(`${serverFile}.map`, path.join(folder, 'server.js.map'));
  copyFolder(webOut, path.join(folder, 'web'));
  if (consoleOut) copyFolder(consoleOut, path.join(folder, 'console'));
  fs.mkdirSync(path.join(folder, 'migrations'));
  const migrations = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  if (migrations.length === 0) fail('db/migrations has no .sql file.');
  for (const file of migrations) fs.copyFileSync(path.join(migrationsDir, file), path.join(folder, 'migrations', file));
  copyFolder(configDir, path.join(folder, 'server-config'));
  // The command `voyage`, to hand to the people who use the application (step 19 of the guide).
  copyFolder(path.join(root, 'deploy', 'launcher'), path.join(folder, 'launcher'));
  fs.copyFileSync(guide, path.join(folder, 'HOSTING-STEPS.md'));

  const { manifest, lock } = releaseDependencies(version);
  fs.writeFileSync(path.join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  let lockNote = 'package-lock.json: included (exact versions of every package the server needs)';
  if (lock) {
    fs.writeFileSync(path.join(folder, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
    const problem = lockFileProblem(folder);
    if (problem) {
      fs.rmSync(path.join(folder, 'package-lock.json'));
      lockNote = `package-lock.json: NOT included (${problem}); package.json still pins the server's own dependencies`;
    }
  } else {
    lockNote = 'package-lock.json: NOT included (two versions of one package would be needed side by side); package.json still pins the server\'s own dependencies';
  }

  const builtAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const commit = describeCommit();
  fs.writeFileSync(
    path.join(folder, 'VERSION'),
    [
      `BrandHub Voyage ${version}`,
      `commit: ${commit}`,
      `built: ${builtAt} with Node ${process.version}`,
      `back office app: ${consoleOut ? 'included' : 'NOT INCLUDED (test release made with --without-console)'}`,
      `database migrations: ${migrations.length} (last: ${migrations[migrations.length - 1]})`,
      '',
    ].join('\n'),
  );

  // ── Check what was assembled before calling it a release.
  run('The syntax check of server.js', process.execPath, ['--check', path.join(folder, 'server.js')], folder);
  const imported = await externalPackages(path.join(folder, 'server.js'));
  const undeclared = imported.filter((name) => !(name in manifest.dependencies));
  if (undeclared.length) fail(`server.js imports ${undeclared.join(', ')} but apps/server/package.json does not list ${undeclared.length > 1 ? 'them' : 'it'} under "dependencies": the server would not start.`);
  for (const needed of ['server.js', 'web/index.html', 'package.json', 'VERSION', 'HOSTING-STEPS.md', 'server-config/voyage.env.example', ...(consoleOut ? ['console/index.html'] : [])]) {
    if (!fs.existsSync(path.join(folder, needed))) fail(`The release folder is missing ${needed}.`);
  }

  say(`version ${version}, commit ${commit}`);
  say(`server.js imports: ${imported.join(', ')}`);
  say(`dependencies pinned: ${Object.entries(manifest.dependencies).map(([n, v]) => `${n}@${v}`).join(', ')}`);
  say(lockNote);
  say(`migrations: ${migrations.length}`);
  if (options.archive) {
    const { archive, sum } = makeArchive(options.releaseDir, `${RELEASE_NAME}-${version}${consoleOut ? '' : '-without-console'}`);
    say(`archive: ${archive} (${(fs.statSync(archive).size / 1024 / 1024).toFixed(2)} MB)`);
    say(`sha256:  ${sum}`);
  }
  say(consoleOut ? 'done' : 'done: TEST release without the back office app, not for a real server');
}

main().catch((err) => {
  if (err instanceof ReleaseError) console.error(`[release] STOPPED: ${err.message}`);
  else console.error(err);
  process.exit(1);
});
