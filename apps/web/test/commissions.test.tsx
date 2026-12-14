// @vitest-environment jsdom
// The commissions screen, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/commissions does: what is due by beneficiary and paying it, the lines and their totals,
// the statements (pay, void, detail), the rules (create, delete), and what a reader does not get to touch.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { COMMON_DICTIONARY, I18nProvider, KitProvider, todayIso, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import commissionsModule from '../src/modules/commissions';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));
vi.setConfig({ testTimeout: 30_000 });
// jsdom draws no layout: the picker's list scrolls its active choice into view.
if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

// ── A server that answers like the real one ──
interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  idempotencyKey: string | null;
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
      const call: Call = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace(/^\/api/, ''),
        query: url.searchParams,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        idempotencyKey: new Headers(init?.headers).get('idempotency-key'),
      };
      calls.push(call);
      const answer = handler(call) ?? refusal(404, 'not_found', `Nothing at ${call.method} ${call.path}`);
      return new Response(JSON.stringify(answer?.body ?? null), { status: answer?.status ?? 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return calls;
}

const posts = (calls: Call[], path: string) => calls.filter((call) => call.method === 'POST' && call.path === path);

// ── The providers of the shell ──
const MANAGER: Permission[] = ['commissions.read', 'commissions.manage'];

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'nadia.chraibi@example.test', full_name: 'Nadia Chraibi', locale: 'fr', branch_id: 'b1', must_change_password: false },
      agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
      permissions,
      branch_ids: null,
      branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
      server_time: '2026-12-13T10:00:00.000Z',
    },
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function open(path: string, permissions: Permission[] = MANAGER, lang: Lang = 'fr') {
  const router = createMemoryRouter(guardRoutes(commissionsModule.routes ?? []), { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, commissionsModule.i18n ?? { fr: {} }]}>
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

// ── Rows as the server answers them ──
const P1 = 'a1111111-1111-4111-8111-111111111111';
const U1 = 'a2222222-2222-4222-8222-222222222222';
const S1 = 'a3333333-3333-4333-8333-333333333333';
const E1 = 'e1111111-1111-4111-8111-111111111111';
const E2 = 'e2222222-2222-4222-8222-222222222222';
const E3 = 'e3333333-3333-4333-8333-333333333333';
const ST1 = 'f1111111-1111-4111-8111-111111111111';
const ST2 = 'f2222222-2222-4222-8222-222222222222';
const R1 = 'b1111111-1111-4111-8111-111111111111';

function entry(id: string, booking: string, earner: { partner_id?: string; user_id?: string; supplier_id?: string; name: string }, amount: number, over: Record<string, unknown> = {}) {
  return {
    id, booking_id: `bk-${booking}`, direction: earner.supplier_id ? 'receivable' : 'payable', partner_id: earner.partner_id ?? null, user_id: earner.user_id ?? null, supplier_id: earner.supplier_id ?? null,
    rule_id: R1, basis: 'percent_of_sale', basis_minor: amount * 20, rate_bp: 500, amount_minor: amount, status: 'earned', earned_at: '2026-12-01T09:00:00.000Z', settlement_id: null,
    is_deduction: false, notes: null, created_at: '2026-11-20T09:00:00.000Z', updated_at: '2026-12-01T09:00:00.000Z', booking_ref: `BK-26-${booking}`, booking_kind: 'umrah',
    booking_status: 'confirmed', currency: 'MAD', departure_id: null, departure_code: 'OMRA-RAJ-27', travel_start: '2027-01-15', customer_name: 'Rachid Fassi',
    partner_name: earner.partner_id ? earner.name : null, user_name: earner.user_id ? earner.name : null, supplier_name: earner.supplier_id ? earner.name : null, earner_name: earner.name,
    rule_name: 'Agents Omra 5 %', settlement_number: null, settlement_status: null, ...over,
  };
}

const NOUR = { partner_id: P1, name: 'Agence Nour Tanger' };
const HAMZA = { user_id: U1, name: 'Hamza Berrada' };
const RAWDAT = { supplier_id: S1, name: 'Rawdat Essai Umrah Co' };
// What GET /commission-entries/due answers: one line per beneficiary, direction and currency, added up by the server.
const dueLine = (earner: { partner_id?: string; user_id?: string; supplier_id?: string; name: string }, files: number, entries: number, earned: number, deductions = 0, currency = 'MAD') => ({
  earner_kind: earner.partner_id ? 'partner' : earner.user_id ? 'user' : 'supplier',
  earner_id: earner.partner_id ?? earner.user_id ?? earner.supplier_id,
  earner_name: earner.name,
  direction: earner.supplier_id ? 'receivable' : 'payable',
  currency,
  files,
  entries,
  earned_minor: earned,
  deductions_minor: deductions,
  due_minor: earned - deductions,
});
const DUE = {
  items: [dueLine(NOUR, 3, 2, 200000, 20000), dueLine(HAMZA, 1, 1, 30000), dueLine(RAWDAT, 1, 1, 80000)],
  total: 3,
  totals: [
    { direction: 'payable', currency: 'MAD', beneficiaries: 2, due_minor: 210000 },
    { direction: 'receivable', currency: 'MAD', beneficiaries: 1, due_minor: 80000 },
  ],
};
const NOTHING_DUE = { items: [], total: 0, totals: [] };

function settlement(id: string, number: string, earner: { partner_id?: string; user_id?: string; supplier_id?: string; name: string }, status: 'draft' | 'paid' | 'void', over: Record<string, unknown> = {}) {
  return {
    id, number, direction: earner.supplier_id ? 'receivable' : 'payable', partner_id: earner.partner_id ?? null, user_id: earner.user_id ?? null, supplier_id: earner.supplier_id ?? null,
    period_from: null, period_to: null, total_minor: 180000, status, paid_on: null, method: null, reference: null, paid_by: null, cash_session_id: null, expense_id: null,
    created_by: 'u1', notes: null, voided_at: null, voided_by: null, void_reason: null, created_at: '2026-12-12T09:00:00.000Z',
    earner_kind: earner.partner_id ? 'partner' : earner.user_id ? 'user' : 'supplier', earner_name: earner.name, earner_phone: null, earner_city: 'Tanger', partner_kind: earner.partner_id ? 'agent' : null,
    created_by_name: 'Nadia Chraibi', paid_by_name: null, voided_by_name: null, cash_desk_name: null, currency: 'MAD', entries_count: 3, earned_minor: 200000, deductions_minor: 20000, ...over,
  };
}

function rule(over: Record<string, unknown> = {}) {
  return {
    id: R1, name: 'Agents Omra 5 %', direction: 'payable', partner_id: P1, user_id: null, supplier_id: null, booking_kind: 'umrah', departure_id: null, line_kind: null, basis: 'percent_of_sale',
    rate_bp: 500, fixed_minor: null, priority: 10, valid_from: '2026-01-01', valid_to: null, is_active: true, partner_name: 'Agence Nour Tanger', user_name: null, supplier_name: null,
    departure_code: null, departure_title: null, ...over,
  };
}

describe('commissions due by beneficiary', () => {
  it('lists what the server added up by beneficiary, draws up the statement of one line and pays it with one key', async () => {
    let refuseCash = true;
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/commission-entries/due') return { body: DUE };
      if (call.method === 'POST' && call.path === '/commission-settlements') return { body: settlement(ST1, 'COM-2026-0001', NOUR, 'draft') };
      if (call.method === 'POST' && call.path === `/commission-settlements/${ST1}/pay`) {
        if (refuseCash) {
          refuseCash = false;
          return refusal(422, 'not_enough_cash', 'The drawer does not hold that much cash', { drawer_minor: 50000, requested_minor: 180000 });
        }
        return { body: settlement(ST1, 'COM-2026-0001', NOUR, 'paid', { method: 'transfer', paid_on: todayIso() }) };
      }
      return undefined;
    });
    const { user } = open('/commissions');

    const table = await screen.findByRole('table', { name: 'Net à régler par bénéficiaire' });
    const rows = within(table).getAllByRole('row');
    expect(rows.some((row) => /Agence Nour Tanger/.test(row.textContent ?? '') && /1\s800,00/.test(row.textContent ?? ''))).toBe(true);
    expect(within(table).getByText('Hamza Berrada')).toBeTruthy();
    expect(within(table).getByRole('button', { name: 'Établir le relevé et encaisser' })).toBeTruthy();
    // The totals are the server's, over every line with something due: nothing is added up in the browser.
    expect(screen.getByText('Total à verser')).toBeTruthy();
    expect(screen.getByText('Total à recevoir')).toBeTruthy();
    expect(screen.getByText('2 bénéficiaires')).toBeTruthy();
    expect(screen.getByText('1 bénéficiaire')).toBeTruthy();
    expect(document.body.textContent ?? '').toMatch(/2\s100,00/);
    // One request for the tab, by pages; the lines themselves are not fetched.
    const asked = calls.filter((call) => call.method === 'GET' && call.path === '/commission-entries/due');
    expect(asked).toHaveLength(1);
    expect([asked[0]?.query.get('limit'), asked[0]?.query.get('offset'), asked[0]?.query.get('q')]).toEqual(['50', '0', null]);
    expect(calls.some((call) => call.path === '/commission-entries')).toBe(false);

    const nour = rows.find((row) => /Agence Nour Tanger/.test(row.textContent ?? '')) as HTMLElement;
    await user.click(within(nour).getByRole('button', { name: 'Établir le relevé et payer' }));
    await waitFor(() => expect(posts(calls, '/commission-settlements')).toHaveLength(1));
    const drawn = posts(calls, '/commission-settlements')[0];
    // The statement is asked for by beneficiary and currency: the server takes every commission of that line.
    expect(drawn?.body).toEqual({ direction: 'payable', partner_id: P1, currency: 'MAD' });
    expect(drawn?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText('Relevé COM-2026-0001 établi')).toBeTruthy();

    const dialog = await screen.findByRole('dialog', { name: 'Payer le relevé COM-2026-0001' });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(within(dialog).getByText('Ce champ est obligatoire')).toBeTruthy();
    expect(posts(calls, `/commission-settlements/${ST1}/pay`)).toHaveLength(0);

    await user.selectOptions(within(dialog).getByLabelText(/Mode de paiement/), 'cash');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(await within(dialog).findByText('La caisse ne contient que 500,00 en espèces.')).toBeTruthy();

    await user.selectOptions(within(dialog).getByLabelText(/Mode de paiement/), 'transfer');
    await user.type(within(dialog).getByLabelText(/Référence/), 'VIR-778');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(await screen.findByText('Relevé COM-2026-0001 payé')).toBeTruthy();
    const paid = posts(calls, `/commission-settlements/${ST1}/pay`);
    expect(paid.map((call) => call.body)).toEqual([
      { method: 'cash', paid_on: todayIso() },
      { method: 'transfer', paid_on: todayIso(), reference: 'VIR-778' },
    ]);
    expect(paid[0]?.idempotencyKey).toBeTruthy();
    expect(paid[1]?.idempotencyKey).toBe(paid[0]?.idempotencyKey);
  });

  it('says so when nothing is due', async () => {
    serve((call) => (call.path === '/commission-entries/due' ? { body: NOTHING_DUE } : undefined));
    open('/commissions');
    expect(await screen.findByText('Rien à régler')).toBeTruthy();
  });

  it('searches a beneficiary on the server, reads the next page there, and leaves a line owed back or without commissions alone', async () => {
    const owedBack = dueLine(HAMZA, 2, 1, 10000, 40000);
    const onlyDeductions = dueLine(RAWDAT, 1, 0, 0, 5000);
    const euros = dueLine(NOUR, 1, 1, 90000, 0, 'EUR');
    const calls = serve((call) => {
      if (call.method === 'POST' && call.path === '/commission-settlements') return { body: settlement(ST2, 'COM-2026-0002', NOUR, 'draft', { currency: 'EUR', total_minor: 90000 }) };
      if (call.method !== 'GET' || call.path !== '/commission-entries/due') return undefined;
      if (call.query.get('q') === 'nour') return { body: { items: [dueLine(NOUR, 3, 2, 200000, 20000), euros], total: 2, totals: [] } };
      if (call.query.get('offset') === '50') return { body: { items: [onlyDeductions], total: 51, totals: DUE.totals } };
      return { body: { items: [owedBack], total: 51, totals: DUE.totals } };
    });
    const { user } = open('/commissions');
    const table = await screen.findByRole('table', { name: 'Net à régler par bénéficiaire' });
    // More to take back than earned: the line waits, with no button.
    expect(within(table).getByText('Plus à reprendre que d’acquis : attendre de nouvelles commissions')).toBeTruthy();
    expect(within(table).queryByRole('button', { name: /Établir le relevé/ })).toBeNull();
    expect(screen.getByText('1–50 sur 51')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await within(table).findByText('Seulement des reprises : rien à régler')).toBeTruthy();
    expect(calls.at(-1)?.query.get('offset')).toBe('50');

    // A search starts again from the first page; the same beneficiary has one line per currency, each with its statement.
    await user.type(screen.getByRole('searchbox'), 'nour');
    await waitFor(() => expect(within(table).getAllByText('Agence Nour Tanger')).toHaveLength(2));
    const searched = calls.filter((call) => call.query.get('q') === 'nour');
    expect(searched.at(-1)?.query.get('offset')).toBe('0');
    const euroRow = within(table).getAllByRole('row').find((row) => /900,00/.test(row.textContent ?? '')) as HTMLElement;
    await user.click(within(euroRow).getByRole('button', { name: 'Établir le relevé et payer' }));
    await waitFor(() => expect(posts(calls, '/commission-settlements')).toHaveLength(1));
    expect(posts(calls, '/commission-settlements')[0]?.body).toEqual({ direction: 'payable', partner_id: P1, currency: 'EUR' });
    cleanup();

    // A search that finds nobody keeps the list in place and says so, instead of "nothing due".
    serve((call) => (call.path === '/commission-entries/due' ? { body: call.query.get('q') === 'zz' ? NOTHING_DUE : DUE } : undefined));
    const again = open('/commissions');
    await screen.findByText('Hamza Berrada');
    await again.user.type(screen.getByRole('searchbox'), 'zz');
    expect(await screen.findByText('Aucun résultat ne correspond')).toBeTruthy();
    expect(screen.queryByText('Rien à régler')).toBeNull();
  });
});

