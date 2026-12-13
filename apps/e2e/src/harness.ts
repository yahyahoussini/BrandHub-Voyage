// The agencies' application, driven the way a person drives it, with no browser: the real screens
// (apps/web/src/App.tsx, its router, providers and every discovered module) drawn in jsdom, their `fetch` answered
// by the real server (apps/server/src/app.ts) in this same process, on the test run's own database.
//
// A test reads like a visit: create an agency, open an address, type and click by visible label, read what shows.
import { createElement } from 'react';
import { act, render, waitFor, within, type BoundFunctions, type queries } from '@testing-library/react';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import type { FastifyInstance } from 'fastify';
import { vi } from 'vitest';
import { closePool, withOwner } from '../../server/src/core/db';
import { TEST_PASSWORD, getApp, makeAgency, type TestAgency } from '../../server/test/helpers';
import { browser } from './browser';
import { networkIdle } from './network';

export { browser, type Download } from './browser';
export { cookiesForApi, describeRequests, networkIdle, refusedByServer, refusedRequests, requests, takeRefusedRequests, type Exchange } from './network';
export { TEST_PASSWORD, makeBooking, makeDeparture, makePerson, uniq } from '../../server/test/helpers';

// ── The server ──────────────────────────────────────────────────────────────────────────────────────────────

let server: Promise<FastifyInstance> | null = null;

/** The real server, built once per test file and never listening on a port: requests reach it through inject. */
export function startServer(): Promise<FastifyInstance> {
  server ??= getApp();
  return server;
}

/** Closes the server and its database connections. The setup file calls it after the last test of a file. */
export async function stopServer(): Promise<void> {
  if (!server) return;
  const app = await server;
  server = null;
  await app.close();
  await closePool();
}

// ── Agencies and users ──────────────────────────────────────────────────────────────────────────────────────

/** The roles every agency is created with (packages/shared/src/permissions.ts, ROLE_PRESETS). */
export type StandardRole = 'owner' | 'director' | 'branch_manager' | 'sales_agent' | 'cashier' | 'accountant' | 'operations' | 'guide' | 'viewer';

export type AgencyStatus = 'trial' | 'active' | 'suspended' | 'closed';

export interface AgencyUser {
  userId: string;
  email: string;
  password: string;
  fullName: string;
  role: StandardRole;
}

/** A fresh agency of its own (the server's TestAgency: `api` as owner, `tenant` for SQL) plus what a visit needs. */
export interface E2EAgency extends TestAgency {
  tradeName: string;
  owner: AgencyUser;
  /** Creates a user holding one standard role. Nobody is signed in to the browser by this. */
  user(role: StandardRole): Promise<AgencyUser>;
  /** Signs the browser in as a new user with this role (the owner for 'owner'), as if they had used the form earlier. */
  signInAs(role: StandardRole): Promise<AgencyUser>;
  /** What BrandHub's back office does to an agency's account. */
  setStatus(status: AgencyStatus): Promise<void>;
  /** Marks the user's password as chosen by somebody else: it must be replaced before anything else. */
  requirePasswordChange(userId: string): Promise<void>;
}

/**
 * Sends the credentials the way the sign-in form does; the session cookie the server answers lands in the
 * browser's cookie jar. For tests whose subject is not the form itself.
 */
export async function signInBrowser(email: string, password: string = TEST_PASSWORD): Promise<void> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'VoyageApp' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`[e2e] sign-in refused for ${email}: ${response.status} ${await response.text()}`);
}

export async function createAgency(options: { tradeName?: string } = {}): Promise<E2EAgency> {
  await startServer();
  const tradeName = options.tradeName ?? 'Agence Atlas Essai';
  const base = await makeAgency({ tradeName });
  const owner: AgencyUser = { userId: base.ownerId, email: base.ownerEmail, password: base.password, fullName: 'Propriétaire Test', role: 'owner' };

  const user = async (role: StandardRole): Promise<AgencyUser> => {
    if (role === 'owner') return owner;
    const created = await base.userWithRole(role);
    return { userId: created.userId, email: created.email, password: TEST_PASSWORD, fullName: `Test ${role}`, role };
  };

  return {
    ...base,
    tradeName,
    owner,
    user,
    signInAs: async (role) => {
      const who = await user(role);
      await signInBrowser(who.email, who.password);
      return who;
    },
    setStatus: async (status) => {
      await withOwner((db) => db.exec('UPDATE agency SET status = $2 WHERE id = $1', [base.agencyId, status]));
    },
    requirePasswordChange: async (userId) => {
      await base.tenant((db) => db.exec('UPDATE app_user SET must_change_password = true WHERE id = $1', [userId]));
    },
  };
}

