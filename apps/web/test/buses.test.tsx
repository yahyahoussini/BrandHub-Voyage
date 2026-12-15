// @vitest-environment jsdom
// The buses screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/buses does: the buses of one part of the trip, adding a bus, putting waiting travellers on
// it, seat numbers, moving and taking off passengers, filling automatically with the files left out, issuing lists,
// the rights and the lock of a finished departure, Arabic, and the printed lists.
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
import busesModule from '../src/modules/buses';
import type { Bus, BusList, BusesPageData } from '../src/modules/buses/data';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

vi.setConfig({ testTimeout: 30_000 });

interface Call {
  method: string;
  path: string;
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
      const call: Call = { method: init?.method ?? 'GET', path: url.pathname.replace(/^\/api/, ''), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const answer = handler(call) ?? refusal(404, 'not_found', `Nothing at ${call.method} ${call.path}`);
      return new Response(JSON.stringify(answer?.body ?? null), { status: answer?.status ?? 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return calls;
}

const sent = (calls: Call[], method: string, path: string) => calls.filter((call) => call.method === method && call.path === path);

const ALL: Permission[] = ['departures.read', 'departures.write'];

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
    [
      ...guardRoutes(busesModule.routes ?? []),
      ...guardRoutes((busesModule.printRoutes ?? []).map((route) => ({ ...route, path: `print/${route.path ?? ''}` }))),
      { path: '*', element: <p>AUTRE PAGE</p> },
    ],
    { initialEntries: [path] },
  );
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, busesModule.i18n ?? { fr: {} }]}>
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

// --- Fictional data -------------------------------------------------------------------------------------------------

const BUS: Bus = {
  id: 'bus1',
  departure_id: 'd1',
  stay_id: null,
  stay_city: null,
  stay_check_in: null,
  stay_check_out: null,
  label: 'Bus 1',
  label_ar: 'الحافلة 1',
  company: 'Transports Essai',
  plate: '12345-A-6',
  capacity: 3,
  driver_name: 'Karim Saidi',
  driver_phone: '+966 50 000 0001',
  guide_staff_id: 's1',
  guide_name: 'Hassan Idrissi',
  guide_role: 'mourchid',
  guide_phone: '+212 6 00 00 00 01',
  notes: null,
  sort_order: 1,
  passenger_count: 1,
  passengers: [{ traveller_id: 'bt1', seat_no: 1 }],
};

