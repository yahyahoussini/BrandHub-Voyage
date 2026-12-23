// `encrypt-data`: seals what a server wrote before it had a data key, and seals again what was sealed with a key since
// replaced. Safe to stop and to run again, and safe while the program runs: a file is replaced in one move.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../core/config';
import { withOwner } from '../core/db';
import { deviceKey, forgetReplacedKeys, needsSealing, textNeedsSealing, totpSecret } from '../core/vault';
import { readStoredFile, writeStoredFile } from './file-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Count {
  sealed: number;
  already: number;
}

async function folder(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((name) => UUID.test(name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function sealFiles(say: (message: string) => void): Promise<Count> {
  const root = loadConfig().dataDir;
  const count: Count = { sealed: 0, already: 0 };
  for (const agencyId of await folder(root)) {
    for (const attachmentId of await folder(path.join(root, agencyId))) {
      if (!needsSealing(await fs.readFile(path.join(root, agencyId, attachmentId)))) {
        count.already += 1;
        continue;
      }
      const bytes = await readStoredFile(agencyId, attachmentId);
      // Deleted between the two reads: nothing to seal.
      if (!bytes) continue;
      await writeStoredFile(agencyId, attachmentId, bytes);
      count.sealed += 1;
      if (count.sealed % 500 === 0) say(`${count.sealed} files sealed so far`);
    }
  }
  return count;
}

async function sealSecrets(): Promise<Count> {
  return withOwner(async (db) => {
    const count: Count = { sealed: 0, already: 0 };
    for (const row of await db.query<{ id: string; totp_secret: string }>('SELECT id, totp_secret FROM platform_admin WHERE totp_secret IS NOT NULL FOR UPDATE')) {
      if (textNeedsSealing(row.totp_secret)) {
        await db.exec('UPDATE platform_admin SET totp_secret = $2 WHERE id = $1', [row.id, totpSecret.seal(row.id, totpSecret.open(row.id, row.totp_secret))]);
        count.sealed += 1;
      } else count.already += 1;
    }
    for (const row of await db.query<{ id: string; data_key: Buffer }>('SELECT id, data_key FROM offline_device FOR UPDATE')) {
      if (needsSealing(row.data_key)) {
        await db.exec('UPDATE offline_device SET data_key = $2 WHERE id = $1', [row.id, deviceKey.seal(row.id, deviceKey.open(row.id, row.data_key))]);
        count.sealed += 1;
      } else count.already += 1;
    }
    return count;
  });
}

export async function encryptData(say: (message: string) => void): Promise<{ files: Count; secrets: Count }> {
  const secrets = await sealSecrets();
  const files = await sealFiles(say);
  // Everything that could be sealed is sealed with the current key: a replaced one is not needed any more.
  const forgotten = await withOwner(forgetReplacedKeys);
  if (forgotten > 0) say('DATA_KEY_PREVIOUS can now be emptied in the settings file. Backups made before today still need the old key.');
  return { files, secrets };
}
