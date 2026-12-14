// @vitest-environment jsdom
// The finance screens (/finance/payables, /finance/costs, /finance/fx, /finance/pnl), drawn inside the providers the
// shell uses, against a made-up server that answers with the shapes of apps/server/src/modules/finance.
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
import finance from '../src/modules/finance';
import type { Payables, SupplierInvoice, SupplierInvoiceDetail, SupplierPaymentDetail } from '../src/modules/finance/data/suppliers';
import type { DepartureCosts } from '../src/modules/finance/data/costs';
import type { BookingMargin, DeparturePnl, ProfitReport } from '../src/modules/finance/data/profit';
import { CostsPage } from '../src/modules/finance/pages/CostsPage';
import { FxPage } from '../src/modules/finance/pages/FxPage';
import { PayablesPage } from '../src/modules/finance/pages/PayablesPage';
import { PnlPage } from '../src/modules/finance/pages/PnlPage';

// jsdom draws nothing, so it cannot scroll: the pickers scroll their active option into view.
if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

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

const DICTIONARIES = [SHELL_DICTIONARY, finance.i18n];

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

const ACCOUNTANT: Permission[] = ['finance.read', 'finance.write', 'departures.costs', 'catalogue.read', 'departures.read', 'bookings.read'];
const READER: Permission[] = ['finance.read', 'departures.costs'];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ── fixtures (fictional suppliers and trips) ──

const PAYABLES: Payables = {
  as_of: '2027-01-05',
  items: [
    {
      supplier_id: 'sup1',
      supplier_name: 'Hôtel Dar Al Eiman Essai',
      invoices: 2,
      oldest_due_on: '2026-10-20',
      total_mad_minor: 9_500_000,
      not_due_mad_minor: 2_000_000,
      late_0_30_mad_minor: 0,
      late_31_60_mad_minor: 3_000_000,
      late_over_60_mad_minor: 4_500_000,
      by_currency: [{ currency: 'SAR', remaining_minor: 2_700_000 }],
      advances_mad_minor: 150_000,
    },
  ],
  totals: { invoices: 2, total_mad_minor: 9_500_000, not_due_mad_minor: 2_000_000, late_0_30_mad_minor: 0, late_31_60_mad_minor: 3_000_000, late_over_60_mad_minor: 4_500_000, advances_mad_minor: 150_000 },
};

const INVOICE: SupplierInvoice = {
  id: 'inv1',
  supplier_id: 'sup1',
  departure_id: 'dep1',
  booking_id: null,
  number: 'DAE-2026-118',
  label: 'Nuitées Médine Omra février',
  issued_on: '2026-11-02',
  due_on: '2026-12-02',
  currency: 'SAR',
  amount_minor: 3_000_000,
  fx_rate: 2.65,
  amount_mad_minor: 7_950_000,
  status: 'partial',
  attachment_id: null,
  notes: null,
  created_by: 'u1',
  created_at: '2026-11-02T09:00:00.000Z',
  voided_at: null,
  voided_by: null,
  void_reason: null,
  supplier_name: 'Hôtel Dar Al Eiman Essai',
  departure_code: 'OMR-2702',
  booking_ref: null,
  paid_minor: 1_000_000,
  remaining_minor: 2_000_000,
};

const PAYMENT: SupplierPaymentDetail = {
  id: 'pay1',
  supplier_id: 'sup1',
  supplier_invoice_id: 'inv1',
  departure_id: 'dep1',
  paid_on: '2026-11-20',
  method: 'transfer',
  amount_minor: 1_000_000,
  currency: 'SAR',
  fx_rate: 2.66,
  amount_mad_minor: 2_660_000,
  bank_account_id: 'ba1',
  cash_session_id: null,
  reference: 'VIR-88412',
  exchange_file_ref: 'OC-2026-5521',
  user_id: 'u1',
  notes: null,
  created_at: '2026-11-20T10:00:00.000Z',
  reversed_at: null,
  reversed_by: null,
  reverse_reason: null,
  supplier_name: 'Hôtel Dar Al Eiman Essai',
  invoice_number: 'DAE-2026-118',
  invoice_label: 'Nuitées Médine Omra février',
  departure_code: 'OMR-2702',
  bank_account_label: 'Compte devises',
  user_name: 'Karim Alaoui',
  invoice_status: 'partial',
  invoice_remaining_minor: 2_000_000,
};

