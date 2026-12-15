// @vitest-environment jsdom
// The departure-day screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/field does: the tabs, the travellers with their rooms, bus seats, phones and passport, a
// roll call where a tap marks a traveller present, marks kept while the connection fails and sent again, hand-overs,
// Nusuk permits, and the read-only and locked departures.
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
import fieldModule from '../src/modules/field';
import type { FieldPageData, Handover, Permit, RollCall } from '../src/modules/field/data';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

vi.setConfig({ testTimeout: 30_000 });

interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Answer = { status?: number; body: unknown } | 'network' | undefined;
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
      if (answer === 'network') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(answer?.body ?? null), { status: answer?.status ?? 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return calls;
}

const sent = (calls: Call[], method: string, path: string) => calls.filter((call) => call.method === method && call.path === path);

const ALL: Permission[] = ['departures.read', 'departures.field'];

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'hassan.idrissi@example.test', full_name: 'Hassan Idrissi', locale: 'fr', branch_id: 'b1', must_change_password: false },
      agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
      permissions,
      branch_ids: null,
      branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
      server_time: '2027-03-10T05:00:00.000Z',
    },
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function open(path: string, permissions: Permission[] = ALL, lang: Lang = 'fr') {
  const router = createMemoryRouter([...guardRoutes(fieldModule.routes ?? []), { path: '*', element: <p>AUTRE PAGE</p> }], { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, fieldModule.i18n ?? { fr: {} }]}>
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
  vi.useRealTimers();
});

// --- Fictional data -------------------------------------------------------------------------------------------------

function pageData(overrides: Partial<FieldPageData> = {}): FieldPageData {
  return {
    departure: { id: 'd1', code: 'OMR-2027-03', title: 'Omra de printemps', title_ar: 'عمرة الربيع', kind: 'umrah', status: 'open', departs_on: '2027-03-10', returns_on: '2027-03-24', meeting_point: 'Aéroport Mohammed V, terminal 1' },
    stays: [
      { id: 'st1', seq: 1, city: 'Makkah', check_in: '2027-03-10', check_out: '2027-03-17', hotel_name: 'Hôtel Essai Makkah' },
      { id: 'st2', seq: 2, city: 'Madinah', check_in: '2027-03-17', check_out: '2027-03-24', hotel_name: 'Hôtel Essai Madinah' },
    ],
    groups: [{ id: 'g1', name: 'Groupe A', name_ar: 'المجموعة أ' }],
    buses: [{ id: 'bus1', label: 'Bus 1', label_ar: 'الحافلة 1', stay_id: null, capacity: 50 }],
    travellers: [
      {
        id: 'bt1',
        person_id: 'p1',
        booking_id: 'bk1',
        booking_ref: 'BV-2027-0001',
        pax_type: 'adult',
        is_lead: true,
        sex: 'M',
        first_name: 'Youssef',
        last_name: 'Alaoui',
        first_name_ar: 'يوسف',
        last_name_ar: 'العلوي',
        group_id: 'g1',
        group_name: 'Groupe A',
        group_name_ar: 'المجموعة أ',
        phone: '+212 6 11 11 11 11',
        file_phone: null,
        file_contact: null,
        stay_ids: ['st1', 'st2'],
        rooms: [{ stay_id: 'st1', room: '512', floor: '5', plan_status: 'published' }],
        rides: [{ bus_id: 'bus1', seat_no: 4, stay_id: null }],
        passport: { holder: 'guide', last_action: 'handed_to_guide', last_at: '2027-03-09T18:00:00.000Z' },
      },
      {
        id: 'bt2',
        person_id: 'p2',
        booking_id: 'bk2',
        booking_ref: 'BV-2027-0002',
        pax_type: 'child',
        is_lead: false,
        sex: 'F',
        first_name: 'Salma',
        last_name: 'Bennani',
        first_name_ar: null,
        last_name_ar: null,
        group_id: null,
        group_name: null,
        group_name_ar: null,
        phone: null,
        file_phone: '+212 6 22 22 22 22',
        file_contact: 'BENNANI Fatima',
        stay_ids: ['st1', 'st2'],
        rooms: [{ stay_id: 'st1', room: '514', floor: null, plan_status: 'draft' }],
        rides: [],
        passport: null,
      },
    ],
    meetings: [],
    attendance: [],
    handovers: [],
    roll_calls: [],
    permits: [],
    can_write: true,
    ...overrides,
  };
}

