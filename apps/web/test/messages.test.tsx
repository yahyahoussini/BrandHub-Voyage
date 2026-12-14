// @vitest-environment jsdom
// The WhatsApp message screens, drawn inside the providers the shell uses, against a fetch that answers like
// apps/server/src/modules/messages does: one prepared message for a person (which message, which language, which
// file, the text corrected by hand, the link WhatsApp opens with, the opening recorded), the reasons a message is
// not offered, the same message for every traveller of a departure, and the agency's own wording in the settings.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, WHATSAPP_DEFAULT_TEXTS, type Permission, type WhatsappTemplates } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type AuthState } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import messagesModule from '../src/modules/messages';
import settingsModule from '../src/modules/settings';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));
vi.setConfig({ testTimeout: 30_000 });

// ── A server that answers like the real one ──
interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  key: string | null;
}
type Answer = { status?: number; body: unknown } | undefined;
type Handler = (call: Call) => Answer;

const refusal = (status: number, code: string, message: string): Answer => ({ status, body: { error: { code, message } } });

function serve(handler: Handler): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://agency.test');
      const call: Call = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace(/^\/api/, ''),
        query: url.searchParams,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        key: new Headers(init?.headers).get('Idempotency-Key'),
      };
      calls.push(call);
      const answer = handler(call) ?? refusal(404, 'not_found', `Nothing at ${call.method} ${call.path}`);
      return new Response(JSON.stringify(answer?.body ?? null), { status: answer?.status ?? 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return calls;
}

// ── The providers of the shell ──
const ALL: Permission[] = ['visa.read', 'bookings.read', 'departures.read', 'crm.read', 'crm.write', 'settings.manage'];

function session(permissions: Permission[]): AuthState {
  return {
    status: 'signed_in',
    me: {
      user: { id: 'u1', email: 'nadia.chraibi@example.test', full_name: 'Nadia Chraibi', locale: 'fr', branch_id: 'b1', must_change_password: false },
      agency: {
        id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr',
        settings: { ...DEFAULT_AGENCY_SETTINGS },
      },
      permissions,
      branch_ids: null,
      branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
      server_time: '2026-12-14T10:00:00.000Z',
    },
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

function open(path: string, { permissions = ALL, lang = 'fr' }: { permissions?: Permission[]; lang?: Lang } = {}) {
  const routes = [...guardRoutes(messagesModule.routes ?? []), ...guardRoutes(settingsModule.routes ?? [])];
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const nothing = async () => undefined;
  const value: AuthContextValue = { state: session(permissions), signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, messagesModule.i18n ?? { fr: {} }, settingsModule.i18n ?? { fr: {} }]}>
          <KitProvider link={TestLink}>
            <RouterProvider router={router} />
          </KitProvider>
        </I18nProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { router, user: userEvent.setup() };
}

// jsdom cannot open another window: the link is pressed, its address is read, the browser's part is left out.
const stay = (event: MouseEvent) => {
  if ((event.target as HTMLElement).closest('a[target="_blank"]')) event.preventDefault();
};
beforeEach(() => document.addEventListener('click', stay, true));
afterEach(() => {
  document.removeEventListener('click', stay, true);
  cleanup();
  vi.unstubAllGlobals();
});

// ── What the server prepares (fictional people) ──
const PERSON = { id: 'p1', first_name: 'Fatima', last_name: 'El Amrani', first_name_ar: 'فاطمة', last_name_ar: 'العمراني' };
const OWN = { person_id: 'p1', name: 'Fatima El Amrani', number: '+212600000001', digits: '212600000001', own: true };
const BODY_FR = 'Bonjour Fatima, il manque pour votre voyage Omra Ramadan : Passeport, Photo. Atlas Voyages Essai';
const BODY_AR = 'السلام عليكم فاطمة، ينقص لرحلتكم عمرة رمضان: جواز السفر. Atlas Voyages Essai';

function prepared(over: Record<string, unknown> = {}) {
  return {
    person_id: 'p1',
    name: 'Fatima El Amrani',
    booking_id: 'bk1',
    booking_ref: 'BV-2026-0007',
    traveller_id: 't1',
    departure_id: 'd1',
    trip_label: 'Omra Ramadan',
    departs_on: '2027-03-12',
    recipient: OWN,
    body: BODY_FR,
    missing: [],
    applies: true,
    reason: null,
    last_opened: null,
    ...over,
  };
}

function personAnswer(call: Call, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const locale = call.query.get('locale') ?? 'fr';
  const kind = call.query.get('kind');
  return {
    body: {
      kind,
      locale,
      person: PERSON,
      text: 'wording',
      message: prepared({ body: locale === 'ar' ? BODY_AR : BODY_FR, ...over }),
      choices: [{ booking_id: 'bk1', booking_ref: 'BV-2026-0007', trip_label: 'Omra Ramadan', departs_on: '2027-03-12' }],
      ...extra,
    },
  };
}

const HISTORY_ROW = {
  id: 'm1',
  kind: 'balance_due',
  locale: 'fr',
  to_address: '212600000001',
  body: 'Bonjour Fatima, il reste 4 500,00 DH à régler.',
  status: 'prepared',
  created_at: '2026-12-10T09:30:00.000Z',
  user_name: 'Nadia Chraibi',
  booking_id: 'bk1',
  booking_ref: 'BV-2026-0007',
  departure_id: 'd1',
  departure_title: 'Omra Ramadan',
};

function personServer(over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, onPost?: (call: Call) => Answer) {
  return serve((call) => {
    if (call.method === 'GET' && call.path === '/whatsapp-messages/prepare') return personAnswer(call, over, extra);
    if (call.method === 'GET' && call.path === '/whatsapp-messages') return { body: { rows: [HISTORY_ROW], total: 1 } };
    if (call.method === 'POST' && call.path === '/whatsapp-messages') return onPost ? onPost(call) : { status: 201, body: { ...HISTORY_ROW, id: 'm2', kind: 'missing_documents' } };
    return undefined;
  });
}

const openLink = () => screen.findByRole('link', { name: 'Ouvrir WhatsApp' });
const textOfLink = (link: HTMLElement) => new URL(link.getAttribute('href') ?? '').searchParams.get('text');

describe('one message for one person', () => {
  it('shows the prepared text, who receives it, and a link WhatsApp opens with that text', async () => {
    const calls = personServer();
    open('/messages/whatsapp/person/p1?kind=missing_documents&booking_id=bk1');

    expect(await screen.findByRole('heading', { name: 'Message WhatsApp · Fatima El Amrani' })).toBeTruthy();
    const asked = calls.find((call) => call.path === '/whatsapp-messages/prepare')!;
    expect(asked.query.get('person_id')).toBe('p1');
    expect(asked.query.get('kind')).toBe('missing_documents');
    expect(asked.query.get('booking_id')).toBe('bk1');
    // No language asked: the server takes the agency's.
    expect(asked.query.get('locale')).toBeNull();

    expect((screen.getByLabelText('Texte du message') as HTMLTextAreaElement).value).toBe(BODY_FR);
    expect(screen.getByText('+212600000001')).toBeTruthy();
    expect(screen.getByText(/Pas encore ouvert/)).toBeTruthy();
    expect(screen.getByText(/Ouvert ne veut pas dire envoyé/)).toBeTruthy();

    const link = await openLink();
    expect(link.getAttribute('href')).toBe(`https://wa.me/212600000001?text=${encodeURIComponent(BODY_FR)}`);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('records the opening when the link is pressed, with the text as corrected by hand', async () => {
    const calls = personServer();
    const { user } = open('/messages/whatsapp/person/p1?kind=missing_documents');

    const box = (await screen.findByLabelText('Texte du message')) as HTMLTextAreaElement;
    await user.type(box, ' Merci.');
    const link = await openLink();
    expect(textOfLink(link)).toBe(`${BODY_FR} Merci.`);

    await user.click(link);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    const post = calls.find((call) => call.method === 'POST')!;
    expect(post.path).toBe('/whatsapp-messages');
    expect(post.body).toEqual({ kind: 'missing_documents', locale: 'fr', person_id: 'p1', booking_id: 'bk1', to: '212600000001', body: `${BODY_FR} Merci.` });
    expect(post.key).toMatch(/.{8,}/);
    expect(await screen.findByText('Ouverture notée pour Fatima El Amrani')).toBeTruthy();

    // The correction can be undone.
    await user.click(screen.getByRole('button', { name: 'Revenir au texte préparé' }));
    expect(box.value).toBe(BODY_FR);
    expect(screen.queryByRole('button', { name: 'Revenir au texte préparé' })).toBeNull();
  });

  it('gives each press its own key, so two openings are two lines', async () => {
    const calls = personServer();
    const { user } = open('/messages/whatsapp/person/p1?kind=missing_documents');
    const link = await openLink();
    await user.click(link);
    await user.click(await openLink());
    await waitFor(() => expect(calls.filter((call) => call.method === 'POST').length).toBe(2));
    const [first, second] = calls.filter((call) => call.method === 'POST');
    expect(first!.key).not.toBe(second!.key);
  });

  it('says so when WhatsApp opened but the opening could not be recorded', async () => {
    personServer({}, {}, () => refusal(422, 'unknown_number', 'Unknown number'));
    const { user } = open('/messages/whatsapp/person/p1?kind=missing_documents');
    await user.click(await openLink());
    expect(await screen.findByText(/WhatsApp s’est ouvert, mais l’ouverture n’a pas pu être notée : Ce numéro n'est ni celui de la personne ni celui du client du dossier\./)).toBeTruthy();
  });

  it('asks the text again in Arabic and writes it right to left', async () => {
    const calls = personServer();
    const { user } = open('/messages/whatsapp/person/p1?kind=missing_documents');
    await screen.findByLabelText('Texte du message');

    await user.click(screen.getByRole('radio', { name: 'Arabe' }));
    await waitFor(() => expect(calls.some((call) => call.query.get('locale') === 'ar')).toBe(true));
    await waitFor(() => expect((screen.getByLabelText('Texte du message') as HTMLTextAreaElement).value).toBe(BODY_AR));
    const box = screen.getByLabelText('Texte du message');
    expect(box.getAttribute('dir')).toBe('rtl');
    expect(box.getAttribute('lang')).toBe('ar');

    await user.click(await openLink());
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect((calls.find((call) => call.method === 'POST')!.body as { locale: string }).locale).toBe('ar');
  });

  it('shows when it was last opened and offers to open it again', async () => {
    personServer({ last_opened: { at: '2026-12-10T09:30:00.000Z', user_name: 'Nadia Chraibi', count: 2 } });
    open('/messages/whatsapp/person/p1?kind=missing_documents');
    expect(await screen.findByRole('link', { name: 'Rouvrir WhatsApp' })).toBeTruthy();
    expect(screen.getByText(/Ouvert le .* par Nadia Chraibi · ouvert 2 fois/)).toBeTruthy();
  });

  it('gives no link when the message does not apply, and says why', async () => {
    personServer({ applies: false, reason: 'nothing_missing', body: '' });
    open('/messages/whatsapp/person/p1?kind=missing_documents');
    expect(await screen.findByText('Aucune pièce ne manque pour ce voyageur : il n’y a rien à réclamer.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByLabelText('Texte du message')).toBeNull();
  });

  it('says so when the person is on no open file', async () => {
    personServer({}, { message: null, choices: [] });
    open('/messages/whatsapp/person/p1?kind=programme');
    expect(await screen.findByText('Aucun dossier en cours')).toBeTruthy();
    expect(screen.queryByLabelText('Texte du message')).toBeNull();
  });

  it('keeps the control closed without a usable number and leads to the record to correct', async () => {
    personServer({ recipient: null });
    open('/messages/whatsapp/person/p1?kind=missing_documents');
    expect(await screen.findByText('Aucun numéro utilisable')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Ouvrir WhatsApp' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('link', { name: 'Ouvrir WhatsApp' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Corriger la fiche' }).getAttribute('href')).toBe('/customers/p1/edit');
  });

  it('does not offer to correct the record to someone who may not', async () => {
    personServer({ recipient: null });
    open('/messages/whatsapp/person/p1?kind=missing_documents', { permissions: ['visa.read'] });
    expect(await screen.findByText('Aucun numéro utilisable')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Corriger la fiche' })).toBeNull();
  });

  it('says when the message goes to the customer of the file, and which values are unknown', async () => {
    personServer({ recipient: { person_id: 'p9', name: 'Youssef El Amrani', number: '+212600000009', digits: '212600000009', own: false }, missing: ['date_limite', 'telephone_agence'] });
    open('/messages/whatsapp/person/p1?kind=missing_documents');
    expect(await screen.findByText('Ce voyageur n’a pas de numéro utilisable : le message va au client du dossier, Youssef El Amrani.')).toBeTruthy();
    expect(screen.getByText(/Le système ne connaît pas : Date limite de remise, Téléphone de l'agence\./)).toBeTruthy();
    expect((await openLink()).getAttribute('href')).toContain('https://wa.me/212600000009?text=');
  });

  it('refuses an empty text before WhatsApp is opened', async () => {
    personServer();
    const { user } = open('/messages/whatsapp/person/p1?kind=missing_documents');
    const box = await screen.findByLabelText('Texte du message');
    await user.clear(box);
    expect(await screen.findByText('Le texte est vide.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Ouvrir WhatsApp' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Ouvrir WhatsApp' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the day, time and place of the meeting once they are typed', async () => {
    const calls = personServer();
    const { user } = open('/messages/whatsapp/person/p1?kind=meeting_invitation');
    await screen.findByLabelText('Texte du message');

    await user.type(screen.getByLabelText('Lieu'), "à l'agence");
    await user.type(screen.getByLabelText('Heure'), '18:00');
    await waitFor(() => expect(calls.some((call) => call.query.get('meeting_place') === "à l'agence" && call.query.get('meeting_time') === '18:00')).toBe(true), { timeout: 3000 });
    // No day was given: none is sent (the server refuses an empty one).
    expect(calls.every((call) => !call.query.has('meeting_date'))).toBe(true);
  });

  it('offers the file to choose when the person is on several', async () => {
    const calls = personServer({}, {
      choices: [
        { booking_id: 'bk1', booking_ref: 'BV-2026-0007', trip_label: 'Omra Ramadan', departs_on: '2027-03-12' },
        { booking_id: 'bk2', booking_ref: 'BV-2026-0011', trip_label: 'Istanbul', departs_on: '2027-05-02' },
      ],
    });
    const { user } = open('/messages/whatsapp/person/p1?kind=programme');
    const select = (await screen.findByLabelText('Dossier')) as HTMLSelectElement;
    expect(within(select).getByRole('option', { name: 'BV-2026-0011 · Istanbul' })).toBeTruthy();
    await user.selectOptions(select, 'bk2');
    await waitFor(() => expect(calls.some((call) => call.query.get('booking_id') === 'bk2')).toBe(true));
  });

  it('offers only the messages the user may prepare', async () => {
    const calls = personServer();
    open('/messages/whatsapp/person/p1?kind=balance_due', { permissions: ['visa.read'] });
    const select = (await screen.findByLabelText('Message')) as HTMLSelectElement;
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['Pièces manquantes', 'Visa prêt']);
    // The balance message was asked in the address: the first allowed one is prepared instead.
    expect(calls.find((call) => call.path === '/whatsapp-messages/prepare')!.query.get('kind')).toBe('missing_documents');
    // Without the right to read customers, neither their history nor the way back to their record.
    expect(calls.some((call) => call.path === '/whatsapp-messages' && call.method === 'GET')).toBe(false);
    expect(screen.queryByText('Messages WhatsApp ouverts')).toBeNull();
  });

  it('lists what was already opened for the person', async () => {
    personServer();
    open('/messages/whatsapp/person/p1?kind=missing_documents');
    const table = await screen.findByRole('table', { name: 'Messages WhatsApp ouverts' });
    const row = within(table).getAllByRole('row')[1]!;
    expect(within(row).getByText('Solde à régler')).toBeTruthy();
    expect(within(row).getByText('Nadia Chraibi')).toBeTruthy();
    expect(within(row).getByText('+212600000001')).toBeTruthy();
    expect(within(row).getByText('Bonjour Fatima, il reste 4 500,00 DH à régler.')).toBeTruthy();
  });

  it('says the person does not exist rather than showing an empty page', async () => {
    serve(() => refusal(404, 'not_found', 'Person not found'));
    open('/messages/whatsapp/person/nobody?kind=programme');
    expect(await screen.findByText('Personne introuvable')).toBeTruthy();
  });

  it('is drawn in Arabic', async () => {
    personServer();
    open('/messages/whatsapp/person/p1?kind=missing_documents', { lang: 'ar' });
    expect(await screen.findByRole('link', { name: 'فتح واتساب' })).toBeTruthy();
    expect(screen.getByLabelText('نص الرسالة')).toBeTruthy();
    expect(within(screen.getByLabelText('الرسالة')).getByRole('option', { name: 'الوثائق الناقصة' })).toBeTruthy();
  });

  it('is closed to someone with none of the rights', async () => {
    const calls = personServer();
    open('/messages/whatsapp/person/p1', { permissions: ['crm.read'] });
    await waitFor(() => expect(screen.queryByLabelText('Texte du message')).toBeNull());
    expect(calls.length).toBe(0);
  });
});

// ── A whole departure ──
function departureServer() {
  const rows = [
    prepared({ last_opened: { at: '2026-12-10T09:30:00.000Z', user_name: 'Nadia Chraibi', count: 1 } }),
    prepared({ person_id: 'p2', name: 'Karim Bennis', booking_id: 'bk2', booking_ref: 'BV-2026-0008', recipient: { person_id: 'p3', name: 'Salma Bennis', number: '+212600000003', digits: '212600000003', own: false }, body: 'Bonjour Karim, il manque : Photo.', missing: ['date_limite'] }),
    prepared({ person_id: 'p4', name: 'Hind Tazi', booking_id: 'bk3', booking_ref: 'BV-2026-0009', recipient: null, body: 'Bonjour Hind, il manque : Passeport.' }),
    prepared({ person_id: 'p5', name: 'Omar Alaoui', booking_id: 'bk4', booking_ref: 'BV-2026-0010', applies: false, reason: 'nothing_missing', body: '' }),
  ];
  return serve((call) => {
    if (call.method === 'GET' && call.path === '/whatsapp-messages/departure/d1') {
      return {
        body: {
          kind: call.query.get('kind'),
          locale: call.query.get('locale') ?? 'fr',
          departure: { id: 'd1', code: 'OMR-2703', title: 'Omra Ramadan', title_ar: null, departs_on: '2027-03-12', returns_on: '2027-03-26', meeting_point: null },
          text: 'wording',
          rows,
          counts: { total: 4, concerned: 3, without_number: 1, opened: 1 },
        },
      };
    }
    if (call.method === 'POST' && call.path === '/whatsapp-messages') return { status: 201, body: { ...HISTORY_ROW, id: 'm3' } };
    return undefined;
  });
}

describe('one message for every traveller of a departure', () => {
  it('lists the people concerned, with the counts, the state of each and a link per person', async () => {
    const calls = departureServer();
    const { user } = open('/messages/whatsapp/departure/d1?kind=missing_documents');

    expect(await screen.findByRole('heading', { name: 'Messages WhatsApp · Omra Ramadan' })).toBeTruthy();
    expect(screen.getByText('Concernés : 3 sur 4')).toBeTruthy();
    expect(screen.getByText('Déjà ouverts : 1')).toBeTruthy();
    expect(screen.getByText('Sans numéro : 1')).toBeTruthy();

    const table = screen.getByRole('table', { name: 'Messages WhatsApp du départ' });
    // Only the people concerned: the traveller with nothing missing is left out.
    expect(within(table).getAllByRole('row').length).toBe(4);
    expect(within(table).queryByText('Omar Alaoui')).toBeNull();

    const fatima = within(table).getByText('Fatima El Amrani').closest('tr')!;
    expect(within(fatima).getByText(/Ouvert le .* par Nadia Chraibi/)).toBeTruthy();
    expect(within(fatima).getByRole('link', { name: 'Ouvrir WhatsApp pour Fatima El Amrani' }).textContent).toBe('Rouvrir WhatsApp');

    const karim = within(table).getByText('Karim Bennis').closest('tr')!;
    expect(within(karim).getByText('Par Salma Bennis')).toBeTruthy();
    expect(within(karim).getByText('À compléter : Date limite de remise')).toBeTruthy();
    expect(within(karim).getByText('Pas encore ouvert')).toBeTruthy();
    const link = within(karim).getByRole('link', { name: 'Ouvrir WhatsApp pour Karim Bennis' });
    expect(link.getAttribute('href')).toBe(`https://wa.me/212600000003?text=${encodeURIComponent('Bonjour Karim, il manque : Photo.')}`);
    expect(within(karim).getByRole('link', { name: 'Corriger le texte pour Karim Bennis' }).getAttribute('href')).toBe('/messages/whatsapp/person/p2?kind=missing_documents&booking_id=bk2&locale=fr');

    const hind = within(table).getByText('Hind Tazi').closest('tr')!;
    expect(within(hind).getByText('Aucun numéro')).toBeTruthy();
    expect((within(hind).getByRole('button', { name: 'Ouvrir WhatsApp pour Hind Tazi' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(link);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(calls.find((call) => call.method === 'POST')!.body).toEqual({ kind: 'missing_documents', locale: 'fr', person_id: 'p2', booking_id: 'bk2', to: '212600000003', body: 'Bonjour Karim, il manque : Photo.' });

    // Everyone, on request: the traveller not concerned appears with the reason.
    await user.click(screen.getByRole('checkbox', { name: 'Seulement les personnes concernées' }));
    const omar = within(table).getByText('Omar Alaoui').closest('tr')!;
    expect(within(omar).getByText('Rien ne manque')).toBeTruthy();
    expect(within(omar).queryByRole('link', { name: /Ouvrir WhatsApp/ })).toBeNull();
  });

  it('asks another message when it is chosen', async () => {
    const calls = departureServer();
    const { user } = open('/messages/whatsapp/departure/d1?kind=missing_documents');
    await user.selectOptions(await screen.findByLabelText('Message'), 'visa_ready');
    await waitFor(() => expect(calls.some((call) => call.query.get('kind') === 'visa_ready')).toBe(true));
  });

  it('says the departure is not found, as for one of another branch', async () => {
    serve(() => refusal(404, 'not_found', 'Departure not found'));
    open('/messages/whatsapp/departure/d9?kind=programme');
    expect(await screen.findByText('Départ introuvable')).toBeTruthy();
  });
});

// ── The agency's own wording ──
function agencyServer(stored: WhatsappTemplates = {}) {
  let templates = stored;
  const agency = () => ({
    id: 'a1', slug: 'atlas-essai', legal_name: 'Atlas Voyages Essai SARL', trade_name: 'Atlas Voyages Essai', status: 'active', phone: '+212522000000', default_currency: 'MAD', default_locale: 'fr',
    settings: { ...DEFAULT_AGENCY_SETTINGS, whatsapp_templates: templates },
    settings_defaults: DEFAULT_AGENCY_SETTINGS,
  });
  return serve((call) => {
    if (call.path !== '/agency') return undefined;
    if (call.method === 'PATCH') templates = (call.body as { settings: { whatsapp_templates: WhatsappTemplates } }).settings.whatsapp_templates;
    return { body: agency() };
  });
}

describe("the agency's own wording", () => {
  it('shows the product wording while a text is empty, with a preview of sample values', async () => {
    agencyServer();
    open('/settings/messages');
    expect(await screen.findByRole('heading', { name: 'Textes des messages WhatsApp' })).toBeTruthy();
    expect(((await screen.findByLabelText('Texte en Français')) as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByText(WHATSAPP_DEFAULT_TEXTS.missing_documents.fr)).toBeTruthy();
    // The values of this message, by their names.
    expect(screen.getByText('{documents}')).toBeTruthy();
    expect(screen.getByText('Liste des pièces manquantes')).toBeTruthy();
    // The preview fills the product wording with the agency's own name.
    expect(screen.getAllByText(/Fatima.*Atlas Voyages Essai/s).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Messages WhatsApp' })).toBeTruthy();
  });

  it('refuses a value the message does not know and brackets left open, before anything is sent', async () => {
    const calls = agencyServer();
    const { user } = open('/settings/messages');
    const box = await screen.findByLabelText('Texte en Français');

    await user.click(box);
    await user.paste('Bonjour {prenom}, votre {solde} est dû.');
    expect(await screen.findByText('Valeur inconnue pour ce message : {solde}')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Corrigez les textes signalés avant d’enregistrer.')).toBeTruthy();
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);

    await user.clear(box);
    await user.click(box);
    await user.paste('Bonjour {prenom}[ avant le {date_limite}');
    expect(await screen.findByText('Les crochets [ ] ne sont pas bien fermés, ou sont l’un dans l’autre.')).toBeTruthy();
  });

  it('saves only the texts the agency wrote', async () => {
    const calls = agencyServer({ balance_due: { fr: 'Bonjour {prenom}, il reste {solde}.' } });
    const { user } = open('/settings/messages');
    const box = await screen.findByLabelText('Texte en Français');
    // The message that already has the agency's wording is marked in the list.
    expect(within(screen.getByLabelText('Message')).getByRole('option', { name: 'Solde à régler · texte de l’agence' })).toBeTruthy();

    await user.click(box);
    await user.paste('Bonjour {prenom}, il manque : {documents}. {agence}');
    expect(screen.getByText('Modifications non enregistrées')).toBeTruthy();
    expect(screen.getByText('Bonjour Fatima, il manque : Passeport, Photo d’identité. Atlas Voyages Essai')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH')).toBe(true));
    expect(calls.find((call) => call.method === 'PATCH')!.body).toEqual({
      settings: { whatsapp_templates: { missing_documents: { fr: 'Bonjour {prenom}, il manque : {documents}. {agence}' }, balance_due: { fr: 'Bonjour {prenom}, il reste {solde}.' } } },
    });
    expect(await screen.findByText('Modifications enregistrées')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Modifications non enregistrées')).toBeNull());
  });

  it('starts from the product wording and returns to it', async () => {
    const calls = agencyServer({ visa_ready: { ar: 'تأشيرتكم جاهزة {prenom}' } });
    const { user } = open('/settings/messages');
    await user.selectOptions(await screen.findByLabelText('Message'), 'visa_ready');

    const arabic = screen.getByLabelText('Texte en Arabe') as HTMLTextAreaElement;
    expect(arabic.value).toBe('تأشيرتكم جاهزة {prenom}');
    expect(arabic.getAttribute('dir')).toBe('rtl');
    await user.click(screen.getByRole('button', { name: 'Revenir au texte du produit' }));
    expect(arabic.value).toBe('');

    await user.click(screen.getAllByRole('button', { name: 'Partir du texte du produit' })[0]!);
    expect((screen.getByLabelText('Texte en Français') as HTMLTextAreaElement).value).toBe(WHATSAPP_DEFAULT_TEXTS.visa_ready.fr);

    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH')).toBe(true));
    expect(calls.find((call) => call.method === 'PATCH')!.body).toEqual({ settings: { whatsapp_templates: { visa_ready: { fr: WHATSAPP_DEFAULT_TEXTS.visa_ready.fr } } } });
  });

  it('is closed to someone who does not manage the settings', async () => {
    const calls = agencyServer();
    open('/settings/messages', { permissions: ['users.manage'] });
    await waitFor(() => expect(screen.queryByLabelText('Texte en Français')).toBeNull());
    expect(calls.some((call) => call.path === '/agency')).toBe(false);
  });
});
