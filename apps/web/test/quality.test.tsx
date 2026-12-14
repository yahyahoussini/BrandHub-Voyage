// @vitest-environment jsdom
// The quality screens (/quality/incidents, /quality/supplier-reviews, /quality/feedback), drawn inside the providers
// the shell uses, against a made-up server that answers with the shapes of apps/server/src/modules/quality.
import type { ReactNode } from 'react';
import { MemoryRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue } from '../src/core/auth';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import quality from '../src/modules/quality';
import type { Feedback, FeedbackSummary, Review } from '../src/modules/quality/data/feedback';
import type { Incident } from '../src/modules/quality/data/incidents';
import { clockIn } from '../src/modules/quality/lib';
import { FeedbackPage } from '../src/modules/quality/pages/FeedbackPage';
import { IncidentsPage } from '../src/modules/quality/pages/IncidentsPage';
import { SupplierReviewsPage } from '../src/modules/quality/pages/SupplierReviewsPage';

// jsdom draws nothing, so it cannot scroll: the pickers scroll their active option into view.
if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

// core/i18n reads the registry, which loads every module of the application: these tests only need this one.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [] }));

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}
type Answer = { status?: number; body: unknown } | ((call: Call) => { status?: number; body: unknown });

/** A stand-in for the API: answers by "METHOD /path" and remembers every call. An address nobody planned answers 404. */
function fakeServer(routes: Record<string, Answer>) {
  const calls: Call[] = [];
  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://app.test');
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const route = routes[`${call.method} ${call.path}`];
    const answer = typeof route === 'function' ? route(call) : route;
    if (!answer) return new Response(JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }), { status: 404, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', handler);
  return { calls, sent: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path) };
}

const rule = (code: string, message: string, details?: unknown) => ({ status: 422, body: { error: { code, message, details } } });

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

const DICTIONARIES = [SHELL_DICTIONARY, quality.i18n];

