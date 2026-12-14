// @vitest-environment jsdom
// The cash desk (/cash): opening a session, its sheet, moving the float, closing with a count, the history and
// the desks — for a cashier and for a supervisor. Same made-up server as the other money tests.
import type { ReactNode } from 'react';
import { MemoryRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue } from '../src/core/auth';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import type { CashDesk, SessionListItem, SessionSheet } from '../src/modules/money/data/cash';
import money from '../src/modules/money';
import { CashDeskPage } from '../src/modules/money/pages/CashDeskPage';

// core/i18n reads the registry, which loads every module of the application: these tests only need this one.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}
type Answer = { status?: number; body: unknown } | ((call: Call) => { status?: number; body: unknown });

/** A stand-in for the API: answers by "METHOD /path" and remembers every call. An address nobody planned answers 404. */
function fakeServer(routes: Record<string, Answer>) {
  const calls: Call[] = [];
  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://app.test');
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const route = routes[`${call.method} ${call.path}`];
    const answer = typeof route === 'function' ? route(call) : route;
    if (!answer) return new Response(JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }), { status: 404, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', handler);
  return { calls, sent: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path) };
}

const rule = (code: string, message: string, details?: unknown) => ({ status: 422, body: { error: { code, message, details } } });

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function draw(path: string, permissions: Permission[], routes: ReactNode, lang: Lang = 'fr') {
  const nothing = async () => undefined;
  const auth: AuthContextValue = {
    state: {
      status: 'signed_in',
      me: {
        user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: lang, branch_id: 'b1', must_change_password: false },
        agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
        permissions,
        branch_ids: null,
        branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
        server_time: '2027-01-05T10:00:00.000Z',
      },
    },
    signIn: nothing,
    signOut: nothing,
    refresh: nothing,
    updateUser: () => undefined,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={DICTIONARIES}>
          <KitProvider link={TestLink}>
            <MemoryRouter initialEntries={[path]}>
              <Routes>{routes}</Routes>
              <Where />
            </MemoryRouter>
          </KitProvider>
        </I18nProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const DICTIONARIES = [SHELL_DICTIONARY, money.i18n];

/** What the page says, with the unbreakable spaces of amounts turned into plain ones. */
const said = (element: HTMLElement = document.body) => (element.textContent ?? '').replace(/[  ]/g, ' ');

const CASHIER: Permission[] = ['payments.read', 'payments.collect', 'cash.operate'];
const SUPERVISOR: Permission[] = ['payments.read', 'cash.supervise'];

const DESK: CashDesk = { id: 'd1', branch_id: 'b1', name: 'Caisse Maârif 1', currency: 'MAD', is_active: true, branch_name: 'Casablanca Maârif', open_session: null };
const TAKEN: CashDesk = { id: 'd2', branch_id: 'b1', name: 'Caisse Maârif 2', currency: 'MAD', is_active: true, branch_name: 'Casablanca Maârif', open_session: { id: 'cs9', opened_by: 'u2', opened_by_name: 'Hamza Tazi', opened_at: '2027-01-05T08:00:00.000Z', opening_float_minor: 0 } };

const SHEET: SessionSheet = {
  id: 'cs1',
  cash_desk_id: 'd1',
  status: 'open',
  opened_by: 'u1',
  opened_at: '2027-01-05T08:30:00.000Z',
  opening_float_minor: 50_000,
  closed_by: null,
  closed_at: null,
  expected_minor: null,
  counted_minor: null,
  variance_minor: null,
  notes: null,
  opened_by_name: 'Salma Bennani',
  closed_by_name: null,
  cash_desk: { id: 'd1', name: 'Caisse Maârif 1', branch_id: 'b1', currency: 'MAD', is_active: true },
  movements: [
    { id: 'm1', cash_session_id: 'cs1', kind: 'payment_in', amount_minor: 401_000, payment_id: 'pay1', refund_id: null, expense_id: null, bank_deposit_id: null, note: null, at: '2027-01-05T10:02:00.000Z', user_id: 'u1', user_name: 'Salma Bennani', receipt_no: 'R-2027-00012', payer_name: 'Youssef El Amrani', refund_no: null, expense_label: null },
    { id: 'm2', cash_session_id: 'cs1', kind: 'expense_out', amount_minor: -12_000, payment_id: null, refund_id: null, expense_id: 'e1', bank_deposit_id: null, note: null, at: '2027-01-05T11:15:00.000Z', user_id: 'u1', user_name: 'Salma Bennani', receipt_no: null, payer_name: null, refund_no: null, expense_label: 'Fournitures de bureau' },
  ],
  totals_by_kind: [
    { kind: 'payment_in', count: 1, amount_minor: 401_000 },
    { kind: 'expense_out', count: 1, amount_minor: -12_000 },
  ],
  movements_total_minor: 389_000,
  expected_now_minor: 439_000,
  cash_receipts: { count: 1, amount_minor: 400_000, stamp_duty_minor: 1_000 },
  paper_by_method: [{ method: 'cheque', count: 1, amount_minor: 200_000 }],
  paper_items: [{ id: 'pay2', receipt_no: 'R-2027-00013', method: 'cheque', payer_name: 'Khadija Idrissi', amount_minor: 200_000, currency: 'MAD', received_at: '2027-01-05T10:40:00.000Z', reference: null, instrument_no: '4471208', instrument_bank: 'Banque Atlas', instrument_holder: 'Khadija Idrissi', instrument_due_on: '2027-01-20', instrument_status: 'in_hand' }],
};

const CLOSED: SessionSheet = { ...SHEET, status: 'closed', closed_by: 'u1', closed_by_name: 'Salma Bennani', closed_at: '2027-01-05T18:00:00.000Z', expected_minor: 439_000, counted_minor: 434_000, variance_minor: -5_000, notes: 'Erreur de rendu de monnaie' };

const HISTORY: SessionListItem = {
  id: 'cs0',
  cash_desk_id: 'd1',
  status: 'closed',
  opened_by: 'u2',
  opened_at: '2027-01-04T08:30:00.000Z',
  opening_float_minor: 50_000,
  closed_by: 'u2',
  closed_at: '2027-01-04T18:05:00.000Z',
  expected_minor: 310_000,
  counted_minor: 312_000,
  variance_minor: 2_000,
  notes: 'Pourboire laissé en caisse',
  cash_desk_name: 'Caisse Maârif 1',
  currency: 'MAD',
  branch_id: 'b1',
  opened_by_name: 'Hamza Tazi',
  closed_by_name: 'Hamza Tazi',
  expected_now_minor: 310_000,
};

const PAGE = <Route path="/cash" element={<CashDeskPage />} />;

function server(extra: Record<string, Answer> = {}) {
  return fakeServer({
    'GET /cash-sessions/current': { body: { session: SHEET } },
    'GET /cash-desks': { body: { items: [DESK, TAKEN], total: 2 } },
    'GET /cash-sessions': { body: { items: [HISTORY], total: 1 } },
    ...extra,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('/cash — my cash desk', () => {
  it('opens a session on the free desk with the float that was counted', async () => {
    // As on the real server: once the session is open, the page reads it and the form gives way to the sheet.
    let opened = false;
    const api = server({
      'GET /cash-sessions/current': () => ({ body: { session: opened ? SHEET : null } }),
      'POST /cash-sessions/open': () => {
        opened = true;
        return { status: 201, body: SHEET };
      },
    });
    const user = userEvent.setup();
    draw('/cash', CASHIER, PAGE);
    expect(await screen.findByText('Ouvrir ma caisse')).toBeTruthy();
    // The desk another cashier holds cannot be chosen.
    const taken = (await screen.findByRole('option', { name: 'Caisse Maârif 2 — ouverte par Hamza Tazi' })) as HTMLOptionElement;
    expect(taken.disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Ouvrir la caisse' }));
    expect(await screen.findByText('Saisissez le fond de caisse (0 si la caisse est vide).')).toBeTruthy();
    expect(api.sent('POST', '/cash-sessions/open')).toHaveLength(0);

    await user.type(screen.getByLabelText(/Fond de caisse/), '500');
    await user.click(screen.getByRole('button', { name: 'Ouvrir la caisse' }));
    await waitFor(() => expect(api.sent('POST', '/cash-sessions/open')).toHaveLength(1));
    expect(api.sent('POST', '/cash-sessions/open')[0]?.body).toEqual({ cash_desk_id: 'd1', opening_float_minor: 50_000 });
    expect(await screen.findByText('Caisse Maârif 1 est ouverte : vous pouvez encaisser.')).toBeTruthy();
    expect(await screen.findByText('Attendu en caisse')).toBeTruthy();
    expect(screen.queryByText('Ouvrir ma caisse')).toBeNull();
  });

  it('shows the open session: float, expected cash, each movement and the paper taken', async () => {
    server();
    draw('/cash', CASHIER, PAGE);
    const movements = await screen.findByRole('table', { name: 'Mouvements de la session' });
    const text = said();
    expect(text).toContain('Attendu en caisse');
    expect(text).toContain('4 390,00 DH');
    expect(text).toContain('1 reçu, dont 10,00 DH de droit de timbre');
    expect(said(movements)).toContain('R-2027-00012');
    expect(said(movements)).toContain('+4 010,00 DH');
    expect(said(movements)).toContain('Fournitures de bureau');
    expect(said(movements)).toContain('−120,00 DH');
    expect(said(screen.getByRole('table', { name: 'Autres encaissements de la session' }))).toContain('Khadija Idrissi');
  });

  it('refuses taking out more than the drawer holds, then records the movement with its reason', async () => {
    const api = server({ 'POST /cash-sessions/cs1/float': { status: 201, body: { movement: { ...SHEET.movements[0], id: 'm3', kind: 'float_out', amount_minor: -100_000 }, expected_now_minor: 339_000 } } });
    const user = userEvent.setup();
    draw('/cash', CASHIER, PAGE);
    await user.click(await screen.findByRole('button', { name: 'Apport ou retrait' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Retrait' }));
    await user.type(within(dialog).getByLabelText(/Montant/), '5000');
    await user.click(within(dialog).getByRole('button', { name: 'Retrait' }));
    expect(said(dialog)).toContain('La caisse ne contient que 4 390,00 DH.');
    expect(said(dialog)).toContain('Indiquez le motif du mouvement.');
    expect(api.sent('POST', '/cash-sessions/cs1/float')).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText(/Montant/));
    await user.type(within(dialog).getByLabelText(/Montant/), '1000');
    await user.type(within(dialog).getByLabelText(/Motif/), 'Remise au responsable');
    await user.click(within(dialog).getByRole('button', { name: 'Retrait' }));
    await waitFor(() => expect(api.sent('POST', '/cash-sessions/cs1/float')).toHaveLength(1));
    expect(api.sent('POST', '/cash-sessions/cs1/float')[0]?.body).toEqual({ direction: 'out', amount_minor: 100_000, note: 'Remise au responsable' });
  });

  it('closes with the count: a difference must be explained, is confirmed, and its result stays on screen', async () => {
    let closed = false;
    const api = server({
      'GET /cash-sessions/current': () => ({ body: { session: closed ? null : SHEET } }),
      'POST /cash-sessions/cs1/close': () => {
        closed = true;
        return { body: CLOSED };
      },
    });
    const user = userEvent.setup();
    draw('/cash', CASHIER, PAGE);
    await user.click(await screen.findByRole('button', { name: 'Clôturer la caisse' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Compté/), '4340');
    expect(said(dialog)).toContain('Écart : il manque des espèces');
    expect(said(dialog)).toContain('−50,00 DH');
    await user.click(within(dialog).getByRole('button', { name: 'Clôturer la caisse' }));
    expect(said(dialog)).toContain('Le comptage diffère du montant attendu : expliquez l’écart.');
    expect(api.sent('POST', '/cash-sessions/cs1/close')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/Note de clôture/), 'Erreur de rendu de monnaie');
    await user.click(within(dialog).getByRole('button', { name: 'Clôturer la caisse' }));
    const question = await screen.findByText('Clôturer la caisse Caisse Maârif 1 ?');
    const confirmDialog = question.closest('[role="alertdialog"], [role="dialog"]') as HTMLElement;
    expect(said(confirmDialog)).toContain('Compté : 4 340,00 DH. Attendu : 4 390,00 DH. Écart : 50,00 DH (il manque des espèces).');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Clôturer la caisse' }));

    await waitFor(() => expect(api.sent('POST', '/cash-sessions/cs1/close')).toHaveLength(1));
    expect(api.sent('POST', '/cash-sessions/cs1/close')[0]?.body).toEqual({ counted_minor: 434_000, notes: 'Erreur de rendu de monnaie' });
    expect(await screen.findByText('Session de Caisse Maârif 1 clôturée')).toBeTruthy();
    expect(said()).toContain('il manque des espèces');
  });

  it('says the server rule in words when the drawer moved before closing', async () => {
    server({ 'POST /cash-sessions/cs1/close': rule('variance_needs_note', 'The count differs from the expected cash', { expected_minor: 449_000, counted_minor: 439_000, variance_minor: -10_000 }) });
    const user = userEvent.setup();
    draw('/cash', CASHIER, PAGE);
    await user.click(await screen.findByRole('button', { name: 'Clôturer la caisse' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Compté/), '4390');
    expect(said(dialog)).toContain('Écart : aucun écart');
    await user.click(within(dialog).getByRole('button', { name: 'Clôturer la caisse' }));
    const question = await screen.findByText('Clôturer la caisse Caisse Maârif 1 ?');
    await user.click(within(question.closest('[role="alertdialog"], [role="dialog"]') as HTMLElement).getByRole('button', { name: 'Clôturer la caisse' }));
    await waitFor(() => expect(said()).toContain("Le comptage (4 390,00 DH) diffère du montant attendu (4 490,00 DH) : expliquez l'écart de −100,00 DH."));
  });
});

describe('/cash — sessions and desks', () => {
  it('lists the sessions and opens the sheet of one', async () => {
    const api = server({ 'GET /cash-sessions/cs0': { body: { ...CLOSED, id: 'cs0', opened_by: 'u2', opened_by_name: 'Hamza Tazi' } } });
    const user = userEvent.setup();
    draw('/cash', CASHIER, PAGE);
    await user.click(await screen.findByRole('tab', { name: 'Mes sessions' }));
    const row = (await screen.findByText('il y a des espèces en trop')).closest('tr') as HTMLElement;
    expect(said(row)).toContain('+20,00 DH');
    expect(said(row)).not.toContain('Hamza Tazi');
    await user.click(row);
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('Note de clôture')).toBeTruthy();
    expect(said(drawer)).toContain('Erreur de rendu de monnaie');
    expect(api.sent('GET', '/cash-sessions/cs0')).toHaveLength(1);
    // A closed session offers nothing to do.
    expect(within(drawer).queryByRole('button', { name: 'Clôturer la caisse' })).toBeNull();
  });

  it('keeps desk management from a cashier', async () => {
    server();
    const user = userEvent.setup();
    draw('/cash', CASHIER, PAGE);
    await user.click(await screen.findByRole('tab', { name: 'Caisses' }));
    expect(await screen.findByText('Caisse Maârif 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouvelle caisse' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions pour/ })).toBeNull();
  });

  it('gives a supervisor every session with its cashier, and lets them add a desk', async () => {
    const api = server({ 'POST /cash-desks': { status: 201, body: { ...DESK, id: 'd3', name: 'Caisse accueil' } } });
    const user = userEvent.setup();
    draw('/cash', SUPERVISOR, PAGE);
    // No drawer of their own: the page starts on everyone's sessions.
    expect(screen.queryByRole('tab', { name: 'Ma caisse' })).toBeNull();
    expect(await screen.findByRole('tab', { name: 'Toutes les sessions' })).toBeTruthy();
    expect(said((await screen.findByText('il y a des espèces en trop')).closest('tr') as HTMLElement)).toContain('Hamza Tazi');

    await user.click(screen.getByRole('tab', { name: 'Caisses' }));
    await user.click(await screen.findByRole('button', { name: 'Nouvelle caisse' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(said(dialog)).toContain('Ce champ est obligatoire');
    await user.type(within(dialog).getByLabelText(/Nom de la caisse/), 'Caisse accueil');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(api.sent('POST', '/cash-desks')).toHaveLength(1));
    expect(api.sent('POST', '/cash-desks')[0]?.body).toEqual({ name: 'Caisse accueil', branch_id: 'b1' });
  });
});
