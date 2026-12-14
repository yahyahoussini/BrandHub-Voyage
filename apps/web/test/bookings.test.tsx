// @vitest-environment jsdom
// The sales screens drawn inside the providers the shell uses, against a made-up server that answers with the shapes
// of apps/server/src/modules/bookings (and of the crm, departures, catalogue and money modules the screens read).
import type { ReactNode } from 'react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue } from '../src/core/auth';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import BookingPage from '../src/modules/bookings/BookingPage';
import BookingsPage from '../src/modules/bookings/BookingsPage';
import NewBookingPage from '../src/modules/bookings/NewBookingPage';
import { dictionaries } from '../src/modules/bookings/i18n';
import type { BookingAccount, BookingFile, BookingListItem, DepartureDetail, FileDocument, FileLine, FileTraveller, Person, PricePreview, TicketListItem } from '../src/modules/bookings/types';

// The shell's registry loads every module of the application: these tests only need this one.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

// jsdom draws nothing, so it has no scrolling: the search lists call this on the highlighted line.
Element.prototype.scrollIntoView = () => undefined;

// ── the helper: a made-up server, a session, the providers ──
interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}
type Reply = { status?: number; body: unknown };
type Answer = Reply | ((call: Call) => Reply);

/** Answers by "METHOD /path" and remembers every call. An address nobody planned answers 404. */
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

const rule = (code: string, message: string, details?: unknown): Reply => ({ status: 422, body: { error: { code, message, details } } });

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

const DICTIONARIES = [SHELL_DICTIONARY, dictionaries];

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

/** What the page says, with the unbreakable spaces of amounts turned into plain ones. */
const said = (element: HTMLElement = document.body) => (element.textContent ?? '').replace(/[  ]/g, ' ');

