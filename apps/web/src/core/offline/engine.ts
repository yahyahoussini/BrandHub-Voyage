// Working without the connection (docs/build/briefs/25-offline-app.md).
//
// The engine sits between the API client and the network. While connected it only watches: every page it may keep
// is sealed and saved on the device as it passes. When the network fails:
//  - a page read again is answered from the device's copy, and the application shows the time of that copy;
//  - a new customer, a new sale file, an edit of either, or a payment waits on the device in order, each with the
//    Idempotency-Key it was given before its first try, and is sent as soon as the connection returns;
//  - anything else (confirming a seat or a room, publishing rooming, totals…) answers "needs the connection".
// A payment taken offline gets a provisional number from this device's own series (ABCDE-1, ABCDE-2…): the printed
// receipt carries it, and on sending the server gives it the agency's legal number and keeps both.
// What the device keeps belongs to one user of one agency, sealed with a key that only the server gives, and only to
// that user while the device is not revoked. Signing out revokes the device and deletes all of it.
import type { Me } from '../auth';
import { importKey, isSealed, keyFromText, seal, sealedFromText, sealedToText, unseal, type Sealed } from './crypto';
import { createLaunch, type Launch } from '@voyage/ui';
import { QUEUE_KINDS, apiPath, cacheKey, isCached, isCachedQuestion, isSessionPath, queueKind, type QueueKind } from './rules';
import { databaseName, defaultFactory, DB_PREFIX, type KeyValueStore, type StoreFactory } from './store';

export type ItemStatus = 'waiting' | 'sending' | 'sent' | 'refused' | 'conflict';

export interface PaymentContext {
  booking_id: string;
  booking_ref: string | null;
  currency: string;
  customer_name: string | null;
  destination_label: string | null;
}

export interface ItemError {
  status: number;
  code: string;
  message: string;
  /** The figures the server gave with its refusal, for the worded message. */
  details?: Record<string, string | number>;
}

/** One change made on this device that the server has not taken yet (or has, for the recent history). */
export interface QueueItem {
  id: string;
  /** Storage key: sorts in the order the changes were made. */
  key: string;
  kind: QueueKind;
  method: 'POST' | 'PATCH';
  path: string;
  body: Record<string, unknown>;
  idempotencyKey: string;
  /** When the person made the change (the server's clock as best known): the journal records this time. */
  createdAt: string;
  /** customer_edit: the customer's updated_at in the copy the edit was made on. */
  baseVersion: string | null;
  /** payment: the number printed on the provisional receipt. */
  receiptNo: string | null;
  context: PaymentContext | null;
  /** The record as the device's copy showed it when the edit was made, for the "both versions" view. */
  before: Record<string, unknown> | null;
  status: ItemStatus;
  tries: number;
  lastError: ItemError | null;
  /** The server's answer once sent (the record, with its legal number for a payment). */
  result: Record<string, unknown> | null;
  /** On a conflict: the record as the server has it now. */
  theirs: Record<string, unknown> | null;
  sentAt: string | null;
}

export interface DeviceInfo {
  id: string;
  code: string;
}

export interface OfflineSnapshot {
  /** A user's device store is open: copies are kept and changes may wait. */
  ready: boolean;
  online: boolean;
  device: DeviceInfo | null;
  /** The time of the last copy shown instead of a live answer, while the connection is missing. */
  copyAt: string | null;
  items: readonly QueueItem[];
  waiting: number;
  /** Refused and conflicting changes: someone must decide. */
  toReview: number;
  sending: boolean;
  lastSyncAt: string | null;
}

export interface OfflineEngineOptions {
  prefix: string;
  /** The real network. Read on every call, so a test may replace the global fetch after the engine exists. */
  network?: () => typeof fetch;
  factory?: StoreFactory;
  now?: () => number;
  /** Where the secret that seals this window's session lives: the memory of the open pages (packages/ui launch.ts). */
  launch?: Pick<Launch, 'seal' | 'recover'>;
}

/**
 * What a reload without the connection needs to open the device's store again: whose it is, and its key. It stays in
 * this window's storage, which browsers write to the disk, so it is sealed there with a secret that is only ever in
 * the memory of the open pages: a copied disk holds the box and not what opens it.
 */
export const SESSION_KEY = 'bv-offline-session';
/** Sent changes stay listed this long, so the person can see what became of them. */
export const KEEP_SENT_DAYS = 14;
export const KEEP_SENT_MAX = 100;
export const CACHE_MAX = 1500;
export const REPLAY_EVERY_MS = 30_000;

