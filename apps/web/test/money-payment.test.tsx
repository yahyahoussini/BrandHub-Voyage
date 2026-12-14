// @vitest-environment jsdom
// Taking a payment (/payments/new), the payment plan editor and the printed receipt, drawn inside the providers
// the shell uses, against a made-up server that answers with the shapes of apps/server/src/modules/money.
import type { ReactNode } from 'react';
import { MemoryRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue } from '../src/core/auth';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import type { BookingAccount } from '../src/modules/money/data/account';
import type { SessionSheet } from '../src/modules/money/data/cash';
import type { CreatedPayment, PaymentDetail } from '../src/modules/money/data/payments';
import money from '../src/modules/money';
import { PaymentNewPage } from '../src/modules/money/pages/PaymentNewPage';
import { ReceiptPrintPage } from '../src/modules/money/pages/ReceiptPrintPage';

// core/i18n reads the registry, which loads every module of the application: these tests only need this one.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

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

function draw(path: string, permissions: Permission[], routes: ReactNode, lang: Lang = 'fr') {
  const nothing = async () => undefined;
  const auth: AuthContextValue = {
    state: {
      status: 'signed_in',
      me: {
        user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: lang, branch_id: 'b1', must_change_password: false },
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

const DICTIONARIES = [SHELL_DICTIONARY, money.i18n];

/** What the page says, with the unbreakable spaces of amounts turned into plain ones. */
const said = (element: HTMLElement = document.body) => (element.textContent ?? '').replace(/[  ]/g, ' ');

const CASHIER: Permission[] = ['payments.read', 'payments.collect', 'cash.operate', 'bookings.read'];

const ACCOUNT: BookingAccount = {
  booking: {
    id: 'bk1',
    ref: 'D-2027-00042',
    kind: 'umrah',
    status: 'confirmed',
    currency: 'MAD',
    total_minor: 1_800_000,
    discount_minor: 0,
    cancellation_fee_minor: 0,
    travel_start: '2027-03-10',
    travel_end: '2027-03-24',
    destination_label: 'Omra Ramadan 2027',
    customer_person_id: 'p1',
    organisation_id: null,
  },
  customer: { id: 'p1', civility: 'mr', first_name: 'Youssef', last_name: 'El Amrani', phone: '+212600000042', cin: 'BE000042' },
  organisation: null,
  total_minor: 1_800_000,
  paid_minor: 500_000,
  pending_instrument_minor: 0,
  refunded_minor: 0,
  balance_minor: 1_300_000,
  refundable_minor: 500_000,
  schedule: [
    { id: 's1', schedule_id: 's1', booking_id: 'bk1', seq: 1, label: 'Acompte', due_on: '2026-12-01', amount_minor: 600_000, is_cancelled: false, paid_minor: 500_000, remaining_minor: 100_000, status: 'overdue', notes: null },
    { id: 's2', schedule_id: 's2', booking_id: 'bk1', seq: 2, label: 'Solde', due_on: '2027-02-08', amount_minor: 1_200_000, is_cancelled: false, paid_minor: 0, remaining_minor: 1_200_000, status: 'due', notes: null },
  ],
  plan_total_minor: 1_800_000,
  plan_in_sync: true,
  receipts: [],
  refunds: [],
  invoices: [],
};

const SESSION: SessionSheet = {
  id: 'cs1',
  cash_desk_id: 'd1',
  status: 'open',
  opened_by: 'u1',
  opened_at: '2027-01-05T08:30:00.000Z',
  opening_float_minor: 50_000,
  closed_by: null,
  closed_at: null,
  expected_minor: null,
  counted_minor: null,
  variance_minor: null,
  notes: null,
  opened_by_name: 'Salma Bennani',
  closed_by_name: null,
  cash_desk: { id: 'd1', name: 'Caisse Maârif 1', branch_id: 'b1', currency: 'MAD', is_active: true },
  movements: [],
  totals_by_kind: [],
  movements_total_minor: 0,
  expected_now_minor: 50_000,
  cash_receipts: { count: 0, amount_minor: 0, stamp_duty_minor: 0 },
  paper_by_method: [],
  paper_items: [],
};

const RECEIPT: CreatedPayment = {
  id: 'pay1',
  branch_id: 'b1',
  receipt_no: 'R-2027-00012',
  payer_person_id: 'p1',
  payer_name: 'Youssef El Amrani',
  method: 'cash',
  amount_minor: 400_000,
  currency: 'MAD',
  stamp_duty_minor: 1_000,
  received_at: '2027-01-05T10:02:00.000Z',
  received_by: 'u1',
  cash_session_id: 'cs1',
  bank_account_id: null,
  instrument_no: null,
  instrument_bank: null,
  instrument_holder: null,
  instrument_due_on: null,
  instrument_status: null,
  reference: null,
  status: 'valid',
  void_reason: null,
  voided_by: null,
  voided_at: null,
  notes: null,
  created_at: '2027-01-05T10:02:00.000Z',
  total_collected_minor: 401_000,
  allocations: [
    { id: 'al1', payment_id: 'pay1', booking_id: 'bk1', booking_ref: 'D-2027-00042', booking_status: 'confirmed', destination_label: 'Omra Ramadan 2027', travel_start: '2027-03-10', schedule_id: 's1', schedule_label: 'Acompte', schedule_due_on: '2026-12-01', amount_minor: 100_000 },
    { id: 'al2', payment_id: 'pay1', booking_id: 'bk1', booking_ref: 'D-2027-00042', booking_status: 'confirmed', destination_label: 'Omra Ramadan 2027', travel_start: '2027-03-10', schedule_id: 's2', schedule_label: 'Solde', schedule_due_on: '2027-02-08', amount_minor: 300_000 },
  ],
  balances: [{ booking_id: 'bk1', booking_ref: 'D-2027-00042', booking_status: 'confirmed', currency: 'MAD', total_minor: 1_800_000, paid_minor: 900_000, pending_instrument_minor: 0, refunded_minor: 0, balance_minor: 900_000 }],
  warnings: [{ code: 'cash_threshold', message: 'Cash received has reached the alert threshold', booking_id: 'bk1', booking_ref: 'D-2027-00042', cash_total_minor: 2_100_000, threshold_minor: 2_000_000 }],
};

const PAGE = <Route path="/payments/new" element={<PaymentNewPage />} />;

function server(extra: Record<string, Answer> = {}) {
  return fakeServer({
    'GET /bookings/bk1/account': { body: ACCOUNT },
    'GET /cash-sessions/current': { body: { session: SESSION } },
    ...extra,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('/payments/new', () => {
  it('shows the account of the file with its plan and what is overdue', async () => {
    server();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    expect(await screen.findByText('Compte du dossier D-2027-00042')).toBeTruthy();
    const text = said();
    expect(text).toContain('Youssef El Amrani');
    expect(text).toContain('18 000,00 DH');
    expect(text).toContain('13 000,00 DH');
    expect(text).toContain('Une échéance en retard');
    expect(text).toContain('1 000,00 DH auraient déjà dû être réglés.');
    expect(screen.getAllByText('En retard').length).toBeGreaterThan(0);
    await waitFor(() => expect(said()).toContain('Caisse Maârif 1'));
  });

  it('computes the stamp duty on cash, sends the payment once with its key and shows the receipt with its warning', async () => {
    const api = server({ 'POST /payments': { status: 201, body: RECEIPT } });
    const user = userEvent.setup();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    await user.type(await screen.findByLabelText(/Montant reçu/), '4000');
    await waitFor(() => expect(said()).toContain('Droit de timbre (0,25 %)'));
    expect(said()).toContain('4 010,00 DH');
    // The proposal follows the server's rule: the oldest instalment first.
    const plan = screen.getByRole('table', { name: 'Affectation aux échéances' });
    expect(said(within(plan).getByText('Acompte').closest('tr') as HTMLElement)).toContain('1 000,00 DH');
    expect(said(within(plan).getByText('Solde').closest('tr') as HTMLElement)).toContain('3 000,00 DH');

    await user.click(screen.getByRole('button', { name: /Encaisser 4.010,00.DH/ }));
    expect(await screen.findByText('Reçu R-2027-00012 enregistré')).toBeTruthy();

    const posts = api.sent('POST', '/payments');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ payer_person_id: 'p1', method: 'cash', amount_minor: 400_000, allocations: [{ booking_id: 'bk1', amount_minor: 400_000 }] });
    expect(posts[0]?.headers['Idempotency-Key']).toMatch(/\S{8,}/);

    const text = said();
    expect(text).toContain('Les espèces reçues sur le dossier D-2027-00042 atteignent 21 000,00 DH, au-delà du seuil de 20 000,00 DH');
    expect(text).toContain('Reste à payer sur D-2027-00042 : 9 000,00 DH.');
    expect(screen.getByRole('link', { name: 'Imprimer le reçu' }).getAttribute('href')).toBe('/print/receipts/pay1');
  });

  it('refuses an empty or too high amount and a cheque without its details, before anything is sent', async () => {
    const api = server();
    const user = userEvent.setup();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    await user.click(await screen.findByRole('button', { name: 'Encaisser' }));
    expect(await screen.findByText('Saisissez le montant reçu.')).toBeTruthy();

    await user.type(screen.getByLabelText(/Montant reçu/), '14000');
    await user.click(screen.getByRole('button', { name: /^Encaisser/ }));
    expect(await screen.findByText('Le dossier ne doit plus que 13 000,00 DH.')).toBeTruthy();

    await user.clear(screen.getByLabelText(/Montant reçu/));
    await user.type(screen.getByLabelText(/Montant reçu/), '2000');
    await user.click(screen.getByRole('radio', { name: 'Chèque' }));
    await user.click(screen.getByRole('button', { name: /^Encaisser/ }));
    await waitFor(() => expect(screen.getAllByText('Ce champ est obligatoire').length).toBe(3));
    expect(api.sent('POST', '/payments')).toHaveLength(0);
  });

  it('sends a cheque with its four details and the chosen instalments', async () => {
    const api = server({ 'POST /payments': { status: 201, body: { ...RECEIPT, method: 'cheque', stamp_duty_minor: 0, total_collected_minor: 200_000, amount_minor: 200_000, warnings: [], instrument_no: '4471208', instrument_due_on: '2027-01-20' } } });
    const user = userEvent.setup();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    await user.type(await screen.findByLabelText(/Montant reçu/), '2000');
    await user.click(screen.getByRole('radio', { name: 'Chèque' }));
    await user.type(screen.getByLabelText(/N° du chèque/), '4471208');
    await user.type(screen.getByLabelText(/Banque tirée/), 'Banque Atlas');
    await user.type(screen.getByLabelText(/Date d'échéance/), '2027-01-20');
    // The cashier puts everything on the second instalment instead of the oldest one.
    await user.click(screen.getByRole('switch', { name: 'Répartir moi-même' }));
    const first = screen.getByLabelText('Part de « Acompte »');
    await user.clear(first);
    const second = screen.getByLabelText('Part de « Solde »');
    await user.clear(second);
    await user.type(second, '2000');
    await user.click(screen.getByRole('button', { name: /^Encaisser/ }));
    await screen.findByText('Reçu R-2027-00012 enregistré');
    expect(api.sent('POST', '/payments')[0]?.body).toEqual({
      payer_person_id: 'p1',
      method: 'cheque',
      amount_minor: 200_000,
      allocations: [{ booking_id: 'bk1', schedule_id: 's2', amount_minor: 200_000 }],
      instrument_no: '4471208',
      instrument_bank: 'Banque Atlas',
      instrument_holder: 'Youssef El Amrani',
      instrument_due_on: '2027-01-20',
    });
  });

  it('says a rule the server refuses the payment for in words, with its amounts as money', async () => {
    server({ 'POST /payments': rule('over_allocation', 'A booking would receive more than it owes', { booking_id: 'bk1', booking_ref: 'D-2027-00042', balance_minor: 100_000, requested_minor: 400_000 }) });
    const user = userEvent.setup();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    await user.type(await screen.findByLabelText(/Montant reçu/), '4000');
    await user.click(screen.getByRole('button', { name: /^Encaisser/ }));
    expect(await screen.findByText("Le paiement n'a pas été enregistré")).toBeTruthy();
    expect(said()).toContain('Le dossier D-2027-00042 ne doit plus que 1 000,00 DH : il ne peut pas recevoir 4 000,00 DH.');
  });

  it('does not take cash while the cashier has no open session', async () => {
    const api = server({ 'GET /cash-sessions/current': { body: { session: null } } });
    const user = userEvent.setup();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    expect(await screen.findByText("Votre caisse n'est pas ouverte")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ouvrir ma caisse' }).getAttribute('href')).toBe('/cash');
    await user.type(screen.getByLabelText(/Montant reçu/), '500');
    await user.click(screen.getByRole('button', { name: /^Encaisser/ }));
    expect(await screen.findByText(/Ouvrez votre caisse pour encaisser des espèces/)).toBeTruthy();
    expect(api.sent('POST', '/payments')).toHaveLength(0);
  });

  it('finds the file first when the address names none', async () => {
    const api = server({
      'GET /bookings': {
        body: {
          items: [{ id: 'bk1', ref: 'D-2027-00042', status: 'confirmed', kind: 'umrah', currency: 'MAD', total_minor: 1_800_000, travel_start: '2027-03-10', destination_label: 'Omra Ramadan 2027', customer_name: 'Youssef El Amrani', customer_phone: '+212600000042', departure_code: null, departure_title: null, paid_minor: 500_000, refunded_minor: 0, balance_minor: 1_300_000 }],
          total: 1,
        },
      },
    });
    const user = userEvent.setup();
    draw('/payments/new', CASHIER, PAGE);
    await user.click(await screen.findByText('D-2027-00042'));
    expect(await screen.findByText('Compte du dossier D-2027-00042')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/payments/new?booking_id=bk1');
    expect(api.sent('GET', '/bookings')[0]?.query.get('with_balance')).toBe('true');
  });

  it('says so when the user may not search files', async () => {
    server();
    draw('/payments/new', ['payments.read', 'payments.collect', 'cash.operate'], PAGE);
    expect(await screen.findByText('Recherche de dossier indisponible')).toBeTruthy();
  });
});

describe('payment plan editor', () => {
  it('refuses instalments that do not add up, then saves the lines as the server expects them', async () => {
    const api = server({
      'PUT /bookings/bk1/schedule': { body: { booking_id: 'bk1', booking_ref: 'D-2027-00042', booking_status: 'confirmed', currency: 'MAD', travel_start: '2027-03-10', booking_total_minor: 1_800_000, plan_total_minor: 1_800_000, in_sync: true, items: ACCOUNT.schedule } },
    });
    const user = userEvent.setup();
    draw('/payments/new?booking_id=bk1', CASHIER, PAGE);
    await user.click(await screen.findByRole('button', { name: 'Modifier' }));
    const dialog = await screen.findByRole('dialog');
    const amounts = within(dialog).getAllByLabelText(/^Montant/);
    await user.clear(amounts[1] as HTMLElement);
    await user.type(amounts[1] as HTMLElement, '11000');
    await user.click(within(dialog).getByRole('button', { name: "Enregistrer l'échéancier" }));
    expect(said(dialog)).toContain('Les échéances totalisent 17 000,00 DH : elles doivent faire 18 000,00 DH.');
    expect(api.sent('PUT', '/bookings/bk1/schedule')).toHaveLength(0);

    await user.clear(amounts[1] as HTMLElement);
    await user.type(amounts[1] as HTMLElement, '12000');
    await user.click(within(dialog).getByRole('button', { name: "Enregistrer l'échéancier" }));
    await waitFor(() => expect(api.sent('PUT', '/bookings/bk1/schedule')).toHaveLength(1));
    expect(api.sent('PUT', '/bookings/bk1/schedule')[0]?.body).toEqual({
      lines: [
        { id: 's1', label: 'Acompte', due_on: '2026-12-01', amount_minor: 600_000 },
        { id: 's2', label: 'Solde', due_on: '2027-02-08', amount_minor: 1_200_000 },
      ],
      allow_after_departure: false,
    });
  });
});

describe('/print/receipts/:id', () => {
  const DETAIL: PaymentDetail = {
    ...RECEIPT,
    received_by_name: 'Salma Bennani',
    voided_by_name: null,
    branch_name: 'Casablanca Maârif',
    agency: {
      legal_name: 'Atlas Voyages Essai SARL',
      trade_name: 'Atlas Voyages Essai',
      licence_type: 'ODV',
      licence_no: '00/0000',
      ice: '000000000000000',
      rc: '000000',
      if_no: '00000000',
      patente: '00000000',
      cnss: '0000000',
      city: 'Casablanca',
      address: '1 rue d’Essai',
      phone: '+212500000000',
      email: 'contact@example.test',
      website: null,
      logo_attachment_id: null,
      document_footer: 'Merci de votre confiance.',
    },
    payer: { id: 'p1', civility: 'mr', first_name: 'Youssef', last_name: 'El Amrani', first_name_ar: null, last_name_ar: null, cin: 'BE000042', phone: '+212600000042', address: null, city: 'Casablanca' },
    cash_desk: { id: 'd1', name: 'Caisse Maârif 1' },
    bank_account: null,
    bank_deposits: [],
    history: [],
  };
  const PRINT = <Route path="/print/receipts/:id" element={<ReceiptPrintPage />} />;

  it('prints the agency, the number, the stamp duty line and the total collected', async () => {
    fakeServer({ 'GET /payments/pay1': { body: DETAIL } });
    draw('/print/receipts/pay1', ['payments.read'], PRINT);
    expect(await screen.findByRole('heading', { name: 'Reçu de paiement' })).toBeTruthy();
    const text = said();
    expect(text).toContain('R-2027-00012');
    expect(text).toContain('Atlas Voyages Essai SARL');
    expect(text).toContain('ICE 000000000000000');
    expect(text).toContain('Droit de timbre sur paiement en espèces');
    expect(text).toContain('10,00 DH');
    expect(text).toContain('4 010,00 DH');
    expect(text).toContain('Reste à payer sur le dossier D-2027-00042 : 9 000,00 DH');
    expect(text).toContain('Merci de votre confiance.');
  });

  it('prints in Arabic and marks a void receipt', async () => {
    fakeServer({ 'GET /payments/pay1': { body: { ...DETAIL, status: 'void', void_reason: 'Erreur de saisie', voided_at: '2027-01-05T11:00:00.000Z' } } });
    draw('/print/receipts/pay1', ['payments.read'], PRINT, 'ar');
    expect(await screen.findByRole('heading', { name: 'وصل أداء' })).toBeTruthy();
    expect(said()).toContain('وصل ملغى بتاريخ');
    expect(said()).toContain('Erreur de saisie');
    expect(said()).toContain('واجب التنبر على الأداء نقدًا');
  });

  it('says in words that the receipt does not exist', async () => {
    fakeServer({});
    draw('/print/receipts/nope', ['payments.read'], PRINT);
    expect(await screen.findByText('Élément introuvable.')).toBeTruthy();
  });
});
