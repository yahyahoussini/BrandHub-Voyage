// @vitest-environment jsdom
// The settings pages for users, roles and the journal, drawn inside the shell's providers against a made-up server that
// answers with the shapes of apps/server/src/modules/settings. The agency and its people are invented.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type Me } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import settings from '../src/modules/settings';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

// --- A made-up server ----------------------------------------------------------------------------------------------------

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}

const refuse = (status: number, code: string, message: string, details?: unknown) => new Reply(status, { error: { code, message, details } });

type Route = unknown | ((call: Call) => unknown);

function serve(routes: Record<string, Route>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/api/, '');
    const call: Call = { method, path, query: url.searchParams, body: typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? null) };
    calls.push(call);
    const route = routes[`${method} ${path}`];
    const answer = route === undefined ? refuse(404, 'not_found', `Nothing answers ${method} ${path}`) : typeof route === 'function' ? (route as (call: Call) => unknown)(call) : route;
    const reply = answer instanceof Reply ? answer : new Reply(200, answer);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  });
  return calls;
}

const sent = (calls: Call[], method: string, path: string): Call[] => calls.filter((call) => call.method === method && call.path === path);

// --- The page around the module's routes --------------------------------------------------------------------------------

function me(permissions: Permission[]): Me {
  return {
    user: { id: 'u-karim', email: 'karim.alaoui@example.test', full_name: 'Karim Alaoui', locale: 'fr', branch_id: 'b-rab', must_change_password: false },
    agency: { id: 'a1', slug: 'safar-essai', trade_name: 'Safar Essai Voyages', legal_name: 'Safar Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
    permissions,
    branch_ids: null,
    branches: [{ id: 'b-rab', code: 'RAB', name: 'Rabat Agdal', city: 'Rabat', is_head_office: true, is_active: true }],
    server_time: '2027-01-05T10:00:00.000Z',
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

const DICTIONARIES = [SHELL_DICTIONARY, ...(settings.i18n ? [settings.i18n] : [])];

function open(path: string, permissions: Permission[], lang: Lang = 'fr') {
  const router = createMemoryRouter([...guardRoutes(settings.routes ?? []), { path: '*', element: <p>AUTRE PAGE</p> }], { initialEntries: [path] });
  const nothing = async () => undefined;
  const auth: AuthContextValue = { state: { status: 'signed_in', me: me(permissions) }, signIn: nothing, signOut: nothing, refresh: nothing, updateUser: () => undefined };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={DICTIONARIES}>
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

const OWNER: Permission[] = ['settings.manage', 'users.manage', 'audit.read'];

// --- Records -------------------------------------------------------------------------------------------------------------

const list = <T,>(items: T[], total = items.length) => ({ items, total });

const STAMP = { created_at: '2026-09-01T09:00:00.000Z', updated_at: '2026-12-01T09:00:00.000Z' };

const RABAT = { id: 'b-rab', agency_id: 'a1', code: 'RAB', name: 'Rabat Agdal', city: 'Rabat', address: null, phone: null, is_head_office: true, is_active: true, active_user_count: 2, ...STAMP };
const FES = { ...RABAT, id: 'b-fes', code: 'FES', name: 'Fès Centre', city: 'Fès', is_head_office: false, active_user_count: 1 };

const OWNER_ROLE = { id: 'r-owner', agency_id: 'a1', code: 'owner', name: 'Propriétaire', name_ar: 'المالك', name_en: 'Owner', permissions: ['settings.manage', 'users.manage', 'audit.read'], is_system: true, user_count: 1, ...STAMP };
const AGENT_ROLE = { id: 'r-agent', agency_id: 'a1', code: 'sales_agent', name: 'Agent commercial', name_ar: 'وكيل تجاري', name_en: 'Sales agent', permissions: ['crm.read', 'crm.write', 'bookings.read'], is_system: true, user_count: 1, ...STAMP };
const GUIDE_ROLE = { id: 'r-guide', agency_id: 'a1', code: 'guide_omra', name: 'Guide Omra', name_ar: null, name_en: null, permissions: ['departures.read'], is_system: false, user_count: 0, ...STAMP };
const ROLES = { items: [OWNER_ROLE, AGENT_ROLE, GUIDE_ROLE], total: 3 };

const KARIM = {
  id: 'u-karim',
  agency_id: 'a1',
  branch_id: 'b-rab',
  email: 'karim.alaoui@example.test',
  full_name: 'Karim Alaoui',
  phone: null,
  locale: 'fr',
  is_active: true,
  must_change_password: false,
  failed_logins: 0,
  locked_until: null,
  last_login_at: '2027-01-05T08:30:00.000Z',
  roles: [{ role_id: 'r-owner', code: 'owner', name: 'Propriétaire', is_system: true, branch_id: null }],
  active_session_count: 1,
  ...STAMP,
};

const NADIA = {
  ...KARIM,
  id: 'u-nadia',
  branch_id: 'b-fes',
  email: 'nadia.tazi@example.test',
  full_name: 'Nadia Tazi',
  last_login_at: null,
  must_change_password: true,
  roles: [{ role_id: 'r-agent', code: 'sales_agent', name: 'Agent commercial', is_system: true, branch_id: 'b-fes' }],
  active_session_count: 2,
};

const BASE = { 'GET /branches': { items: [RABAT, FES], total: 2 }, 'GET /roles': ROLES };

// --- /settings/users -----------------------------------------------------------------------------------------------------

describe('/settings/users', () => {
  it('lists the users with their roles, branches and state, and filters by role', async () => {
    const calls = serve({ ...BASE, 'GET /users': (call: Call) => (call.query.get('role_id') === 'r-agent' ? list([NADIA]) : list([KARIM, NADIA])) });
    const { user, router } = open('/settings/users', OWNER);

    expect(await screen.findByText('Nadia Tazi')).toBeTruthy();
    expect(screen.getByText('2 utilisateurs')).toBeTruthy();
    expect(screen.getByText('Vous')).toBeTruthy();
    expect(await screen.findByText('Agent commercial · Fès Centre')).toBeTruthy();
    expect(screen.getByText('Mot de passe à changer')).toBeTruthy();
    expect(screen.getByText('Jamais')).toBeTruthy();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Rôle' }), 'r-agent');
    await waitFor(() => expect(screen.queryByText('Karim Alaoui')).toBeNull());
    expect(router.state.location.search).toBe('?role_id=r-agent');
    expect(sent(calls, 'GET', '/users').at(-1)?.query.get('role_id')).toBe('r-agent');
  });

  it('invites a user: checks the form, sends the roles, then shows the one-time password once', async () => {
    const calls = serve({
      ...BASE,
      'GET /users': list([KARIM]),
      'POST /users': (call: Call) => ({ ...NADIA, ...(call.body as object), id: 'u-new', temporary_password: 'Tmp-7Q4k-Zp2w' }),
    });
    const { user } = open('/settings/users', OWNER);

    await user.click(await screen.findByRole('button', { name: 'Inviter un utilisateur' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/^E-mail/), 'pas-une-adresse');
    await user.click(dialog.getByRole('button', { name: 'Ajouter un rôle' }));
    await user.click(dialog.getByRole('button', { name: 'Inviter un utilisateur' }));
    expect(dialog.getByText('Saisissez le nom complet (2 à 120 caractères).')).toBeTruthy();
    expect(dialog.getAllByText('Ce champ est obligatoire').length).toBe(1);
    expect(sent(calls, 'POST', '/users')).toHaveLength(0);

    await user.clear(dialog.getByLabelText(/^E-mail/));
    await user.type(dialog.getByLabelText(/^E-mail/), 'Youssef.Berrada@example.test');
    await user.type(dialog.getByLabelText(/^Nom complet/), 'Youssef Berrada');
    await user.selectOptions(dialog.getByLabelText(/^Rôle(?!s)/), 'r-agent');
    await user.selectOptions(dialog.getByLabelText(/^Vaut pour/), 'b-fes');
    await user.click(dialog.getByRole('button', { name: 'Inviter un utilisateur' }));

    await waitFor(() => expect(sent(calls, 'POST', '/users')).toHaveLength(1));
    const call = sent(calls, 'POST', '/users')[0]!;
    expect(call.body).toEqual({ email: 'youssef.berrada@example.test', full_name: 'Youssef Berrada', phone: null, locale: 'fr', branch_id: null, roles: [{ role_id: 'r-agent', branch_id: 'b-fes' }] });
    const shown = within(await screen.findByRole('dialog', { name: 'Mot de passe provisoire de Youssef Berrada' }));
    expect(shown.getByText('Tmp-7Q4k-Zp2w')).toBeTruthy();
    await user.click(shown.getByRole('button', { name: 'Fermer' }));
    await waitFor(() => expect(screen.queryByText('Tmp-7Q4k-Zp2w')).toBeNull());
  });

  it('says what the plan allows when it refuses one more user, and keeps the form open', async () => {
    const calls = serve({
      ...BASE,
      'GET /users': list([KARIM]),
      'POST /users': refuse(422, 'plan_user_limit', 'The plan allows 3 active users and the agency has 3.', { limit: 3, used: 3, plan_name: 'Essentiel' }),
    });
    const { user } = open('/settings/users', OWNER);

    await user.click(await screen.findByRole('button', { name: 'Inviter un utilisateur' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/^E-mail/), 'youssef.berrada@example.test');
    await user.type(dialog.getByLabelText(/^Nom complet/), 'Youssef Berrada');
    await user.click(dialog.getByRole('button', { name: 'Inviter un utilisateur' }));

    await waitFor(() => expect(sent(calls, 'POST', '/users')).toHaveLength(1));
    expect(await dialog.findByText('Votre formule Essentiel permet 3 utilisateurs actifs et vous en avez 3. Désactivez un compte ou contactez BrandHub pour changer de formule.')).toBeTruthy();
    expect((dialog.getByLabelText(/^Nom complet/) as HTMLInputElement).value).toBe('Youssef Berrada');
  });

  it('keeps the owner role for every branch and words the refusal of the server', async () => {
    const calls = serve({ ...BASE, 'GET /users': list([KARIM, NADIA]), 'PUT /users/u-nadia/roles': refuse(422, 'role_beyond_own_rights', 'Beyond your rights', { missing: ['finance.read'] }) });
    const { user } = open('/settings/users', OWNER);

    await user.click(await screen.findByRole('button', { name: 'Actions pour Nadia Tazi' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rôles et succursales' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Ajouter un rôle' }));
    const roleBoxes = dialog.getAllByLabelText(/^Rôle/);
    await user.selectOptions(roleBoxes[1]!, 'r-owner');
    expect((dialog.getAllByLabelText(/^Vaut pour/)[1] as HTMLSelectElement).disabled).toBe(true);
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent(calls, 'PUT', '/users/u-nadia/roles')).toHaveLength(1));
    expect(sent(calls, 'PUT', '/users/u-nadia/roles')[0]?.body).toEqual({ roles: [{ role_id: 'r-agent', branch_id: 'b-fes' }, { role_id: 'r-owner', branch_id: null }] });
    expect(await dialog.findByText("Ce rôle contient des droits que vous n'avez pas vous-même.")).toBeTruthy();
  });

  it('changes the address a user signs in with: checks it, sends only what changed, and words what the server refuses', async () => {
    let answer: (call: Call) => unknown = () => refuse(409, 'duplicate', 'This e-mail address already signs in to an account', { field: 'email' });
    const calls = serve({ ...BASE, 'GET /users': list([KARIM, NADIA]), 'PATCH /users/u-nadia': (call: Call) => answer(call) });
    const { user } = open('/settings/users', OWNER);
    const patches = () => sent(calls, 'PATCH', '/users/u-nadia');

    await user.click(await screen.findByRole('button', { name: 'Actions pour Nadia Tazi' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier le profil' }));
    const dialog = within(await screen.findByRole('dialog'));
    const email = dialog.getByLabelText(/^E-mail/) as HTMLInputElement;
    expect(email.value).toBe('nadia.tazi@example.test');
    expect(dialog.getByText(/La personne se connecte avec cette adresse/)).toBeTruthy();

    // Checked before anything is sent.
    await user.clear(email);
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    expect(dialog.getByText('Ce champ est obligatoire')).toBeTruthy();
    await user.type(email, 'pas-une-adresse');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    expect(dialog.getByText('Adresse e-mail non valide')).toBeTruthy();
    expect(patches()).toHaveLength(0);

    // An address another account signs in with: said under the field, the form stays open.
    await user.clear(email);
    await user.type(email, 'Karim.Alaoui@example.test');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]?.body).toEqual({ email: 'karim.alaoui@example.test' });
    expect(await dialog.findByText('Cette adresse e-mail est déjà utilisée par un compte.')).toBeTruthy();

    // Someone who holds more rights than the caller is not re-addressed.
    answer = () => refuse(422, 'user_outranks_you', 'This user holds rights you do not have. Ask an owner.', { missing: ['finance.write'] });
    await user.clear(email);
    await user.type(email, 'n.tazi@example.test');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    expect(await dialog.findByText("Cet utilisateur détient des droits que vous n'avez pas. Adressez-vous à un propriétaire.")).toBeTruthy();

    // Accepted: the address goes with the other field that changed, and nothing else.
    answer = (call) => ({ ...NADIA, ...(call.body as object) });
    await user.type(dialog.getByLabelText(/^Téléphone/), '0661000042');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches().at(-1)?.body).toEqual({ email: 'n.tazi@example.test', phone: '0661000042' });
    expect(await screen.findByText('Modifications enregistrées')).toBeTruthy();
  });

  it('sends nothing when the profile is saved as it was', async () => {
    const calls = serve({ ...BASE, 'GET /users': list([KARIM, NADIA]) });
    const { user } = open('/settings/users', OWNER);

    await user.click(await screen.findByRole('button', { name: 'Actions pour Nadia Tazi' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Modifier le profil' }));
    const dialog = within(await screen.findByRole('dialog'));
    // The same address in other letters is the same address.
    await user.clear(dialog.getByLabelText(/^E-mail/));
    await user.type(dialog.getByLabelText(/^E-mail/), 'Nadia.Tazi@Example.test');
    await user.click(dialog.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(calls, 'PATCH', '/users/u-nadia')).toHaveLength(0);
  });

  it('resets a password after asking, and offers no reset nor deactivation of one’s own account', async () => {
    const calls = serve({ ...BASE, 'GET /users': list([KARIM, NADIA]), 'POST /users/u-nadia/reset-password': { ok: true, id: 'u-nadia', email: NADIA.email, temporary_password: 'Tmp-9Xy2-Lm4n', sessions_revoked: 2 } });
    const { user } = open('/settings/users', OWNER);

    await user.click(await screen.findByRole('button', { name: 'Actions pour Karim Alaoui' }));
    expect(screen.queryByRole('menuitem', { name: 'Réinitialiser le mot de passe' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Désactiver le compte' })).toBeNull();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Actions pour Nadia Tazi' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Réinitialiser le mot de passe' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Réinitialiser le mot de passe' }));
    expect(await screen.findByText('Tmp-9Xy2-Lm4n')).toBeTruthy();
    expect(sent(calls, 'POST', '/users/u-nadia/reset-password')).toHaveLength(1);
  });

  it('is refused to a user without the right to manage users', async () => {
    serve({ ...BASE, 'GET /users': list([KARIM]) });
    open('/settings/users', ['settings.manage']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
  });

  it('is written in Arabic', async () => {
    serve({ ...BASE, 'GET /users': list([KARIM]) });
    open('/settings/users', OWNER, 'ar');
    expect(await screen.findByRole('heading', { name: 'المستخدمون' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'دعوة مستخدم' })).toBeTruthy();
  });
});

// --- /settings/roles -----------------------------------------------------------------------------------------------------

const GROUPS = {
  groups: [
    {
      id: 'crm',
      label: { fr: 'Clients', ar: 'الزبناء', en: 'Customers' },
      permissions: [
        { code: 'crm.read', label: { fr: 'Voir les clients', ar: 'عرض الزبناء', en: 'See customers' } },
        { code: 'crm.write', label: { fr: 'Modifier les clients', ar: 'تعديل الزبناء', en: 'Change customers' } },
      ],
    },
    {
      id: 'finance',
      label: { fr: 'Finance', ar: 'المالية', en: 'Finance' },
      permissions: [{ code: 'finance.read', label: { fr: 'Voir la finance', ar: 'عرض المالية', en: 'See finance' } }],
    },
  ],
};

const ROLES_BASE = { 'GET /roles': ROLES, 'GET /permissions': GROUPS };
const MANAGER: Permission[] = ['settings.manage', 'users.manage', 'crm.read', 'crm.write'];

describe('/settings/roles', () => {
  it('lists the roles, shows the rights of a standard one and duplicates it', async () => {
    serve(ROLES_BASE);
    const { user } = open('/settings/roles', MANAGER);

    expect(await screen.findByText('Agent commercial')).toBeTruthy();
    expect(screen.getByText('3 rôles')).toBeTruthy();
    expect(screen.getAllByText('Standard').length).toBe(2);
    expect(screen.getByText('Propre à l’agence')).toBeTruthy();

    await user.click(screen.getByText('Agent commercial'));
    const view = within(await screen.findByRole('dialog', { name: 'Agent commercial' }));
    expect(view.getByText(/il ne peut pas être modifié/)).toBeTruthy();
    expect(view.getAllByLabelText('Accordé').length).toBe(2);
    expect(view.getAllByLabelText('Non accordé').length).toBe(1);
    await user.click(view.getByRole('button', { name: 'Dupliquer' }));

    const form = within(await screen.findByRole('dialog', { name: 'Nouveau rôle' }));
    expect((form.getByLabelText(/^Nom en français/) as HTMLInputElement).value).toBe('Copie de Agent commercial');
    expect((form.getByRole('checkbox', { name: 'Voir les clients' }) as HTMLInputElement).checked).toBe(true);
  });

  it('creates a role: checks the code, gives only rights the user holds, and sends them in order', async () => {
    const calls = serve({ ...ROLES_BASE, 'POST /roles': (call: Call) => ({ ...GUIDE_ROLE, ...(call.body as object), id: 'r-new' }) });
    const { user } = open('/settings/roles', MANAGER);

    await user.click(await screen.findByRole('button', { name: 'Nouveau rôle' }));
    const form = within(await screen.findByRole('dialog', { name: 'Nouveau rôle' }));
    await user.type(form.getByLabelText(/^Nom en français/), 'Accueil Fès');
    await user.type(form.getByLabelText(/^Code/), '9accueil');
    expect((form.getByRole('checkbox', { name: /^Voir la finance/ }) as HTMLInputElement).disabled).toBe(true);
    await user.click(form.getByRole('checkbox', { name: 'Modifier les clients' }));
    await user.click(form.getByRole('checkbox', { name: 'Voir les clients' }));
    await user.click(form.getByRole('button', { name: 'Enregistrer' }));
    expect(form.getByText(/De 2 à 40 caractères/)).toBeTruthy();
    expect(sent(calls, 'POST', '/roles')).toHaveLength(0);

    await user.clear(form.getByLabelText(/^Code/));
    await user.type(form.getByLabelText(/^Code/), 'accueil_fes');
    await user.click(form.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'POST', '/roles')).toHaveLength(1));
    expect(sent(calls, 'POST', '/roles')[0]?.body).toEqual({ code: 'accueil_fes', name: 'Accueil Fès', name_ar: null, name_en: null, permissions: ['crm.read', 'crm.write'] });
  });

  it('says why a role still held cannot be deleted', async () => {
    const calls = serve({ ...ROLES_BASE, 'DELETE /roles/r-guide': refuse(422, 'role_in_use', 'Still held', { user_count: 2 }) });
    const { user } = open('/settings/roles', MANAGER);

    await user.click(await screen.findByRole('button', { name: 'Actions pour Guide Omra' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Supprimer le rôle' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer le rôle' }));
    expect(await screen.findByText("Des utilisateurs détiennent encore ce rôle. Retirez-le-leur d'abord.")).toBeTruthy();
    expect(sent(calls, 'DELETE', '/roles/r-guide')).toHaveLength(1);
  });

  it('only shows the roles to a user who manages users without managing the agency', async () => {
    serve(ROLES_BASE);
    open('/settings/roles', ['users.manage']);
    expect(await screen.findByText('Guide Omra')).toBeTruthy();
    expect(screen.getByText(/Seul un utilisateur qui gère l’agence/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouveau rôle' })).toBeNull();
  });
});

// --- /settings/journal ---------------------------------------------------------------------------------------------------

const LINE = {
  id: 'l-1',
  at: '2027-01-04T15:20:00.000Z',
  user_id: 'u-nadia',
  user_name: 'Nadia Tazi',
  action: 'booking.confirmed',
  action_label: { fr: 'Dossier confirmé', ar: 'تأكيد ملف حجز', en: 'Booking confirmed' },
  entity_type: 'booking',
  entity_id: 'bk-0001',
  summary: 'Dossier OM-0042 confirmé',
  detail: { deposit_minor: 500000 },
  ip: '192.0.2.10',
};
// A line an older version wrote: the server has no wording for its action any more, the screen falls back on its area.
const SYSTEM_LINE = { ...LINE, id: 'l-2', user_id: null, user_name: null, action: 'supplier_contract.imported', action_label: null, entity_type: 'supplier_contract', summary: 'Contrat NSK-1448 mis à jour', detail: {} };
const ACTIONS = list([
  { action: 'booking.cancelled', label: { fr: 'Dossier annulé', ar: 'إلغاء ملف حجز', en: 'Booking cancelled' } },
  { action: 'booking.confirmed', label: { fr: 'Dossier confirmé', ar: 'تأكيد ملف حجز', en: 'Booking confirmed' } },
  { action: 'user.created', label: { fr: 'Utilisateur créé', ar: 'إنشاء مستخدم', en: 'User created' } },
]);
const DIRECTORY = { items: [{ id: 'u-karim', full_name: 'Karim Alaoui', branch_id: 'b-rab', is_active: true }, { id: 'u-old', full_name: 'Omar Chraibi', branch_id: null, is_active: false }], total: 2 };

describe('/settings/journal', () => {
  it('lists who did what in plain words, filters by area, action and period, and opens a line in full', async () => {
    const calls = serve({ 'GET /audit-log': list([LINE, SYSTEM_LINE], 2), 'GET /audit-log/actions': ACTIONS, 'GET /users/directory': DIRECTORY });
    const { user, router } = open('/settings/journal', OWNER);

    expect(await screen.findByText('Dossier OM-0042 confirmé')).toBeTruthy();
    expect(screen.getByText('2 lignes')).toBeTruthy();
    expect(screen.getByText('Le système')).toBeTruthy();
    // The action as the server words it, its code beneath; a line with no wording keeps the name of its area.
    const table = within(screen.getByRole('table'));
    expect(table.getByText('Dossier confirmé')).toBeTruthy();
    expect(table.getByText('booking.confirmed')).toBeTruthy();
    expect(table.getByText('Contrats fournisseurs')).toBeTruthy();
    expect(table.getByText('supplier_contract.imported')).toBeTruthy();
    expect(await screen.findByRole('option', { name: 'Omar Chraibi (désactivé)' })).toBeTruthy();
    // No area chosen: no list of actions to choose from.
    expect(screen.queryByLabelText('Action')).toBeNull();

    await user.selectOptions(screen.getByLabelText('Domaine'), 'booking');
    await waitFor(() => expect(sent(calls, 'GET', '/audit-log').at(-1)?.query.get('action')).toBe('booking.'));
    // The actions of that area only.
    const action = await screen.findByLabelText('Action');
    expect(within(action).getAllByRole('option').map((option) => option.textContent)).toEqual(['Toutes les actions', 'Dossier annulé', 'Dossier confirmé']);
    await user.selectOptions(action, 'booking.confirmed');
    await waitFor(() => expect(sent(calls, 'GET', '/audit-log').at(-1)?.query.get('action')).toBe('booking.confirmed'));
    expect((screen.getByLabelText('Domaine') as HTMLSelectElement).value).toBe('booking');
    expect(router.state.location.search).toBe('?action=booking.confirmed');
    // Back to the whole area: that answer is still fresh, so the address says it, not a new request.
    await user.selectOptions(screen.getByLabelText('Action'), 'Toutes les actions');
    await waitFor(() => expect(router.state.location.search).toBe('?action=booking.'));

    await user.type(screen.getByLabelText('Du'), '2027-01-01');
    await waitFor(() => expect(sent(calls, 'GET', '/audit-log').at(-1)?.query.get('from')).toBe('2027-01-01'));
    expect(router.state.location.search).toBe('?action=booking.&from=2027-01-01');

    await user.click(screen.getByText('Dossier OM-0042 confirmé'));
    const detail = within(await screen.findByRole('dialog', { name: 'Ligne du journal' }));
    expect(detail.getByText('Dossier confirmé')).toBeTruthy();
    expect(detail.getByText('booking.confirmed')).toBeTruthy();
    expect(detail.getByText('192.0.2.10')).toBeTruthy();
    expect(detail.getByText(/"deposit_minor": 500000/)).toBeTruthy();
  });

  it('words the actions in the reader’s language, and still lists the lines when the list of actions cannot be read', async () => {
    serve({ 'GET /audit-log': list([LINE]), 'GET /audit-log/actions': ACTIONS, 'GET /users/directory': DIRECTORY });
    open('/settings/journal?action=booking.confirmed', OWNER, 'ar');
    expect(await within(await screen.findByRole('table')).findByText('تأكيد ملف حجز')).toBeTruthy();
    const action = (await screen.findByLabelText('العملية')) as HTMLSelectElement;
    expect(action.value).toBe('booking.confirmed');
    expect(within(action).getByRole('option', { name: 'إلغاء ملف حجز' })).toBeTruthy();
    cleanup();

    // An older server: it neither words the lines nor answers the list of actions.
    const { action_label: _wording, ...bare } = LINE;
    serve({ 'GET /audit-log': list([bare]), 'GET /users/directory': DIRECTORY });
    open('/settings/journal?action=booking.confirmed', OWNER, 'en');
    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('Bookings')).toBeTruthy();
    expect(table.getByText('booking.confirmed')).toBeTruthy();
    expect((screen.getByLabelText('Area') as HTMLSelectElement).value).toBe('booking');
    expect(screen.queryByLabelText('Action')).toBeNull();
  });

  it('shows the lines of one record from the address and lets go of it', async () => {
    const calls = serve({ 'GET /audit-log': list([LINE]), 'GET /users/directory': DIRECTORY });
    const { user } = open('/settings/journal?entity_type=booking&entity_id=bk-0001', ['audit.read']);

    expect(await screen.findByText('Lignes d’une seule fiche')).toBeTruthy();
    expect(sent(calls, 'GET', '/audit-log')[0]?.query.get('entity_id')).toBe('bk-0001');
    await user.click(screen.getByRole('button', { name: 'Voir toutes les fiches' }));
    await waitFor(() => expect(sent(calls, 'GET', '/audit-log').at(-1)?.query.get('entity_id')).toBeNull());
  });

  it('says when the journal is empty, and is refused without the right to read it', async () => {
    serve({ 'GET /audit-log': list([]), 'GET /users/directory': DIRECTORY });
    open('/settings/journal', OWNER);
    expect(await screen.findByText('Le journal est vide')).toBeTruthy();
    cleanup();

    serve({ 'GET /audit-log': list([]) });
    open('/settings/journal', ['settings.manage', 'users.manage']);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
  });
});