/** A fresh agency (unless one is given) with the browser signed in as a user of this role. */
export async function signInAs(role: StandardRole = 'owner', agency?: E2EAgency): Promise<{ agency: E2EAgency; user: AgencyUser }> {
  const target = agency ?? (await createAgency());
  return { agency: target, user: await target.signInAs(role) };
}

// ── The page ────────────────────────────────────────────────────────────────────────────────────────────────

interface Mounted {
  unmount(): void;
  navigate(path: string): Promise<void>;
}

let mounted: Mounted | null = null;

/**
 * A page load: every browser-side module starts from nothing (query cache, router, API client), exactly as when
 * index.html runs src/main.tsx; cookies, localStorage and the address stay, as they do in a browser.
 * StrictMode is left out on purpose: it only acts in React's development build, where it runs effects twice.
 * The deployed build runs them once, and that is the behaviour worth proving.
 */
async function mount(): Promise<Mounted> {
  vi.resetModules();
  const [{ App }, { router }, i18n] = await Promise.all([import('../../web/src/App'), import('../../web/src/core/router'), import('../../web/src/core/i18n')]);
  // As src/main.tsx does before the first paint.
  i18n.applyLangToDocument(i18n.startingLang());
  const root = document.createElement('div');
  root.id = 'root';
  document.body.appendChild(root);
  const view = render(createElement(App), { container: root, baseElement: document.body });
  return {
    navigate: async (path) => {
      await router.navigate(path);
    },
    unmount: () => {
      view.unmount();
      router.dispose();
      root.remove();
    },
  };
}

/** Closes the open page, if any (a browser tab being closed). Cookies and storage stay. */
export function closeApp(): void {
  mounted?.unmount();
  mounted = null;
}

export type PageQueries = BoundFunctions<typeof queries>;

export interface OpenedApp extends PageQueries {
  /** The person at the keyboard and mouse (user-event): `await app.user.click(…)`, `.type(…)`, `.upload(…)`. */
  user: UserEvent;
  /** Follows an address inside the open application, as a link does (no page load). */
  goto(path: string): Promise<void>;
  /** Where the application is: path, query and hash. */
  currentPath(): string;
  /** The browser's reload button: the page starts again at the same address with the same cookies and storage. */
  reload(): Promise<void>;
  /** Waits until the page has finished loading what it asked for (see settle()). */
  settle(options?: SettleOptions): Promise<void>;
  close(): void;
}

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/**
 * Opens the application at an address, like typing it in the address bar. One page is open at a time: opening
 * another closes the first. Queries look at the whole document, so menus, dialogs and toasts are found too.
 */
export async function openApp(path = '/'): Promise<OpenedApp> {
  await startServer();
  closeApp();
  window.history.replaceState(null, '', path);
  mounted = await mount();
  const app: OpenedApp = {
    ...within(document.body),
    user: userEvent.setup({ document }),
    goto: async (to) => {
      const page = mounted;
      if (!page) throw new Error('[e2e] goto() after the page was closed');
      await act(() => page.navigate(to));
    },
    currentPath,
    reload: async () => {
      closeApp();
      mounted = await mount();
    },
    settle,
    close: closeApp,
  };
  return app;
}

// ── Finding controls ────────────────────────────────────────────────────────────────────────────────────────

// The kit marks a required field with a "*" after its label; a person reads the label without it.
const labelText = (text: string): string => text.replace(/\s+/g, ' ').replace(/\s*\*$/, '').trim();

/** The control under this visible label, written exactly as on screen ("Mot de passe", not "Mot de passe*"). */
export function field<T extends HTMLElement = HTMLInputElement>(page: PageQueries, label: string): T {
  return page.getByLabelText<T>(label, { normalizer: labelText });
}