const DAY = 86_400_000;

class OfflineHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function json(status: number, payload: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });
}

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

function headerRecord(source: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!source) return out;
  if (Array.isArray(source)) {
    for (const [name, value] of source) out[String(name)] = String(value);
    return out;
  }
  if (typeof (source as Headers).forEach === 'function' && typeof (source as Headers).get === 'function') {
    (source as Headers).forEach((value, name) => {
      out[name] = value;
    });
    return out;
  }
  return { ...(source as Record<string, string>) };
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) if (key.toLowerCase() === lower) return value;
  return undefined;
}

function uuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) return true;
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

/** "Chrome on Windows": how the person recognises this device in the list of devices. */
export function deviceLabel(): string {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  const system = /Android/.test(agent)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(agent)
      ? 'iOS'
      : /Windows/.test(agent)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(agent)
          ? 'macOS'
          : /Linux/.test(agent)
            ? 'Linux'
            : '';
  return (system ? `${browser} · ${system}` : browser).slice(0, 120);
}

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

interface SessionScope {
  agencyId: string;
  userId: string;
  key: string;
}

interface CopyEntry {
  at: string;
  body: string;
}

type Listener = () => void;

/** The people and amounts a waiting change is about, in words the lists can show. */
export function itemLabel(item: Pick<QueueItem, 'kind' | 'body' | 'before' | 'context' | 'receiptNo'>): string {
  const body = item.body;
  const name = (record: Record<string, unknown> | null): string =>
    record ? [record.first_name, record.last_name].filter((part) => typeof part === 'string' && part.trim() !== '').join(' ') : '';
  switch (item.kind) {
    case 'customer':
      return name(body) || String(body.email ?? body.phone ?? '');
    case 'customer_edit':
      return name({ ...(item.before ?? {}), ...body }) || name(item.before);
    case 'booking':
      return String(body.destination_label ?? body.kind ?? '');
    case 'booking_edit':
      return String(item.before?.ref ?? '');
    case 'payment': {
      const amount = typeof body.amount_minor === 'number' ? (body.amount_minor / 100).toFixed(2) : '';
      return [item.receiptNo, amount && `${amount} ${item.context?.currency ?? ''}`.trim(), item.context?.booking_ref, item.context?.customer_name].filter(Boolean).join(' · ');
    }
    default:
      return '';
  }
}

export class OfflineEngine {
  private readonly prefix: string;
  private readonly network: () => typeof fetch;
  private readonly factory: StoreFactory;
  private readonly now: () => number;
  private readonly launch: Pick<Launch, 'seal' | 'recover'>;

  private db: KeyValueStore | null = null;
  private dbName: string | null = null;
  private key: CryptoKey | null = null;
  private device: DeviceInfo | null = null;
  /** Server time minus device time, from the last answer of /auth/me. */
  private clockOffset = 0;
  private items: QueueItem[] = [];
  private online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  private copyAt: string | null = null;
  private lastSyncAt: string | null = null;
  private replaying: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private listeners = new Set<Listener>();
  private syncedListeners = new Set<Listener>();
  private snapshot: OfflineSnapshot;
  /** Bumped by every start, suspend and wipe: work begun for an earlier session drops its result. */
  private generation = 0;
  /** The store being opened after a sign-in: the pages' first reads wait for it, so they are kept too. */
  private starting: Promise<void> | null = null;

