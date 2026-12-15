// What the device may keep a copy of, and which changes may wait on the device for the connection. Everything else
// needs the server at the moment it happens: it could sell the same seat or bed twice, or show totals that are not
// the agency's real ones.

export type QueueKind = 'customer' | 'customer_edit' | 'booking' | 'booking_edit' | 'payment';

export const QUEUE_KINDS: readonly QueueKind[] = ['customer', 'customer_edit', 'booking', 'booking_edit', 'payment'];

const ID = '[0-9a-fA-F-]{36}';

/**
 * Pages read while connected are kept for reading without it: departures and everything under one, sale files and
 * their account, customers, rooming, visas, and the lists the forms pick from. Only JSON answers are kept (no file
 * downloads), and never totals (finance, dashboard, commissions, payment summaries): those must be the agency's
 * real figures of the moment.
 */
const CACHED: readonly RegExp[] = [
  '/agency',
  '/auth/me',
  '/departures',
  `/departures/${ID}(/[a-z-]+)?`,
  `/rooming-plans/${ID}(/[a-z-]+)?`,
  '/bookings',
  `/bookings/${ID}(/[a-z-]+)?`,
  '/persons',
  `/persons/${ID}(/[a-z-]+)?`,
  '/organisations',
  `/organisations/${ID}`,
  '/visa-cases',
  `/visa-cases/${ID}(/[a-z-]+)?`,
  '/visa-progress',
  '/cash-desks',
  '/cash-sessions/current',
  '/bank-accounts',
  `/payments/${ID}`,
  '/users/directory',
  '/services',
  '/hotels',
  '/suppliers',
  '/branches',
].map((pattern) => new RegExp(`^${pattern}$`));

/** The API path of an address the client called: '/api/persons/…?q=a' → '/persons/…'. */
export function apiPath(url: string, prefix: string): { path: string; query: URLSearchParams } | null {
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://device.invalid');
  } catch {
    return null;
  }
  const base = `/${prefix.replace(/^\/+|\/+$/g, '')}`;
  if (parsed.pathname !== base && !parsed.pathname.startsWith(`${base}/`)) return null;
  return { path: parsed.pathname.slice(base.length) || '/', query: parsed.searchParams };
}

/** Figures that must be the agency's real ones of the moment, even where they sit under a cached record. */
const NEVER: readonly RegExp[] = [/\/(costs|pnl|commissions|summary|totals|profit)$/];

export function isCached(path: string): boolean {
  return CACHED.some((pattern) => pattern.test(path)) && !NEVER.some((pattern) => pattern.test(path));
}

/**
 * Questions asked with POST that change nothing: the price of a sale file before it is made. Kept like a page, one
 * copy per question, so that a file priced while connected can still be made offline.
 */
export function isCachedQuestion(method: string, path: string): boolean {
  return method.toUpperCase() === 'POST' && path === '/bookings/price-preview';
}

/** The same page asked with the same filters in another order is the same copy. */
export function cacheKey(path: string, query: URLSearchParams): string {
  const pairs = [...query.entries()].sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)));
  const text = new URLSearchParams(pairs).toString();
  return text ? `${path}?${text}` : path;
}

/** The changes that may wait on the device, and the record each one changes (for the edits). */
export function queueKind(method: string, path: string): { kind: QueueKind; recordPath: string | null } | null {
  const upper = method.toUpperCase();
  if (upper === 'POST' && path === '/persons') return { kind: 'customer', recordPath: null };
  if (upper === 'POST' && path === '/bookings') return { kind: 'booking', recordPath: null };
  if (upper === 'POST' && path === '/payments') return { kind: 'payment', recordPath: null };
  if (upper === 'PATCH' && new RegExp(`^/persons/${ID}$`).test(path)) return { kind: 'customer_edit', recordPath: path };
  if (upper === 'PATCH' && new RegExp(`^/bookings/${ID}$`).test(path)) return { kind: 'booking_edit', recordPath: path };
  return null;
}

/** Writes about the session or the device itself never wait: they mean nothing without the server. */
export function isSessionPath(path: string): boolean {
  return path.startsWith('/auth/') || path.startsWith('/offline/');
}
