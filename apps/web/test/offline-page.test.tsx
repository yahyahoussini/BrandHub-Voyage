// @vitest-environment jsdom
// The "Working offline" page (/offline) with the application's own engine: what waits, what clashes and what was
// refused, the two versions side by side, keeping mine or the server's, giving a refused payment up (which needs the
// journal line first). The server is made up; the engine and its sealed store are the real ones (in memory: jsdom
// has no IndexedDB).
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type Me } from '../src/core/auth';
import { offline } from '../src/core/api';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import offlineModule from '../src/modules/offline';
import { OfflinePage } from '../src/modules/offline/OfflinePage';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

const PERSON = '11111111-1111-4111-8111-111111111111';
const BOOKING = '22222222-2222-4222-8222-222222222222';
const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 11 + 5) % 256)));

const ME: Me = {
  user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false },
  agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
  permissions: ['payments.collect', 'persons.update'],
  branch_ids: null,
  branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
  server_time: new Date().toISOString(),
} as unknown as Me;

let online = true;
let person: Record<string, unknown>;
const discarded: Record<string, unknown>[] = [];

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const server = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!online) throw new TypeError('Failed to fetch');
  const path = new URL(String(input), 'http://app.test').pathname.replace(/^\/api/, '');
  const method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
  const headers = new Headers(init?.headers);
  if (method === 'POST' && path === '/offline/devices') return reply(201, { id: 'dev-1', code: 'ABCDE', data_key: KEY });
  if (method === 'POST' && path === '/offline/discarded') {
    discarded.push(body ?? {});
    return reply(201, { ok: true });
  }
  if (path === `/persons/${PERSON}` && method === 'GET') return reply(200, person);
  if (path === `/persons/${PERSON}` && method === 'PATCH') {
    if (headers.get('x-base-version') !== person.updated_at) return reply(409, { error: { code: 'conflict', message: 'Changed meanwhile' } });
    person = { ...person, ...body, updated_at: '2027-01-05T12:00:00.000Z' };
    return reply(200, person);
  }
  if (path === `/bookings/${BOOKING}/account`) return reply(200, { booking: { id: BOOKING, ref: 'BV-2027-00012', currency: 'MAD' }, customer: { first_name: 'Rachid', last_name: 'Tazi' } });
  if (method === 'POST' && path === '/payments') return reply(422, { error: { code: 'cash_session_closed', message: 'Votre caisse est fermée.' } });
  return reply(404, { error: { code: 'not_found', message: path } });
});

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function draw() {
  const nothing = async () => undefined;
  const auth: AuthContextValue = { state: { status: 'signed_in', me: ME }, signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined } as unknown as AuthContextValue;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <I18nProvider lang="fr" onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, offlineModule.i18n]}>
          <KitProvider link={TestLink}>
            <MemoryRouter initialEntries={['/offline']}>
              <Routes>
                <Route path="/offline" element={<OfflinePage />} />
              </Routes>
            </MemoryRouter>
          </KitProvider>
        </I18nProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const said = (element: HTMLElement = document.body) => (element.textContent ?? '').replace(/[  ]/g, ' ');

beforeEach(async () => {
  delete (globalThis as { __bvOfflineDisk?: unknown }).__bvOfflineDisk;
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', server);
  online = true;
  discarded.length = 0;
  person = { id: PERSON, first_name: 'Imane', last_name: 'Bennani', phone: '+212661000001', updated_at: '2027-01-05T09:00:00.000Z' };
  await offline.start(ME);
  await offline.fetch(`/api/persons/${PERSON}`);
  await offline.fetch(`/api/bookings/${BOOKING}/account`);
  await offline.idle();
});

afterEach(async () => {
  cleanup();
  await offline.wipe();
  vi.unstubAllGlobals();
});

async function queueBoth(): Promise<void> {
  online = false;
  await offline.fetch(`/api/persons/${PERSON}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '+212661000099' }) });
  await offline.fetch('/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'cash', amount_minor: 30_000, allocations: [{ booking_id: BOOKING, amount_minor: 30_000 }] }) });
}

describe('the working offline page', () => {
  it('lists what waits, with the provisional receipt to print', async () => {
    await queueBoth();
    draw();
    await screen.findByRole('heading', { level: 1, name: 'Travail hors connexion' });
    expect(said()).toContain('Pas de connexion');
    expect(said()).toContain('ABCDE');
    const waiting = screen.getByRole('region', { name: "En attente d'envoi" });
    expect(said(waiting)).toContain('Modification de client');
    expect(said(waiting)).toContain('ABCDE-1');
    expect(within(waiting).getByRole('link', { name: 'Imprimer le reçu provisoire' }).getAttribute('href')).toMatch(/^\/print\/offline-receipts\//);
  });

  it('shows both versions of a clash and keeps mine on request', async () => {
    await queueBoth();
    person = { ...person, phone: '+212661000055', updated_at: '2027-01-05T10:30:00.000Z' };
    online = true;
    await offline.replay();
    draw();
    const review = await screen.findByRole('region', { name: 'À décider' });
    expect(said(review)).toContain('+212661000099');
    expect(said(review)).toContain('+212661000055');
    expect(said(review)).toContain('Refus du serveur : Votre caisse est fermée.');
    await userEvent.click(within(review).getByRole('button', { name: 'Garder ma version' }));
    await waitFor(() => expect(person.phone).toBe('+212661000099'));
  });

  it('gives a refused payment up only after the journal has its line', async () => {
    await queueBoth();
    online = true;
    await offline.replay();
    draw();
    const review = await screen.findByRole('region', { name: 'À décider' });
    const discardButtons = within(review).getAllByRole('button', { name: 'Abandonner' });
    await userEvent.click(discardButtons[discardButtons.length - 1] as HTMLElement);
    const question = await screen.findByText('Abandonner ce changement ?');
    const dialog = question.closest('[role="alertdialog"], [role="dialog"], dialog') as HTMLElement;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Abandonner' }));
    await waitFor(() => expect(discarded).toHaveLength(1));
    expect(discarded[0]).toMatchObject({ kind: 'payment', offline_receipt_no: 'ABCDE-1', refusal_code: 'cash_session_closed' });
    await waitFor(() => expect(said(screen.getByRole('region', { name: 'À décider' }))).not.toContain('ABCDE-1'));
  });
});
