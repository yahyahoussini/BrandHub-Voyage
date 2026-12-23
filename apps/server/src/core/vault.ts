// Encryption at rest, with the server's own key (DATA_KEY). What is sealed here: every uploaded file, the secrets kept
// in the database (authenticator secrets, the devices' offline keys) and the backups. AES-256-GCM, so a changed byte is
// refused, not read. Each use has a key of its own, derived from DATA_KEY: one agency's files cannot be opened as
// another's, nor moved under another name.
//
// What it does not cover: the rows of the database themselves, which PostgreSQL must read to search and add up. Those
// are protected on the disk by an encrypted volume (deploy/server-config/voyage-volume.sh, docs/HOSTING.md).
//
// A value written before the server had a key is read as it is; `encrypt-data` seals what is left in clear.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { once } from 'node:events';
import type { Db } from './db';

const MAGIC = Buffer.from('BVF1');
const STREAM_MAGIC = Buffer.from('BVS1');
const TEXT_PREFIX = 'enc1:';
const IV = 12;
const TAG = 16;
const KEY_ID = 4;
const HEAD = MAGIC.length + KEY_ID + IV + TAG;

export class VaultError extends Error {}

interface DataKey {
  /** The first 4 bytes of a hash of the key: says which key sealed something, and nothing about the key. */
  id: string;
  bytes: Buffer;
}

/** 32 bytes, written as 64 hexadecimal characters or as base64. */
function parseKey(text: string, name: string): DataKey {
  const clean = text.trim();
  const bytes = /^[0-9a-f]{64}$/i.test(clean) ? Buffer.from(clean, 'hex') : Buffer.from(clean, 'base64');
  if (bytes.length !== 32) throw new VaultError(`${name} is not a data key: expected the 64 characters printed by "make-data-key"`);
  return { id: createHash('sha256').update('voyage-data-key').update(bytes).digest('hex').slice(0, KEY_ID * 2), bytes };
}

interface Keys {
  /** Seals everything new. null: this server has no key and writes in clear (development only; see assertVault). */
  current: DataKey | null;
  /** Every key that may open something: the current one and the ones it replaced. */
  all: DataKey[];
}

let cached: { from: string; keys: Keys } | null = null;

function keys(): Keys {
  const now = process.env.DATA_KEY ?? '';
  const before = process.env.DATA_KEY_PREVIOUS ?? '';
  const from = `${now}|${before}`;
  if (cached?.from === from) return cached.keys;
  const current = now.trim() ? parseKey(now, 'DATA_KEY') : null;
  const older = before.split(',').filter((v) => v.trim()).map((v) => parseKey(v, 'DATA_KEY_PREVIOUS'));
  const result = { current, all: current ? [current, ...older.filter((k) => k.id !== current.id)] : older };
  cached = { from, keys: result };
  return result;
}

export function hasDataKey(): boolean {
  return keys().current !== null;
}

/** A new key, as it is written in the server's settings. */
export function newDataKey(): string {
  return randomBytes(32).toString('hex');
}

function derive(key: DataKey, use: string, salt: Buffer = Buffer.alloc(0)): Buffer {
  return Buffer.from(hkdfSync('sha256', key.bytes, salt, `voyage:${use}`, 32));
}

function keyFor(id: string): DataKey {
  const found = keys().all.find((k) => k.id === id);
  if (!found) throw new VaultError(`Sealed with the data key ${id}, which this server does not have: put it back in DATA_KEY or DATA_KEY_PREVIOUS`);
  return found;
}

function sealWith(key: DataKey, use: string, name: string, plain: Buffer): Buffer {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', derive(key, use), iv);
  cipher.setAAD(Buffer.from(name));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, Buffer.from(key.id, 'hex'), iv, cipher.getAuthTag(), body]);
}

export function isSealed(data: Buffer): boolean {
  return data.length >= HEAD && data.subarray(0, MAGIC.length).equals(MAGIC);
}

/** Which key sealed this; null when it is in clear. */
function sealedBy(data: Buffer): string | null {
  return isSealed(data) ? data.subarray(MAGIC.length, MAGIC.length + KEY_ID).toString('hex') : null;
}

/**
 * Seals bytes. `use` separates the keys (one per agency for files); `name` says what this is (its address): the same
 * bytes put under another name do not open. Without a data key the bytes are returned as they are.
 */
export function sealBytes(use: string, name: string, plain: Buffer): Buffer {
  const { current } = keys();
  return current ? sealWith(current, use, name, plain) : plain;
}

