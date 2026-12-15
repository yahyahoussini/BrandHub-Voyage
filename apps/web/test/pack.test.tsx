// @vitest-environment jsdom
// The pilgrim's pack screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/pack does: the readiness list, groups and their guides, moving travellers between groups,
// the day-by-day programme, issuing a pack, the rights and the lock of a finished departure, the three printed parts
// (badges, luggage tags, booklet) and the public contact page the badges' QR code opens.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, DEFAULT_PILGRIM_PACK, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import packModule from '../src/modules/pack';
import type { PackDocument, PackOverview, PublicContact } from '../src/modules/pack/data';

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
      ...guardRoutes(packModule.routes ?? []),
      ...guardRoutes((packModule.printRoutes ?? []).map((route) => ({ ...route, path: `print/${route.path ?? ''}` }))),
      ...(packModule.publicRoutes ?? []),
      { path: '*', element: <p>AUTRE PAGE</p> },
    ],
    { initialEntries: [path] },
  );
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, packModule.i18n ?? { fr: {} }]}>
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

const OVERVIEW: PackOverview = {
  departure: { id: 'd1', code: 'OMR-2027-03', status: 'open', departs_on: '2027-03-10', returns_on: '2027-03-24', nights: 14 },
  travellers: [
    { id: 'bt1', person_id: 'p1', booking_id: 'bk1', booking_ref: 'BV-2027-0001', first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي', tier_name: 'Confort', group_id: 'g1', has_photo: true },
    { id: 'bt2', person_id: 'p2', booking_id: 'bk2', booking_ref: 'BV-2027-0002', first_name: 'Fatima', last_name: 'Bennani', first_name_ar: null, last_name_ar: null, tier_name: 'Économique', group_id: null, has_photo: false },
  ],
  groups: [{ id: 'g1', name: 'Groupe A', name_ar: 'المجموعة أ', guide_staff_id: 's1', sort_order: 1, guide_name: 'Hassan Idrissi', guide_role: 'mourchid', guide_phone: '+212 6 00 00 00 01', traveller_count: 1 }],
  days: [{ id: 'day1', day_no: 1, date: '2027-03-10', city: 'Médine', title: 'Arrivée à Médine', title_ar: null, body: null, body_ar: null }],
  staff: [{ id: 's1', role: 'mourchid', phone: '+212 6 00 00 00 01', name: 'Hassan Idrissi' }],
  packs: [],
  contact_path: null,
  warnings: [
    { code: 'missing_photos', count: 1 },
    { code: 'travellers_without_group', count: 1 },
  ],
};

const ISSUED = { id: 'pk1', number: 'PK-2027-0001', issued_at: '2027-03-01T09:30:00.000Z', traveller_count: 2, departure_id: 'd1', issued_by_name: 'Nadia Tazi' };

const DOCUMENT: PackDocument = {
  ...ISSUED,
  snapshot: {
    number: 'PK-2027-0001',
    issued_at: '2027-03-01T09:30:00.000Z',
    issued_by_name: 'Nadia Tazi',
    contact_path: '/contact/k3y-essai-0001',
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
      phone: '+212 5 22 00 00 01',
      email: 'contact@atlas-essai.example.test',
      website: null,
      logo_attachment_id: null,
    },
    settings: {
      ...DEFAULT_PILGRIM_PACK,
      emergency_phone: '+212 6 61 00 00 00',
      advice: 'Gardez votre badge sur vous.',
      useful_phones: [{ label: 'Consulat du Maroc à Djeddah', label_ar: 'القنصلية المغربية بجدة', phone: '+966 12 000 0000' }],
    },
    departure: { id: 'd1', code: 'OMR-2027-03', kind: 'umrah', title: 'Omra de printemps', title_ar: 'عمرة الربيع', departs_on: '2027-03-10', returns_on: '2027-03-24', nights: 14, meeting_point: 'Aéroport Mohammed V, terminal 1' },
    staff: [{ id: 's1', role: 'mourchid', phone: '+212 6 00 00 00 01', name: 'Hassan Idrissi' }],
    groups: [{ id: 'g1', name: 'Groupe A', name_ar: 'المجموعة أ', guide_staff_id: 's1', traveller_count: 2 }],
    stays: [
      { id: 'st1', tier_id: null, seq: 1, city: 'Médine', check_in: '2027-03-10', check_out: '2027-03-15', nights: 5, meal_plan: null, hotel_name: 'Hôtel Essai Médine', hotel_address: 'Rue King Fahd, Médine', hotel_map_url: null },
      { id: 'st2', tier_id: null, seq: 2, city: 'La Mecque', check_in: '2027-03-15', check_out: '2027-03-24', nights: 9, meal_plan: null, hotel_name: 'Hôtel Essai Makkah', hotel_address: 'Ajyad St, Makkah', hotel_map_url: null },
    ],
    flights: [{ id: 'f1', direction: 'outbound', seq: 1, airline_name: 'Royal Air Maroc', flight_no: 'AT 300', from_airport: 'CMN', to_airport: 'MED', departs_at: '2027-03-10T08:00:00.000Z', arrives_at: '2027-03-10T15:00:00.000Z', baggage: '2 × 23 kg' }],
    days: [{ day_no: 1, date: '2027-03-10', city: 'Médine', title: 'Arrivée à Médine', title_ar: 'الوصول إلى المدينة', body: null, body_ar: null }],
    travellers: [
      { id: 'bt1', first_name: 'Youssef', last_name: 'Alaoui', first_name_ar: 'يوسف', last_name_ar: 'العلوي', booking_ref: 'BV-2027-0001', tier_name: 'Confort', group_id: 'g1', group_name: 'Groupe A', group_name_ar: 'المجموعة أ', photo_attachment_id: 'att1', stay_ids: ['st1', 'st2'], guide: { name: 'Hassan Idrissi', role: 'mourchid', phone: '+212 6 00 00 00 01' } },
      { id: 'bt2', first_name: 'Fatima', last_name: 'Bennani', first_name_ar: null, last_name_ar: null, booking_ref: 'BV-2027-0002', tier_name: 'Économique', group_id: 'g1', group_name: 'Groupe A', group_name_ar: 'المجموعة أ', photo_attachment_id: null, stay_ids: ['st1', 'st2'], guide: { name: 'Hassan Idrissi', role: 'mourchid', phone: '+212 6 00 00 00 01' } },
    ],
  },
};

