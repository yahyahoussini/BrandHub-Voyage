// @vitest-environment jsdom
// The home page and the to-do list, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/dashboard does: blocks shown only when the server sends them, each leading to its page,
// the to-do list's filters in the request, closing and putting aside an item, and writing a task by hand.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import dashboardModule from '../src/modules/dashboard';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [] }));

vi.setConfig({ testTimeout: 30_000 });

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}
type Answer = { status?: number; body: unknown } | undefined;
type Handler = (call: Call) => Answer;

const refusal = (status: number, code: string, message: string, details?: unknown): Answer => ({ status, body: { error: { code, message, ...(details === undefined ? {} : { details }) } } });

function serve(handler: Handler): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://agency.test');
      const call: Call = { method: init?.method ?? 'GET', path: url.pathname.replace(/^\/api/, ''), query: url.searchParams, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const answer = handler(call) ?? refusal(404, 'not_found', `Nothing at ${call.method} ${call.path}`);
      return new Response(JSON.stringify(answer?.body ?? null), { status: answer?.status ?? 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return calls;
}

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'karima.idrissi@example.test', full_name: 'Karima Idrissi', locale: 'fr', branch_id: 'b1', must_change_password: false },
      agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
      permissions,
      branch_ids: null,
      branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
      server_time: '2027-01-05T10:00:00.000Z',
    },
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function open(path: string, permissions: Permission[] = ['payments.read', 'departures.read', 'bookings.read'], lang: Lang = 'fr') {
  const router = createMemoryRouter([{ path: '/', children: guardRoutes(dashboardModule.routes ?? []) }], { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, dashboardModule.i18n ?? { fr: {} }]}>
          <KitProvider link={TestLink}>
            <RouterProvider router={router} />
          </KitProvider>
        </I18nProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { router, user: userEvent.setup() };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const departure = {
  id: 'd1', code: 'OMRA-FEV-27', title: 'Omra février 2027', kind: 'umrah', status: 'open', branch_id: 'b1', departs_on: '2027-02-10', returns_on: '2027-02-24', capacity: 45,
  pax_confirmed: 30, pax_option: 4, beds_confirmed: 30, beds_option_held: 4, seats_taken: 34, seats_left: 11, fill_rate_bp: 7556, days_left: 36,
};

const fullDashboard = {
  day: '2027-01-05',
  timezone: 'Africa/Casablanca',
  currency: 'MAD',
  receipts_today: { day: '2027-01-05', by_method: [], totals: [{ currency: 'MAD', count: 3, amount_minor: 1_500_000, stamp_duty_minor: 0, collected_minor: 1_500_000 }] },
  balances: { totals: [{ currency: 'MAD', outstanding_minor: 8_000_000, files: 12, overdue_minor: 950_000, overdue_files: 2, owed_to_customers_minor: 0 }] },
  files_month: { month: '2027-01', by_kind: [], totals: [{ currency: 'MAD', created: 9, confirmed: 5, amount_minor: 12_000_000 }] },
  options_expiring: { count: 0, items: [] },
  departures: { count: 1, items: [departure] },
  instruments_due: { count: 1, totals: [{ currency: 'MAD', count: 1, amount_minor: 500_000 }], items: [{ id: 'pay1', receipt_no: 'R-27-0012', method: 'cheque', payer_name: 'Hassan Ouazzani', amount_minor: 500_000, currency: 'MAD', instrument_no: '0004512', instrument_bank: 'Banque Essai', instrument_holder: null, instrument_due_on: '2027-01-04', branch_id: 'b1', days_left: -1 }] },
  todo: [
    { source: 'computed', work_item_id: null, kind: 'instalment_overdue', title: 'Échéance en retard — BK-27-0007', detail: '9 500,00 DH en retard', entity_type: 'booking', entity_id: 'bk7', due_at: '2026-12-20T00:00:00.000Z', priority: 'high', assigned_to: null, branch_id: 'b1' },
    { source: 'work_item', work_item_id: 'w1', kind: 'task', title: 'Rappeler M. Bennis', detail: null, entity_type: null, entity_id: null, due_at: null, priority: 'normal', assigned_to: 'u1', branch_id: 'b1' },
  ],
  todo_total: 2,
};

describe('/ (home)', () => {
  it('shows the blocks the server sends, each leading to the page that acts on it', async () => {
    serve((call) => (call.path === '/dashboard' ? { body: fullDashboard } : undefined));
    open('/');
    expect(await screen.findByRole('heading', { name: 'Bonjour Karima' })).toBeTruthy();
    const figures = screen.getByRole('region', { name: 'Les chiffres du jour' });
    expect(within(figures).getByRole('link', { name: /Chèques et LCN à déposer/ }).getAttribute('href')).toBe('/cheques');
    expect(within(figures).getByRole('link', { name: /Échéances en retard/ }).getAttribute('href')).toBe('/bookings?with_balance=1');
    expect(within(figures).getByRole('link', { name: /Encaissé aujourd’hui/ }).getAttribute('href')).toBe('/payments');
    expect(within(figures).getByText('3 reçus')).toBeTruthy();
    // Blocks the server did not send are absent, not zero.
    expect(within(figures).queryByText('Incidents ouverts')).toBeNull();
    expect(within(figures).queryByText('Ma caisse')).toBeNull();
    // To do: a computed line links to its file; an item can be acted on.
    expect(screen.getByRole('link', { name: 'Échéance en retard — BK-27-0007' }).getAttribute('href')).toBe('/bookings/bk7');
    expect(screen.getByRole('button', { name: 'Actions pour « Rappeler M. Bennis »' })).toBeTruthy();
    expect(screen.getByText('OMRA-FEV-27')).toBeTruthy();
    expect(screen.getByText('Hassan Ouazzani')).toBeTruthy();
    expect(screen.getByText('1 jour de retard')).toBeTruthy();
  });

  it('closes a to-do item from the home page', async () => {
    const calls = serve((call) => {
      if (call.path === '/dashboard') return { body: fullDashboard };
      if (call.method === 'POST' && call.path === '/work-items/w1/done') return { body: { id: 'w1', status: 'done' } };
      return undefined;
    });
    const { user } = open('/');
    await user.click(await screen.findByRole('button', { name: 'Actions pour « Rappeler M. Bennis »' }));
    await user.click(screen.getByRole('menuitem', { name: 'Marquer comme faite' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/work-items/w1/done')?.body).toEqual({}));
    expect(await screen.findByText('Tâche faite')).toBeTruthy();
  });

  it('shows only the to-do list to a user without any figure right', async () => {
    serve((call) => (call.path === '/dashboard' ? { body: { day: '2027-01-05', timezone: 'Africa/Casablanca', currency: 'MAD', todo: [], todo_total: 0 } } : undefined));
    open('/', []);
    expect(await screen.findByText('Rien à traiter')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Les chiffres du jour' })).toBeNull();
    expect(screen.queryByText('Départs à venir')).toBeNull();
  });

  it('says a failure and offers to try again', async () => {
    serve(() => refusal(500, 'internal', 'Something broke'));
    open('/');
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });
});

const item = {
  id: 'w1', kind: 'cheque_bounced', title: 'Chèque impayé — R-27-0003', detail: 'Banque Essai, 3 000,00 DH', entity_type: 'payment', entity_id: 'pay3', branch_id: 'b1', due_at: '2027-01-06T17:00:00.000Z',
  priority: 'urgent', status: 'open', assigned_to: 'u1', assigned_to_name: 'Karima Idrissi', created_by: null, created_by_name: null, done_by: null, done_by_name: null, done_at: null,
  snoozed_until: null, is_snoozed: false, created_at: '2027-01-05T08:00:00.000Z', updated_at: '2027-01-05T08:00:00.000Z',
};

describe('/todo', () => {
  it('lists my items and sends the filters chosen', async () => {
    const calls = serve((call) => (call.path === '/work-items' && call.method === 'GET' ? { body: { items: [item], total: 1 } } : undefined));
    const { user } = open('/todo');
    expect(await screen.findByRole('link', { name: 'Chèque impayé — R-27-0003' })).toBeTruthy();
    expect(screen.getAllByText('Urgente').length).toBeGreaterThan(0);
    const first = calls.find((c) => c.path === '/work-items');
    expect(first?.query.get('scope')).toBe('mine');
    expect(first?.query.get('status')).toBe('open');
    await user.click(screen.getByRole('radio', { name: 'Toutes celles que je vois' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Priorité' }), 'urgent');
    await waitFor(() => {
      const last = calls.filter((c) => c.path === '/work-items').at(-1);
      expect(last?.query.get('scope')).toBe('all');
      expect(last?.query.get('priority')).toBe('urgent');
    });
  });

  it('puts an item aside until tomorrow morning', async () => {
    const calls = serve((call) => {
      if (call.path === '/work-items' && call.method === 'GET') return { body: { items: [item], total: 1 } };
      if (call.method === 'POST' && call.path === '/work-items/w1/snooze') return { body: { ...item, is_snoozed: true } };
      return undefined;
    });
    const { user } = open('/todo');
    await user.click(await screen.findByRole('button', { name: 'Actions pour « Chèque impayé — R-27-0003 »' }));
    await user.click(screen.getByRole('menuitem', { name: 'Demain 8 h' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/work-items/w1/snooze')).toBe(true));
    const until = (calls.find((c) => c.path === '/work-items/w1/snooze')?.body as { until: string }).until;
    expect(new Date(until).getTime()).toBeGreaterThan(Date.now());
    expect(await screen.findByText('Tâche mise de côté')).toBeTruthy();
  });

  it('writes a task by hand, refusing an empty one', async () => {
    const calls = serve((call) => {
      if (call.path === '/work-items' && call.method === 'GET') return { body: { items: [], total: 0 } };
      if (call.path === '/work-items' && call.method === 'POST') return { body: { ...item, id: 'w9', kind: 'task', title: 'Préparer les badges du groupe' } };
      return undefined;
    });
    const { user } = open('/todo');
    expect(await screen.findByText('Aucune tâche ne vous est assignée')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Nouvelle tâche' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle tâche' });
    await user.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    expect(await within(dialog).findByText('Ce champ est obligatoire')).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox', { name: /Ce qu’il faut faire/ }), 'Préparer les badges du groupe');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Priorité/ }), 'high');
    await user.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/work-items')?.body).toEqual({ title: 'Préparer les badges du groupe', detail: null, due_at: null, priority: 'high', assigned_to: 'u1' }));
    expect(await screen.findByText('Tâche créée')).toBeTruthy();
  });

  it('says a rule of the server in words', async () => {
    serve((call) => {
      if (call.path === '/work-items' && call.method === 'GET') return { body: { items: [{ ...item, status: 'done', done_by_name: 'Karima Idrissi' }], total: 1 } };
      if (call.method === 'POST' && call.path === '/work-items/w1/reopen') return refusal(422, 'already_open', 'raised again', { work_item_id: 'w2' });
      return undefined;
    });
    const { user } = open('/todo?status=done');
    await user.click(await screen.findByRole('button', { name: 'Actions pour « Chèque impayé — R-27-0003 »' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rouvrir' }));
    expect(await screen.findByText('La même tâche a été relevée de nouveau et est ouverte : traitez celle-là.')).toBeTruthy();
  });

  it('speaks Arabic', async () => {
    serve((call) => (call.path === '/work-items' ? { body: { items: [item], total: 1 } } : undefined));
    open('/todo', [], 'ar');
    expect(await screen.findByRole('heading', { name: 'المهام' })).toBeTruthy();
    expect(screen.getAllByText('عاجلة').length).toBeGreaterThan(0);
  });
});