function pageData(overrides: Partial<BusesPageData> = {}): BusesPageData {
  return {
    departure: { id: 'd1', code: 'OMR-2027-03', title: 'Omra de printemps', kind: 'umrah', status: 'open', departs_on: '2027-03-10', returns_on: '2027-03-24' },
    stays: [
      { id: 'st1', seq: 1, city: 'Makkah', check_in: '2027-03-10', check_out: '2027-03-17', tier_id: null, tier_name: null, hotel_name: 'Hôtel Essai Makkah' },
      { id: 'st2', seq: 2, city: 'Madinah', check_in: '2027-03-17', check_out: '2027-03-24', tier_id: null, tier_name: null, hotel_name: 'Hôtel Essai Madinah' },
    ],
    buses: [BUS],
    travellers: [
      { id: 'bt1', booking_id: 'bk1', booking_ref: 'BV-2027-0001', pax_type: 'adult', first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي', tier_id: null, tier_name: null, group_id: null, group_name: 'Groupe A', stay_ids: ['st1', 'st2'], rides: [{ bus_id: 'bus1', stay_id: null, seat_no: 1 }] },
      { id: 'bt2', booking_id: 'bk2', booking_ref: 'BV-2027-0002', pax_type: 'adult', first_name: 'Fatima', last_name: 'Bennani', first_name_ar: null, last_name_ar: null, tier_id: null, tier_name: null, group_id: null, group_name: null, stay_ids: ['st1', 'st2'], rides: [] },
      { id: 'bt3', booking_id: 'bk2', booking_ref: 'BV-2027-0002', pax_type: 'child', first_name: 'Salma', last_name: 'Bennani', first_name_ar: null, last_name_ar: null, tier_id: null, tier_name: null, group_id: null, group_name: null, stay_ids: ['st1', 'st2'], rides: [] },
    ],
    staff: [{ id: 's1', role: 'mourchid', phone: '+212 6 00 00 00 01', name: 'Hassan Idrissi' }],
    lists: [],
    ...overrides,
  };
}

const LIST: BusList = {
  id: 'bl1',
  number: 'BL-2027-00001',
  issued_at: '2027-03-01T09:30:00.000Z',
  bus_count: 1,
  traveller_count: 1,
  issued_by_name: 'Nadia Tazi',
  departure_id: 'd1',
  snapshot: {
    number: 'BL-2027-00001',
    issued_at: '2027-03-01T09:30:00.000Z',
    issued_by_name: 'Nadia Tazi',
    agency: {
      trade_name: 'Atlas Voyages Essai',
      legal_name: 'Atlas Voyages Essai SARL',
      licence_type: 'ODV',
      licence_no: '1234/27',
      ice: null,
      rc: null,
      if_no: null,
      patente: null,
      cnss: null,
      address: '18 boulevard Zerktouni',
      city: 'Casablanca',
      phone: '+212 5 22 00 00 00',
      email: 'contact@atlas-essai.example',
      website: null,
      logo_attachment_id: null,
    },
    departure: { id: 'd1', code: 'OMR-2027-03', kind: 'umrah', title: 'Omra de printemps', title_ar: 'عمرة الربيع', departs_on: '2027-03-10', returns_on: '2027-03-24', meeting_point: null },
    buses: [
      {
        id: 'bus1',
        label: 'Bus 1',
        label_ar: 'الحافلة 1',
        stay_id: null,
        stay_city: null,
        stay_check_in: null,
        stay_check_out: null,
        company: 'Transports Essai',
        plate: '12345-A-6',
        capacity: 3,
        driver_name: 'Karim Saidi',
        driver_phone: '+966 50 000 0001',
        guide: { name: 'Hassan Idrissi', role: 'mourchid', phone: '+212 6 00 00 00 01' },
        notes: null,
        passengers: [{ traveller_id: 'bt1', seat_no: 1, first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي', booking_ref: 'BV-2027-0001', group_name: 'Groupe A', group_name_ar: null, pax_type: 'adult' }],
      },
    ],
    unplaced: [{ stay_id: null, city: null, travellers: [{ traveller_id: 'bt2', first_name: 'Fatima', last_name: 'Bennani', first_name_ar: null, last_name_ar: null, booking_ref: 'BV-2027-0002' }] }],
  },
};

// --- The screen -----------------------------------------------------------------------------------------------------

describe('buses page', () => {
  it('shows the buses of the whole trip, adds a bus, puts a family on it and saves a seat', async () => {
    let data = pageData();
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/departures/d1/buses') return { body: data };
      if (call.method === 'POST' && call.path === '/departures/d1/buses') {
        const body = call.body as { label: string };
        if (body.label === 'Bus 1') return refusal(422, 'bus_label_taken', 'Taken');
        const bus: Bus = { ...BUS, id: 'bus2', label: body.label, label_ar: null, passenger_count: 0, passengers: [], capacity: 50 };
        data = { ...data, buses: [...data.buses, bus] };
        return { body: bus };
      }
      if (call.method === 'POST' && call.path === '/departures/d1/buses/bus2/passengers') return { body: { ...BUS, id: 'bus2', passengers: [] } };
      if (call.method === 'PUT' && call.path === '/departures/d1/buses/bus1/seats') return { body: BUS };
      return undefined;
    });
    const { user } = open('/buses/d1');

    expect(await screen.findByRole('heading', { name: 'Bus et places · OMR-2027-03' })).toBeTruthy();
    expect(screen.getByText('ALAOUI Youssef')).toBeTruthy();
    expect(screen.getByText('Transports Essai')).toBeTruthy();
    expect(screen.getByText('BV-2027-0002 · 2 voyageur(s)')).toBeTruthy();

    // A name already used is refused in the dialog.
    await user.click(screen.getByRole('button', { name: 'Ajouter un bus' }));
    let dialog = await screen.findByRole('dialog', { name: 'Ajouter un bus' });
    const label = within(dialog).getByRole('textbox', { name: /Nom sur les listes/ }) as HTMLInputElement;
    expect(label.value).toBe('Bus 2');
    await user.clear(label);
    await user.type(label, 'Bus 1');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Un bus de ce départ porte déjà ce nom.')).toBeTruthy();

    // Capacity out of range is caught before sending.
    const capacity = within(dialog).getByRole('spinbutton', { name: /Places passagers/ });
    await user.clear(capacity);
    await user.type(capacity, '120');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Entre 1 et 90 places.')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/buses')).toHaveLength(1);

    await user.clear(capacity);
    await user.type(capacity, '50');
    await user.clear(label);
    await user.type(label, 'Bus 2');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(calls, 'POST', '/departures/d1/buses')[1]?.body).toMatchObject({ label: 'Bus 2', stay_id: null, capacity: 50, guide_staff_id: null });

    // The waiting family goes on the new bus.
    await user.click(await screen.findByRole('checkbox', { name: 'BV-2027-0002 · 2 voyageur(s)' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Placer dans' }), 'bus2');
    await user.click(screen.getByRole('button', { name: 'Placer' }));
    expect(await screen.findByText('2 voyageur(s) placé(s)')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/buses/bus2/passengers')[0]?.body).toEqual({ traveller_ids: ['bt2', 'bt3'] });

    // A seat beyond the capacity is refused here; a good one is saved.
    const seat = screen.getByRole('spinbutton', { name: 'Place de ALAOUI Youssef' });
    await user.clear(seat);
    await user.type(seat, '9');
    await user.click(screen.getAllByRole('button', { name: 'Enregistrer les places' })[0] as HTMLElement);
    expect(await screen.findByText('Place entre 1 et 3, ou vide.')).toBeTruthy();
    await user.clear(seat);
    await user.type(seat, '3');
    await user.click(screen.getAllByRole('button', { name: 'Enregistrer les places' })[0] as HTMLElement);
    expect(await screen.findByText('Places enregistrées')).toBeTruthy();
    expect(sent(calls, 'PUT', '/departures/d1/buses/bus1/seats')[0]?.body).toEqual({ seats: [{ traveller_id: 'bt1', seat_no: 3 }] });
  });

  it('fills automatically and lists the files left out, then issues the lists', async () => {
    let data = pageData();
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/departures/d1/buses') return { body: data };
      if (call.method === 'POST' && call.path === '/departures/d1/buses/fill')
        return { body: { ok: true, boarded: 0, already_placed: 1, left_out: [{ booking_id: 'bk2', booking_ref: 'BV-2027-0002', travellers: 2, names: ['BENNANI Fatima', 'BENNANI Salma'] }] } };
      if (call.method === 'POST' && call.path === '/departures/d1/bus-lists') {
        data = { ...data, lists: [{ id: 'bl1', number: 'BL-2027-00001', issued_at: '2027-03-01T09:30:00.000Z', bus_count: 1, traveller_count: 1, issued_by_name: 'Nadia Tazi' }] };
        return { body: LIST };
      }
      return undefined;
    });
    const { user } = open('/buses/d1');

    await user.click(await screen.findByRole('button', { name: 'Remplir automatiquement' }));
    const ask = await screen.findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'Remplir automatiquement' }));
    expect(await screen.findByText('Dossiers sans place')).toBeTruthy();
    expect(screen.getByText(/BENNANI Fatima, BENNANI Salma/)).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/buses/fill')[0]?.body).toEqual({ stay_id: null });

    await user.click(screen.getByRole('button', { name: 'Émettre les listes' }));
    const issue = await screen.findByRole('alertdialog');
    await user.click(within(issue).getByRole('button', { name: 'Émettre les listes' }));
    expect(await screen.findByText('Listes BL-2027-00001 émises')).toBeTruthy();
    const print = await screen.findByRole('link', { name: 'Imprimer les listes BL-2027-00001' });
    expect(print.getAttribute('href')).toBe('/print/bus-lists/bl1');
  });

  it('moves a passenger to another bus of the same part and words a full bus', async () => {
    const other: Bus = { ...BUS, id: 'bus2', label: 'Bus 2', label_ar: null, passenger_count: 3, passengers: [] };
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/departures/d1/buses') return { body: pageData({ buses: [BUS, other] }) };
      if (call.method === 'POST' && call.path === '/departures/d1/buses/bus2/passengers') return refusal(422, 'bus_full', 'Full', { capacity: 3, free: 0, asked: 1 });
      return undefined;
    });
    const { user } = open('/buses/d1');

    await user.click(await screen.findByRole('checkbox', { name: 'Choisir ALAOUI Youssef' }));
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Changer de bus' })[0] as HTMLElement, 'bus2');
    await user.click(screen.getAllByRole('button', { name: 'Déplacer' })[0] as HTMLElement);
    expect(await screen.findByText('Ce bus a 0 place(s) libre(s) pour 1 voyageur(s).')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/buses/bus2/passengers')[0]?.body).toEqual({ traveller_ids: ['bt1'], move: true });
  });

  it('shows each part of the trip on its own', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/buses' ? { body: pageData() } : undefined));
    const { user } = open('/buses/d1');
    await screen.findByText('ALAOUI Youssef');
    const legs = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    await user.selectOptions(legs, 'st1');
    expect(await screen.findByText('Aucun bus pour cette partie du voyage')).toBeTruthy();
    expect(screen.queryByText('ALAOUI Youssef')).toBeNull();
  });

  it('shows the buses without any change for a user who may only read, and locks a completed departure', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/buses' ? { body: pageData() } : undefined));
    open('/buses/d1', ['departures.read']);
    expect(await screen.findByText('ALAOUI Youssef')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un bus' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Émettre les listes' })).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    cleanup();

    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/buses' ? { body: pageData({ departure: { ...pageData().departure, status: 'completed' } }) } : undefined));
    open('/buses/d1');
    expect(await screen.findByText('Départ terminé ou annulé')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un bus' })).toBeNull();
  });

  it('is refused without the right to read departures', async () => {
    serve(() => undefined);
    open('/buses/d1', []);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
  });

  it('is written in Arabic', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/buses' ? { body: pageData() } : undefined));
    open('/buses/d1', ALL, 'ar');
    expect(await screen.findByRole('heading', { name: 'الحافلات والمقاعد · OMR-2027-03' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إضافة حافلة' })).toBeTruthy();
  });
});

// --- The printed lists ----------------------------------------------------------------------------------------------

describe('printed bus lists', () => {
  it('prints each bus with its driver, guide and passengers by seat, then those without a bus', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/bus-lists/bl1' ? { body: LIST } : undefined));
    open('/print/bus-lists/bl1');
    expect(await screen.findByText('ALAOUI Youssef')).toBeTruthy();
    expect(screen.getByText('يوسف العلوي')).toBeTruthy();
    expect(screen.getByText('12345-A-6')).toBeTruthy();
    expect(screen.getByText('+966 50 000 0001')).toBeTruthy();
    expect(screen.getByText(/Hassan Idrissi/)).toBeTruthy();
    expect(screen.getByText('1 passager(s) / 3 places · 1 راكب / 3 مقعد')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Voyageurs sans bus · مسافرون بدون حافلة' })).toBeTruthy();
    expect(screen.getByText('BENNANI Fatima')).toBeTruthy();
  });

  it('says when a list does not exist', async () => {
    serve(() => refusal(404, 'not_found', 'Bus list not found'));
    open('/print/bus-lists/nope');
    expect(await screen.findByText('Listes introuvables')).toBeTruthy();
  });
});