describe('commission lines', () => {
  it('filters through the endpoint and shows the totals the server sums', async () => {
    const calls = serve((call) => {
      if (call.path === '/commission-entries') {
        return {
          body: {
            items: [entry(E1, '0101', NOUR, 150000), entry(E3, '0103', NOUR, 20000, { is_deduction: true, rule_name: null })],
            total: 2,
            totals: [
              { currency: 'MAD', direction: 'payable', status: 'earned', is_deduction: false, count: 1, amount_minor: 150000 },
              { currency: 'MAD', direction: 'payable', status: 'earned', is_deduction: true, count: 1, amount_minor: 20000 },
            ],
          },
        };
      }
      return undefined;
    });
    const { user } = open('/commissions?tab=entries');
    expect(await screen.findByText('BK-26-0101')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Lignes de commission' })).getAllByText('À reprendre').length).toBe(1);
    expect(screen.getByRole('table', { name: 'Totaux du filtre' })).toBeTruthy();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Statut' }), 'settled');
    await waitFor(() => expect(calls.some((call) => call.path === '/commission-entries' && call.query.get('status') === 'settled')).toBe(true));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type de ligne' }), 'only');
    await waitFor(() => expect(calls.some((call) => call.path === '/commission-entries' && call.query.get('deductions') === 'true')).toBe(true));
  });
});

describe('commission statements', () => {
  const list = [
    settlement(ST1, 'COM-2026-0002', RAWDAT, 'draft', { total_minor: 80000, earned_minor: 80000, deductions_minor: 0 }),
    settlement(ST2, 'COM-2026-0001', NOUR, 'paid', { method: 'cash', paid_on: '2026-12-10', paid_by_name: 'Nadia Chraibi', cash_desk_name: 'Caisse Maârif' }),
  ];

  it('receives a supplier statement without cash, voids a paid one with a reason and shows a statement’s lines', async () => {
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/commission-settlements') return { body: { items: list, total: 2 } };
      if (call.method === 'GET' && call.path === `/commission-settlements/${ST2}`) return { body: { ...list[1], entries: [entry(E1, '0101', NOUR, 150000), entry(E2, '0102', NOUR, 50000)] } };
      if (call.method === 'POST' && call.path === `/commission-settlements/${ST2}/void`) return { body: { ...list[1], status: 'void', currency: null } };
      return undefined;
    });
    const { user } = open('/commissions?tab=settlements');
    await screen.findByText('COM-2026-0002');

    await user.click(screen.getByRole('button', { name: 'Encaisser' }));
    const pay = await screen.findByRole('dialog', { name: 'Encaisser le relevé COM-2026-0002' });
    const methods = within(within(pay).getByLabelText(/Mode de paiement/)).getAllByRole('option').map((option) => option.textContent);
    expect(methods).not.toContain('Espèces');
    expect(methods).toContain('Virement');
    await user.click(within(pay).getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const paidRow = screen.getAllByRole('row').find((row) => /COM-2026-0001/.test(row.textContent ?? '')) as HTMLElement;
    expect(within(paidRow).queryByRole('button', { name: 'Payer' })).toBeNull();
    await user.click(within(paidRow).getByRole('button', { name: 'Annuler' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/un retrait en espèces est remis en caisse/)).toBeTruthy();
    await user.click(within(confirm).getByRole('button', { name: 'Annuler le relevé' }));
    expect(within(confirm).getByText('Trois caractères au moins')).toBeTruthy();
    expect(posts(calls, `/commission-settlements/${ST2}/void`)).toHaveLength(0);
    await user.type(within(confirm).getByLabelText(/Motif/), 'Payé deux fois par erreur');
    await user.click(within(confirm).getByRole('button', { name: 'Annuler le relevé' }));
    expect(await screen.findByText('Relevé COM-2026-0001 annulé')).toBeTruthy();
    expect(posts(calls, `/commission-settlements/${ST2}/void`)[0]?.body).toEqual({ reason: 'Payé deux fois par erreur' });

    await user.click(within(screen.getAllByRole('row').find((row) => /COM-2026-0001/.test(row.textContent ?? '')) as HTMLElement).getByText('COM-2026-0001'));
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('BK-26-0102')).toBeTruthy();
    expect(within(drawer).getByText('Caisse Maârif')).toBeTruthy();
  });
});

