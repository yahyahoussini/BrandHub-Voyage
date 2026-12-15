// @vitest-environment jsdom
// The visa papers screens (step 11), drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/visa does: the e-visa of one case, the travel insurance, the visa centre appointment, the
// meningitis rule in words, the bulk drop of e-visas on the papers page, the insurance board, the Nusuk file and the
// group print page.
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
import visaModule from '../src/modules/visa';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));
vi.setConfig({ testTimeout: 30_000 });

// ── A server that answers like the real one ──
interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  /** A file sent as the raw body (api.upload). */
  file: File | null;
}
type Answer = { status?: number; body: unknown } | Response | undefined;
type Handler = (call: Call) => Answer;

const refusal = (status: number, code: string, message: string, details?: unknown): Answer => ({ status, body: { error: { code, message, ...(details === undefined ? {} : { details }) } } });

function serve(handler: Handler): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://agency.test');
      const raw = init?.body;
      const call: Call = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace(/^\/api/, ''),
        query: url.searchParams,
        body: typeof raw === 'string' ? JSON.parse(raw) : undefined,
        file: raw instanceof File ? raw : null,
      };
      calls.push(call);
      const answer = handler(call) ?? refusal(404, 'not_found', `Nothing at ${call.method} ${call.path}`);
      if (answer instanceof Response) return answer;
      return new Response(JSON.stringify(answer?.body ?? null), { status: answer?.status ?? 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return calls;
}

// ── The providers of the shell ──
const ALL: Permission[] = ['visa.read', 'visa.write', 'departures.read', 'departures.write', 'bookings.read', 'bookings.write'];

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'nadia.chraibi@example.test', full_name: 'Nadia Chraibi', locale: 'fr', branch_id: 'b1', must_change_password: false },
      agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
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