/** Every dictionary key written in the module's sources (t('bookings.…')): the texts the screens ask for. */
function usedKeys(): string[] {
  const sources = import.meta.glob('../src/modules/bookings/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const keys = new Set<string>();
  for (const [file, text] of Object.entries(sources)) {
    if (file.includes('/texts/')) continue;
    for (const match of text.matchAll(/['"`](bookings\.[a-z0-9_.]+[a-z0-9_])['"`]/g)) keys.add(match[1] as string);
  }
  // 'bookings.read', 'bookings.write'… are permissions, written the same way.
  for (const permission of ['read', 'write', 'confirm', 'cancel', 'discount']) keys.delete(`bookings.${permission}`);
  return [...keys];
}

async function pick(user: ReturnType<typeof userEvent.setup>, box: HTMLElement, typed: string, option: RegExp) {
  await user.click(box);
  await user.type(box, typed);
  await user.click(await screen.findByRole('option', { name: option }));
}

// ── fixtures (fictional people and trips) ──
const SELLER: Permission[] = ['bookings.read', 'bookings.write', 'bookings.confirm', 'bookings.discount', 'crm.read', 'crm.write', 'catalogue.read', 'departures.read', 'payments.read'];

const person = (id: string, first: string, last: string, more: Partial<Person> = {}): Person => ({
  id,
  civility: null,
  sex: null,
  first_name: first,
  last_name: last,
  first_name_ar: null,
  last_name_ar: null,
  birth_date: null,
  nationality: 'MAR',
  cin: null,
  phone: null,
  city: 'Casablanca',
  ...more,
});

const PERSONS: Person[] = [
  person('p1', 'Youssef', 'El Amrani', { civility: 'M', sex: 'M', birth_date: '1980-05-12', cin: 'BE123456', phone: '+212661000001' }),
  person('p2', 'Khadija', 'Tazi', { civility: 'MME', sex: 'F', birth_date: '1985-09-03', cin: 'BK654321', phone: '+212661000002' }),
  person('p3', 'Inès', 'El Amrani', { civility: 'ENF', sex: 'F', birth_date: '2020-01-15' }),
];

const DEPARTURE: DepartureDetail = {
  id: 'dep1',
  kind: 'umrah',
  code: 'OMR-2703',
  title: 'Omra Chaâbane 2027',
  title_ar: 'عمرة شعبان 2027',
  status: 'open',
  destination_label: 'La Mecque – Médine',
  departs_on: '2027-03-01',
  returns_on: '2027-03-15',
  nights: 14,
  capacity: 45,
  currency: 'MAD',
  deposit_percent: 30,
  balance_due_days_before: 21,
  tiers: [{ id: 't1', code: 'ECO', name: 'Économique', description: null, sort_order: 1 }],
  prices: [
    { tier_id: 't1', occupancy: 2, pax_type: 'adult', price_minor: 1_950_000 },
    { tier_id: 't1', occupancy: 3, pax_type: 'adult', price_minor: 1_850_000 },
    { tier_id: 't1', occupancy: 2, pax_type: 'child_with_bed', price_minor: 1_500_000 },
    { tier_id: 't1', occupancy: 0, pax_type: 'infant', price_minor: 300_000 },
  ],
  extras: [
    { id: 'x1', name: 'Assurance voyage', price_minor: 25_000, per: 'person', is_optional: false, sort_order: 1 },
    { id: 'x2', name: 'Ziyara Taïf', price_minor: 40_000, per: 'person', is_optional: true, sort_order: 2 },
  ],
  summary: { capacity: 45, seats_left: 12 },
};

const PREVIEW: PricePreview = {
  departure: { id: 'dep1', code: 'OMR-2703', title: 'Omra Chaâbane 2027', status: 'open', departs_on: '2027-03-01', returns_on: '2027-03-15', currency: 'MAD' },
  sellable: true,
  travellers: [
    { index: 0, pax_type: 'adult', occupancy: 2, tier_id: 't1', tier_code: 'ECO', tier_name: 'Économique', price_minor: 1_950_000, not_sold: false },
    { index: 1, pax_type: 'adult', occupancy: 2, tier_id: 't1', tier_code: 'ECO', tier_name: 'Économique', price_minor: 1_950_000, not_sold: false },
  ],
  extras: [{ departure_extra_id: 'x1', name: 'Assurance voyage', per: 'person', quantity: 2, unit_price_minor: 25_000, total_minor: 50_000 }],
  not_sold: false,
  travellers_total_minor: 3_900_000,
  extras_total_minor: 50_000,
  total_minor: 3_950_000,
  deposit_percent: 30,
  balance_due_days_before: 21,
  deposit_minor: 1_185_000,
  balance_minor: 2_765_000,
  balance_due_on: '2027-02-08',
  payment_plan: [
    { seq: 1, label: 'Acompte', due_on: '2027-01-05', amount_minor: 1_185_000 },
    { seq: 2, label: 'Solde avant départ', due_on: '2027-02-08', amount_minor: 2_765_000 },
  ],
  seats: { capacity: 45, taken: 44, left: 1, needed: 2, enough: false },
};

const FILE: BookingFile = {
  id: 'b1',
  branch_id: 'b1',
  ref: 'DOS-27-0042',
  kind: 'umrah',
  status: 'quote',
  departure_id: 'dep1',
  tier_id: 't1',
  customer_person_id: 'p1',
  organisation_id: null,
  partner_id: null,
  sales_user_id: 'u1',
  lead_id: null,
  currency: 'MAD',
  total_minor: 3_950_000,
  discount_minor: 0,
  discount_reason: null,
  quote_valid_until: '2027-01-12',
  option_expires_at: null,
  confirmed_at: null,
  cancelled_at: null,
  cancel_reason: null,
  cancellation_fee_minor: 0,
  travel_start: '2027-03-01',
  travel_end: '2027-03-15',
  destination_label: 'La Mecque – Médine',
  source: null,
  notes: null,
  internal_notes: null,
  version: 1,
  created_at: '2027-01-05T10:00:00.000Z',
  updated_at: '2027-01-05T10:00:00.000Z',
  is_departure_sale: true,
  customer: { ...(PERSONS[0] as Person), whatsapp: null, email: null, address: null, city: 'Casablanca' },
  organisation: null,
  departure: {
    id: 'dep1',
    kind: 'umrah',
    code: 'OMR-2703',
    title: 'Omra Chaâbane 2027',
    title_ar: 'عمرة شعبان 2027',
    status: 'open',
    destination_label: 'La Mecque – Médine',
    departs_on: '2027-03-01',
    returns_on: '2027-03-15',
    nights: 14,
    capacity: 45,
    currency: 'MAD',
    deposit_percent: 30,
    balance_due_days_before: 21,
    cancellation_policy: [
      { days_before: 30, percent: 25 },
      { days_before: 7, percent: 100 },
    ],
    days_before: 55,
  },
  tier: { id: 't1', code: 'ECO', name: 'Économique' },
  partner: null,
  sales_user: { id: 'u1', full_name: 'Salma Bennani' },
  branch: { id: 'b1', code: 'CAS', name: 'Casablanca Maârif' },
  travellers: [],
  lines: [],
  extras: [],
  tickets: [],
  documents: [],
  balance: { total_minor: 3_950_000, paid_minor: 0, pending_instrument_minor: 0, refunded_minor: 0, balance_minor: 3_950_000, overdue_minor: 0, overdue_since: null },
  totals: { sale_minor: 3_950_000, penalties_minor: 0, discount_minor: 0, total_minor: 3_950_000 },
  cancellation: { days_before: 55, percent: 0, base_minor: 3_950_000, fee_minor: 0, max_fee_minor: 0 },
  warnings: [],
};

afterEach(() => {
  cleanup();
});

const routes = (
  <>
    <Route path="/bookings/new" element={<NewBookingPage />} />
    <Route path="/bookings/:id" element={<p>FICHE DU DOSSIER</p>} />
  </>
);

function departureServer(extra: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    'GET /departures': { body: { items: [{ ...DEPARTURE, seats_left: 12, price_from_minor: 1_850_000, tier_count: 1 }], total: 1 } },
    'GET /departures/dep1': { body: DEPARTURE },
    'GET /persons': (call) => {
      const q = (call.query.get('q') ?? '').toLowerCase();
      const items = PERSONS.filter((p) => `${p.first_name} ${p.last_name}`.toLowerCase().includes(q));
      return { body: { items, total: items.length } };
    },
    'POST /bookings/price-preview': (call) => {
      const body = call.body as { travellers: unknown[] };
      return { body: { ...PREVIEW, travellers: PREVIEW.travellers.slice(0, body.travellers.length) } };
    },
    'POST /bookings': { status: 201, body: FILE },
    ...extra,
  });
}

describe('/bookings/new — a sale on a departure', () => {
  it('walks the steps, shows the server price and plan, and creates the quote with one idempotency key', async () => {
    const server = departureServer();
    const user = userEvent.setup();
    draw('/bookings/new', SELLER, routes);

    // Step 1: nothing chosen → refused in words, nothing sent.
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Choisissez le type de vente.')).toBeTruthy();
    expect(server.calls).toHaveLength(0);

    await user.click(screen.getByRole('radio', { name: /^Omra/ }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Choisissez le départ.')).toBeTruthy();

    await pick(user, screen.getByRole('combobox', { name: 'Départ' }), 'omra', /OMR-2703/);
    expect(server.sent('GET', '/departures')[0]?.query.get('status')).toBe('open');
    expect(server.sent('GET', '/departures').at(-1)?.query.get('kind')).toBe('umrah');
    // The departure's facts and its only tier, chosen without asking.
    expect(await screen.findByText('12 places restantes')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Formule' }) as HTMLSelectElement).value).toBe('t1'));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    // Step 2: a departure sale needs a traveller.
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Ajoutez au moins un voyageur.')).toBeTruthy();

    await pick(user, screen.getByRole('combobox', { name: 'Client' }), 'amrani', /Youssef El Amrani/);
    // The customer travels: he became the first traveller, as an adult in a double room.
    expect((screen.getByRole('combobox', { name: 'Type de voyageur' }) as HTMLSelectElement).value).toBe('adult');
    expect((screen.getByRole('combobox', { name: 'Chambre payée' }) as HTMLSelectElement).value).toBe('2');
    expect(said()).toContain('Double — 19 500,00 DH');
    expect(said()).toContain('Quadruple — non vendu');

    await pick(user, screen.getByRole('combobox', { name: 'Ajouter un voyageur' }), 'tazi', /Khadija Tazi/);
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Partage la chambre' })[0] as HTMLElement, 'A');
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Partage la chambre' })[1] as HTMLElement, 'A');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Mahram' }), 'p1');

    // The server's preview: prices, deposit rule, plan, and its warning about seats, in words.
    expect(await screen.findByText('Prix calculé par le serveur')).toBeTruthy();
    await waitFor(() => expect(said()).toContain('39 500,00 DH'));
    expect(said()).toContain('Acompte (30 %)');
    expect(said()).toContain('11 850,00 DH');
    expect(said()).toContain('Échéancier proposé');
    expect(said()).toContain('Solde avant départ');
    expect(said()).toContain('Il faut 2 place(s) et il n’en reste que 1');
    const asked = server.sent('POST', '/bookings/price-preview').at(-1)?.body as Record<string, unknown>;
    expect(asked).toEqual({
      departure_id: 'dep1',
      tier_id: 't1',
      travellers: [
        { pax_type: 'adult', occupancy: 2 },
        { pax_type: 'adult', occupancy: 2 },
      ],
      extras: [{ departure_extra_id: 'x1', quantity: 2 }],
    });

    // Step 3: the departure's extras. The compulsory one cannot be unticked; the optional one is taken.
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect((screen.getByRole('checkbox', { name: /Assurance voyage/ }) as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: /Ziyara Taïf/ }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    // Step 4: creation as a quote.
    await user.type(screen.getByRole('textbox', { name: 'Notes internes' }), 'Rappeler jeudi');
    await user.click(screen.getByRole('button', { name: 'Créer le devis' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/bookings/b1'));

    const posts = server.sent('POST', '/bookings');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.headers['Idempotency-Key']).toMatch(/.{8,}/);
    expect(posts[0]?.body).toEqual({
      kind: 'umrah',
      departure_id: 'dep1',
      tier_id: 't1',
      extras: [
        { departure_extra_id: 'x1', quantity: 2 },
        { departure_extra_id: 'x2', quantity: 2 },
      ],
      customer_person_id: 'p1',
      travellers: [
        { person_id: 'p1', pax_type: 'adult', is_lead: true, occupancy: 2, share_group: 'A' },
        { person_id: 'p2', pax_type: 'adult', is_lead: false, occupancy: 2, share_group: 'A', mahram_person_id: 'p1' },
      ],
      internal_notes: 'Rappeler jeudi',
    });
  });

  it('says a server rule in words and sends the same idempotency key again', async () => {
    const server = departureServer({
      'POST /bookings': rule('already_booked', 'Youssef El Amrani already travels on this departure (file DOS-27-0007)', { person_id: 'p1', booking_ref: 'DOS-27-0007' }),
      'GET /persons/p1': { body: PERSONS[0] },
    });
    const user = userEvent.setup();
    draw('/bookings/new?departure_id=dep1&person_id=p1', SELLER, routes);

    // The address prefilled the kind, the departure and the customer.
    await waitFor(() => expect((screen.getByRole('radio', { name: /^Omra/ }) as HTMLInputElement).checked).toBe(true));
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Départ' }) as HTMLInputElement).value).toContain('OMR-2703'));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Client' }) as HTMLInputElement).value).toBe('Youssef El Amrani'));
    await user.click(screen.getByRole('button', { name: 'Ajouter le client aux voyageurs' }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await user.click(screen.getByRole('button', { name: 'Créer le devis' }));

    expect(await screen.findByText(/Youssef El Amrani : Cette personne voyage déjà sur ce départ ou dans ce dossier \(dossier DOS-27-0007\)/)).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/bookings/new?departure_id=dep1&person_id=p1');
    await user.click(screen.getByRole('button', { name: 'Créer le devis' }));
    await waitFor(() => expect(server.sent('POST', '/bookings')).toHaveLength(2));
    const [one, two] = server.sent('POST', '/bookings');
    expect(one?.headers['Idempotency-Key']).toBe(two?.headers['Idempotency-Key']);
  });

  it('refuses a passenger type that does not fit the age, unless the user may override with a reason', async () => {
    departureServer();
    const user = userEvent.setup();
    draw('/bookings/new?departure_id=dep1', SELLER.filter((p) => p !== 'bookings.confirm'), routes);
    await waitFor(() => expect((screen.getByRole('radio', { name: /^Omra/ }) as HTMLInputElement).checked).toBe(true));
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Formule' }) as HTMLSelectElement).value).toBe('t1'));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await pick(user, screen.getByRole('combobox', { name: 'Ajouter un voyageur' }), 'ines', /Inès El Amrani/);
    // Born in 2020: seven years old at departure → proposed as a child with a bed.
    expect((screen.getByRole('combobox', { name: 'Type de voyageur' }) as HTMLSelectElement).value).toBe('child_with_bed');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type de voyageur' }), 'adult');
    expect(said()).toContain('Inès El Amrani aura 7 ans au départ : c’est un enfant (2 à 11 ans), pas « Adulte ».');
    expect(screen.queryByRole('textbox', { name: 'Motif de la dérogation d’âge' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getAllByText('Corrigez le type de voyageur.').length).toBeGreaterThan(0);
    expect(screen.getByRole('combobox', { name: 'Ajouter un voyageur' })).toBeTruthy();
  });
});

describe('/bookings/new — a single service', () => {
  it('builds free lines with price, cost and supplier, and refuses a line without a price', async () => {
    const server = fakeServer({
      'GET /persons': { body: { items: PERSONS, total: PERSONS.length } },
      'GET /services': {
        body: {
          items: [
            { id: 's1', kind: 'flight', code: 'VOL-CMN-JED', name: 'Vol Casablanca – Djeddah A/R', default_price_minor: 720_000, default_cost_minor: 650_000, currency: 'MAD', vat_regime: 'margin', vat_rate_bp: 2000, supplier_id: 'sup1', supplier_name: 'Royal Air Maroc', is_active: true },
          ],
          total: 1,
        },
      },
      'GET /suppliers': { body: { items: [{ id: 'sup2', kind: 'hotel', name: 'Hôtel Al Safwa', city: 'La Mecque', default_currency: 'SAR', is_active: true }], total: 1 } },
      'POST /bookings': { status: 201, body: { ...FILE, kind: 'single_service', departure_id: null, departure: null, is_departure_sale: false } },
    });
    const user = userEvent.setup();
    draw('/bookings/new', SELLER, routes);

    await user.click(screen.getByRole('radio', { name: /^Prestation seule/ }));
    await user.type(screen.getByRole('textbox', { name: 'Destination' }), 'Djeddah');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    // Travellers are optional here: the step lets go without any.
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    // A line without label or price is refused before anything is sent.
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByText('Indiquez le prix de vente.')).toBeTruthy();
    expect(screen.getByText('Ce champ est obligatoire')).toBeTruthy();

    // From the catalogue: kind, label, price, cost and supplier come with the service.
    await pick(user, screen.getByRole('combobox', { name: 'Prestation du catalogue' }), 'vol', /Vol Casablanca – Djeddah/);
    expect((screen.getByRole('textbox', { name: 'Libellé' }) as HTMLInputElement).value).toBe('Vol Casablanca – Djeddah A/R');
    expect((screen.getByRole('combobox', { name: 'Fournisseur' }) as HTMLInputElement).value).toBe('Royal Air Maroc');
    const quantity = screen.getByRole('textbox', { name: 'Quantité' });
    await user.clear(quantity);
    await user.type(quantity, '2');
    await waitFor(() => expect(said()).toContain('Total de la vente : 14 400,00 DH'));

    // A second, free line in a foreign cost currency.
    await user.click(screen.getByRole('button', { name: 'Ajouter une ligne' }));
    const second = within(screen.getByRole('region', { name: 'Ligne 2' }));
    await user.selectOptions(second.getByRole('combobox', { name: 'Type de prestation' }), 'hotel');
    await user.type(second.getByRole('textbox', { name: 'Libellé' }), 'Hôtel Al Safwa, 3 nuits');
    await user.type(second.getByRole('textbox', { name: 'Prix de vente unitaire' }), '4500');
    await user.type(second.getByRole('textbox', { name: 'Coût total' }), '1500');
    await user.selectOptions(second.getByRole('combobox', { name: 'Devise du coût' }), 'SAR');
    await user.type(second.getByRole('textbox', { name: 'Cours (1 SAR en dirhams)' }), '2,68');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    expect(said()).toContain('18 900,00 DH');
    expect(said()).toContain('acompte de 50 %');
    await user.click(screen.getByRole('button', { name: 'Créer le devis' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/bookings/b1'));

    expect(server.sent('POST', '/bookings')[0]?.body).toEqual({
      kind: 'single_service',
      destination_label: 'Djeddah',
      lines: [
        { kind: 'flight', label: 'Vol Casablanca – Djeddah A/R', quantity: 2, unit_price_minor: 720_000, starts_on: null, ends_on: null, service_catalog_id: 's1', cost_minor: 1_300_000, cost_currency: 'MAD', supplier_id: 'sup1', supplier_ref: null },
        { kind: 'hotel', label: 'Hôtel Al Safwa, 3 nuits', quantity: 1, unit_price_minor: 450_000, starts_on: null, ends_on: null, cost_minor: 150_000, cost_currency: 'SAR', fx_rate: 2.68, supplier_id: null, supplier_ref: null },
      ],
    });
    // No price preview exists for a sale without departure: none was asked.
    expect(server.sent('POST', '/bookings/price-preview')).toHaveLength(0);
  });

  it('creates a customer in place, and offers the existing record when the server finds a possible duplicate', async () => {
    const candidate = { ...PERSONS[1], is_archived: false, created_at: '2026-02-01T09:00:00.000Z', reasons: ['name_birth_date'] };
    let attempts = 0;
    const server = fakeServer({
      'GET /persons': { body: { items: [], total: 0 } },
      'POST /persons': (call) => {
        attempts += 1;
        const body = call.body as { force?: boolean };
        if (!body.force && attempts === 1) return { status: 409, body: { error: { code: 'possible_duplicate', message: 'This person may already be recorded', details: { candidates: [candidate] } } } };
        return { status: 201, body: { id: 'p9', civility: null, sex: null, first_name: 'Khadija', last_name: 'Tazi', first_name_ar: null, last_name_ar: null, birth_date: null, nationality: 'MAR', cin: null, phone: null, city: null } };
      },
    });
    const user = userEvent.setup();
    draw('/bookings/new', SELLER, routes);
    await user.click(screen.getByRole('radio', { name: /^Voyage à la carte/ }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));

    const box = screen.getByRole('combobox', { name: 'Client' });
    await user.click(box);
    await user.type(box, 'Khadija Tazi');
    await user.click(await screen.findByRole('option', { name: /Créer « Khadija Tazi »/ }));

    const dialog = within(await screen.findByRole('dialog'));
    expect((dialog.getByRole('textbox', { name: 'Prénom' }) as HTMLInputElement).value).toBe('Khadija');
    expect((dialog.getByRole('textbox', { name: 'Nom' }) as HTMLInputElement).value).toBe('Tazi');
    await user.click(dialog.getByRole('button', { name: 'Créer le client' }));
    expect(await dialog.findByText('Cette personne existe peut-être déjà')).toBeTruthy();
    expect(server.sent('POST', '/persons')[0]?.body).toEqual({ first_name: 'Khadija', last_name: 'Tazi' });

    // The agent recognises the customer: the existing record is used, nothing more is created.
    await user.click(dialog.getByRole('button', { name: 'Choisir cette fiche' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByRole('combobox', { name: 'Client' }) as HTMLInputElement).value).toBe('Khadija Tazi');
    expect(server.sent('POST', '/persons')).toHaveLength(1);
  });

  it('hides what the user may not do: no discount, no customer creation', async () => {
    fakeServer({ 'GET /persons': { body: { items: [], total: 0 } } });
    const user = userEvent.setup();
    draw('/bookings/new', ['bookings.read', 'bookings.write', 'crm.read'], routes);
    await user.click(screen.getByRole('radio', { name: /^Voyage à la carte/ }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    const box = screen.getByRole('combobox', { name: 'Client' });
    await user.click(box);
    await user.type(box, 'Nadia');
    await waitFor(() => expect(screen.queryByRole('option', { name: /Créer/ })).toBeNull());
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    await user.type(screen.getByRole('textbox', { name: 'Libellé' }), 'Transfert aéroport');
    await user.type(screen.getByRole('textbox', { name: 'Prix de vente unitaire' }), '300');
    // Without catalogue.read the service and supplier searches are not offered.
    expect(screen.queryByRole('combobox', { name: 'Prestation du catalogue' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(screen.getByRole('button', { name: 'Créer le devis' })).toBeTruthy();
    expect(screen.queryByText('Remise commerciale')).toBeNull();
  });
});

// ── the file page ──
const traveller = (id: string, who: Person, more: Partial<FileTraveller> = {}): FileTraveller => ({
  id,
  booking_id: 'b1',
  person_id: who.id,
  pax_type: 'adult',
  occupancy: 2,
  tier_id: 't1',
  share_group: 'A',
  is_lead: false,
  price_minor: 1_950_000,
  mahram_person_id: null,
  status: 'active',
  cancelled_at: null,
  cancel_fee_minor: 0,
  notes: null,
  tier_code: 'ECO',
  tier_name: 'Économique',
  person: who,
  passport: null,
  age_at_departure: 40,
  cancellation: { days_before: 55, percent: 0, base_minor: 1_950_000, fee_minor: 0, max_fee_minor: 0 },
  ...more,
});

const line = (id: string, more: Partial<FileLine> = {}): FileLine => ({
  id,
  booking_id: 'b1',
  traveller_id: null,
  kind: 'package',
  service_catalog_id: null,
  supplier_id: null,
  label: 'Forfait Omra — Économique, chambre double',
  details: {},
  quantity: 1,
  unit_price_minor: 1_950_000,
  total_minor: 1_950_000,
  starts_on: '2027-03-01',
  ends_on: '2027-03-15',
  status: 'pending',
  supplier_ref: null,
  sort_order: 1,
  supplier_name: null,
  ...more,
});

const QUOTE_FILE: BookingFile = {
  ...FILE,
  travellers: [
    traveller('tr1', PERSONS[0] as Person, { is_lead: true, passport: { id: 'pp1', number: 'AB1234567', issuing_country: 'MAR', issued_on: '2023-01-10', expires_on: '2028-01-09', verified_at: null } }),
    traveller('tr2', PERSONS[1] as Person, { mahram_person_id: 'p1' }),
  ],
  lines: [line('l1', { traveller_id: 'tr1' }), line('l2', { traveller_id: 'tr2' }), line('l3', { kind: 'insurance', label: 'Assurance voyage', quantity: 2, unit_price_minor: 25_000, total_minor: 50_000 })],
  extras: [
    { id: 'x1', name: 'Assurance voyage', price_minor: 25_000, per: 'person', is_optional: false, sort_order: 1, booked_quantity: 2 },
    { id: 'x2', name: 'Ziyara Taïf', price_minor: 40_000, per: 'person', is_optional: true, sort_order: 2, booked_quantity: 0 },
  ],
  warnings: [{ code: 'passport_missing', message: 'Khadija Tazi has no passport on record', traveller_id: 'tr2', person_id: 'p2' }],
};

const CONFIRMED_FILE: BookingFile = {
  ...QUOTE_FILE,
  status: 'confirmed',
  version: 4,
  confirmed_at: '2027-01-06T09:30:00.000Z',
  quote_valid_until: null,
  balance: { total_minor: 3_950_000, paid_minor: 1_185_000, pending_instrument_minor: 0, refunded_minor: 0, balance_minor: 2_765_000, overdue_minor: 0, overdue_since: null },
  cancellation: { days_before: 20, percent: 25, base_minor: 3_950_000, fee_minor: 987_500, max_fee_minor: 987_500 },
  warnings: [],
};

const ACCOUNT: BookingAccount = {
  total_minor: 3_950_000,
  paid_minor: 1_185_000,
  pending_instrument_minor: 0,
  refunded_minor: 0,
  balance_minor: 2_765_000,
  refundable_minor: 0,
  schedule: [
    { id: 'i1', seq: 1, label: 'Acompte', due_on: '2027-01-06', amount_minor: 1_185_000, is_cancelled: false, paid_minor: 1_185_000, remaining_minor: 0, status: 'paid' },
    { id: 'i2', seq: 2, label: 'Solde avant départ', due_on: '2027-02-08', amount_minor: 2_765_000, is_cancelled: false, paid_minor: 0, remaining_minor: 2_765_000, status: 'due' },
  ],
  plan_total_minor: 3_950_000,
  plan_in_sync: true,
  receipts: [
    { id: 'r1', receipt_no: 'REC-27-0007', received_at: '2027-01-06T09:40:00.000Z', method: 'cash', status: 'valid', instrument_status: null, payer_name: 'Youssef El Amrani', amount_minor: 1_185_000, currency: 'MAD', received_by_name: 'Salma Bennani', allocated_minor: 1_185_000, counts_as_paid: true },
  ],
  refunds: [],
  invoices: [],
};

const fileRoutes = (
  <>
    <Route path="/bookings/:id" element={<BookingPage />} />
    <Route path="/bookings" element={<p>LISTE DES DOSSIERS</p>} />
  </>
);

const MANAGER: Permission[] = [...SELLER, 'bookings.cancel', 'payments.collect'];
const dialog = () => screen.getByRole('dialog');

describe('/bookings/:id — the file', () => {
  it('shows the file in words: status, customer, departure, totals, warnings, and no cost the server did not send', async () => {
    fakeServer({ 'GET /bookings/b1': { body: QUOTE_FILE }, 'GET /departures/dep1': { body: DEPARTURE } });
    draw('/bookings/b1', ['bookings.read', 'crm.read', 'departures.read'], fileRoutes);

    expect(await screen.findByRole('heading', { level: 1, name: 'DOS-27-0042' })).toBeTruthy();
    expect(screen.getByText('Devis')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Youssef El Amrani' }).getAttribute('href')).toBe('/customers/p1');
    expect(screen.getByRole('link', { name: /OMR-2703/ }).getAttribute('href')).toBe('/departures/dep1');
    expect(said()).toContain('39 500,00 DH');
    expect(said()).toContain('Reste à payer');
    // The server's warning, as a sentence naming the traveller.
    expect(said()).toContain('1 point à vérifier');
    expect(said()).toContain('Khadija Tazi n’a pas de passeport enregistré.');
    // The travellers and their seats.
    const table = screen.getByRole('table', { name: 'Voyageurs' });
    expect(said(table)).toContain('Chef de file');
    expect(said(table)).toContain('AB1234567');
    expect(said(table)).toContain('Aucun passeport');
    // Nothing about costs: the server sent none. And a reader gets no button that writes.
    expect(said()).not.toContain('Coût');
    expect(said()).not.toContain('Marge');
    expect(screen.queryByRole('button', { name: 'Confirmer le dossier' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ajouter un voyageur' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Autres actions' })).toBeNull();
  });

  it('says so when the file does not exist', async () => {
    fakeServer({});
    draw('/bookings/nope', ['bookings.read'], fileRoutes);
    expect(await screen.findByText('Ce dossier est introuvable')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dossiers de vente' }).getAttribute('href')).toBe('/bookings');
  });

  it('confirms with the version it read, and shows the server refusal as a sentence before it passes', async () => {
    let refuse = true;
    const server = fakeServer({
      'GET /bookings/b1': { body: QUOTE_FILE },
      'GET /departures/dep1': { body: DEPARTURE },
      'POST /bookings/b1/confirm': () => {
        if (refuse) {
          refuse = false;
          return rule('departure_full', 'Not enough seats', { seats_left: 1, capacity: 45, taken: 44, needed: 2 });
        }
        return { body: CONFIRMED_FILE };
      },
    });
    const user = userEvent.setup();
    draw('/bookings/b1', SELLER, fileRoutes);

    await user.click(await screen.findByRole('button', { name: 'Confirmer le dossier' }));
    // Asked in words before anything is sent.
    expect(said(dialog())).toContain('Confirmer DOS-27-0042 ?');
    expect(said(dialog())).toContain('La vente devient ferme pour 39 500,00 DH');
    expect(said(dialog())).toContain('30 % d’acompte');
    expect(server.sent('POST', '/bookings/b1/confirm')).toHaveLength(0);

    await user.click(within(dialog()).getByRole('button', { name: 'Confirmer le dossier' }));
    await waitFor(() => expect(said(dialog())).toContain('Il ne reste que 1 place(s) sur ce départ : il en faut 2.'));
    expect(server.sent('POST', '/bookings/b1/confirm')[0]?.body).toEqual({ version: 1 });

    await user.click(within(dialog()).getByRole('button', { name: 'Confirmer le dossier' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('DOS-27-0042 est confirmé')).toBeTruthy();
    expect(screen.getByText('Confirmée')).toBeTruthy();
    // A confirmed file can no longer be confirmed; the next write would carry the new version.
    expect(screen.queryByRole('button', { name: 'Confirmer le dossier' })).toBeNull();
  });

  it('tells when someone else changed the file meanwhile, and reloads it', async () => {
    let reads = 0;
    const server = fakeServer({
      'GET /bookings/b1': () => {
        reads += 1;
        return { body: reads === 1 ? QUOTE_FILE : { ...QUOTE_FILE, version: 2, notes: 'Client rappelé' } };
      },
      'GET /departures/dep1': { body: DEPARTURE },
      'POST /bookings/b1/option': { status: 409, body: { error: { code: 'conflict', message: 'The booking was changed by someone else', details: { current_version: 2 } } } },
    });
    const user = userEvent.setup();
    draw('/bookings/b1', ['bookings.read', 'bookings.write', 'crm.read', 'departures.read'], fileRoutes);

    // Without the right to confirm, the next step offered is the option.
    await user.click(await screen.findByRole('button', { name: 'Poser une option' }));
    expect(said(dialog())).toContain('48 heures');
    await user.click(within(dialog()).getByRole('button', { name: 'Poser une option' }));

    expect(await screen.findByText('Ce dossier a été modifié entre-temps')).toBeTruthy();
    expect(server.sent('POST', '/bookings/b1/option')[0]?.body).toEqual({ version: 1 });
    await user.click(within(dialog()).getByRole('button', { name: 'Annuler' }));

    await user.click(screen.getByRole('button', { name: 'Recharger le dossier' }));
    await waitFor(() => expect(screen.queryByText('Ce dossier a été modifié entre-temps')).toBeNull());
    expect(server.sent('GET', '/bookings/b1').length).toBeGreaterThan(1);
  });

  it('cancels with the fee the server proposes, never above its maximum', async () => {
    const server = fakeServer({
      'GET /bookings/b1': { body: CONFIRMED_FILE },
      'GET /departures/dep1': { body: DEPARTURE },
      'GET /bookings/b1/account': { body: ACCOUNT },
      'POST /bookings/b1/cancel': { body: { ...CONFIRMED_FILE, status: 'cancelled', version: 5, cancelled_at: '2027-02-09T08:00:00.000Z', cancel_reason: 'Désistement du client', cancellation_fee_minor: 500_000, cancellation: null } },
    });
    const user = userEvent.setup();
    draw('/bookings/b1', MANAGER, fileRoutes);

    // The main action of a confirmed file with a balance is to take a payment; cancelling sits in the menu.
    expect((await screen.findByRole('link', { name: 'Encaisser' })).getAttribute('href')).toBe('/payments/new?booking_id=b1');
    await user.click(screen.getByRole('button', { name: 'Autres actions' }));
    // With a balance left, the menu leads to the prepared WhatsApp reminder for the customer of this file.
    expect((await screen.findByRole('menuitem', { name: 'Relance du solde par WhatsApp' })).getAttribute('href')).toMatch(/^\/messages\/whatsapp\/person\/[^?]+\?kind=balance_due&booking_id=b1$/);
    await user.click(await screen.findByRole('menuitem', { name: 'Annuler le dossier' }));

    expect(said(dialog())).toContain('Barème : 25 % de 39 500,00 DH à 20 jours du départ.');
    expect(said(dialog())).toContain('Frais proposés : 9 875,00 DH');
    expect(said(dialog())).toContain('maximum accepté : 9 875,00 DH');
    const fee = within(dialog()).getByRole('textbox', { name: /Frais d’annulation retenus/ }) as HTMLInputElement;
    expect(fee.value.replace(/[  ]/g, ' ')).toBe('9 875,00');

    // Above the maximum, and without a reason: refused here, nothing sent.
    await user.clear(fee);
    await user.type(fee, '12000');
    await user.click(within(dialog()).getByRole('button', { name: 'Annuler le dossier' }));
    expect(said(dialog())).toContain('Écrivez au moins 3 caractères.');
    expect(said(dialog())).toContain('9 875,00 DH');
    expect(server.sent('POST', '/bookings/b1/cancel')).toHaveLength(0);

    await user.clear(fee);
    await user.type(fee, '5000');
    await user.type(within(dialog()).getByRole('textbox', { name: /Motif de l’annulation/ }), 'Désistement du client');
    await user.click(within(dialog()).getByRole('button', { name: 'Annuler le dossier' }));

    await waitFor(() => expect(server.sent('POST', '/bookings/b1/cancel')).toHaveLength(1));
    expect(server.sent('POST', '/bookings/b1/cancel')[0]?.body).toEqual({ reason: 'Désistement du client', fee_minor: 500_000, version: 4 });
    expect(await screen.findByText('Motif : Désistement du client')).toBeTruthy();
    expect(said()).toContain('Frais d’annulation retenus : 5 000,00 DH');
    // A cancelled file offers no move any more: only its notes can still be completed.
    expect(screen.getByText('Annulée')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Encaisser' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Autres actions' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => said(item))).toEqual(['Modifier le dossier']);
  });

  it('adds a traveller with the seat the server models', async () => {
    const third = traveller('tr3', PERSONS[2] as Person, { pax_type: 'child_with_bed', price_minor: 1_500_000, age_at_departure: 7 });
    const server = fakeServer({
      'GET /bookings/b1': { body: QUOTE_FILE },
      'GET /departures/dep1': { body: DEPARTURE },
      'GET /persons': { body: { items: [PERSONS[2]], total: 1 } },
      'POST /bookings/b1/travellers': { status: 201, body: { ...QUOTE_FILE, version: 2, travellers: [...QUOTE_FILE.travellers, third] } },
    });
    const user = userEvent.setup();
    draw('/bookings/b1', SELLER, fileRoutes);

    await user.click(await screen.findByRole('button', { name: 'Ajouter un voyageur' }));
    await pick(user, within(dialog()).getByRole('combobox', { name: 'Voyageur' }), 'ines', /Inès El Amrani/);
    await user.selectOptions(within(dialog()).getByRole('combobox', { name: 'Type de voyageur' }), 'child_with_bed');
    expect(said(dialog())).toContain('Double — 15 000,00 DH');
    await user.selectOptions(within(dialog()).getByRole('combobox', { name: 'Partage la chambre' }), 'A');
    await user.click(within(dialog()).getByRole('button', { name: 'Ajouter' }));

    await waitFor(() => expect(server.sent('POST', '/bookings/b1/travellers')).toHaveLength(1));
    expect(server.sent('POST', '/bookings/b1/travellers')[0]?.body).toEqual({ person_id: 'p3', pax_type: 'child_with_bed', notes: null, occupancy: 2, share_group: 'A', mahram_person_id: null, version: 1 });
    expect(await screen.findByText('Inès El Amrani est ajouté au dossier')).toBeTruthy();
    expect(said(screen.getByRole('table', { name: 'Voyageurs' }))).toContain('Inès El Amrani');
  });

  it('issues a document once (idempotency key) and links to its printable page', async () => {
    const issued: FileDocument = { id: 'd1', booking_id: 'b1', kind: 'quote', number: 'DEV-27-0015', issued_at: '2027-01-05T11:00:00.000Z', issued_by: 'u1', issued_by_name: 'Salma Bennani', locale: 'ar', signed_at: null, signed_by_name: null, attachment_id: null, voided_at: null, created_at: '2027-01-05T11:00:00.000Z' };
    let reads = 0;
    const server = fakeServer({
      'GET /bookings/b1': () => {
        reads += 1;
        return { body: reads === 1 ? QUOTE_FILE : { ...QUOTE_FILE, documents: [issued] } };
      },
      'GET /departures/dep1': { body: DEPARTURE },
      'POST /bookings/b1/documents': { status: 201, body: { ...issued, snapshot: {} } },
    });
    const user = userEvent.setup();
    draw('/bookings/b1?tab=documents', SELLER, fileRoutes);

    expect(await screen.findByText('Aucun document émis')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Émettre un document' }));
    // A quote cannot have a voucher yet: the server only issues it once the file is confirmed.
    const kinds = within(dialog()).getByRole('combobox', { name: /Type de document/ }) as HTMLSelectElement;
    expect([...kinds.options].map((option) => option.value)).toEqual(['quote', 'contract', 'programme']);
    await user.selectOptions(within(dialog()).getByRole('combobox', { name: /Langue du document/ }), 'ar');
    await user.click(within(dialog()).getByRole('button', { name: 'Émettre un document' }));

    await waitFor(() => expect(server.sent('POST', '/bookings/b1/documents')).toHaveLength(1));
    const call = server.sent('POST', '/bookings/b1/documents')[0];
    expect(call?.body).toEqual({ kind: 'quote', locale: 'ar' });
    expect(call?.headers['Idempotency-Key']).toMatch(/.{8,}/);
    expect(await screen.findByText('DEV-27-0015')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir' }).getAttribute('href')).toBe('/print/booking-documents/d1?booking_id=b1');
    expect(said()).toContain('À signer');
  });

  it('reads the account from the money module, and keeps it closed without the right', async () => {
    const server = fakeServer({ 'GET /bookings/b1': { body: CONFIRMED_FILE }, 'GET /departures/dep1': { body: DEPARTURE }, 'GET /bookings/b1/account': { body: ACCOUNT } });
    const first = draw('/bookings/b1?tab=payments', MANAGER, fileRoutes);
    const plan = await screen.findByRole('table', { name: 'Échéancier' });
    expect(said(plan)).toContain('Solde avant départ');
    expect(said(plan)).toContain('27 650,00 DH');
    expect(said(screen.getByRole('table', { name: 'Reçus' }))).toContain('REC-27-0007');
    expect(screen.getByRole('link', { name: 'Imprimer' }).getAttribute('href')).toBe('/print/receipts/r1');
    first.unmount();

    const before = server.sent('GET', '/bookings/b1/account').length;
    draw('/bookings/b1?tab=payments', ['bookings.read', 'bookings.write'], fileRoutes);
    expect(await screen.findByText('Vous n’avez pas accès aux paiements')).toBeTruthy();
    expect(server.sent('GET', '/bookings/b1/account')).toHaveLength(before);
    expect(screen.queryByRole('link', { name: 'Encaisser' })).toBeNull();
  });
});

// ── the list ──
const row = (id: string, ref: string, more: Partial<BookingListItem> = {}): BookingListItem => ({
  id,
  ref,
  kind: 'umrah',
  status: 'confirmed',
  currency: 'MAD',
  total_minor: 3_950_000,
  travel_start: '2027-03-01',
  travel_end: '2027-03-15',
  destination_label: 'La Mecque – Médine',
  created_at: '2027-01-05T10:00:00.000Z',
  customer_name: 'Youssef El Amrani',
  customer_phone: '+212661000001',
  departure_code: 'OMR-2703',
  departure_title: 'Omra Chaâbane 2027',
  sales_user_name: 'Salma Bennani',
  partner_name: null,
  pax_count: 2,
  paid_minor: 1_185_000,
  refunded_minor: 0,
  balance_minor: 2_765_000,
  ...more,
});

const ROWS: BookingListItem[] = [
  row('b1', 'DOS-27-0042'),
  row('b2', 'DOS-27-0043', { kind: 'single_service', status: 'confirmed', customer_name: 'Khadija Tazi', customer_phone: null, departure_code: null, departure_title: null, destination_label: 'Istanbul', total_minor: 620_000, paid_minor: 620_000, balance_minor: 0, pax_count: 1 }),
  row('b3', 'DOS-27-0044', { status: 'quote', customer_name: 'Omar Berrada', total_minor: 1_950_000, paid_minor: 0, balance_minor: 1_950_000, pax_count: 1 }),
];

const listRoutes = (
  <>
    <Route path="/bookings" element={<BookingsPage />} />
    <Route path="/bookings/new" element={<p>NOUVELLE VENTE</p>} />
    <Route path="/bookings/:id" element={<p>FICHE DU DOSSIER</p>} />
  </>
);

describe('/bookings — the list', () => {
  it('lists the files with their money, and sends search and filters to the server', async () => {
    const server = fakeServer({
      'GET /bookings': (call) => {
        const q = (call.query.get('q') ?? '').toLowerCase();
        const status = call.query.get('status');
        const items = ROWS.filter((item) => (!q || `${item.ref} ${item.customer_name}`.toLowerCase().includes(q)) && (!status || item.status === status));
        return { body: { items, total: items.length } };
      },
      'GET /users/directory': { body: { items: [{ id: 'u1', full_name: 'Salma Bennani', branch_id: 'b1', is_active: true }], total: 1 } },
    });
    const user = userEvent.setup();
    draw('/bookings', ['bookings.read', 'bookings.write'], listRoutes);

    expect(await screen.findByText('3 dossiers')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Dossiers de vente' });
    expect(said(table)).toContain('DOS-27-0042');
    expect(said(table)).toContain('Youssef El Amrani');
    expect(said(table)).toContain('OMR-2703 — Omra Chaâbane 2027');
    expect(said(table)).toContain('27 650,00 DH');
    // The sums of the page leave the quote out: 39 500 + 6 200 sold, 27 650 still due.
    expect(said()).toContain('vendu 45 700,00 DH');
    expect(said()).toContain('reste 27 650,00 DH');
    expect(screen.getByRole('link', { name: 'DOS-27-0043' }).getAttribute('href')).toBe('/bookings/b2');
    expect(screen.getByRole('link', { name: 'Nouvelle vente' }).getAttribute('href')).toBe('/bookings/new');
    // Without the right to read departures the departure filter is not offered.
    expect(screen.queryByRole('combobox', { name: 'Départ' })).toBeNull();

    await user.type(screen.getByRole('searchbox', { name: 'Rechercher' }), 'tazi');
    await waitFor(() => expect(server.sent('GET', '/bookings').at(-1)?.query.get('q')).toBe('tazi'));
    expect(await screen.findByText('1 dossier')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/bookings?q=tazi');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Statut' }), 'quote');
    await waitFor(() => expect(server.sent('GET', '/bookings').at(-1)?.query.get('status')).toBe('quote'));
    expect(await screen.findByText('Aucun dossier ne correspond à ces critères')).toBeTruthy();

    await user.click(screen.getAllByRole('button', { name: 'Réinitialiser' })[0] as HTMLElement);
    expect(await screen.findByText('3 dossiers')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/bookings');

    // A row opens its file.
    await user.click(screen.getByText('Omar Berrada'));
    expect(await screen.findByText('FICHE DU DOSSIER')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/bookings/b3');
  });

  it('finds a file by ticket number or PNR through the tickets of the server', async () => {
    const ticket: TicketListItem = {
      id: 'tk1',
      booking_line_id: 'l9',
      traveller_id: 'tr1',
      ticket_no: '147-2400123456',
      pnr: 'XK4P2M',
      airline: 'AT',
      issued_on: '2027-01-08',
      fare_minor: 520_000,
      taxes_minor: 100_000,
      status: 'issued',
      notes: null,
      line_label: 'Vol Casablanca – Djeddah',
      traveller_name: 'Youssef El Amrani',
      booking_id: 'b1',
      booking_ref: 'DOS-27-0042',
      booking_status: 'confirmed',
      line_kind: 'flight',
      customer_name: 'Youssef El Amrani',
    };
    const server = fakeServer({
      'GET /tickets': (call) => ({ body: call.query.get('q') === 'XK4P2M' ? { items: [ticket], total: 1 } : { items: [], total: 0 } }),
      'GET /bookings': { body: { items: [], total: 0 } },
      'GET /users/directory': { body: { items: [], total: 0 } },
    });
    const user = userEvent.setup();
    draw('/bookings', ['bookings.read'], listRoutes);

    // No sale yet, and nothing to create without the right to write.
    expect(await screen.findByText('Aucun dossier de vente pour le moment')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Nouvelle vente' })).toBeNull();

    await user.click(screen.getByRole('radio', { name: 'Billets et PNR' }));
    await user.type(await screen.findByRole('searchbox', { name: 'Rechercher' }), 'XK4P2M');
    await waitFor(() => expect(server.sent('GET', '/tickets').at(-1)?.query.get('q')).toBe('XK4P2M'));
    expect(await screen.findByText('1 billet')).toBeTruthy();
    expect(said()).toContain('147-2400123456');
    expect(said()).toContain('PNR XK4P2M');
    expect(screen.getByRole('link', { name: 'DOS-27-0042' }).getAttribute('href')).toBe('/bookings/b1?tab=tickets');
  });
});

describe('the dictionary', () => {
  it('has every text the screens ask for, in the three languages', () => {
    const keys = usedKeys();
    expect(keys.length).toBeGreaterThan(50);
    for (const lang of ['fr', 'ar', 'en'] as const) {
      const missing = keys.filter((key) => !(key in dictionaries[lang]) && !Object.keys(dictionaries[lang]).some((known) => known.startsWith(`${key}#`)));
      expect(missing, `missing in ${lang}`).toEqual([]);
    }
    // Arabic is Arabic: no entry was left in French.
    const sameAsFrench = Object.keys(dictionaries.fr).filter((key) => dictionaries.ar[key] === dictionaries.fr[key] && /[a-zA-Z]{4,}/.test((dictionaries.fr[key] ?? '').replace(/\{\w+\}/g, '')));
    expect(sameAsFrench).toEqual([]);
  });
});