describe('commission rules', () => {
  it('creates a partner rule with its rate in basis points, only once the form is complete', async () => {
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/commission-rules') return { body: { items: [rule()], total: 1 } };
      if (call.method === 'GET' && call.path === '/partners') return { body: { items: [{ id: P1, name: 'Agence Nour Tanger', kind: 'agent', city: 'Tanger' }], total: 1 } };
      if (call.method === 'POST' && call.path === '/commission-rules') return { body: rule({ id: 'b2222222-2222-4222-8222-222222222222', name: 'Sous-agents Tanger', rate_bp: 250 }) };
      return undefined;
    });
    const { user } = open('/commissions?tab=rules');
    expect(await screen.findByText('Agents Omra 5 %')).toBeTruthy();
    expect(screen.getByText(/du prix de vente/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Nouvelle règle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle règle' });
    await user.clear(within(dialog).getByLabelText(/Taux/));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getAllByText('Ce champ est obligatoire')).toHaveLength(2);
    expect(within(dialog).getByText('Un pourcentage entre 0 et 100, deux décimales au plus')).toBeTruthy();
    expect(posts(calls, '/commission-rules')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^Nom/), 'Sous-agents Tanger');
    await user.click(within(dialog).getByRole('combobox', { name: /^Partenaire/ }));
    await user.click(await screen.findByRole('option', { name: /Agence Nour Tanger/ }));
    await user.type(within(dialog).getByLabelText(/Taux/), '2,5');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Règle « Sous-agents Tanger » créée')).toBeTruthy();
    expect(posts(calls, '/commission-rules')[0]?.body).toEqual({
      name: 'Sous-agents Tanger', direction: 'payable', partner_id: P1, user_id: null, supplier_id: null, booking_kind: null, departure_id: null, line_kind: null,
      basis: 'percent_of_sale', rate_bp: 250, fixed_minor: null, priority: 0, valid_from: null, valid_to: null, is_active: true,
    });
  });

  it('switches off a rule that already produced commissions instead of deleting it', async () => {
    serve((call) => {
      if (call.method === 'GET' && call.path === '/commission-rules') return { body: { items: [rule()], total: 1 } };
      if (call.method === 'DELETE' && call.path === `/commission-rules/${R1}`) return { body: { ok: true, deleted: false, deactivated: true } };
      return undefined;
    });
    const { user } = open('/commissions?tab=rules');
    await user.click(await screen.findByRole('button', { name: 'Supprimer la règle « Agents Omra 5 % »' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('Règle « Agents Omra 5 % » désactivée : elle a déjà produit des commissions')).toBeTruthy();
  });
});

