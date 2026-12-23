// @vitest-environment jsdom
// The departures screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/departures does: what the list shows, what the forms refuse and send, what the price
// grid and the stays do, and what a user without the right does not get to see.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { COMMON_DICTIONARY, I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import departuresModule from '../src/modules/departures';
import { pageLoaded } from './page-loaded';

// The shell finds every module on disk; these tests draw this module alone.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

vi.setConfig({ testTimeout: 30_000 });

// ── A server that answers like the real one ──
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

// ── The providers of the shell ──
const ALL: Permission[] = ['departures.read', 'departures.write', 'departures.costs', 'catalogue.read', 'bookings.read', 'bookings.write', 'rooming.read', 'visa.read', 'crm.read', 'payments.read'];

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false },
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

function open(path: string, permissions: Permission[] = ALL, lang: Lang = 'fr') {
  const router = createMemoryRouter(
    [
      ...guardRoutes(departuresModule.routes ?? []),
      { path: 'bookings/new', element: <p>NOUVEAU DOSSIER</p> },
      { path: 'bookings/:id', element: <p>FICHE DOSSIER</p> },
    ],
    { initialEntries: [path] },
  );
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, departuresModule.i18n ?? { fr: {} }]}>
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
const D1 = '11111111-1111-4111-8111-111111111111';
const ECO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CONF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const STAY_MED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const STAY_MAK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

const departureRow = {
  id: D1, branch_id: 'b1', kind: 'umrah', code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', title_ar: null, destination_country: 'SA', destination_label: 'Médine et La Mecque',
  season_label: 'Ramadan 1448', departs_on: '2027-02-10', returns_on: '2027-02-24', nights: 14, status: 'draft', capacity: 45, min_pax: 20, currency: 'MAD', deposit_percent: 30,
  balance_due_days_before: 21, cancellation_policy: [{ days_before: 30, percent: 25 }, { days_before: 7, percent: 100 }], saudi_company_id: null, nusuk_contract_id: null,
  visa_deadline: null, documents_deadline: '2027-01-20', description: null, inclusions: null, exclusions: null, meeting_point: null, notes: null, cancelled_at: null, cancel_reason: null,
  created_at: '2026-11-02T09:00:00.000Z', updated_at: '2026-11-02T09:00:00.000Z',
};
const summary = { pax_confirmed: 12, pax_option: 3, pax_quote: 2, beds_confirmed: 12, bookings_confirmed: 5, sold_minor: 21_600_000, paid_minor: 9_000_000, balance_minor: 12_600_000, bookings_cancelled: 0, to_refund_minor: 0, beds_option_held: 3, seats_left: 30 };

function listItem(over: Record<string, unknown> = {}) {
  return { ...departureRow, ...summary, price_from_minor: 1_650_000, tier_count: 2, ...over };
}

