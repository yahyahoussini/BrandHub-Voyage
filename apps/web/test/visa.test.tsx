// @vitest-environment jsdom
// The visa screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/visa does: the board of a departure, a batch move and its refusal in words, one case moved
// from its panel, what a reader does not get to touch, and the follow-up across departures.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { COMMON_DICTIONARY, I18nProvider, KitProvider, todayIso, type AppLinkProps, type Lang } from '@voyage/ui';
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
  const router = createMemoryRouter(guardRoutes(visaModule.routes ?? []), { initialEntries: [path] });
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
    ...over,
  };
}

const cases = [
  visaCase(C1, 'bt-01', ['Bennani', 'Youssef'], 'ready_to_submit'),
  visaCase(C2, 'bt-02', ['Alaoui', 'Khadija'], 'ready_to_submit', {}, { sex: 'F', passport_expires_on: '2027-06-30', first_name_ar: 'خديجة', last_name_ar: 'العلوي' }),
  visaCase(C3, 'bt-03', ['Tazi', 'Omar'], 'rejected', { application_ref: 'NSK-5501', submitted_on: '2026-11-30', decided_on: '2026-12-05', rejection_reason: 'Photo non conforme' }),
  visaCase(C4, 'bt-04', ['Idrissi', 'Salma'], 'submitted', { application_ref: 'NSK-5502', submitted_on: '2026-12-01' }, { sex: 'F' }),
];