describe('commission partners', () => {
  const nour = { id: P1, kind: 'reseller_agency', name: 'Agence Nour Tanger', phone: '+212539000000', city: 'Tanger', default_rate_bp: 500, default_fixed_minor: null, notes: null, is_active: true, person_name: null, organisation_name: null, user_name: null };

  it('records a partner with a default rate, refuses a twin name under the field and archives one', async () => {
    let twin = true;
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/partners') return { body: { items: [nour], total: 1 } };
      if (call.method === 'POST' && call.path === '/partners') {
        if (twin) {
          twin = false;
          return refusal(422, 'duplicate_partner', 'An active partner of this kind already has this name', { partner_id: P1 });
        }
        return { body: { ...nour, id: 'a4444444-4444-4444-8444-444444444444', kind: 'mandoub', name: 'Si Driss Amrani', default_rate_bp: 300 } };
      }
      if (call.method === 'POST' && call.path === `/partners/${P1}/archive`) return { body: { ...nour, is_active: false } };
      return undefined;
    });
    const { user } = open('/commissions?tab=partners');
    expect(await screen.findByText('Agence Nour Tanger')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Nouveau partenaire' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouveau partenaire' });
    await user.selectOptions(within(dialog).getByLabelText(/Type de partenaire/), 'mandoub');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Si Driss Amrani');
    await user.selectOptions(within(dialog).getByLabelText(/Commission par défaut/), 'rate');
    await user.type(within(dialog).getByLabelText(/Taux/), '3');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Un partenaire actif de ce type porte déjà ce nom.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Partenaire « Si Driss Amrani » créé')).toBeTruthy();
    expect(posts(calls, '/partners')[1]?.body).toEqual({ kind: 'mandoub', name: 'Si Driss Amrani', phone: null, city: null, default_rate_bp: 300, default_fixed_minor: null, notes: null });

    await user.click(screen.getByRole('button', { name: 'Archiver « Agence Nour Tanger »' }));
    expect(await screen.findByText('Partenaire « Agence Nour Tanger » archivé')).toBeTruthy();
    expect(posts(calls, `/partners/${P1}/archive`)).toHaveLength(1);
  });
});