function stay(id: string, seq: number, city: string, hotel: string, checkIn: string, checkOut: string, over: Record<string, unknown> = {}) {
  return {
    id, departure_id: D1, tier_id: null, seq, city, hotel_id: `hotel-${seq}`, check_in: checkIn, check_out: checkOut, nights: (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000, meal_plan: 'BB', notes: null,
    tier_code: null, hotel_name: hotel, hotel_stars: 4, hotel_distance_m: 350, ...over,
  };
}

function detail(over: Record<string, unknown> = {}) {
  return {
    ...departureRow,
    saudi_company: null,
    nusuk_contract: null,
    tiers: [
      { id: ECO, departure_id: D1, code: 'ECO', name: 'Économique', description: null, sort_order: 1 },
      { id: CONF, departure_id: D1, code: 'CONF', name: 'Confort', description: null, sort_order: 2 },
    ],
    stays: [stay(STAY_MED, 1, 'Médine', 'Dar Al Taqwa Essai', '2027-02-10', '2027-02-15'), stay(STAY_MAK, 2, 'La Mecque', 'Ajyad Essai', '2027-02-16', '2027-02-24')],
    flights: [
      { id: 'f1', departure_id: D1, direction: 'outbound', seq: 1, airline_supplier_id: null, airline_name: 'Royal Air Maroc', flight_no: 'AT220', from_airport: 'CMN', to_airport: 'MED', departs_at: '2027-02-10T13:30:00.000Z', arrives_at: '2027-02-10T19:10:00.000Z', baggage: '2 × 23 kg', pnr: 'GRP7KQ', seats_blocked: 45, notes: null, airline_supplier_name: null },
    ],
    prices: [
      { id: 'p1', tier_id: ECO, pax_type: 'adult', occupancy: 4, price_minor: 1_650_000 },
      { id: 'p2', tier_id: ECO, pax_type: 'adult', occupancy: 2, price_minor: 1_950_000 },
      { id: 'p3', tier_id: ECO, pax_type: 'infant', occupancy: 0, price_minor: 300_000 },
    ],
    extras: [{ id: 'x1', departure_id: D1, service_catalog_id: null, name: 'Ziyara de Médine', price_minor: 35_000, cost_minor: 20_000, per: 'person', is_optional: true, sort_order: 1, service_code: null, service_kind: null }],
    inventory: [
      { id: 'i1', departure_id: D1, stay_id: STAY_MED, room_capacity: 4, rooms_count: 10, rooms_released: 0, release_date: null, cost_per_night_minor: 60_000, cost_currency: 'SAR', contract_id: null, notes: null, stay_seq: 1, stay_city: 'Médine', hotel_name: 'Dar Al Taqwa Essai', rooms_held: 10, beds_held: 40 },
    ],
    staff: [{ id: 's1', departure_id: D1, user_id: null, person_id: null, role: 'mourchid', full_name: 'Cheikh Idriss Tazi', phone: '+212600000001', notes: null, user_name: null, person_name: null, display_name: 'Cheikh Idriss Tazi' }],
    summary: { capacity: 45, ...summary },
    readiness: {
      can_open: true,
      complete: false,
      items: [
        { code: 'tiers', ok: true, blocking: true, message: 'At least one tier' },
        { code: 'prices', ok: true, blocking: true, message: 'At least one adult price' },
        { code: 'capacity', ok: true, blocking: true, message: 'Capacity set' },
        { code: 'prices_every_tier', ok: false, blocking: false, message: 'Every tier has an adult price' },
        { code: 'stays', ok: false, blocking: false, message: 'Every night has a stay' },
        { code: 'saudi_company', ok: false, blocking: false, message: 'Saudi company chosen' },
      ],
    },
    ...over,
  };
}

/** Answers GET /departures/:id with `current()`, and anything else through `more`. */
function serveDetail(current: () => unknown, more: Handler = () => undefined): Call[] {
  return serve((call) => {
    if (call.method === 'GET' && call.path === `/departures/${D1}`) return { body: current() };
    return more(call);
  });
}

const writes = (calls: Call[]): Call[] => calls.filter((call) => call.method !== 'GET');

// ── /departures ──
describe('departures list', () => {
  it('shows each departure with its status in words, its seats and the money, and filters through the endpoint', async () => {
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/departures') {
        return { body: { items: [listItem(), listItem({ id: 'd2', code: 'IST-MAI-27', title: 'Istanbul printemps', kind: 'organised_tour', status: 'open', seats_left: 0, beds_confirmed: 42 })], total: 2 } };
      }
      return undefined;
    });
    const { user } = open('/departures');

    expect(await screen.findByText('Omra Ramadan 2027')).toBeTruthy();
    expect(screen.getByText('2 départs')).toBeTruthy();
    const row = screen.getByText('Omra Ramadan 2027').closest('tr') as HTMLElement;
    expect(within(row).getByText('Brouillon')).toBeTruthy();
    expect(within(row).getByText('15 / 45')).toBeTruthy();
    expect(within(row).getByText('30 places libres')).toBeTruthy();
    expect(within(row).getByText('14 nuits')).toBeTruthy();
    expect(within(row).getByText('12 confirmés')).toBeTruthy();
    expect(screen.getByText('Complet')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Reste à encaisser' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nouveau départ' }).getAttribute('href')).toBe('/departures/new');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Statut' }), 'open');
    await waitFor(() => expect(calls.at(-1)?.query.get('status')).toBe('open'));
    expect(calls.at(-1)?.query.get('offset')).toBe('0');
    expect(calls.at(-1)?.query.get('limit')).toBe('25');
  });

  it('keeps the money and the creation button from those who may not use them', async () => {
    serve((call) => (call.path === '/departures' ? { body: { items: [listItem()], total: 1 } } : undefined));
    open('/departures', ['departures.read']);
    expect(await screen.findByText('Omra Ramadan 2027')).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Vendu' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Reste à encaisser' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Nouveau départ' })).toBeNull();
  });

  it('says so when there is nothing, when the server fails, and when the user has no right to the page', async () => {
    serve((call) => (call.path === '/departures' ? { body: { items: [], total: 0 } } : undefined));
    open('/departures');
    expect(await screen.findByText("Aucun départ pour l'instant")).toBeTruthy();
    cleanup();

    serve(() => refusal(500, 'internal', 'Boom'));
    open('/departures');
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeTruthy();
    cleanup();

    const calls = serve(() => undefined);
    open('/departures', ['bookings.read']);
    expect(await screen.findByText(/Accès refusé/)).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('speaks Arabic, right to left words included', async () => {
    serve((call) => (call.path === '/departures' ? { body: { items: [listItem()], total: 1 } } : undefined));
    open('/departures', ALL, 'ar');
    expect(await screen.findByText('Omra Ramadan 2027')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'الرحلات' })).toBeTruthy();
    expect(screen.getByText('رحلة واحدة')).toBeTruthy();
    expect(screen.getByText('14 ليلة')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'رحلة جديدة' })).toBeTruthy();
  });
});