const CONTACT: PublicContact = {
  agency: { trade_name: 'Atlas Voyages Essai', phone: '+212 5 22 00 00 01', email: 'contact@atlas-essai.example.test', website: 'https://atlas-essai.example.test', city: 'Casablanca', default_locale: 'fr' },
  emergency_phone: '+212 6 61 00 00 00',
  useful_phones: [{ label: 'Consulat du Maroc à Djeddah', label_ar: 'القنصلية المغربية بجدة', phone: '+966 12 000 0000' }],
  departure: {
    title: 'Omra de printemps',
    title_ar: 'عمرة الربيع',
    departs_on: '2027-03-10',
    returns_on: '2027-03-24',
    guides: [{ role: 'mourchid', name: 'Hassan Idrissi', phone: '+212 6 00 00 00 01' }],
    hotels: [
      { city: 'Médine', name: 'Hôtel Essai Médine', address: 'Rue King Fahd, Médine', map_url: 'https://maps.example.test/medine' },
      { city: 'La Mecque', name: 'Hôtel Essai Makkah', address: 'Ajyad St, Makkah', map_url: 'javascript:alert(1)' },
    ],
  },
};

// --- The preparation screen -------------------------------------------------------------------------------------------

describe('/pack/:departureId', () => {
  it('lists what to check, adds a group, moves a traveller, adds a day within the trip and issues a pack', async () => {
    let overview: PackOverview = { ...OVERVIEW };
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/departures/d1/pack') return { body: overview };
      if (call.method === 'POST' && call.path === '/departures/d1/groups') return { status: 201, body: { ...OVERVIEW.groups[0], id: 'g2', name: 'Groupe B', name_ar: null, guide_staff_id: null, guide_name: null, guide_role: null, guide_phone: null, traveller_count: 0 } };
      if (call.method === 'POST' && call.path === '/departures/d1/groups/assign') return { body: { ok: true, changed: 1, groups: OVERVIEW.groups } };
      if (call.method === 'POST' && call.path === '/departures/d1/days') return { status: 201, body: { ...OVERVIEW.days[0], id: 'day2', day_no: 2 } };
      if (call.method === 'POST' && call.path === '/departures/d1/packs') {
        overview = { ...overview, packs: [ISSUED], contact_path: '/contact/k3y-essai-0001' };
        return { status: 201, body: DOCUMENT };
      }
      return undefined;
    });
    const { user } = open('/pack/d1');

    expect(await screen.findByRole('heading', { name: 'Pack du pèlerin · OMR-2027-03' })).toBeTruthy();
    expect(screen.getByText('Voyageurs sans photo : 1')).toBeTruthy();
    expect(screen.getByText('Voyageurs sans groupe : 1')).toBeTruthy();
    expect(screen.getByText('La page est créée avec le premier pack.')).toBeTruthy();

    // A group, with its guide chosen among the departure's staff.
    await user.click(screen.getByRole('button', { name: 'Ajouter un groupe' }));
    const groupDialog = await screen.findByRole('dialog', { name: 'Ajouter un groupe' });
    await user.click(within(groupDialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(groupDialog).getByText('Ce champ est obligatoire')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/groups')).toHaveLength(0);
    await user.type(within(groupDialog).getByLabelText(/^Nom du groupe/), 'Groupe B');
    await user.click(within(groupDialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'POST', '/departures/d1/groups')).toHaveLength(1));
    expect(sent(calls, 'POST', '/departures/d1/groups')[0]?.body).toEqual({ name: 'Groupe B', name_ar: null, guide_staff_id: null });

    // Fatima has no group yet: put her in group A.
    await user.click(screen.getByRole('checkbox', { name: 'Sélectionner BENNANI Fatima' }));
    expect(screen.getByText('Sélectionnés : 1')).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Mettre dans' }), 'g1');
    await user.click(screen.getByRole('button', { name: 'Mettre dans le groupe' }));
    await waitFor(() => expect(sent(calls, 'POST', '/departures/d1/groups/assign')).toHaveLength(1));
    expect(sent(calls, 'POST', '/departures/d1/groups/assign')[0]?.body).toEqual({ group_id: 'g1', traveller_ids: ['bt2'] });
    expect(await screen.findByText('Voyageurs changés de groupe : 1')).toBeTruthy();

    // A day after the return is refused before anything is sent: 14 nights make 15 days.
    await user.click(screen.getByRole('button', { name: 'Ajouter un jour' }));
    const dayDialog = await screen.findByRole('dialog', { name: 'Ajouter un jour' });
    const dayNo = within(dayDialog).getByLabelText(/^Jour/) as HTMLInputElement;
    expect(dayNo.value).toBe('2');
    await user.clear(dayNo);
    await user.type(dayNo, '20');
    await user.type(within(dayDialog).getByLabelText(/^Titre(?! en)/), 'Visite des lieux saints');
    await user.click(within(dayDialog).getByRole('button', { name: 'Enregistrer' }));
    expect(within(dayDialog).getByText('Le dernier jour du voyage est le jour 15.')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/days')).toHaveLength(0);
    await user.clear(dayNo);
    await user.type(dayNo, '2');
    await user.click(within(dayDialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'POST', '/departures/d1/days')).toHaveLength(1));
    expect(sent(calls, 'POST', '/departures/d1/days')[0]?.body).toEqual({ day_no: 2, city: null, title: 'Visite des lieux saints', title_ar: null, body: null, body_ar: null });

    // Issuing asks first, then lists the pack with its three printed parts and shows the contact page.
    await user.click(screen.getByRole('button', { name: 'Émettre un pack' }));
    const ask = await screen.findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'Émettre un pack' }));
    await waitFor(() => expect(sent(calls, 'POST', '/departures/d1/packs')).toHaveLength(1));
    expect(await screen.findByText('Pack PK-2027-0001 émis')).toBeTruthy();
    const badges = await screen.findByRole('link', { name: 'Imprimer : Badges du pack PK-2027-0001' });
    expect(badges.getAttribute('href')).toBe('/print/packs/pk1/badges');
    expect(screen.getByRole('link', { name: 'Imprimer : Étiquettes bagages du pack PK-2027-0001' }).getAttribute('href')).toBe('/print/packs/pk1/tags');
    expect(screen.getByRole('link', { name: 'Imprimer : Livret du pack PK-2027-0001' }).getAttribute('href')).toBe('/print/packs/pk1/booklet');
    expect(screen.getByRole('img', { name: 'QR code de la page contact du voyage' })).toBeTruthy();
    expect(screen.getByText(/\/contact\/k3y-essai-0001$/)).toBeTruthy();
  });

  it('words a refusal of the server in the dialog', async () => {
    serve((call) => {
      if (call.method === 'GET' && call.path === '/departures/d1/pack') return { body: OVERVIEW };
      if (call.method === 'POST' && call.path === '/departures/d1/groups') return refusal(422, 'group_name_taken', 'A group of this departure already has this name');
      return undefined;
    });
    const { user } = open('/pack/d1');
    await user.click(await screen.findByRole('button', { name: 'Ajouter un groupe' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ajouter un groupe' });
    await user.type(within(dialog).getByLabelText(/^Nom du groupe/), 'Groupe A');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Un groupe de ce départ porte déjà ce nom.')).toBeTruthy();
  });

  it('shows the pack without any change for a user who may only read, and locks a completed departure', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/pack' ? { body: { ...OVERVIEW, packs: [ISSUED] } } : undefined));
    open('/pack/d1', ['departures.read']);
    expect(await screen.findByRole('link', { name: 'Imprimer : Badges du pack PK-2027-0001' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un groupe' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Émettre un pack' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Sélectionner BENNANI Fatima' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Modifier Groupe A' })).toBeNull();
    cleanup();

    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/pack' ? { body: { ...OVERVIEW, departure: { ...OVERVIEW.departure, status: 'completed' } } } : undefined));
    open('/pack/d1');
    expect(await screen.findByText('Départ terminé ou annulé')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ajouter un jour' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Émettre un pack' })).toBeNull();
  });

  it('is refused without the right to read departures', async () => {
    serve(() => undefined);
    open('/pack/d1', []);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
  });

  it('is written in Arabic', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/pack' ? { body: OVERVIEW } : undefined));
    open('/pack/d1', ALL, 'ar');
    expect(await screen.findByRole('heading', { name: 'حقيبة المعتمر · OMR-2027-03' })).toBeTruthy();
    expect(screen.getByText('مسافرون بدون صورة: 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إصدار حقيبة' })).toBeTruthy();
  });
});