function open(path: string, permissions: Permission[] = ALL, lang: Lang = 'fr') {
  const routes = [...guardRoutes(visaModule.routes ?? []), ...guardRoutes((visaModule.printRoutes ?? []).map((route) => ({ ...route, path: `print/${route.path}` })))];
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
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
const C1 = 'c1111111-1111-4111-8111-111111111111';
const C2 = 'c2222222-2222-4222-8222-222222222222';
const C3 = 'c3333333-3333-4333-8333-333333333333';
const C4 = 'c4444444-4444-4444-8444-444444444444';
const REQ_PASSPORT = 'r1111111-1111-4111-8111-111111111111';
const departureRef = { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', kind: 'umrah', status: 'open', visa_deadline: '2027-01-20' };

function storedFile(name: string, type = 'application/pdf') {
  return { attachment_id: `att-${name}`, file_name: name, mime_type: type, size_bytes: 182_400, uploaded_at: '2026-12-09T10:00:00.000Z' };
}

function visaCase(id: string, traveller: string, names: [string, string], status: string, over: Record<string, unknown> = {}, travellerOver: Record<string, unknown> = {}) {
  return {
    id, booking_traveller_id: traveller, departure_id: D1, kind: 'umrah', destination_country: 'SA', status, supplier_id: 's1', supplier_name: 'Rawdat Essai Umrah Co',
    application_ref: null, submitted_on: null, decided_on: null, visa_no: null, issued_on: null, enter_by: null, max_stay_days: null, entered_on: null, exited_on: null,
    rejection_reason: null, fee_minor: null, fee_currency: 'MAD', notes: null, cancelled_at: null, cancelled_by: null, cancel_reason: null, cancel_source: null,
    created_at: '2026-11-20T09:00:00.000Z', updated_at: '2026-11-20T09:00:00.000Z', travel_start: '2027-02-10', travel_end: '2027-02-24', departure: departureRef,
    traveller: {
      id: traveller, person_id: `p-${traveller}`, booking_id: `bk-${traveller}`, booking_ref: `BK-27-00${traveller.slice(-2)}`, pax_type: 'adult', is_live: true,
      first_name: names[1], last_name: names[0], first_name_ar: null, last_name_ar: null, sex: 'M', birth_date: '1975-04-02', nationality: 'MA', phone: '+212600000000',
      passport_no: `PP${traveller.slice(-2)}1234`, passport_expires_on: '2031-05-01', ...travellerOver,
    },
    warnings: [],
    evisa: null as null | ReturnType<typeof storedFile>,
    ...over,
  };
}

const C5 = 'c5555555-5555-4555-8555-555555555555';
const C6 = 'c6666666-6666-4666-8666-666666666666';
const D2 = '22222222-2222-4222-8222-222222222222';


const submitted = visaCase(C4, 'bt-04', ['Idrissi', 'Salma'], 'submitted', { application_ref: 'NSK-5502', submitted_on: '2026-12-01', evisa: null }, { sex: 'F' });
const approved = visaCase(C1, 'bt-01', ['Bennani', 'Youssef'], 'approved', { application_ref: 'NSK-5500', visa_no: 'E7781200', issued_on: '2026-12-05', evisa: storedFile('E7781200.pdf') });
const ready = visaCase(C2, 'bt-02', ['Alaoui', 'Khadija'], 'ready_to_submit', { evisa: null }, { sex: 'F' });
const schengen = visaCase(C5, 'bt-05', ['Berrada', 'Karim'], 'documents_pending', {
  kind: 'schengen', destination_country: 'FR', departure_id: D2, evisa: null,
  departure: { id: D2, code: 'PARIS-AVR-27', title: 'Paris en avril', kind: 'organised', status: 'open', visa_deadline: '2027-03-01' },
  travel_start: '2027-04-10', travel_end: '2027-04-17',
});

/** The documents board beside the visas; these tests look at the panel, not at the board. */
const documentsBoard = {
  departure: { id: D1, documents_deadline: '2027-01-10', days_to_documents_deadline: 28 },
  requirements: [],
  travellers: [] as unknown[],
  totals: { travellers: 0, complete: 0, incomplete: 0, mandatory_total: 0, mandatory_done: 0, percent: 100 },
};

function checklistOf(traveller: string, items: unknown[] = []) {
  return { traveller: { id: traveller, booking_id: `bk-${traveller}`, booking_ref: 'BK-27-0004', is_live: true }, items, total: items.length, completeness: { mandatory_total: items.length, mandatory_done: 0, complete: items.length === 0, blocking: [] } };
}

function insuranceLine(traveller: string, over: Record<string, unknown> = {}) {
  return {
    traveller_id: traveller, booking_id: `bk-${traveller}`, booking_ref: 'BK-27-0004', person_id: `p-${traveller}`, first_name: 'Salma', last_name: 'Idrissi', first_name_ar: null, last_name_ar: null,
    travel_start: '2027-02-10', travel_end: '2027-02-24', schengen: false, insurance: null, warnings: [], ...over,
  };
}

/** One case, its panel and what the panel reads beside it. The case changes as the test moves it. */
function caseServer(state: { current: ReturnType<typeof visaCase> }, extra?: Handler): Handler {
  return (call) => {
    const answered = extra?.(call);
    if (answered) return answered;
    const c = state.current;
    if (call.method === 'GET' && call.path === `/visa-cases/${c.id}`) return { body: c };
    if (call.method === 'GET' && call.path === `/travellers/${c.booking_traveller_id}/document-checks`) return { body: checklistOf(c.booking_traveller_id) };
    if (call.method === 'GET' && call.path === `/travellers/${c.booking_traveller_id}/insurance`) return { body: insuranceLine(c.booking_traveller_id) };
    if (call.method === 'GET' && call.path === `/visa-cases/${c.id}/appointments`) return { body: { items: [] } };
    return undefined;
  };
}

function boardOf(items: unknown[]) {
  return {
    departure: { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', kind: 'umrah', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24', visa_deadline: '2027-01-20', days_to_visa_deadline: 38 },
    chain: { ok: true, missing: [], saudi_company: { id: 's1', name: 'Rawdat Essai Umrah Co', licence_no: 'SA-77', is_active: true }, nusuk_contract: { id: 'n1', reference: 'NSK-C-01' } },
    counts: { not_started: 0, documents_pending: 0, ready_to_submit: 1, submitted: 1, approved: 1, rejected: 0, cancelled: 0 },
    total: items.length, not_submitted: 1, travellers_without_case: 0, warnings: [], items,
  };
}

const fileAnswer = (text: string, name: string, type: string) => new Response(text, { status: 200, headers: { 'content-type': type, 'content-disposition': `attachment; filename="${name}"` } });

async function openCase(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: `Ouvrir le dossier de ${name}` }));
  return screen.findByRole('dialog');
}