// ── /departures/new ──
describe('new departure', () => {
  it('refuses a form that cannot be right, then sends exactly what the handler takes', async () => {
    const calls = serve((call) => {
      if (call.method === 'POST' && call.path === '/departures') return { body: detail({ code: 'OMRA-CHAABANE-27', title: 'Omra Chaâbane 2027' }) };
      if (call.method === 'GET' && call.path === `/departures/${D1}`) return { body: detail({ code: 'OMRA-CHAABANE-27', title: 'Omra Chaâbane 2027' }) };
      if (call.method === 'GET' && (call.path === '/suppliers' || call.path === '/supplier-contracts')) return { body: { items: [], total: 0 } };
      return undefined;
    });
    const { user, router } = open('/departures/new');
    await pageLoaded();

    await user.click(screen.getByRole('button', { name: 'Créer le départ' }));
    expect(screen.getAllByText('Ce champ est obligatoire').length).toBeGreaterThanOrEqual(4);
    expect(writes(calls)).toHaveLength(0);

    await user.type(screen.getByLabelText(/^Code/), 'omra-chaabane-27');
    await user.type(screen.getByLabelText(/^Titre\*?$/), 'Omra Chaâbane 2027');
    fireEvent.change(screen.getByLabelText(/^Départ/), { target: { value: '2027-01-20' } });
    fireEvent.change(screen.getByLabelText(/^Retour/), { target: { value: '2027-01-10' } });
    await user.click(screen.getByRole('button', { name: 'Créer le départ' }));
    expect(screen.getByText('Le retour est avant le départ.')).toBeTruthy();
    expect(writes(calls)).toHaveLength(0);

    fireEvent.change(screen.getByLabelText(/^Retour/), { target: { value: '2027-02-03' } });
    expect(screen.getByText('14 nuits')).toBeTruthy();
    await user.type(screen.getByLabelText(/^Capacité/), '45');
    await user.click(screen.getByRole('button', { name: 'Ajouter un palier' }));
    await user.type(screen.getByLabelText('Palier 1 : jours avant le départ'), '30');
    await user.type(screen.getByLabelText('Palier 1 : pourcentage retenu'), '25');
    await user.click(screen.getByRole('button', { name: 'Créer le départ' }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({
      kind: 'umrah', code: 'OMRA-CHAABANE-27', title: 'Omra Chaâbane 2027', title_ar: null, branch_id: null, destination_country: 'SA', destination_label: null, season_label: null,
      departs_on: '2027-01-20', returns_on: '2027-02-03', capacity: 45, min_pax: null, currency: 'MAD',
      deposit_percent: DEFAULT_AGENCY_SETTINGS.deposit_percent, balance_due_days_before: DEFAULT_AGENCY_SETTINGS.balance_due_days_before,
      cancellation_policy: [{ days_before: 30, percent: 25 }], saudi_company_id: null, nusuk_contract_id: null, visa_deadline: null, documents_deadline: null,
      description: null, inclusions: null, exclusions: null, meeting_point: null, notes: null,
    });
    await waitFor(() => expect(router.state.location.pathname).toBe(`/departures/${D1}`));
    expect(await screen.findByText('Le départ OMRA-CHAABANE-27 est créé')).toBeTruthy();
  });

  it('puts the refusals of the server into words', async () => {
    let answer: Answer = refusal(409, 'duplicate', 'A departure with this code already exists', { field: 'code' });
    serve((call) => {
      if (call.method === 'POST' && call.path === '/departures') return answer;
      return { body: { items: [], total: 0 } };
    });
    const { user } = open('/departures/new');
    await pageLoaded();
    await user.type(screen.getByLabelText(/^Code/), 'OMRA-1');
    await user.type(screen.getByLabelText(/^Titre\*?$/), 'Omra');
    fireEvent.change(screen.getByLabelText(/^Départ/), { target: { value: '2027-01-20' } });
    fireEvent.change(screen.getByLabelText(/^Retour/), { target: { value: '2027-02-03' } });
    await user.click(screen.getByRole('button', { name: 'Créer le départ' }));
    expect(await screen.findByText('Ce code est déjà utilisé.')).toBeTruthy();

    answer = refusal(422, 'branch_not_allowed', 'You do not work in this branch: you cannot file a departure under it.');
    await user.click(screen.getByRole('button', { name: 'Créer le départ' }));
    expect(await screen.findByText('Vous ne travaillez pas dans cette agence : vous ne pouvez pas y rattacher un départ.')).toBeTruthy();

    answer = refusal(400, 'validation', 'Invalid body', { issues: [{ path: 'code', message: 'A code is letters, digits, dot, dash, underscore or slash (40 at most)' }] });
    await user.click(screen.getByRole('button', { name: 'Créer le départ' }));
    expect(await screen.findByText('A code is letters, digits, dot, dash, underscore or slash (40 at most)')).toBeTruthy();
  });

  it('is closed to a user who may only read', async () => {
    serve(() => undefined);
    open('/departures/new', ['departures.read']);
    await pageLoaded();
    expect(await screen.findByText(/Accès refusé/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Créer le départ' })).toBeNull();
  });
});

// ── /departures/:id ──
describe('departure page: overview and status', () => {
  it('shows the checklist of the server in words and opens for sale after a confirmation', async () => {
    let current = detail();
    const calls = serveDetail(
      () => current,
      (call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/status`) {
          current = detail({ status: 'open' });
          return { body: current };
        }
        return undefined;
      },
    );
    const { user } = open(`/departures/${D1}`);

    expect(await screen.findByRole('heading', { level: 1, name: 'Omra Ramadan 2027' })).toBeTruthy();
    expect(screen.getByText('Au moins une formule est définie.')).toBeTruthy();
    expect(screen.getByText("Des nuits du voyage n'ont pas d'hébergement.")).toBeTruthy();
    expect(screen.getByText('Choisissez la société saoudienne de Omra.')).toBeTruthy();
    expect(screen.getByText('Le départ peut être ouvert ; quelques points restent conseillés.')).toBeTruthy();
    expect(screen.getByText('15 / 45')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Rooming' }).getAttribute('href')).toBe(`/rooming/${D1}`);
    expect(screen.getByRole('link', { name: 'Visas' }).getAttribute('href')).toBe(`/visa/${D1}`);
    // A draft has no travellers to write to yet.
    expect(screen.queryByRole('link', { name: 'Messages WhatsApp' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Ouvrir à la vente' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Ouvrir OMRA-RAM-27 à la vente ?')).toBeTruthy();
    expect(writes(calls)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Ouvrir à la vente' }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({ method: 'POST', path: `/departures/${D1}/status`, body: { to: 'open' } });
    expect(await screen.findByText('OMRA-RAM-27 est ouvert à la vente')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Clôturer les ventes' })).toBeTruthy();
  });

  it('says what is missing instead of asking the server to open a departure that is not ready', async () => {
    const calls = serveDetail(() =>
      detail({
        prices: [],
        readiness: { can_open: false, complete: false, items: [{ code: 'tiers', ok: true, blocking: true, message: '' }, { code: 'prices', ok: false, blocking: true, message: '' }, { code: 'capacity', ok: true, blocking: true, message: '' }] },
      }),
    );
    const { user, router } = open(`/departures/${D1}`);
    await user.click(await screen.findByRole('button', { name: 'Ouvrir à la vente' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText("Ce départ n'est pas prêt")).toBeTruthy();
    expect(within(dialog).getByText('Saisissez au moins un prix adulte.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Compléter' }));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=prices'));
    expect(writes(calls)).toHaveLength(0);
  });

  it('cancels only with a reason, and shows why the server refuses', async () => {
    const calls = serveDetail(
      () => detail({ status: 'open' }),
      (call) => (call.method === 'POST' && call.path.endsWith('/status') ? refusal(422, 'has_confirmed_bookings', '5 confirmed file(s) travel on this departure. Cancel them first.', { bookings: 5 }) : undefined),
    );
    const { user } = open(`/departures/${D1}`);
    await screen.findByRole('button', { name: 'Annuler le départ' });
    // Once on sale, the page leads to the prepared WhatsApp messages of the departure.
    expect(screen.getByRole('link', { name: 'Messages WhatsApp' }).getAttribute('href')).toBe(`/messages/whatsapp/departure/${D1}?kind=meeting_invitation`);
    await user.click(screen.getByRole('button', { name: 'Annuler le départ' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le départ' }));
    expect(within(dialog).getByText('Indiquez le motif de l’annulation.')).toBeTruthy();
    expect(writes(calls)).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^Motif de l'annulation/), 'Vols annulés');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le départ' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ to: 'cancelled', reason: 'Vols annulés' });
    expect(await within(dialog).findByText('Des dossiers confirmés (5) voyagent sur ce départ. Annulez-les d’abord.')).toBeTruthy();
  });

  it('offers no action to a user who may only read, and no link to modules closed to them', async () => {
    serveDetail(() => detail());
    open(`/departures/${D1}`, ['departures.read']);
    expect(await screen.findByRole('heading', { level: 1, name: 'Omra Ramadan 2027' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ouvrir à la vente' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuler le départ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Rooming' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Visas' })).toBeNull();
    expect(screen.queryByText('Vendu')).toBeNull();
  });

  it('duplicates to a new code and date, and sends only what changed when the departure is edited', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/duplicate`) return { body: detail({ code: 'OMRA-MOULOUD-27' }) };
        if (call.method === 'PATCH' && call.path === `/departures/${D1}`) return { body: detail({ capacity: 50 }) };
        return { body: { items: [], total: 0 } };
      },
    );
    const { user } = open(`/departures/${D1}`);

    await user.click(await screen.findByRole('button', { name: 'Modifier' }));
    const form = await screen.findByRole('form', { name: 'Modifier le départ' });
    const capacity = within(form).getByLabelText(/^Capacité/);
    await user.clear(capacity);
    await user.type(capacity, '50');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({ method: 'PATCH', path: `/departures/${D1}`, body: { capacity: 50 } });
    expect(Object.keys(writes(calls)[0]?.body as object)).toEqual(['capacity']);

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Dupliquer' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Code du nouveau départ/), 'omra-mouloud-27');
    fireEvent.change(within(dialog).getByLabelText(/^Nouvelle date de départ/), { target: { value: '2027-08-10' } });
    await user.click(within(dialog).getByRole('button', { name: 'Créer la copie' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[1]).toMatchObject({ path: `/departures/${D1}/duplicate`, body: { code: 'OMRA-MOULOUD-27', departs_on: '2027-08-10' } });
  });

  it('says when the departure does not exist', async () => {
    serve(() => refusal(404, 'not_found', 'Departure not found'));
    open(`/departures/${D1}`);
    expect(await screen.findByText('Départ introuvable')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Retour aux départs' }).getAttribute('href')).toBe('/departures');
  });
});

describe('departure page: price grid', () => {
  const cell = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;

  it('is typed like a sheet and saves the whole grid in one request', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => (call.method === 'PUT' && call.path === `/departures/${D1}/prices` ? { body: { departure_id: D1, currency: 'MAD', occupancies: [1, 2, 3, 4, 5, 6], pax_types: [], tiers: [] } } : undefined),
    );
    const { user } = open(`/departures/${D1}?tab=prices`);

    expect(await screen.findByRole('table', { name: /Grille de prix du départ OMRA-RAM-27/ })).toBeTruthy();
    expect(cell('ECO · Adulte · Quadruple · 4 lits').value).toBe('16 500,00');
    expect(cell('ECO · Adulte · Double · 2 lits').value).toBe('19 500,00');
    expect(cell('ECO · Bébé').value).toBe('3 000,00');
    expect(cell('CONF · Adulte · Quadruple · 4 lits').value).toBe('');
    expect(screen.getByText('Aucun prix adulte')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enregistrer la grille' })).toHaveProperty('disabled', true);

    // Arrows and Enter move between cells: down the column, then along the line.
    const start = cell('ECO · Adulte · Quadruple · 4 lits');
    await user.click(start);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(cell('ECO · Enfant avec lit · Quadruple · 4 lits'));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(cell('CONF · Adulte · Quadruple · 4 lits'));
    await user.keyboard('18500{ArrowRight}');
    expect(document.activeElement).toBe(cell('CONF · Adulte · Triple · 3 lits'));
    await user.keyboard('19800{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(cell('ECO · Adulte · Triple · 3 lits'));
    await user.keyboard('17 500,50');

    // What is not an amount is refused before anything is sent.
    await user.click(cell('CONF · Enfant sans lit'));
    await user.keyboard('abc');
    await user.click(screen.getByRole('button', { name: 'Enregistrer la grille' }));
    expect(await screen.findByText("1 case n'est pas un montant. Corrigez-la avant d'enregistrer.")).toBeTruthy();
    expect(document.activeElement).toBe(cell('CONF · Enfant sans lit'));
    expect(writes(calls)).toHaveLength(0);

    // Escape gives the cell its saved value back; emptying a price stops selling it.
    await user.keyboard('{Escape}');
    expect(cell('CONF · Enfant sans lit').value).toBe('');
    await user.clear(cell('ECO · Bébé'));
    expect(screen.getByText(/4 prix modifiés, non enregistrés\./)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Enregistrer la grille' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const sent = (writes(calls)[0]?.body as { cells: { tier_id: string; pax_type: string; occupancy: number; price_minor: number }[] }).cells;
    expect([...sent].sort((a, b) => a.price_minor - b.price_minor)).toEqual([
      { tier_id: ECO, pax_type: 'adult', occupancy: 4, price_minor: 1_650_000 },
      { tier_id: ECO, pax_type: 'adult', occupancy: 3, price_minor: 1_750_050 },
      { tier_id: CONF, pax_type: 'adult', occupancy: 4, price_minor: 1_850_000 },
      { tier_id: ECO, pax_type: 'adult', occupancy: 2, price_minor: 1_950_000 },
      { tier_id: CONF, pax_type: 'adult', occupancy: 3, price_minor: 1_980_000 },
    ]);
    expect(await screen.findByText('Grille de prix enregistrée')).toBeTruthy();
    expect(await screen.findByText(/Tous les prix sont enregistrés\./)).toBeTruthy();
  });

  it('takes a block pasted from a spreadsheet and asks before unsaved prices are left behind', async () => {
    serveDetail(() => detail());
    const { user, router } = open(`/departures/${D1}?tab=prices`);
    await screen.findByRole('table', { name: /Grille de prix/ });

    await user.click(cell('CONF · Adulte · Quadruple · 4 lits'));
    await user.paste('21000\t22000\t23500\n15000\t16000');
    expect(cell('CONF · Adulte · Quadruple · 4 lits').value).toBe('21000');
    expect(cell('CONF · Adulte · Triple · 3 lits').value).toBe('22000');
    expect(cell('CONF · Adulte · Double · 2 lits').value).toBe('23500');
    expect(cell('CONF · Enfant avec lit · Quadruple · 4 lits').value).toBe('15000');
    expect(cell('CONF · Enfant avec lit · Triple · 3 lits').value).toBe('16000');
    expect(screen.queryByText('Aucun prix adulte')).toBeNull();

    await user.click(screen.getByRole('tab', { name: /Séjours/ }));
    const question = await screen.findByRole('alertdialog');
    expect(within(question).getByText('Modifications non enregistrées')).toBeTruthy();
    await user.click(within(question).getByRole('button', { name: 'Rester' }));
    expect(router.state.location.search).toBe('?tab=prices');
    expect(cell('CONF · Adulte · Triple · 3 lits').value).toBe('22000');
  });

  it('is read only for a user who may not write, and on a departure that is over', async () => {
    serveDetail(() => detail());
    open(`/departures/${D1}?tab=prices`, ['departures.read']);
    const grid = await screen.findByRole('table', { name: /Grille de prix/ });
    expect(within(grid).queryByRole('textbox')).toBeNull();
    expect(within(grid).getByText(/16 500,00/)).toBeTruthy();
    expect(within(grid).getAllByText('Non vendu').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Enregistrer la grille' })).toBeNull();
    cleanup();

    serveDetail(() => detail({ status: 'completed' }));
    open(`/departures/${D1}?tab=prices`);
    const closed = await screen.findByRole('table', { name: /Grille de prix/ });
    expect(within(closed).queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Ce départ est terminé : il ne peut plus être modifié.')).toBeTruthy();
  });

  it('sends to the tiers when there is none yet', async () => {
    serveDetail(() => detail({ tiers: [], prices: [] }));
    const { user, router } = open(`/departures/${D1}?tab=prices`);
    await user.click(await screen.findByRole('button', { name: 'Aller aux formules' }));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=tiers'));
  });
});

describe('departure page: stays', () => {
  it('shows the stays in order, the nights without a hotel, and reorders through the endpoint', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => (call.method === 'POST' && call.path === `/departures/${D1}/stays/reorder` ? { body: { items: [] } } : undefined),
    );
    const { user } = open(`/departures/${D1}?tab=stays`);

    await screen.findByRole('button', { name: 'Ajouter un séjour' });
    const order = [...document.querySelectorAll('.departures-stay__title')].map((node) => node.textContent ?? '');
    expect(order).toHaveLength(2);
    expect(order[0]).toContain('Dar Al Taqwa Essai');
    expect(order[1]).toContain('Ajyad Essai');
    // Médine ends on the 15th and La Mecque starts on the 16th: one night has no hotel, for each tier.
    expect(screen.getAllByText('1 nuit sans hébergement')).toHaveLength(2);
    expect(screen.getAllByText('Sans hébergement')).toHaveLength(2);
    expect(screen.getByText('à 350 m', { selector: '.departures-stay:first-child span' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Descendre le séjour Dar Al Taqwa Essai · Médine' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ ids: [STAY_MAK, STAY_MED] });
    expect(screen.getByRole('button', { name: 'Monter le séjour Dar Al Taqwa Essai · Médine' })).toHaveProperty('disabled', true);
  });

  it('refuses a stay that ends before it starts, sends the stay, and words the overlap the server finds', async () => {
    let answer: Answer = refusal(422, 'stay_overlap', 'These nights overlap the stay in Médine (2027-02-10 to 2027-02-15).', { stay_id: STAY_MED, check_in: '2027-02-10', check_out: '2027-02-15' });
    const calls = serveDetail(
      () => detail(),
      (call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/stays`) return answer;
        if (call.path === '/hotels') return { body: { items: [{ id: 'h9', name: 'Anwar Al Madinah Essai', city: 'Médine', stars: 5, distance_m: 150 }], total: 1 } };
        return undefined;
      },
    );
    const { user } = open(`/departures/${D1}?tab=stays`);
    await user.click(await screen.findByRole('button', { name: 'Ajouter un séjour' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText(/^Ville/), 'Médine');
    fireEvent.change(within(dialog).getByLabelText(/^Arrivée/), { target: { value: '2027-02-15' } });
    fireEvent.change(within(dialog).getByLabelText(/^Départ de l’hôtel/), { target: { value: '2027-02-14' } });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByText('Un séjour dure au moins une nuit.')).toBeTruthy();
    expect(writes(calls)).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/^Arrivée/), { target: { value: '2027-02-14' } });
    fireEvent.change(within(dialog).getByLabelText(/^Départ de l’hôtel/), { target: { value: '2027-02-16' } });
    await user.selectOptions(within(dialog).getByLabelText(/^Formule/), ECO);
    await user.selectOptions(within(dialog).getByLabelText(/^Pension/), 'HB');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ tier_id: ECO, hotel_id: null, city: 'Médine', check_in: '2027-02-14', check_out: '2027-02-16', meal_plan: 'HB', notes: null });
    expect(await within(dialog).findByText(/Ces nuits chevauchent un autre séjour des mêmes voyageurs \(du 10 fév\. 2027 au 15 fév\. 2027\)\./)).toBeTruthy();

    answer = { body: stay('new', 3, 'Médine', '', '2027-02-14', '2027-02-16') };
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('leaves the stays as they are for a user who may only read', async () => {
    serveDetail(() => detail());
    open(`/departures/${D1}?tab=stays`, ['departures.read']);
    expect(await screen.findByText('Dar Al Taqwa Essai')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un séjour' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Descendre le séjour/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Supprimer le séjour/ })).toBeNull();
  });
});

describe('departure page: tiers, flights, extras, rooms, staff', () => {
  it('adds a tier and words the refusal when a tier in use is deleted', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/tiers`) return { body: { id: 't3', departure_id: D1, code: 'VIP', name: 'VIP', description: null, sort_order: 3 } };
        if (call.method === 'DELETE') return refusal(422, 'tier_in_use', '3 booking file(s) use the tier ECO: it cannot be deleted.', { bookings: 3 });
        return undefined;
      },
    );
    const { user } = open(`/departures/${D1}?tab=tiers`);
    await user.click(await screen.findByRole('button', { name: 'Ajouter une formule' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Code/), 'eco');
    await user.type(within(dialog).getByLabelText(/^Nom/), 'Autre');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByText('Une autre formule porte déjà ce code.')).toBeTruthy();
    await user.clear(within(dialog).getByLabelText(/^Code/));
    await user.type(within(dialog).getByLabelText(/^Code/), 'vip');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ code: 'VIP', name: 'Autre', description: null });

    await user.click(await screen.findByRole('button', { name: 'Supprimer la formule ECO' }));
    const question = await screen.findByRole('alertdialog');
    await user.click(within(question).getByRole('button', { name: 'Supprimer' }));
    expect(await within(question).findByText('Des dossiers (3) utilisent cette formule : elle ne peut pas être supprimée.')).toBeTruthy();
    expect(writes(calls)[1]).toMatchObject({ method: 'DELETE', path: `/departures/${D1}/tiers/${ECO}` });
  });

  it('lists the flights at the airport clock and sends a new flight as instants', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/flights`) return { body: {} };
        if (call.path === '/suppliers') return { body: { items: [], total: 0 } };
        return undefined;
      },
    );
    const { user } = open(`/departures/${D1}?tab=flights`);
    // Landing at 19:10 UTC is 22:10 on the clock of Médine. Casablanca is one hour ahead of UTC, and on UTC
    // during Ramadan: the zone table of the browser decides which of the two 13:30 UTC is.
    expect(await screen.findByText('10 fév. 2027 22:10')).toBeTruthy();
    expect(screen.getByText(/^10 fév\. 2027 1[34]:30$/)).toBeTruthy();
    expect(screen.getByText('2 × 23 kg')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Ajouter un vol' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByRole('radio', { name: 'Retour' }) as HTMLInputElement).checked).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getAllByText("Indiquez l'aéroport (2 caractères au moins).")).toHaveLength(2);
    expect(writes(calls)).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^De/), 'jed');
    await user.type(within(dialog).getByLabelText(/^Vers/), 'cmn');
    await user.type(within(dialog).getByLabelText(/^N° de vol/), 'at221');
    fireEvent.change(within(dialog).getByLabelText(/^Décollage/), { target: { value: '2027-02-24T10:00' } });
    // 06:00 in Casablanca is before 10:00 in Jeddah, whatever the clocks say.
    fireEvent.change(within(dialog).getByLabelText(/^Atterrissage/), { target: { value: '2027-02-24T06:00' } });
    await user.type(within(dialog).getByLabelText(/^Bagages/), '2 x 23 kg');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByText("Le vol atterrit avant d'avoir décollé.")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText(/^Atterrissage/), { target: { value: '2027-02-24T14:15' } });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({
      direction: 'return', airline_supplier_id: null, airline_name: null, flight_no: 'AT221', from_airport: 'jed', to_airport: 'cmn',
      // 10:00 in Jeddah is 07:00 UTC; 14:15 in Casablanca is 13:15 UTC, or 14:15 UTC during Ramadan.
      departs_at: '2027-02-24T07:00:00.000Z', arrives_at: expect.stringMatching(/^2027-02-24T1[34]:15:00\.000Z$/),
      baggage: '2 x 23 kg', pnr: null, seats_blocked: null, notes: null,
    });
  });

  it('shows and sends the cost of an extra only to those who may see costs', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => (call.method === 'PATCH' ? { body: {} } : call.path === '/services' ? { body: { items: [], total: 0 } } : undefined),
    );
    const { user } = open(`/departures/${D1}?tab=extras`);
    expect(await screen.findByText('Ziyara de Médine')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Coût' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Modifier Ziyara de Médine' }));
    const dialog = await screen.findByRole('dialog');
    const cost = within(dialog).getByLabelText(/^Coût/);
    await user.clear(cost);
    await user.type(cost, '250');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ service_catalog_id: null, name: 'Ziyara de Médine', price_minor: 35_000, per: 'person', is_optional: true, cost_minor: 25_000 });
    cleanup();

    // The same screen for a user without departures.costs: the server leaves the cost out, and so does the screen.
    const withoutCost = detail();
    withoutCost.extras = withoutCost.extras.map(({ cost_minor: _cost, ...rest }) => rest) as typeof withoutCost.extras;
    const quiet = serveDetail(
      () => withoutCost,
      (call) => (call.method === 'PATCH' ? { body: {} } : undefined),
    );
    const second = open(`/departures/${D1}?tab=extras`, ['departures.read', 'departures.write']);
    expect(await screen.findByText('Ziyara de Médine')).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Coût' })).toBeNull();
    await second.user.click(screen.getByRole('button', { name: 'Modifier Ziyara de Médine' }));
    const plain = await screen.findByRole('dialog');
    expect(within(plain).queryByLabelText(/^Coût/)).toBeNull();
    await second.user.click(within(plain).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(quiet)).toHaveLength(1));
    expect(writes(quiet)[0]?.body).toEqual({ service_catalog_id: null, name: 'Ziyara de Médine', price_minor: 35_000, per: 'person', is_optional: true });
  });

  it('saves the rooms of every stay in one request, with costs only for those who may see them', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => (call.method === 'PUT' && call.path === `/departures/${D1}/inventory` ? { body: { items: [] } } : undefined),
    );
    const { user } = open(`/departures/${D1}?tab=inventory`);
    const held = (await screen.findByRole('textbox', { name: 'Dar Al Taqwa Essai · Quadruple · Chambres réservées' })) as HTMLInputElement;
    expect(held.value).toBe('10');
    expect(screen.getByText('40 lits tenus pour ce séjour')).toBeTruthy();
    expect(screen.getByText('Il manque 5 lits pour les 45 places')).toBeTruthy();
    expect(screen.getAllByRole('columnheader', { name: 'Coût par nuit' }).length).toBe(2);

    await user.type(screen.getByRole('textbox', { name: 'Dar Al Taqwa Essai · Double · Chambres réservées' }), '3');
    expect(screen.getByText('Assez pour les 45 places')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Dar Al Taqwa Essai · Quadruple · Chambres rendues' }), '12');
    expect(screen.getByText('Plus de chambres rendues que de chambres réservées.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enregistrer les chambres' }));
    expect(writes(calls)).toHaveLength(0);
    expect(screen.getByText('Corrigez la ligne Quadruple de Dar Al Taqwa Essai avant d’enregistrer.')).toBeTruthy();

    await user.clear(screen.getByRole('textbox', { name: 'Dar Al Taqwa Essai · Quadruple · Chambres rendues' }));
    await user.type(screen.getByRole('textbox', { name: 'Dar Al Taqwa Essai · Quadruple · Chambres rendues' }), '1');
    await user.click(screen.getByRole('button', { name: 'Enregistrer les chambres' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({
      items: [
        { stay_id: STAY_MED, room_capacity: 2, rooms_count: 3, rooms_released: 0, release_date: null, cost_per_night_minor: null, cost_currency: 'SAR' },
        { stay_id: STAY_MED, room_capacity: 4, rooms_count: 10, rooms_released: 1, release_date: null, cost_per_night_minor: 60_000, cost_currency: 'SAR' },
      ],
    });
    cleanup();

    const withoutCost = detail();
    withoutCost.inventory = withoutCost.inventory.map(({ cost_per_night_minor: _cost, cost_currency: _currency, ...rest }) => rest) as typeof withoutCost.inventory;
    const quiet = serveDetail(
      () => withoutCost,
      (call) => (call.method === 'PUT' ? { body: { items: [] } } : undefined),
    );
    const second = open(`/departures/${D1}?tab=inventory`, ['departures.read', 'departures.write']);
    await second.user.type(await screen.findByRole('textbox', { name: 'Ajyad Essai · Quadruple · Chambres réservées' }), '11');
    expect(screen.queryByRole('columnheader', { name: 'Coût par nuit' })).toBeNull();
    await second.user.click(screen.getByRole('button', { name: 'Enregistrer les chambres' }));
    await waitFor(() => expect(writes(quiet)).toHaveLength(1));
    expect(writes(quiet)[0]?.body).toEqual({
      items: [
        { stay_id: STAY_MED, room_capacity: 4, rooms_count: 10, rooms_released: 0, release_date: null },
        { stay_id: STAY_MAK, room_capacity: 4, rooms_count: 11, rooms_released: 0, release_date: null },
      ],
    });
  });

  it('names the staff and adds a group leader by name', async () => {
    const calls = serveDetail(
      () => detail(),
      (call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/staff`) return refusal(422, 'already_assigned', 'This person already has this role on the departure.');
        if (call.path === '/users/directory') return { body: { items: [{ id: 'u1', full_name: 'Salma Bennani', branch_id: 'b1', is_active: true }], total: 1 } };
        return undefined;
      },
    );
    const { user } = open(`/departures/${D1}?tab=staff`);
    expect(await screen.findByText('Cheikh Idriss Tazi')).toBeTruthy();
    expect(screen.getByText('Mourchid')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Ajouter un accompagnateur' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText(/^Rôle/) as HTMLSelectElement).value).toBe('group_leader');
    await user.click(within(dialog).getByRole('radio', { name: 'Nom seulement' }));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByText('Ce champ est obligatoire')).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Nom complet/), 'Hassan El Idrissi');
    await user.type(within(dialog).getByLabelText(/^Téléphone/), '+212 600 000 002');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ role: 'group_leader', user_id: null, person_id: null, full_name: 'Hassan El Idrissi', phone: '+212 600 000 002', notes: null });
    expect(await within(dialog).findByText('Cette personne a déjà ce rôle sur le départ.')).toBeTruthy();
  });
});

