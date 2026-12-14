// @vitest-environment jsdom
// The passport screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/visa/passports.ts does: where each passport of a departure is, a whole family selected in one
// click and received on a shelf, a refusal said in words, the agency-wide list by storage place, the history of one
// passport, what each right may record, and the printed slip in French and Arabic.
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
import visaModule from '../src/modules/visa';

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
const ALL: Permission[] = ['visa.read', 'visa.write', 'departures.read', 'bookings.read', 'bookings.write'];
const PLACES = ['Coffre', 'Armoire A'];

function session(permissions: Permission[], places: string[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'nadia.chraibi@example.test', full_name: 'Nadia Chraibi', locale: 'fr', branch_id: 'b1', must_change_password: false },
      agency: {
        id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr',
        settings: { ...DEFAULT_AGENCY_SETTINGS, passport_storage_places: places },
      },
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

function open(path: string, { permissions = ALL, lang = 'fr', places = PLACES }: { permissions?: Permission[]; lang?: Lang; places?: string[] } = {}) {
  const routes = [...guardRoutes(visaModule.routes ?? []), ...guardRoutes((visaModule.printRoutes ?? []).map((route) => ({ ...route, path: `print/${route.path}` })))];
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions, places), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, visaModule.i18n ?? { fr: {} }]}>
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
const BK_FAMILY = 'b1111111-1111-4111-8111-111111111111';
const BK_OMAR = 'b2222222-2222-4222-8222-222222222222';
const BATCH_1 = 'ba111111-1111-4111-8111-111111111111';
const BATCH_2 = 'ba222222-2222-4222-8222-222222222222';
const BATCH_NEW = 'ba999999-9999-4999-8999-999999999999';

type Row = Record<string, unknown> & { person_id: string; holder: string };

function passport(person: string, names: [string, string], holder: string, over: Record<string, unknown> = {}): Row {
  return {
    person_id: person, first_name: names[1], last_name: names[0], first_name_ar: null, last_name_ar: null, nationality: 'MA', phone: '+212600000000', holder,
    last_action: holder === 'none' ? null : 'received_from_customer', last_at: holder === 'none' ? null : '2026-12-10T09:30:00.000Z', counterparty: null, location: null,
    person_document_id: `doc-${person}`, passport_no: `PP${person.slice(-2)}1234`, passport_expires_on: '2031-05-01', booking_traveller_id: `bt-${person}`, booking_id: BK_FAMILY, booking_ref: 'BK-27-0041',
    ...over,
  };
}

const youssef = passport('p-01', ['Bennani', 'Youssef'], 'none');
const amina = passport('p-02', ['Bennani', 'Amina'], 'none', { first_name_ar: 'أمينة', last_name_ar: 'بناني' });
const rayan = passport('p-03', ['Bennani', 'Rayan'], 'none', { passport_no: null, passport_expires_on: null, person_document_id: null });
const omar = passport('p-04', ['Tazi', 'Omar'], 'agency', { location: 'Coffre', booking_id: BK_OMAR, booking_ref: 'BK-27-0042' });
const salma = passport('p-05', ['Idrissi', 'Salma'], 'partner', { last_action: 'sent_to_partner', counterparty: 'Rawdat Essai Umrah Co', booking_id: 'b3333333-3333-4333-8333-333333333333', booking_ref: 'BK-27-0043' });
const hamid = passport('p-06', ['Chraibi', 'Hamid'], 'agency', { booking_id: null, booking_ref: null, booking_traveller_id: null });

function counts(rows: Row[]) {
  const all: Record<string, number> = { agency: 0, partner: 0, guide: 0, customer: 0, lost: 0, none: 0 };
  for (const row of rows) all[row.holder] = (all[row.holder] ?? 0) + 1;
  return all;
}

function list(rows: Row[], places: { location: string | null; n: number }[], shown: Row[] = rows) {
  return { items: shown, total: shown.length, limit: 50, offset: 0, counts: counts(rows), places };
}

const departureBoard = {
  departure: { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', kind: 'umrah', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24', visa_deadline: '2027-01-20', days_to_visa_deadline: 38 },
  chain: { ok: true, missing: [], saudi_company: { id: 's1', name: 'Rawdat Essai Umrah Co', licence_no: 'SA-77', is_active: true }, nusuk_contract: null },
  counts: { not_started: 0, documents_pending: 0, ready_to_submit: 0, submitted: 0, approved: 0, rejected: 0, cancelled: 0 },
  total: 0, not_submitted: 0, travellers_without_case: 0, warnings: [], items: [],
};

