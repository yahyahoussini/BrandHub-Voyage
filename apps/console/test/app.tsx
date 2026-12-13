// The whole back office drawn in jsdom around a memory router, talking to the fake server of fake-server.ts:
// the same providers, guard and routes as in the browser (src/core/AppFrame.tsx), so a test goes through the real
// sign-in and the real pages.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppFrame, makeQueryClient } from '../src/core/AppFrame';
import { appRoutes } from '../src/core/routes';
import type { FakeServer } from './fake-server';

export interface RunningApp {
  user: ReturnType<typeof userEvent.setup>;
  /** The address the application is on (path and query). */
  location: () => string;
}

/** What jsdom lacks and the shell or the kit ask for. Call in beforeEach. */
export function prepareBrowser(): void {
  window.localStorage.clear();
  // jsdom's browser speaks English; the tests read the source language.
  window.localStorage.setItem('bvc.lang', 'fr');
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
  vi.stubGlobal('scrollTo', () => undefined);
  Element.prototype.scrollIntoView = () => undefined;
}

/** Call in afterEach: unmounts the application and puts fetch and the other stand-ins back. */
export function closeBrowser(): void {
  cleanup();
  vi.unstubAllGlobals();
}

export function startApp(server: FakeServer, path = '/'): RunningApp {
  server.install();
  // Before render: user-event puts its own clipboard on the window, which the copy buttons then write to.
  const user = userEvent.setup();
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(<AppFrame router={router} queryClient={makeQueryClient()} />);
  return { user, location: () => `${router.state.location.pathname}${router.state.location.search}` };
}

/** The field with exactly this label (the control itself, not a button that mentions it; the "*" of a required field aside). */
export function field(label: string): HTMLInputElement {
  return screen.getByLabelText((content) => content.replace(/[\s*]+$/, '') === label, { selector: 'input, textarea, select' });
}

/** The message shown under a field: what its aria-describedby points to. */
export function fieldMessage(control: HTMLElement): string {
  const ids = (control.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}
