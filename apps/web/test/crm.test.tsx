// @vitest-environment jsdom
// The crm screens, drawn in a browser-like page inside the shell's providers, against a made-up server that answers
// with the shapes of apps/server/src/modules/crm and files. People and numbers are invented.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type Me } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import crm from '../src/modules/crm';
import { pageLoaded } from './page-loaded';

// The real registry loads every module of the application; these tests draw this one alone.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

// jsdom draws nothing, so it has no scrolling: the kit's pickers ask for it when they move through their options.
if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

// --- A made-up server ----------------------------------------------------------------------------------------------------

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}

class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}

/** The API's error shape: { error: { code, message, details } }. */
const refuse = (status: number, code: string, message: string, details?: unknown) => new Reply(status, { error: { code, message, details } });

type Route = unknown | ((call: Call) => unknown);

/** Answers fetch from a table of "METHOD /path" lines; everything asked is kept in the returned list. */
function serve(routes: Record<string, Route>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/api/, '');
    const call: Call = {
      method,
      path,
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? null),
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), value])),
    };
    calls.push(call);
    const route = routes[`${method} ${path}`];
    const answer = route === undefined ? refuse(404, 'not_found', `Nothing answers ${method} ${path}`) : typeof route === 'function' ? (route as (call: Call) => unknown)(call) : route;
    const reply = answer instanceof Reply ? answer : new Reply(200, answer);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  });
  return calls;
}

const sent = (calls: Call[], method: string, path: string): Call[] => calls.filter((call) => call.method === method && call.path === path);

// --- The page around a module's routes ----------------------------------------------------------------------------------

const BRANCH = { id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true };

