// @vitest-environment jsdom
// The home page and the to-do list, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/dashboard does: blocks shown only when the server sends them, each leading to its page,
// the to-do list's filters in the request, closing and putting aside an item, handing one to a colleague, writing a
// task by hand, and the balances page behind the "still owed" figures.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { COMMON_DICTIONARY, I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import dashboardModule from '../src/modules/dashboard';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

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
      agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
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
    // The two balance figures open the list they add up, the second one already kept to the late files.
    expect(within(figures).getByRole('link', { name: /Reste dû par les clients/ }).getAttribute('href')).toBe('/balances');
    expect(within(figures).getByRole('link', { name: /Échéances en retard/ }).getAttribute('href')).toBe('/balances?late_only=1');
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

const DIRECTORY = {
  items: [
    { id: 'u2', full_name: 'Hamza Berrada', branch_id: 'b1', is_active: true },
    { id: 'u1', full_name: 'Karima Idrissi', branch_id: 'b1', is_active: true },
    { id: 'u3', full_name: 'Salma Tahiri', branch_id: null, is_active: true },
  ],
  total: 3,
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

  it('hands an item to a colleague chosen among the agency’s people', async () => {
    const calls = serve((call) => {
      if (call.path === '/work-items' && call.method === 'GET') return { body: { items: [item], total: 1 } };
      if (call.path === '/users/directory') return { body: DIRECTORY };
      if (call.method === 'POST' && call.path === '/work-items/w1/assign') return { body: { ...item, assigned_to: 'u2', assigned_to_name: 'Hamza Berrada' } };
      return undefined;
    });
    const { user } = open('/todo');
    await user.click(await screen.findByRole('button', { name: 'Actions pour « Chèque impayé — R-27-0003 »' }));
    await user.click(screen.getByRole('menuitem', { name: 'Confier à un collègue…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confier « Chèque impayé — R-27-0003 »' });
    const picker = await within(dialog).findByRole('combobox', { name: /Confier à/ });
    // The person who already has it is not offered again.
    await waitFor(() => expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Choisir un collègue', 'Hamza Berrada', 'Salma Tahiri']));
    // Nobody chosen: nothing is sent.
    await user.click(within(dialog).getByRole('button', { name: 'Confier' }));
    expect(await within(dialog).findByText('Choisissez la personne à qui confier la tâche.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.selectOptions(picker, 'u2');
    await user.click(within(dialog).getByRole('button', { name: 'Confier' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/work-items/w1/assign')?.body).toEqual({ assigned_to: 'u2' }));
    expect(await screen.findByText('Tâche confiée à Hamza Berrada')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when the colleagues cannot be read, and a refusal of the server in words', async () => {
    serve((call) => (call.path === '/work-items' && call.method === 'GET' ? { body: { items: [item], total: 1 } } : undefined));
    const first = open('/todo');
    await first.user.click(await screen.findByRole('button', { name: 'Actions pour « Chèque impayé — R-27-0003 »' }));
    await first.user.click(screen.getByRole('menuitem', { name: 'Confier à un collègue…' }));
    expect(await screen.findByText('La liste des collègues n’a pas pu être lue.')).toBeTruthy();
    cleanup();

    serve((call) => {
      if (call.path === '/work-items' && call.method === 'GET') return { body: { items: [item], total: 1 } };
      if (call.path === '/users/directory') return { body: DIRECTORY };
      if (call.method === 'POST' && call.path === '/work-items/w1/assign') return refusal(422, 'assignee_inactive', 'This person no longer has access to the agency');
      return undefined;
    });
    const { user } = open('/todo');
    await user.click(await screen.findByRole('button', { name: 'Actions pour « Chèque impayé — R-27-0003 »' }));
    await user.click(screen.getByRole('menuitem', { name: 'Confier à un collègue…' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(await within(dialog).findByRole('combobox', { name: /Confier à/ }), 'u3');
    await user.click(within(dialog).getByRole('button', { name: 'Confier' }));
    expect(await screen.findByText('Cet utilisateur n’a plus accès à l’application.')).toBeTruthy();
  });

  it('writes a task for a colleague, or for nobody', async () => {
    const calls = serve((call) => {
      if (call.path === '/work-items' && call.method === 'GET') return { body: { items: [], total: 0 } };
      if (call.path === '/users/directory') return { body: DIRECTORY };
      if (call.path === '/work-items' && call.method === 'POST') return { body: { ...item, id: 'w9', kind: 'task', title: 'Appeler l’hôtel' } };
      return undefined;
    });
    const { user } = open('/todo');
    await user.click(await screen.findByRole('button', { name: 'Nouvelle tâche' }));
    let dialog = await screen.findByRole('dialog', { name: 'Nouvelle tâche' });
    let picker = within(dialog).getByRole('combobox', { name: /Assignée à/ });
    // The author first and chosen, then the colleagues by name; the first line is "nobody".
    await waitFor(() => expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Personne (toute l’équipe la voit)', 'Karima Idrissi (moi)', 'Hamza Berrada', 'Salma Tahiri']));
    expect((picker as HTMLSelectElement).value).toBe('u1');
    await user.type(within(dialog).getByRole('textbox', { name: /Ce qu’il faut faire/ }), 'Appeler l’hôtel');
    await user.selectOptions(picker, 'u3');
    await user.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.path === '/work-items').at(-1)?.body).toEqual({ title: 'Appeler l’hôtel', detail: null, due_at: null, priority: 'normal', assigned_to: 'u3' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Nouvelle tâche' }));
    dialog = await screen.findByRole('dialog', { name: 'Nouvelle tâche' });
    picker = within(dialog).getByRole('combobox', { name: /Assignée à/ });
    await user.type(within(dialog).getByRole('textbox', { name: /Ce qu’il faut faire/ }), 'Ranger les brochures');
    await user.selectOptions(picker, '');
    await user.click(within(dialog).getByRole('button', { name: 'Créer la tâche' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.path === '/work-items').at(-1)?.body).toEqual({ title: 'Ranger les brochures', detail: null, due_at: null, priority: 'normal', assigned_to: null }));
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

// ── What customers still owe ──
function balanceLine(id: string, ref: string, customer: string, over: Record<string, unknown> = {}) {
  return {
    booking_id: id, ref, kind: 'umrah', status: 'confirmed', branch_id: 'b1', currency: 'MAD', travel_start: '2027-02-10', departure_id: 'd1', departure_code: 'OMRA-FEV-27',
    customer_person_id: `p-${id}`, customer_name: customer, customer_phone: '+212600000001', sales_user_id: 'u2', sales_user_name: 'Hamza Berrada',
    total_minor: 2_400_000, paid_minor: 1_000_000, refunded_minor: 0, balance_minor: 1_400_000,
    not_due_minor: 1_400_000, late_1_7_minor: 0, late_8_30_minor: 0, late_31_60_minor: 0, late_over_60_minor: 0, late_minor: 0, oldest_due_on: null, days_late: 0,
    ...over,
  };
}

const LATE = balanceLine('bk7', 'BK-27-0007', 'Fatima Zahra Alami', { paid_minor: 1_200_000, refunded_minor: 200_000, not_due_minor: 450_000, late_8_30_minor: 950_000, late_minor: 950_000, oldest_due_on: '2026-12-20', days_late: 16 });
const ON_TIME = balanceLine('bk9', 'BK-27-0009', 'Youssef Bennani');
const CANCELLED = balanceLine('bk4', 'BK-26-0004', 'Société Essai SARL', { kind: 'organised_tour', status: 'cancelled', departure_id: null, departure_code: null, customer_phone: null, sales_user_name: null, total_minor: 150_000, paid_minor: 0, balance_minor: 150_000, not_due_minor: 150_000, currency: 'EUR' });
const MAD_TOTALS = { currency: 'MAD', files: 2, balance_minor: 2_800_000, not_due_minor: 1_850_000, late_1_7_minor: 0, late_8_30_minor: 950_000, late_31_60_minor: 0, late_over_60_minor: 0, late_minor: 950_000 };
const EUR_TOTALS = { currency: 'EUR', files: 1, balance_minor: 150_000, not_due_minor: 150_000, late_1_7_minor: 0, late_8_30_minor: 0, late_31_60_minor: 0, late_over_60_minor: 0, late_minor: 0 };
const balances = (items: unknown[], total = items.length, totals: unknown[] = [EUR_TOTALS, MAD_TOTALS]) => ({ body: { as_of: '2027-01-05', items, total, totals } });
const COLLECTOR: Permission[] = ['payments.read', 'payments.collect', 'bookings.read'];
// Amounts are written with the narrow and no-break spaces of each language; the tests read them as plain spaces.
const plain = (element: HTMLElement): string => (element.textContent ?? '').replace(/\s/g, ' ');

describe('/balances', () => {
  it('lists the files that owe with the server’s ages and sums, each leading to its file and to the till', async () => {
    const calls = serve((call) => (call.path === '/customer-balances' ? balances([LATE, ON_TIME, CANCELLED]) : undefined));
    open('/balances', COLLECTOR);
    expect(await screen.findByRole('heading', { name: 'Soldes clients' })).toBeTruthy();
    expect(await screen.findByText('Fatima Zahra Alami', { exact: false })).toBeTruthy();
    expect(screen.getByText('5 janvier 2027', { exact: false })).toBeTruthy();

    // One request, nothing counted here: the page, the count and the sums are the server's.
    const asked = calls.filter((call) => call.path === '/customer-balances');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.query.get('limit')).toBe('50');
    expect(asked[0]?.query.get('offset')).toBe('0');
    expect(asked[0]?.query.has('late_only')).toBe(false);
    expect(asked[0]?.query.has('q')).toBe(false);

    const list = screen.getByRole('table', { name: 'Soldes clients' });
    const late = within(list).getByRole('link', { name: 'BK-27-0007' }).closest('tr') as HTMLElement;
    expect(within(list).getByRole('link', { name: 'BK-27-0007' }).getAttribute('href')).toBe('/bookings/bk7');
    expect(within(late).getByText('16 jours de retard')).toBeTruthy();
    expect(plain(late)).toContain('9 500,00 DH');
    // Collected is what came in less what went back, so that total less collected is the balance.
    expect(plain(late)).toContain('24 000,00 DH');
    expect(plain(late)).toContain('10 000,00 DH');
    expect(plain(late)).toContain('14 000,00 DH');
    expect(within(late).getByRole('link', { name: 'Encaisser sur le dossier BK-27-0007' }).getAttribute('href')).toBe('/payments/new?booking_id=bk7');
    const onTime = within(list).getByRole('link', { name: 'BK-27-0009' }).closest('tr') as HTMLElement;
    expect(within(onTime).getByText('Rien en retard')).toBeTruthy();
    const cancelled = within(list).getByRole('link', { name: 'BK-26-0004' }).closest('tr') as HTMLElement;
    expect(cancelled.textContent).toContain('Annulé');

    // The sums, one line per currency, never added together.
    const sums = screen.getByRole('region', { name: 'Totaux des soldes' });
    expect(plain(sums)).toContain('28 000 DH');
    expect(plain(sums)).toContain('1 500 €');
    expect(within(sums).getByText('3 dossiers')).toBeTruthy();
    const ages = screen.getByRole('table', { name: 'Ancienneté des soldes' });
    expect(within(ages).getByRole('columnheader', { name: '8 à 30 jours' })).toBeTruthy();
    expect(plain(ages)).toContain('18 500,00 DH');
    expect(plain(ages)).toContain('9 500,00 DH');
  });

  it('searches, keeps the late files and reads the next page on the server', async () => {
    const calls = serve((call) => {
      if (call.path !== '/customer-balances') return undefined;
      if (call.query.get('q') === 'zzz') return balances([], 0, []);
      if (call.query.get('offset') === '50') return balances([ON_TIME], 51);
      return balances([LATE], 51);
    });
    // The address the "overdue" figure of the home page leads to.
    const { user, router } = open('/balances?late_only=1', COLLECTOR);
    expect(await screen.findByRole('link', { name: 'BK-27-0007' })).toBeTruthy();
    expect(calls.at(-1)?.query.get('late_only')).toBe('true');
    expect((screen.getByRole('checkbox', { name: 'Seulement les dossiers en retard' }) as HTMLInputElement).checked).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await screen.findByRole('link', { name: 'BK-27-0009' })).toBeTruthy();
    expect(calls.at(-1)?.query.get('offset')).toBe('50');
    expect(calls.at(-1)?.query.get('late_only')).toBe('true');

    await user.click(screen.getByRole('checkbox', { name: 'Seulement les dossiers en retard' }));
    await waitFor(() => expect(calls.at(-1)?.query.has('late_only')).toBe(false));
    expect(calls.at(-1)?.query.get('offset')).toBe('0');
    expect(router.state.location.search).toBe('');

    await user.type(screen.getByPlaceholderText('Dossier, client, téléphone, code du départ…'), 'zzz');
    expect(await screen.findByText('Aucun dossier ne correspond')).toBeTruthy();
    expect(calls.at(-1)?.query.get('q')).toBe('zzz');
    expect(calls.some((call) => call.query.get('q') === 'z' || call.query.get('q') === 'zz')).toBe(false);
  });

  it('offers neither the till nor the file to someone who may only read the report, and refuses the page without either right', async () => {
    serve((call) => (call.path === '/customer-balances' ? balances([LATE]) : undefined));
    open('/balances', ['reports.read']);
    expect(await screen.findByText('BK-27-0007')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'BK-27-0007' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Encaisser/ })).toBeNull();
    cleanup();

    const calls = serve(() => undefined);
    open('/balances', ['bookings.read']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('says so when nobody owes anything, when no file is late, and when the list cannot be read', async () => {
    serve((call) => (call.path === '/customer-balances' ? balances([], 0, []) : undefined));
    open('/balances', COLLECTOR);
    expect(await screen.findByText('Aucun client ne doit d’argent')).toBeTruthy();
    cleanup();

    serve((call) => (call.path === '/customer-balances' ? balances([], 0, []) : undefined));
    open('/balances?late_only=1', COLLECTOR);
    expect(await screen.findByText('Aucun dossier en retard')).toBeTruthy();
    cleanup();

    serve((call) => (call.path === '/customer-balances' ? refusal(500, 'internal', 'Internal error') : undefined));
    open('/balances', COLLECTOR);
    expect(await screen.findByText('Impossible de charger les données')).toBeTruthy();
  });

  it('speaks Arabic', async () => {
    serve((call) => (call.path === '/customer-balances' ? balances([LATE]) : undefined));
    open('/balances', COLLECTOR, 'ar');
    expect(await screen.findByRole('heading', { name: 'أرصدة الزبناء' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'تحصيل على الملف BK-27-0007' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'أكثر من 60 يومًا' })).toBeTruthy();
  });
});

describe('dashboard texts', () => {
  const folder = join(__dirname, '../src/modules/dashboard');
  const sources = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name) && name !== 'i18n.ts')
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');
  const dictionaries = dashboardModule.i18n ?? {};
  const known = (lang: Lang, key: string): boolean => {
    const own = dictionaries[lang] ?? {};
    const common = COMMON_DICTIONARY[lang] ?? {};
    return [own, common].some((words) => key in words || `${key}#other` in words);
  };

  it('has every text the screens ask for, in the three languages', () => {
    const literal = [...sources.matchAll(/\bt\(\s*'([a-z_]+\.[A-Za-z0-9_.]+)'/g)].map((match) => match[1] as string);
    const built = [
      'dashboard.nav.home', 'dashboard.nav.todo', 'dashboard.nav.balances',
      ...['urgent', 'high', 'normal', 'low'].map((priority) => `dashboard.priority.${priority}`),
      ...['open', 'done', 'dismissed'].map((status) => `dashboard.status.${status}`),
      ...['open', 'done', 'dismissed', 'all'].map((status) => `dashboard.filter.status.${status}`),
      ...['tomorrow', 'three_days', 'next_week'].map((choice) => `dashboard.snooze.${choice}`),
      ...['not_due_minor', 'late_1_7_minor', 'late_8_30_minor', 'late_31_60_minor', 'late_over_60_minor'].map((column) => `dashboard.bal.age.${column}`),
    ];
    const missing: string[] = [];
    for (const key of new Set([...literal, ...built])) {
      for (const lang of ['fr', 'ar', 'en'] as const) if (!known(lang, key)) missing.push(`${lang}: ${key}`);
    }
    expect(literal.length).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });

  it('declares the same keys in French, Arabic and English, and writes Arabic in Arabic', () => {
    const fr = Object.keys(dictionaries.fr ?? {}).filter((key) => !key.includes('#'));
    expect(Object.keys(dictionaries.ar ?? {}).filter((key) => !key.includes('#')).sort()).toEqual([...fr].sort());
    expect(Object.keys(dictionaries.en ?? {}).filter((key) => !key.includes('#')).sort()).toEqual([...fr].sort());
    expect(Object.entries(dictionaries.ar ?? {}).filter(([, text]) => !/[\u0600-\u06ff]/.test(text))).toEqual([]);
  });
});
