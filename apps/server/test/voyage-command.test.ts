// The command `voyage` (deploy/launcher): sets itself up in the person's own folders, opens the application in a window
// of its own, and takes itself away.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../deploy/launcher/voyage.mjs', import.meta.url));
let home: string;

function run(file: string, args: string[]): Promise<{ code: number; out: string }> {
  const bin = path.join(home, '.local', 'bin');
  const env = { HOME: home, PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, VOYAGE_BROWSER: path.join(home, 'browser') };
  return new Promise((resolve) => execFile(file, args, { env }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, out: stdout + stderr })));
}
const script = (...args: string[]) => run(process.execPath, [SCRIPT, ...args]);

beforeAll(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'voyage-command-'));
  await fs.writeFile(path.join(home, 'browser'), `#!/bin/sh\necho "$@" > '${home}/opened.part' && mv '${home}/opened.part' '${home}/opened'\n`, { mode: 0o755 });
});
afterAll(() => fs.rm(home, { recursive: true, force: true }));

describe.skipIf(process.platform !== 'linux')('voyage', () => {
  it('refuses an address the password should not travel to', async () => {
    for (const bad of ['http://voyage.example.test', 'https://name:secret@voyage.example.test', 'https://']) {
      const res = await script('setup', bad);
      expect(res.code, bad).toBe(1);
      expect(res.out).not.toContain('secret');
    }
    expect((await script()).out).toContain('does not know the address yet');
  });

  it('opens the application alone in its window, with a browser profile of its own', async () => {
    expect((await script('setup', 'voyage.example.test')).code).toBe(0);
    expect(await run(path.join(home, '.local', 'bin', 'voyage'), [])).toMatchObject({ code: 0 });
    await expect.poll(() => fs.readFile(path.join(home, 'opened'), 'utf8').catch(() => ''), { timeout: 5000 }).toContain('--app=https://voyage.example.test/');
    const line = await fs.readFile(path.join(home, 'opened'), 'utf8');
    expect(line).toContain(`--user-data-dir=${path.join(home, '.local', 'share', 'voyage', 'browser')}`);
  });

  it('leaves nothing behind when it is removed', async () => {
    expect((await run(path.join(home, '.local', 'bin', 'voyage'), ['remove'])).code).toBe(0);
    await expect(fs.access(path.join(home, '.local', 'bin', 'voyage'))).rejects.toThrow();
    await expect(fs.access(path.join(home, '.local', 'share', 'voyage'))).rejects.toThrow();
  });
});

// Windows itself is checked by checks/voyage-command.mjs. Here: the same program told that it runs there.
describe.skipIf(process.platform !== 'linux')('voyage on Windows', () => {
  let local: string;
  const command = () => path.join(local, 'Microsoft', 'WindowsApps', 'voyage.cmd');
  const windows = (more: string, ...args: string[]) => {
    const pretend = `data:text/javascript,${encodeURIComponent(`Object.defineProperty(process, 'platform', { value: 'win32' });${more}`)}`;
    return new Promise<{ code: number; out: string }>((resolve) =>
      execFile(process.execPath, ['--import', pretend, SCRIPT, ...args], { env: { LOCALAPPDATA: local, PATH: '' } }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, out: stdout + stderr })),
    );
  };

  beforeAll(async () => {
    local = path.join(home, 'Local');
    expect((await windows('', 'setup', 'voyage.example.test')).code).toBe(0);
    await fs.mkdir(path.join(local, 'Voyage', 'browser'), { recursive: true });
  });

  it('is one line that ends by itself: Windows would otherwise complain once the file has removed itself', async () => {
    const line = await fs.readFile(command(), 'utf8');
    expect(line).toMatch(/^@goto #_undefined_# 2>NUL \|\| title %COMSPEC% & node "[^"]+voyage\.mjs" %\*\r\n$/);
  });

  it('keeps the command while the window is open, so that remove can be typed again', async () => {
    // Windows does not let the files of a running browser be deleted.
    const open = `import fs from 'node:fs'; const rm = fs.rmSync; fs.rmSync = (p, o) => { if (String(p).endsWith('browser')) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return rm(p, o); };`;
    const refused = await windows(open, 'remove');
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('Close the Voyage window first');
    await fs.access(command());
    expect((await windows('', 'remove')).code).toBe(0);
    await expect(fs.access(command())).rejects.toThrow();
    await expect(fs.access(path.join(local, 'Voyage'))).rejects.toThrow();
  });
});