function me(permissions: Permission[]): Me {
  return {
    user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false },
    agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
    permissions,
    branch_ids: null,
    branches: [BRANCH],
    server_time: '2027-01-05T10:00:00.000Z',
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

const DICTIONARIES = [SHELL_DICTIONARY, ...(crm.i18n ? [crm.i18n] : [])];

/** Draws the module at an address for a user holding these permissions. Other modules' addresses show their path. */
function open(path: string, permissions: Permission[], lang: Lang = 'fr') {
  const router = createMemoryRouter([...guardRoutes(crm.routes ?? []), { path: '*', element: <p>AUTRE PAGE</p> }], { initialEntries: [path] });
  const nothing = async () => undefined;
  const auth: AuthContextValue = { state: { status: 'signed_in', me: me(permissions) }, signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={DICTIONARIES}>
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

// --- Made-up people ------------------------------------------------------------------------------------------------------

const AMINA = {
  id: 'p-amina',
  agency_id: 'a1',
  branch_id: 'b1',
  civility: 'MME',
  sex: 'F',
  first_name: 'Amina',
  last_name: 'El Fassi',
  first_name_ar: 'أمينة',
  last_name_ar: 'الفاسي',
  birth_date: '1968-03-14',
  birth_place: 'Fès',
  nationality: 'MAR',
  cin: 'C482913',
  phone: '+212661000001',
  phone2: null,
  whatsapp: null,
  email: null,
  address: '12 rue des Orangers',
  city: 'Fès',
  profession: null,
  emergency_name: null,
  emergency_phone: null,
  special_needs: null,
  notes: null,
  source: 'Recommandation',
  marketing_consent: false,
  consent_at: null,
  is_archived: false,
  created_by: 'u1',
  created_at: '2026-11-02T09:15:00.000Z',
  updated_at: '2026-11-02T09:15:00.000Z',
};

const YOUSSEF = { ...AMINA, id: 'p-youssef', civility: 'M', sex: 'M', first_name: 'Youssef', last_name: 'El Fassi', first_name_ar: 'يوسف', last_name_ar: 'الفاسي', birth_date: '1995-07-21', cin: 'C771204', phone: '+212661000002' };

const PASSPORT = {
  id: 'd-passport',
  agency_id: 'a1',
  person_id: 'p-amina',
  kind: 'passport',
  number: 'XA1234567',
  issuing_country: 'MAR',
  issued_on: '2023-05-10',
  expires_on: '2028-05-09',
  surname_latin: 'EL FASSI',
  given_names_latin: 'AMINA',
  mrz_line1: null,
  mrz_line2: null,
  is_primary: true,
  attachment_id: null,
  notes: null,
  created_at: '2026-11-02T09:16:00.000Z',
  updated_at: '2026-11-02T09:16:00.000Z',
};

const SON = {
  id: 'r-son',
  person_id: 'p-amina',
  related_person_id: 'p-youssef',
  relation: 'child',
  notes: null,
  created_at: '2026-11-03T10:00:00.000Z',
  inferred: false,
  related_person: { id: 'p-youssef', first_name: 'Youssef', last_name: 'El Fassi', first_name_ar: 'يوسف', last_name_ar: 'الفاسي', sex: 'M', birth_date: '1995-07-21', phone: '+212661000002', is_archived: false },
};

const COUNTS = { bookings_as_customer: 1, bookings_as_traveller: 1, payments: 1, leads: 0, attachments: 0 };
const AMINA_FILE = { ...AMINA, documents: [PASSPORT], relations: [SON], counts: COUNTS };

const CHECK_OK = { ok: true, passport: PASSPORT, expires_on: '2028-05-09', reason: null, on: '2027-01-05', months: 6, required_until: '2027-07-05' };

const HISTORY = {
  bookings: [
    {
      id: 'bk-1',
      ref: 'BV-2026-0042',
      kind: 'umrah',
      status: 'confirmed',
      branch_id: 'b1',
      total_minor: 2_450_000,
      currency: 'MAD',
      travel_start: '2027-02-10',
      travel_end: '2027-02-24',
      created_at: '2026-11-05T11:00:00.000Z',
      is_customer: true,
      is_traveller: true,
      traveller_status: 'active',
      pax_type: 'adult',
      departure_id: 'dep-1',
      departure_code: 'OMR-FEV27',
      departure_title: 'Omra Février 2027',
      departs_on: '2027-02-10',
      returns_on: '2027-02-24',
    },
  ],
  payments: [
    { id: 'pay-1', receipt_no: 'R-2026-0117', method: 'cash', amount_minor: 1_000_000, currency: 'MAD', stamp_duty_minor: 2500, received_at: '2026-11-05T11:20:00.000Z', status: 'valid', instrument_status: null, payer_name: 'Amina El Fassi', branch_id: 'b1' },
  ],
  leads: [],
};

function customerFile(extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'GET /persons/p-amina': AMINA_FILE,
    'GET /persons/p-amina/passport-check': CHECK_OK,
    'GET /persons/p-amina/history': HISTORY,
    ...extra,
  };
}

// --- /customers ---------------------------------------------------------------------------------------------------------

describe('/customers', () => {
  it('lists the persons in both scripts and searches as the user types', async () => {
    const calls = serve({
      'GET /persons': (call: Call) => (call.query.get('q') === 'youssef' ? { items: [YOUSSEF], total: 1 } : { items: [AMINA, YOUSSEF], total: 2 }),
    });
    const { user } = open('/customers', ['crm.read', 'crm.write']);

    expect(await screen.findByText('Amina El Fassi')).toBeTruthy();
    expect(screen.getByText('أمينة الفاسي')).toBeTruthy();
    expect(screen.getByText('C482913')).toBeTruthy();
    expect(screen.getByText('2 personnes')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nouveau client' }).getAttribute('href')).toBe('/customers/new');
    const first = sent(calls, 'GET', '/persons')[0];
    expect(first?.query.get('limit')).toBe('25');
    expect(first?.query.get('is_archived')).toBe('false');

    await user.type(screen.getByRole('searchbox', { name: 'Nom, téléphone, CIN ou n° de passeport' }), 'youssef');
    await waitFor(() => expect(sent(calls, 'GET', '/persons').some((call) => call.query.get('q') === 'youssef')).toBe(true));
    await waitFor(() => expect(screen.queryByText('Amina El Fassi')).toBeNull());
    expect(screen.getByText('Youssef El Fassi')).toBeTruthy();
    expect(screen.getByText('1 personne')).toBeTruthy();
  });

  it('filters with what the endpoint offers and opens a file from its row', async () => {
    const calls = serve({ 'GET /persons': { items: [AMINA], total: 1 }, ...customerFile() });
    const { user, router } = open('/customers', ['crm.read']);
    await screen.findByText('Amina El Fassi');

    await user.click(screen.getByRole('radio', { name: 'Archivés' }));
    await waitFor(() => expect(sent(calls, 'GET', '/persons').some((call) => call.query.get('is_archived') === 'true')).toBe(true));

    await user.click(screen.getByRole('button', { name: /Filtres/ }));
    await user.selectOptions(screen.getByLabelText('Sexe'), 'F');
    await waitFor(() => expect(sent(calls, 'GET', '/persons').some((call) => call.query.get('sex') === 'F' && call.query.get('is_archived') === 'true')).toBe(true));

    await user.click(screen.getByText('Amina El Fassi'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/p-amina'));
  });

  it('hides "new customer" from a user who may only read, and the whole page from one who may not', async () => {
    serve({ 'GET /persons': { items: [], total: 0 } });
    open('/customers', ['crm.read']);
    expect(await screen.findByText('Aucun client enregistré')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Nouveau client' })).toBeNull();
    cleanup();

    const calls = serve({});
    open('/customers', ['bookings.read']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('says so when the list cannot be loaded, and speaks Arabic', async () => {
    serve({ 'GET /persons': refuse(500, 'internal', 'Something went wrong on our side') });
    open('/customers', ['crm.read'], 'ar');
    expect(await screen.findByRole('heading', { name: 'العملاء' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });
});

// --- /customers/new and /customers/:id/edit ------------------------------------------------------------------------------

describe('/customers/new', () => {
  it('refuses a form with mistakes without asking the server', async () => {
    const calls = serve({});
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();

    await user.type(screen.getByLabelText('Téléphone'), 'abc');
    await user.type(screen.getByLabelText(/^CIN/), 'C-48');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));

    expect(await screen.findByText('Certains champs sont à corriger avant d’enregistrer.')).toBeTruthy();
    expect(screen.getAllByText('Ce champ est obligatoire')).toHaveLength(2);
    expect(screen.getByText('Numéro de téléphone non valide')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('sends the person as the server expects it, once, and opens the new file', async () => {
    const calls = serve({ 'POST /persons': { ...AMINA_FILE, documents: [], relations: [] }, ...customerFile() });
    const { user, router } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();

    await user.selectOptions(screen.getByLabelText('Civilité'), 'MME');
    await user.type(screen.getByLabelText(/^Prénom\b(?! en)/), ' Amina ');
    await user.type(screen.getByLabelText(/^Nom\b(?! en)/), 'El Fassi');
    await user.type(screen.getByLabelText(/^Prénom en arabe/), 'أمينة');
    await user.type(screen.getByLabelText(/^CIN/), 'c 482.913');
    await user.type(screen.getByLabelText('Téléphone'), '+212 661 000 001');
    await user.type(screen.getByLabelText(/^N° de passeport/), 'xa1234567');
    await user.type(screen.getByLabelText(/^Date d'expiration/), '2028-05-09');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/p-amina'));
    const posts = sent(calls, 'POST', '/persons');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.headers['idempotency-key']).toMatch(/\S{8,}/);
    expect(posts[0]?.body).toMatchObject({
      civility: 'MME',
      sex: 'F',
      first_name: 'Amina',
      last_name: 'El Fassi',
      first_name_ar: 'أمينة',
      last_name_ar: null,
      nationality: 'MAR',
      cin: 'C482913',
      phone: '+212 661 000 001',
      email: null,
      marketing_consent: false,
      passport: { number: 'XA1234567', expires_on: '2028-05-09' },
    });
    expect((posts[0]?.body as Record<string, unknown>).force).toBeUndefined();
    expect(await screen.findByText('Amina El Fassi est enregistré(e).')).toBeTruthy();
  });

  it('shows the look-alikes the server found and lets the user open one or insist', async () => {
    const candidate = { id: 'p-amina', civility: 'MME', sex: 'F', first_name: 'Amina', last_name: 'El Fassi', first_name_ar: 'أمينة', last_name_ar: 'الفاسي', birth_date: '1968-03-14', cin: null, phone: '+212661000001', city: 'Fès', is_archived: false, created_at: '2026-11-02T09:15:00.000Z', reasons: ['phone_first_name'] };
    const calls = serve({
      'POST /persons': (call: Call) =>
        (call.body as { force?: boolean }).force === true
          ? { ...AMINA_FILE, id: 'p-new', documents: [], relations: [] }
          : refuse(409, 'possible_duplicate', 'This person may already be recorded', { candidates: [candidate] }),
      'GET /persons/p-new': { ...AMINA_FILE, id: 'p-new', documents: [], relations: [] },
      'GET /persons/p-new/passport-check': { ...CHECK_OK, ok: false, passport: null, expires_on: null, reason: 'no_passport' },
    });
    const { user, router } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();

    await user.type(screen.getByLabelText(/^Prénom\b(?! en)/), 'Amina');
    await user.type(screen.getByLabelText(/^Nom\b(?! en)/), 'Fassi');
    await user.type(screen.getByLabelText('Téléphone'), '0661000001');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));

    const dialog = await screen.findByRole('dialog', { name: 'Cette personne existe peut-être déjà' });
    expect(within(dialog).getByText('Amina El Fassi')).toBeTruthy();
    expect(within(dialog).getByText('Même téléphone et même prénom')).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'Ouvrir la fiche' }).getAttribute('href')).toBe('/customers/p-amina');

    await user.click(within(dialog).getByRole('button', { name: 'Créer quand même' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/p-new'));
    const posts = sent(calls, 'POST', '/persons');
    expect(posts).toHaveLength(2);
    expect((posts[1]?.body as Record<string, unknown>).force).toBe(true);
    expect(posts[1]?.headers['idempotency-key']).toBe(posts[0]?.headers['idempotency-key']);
  });

  it('does not offer to insist when another person holds the same CIN', async () => {
    const holder = { id: 'p-youssef', civility: 'M', sex: 'M', first_name: 'Youssef', last_name: 'El Fassi', first_name_ar: null, last_name_ar: null, birth_date: '1995-07-21', cin: 'C771204', phone: null, city: 'Fès', is_archived: false, created_at: '2026-11-02T09:15:00.000Z', reasons: ['cin'] };
    serve({ 'POST /persons': refuse(409, 'possible_duplicate', 'This person may already be recorded', { candidates: [holder] }) });
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();

    await user.type(screen.getByLabelText(/^Prénom\b(?! en)/), 'Yassine');
    await user.type(screen.getByLabelText(/^Nom\b(?! en)/), 'El Fassi');
    await user.type(screen.getByLabelText(/^CIN/), 'C771204');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));

    const dialog = await screen.findByRole('dialog', { name: 'Cette personne existe peut-être déjà' });
    expect(within(dialog).getByText('Même CIN')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Créer quand même' })).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Ouvrir la fiche' })).toBeTruthy();
  });

  it('puts a rule the server refused into words, and its field problems under the fields', async () => {
    let answer: Reply = refuse(422, 'civility_sex_mismatch', 'The civility and the sex do not agree');
    serve({ 'POST /persons': () => answer });
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();

    await user.type(screen.getByLabelText(/^Prénom\b(?! en)/), 'Amina');
    await user.type(screen.getByLabelText(/^Nom\b(?! en)/), 'El Fassi');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));
    expect(await screen.findByText('La civilité et le sexe ne concordent pas.')).toBeTruthy();

    answer = refuse(400, 'validation', 'Invalid body', { issues: [{ path: 'email', message: 'Invalid email address' }] });
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));
    expect(await screen.findByText('Adresse e-mail non valide')).toBeTruthy();
  });
});

describe('/customers/:id/edit', () => {
  it('loads the person, saves the change with PATCH and returns to the file', async () => {
    const calls = serve({ ...customerFile(), 'PATCH /persons/p-amina': { ...AMINA_FILE, city: 'Meknès' } });
    const { user, router } = open('/customers/p-amina/edit', ['crm.read', 'crm.write']);

    const city = (await screen.findByLabelText('Ville')) as HTMLInputElement;
    expect(city.value).toBe('Fès');
    expect((screen.getByLabelText(/^CIN/) as HTMLInputElement).value).toBe('C482913');
    expect(screen.queryByLabelText(/^N° de passeport/)).toBeNull();

    await user.clear(city);
    await user.type(city, 'Meknès');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/p-amina'));
    const patch = sent(calls, 'PATCH', '/persons/p-amina')[0];
    expect(patch?.body).toMatchObject({ first_name: 'Amina', last_name: 'El Fassi', city: 'Meknès', cin: 'C482913' });
    expect(patch?.body).not.toHaveProperty('passport');
    expect(patch?.body).not.toHaveProperty('branch_id');
  });

  it('is closed to a user who may only read', async () => {
    const calls = serve(customerFile());
    open('/customers/p-amina/edit', ['crm.read']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

// --- /customers/:id -----------------------------------------------------------------------------------------------------

describe('/customers/:id', () => {
  it('shows the identity, the papers with the passport verdict, and the main action', async () => {
    const calls = serve(customerFile());
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write', 'bookings.read', 'bookings.write', 'payments.read']);

    expect(await screen.findByRole('heading', { name: 'Amina El Fassi' })).toBeTruthy();
    expect(screen.getByText('أمينة الفاسي')).toBeTruthy();
    expect(screen.getByText('C482913')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nouveau dossier' }).getAttribute('href')).toBe('/bookings/new?person_id=p-amina');
    expect(screen.getByRole('link', { name: 'Modifier' }).getAttribute('href')).toBe('/customers/p-amina/edit');
    // Who may prepare a message (here through the right to read files) gets the way to the WhatsApp page.
    expect(screen.getByRole('link', { name: 'Message WhatsApp' }).getAttribute('href')).toBe('/messages/whatsapp/person/p-amina');

    expect(screen.getByText('XA1234567')).toBeTruthy();
    expect((await screen.findAllByText('Passeport valable pour ce voyage')).length).toBeGreaterThan(0);

    // The verdict is the server's, asked again for the travel date typed.
    const tooSoon = { ...CHECK_OK, ok: false, reason: 'expires_too_soon', on: '2028-02-01', required_until: '2028-08-01' };
    serve({ ...customerFile(), 'GET /persons/p-amina/passport-check': (call: Call) => (call.query.get('on') === '2028-02-01' ? tooSoon : CHECK_OK) });
    await user.type(screen.getByLabelText('Date du voyage'), '2028-02-01');
    expect((await screen.findAllByText('Passeport expirant trop tôt')).length).toBeGreaterThan(0);
    expect(sent(calls, 'GET', '/persons/p-amina/passport-check')[0]?.query.get('on')).toBeNull();
  });

  it('adds a document with its scan: the document, then the file, then the link between them', async () => {
    const created = { ...PASSPORT, id: 'd-cin', kind: 'cin', number: 'C482913', expires_on: '2030-01-01', issued_on: null, surname_latin: null, given_names_latin: null, is_primary: true };
    const calls = serve(
      customerFile({
        'POST /persons/p-amina/documents': created,
        'POST /attachments': { id: 'att-1', agency_id: 'a1', entity_type: 'person_document', entity_id: 'd-cin', kind: 'scan', file_name: 'cin.pdf', mime_type: 'application/pdf', size_bytes: 9, sha256: 'x', uploaded_by: 'u1', uploaded_by_name: 'Salma Bennani', created_at: '2027-01-05T10:00:00.000Z' },
        'PATCH /persons/p-amina/documents/d-cin': { ...created, attachment_id: 'att-1' },
      }),
    );
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });

    await user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Type de document/), 'cin');
    await user.type(within(dialog).getByLabelText(/^Numéro/), 'c 482913');
    await user.type(within(dialog).getByLabelText(/^Date d'expiration/), '2030-01-01');
    const file = new File(['%PDF-1.4 '], 'cin.pdf', { type: 'application/pdf' });
    await user.upload(dialog.querySelector('input[type="file"]') as HTMLInputElement, file);
    expect(within(dialog).getByText('cin.pdf')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent(calls, 'PATCH', '/persons/p-amina/documents/d-cin')).toHaveLength(1));
    const post = sent(calls, 'POST', '/persons/p-amina/documents')[0];
    expect(post?.body).toEqual({ kind: 'cin', number: 'C482913', issuing_country: 'MAR', issued_on: null, expires_on: '2030-01-01', is_primary: false, notes: null });
    expect(post?.headers['idempotency-key']).toMatch(/\S{8,}/);
    const upload = sent(calls, 'POST', '/attachments')[0];
    expect(Object.fromEntries(upload?.query ?? [])).toEqual({ entity_type: 'person_document', entity_id: 'd-cin', kind: 'scan', file_name: 'cin.pdf' });
    expect(upload?.headers['content-type']).toBe('application/pdf');
    expect(sent(calls, 'PATCH', '/persons/p-amina/documents/d-cin')[0]?.body).toEqual({ attachment_id: 'att-1' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('refuses a passport without its expiry date before asking the server', async () => {
    const calls = serve(customerFile());
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });

    await user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Numéro/), 'XB7654321');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText("Indiquez la date d'expiration du passeport.")).toBeTruthy();
    expect(sent(calls, 'POST', '/persons/p-amina/documents')).toHaveLength(0);
  });

  it('deletes a document only after the user confirms', async () => {
    const calls = serve(customerFile({ 'GET /attachments': { items: [], total: 0 }, 'DELETE /persons/p-amina/documents/d-passport': { ok: true } }));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });

    await user.click(screen.getByRole('button', { name: 'Actions sur : Passeport' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Supprimer' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText('Supprimer « Passeport XA1234567 » ?')).toBeTruthy();
    expect(sent(calls, 'DELETE', '/persons/p-amina/documents/d-passport')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/persons/p-amina/documents/d-passport')).toHaveLength(1));
  });

  it('shows the family links, adds one and says in words why the server refuses another', async () => {
    const FATIMA = { ...AMINA, id: 'p-fatima', first_name: 'Fatima', last_name: 'Zahraoui', first_name_ar: null, last_name_ar: null, cin: 'D100200', phone: '+212661000009' };
    const calls = serve(
      customerFile({
        'GET /persons': { items: [FATIMA], total: 1 },
        'POST /persons/p-amina/relations': (call: Call) =>
          (call.body as { relation: string }).relation === 'mahram' ? refuse(422, 'mahram_must_be_male', 'A mahram is a man') : { ...SON, id: 'r-new', related_person_id: 'p-fatima', relation: 'sibling', inverse_relation: 'sibling' },
      }),
    );
    const { user } = open('/customers/p-amina?tab=family', ['crm.read', 'crm.write']);

    const link = await screen.findByRole('link', { name: /Youssef El Fassi/ });
    expect(link.getAttribute('href')).toBe('/customers/p-youssef');
    expect(screen.getByText('Fils / fille')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Ajouter un lien' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(within(dialog).getAllByText('Ce champ est obligatoire')).toHaveLength(2);
    expect(sent(calls, 'POST', '/persons/p-amina/relations')).toHaveLength(0);

    await user.type(within(dialog).getByRole('combobox', { name: /^Personne/ }), 'fatima');
    await user.click(await screen.findByRole('option', { name: /Fatima Zahraoui/ }));
    await user.selectOptions(within(dialog).getByLabelText(/^Lien/), 'mahram');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(await within(dialog).findByText('Un mahram est un homme.')).toBeTruthy();
    expect(sent(calls, 'POST', '/persons/p-amina/relations')).toHaveLength(0);

    await user.selectOptions(within(dialog).getByLabelText(/^Lien/), 'sibling');
    expect(within(dialog).getByText('Fatima Zahraoui est « Frère / sœur » de Amina El Fassi.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => expect(sent(calls, 'POST', '/persons/p-amina/relations')).toHaveLength(1));
    expect(sent(calls, 'POST', '/persons/p-amina/relations')[0]?.body).toEqual({ related_person_id: 'p-fatima', relation: 'sibling', notes: null });
  });

  it('removes a family link after confirmation', async () => {
    const calls = serve(customerFile({ 'DELETE /persons/p-amina/relations/r-son': { ok: true } }));
    const { user } = open('/customers/p-amina?tab=family', ['crm.read', 'crm.write']);

    await user.click(await screen.findByRole('button', { name: 'Retirer le lien avec Youssef El Fassi' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Retirer' }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/persons/p-amina/relations/r-son')).toHaveLength(1));
  });

  it('links the history to the bookings, and leaves out what the user may not read', async () => {
    serve(customerFile());
    open('/customers/p-amina?tab=history', ['crm.read', 'bookings.read', 'payments.read']);
    const booking = await screen.findByRole('link', { name: 'BV-2026-0042' });
    expect(booking.getAttribute('href')).toBe('/bookings/bk-1');
    expect(screen.getByText('Omra Février 2027')).toBeTruthy();
    expect(screen.getByText('Confirmée')).toBeTruthy();
    expect(screen.getByText('R-2026-0117')).toBeTruthy();
    expect(screen.getByText('Client · Voyageur')).toBeTruthy();
    cleanup();

    serve(customerFile({ 'GET /persons/p-amina/history': { bookings: null, payments: null, leads: [] } }));
    open('/customers/p-amina?tab=history', ['crm.read']);
    expect(await screen.findByText(/vos droits ne permettent pas de les consulter/)).toBeTruthy();
    expect(screen.queryByText('Paiements')).toBeNull();
    expect(screen.getByText('Aucune demande enregistrée')).toBeTruthy();
  });

  it('shows a reader nothing that writes', async () => {
    serve(customerFile());
    open('/customers/p-amina', ['crm.read']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    expect(screen.queryByRole('link', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Nouveau dossier' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Message WhatsApp' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ajouter un document' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions sur : Passeport' })).toBeNull();
  });

  it('archives after confirmation, and says when the person does not exist', async () => {
    let archived = false;
    const calls = serve(
      customerFile({
        'GET /persons/p-amina': () => ({ ...AMINA_FILE, is_archived: archived }),
        'PATCH /persons/p-amina': (call: Call) => {
          archived = (call.body as { is_archived: boolean }).is_archived;
          return { ...AMINA_FILE, is_archived: archived };
        },
      }),
    );
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archiver' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Archiver' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/persons/p-amina')[0]?.body).toEqual({ is_archived: true }));
    expect(await screen.findByText('Ce client est archivé')).toBeTruthy();
    cleanup();

    serve({});
    open('/customers/p-nobody', ['crm.read']);
    expect(await screen.findByText('Élément introuvable.')).toBeTruthy();
  });
});

// --- /organisations -------------------------------------------------------------------------------------------------

const SCHOOL = {
  id: 'o-school',
  agency_id: 'a1',
  name: 'Groupe scolaire Al Manar',
  kind: 'school',
  ice: '001234567000089',
  rc: '45120',
  if_no: '3301245',
  address: '8 avenue Hassan II',
  city: 'Rabat',
  contact_name: 'Khadija Idrissi',
  phone: '+212537000010',
  email: 'direction@almanar.example.test',
  notes: null,
  is_archived: false,
  created_at: '2026-10-01T08:00:00.000Z',
  updated_at: '2026-10-01T08:00:00.000Z',
};

describe('/organisations', () => {
  it('lists, filters by type and creates an organisation after checking the form', async () => {
    const calls = serve({
      'GET /organisations': { items: [SCHOOL], total: 1 },
      'POST /organisations': { ...SCHOOL, id: 'o-new', name: 'Association Tawassol', kind: 'association', booking_count: 0 },
      'GET /organisations/o-new': { ...SCHOOL, id: 'o-new', name: 'Association Tawassol', kind: 'association', booking_count: 0 },
    });
    const { user, router } = open('/organisations', ['crm.read', 'crm.write']);

    expect(await screen.findByText('Groupe scolaire Al Manar')).toBeTruthy();
    expect(screen.getByText('1 organisation')).toBeTruthy();
    expect(screen.getByText('Khadija Idrissi')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Type'), 'school');
    await waitFor(() => expect(sent(calls, 'GET', '/organisations').some((call) => call.query.get('kind') === 'school')).toBe(true));

    await user.click(screen.getByRole('button', { name: 'Nouvelle organisation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvelle organisation' });
    await user.type(within(dialog).getByLabelText(/^ICE/), '12345');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByText('Ce champ est obligatoire')).toBeTruthy();
    expect(within(dialog).getByText("L'ICE compte exactement 15 chiffres.")).toBeTruthy();
    expect(sent(calls, 'POST', '/organisations')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^Nom/), 'Association Tawassol');
    await user.selectOptions(within(dialog).getByLabelText('Type'), 'association');
    await user.clear(within(dialog).getByLabelText(/^ICE/));
    await user.type(within(dialog).getByLabelText(/^ICE/), '002345678000012');
    await user.type(within(dialog).getByLabelText('Téléphone'), '0537 00 00 20');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/organisations/o-new'));
    const post = sent(calls, 'POST', '/organisations')[0];
    expect(post?.body).toEqual({ name: 'Association Tawassol', kind: 'association', ice: '002345678000012', rc: null, if_no: null, address: null, city: null, contact_name: null, phone: '0537 00 00 20', email: null, notes: null });
    expect(post?.headers['idempotency-key']).toMatch(/\S{8,}/);
  });

  it('offers nothing that writes to a reader', async () => {
    serve({ 'GET /organisations': { items: [], total: 0 } });
    open('/organisations', ['crm.read']);
    expect(await screen.findByText('Aucune organisation enregistrée')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouvelle organisation' })).toBeNull();
  });
});

describe('/organisations/:id', () => {
  it('shows the organisation, saves an edit and explains why it cannot be deleted', async () => {
    const calls = serve({
      'GET /organisations/o-school': { ...SCHOOL, booking_count: 3 },
      'PATCH /organisations/o-school': (call: Call) => ({ ...SCHOOL, ...(call.body as object), booking_count: 3 }),
      'DELETE /organisations/o-school': refuse(409, 'still_referenced', 'This record is used by another one'),
      'GET /organisations': { items: [SCHOOL], total: 1 },
    });
    const { user } = open('/organisations/o-school', ['crm.read', 'crm.write']);

    expect(await screen.findByRole('heading', { name: 'Groupe scolaire Al Manar' })).toBeTruthy();
    expect(screen.getByText('001234567000089')).toBeTruthy();
    expect(screen.getByText('3 dossiers au nom de cette organisation')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Modifier' }));
    const dialog = await screen.findByRole('dialog');
    const city = within(dialog).getByLabelText('Ville') as HTMLInputElement;
    expect(city.value).toBe('Rabat');
    await user.clear(city);
    await user.type(city, 'Salé');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/organisations/o-school')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/organisations/o-school')[0]?.body).toMatchObject({ name: 'Groupe scolaire Al Manar', kind: 'school', city: 'Salé' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Supprimer' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(sent(calls, 'DELETE', '/organisations/o-school')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('Cette organisation ne peut pas être supprimée')).toBeTruthy();
    expect(screen.getByText(/Un dossier ou une facture la nomme/)).toBeTruthy();
  });

  it('shows a reader the facts and no action', async () => {
    serve({ 'GET /organisations/o-school': { ...SCHOOL, booking_count: 0 } });
    open('/organisations/o-school', ['crm.read']);
    expect(await screen.findByRole('heading', { name: 'Groupe scolaire Al Manar' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
  });
});

// --- /leads ---------------------------------------------------------------------------------------------------------

const LEAD = {
  id: 'l-1',
  agency_id: 'a1',
  branch_id: 'b1',
  person_id: null,
  full_name: 'Rachid Benjelloun',
  phone: '+212662000111',
  interest_kind: 'umrah',
  interest_detail: 'Omra en février, 4 personnes, hôtel proche du Haram',
  departure_id: null,
  pax_count: 4,
  budget_minor: 9_000_000,
  source: 'whatsapp',
  status: 'contacted',
  lost_reason: null,
  assigned_to: 'u1',
  next_action_at: '2020-01-06T09:00:00.000Z',
  booking_id: null,
  notes: null,
  created_by: 'u1',
  created_at: '2026-12-20T10:00:00.000Z',
  updated_at: '2026-12-21T10:00:00.000Z',
  assigned_to_name: 'Salma Bennani',
  departure_code: null,
  departure_title: null,
  departure_departs_on: null,
  booking_ref: null,
  last_activity_at: '2026-12-21T10:00:00.000Z',
  ready_for_booking: false,
};

const CALL = { id: 'act-1', lead_id: 'l-1', kind: 'call', body: 'Rappeler après la prière du vendredi.', at: '2026-12-21T10:00:00.000Z', user_id: 'u1', user_name: 'Salma Bennani' };
const LEAD_FILE = { ...LEAD, person: null, activities: [CALL] };
const DIRECTORY = { items: [{ id: 'u1', full_name: 'Salma Bennani', branch_id: 'b1', is_active: true }, { id: 'u2', full_name: 'Omar Tahiri', branch_id: 'b1', is_active: true }], total: 2 };

describe('/leads', () => {
  it('lists the leads, by status, mine and due', async () => {
    const calls = serve({ 'GET /leads': { items: [LEAD], total: 1 }, 'GET /users/directory': DIRECTORY });
    const { user, router } = open('/leads', ['crm.read']);

    expect(await screen.findByText('Rachid Benjelloun')).toBeTruthy();
    expect(screen.getByText('1 prospect')).toBeTruthy();
    expect(screen.getByText('À relancer')).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('Contacté')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouveau prospect' })).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Devis envoyé' }));
    await waitFor(() => expect(sent(calls, 'GET', '/leads').some((call) => call.query.get('status') === 'quoted')).toBe(true));
    await user.click(screen.getByRole('switch', { name: 'Mes prospects' }));
    await waitFor(() => expect(sent(calls, 'GET', '/leads').some((call) => call.query.get('assigned_to') === 'u1' && call.query.get('status') === 'quoted')).toBe(true));
    await user.click(screen.getByRole('switch', { name: 'Relances à faire' }));
    await waitFor(() => expect(sent(calls, 'GET', '/leads').some((call) => call.query.get('due') === 'true')).toBe(true));
    expect(router.state.location.search).toContain('status=quoted');
  });

  it('records a new lead once the form is right', async () => {
    const calls = serve({ 'GET /leads': { items: [], total: 0 }, 'GET /users/directory': DIRECTORY, 'POST /leads': LEAD, 'GET /leads/l-1': LEAD_FILE });
    const { user, router } = open('/leads', ['crm.read', 'crm.write']);

    await user.click(await screen.findByRole('button', { name: 'Nouveau prospect' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouveau prospect' });
    await user.type(within(dialog).getByLabelText(/^Nom complet/), 'Rachid Benjelloun');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dialog).getByText('Indiquez un téléphone : sans lui, impossible de rappeler ce prospect.')).toBeTruthy();
    expect(sent(calls, 'POST', '/leads')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^Téléphone/), '0662 000 111');
    await user.selectOptions(within(dialog).getByLabelText('Type de voyage'), 'umrah');
    await user.selectOptions(within(dialog).getByLabelText('Origine'), 'whatsapp');
    await user.type(within(dialog).getByLabelText('Nombre de voyageurs'), '4');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/leads/l-1'));
    const post = sent(calls, 'POST', '/leads')[0];
    expect(post?.body).toEqual({
      full_name: 'Rachid Benjelloun',
      phone: '0662 000 111',
      interest_kind: 'umrah',
      interest_detail: null,
      departure_id: null,
      pax_count: 4,
      budget_minor: null,
      source: 'whatsapp',
      assigned_to: 'u1',
      next_action_at: null,
      notes: null,
    });
    expect(post?.headers['idempotency-key']).toMatch(/\S{8,}/);
  });

  it('opens the form for a customer when their file sends here', async () => {
    const calls = serve({ 'GET /leads': { items: [], total: 0 }, 'GET /users/directory': DIRECTORY, 'GET /persons/p-amina': AMINA_FILE, 'POST /leads': { ...LEAD, person_id: 'p-amina' }, 'GET /leads/l-1': LEAD_FILE });
    const { user } = open('/leads?new=1&person_id=p-amina', ['crm.read', 'crm.write']);

    const dialog = await screen.findByRole('dialog', { name: 'Nouveau prospect' });
    expect((within(dialog).getByLabelText(/^Nom complet/) as HTMLInputElement).value).toBe('Amina El Fassi');
    expect((within(dialog).getByLabelText(/^Téléphone/) as HTMLInputElement).value).toBe('+212661000001');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'POST', '/leads')).toHaveLength(1));
    expect(sent(calls, 'POST', '/leads')[0]?.body).toMatchObject({ person_id: 'p-amina', full_name: 'Amina El Fassi' });
  });
});

describe('/leads/:id', () => {
  it('shows the request and the exchanges, and notes a new one', async () => {
    const calls = serve({ 'GET /leads/l-1': LEAD_FILE, 'POST /leads/l-1/activities': { ...CALL, id: 'act-2', kind: 'quote_sent', body: 'Devis envoyé par WhatsApp', lead: { ...LEAD, status: 'quoted' } } });
    const { user } = open('/leads/l-1', ['crm.read', 'crm.write']);

    expect(await screen.findByRole('heading', { name: 'Rachid Benjelloun' })).toBeTruthy();
    expect(screen.getByText('Omra en février, 4 personnes, hôtel proche du Haram')).toBeTruthy();
    expect(screen.getByText('Rappeler après la prière du vendredi.')).toBeTruthy();
    expect(screen.getByText('Pas encore de fiche client')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Créer la fiche client' })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Type d'échange"), 'note');
    await user.click(screen.getByRole('button', { name: "Noter l'échange" }));
    expect(await screen.findByText('Une note a besoin de son texte.')).toBeTruthy();
    expect(sent(calls, 'POST', '/leads/l-1/activities')).toHaveLength(0);

    await user.selectOptions(screen.getByLabelText("Type d'échange"), 'quote_sent');
    await user.type(screen.getByLabelText(/^Ce qui a été dit/), 'Devis envoyé par WhatsApp');
    await user.click(screen.getByRole('button', { name: "Noter l'échange" }));
    await waitFor(() => expect(sent(calls, 'POST', '/leads/l-1/activities')).toHaveLength(1));
    const post = sent(calls, 'POST', '/leads/l-1/activities')[0];
    expect(post?.body).toEqual({ kind: 'quote_sent', body: 'Devis envoyé par WhatsApp' });
    expect(post?.headers['idempotency-key']).toMatch(/\S{8,}/);
    expect(await screen.findByText('Échange noté.')).toBeTruthy();
  });

  it('changes the status the way the server allows, with a reason when the lead is lost', async () => {
    let answer: unknown = refuse(422, 'bad_status', 'A lead cannot go from contacted to quoted', { from: 'contacted', to: 'quoted', allowed: ['lost'] });
    const calls = serve({ 'GET /leads/l-1': LEAD_FILE, 'POST /leads/l-1/status': () => answer });
    const { user } = open('/leads/l-1', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Rachid Benjelloun' });

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    // From "contacted" the server accepts "quoted" and "lost": nothing else is offered.
    expect(screen.getByRole('menuitem', { name: 'Marquer « Devis envoyé »' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Marquer « Contacté »' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Rouvrir le prospect' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Marquer « Devis envoyé »' }));
    await waitFor(() => expect(sent(calls, 'POST', '/leads/l-1/status')[0]?.body).toEqual({ status: 'quoted' }));
    expect(await screen.findByText("Cette action n'est pas possible dans l'état actuel de l'élément.")).toBeTruthy();

    answer = { ...LEAD, status: 'lost', lost_reason: 'Prix trop élevé' };
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Marquer perdu' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Marquer perdu' }));
    expect(within(dialog).getByText('Indiquez pourquoi ce prospect est perdu.')).toBeTruthy();
    expect(sent(calls, 'POST', '/leads/l-1/status')).toHaveLength(1);
    await user.type(within(dialog).getByLabelText(/^Raison/), 'Prix trop élevé');
    await user.click(within(dialog).getByRole('button', { name: 'Marquer perdu' }));
    await waitFor(() => expect(sent(calls, 'POST', '/leads/l-1/status')).toHaveLength(2));
    expect(sent(calls, 'POST', '/leads/l-1/status')[1]?.body).toEqual({ status: 'lost', lost_reason: 'Prix trop élevé' });
  });

  it('turns the lead into a customer, or links the file the server recognised', async () => {
    const candidate = { id: 'p-rachid', civility: 'M', sex: 'M', first_name: 'Rachid', last_name: 'Benjelloun', first_name_ar: null, last_name_ar: null, birth_date: null, cin: null, phone: '+212662000111', city: 'Casablanca', is_archived: false, created_at: '2026-01-02T09:15:00.000Z', reasons: ['phone_first_name'] };
    const calls = serve({
      'GET /leads/l-1': LEAD_FILE,
      'POST /leads/l-1/convert': (call: Call) =>
        (call.body as { person_id?: string }).person_id
          ? { lead: { ...LEAD, person_id: 'p-rachid' }, person: { id: 'p-rachid' }, person_created: false }
          : refuse(409, 'possible_duplicate', 'This person may already be recorded', { candidates: [candidate] }),
    });
    const { user } = open('/leads/l-1', ['crm.read', 'crm.write']);

    await user.click(await screen.findByRole('button', { name: 'Créer la fiche client' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText(/^Prénom/) as HTMLInputElement).value).toBe('Rachid');
    expect((within(dialog).getByLabelText(/^Nom/) as HTMLInputElement).value).toBe('Benjelloun');
    await user.click(within(dialog).getByRole('button', { name: 'Créer la fiche client' }));

    expect(await within(dialog).findByText('Même téléphone et même prénom')).toBeTruthy();
    expect(sent(calls, 'POST', '/leads/l-1/convert')[0]?.body).toEqual({ person: { first_name: 'Rachid', last_name: 'Benjelloun' } });
    await user.click(within(dialog).getByRole('button', { name: "C'est cette personne" }));
    await waitFor(() => expect(sent(calls, 'POST', '/leads/l-1/convert')).toHaveLength(2));
    expect(sent(calls, 'POST', '/leads/l-1/convert')[1]?.body).toEqual({ person_id: 'p-rachid' });
    expect(await screen.findByText('Prospect relié à la fiche client.')).toBeTruthy();
  });

  it('leads to the booking form once there is a customer, and attaches the booking that wins it', async () => {
    const linked = { ...LEAD_FILE, person_id: 'p-amina', ready_for_booking: true, person: { id: 'p-amina', civility: 'MME', sex: 'F', first_name: 'Amina', last_name: 'El Fassi', first_name_ar: null, last_name_ar: null, birth_date: null, cin: null, phone: null, city: 'Fès', is_archived: false } };
    const booking = { id: 'bk-1', ref: 'BV-2026-0042', status: 'confirmed', customer_name: 'Amina El Fassi', departure_title: 'Omra Février 2027', total_minor: 2_450_000, currency: 'MAD' };
    const calls = serve({ 'GET /leads/l-1': linked, 'GET /bookings': { items: [booking], total: 1 }, 'PATCH /leads/l-1': { ...LEAD, status: 'won', booking_id: 'bk-1', booking_ref: 'BV-2026-0042' } });
    const { user } = open('/leads/l-1', ['crm.read', 'crm.write', 'bookings.read', 'bookings.write']);

    const main = await screen.findByRole('link', { name: 'Nouveau dossier' });
    expect(main.getAttribute('href')).toBe('/bookings/new?lead_id=l-1&person_id=p-amina');
    expect(screen.getByRole('link', { name: /Amina El Fassi/ }).getAttribute('href')).toBe('/customers/p-amina');
    expect(screen.queryByRole('button', { name: 'Créer la fiche client' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rattacher un dossier' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Rattacher un dossier' }));
    expect(within(dialog).getByText('Ce champ est obligatoire')).toBeTruthy();
    await user.type(within(dialog).getByRole('combobox'), 'BV-2026');
    await user.click(await screen.findByRole('option', { name: /BV-2026-0042/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Rattacher un dossier' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/leads/l-1')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/leads/l-1')[0]?.body).toEqual({ booking_id: 'bk-1' });
  });

  it('edits the lead with what it already holds', async () => {
    const calls = serve({ 'GET /leads/l-1': LEAD_FILE, 'GET /users/directory': DIRECTORY, 'PATCH /leads/l-1': { ...LEAD, pax_count: 6 } });
    const { user } = open('/leads/l-1', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Rachid Benjelloun' });

    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }));
    const dialog = await screen.findByRole('dialog');
    const pax = within(dialog).getByLabelText('Nombre de voyageurs') as HTMLInputElement;
    expect(pax.value).toBe('4');
    await waitFor(() => expect((within(dialog).getByLabelText('Suivi par') as HTMLSelectElement).value).toBe('u1'));
    await user.clear(pax);
    await user.type(pax, '6');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/leads/l-1')).toHaveLength(1));
    const body = sent(calls, 'PATCH', '/leads/l-1')[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ full_name: 'Rachid Benjelloun', pax_count: 6, budget_minor: 9_000_000, source: 'whatsapp', assigned_to: 'u1', next_action_at: '2020-01-06T09:00:00.000Z' });
    expect(body).not.toHaveProperty('person_id');
    expect(body).not.toHaveProperty('booking_id');
  });

  it('shows a reader the lead and nothing that changes it', async () => {
    serve({ 'GET /leads/l-1': { ...LEAD_FILE, status: 'lost', lost_reason: 'Parti chez un concurrent' } });
    open('/leads/l-1', ['crm.read']);
    expect(await screen.findByRole('heading', { name: 'Rachid Benjelloun' })).toBeTruthy();
    expect(screen.getByText('Parti chez un concurrent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: "Noter l'échange" })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Créer la fiche client' })).toBeNull();
  });
});
