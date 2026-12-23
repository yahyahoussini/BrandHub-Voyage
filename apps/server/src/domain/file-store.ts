// Where uploaded files live on disk: under config.dataDir, one folder per agency, one file per attachment row.
// On the disk they are sealed (core/vault.ts): each agency has its own key, and a file moved under another name does
// not open.
// The files module serves them; a module that keeps a file of its own (an imported list) writes it through here too.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../core/config';
import { openBytes, sealBytes } from '../core/vault';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where a file lives, relative to the data folder. Built from the two ids only, never from anything a client sent. */
export function storageKey(agencyId: string, attachmentId: string): string {
  if (!UUID.test(agencyId) || !UUID.test(attachmentId)) throw new Error('Storage keys are built from ids only');
  return `${agencyId.toLowerCase()}/${attachmentId.toLowerCase()}`;
}

/** One key per agency. */
const use = (agencyId: string): string => `file:${agencyId.toLowerCase()}`;

function diskPath(agencyId: string, attachmentId: string): string {
  return path.join(loadConfig().dataDir, ...storageKey(agencyId, attachmentId).split('/'));
}

/** Writes under a temporary name first, so a failure never leaves half a file under the real one. */
export async function writeStoredFile(agencyId: string, attachmentId: string, bytes: Buffer): Promise<void> {
  const target = diskPath(agencyId, attachmentId);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(`${target}.part`, sealBytes(use(agencyId), storageKey(agencyId, attachmentId), bytes), { mode: 0o600 });
  await fs.rename(`${target}.part`, target);
}

/** The bytes of a stored file; null when the file is no longer on disk. */
export async function readStoredFile(agencyId: string, attachmentId: string): Promise<Buffer | null> {
  try {
    return openBytes(use(agencyId), storageKey(agencyId, attachmentId), await fs.readFile(diskPath(agencyId, attachmentId)));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function removeStoredFile(agencyId: string, attachmentId: string): Promise<void> {
  await fs.rm(diskPath(agencyId, attachmentId), { force: true });
}