function batch(id: string, action: string, over: Record<string, unknown> = {}) {
  return { batch_id: id, action, holder: 'agency', at: '2026-12-10T09:30:00.000Z', total: 1, counterparty: null, location: null, user_id: 'u1', user_name: 'Nadia Chraibi', names: ['Tazi Omar'], ...over };
}

/** The departure's passports: five travellers, three of one family, and what `extra` adds or replaces. */
function departureServer(extra: Handler = () => undefined, rows: Row[] = [youssef, amina, rayan, omar, salma]): Handler {
  return (call) => {
    const special = extra(call);
    if (special) return special;
    if (call.method !== 'GET') return undefined;
    if (call.path === `/departures/${D1}/visas`) return { body: departureBoard };
    if (call.path === '/passports/batches') return { body: { items: [], total: 0, limit: 8, offset: 0 } };
    if (call.path === '/passports') {
      const booking = call.query.get('booking_id');
      return { body: list(rows, [{ location: 'Coffre', n: 1 }], booking ? rows.filter((row) => row.booking_id === booking) : rows) };
    }
    return undefined;
  };
}

/** The list of passports itself: a name also shows in the latest hand-overs below it. */
const listed = () => within(screen.getByRole('table', { name: 'Où est chaque passeport' }));
const rowOf = (name: string): HTMLElement => {
  const row = listed().getByText(name).closest('tr');
  if (!row) throw new Error(`No row for ${name}`);
  return row;
};