  constructor(options: OfflineEngineOptions) {
    this.prefix = `/${options.prefix.replace(/^\/+|\/+$/g, '')}`;
    this.network = options.network ?? (() => globalThis.fetch);
    this.factory = options.factory ?? defaultFactory();
    this.now = options.now ?? (() => Date.now());
    this.launch = options.launch ?? createLaunch('voyage');
    this.snapshot = this.makeSnapshot();
    // One engine per page. A second one only appears when the page's code is loaded again without the page itself
    // (development reloads, the browser tests' page loads): the earlier one stops, as it would with its page.
    const holder = globalThis as typeof globalThis & { __bvOfflineEngine?: OfflineEngine };
    holder.__bvOfflineEngine?.retire();
    holder.__bvOfflineEngine = this;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', this.onOnline);
      window.addEventListener('offline', this.onOffline);
    }
  }

  private onOnline = (): void => {
    this.setOnline(true);
    void this.replay();
  };

  private onOffline = (): void => this.setOnline(false);

  /** Stops everything this engine does, without touching what the device keeps. */
  retire(): void {
    this.generation += 1;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
    }
    void this.closeStore();
  }

  // ── What the pages read ───────────────────────────────────────────────────────────────────────────────────

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): OfflineSnapshot => this.snapshot;

  /** Called after changes made offline reached the server, so the pages load again what the server now has. */
  onSynced(listener: Listener): () => void {
    this.syncedListeners.add(listener);
    return () => this.syncedListeners.delete(listener);
  }

  item(id: string): QueueItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  /** Resolves when every copy being saved has reached the device's store (tests, and before a wipe). */
  async idle(): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = this.writes;
      await seen.catch(() => undefined);
    } while (seen !== this.writes);
    if (this.replaying) await this.replaying;
  }

  private makeSnapshot(): OfflineSnapshot {
    const items = [...this.items];
    return {
      ready: this.key !== null,
      online: this.online,
      device: this.device,
      copyAt: this.online ? null : this.copyAt,
      items,
      waiting: items.filter((item) => item.status === 'waiting' || item.status === 'sending').length,
      toReview: items.filter((item) => item.status === 'refused' || item.status === 'conflict').length,
      sending: this.replaying !== null,
      lastSyncAt: this.lastSyncAt,
    };
  }

  private emit(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of [...this.listeners]) listener();
  }

  private setOnline(online: boolean): void {
    if (this.online === online) return;
    this.online = online;
    if (online) this.copyAt = null;
    this.emit();
  }

  private serverNow(): Date {
    return new Date(this.now() + this.clockOffset);
  }

  private track<T>(work: Promise<T>): Promise<T> {
    this.writes = this.writes.then(() => work.catch(() => undefined));
    return work;
  }

  // ── The fetch the API client uses ─────────────────────────────────────────────────────────────────────────

  fetch: typeof fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init.method ?? 'GET').toUpperCase();
    const target = apiPath(url, this.prefix);
    if (!target || isSessionPath(target.path)) return this.network()(input, init);
    // The first page of a session asks for its data while the store is still opening (one request to the server):
    // it waits for that, otherwise what it shows would not be on the device when the connection goes.
    if (!this.key && this.starting) await this.starting;
    if (!this.key) return this.network()(input, init);
    if (method === 'GET') return isCached(target.path) ? this.read(cacheKey(target.path, target.query), input, init) : this.network()(input, init);
    if (isCachedQuestion(method, target.path)) return this.read(`${cacheKey(target.path, target.query)}#${typeof init.body === 'string' ? init.body : ''}`, input, init);
    return this.write(method, target.path, input, init);
  };

  private async read(name: string, input: RequestInfo | URL, init: RequestInit): Promise<Response> {
    const generation = this.generation;
    let response: Response;
    try {
      response = await this.network()(input, init);
    } catch (error) {
      if (isAbort(error)) throw error;
      this.setOnline(false);
      const copy = await this.readCopy(name);
      if (!copy || generation !== this.generation) throw error;
      this.copyAt = !this.copyAt || copy.at < this.copyAt ? copy.at : this.copyAt;
      this.emit();
      return new Response(copy.body, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'x-offline-copy': copy.at } });
    }
    this.setOnline(true);
    if (response.ok && (response.headers.get('content-type') ?? '').includes('json')) {
      const text = response.clone().text();
      void this.track(text.then((body) => (generation === this.generation ? this.saveCopy(name, body) : undefined)));
    }
    return response;
  }

  private async write(method: string, path: string, input: RequestInfo | URL, init: RequestInit): Promise<Response> {
    const queueable = queueKind(method, path);
    const headers = headerRecord(init.headers);
    if (!queueable) {
      try {
        const response = await this.network()(input, init);
        this.setOnline(true);
        return response;
      } catch (error) {
        if (isAbort(error)) throw error;
        this.setOnline(false);
        return this.needsConnection();
      }
    }
    // The key exists before the first try: if that try reached the server and only the answer was lost, sending it
    // again from the queue replays the stored answer instead of making a second customer, file or receipt.
    if (!headerValue(headers, 'Idempotency-Key')) headers['Idempotency-Key'] = uuid();
    // A change never overtakes one made before it.
    if (this.waitingCount() > 0) await this.replay();
    if (this.waitingCount() === 0) {
      try {
        const response = await this.network()(input, { ...init, headers });
        this.setOnline(true);
        return response;
      } catch (error) {
        if (isAbort(error)) throw error;
        this.setOnline(false);
      }
    }
    let body: Record<string, unknown>;
    try {
      body = typeof init.body === 'string' && init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    } catch {
      return this.needsConnection();
    }
    return this.enqueue(queueable.kind, method as 'POST' | 'PATCH', path, queueable.recordPath, body, headerValue(headers, 'Idempotency-Key') as string);
  }

  private waitingCount(): number {
    return this.items.filter((item) => item.status === 'waiting' || item.status === 'sending').length;
  }

  private needsConnection(): Response {
    return json(503, {
      error: {
        code: 'needs_connection',
        message: 'This needs the connection: done without it, the same seat, bed or amount could be counted twice. It can be done as soon as the connection returns.',
      },
    });
  }

  private async enqueue(kind: QueueKind, method: 'POST' | 'PATCH', path: string, recordPath: string | null, body: Record<string, unknown>, idempotencyKey: string): Promise<Response> {
    let baseVersion: string | null = null;
    let before: Record<string, unknown> | null = null;
    let context: PaymentContext | null = null;
    if (recordPath) {
      const copy = await this.readCopy(recordPath);
      before = copy ? (JSON.parse(copy.body) as Record<string, unknown>) : null;
      // An edit is kept only when the device knows which version it was made on: otherwise nobody could tell, on
      // sending, whether it overwrites someone else's change.
      if (!before) return this.needsConnection();
      if (kind === 'customer_edit') {
        if (typeof before.updated_at !== 'string') return this.needsConnection();
        baseVersion = before.updated_at;
      }
      if (kind === 'booking_edit' && typeof body.version !== 'number') return this.needsConnection();
    }
    let receiptNo: string | null = null;
    if (kind === 'payment') {
      const allocations = Array.isArray(body.allocations) ? (body.allocations as Array<{ booking_id?: unknown }>) : [];
      const bookingId = typeof allocations[0]?.booking_id === 'string' ? allocations[0].booking_id : null;
      const account = bookingId ? await this.readCopy(`/bookings/${bookingId}/account`) : null;
      if (!bookingId || !account) return this.needsConnection();
      const parsed = JSON.parse(account.body) as {
        booking?: { id?: string; ref?: string; currency?: string; destination_label?: string | null };
        customer?: { first_name?: string; last_name?: string } | null;
        organisation?: { name?: string } | null;
      };
      context = {
        booking_id: bookingId,
        booking_ref: parsed.booking?.ref ?? null,
        currency: parsed.booking?.currency ?? 'MAD',
        customer_name: parsed.customer ? `${parsed.customer.first_name ?? ''} ${parsed.customer.last_name ?? ''}`.trim() : (parsed.organisation?.name ?? null),
        destination_label: parsed.booking?.destination_label ?? null,
      };
      receiptNo = await this.nextReceiptNo();
      if (!receiptNo) return this.needsConnection();
    }
    const created = this.serverNow();
    const item: QueueItem = {
      id: uuid(),
      key: `q:${String(created.getTime()).padStart(15, '0')}:${String(this.items.length).padStart(6, '0')}`,
      kind,
      method,
      path,
      body,
      idempotencyKey,
      createdAt: created.toISOString(),
      baseVersion,
      receiptNo,
      context,
      before,
      status: 'waiting',
      tries: 0,
      lastError: null,
      result: null,
      theirs: null,
      sentAt: null,
    };
    this.items.push(item);
    await this.saveItem(item);
    await this.savePending();
    this.armTimer();
    this.emit();
    return json(503, {
      error: {
        code: 'queued_offline',
        message: 'Saved on this device. It will be sent as soon as the connection returns.',
        details: { item_id: item.id, kind, ...(receiptNo ? { offline_receipt_no: receiptNo } : {}) },
      },
    });
  }

  private async nextReceiptNo(): Promise<string | null> {
    if (!this.db || !this.device) return null;
    const last = (await this.db.get<number>('counter')) ?? 0;
    const next = last + 1;
    if (next > 9_999_999) return null;
    await this.db.set('counter', next);
    return `${this.device.code}-${next}`;
  }

  // ── Sending what waits ────────────────────────────────────────────────────────────────────────────────────

  /** Sends the waiting changes in the order they were made. Stops at the first sign that the server is out of reach. */
  replay(): Promise<void> {
    if (!this.key || !this.device) return Promise.resolve();
    if (this.replaying) return this.replaying;
    if (this.waitingCount() === 0) return Promise.resolve();
    const generation = this.generation;
    this.replaying = this.sendAll(generation).finally(() => {
      if (generation === this.generation) {
        this.replaying = null;
        this.armTimer();
        this.emit();
      }
    });
    this.emit();
    return this.replaying;
  }

  private async sendAll(generation: number): Promise<void> {
    let sentAny = false;
    for (const item of [...this.items]) {
      if (generation !== this.generation) return;
      if (item.status !== 'waiting' && item.status !== 'sending') continue;
      const outcome = await this.sendOne(item, generation);
      if (outcome === 'sent') sentAny = true;
      if (outcome === 'stop') break;
    }
    if (generation !== this.generation) return;
    await this.prune();
    await this.savePending();
    if (sentAny) {
      this.lastSyncAt = new Date(this.now()).toISOString();
      this.emit();
      for (const listener of [...this.syncedListeners]) listener();
    }
  }

  private requestHeaders(item: QueueItem): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'VoyageApp',
      'Idempotency-Key': item.idempotencyKey,
      'X-Offline-Device': (this.device as DeviceInfo).id,
      'X-Offline-At': item.createdAt,
    };
    if (item.receiptNo) headers['X-Offline-Receipt'] = item.receiptNo;
    if (item.baseVersion) headers['X-Base-Version'] = item.baseVersion;
    return headers;
  }

  private async sendOne(item: QueueItem, generation: number): Promise<'sent' | 'stop' | 'next'> {
    item.status = 'sending';
    item.tries += 1;
    this.emit();
    let response: Response;
    try {
      response = await this.network()(`${this.prefix}${item.path}`, { method: item.method, headers: this.requestHeaders(item), body: JSON.stringify(item.body), credentials: 'include' });
    } catch {
      if (generation !== this.generation) return 'stop';
      item.status = 'waiting';
      this.setOnline(false);
      await this.saveItem(item);
      return 'stop';
    }
    if (generation !== this.generation) return 'stop';
    this.setOnline(true);
    const payload: Record<string, unknown> = await response.text().then(
      (text): Record<string, unknown> => {
        try {
          return text ? (JSON.parse(text) as Record<string, unknown>) : {};
        } catch {
          return {};
        }
      },
      (): Record<string, unknown> => ({}),
    );
    if (response.ok) {
      item.status = 'sent';
      item.result = payload;
      item.lastError = null;
      item.sentAt = new Date(this.now()).toISOString();
      await this.saveItem(item);
      this.emit();
      return 'sent';
    }
    const error = (payload.error ?? {}) as { code?: unknown; message?: unknown; details?: unknown };
    const details: Record<string, string | number> = {};
    if (typeof error.details === 'object' && error.details !== null)
      for (const [name, value] of Object.entries(error.details as Record<string, unknown>)) if (typeof value === 'string' || typeof value === 'number') details[name] = value;
    item.lastError = {
      status: response.status,
      code: typeof error.code === 'string' ? error.code : `http_${response.status}`,
      message: typeof error.message === 'string' ? error.message : response.statusText,
      ...(Object.keys(details).length > 0 ? { details } : {}),
    };
    // The server is there but not able to answer, or the session is over or locked: everything waits as it is.
    if (response.status >= 500 || response.status === 401 || response.status === 423) {
      item.status = 'waiting';
      await this.saveItem(item);
      this.emit();
      return 'stop';
    }
    if (response.status === 409 && item.lastError.code === 'conflict' && (item.kind === 'customer_edit' || item.kind === 'booking_edit')) {
      const current = await this.fetchRecord(item.path);
      if (generation !== this.generation) return 'stop';
      if (current && this.alreadyApplied(item, current)) {
        // Someone made the very same change: nothing clashes.
        item.status = 'sent';
        item.result = current;
        item.lastError = null;
        item.sentAt = new Date(this.now()).toISOString();
        await this.saveItem(item);
        this.emit();
        return 'sent';
      }
      item.status = 'conflict';
      item.theirs = current;
      await this.saveItem(item);
      this.emit();
      return 'next';
    }
    item.status = 'refused';
    await this.saveItem(item);
    this.emit();
    return 'next';
  }

  private alreadyApplied(item: QueueItem, current: Record<string, unknown>): boolean {
    return Object.entries(item.body)
      .filter(([field]) => field !== 'version')
      .every(([field, value]) => sameValue(value, current[field]));
  }

  private async fetchRecord(path: string): Promise<Record<string, unknown> | null> {
    try {
      const response = await this.network()(`${this.prefix}${path}`, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' });
      if (!response.ok) return null;
      const body = await response.text();
      void this.track(this.saveCopy(path, body));
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  // ── What the person decides about a change that did not go ────────────────────────────────────────────────

  /** Sends a refused change again as it is (the cause was fixed elsewhere: a cash session opened, a right given…). */
  async retry(id: string): Promise<void> {
    const item = this.requireItem(id);
    if (item.status !== 'refused') return;
    item.status = 'waiting';
    item.lastError = null;
    await this.saveItem(item);
    this.emit();
    await this.replay();
  }

  /**
   * A conflict: 'mine' writes this device's change over the server's version (the person saw both), 'theirs'
   * keeps the server's and drops this change, with a line in the journal.
   */
  async resolve(id: string, keep: 'mine' | 'theirs'): Promise<void> {
    const item = this.requireItem(id);
    if (item.status !== 'conflict') return;
    if (keep === 'theirs') {
      await this.discard(id, 'kept_theirs');
      return;
    }
    const current = item.theirs ?? (await this.fetchRecord(item.path));
    if (!current) throw new OfflineHttpError(0, 'needs_connection', 'The current version could not be read.');
    if (item.kind === 'customer_edit') item.baseVersion = typeof current.updated_at === 'string' ? current.updated_at : item.baseVersion;
    if (item.kind === 'booking_edit' && typeof current.version === 'number') item.body = { ...item.body, version: current.version };
    item.before = current;
    item.theirs = null;
    item.idempotencyKey = uuid();
    item.status = 'waiting';
    item.lastError = null;
    await this.saveItem(item);
    this.emit();
    await this.replay();
  }

  /**
   * Gives up a change that did not go. The server's journal gets a line first (which change, its provisional
   * number, why), so that a receipt handed to a customer is never lost without a trace: this needs the connection.
   */
  async discard(id: string, reason: string): Promise<void> {
    const item = this.requireItem(id);
    if (item.status === 'sent' || item.status === 'sending') return;
    const label = itemLabel(item) || item.kind;
    let response: Response;
    try {
      response = await this.network()(`${this.prefix}/offline/discarded`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Requested-With': 'VoyageApp',
          'X-Offline-Device': (this.device as DeviceInfo).id,
          'X-Offline-At': item.createdAt,
        },
        body: JSON.stringify({
          kind: item.kind,
          label: label.slice(0, 300),
          offline_receipt_no: item.receiptNo,
          reason: reason.slice(0, 500),
          refusal_code: item.lastError?.code ?? null,
          taken_at: item.createdAt,
        }),
        credentials: 'include',
      });
    } catch {
      this.setOnline(false);
      throw new OfflineHttpError(0, 'needs_connection', 'The connection is needed to record what is given up.');
    }
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw new OfflineHttpError(response.status, payload.error?.code ?? `http_${response.status}`, payload.error?.message ?? response.statusText);
    }
    this.items = this.items.filter((other) => other.id !== id);
    await this.db?.del(item.key);
    await this.savePending();
    this.emit();
  }

  private requireItem(id: string): QueueItem {
    const item = this.item(id);
    if (!item) throw new OfflineHttpError(404, 'not_found', 'This change is no longer on the device.');
    return item;
  }

  // ── The device copy ───────────────────────────────────────────────────────────────────────────────────────

  private async copyKey(name: string): Promise<string> {
    return `c:${await digest(name)}`;
  }

  private async saveCopy(name: string, body: string): Promise<void> {
    const db = this.db;
    const key = this.key;
    if (!db || !key) return;
    const storageKey = await this.copyKey(name);
    const at = this.serverNow().toISOString();
    await db.set(storageKey, await seal(key, { at, body } satisfies CopyEntry));
    const index = (await db.get<Record<string, string>>('copies')) ?? {};
    index[storageKey] = at;
    const names = Object.keys(index);
    if (names.length > CACHE_MAX) {
      const oldest = names.sort((a, b) => (index[a] as string).localeCompare(index[b] as string)).slice(0, names.length - CACHE_MAX);
      for (const old of oldest) {
        delete index[old];
        await db.del(old);
      }
    }
    await db.set('copies', index);
  }

  private async readCopy(name: string): Promise<CopyEntry | null> {
    const db = this.db;
    const key = this.key;
    if (!db || !key) return null;
    const sealed = await db.get<Sealed>(await this.copyKey(name));
    if (!isSealed(sealed)) return null;
    try {
      return await unseal<CopyEntry>(key, sealed);
    } catch {
      return null;
    }
  }

  private async saveItem(item: QueueItem): Promise<void> {
    if (!this.db || !this.key) return;
    await this.db.set(item.key, await seal(this.key, item));
  }

  /** How many changes wait, kept unsealed: the only thing another user's sign-in may know about this store. */
  private async savePending(): Promise<void> {
    await this.db?.set('pending', this.waitingCount() + this.items.filter((item) => item.status === 'refused' || item.status === 'conflict').length);
  }

  private async loadItems(): Promise<void> {
    const db = this.db;
    const key = this.key;
    if (!db || !key) return;
    const items: QueueItem[] = [];
    for (const name of await db.keys('q:')) {
      const sealed = await db.get<Sealed>(name);
      if (!isSealed(sealed)) continue;
      try {
        const item = await unseal<QueueItem>(key, sealed);
        // The page was closed while it was being sent: the Idempotency-Key makes sending it again safe.
        if (item.status === 'sending') item.status = 'waiting';
        if (QUEUE_KINDS.includes(item.kind)) items.push(item);
      } catch {
        /* sealed with another key: not this session's to read */
      }
    }
    this.items = items.sort((a, b) => a.key.localeCompare(b.key));
  }

  private async prune(): Promise<void> {
    const limit = this.now() - KEEP_SENT_DAYS * DAY;
    const sent = this.items.filter((item) => item.status === 'sent').sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''));
    const drop = new Set(sent.filter((item, index) => index >= KEEP_SENT_MAX || Date.parse(item.sentAt ?? '') < limit).map((item) => item.id));
    if (drop.size === 0) return;
    for (const item of this.items) if (drop.has(item.id)) await this.db?.del(item.key);
    this.items = this.items.filter((item) => !drop.has(item.id));
  }

  private armTimer(): void {
    const needed = this.key !== null && this.waitingCount() > 0;
    if (needed && !this.timer) {
      this.timer = setInterval(() => void this.replay(), REPLAY_EVERY_MS);
    } else if (!needed && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // ── The session ───────────────────────────────────────────────────────────────────────────────────────────

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.network()(`${this.prefix}${path}`, {
      method,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(method === 'GET' ? {} : { 'X-Requested-With': 'VoyageApp' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw new OfflineHttpError(response.status, payload.error?.code ?? `http_${response.status}`, payload.error?.message ?? response.statusText);
    }
    return (await response.json()) as T;
  }

  /**
   * After a sign-in or a page load that reached the server: opens this user's store on the device (registering the
   * device the first time), keeps the session for this window, and sends what waits. Never throws: without it the
   * application works as before, connected only.
   */
  start(me: Me): Promise<void> {
    const work = this.open(me);
    this.starting = work;
    void work.finally(() => {
      if (this.starting === work) this.starting = null;
    });
    return work;
  }

  private async open(me: Me): Promise<void> {
    const generation = ++this.generation;
    try {
      this.clockOffset = Date.parse(me.server_time) - this.now() || 0;
      const name = databaseName(me.agency.id, me.user.id);
      if (this.dbName !== name || !this.key) await this.closeStore();
      await this.forgetIdleStores(name);
      let db = await this.factory.open(name);
      let device = await db.get<DeviceInfo>('device');
      let keyText: string | null = null;
      if (device) {
        try {
          keyText = (await this.call<{ data_key: string }>('GET', `/offline/devices/${device.id}/key`)).data_key;
        } catch (error) {
          if (!(error instanceof OfflineHttpError) || (error.status !== 403 && error.status !== 404)) throw error;
          // Revoked, or no longer known: what it kept can never be read again.
          db.close();
          await this.factory.destroy(name);
          db = await this.factory.open(name);
          device = undefined;
        }
      }
      if (!device) {
        const created = await this.call<{ id: string; code: string; data_key: string }>('POST', '/offline/devices', { label: deviceLabel() });
        device = { id: created.id, code: created.code };
        keyText = created.data_key;
        await db.set('device', device);
      }
      const key = await importKey(keyText as string);
      if (generation !== this.generation) {
        db.close();
        return;
      }
      this.db = db;
      this.dbName = name;
      this.key = key;
      this.device = device;
      const scope = await seal(await keyFromText(this.launch.seal()), { agencyId: me.agency.id, userId: me.user.id, key: keyText as string } satisfies SessionScope);
      if (generation === this.generation) sessionStore()?.setItem(SESSION_KEY, sealedToText(scope));
      await db.set('me', await seal(key, { me, clockOffset: this.clockOffset }));
      await this.loadItems();
      this.setOnline(true);
      this.armTimer();
      this.emit();
      void this.replay();
    } catch {
      if (generation === this.generation) {
        this.key = null;
        this.emit();
      }
    }
  }

  /**
   * A page loaded without the connection, in a window where this user was signed in: the session comes back from
   * the device, so the person goes on working. null when there is nothing to come back to.
   */
  async resume(): Promise<Me | null> {
    const raw = sessionStore()?.getItem(SESSION_KEY);
    if (!raw) return null;
    const secret = await this.launch.recover();
    if (!secret) return null;
    const generation = ++this.generation;
    try {
      const scope = await unseal<SessionScope>(await keyFromText(secret.seal), sealedFromText(raw));
      const name = databaseName(scope.agencyId, scope.userId);
      const db = await this.factory.open(name);
      const device = await db.get<DeviceInfo>('device');
      const key = await importKey(scope.key);
      const sealed = await db.get<Sealed>('me');
      if (!device || !isSealed(sealed)) {
        db.close();
        return null;
      }
      const saved = await unseal<{ me: Me; clockOffset: number }>(key, sealed);
      if (generation !== this.generation) {
        db.close();
        return null;
      }
      this.db = db;
      this.dbName = name;
      this.key = key;
      this.device = device;
      this.clockOffset = saved.clockOffset || 0;
      await this.loadItems();
      this.setOnline(false);
      this.armTimer();
      this.emit();
      return saved.me;
    } catch {
      return null;
    }
  }

  /** The session is locked or over: nothing stays readable in this window until the server opens it again. */
  suspend(): void {
    this.generation += 1;
    this.starting = null;
    sessionStore()?.removeItem(SESSION_KEY);
    void this.closeStore();
    this.emit();
  }

  /** Sign-out: the device is revoked on the server (when it can be reached) and everything it kept is deleted. */
  async wipe(): Promise<void> {
    const name = this.dbName;
    const device = this.device;
    await this.idle().catch(() => undefined);
    this.generation += 1;
    this.starting = null;
    if (device) {
      try {
        await this.call('POST', `/offline/devices/${device.id}/revoke`, { reason: 'signed out' });
      } catch {
        /* without the server, deleting the copy is still enough: the key goes with the session */
      }
    }
    sessionStore()?.removeItem(SESSION_KEY);
    await this.closeStore();
    if (name) await this.factory.destroy(name);
    this.emit();
  }

  /** Other users' stores on this device are deleted when nothing of theirs waits to be sent. */
  private async forgetIdleStores(keep: string): Promise<void> {
    for (const name of await this.factory.list()) {
      if (!name.startsWith(DB_PREFIX) || name === keep) continue;
      const other = await this.factory.open(name);
      const pending = await other.get<number>('pending');
      other.close();
      if (!pending) await this.factory.destroy(name);
    }
  }

  private async closeStore(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.db?.close();
    this.db = null;
    this.dbName = null;
    this.key = null;
    this.device = null;
    this.items = [];
    this.copyAt = null;
    this.replaying = null;
  }

  /** Reads the pages most needed at the counter, so they are on the device before the connection goes. */
  async saveForOffline(onProgress?: (done: number, total: number) => void): Promise<{ saved: number; failed: number }> {
    if (!this.key) return { saved: 0, failed: 0 };
    const paths: string[] = ['/auth/me', '/agency', '/cash-sessions/current', '/cash-desks', '/bank-accounts', '/users/directory', '/branches', '/visa-progress'];
    let saved = 0;
    let failed = 0;
    const get = async (path: string): Promise<unknown> => {
      try {
        const response = await this.fetch(`${this.prefix}${path}`, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' });
        if (!response.ok || response.headers.get('x-offline-copy')) {
          failed += 1;
          return null;
        }
        saved += 1;
        return await response.json();
      } catch {
        failed += 1;
        return null;
      }
    };
    const total = { value: paths.length + 2 };
    let done = 0;
    const step = () => onProgress?.((done += 1), total.value);
    for (const path of paths) {
      await get(path);
      step();
    }
    const departures = (await get('/departures?limit=100')) as { items?: Array<{ id: string }> } | null;
    step();
    const bookings = (await get('/bookings?limit=100')) as { items?: Array<{ id: string }> } | null;
    step();
    const details = [
      ...(departures?.items ?? []).map((row) => `/departures/${row.id}`),
      ...(bookings?.items ?? []).flatMap((row) => [`/bookings/${row.id}`, `/bookings/${row.id}/account`]),
    ];
    total.value += details.length;
    for (const path of details) {
      await get(path);
      step();
    }
    await this.idle();
    return { saved, failed };
  }
}

export function createOfflineEngine(options: OfflineEngineOptions): OfflineEngine {
  return new OfflineEngine(options);
}

export { OfflineHttpError };