/** The other way. Bytes written in clear, before the server had a key, are returned as they are. */
export function openBytes(use: string, name: string, data: Buffer): Buffer {
  const id = sealedBy(data);
  if (id === null) return data;
  const at = MAGIC.length + KEY_ID;
  const decipher = createDecipheriv('aes-256-gcm', derive(keyFor(id), use), data.subarray(at, at + IV));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(data.subarray(at + IV, HEAD));
  try {
    return Buffer.concat([decipher.update(data.subarray(HEAD)), decipher.final()]);
  } catch {
    throw new VaultError(`${name} was changed or does not belong here: it does not open`);
  }
}

/** True when this must be written again: in clear, or sealed with a key that was replaced. */
export function needsSealing(data: Buffer): boolean {
  const { current } = keys();
  return current !== null && sealedBy(data) !== current.id;
}

export function sealText(use: string, name: string, plain: string): string {
  return hasDataKey() ? TEXT_PREFIX + sealBytes(use, name, Buffer.from(plain, 'utf8')).toString('base64url') : plain;
}

export function openText(use: string, name: string, value: string): string {
  return value.startsWith(TEXT_PREFIX) ? openBytes(use, name, Buffer.from(value.slice(TEXT_PREFIX.length), 'base64url')).toString('utf8') : value;
}

export function textNeedsSealing(value: string): boolean {
  return needsSealing(value.startsWith(TEXT_PREFIX) ? Buffer.from(value.slice(TEXT_PREFIX.length), 'base64url') : Buffer.from(value));
}

// ── The secrets of the database, each with its own use and its row as its name ──

export const totpSecret = {
  seal: (adminId: string, secret: string): string => sealText('db:platform_admin.totp_secret', adminId, secret),
  open: (adminId: string, stored: string): string => openText('db:platform_admin.totp_secret', adminId, stored),
};

export const deviceKey = {
  seal: (deviceId: string, key: Buffer): Buffer => sealBytes('db:offline_device.data_key', deviceId, key),
  open: (deviceId: string, stored: Buffer): Buffer => openBytes('db:offline_device.data_key', deviceId, stored),
};

// ── At the start of the program ──

const SAMPLE = Buffer.from('BrandHub Voyage');

/**
 * Refuses to serve when the key is missing in production, or is not the one the data was sealed with. The first start
 * with a new key records a sample of it.
 */
export async function assertVault(db: Db, production: boolean): Promise<void> {
  const { current, all } = keys();
  const known = await db.query<{ key_id: string; sample: Buffer }>('SELECT key_id, sample FROM data_key_check ORDER BY created_at');
  if (!current) {
    if (known.length > 0) throw new VaultError(`DATA_KEY is empty, but this server's data was encrypted with the key ${known.at(-1)?.key_id}: put that key back in the settings file`);
    if (production) {
      throw new VaultError('DATA_KEY is not set: the uploaded files would be written in clear. Make one with "make-data-key", put the line in the settings file and keep a copy outside this server');
    }
    return;
  }
  for (const line of known) {
    if (!all.some((k) => k.id === line.key_id)) {
      throw new VaultError(`This server's data was encrypted with the data key ${line.key_id}, and DATA_KEY is another one (${current.id}). Put the right key back; when it was replaced on purpose, keep the old one in DATA_KEY_PREVIOUS until "encrypt-data" has finished`);
    }
    openBytes('check', line.key_id, line.sample);
  }
  if (!known.some((line) => line.key_id === current.id)) {
    await db.exec('INSERT INTO data_key_check (key_id, sample) VALUES ($1, $2) ON CONFLICT (key_id) DO NOTHING', [current.id, sealWith(current, 'check', current.id, SAMPLE)]);
  }
}

/** After everything was sealed again with the current key: the replaced ones are no longer asked for. */
export async function forgetReplacedKeys(db: Db): Promise<number> {
  const { current } = keys();
  return current ? db.exec('DELETE FROM data_key_check WHERE key_id <> $1', [current.id]) : 0;
}

// ── Whole files of any size (the backups): sealed piece by piece, so memory does not grow with them ──
// The head carries a random salt that makes the key of this one file. Each piece has its number and "last" in what is
// authenticated: a file cut short, or with pieces swapped, does not open.

const PIECE = 1024 * 1024;

function pieceIv(index: number): Buffer {
  const iv = Buffer.alloc(IV);
  iv.writeUInt32BE(index, IV - 4);
  return iv;
}