function rollCall(overrides: Partial<RollCall> = {}): RollCall {
  const entry = { marked_at: null, marked_by_name: null, pax_type: 'adult', is_lead: false, first_name_ar: null, last_name_ar: null, group_name: null, group_name_ar: null, seat_no: null, file_phone: null, file_contact: null };
  return {
    id: 'rc1',
    departure_id: 'd1',
    kind: 'airport',
    label: 'Aéroport Mohammed V',
    bus_id: null,
    started_at: '2027-03-10T04:30:00.000Z',
    closed_at: null,
    started_by_name: 'Hassan Idrissi',
    closed_by_name: null,
    expected: 2,
    here: 0,
    absent: 0,
    entries: [
      { ...entry, traveller_id: 'bt1', status: 'waiting', sort_order: 1, booking_ref: 'BV-2027-0001', first_name: 'Youssef', last_name: 'Alaoui', phone: '+212 6 11 11 11 11' },
      { ...entry, traveller_id: 'bt2', status: 'waiting', sort_order: 2, booking_ref: 'BV-2027-0002', first_name: 'Salma', last_name: 'Bennani', phone: null, file_phone: '+212 6 22 22 22 22', file_contact: 'BENNANI Fatima' },
    ],
    ...overrides,
  };
}

/** The roll call after the marks the server received: each traveller keeps their newest mark. */
function applyMarks(call: RollCall, marks: { traveller_id: string; status: 'waiting' | 'here' | 'absent' }[]): RollCall {
  const entries = call.entries.map((e) => {
    const mark = marks.find((m) => m.traveller_id === e.traveller_id);
    return mark ? { ...e, status: mark.status, marked_at: '2027-03-10T05:00:00.000Z', marked_by_name: 'Hassan Idrissi' } : e;
  });
  return { ...call, entries, here: entries.filter((e) => e.status === 'here').length, absent: entries.filter((e) => e.status === 'absent').length };
}

// --- The page -------------------------------------------------------------------------------------------------------