const sectionOf = async (within_: HTMLElement, title: string) => (await within(within_).findByRole('heading', { name: title })).closest('section') as HTMLElement;

describe('the e-visa of one case', () => {
  it('adds the file as the raw body with its name, then removes it after a confirmation', async () => {
    const state = { current: submitted };
    const calls = serve(
      caseServer(state, (call) => {
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([state.current]) };
        if (call.method === 'GET' && call.path === `/departures/${D1}/documents`) return { body: { ...documentsBoard, travellers: [] } };
        if (call.method === 'POST' && call.path === `/visa-cases/${C4}/evisa`) {
          state.current = { ...submitted, evisa: storedFile('evisa-idrissi.pdf') };
          return { body: state.current };
        }
        if (call.method === 'DELETE' && call.path === `/visa-cases/${C4}/evisa`) {
          state.current = submitted;
          return { body: state.current };
        }
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`);
    const panel = await openCase(user, 'Idrissi Salma');
    const section = await sectionOf(panel, 'E-visa');
    expect(within(section).getByText('Pas encore de fichier.')).toBeTruthy();

    const pdf = new File(['%PDF-1.4 e-visa'], 'evisa-idrissi.pdf', { type: 'application/pdf' });
    await user.upload(section.querySelector('input[type="file"]') as HTMLInputElement, pdf);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `/visa-cases/${C4}/evisa`)).toBe(true));
    const sent = calls.find((call) => call.method === 'POST' && call.path === `/visa-cases/${C4}/evisa`) as Call;
    expect(sent.query.get('file_name')).toBe('evisa-idrissi.pdf');
    expect(sent.file?.name).toBe('evisa-idrissi.pdf');
    expect(await screen.findByText('E-visa ajouté.')).toBeTruthy();
    expect(await within(section).findByText('evisa-idrissi.pdf')).toBeTruthy();

    await user.click(within(section).getByRole('button', { name: 'Retirer le fichier' }));
    const ask = await screen.findByRole('alertdialog');
    expect(within(ask).getByText('Retirer l’e-visa de ce dossier ?')).toBeTruthy();
    await user.click(within(ask).getByRole('button', { name: 'Retirer le fichier' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE')).toBe(true));
    expect(await screen.findByText('E-visa retiré.')).toBeTruthy();
  });

  it('shows no e-visa part before the case is submitted, and no buttons to a reader', async () => {
    const state = { current: ready };
    serve(
      caseServer(state, (call) => {
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([ready, approved]) };
        if (call.method === 'GET' && call.path === `/departures/${D1}/documents`) return { body: { ...documentsBoard, travellers: [] } };
        if (call.method === 'GET' && call.path === `/visa-cases/${C1}`) return { body: approved };
        if (call.method === 'GET' && call.path === '/travellers/bt-01/document-checks') return { body: checklistOf('bt-01') };
        if (call.method === 'GET' && call.path === '/travellers/bt-01/insurance') return { body: insuranceLine('bt-01') };
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`, ['visa.read', 'departures.read', 'bookings.read']);
    let panel = await openCase(user, 'Alaoui Khadija');
    await within(panel).findByRole('heading', { name: 'Assurance voyage' });
    expect(within(panel).queryByRole('heading', { name: 'E-visa' })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    panel = await openCase(user, 'Bennani Youssef');
    const section = await sectionOf(panel, 'E-visa');
    expect(within(section).getByText('E7781200.pdf')).toBeTruthy();
    expect(within(section).queryByRole('button', { name: 'Remplacer le fichier' })).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Retirer le fichier' })).toBeNull();
  });
});

describe('the travel insurance of a traveller', () => {
  it('asks for the insurer and the policy, refuses an end before the start, sends the insurance and says what to check', async () => {
    const state = { current: submitted };
    let line: Record<string, unknown> = insuranceLine('bt-04');
    const calls = serve(
      caseServer(state, (call) => {
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([submitted]) };
        if (call.method === 'GET' && call.path === `/departures/${D1}/documents`) return { body: { ...documentsBoard, travellers: [] } };
        if (call.method === 'GET' && call.path === '/travellers/bt-04/insurance') return { body: line };
        if (call.method === 'PUT' && call.path === '/travellers/bt-04/insurance') {
          const input = call.body as Record<string, unknown>;
          line = insuranceLine('bt-04', {
            insurance: { id: 'ins-1', ...input, certificate: null, created_at: '2026-12-15T09:00:00.000Z', updated_at: '2026-12-15T09:00:00.000Z' },
            warnings: ['ends_before_return', 'no_certificate'],
          });
          return { body: line };
        }
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`);
    const panel = await openCase(user, 'Idrissi Salma');
    const section = await sectionOf(panel, 'Assurance voyage');
    await user.click(await within(section).findByRole('button', { name: 'Enregistrer l’assurance' }));

    const form = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    // The cover dates start as the travel dates.
    expect((within(form).getByLabelText(/Couvert à partir du/) as HTMLInputElement).value).toBe('2027-02-10');
    expect((within(form).getByLabelText(/Couvert jusqu’au/) as HTMLInputElement).value).toBe('2027-02-24');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(within(form).getAllByText('Ce champ est obligatoire')).toHaveLength(2);

    await user.type(within(form).getByLabelText(/Assureur/), 'Assurance Essai Maroc');
    await user.type(within(form).getByLabelText(/N° de police/), 'POL-2027-0042');
    fireEvent.change(within(form).getByLabelText(/Couvert jusqu’au/), { target: { value: '2027-02-01' } });
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);

    fireEvent.change(within(form).getByLabelText(/Couvert jusqu’au/), { target: { value: '2027-02-20' } });
    await user.type(within(form).getByLabelText(/Montant de couverture/), '50000');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT')).toBe(true));
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      insurer: 'Assurance Essai Maroc', policy_no: 'POL-2027-0042', starts_on: '2027-02-10', ends_on: '2027-02-20', cover_minor: 5_000_000, cover_currency: 'EUR', notes: null,
    });

    expect(await within(section).findByText(/La couverture finit avant le retour/)).toBeTruthy();
    expect(within(section).getByText('Attestation pas encore ajoutée.')).toBeTruthy();
    expect(within(section).getByText('POL-2027-0042')).toBeTruthy();
  });
});

describe('the visa centre appointment', () => {
  it('books one appointment with the papers to bring, then records that the traveller went', async () => {
    const state = { current: schengen };
    let items: Record<string, unknown>[] = [];
    const calls = serve(
      caseServer(state, (call) => {
        if (call.method === 'GET' && call.path === `/departures/${D2}/visas`) return { body: { ...boardOf([schengen]), departure: { ...boardOf([]).departure, id: D2, code: 'PARIS-AVR-27', title: 'Paris en avril', kind: 'organised' } } };
        if (call.method === 'GET' && call.path === `/departures/${D2}/documents`) return { body: { ...documentsBoard, departure: { ...documentsBoard.departure, id: D2 }, travellers: [] } };
        if (call.method === 'GET' && call.path === `/visa-cases/${C5}/appointments`) return { body: { items } };
        if (call.method === 'POST' && call.path === `/visa-cases/${C5}/appointments`) {
          const input = call.body as Record<string, unknown>;
          // The test keeps the day in the past so the outcome can be recorded.
          items = [{ id: 'ap-1', visa_case_id: C5, ...input, outcome: 'booked', outcome_note: null, outcome_at: null, outcome_by: null, created_by: 'u1', created_at: '2026-12-15T09:00:00.000Z', updated_at: '2026-12-15T09:00:00.000Z' }];
          return { body: items[0] };
        }
        if (call.method === 'POST' && call.path === '/visa-appointments/ap-1/outcome') {
          items = [{ ...items[0], outcome: 'attended', outcome_note: (call.body as { note: string | null }).note }];
          return { body: items[0] };
        }
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D2}`);
    const panel = await openCase(user, 'Berrada Karim');
    const section = await sectionOf(panel, 'Rendez-vous au centre de visa');
    await user.click(await within(section).findByRole('button', { name: 'Prendre un rendez-vous' }));

    const form = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    await user.type(within(form).getByLabelText(/^Centre/), 'Centre de visas Essai');
    await user.type(within(form).getByLabelText(/^Ville/), 'Casablanca');
    fireEvent.change(within(form).getByLabelText(/^Jour/), { target: { value: '2026-12-01' } });
    await user.type(within(form).getByLabelText(/^Heure/), '9h30');
    await user.type(within(form).getByLabelText(/Papiers à apporter/), 'Passeport{Enter}Relevés bancaires{Enter}{Enter}');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(within(form).getByText('Écrivez l’heure comme 09:30.')).toBeTruthy();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await user.clear(within(form).getByLabelText(/^Heure/));
    await user.type(within(form).getByLabelText(/^Heure/), '09:30');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      centre: 'Centre de visas Essai', city: 'Casablanca', on_date: '2026-12-01', at_time: '09:30', documents: ['Passeport', 'Relevés bancaires'], notes: null,
    });

    expect(await within(section).findByText('À apporter : Passeport, Relevés bancaires')).toBeTruthy();
    expect(within(section).getByText('Prévu')).toBeTruthy();
    // One booked appointment at a time.
    expect(within(section).queryByRole('button', { name: 'Prendre un rendez-vous' })).toBeNull();

    await user.click(within(section).getByRole('button', { name: /^Rendez-vous du / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Le voyageur y est allé' }));
    const closing = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    await user.type(within(closing).getByLabelText(/Note/), 'Empreintes prises');
    await user.click(within(closing).getByRole('button', { name: 'Le voyageur y est allé' }));
    await waitFor(() => expect(calls.some((call) => call.path === '/visa-appointments/ap-1/outcome')).toBe(true));
    expect(calls.find((call) => call.path === '/visa-appointments/ap-1/outcome')?.body).toEqual({ to: 'attended', note: 'Empreintes prises' });
    expect(await within(section).findByText('Présent')).toBeTruthy();
  });

  it('is not offered on an Umrah case', async () => {
    const state = { current: submitted };
    serve(
      caseServer(state, (call) => {
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([submitted]) };
        if (call.method === 'GET' && call.path === `/departures/${D1}/documents`) return { body: { ...documentsBoard, travellers: [] } };
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`);
    const panel = await openCase(user, 'Idrissi Salma');
    await within(panel).findByRole('heading', { name: 'Assurance voyage' });
    expect(within(panel).queryByRole('heading', { name: 'Rendez-vous au centre de visa' })).toBeNull();
  });
});

describe('the meningitis rule', () => {
  it('says in words that the vaccine was given too late, with the last good day', async () => {
    const state = { current: submitted };
    const vaccination = {
      id: 'dc-vac', booking_traveller_id: 'bt-04', requirement_id: 'r-vac', status: 'received', person_document_id: null, note: null, checked_by: null, checked_at: null, created_at: null, updated_at: null,
      requirement: { id: 'r-vac', code: 'meningitis', label: 'Vaccin méningite', label_ar: 'لقاح التهاب السحايا', document_kind: 'vaccination', applies_to: 'all', is_mandatory: true, min_validity_months: null, sort_order: 2 },
      auto: { document_kind: 'vaccination', present: true, person_document_id: 'pd-vac', number: null, expires_on: null, required_until: '2027-02-10', valid: false, reason: 'vaccinated_too_late', issued_on: '2027-02-05', rule: 'meningitis', vaccinate_by: '2027-01-31' },
    };
    serve(
      caseServer(state, (call) => {
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([submitted]) };
        if (call.method === 'GET' && call.path === `/departures/${D1}/documents`) return { body: { ...documentsBoard, travellers: [] } };
        if (call.method === 'GET' && call.path === '/travellers/bt-04/document-checks') return { body: checklistOf('bt-04', [vaccination]) };
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`);
    const panel = await openCase(user, 'Idrissi Salma');
    expect(await within(panel).findByText(/^Vacciné le .*: trop tard, au plus tard le .*\(10 jours avant l’arrivée\)$/)).toBeTruthy();
  });
});

describe('the papers page of a departure', () => {
  function papersServer(extra?: Handler): Handler {
    return (call) => {
      const answered = extra?.(call);
      if (answered) return answered;
      if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([approved, submitted, ready]) };
      if (call.method === 'GET' && call.path === `/departures/${D1}/insurances`) {
        return {
          body: {
            departure: { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', kind: 'umrah', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24' },
            items: [
              insuranceLine('bt-01', { first_name: 'Youssef', last_name: 'Bennani', insurance: { id: 'ins-1', insurer: 'Assurance Essai Maroc', policy_no: 'POL-1', starts_on: '2027-02-10', ends_on: '2027-02-24', cover_minor: null, cover_currency: null, notes: null, certificate: null, created_at: '2026-12-10T09:00:00.000Z', updated_at: '2026-12-10T09:00:00.000Z' }, warnings: ['no_certificate'] }),
              insuranceLine('bt-04'),
            ],
            totals: { travellers: 2, insured: 1, without: 1, with_warnings: 1 },
          },
        };
      }
      if (call.method === 'GET' && call.path === `/departures/${D1}/visas/nusuk` && call.query.get('format') === 'json') {
        return {
          body: {
            departure: { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', kind: 'umrah', departs_on: '2027-02-10', returns_on: '2027-02-24' },
            items: [
              { n: 1, traveller_id: 'bt-01', group: null, surname: 'BENNANI', given_names: 'YOUSSEF', names_from_passport: true, last_name_ar: null, first_name_ar: null, sex: 'M', birth_date: '1975-04-02', birth_place: null, nationality: 'MA', passport_no: 'PP011234', passport_country: 'MA', passport_issued_on: '2021-05-02', passport_expires_on: '2031-05-01', phone: null, mahram: null, meningitis_on: '2026-11-02', booking_ref: 'BK-27-0001', visa_status: 'approved', application_ref: 'NSK-5500', missing: [] },
              { n: 2, traveller_id: 'bt-04', group: 'Groupe 1', surname: 'Idrissi', given_names: 'Salma', names_from_passport: false, last_name_ar: null, first_name_ar: null, sex: 'F', birth_date: '1975-04-02', birth_place: null, nationality: 'MA', passport_no: 'PP041234', passport_country: 'MA', passport_issued_on: null, passport_expires_on: '2031-05-01', phone: null, mahram: null, meningitis_on: null, booking_ref: 'BK-27-0004', visa_status: 'submitted', application_ref: 'NSK-5502', missing: ['meningitis_on'] },
            ],
            totals: { travellers: 2, complete: 1, incomplete: 1 },
          },
        };
      }
      return undefined;
    };
  }

  it('sends each dropped file one after the other and says where each one went', async () => {
    const answers: Record<string, unknown> = {
      'Idrissi_PP041234.pdf': { status: 'attached', matched_by: 'file_name', case: { ...submitted, evisa: storedFile('Idrissi_PP041234.pdf') }, candidates: [] },
      'scan-0007.pdf': { status: 'unmatched', matched_by: null, case: null, candidates: [] },
      'BENNANI.pdf': {
        status: 'ambiguous', matched_by: null, case: null,
        candidates: [
          { visa_case_id: C1, traveller: 'Youssef Bennani', passport_no: 'PP011234', kind: 'umrah' },
          { visa_case_id: C6, traveller: 'Hamza Bennani', passport_no: 'PP061234', kind: 'umrah' },
        ],
      },
    };
    const calls = serve(papersServer((call) => (call.method === 'POST' && call.path === `/departures/${D1}/visas/evisa-match` ? { body: answers[call.query.get('file_name') ?? ''] } : undefined)));
    const { user } = open(`/visa/${D1}/papers`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Papiers des visas' })).toBeTruthy();
    expect(screen.getByText('1 e-visa gardé(s) sur 2 attendu(s).')).toBeTruthy();

    const files = Object.keys(answers).map((name) => new File(['%PDF-1.4'], name, { type: 'application/pdf' }));
    await user.upload(screen.getByLabelText('Choisir les fichiers'), files);

    const results = await screen.findByRole('list', { name: 'Fichiers envoyés' });
    expect(calls.filter((call) => call.path.endsWith('/evisa-match')).map((call) => [call.query.get('file_name'), call.file?.name])).toEqual(Object.keys(answers).map((name) => [name, name]));
    expect(within(results).getByText('Rangé dans le dossier de Idrissi Salma, par le nom du fichier.')).toBeTruthy();
    expect(within(results).getByText('Aucun voyageur')).toBeTruthy();
    expect(within(results).getByText('Plusieurs voyageurs')).toBeTruthy();
    expect(within(results).getByRole('button', { name: 'Hamza Bennani' })).toBeTruthy();
    expect(await screen.findByText('2 fichiers vous sont rendus : voyez pourquoi dans la liste.')).toBeTruthy();
  });

  it('downloads the zip and the Nusuk file, and lists the insurance of each traveller', async () => {
    const saved = vi.fn(() => 'blob:saved');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: saved, revokeObjectURL: vi.fn() }));
    const calls = serve(
      papersServer((call) => {
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas/evisas.zip`) return fileAnswer('PK', 'evisas-OMRA-RAM-27.zip', 'application/zip');
        if (call.method === 'GET' && call.path === `/departures/${D1}/visas/nusuk` && call.query.get('format') === 'csv') return fileAnswer('n;surname\n', 'nusuk-OMRA-RAM-27.csv', 'text/csv');
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}/papers`);
    await screen.findByRole('heading', { level: 1, name: 'Papiers des visas' });

    await user.click(screen.getByRole('button', { name: 'Tout télécharger (zip)' }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('link', { name: 'Imprimer les visas' }).getAttribute('href')).toBe(`/print/visas?departure=${D1}`);

    // The Nusuk part: one pilgrim still lacks the meningitis date.
    expect(await screen.findByText(/1 sur 2 complets\./)).toBeTruthy();
    const incomplete = screen.getByRole('table', { name: 'Pèlerins à compléter' });
    expect(within(incomplete).getByText('Idrissi Salma')).toBeTruthy();
    expect(within(incomplete).queryByText('BENNANI YOUSSEF')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Télécharger le fichier (CSV)' }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
    expect(calls.some((call) => call.path.endsWith('/visas/nusuk') && call.query.get('format') === 'csv')).toBe(true);

    const insurances = screen.getByRole('table', { name: 'Assurances des voyageurs' });
    expect(within(insurances).getByText('Assurance Essai Maroc')).toBeTruthy();
    expect(within(insurances).getByText('Aucune')).toBeTruthy();
    expect(within(insurances).getByText('Attestation pas encore ajoutée.')).toBeTruthy();
  });
});

describe('the group print of the visas', () => {
  it('lists the travellers in order and shows the e-visas kept as pictures on their own pages', async () => {
    const picture = { ...approved, evisa: storedFile('E7781200.jpg', 'image/jpeg') };
    serve((call) => {
      if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: boardOf([picture, { ...submitted, evisa: storedFile('evisa-idrissi.pdf') }, ready]) };
      if (call.method === 'GET' && call.path === '/agency') return { body: { trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', address: null, city: 'Casablanca', phone: null, email: null, licence_no: null, ice: null, logo_attachment_id: null } };
      return undefined;
    });
    open(`/print/visas?departure=${D1}`);
    const table = await screen.findByRole('table');
    const names = within(table).getAllByRole('row').slice(1).map((row) => row.querySelectorAll('td')[1]?.textContent);
    expect(names).toEqual(['ALAOUI Khadija', 'BENNANI Youssef', 'IDRISSI Salma']);
    const image = document.querySelector('figure.visa-print__evisa img') as HTMLImageElement;
    expect(image.getAttribute('src')).toContain(`/visa-cases/${C1}/evisa`);
    expect(document.querySelectorAll('figure.visa-print__evisa')).toHaveLength(1);
    expect(screen.getByText(/1 e-visa est un PDF/)).toBeTruthy();
  });
});
