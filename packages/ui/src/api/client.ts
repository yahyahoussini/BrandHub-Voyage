// The one way the browser apps talk to the server. No DOM access at import time, and both the base
// address and fetch can be replaced, so the same client can be driven from a test outside a browser.

/** Shape of every list endpoint: GET /things?q=&limit=&offset= */
export interface ListResult<T> {
  items: T[];
  total: number;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

/** Any failed request: the API's { error: { code, message, details } }, or a transport failure (status 0, code "network"). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** Field problems of a 400 "validation" answer, keyed by field path ("email", "lines.0.qty"). Empty when there are none. */
  get fieldErrors(): Record<string, string> {
    const issues = (this.details as { issues?: unknown } | null | undefined)?.issues;
    const out: Record<string, string> = {};
    if (!Array.isArray(issues)) return out;
    for (const issue of issues as Array<Partial<ValidationIssue> & { path?: unknown }>) {
      const path = Array.isArray(issue.path) ? issue.path.join('.') : typeof issue.path === 'string' ? issue.path : '';
      if (typeof issue.message === 'string' && !(path in out)) out[path] = issue.message;
    }
    return out;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

export type QueryValue = string | number | boolean | null | undefined | ReadonlyArray<string | number>;
export type QueryParams = Record<string, QueryValue>;

export interface RequestOptions {
  /** Added to the address. null, undefined and '' are left out; arrays repeat the key. */
  query?: QueryParams;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export interface PostOptions extends RequestOptions {
  /** Sent as Idempotency-Key: the server replays the stored answer when the same key comes twice. */
  idempotencyKey?: string;
}

export interface UploadOptions extends RequestOptions {
  method?: 'POST' | 'PUT';
  /** Defaults to the file's own type when the server accepts it (PDF, JPEG, PNG, WebP), else application/octet-stream. */
  contentType?: string;
}

export interface DownloadResult {
  blob: Blob;
  /** From Content-Disposition, when the server names the file. */
  filename: string | null;
  contentType: string;
}

export interface ApiOptions {
  /** Where the API lives on the host: '/api' or '/console-api'. */
  prefix: string;
  /** Origin to call, e.g. 'http://127.0.0.1:8080'. Empty in the browser (same origin). */
  baseUrl?: string;
  /** Replaces the global fetch (tests, cookie jars). */
  fetch?: typeof fetch;
  /** Called on every 401 before the error is thrown. */
  onUnauthorized?: (error: ApiError) => void;
  /** Called on every failed request before the error is thrown (after onUnauthorized). */
  onError?: (error: ApiError) => void;
}

export interface Api {
  get<T = unknown>(path: string, options?: RequestOptions): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, options?: PostOptions): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  del<T = unknown>(path: string, options?: RequestOptions): Promise<T>;
  /** Sends the file as the raw request body, the way the server's upload endpoints expect it. */
  upload<T = unknown>(path: string, file: Blob, options?: UploadOptions): Promise<T>;
  /** Fetches a file or an export (GET) without parsing it. */
  download(path: string, options?: RequestOptions): Promise<DownloadResult>;
  /** The full address of an endpoint, for links and window.open. */
  url(path: string, query?: QueryParams): string;
  /** Replaceable after creation, so the session layer can plug itself in once it exists. */
  onUnauthorized: ((error: ApiError) => void) | null;
  onError: ((error: ApiError) => void) | null;
}

export const REQUEST_HEADER = 'X-Requested-With';
export const REQUEST_HEADER_VALUE = 'VoyageApp';

function buildQuery(query: QueryParams | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value as ReadonlyArray<string | number>) params.append(key, String(item));
    } else {
      params.append(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

function filenameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through to the plain form */
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(disposition);
  const name = plain?.[2] ?? plain?.[1];
  return name ? name.trim() : null;
}

async function toApiError(response: Response): Promise<ApiError> {
  let payload: unknown = null;
  try {
    const text = await response.text();
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  const error = (payload as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  if (error && typeof error.code === 'string') {
    return new ApiError(response.status, error.code, typeof error.message === 'string' ? error.message : response.statusText, error.details);
  }
  return new ApiError(response.status, `http_${response.status}`, response.statusText || `HTTP ${response.status}`);
}

async function parseBody<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('json')) return text as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // A 200 that is not the JSON it claims to be (a proxy's page, a cut connection) is a failure, not data.
    throw new ApiError(response.status, 'bad_response', 'The server sent an answer that could not be read.');
  }
}

/** The body types the server's upload endpoints accept (docs/ENGINEERING.md, "Files"). Anything else travels as octet-stream. */
const UPLOAD_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/octet-stream']);

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

export function createApi(options: ApiOptions): Api {
  const base = `${(options.baseUrl ?? '').replace(/\/+$/, '')}/${options.prefix.replace(/^\/+|\/+$/g, '')}`;

  const url = (path: string, query?: QueryParams): string => `${base}${path.startsWith('/') ? path : `/${path}`}${buildQuery(query)}`;

  const fail = (error: ApiError): never => {
    if (error.status === 401) api.onUnauthorized?.(error);
    api.onError?.(error);
    throw error;
  };

  // Reading the body can fail too: the answer is not what it claims to be, or the connection dropped halfway.
  const failBody = (cause: unknown): never => {
    if (cause instanceof ApiError) return fail(cause);
    if (isAbort(cause)) throw cause;
    return fail(new ApiError(0, 'network', 'The connection was lost before the answer arrived. Check the connection and try again.', { cause: String(cause) }));
  };

  async function send(method: string, path: string, init: { body?: BodyInit; headers?: Record<string, string> }, opts: RequestOptions | undefined): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json', ...init.headers, ...opts?.headers };
    if (method !== 'GET' && method !== 'HEAD') headers[REQUEST_HEADER] = REQUEST_HEADER_VALUE;
    const doFetch = options.fetch ?? globalThis.fetch;
    let response: Response;
    try {
      response = await doFetch(url(path, opts?.query), { method, headers, body: init.body, credentials: 'include', signal: opts?.signal });
    } catch (cause) {
      // A cancelled request is not a failure: let the caller (TanStack Query) see the abort as it is.
      if (isAbort(cause)) throw cause;
      return fail(new ApiError(0, 'network', 'The server cannot be reached. Check the connection and try again.', { cause: String(cause) }));
    }
    if (!response.ok) return fail(await toApiError(response));
    return response;
  }

