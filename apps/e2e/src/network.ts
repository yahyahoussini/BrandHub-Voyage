// The page's only way out: `fetch`, answered by the real server in this same process (Fastify's inject, no socket).
// Same origin and under /api only, like the deployed application behind its reverse proxy. Cookies are kept by
// jsdom's own cookie jar, which follows the browser rules (HttpOnly hidden from the page, Path, Max-Age, Secure).
import type { FastifyInstance } from 'fastify';

/** One request the page made and what the server answered, kept so a failing journey can show the disagreement. */
export interface Exchange {
  method: string;
  /** Address with its query, as the page asked for it. */
  path: string;
  /** 0 while the answer has not arrived. */
  status: number;
  /** The JSON sent, or a description of the bytes ("<2048 bytes application/pdf>"). */
  requestBody: unknown;
  /** The JSON answered, or a description of the bytes. */
  responseBody: unknown;
  /** The page gave up waiting (navigated away, a newer search replaced this one). */
  aborted: boolean;
}

interface CookieJarLike {
  setCookieSync(cookie: string, url: string, options: { http: boolean; ignoreError?: boolean }): unknown;
  getCookieStringSync(url: string, options: { http: boolean }): string;
  removeAllCookiesSync(): void;
}

const API_PREFIX = '/api/';
const NO_BODY_STATUS: ReadonlySet<number> = new Set([101, 204, 205, 304]);
const LOG_LIMIT = 400;

let exchanges: Exchange[] = [];
let refusals: string[] = [];
let inFlight = 0;
let lastActivity = 0;

function cookieJar(): CookieJarLike {
  const jar = (globalThis as { jsdom?: { cookieJar?: CookieJarLike } }).jsdom?.cookieJar;
  if (!jar) throw new Error('[e2e] the jsdom instance is not reachable: this harness needs vitest\'s jsdom environment');
  return jar;
}

/** Every request of the current test, oldest first. */
export function requests(): readonly Exchange[] {
  return exchanges;
}

/** What the page tried to reach and the harness refused (another host, an address outside /api, an unsupported body). */
export function refusedRequests(): readonly string[] {
  return refusals;
}

/** Hands the refusals over and forgets them: for a test whose subject is the refusal itself. */
export function takeRefusedRequests(): string[] {
  const taken = refusals;
  refusals = [];
  return taken;
}

/** The requests the server said no to (4xx, 5xx), oldest first: what to quote when a screen and the server disagree. */
export function refusedByServer(): Exchange[] {
  return exchanges.filter((exchange) => exchange.status >= 400);
}

/**
 * The Cookie header the browser would send to the API right now, HttpOnly cookies included. The page itself can
 * never read this; a test uses it to check what the server still accepts (a session after sign-out).
 */
export function cookiesForApi(): string {
  return cookieJar().getCookieStringSync(new URL(API_PREFIX, window.location.href).href, { http: true });
}

/** A new browser profile for the network: no cookie, an empty log. */
export function resetNetwork(): void {
  exchanges = [];
  refusals = [];
  cookieJar().removeAllCookiesSync();
}

function short(value: unknown, limit = 700): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === undefined) return '';
  return text.length > limit ? `${text.slice(0, limit)}… (${text.length} characters)` : text;
}

/** The log as text, for a failure message or the console: `POST /api/persons → 400 {…}`. */
export function describeRequests(list: readonly Exchange[] = exchanges): string {
  if (list.length === 0) return '(no request)';
  return list
    .map((exchange) => {
      const sent = exchange.requestBody === undefined ? '' : ` ${short(exchange.requestBody)}`;
      const left = exchange.aborted ? ' (the page had stopped waiting)' : '';
      const answer = exchange.status === 0 ? `no answer yet${left}` : `${exchange.status} ${short(exchange.responseBody)}${left}`;
      return `${exchange.method} ${exchange.path}${sent}\n    → ${answer}`;
    })
    .join('\n');
}