// --- The printed parts ------------------------------------------------------------------------------------------------

describe('/print/packs/:packId/:part', () => {
  const printing = () => serve((call) => (call.method === 'GET' && call.path === '/packs/pk1' ? { body: DOCUMENT } : undefined));

  it('prints one badge per traveller with both names, the guide, the hotels, the phones and the QR code', async () => {
    printing();
    open('/print/packs/pk1/badges');
    expect(await screen.findByText('ALAOUI Youssef')).toBeTruthy();
    expect(screen.getByText('يوسف العلوي')).toBeTruthy();
    expect(screen.getByText('BENNANI Fatima')).toBeTruthy();
    expect(screen.getAllByText('Hôtel Essai Médine')).toHaveLength(2);
    expect(screen.getAllByText('Hôtel Essai Makkah')).toHaveLength(2);
    expect(screen.getAllByText(/Hassan Idrissi/)).toHaveLength(2);
    expect(screen.getAllByText('+212 6 61 00 00 00')).toHaveLength(2);
    expect(screen.getAllByRole('img', { name: /^Contacts du voyage · أرقام الاتصال بالرحلة$/ })).toHaveLength(2);
    // Youssef's photo comes from the pack itself; Fatima has none and gets the frame to stick one in.
    const photo = document.querySelector('img.pack-badge__photo');
    expect(photo?.getAttribute('src')).toContain('/packs/pk1/photos/att1');
    expect(screen.getAllByText('Photo · صورة')).toHaveLength(1);
  });

  it('leaves out of the badge what the agency turned off', async () => {
    serve((call) =>
      call.method === 'GET' && call.path === '/packs/pk1'
        ? { body: { ...DOCUMENT, snapshot: { ...DOCUMENT.snapshot, settings: { ...DOCUMENT.snapshot.settings, badge_shows: { ...DOCUMENT.snapshot.settings.badge_shows, qr: false, hotels: false, name_ar: false } } } } }
        : undefined,
    );
    open('/print/packs/pk1/badges');
    expect(await screen.findByText('ALAOUI Youssef')).toBeTruthy();
    expect(screen.queryByText('يوسف العلوي')).toBeNull();
    expect(screen.queryByText('Hôtel Essai Médine')).toBeNull();
    expect(screen.queryByRole('img', { name: /Contacts du voyage/ })).toBeNull();
  });

  it('prints as many luggage tags per traveller as the setting says', async () => {
    printing();
    open('/print/packs/pk1/tags');
    expect(await screen.findAllByText(/Bagage 1 \/ 2/)).toHaveLength(2);
    expect(screen.getAllByText(/Bagage 2 \/ 2/)).toHaveLength(2);
    expect(screen.getAllByText('ALAOUI Youssef')).toHaveLength(2);
  });

  it('prints the booklet: meeting point, flight, hotels, programme, team, useful numbers and advice', async () => {
    printing();
    open('/print/packs/pk1/booklet');
    expect(await screen.findByText('Aéroport Mohammed V, terminal 1')).toBeTruthy();
    expect(screen.getByText(/AT 300/)).toBeTruthy();
    expect(screen.getByText('Rue King Fahd, Médine')).toBeTruthy();
    expect(screen.getByText('Arrivée à Médine')).toBeTruthy();
    expect(screen.getByText('الوصول إلى المدينة')).toBeTruthy();
    expect(screen.getByText(/Consulat du Maroc à Djeddah/)).toBeTruthy();
    expect(screen.getByText('Gardez votre badge sur vous.')).toBeTruthy();
    expect(screen.getAllByText(/PK-2027-0001/).length).toBeGreaterThan(0);
  });

  it('says when the pack does not exist', async () => {
    serve(() => undefined);
    open('/print/packs/nope/badges');
    expect(await screen.findByText('Pack introuvable')).toBeTruthy();
  });
});