function board(over: Record<string, unknown> = {}) {
  return {
    departure: { id: D1, code: 'OMRA-RAM-27', title: 'Omra Ramadan 2027', kind: 'umrah', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24', visa_deadline: '2027-01-20', days_to_visa_deadline: 38 },
    chain: {
      ok: false, missing: ['nusuk_contract_missing'],
      saudi_company: { id: 's1', name: 'Rawdat Essai Umrah Co', licence_no: 'SA-77', is_active: true }, nusuk_contract: null,
    },
    counts: { not_started: 0, documents_pending: 0, ready_to_submit: 2, submitted: 1, approved: 0, rejected: 1, cancelled: 0 },
    total: 4,
    not_submitted: 2,
    travellers_without_case: 1,
    warnings: [],
    items: cases,
    ...over,
  };
}

const passportRequirement = { id: REQ_PASSPORT, code: 'passport', label: 'Passeport', label_ar: 'جواز السفر', document_kind: 'passport', applies_to: 'all', is_mandatory: true, min_validity_months: null, sort_order: 1 };

function cell(traveller: string, status: string, auto: Record<string, unknown>) {
  return {
    id: `dc-${traveller}`, booking_traveller_id: traveller, requirement_id: REQ_PASSPORT, status, person_document_id: null, note: null, checked_by: null, checked_at: null, created_at: null, updated_at: null,
    requirement: passportRequirement,
    auto: { document_kind: 'passport', present: true, person_document_id: null, number: null, expires_on: '2031-05-01', required_until: '2027-08-24', valid: true, reason: null, ...auto },
  };
}

const documentsBoard = {
  departure: { id: D1, documents_deadline: '2027-01-10', days_to_documents_deadline: 28 },
  requirements: [{ ...passportRequirement, applies_to_count: 4, counts: { missing: 0, received: 1, verified: 3, rejected: 0, waived: 0 } }],
  travellers: [
    { traveller_id: 'bt-01', booking_id: 'bk-bt-01', cells: [cell('bt-01', 'verified', {})], completeness: { mandatory_total: 1, mandatory_done: 1, complete: true, blocking: [] } },
    {
      traveller_id: 'bt-02', booking_id: 'bk-bt-02', cells: [cell('bt-02', 'received', { expires_on: '2027-06-30', valid: false, reason: 'expires_too_soon' })],
      completeness: { mandatory_total: 1, mandatory_done: 0, complete: false, blocking: [{ requirement_id: REQ_PASSPORT, code: 'passport', label: 'Passeport', status: 'received' }] },
    },
    { traveller_id: 'bt-03', booking_id: 'bk-bt-03', cells: [cell('bt-03', 'verified', {})], completeness: { mandatory_total: 1, mandatory_done: 1, complete: true, blocking: [] } },
    { traveller_id: 'bt-04', booking_id: 'bk-bt-04', cells: [cell('bt-04', 'verified', {})], completeness: { mandatory_total: 1, mandatory_done: 1, complete: true, blocking: [] } },
  ],
  totals: { travellers: 4, complete: 3, incomplete: 1, mandatory_total: 4, mandatory_done: 3, percent: 75 },
};

/** The two reads of the departure page, plus whatever a test adds. */
function departureServer(extra?: Handler): Handler {
  return (call) => {
    const answered = extra?.(call);
    if (answered) return answered;
    if (call.method === 'GET' && call.path === `/departures/${D1}/visas`) return { body: board() };
    if (call.method === 'GET' && call.path === `/departures/${D1}/documents`) return { body: documentsBoard };
    return undefined;
  };
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('visa of a departure', () => {
  it('shows each pilgrim with passport validity, documents, status and the reason of a refusal, and the chain in words', async () => {
    serve(departureServer());
    open(`/visa/${D1}`);

    expect(await screen.findByText('Bennani Youssef')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Omra Ramadan 2027' })).toBeTruthy();
    expect(screen.getByText('La chaîne du visa Omra est incomplète')).toBeTruthy();
    expect(screen.getByText('Aucun contrat Nusuk n’est désigné.')).toBeTruthy();
    expect(screen.getByText(/1 voyageur confirmé n’a pas encore de dossier visa/)).toBeTruthy();

    // The documents board arrives beside the visas: the passport that expires too soon is said in words.
    const khadija = rowOf('Alaoui Khadija');
    expect(await within(khadija).findByText(/Expire le .*, doit être valide jusqu’au/)).toBeTruthy();
    expect(within(khadija).getByText('0/1 vérifiés')).toBeTruthy();
    expect(within(khadija).getByText('1 reçu à vérifier')).toBeTruthy();
    expect(within(khadija).getByText('خديجة العلوي')).toBeTruthy();
    expect(within(rowOf('Bennani Youssef')).getByText(/^Valide/)).toBeTruthy();

    const omar = rowOf('Tazi Omar');
    expect(within(omar).getByText('Refusé')).toBeTruthy();
    expect(within(omar).getByText('Motif : Photo non conforme')).toBeTruthy();
    expect(within(rowOf('Idrissi Salma')).getByText('Demande NSK-5502')).toBeTruthy();
  });

  it('moves a batch to submitted with exactly the fields of the move, and lists who is in the way when the server refuses', async () => {
    let refuse = true;
    const calls = serve(
      departureServer((call) => {
        if (call.method === 'POST' && call.path === `/departures/${D1}/visas/bulk-status`) {
          if (refuse) {
            refuse = false;
            return refusal(422, 'bulk_refused', '1 of 2 visa case(s) cannot move to submitted. Nothing was changed.', {
              to: 'submitted',
              failures: [{ id: C2, traveller: 'Khadija Alaoui', booking_ref: 'BK-27-0002', code: 'documents_incomplete', message: 'Khadija Alaoui: 1 mandatory document(s)…', details: { missing: [{ requirement_id: REQ_PASSPORT, code: 'passport', label: 'Passeport', status: 'received' }] } }],
            });
          }
          return { body: { to: 'submitted', changed: 2, unchanged: [], items: [] } };
        }
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`);
    await screen.findByText('Bennani Youssef');

    await user.click(screen.getByRole('checkbox', { name: 'Choisir Bennani Youssef' }));
    await user.click(screen.getByRole('checkbox', { name: 'Choisir Alaoui Khadija' }));
    expect(screen.getByText('2 dossiers choisis')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Changer le statut des 2 dossiers/ }));
    // Two ready cases can only be submitted, sent back to documents, or cancelled.
    expect(screen.queryByRole('menuitem', { name: "Enregistrer l'accord" })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Enregistrer le dépôt' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Référence commune de la demande'), 'GRP-2027-118');
    await user.type(within(dialog).getByLabelText(/Alaoui Khadija · Référence de la demande/), 'NSK-77');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le dépôt' }));

    expect(await within(dialog).findByText('Rien n’a été modifié : 1 dossier bloque')).toBeTruthy();
    expect(within(dialog).getByText(/Documents obligatoires pas encore vérifiés : Passeport \(Reçu\)\./)).toBeTruthy();
    const sent = calls.filter((call) => call.method === 'POST');
    expect(sent[0]?.body).toEqual({ ids: [C1, C2], to: 'submitted', application_ref: 'GRP-2027-118', submitted_on: todayIso(), application_refs: { [C2]: 'NSK-77' } });

    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer le dépôt' }));
    expect(await screen.findByText('2 dossiers ont changé de statut.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('approves one case from its panel only with a number and an issue day', async () => {
    const calls = serve(
      departureServer((call) => {
        if (call.method === 'GET' && call.path === `/visa-cases/${C4}`) return { body: cases[3] };
        if (call.method === 'GET' && call.path === '/travellers/bt-04/document-checks') {
          return { body: { traveller: { id: 'bt-04', booking_id: 'bk-bt-04', booking_ref: 'BK-27-0004', is_live: true }, items: [cell('bt-04', 'verified', {})], total: 1, completeness: { mandatory_total: 1, mandatory_done: 1, complete: true, blocking: [] } } };
        }
        if (call.method === 'POST' && call.path === `/visa-cases/${C4}/status`) return { body: { ...cases[3], status: 'approved', visa_no: 'E7781203', issued_on: '2026-12-08' } };
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`);
    await screen.findByText('Idrissi Salma');
    await user.click(screen.getByRole('button', { name: 'Ouvrir le dossier de Idrissi Salma' }));

    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText('Étapes possibles')).toBeTruthy();
    expect(within(panel).getByText('1/1 vérifiés')).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: "Enregistrer l'accord" }));

    const dialogs = await screen.findAllByRole('dialog');
    const form = dialogs.at(-1) as HTMLElement;
    await user.click(within(form).getByRole('button', { name: "Enregistrer l'accord" }));
    expect(within(form).getAllByText('Ce champ est obligatoire')).toHaveLength(2);
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await user.type(within(form).getByLabelText(/Numéro du visa/), 'E7781203');
    fireEvent.change(within(form).getByLabelText(/Délivré le/), { target: { value: '2026-12-08' } });
    await user.type(within(form).getByLabelText(/Durée de séjour autorisée/), '30');
    await user.click(within(form).getByRole('button', { name: "Enregistrer l'accord" }));

    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ to: 'approved', visa_no: 'E7781203', issued_on: '2026-12-08', max_stay_days: 30 });
    expect(await screen.findByText('Dossier passé à « Accordé ».')).toBeTruthy();
  });

  it('leaves selection, batch moves and steps out for a user who may only read', async () => {
    serve(
      departureServer((call) => {
        if (call.method === 'GET' && call.path === `/visa-cases/${C1}`) return { body: cases[0] };
        if (call.method === 'GET' && call.path === '/travellers/bt-01/document-checks') {
          return { body: { traveller: { id: 'bt-01', booking_id: 'bk-bt-01', booking_ref: 'BK-27-0001', is_live: true }, items: [cell('bt-01', 'verified', {})], total: 1, completeness: { mandatory_total: 1, mandatory_done: 1, complete: true, blocking: [] } } };
        }
        return undefined;
      }),
    );
    const { user } = open(`/visa/${D1}`, ['visa.read']);
    await screen.findByText('Bennani Youssef');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
    // Reading is enough to prepare the two visa messages of the departure.
    await user.click(screen.getByRole('button', { name: 'Messages WhatsApp' }));
    expect((await screen.findByRole('menuitem', { name: 'Réclamer les pièces manquantes' })).getAttribute('href')).toBe(`/messages/whatsapp/departure/${D1}?kind=missing_documents`);
    expect(screen.getByRole('menuitem', { name: 'Annoncer les visas prêts' }).getAttribute('href')).toBe(`/messages/whatsapp/departure/${D1}?kind=visa_ready`);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Ouvrir le dossier de Bennani Youssef' }));
    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText('Documents du voyageur')).toBeTruthy();
    expect(within(panel).queryByText('Étapes possibles')).toBeNull();
    expect(within(panel).queryByText('Corriger le dossier')).toBeNull();
    expect(within(panel).queryByRole('button', { name: /Changer le statut de/ })).toBeNull();
  });

  it('says when the departure does not exist, and refuses the page to a user without the visa right', async () => {
    serve(() => refusal(404, 'not_found', 'Departure not found'));
    open(`/visa/${D1}`);
    expect(await screen.findByText('Départ introuvable')).toBeTruthy();
    cleanup();

    const calls = serve(() => undefined);
    open(`/visa/${D1}`, ['bookings.read']);
    expect(await screen.findByText(/Accès refusé/)).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it('speaks Arabic', async () => {
    serve(departureServer());
    open(`/visa/${D1}`, ALL, 'ar');
    await screen.findByText('Bennani Youssef');
    expect(screen.getByText('سلسلة تأشيرة العمرة غير مكتملة')).toBeTruthy();
    expect(screen.getAllByText('مرفوض').length).toBeGreaterThan(0);
  });
});