describe('the passports of a departure', () => {
  it('shows where each passport is and receives a whole family on a shelf in one hand-over', async () => {
    const calls = serve(
      departureServer((call) => {
        if (call.method === 'POST' && call.path === '/passports/moves') return { body: { action: 'received_from_customer', holder: 'agency', batch_id: BATCH_NEW, moved: 3, ids: ['x1', 'x2', 'x3'], items: [] } };
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}/passports`);

    expect(await screen.findByRole('heading', { name: 'Passeports · Omra Ramadan 2027' })).toBeTruthy();
    await screen.findByText('Bennani Youssef');
    // Every traveller of the departure is listed, handed in or not; the list is asked for this departure.
    expect(calls.find((call) => call.path === '/passports')?.query.get('departure_id')).toBe(D1);
    expect(within(rowOf('Bennani Youssef')).getByText('Jamais remis')).toBeTruthy();
    expect(within(rowOf('Bennani Amina')).getByText('أمينة بناني')).toBeTruthy();
    expect(within(rowOf('Bennani Rayan')).getByText('Pas au dossier')).toBeTruthy();
    const omarRow = rowOf('Tazi Omar');
    expect(within(omarRow).getByText("À l'agence")).toBeTruthy();
    expect(within(omarRow).getByText('Coffre')).toBeTruthy();
    expect(within(rowOf('Idrissi Salma')).getByText('Chez le partenaire')).toBeTruthy();
    expect(within(rowOf('Idrissi Salma')).getByText('Rawdat Essai Umrah Co')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Coffre · 1' })).toBeTruthy();

    // One click takes the whole file, wherever its travellers are in the list.
    await user.click(within(rowOf('Bennani Youssef')).getByRole('button', { name: 'Choisir tout le dossier BK-27-0041' }));
    expect(await screen.findByText('3 passeports choisis')).toBeTruthy();
    const fileCall = calls.find((call) => call.path === '/passports' && call.query.get('booking_id') === BK_FAMILY);
    expect(fileCall?.query.get('departure_id')).toBe(D1);
    expect((screen.getByRole('checkbox', { name: 'Choisir Bennani Rayan' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Choisir Tazi Omar' }) as HTMLInputElement).checked).toBe(false);

    // Passports never handed in can only be received (or declared lost).
    await user.click(screen.getByRole('button', { name: /Enregistrer un mouvement \(3\)/ }));
    expect(screen.queryByRole('menuitem', { name: 'Envoyer au partenaire' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Ranger / changer d’emplacement' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Recevoir du client' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Pour 3 passeports, en une seule remise')).toBeTruthy();
    expect(within(dialog).getByText('Bennani Youssef · Bennani Amina · Bennani Rayan')).toBeTruthy();
    // The shelves are the agency's own list.
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Emplacement de rangement/ }), 'Armoire A');
    await user.click(within(dialog).getByRole('button', { name: 'Recevoir du client' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = calls.filter((call) => call.method === 'POST');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ traveller_ids: ['bt-p-01', 'bt-p-02', 'bt-p-03'], action: 'received_from_customer', location: 'Armoire A' });
    // The hand-over is one slip, printed from here; the selection is over.
    const slip = await screen.findByRole('link', { name: 'Imprimer le bordereau' });
    expect(slip.getAttribute('href')).toBe(`/print/passport-slip?batch=${BATCH_NEW}`);
    expect(screen.getAllByText('3 passeports enregistrés : Reçu du client.').length).toBeGreaterThan(0);
    expect(screen.queryByText('3 passeports choisis')).toBeNull();
  });

  it('asks for the guide before sending anything and names whose passport is not at the agency when the server refuses', async () => {
    const calls = serve(
      departureServer((call) => {
        if (call.method === 'POST' && call.path === '/passports/moves') {
          return refusal(422, 'not_in_custody', '1 passport(s) are not held by the agency.', { persons: [{ person_id: 'p-04', name: 'Tazi Omar', holder: 'partner' }] });
        }
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}/passports`);
    await screen.findByText('Tazi Omar');

    await user.click(screen.getByRole('checkbox', { name: 'Choisir Tazi Omar' }));
    expect(screen.getByText('1 passeport choisi')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Enregistrer un mouvement \(1\)/ }));
    // A passport the agency holds cannot be received again.
    expect(screen.queryByRole('menuitem', { name: 'Recevoir du client' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: "Remettre à l'accompagnateur" }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: "Remettre à l'accompagnateur" }));
    expect(within(dialog).getByText('Dites quel accompagnateur prend les passeports.')).toBeTruthy();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/Accompagnateur/), 'Hassan Essai');
    await user.type(within(dialog).getByLabelText('Note'), 'Départ du 10 février');
    await user.click(within(dialog).getByRole('button', { name: "Remettre à l'accompagnateur" }));
    expect(await within(dialog).findByText('Tazi Omar : Chez le partenaire')).toBeTruthy();
    expect(calls.filter((call) => call.method === 'POST')[0]?.body).toEqual({ traveller_ids: ['bt-p-04'], action: 'handed_to_guide', counterparty: 'Hassan Essai', note: 'Départ du 10 février' });
    // Nothing was recorded: the selection and the dialog stay.
    expect(screen.queryByRole('link', { name: 'Imprimer le bordereau' })).toBeNull();
  });

  it('changes the shelf of a held passport with a place written by hand when the agency keeps no list, and prints no slip for it', async () => {
    const calls = serve(
      departureServer((call) => {
        if (call.method === 'POST' && call.path === '/passports/moves') return { body: { action: 'stored', holder: 'agency', batch_id: BATCH_NEW, moved: 1, ids: ['x1'], items: [] } };
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}/passports`, { places: [] });
    await screen.findByText('Tazi Omar');

    await user.click(screen.getByRole('checkbox', { name: 'Choisir Tazi Omar' }));
    await user.click(screen.getByRole('button', { name: /Enregistrer un mouvement \(1\)/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Ranger / changer d’emplacement' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Par exemple : coffre, armoire A, boîte 3.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Ranger / changer d’emplacement' }));
    expect(within(dialog).getByText('Dites où les passeports sont rangés.')).toBeTruthy();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);

    await user.type(within(dialog).getByRole('textbox', { name: /Emplacement de rangement/ }), '  Boîte 3 ');
    await user.click(within(dialog).getByRole('button', { name: 'Ranger / changer d’emplacement' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((call) => call.method === 'POST')[0]?.body).toEqual({ traveller_ids: ['bt-p-04'], action: 'stored', location: 'Boîte 3' });
    expect(screen.getAllByText("1 passeport enregistré : Rangé à l'agence.").length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Imprimer le bordereau' })).toBeNull();
  });

  it('offers the counter only what the counter may record, and a reader nothing to tick', async () => {
    serve(departureServer());
    const counter = open(`/visa/${D1}/passports`, { permissions: ['visa.read', 'bookings.read', 'bookings.write'] });
    await screen.findByText('Tazi Omar');
    await counter.user.click(screen.getByRole('checkbox', { name: 'Choisir Tazi Omar' }));
    await counter.user.click(screen.getByRole('button', { name: /Enregistrer un mouvement \(1\)/ }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rendre au client']);
    cleanup();

    serve(departureServer());
    open(`/visa/${D1}/passports`, { permissions: ['visa.read'] });
    await screen.findByText('Tazi Omar');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Choisir tout le dossier/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Historique du passeport de Tazi Omar' })).toBeTruthy();
  });
});

describe('every passport of the agency', () => {
  const rows = [omar, hamid, salma];
  const places = [
    { location: 'Coffre', n: 1 },
    { location: null, n: 1 },
  ];
  const agencyServer = (extra: Handler = () => undefined): Handler => (call) => {
    const special = extra(call);
    if (special) return special;
    if (call.method !== 'GET') return undefined;
    if (call.path === '/visa-progress') return { body: { items: [], total: 0, limit: 50, offset: 0 } };
    if (call.path === '/passports/batches') {
      return {
        body: {
          items: [batch(BATCH_1, 'sent_to_partner', { total: 4, counterparty: 'Rawdat Essai Umrah Co', names: ['Idrissi Salma', 'Tazi Omar', 'Bennani Youssef'] }), batch(BATCH_2, 'stored', { location: 'Coffre' })],
          total: 2, limit: 8, offset: 0,
        },
      };
    }
    if (call.path === '/passports') {
      const shown = call.query.get('without_location') === '1' ? [hamid] : call.query.get('location') === 'Coffre' ? [omar] : call.query.get('holder') === 'partner' ? [salma] : rows;
      return { body: list(rows, places, shown) };
    }
    return undefined;
  };

  it('lists them by holder and by storage place, with the latest hand-overs and their slips', async () => {
    const calls = serve(agencyServer());
    const { user } = open('/visa?tab=passports');

    expect((await screen.findByRole('tab', { name: 'Passeports' })).getAttribute('aria-selected')).toBe('true');
    await screen.findByText('Chraibi Hamid');
    const first = calls.find((call) => call.path === '/passports');
    expect(first?.query.get('departure_id')).toBeNull();
    // Without a departure nobody is "never handed in": only passports the agency once took are listed.
    const where = screen.getByRole('combobox', { name: 'Où il est' });
    expect(within(where).getAllByRole('option').map((option) => option.textContent)).toEqual(['Tous les passeports', "À l'agence (2)", 'Chez le partenaire (1)', "Avec l'accompagnateur (0)", 'Rendu au client (0)', 'Perdu (0)']);
    expect(within(rowOf('Chraibi Hamid')).getByText('Emplacement non noté')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Choisir tout le dossier/ })).toBeNull();

    // A shelf shows what it holds; the passports with no place written are one click away.
    await user.click(screen.getByRole('button', { name: 'Coffre · 1' }));
    await waitFor(() => expect(listed().queryByText('Chraibi Hamid')).toBeNull());
    expect(calls.some((call) => call.path === '/passports' && call.query.get('location') === 'Coffre' && call.query.get('holder') === null)).toBe(true);
    expect(screen.getByRole('button', { name: 'Coffre · 1' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Emplacement non noté · 1' }));
    await waitFor(() => expect(listed().queryByText('Tazi Omar')).toBeNull());
    expect(listed().getByText('Chraibi Hamid')).toBeTruthy();
    expect(calls.some((call) => call.path === '/passports' && call.query.get('without_location') === '1' && call.query.get('location') === null)).toBe(true);
    // Choosing a holder leaves the shelf.
    await user.selectOptions(where, 'partner');
    await waitFor(() => expect(listed().queryByText('Chraibi Hamid')).toBeNull());
    expect(listed().getByText('Idrissi Salma')).toBeTruthy();
    const last = calls.filter((call) => call.path === '/passports').at(-1);
    expect(last?.query.get('holder')).toBe('partner');
    expect(last?.query.get('without_location')).toBeNull();

    // The latest hand-overs: a movement between two parties has its slip, a change of shelf has none.
    const recent = screen.getByRole('table', { name: 'Dernières remises' });
    const sentRow = within(recent).getByText('Envoyé au partenaire').closest('tr') as HTMLElement;
    expect(within(sentRow).getByText('4 passeports')).toBeTruthy();
    expect(within(sentRow).getByText('Idrissi Salma · Tazi Omar · Bennani Youssef …')).toBeTruthy();
    expect(within(sentRow).getByRole('link', { name: 'Bordereau' }).getAttribute('href')).toBe(`/print/passport-slip?batch=${BATCH_1}`);
    const storedRow = within(recent).getByText("Rangé à l'agence").closest('tr') as HTMLElement;
    expect(within(storedRow).queryByRole('link')).toBeNull();
  });

  it('records a movement from this list by person, since a row here is not tied to one booking file', async () => {
    const calls = serve(
      agencyServer((call) => {
        if (call.method === 'POST' && call.path === '/passports/moves') return { body: { action: 'stored', holder: 'agency', batch_id: BATCH_NEW, moved: 1, ids: ['x1'], items: [] } };
        return undefined;
      }),
    );
    const { user } = open('/visa?tab=passports', { places: [] });
    await screen.findByText('Chraibi Hamid');

    await user.click(screen.getByRole('checkbox', { name: 'Choisir Chraibi Hamid' }));
    await user.click(screen.getByRole('button', { name: /Enregistrer un mouvement \(1\)/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Ranger / changer d’emplacement' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /Emplacement de rangement/ }), 'Boîte 3');
    await user.click(within(dialog).getByRole('button', { name: 'Ranger / changer d’emplacement' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((call) => call.method === 'POST')[0]?.body).toEqual({ person_ids: ['p-06'], action: 'stored', location: 'Boîte 3' });
  });

  it("opens one passport's history, newest first, with the slip of each hand-over", async () => {
    serve(
      agencyServer((call) => {
        if (call.method === 'GET' && call.path === '/persons/p-04/passport-custody') {
          const line = (id: string, action: string, over: Record<string, unknown> = {}) => ({
            id, person_id: 'p-04', person_document_id: 'doc-p-04', booking_traveller_id: null, batch_id: null, action, holder: 'agency', at: '2026-12-10T09:30:00.000Z', location: null, counterparty: null,
            user_id: 'u1', user_name: 'Nadia Chraibi', note: null, first_name: 'Omar', last_name: 'Tazi', passport_no: 'PP041234', booking_ref: null, ...over,
          });
          return {
            body: {
              person: { id: 'p-04', first_name: 'Omar', last_name: 'Tazi', first_name_ar: 'عمر', last_name_ar: 'التازي', phone: '+212600000004' },
              current: { holder: 'agency', last_action: 'stored', last_at: '2026-12-11T15:00:00.000Z', counterparty: null, location: 'Coffre' },
              items: [line('l2', 'stored', { at: '2026-12-11T15:00:00.000Z', location: 'Coffre', batch_id: BATCH_2 }), line('l1', 'received_from_customer', { batch_id: BATCH_1, note: 'Avec 4 photos' })],
              total: 2,
            },
          };
        }
        return undefined;
      }),
    );
    const { user } = open('/visa?tab=passports');
    await screen.findByText('Chraibi Hamid');
    await user.click(screen.getByRole('button', { name: 'Historique du passeport de Tazi Omar' }));

    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('عمر التازي')).toBeTruthy();
    expect(within(drawer).getByText('Avec 4 photos')).toBeTruthy();
    const lines = within(drawer).getAllByRole('listitem');
    expect(lines.map((line) => line.firstChild?.textContent)).toEqual(["Rangé à l'agence", 'Reçu du client']);
    // Only the hand-over between two parties leads to a slip.
    const links = within(drawer).getAllByRole('link', { name: 'Bordereau' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([`/print/passport-slip?batch=${BATCH_1}`]);
  });

  it('says so when no passport was ever recorded', async () => {
    serve(
      agencyServer((call) => {
        if (call.method === 'GET' && call.path === '/passports') return { body: list([], []) };
        if (call.method === 'GET' && call.path === '/passports/batches') return { body: { items: [], total: 0, limit: 8, offset: 0 } };
        return undefined;
      }),
    );
    open('/visa?tab=passports');
    expect(await screen.findByText('Aucun passeport enregistré')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Dernières remises' })).toBeNull();
  });
});

describe('the hand-over slip', () => {
  const agency = {
    id: 'a1', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', address: '12 rue des Essais', city: 'Casablanca', phone: '+212522000000', email: 'contact@atlas-essai.example.test', website: null,
    licence_type: 'A', licence_no: '0000/A', ice: '000000000000000', rc: null, if_no: null, patente: null, cnss: null, logo_attachment_id: null, settings: { document_footer: 'Merci de votre confiance.' },
  };
  const slip = {
    agency: { legal_name: agency.legal_name, trade_name: agency.trade_name, licence_type: 'A', licence_no: '0000/A', city: 'Casablanca', address: agency.address, phone: agency.phone, email: agency.email },
    batch_id: BATCH_1, action: 'received_from_customer', direction: 'incoming', counterparty: null, location: 'Armoire A', date: '2026-12-10', handled_by: [{ id: 'u1', full_name: 'Nadia Chraibi' }],
    passports: [
      { passport_custody_id: 'k1', person_id: 'p-01', first_name: 'Youssef', last_name: 'Bennani', first_name_ar: null, last_name_ar: null, nationality: 'MA', passport_no: 'PP011234', passport_expires_on: '2031-05-01', booking_ref: 'BK-27-0041', at: '2026-12-10T09:30:00.000Z', note: null },
      { passport_custody_id: 'k2', person_id: 'p-02', first_name: 'Amina', last_name: 'Bennani', first_name_ar: 'أمينة', last_name_ar: 'بناني', nationality: 'MA', passport_no: 'PP021234', passport_expires_on: '2031-05-01', booking_ref: 'BK-27-0041', at: '2026-12-10T09:30:00.000Z', note: 'Page 5 déchirée' },
    ],
    total: 2,
  };
  const slipServer = (answer: Answer): Handler => (call) => {
    if (call.method !== 'GET') return undefined;
    if (call.path === '/agency') return { body: agency };
    if (call.path === '/passports/slip') return answer;
    return undefined;
  };

  it('prints one hand-over in French and in Arabic, with every passport and the two signature boxes', async () => {
    const calls = serve(slipServer({ body: slip }));
    open(`/print/passport-slip?batch=${BATCH_1}`);

    expect(await screen.findByRole('heading', { name: 'Bordereau de remise de passeports · وصل تسليم جوازات السفر' })).toBeTruthy();
    expect(calls.find((call) => call.path === '/passports/slip')?.query.get('batch')).toBe(BATCH_1);
    expect(screen.getByText('Atlas Voyages Essai')).toBeTruthy();
    expect(screen.getByText('BA111111')).toBeTruthy();
    // Both readers find their language, whatever the screen's.
    expect(screen.getByText('Rangés à : Armoire A')).toBeTruthy();
    expect(screen.getByText('مكان الحفظ: Armoire A')).toBeTruthy();
    expect(screen.getByText('Nombre de passeports : 2')).toBeTruthy();
    expect(screen.getByText('عدد الجوازات: 2')).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByText('BENNANI Youssef')).toBeTruthy();
    expect(within(table).getByText('أمينة بناني')).toBeTruthy();
    expect(within(table).getByText('PP021234')).toBeTruthy();
    expect(within(table).getByText('Page 5 déchirée')).toBeTruthy();
    expect(within(table).getAllByText('BK-27-0041')).toHaveLength(2);
    // The customer hands over, the agency receives: the person who recorded it is named on the agency's side.
    expect(screen.getByText('Remis par')).toBeTruthy();
    expect(screen.getByText('المسلِّم')).toBeTruthy();
    expect(screen.getByText('Le client · الزبون')).toBeTruthy();
    expect(screen.getByText("L'agence · الوكالة : Nadia Chraibi")).toBeTruthy();
    expect(screen.getByText('Merci de votre confiance.')).toBeTruthy();
  });

  it('adds English first on an English screen and names the partner who receives', async () => {
    serve(slipServer({ body: { ...slip, action: 'sent_to_partner', direction: 'outgoing', counterparty: 'Rawdat Essai Umrah Co', location: null } }));
    open(`/print/passport-slip?batch=${BATCH_1}`, { lang: 'en' });

    expect(await screen.findByRole('heading', { name: 'Passport hand-over slip · Bordereau de remise de passeports · وصل تسليم جوازات السفر' })).toBeTruthy();
    expect(screen.getByText('The partner · Le partenaire · الشريك : Rawdat Essai Umrah Co')).toBeTruthy();
    expect(screen.getByText('Number of passports: 2')).toBeTruthy();
    expect(screen.queryByText(/Kept at/)).toBeNull();
  });

  it('says the slip is not found, and repeats in words why a change of shelf has no slip', async () => {
    serve(slipServer(refusal(404, 'not_found', 'No hand-over with this number.')));
    open(`/print/passport-slip?batch=${BATCH_2}`);
    expect(await screen.findByText('Bordereau introuvable')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Retour aux passeports' }).getAttribute('href')).toBe('/visa?tab=passports');
    cleanup();

    serve(slipServer(refusal(422, 'no_slip', 'Moving a passport inside the agency has no slip.')));
    open(`/print/passport-slip?batch=${BATCH_2}`);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Moving a passport inside the agency has no slip.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Retour aux passeports' })).toBeTruthy();
    cleanup();

    serve(slipServer({ body: slip }));
    open('/print/passport-slip');
    expect(await screen.findByText('Bordereau introuvable')).toBeTruthy();
  });
});