function refuse(what: string): never {
  const message = `[e2e] the page asked for something the harness does not serve: ${what}`;
  refusals.push(message);
  // What a browser's fetch does when it cannot reach an address; the page shows its "server unreachable" wording.
  throw new TypeError(message);
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function headerPairs(source: HeadersInit | undefined): Array<[string, string]> {
  if (!source) return [];
  if (Array.isArray(source)) return source.map(([name, value]) => [String(name), String(value)]);
  const iterable = source as { forEach?: (callback: (value: string, name: string) => void) => void };
  if (typeof iterable.forEach === 'function' && typeof (source as { get?: unknown }).get === 'function') {
    const pairs: Array<[string, string]> = [];
    iterable.forEach((value, name) => pairs.push([name, value]));
    return pairs;
  }
  return Object.entries(source as Record<string, string>).map(([name, value]) => [name, String(value)]);
}

interface Payload {
  bytes: Buffer | string | undefined;
  /** What a browser would put in Content-Type when the page gave none. */
  impliedType: string | undefined;
}

function isBlob(value: unknown): value is Blob {
  return typeof value === 'object' && value !== null && typeof (value as Blob).arrayBuffer === 'function' && typeof (value as Blob).size === 'number' && typeof (value as Blob).type === 'string';
}

async function readBody(body: BodyInit | null | undefined): Promise<Payload> {
  if (body === undefined || body === null) return { bytes: undefined, impliedType: undefined };
  if (typeof body === 'string') return { bytes: body, impliedType: 'text/plain;charset=UTF-8' };
  if (body instanceof URLSearchParams) return { bytes: body.toString(), impliedType: 'application/x-www-form-urlencoded;charset=UTF-8' };
  if (isBlob(body)) return { bytes: Buffer.from(new Uint8Array(await body.arrayBuffer())), impliedType: body.type || undefined };
  if (ArrayBuffer.isView(body)) return { bytes: Buffer.from(body.buffer, body.byteOffset, body.byteLength), impliedType: undefined };
  if (Object.prototype.toString.call(body) === '[object ArrayBuffer]') return { bytes: Buffer.from(new Uint8Array(body as ArrayBuffer)), impliedType: undefined };
  // The server takes JSON and raw files only (docs/ENGINEERING.md, "Files"): a form-data or streamed body is a page bug.
  return refuse(`a request body of a kind the server never takes (${Object.prototype.toString.call(body)})`);
}

function recordable(bytes: Buffer | string | undefined, contentType: string | undefined): unknown {
  if (bytes === undefined) return undefined;
  const type = contentType ?? '';
  if (type.includes('json') || typeof bytes === 'string') {
    const text = bytes.toString();
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return `<${bytes.length} bytes ${type || 'unknown type'}>`;
}

function setCookieList(value: string | string[] | number | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [String(value)];
}

function inject(app: FastifyInstance, request: { method: string; url: string; headers: Record<string, string>; payload: Buffer | string | undefined }) {
  return app.inject({ method: request.method as 'GET', url: request.url, headers: request.headers, payload: request.payload });
}

/**
 * Builds the `fetch` the page gets. `server` is asked for on the first request, so a test that never opens a page
 * never starts one.
 */
export function createFetch(server: () => Promise<FastifyInstance>): typeof fetch {
  return async function browserFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    if (typeof input !== 'string' && !(input instanceof URL)) {
      return refuse('a Request object (the application calls fetch with an address and options)');
    }
    const target = new URL(String(input), window.location.href);
    const method = (init.method ?? 'GET').toUpperCase();
    const label = `${method} ${target.origin === window.location.origin ? `${target.pathname}${target.search}` : target.href}`;
    if (target.origin !== window.location.origin) return refuse(`${label} (another origin than ${window.location.origin})`);
    if (!target.pathname.startsWith(API_PREFIX)) return refuse(`${label} (only ${API_PREFIX}… is served)`);
    if ((method === 'GET' || method === 'HEAD') && init.body !== undefined && init.body !== null) {
      throw new TypeError(`Request with ${method} method cannot have body.`);
    }
    const signal = init.signal ?? undefined;
    if (signal?.aborted) throw abortError(signal);

    inFlight += 1;
    lastActivity = Date.now();
    const finished = (): void => {
      inFlight -= 1;
      lastActivity = Date.now();
    };

    // Listened to from the first moment: the page may stop waiting at any point, even before the request has left.
    let exchange: Exchange | undefined;
    const gaveUp = new Promise<never>((_resolve, reject) => {
      signal?.addEventListener(
        'abort',
        () => {
          if (exchange) exchange.aborted = exchange.status === 0;
          reject(abortError(signal));
        },
        { once: true },
      );
    });
    gaveUp.catch(() => undefined);

    let answered: ReturnType<typeof inject>;
    try {
      const payload = await readBody(init.body);
      const headers: Record<string, string> = {
        host: window.location.host,
        'user-agent': window.navigator.userAgent,
        'accept-language': window.navigator.languages.join(','),
      };
      if (method !== 'GET' && method !== 'HEAD') headers.origin = window.location.origin;
      if (payload.impliedType) headers['content-type'] = payload.impliedType;
      for (const [name, value] of headerPairs(init.headers)) headers[name.toLowerCase()] = value;
      if (init.credentials !== 'omit') {
        const cookies = cookieJar().getCookieStringSync(target.href, { http: true });
        if (cookies) headers.cookie = cookies;
      }
      const app = await server();
      // Given up before anything was sent: the server never hears of it.
      if (signal?.aborted) throw abortError(signal);
      const sent: Exchange = { method, path: `${target.pathname}${target.search}`, status: 0, requestBody: recordable(payload.bytes, headers['content-type']), responseBody: undefined, aborted: false };
      exchange = sent;
      exchanges.push(sent);
      if (exchanges.length > LOG_LIMIT) exchanges.shift();
      answered = inject(app, { method, url: sent.path, headers, payload: payload.bytes });
      // The server finishes its work whether or not the page still listens: "idle" means the database has settled,
      // and the log shows what was answered even to a page that had stopped waiting.
      answered.then((late) => {
        sent.status = late.statusCode;
        sent.responseBody = recordable(late.rawPayload.length > 0 ? late.rawPayload : undefined, String(late.headers['content-type'] ?? ''));
        finished();
      }, finished);
    } catch (error) {
      finished();
      throw error;
    }
    const result = await Promise.race([answered, gaveUp]);

    for (const cookie of setCookieList(result.headers['set-cookie'])) {
      if (init.credentials !== 'omit') cookieJar().setCookieSync(cookie, target.href, { http: true, ignoreError: true });
    }
    const contentType = String(result.headers['content-type'] ?? '');

    if (result.statusCode >= 300 && result.statusCode < 400 && result.headers.location !== undefined) {
      return refuse(`${label} was answered ${result.statusCode} → ${String(result.headers.location)} (the API never redirects; the harness does not follow)`);
    }

    const responseHeaders: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(result.headers)) {
      // A page never sees Set-Cookie: the browser keeps it for itself.
      if (name === 'set-cookie' || value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [String(value)]) responseHeaders.push([name, item]);
    }
    const empty = method === 'HEAD' || NO_BODY_STATUS.has(result.statusCode);
    const response = new Response(empty ? null : Uint8Array.from(result.rawPayload), { status: result.statusCode, statusText: result.statusMessage, headers: responseHeaders });
    Object.defineProperty(response, 'url', { value: target.href });
    // Node's Response hands out Node's Blob; the page lives with jsdom's (File, FileReader, instanceof Blob).
    Object.defineProperty(response, 'blob', { value: async () => new Blob([await response.arrayBuffer()], { type: contentType }) });
    return response;
  } as typeof fetch;
}

/**
 * Resolves once no request has been in flight for `quiet` ms: the page has asked for everything it wanted and the
 * server has answered. Throws, naming what is still pending, when that does not happen within `timeout` ms.
 */
export async function networkIdle(options: { quiet?: number; timeout?: number } = {}): Promise<void> {
  const quiet = options.quiet ?? 40;
  const deadline = Date.now() + (options.timeout ?? 20_000);
  // One turn of the event loop first: what the page has just drawn may still be about to ask for its data.
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (;;) {
    if (inFlight === 0 && Date.now() - lastActivity >= quiet) return;
    if (Date.now() > deadline) {
      const pending = exchanges.filter((exchange) => exchange.status === 0);
      throw new Error(`[e2e] the network did not go quiet; still waiting for:\n${describeRequests(pending)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
