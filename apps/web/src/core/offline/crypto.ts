// What the device keeps is sealed with a key the server gives only to the user who registered the device (AES-GCM,
// 256 bits). On the disk it is unreadable without that key: to another user of the same computer, to whoever copies
// the browser's files, and to anyone once the device is revoked or the user signed out.

export interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

function bytes(base64: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(text.length));
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

// By tag, not instanceof: a value read back from a store may come from another realm (a worker, a test
// environment), where the same bytes have another ArrayBuffer constructor.
const tag = (value: unknown): string => Object.prototype.toString.call(value);

export function isSealed(value: unknown): value is Sealed {
  return typeof value === 'object' && value !== null && tag((value as Sealed).iv) === '[object Uint8Array]' && tag((value as Sealed).data) === '[object ArrayBuffer]';
}

export async function importKey(base64: string): Promise<CryptoKey> {
  const raw = bytes(base64);
  if (raw.length !== 32) throw new Error('The device key must be 32 bytes');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { iv, data };
}

/** Throws when the key is not the one that sealed it, or the bytes were changed. */
export async function unseal<T>(key: CryptoKey, sealed: Sealed): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv }, key, sealed.data);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

function base64(data: Uint8Array): string {
  let text = '';
  for (const byte of data) text += String.fromCharCode(byte);
  return btoa(text);
}

/** A key made from a random secret of the page (never from a password: there is no stretching here). */
export async function keyFromText(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** For a storage that only takes text. */
export function sealedToText(sealed: Sealed): string {
  return `${base64(sealed.iv)}.${base64(new Uint8Array(sealed.data))}`;
}

export function sealedFromText(text: string): Sealed {
  const [iv = '', data = ''] = text.split('.');
  return { iv: bytes(iv), data: bytes(data).buffer };
}
