// @vitest-environment jsdom
// The import screens (a customer list or a departure's traveller list from an Excel or CSV file), drawn in a
// browser-like page inside the shell's providers, against a made-up server that answers with the shapes of
// apps/server/src/modules/crm/import.ts. People and numbers are invented.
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

// The real registry loads every module of the application; these tests draw this one alone.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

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

const refuse = (status: number, code: string, message: string, details?: unknown) => new Reply(status, { error: { code, message, details } });

type Route = unknown | ((call: Call) => unknown);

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

// --- The page around the module's routes --------------------------------------------------------------------------------

function me(permissions: Permission[]): Me {
  return {
    user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false },
    agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
    permissions,
    branch_ids: null,
    branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
    server_time: '2027-01-05T10:00:00.000Z',
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

const DICTIONARIES = [SHELL_DICTIONARY, ...(crm.i18n ? [crm.i18n] : [])];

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

// --- Made-up imports -----------------------------------------------------------------------------------------------------

const DEPARTURE_ID = '0b6f1c1e-5a53-4c0e-9d0a-3f1f1a2b3c4d';
const WRITE: Permission[] = ['crm.read', 'crm.write'];

const FIELDS = ['civility', 'sex', 'last_name', 'first_name', 'full_name', 'full_name_first', 'last_name_ar', 'first_name_ar', 'birth_date', 'birth_place', 'nationality', 'cin', 'phone', 'phone2', 'whatsapp', 'email', 'address', 'city', 'profession', 'emergency_name', 'emergency_phone', 'special_needs', 'notes', 'passport_number', 'passport_issued_on', 'passport_expires_on', 'passport_country', 'family_group', 'relation'];

const DRAFT = {
  id: 'imp-1',
  status: 'draft',
  purpose: 'customers',
  departure_id: null,
  file_name: 'clients-agence.xlsx',
  file_kind: 'xlsx',
  attachment_id: 'att-9',
  sheet_name: 'Clients',
  header_row: 1,
  options: {},
  created_at: '2027-01-05T09:00:00.000Z',
  created_by: 'u1',
  created_by_name: 'Salma Bennani',
  confirmed_at: null,
  fields: FIELDS,
  departure: null,
  sheets: [
    { name: 'Clients', lines: 6 },
    { name: 'Anciens', lines: 40 },
  ],
  columns: [
    { index: 0, title: 'Nom', field: 'last_name', samples: ['EL FASSI', 'BENALI'] },
    { index: 1, title: 'Prénom', field: 'first_name', samples: ['Amina', 'Youssef'] },
    { index: 2, title: 'Né(e) le', field: 'birth_date', samples: ['14/03/1968', '1975-11-02'] },
    { index: 3, title: 'GSM', field: 'phone', samples: ['0661000001'] },
    { index: 5, title: '', field: null, samples: ['vu au salon'] },
  ],
  mapping_problems: [],
};

const PERSON = { civility: null, sex: null, first_name_ar: null, last_name_ar: null, birth_date: null, cin: null, phone: null, city: null };

function line(number: number, over: Record<string, unknown>) {
  return {
    line: number,
    cells: {},
    person: { ...PERSON },
    passport: null,
    passport_number: null,
    family: null,
    relation: null,
    room: null,
    errors: [],
    warnings: [],
    suggestion: 'create',
    candidates: [],
    merge: null,
    seat: null,
    booked: null,
    ...over,
  };
}

const AMINA = { id: 'p-amina', civility: 'MME', sex: 'F', first_name: 'Amina', last_name: 'El Fassi', first_name_ar: 'أمينة', last_name_ar: 'الفاسي', birth_date: '1968-03-14', cin: 'C482913', phone: '+212661000001', city: 'Fès', is_archived: false };
const YOUSSEF = { id: 'p-youssef', civility: 'M', sex: 'M', first_name: 'Youssef', last_name: 'Benali', first_name_ar: null, last_name_ar: null, birth_date: '1975-11-02', cin: null, phone: '+212661000002', city: 'Rabat', is_archived: false };

const LINES = [
  line(2, {
    person: { ...PERSON, first_name: 'Amina', last_name: 'EL FASSI', birth_date: '1968-03-14', cin: 'C482913', phone: '+212661000001' },
    suggestion: 'merge',
    candidates: [{ person_id: 'p-amina', line: null, reasons: ['cin'], person: AMINA }],
    merge: { person_id: 'p-amina', line: null, fills: ['city', 'profession'], differs: ['phone'], adds_passport: true },
  }),
  line(3, {
    person: { ...PERSON, first_name: 'Youssef', last_name: 'BENALI', phone: '+212661000002' },
    warnings: [{ code: 'birth_date_missing', field: 'birth_date' }],
    suggestion: 'decide',
    candidates: [{ person_id: 'p-youssef', line: null, reasons: ['phone_first_name'], person: YOUSSEF }],
  }),
  line(4, { person: { ...PERSON, first_name: 'Khadija', last_name: 'ALAOUI', first_name_ar: 'خديجة', last_name_ar: 'العلوي', sex: 'F' }, family: 'f1' }),
  line(5, { cells: { last_name: 'TAZI', birth_date: '31/02/1980' }, person: { ...PERSON }, errors: [{ code: 'name_incomplete' }, { code: 'birth_date_unreadable', field: 'birth_date' }], suggestion: 'none' }),
];

const PREVIEW = {
  status: 'draft',
  counts: { lines: 4, empty: 1, errors: 1, warnings: 1, duplicates: 2, create: 1, merge: 1, decide: 1 },
  mapping_problems: [],
  departure: null,
  items: LINES,
  total: 4,
};

const COUNTS = { lines: 4, created: 2, merged: 1, skipped: 0, errors: 1, passports_added: 1, relations_added: 0, files_opened: 0, travellers_added: 0, already_booked: 0 };
const CONFIRMED = { ...DRAFT, status: 'confirmed', confirmed_at: '2027-01-05T09:10:00.000Z', sheets: undefined, columns: undefined, mapping_problems: undefined, counts: COUNTS, files: [] };

const OUTCOMES = {
  status: 'confirmed',
  counts: COUNTS,
  items: [
    { line: 2, name: 'Amina EL FASSI', outcome: 'merged', person_id: 'p-amina' },
    { line: 3, name: 'Youssef BENALI', outcome: 'created', person_id: 'p-new-1', problems: ['birth_date_missing'] },
    { line: 4, name: 'Khadija ALAOUI', outcome: 'created', person_id: 'p-new-2' },
    { line: 5, name: 'TAZI', outcome: 'error', problems: ['name_incomplete', 'birth_date_unreadable'] },
  ],
  total: 4,
};

const HISTORY = {
  items: [
    { id: 'imp-1', status: 'draft', purpose: 'customers', departure_id: null, departure_code: null, departure_title: null, file_name: 'clients-agence.xlsx', file_kind: 'xlsx', attachment_id: 'att-9', created_at: '2027-01-05T09:00:00.000Z', created_by: 'u1', created_by_name: 'Salma Bennani', confirmed_at: null, counts: null },
    { id: 'imp-0', status: 'confirmed', purpose: 'departure', departure_id: DEPARTURE_ID, departure_code: 'OMR-0327', departure_title: 'Omra Ramadan', file_name: 'liste-omra.xlsx', file_kind: 'xlsx', attachment_id: 'att-8', created_at: '2027-01-04T09:00:00.000Z', created_by: 'u1', created_by_name: 'Salma Bennani', confirmed_at: '2027-01-04T09:20:00.000Z', counts: { ...COUNTS, created: 38, merged: 4 } },
  ],
  total: 2,
};

const xlsx = (name = 'clients-agence.xlsx', size = 12) => new File([new Uint8Array(size)], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
const picker = () => document.querySelector('input[type="file"]') as HTMLInputElement;

// --- /customers ----------------------------------------------------------------------------------------------------------

describe('the way in', () => {
  it('is a link on the customers list', async () => {
    serve({ 'GET /persons': { items: [], total: 0 } });
    open('/customers', WRITE);
    const link = await screen.findByRole('link', { name: 'Importer' });
    expect(link.getAttribute('href')).toBe('/customers/import');
  });
});

// --- /customers/import ---------------------------------------------------------------------------------------------------

describe('/customers/import', () => {
  it('sends the file as it is and opens the draft the server made of it', async () => {
    const calls = serve({ 'GET /person-imports': HISTORY, 'POST /person-imports': DRAFT, 'GET /person-imports/imp-1': DRAFT });
    const { user, router } = open('/customers/import', WRITE);
    expect(await screen.findByRole('heading', { name: 'Importer une liste de clients' })).toBeTruthy();

    await user.upload(picker(), xlsx());
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/import/imp-1'));
    const post = sent(calls, 'POST', '/person-imports')[0];
    expect(Object.fromEntries(post?.query ?? [])).toEqual({ file_name: 'clients-agence.xlsx', purpose: 'customers' });
    expect(post?.headers['content-type']).toBe('application/octet-stream');
    expect(post?.body).toBeInstanceOf(File);
  });

  it('lists the imports made so far, filters them and opens one from its row', async () => {
    const calls = serve({ 'GET /person-imports': HISTORY, 'GET /person-imports/imp-0': refuse(404, 'not_found', 'Import not found') });
    const { user, router } = open('/customers/import', ['crm.read']);
    const table = await screen.findByRole('table', { name: 'Imports' });
    expect(within(table).getByText('clients-agence.xlsx')).toBeTruthy();
    expect(within(table).getByText('À terminer')).toBeTruthy();
    expect(within(table).getByText('38 créés · 4 complétés')).toBeTruthy();
    expect(within(table).getByText('OMR-0327')).toBeTruthy();
    // A reader starts no import.
    expect(picker()).toBeNull();
    expect(screen.getByText(/pas en lancer/)).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Importé' }));
    await waitFor(() => expect(sent(calls, 'GET', '/person-imports').at(-1)?.query.get('status')).toBe('confirmed'));

    await user.click(within(table).getByText('liste-omra.xlsx'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/import/imp-0'));
  });

  it('says in words why a file is refused, and refuses a file over 5 MB without sending it', async () => {
    const calls = serve({ 'GET /person-imports': { items: [], total: 0 }, 'POST /person-imports': refuse(422, 'unreadable_file', 'Old Excel files (.xls) are not read', { reason: 'old_excel' }) });
    const { user } = open('/customers/import', WRITE);
    expect(await screen.findByText('Aucun import pour le moment')).toBeTruthy();

    await user.upload(picker(), xlsx('ancien.xlsx'));
    expect(await screen.findByText(/ancien fichier Excel \(\.xls\)/)).toBeTruthy();
    expect(sent(calls, 'POST', '/person-imports')).toHaveLength(1);

    await user.upload(picker(), xlsx('enorme.xlsx', 5 * 1024 * 1024 + 1));
    expect(await screen.findByText(/dépasse 5 Mo/)).toBeTruthy();
    expect(sent(calls, 'POST', '/person-imports')).toHaveLength(1);
  });

  it('sends a traveller list for the departure the address names, to whoever may open files', async () => {
    const routes = {
      'GET /person-imports': { items: [], total: 0 },
      [`GET /departures/${DEPARTURE_ID}`]: { id: DEPARTURE_ID, code: 'OMR-0327', title: 'Omra Ramadan' },
      'POST /person-imports': { ...DRAFT, purpose: 'departure', departure_id: DEPARTURE_ID },
      'GET /person-imports/imp-1': refuse(404, 'not_found', 'Import not found'),
    };
    const calls = serve(routes);
    const { user } = open(`/customers/import?departure_id=${DEPARTURE_ID}`, [...WRITE, 'bookings.write', 'departures.read']);
    expect(await screen.findByRole('heading', { name: 'Importer une liste de voyageurs' })).toBeTruthy();
    expect(await screen.findByText('Départ OMR-0327 · Omra Ramadan')).toBeTruthy();
    expect(sent(calls, 'GET', '/person-imports')[0]?.query.get('departure_id')).toBe(DEPARTURE_ID);

    await user.upload(picker(), xlsx('liste-omra.xlsx'));
    await waitFor(() => expect(sent(calls, 'POST', '/person-imports')).toHaveLength(1));
    expect(Object.fromEntries(sent(calls, 'POST', '/person-imports')[0]?.query ?? [])).toEqual({ file_name: 'liste-omra.xlsx', purpose: 'departure', departure_id: DEPARTURE_ID });
    cleanup();

    serve(routes);
    open(`/customers/import?departure_id=${DEPARTURE_ID}`, WRITE);
    expect(await screen.findByText(/demande aussi le droit d'ouvrir des dossiers/)).toBeTruthy();
    expect(picker()).toBeNull();
  });

  it('is closed to a user who may not read customers, and speaks Arabic', async () => {
    const calls = serve({});
    open('/customers/import', ['bookings.read']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(calls).toHaveLength(0);
    cleanup();

    serve({ 'GET /person-imports': { items: [], total: 0 } });
    open('/customers/import', WRITE, 'ar');
    expect(await screen.findByRole('heading', { name: 'استيراد لائحة الزبناء' })).toBeTruthy();
    expect(await screen.findByText('لا توجد أي عملية استيراد بعد')).toBeTruthy();
  });
});

// --- /customers/import/:id, a draft --------------------------------------------------------------------------------------

describe('/customers/import/:id, the columns', () => {
  it('shows what the program matched, and saves the corrections before the lines are checked', async () => {
    const calls = serve({ 'GET /person-imports/imp-1': DRAFT, 'PUT /person-imports/imp-1/mapping': DRAFT, 'GET /person-imports/imp-1/rows': PREVIEW });
    const { user, router } = open('/customers/import/imp-1', WRITE);
    expect(await screen.findByRole('heading', { name: 'clients-agence.xlsx' })).toBeTruthy();
    const table = screen.getByRole('table', { name: 'À quoi correspond chaque colonne ?' });
    expect(within(table).getByText('14/03/1968')).toBeTruthy();
    expect(within(table).getByText('Colonne F (sans titre)')).toBeTruthy();
    expect((screen.getByLabelText('Correspondance de la colonne Nom') as HTMLSelectElement).value).toBe('last_name');
    // A field already given to a column is not offered to another.
    const notes = screen.getByLabelText('Correspondance de la colonne Colonne F (sans titre)') as HTMLSelectElement;
    expect((within(notes).getByRole('option', { name: 'Téléphone' }) as HTMLOptionElement).disabled).toBe(true);

    await user.selectOptions(notes, 'notes');
    await user.selectOptions(screen.getByLabelText('Correspondance de la colonne GSM'), 'whatsapp');
    await user.click(screen.getByRole('button', { name: 'Vérifier les lignes' }));

    await waitFor(() => expect(sent(calls, 'PUT', '/person-imports/imp-1/mapping')).toHaveLength(1));
    expect(sent(calls, 'PUT', '/person-imports/imp-1/mapping')[0]?.body).toEqual({ columns: ['last_name', 'first_name', 'birth_date', 'whatsapp', null, 'notes'], remember: true });
    await waitFor(() => expect(router.state.location.search).toBe('?step=check'));
    expect(await screen.findByRole('table', { name: 'Lignes du fichier' })).toBeTruthy();
  });

  it('asks for the name columns before going on, and reads another sheet or title line on request', async () => {
    const calls = serve({
      'GET /person-imports/imp-1': DRAFT,
      'PUT /person-imports/imp-1/mapping': (call: Call) => ({ ...DRAFT, ...(call.body as object), columns: [{ index: 0, title: 'الاسم الكامل', field: 'full_name', samples: ['الفاسي أمينة'] }] }),
    });
    const { user } = open('/customers/import/imp-1', WRITE);
    await screen.findByRole('heading', { name: 'clients-agence.xlsx' });

    await user.selectOptions(screen.getByLabelText('Correspondance de la colonne Prénom'), '');
    expect(screen.getByText(/Indiquez la colonne du nom et celle du prénom/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Vérifier les lignes' }) as HTMLButtonElement).disabled).toBe(true);

    await user.selectOptions(screen.getByLabelText('Feuille'), 'Anciens');
    await waitFor(() => expect(sent(calls, 'PUT', '/person-imports/imp-1/mapping')[0]?.body).toEqual({ sheet_name: 'Anciens' }));
    // The server read the titles again: the columns start afresh from its answer.
    expect((await screen.findByLabelText('Correspondance de la colonne الاسم الكامل') as HTMLSelectElement).value).toBe('full_name');

    const row = screen.getByLabelText(/^Ligne des titres/);
    await user.clear(row);
    await user.type(row, '3');
    await user.click(screen.getByRole('button', { name: 'Relire' }));
    await waitFor(() => expect(sent(calls, 'PUT', '/person-imports/imp-1/mapping')[1]?.body).toEqual({ header_row: 3 }));
  });

  it("asks a traveller list for the room and the tier of the lines that do not say", async () => {
    const departure = { id: DEPARTURE_ID, code: 'OMR-0327', title: 'Omra Ramadan', kind: 'umrah', status: 'open', departs_on: '2027-03-01', returns_on: '2027-03-15', currency: 'MAD', capacity: 45, tiers: [{ id: 't-eco', code: 'ECO', name: 'Économique' }, { id: 't-conf', code: 'CONF', name: 'Confort' }], sellable: true, seats_left: 40 };
    const draft = { ...DRAFT, purpose: 'departure', departure_id: DEPARTURE_ID, departure, options: { default_occupancy: 2, default_tier_id: null }, fields: [...FIELDS, 'room'] };
    const calls = serve({ 'GET /person-imports/imp-1': draft, 'PUT /person-imports/imp-1/mapping': draft, 'GET /person-imports/imp-1/rows': { ...PREVIEW, items: [], total: 0 } });
    const { user } = open('/customers/import/imp-1', [...WRITE, 'bookings.read', 'bookings.write']);
    expect(await screen.findByText('Départ OMR-0327 · Omra Ramadan')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Formule'), 't-conf');
    await user.selectOptions(screen.getByLabelText('Chambre'), '4');
    await user.click(screen.getByRole('button', { name: 'Vérifier les lignes' }));
    await waitFor(() => expect(sent(calls, 'PUT', '/person-imports/imp-1/mapping')).toHaveLength(1));
    expect(sent(calls, 'PUT', '/person-imports/imp-1/mapping')[0]?.body).toMatchObject({ options: { default_occupancy: 4, default_tier_id: 't-conf' }, remember: true });
  });
});

describe('/customers/import/:id, the lines', () => {
  const routes = (extra: Record<string, Route> = {}) => ({ 'GET /person-imports/imp-1': DRAFT, 'GET /person-imports/imp-1/rows': (call: Call) => (call.query.get('filter') === 'decide' ? { ...PREVIEW, items: [LINES[1]], total: 1 } : PREVIEW), ...extra });

  it('shows each line as understood, with its problems and the person it may already be', async () => {
    serve(routes());
    open('/customers/import/imp-1?step=check', WRITE);
    const table = await screen.findByRole('table', { name: 'Lignes du fichier' });
    expect(within(table).getByText('Amina EL FASSI')).toBeTruthy();
    expect(within(table).getByText('خديجة العلوي')).toBeTruthy();
    expect(within(table).getByText('Date de naissance illisible')).toBeTruthy();
    expect(within(table).getByText('Le nom ou le prénom manque')).toBeTruthy();
    expect(within(table).getByText('Laissée de côté')).toBeTruthy();
    expect(within(table).getByText('Même CIN')).toBeTruthy();
    expect(within(table).getByText('2 champs vides seront complétés')).toBeTruthy();
    expect(within(table).getByText('Le passeport sera ajouté')).toBeTruthy();
    expect(within(table).getByText(/Différent de la fiche, qui n'est pas modifiée : Téléphone/)).toBeTruthy();
    expect(screen.getByText('1 ligne vide ignorée')).toBeTruthy();

    // The program completes the record of the person with the same CIN, and does not offer a second record with it.
    const amina = screen.getByLabelText('Décision pour la ligne 2') as HTMLSelectElement;
    expect(amina.value).toBe('p:p-amina');
    expect(within(amina).queryByRole('option', { name: 'Créer une nouvelle fiche' })).toBeNull();
    // A new person is created unless the user leaves the line out.
    expect((screen.getByLabelText('Décision pour la ligne 4') as HTMLSelectElement).value).toBe('create');
  });

  it('waits for the decisions only a person can take, then imports after a confirmation', async () => {
    let confirmed = false;
    const calls = serve(
      routes({
        'GET /person-imports/imp-1': () => (confirmed ? CONFIRMED : DRAFT),
        'GET /person-imports/imp-1/rows': (call: Call) => (confirmed ? OUTCOMES : call.query.get('filter') === 'decide' ? { ...PREVIEW, items: [LINES[1]], total: 1 } : PREVIEW),
        'POST /person-imports/imp-1/confirm': () => {
          confirmed = true;
          return CONFIRMED;
        },
      }),
    );
    const { user } = open('/customers/import/imp-1?step=check', WRITE);
    await screen.findByRole('table', { name: 'Lignes du fichier' });
    const go = screen.getByRole('button', { name: 'Importer' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    expect(screen.getByText('1 ligne attend votre décision : même personne, ou nouvelle fiche ?')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Voir ces lignes' }));
    await waitFor(() => expect(sent(calls, 'GET', '/person-imports/imp-1/rows').at(-1)?.query.get('filter')).toBe('decide'));
    const youssef = await screen.findByLabelText('Décision pour la ligne 3');
    expect((youssef as HTMLSelectElement).value).toBe('');
    await user.selectOptions(youssef, 'Créer une nouvelle fiche');
    await waitFor(() => expect(go.disabled).toBe(false));
    expect(screen.queryByText(/attend votre décision/)).toBeNull();

    await user.click(go);
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('2 nouvelles fiches et 1 fiches complétées.')).toBeTruthy();
    expect(sent(calls, 'POST', '/person-imports/imp-1/confirm')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Importer' }));

    await waitFor(() => expect(sent(calls, 'POST', '/person-imports/imp-1/confirm')).toHaveLength(1));
    expect(sent(calls, 'POST', '/person-imports/imp-1/confirm')[0]?.body).toEqual({ decisions: { '3': { action: 'create' } } });
    // The page now shows what was done.
    expect(await screen.findByRole('table', { name: 'Ligne par ligne' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Voir les clients' })).toBeTruthy();
  });

  it('sends a merge or a skip as the server expects them, and says which line it refuses', async () => {
    const calls = serve(
      routes({ 'POST /person-imports/imp-1/confirm': refuse(422, 'decision_invalid', 'Some decisions cannot be applied', { lines: [{ line: 3, reason: 'cin_taken' }], count: 1 }) }),
    );
    const { user } = open('/customers/import/imp-1?step=check', WRITE);
    await screen.findByRole('table', { name: 'Lignes du fichier' });
    await user.selectOptions(screen.getByLabelText('Décision pour la ligne 3'), 'Compléter la fiche de Youssef Benali');
    await user.selectOptions(screen.getByLabelText('Décision pour la ligne 4'), 'Ne pas importer cette ligne');
    await user.selectOptions(screen.getByLabelText('Décision pour la ligne 2'), 'Ne pas importer cette ligne');
    // Back to what the program suggested: nothing is sent for that line.
    await user.selectOptions(screen.getByLabelText('Décision pour la ligne 2'), 'Compléter la fiche de Amina El Fassi');

    await user.click(screen.getByRole('button', { name: 'Importer' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('0 nouvelles fiches et 2 fiches complétées.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Importer' }));

    await waitFor(() => expect(sent(calls, 'POST', '/person-imports/imp-1/confirm')).toHaveLength(1));
    expect(sent(calls, 'POST', '/person-imports/imp-1/confirm')[0]?.body).toEqual({ decisions: { '3': { action: 'merge', person_id: 'p-youssef' }, '4': { action: 'skip' } } });
    expect(await screen.findByText(/Ligne 3 : cette CIN est déjà celle d’une autre personne/)).toBeTruthy();
  });

  it('shows the seats and the total a traveller list asks of its departure', async () => {
    const departure = { id: DEPARTURE_ID, code: 'OMR-0327', title: 'Omra Ramadan', kind: 'umrah', status: 'open', departs_on: '2027-03-01', returns_on: '2027-03-15', currency: 'MAD', capacity: 45, tiers: [], sellable: true, seats_left: 1 };
    const draft = { ...DRAFT, purpose: 'departure', departure_id: DEPARTURE_ID, departure };
    const seated = [
      line(2, { person: { ...PERSON, first_name: 'Amina', last_name: 'EL FASSI' }, family: 'f1', seat: { pax_type: 'adult', occupancy: 2, tier_id: null, price_minor: 1990000 } }),
      line(3, { person: { ...PERSON, first_name: 'Driss', last_name: 'EL FASSI' }, family: 'f1', seat: { pax_type: 'adult', occupancy: 2, tier_id: null, price_minor: 1990000 } }),
      line(4, {
        person: { ...PERSON, first_name: 'Youssef', last_name: 'BENALI' },
        suggestion: 'merge',
        candidates: [{ person_id: 'p-youssef', line: null, reasons: ['passport'], person: YOUSSEF }],
        merge: { person_id: 'p-youssef', line: null, fills: [], differs: [], adds_passport: false },
        warnings: [{ code: 'already_booked' }],
        booked: { booking_id: 'bk-7', ref: 'D-2027-0007' },
      }),
    ];
    serve({
      'GET /person-imports/imp-1': draft,
      'GET /person-imports/imp-1/rows': { ...PREVIEW, counts: { lines: 3, empty: 0, errors: 0, warnings: 1, duplicates: 1, create: 2, merge: 1, decide: 0 }, departure: { seats_left: 1, seats_needed: 2, files: 1, total_minor: 3980000, currency: 'MAD' }, items: seated, total: 3 },
    });
    open('/customers/import/imp-1?step=check', [...WRITE, 'bookings.read', 'bookings.write']);
    const table = await screen.findByRole('table', { name: 'Lignes du fichier' });
    expect(within(table).getAllByText(/Adulte/).length).toBe(2);
    expect(within(table).getByText('Voyage déjà sur ce départ, dossier D-2027-0007')).toBeTruthy();
    expect(screen.getByText(/n'a que 1 places libres pour 2 voyageurs/)).toBeTruthy();
    expect(screen.getByText('Dossiers à ouvrir')).toBeTruthy();
    expect(screen.getByText('Total des devis')).toBeTruthy();
  });

  it('shows a reader the lines and nothing that writes', async () => {
    serve(routes());
    open('/customers/import/imp-1', ['crm.read']);
    await screen.findByRole('table', { name: 'Lignes du fichier' });
    expect(screen.queryByRole('button', { name: 'Importer' })).toBeNull();
    expect(screen.queryByRole('button', { name: "Abandonner l'import" })).toBeNull();
    expect((screen.getByLabelText('Décision pour la ligne 4') as HTMLSelectElement).disabled).toBe(true);
  });

  it('abandons a draft only after the user confirms, then returns to the imports', async () => {
    const calls = serve(routes({ 'DELETE /person-imports/imp-1': { ok: true }, 'GET /person-imports': { items: [], total: 0 } }));
    const { user, router } = open('/customers/import/imp-1', WRITE);
    await screen.findByRole('heading', { name: 'clients-agence.xlsx' });
    await user.click(screen.getByRole('button', { name: "Abandonner l'import" }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Aucune personne n'a été enregistrée/)).toBeTruthy();
    expect(sent(calls, 'DELETE', '/person-imports/imp-1')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: "Abandonner l'import" }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/person-imports/imp-1')).toHaveLength(1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/import'));
  });
});

// --- /customers/import/:id, confirmed ------------------------------------------------------------------------------------

describe('/customers/import/:id, the result', () => {
  it('shows what the import did, line by line, with a link to each person', async () => {
    const calls = serve({ 'GET /person-imports/imp-1': CONFIRMED, 'GET /person-imports/imp-1/rows': OUTCOMES });
    const { user } = open('/customers/import/imp-1', ['crm.read']);
    expect(await screen.findByText('Import terminé')).toBeTruthy();
    expect(screen.getByText('Les personnes de la liste sont dans vos clients.')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Ligne par ligne' });
    expect(within(table).getByRole('link', { name: 'Amina EL FASSI' }).getAttribute('href')).toBe('/customers/p-amina');
    expect(within(table).getByText('Fiche complétée')).toBeTruthy();
    expect(within(table).getByText('En erreur')).toBeTruthy();
    expect(within(table).getByText('Date de naissance manquante')).toBeTruthy();
    expect(within(table).queryByRole('link', { name: 'TAZI' })).toBeNull();

    await user.click(screen.getByRole('radio', { name: 'Erreurs' }));
    await waitFor(() => expect(sent(calls, 'GET', '/person-imports/imp-1/rows').at(-1)?.query.get('filter')).toBe('errors'));
  });

  it('lists the files a traveller list opened on its departure', async () => {
    const departure = { id: DEPARTURE_ID, code: 'OMR-0327', title: 'Omra Ramadan', kind: 'umrah', status: 'open', departs_on: '2027-03-01', returns_on: '2027-03-15', currency: 'MAD', capacity: 45, tiers: [], sellable: true, seats_left: 38 };
    const done = { ...CONFIRMED, purpose: 'departure', departure_id: DEPARTURE_ID, departure, counts: { ...COUNTS, files_opened: 1, travellers_added: 2 }, files: [{ booking_id: 'bk-9', ref: 'D-2027-0009', travellers: 2, total_minor: 3980000, customer: 'Amina EL FASSI' }] };
    serve({ 'GET /person-imports/imp-1': done, 'GET /person-imports/imp-1/rows': { ...OUTCOMES, items: [{ line: 2, name: 'Amina EL FASSI', outcome: 'created', person_id: 'p-new-1', booking_id: 'bk-9', booking_ref: 'D-2027-0009' }], total: 1 } });
    open('/customers/import/imp-1', ['crm.read', 'bookings.read', 'departures.read']);
    const files = await screen.findByRole('table', { name: 'Dossiers ouverts sur le départ' });
    expect(within(files).getByRole('link', { name: 'D-2027-0009' }).getAttribute('href')).toBe('/bookings/bk-9');
    expect(screen.getByRole('link', { name: 'Voir le départ' }).getAttribute('href')).toBe(`/departures/${DEPARTURE_ID}`);
    expect(screen.getByText(/inscrites sur le départ/)).toBeTruthy();
  });

  it('says when the import does not exist', async () => {
    serve({ 'GET /person-imports/nope': refuse(404, 'not_found', 'Import not found') });
    open('/customers/import/nope', ['crm.read']);
    expect(await screen.findByText('Cet import est introuvable.')).toBeTruthy();
    const back = screen.getAllByRole('link', { name: 'Imports' });
    expect(back.at(-1)?.getAttribute('href')).toBe('/customers/import');
  });
});
