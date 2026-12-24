// The command `voyage` on this computer, for real: set up, typed in a terminal, opened in the browser that is there,
// opened a second time, refused where it must be, and removed. Runs on Windows, macOS and Linux with Node alone.
//
//   node checks/voyage-command.mjs
//
// The page it opens is a small stand-in served by this script: it reports what the window is, then closes itself.
// That the application asks its password at each launch is the browser checks' matter (journeys.spec.mjs).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const SCRIPT = fileURLToPath(new URL('../deploy/launcher/voyage.mjs', import.meta.url));
const home = os.homedir();
const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
const folder = windows ? path.join(local, 'Voyage') : mac ? path.join(home, 'Library', 'Application Support', 'Voyage') : path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'voyage');
const command = windows ? path.join(local, 'Microsoft', 'WindowsApps', 'voyage.cmd') : path.join(home, '.local', 'bin', 'voyage');
if (fs.existsSync(folder) || fs.existsSync(command)) {
  console.error('This computer already has the command voyage: nothing was touched. This check is for a machine without it.');
  process.exit(1);
}

let done = 0;
const ok = (what) => console.log(`ok ${(done += 1)} - ${what}`);

/** Types a line in the terminal of this system, in a new window's surroundings. */
function type(line, { shell } = {}) {
  const env = { ...process.env };
  // What setup tells a person to add once to their profile; on Windows the folder is there already.
  if (!windows) env.PATH = `${path.join(home, '.local', 'bin')}${path.delimiter}${env.PATH}`;
  const [file, args] = shell === 'powershell' ? ['powershell.exe', ['-NoProfile', '-Command', line]] : windows ? ['cmd.exe', ['/d', '/s', '/c', line]] : ['/bin/sh', ['-c', line]];
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, cwd: os.tmpdir(), windowsVerbatimArguments: windows && shell !== 'powershell', stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.once('error', reject);
    // exit, not close: the browser it leaves running must not keep this waiting, nor be waited for.
    child.once('exit', (code) => setTimeout(() => resolve({ code, out }), 100));
  });
}

// The stand-in page. It writes a word where a site keeps things, says what it sees, and closes its window when told.
const reports = [];
const PAGE = `<!doctype html><title>Voyage check</title><script>
const before = localStorage.getItem('visits'); localStorage.setItem('visits', String(Number(before ?? 0) + 1));
const say = (kind) => fetch('/report', { method: 'POST', body: JSON.stringify({ kind, agent: navigator.userAgent, bare: matchMedia('(display-mode: standalone)').matches || (window.menubar.visible === false && window.toolbar.visible === false), before, memory: sessionStorage.getItem('launch') }) });
say('opened').then(() => { sessionStorage.setItem('launch', 'yes'); return fetch('/close'); }).then(() => window.close());
</script>`;
let release = () => {};
let hold = Promise.resolve();
const server = http.createServer((req, res) => {
  if (req.url === '/report') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      reports.push(JSON.parse(body));
      res.end('{}');
    });
  } else if (req.url === '/close') void hold.then(() => res.end('{}'));
  else if (req.url === '/') res.setHeader('Content-Type', 'text/html; charset=utf-8').end(PAGE);
  else res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = `http://localhost:${server.address().port}`;

async function until(what, test, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`waited ${seconds} s: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const quoted = `"${process.execPath}" "${SCRIPT}"`;
const typed = (line) => type(windows ? `"${line}"` : line);
let failed = null;
try {
  let answer = await typed(`${quoted} setup http://voyage.example.test`);
  assert.equal(answer.code, 1);
  assert.match(answer.out, /must start with https/);
  assert.ok(!fs.existsSync(folder) && !fs.existsSync(command));
  ok('an address the password must not travel to is refused, and nothing is written');

  answer = await typed(`${quoted} setup ${address}`);
  assert.equal(answer.code, 0, answer.out);
  assert.ok(fs.existsSync(command) && fs.existsSync(path.join(folder, 'voyage.mjs')));
  assert.deepEqual(fs.readdirSync(folder).sort(), ['settings.json', 'voyage.mjs']);
  ok('setup writes the command, its program and the address, and nothing else');

  if (windows) {
    const paths = (process.env.PATH ?? '').split(';').map((p) => path.resolve(p || '.').toLowerCase());
    assert.ok(paths.includes(path.dirname(command).toLowerCase()), 'Windows does not search the folder of the command');
    ok('Windows finds the command without any change of settings');
  } else {
    const mode = fs.statSync(command).mode & 0o777;
    assert.equal(mode & 0o111, 0o111 & mode);
    assert.ok(mode & 0o100, 'the command cannot be run');
    ok('the command can be run');
  }

  hold = new Promise((resolve) => (release = resolve));
  const began = Date.now();
  answer = await typed('voyage');
  assert.equal(answer.code, 0, answer.out);
  assert.ok(Date.now() - began < 30_000);
  ok('typing voyage gives the terminal back');
  await until('the browser to open the page', () => reports.length === 1);
  assert.match(reports[0].agent, /Chrome\//);
  assert.equal(reports[0].before, null, 'the profile was not a new one');
  assert.ok(fs.existsSync(path.join(folder, 'browser')));
  ok(`the page opens in ${reports[0].agent.match(/(?:Edg|Chrome)\/[\d.]+/g).at(-1)}, with a profile of its own${reports[0].bare ? ', in a window without an address bar' : ''}`);
  assert.ok(reports[0].bare, 'the window has an address bar');

  if (windows) {
    answer = await typed('voyage remove');
    assert.equal(answer.code, 1, answer.out);
    assert.match(answer.out, /Close the Voyage window first/);
    assert.ok(fs.existsSync(command));
    ok('while the window is open, remove says to close it and keeps the command');
  }
  release();
  hold = Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 5000));

  answer = await (windows ? type('voyage', { shell: 'powershell' }) : typed('voyage'));
  assert.equal(answer.code, 0, answer.out);
  await until('the second launch', () => reports.length >= 2);
  assert.equal(reports[1].memory, null, 'something of the first window was still in memory');
  ok(`a second launch${windows ? ', from PowerShell,' : ''} is a new window that remembers nothing of the first one's memory`);
  await new Promise((resolve) => setTimeout(resolve, 5000));

  answer = await typed('voyage nonsense');
  assert.equal(answer.code, 1);
  assert.match(answer.out, /Usage:/);
  ok('a word it does not know is answered with its use, and the terminal sees a failure');

  answer = await typed('voyage remove');
  assert.equal(answer.code, 0, answer.out);
  assert.equal(answer.out.trim().split(/\r?\n/).length, 1, `more than its own line was printed:\n${answer.out}`);
  // A browser that is still closing could write its profile again.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.ok(!fs.existsSync(command) && !fs.existsSync(folder), 'something was left behind');
  ok('remove takes everything away, without a word from the system');
} catch (error) {
  failed = error;
  console.error(`not ok ${done + 1} - ${error.message}`);
} finally {
  release();
  server.closeAllConnections();
  server.close();
  try {
    fs.rmSync(command, { force: true });
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    console.error('(the browser still holds its profile: the machine is thrown away with it)');
  }
}
console.log(failed ? 'FAILED' : `${done} checks passed on ${process.platform} ${os.release()}`);
process.exit(failed ? 1 : 0);
