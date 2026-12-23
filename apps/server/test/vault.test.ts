// Encryption at rest: what is written to the disk and to the database cannot be read without the data key, a changed
// or moved piece does not open, and the server refuses to start with the wrong key.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config';
import { withOwner } from '../src/core/db';
import { VaultError, assertVault, newDataKey, openBytes, openFile, openText, sealBytes, sealFile, sealText, totpSecret } from '../src/core/vault';
import { encryptData } from '../src/domain/encrypt-data';
import { readStoredFile, writeStoredFile } from '../src/domain/file-store';
import { makeAdmin } from './console.fixtures';
import { randomUUID } from 'node:crypto';

const before = { now: process.env.DATA_KEY, previous: process.env.DATA_KEY_PREVIOUS };
const K1 = newDataKey();
const K2 = newDataKey();
let folder: string;

function use(now: string, previous = ''): void {
  process.env.DATA_KEY = now;
  process.env.DATA_KEY_PREVIOUS = previous;
}

beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'voyage-vault-'));
});
afterEach(async () => {
  use('');
  await withOwner((db) => db.exec('DELETE FROM data_key_check'));
});
afterAll(async () => {
  if (before.now === undefined) delete process.env.DATA_KEY;
  else process.env.DATA_KEY = before.now;
  if (before.previous === undefined) delete process.env.DATA_KEY_PREVIOUS;
  else process.env.DATA_KEY_PREVIOUS = before.previous;
  await fs.rm(folder, { recursive: true, force: true });
});

describe('sealed values', () => {
  it('open only with the same key, the same use and the same name', () => {
    use(K1);
    const plain = Buffer.from('passeport AB123456');
    const sealed = sealBytes('files:a', 'a/1', plain);
    expect(sealed.includes('AB123456')).toBe(false);
    expect(openBytes('files:a', 'a/1', sealed)).toEqual(plain);
    expect(() => openBytes('files:b', 'a/1', sealed)).toThrow(VaultError);
    expect(() => openBytes('files:a', 'a/2', sealed)).toThrow(VaultError);
    const changed = Buffer.from(sealed);
    changed[changed.length - 1] = (changed.at(-1) as number) ^ 1;
    expect(() => openBytes('files:a', 'a/1', changed)).toThrow(VaultError);
    use(K2);
    expect(() => openBytes('files:a', 'a/1', sealed)).toThrow(/does not have/);
    use(K2, K1);
    expect(openBytes('files:a', 'a/1', sealed)).toEqual(plain);
  });

  it('what was written before there was a key is read as it is', () => {
    use(K1);
    expect(openText('x', 'y', 'EN CLAIR')).toBe('EN CLAIR');
    expect(openText('x', 'y', sealText('x', 'y', 'été'))).toBe('été');
  });

  it('a key that is not one is refused by name', () => {
    use('hello');
    expect(() => sealText('x', 'y', 'z')).toThrow(/DATA_KEY is not a data key/);
  });
});

describe('whole files', () => {
  it('survive the trip at every size around a piece, and refuse a cut or a changed byte', async () => {
    use(K1);
    const [clear, sealed, back] = ['clear', 'sealed', 'back'].map((name) => path.join(folder, name)) as [string, string, string];
    for (const size of [0, 1, 1024 * 1024 - 1, 1024 * 1024, 1024 * 1024 + 1, 2_500_000]) {
      const bytes = Buffer.alloc(size, 'Voyage ');
      await fs.writeFile(clear, bytes);
      await sealFile(clear, sealed);
      expect((await fs.readFile(sealed)).includes('Voyage Voyage')).toBe(false);
      await openFile(sealed, back);
      expect((await fs.readFile(back)).equals(bytes), `${size} bytes`).toBe(true);
    }
    const whole = await fs.readFile(sealed);
    await fs.rm(back);
    await fs.writeFile(sealed, whole.subarray(0, whole.length - 100));
    await expect(openFile(sealed, back)).rejects.toThrow();
    whole[whole.length >> 1] = (whole[whole.length >> 1] as number) ^ 1;
    await fs.writeFile(sealed, whole);
    await expect(openFile(sealed, back)).rejects.toThrow();
    // Neither of the two left anything that could be taken for the file.
    expect((await fs.readdir(folder)).filter((name) => name.startsWith('back'))).toEqual([]);
  });
});

describe('the start of the program', () => {
  it('in production needs a key, and afterwards that same key', async () => {
    const check = (production: boolean) => withOwner((db) => assertVault(db, production));
    use('');
    await expect(check(true)).rejects.toThrow(/DATA_KEY is not set/);
    await check(false);
    use(K1);
    await check(true);
    await check(true);
    use(K2);
    await expect(check(true)).rejects.toThrow(/DATA_KEY is another one/);
    use('');
    await expect(check(false)).rejects.toThrow(/DATA_KEY is empty/);
    use(K2, K1);
    await check(true);
  });
});

describe('encrypt-data', () => {
  it('seals what was in clear, seals again after a change of key, and then lets the old key go', async () => {
    const [agency, scan] = [randomUUID(), randomUUID()];
    const onDisk = path.join(loadConfig().dataDir, agency, scan);
    const bytes = Buffer.from('%PDF passeport de démonstration');
    const admin = await makeAdmin();
    const stored = () => withOwner((db) => db.scalar<string>('SELECT totp_secret FROM platform_admin WHERE id = $1', [admin.id])) as Promise<string>;
    await writeStoredFile(agency, scan, bytes);
    expect(await fs.readFile(onDisk)).toEqual(bytes);

    use(K1);
    await withOwner((db) => assertVault(db, true));
    const first = await encryptData(() => {});
    expect(first.files.sealed).toBeGreaterThanOrEqual(1);
    expect((await fs.readFile(onDisk)).includes('passeport')).toBe(false);
    expect(await readStoredFile(agency, scan)).toEqual(bytes);
    expect(await stored()).not.toContain(admin.totpSecret);
    expect(totpSecret.open(admin.id, await stored())).toBe(admin.totpSecret);
    expect((await encryptData(() => {})).files.sealed).toBe(0);

    use(K2, K1);
    await withOwner((db) => assertVault(db, true));
    const said: string[] = [];
    await encryptData((m) => said.push(m));
    expect(said.join(' ')).toContain('DATA_KEY_PREVIOUS can now be emptied');
    use(K2);
    await withOwner((db) => assertVault(db, true));
    expect(await readStoredFile(agency, scan)).toEqual(bytes);
    expect(totpSecret.open(admin.id, await stored())).toBe(admin.totpSecret);

    // Back in clear for the tests that follow, which run without a key.
    await withOwner((db) => db.exec('UPDATE platform_admin SET totp_secret = $2 WHERE id = $1', [admin.id, admin.totpSecret]));
    await fs.rm(path.dirname(onDisk), { recursive: true });
  });
});
