// @vitest-environment jsdom
// The settings screens, drawn in a browser-like page inside the shell's providers, against a made-up server that answers
// with the shapes of apps/server/src/modules/settings and files. The agency, its people and its numbers are invented.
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
import settings from '../src/modules/settings';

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

/** Answers fetch from a table of "METHOD /path" lines; everything asked is kept in the returned list. A route may answer a file. */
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
    if (answer instanceof Response) return answer;
    const reply = answer instanceof Reply ? answer : new Reply(200, answer);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  });
  return calls;
}

const sent = (calls: Call[], method: string, path: string): Call[] => calls.filter((call) => call.method === method && call.path === path);

// --- The page around the module's routes --------------------------------------------------------------------------------

function me(permissions: Permission[]): Me {
  return {
    user: { id: 'u-salma', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b-cas', must_change_password: false },
    agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
    permissions,
    branch_ids: null,
    branches: [{ id: 'b-cas', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
    server_time: '2027-01-05T10:00:00.000Z',
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

const DICTIONARIES = [SHELL_DICTIONARY, ...(settings.i18n ? [settings.i18n] : [])];

/** Draws the module at an address for a user holding these permissions. */
function open(path: string, permissions: Permission[], lang: Lang = 'fr') {
  const router = createMemoryRouter([...guardRoutes(settings.routes ?? []), { path: '*', element: <p>AUTRE PAGE</p> }], { initialEntries: [path] });
  const nothing = async () => undefined;
  const refresh = vi.fn(nothing);
  const auth: AuthContextValue = { state: { status: 'signed_in', me: me(permissions) }, signIn: nothing, signOut: nothing, refresh, updateUser: () => undefined };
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
  return { router, refresh, user: userEvent.setup() };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const OWNER: Permission[] = ['settings.manage', 'users.manage', 'audit.read'];

// --- /settings -----------------------------------------------------------------------------------------------------------

const AGENCY = {
  id: 'a1',
  slug: 'atlas-essai',
  legal_name: 'Atlas Voyages Essai SARL',
  trade_name: 'Atlas Voyages Essai',
  status: 'active',
  licence_type: 'ODV',
  licence_no: '1234/27',
  ice: '001234567000089',
  rc: '456789',
  if_no: '40123456',
  patente: '35012345',
  cnss: '7654321',
  city: 'Casablanca',
  address: '18 boulevard Zerktouni',
  phone: '+212522000001',
  email: 'contact@atlas-essai.example.test',
  website: 'www.atlas-essai.example.test',
  logo_attachment_id: null as string | null,
  default_currency: 'MAD',
  default_locale: 'fr',
  timezone: 'Africa/Casablanca',
  settings: { ...DEFAULT_AGENCY_SETTINGS },
  settings_defaults: DEFAULT_AGENCY_SETTINGS,
  suspended_reason: null,
  created_at: '2026-09-01T09:00:00.000Z',
  updated_at: '2026-12-01T09:00:00.000Z',
  subscription: { status: 'active', starts_on: '2026-09-01', ends_on: null, plan_code: 'pro', plan_name: 'Pro', max_users: 10, max_branches: 3 },
  limits: { plan_code: 'pro', plan_name: 'Pro', max_users: 10, max_branches: 3, max_bookings_per_month: 200 },
  usage: { month: '2026-12', active_users: 4, active_branches: 2, bookings_this_month: 37 },
};

describe('/settings', () => {
  it('shows the identity and the rules, sends only what changed and reloads the session', async () => {
    const calls = serve({
      'GET /agency': AGENCY,
      'PATCH /agency': (call: Call) => {
        const body = call.body as { trade_name: string; settings: { deposit_percent: number } };
        return { ...AGENCY, trade_name: body.trade_name, settings: { ...AGENCY.settings, ...body.settings } };
      },
    });
    const { user, refresh } = open('/settings', OWNER);

    const tradeName = (await screen.findByLabelText(/^Nom commercial/)) as HTMLInputElement;
    expect(tradeName.value).toBe('Atlas Voyages Essai');
    expect((screen.getByLabelText(/^ICE/) as HTMLInputElement).value).toBe('001234567000089');
    const deposit = screen.getByLabelText(/^Acompte à la confirmation/) as HTMLInputElement;
    expect(deposit.value).toBe('50');
    expect((screen.getByLabelText(/^Taux du droit de timbre/) as HTMLInputElement).value).toBe('0,25');
    expect(screen.getByText(/La part du total demandée au client pour confirmer un dossier/)).toBeTruthy();
    expect(screen.getByText('4 sur 10')).toBeTruthy();
    expect(screen.getByText('37 sur 200')).toBeTruthy();
    expect(screen.queryByText('Limite atteinte')).toBeNull();
    expect(screen.getByText('Tout est enregistré.')).toBeTruthy();

    await user.clear(tradeName);
    await user.type(tradeName, 'Atlas Voyages');
    await user.clear(deposit);
    await user.type(deposit, '30');
    expect(screen.getByText('Des modifications ne sont pas encore enregistrées.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent(calls, 'PATCH', '/agency')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/agency')[0]?.body).toEqual({ trade_name: 'Atlas Voyages', settings: { deposit_percent: 30 } });
    expect(await screen.findByText('Modifications enregistrées')).toBeTruthy();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Tout est enregistré.')).toBeTruthy();
  });

  it('refuses a wrong ICE and a rule out of its limits before anything is sent', async () => {
    const calls = serve({ 'GET /agency': AGENCY });
    const { user } = open('/settings', OWNER);

    const ice = await screen.findByLabelText(/^ICE/);
    await user.clear(ice);
    await user.type(ice, '12345');
    const hold = screen.getByLabelText(/^Durée d’une option/);
    await user.clear(hold);
    await user.type(hold, '0');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText("L'ICE compte exactement 15 chiffres.")).toBeTruthy();
    expect(screen.getByText('Entrez un nombre entier entre 1 et 2160.')).toBeTruthy();
    expect(screen.getByText('Corrigez les champs signalés avant d’enregistrer.')).toBeTruthy();
    expect(sent(calls, 'PATCH', '/agency')).toHaveLength(0);
  });

  it('sets the automatic lock: 10 minutes at first, 0 for never, and no more than 240', async () => {
    const calls = serve({
      'GET /agency': AGENCY,
      'PATCH /agency': (call: Call) => ({ ...AGENCY, settings: { ...AGENCY.settings, ...(call.body as { settings: object }).settings } }),
    });
    const { user } = open('/settings', OWNER);

    const lock = (await screen.findByLabelText(/^Verrouillage automatique/)) as HTMLInputElement;
    expect(lock.value).toBe('10');
    expect(screen.getByText(/Après ce temps sans clavier ni souris, l’écran se vide et le mot de passe est redemandé\. 0 : jamais\./)).toBeTruthy();

    await user.clear(lock);
    await user.type(lock, '300');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Entrez un nombre entier entre 0 et 240.')).toBeTruthy();
    expect(sent(calls, 'PATCH', '/agency')).toHaveLength(0);

    await user.clear(lock);
    await user.type(lock, '0');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/agency')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/agency')[0]?.body).toEqual({ settings: { idle_lock_minutes: 0 } });
  });

  it('sets what the pilgrim’s pack prints: checks the phones, then sends the whole section', async () => {
    const calls = serve({
      'GET /agency': AGENCY,
      'PATCH /agency': (call: Call) => ({ ...AGENCY, settings: { ...AGENCY.settings, ...(call.body as { settings: object }).settings } }),
    });
    const { user } = open('/settings', OWNER);

    const emergency = (await screen.findByLabelText(/^Numéro d’urgence \(jour et nuit\)/)) as HTMLInputElement;
    expect(emergency.value).toBe('');
    expect((screen.getByLabelText(/^Étiquettes bagages par voyageur/) as HTMLInputElement).value).toBe('2');
    expect((screen.getByRole('checkbox', { name: 'La photo' }) as HTMLInputElement).checked).toBe(true);

    await user.type(emergency, 'appelez-nous');
    await user.click(screen.getByRole('button', { name: 'Ajouter un numéro' }));
    const row = screen.getByRole('group', { name: 'Numéro utile 1' });
    const [label, labelAr, phone] = within(row).getAllByRole('textbox') as HTMLInputElement[];
    await user.type(phone!, '+966 12 000 0000');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText(/Écrivez un numéro de téléphone valide/)).toBeTruthy();
    expect(within(row).getByText('Ce champ est obligatoire')).toBeTruthy();
    expect(sent(calls, 'PATCH', '/agency')).toHaveLength(0);

    await user.clear(emergency);
    await user.type(emergency, '+212 6 61 00 00 00');
    await user.type(label!, 'Consulat du Maroc à Djeddah');
    await user.type(labelAr!, 'القنصلية المغربية بجدة');
    await user.click(screen.getByRole('checkbox', { name: 'La photo' }));
    const tags = screen.getByLabelText(/^Étiquettes bagages par voyageur/);
    await user.clear(tags);
    await user.type(tags, '3');
    await user.type(screen.getByLabelText('Conseils aux voyageurs (français)'), 'Gardez votre badge sur vous.');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent(calls, 'PATCH', '/agency')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/agency')[0]?.body).toEqual({
      settings: {
        pilgrim_pack: {
          emergency_phone: '+212 6 61 00 00 00',
          advice: 'Gardez votre badge sur vous.',
          advice_ar: '',
          useful_phones: [{ label: 'Consulat du Maroc à Djeddah', label_ar: 'القنصلية المغربية بجدة', phone: '+966 12 000 0000' }],
          badge_shows: { photo: false, name_ar: true, hotels: true, guide: true, agency_phone: true, emergency_phone: true, qr: true },
          tags_per_traveller: 3,
        },
      },
    });
  });

  it('sends nothing for the pilgrim’s pack when the server holds the same section in another key order', async () => {
    const pack = AGENCY.settings.pilgrim_pack;
    const reordered = { tags_per_traveller: pack.tags_per_traveller, badge_shows: { ...pack.badge_shows }, useful_phones: [], advice_ar: '', advice: '', emergency_phone: null };
    const calls = serve({ 'GET /agency': { ...AGENCY, settings: { ...AGENCY.settings, pilgrim_pack: reordered } } });
    const { user } = open('/settings', OWNER);
    await screen.findByLabelText(/^Numéro d’urgence \(jour et nuit\)/);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Aucune modification à enregistrer.')).toBeTruthy();
    expect(sent(calls, 'PATCH', '/agency')).toHaveLength(0);
  });

  it('changes how long a meningitis vaccine stays valid, and refuses more than 10 years', async () => {
    const calls = serve({
      'GET /agency': AGENCY,
      'PATCH /agency': (call: Call) => ({ ...AGENCY, settings: { ...AGENCY.settings, ...(call.body as { settings: object }).settings } }),
    });
    const { user } = open('/settings', OWNER);

    const years = (await screen.findByLabelText(/^Validité du vaccin méningite/)) as HTMLInputElement;
    expect(years.value).toBe('3');
    await user.clear(years);
    await user.type(years, '12');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(sent(calls, 'PATCH', '/agency')).toHaveLength(0);

    await user.clear(years);
    await user.type(years, '5');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/agency')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/agency')[0]?.body).toEqual({ settings: { meningitis_validity_years: 5 } });
  });

  it('turns the mahram rule on with an age and words a field the server refuses', async () => {
    const calls = serve({
      'GET /agency': AGENCY,
      'PATCH /agency': refuse(400, 'validation', 'Invalid body', { issues: [{ path: 'settings.receipt_prefix', message: 'Expected 1 to 6 characters among A-Z and 0-9' }] }),
    });
    const { user } = open('/settings', OWNER);

    await user.click(await screen.findByRole('switch', { name: 'Exiger un mahram pour les femmes sous un certain âge' }));
    const age = screen.getByLabelText(/^Âge limite/) as HTMLInputElement;
    expect(age.value).toBe('45');
    await user.clear(age);
    await user.type(age, '40');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent(calls, 'PATCH', '/agency')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/agency')[0]?.body).toEqual({ settings: { mahram_required_under_age: 40 } });
    expect(await screen.findByText('De 1 à 6 caractères, lettres majuscules A–Z et chiffres uniquement.')).toBeTruthy();
  });

  it('stores a logo: the image is uploaded for the agency, then named as its logo', async () => {
    let logo: string | null = null;
    const calls = serve({
      'GET /agency': () => ({ ...AGENCY, logo_attachment_id: logo }),
      'POST /attachments': { id: 'att-logo', entity_type: 'agency', entity_id: 'a1', kind: 'logo', file_name: 'logo.png', mime_type: 'image/png', size_bytes: 4 },
      'PATCH /agency': (call: Call) => {
        logo = (call.body as { logo_attachment_id: string }).logo_attachment_id;
        return { ...AGENCY, logo_attachment_id: logo };
      },
      'GET /attachments/att-logo/download': () => new Response(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), { status: 200, headers: { 'content-type': 'image/png' } }),
    });
    const { user } = open('/settings', OWNER);

    expect(await screen.findByText('Aucun logo')).toBeTruthy();
    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(picker, new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' }));

    expect(await screen.findByText('Logo enregistré')).toBeTruthy();
    const upload = sent(calls, 'POST', '/attachments')[0];
    expect(upload?.query.get('entity_type')).toBe('agency');
    expect(upload?.query.get('kind')).toBe('logo');
    expect(upload?.query.get('file_name')).toBe('logo.png');
    expect(sent(calls, 'PATCH', '/agency')[0]?.body).toEqual({ logo_attachment_id: 'att-logo' });
    expect(await screen.findByRole('button', { name: 'Retirer le logo' })).toBeTruthy();
  });

  it('lets a user who only manages users read the identity, and links only to the pages they may open', async () => {
    serve({ 'GET /agency': AGENCY });
    open('/settings', ['users.manage']);

    expect(await screen.findByText(/Seul un utilisateur qui a le droit de gérer l'agence/)).toBeTruthy();
    expect(screen.getByText('Atlas Voyages Essai SARL')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    const pages = within(screen.getByRole('navigation', { name: 'Pages des paramètres' }));
    expect(pages.getByRole('link', { name: 'Agence et règles' }).getAttribute('aria-current')).toBe('page');
    expect(pages.getByRole('link', { name: 'Utilisateurs' }).getAttribute('href')).toBe('/settings/users');
    expect(pages.queryByRole('link', { name: 'Journal' })).toBeNull();
  });

  it('is refused to a user without any settings right, and offers to try again when the agency cannot be read', async () => {
    serve({ 'GET /agency': AGENCY });
    open('/settings', ['crm.read']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    cleanup();

    serve({ 'GET /agency': refuse(500, 'internal', 'Boom') });
    open('/settings', OWNER);
    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });

  it('says which plan limit is reached, and that the files of the month are over the plan', async () => {
    serve({
      'GET /agency': {
        ...AGENCY,
        limits: { plan_code: 'essentiel', plan_name: 'Essentiel', max_users: 4, max_branches: 3, max_bookings_per_month: 30 },
        usage: { month: '2026-12', active_users: 4, active_branches: 2, bookings_this_month: 37 },
      },
    });
    open('/settings', OWNER);

    expect(await screen.findByText('4 sur 4')).toBeTruthy();
    expect(screen.getByText('2 sur 3')).toBeTruthy();
    expect(screen.getByText('37 sur 30')).toBeTruthy();
    expect(screen.getAllByText('Limite atteinte')).toHaveLength(1);
    expect(screen.getAllByText('Au-delà de la formule')).toHaveLength(1);
    expect(screen.getByText(/Une limite de votre formule est atteinte/)).toBeTruthy();
  });

  it('keeps showing the limits of a plan whose period ended, and no limit when the plan sets none', async () => {
    serve({
      'GET /agency': {
        ...AGENCY,
        subscription: null,
        limits: { plan_code: 'decouverte', plan_name: 'Découverte', max_users: 5, max_branches: null, max_bookings_per_month: null },
        usage: { month: '2026-12', active_users: 4, active_branches: 2, bookings_this_month: 37 },
      },
    });
    open('/settings', OWNER);

    expect(await screen.findByText('Aucune formule en cours')).toBeTruthy();
    expect(screen.getByText('4 sur 5')).toBeTruthy();
    expect(screen.getByText('2 (sans limite)')).toBeTruthy();
    expect(screen.getByText('37 (sans limite)')).toBeTruthy();
    expect(screen.getByText(/La période de votre formule Découverte est terminée/)).toBeTruthy();
    expect(screen.queryByText('Limite atteinte')).toBeNull();
    expect(screen.queryByText(/Une limite de votre formule est atteinte/)).toBeNull();
  });

  it('is written in Arabic', async () => {
    serve({ 'GET /agency': AGENCY });
    open('/settings', OWNER, 'ar');
    expect(await screen.findByLabelText(/^التسبيق عند التأكيد/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'الإعدادات' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'حفظ' })).toBeTruthy();
  });
});