// --- The public page behind the QR code ---------------------------------------------------------------------------------

describe('/contact/:key', () => {
  it('gives the emergency number, the guides, the hotels and the agency, with a map link only to a safe address', async () => {
    const calls = serve((call) => (call.method === 'GET' && call.path === '/public/departures/k3y-essai-0001/contact' ? { body: CONTACT } : undefined));
    open('/contact/k3y-essai-0001', []);
    expect(await screen.findByText('Hôtel Essai Médine')).toBeTruthy();
    expect(sent(calls, 'GET', '/public/departures/k3y-essai-0001/contact')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Appeler +212 6 61 00 00 00' }).getAttribute('href')).toBe('tel:+212661000000');
    expect(screen.getByRole('link', { name: 'Appeler +212 6 00 00 00 01' })).toBeTruthy();
    expect(screen.getByText('Hassan Idrissi')).toBeTruthy();
    const maps = screen.getAllByRole('link', { name: 'Voir sur la carte' });
    expect(maps).toHaveLength(1);
    expect(maps[0]?.getAttribute('href')).toBe('https://maps.example.test/medine');
    expect(screen.getByText(/Consulat du Maroc à Djeddah/)).toBeTruthy();
    expect(screen.queryByText(/Youssef|Bennani|BV-2027/)).toBeNull();
  });

  it('only gives the agency once the trip is over, and says when the link is unknown', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/public/departures/k3y-essai-0001/contact' ? { body: { ...CONTACT, departure: null } } : undefined));
    open('/contact/k3y-essai-0001', []);
    expect(await screen.findByText('Ce voyage est terminé : seuls les contacts de l’agence sont montrés.')).toBeTruthy();
    expect(screen.queryByText('Hôtel Essai Médine')).toBeNull();
    expect(screen.queryByText('Hassan Idrissi')).toBeNull();
    cleanup();

    serve(() => undefined);
    open('/contact/inconnu', []);
    expect(await screen.findByText('Page introuvable')).toBeTruthy();
  });
});