/** The same, waiting for the control to appear. */
export function findField<T extends HTMLElement = HTMLInputElement>(page: PageQueries, label: string): Promise<T> {
  return page.findByLabelText<T>(label, { normalizer: labelText });
}

// ── Waiting, language, toasts ───────────────────────────────────────────────────────────────────────────────

export interface SettleOptions {
  /** How long the network must stay silent, in ms. Raise it over a debounced search (the kit waits 250 ms). */
  quiet?: number;
  timeout?: number;
}

// The kit's own marks of "still working": QueryState and loading buttons carry aria-busy, the rest shows a spinner.
const BUSY = '[aria-busy="true"], .bv-spinner';

/**
 * Waits for the page to settle: no request in flight, and no loading state left on screen. After it, what the
 * page shows is what the server answered.
 */
export async function settle(options: SettleOptions = {}): Promise<void> {
  const deadline = Date.now() + (options.timeout ?? 20_000);
  for (;;) {
    await networkIdle({ quiet: options.quiet, timeout: Math.max(1, deadline - Date.now()) });
    const busy = document.querySelector(BUSY);
    if (!busy) return;
    if (Date.now() > deadline) throw new Error(`[e2e] the page still shows a loading state: ${busy.outerHTML.slice(0, 300)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export type Lang = 'fr' | 'ar' | 'en';

/** Each language named in itself, as the application's pickers show them (packages/ui, LANG_NAMES). */
export const LANGUAGE_NAMES: Record<Lang, string> = { fr: 'Français', ar: 'العربية', en: 'English' };

/** The languages the person's browser asks for (navigator.languages) before any profile is known. Default: French. */
export function setBrowserLanguages(languages: string[]): void {
  browser.languages = [...languages];
}

/**
 * Picks a language with the control the page shows: the user menu inside the shell, the three choices under
 * the card on the pages without it (sign-in, forced password change, agency suspended).
 */
export async function pickLanguage(app: OpenedApp, lang: Lang): Promise<void> {
  const name = LANGUAGE_NAMES[lang];
  const menu = document.querySelector<HTMLElement>('.app-header [aria-haspopup="menu"]');
  if (menu) {
    await app.user.click(menu);
    await app.user.click(await app.findByRole('menuitemradio', { name }));
  } else {
    await app.user.click(app.getByRole('radio', { name }));
  }
  await waitFor(() => {
    if (document.documentElement.lang !== lang) throw new Error(`[e2e] the page is still in "${document.documentElement.lang}", not "${lang}"`);
  });
  await settle();
}

export type ToastTone = 'ok' | 'info' | 'warn' | 'danger';

export interface ToastSeen {
  tone: ToastTone;
  text: string;
}

/** The messages showing in the corner right now, oldest first. */
export function toasts(): ToastSeen[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.bv-toasts .bv-toast')).map((element) => {
    const tone = (['ok', 'info', 'warn', 'danger'] as const).find((candidate) => element.classList.contains(`bv-toast--${candidate}`)) ?? 'info';
    const title = element.querySelector('.bv-toast__title')?.textContent?.trim();
    const message = element.querySelector('.bv-toast__message')?.textContent?.trim() ?? '';
    return { tone, text: title ? `${title} ${message}` : message };
  });
}

/** Waits for a toast with this text (a part of it, or a pattern) and, when given, this tone. */
export async function findToast(match: string | RegExp, options: { tone?: ToastTone; timeout?: number } = {}): Promise<ToastSeen> {
  const fits = (toast: ToastSeen): boolean => (typeof match === 'string' ? toast.text.includes(match) : match.test(toast.text)) && (options.tone === undefined || toast.tone === options.tone);
  return waitFor(
    () => {
      const seen = toasts();
      const found = seen.find(fits);
      if (!found) throw new Error(`[e2e] no toast ${String(match)}${options.tone ? ` (${options.tone})` : ''}; showing: ${JSON.stringify(seen)}`);
      return found;
    },
    { timeout: options.timeout ?? 5_000 },
  );
}