describe('departure page: files', () => {
  const booking = { id: 'bk1', ref: 'BV-2027-00042', kind: 'umrah', status: 'confirmed', currency: 'MAD', total_minor: 3_300_000, created_at: '2026-12-01T10:00:00.000Z', option_expires_at: null, customer_name: 'Youssef Amrani', customer_phone: '+212600000003', sales_user_name: 'Salma Bennani', pax_count: 2, paid_minor: 1_000_000, balance_minor: 2_300_000 };

  it('lists the files of the departure through the bookings API and links to them', async () => {
    const calls = serveDetail(
      () => detail({ status: 'open' }),
      (call) => (call.method === 'GET' && call.path === '/bookings' ? { body: { items: [booking], total: 1 } } : undefined),
    );
    const { user } = open(`/departures/${D1}?tab=files`);
    const link = await screen.findByRole('link', { name: 'BV-2027-00042' });
    expect(link.getAttribute('href')).toBe('/bookings/bk1');
    expect(screen.getByText('Youssef Amrani')).toBeTruthy();
    expect(within(link.closest('tr') as HTMLElement).getByText('Confirmée')).toBeTruthy();
    const asked = calls.find((call) => call.path === '/bookings');
    expect(asked?.query.get('departure_id')).toBe(D1);
    expect(screen.getByRole('link', { name: 'Nouveau dossier' }).getAttribute('href')).toBe(`/bookings/new?departure_id=${D1}`);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Statut' }), 'option');
    await waitFor(() => expect(calls.at(-1)?.query.get('status')).toBe('option'));
  });

  it('offers a new file only on an open departure, to those who may create one, and says when files are closed to the user', async () => {
    serveDetail(
      () => detail(),
      (call) => (call.path === '/bookings' ? { body: { items: [], total: 0 } } : undefined),
    );
    open(`/departures/${D1}?tab=files`);
    expect(await screen.findByText('Aucun dossier sur ce départ')).toBeTruthy();
    expect(screen.getByText('De nouveaux dossiers ne peuvent être créés que sur un départ ouvert à la vente.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Nouveau dossier' })).toBeNull();
    cleanup();

    const calls = serveDetail(() => detail({ status: 'open' }));
    open(`/departures/${D1}?tab=files`, ['departures.read']);
    expect(await screen.findByText("Vous n'avez pas accès aux dossiers de réservation.")).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Nouveau dossier' })).toBeNull();
    expect(calls.some((call) => call.path === '/bookings')).toBe(false);
  });
});