const pieceName = (index: number, last: boolean): Buffer => Buffer.from(`${index}:${last ? 'last' : 'more'}`);

/** The content in pieces of exactly `size` bytes; the last one may be shorter, or empty. */
async function* pieces(source: AsyncIterable<Buffer>, size: number): AsyncGenerator<{ data: Buffer; last: boolean }> {
  let held = Buffer.alloc(0);
  for await (const chunk of source) {
    held = Buffer.concat([held, chunk]);
    // Strictly more than one piece: what is left at the end is always the last one.
    while (held.length > size) {
      yield { data: held.subarray(0, size), last: false };
      held = held.subarray(size);
    }
  }
  yield { data: held, last: true };
}

/** "-" is the program's own input or output, so that a backup is sealed on its way and never lies on the disk in clear. */
const readFrom = (source: string): AsyncIterable<Buffer> => (source === '-' ? process.stdin : createReadStream(source));

async function writeAll(target: string, chunks: AsyncIterable<Buffer>): Promise<void> {
  if (target === '-') {
    for await (const chunk of chunks) if (!process.stdout.write(chunk)) await once(process.stdout, 'drain');
    // The program ends right after: what was written must have left first.
    await new Promise<void>((resolve, reject) => process.stdout.write('', (error) => (error ? reject(error) : resolve())));
    return;
  }
  // Under a name of its own until it is whole: a file that did not open to the end never looks like one that did.
  const partial = `${target}.partial`;
  const out = createWriteStream(partial, { mode: 0o600 });
  const failed = once(out, 'error').then(([error]) => {
    throw error;
  });
  const work = (async () => {
    for await (const chunk of chunks) if (!out.write(chunk)) await once(out, 'drain');
    out.end();
    await once(out, 'finish');
  })();
  failed.catch(() => undefined);
  try {
    await Promise.race([work, failed]);
    await rename(partial, target);
  } catch (error) {
    out.destroy();
    await rm(partial, { force: true });
    throw error;
  }
}

export async function sealFile(source: string, target: string): Promise<void> {
  const { current } = keys();
  if (!current) throw new VaultError('DATA_KEY is not set: there is nothing to seal with');
  const salt = randomBytes(16);
  const key = derive(current, 'backup', salt);
  await writeAll(
    target,
    (async function* () {
      yield Buffer.concat([STREAM_MAGIC, Buffer.from(current.id, 'hex'), salt]);
      let index = 0;
      for await (const { data, last } of pieces(readFrom(source), PIECE)) {
        const cipher = createCipheriv('aes-256-gcm', key, pieceIv(index));
        cipher.setAAD(pieceName(index, last));
        const body = Buffer.concat([cipher.update(data), cipher.final()]);
        yield Buffer.concat([cipher.getAuthTag(), body]);
        index += 1;
      }
    })(),
  );
}

export async function openFile(source: string, target: string): Promise<void> {
  const headLength = STREAM_MAGIC.length + KEY_ID + 16;
  const input = readFrom(source);
  await writeAll(
    target,
    (async function* () {
      const read = input[Symbol.asyncIterator]() as AsyncIterableIterator<Buffer>;
      let start = Buffer.alloc(0);
      while (start.length < headLength) {
        const next = await read.next();
        if (next.done) break;
        start = Buffer.concat([start, next.value]);
      }
      if (start.length < headLength || !start.subarray(0, STREAM_MAGIC.length).equals(STREAM_MAGIC)) throw new VaultError(`${source} is not an encrypted backup`);
      const key = derive(keyFor(start.subarray(STREAM_MAGIC.length, STREAM_MAGIC.length + KEY_ID).toString('hex')), 'backup', start.subarray(STREAM_MAGIC.length + KEY_ID, headLength));
      const rest = (async function* () {
        yield start.subarray(headLength);
        yield* read;
      })();
      let index = 0;
      for await (const { data, last } of pieces(rest, PIECE + TAG)) {
        try {
          const decipher = createDecipheriv('aes-256-gcm', key, pieceIv(index));
          decipher.setAAD(pieceName(index, last));
          decipher.setAuthTag(data.subarray(0, TAG));
          yield Buffer.concat([decipher.update(data.subarray(TAG)), decipher.final()]);
        } catch {
          throw new VaultError(`${source} was changed or is cut short: it does not open`);
        }
        index += 1;
      }
    })(),
  );
}
