// @vitest-environment jsdom
// The rooming screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/rooming does: the board and its rules in words, placing a person with the keyboard menu
// and by dragging, an exception asked for with a reason, the publication steps, the rights, and the printed list.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import roomingModule from '../src/modules/rooming';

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

const ALL: Permission[] = ['rooming.read', 'rooming.write', 'rooming.publish', 'rooming.override', 'departures.read'];

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'nadia.tazi@example.test', full_name: 'Nadia Tazi', locale: 'fr', branch_id: 'b1', must_change_password: false },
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
    [...guardRoutes(roomingModule.routes ?? []), ...guardRoutes((roomingModule.printRoutes ?? []).map((route) => ({ ...route, path: `print/${route.path ?? ''}` })))],
    { initialEntries: [path] },
  );
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, roomingModule.i18n ?? { fr: {} }]}>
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
const S1 = '22222222-2222-4222-8222-222222222221';
const S2 = '22222222-2222-4222-8222-222222222222';
const P1 = '33333333-3333-4333-8333-333333333331';
const R1 = '44444444-4444-4444-8444-444444444441';
const R2 = '44444444-4444-4444-8444-444444444442';
const T_YOUSSEF = '55555555-5555-4555-8555-555555555551';
const T_FATIMA = '55555555-5555-4555-8555-555555555552';
const T_OMAR = '55555555-5555-4555-8555-555555555553';