// ── Texts ──
describe('departures texts', () => {
  const folder = join(__dirname, '../src/modules/departures');
  const sources = [...readdirSync(folder), ...readdirSync(join(folder, 'tabs')).map((name) => `tabs/${name}`)]
    .filter((name) => /\.tsx?$/.test(name) && name !== 'i18n.ts')
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');
  const dictionaries = departuresModule.i18n ?? { fr: {} };
  const known = (lang: Lang, key: string): boolean => {
    const own = dictionaries[lang] ?? {};
    const common = COMMON_DICTIONARY[lang] ?? {};
    return [own, common].some((words) => key in words || `${key}#other` in words);
  };

  it('has every text the screens ask for, in the three languages', () => {
    const literal = [...sources.matchAll(/\bt\(\s*'([a-z_]+\.[A-Za-z0-9_.]+)'/g)].map((match) => match[1] as string);
    // Keys built from a closed list: every member is spelled out here so a missing one is caught.
    const built = [
      ...['overview', 'tiers', 'stays', 'flights', 'prices', 'extras', 'inventory', 'staff', 'files'].map((tab) => `departures.tab.${tab}`),
      ...['open', 'reopen', 'closed', 'departed', 'completed', 'cancelled'].flatMap((move) => [`departures.status_action.${move}`, ...['title', 'message', 'confirm', 'done'].map((part) => `departures.move.${move}.${part}`)]),
      ...['draft', 'open', 'closed', 'departed', 'completed', 'cancelled'].map((status) => `departures.status_card.${status}`),
      ...['tiers', 'prices', 'capacity', 'prices_every_tier', 'stays', 'flights', 'inventory', 'saudi_company', 'nusuk_contract', 'visa_deadline'].flatMap((code) => [`departures.readiness.${code}.ok`, `departures.readiness.${code}.missing`]),
      ...['ok', 'blocking', 'advice'].map((state) => `departures.readiness.state.${state}`),
      ...['person', 'booking', 'room'].map((per) => `departures.extras.per.${per}`),
      ...['outbound', 'internal', 'return'].map((direction) => `departures.flights.direction.${direction}`),
      ...['group_leader', 'mourchid', 'guide', 'doctor', 'assistant'].map((role) => `departures.staff.role.${role}`),
      ...['user', 'person', 'name'].flatMap((identity) => [`departures.staff.identity.${identity}`, `departures.staff.source.${identity}`]),
      'departures.error.stay_outside_trip_dates',
      'departures.error.flight_outside_trip_dates',
      'departures.nav',
    ];
    // Every rule code the departures endpoints answer with has its sentence.
    const codes = [
      'departure_locked', 'not_ready', 'too_early', 'reason_required', 'has_confirmed_bookings', 'has_bookings', 'departure_in_use', 'capacity_below_sold', 'bad_dates', 'min_pax_over_capacity',
      'deadline_after_departure', 'bad_cancellation_policy', 'branch_not_allowed', 'umrah_only', 'not_saudi_company', 'not_nusuk_contract', 'contract_other_company', 'supplier_archived',
      'stay_outside_trip', 'stay_overlap', 'hotel_archived', 'bad_order', 'stay_in_use', 'tier_in_use', 'bad_times', 'flight_outside_trip', 'bad_occupancy', 'duplicate_cell', 'service_archived',
      'duplicate_line', 'released_over_count', 'staff_needs_identity', 'already_assigned', 'user_inactive', 'bad_status', 'duplicate',
    ].map((code) => `error.${code}`);

    const missing: string[] = [];
    for (const key of new Set([...literal, ...built, ...codes])) {
      for (const lang of ['fr', 'ar', 'en'] as const) if (!known(lang, key)) missing.push(`${lang}: ${key}`);
    }
    expect(missing).toEqual([]);
  });

  it('declares the same keys in French, Arabic and English, and writes Arabic in Arabic', () => {
    const fr = Object.keys(dictionaries.fr ?? {}).filter((key) => !key.includes('#'));
    expect(Object.keys(dictionaries.ar ?? {}).filter((key) => !key.includes('#')).sort()).toEqual([...fr].sort());
    expect(Object.keys(dictionaries.en ?? {}).filter((key) => !key.includes('#')).sort()).toEqual([...fr].sort());
    const notArabic = Object.entries(dictionaries.ar ?? {}).filter(([, text]) => !/[؀-ۿ]/.test(text));
    expect(notArabic).toEqual([]);
  });

  it('leaves no placeholder, console call or dead text in the module', () => {
    expect(sources).not.toMatch(/console\.|TODO|FIXME|coming soon|bientôt disponible/i);
  });
});