function draw(path: string, permissions: Permission[], routes: ReactNode, lang: Lang = 'fr') {
  const nothing = async () => undefined;
  const auth: AuthContextValue = {
    state: {
      status: 'signed_in',
      me: {
        user: { id: 'u1', email: 'karim.alaoui@example.test', full_name: 'Karim Alaoui', locale: lang, branch_id: 'b1', must_change_password: false },
        agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
        permissions,
        branch_ids: null,
        branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
        server_time: '2027-01-05T10:00:00.000Z',
      },
    },
    signIn: nothing,
    signOut: nothing,
    refresh: nothing,
    updateUser: () => undefined,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={DICTIONARIES}>
          <KitProvider link={TestLink}>
            <MemoryRouter initialEntries={[path]}>
              <Routes>{routes}</Routes>
              <Where />
            </MemoryRouter>
          </KitProvider>
        </I18nProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

/** What the page says, with the unbreakable spaces of amounts turned into plain ones. */
const said = (element: HTMLElement = document.body) => (element.textContent ?? '').replace(/[  ]/g, ' ');

async function pick(user: ReturnType<typeof userEvent.setup>, box: HTMLElement, typed: string, option: RegExp) {
  await user.click(box);
  await user.type(box, typed);
  await user.click(await screen.findByRole('option', { name: option }));
}

const MANAGER: Permission[] = ['quality.read', 'quality.write', 'catalogue.read', 'departures.read', 'bookings.read'];
const READER: Permission[] = ['quality.read'];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ── /quality/incidents ──

const INCIDENT: Incident = {
  id: 'inc1',
  ref: 'INC-2027-00004',
  category: 'lost_luggage',
  severity: 'high',
  title: 'Valise perdue à Djeddah',
  description: 'La valise de M. Bennani n’est pas arrivée.',
  status: 'open',
  occurred_at: '2027-02-11T09:30:00.000Z',
  // The same instant on the agency's clock (Africa/Casablanca, one hour ahead of UTC that day).
  occurred_on: '2027-02-11',
  occurred_time: '10:30',
  departure_id: 'dep1',
  departure_code: 'OMR-2702',
  departure_title: 'Omra février 2027',
  booking_id: 'bk1',
  booking_ref: 'BV-2027-00042',
  booking_traveller_id: 'bt1',
  traveller_name: 'Youssef Bennani',
  supplier_id: null,
  supplier_name: null,
  assigned_to: null,
  assigned_to_name: null,
  reported_by: 'u1',
  reported_by_name: 'Karim Alaoui',
  resolution: null,
  resolved_at: null,
  cost_minor: null,
  created_at: '2027-02-11T10:00:00.000Z',
  updated_at: '2027-02-11T10:00:00.000Z',
};

const USERS = { items: [{ id: 'u1', full_name: 'Karim Alaoui', branch_id: 'b1', is_active: true }, { id: 'u2', full_name: 'Salma Idrissi', branch_id: 'b1', is_active: true }], total: 2 };

const INCIDENTS_PAGE = <Route path="/quality/incidents" element={<IncidentsPage />} />;

function incidentServer(extra: Record<string, Answer> = {}) {
  return fakeServer({
    'GET /incidents': { body: { items: [INCIDENT], total: 1 } },
    'GET /incidents/inc1': { body: INCIDENT },
    'GET /users/directory': { body: USERS },
    ...extra,
  });
}

describe('/quality/incidents', () => {
  it('lists the incidents still to handle with their severity and status in words, and opens one', async () => {
    const api = incidentServer();
    const user = userEvent.setup();
    draw('/quality/incidents', READER, INCIDENTS_PAGE);
    const table = await screen.findByRole('table', { name: 'Incidents' });
    expect(said(table)).toContain('INC-2027-00004 · Valise perdue à Djeddah');
    expect(said(table)).toContain('Bagage perdu · OMR-2702 · BV-2027-00042');
    // The moment as the agency reads it, not as this device would place the instant.
    expect(said(table)).toContain('11 fév. 2027 · 10:30');
    expect(within(table).getByText('Élevée')).toBeTruthy();
    expect(within(table).getByText('Ouvert')).toBeTruthy();
    expect(api.sent('GET', '/incidents')[0]?.query.get('active')).toBe('true');
    expect(screen.getByText('1 incident')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Signaler un incident' })).toBeNull();

    await user.click(within(table).getByText(/Valise perdue/));
    const drawer = await screen.findByRole('dialog', { name: 'INC-2027-00004 · Valise perdue à Djeddah' });
    expect(said(drawer)).toContain('Youssef Bennani');
    expect(said(drawer)).toContain('11 fév. 2027 · 10:30');
    expect(within(drawer).queryByRole('button', { name: 'Prendre en charge' })).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/quality/incidents?id=inc1');
  });

  it('says when nothing was ever recorded', async () => {
    incidentServer({ 'GET /incidents': { body: { items: [], total: 0 } } });
    const user = userEvent.setup();
    draw('/quality/incidents', MANAGER, INCIDENTS_PAGE);
    expect(await screen.findByText('Aucun résultat pour ces filtres.')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Tous' }));
    expect(await screen.findByText('Aucun incident enregistré')).toBeTruthy();
  });

  it('records an incident after checking it, once, and hands it to someone', async () => {
    const api = incidentServer({ 'POST /incidents': { body: { ...INCIDENT, id: 'inc2', ref: 'INC-2027-00005', title: 'Bus en retard', category: 'transport', severity: 'critical', assigned_to: 'u2', assigned_to_name: 'Salma Idrissi' } } });
    const user = userEvent.setup();
    draw('/quality/incidents', MANAGER, INCIDENTS_PAGE);
    await user.click(await screen.findByRole('button', { name: 'Signaler un incident' }));
    const form = await screen.findByRole('dialog', { name: 'Signaler un incident' });
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(within(form).getAllByText('Ce champ est obligatoire').length).toBeGreaterThanOrEqual(2);
    expect(api.sent('POST', '/incidents')).toHaveLength(0);

    await user.type(within(form).getByLabelText(/Intitulé/), 'Bus en retard');
    await user.selectOptions(within(form).getByLabelText(/Catégorie/), 'transport');
    await user.selectOptions(within(form).getByLabelText(/Gravité/), 'critical');
    expect(within(form).getByText(/apparaît en urgence/)).toBeTruthy();
    await user.selectOptions(await within(form).findByLabelText(/Suivi par/), 'u2');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Incident enregistré.')).toBeTruthy();
    const sent = api.sent('POST', '/incidents');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatchObject({ title: 'Bus en retard', category: 'transport', severity: 'critical', assigned_to: 'u2', departure_id: null, booking_id: null, cost_minor: null });
    // The day and the time go as the agency's clock shows them; the instant is the server's to work out.
    const moment = sent[0]?.body as { occurred_on: string; occurred_time: string; occurred_at?: string };
    expect(moment.occurred_on).toBe(clockIn('Africa/Casablanca').day);
    expect(moment.occurred_time).toMatch(/^\d{2}:\d{2}$/);
    expect(moment.occurred_at).toBeUndefined();
    expect(sent[0]?.headers['Idempotency-Key']).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/quality/incidents?id=inc2'));
  });

  it('takes an incident on, resolves it with how, and says a refusal in words', async () => {
    let current: Incident = INCIDENT;
    const api = incidentServer({
      'GET /incidents/inc1': () => ({ body: current }),
      'POST /incidents/inc1/status': (call) => {
        const { to, resolution } = call.body as { to: Incident['status']; resolution?: string };
        if (to === 'closed') return rule('incident_closed', 'Closed');
        current = { ...current, status: to, resolution: resolution ?? null, resolved_at: to === 'resolved' ? '2027-02-12T08:00:00.000Z' : null };
        return { body: current };
      },
    });
    const user = userEvent.setup();
    draw('/quality/incidents?id=inc1', MANAGER, INCIDENTS_PAGE);
    const drawer = await screen.findByRole('dialog', { name: /INC-2027-00004/ });
    await user.click(await within(drawer).findByRole('button', { name: 'Prendre en charge' }));
    expect(await screen.findByText('Incident pris en charge.')).toBeTruthy();
    expect(api.sent('POST', '/incidents/inc1/status')[0]?.body).toEqual({ to: 'in_progress' });

    await user.click(await within(drawer).findByRole('button', { name: 'Marquer résolu' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Résoudre l’incident INC-2027-00004 ?' });
    await user.click(within(ask).getByRole('button', { name: 'Marquer résolu' }));
    expect(await within(ask).findByText(/Expliquez comment/)).toBeTruthy();
    await user.type(within(ask).getByLabelText(/Résolution/), 'Valise retrouvée et livrée à l’hôtel.');
    await user.click(within(ask).getByRole('button', { name: 'Marquer résolu' }));
    expect(await screen.findByText('Incident marqué résolu.')).toBeTruthy();
    expect(api.sent('POST', '/incidents/inc1/status')[1]?.body).toEqual({ to: 'resolved', resolution: 'Valise retrouvée et livrée à l’hôtel.' });
    expect(await within(drawer).findByText('Valise retrouvée et livrée à l’hôtel.')).toBeTruthy();

    await user.click(await within(drawer).findByRole('button', { name: 'Clôturer' }));
    const close = await screen.findByRole('alertdialog', { name: 'Clôturer l’incident INC-2027-00004 ?' });
    await user.click(within(close).getByRole('button', { name: 'Clôturer' }));
    expect(await within(close).findByText('Cet incident est clôturé : il ne peut plus être modifié.')).toBeTruthy();
  });

  it('sends only what changed when an incident is corrected', async () => {
    const api = incidentServer({ 'PATCH /incidents/inc1': { body: { ...INCIDENT, severity: 'medium' } } });
    const user = userEvent.setup();
    draw('/quality/incidents?id=inc1', MANAGER, INCIDENTS_PAGE);
    const drawer = await screen.findByRole('dialog', { name: /INC-2027-00004/ });
    await user.click(await within(drawer).findByRole('button', { name: 'Modifier' }));
    const form = await screen.findByRole('dialog', { name: 'Modifier l’incident INC-2027-00004' });
    await user.selectOptions(within(form).getByLabelText(/Gravité/), 'medium');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Incident modifié.')).toBeTruthy();
    expect(api.sent('PATCH', '/incidents/inc1')[0]?.body).toEqual({ severity: 'medium' });
  });

  it('corrects the day or the time on the agency’s clock, sending only the half that changed', async () => {
    // An incident of last season: a corrected time must stay in the past, whenever this test runs.
    const past = { ...INCIDENT, occurred_at: '2026-02-11T09:30:00.000Z', occurred_on: '2026-02-11' };
    const api = incidentServer({ 'GET /incidents': { body: { items: [past], total: 1 } }, 'GET /incidents/inc1': { body: past }, 'PATCH /incidents/inc1': { body: { ...past, occurred_time: '08:15' } } });
    const user = userEvent.setup();
    draw('/quality/incidents?id=inc1', MANAGER, INCIDENTS_PAGE);
    const drawer = await screen.findByRole('dialog', { name: /INC-2027-00004/ });
    await user.click(await within(drawer).findByRole('button', { name: 'Modifier' }));
    const form = await screen.findByRole('dialog', { name: 'Modifier l’incident INC-2027-00004' });
    // The form opens on what the agency recorded, not on the instant moved to this device's zone.
    const time = within(form).getByLabelText(/^Heure/) as HTMLInputElement;
    expect(time.value).toBe('10:30');
    fireEvent.change(time, { target: { value: '08:15' } });
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Incident modifié.')).toBeTruthy();
    expect(api.sent('PATCH', '/incidents/inc1')[0]?.body).toEqual({ occurred_time: '08:15' });
  });

  it('refuses a time still to come on the agency’s clock before anything is sent', async () => {
    const api = incidentServer();
    const user = userEvent.setup();
    draw('/quality/incidents', MANAGER, INCIDENTS_PAGE);
    await user.click(await screen.findByRole('button', { name: 'Signaler un incident' }));
    const form = await screen.findByRole('dialog', { name: 'Signaler un incident' });
    await user.type(within(form).getByLabelText(/Intitulé/), 'Bus en retard');
    await user.selectOptions(within(form).getByLabelText(/Catégorie/), 'transport');
    // 23:59 today is still to come, except in the very last minute of the agency's day.
    if (clockIn('Africa/Casablanca').time !== '23:59') {
      fireEvent.change(within(form).getByLabelText(/^Heure/), { target: { value: '23:59' } });
      await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
      expect(await within(form).findByText('Un incident ne peut pas être daté dans le futur.')).toBeTruthy();
    }
    expect(api.sent('POST', '/incidents')).toHaveLength(0);
  });

  it('is written in Arabic', async () => {
    incidentServer();
    draw('/quality/incidents', MANAGER, INCIDENTS_PAGE, 'ar');
    expect(await screen.findByRole('button', { name: 'التبليغ عن حادث' })).toBeTruthy();
    expect(await screen.findByText('أمتعة ضائعة · OMR-2702 · BV-2027-00042', { exact: false })).toBeTruthy();
  });
});

// ── /quality/supplier-reviews ──

const RANKING = {
  items: [
    { supplier_id: 'sup1', name: 'Hôtel Dar Al Eiman Essai', kind: 'hotel', city: 'La Mecque', country: 'SA', is_active: true, average: 4.5, count: 4, last_review_at: '2027-01-02T10:00:00.000Z' },
    { supplier_id: 'sup2', name: 'Autocars Atlas Essai', kind: 'transport', city: 'Casablanca', country: 'MA', is_active: true, average: '2.33', count: 3, last_review_at: '2026-12-20T10:00:00.000Z' },
  ],
  total: 2,
  // The server's figures for the whole ranking: 7 notes, their average, one supplier under the mark.
  summary: { suppliers: 2, reviews: 7, average: '3.57', to_watch: 1, watch_below: 3 },
};
const HOTELS = { items: [RANKING.items[0]], total: 1, summary: { suppliers: 1, reviews: 4, average: 4.5, to_watch: 0, watch_below: 3 } };
const IN_CASABLANCA = { items: [RANKING.items[1]], total: 1, summary: { suppliers: 1, reviews: 3, average: '2.33', to_watch: 1, watch_below: 3 } };
const NO_RANKING = { items: [], total: 0, summary: { suppliers: 0, reviews: 0, average: null, to_watch: 0, watch_below: 3 } };

const SUPPLIER_REVIEWS = {
  supplier: { id: 'sup2', name: 'Autocars Atlas Essai', kind: 'transport' },
  average: '2.33',
  count: 3,
  items: [{ id: 'sr1', supplier_id: 'sup2', departure_id: 'dep1', departure_code: 'OMR-2702', departure_title: 'Omra février 2027', rating: 2, comment: 'Bus climatisé en panne deux jours.', user_id: 'u1', user_name: 'Karim Alaoui', at: '2026-12-20T10:00:00.000Z' }],
  total: 3,
};

const SUPPLIERS_PAGE = <Route path="/quality/supplier-reviews" element={<SupplierReviewsPage />} />;

/** The rank written at the start of each line of the ranking. */
const ranks = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .map((row) => within(row).queryAllByRole('cell')[0]?.textContent ?? '')
    .filter(Boolean);

describe('/quality/supplier-reviews', () => {
  it('ranks the suppliers with the server’s figures, flags a low average in words, searches and filters on the server, and opens a supplier', async () => {
    const api = fakeServer({
      'GET /supplier-reviews/ranking': (call) => ({ body: call.query.get('kind') === 'hotel' ? HOTELS : call.query.get('q') === 'casa' ? IN_CASABLANCA : RANKING }),
      'GET /suppliers/sup2/reviews': { body: SUPPLIER_REVIEWS },
    });
    const user = userEvent.setup();
    draw('/quality/supplier-reviews', READER, SUPPLIERS_PAGE);
    const table = await screen.findByRole('table', { name: 'Classement des fournisseurs' });
    expect(within(table).getByRole('img', { name: '4,5 sur 5' })).toBeTruthy();
    expect(within(table).getByRole('img', { name: '2,33 sur 5' })).toBeTruthy();
    expect(within(table).getAllByText('À surveiller')).toHaveLength(1);
    expect(ranks(table)).toEqual(['1', '2']);
    // The tiles say what the server counted over the whole ranking, not what the page holds.
    expect(screen.getByText('7 notes')).toBeTruthy();
    expect(screen.getByRole('img', { name: '3,57 sur 5' })).toBeTruthy();
    expect(screen.getByText('Sous 3 sur 5')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Noter un fournisseur' })).toBeNull();
    const first = api.sent('GET', '/supplier-reviews/ranking')[0];
    expect([first?.query.get('limit'), first?.query.get('offset'), first?.query.get('q'), first?.query.get('kind')]).toEqual(['25', '0', null, null]);

    // The search is the server's: what is typed is sent, and its figures follow.
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher (nom, ville)' }), 'casa');
    await waitFor(() => expect(within(table).queryByText('Hôtel Dar Al Eiman Essai')).toBeNull());
    expect(api.sent('GET', '/supplier-reviews/ranking').some((call) => call.query.get('q') === 'casa' && call.query.get('offset') === '0')).toBe(true);
    expect(screen.getByText('3 notes')).toBeTruthy();

    await user.click(within(table).getByText('Autocars Atlas Essai'));
    const drawer = await screen.findByRole('dialog', { name: 'Autocars Atlas Essai' });
    expect(await within(drawer).findByText('Bus climatisé en panne deux jours.')).toBeTruthy();
    expect(said(drawer)).toContain('Karim Alaoui · OMR-2702 · Omra février 2027');
    expect(within(drawer).queryByRole('button', { name: 'Noter ce fournisseur' })).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/quality/supplier-reviews?supplier_id=sup2');

    await user.selectOptions(screen.getByLabelText('Type de fournisseur'), 'hotel');
    await waitFor(() => expect(api.calls.some((call) => call.path === '/supplier-reviews/ranking' && call.query.get('kind') === 'hotel')).toBe(true));
  });

  it('reads the next page from the server and goes on counting the ranks', async () => {
    const later = { ...RANKING.items[1], supplier_id: 'sup26', name: 'Guide Omar Essai', kind: 'guide', average: 2 };
    const api = fakeServer({
      'GET /supplier-reviews/ranking': (call) => ({
        body: call.query.get('offset') === '25' ? { ...RANKING, items: [later], total: 26 } : { ...RANKING, total: 26 },
      }),
    });
    const user = userEvent.setup();
    draw('/quality/supplier-reviews', READER, SUPPLIERS_PAGE);
    const table = await screen.findByRole('table', { name: 'Classement des fournisseurs' });
    expect(screen.getByText('1–25 sur 26')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Page suivante' }));
    expect(await within(table).findByText('Guide Omar Essai')).toBeTruthy();
    expect(api.sent('GET', '/supplier-reviews/ranking').at(-1)?.query.get('offset')).toBe('25');
    expect(ranks(table)).toEqual(['26']);
    expect(screen.getByText('26–26 sur 26')).toBeTruthy();
    // The figures stay those of the whole ranking.
    expect(screen.getByText('7 notes')).toBeTruthy();
  });

  it('says when no supplier was ever rated, and when a search finds none', async () => {
    fakeServer({ 'GET /supplier-reviews/ranking': { body: NO_RANKING } });
    const user = userEvent.setup();
    draw('/quality/supplier-reviews', MANAGER, SUPPLIERS_PAGE);
    expect(await screen.findByText('Aucun fournisseur noté')).toBeTruthy();

    // A search that finds nothing keeps the list in place and says so, instead of the "never rated" message.
    await user.type(screen.getByRole('searchbox', { name: 'Rechercher (nom, ville)' }), 'zz');
    expect(await screen.findByText('Aucun résultat pour ces filtres.')).toBeTruthy();
    expect(screen.queryByText('Aucun fournisseur noté')).toBeNull();
  });

  it('rates a supplier picked by name, once, after a rating is chosen', async () => {
    const api = fakeServer({
      'GET /supplier-reviews/ranking': { body: RANKING },
      'GET /suppliers': { body: { items: [{ id: 'sup3', name: 'Guide Omar Essai', kind: 'guide', city: 'Médine', is_active: true }], total: 1 } },
      'POST /supplier-reviews': { body: { id: 'sr9', supplier_id: 'sup3', rating: 5, comment: 'Très disponible.', departure_id: null, user_id: 'u1', at: '2027-01-05T10:00:00.000Z' } },
      'GET /suppliers/sup3/reviews': { body: { ...SUPPLIER_REVIEWS, supplier: { id: 'sup3', name: 'Guide Omar Essai', kind: 'guide' }, average: 5, count: 1, items: [], total: 0 } },
    });
    const user = userEvent.setup();
    draw('/quality/supplier-reviews', MANAGER, SUPPLIERS_PAGE);
    await user.click(await screen.findByRole('button', { name: 'Noter un fournisseur' }));
    const form = await screen.findByRole('dialog', { name: 'Noter un fournisseur' });
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(within(form).getByText('Choisissez une note de 1 à 5.')).toBeTruthy();
    expect(api.sent('POST', '/supplier-reviews')).toHaveLength(0);

    await pick(user, within(form).getByRole('combobox', { name: 'Fournisseur' }), 'omar', /Guide Omar Essai/);
    await user.click(within(form).getByRole('radio', { name: '5 ★' }));
    await user.type(within(form).getByLabelText('Commentaire'), 'Très disponible.');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Note de Guide Omar Essai enregistrée.')).toBeTruthy();
    const sent = api.sent('POST', '/supplier-reviews');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ supplier_id: 'sup3', rating: 5, comment: 'Très disponible.' });
    expect(sent[0]?.headers['Idempotency-Key']).toBeTruthy();
  });
});

// ── /quality/feedback ──

const ANSWER: Feedback = {
  id: 'fb1',
  booking_id: 'bk1',
  departure_id: 'dep1',
  person_id: 'p1',
  rating_overall: 2,
  rating_hotel: 1,
  rating_transport: 3,
  rating_guide: null,
  rating_organisation: 2,
  comment: 'Hôtel trop loin du Haram.',
  would_recommend: false,
  consent_publish: true,
  display_name: 'Fatima Z.',
  submitted_at: '2027-02-26T18:00:00.000Z',
  booking_ref: 'BV-2027-00042',
  departure_code: 'OMR-2702',
  departure_title: 'Omra février 2027',
  first_name: 'Fatima',
  last_name: 'Zahra Tazi',
  review_id: 'rv1',
  review_status: 'pending',
};

const SUMMARY: FeedbackSummary = {
  departure_id: 'dep1',
  departure_code: 'OMR-2702',
  departure_title: 'Omra février 2027',
  count: 3,
  averages: { overall: 3.67, hotel: 3, transport: 4, guide: null, organisation: 4.5 },
  rating_distribution: { '1': 0, '2': 1, '3': 0, '4': 0, '5': 2 },
  recommend_answers: 3,
  recommend_yes: 2,
  recommend_rate_bp: 6667,
  invitations: 4,
  responses: 3,
  response_rate_bp: 7500,
};

const REVIEW: Review = {
  id: 'rv1',
  feedback_id: 'fb1',
  display_name: 'Fatima Z.',
  body: 'Hôtel trop loin du Haram.',
  rating: 2,
  trip_label: 'Omra février 2027',
  status: 'pending',
  published_at: null,
  moderated_by: null,
  moderated_by_name: null,
  agency_reply: null,
  created_at: '2027-02-26T18:00:00.000Z',
  updated_at: '2027-02-26T18:00:00.000Z',
  rating_overall: 2,
  comment: 'Hôtel trop loin du Haram.',
  would_recommend: false,
  consent_publish: true,
  submitted_at: '2027-02-26T18:00:00.000Z',
  booking_id: 'bk1',
  departure_id: 'dep1',
  booking_ref: 'BV-2027-00042',
  departure_code: 'OMR-2702',
};

const FEEDBACK_PAGE = <Route path="/quality/feedback" element={<FeedbackPage />} />;

describe('/quality/feedback', () => {
  it('lists the answers with ratings and recommendation in words, filters the unhappy ones and opens one', async () => {
    const api = fakeServer({ 'GET /feedback': { body: { items: [ANSWER], total: 1 } } });
    const user = userEvent.setup();
    draw('/quality/feedback', READER, FEEDBACK_PAGE);
    const table = await screen.findByRole('table', { name: 'Réponses des voyageurs' });
    expect(said(table)).toContain('Fatima Zahra Tazi');
    expect(said(table)).toContain('BV-2027-00042 · OMR-2702');
    expect(within(table).getByRole('img', { name: '2 sur 5' })).toBeTruthy();
    expect(within(table).getByText('Non')).toBeTruthy();
    expect(within(table).getByText('À lire')).toBeTruthy();
    expect(screen.getByText('1 réponse')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Note globale'), '2');
    await waitFor(() => expect(api.calls.some((call) => call.path === '/feedback' && call.query.get('rating_max') === '2')).toBe(true));
    await user.type(screen.getByLabelText('Du'), '2027-03-01');
    await user.type(screen.getByLabelText('Au'), '2027-02-01');
    expect(await screen.findByText('La date de début est après la date de fin.')).toBeTruthy();

    await user.clear(screen.getByLabelText('Au'));
    await user.click(await screen.findByText('Fatima Zahra Tazi'));
    const drawer = await screen.findByRole('dialog', { name: 'Réponse de Fatima Zahra Tazi' });
    expect(said(drawer)).toContain('Acceptée, sous le nom « Fatima Z. »');
    expect(within(drawer).getByRole('img', { name: '1 sur 5' })).toBeTruthy();
    expect(within(drawer).getAllByText('Pas de note').length).toBe(1);
  });

  it('sums up a departure picked in the address', async () => {
    fakeServer({
      'GET /feedback': { body: { items: [ANSWER], total: 1 } },
      'GET /departures/dep1': { body: { id: 'dep1', code: 'OMR-2702', title: 'Omra février 2027', status: 'completed', departs_on: '2027-02-10', returns_on: '2027-02-24' } },
      'GET /departures/dep1/feedback-summary': { body: SUMMARY },
    });
    draw('/quality/feedback?departure_id=dep1', ['quality.read', 'departures.read'], FEEDBACK_PAGE);
    expect(await screen.findByRole('img', { name: '3,67 sur 5' })).toBeTruthy();
    const page = said();
    expect(page).toContain('66,67 %');
    expect(page).toContain('2 sur 3 réponses');
    expect(page).toContain('75 %');
    expect(page).toContain('3 réponses sur 4 invités');
    expect(page).toContain('Moyennes par sujet');
  });

  it('says when no traveller has answered yet', async () => {
    fakeServer({ 'GET /feedback': { body: { items: [], total: 0 } } });
    draw('/quality/feedback', MANAGER, FEEDBACK_PAGE);
    expect(await screen.findByText('Aucune réponse pour l’instant')).toBeTruthy();
  });

  it('answers a review and publishes it after confirming, saying a refusal in words', async () => {
    // The made-up server keeps the review as the moves leave it, as the real one does.
    let kept: Review = REVIEW;
    let consent = false;
    const api = fakeServer({
      'GET /reviews': () => ({ body: { items: [kept], total: 1 } }),
      'GET /reviews/rv1': () => ({ body: kept }),
      'POST /reviews/rv1/reply': (call) => {
        kept = { ...kept, agency_reply: (call.body as { agency_reply: string }).agency_reply };
        return { body: kept };
      },
      'POST /reviews/rv1/publish': () => {
        if (!consent) return rule('no_consent', 'No consent');
        kept = { ...kept, status: 'published', published_at: '2027-03-01T09:00:00.000Z', moderated_by: 'u1', moderated_by_name: 'Karim Alaoui' };
        return { body: kept };
      },
    });
    const user = userEvent.setup();
    draw('/quality/feedback?tab=reviews', MANAGER, FEEDBACK_PAGE);
    const table = await screen.findByRole('table', { name: 'Avis à publier' });
    expect(api.sent('GET', '/reviews')[0]?.query.get('status')).toBe('pending');
    await user.click(within(table).getByText('Fatima Z.'));
    const drawer = await screen.findByRole('dialog', { name: 'Avis de Fatima Z.' });
    // The review opened is kept in the address, and read again by its id.
    expect(screen.getByTestId('where').textContent).toBe('/quality/feedback?tab=reviews&review_id=rv1');
    await waitFor(() => expect(api.sent('GET', '/reviews/rv1')).toHaveLength(1));

    await user.type(within(drawer).getByLabelText(/Réponse de l’agence/), 'Merci, nous changeons d’hôtel pour la prochaine Omra.');
    await user.click(within(drawer).getByRole('button', { name: 'Enregistrer la réponse' }));
    expect(await screen.findByText('Réponse enregistrée.')).toBeTruthy();
    expect(api.sent('POST', '/reviews/rv1/reply')[0]?.body).toEqual({ agency_reply: 'Merci, nous changeons d’hôtel pour la prochaine Omra.' });

    await user.click(within(drawer).getByRole('button', { name: 'Publier' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Publier l’avis de Fatima Z. ?' });
    await user.click(within(ask).getByRole('button', { name: 'Publier' }));
    expect(await within(ask).findByText('Le voyageur n’a pas accepté la publication de son avis.')).toBeTruthy();

    consent = true;
    await user.click(within(ask).getByRole('button', { name: 'Publier' }));
    expect(await screen.findByText('Avis publié.')).toBeTruthy();
    expect(await within(drawer).findByText('Publié')).toBeTruthy();
    expect(within(drawer).queryByRole('button', { name: 'Publier' })).toBeNull();
    // The answer typed earlier is still there after the review was read again.
    expect((within(drawer).getByLabelText(/Réponse de l’agence/) as HTMLTextAreaElement).value).toBe('Merci, nous changeons d’hôtel pour la prochaine Omra.');

    // Closing the drawer takes the review out of the address.
    await user.click(within(drawer).getByRole('button', { name: 'Fermer' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/quality/feedback?tab=reviews'));
  });

  it('opens one review from a link, whatever the list shows, and says when it cannot be found', async () => {
    const published: Review = { ...REVIEW, status: 'published', published_at: '2027-03-01T09:00:00.000Z', agency_reply: 'Merci pour votre retour.' };
    const api = fakeServer({
      // The list shows the reviews still to read: this one is already published and is not in it.
      'GET /reviews': { body: { items: [], total: 0 } },
      'GET /reviews/rv1': { body: published },
    });
    draw('/quality/feedback?review_id=rv1', READER, FEEDBACK_PAGE);
    // No tab in the link: a review is on the reviews tab.
    expect(screen.getByRole('tab', { name: 'Avis à publier' }).getAttribute('aria-selected')).toBe('true');
    const drawer = await screen.findByRole('dialog', { name: 'Avis de Fatima Z.' });
    expect(within(drawer).getByText('Publié')).toBeTruthy();
    expect(within(drawer).getByText('Merci pour votre retour.')).toBeTruthy();
    expect(api.sent('GET', '/reviews/rv1')).toHaveLength(1);
    cleanup();

    fakeServer({ 'GET /reviews': { body: { items: [], total: 0 } } });
    draw('/quality/feedback?tab=reviews&review_id=gone', READER, FEEDBACK_PAGE);
    const missing = await screen.findByRole('dialog', { name: 'Avis public' });
    expect(await within(missing).findByText('Élément introuvable.')).toBeTruthy();
  });

  it('leads from a traveller’s answer to the review made from it', async () => {
    fakeServer({
      'GET /feedback': { body: { items: [ANSWER], total: 1 } },
      'GET /reviews': { body: { items: [REVIEW], total: 1 } },
      'GET /reviews/rv1': { body: REVIEW },
    });
    const user = userEvent.setup();
    draw('/quality/feedback', READER, FEEDBACK_PAGE);
    await user.click(await screen.findByText('Fatima Zahra Tazi'));
    const answer = await screen.findByRole('dialog', { name: 'Réponse de Fatima Zahra Tazi' });
    await user.click(within(answer).getByRole('button', { name: 'Ouvrir l’avis' }));
    expect(await screen.findByRole('dialog', { name: 'Avis de Fatima Z.' })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/quality/feedback?tab=reviews&review_id=rv1');
    expect(screen.queryByRole('dialog', { name: 'Réponse de Fatima Zahra Tazi' })).toBeNull();
  });

  it('lets a reader read reviews without moderating them', async () => {
    const published: Review = { ...REVIEW, status: 'published', agency_reply: 'Merci pour votre retour.' };
    fakeServer({ 'GET /reviews': { body: { items: [published], total: 1 } }, 'GET /reviews/rv1': { body: published } });
    const user = userEvent.setup();
    draw('/quality/feedback?tab=reviews', READER, FEEDBACK_PAGE);
    await user.click(await screen.findByText('Fatima Z.'));
    const drawer = await screen.findByRole('dialog', { name: 'Avis de Fatima Z.' });
    expect(within(drawer).getByText('Merci pour votre retour.')).toBeTruthy();
    expect(within(drawer).queryByRole('button', { name: 'Masquer' })).toBeNull();
  });
});
