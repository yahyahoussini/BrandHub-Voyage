// @vitest-environment jsdom
// The quick lock in the browser: the shortcut, the idle watch, the word passed between tabs, what the tab shows
// while locked, the blank screen itself, and what <AuthProvider> does with all of it against a fetch that answers
// like apps/server/src/core/auth-routes.ts (a locked session answers 423 to everything but lock, unlock and logout).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS } from '@voyage/shared';
import { ALIVE_EVERY_MS, ApiError, I18nProvider, IDLE_CHECK_MS, LOCK_FADE_MS, LockScreen, lockedWhenLastSeen, tellOtherTabs, useSessionLock, type Lang, type SessionLockOptions } from '@voyage/ui';
import { api } from '../src/core/api';
import { AuthProvider, LOCK_NAME, LOCK_RETRY_MS, useAuthState, useSessionLockActions } from '../src/core/auth';

vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ── The watch around the application (packages/ui/src/lib/sessionLock.ts) ──

function watchOptions(over: Partial<SessionLockOptions> = {}): SessionLockOptions {
  return {
    name: 'voyage',
    state: 'open',
    idleMinutes: 10,
    neutralTitle: 'Nouvel onglet',
    neutralPath: '/',
    onLock: vi.fn(),
    onLockedElsewhere: vi.fn(),
    onUnlockedElsewhere: vi.fn(),
    onAlive: vi.fn(),
    ...over,
  };
}

function Watch({ options }: { options: SessionLockOptions }) {
  useSessionLock(options);
  return null;
}

const MINUTE = 60_000;
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const shortcut = () => fireEvent.keyDown(window, { key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true });

describe('the shortcut', () => {
  it('locks with Ctrl + Shift + L while someone is signed in, and the key goes no further', () => {
    const options = watchOptions();
    render(<Watch options={options} />);
    const reached = vi.fn();
    document.body.addEventListener('keydown', reached);
    const notPrevented = shortcut();
    document.body.removeEventListener('keydown', reached);
    expect(options.onLock).toHaveBeenCalledTimes(1);
    expect(options.onLock).toHaveBeenCalledWith('manual');
    // The browser's own use of the keys is asked not to happen, and no field of the page sees them.
    expect(notPrevented).toBe(false);
    expect(reached).not.toHaveBeenCalled();
  });

  it('does nothing on another key, when already locked, or when nobody is signed in', () => {
    const open = watchOptions();
    const { rerender } = render(<Watch options={open} />);
    fireEvent.keyDown(window, { key: 'l', code: 'KeyL', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true });
    expect(open.onLock).not.toHaveBeenCalled();

    const locked = watchOptions({ state: 'locked' });
    rerender(<Watch options={locked} />);
    shortcut();
    const off = watchOptions({ state: 'off' });
    rerender(<Watch options={off} />);
    shortcut();
    expect(locked.onLock).not.toHaveBeenCalled();
    expect(off.onLock).not.toHaveBeenCalled();
  });
});

describe('the idle watch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-05T10:00:00.000Z'));
  });

  it('locks after the agency’s quiet time, counted from the last key, click or move', () => {
    const options = watchOptions({ idleMinutes: 10 });
    render(<Watch options={options} />);
    pass(6 * MINUTE);
    fireEvent.pointerDown(window);
    pass(9 * MINUTE);
    // Fifteen minutes after the page opened, nine after the last click: still open.
    expect(options.onLock).not.toHaveBeenCalled();
    pass(MINUTE + IDLE_CHECK_MS);
    expect(options.onLock).toHaveBeenCalledWith('idle');
  });

  it('never locks by itself when the agency set 0', () => {
    const options = watchOptions({ idleMinutes: 0 });
    render(<Watch options={options} />);
    pass(300 * MINUTE);
    expect(options.onLock).not.toHaveBeenCalled();
  });

  it('counts work done in another tab of the same application', () => {
    const options = watchOptions({ idleMinutes: 10 });
    render(<Watch options={options} />);
    pass(8 * MINUTE);
    // What another tab writes when someone types in it.
    window.localStorage.setItem('voyage.activity', String(Date.now()));
    pass(8 * MINUTE);
    expect(options.onLock).not.toHaveBeenCalled();
    pass(2 * MINUTE + IDLE_CHECK_MS);
    expect(options.onLock).toHaveBeenCalledWith('idle');
  });

  it('looks at once when the page comes back to the front (a laptop that slept)', () => {
    const options = watchOptions({ idleMinutes: 10 });
    render(<Watch options={options} />);
    // The clock moved on while no timer ran.
    vi.setSystemTime(new Date('2027-01-05T10:30:00.000Z'));
    fireEvent(window, new Event('focus'));
    expect(options.onLock).toHaveBeenCalledWith('idle');
  });

  it('tells the server that someone is there, once a minute at most, and only when someone is', () => {
    const options = watchOptions({ idleMinutes: 10 });
    render(<Watch options={options} />);
    pass(ALIVE_EVERY_MS + IDLE_CHECK_MS);
    // Opening the page was the first sign of life.
    expect(options.onAlive).toHaveBeenCalledTimes(1);
    pass(3 * MINUTE);
    // Nobody touched anything since: nothing more is sent, so the server's own count runs.
    expect(options.onAlive).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'a' });
    pass(IDLE_CHECK_MS);
    fireEvent.keyDown(window, { key: 'b' });
    pass(IDLE_CHECK_MS);
    expect(options.onAlive).toHaveBeenCalledTimes(2);
  });
});