describe('visa follow-up', () => {
  const emptyCounts = { not_started: 0, documents_pending: 0, ready_to_submit: 0, submitted: 0, approved: 0, rejected: 0, cancelled: 0 };
  const D2 = '22222222-2222-4222-8222-222222222222';
  const D3 = '33333333-3333-4333-8333-333333333333';
  /** A line of GET /visa-progress, as progress.ts answers it. */
  const progressRow = (id: string, code: string, title: string, over: Record<string, unknown> = {}, departure: Record<string, unknown> = {}) => ({
    departure: { id, code, title, title_ar: null, kind: 'umrah', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24', visa_deadline: '2027-01-20', days_to_visa_deadline: 38, ...departure },
    counts: emptyCounts,
    total: 0,
    not_submitted: 0,
    travellers_without_case: 0,
    chain: { ok: true, missing: [] },
    ...over,
  });
  const RAMADAN = progressRow(
    D1, 'OMRA-RAM-27', 'Omra Ramadan 2027',
    { counts: { ...emptyCounts, ready_to_submit: 2, submitted: 1, rejected: 1 }, total: 4, not_submitted: 2, travellers_without_case: 1, chain: { ok: false, missing: ['nusuk_contract_missing'] } },
    { title_ar: 'عمرة رمضان 2027' },
  );
  const ISTANBUL = progressRow(
    D2, 'IST-MARS-27', 'Istanbul mars 2027',
    { counts: { ...emptyCounts, approved: 3 }, total: 3, chain: null },
    { kind: 'organised_tour', status: 'closed', departs_on: '2027-03-05', returns_on: '2027-03-12', visa_deadline: '2026-12-09', days_to_visa_deadline: -4 },
  );
  const MARRAKECH = progressRow(D3, 'MRK-AVR-27', 'Marrakech avril 2027', { chain: null }, { kind: 'organised_tour', departs_on: '2027-04-02', returns_on: '2027-04-05', visa_deadline: null, days_to_visa_deadline: null });
  const progress = (items: unknown[], total = items.length) => ({ body: { items, total, today: '2026-12-13' } });

  it('shows each departure with its requests by stage from one answer of the visa module, and opens its visas', async () => {
    const calls = serve(
      departureServer((call) => {
        if (call.method === 'GET' && call.path === '/visa-progress') return progress([RAMADAN, ISTANBUL, MARRAKECH]);
        return undefined;
      }),
    );
    // The right to read visas is enough: the departures module is not asked.
    const { router, user } = open('/visa', ['visa.read']);
    expect(await screen.findByText('Omra Ramadan 2027')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Par départ', 'Tous les dossiers visa', 'Passeports']);
    const row = rowOf('Omra Ramadan 2027');
    expect(within(row).getByText('2 à préparer')).toBeTruthy();
    expect(within(row).getByText('1 déposé')).toBeTruthy();
    expect(within(row).getByText('1 refusé')).toBeTruthy();
    expect(within(row).getByText('1 sans dossier')).toBeTruthy();
    expect(within(row).getByText('Chaîne Omra incomplète')).toBeTruthy();
    // The days are the server's, counted on the agency's day.
    expect(within(row).getByText('Dans 38 jours')).toBeTruthy();
    const late = rowOf('Istanbul mars 2027');
    expect(within(late).getByText('Dépassée de 4 jours')).toBeTruthy();
    expect(within(late).getByText('3 accordés')).toBeTruthy();
    const quiet = rowOf('Marrakech avril 2027');
    expect(within(quiet).getByText('Pas de date limite')).toBeTruthy();
    expect(within(quiet).getByText('Aucun dossier visa')).toBeTruthy();

    // One request for the whole page: no list of departures, no board per departure.
    expect(calls.filter((call) => call.path === '/visa-progress')).toHaveLength(1);
    expect(calls.some((call) => call.path === '/departures' || call.path.endsWith('/visas'))).toBe(false);
    const asked = calls.find((call) => call.path === '/visa-progress');
    expect(asked?.query.get('limit')).toBe('25');
    expect(asked?.query.get('offset')).toBe('0');
    expect(asked?.query.has('q')).toBe(false);
    expect(asked?.query.has('kind')).toBe(false);

    await user.click(within(row).getByText('Omra Ramadan 2027'));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/visa/${D1}`));
  });

  it('searches and filters the departures on the server, reads the next page there, and says when nothing matches', async () => {
    const calls = serve((call) => {
      if (call.method !== 'GET' || call.path !== '/visa-progress') return undefined;
      if (call.query.get('q') === 'zzz') return progress([], 0);
      if (call.query.get('offset') === '25') return progress([ISTANBUL], 26);
      return progress([RAMADAN], 26);
    });
    const { user } = open('/visa');
    expect(await screen.findByText('Omra Ramadan 2027')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await screen.findByText('Istanbul mars 2027')).toBeTruthy();
    expect(calls.at(-1)?.query.get('offset')).toBe('25');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'umrah');
    await waitFor(() => expect(calls.at(-1)?.query.get('kind')).toBe('umrah'));
    expect(calls.at(-1)?.query.get('offset')).toBe('0');

    await user.type(screen.getByPlaceholderText('Code ou titre du départ…'), 'zzz');
    expect(await screen.findByText('Aucun résultat ne correspond')).toBeTruthy();
    expect(calls.at(-1)?.query.get('q')).toBe('zzz');
    expect(calls.at(-1)?.query.get('kind')).toBe('umrah');
    // The search waits for the typing to stop: no request per letter.
    expect(calls.some((call) => call.query.get('q') === 'z' || call.query.get('q') === 'zz')).toBe(false);
  });

  it('says so when no departure is being prepared, and when the answer cannot be read', async () => {
    serve((call) => (call.path === '/visa-progress' ? progress([]) : undefined));
    open('/visa');
    expect(await screen.findByText('Aucun départ en préparation')).toBeTruthy();
    cleanup();

    serve((call) => (call.path === '/visa-progress' ? refusal(500, 'internal', 'Internal error') : undefined));
    open('/visa');
    expect(await screen.findByText('Impossible de charger les données')).toBeTruthy();
  });

  it('shows the Arabic title of a departure to an Arabic reader', async () => {
    serve((call) => (call.path === '/visa-progress' ? progress([RAMADAN, ISTANBUL]) : undefined));
    open('/visa', ['visa.read'], 'ar');
    expect(await screen.findByText('عمرة رمضان 2027')).toBeTruthy();
    expect(screen.queryByText('Omra Ramadan 2027')).toBeNull();
    // No Arabic title on file: the title as typed.
    expect(screen.getByText('Istanbul mars 2027')).toBeTruthy();
    expect(within(rowOf('عمرة رمضان 2027')).getByText('سلسلة العمرة ناقصة')).toBeTruthy();
  });

  it('searches every case of the agency through the endpoint', async () => {
    const calls = serve((call) => {
      if (call.method === 'GET' && call.path === '/visa-cases') return { body: { items: [cases[2]], total: 1 } };
      return undefined;
    });
    const { user } = open('/visa?tab=cases', ['visa.read']);
    expect(await screen.findByText('Tazi Omar')).toBeTruthy();
    expect(screen.getByText('Motif : Photo non conforme')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Tous les dossiers visa' }).getAttribute('aria-selected')).toBe('true');

    await user.type(screen.getByPlaceholderText('Nom, téléphone, dossier, passeport, n° de visa…'), 'PP031234');
    await waitFor(() => expect(calls.at(-1)?.query.get('q')).toBe('PP031234'));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Statut' }), 'rejected');
    await waitFor(() => expect(calls.at(-1)?.query.get('status')).toBe('rejected'));
    expect(calls.at(-1)?.query.get('offset')).toBe('0');
  });

  it('says so when there is no case yet', async () => {
    serve((call) => (call.path === '/visa-cases' ? { body: { items: [], total: 0 } } : undefined));
    open('/visa?tab=cases');
    expect(await screen.findByText('Aucun dossier visa pour l’instant')).toBeTruthy();
  });
});

describe('visa texts', () => {
  const folder = join(__dirname, '../src/modules/visa');
  const sources = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');
  const dictionaries = visaModule.i18n ?? {};
  const known = (lang: Lang, key: string): boolean => {
    const own = dictionaries[lang] ?? {};
    const common = COMMON_DICTIONARY[lang] ?? {};
    return [own, common].some((words) => key in words || `${key}#other` in words);
  };

  it('has every text the screens ask for, in the three languages, and a sentence for every rule code', () => {
    const literal = [...sources.matchAll(/\bt\(\s*'([a-z_]+\.[A-Za-z0-9_.]+)'/g)].map((match) => match[1] as string);
    const statuses = ['not_started', 'documents_pending', 'ready_to_submit', 'submitted', 'approved', 'rejected', 'cancelled'];
    const built = [
      'visa.nav',
      ...['umrah', 'tourist', 'schengen', 'transit', 'other'].map((kind) => `visa.kind.${kind}`),
      ...statuses.flatMap((to) => [`visa.move.verb.${to}`, `visa.move.hint.${to}`]),
      ...['received', 'verified', 'rejected', 'waived', 'missing'].map((to) => `visa.docs.to.${to}`),
      ...['ok', 'not_on_file', 'no_expiry_date', 'expires_too_soon'].map((key) => `visa.passport.${key}`),
      ...['application_ref', 'submitted_on', 'visa_no', 'issued_on', 'decided_on', 'entered_on', 'exited_on'].map((field) => `visa.field.${field}`),
      ...['saudi_company_missing', 'saudi_company_wrong_kind', 'saudi_company_inactive', 'nusuk_contract_missing', 'nusuk_contract_wrong_kind', 'nusuk_contract_other_company', 'nusuk_contract_not_active', 'nusuk_contract_not_covering_dates'].map((gap) => `visa.chain.${gap}`),
      ...['enter_by_before_departure', 'stay_exceeds_visa'].map((code) => `visa.board_warning.${code}`),
      ...['approval_details_required', 'submission_details_required'].map((code) => `visa.rule.${code}_list`),
      ...['received_from_customer', 'returned_from_partner', 'stored', 'sent_to_partner', 'handed_to_guide', 'returned_to_customer', 'lost'].map((action) => `visa.passports.action.${action}`),
      ...['agency', 'partner', 'guide', 'customer', 'lost', 'none'].map((holder) => `visa.passports.holder.${holder}`),
      // A change of shelf has no slip, so no sentence for it.
      ...['received_from_customer', 'returned_from_partner', 'sent_to_partner', 'handed_to_guide', 'returned_to_customer', 'lost'].map((action) => `visa.slip.statement.${action}`),
      ...['agency', 'customer', 'partner', 'guide'].map((side) => `visa.slip.side.${side}`),
    ];
    const codes = [
      'requirement_in_use', 'departure_locked', 'not_travelling', 'check_not_applicable', 'note_required', 'document_not_of_traveller', 'document_wrong_kind', 'bad_status', 'documents_incomplete',
      'chain_incomplete', 'submission_details_required', 'approval_details_required', 'reason_required', 'date_in_future', 'bulk_refused', 'case_closed', 'supplier_from_departure', 'not_approved',
      'not_entered', 'exit_before_entry', 'exit_recorded', 'not_in_custody', 'already_in_custody', 'counterparty_required', 'slip_mixed', 'location_required', 'no_slip',
    ].map((code) => `visa.rule.${code}`);
    const missing: string[] = [];
    for (const key of new Set([...literal, ...built, ...codes])) {
      for (const lang of ['fr', 'ar', 'en'] as const) if (!known(lang, key)) missing.push(`${lang}: ${key}`);
    }
    expect(missing).toEqual([]);
  });

  it('declares the same keys in French, Arabic and English, and writes Arabic in Arabic', () => {
    const fr = Object.keys(dictionaries.fr ?? {}).filter((key) => !key.includes('#'));
    expect(Object.keys(dictionaries.ar ?? {}).filter((key) => !key.includes('#')).sort()).toEqual([...fr].sort());
    expect(Object.keys(dictionaries.en ?? {}).filter((key) => !key.includes('#')).sort()).toEqual([...fr].sort());
    expect(Object.entries(dictionaries.ar ?? {}).filter(([, text]) => !/[؀-ۿ]/.test(text))).toEqual([]);
  });

  it('leaves no placeholder, console call or dead text in the module', () => {
    expect(sources).not.toMatch(/console\.|TODO|FIXME|coming soon|bientôt disponible/i);
  });
});