const DETAIL: SupplierInvoiceDetail = { ...INVOICE, payments: [PAYMENT] };

const SUPPLIER = { id: 'sup1', name: 'Hôtel Dar Al Eiman Essai', kind: 'hotel', city: 'Médine', default_currency: 'SAR', is_active: true };

const PAYABLES_PAGE = <Route path="/finance/payables" element={<PayablesPage />} />;

describe('/finance/payables', () => {
  it('shows the debt by age, in dirhams with each currency, and opens the supplier’s invoices on a click', async () => {
    fakeServer({
      'GET /payables': { body: PAYABLES },
      'GET /supplier-invoices': { body: { items: [INVOICE], total: 1 } },
      'GET /suppliers/sup1': { body: SUPPLIER },
    });
    const user = userEvent.setup();
    draw('/finance/payables', ACCOUNTANT, PAYABLES_PAGE);
    const table = await screen.findByRole('table', { name: 'Dettes par ancienneté' });
    const row = within(table).getByText('Hôtel Dar Al Eiman Essai').closest('tr') as HTMLElement;
    expect(said(row)).toContain('95 000 DH');
    expect(said(row)).toContain('45 000 DH');
    expect(said(row)).toContain('27 000,00 SAR');
    expect(said(row)).toContain('2 factures');
    expect(said()).toContain('Avances non affectées');

    await user.click(row);
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/finance/payables?tab=invoices&supplier_id=sup1'));
    const invoices = await screen.findByRole('table', { name: 'Factures fournisseurs' });
    expect(said(invoices)).toContain('DAE-2026-118');
    expect(said(invoices)).toContain('20 000,00 SAR');
    expect(said(invoices)).toContain('Payée en partie');
    expect(said(invoices)).toMatch(/En retard de \d+ jours/);
  });

  it('opens an invoice with its payments and says in words why it cannot be voided', async () => {
    const api = fakeServer({
      'GET /supplier-invoices': { body: { items: [INVOICE], total: 1 } },
      'GET /supplier-invoices/inv1': { body: DETAIL },
      'POST /supplier-invoices/inv1/void': rule('has_payments', 'Payments were made on this invoice: reverse them first', { paid_minor: 1_000_000 }),
    });
    const user = userEvent.setup();
    draw('/finance/payables?tab=invoices', ACCOUNTANT, PAYABLES_PAGE);
    await user.click(await screen.findByText('DAE-2026-118 · Nuitées Médine Omra février · OMR-2702'));
    const drawer = await screen.findByRole('dialog', { name: 'Facture fournisseur' });
    await waitFor(() => expect(said(drawer)).toContain('1 SAR = 2,6500 DH'));
    expect(said(within(drawer).getByRole('table', { name: 'Paiements sur cette facture' }))).toContain('10 000,00 SAR');
    // Something is paid already: no edit, but pay and void are offered.
    expect(within(drawer).queryByRole('button', { name: 'Modifier' })).toBeNull();
    expect(within(drawer).getByRole('button', { name: 'Payer' })).toBeTruthy();

    await user.click(within(drawer).getByRole('button', { name: 'Annuler la facture' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Annuler la facture DAE-2026-118 ?' });
    await user.click(within(confirm).getByRole('button', { name: 'Annuler la facture' }));
    expect(await within(confirm).findByText('Indiquez le motif (3 caractères au moins).')).toBeTruthy();
    expect(api.sent('POST', '/supplier-invoices/inv1/void')).toHaveLength(0);

    await user.type(within(confirm).getByLabelText(/Motif/), 'Facture en double');
    await user.click(within(confirm).getByRole('button', { name: 'Annuler la facture' }));
    expect(await within(confirm).findByText(/^Des paiements \(10.000,00.SAR\) ont été faits sur cette facture : annulez-les d’abord\.$/)).toBeTruthy();
    expect(api.sent('POST', '/supplier-invoices/inv1/void')[0]?.body).toEqual({ reason: 'Facture en double' });
  });

  it('pays an invoice: checks the amount first, then sends it once with its key, and says the server’s rule in words', async () => {
    let answer: { status?: number; body: unknown } = rule('over_payment', 'More than what is left', { remaining_minor: 1_500_000, requested_minor: 2_000_000 });
    const api = fakeServer({
      'GET /supplier-invoices': { body: { items: [INVOICE], total: 1 } },
      'GET /supplier-invoices/inv1': { body: DETAIL },
      'GET /bank-accounts': { body: { items: [{ id: 'ba1', bank_name: 'Banque Essai', label: 'Compte devises', currency: 'SAR', is_active: true }], total: 1 } },
      'POST /supplier-payments': () => answer,
    });
    const user = userEvent.setup();
    draw('/finance/payables?tab=invoices', ACCOUNTANT, PAYABLES_PAGE);
    await user.click(await screen.findByText('DAE-2026-118 · Nuitées Médine Omra février · OMR-2702'));
    const drawer = await screen.findByRole('dialog', { name: 'Facture fournisseur' });
    await user.click(await within(drawer).findByRole('button', { name: 'Payer' }));

    const form = await screen.findByRole('dialog', { name: 'Payer un fournisseur' });
    const amount = within(form).getByLabelText(/Montant/);
    expect((amount as HTMLInputElement).value.replace(/\s/g, '')).toBe('20000,00');
    await user.clear(amount);
    await user.type(amount, '25000');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(await within(form).findByText('Le reste à payer de cette facture est 20 000,00 SAR.')).toBeTruthy();
    expect(api.sent('POST', '/supplier-payments')).toHaveLength(0);

    await user.clear(amount);
    await user.type(amount, '20000');
    await user.selectOptions(within(form).getByLabelText(/Compte bancaire/), 'ba1');
    await user.type(within(form).getByLabelText(/Référence/), 'VIR-90210');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(await within(form).findByText('C’est plus que le reste à payer de la facture (15 000,00 SAR).')).toBeTruthy();

    const first = api.sent('POST', '/supplier-payments')[0];
    expect(first?.body).toMatchObject({ supplier_id: 'sup1', supplier_invoice_id: 'inv1', amount_minor: 2_000_000, method: 'transfer', currency: 'SAR', bank_account_id: 'ba1', reference: 'VIR-90210' });
    const key = first?.headers['Idempotency-Key'];
    expect(key).toMatch(/\S{8,}/);

    answer = { status: 200, body: { ...PAYMENT, id: 'pay2', amount_minor: 2_000_000 } };
    await user.click(within(form).getByRole('button', { name: 'Enregistrer le paiement' }));
    expect(await screen.findByText('Paiement enregistré.')).toBeTruthy();
    // The same form sends the same key: the server never records it twice.
    expect(api.sent('POST', '/supplier-payments')[1]?.headers['Idempotency-Key']).toBe(key);
  });

  it('reverses a payment with its reason', async () => {
    const api = fakeServer({
      'GET /supplier-payments': { body: { items: [PAYMENT], total: 1 } },
      'GET /supplier-payments/pay1': { body: PAYMENT },
      'POST /supplier-payments/pay1/reverse': { body: { ...PAYMENT, reversed_at: '2027-01-05T11:00:00.000Z', reverse_reason: 'Virement rejeté' } },
    });
    const user = userEvent.setup();
    draw('/finance/payables?tab=payments', ACCOUNTANT, PAYABLES_PAGE);
    const table = await screen.findByRole('table', { name: 'Paiements' });
    expect(said(table)).toContain('VIR-88412');
    await user.click(within(table).getByText('VIR-88412'));
    const drawer = await screen.findByRole('dialog', { name: 'Paiement fournisseur' });
    expect(await within(drawer).findByText('OC-2026-5521')).toBeTruthy();
    await user.click(within(drawer).getByRole('button', { name: 'Annuler le paiement' }));
    const confirm = await screen.findByRole('alertdialog', { name: /Annuler le paiement de 10.000,00.SAR/ });
    await user.type(within(confirm).getByLabelText(/Motif/), 'Virement rejeté');
    await user.click(within(confirm).getByRole('button', { name: 'Annuler le paiement' }));
    expect(await screen.findByText('Paiement annulé.')).toBeTruthy();
    expect(api.sent('POST', '/supplier-payments/pay1/reverse')[0]?.body).toEqual({ reason: 'Virement rejeté' });
  });

  it('records a new invoice for a supplier picked by name, refusing a due date before the invoice date', async () => {
    const api = fakeServer({
      'GET /payables': { body: { ...PAYABLES, items: [], totals: { ...PAYABLES.totals, invoices: 0, total_mad_minor: 0 } } },
      'GET /suppliers': { body: { items: [SUPPLIER], total: 1 } },
      'POST /supplier-invoices': { status: 200, body: { ...INVOICE, id: 'inv9', status: 'open', paid_minor: 0, remaining_minor: 3_000_000 } },
      'GET /supplier-invoices/inv9': { body: { ...DETAIL, id: 'inv9', status: 'open', payments: [] } },
    });
    const user = userEvent.setup();
    draw('/finance/payables', ACCOUNTANT, PAYABLES_PAGE);
    expect(await screen.findByText('Rien à payer')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Nouvelle facture' }));
    const form = await screen.findByRole('dialog', { name: 'Nouvelle facture' });
    await pick(user, within(form).getByRole('combobox', { name: 'Fournisseur' }), 'eiman', /Hôtel Dar Al Eiman Essai/);
    // The supplier bills in riyals: the form follows.
    expect((within(form).getByLabelText(/Devise/) as HTMLSelectElement).value).toBe('SAR');
    await user.type(within(form).getByLabelText(/N° de facture/), 'DAE-2027-004');
    await user.type(within(form).getByLabelText(/^Montant/), '30000');
    await user.type(within(form).getByLabelText(/Taux/), '2,64');
    const issued = within(form).getByLabelText(/Date de facture/);
    await user.clear(issued);
    await user.type(issued, '2027-01-04');
    await user.type(within(form).getByLabelText(/Échéance/), '2027-01-01');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(form).findByText('L’échéance ne peut pas être avant la date de facture.')).toBeTruthy();
    expect(api.sent('POST', '/supplier-invoices')).toHaveLength(0);

    const due = within(form).getByLabelText(/Échéance/);
    await user.clear(due);
    await user.type(due, '2027-02-04');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Facture enregistrée.')).toBeTruthy();
    expect(api.sent('POST', '/supplier-invoices')[0]?.body).toEqual({
      supplier_id: 'sup1',
      amount_minor: 3_000_000,
      currency: 'SAR',
      fx_rate: 2.64,
      issued_on: '2027-01-04',
      due_on: '2027-02-04',
      number: 'DAE-2027-004',
      label: null,
      departure_id: null,
      notes: null,
    });
  });

  it('shows no write action to a user who may only read', async () => {
    fakeServer({ 'GET /payables': { body: PAYABLES } });
    draw('/finance/payables', READER, PAYABLES_PAGE);
    await screen.findByRole('table', { name: 'Dettes par ancienneté' });
    expect(screen.queryByRole('button', { name: 'Payer un fournisseur' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nouvelle facture' })).toBeNull();
  });

  it('speaks Arabic', async () => {
    fakeServer({ 'GET /payables': { body: PAYABLES } });
    draw('/finance/payables', READER, PAYABLES_PAGE, 'ar');
    expect(await screen.findByRole('table', { name: 'الديون حسب الأقدمية' })).toBeTruthy();
    expect(said()).toContain('مستحقات الموردين');
  });
});

// ── /finance/pnl ──

const LINE = { bookings: 0, pax: 0, revenue_mad_minor: 0, costs_mad_minor: 0, expenses_mad_minor: 0, commissions_payable_mad_minor: 0, commissions_receivable_mad_minor: 0, gross_margin_mad_minor: 0, margin_mad_minor: 0, margin_bp: null };

const REPORT: ProfitReport = {
  from: '2027-01-01',
  to: '2027-12-31',
  group: 'departure',
  as_of: '2027-01-05',
  items: [
    { ...LINE, key: 'dep1', label: 'OMR-2702 · Omra février 2027', departure_id: 'dep1', kind: 'umrah', departs_on: '2027-02-10', bookings: 20, pax: 38, revenue_mad_minor: 68_400_000, costs_mad_minor: 55_000_000, expenses_mad_minor: 400_000, commissions_payable_mad_minor: 1_200_000, gross_margin_mad_minor: 13_000_000, margin_mad_minor: 11_800_000, margin_bp: 1725 },
    { ...LINE, key: 'free_files', label: null, departure_id: null, kind: null, departs_on: null, bookings: 3, pax: 5, revenue_mad_minor: 4_000_000, costs_mad_minor: 4_300_000, gross_margin_mad_minor: -300_000, margin_mad_minor: -300_000, margin_bp: -750 },
  ],
  totals: { ...LINE, bookings: 23, pax: 43, revenue_mad_minor: 72_400_000, costs_mad_minor: 59_300_000, expenses_mad_minor: 400_000, commissions_payable_mad_minor: 1_200_000, gross_margin_mad_minor: 12_700_000, margin_mad_minor: 11_500_000, margin_bp: 1588, vat_margin_rate_bp: 2000, vat_margin_estimate_mad_minor: 1_916_667 },
};

const PNL: DeparturePnl = {
  departure: { id: 'dep1', code: 'OMR-2702', title: 'Omra février 2027', kind: 'umrah', status: 'open', departs_on: '2027-02-10', returns_on: '2027-02-24', currency: 'MAD', capacity: 45, min_pax: 20 },
  as_of: '2027-01-05',
  pax_confirmed: 38,
  beds_confirmed: 38,
  bookings_confirmed: 20,
  bookings_cancelled_with_fee: 1,
  fill_rate_bp: 8444,
  revenue: { currency: 'MAD', fx_rate: 1, sales_minor: 68_000_000, cancellation_fees_minor: 400_000, total_minor: 68_400_000, sales_mad_minor: 68_000_000, cancellation_fees_mad_minor: 400_000, total_mad_minor: 68_400_000 },
  costs: {
    estimated_mad_minor: 56_000_000,
    actual_mad_minor: 30_000_000,
    effective_mad_minor: 55_000_000,
    by_kind: [
      { kind: 'flight', estimated_mad_minor: 31_000_000, actual_mad_minor: 30_000_000, effective_mad_minor: 30_000_000, source: 'actual' },
      { kind: 'hotel', estimated_mad_minor: 25_000_000, actual_mad_minor: 0, effective_mad_minor: 25_000_000, source: 'estimated' },
    ],
  },
  expenses_mad_minor: 400_000,
  commissions: { payable_minor: 1_200_000, receivable_minor: 0, payable_mad_minor: 1_200_000, receivable_mad_minor: 0 },
  gross_margin_mad_minor: 13_000_000,
  margin_mad_minor: 11_800_000,
  margin_bp: 1725,
  margin_per_pax_mad_minor: 310_526,
  break_even: { pax: 31, fixed_costs_mad_minor: 25_400_000, cancellation_fees_mad_minor: 400_000, average_price_mad_minor: 1_789_474, variable_cost_per_pax_mad_minor: 789_474, commission_per_pax_mad_minor: 31_579, contribution_per_pax_mad_minor: 968_421 },
  vat_margin_rate_bp: 2000,
  vat_margin_estimate_mad_minor: 1_966_667,
};

const PNL_PAGE = <Route path="/finance/pnl" element={<PnlPage />} />;

describe('/finance/pnl', () => {
  it('shows the profit of the period with its totals, and a loss in words', async () => {
    const api = fakeServer({ 'GET /reports/profit': { body: REPORT } });
    draw('/finance/pnl?from=2027-01-01&to=2027-12-31', READER, PNL_PAGE);
    const table = await screen.findByRole('table', { name: 'Rentabilité de la période' });
    const departure = within(table).getByText('OMR-2702 · Omra février 2027').closest('tr') as HTMLElement;
    expect(said(departure)).toContain('684 000 DH');
    expect(said(departure)).toContain('118 000 DH');
    expect(said(departure)).toContain('17,25 %');
    const free = within(table).getByText('Dossiers à la carte et prestations').closest('tr') as HTMLElement;
    expect(said(free)).toMatch(/-7,5 %/);
    expect(said()).toContain('TVA sur marge (estimation)');
    expect(api.calls[0]?.query.get('group')).toBe('departure');
  });

  it('groups by kind of sale on demand and refuses a period that ends before it starts', async () => {
    const api = fakeServer({
      'GET /reports/profit': (call) => ({ body: { ...REPORT, group: call.query.get('group'), items: [{ ...REPORT.items[0], key: 'umrah', label: null, departure_id: null, departs_on: null }] } }),
    });
    const user = userEvent.setup();
    draw('/finance/pnl?from=2027-01-01&to=2027-12-31', READER, PNL_PAGE);
    await screen.findByRole('table', { name: 'Rentabilité de la période' });
    await user.click(screen.getByRole('radio', { name: 'Type de vente' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('group=kind'));
    expect(await screen.findByText('Omra')).toBeTruthy();
    expect(api.calls.at(-1)?.query.get('group')).toBe('kind');

    const before = api.calls.length;
    const from = screen.getByLabelText(/^Du/);
    await user.clear(from);
    await user.type(from, '2028-01-01');
    expect(await screen.findByText('La date de début est après la date de fin.')).toBeTruthy();
    expect(api.calls.length).toBe(before);
  });

  it('opens the P&L of a departure from its line, with the break-even', async () => {
    fakeServer({ 'GET /reports/profit': { body: REPORT }, 'GET /departures/dep1/pnl': { body: PNL } });
    const user = userEvent.setup();
    draw('/finance/pnl', READER, PNL_PAGE);
    await user.click(await screen.findByText('OMR-2702 · Omra février 2027'));
    const drawer = await screen.findByRole('dialog', { name: 'OMR-2702 · Omra février 2027' });
    await waitFor(() => expect(said(drawer)).toContain('Point mort'));
    expect(said(drawer)).toContain('31 voyageurs');
    expect(said(drawer)).toContain('Atteint');
    expect(said(drawer)).toContain('Aérien · réel');
    expect(said(drawer)).toContain('Hébergement · budget');
    expect(within(drawer).getByRole('link', { name: 'Voir les coûts' }).getAttribute('href')).toBe('/finance/costs?departure_id=dep1');
    expect(screen.getByTestId('where').textContent).toContain('departure_id=dep1');
  });
});

// ── /finance/costs ──

const COSTS: DepartureCosts = {
  departure: { id: 'dep1', code: 'OMR-2702', title: 'Omra février 2027', status: 'open' },
  pax_confirmed: 38,
  items: [
    { id: 'c1', departure_id: 'dep1', supplier_id: null, kind: 'flight', label: 'Billets Casablanca–Djeddah', basis: 'per_pax', unit_cost_minor: 800_000, currency: 'MAD', fx_rate: 1, quantity: 36, total_mad_minor: 28_800_000, is_actual: false, notes: null, created_at: '2026-10-01T09:00:00.000Z', updated_at: '2026-10-01T09:00:00.000Z', supplier_name: null },
    { id: 'c2', departure_id: 'dep1', supplier_id: 'sup1', kind: 'hotel', label: 'Hôtel Médine 5 nuits', basis: 'fixed', unit_cost_minor: 3_000_000, currency: 'SAR', fx_rate: 2.65, quantity: 1, total_mad_minor: 7_950_000, is_actual: true, notes: null, created_at: '2026-11-02T09:00:00.000Z', updated_at: '2026-11-02T09:00:00.000Z', supplier_name: 'Hôtel Dar Al Eiman Essai' },
  ],
  totals: {
    estimated_mad_minor: 28_800_000,
    actual_mad_minor: 7_950_000,
    effective_mad_minor: 36_750_000,
    by_kind: [
      { kind: 'flight', estimated_mad_minor: 28_800_000, actual_mad_minor: 0, effective_mad_minor: 28_800_000, source: 'estimated' },
      { kind: 'hotel', estimated_mad_minor: 0, actual_mad_minor: 7_950_000, effective_mad_minor: 7_950_000, source: 'actual' },
    ],
  },
};

const MARGIN: BookingMargin = {
  booking: { id: 'bk7', ref: 'D-2027-00107', kind: 'alacarte', status: 'confirmed', currency: 'MAD', travel_start: '2027-03-01', total_minor: 1_500_000, discount_minor: 0, cancellation_fee_minor: 0 },
  fx_rate: 1,
  lines: [
    { id: 'l1', kind: 'hotel', label: 'Riad à Fès 3 nuits', status: 'confirmed', quantity: 1, total_minor: 1_500_000, cost_minor: 1_100_000, cost_currency: 'MAD', fx_rate: 1, cost_mad_minor: 1_100_000, supplier_id: null, supplier_name: null, sale_mad_minor: 1_500_000, margin_mad_minor: 400_000 },
  ],
  sale_minor: 1_500_000,
  penalties_minor: 0,
  discount_minor: 0,
  revenue_mad_minor: 1_500_000,
  cost_mad_minor: 1_100_000,
  commissions: { payable_minor: 0, receivable_minor: 0, payable_mad_minor: 0, receivable_mad_minor: 0 },
  gross_margin_mad_minor: 400_000,
  margin_mad_minor: 400_000,
  margin_bp: 2667,
  vat_margin_rate_bp: 2000,
  vat_margin_estimate_mad_minor: 66_667,
};

const COSTS_PAGE = <Route path="/finance/costs" element={<CostsPage />} />;

describe('/finance/costs', () => {
  it('shows budget and actual per kind and the lines of a departure', async () => {
    fakeServer({ 'GET /departures/dep1/costs': { body: COSTS } });
    draw('/finance/costs?departure_id=dep1', ACCOUNTANT, COSTS_PAGE);
    const kinds = await screen.findByRole('table', { name: 'Par nature de coût' });
    const hotel = within(kinds).getByText('Hébergement').closest('tr') as HTMLElement;
    expect(said(hotel)).toContain('79 500 DH');
    expect(said(hotel)).toContain('Réel');
    const lines = screen.getByRole('table', { name: 'Lignes de coût' });
    expect(said(lines)).toContain('Billets Casablanca–Djeddah');
    expect(said(lines)).toContain('30 000,00 SAR');
    expect(said(lines)).toContain('1 SAR = 2,6500 DH');
    expect(said()).toContain('367 500 DH');
  });

  it('adds a cost line, checking the quantity first, and brings per-traveller budget lines back to the confirmed travellers', async () => {
    const api = fakeServer({
      'GET /departures/dep1/costs': { body: COSTS },
      'POST /departures/dep1/costs': { body: { ...COSTS.items[0], id: 'c3' } },
      'POST /departures/dep1/costs/recompute': { body: { ...COSTS, updated: 1 } },
    });
    const user = userEvent.setup();
    draw('/finance/costs?departure_id=dep1', ACCOUNTANT, COSTS_PAGE);
    await user.click(await screen.findByRole('button', { name: 'Ajouter un coût' }));
    const form = await screen.findByRole('dialog', { name: 'Ajouter un coût' });
    await user.selectOptions(within(form).getByLabelText(/Nature du coût/), 'visa');
    await user.type(within(form).getByLabelText(/Libellé/), 'Visas Omra');
    await user.click(within(form).getByRole('radio', { name: 'Par voyageur' }));
    expect(said(form)).toContain('Vide : les 38 voyageurs confirmés.');
    await user.type(within(form).getByLabelText(/Coût unitaire/), '450');
    await user.type(within(form).getByLabelText(/Quantité/), '2,555');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(form).findByText('Saisissez une quantité positive, avec 2 décimales au plus.')).toBeTruthy();
    expect(api.sent('POST', '/departures/dep1/costs')).toHaveLength(0);

    await user.clear(within(form).getByLabelText(/Quantité/));
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Coût ajouté.')).toBeTruthy();
    expect(api.sent('POST', '/departures/dep1/costs')[0]?.body).toEqual({ kind: 'visa', label: 'Visas Omra', basis: 'per_pax', unit_cost_minor: 45_000, currency: 'MAD', supplier_id: null, is_actual: false, notes: null });

    await user.click(screen.getByRole('button', { name: 'Recalculer par voyageur' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Recalculer les lignes par voyageur ?' });
    await user.click(within(confirm).getByRole('button', { name: 'Recalculer par voyageur' }));
    expect(await screen.findByText('1 ligne recalculée.')).toBeTruthy();
    expect(api.sent('POST', '/departures/dep1/costs/recompute')).toHaveLength(1);
  });

  it('shows the margin of a file sold line by line, and a seat of a departure in words', async () => {
    fakeServer({
      'GET /bookings/bk7/margin': { body: MARGIN },
      'GET /bookings/bk8/margin': rule('not_a_free_file', 'A seat on a departure has no margin of its own', { kind: 'umrah', departure_id: 'dep1' }),
    });
    draw('/finance/costs?booking_id=bk7', ACCOUNTANT, COSTS_PAGE);
    const lines = await screen.findByRole('table', { name: 'Lignes du dossier' });
    expect(said(lines)).toContain('Riad à Fès 3 nuits');
    expect(said(lines)).toContain('4 000,00 DH');
    expect(said()).toContain('26,67 % du chiffre d’affaires');
    cleanup();

    draw('/finance/costs?booking_id=bk8', ACCOUNTANT, COSTS_PAGE);
    expect(await screen.findByText('Ce dossier est une place sur un départ : consultez la rentabilité de son départ.')).toBeTruthy();
  });
});

// ── /finance/fx ──

const RATE = { id: 'fx1', currency: 'SAR', rate_to_mad: 2.65, valid_on: '2027-01-02', source: 'Banque Essai', created_at: '2027-01-02T08:00:00.000Z' };

const FX_PAGE = <Route path="/finance/fx" element={<FxPage />} />;

function fxServer(extra: Record<string, Answer> = {}) {
  return fakeServer({
    'GET /fx-rates': { body: { items: [RATE], total: 1 } },
    'GET /fx-rates/latest': (call) =>
      call.query.get('currency') === 'SAR'
        ? { body: { ...RATE, on: '2027-01-05' } }
        : { status: 404, body: { error: { code: 'not_found', message: 'Exchange rate not found' } } },
    ...extra,
  });
}

describe('/finance/fx', () => {
  it('shows the rates in force, says when none is recorded, and lists the history', async () => {
    fxServer();
    draw('/finance/fx', READER, FX_PAGE);
    const table = await screen.findByRole('table', { name: 'Historique des taux' });
    expect(said(table)).toContain('1 SAR = 2,6500 DH');
    expect(said(table)).toContain('Banque Essai');
    await waitFor(() => expect(screen.getAllByText('Aucun taux')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Enregistrer un taux' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Supprimer ce taux/ })).toBeNull();
  });

  it('records a rate after checking it, and refuses the dirham', async () => {
    const api = fxServer({ 'POST /fx-rates': { body: { ...RATE, id: 'fx2', currency: 'EUR', rate_to_mad: 10.85 } } });
    const user = userEvent.setup();
    draw('/finance/fx', ACCOUNTANT, FX_PAGE);
    await user.click(await screen.findByRole('button', { name: 'Enregistrer un taux' }));
    const form = await screen.findByRole('dialog', { name: 'Enregistrer un taux' });
    const currency = within(form).getByLabelText(/Devise/);
    await user.clear(currency);
    await user.type(currency, 'mad');
    await user.type(within(form).getByLabelText(/Taux/), '-3');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(form).findByText('Le dirham n’a pas de taux de change : il vaut toujours 1.')).toBeTruthy();
    expect(within(form).getByText('Ce taux n’est pas valide (nombre positif, 8 décimales au plus).')).toBeTruthy();
    expect(api.sent('POST', '/fx-rates')).toHaveLength(0);

    await user.clear(currency);
    await user.type(currency, 'eur');
    const rate = within(form).getByLabelText(/Taux/);
    await user.clear(rate);
    await user.type(rate, '10,85');
    await user.type(within(form).getByLabelText(/Source/), 'Bank Al-Maghrib');
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Taux enregistré.')).toBeTruthy();
    expect(api.sent('POST', '/fx-rates')[0]?.body).toMatchObject({ currency: 'EUR', rate_to_mad: 10.85, source: 'Bank Al-Maghrib' });
  });

  it('deletes a rate once confirmed', async () => {
    const api = fxServer({ 'DELETE /fx-rates/fx1': { body: { ok: true } } });
    const user = userEvent.setup();
    draw('/finance/fx', ACCOUNTANT, FX_PAGE);
    await user.click(await screen.findByRole('button', { name: 'Supprimer ce taux SAR' }));
    const confirm = await screen.findByRole('alertdialog', { name: /Supprimer le taux SAR du/ });
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('Taux supprimé.')).toBeTruthy();
    expect(api.sent('DELETE', '/fx-rates/fx1')).toHaveLength(1);
  });
});