describe('the word between tabs', () => {
  const said = (value: string) => act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'voyage.lock', newValue: value })));

  it('is written where the other tabs read it, and a page loaded later reads it too', () => {
    expect(lockedWhenLastSeen('voyage')).toBe(false);
    tellOtherTabs('voyage', 'locked');
    expect(lockedWhenLastSeen('voyage')).toBe(true);
    // The back office has its own word.
    expect(lockedWhenLastSeen('voyage-console')).toBe(false);
    tellOtherTabs('voyage', 'unlocked');
    expect(lockedWhenLastSeen('voyage')).toBe(false);
  });

  it('locks an open tab when another one locks, and wakes a locked tab when another one is opened', () => {
    const open = watchOptions();
    const { rerender } = render(<Watch options={open} />);
    said('unlocked:1');
    expect(open.onLockedElsewhere).not.toHaveBeenCalled();
    said('locked:2');
    expect(open.onLockedElsewhere).toHaveBeenCalledTimes(1);

    const locked = watchOptions({ state: 'locked' });
    rerender(<Watch options={locked} />);
    said('locked:3');
    expect(locked.onUnlockedElsewhere).not.toHaveBeenCalled();
    said('unlocked:4');
    expect(locked.onUnlockedElsewhere).toHaveBeenCalledTimes(1);
    // A word about something else in the storage is not about the lock.
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'bv.lang', newValue: 'locked:5' })));
    expect(locked.onLockedElsewhere).not.toHaveBeenCalled();
  });
});

describe('what the tab shows while locked', () => {
  it('has a neutral name, no icon and an address that names no page, and gets all three back', async () => {
    document.title = 'Fournisseur Al Baraka · BrandHub Voyage';
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.setAttribute('href', '/favicon.svg');
    document.head.appendChild(icon);
    window.history.replaceState({ idx: 3, key: 'k1' }, '', '/suppliers/42?tab=invoices#late');

    const { rerender } = render(<Watch options={watchOptions({ state: 'open' })} />);
    expect(document.title).toBe('Fournisseur Al Baraka · BrandHub Voyage');

    rerender(<Watch options={watchOptions({ state: 'locked' })} />);
    expect(document.title).toBe('Nouvel onglet');
    expect(icon.getAttribute('href')).toMatch(/^data:image\//);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/');
    // The router's own note on this history entry is kept: it is the same entry, renamed.
    expect(window.history.state).toEqual({ idx: 3, key: 'k1' });

    // A page that names itself late (an answer that arrives after the lock) does not get to show its name.
    document.title = 'Facture F-2027-00031 · BrandHub Voyage';
    await waitFor(() => expect(document.title).toBe('Nouvel onglet'));

    rerender(<Watch options={watchOptions({ state: 'open' })} />);
    expect(document.title).toBe('Fournisseur Al Baraka · BrandHub Voyage');
    expect(icon.getAttribute('href')).toBe('/favicon.svg');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/suppliers/42?tab=invoices#late');
    icon.remove();
  });
});

// ── The blank screen (packages/ui/src/components/LockScreen.tsx) ──

function drawLock(onUnlock: (password: string) => Promise<void>, onSignOut: () => void = () => undefined, lang: Lang = 'fr') {
  return render(
    <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[]}>
      <LockScreen onUnlock={onUnlock} onSignOut={onSignOut} />
    </I18nProvider>,
  );
}

const lockBox = () => document.querySelector('.bv-lock') as HTMLElement;
const passwordBox = () => screen.getByLabelText('Mot de passe') as HTMLInputElement;