const departure = { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24' };
const stay1 = { id: S1, seq: 1, city: 'Médine', check_in: '2027-02-10', check_out: '2027-02-15', nights: 5, meal_plan: 'BB', tier_id: null, tier_code: null, hotel_id: 'h1', hotel_name: 'Dar Al Taqwa Essai' };
const stay2 = { id: S2, seq: 2, city: 'La Mecque', check_in: '2027-02-15', check_out: '2027-02-24', nights: 9, meal_plan: 'HB', tier_id: null, tier_code: null, hotel_id: 'h2', hotel_name: 'Ajyad Essai' };
const counts = { travellers: 3, placed: 1, unplaced: 2, gone: 0, rooms: 2, rooms_used: 1, beds: 4, beds_used: 1, blocking: 0, warnings: 1 };
const planSummary = { id: P1, stay_id: S1, version: 1, status: 'draft', created_at: '2027-01-04T09:00:00.000Z', published_at: null, published_by: null, sent_at: null, sent_by: null };

function person(id: string, first: string, last: string, sex: 'M' | 'F', over: Record<string, unknown> = {}) {
  return {
    traveller_id: id, person_id: `p-${id}`, booking_id: 'bk1', booking_ref: 'BK-27-0041', name: `${first} ${last}`, name_ar: null, first_name: first, last_name: last,
    first_name_ar: null, last_name_ar: null, sex, birth_date: '1980-05-02', age: 46, pax_type: 'adult', occupancy: 2, share_group: null, is_lead: false, uses_bed: true, family: [], ...over,
  };
}

function overview(over: Record<string, unknown> = {}) {
  return {
    departure,
    stays: [
      { stay: stay1, current_plan: planSummary, published_plan: null, versions: [planSummary], counts, inventory: [{ capacity: 2, rooms: 2, used: 1, held: 2, over: false }], can_publish: false, changed_since_published: false, changes: null, ...over },
      { stay: stay2, current_plan: null, published_plan: null, versions: [], counts: { ...counts, placed: 0, unplaced: 3, rooms: 0, rooms_used: 0, beds: 0, beds_used: 0, warnings: 0 }, inventory: [], can_publish: false, changed_since_published: false, changes: null },
    ],
  };
}

function room(id: string, label: string, occupants: unknown[], violations: unknown[] = [], over: Record<string, unknown> = {}) {
  const bedsUsed = occupants.length;
  return {
    id, plan_id: P1, label, capacity: 2, gender_tag: occupants.length > 0 ? 'M' : null, gender_tag_auto: true, hotel_room_no: null, floor: null, is_frozen: false, notes: null, sort_order: 0,
    auto_made: false, auto_reason: null, beds_used: bedsUsed, beds_free: 2 - bedsUsed, occupants, violations, ...over,
  };
}

function board(over: Record<string, unknown> = {}) {
  return {
    plan: {
      id: P1, departure_id: D1, stay_id: S1, version: 1, status: 'draft', notes: null, created_by: 'u1', created_by_name: 'Nadia Tazi', created_at: '2027-01-04T09:00:00.000Z',
      published_at: null, published_by: null, published_by_name: null, sent_at: null, sent_by: null, sent_by_name: null,
      inventory_override_reason: null, inventory_override_by: null, inventory_override_by_name: null, inventory_override_at: null,
    },
    stay: stay1,
    departure,
    editable: true,
    is_live: false,
    rooms: [
      room(R1, 'DBL-01', [{ ...person(T_YOUSSEF, 'Youssef', 'Berrada', 'M'), assignment_id: 'as1', gone: false, override: null }], [
        { code: 'underfilled', level: 'warning', overridable: false, overridden: false, blocks_publish: false, room_id: R1, traveller_ids: [], message: '1 bed free', details: { free_beds: 1 } },
      ]),
      room(R2, 'DBL-02', []),
    ],
    unplaced: [
      { booking_id: 'bk2', booking_ref: 'BK-27-0042', share_group: null, travellers: [person(T_FATIMA, 'Fatima Zahra', 'Alaoui', 'F', { booking_id: 'bk2', booking_ref: 'BK-27-0042' }), person(T_OMAR, 'Omar', 'Chraibi', 'M', { booking_id: 'bk2', booking_ref: 'BK-27-0042' })] },
    ],
    violations: [],
    counts,
    inventory: [{ capacity: 2, rooms: 2, used: 1, held: 2, over: false }],
    can_publish: false,
    ...over,
  };
}

const shareRequests = { items: [], total: 0 };

/** The usual server: one draft for the first stay; placements answer the touched rooms. */
function usualServer(extra?: Handler): Call[] {
  return serve((call) => {
    const answered = extra?.(call);
    if (answered) return answered;
    if (call.method === 'GET' && call.path === `/departures/${D1}/rooming`) return { body: overview() };
    if (call.method === 'GET' && call.path === `/rooming-plans/${P1}`) return { body: board() };
    if (call.method === 'GET' && call.path === `/departures/${D1}/share-requests`) return { body: shareRequests };
    if (call.method === 'POST' && (call.path === `/rooming-plans/${P1}/assign` || call.path === `/rooming-plans/${P1}/move`)) return { body: { rooms: [], violations: [], counts } };
    return undefined;
  });
}

describe('/rooming/:departureId', () => {
  it('shows the stays, the rooms by size, the people to place and the rules in words', async () => {
    usualServer();
    open(`/rooming/${D1}`);
    expect(await screen.findByRole('heading', { name: 'Rooming · OMRA-RAM-27' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /1\. Médine/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /2\. La Mecque/ })).toBeTruthy();
    const first = await screen.findByRole('article', { name: 'Chambre DBL-01' });
    expect(within(first).getByText('Youssef Berrada')).toBeTruthy();
    expect(within(first).getByText('1 lit libre')).toBeTruthy();
    expect(within(first).getByText('Hommes (selon les occupants)')).toBeTruthy();
    expect(screen.getByRole('article', { name: 'Chambre DBL-02' })).toBeTruthy();
    expect(screen.getByText('Fatima Zahra Alaoui')).toBeTruthy();
    // Not ready: the main action is there but cannot be pressed, and the page says why.
    const publish = screen.getByRole('button', { name: 'Publier' }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    expect(screen.getByText(/Pas encore publiable : 2 voyageur\(s\) sans chambre/)).toBeTruthy();
  });

  it('places a person with the keyboard menu next to their name', async () => {
    const calls = usualServer();
    const { user } = open(`/rooming/${D1}`);
    await user.click(await screen.findByRole('button', { name: 'Placer Fatima Zahra Alaoui dans…' }));
    await user.click(screen.getByRole('menuitem', { name: /DBL-02 · 2 lits libres/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/rooming-plans/${P1}/assign`)).toBe(true));
    expect(calls.find((c) => c.path === `/rooming-plans/${P1}/assign`)?.body).toEqual({ traveller_id: T_FATIMA, room_id: R2 });
    expect(await screen.findByText('Fatima Zahra Alaoui placé(e) en DBL-02')).toBeTruthy();
  });

  it('places a person by dragging them onto a room, and takes an occupant out by dragging them back', async () => {
    const calls = usualServer((call) => (call.method === 'POST' && call.path === `/rooming-plans/${P1}/unassign` ? { body: { rooms: [], violations: [], counts } } : undefined));
    open(`/rooming/${D1}`);
    const omar = (await screen.findByText('Omar Chraibi')).closest('li') as HTMLElement;
    const target = screen.getByRole('article', { name: 'Chambre DBL-01' });
    fireEvent.dragStart(omar);
    fireEvent.dragOver(target);
    fireEvent.drop(target);
    await waitFor(() => expect(calls.find((c) => c.path === `/rooming-plans/${P1}/assign`)?.body).toEqual({ traveller_id: T_OMAR, room_id: R1 }));

    const youssef = screen.getByText('Youssef Berrada').closest('li') as HTMLElement;
    const toPlace = screen.getByRole('region', { name: /À placer/ });
    fireEvent.dragStart(youssef);
    fireEvent.dragOver(toPlace);
    fireEvent.drop(toPlace);
    await waitFor(() => expect(calls.find((c) => c.path === `/rooming-plans/${P1}/unassign`)?.body).toEqual({ traveller_id: T_YOUSSEF }));
  });

  it('asks for a reason when a rule may be accepted, then sends it with the placement', async () => {
    const mixed = { code: 'mixed_sex', level: 'blocking', overridable: true, overridden: false, blocks_publish: true, room_id: R1, traveller_ids: [T_YOUSSEF, T_FATIMA], message: 'Men and women who are not one family share this room' };
    const calls = usualServer((call) => {
      if (call.method === 'POST' && call.path === `/rooming-plans/${P1}/assign`) {
        const body = call.body as { override_reason?: string };
        if (!body.override_reason) return refusal(422, 'mixed_sex', 'Men and women who are not one family share this room', { room_id: R1, traveller_id: T_FATIMA, overridable: true, violations: [mixed] });
        return { body: { rooms: [], violations: [], counts } };
      }
      return undefined;
    });
    const { user } = open(`/rooming/${D1}`);
    await user.click(await screen.findByRole('button', { name: 'Placer Fatima Zahra Alaoui dans…' }));
    await user.click(screen.getByRole('menuitem', { name: /DBL-01/ }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Placer Fatima Zahra Alaoui en DBL-01 malgré la règle ?' });
    expect(within(dialog).getByText(/Des hommes et des femmes qui ne sont ni époux ni mahram partagent cette chambre : Youssef Berrada et Fatima Zahra Alaoui\./)).toBeTruthy();
    // Too short: refused before anything is sent.
    await user.type(within(dialog).getByRole('textbox'), 'ok');
    await user.click(within(dialog).getByRole('button', { name: 'Placer avec ce motif' }));
    expect(await within(dialog).findByText('Écrivez un motif de 3 à 500 caractères.')).toBeTruthy();
    await user.clear(within(dialog).getByRole('textbox'));
    await user.type(within(dialog).getByRole('textbox'), 'Frère et sœur, livret de famille vu en agence');
    await user.click(within(dialog).getByRole('button', { name: 'Placer avec ce motif' }));
    await waitFor(() => expect(calls.filter((c) => c.path === `/rooming-plans/${P1}/assign`).length).toBe(2));
    expect(calls.filter((c) => c.path === `/rooming-plans/${P1}/assign`)[1]?.body).toEqual({ traveller_id: T_FATIMA, room_id: R1, override_reason: 'Frère et sœur, livret de famille vu en agence' });
  });

  it('says a refusal in words when the rule cannot be accepted', async () => {
    usualServer((call) =>
      call.method === 'POST' && call.path === `/rooming-plans/${P1}/assign`
        ? refusal(422, 'over_capacity', '3 travellers need a bed in a room of 2', { room_id: R1, traveller_id: T_OMAR, overridable: false, violations: [] })
        : undefined,
    );
    const { user } = open(`/rooming/${D1}`);
    await user.click(await screen.findByRole('button', { name: 'Placer Omar Chraibi dans…' }));
    await user.click(screen.getByRole('menuitem', { name: /DBL-01/ }));
    expect(await screen.findByText('Plus de lits occupés que la chambre n’en a.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('adds rooms with the size and count chosen', async () => {
    const calls = usualServer((call) => (call.method === 'POST' && call.path === `/rooming-plans/${P1}/rooms` ? { body: { rooms: [room('r3', 'TPL-01', []), room('r4', 'TPL-02', [])], violations: [], counts } } : undefined));
    const { user } = open(`/rooming/${D1}`);
    await user.click(await screen.findByRole('button', { name: 'Ajouter des chambres' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ajouter des chambres' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Taille/ }), '3');
    const count = within(dialog).getByRole('textbox', { name: /Nombre/ });
    await user.clear(count);
    await user.type(count, '99');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(await within(dialog).findByText('Entre 1 et 60 chambres.')).toBeTruthy();
    await user.clear(count);
    await user.type(count, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => expect(calls.find((c) => c.path === `/rooming-plans/${P1}/rooms`)?.body).toEqual({ capacity: 3, count: 2 }));
    expect(await screen.findByText('2 chambres ajoutées')).toBeTruthy();
  });

  it('publishes a ready draft after confirmation', async () => {
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === `/departures/${D1}/rooming`) return { body: overview({ can_publish: true }) };
      if (call.method === 'GET' && call.path === `/rooming-plans/${P1}`) return { body: board({ can_publish: true, unplaced: [], counts: { ...counts, placed: 3, unplaced: 0 } }) };
      if (call.method === 'GET' && call.path === `/departures/${D1}/share-requests`) return { body: shareRequests };
      if (call.method === 'POST' && call.path === `/rooming-plans/${P1}/publish`) return { body: board({ plan: { ...board().plan, status: 'published' }, editable: false }) };
      return undefined;
    });
    const { user } = open(`/rooming/${D1}`);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Publier' }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Publier' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Publier la version 1 ?' });
    await user.click(within(dialog).getByRole('button', { name: 'Publier' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/rooming-plans/${P1}/publish`)).toBe(true));
    expect(await screen.findByText('Liste publiée')).toBeTruthy();
  });

  it('prepares a first draft for a stay that has none, copying from another stay when asked', async () => {
    const calls = usualServer((call) => (call.method === 'POST' && call.path === `/departures/${D1}/rooming/plans` ? { body: board({ plan: { ...board().plan, id: 'p2', stay_id: S2 } }) } : undefined));
    const { user } = open(`/rooming/${D1}?stay=${S2}`);
    await user.click(await screen.findByRole('button', { name: 'Préparer le rooming' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouveau brouillon' });
    expect((within(dialog).getByRole('combobox', { name: /Partir de/ }) as HTMLSelectElement).value).toBe(P1);
    await user.click(within(dialog).getByRole('button', { name: 'Créer le brouillon' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/departures/${D1}/rooming/plans`)?.body).toEqual({ stay_id: S2, copy_from_plan_id: P1 }));
  });

  it('shows a reader the board without any way to change it', async () => {
    usualServer();
    open(`/rooming/${D1}`, ['rooming.read']);
    expect(await screen.findByRole('article', { name: 'Chambre DBL-01' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter des chambres' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Placer .* dans…/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publier' })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Nouveau souhait' })).toBeNull();
  });

  it('refuses the page to a user without the rooming right', async () => {
    usualServer();
    open(`/rooming/${D1}`, ['departures.read']);
    expect(await screen.findByText(/Accès refusé/)).toBeTruthy();
  });

  it('speaks Arabic, right to left', async () => {
    usualServer();
    open(`/rooming/${D1}`, ALL, 'ar');
    const first = await screen.findByRole('article', { name: 'الغرفة DBL-01' });
    expect(within(first).getByText('سرير واحد شاغر')).toBeTruthy();
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
  });

  it('records a wish between two travellers', async () => {
    const calls = usualServer((call) =>
      call.method === 'POST' && call.path === `/departures/${D1}/share-requests`
        ? { body: { id: 'w1', departure_id: D1, traveller_a: T_FATIMA, traveller_b: T_OMAR, traveller_a_name: 'Fatima Zahra Alaoui', traveller_b_name: 'Omar Chraibi', booking_a_ref: 'BK-27-0042', booking_b_ref: 'BK-27-0042', kind: 'apart', note: null, created_by: 'u1', created_by_name: 'Nadia Tazi', created_at: '2027-01-05T10:00:00.000Z' } }
        : undefined,
    );
    const { user } = open(`/rooming/${D1}`);
    const form = await screen.findByRole('form', { name: 'Nouveau souhait' });
    await user.click(within(form).getByRole('button', { name: 'Enregistrer le souhait' }));
    expect(within(form).getAllByText('Ce champ est obligatoire').length).toBeGreaterThan(0);
    await user.selectOptions(within(form).getByRole('combobox', { name: /Voyageur/ }), T_FATIMA);
    await user.selectOptions(within(form).getByRole('combobox', { name: /Avec/ }), T_OMAR);
    await user.click(within(form).getByRole('radio', { name: 'Séparés' }));
    await user.click(within(form).getByRole('button', { name: 'Enregistrer le souhait' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/departures/${D1}/share-requests`)?.body).toEqual({ traveller_a: T_FATIMA, traveller_b: T_OMAR, kind: 'apart', note: null }));
  });
});

describe('/print/rooming/:planId', () => {
  it('prints the list the hotel receives, and marks a draft as not official', async () => {
    serve((call) => {
      if (call.path === '/agency') return { body: { trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', address: '12 rue Essai', city: 'Casablanca', phone: null, email: null, website: null, licence_type: 'ODV', licence_no: 'L-000', ice: null, rc: null, if_no: null, patente: null, cnss: null, logo_attachment_id: null, settings: { document_footer: '' } } };
      if (call.path === `/rooming-plans/${P1}/list`) {
        return {
          body: {
            plan: { id: P1, version: 1, status: 'draft', published_at: null, sent_at: null, notes: null },
            departure: { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', departs_on: '2027-02-10', returns_on: '2027-02-24' },
            stay: { id: S1, seq: 1, city: 'Médine', hotel_id: 'h1', hotel_name: 'Dar Al Taqwa Essai', check_in: '2027-02-10', check_out: '2027-02-15', nights: 5, meal_plan: 'BB' },
            rooms: [
              {
                room_id: R1, label: 'DBL-01', hotel_room_no: '512', floor: '5', capacity: 2, gender_tag: 'M', notes: null,
                occupants: [
                  { traveller_id: T_YOUSSEF, person_id: 'p1', booking_ref: 'BK-27-0041', name: 'Youssef Berrada', name_ar: 'يوسف برادة', first_name: 'Youssef', last_name: 'Berrada', first_name_ar: 'يوسف', last_name_ar: 'برادة', sex: 'M', birth_date: '1980-05-02', nationality: 'MA', passport_number: 'TX0000001', passport_expires_on: '2031-01-01', pax_type: 'adult', uses_bed: true, is_lead: true },
                  { traveller_id: T_OMAR, person_id: 'p3', booking_ref: 'BK-27-0042', name: 'Omar Chraibi', name_ar: null, first_name: 'Omar', last_name: 'Chraibi', first_name_ar: null, last_name_ar: null, sex: 'M', birth_date: '1975-03-11', nationality: 'MA', passport_number: null, passport_expires_on: null, pax_type: 'adult', uses_bed: true, is_lead: false },
                ],
              },
            ],
            totals: { rooms: 1, travellers: 2, beds_used: 2, men: 2, women: 0, by_size: [{ capacity: 2, rooms: 1 }] },
          },
        };
      }
      return undefined;
    });
    open(`/print/rooming/${P1}`);
    expect(await screen.findByText('BERRADA Youssef')).toBeTruthy();
    expect(screen.getByText('برادة يوسف')).toBeTruthy();
    expect(screen.getByText('TX0000001')).toBeTruthy();
    expect(screen.getByText('N° hôtel 512')).toBeTruthy();
    expect(screen.getByText('Ce n’est pas la liste en vigueur : ne l’envoyez pas à l’hôtel.')).toBeTruthy();
    expect(screen.getByText(/Total : 1 chambre\(s\), 2 voyageur\(s\)/)).toBeTruthy();
  });
});