describe('departure day page', () => {
  it('shows the tabs and finds a traveller with room, bus seat, phones and passport', async () => {
    serve((call) => (call.method === 'GET' && call.path === '/departures/d1/field' ? { body: pageData() } : undefined));
    const { user } = open('/field/d1');

    expect(await screen.findByRole('heading', { name: 'Jour du départ · OMR-2027-03' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Appels/ })).toBeTruthy();
    expect(screen.getByText('Aucun appel pour l’instant')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: /Voyageurs/ }));
    expect(await screen.findByText('2 voyageur(s)')).toBeTruthy();
    expect(screen.getByText('Makkah : chambre 512, étage 5')).toBeTruthy();
    expect(screen.getByText('Bus 1, place 4')).toBeTruthy();
    expect(screen.getByText('avec le guide')).toBeTruthy();
    expect(screen.getByText('provisoire')).toBeTruthy();
    expect(screen.getByText('aucun mouvement enregistré')).toBeTruthy();
    // A child with no phone of their own: the file's phone, with who answers it.
    expect(screen.getByText('+212 6 22 22 22 22').getAttribute('href')).toBe('tel:+212622222222');

    // A room number finds its traveller.
    await user.type(screen.getByRole('searchbox', { name: /Chercher un voyageur/ }), '514');
    expect(await screen.findByText('1 voyageur(s)')).toBeTruthy();
    expect(screen.queryByText('ALAOUI Youssef')).toBeNull();
    expect(screen.getByText('BENNANI Salma')).toBeTruthy();
  });

  it('starts a roll call and a tap marks a traveller present', async () => {
    let data = pageData();
    let call = rollCall();
    const calls = serve((c) => {
      if (c.method === 'GET' && c.path === '/departures/d1/field') return { body: data };
      if (c.method === 'POST' && c.path === '/departures/d1/roll-calls') {
        data = { ...data, roll_calls: [call] };
        return { body: call };
      }
      if (c.method === 'GET' && c.path === '/roll-calls/rc1') return { body: call };
      if (c.method === 'POST' && c.path === '/roll-calls/rc1/marks') {
        call = applyMarks(call, (c.body as { marks: { traveller_id: string; status: 'here' }[] }).marks);
        return { body: { ...call, changed: 1, kept_newer: [] } };
      }
      if (c.method === 'POST' && c.path === '/roll-calls/rc1/close') {
        call = { ...call, closed_at: '2027-03-10T05:10:00.000Z', closed_by_name: 'Hassan Idrissi' };
        return { body: call };
      }
      return undefined;
    });
    const { user, router } = open('/field/d1');

    await user.click(await screen.findByRole('button', { name: 'Nouvel appel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Commencer un appel' });
    expect((within(dialog).getByRole('textbox', { name: /Nom de l’appel/ }) as HTMLInputElement).value).toBe('Aéroport');
    await user.clear(within(dialog).getByRole('textbox', { name: /Nom de l’appel/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /Nom de l’appel/ }), 'Aéroport Mohammed V');
    await user.click(within(dialog).getByRole('button', { name: 'Commencer' }));

    expect(await screen.findByText('Aéroport Mohammed V')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/roll-calls')[0]?.body).toMatchObject({ kind: 'airport', label: 'Aéroport Mohammed V', bus_id: null, stay_id: null, group_id: null });
    expect(router.state.location.search).toBe('?call=rc1');

    await user.click(await screen.findByRole('button', { name: 'ALAOUI Youssef : présent' }));
    await waitFor(() => expect(sent(calls, 'POST', '/roll-calls/rc1/marks')).toHaveLength(1));
    const mark = (sent(calls, 'POST', '/roll-calls/rc1/marks')[0]?.body as { marks: { traveller_id: string; status: string; at: string }[] }).marks[0];
    expect(mark).toMatchObject({ traveller_id: 'bt1', status: 'here' });
    expect(Number.isNaN(Date.parse(mark?.at ?? ''))).toBe(false);
    expect(await screen.findByRole('button', { name: 'ALAOUI Youssef : annuler « présent »' })).toBeTruthy();

    // Only those still missing.
    await user.click(screen.getByRole('radio', { name: 'Manquants (1)' }));
    expect(screen.queryByRole('button', { name: /ALAOUI Youssef/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Appeler le dossier/ }).getAttribute('href')).toBe('tel:+212622222222');

    await user.click(screen.getByRole('button', { name: 'Clore l’appel' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Clore cet appel ?' });
    await user.click(within(confirm).getByRole('button', { name: 'Clore l’appel' }));
    await waitFor(() => expect(sent(calls, 'POST', '/roll-calls/rc1/close')).toHaveLength(1));
    expect(await screen.findByText(/Appel clos le/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clore l’appel' })).toBeNull();
  });

  it('keeps marks while the connection fails and sends them again with the time they were made', async () => {
    let call = rollCall();
    let online = false;
    const calls = serve((c) => {
      if (c.method === 'GET' && c.path === '/departures/d1/field') return { body: pageData({ roll_calls: [call] }) };
      if (c.method === 'GET' && c.path === '/roll-calls/rc1') return { body: call };
      if (c.method === 'POST' && c.path === '/roll-calls/rc1/marks') {
        if (!online) return 'network';
        call = applyMarks(call, (c.body as { marks: { traveller_id: string; status: 'here' }[] }).marks);
        return { body: { ...call, changed: 2, kept_newer: [] } };
      }
      return undefined;
    });
    const { user } = open('/field/d1?call=rc1');

    await user.click(await screen.findByRole('button', { name: 'ALAOUI Youssef : présent' }));
    await user.click(screen.getByRole('button', { name: 'BENNANI Salma : présent' }));
    expect(await screen.findByText(/2 pointage\(s\) en attente d’envoi/)).toBeTruthy();
    // Shown as present on the phone already.
    expect(screen.getByRole('button', { name: 'ALAOUI Youssef : annuler « présent »' })).toBeTruthy();
    const firstAt = (sent(calls, 'POST', '/roll-calls/rc1/marks')[0]?.body as { marks: { at: string }[] }).marks[0]?.at;

    online = true;
    await user.click(screen.getByRole('button', { name: 'Renvoyer maintenant' }));
    await waitFor(() => expect(screen.queryByText(/en attente d’envoi/)).toBeNull());
    const last = sent(calls, 'POST', '/roll-calls/rc1/marks').at(-1)?.body as { marks: { traveller_id: string; at: string }[] };
    expect(last.marks.map((m) => m.traveller_id).sort()).toEqual(['bt1', 'bt2']);
    expect(last.marks.find((m) => m.traveller_id === 'bt1')?.at).toBe(firstAt);
    expect(screen.getByRole('button', { name: 'BENNANI Salma : annuler « présent »' })).toBeTruthy();
  });

  it('drops waiting marks and says why when the server refuses them', async () => {
    const call = rollCall();
    serve((c) => {
      if (c.method === 'GET' && c.path === '/departures/d1/field') return { body: pageData({ roll_calls: [call] }) };
      if (c.method === 'GET' && c.path === '/roll-calls/rc1') return { body: call };
      if (c.method === 'POST' && c.path === '/roll-calls/rc1/marks') return refusal(422, 'roll_call_closed', 'Closed');
      return undefined;
    });
    const { user } = open('/field/d1?call=rc1');
    await user.click(await screen.findByRole('button', { name: 'ALAOUI Youssef : présent' }));
    expect(await screen.findByText(/Pointages refusés/)).toBeTruthy();
    expect(screen.queryByText(/en attente d’envoi/)).toBeNull();
  });
});

describe('hand-overs and permits', () => {
  it('hands badges to the chosen travellers and cancels one', async () => {
    let data = pageData();
    const calls = serve((c) => {
      if (c.method === 'GET' && c.path === '/departures/d1/field') return { body: data };
      if (c.method === 'POST' && c.path === '/departures/d1/handovers') {
        const items: Handover[] = (c.body as { traveller_ids: string[] }).traveller_ids.map((id, i) => ({ id: `h${i + 1}`, traveller_id: id, item: 'badge', label: null, note: null, handed_at: '2027-03-09T17:00:00.000Z', handed_by_name: 'Hassan Idrissi' }));
        data = { ...data, handovers: items };
        return { body: { handed: items.length, already_handed: [], items } };
      }
      if (c.method === 'POST' && c.path === '/departures/d1/handovers/h1/cancel') {
        data = { ...data, handovers: [] };
        return { body: { ok: true } };
      }
      return undefined;
    });
    const { user } = open('/field/d1?tab=meetings');

    expect(await screen.findByText('0/2 ont reçu cet article')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remettre à 0 voyageur(s)' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: /ALAOUI Youssef/ }));
    await user.click(screen.getByRole('button', { name: 'Remettre à 1 voyageur(s)' }));
    await waitFor(() => expect(sent(calls, 'POST', '/departures/d1/handovers')).toHaveLength(1));
    expect(sent(calls, 'POST', '/departures/d1/handovers')[0]?.body).toEqual({ traveller_ids: ['bt1'], item: 'badge', label: null, note: null });
    expect(await screen.findByText('1/2 ont reçu cet article')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Annuler la remise de Badge à ALAOUI Youssef/ }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Annuler cette remise ?' });
    await user.click(within(confirm).getByRole('button', { name: 'Annuler la remise' }));
    await waitFor(() => expect(sent(calls, 'POST', '/departures/d1/handovers/h1/cancel')).toHaveLength(1));
    expect(await screen.findByText('0/2 ont reçu cet article')).toBeTruthy();
  });

  it('records a Rawdah slot for two pilgrims, refuses an end before the start, and deletes one', async () => {
    let data = pageData();
    const calls = serve((c) => {
      if (c.method === 'GET' && c.path === '/departures/d1/field') return { body: data };
      if (c.method === 'POST' && c.path === '/departures/d1/permits') {
        const body = c.body as { traveller_ids: string[]; kind: 'rawdah'; slot_date: string; slot_time: string; end_time: string | null; reference: string | null };
        const items: Permit[] = body.traveller_ids.map((id, i) => ({ id: `pm${i + 1}`, traveller_id: id, kind: body.kind, slot_date: body.slot_date, slot_time: body.slot_time, end_time: body.end_time, reference: body.reference, notes: null }));
        data = { ...data, permits: items };
        return { body: { recorded: items.length, items } };
      }
      if (c.method === 'DELETE' && c.path === '/departures/d1/permits/pm1') {
        data = { ...data, permits: data.permits.filter((p) => p.id !== 'pm1') };
        return { body: { ok: true } };
      }
      return undefined;
    });
    const { user } = open('/field/d1?tab=permits');

    expect(await screen.findByText('Aucun permis enregistré')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enregistrer des permis' }));
    const dialog = await screen.findByRole('dialog', { name: 'Enregistrer des permis Nusuk' });
    const date = within(dialog).getByLabelText(/^Jour/) as HTMLInputElement;
    await user.type(date, '2027-03-19');
    await user.type(within(dialog).getByLabelText(/Début/), '02:30');
    await user.type(within(dialog).getByLabelText(/^Fin/), '01:00');
    await user.click(within(dialog).getByRole('checkbox', { name: /ALAOUI Youssef/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /BENNANI Salma/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer pour 2 pèlerin(s)' }));
    expect(await within(dialog).findByText('La fin vient après le début.')).toBeTruthy();
    expect(sent(calls, 'POST', '/departures/d1/permits')).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText(/^Fin/));
    await user.type(within(dialog).getByLabelText(/^Fin/), '03:00');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer pour 2 pèlerin(s)' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(calls, 'POST', '/departures/d1/permits')[0]?.body).toMatchObject({ kind: 'rawdah', slot_date: '2027-03-19', slot_time: '02:30', end_time: '03:00', traveller_ids: ['bt1', 'bt2'] });

    await user.click(await screen.findByRole('button', { name: 'Supprimer le permis de ALAOUI Youssef' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Supprimer ce permis ?' });
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/departures/d1/permits/pm1')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Supprimer le permis de ALAOUI Youssef' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Supprimer le permis de BENNANI Salma' })).toBeTruthy();
  });
});

describe('rights and lock', () => {
  it('reads only without the departure-day right, and nothing can be recorded once the departure is completed', async () => {
    serve((c) => (c.method === 'GET' && c.path === '/departures/d1/field' ? { body: pageData({ can_write: false, roll_calls: [rollCall()] }) } : undefined));
    open('/field/d1', ['departures.read']);
    expect(await screen.findByText(/Vous pouvez consulter cette page/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouvel appel' })).toBeNull();
    cleanup();

    serve((c) => {
      if (c.method === 'GET' && c.path === '/departures/d1/field') return { body: pageData({ departure: { ...pageData().departure, status: 'completed' } }) };
      return undefined;
    });
    const { user } = open('/field/d1?tab=permits');
    expect(await screen.findByText('Départ terminé ou annulé')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enregistrer des permis' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: /Réunion et remises/ }));
    expect(screen.queryByRole('button', { name: /Remettre à/ })).toBeNull();
  });

  it('draws in Arabic', async () => {
    serve((c) => (c.method === 'GET' && c.path === '/departures/d1/field' ? { body: pageData() } : undefined));
    open('/field/d1', ALL, 'ar');
    expect(await screen.findByRole('heading', { name: 'يوم السفر · OMR-2027-03' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'نداء جديد' })).toBeTruthy();
  });
});