  async function json<T>(method: string, path: string, body: unknown, opts: RequestOptions | undefined, extraHeaders?: Record<string, string>): Promise<T> {
    const hasBody = body !== undefined;
    const response = await send(
      method,
      path,
      { body: hasBody ? JSON.stringify(body) : undefined, headers: { ...(hasBody ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders } },
      opts,
    );
    return parseBody<T>(response).catch(failBody);
  }

  const api: Api = {
    onUnauthorized: options.onUnauthorized ?? null,
    onError: options.onError ?? null,
    url,
    get: (path, opts) => json('GET', path, undefined, opts),
    post: (path, body, opts) => json('POST', path, body ?? {}, opts, opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined),
    patch: (path, body, opts) => json('PATCH', path, body ?? {}, opts),
    put: (path, body, opts) => json('PUT', path, body ?? {}, opts),
    del: (path, opts) => json('DELETE', path, undefined, opts),
    async upload<T>(path: string, file: Blob, opts?: UploadOptions): Promise<T> {
      const contentType = opts?.contentType || (UPLOAD_TYPES.has(file.type) ? file.type : 'application/octet-stream');
      const response = await send(opts?.method ?? 'POST', path, { body: file, headers: { 'Content-Type': contentType } }, opts);
      return parseBody<T>(response).catch(failBody);
    },
    async download(path, opts) {
      const response = await send('GET', path, { headers: { Accept: '*/*' } }, opts);
      return {
        blob: await response.blob(),
        filename: filenameFrom(response.headers.get('content-disposition')),
        contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      };
    },
  };
  return api;
}

/** A fresh key for PostOptions.idempotencyKey. Make one per user intention (per form opening), not per click. */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Hands a downloaded file to the browser's "save" flow. Browser only. */
export function saveBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start reading the blob before releasing it.
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
