// The launch key: why closing the application is enough to need the password again.
//
// The session cookie alone survives a closed window, and some browsers bring it back after a restart. So the server
// ties each session to a second secret, handed over once, when the password is typed. It is kept here, in the memory
// of the open pages, and nowhere else: never in the browser's storage, never on the disk. Every request carries it;
// without it the server answers as if the session were locked (423, details.launch) and only the password opens it.
//
// Two things must not ask the password again:
//  - another tab, or a print page opened in one: it asks the tabs already open;
//  - the reload button: the page about to go leaves the secret with the service worker, in its memory, for a few
//    seconds, and the page that takes its place asks for it. A window opened afresh never asks the worker.

export const LAUNCH_HEADER = 'X-Voyage-Launch';
/** Sent as the header's value with a password: "give me a key for this launch". */
export const LAUNCH_NEW = 'new';
/** How long a page waits for another tab or the service worker to answer. */
export const LAUNCH_ASK_MS = 400;

export interface LaunchSecret {
  /** What the server asks for. null: this session was opened without one (an earlier version). */
  key: string | null;
  /** Never sent anywhere: seals what this window must find again after a reload (core/offline). */
  seal: string;
}

interface Question {
  type: 'launch-ask';
}

interface Answer {
  type: 'launch-answer';
  secret: LaunchSecret;
}

function isSecret(value: unknown): value is LaunchSecret {
  const secret = value as LaunchSecret | null | undefined;
  return typeof secret === 'object' && secret !== null && typeof secret.seal === 'string' && (secret.key === null || typeof secret.key === 'string');
}

function randomText(): string {
  return [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Memory = Record<string, LaunchSecret | undefined>;

/** On the global object: gone with the page, and found again when only the page's code is loaded anew (development). */
function memory(): Memory {
  const holder = globalThis as typeof globalThis & { __bvLaunch?: Memory };
  holder.__bvLaunch ??= {};
  return holder.__bvLaunch;
}

function openChannel(name: string): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`${name}.launch`);
  } catch {
    return null;
  }
}

function worker(): ServiceWorker | null {
  return typeof navigator === 'undefined' ? null : (navigator.serviceWorker?.controller ?? null);
}

/** This page took the place of another one in the same window: the reload button, or "Back" to the application. */
function isReturn(): boolean {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return entry?.type === 'reload' || entry?.type === 'back_forward';
  } catch {
    return false;
  }
}

export interface Launch {
  current(): LaunchSecret | null;
  /** After the password: the key the server gave, shared with the other open tabs. */
  set(key: string | null | undefined): void;
  /** Locked, signed out, or the session is over: nothing is kept. */
  forget(): void;
  /** The secret for sealing, made on first use. */
  seal(): string;
  /** Asks the page this one replaces, then the other tabs. null when nobody has it: the password is needed. */
  recover(): Promise<LaunchSecret | null>;
  /** fetch, with the launch key on every request of the application's own server. */
  fetch: typeof fetch;
  /** Answers other tabs and hands over on a reload. Returns what undoes it. */
  serve(): () => void;
}

export function createLaunch(name: string): Launch {
  const current = (): LaunchSecret | null => memory()[name] ?? null;
  const keep = (secret: LaunchSecret): LaunchSecret => {
    memory()[name] = secret;
    return secret;
  };

  /** The channel of serve(), while it is open. */
  let serving: BroadcastChannel | null = null;

  const say = (message: Answer): void => {
    if (serving) {
      serving.postMessage(message);
      return;
    }
    const channel = openChannel(name);
    channel?.postMessage(message);
    // Closed at the next turn: some browsers drop what was posted by a channel closed at once.
    setTimeout(() => channel?.close(), 0);
  };

  const askTabs = (): Promise<LaunchSecret | null> =>
    new Promise((resolve) => {
      const channel = openChannel(name);
      if (!channel) {
        resolve(null);
        return;
      }
      const done = (secret: LaunchSecret | null): void => {
        clearTimeout(timer);
        channel.close();
        resolve(secret);
      };
      const timer = setTimeout(() => done(null), LAUNCH_ASK_MS);
      channel.onmessage = (event: MessageEvent<Partial<Answer>>) => {
        if (event.data?.type === 'launch-answer' && isSecret(event.data.secret)) done(event.data.secret);
      };
      channel.postMessage({ type: 'launch-ask' } satisfies Question);
    });

  const askWorker = (): Promise<LaunchSecret | null> =>
    new Promise((resolve) => {
      const target = worker();
      if (!target || typeof MessageChannel === 'undefined') {
        resolve(null);
        return;
      }
      const { port1, port2 } = new MessageChannel();
      const done = (secret: LaunchSecret | null): void => {
        clearTimeout(timer);
        port1.close();
        resolve(secret);
      };
      const timer = setTimeout(() => done(null), LAUNCH_ASK_MS);
      port1.onmessage = (event: MessageEvent<unknown>) => done(isSecret(event.data) ? event.data : null);
      target.postMessage({ type: 'launch-take', name }, [port2]);
    });

  return {
    current,
    set(key) {
      const secret = keep({ key: key ?? null, seal: current()?.seal ?? randomText() });
      say({ type: 'launch-answer', secret });
    },
    forget() {
      delete memory()[name];
    },
    seal: () => (current() ?? keep({ key: null, seal: randomText() })).seal,
    async recover() {
      const known = current();
      if (known?.key) return known;
      const found = (isReturn() ? await askWorker() : null) ?? (await askTabs());
      return found ? keep(found) : known;
    },
    fetch: (input, init = {}) => {
      const key = current()?.key;
      if (!key) return globalThis.fetch(input, init);
      // The application's requests carry their headers as a plain record (packages/ui api/client.ts, core/offline).
      const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : { ...(init.headers as Record<string, string> | undefined) };
      return globalThis.fetch(input, { ...init, headers: { [LAUNCH_HEADER]: key, ...headers } });
    },
    serve() {
      const channel = openChannel(name);
      serving = channel;
      if (channel) {
        channel.onmessage = (event: MessageEvent<Partial<Question> | Partial<Answer>>) => {
          const secret = current();
          if (event.data?.type === 'launch-ask' && secret?.key) channel.postMessage({ type: 'launch-answer', secret } satisfies Answer);
          // Another tab typed the password: this one goes on with the new key, and keeps its own seal.
          if (event.data?.type === 'launch-answer' && isSecret((event.data as Answer).secret)) {
            keep({ key: (event.data as Answer).secret.key, seal: secret?.seal ?? (event.data as Answer).secret.seal });
          }
        };
      }
      const handOver = (): void => {
        const secret = current();
        if (secret?.key) worker()?.postMessage({ type: 'launch-keep', name, secret });
      };
      window.addEventListener('pagehide', handOver);
      return () => {
        if (channel) {
          channel.onmessage = null;
          channel.close();
        }
        if (serving === channel) serving = null;
        window.removeEventListener('pagehide', handOver);
      };
    },
  };
}