describe('commissions for a reader', () => {
  it('shows everything but no button that changes anything, and refuses the page without the right', async () => {
    serve((call) => {
      if (call.path === '/commission-entries/due') return { body: DUE };
      if (call.path === '/commission-rules') return { body: { items: [rule()], total: 1 } };
      return undefined;
    });
    const { user } = open('/commissions', ['commissions.read']);
    await screen.findByText('Hamza Berrada');
    expect(screen.queryByRole('button', { name: /Établir le relevé/ })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Règles' }));
    await screen.findByText('Agents Omra 5 %');
    expect(screen.queryByRole('button', { name: 'Nouvelle règle' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Supprimer la règle/ })).toBeNull();
    cleanup();

    const calls = serve(() => undefined);
    open('/commissions', ['bookings.read']);
    expect(await screen.findByText(/Accès refusé/)).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('speaks Arabic', async () => {
    serve((call) => (call.path === '/commission-entries/due' ? { body: DUE } : undefined));
    open('/commissions', MANAGER, 'ar');
    expect(await screen.findByRole('table', { name: 'الصافي للتسوية حسب المستفيد' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'إعداد الكشف والدفع' }).length).toBe(2);
  });
});

describe('commissions texts', () => {
  const folder = join(__dirname, '../src/modules/commissions');
  const sources = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');
  const dictionaries = commissionsModule.i18n ?? {};
  const known = (lang: Lang, key: string): boolean => {
    const own = dictionaries[lang] ?? {};
    const common = COMMON_DICTIONARY[lang] ?? {};
    return [own, common].some((words) => key in words || `${key}#other` in words);
  };

  it('has every text the screens ask for, in the three languages, and a sentence for every rule code', () => {
    const literal = [...sources.matchAll(/\bt\(\s*'([a-z_]+\.[A-Za-z0-9_.]+)'/g)].map((match) => match[1] as string);
    const built = [
      ...['payable', 'receivable'].map((value) => `commissions.direction.${value}`),
      ...['partner', 'user', 'supplier'].map((value) => `commissions.earner.${value}`),
      ...['partner', 'user', 'any', 'supplier'].flatMap((value) => [`commissions.earner_kind.${value}`, `commissions.earner_kind_hint.${value}`]),
      ...['cash', 'cheque', 'transfer', 'card', 'offset'].flatMap((value) => [`commissions.method.${value}`, `commissions.pay.method_hint.${value}`]),
      ...['pending', 'earned', 'settled', 'cancelled'].map((value) => `commissions.status.${value}`),
      ...['draft', 'paid', 'void'].map((value) => `commissions.settlement_status.${value}`),
      ...['percent_of_sale', 'percent_of_margin', 'fixed_per_pax', 'fixed_per_booking'].map((value) => `commissions.value.${value}`),
      ...['other_earner', 'deduction', 'already_in_a_settlement', 'not_earned'].map((reason) => `commissions.rule_text.entry_not_settleable.${reason}`),
      ...['none', 'rate', 'fixed'].map((value) => `commissions.partners.default_kind.${value}`),
    ];
    const codes = [
      'duplicate_partner', 'rule_earner', 'rule_basis', 'rule_validity', 'rule_scope', 'earner_mismatch', 'nothing_to_settle', 'negative_total', 'mixed_currencies', 'entry_not_settleable',
      'bad_status', 'zero_total', 'cash_not_supported', 'currency_mismatch', 'no_open_session', 'session_closed', 'not_enough_cash',
    ].map((code) => `commissions.rule_text.${code}`);
    const missing: string[] = [];
    for (const key of new Set([...literal, ...built, ...codes])) {
      for (const lang of ['fr', 'ar', 'en'] as const) if (!known(lang, key)) missing.push(`${lang}: ${key}`);
    }
    expect(missing).toEqual([]);
  });

  it('declares the same keys in French, Arabic and English, and writes Arabic in Arabic', () => {
    const fr = Object.keys(dictionaries.fr ?? {});
    expect(Object.keys(dictionaries.ar ?? {}).sort()).toEqual([...fr].sort());
    expect(Object.keys(dictionaries.en ?? {}).sort()).toEqual([...fr].sort());
    expect(Object.entries(dictionaries.ar ?? {}).filter(([, text]) => !/[؀-ۿ]/.test(text))).toEqual([]);
  });

  it('leaves no placeholder, console call or dead text in the module', () => {
    expect(sources).not.toMatch(/console\.|TODO|FIXME|coming soon|bientôt disponible/i);
  });
});