describe('the lock screen', () => {
  it('is blank until a key is pressed, holds the keyboard, and opens on the password and Enter', async () => {
    const onUnlock = vi.fn(async () => undefined);
    drawLock(onUnlock);
    const user = userEvent.setup();
    expect(lockBox().getAttribute('data-shown')).toBe('false');
    expect(lockBox().textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.activeElement).toBe(passwordBox());

    await user.keyboard('un-mot-de-passe-solide');
    expect(lockBox().getAttribute('data-shown')).toBe('true');
    expect(passwordBox().value).toBe('un-mot-de-passe-solide');
    expect(screen.getByRole('button', { name: 'Déverrouiller' })).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(onUnlock).toHaveBeenCalledWith('un-mot-de-passe-solide');
  });

  it('takes the keyboard back when the focus was elsewhere', async () => {
    drawLock(async () => undefined);
    passwordBox().blur();
    expect(document.activeElement).not.toBe(passwordBox());
    fireEvent.keyDown(window, { key: 'a' });
    expect(document.activeElement).toBe(passwordBox());
  });

  it('says a wrong password in words with the tries left, and empties the box', async () => {
    const onUnlock = vi.fn(async () => {
      throw new ApiError(400, 'bad_credentials', 'The password is not right', { tries_left: 3 });
    });
    drawLock(onUnlock);
    const user = userEvent.setup();
    await user.keyboard('pas-le-bon{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Mot de passe erroné. Essais restants : 3');
    expect(passwordBox().value).toBe('');
    expect(document.activeElement).toBe(passwordBox());
  });

  it('says so when the server does not answer', async () => {
    drawLock(async () => {
      throw new ApiError(0, 'network', 'The server cannot be reached.');
    });
    const user = userEvent.setup();
    await user.keyboard('un-mot-de-passe-solide{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur ne répond pas. Réessayez.');
  });

  it('sends nothing for an empty box', async () => {
    const onUnlock = vi.fn(async () => undefined);
    drawLock(onUnlock);
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('offers to sign out once it is shown', async () => {
    const onSignOut = vi.fn();
    drawLock(async () => undefined, onSignOut);
    const user = userEvent.setup();
    fireEvent.pointerDown(lockBox());
    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('goes blank again when left alone with nothing typed', () => {
    vi.useFakeTimers();
    drawLock(async () => undefined);
    fireEvent.pointerDown(lockBox());
    expect(lockBox().getAttribute('data-shown')).toBe('true');
    pass(LOCK_FADE_MS + 100);
    expect(lockBox().getAttribute('data-shown')).toBe('false');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is written in the person’s language', () => {
    drawLock(async () => undefined, () => undefined, 'ar');
    fireEvent.pointerDown(lockBox());
    expect(screen.getByLabelText('كلمة المرور')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeTruthy();
  });
});

// ── <AuthProvider> against a server that locks ──

const PASSWORD = 'un-mot-de-passe-solide';

interface Call {
  method: string;
  path: string;
  body: any;
}

/** The part of the server the lock talks to. */
class Server {
  signedIn = true;
  locked = false;
  failures = 0;
  /** No answer at all: the network is down. */
  down = false;
  calls: Call[] = [];

  install(): void {
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://agency.test');
      const call: Call = { method: init?.method ?? 'GET', path: url.pathname.replace(/^\/api/, ''), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
      this.calls.push(call);
      if (this.down) throw new TypeError('Failed to fetch');
      const [status, body] = this.answer(call);
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    });
  }

  callsTo(method: string, path: string): Call[] {
    return this.calls.filter((call) => call.method === method && call.path === path);
  }

  private refusal(status: number, code: string, details?: unknown): [number, unknown] {
    return [status, { error: { code, message: code, ...(details === undefined ? {} : { details }) } }];
  }

  private answer(call: Call): [number, unknown] {
    const key = call.method + ' ' + call.path;
    if (!this.signedIn) return this.refusal(401, 'unauthorized');
    if (key === 'POST /auth/logout') {
      this.signedIn = false;
      this.locked = false;
      return [200, { ok: true }];
    }
    if (key === 'POST /auth/lock') {
      this.locked = true;
      return [200, { ok: true }];
    }
    if (key === 'POST /auth/unlock') {
      if (call.body?.password !== PASSWORD) {
        this.failures += 1;
        if (this.failures >= 5) {
          this.signedIn = false;
          return this.refusal(401, 'session_ended');
        }
        return this.refusal(400, 'bad_credentials', { tries_left: 5 - this.failures });
      }
      this.locked = false;
      this.failures = 0;
      return [200, { ok: true }];
    }
    if (this.locked) return this.refusal(423, 'session_locked');
    if (key === 'GET /auth/me') {
      return [
        200,
        {
          user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false },
          agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
          permissions: [],
          branch_ids: null,
          branches: [],
          server_time: '2027-01-05T10:00:00.000Z',
        },
      ];
    }
    if (key === 'POST /auth/alive') return [200, { ok: true }];
    if (key === 'GET /persons') return [200, { items: [], total: 0 }];
    return this.refusal(404, 'not_found');
  }
}

let unlockError: unknown = null;

function Probe() {
  const { state, signOut } = useAuthState();
  const actions = useSessionLockActions();
  return (
    <div>
      <p data-testid="status">{state.status === 'anonymous' ? 'anonymous:' + state.reason : state.status}</p>
      {state.status === 'signed_in' ? <p>Bonjour {state.me.user.full_name}</p> : null}
      <button onClick={() => actions?.lock()}>verrouiller</button>
      <button onClick={() => actions?.lock('idle')}>inactif</button>
      <button onClick={() => actions?.lockedElsewhere()}>autre onglet verrouillé</button>
      <button onClick={() => actions?.unlockedElsewhere()}>autre onglet ouvert</button>
      <button onClick={() => actions?.alive()}>présent</button>
      <button onClick={() => void signOut()}>sortir</button>
      <button
        onClick={() => {
          unlockError = null;
          actions?.unlock(PASSWORD).catch((error: unknown) => {
            unlockError = error;
          });
        }}
      >
        bon mot de passe
      </button>
      <button
        onClick={() => {
          unlockError = null;
          actions?.unlock('pas-le-bon').catch((error: unknown) => {
            unlockError = error;
          });
        }}
      >
        mauvais mot de passe
      </button>
    </div>
  );
}

function start(server: Server): { client: QueryClient } {
  server.install();
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { client };
}

const status = () => screen.getByTestId('status').textContent;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const lockWord = () => window.localStorage.getItem(LOCK_NAME + '.lock') ?? '';

describe('the session, locked and unlocked', () => {
  it('leaves the screen at once, forgets what was loaded, tells the other tabs and the server', async () => {
    const server = new Server();
    const { client } = start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    client.setQueryData(['persons', 'list'], { items: [{ full_name: 'Youssef El Amrani' }] });

    press('verrouiller');
    // Before the server has answered anything.
    expect(status()).toBe('locked');
    expect(screen.queryByText('Bonjour Salma Bennani')).toBeNull();
    expect(client.getQueryData(['persons', 'list'])).toBeUndefined();
    expect(lockWord()).toMatch(/^locked:/);
    await waitFor(() => expect(server.locked).toBe(true));
    expect(server.callsTo('POST', '/auth/lock').map((call) => call.body)).toEqual([{ reason: 'manual' }]);
  });

  it('says why when the quiet time locked', async () => {
    const server = new Server();
    start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    press('inactif');
    await waitFor(() => expect(server.callsTo('POST', '/auth/lock').map((call) => call.body)).toEqual([{ reason: 'idle' }]));
  });

  it('stays locked on a wrong password and opens on the right one', async () => {
    const server = new Server();
    start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    press('verrouiller');
    await waitFor(() => expect(server.locked).toBe(true));

    press('mauvais mot de passe');
    await waitFor(() => expect(unlockError).toBeInstanceOf(ApiError));
    expect((unlockError as ApiError).code).toBe('bad_credentials');
    expect((unlockError as ApiError).details).toEqual({ tries_left: 4 });
    expect(status()).toBe('locked');

    press('bon mot de passe');
    await waitFor(() => expect(status()).toBe('signed_in'));
    expect(screen.getByText('Bonjour Salma Bennani')).toBeTruthy();
    expect(lockWord()).toMatch(/^unlocked:/);
    expect(unlockError).toBeNull();
  });

  it('ends the session after too many wrong passwords', async () => {
    const server = new Server();
    start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    press('verrouiller');
    await waitFor(() => expect(server.locked).toBe(true));
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      press('mauvais mot de passe');
      await waitFor(() => expect(server.callsTo('POST', '/auth/unlock')).toHaveLength(attempt));
      await waitFor(() => expect(unlockError).toBeInstanceOf(ApiError));
    }
    await waitFor(() => expect(status()).toBe('anonymous:expired'));
    // The next page loaded goes to the sign-in page, not to a lock nobody can open.
    expect(lockedWhenLastSeen(LOCK_NAME)).toBe(false);
  });

  it('locks when the server says so in the middle of the work (the quiet time passed, another browser tab asked)', async () => {
    const server = new Server();
    const { client } = start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    client.setQueryData(['cash'], { balance_minor: 1_250_000 });
    server.locked = true;
    await expect(api.get('/persons')).rejects.toMatchObject({ status: 423, code: 'session_locked' });
    await waitFor(() => expect(status()).toBe('locked'));
    expect(client.getQueryData(['cash'])).toBeUndefined();
    expect(lockWord()).toMatch(/^locked:/);
  });

  it('follows the other tabs: locked with them, open with them', async () => {
    const server = new Server();
    const { client } = start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    client.setQueryData(['cash'], { balance_minor: 1_250_000 });
    // The tab that locked told the server itself.
    server.locked = true;
    press('autre onglet verrouillé');
    expect(status()).toBe('locked');
    expect(client.getQueryData(['cash'])).toBeUndefined();
    expect(server.callsTo('POST', '/auth/lock')).toHaveLength(0);

    // The word "unlocked" alone opens nothing: the server decides.
    press('autre onglet ouvert');
    await waitFor(() => expect(server.callsTo('GET', '/auth/me')).toHaveLength(2));
    expect(status()).toBe('locked');
    server.locked = false;
    press('autre onglet ouvert');
    await waitFor(() => expect(status()).toBe('signed_in'));
  });

  it('starts on the lock, never on the application, when the page is loaded while locked', async () => {
    tellOtherTabs(LOCK_NAME, 'locked');
    const server = new Server();
    server.locked = true;
    start(server);
    expect(status()).toBe('locked');
    await waitFor(() => expect(server.callsTo('GET', '/auth/me')).toHaveLength(1));
    expect(status()).toBe('locked');
    press('bon mot de passe');
    await waitFor(() => expect(status()).toBe('signed_in'));
  });

  it('keeps the lock and tells the server again when the word had not reached it', async () => {
    // The browser locked while the network was down, then the page was reloaded.
    tellOtherTabs(LOCK_NAME, 'locked');
    const server = new Server();
    start(server);
    expect(status()).toBe('locked');
    await waitFor(() => expect(server.locked).toBe(true));
    expect(status()).toBe('locked');
    expect(screen.queryByText('Bonjour Salma Bennani')).toBeNull();
    // And it does not open on any word: the server asks for the password even when it did not know of the lock.
    press('mauvais mot de passe');
    await waitFor(() => expect(unlockError).toBeInstanceOf(ApiError));
    expect(status()).toBe('locked');
  });

  it('goes to the sign-in page when the locked session is over', async () => {
    tellOtherTabs(LOCK_NAME, 'locked');
    const server = new Server();
    server.signedIn = false;
    start(server);
    expect(status()).toBe('locked');
    await waitFor(() => expect(status()).toBe('anonymous:expired'));
    expect(lockedWhenLastSeen(LOCK_NAME)).toBe(false);
  });

  it('keeps telling the server while it cannot be reached, and the screen is blank meanwhile', async () => {
    const server = new Server();
    start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    vi.useFakeTimers();
    server.down = true;
    press('verrouiller');
    expect(status()).toBe('locked');
    await act(async () => void (await vi.advanceTimersByTimeAsync(LOCK_RETRY_MS * 2 + 100)));
    expect(server.callsTo('POST', '/auth/lock').length).toBeGreaterThanOrEqual(2);
    expect(server.locked).toBe(false);
    server.down = false;
    await act(async () => void (await vi.advanceTimersByTimeAsync(LOCK_RETRY_MS + 100)));
    expect(server.locked).toBe(true);
    const sent = server.callsTo('POST', '/auth/lock').length;
    await act(async () => void (await vi.advanceTimersByTimeAsync(LOCK_RETRY_MS * 3)));
    // Once told, it is not told again.
    expect(server.callsTo('POST', '/auth/lock')).toHaveLength(sent);
    expect(status()).toBe('locked');
  });

  it('signs out from the lock, and the next page loaded is not a lock', async () => {
    const server = new Server();
    start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    press('verrouiller');
    await waitFor(() => expect(server.locked).toBe(true));
    press('sortir');
    await waitFor(() => expect(status()).toBe('anonymous:signed_out'));
    expect(server.signedIn).toBe(false);
    expect(lockedWhenLastSeen(LOCK_NAME)).toBe(false);
  });

  it('tells the server that someone is at the keyboard', async () => {
    const server = new Server();
    start(server);
    await waitFor(() => expect(status()).toBe('signed_in'));
    press('présent');
    await waitFor(() => expect(server.callsTo('POST', '/auth/alive')).toHaveLength(1));
    expect(status()).toBe('signed_in');
  });
});
