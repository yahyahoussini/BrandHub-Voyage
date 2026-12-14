// @vitest-environment jsdom
// The catalogue screens, drawn in a browser-like page inside the shell's providers, against a made-up server that answers
// with the shapes of apps/server/src/modules/catalogue and files. The agency, its suppliers and their prices are invented.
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
import catalogue from '../src/modules/catalogue';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

// --- A made-up server ----------------------------------------------------------------------------------------------------

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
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
    const call: Call = { method, path, query: url.searchParams, body: typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? null) };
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
    user: { id: 'u-karim', email: 'karim.alaoui@example.test', full_name: 'Karim Alaoui', locale: 'fr', branch_id: 'b-rab', must_change_password: false },
    agency: { id: 'a1', slug: 'safar-essai', trade_name: 'Safar Essai Voyages', legal_name: 'Safar Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
    permissions,
    branch_ids: null,
    branches: [{ id: 'b-rab', code: 'RAB', name: 'Rabat Agdal', city: 'Rabat', is_head_office: true, is_active: true }],
    server_time: '2027-01-05T10:00:00.000Z',
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

const DICTIONARIES = [SHELL_DICTIONARY, ...(catalogue.i18n ? [catalogue.i18n] : [])];

function open(path: string, permissions: Permission[], lang: Lang = 'fr') {
  const router = createMemoryRouter([...guardRoutes(catalogue.routes ?? []), { path: '*', element: <p>AUTRE PAGE</p> }], { initialEntries: [path] });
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

const WRITER: Permission[] = ['catalogue.read', 'catalogue.write'];
const READER: Permission[] = ['catalogue.read'];

// --- Records -------------------------------------------------------------------------------------------------------------

const STAMP = { created_at: '2026-10-01T09:00:00.000Z', updated_at: '2026-10-01T09:00:00.000Z' };

const RAWABI = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'saudi_umrah_company',
  name: 'Rawabi Al Haramain Essai',
  legal_name: 'Rawabi Al Haramain Essai Co.',
  country: 'SA',
  city: 'Makkah',
  contact_name: 'Abdelilah Fassi',
  phone: '+966 12 000 0001',
  email: 'ops@rawabi-essai.example.test',
  iata_code: null,
  licence_no: 'NSK-0001',
  default_currency: 'SAR',
  payment_terms: '30 % à la réservation',
  bank_details: null,
  notes: null,
  is_active: true,
  ...STAMP,
};

const ATLAS_AIR = { ...RAWABI, id: '22222222-2222-4222-8222-222222222222', kind: 'airline', name: 'Atlas Air Essai', legal_name: null, country: 'MA', city: 'Casablanca', iata_code: 'AE9', default_currency: 'MAD', licence_no: null };

const NUSUK_CONTRACT = {
  id: '33333333-3333-4333-8333-333333333333',
  supplier_id: RAWABI.id,
  kind: 'nusuk_agent',
  reference: 'NSK-1448-07',
  season_label: 'Omra 1448',
  starts_on: '2026-07-01',
  ends_on: '2027-04-30',
  currency: 'SAR',
  total_minor: 50_000_000,
  deposit_minor: 10_000_000,
  release_date: null,
  status: 'active',
  terms: null,
  attachment_id: null,
  notes: null,
  ...STAMP,
};

const SAFWA = {
  id: '44444444-4444-4444-8444-444444444444',
  supplier_id: RAWABI.id,
  name: 'Safwa Essai Tower',
  city: 'Makkah',
  country: 'SA',
  stars: 5,
  distance_m: 150,
  distance_label: '2 minutes à pied',
  address: 'Ajyad',
  map_url: null,
  notes: null,
  is_active: true,
  supplier_name: RAWABI.name,
};

const list = <T,>(items: T[], total = items.length) => ({ items, total });

// --- /suppliers ----------------------------------------------------------------------------------------------------------

describe('/suppliers', () => {
  it('lists the suppliers with their kind and filters by kind through the address', async () => {
    const calls = serve({ 'GET /suppliers': (call: Call) => (call.query.get('kind') === 'airline' ? list([ATLAS_AIR]) : list([ATLAS_AIR, RAWABI])) });
    const { user, router } = open('/suppliers', WRITER);

    expect(await screen.findByText('Rawabi Al Haramain Essai')).toBeTruthy();
    expect(screen.getByText('2 fournisseurs')).toBeTruthy();
    expect(screen.getAllByText('Société de Omra (Arabie saoudite)').length).toBeGreaterThan(0);
    expect(sent(calls, 'GET', '/suppliers')[0]?.query.get('active')).toBe('true');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'airline');
    await waitFor(() => expect(screen.queryByText('Rawabi Al Haramain Essai')).toBeNull());
    expect(router.state.location.search).toBe('?kind=airline');
    expect(sent(calls, 'GET', '/suppliers').at(-1)?.query.get('kind')).toBe('airline');
  });

  it('creates a supplier: refuses an empty form, sends the fields, then opens the new record', async () => {
    const calls = serve({
      'GET /suppliers': list([]),
      'POST /suppliers': (call: Call) => ({ ...RAWABI, ...(call.body as object), id: '55555555-5555-4555-8555-555555555555' }),
      'GET /suppliers/55555555-5555-4555-8555-555555555555': { ...RAWABI, id: '55555555-5555-4555-8555-555555555555', name: 'Barid Transport Essai', kind: 'transport', contracts: [] },
      'GET /attachments': list([]),
    });
    const { user, router } = open('/suppliers', WRITER);

    expect(await screen.findByText('Aucun fournisseur enregistré')).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Nouveau fournisseur' })[0]!);
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Créer le fournisseur' }));
    expect(dialog.getAllByText('Ce champ est obligatoire').length).toBe(2);
    expect(sent(calls, 'POST', '/suppliers')).toHaveLength(0);

    await user.selectOptions(dialog.getByLabelText(/^Type/), 'transport');
    await user.type(dialog.getByLabelText(/^Nom/), 'Barid Transport Essai');
    await user.type(dialog.getByLabelText(/^Pays/), 'ma');
    await user.type(dialog.getByLabelText(/^E-mail/), 'Contact@Barid-Essai.example.test');
    await user.click(dialog.getByRole('button', { name: 'Créer le fournisseur' }));

    await waitFor(() => expect(sent(calls, 'POST', '/suppliers')).toHaveLength(1));
    expect(sent(calls, 'POST', '/suppliers')[0]?.body).toMatchObject({ kind: 'transport', name: 'Barid Transport Essai', country: 'MA', email: 'contact@barid-essai.example.test', default_currency: 'MAD', legal_name: null });
    await waitFor(() => expect(router.state.location.pathname).toBe('/suppliers/55555555-5555-4555-8555-555555555555'));
  });

  it('hides the writing actions from a reader', async () => {
    serve({ 'GET /suppliers': list([RAWABI]) });
    open('/suppliers', READER);
    expect(await screen.findByText('Rawabi Al Haramain Essai')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouveau fournisseur' })).toBeNull();
  });

  it('is refused to a user without the catalogue right', async () => {
    serve({ 'GET /suppliers': list([RAWABI]) });
    open('/suppliers', ['crm.read']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
  });

  it('is written in Arabic', async () => {
    serve({ 'GET /suppliers': list([RAWABI]) });
    open('/suppliers', WRITER, 'ar');
    expect(await screen.findByRole('heading', { name: 'المورّدون' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'مورّد جديد' })).toBeTruthy();
  });
});

// --- /suppliers/:id ------------------------------------------------------------------------------------------------------

describe('/suppliers/:id', () => {
  it('shows the supplier, its contracts, and words a refusal of the server', async () => {
    const calls = serve({
      [`GET /suppliers/${RAWABI.id}`]: { ...RAWABI, contracts: [NUSUK_CONTRACT] },
      'GET /attachments': list([]),
      [`PATCH /suppliers/${RAWABI.id}`]: refuse(422, 'kind_in_use', 'This Saudi Umrah company has Nusuk contracts or departures: its kind cannot change.'),
    });
    const { user } = open(`/suppliers/${RAWABI.id}`, WRITER);

    expect(await screen.findByRole('heading', { name: 'Rawabi Al Haramain Essai' })).toBeTruthy();
    expect(screen.getByText('NSK-1448-07 · Omra 1448')).toBeTruthy();
    expect(screen.getByText('Actif')).toBeTruthy();
    expect(await screen.findByText('Aucun fichier pour ce fournisseur')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Modifier' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText(/^Type/), 'dmc');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));

    expect(await dialog.findByText(/son type ne peut plus changer/)).toBeTruthy();
    expect(sent(calls, 'PATCH', `/suppliers/${RAWABI.id}`)[0]?.body).toEqual({ kind: 'dmc' });
  });

  it('refuses a contract whose deposit is over its total before sending it', async () => {
    const calls = serve({ [`GET /suppliers/${RAWABI.id}`]: { ...RAWABI, contracts: [] }, 'GET /attachments': list([]) });
    const { user } = open(`/suppliers/${RAWABI.id}`, WRITER);

    await user.click(await screen.findByRole('button', { name: 'Nouveau contrat' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText(/^Type/), 'hotel_allotment');
    await user.type(dialog.getByLabelText(/^Montant total/), '1000');
    await user.type(dialog.getByLabelText(/^Acompte/), '2000');
    await user.click(dialog.getByRole('button', { name: 'Créer le contrat' }));

    expect(await dialog.findByText('L’acompte ne peut pas dépasser le montant total du contrat.')).toBeTruthy();
    expect(sent(calls, 'POST', '/supplier-contracts')).toHaveLength(0);
  });

  it('says when the supplier does not exist', async () => {
    serve({});
    open('/suppliers/66666666-6666-4666-8666-666666666666', READER);
    expect(await screen.findByText('Fournisseur introuvable')).toBeTruthy();
  });
});

// --- /hotels -------------------------------------------------------------------------------------------------------------

describe('/hotels', () => {
  it('lists the hotels with their distance to the Haram and filters by city', async () => {
    const calls = serve({ 'GET /hotels': list([SAFWA]), 'GET /hotels/cities': { items: [{ city: 'Makkah', country: 'SA', hotels: 1 }] } });
    const { user } = open('/hotels', WRITER);

    expect(await screen.findByText('Safwa Essai Tower')).toBeTruthy();
    expect(screen.getByText('150 m')).toBeTruthy();
    expect(screen.getByText('5 étoiles')).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ville' }), 'Makkah');
    await waitFor(() => expect(sent(calls, 'GET', '/hotels').at(-1)?.query.get('city')).toBe('Makkah'));
  });

  it('refuses a distance that is not a number of metres, then sends the hotel', async () => {
    const calls = serve({ 'GET /hotels': list([]), 'GET /hotels/cities': { items: [] }, 'POST /hotels': (call: Call) => ({ ...SAFWA, ...(call.body as object) }) });
    const { user } = open('/hotels', WRITER);

    await user.click((await screen.findAllByRole('button', { name: 'Nouvel hôtel' }))[0]!);
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/^Nom/), 'Dar Essai Madinah');
    await user.type(dialog.getByLabelText(/^Ville/), 'Madinah');
    await user.type(dialog.getByLabelText(/^Distance au Haram/), '3,5');
    await user.click(dialog.getByRole('button', { name: 'Créer l’hôtel' }));
    expect(await dialog.findByText('Saisissez un nombre entier de mètres entre 0 et 100 000.')).toBeTruthy();
    expect(sent(calls, 'POST', '/hotels')).toHaveLength(0);

    await user.clear(dialog.getByLabelText(/^Distance au Haram/));
    await user.type(dialog.getByLabelText(/^Distance au Haram/), '400');
    await user.click(dialog.getByRole('button', { name: 'Créer l’hôtel' }));
    await waitFor(() => expect(sent(calls, 'POST', '/hotels')).toHaveLength(1));
    expect(sent(calls, 'POST', '/hotels')[0]?.body).toMatchObject({ name: 'Dar Essai Madinah', city: 'Madinah', country: 'SA', distance_m: 400, stars: null, supplier_id: null });
    expect(await screen.findByText('« Dar Essai Madinah » est créé.')).toBeTruthy();
  });

  it('says that a hotel still in use was archived instead of deleted', async () => {
    const calls = serve({ 'GET /hotels': list([SAFWA]), 'GET /hotels/cities': { items: [] }, [`DELETE /hotels/${SAFWA.id}`]: { ok: true, deleted: false, archived: true } });
    const { user } = open('/hotels', WRITER);

    await user.click(await screen.findByRole('button', { name: 'Actions pour Safwa Essai Tower' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Supprimer' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }));

    expect(await screen.findByText(/a été archivé au lieu d’être supprimé/)).toBeTruthy();
    expect(sent(calls, 'DELETE', `/hotels/${SAFWA.id}`)).toHaveLength(1);
  });
});

// --- /services -----------------------------------------------------------------------------------------------------------

const VISA_FEE = {
  id: '77777777-7777-4777-8777-777777777777',
  kind: 'visa',
  code: 'VISA-OMRA',
  name: 'Visa Omra',
  default_price_minor: 180_000,
  default_cost_minor: 150_000,
  currency: 'MAD',
  vat_regime: 'margin',
  vat_rate_bp: 2000,
  supplier_id: RAWABI.id,
  is_active: true,
  supplier_name: RAWABI.name,
  ...STAMP,
};

describe('/services', () => {
  it('lists the price list with the margin and filters by kind', async () => {
    const calls = serve({ 'GET /services': list([VISA_FEE]) });
    const { user } = open('/services', WRITER);

    expect(await screen.findByText('Visa Omra')).toBeTruthy();
    expect(screen.getByText('VISA-OMRA')).toBeTruthy();
    expect(screen.getByText('1 service')).toBeTruthy();
    expect(screen.getByText(/^Marge/)).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'transfer');
    await waitFor(() => expect(sent(calls, 'GET', '/services').at(-1)?.query.get('kind')).toBe('transfer'));
  });

  it('creates an exempt service without a VAT rate, and shows a code already taken under its field', async () => {
    const calls = serve({ 'GET /services': list([]), 'POST /services': refuse(409, 'duplicate', 'Another service already uses the code ASSUR-1.', { field: 'code' }) });
    const { user } = open('/services', WRITER);

    await user.click((await screen.findAllByRole('button', { name: 'Nouveau service' }))[0]!);
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText(/^Type/), 'insurance');
    await user.type(dialog.getByLabelText(/^Code/), 'assur-1');
    await user.type(dialog.getByLabelText(/^Nom/), 'Assurance voyage Essai');
    await user.type(dialog.getByLabelText(/^Prix de vente/), '250');
    await user.selectOptions(dialog.getByLabelText(/^Régime de TVA/), 'exempt');
    await user.click(dialog.getByRole('button', { name: 'Créer le service' }));

    await waitFor(() => expect(sent(calls, 'POST', '/services')).toHaveLength(1));
    const body = sent(calls, 'POST', '/services')[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ kind: 'insurance', code: 'ASSUR-1', name: 'Assurance voyage Essai', default_price_minor: 25_000, default_cost_minor: null, currency: 'MAD', vat_regime: 'exempt' });
    expect('vat_rate_bp' in body).toBe(false);
    expect((await dialog.findAllByText('Ce code est déjà utilisé par un autre service.')).length).toBeGreaterThan(0);
  });

  it('refuses a VAT rate above 100 % before sending', async () => {
    const calls = serve({ 'GET /services': list([VISA_FEE]) });
    const { user } = open('/services', WRITER);

    await user.click(await screen.findByRole('button', { name: 'Actions pour Visa Omra' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier' }));
    const dialog = within(await screen.findByRole('dialog'));
    const rate = dialog.getByLabelText(/^Taux de TVA/) as HTMLInputElement;
    expect(rate.value).toBe('20');
    await user.clear(rate);
    await user.type(rate, '120');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    expect(await dialog.findByText('Saisissez un pourcentage entre 0 et 100, avec deux décimales au plus.')).toBeTruthy();
    expect(sent(calls, 'PATCH', `/services/${VISA_FEE.id}`)).toHaveLength(0);
  });

  it('shows a reader the price list without the actions', async () => {
    serve({ 'GET /services': list([VISA_FEE]) });
    open('/services', READER);
    expect(await screen.findByText('Visa Omra')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouveau service' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions pour Visa Omra' })).toBeNull();
  });
});

// --- /contracts ----------------------------------------------------------------------------------------------------------

const LISTED_CONTRACT = { ...NUSUK_CONTRACT, supplier_name: RAWABI.name, supplier_kind: 'saudi_umrah_company', is_valid_today: true };

describe('/contracts', () => {
  it('lists the contracts and finds the ones in force on a day', async () => {
    const calls = serve({ 'GET /supplier-contracts': list([LISTED_CONTRACT]) });
    const { user, router } = open('/contracts', WRITER);

    expect(await screen.findByText('NSK-1448-07 · Omra 1448')).toBeTruthy();
    expect(screen.getByText('En vigueur aujourd’hui')).toBeTruthy();
    expect(screen.getByText('Rawabi Al Haramain Essai')).toBeTruthy();

    const day = screen.getByLabelText('En vigueur le');
    await user.type(day, '2027-02-10');
    await waitFor(() => expect(sent(calls, 'GET', '/supplier-contracts').at(-1)?.query.get('valid_on')).toBe('2027-02-10'));
    expect(router.state.location.search).toBe('?valid_on=2027-02-10');
  });

  it('opens a contract, says why the server refuses to delete it', async () => {
    const calls = serve({
      'GET /supplier-contracts': list([LISTED_CONTRACT]),
      [`DELETE /supplier-contracts/${NUSUK_CONTRACT.id}`]: refuse(422, 'contract_in_use', 'The contract is used by a departure.'),
    });
    const { user } = open('/contracts', WRITER);

    await user.click(await screen.findByText('NSK-1448-07 · Omra 1448'));
    const dialog = within(await screen.findByRole('dialog'));
    expect((dialog.getByLabelText(/^Fournisseur/) as HTMLInputElement).value).toBe('Rawabi Al Haramain Essai');
    await user.click(dialog.getByRole('button', { name: 'Supprimer' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer' }));

    expect(await dialog.findByText(/Un départ ou un allotement utilise ce contrat/)).toBeTruthy();
    expect(sent(calls, 'DELETE', `/supplier-contracts/${NUSUK_CONTRACT.id}`)).toHaveLength(1);
  });

  it('creates a contract with a chosen supplier and sends its fields', async () => {
    const calls = serve({
      'GET /supplier-contracts': list([]),
      'GET /suppliers': list([RAWABI]),
      'POST /supplier-contracts': (call: Call) => ({ ...LISTED_CONTRACT, ...(call.body as object) }),
    });
    const { user } = open('/contracts', WRITER);

    await user.click((await screen.findAllByRole('button', { name: 'Nouveau contrat' }))[0]!);
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('combobox', { name: /^Fournisseur/ }));
    await user.click(await screen.findByRole('option', { name: /Rawabi Al Haramain Essai/ }));
    await user.selectOptions(dialog.getByLabelText(/^Type/), 'nusuk_agent');
    await user.type(dialog.getByLabelText(/^Référence/), 'NSK-1449-01');
    await user.type(dialog.getByLabelText(/^Début/), '2027-07-01');
    await user.type(dialog.getByLabelText(/^Fin/), '2028-04-30');
    await user.click(dialog.getByRole('button', { name: 'Créer le contrat' }));

    await waitFor(() => expect(sent(calls, 'POST', '/supplier-contracts')).toHaveLength(1));
    expect(sent(calls, 'POST', '/supplier-contracts')[0]?.body).toMatchObject({
      supplier_id: RAWABI.id,
      kind: 'nusuk_agent',
      reference: 'NSK-1449-01',
      starts_on: '2027-07-01',
      ends_on: '2028-04-30',
      currency: 'SAR',
      status: 'draft',
      attachment_id: null,
    });
    expect(await screen.findByText('Le contrat est créé.')).toBeTruthy();
  });

  it('sends a reader to the supplier of a contract', async () => {
    serve({ 'GET /supplier-contracts': list([LISTED_CONTRACT]), [`GET /suppliers/${RAWABI.id}`]: { ...RAWABI, contracts: [NUSUK_CONTRACT] }, 'GET /attachments': list([]) });
    const { user, router } = open('/contracts', READER);
    expect(screen.queryByRole('button', { name: 'Nouveau contrat' })).toBeNull();
    await user.click(await screen.findByText('NSK-1448-07 · Omra 1448'));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/suppliers/${RAWABI.id}`));
  });
});
