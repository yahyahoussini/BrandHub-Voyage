// @vitest-environment jsdom
// The passport strip typed on a customer's form and papers or read from a photo, and the traveller's identity photo,
// drawn in a browser-like page against a made-up server. The browser's own image work (decoding, canvas, JPEG) is
// replaced: jsdom has none. The strip reader itself is the real one, given the drawn test pictures of
// test/fixtures/strip. People, numbers and passports are invented.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENCY_SETTINGS, type Permission } from '@voyage/shared';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { AuthContext, type AuthContextValue, type Me } from '../src/core/auth';
import { guardRoutes } from '../src/core/guards';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import crm from '../src/modules/crm';
import { mrzCheckDigit } from '../src/modules/crm/mrz';
import { blobUrl, cropPixels, loadImage, picturePixels, releaseUrl, renderCrop } from '../src/modules/crm/photo-image';
import { readStripFromImage } from '../src/modules/crm/strip-photo';
import { DRAWN, grayPng, rgbaOf } from './fixtures/strip/png';
import { pageLoaded } from './page-loaded';

vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));
vi.mock('../src/modules/crm/photo-image', () => ({ loadImage: vi.fn(), cropPixels: vi.fn(), picturePixels: vi.fn(), renderCrop: vi.fn(), blobUrl: vi.fn(), releaseUrl: vi.fn() }));
// The real reader, watched, so a test can also hand the screen an answer the drawn pictures do not give.
vi.mock('../src/modules/crm/strip-photo', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/modules/crm/strip-photo')>();
  return { ...real, readStripFromImage: vi.fn(real.readStripFromImage) };
});
const { readStripFromImage: realReadStrip } = await vi.importActual<typeof import('../src/modules/crm/strip-photo')>('../src/modules/crm/strip-photo');

if (typeof Element.prototype.scrollIntoView !== 'function') Element.prototype.scrollIntoView = () => undefined;

// --- A made-up server ----------------------------------------------------------------------------------------------------

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  headers: Record<string, string>;
}

class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}

type Route = unknown | ((call: Call) => unknown);

function serve(routes: Record<string, Route>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/api/, '');
    const call: Call = {
      method,
      path,
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? null),
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), value])),
    };
    calls.push(call);
    const route = routes[`${method} ${path}`];
    const answer = route === undefined ? new Reply(404, { error: { code: 'not_found', message: `Nothing answers ${method} ${path}` } }) : typeof route === 'function' ? (route as (call: Call) => unknown)(call) : route;
    const reply = answer instanceof Reply ? answer : new Reply(200, answer);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  });
  return calls;
}

const sent = (calls: Call[], method: string, path: string): Call[] => calls.filter((call) => call.method === method && call.path === path);

// --- The page around the module's routes ---------------------------------------------------------------------------------

function me(permissions: Permission[]): Me {
  return {
    user: { id: 'u1', email: 'salma.bennani@example.test', full_name: 'Salma Bennani', locale: 'fr', branch_id: 'b1', must_change_password: false },
    agency: { id: 'a1', slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages Essai SARL', status: 'active', default_currency: 'MAD', timezone: 'Africa/Casablanca', default_locale: 'fr', settings: DEFAULT_AGENCY_SETTINGS },
    permissions,
    branch_ids: null,
    branches: [{ id: 'b1', code: 'CAS', name: 'Casablanca Maârif', city: 'Casablanca', is_head_office: true, is_active: true }],
    server_time: '2027-01-05T10:00:00.000Z',
  };
}

function TestLink({ to, ...rest }: AppLinkProps) {
  return <Link to={to} {...rest} />;
}

const DICTIONARIES = [SHELL_DICTIONARY, ...(crm.i18n ? [crm.i18n] : [])];

function open(path: string, permissions: Permission[], lang: Lang = 'fr') {
  const router = createMemoryRouter([...guardRoutes(crm.routes ?? []), { path: '*', element: <p>AUTRE PAGE</p> }], { initialEntries: [path] });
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

const release = vi.fn();

beforeEach(() => {
  vi.mocked(loadImage).mockReset().mockResolvedValue({ width: 2400, height: 3200, url: 'blob:picked', source: {} as CanvasImageSource, release });
  vi.mocked(cropPixels).mockReset().mockReturnValue(wall([250, 250, 250]));
  vi.mocked(renderCrop)
    .mockReset()
    .mockResolvedValue(new Blob(['a cropped photo'], { type: 'image/jpeg' }));
  vi.mocked(picturePixels).mockReset().mockReturnValue(rgbaOf(grayPng('scan-flat.png')));
  vi.mocked(readStripFromImage).mockReset().mockImplementation(realReadStrip);
  vi.mocked(blobUrl).mockReset().mockReturnValue('blob:saved-photo');
  vi.mocked(releaseUrl).mockReset();
  release.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// --- Made-up people and passports ----------------------------------------------------------------------------------------

/** The RGBA bytes of a wall of one colour, at the size the screen judges a background (60 pixels wide). */
function wall(colour: [number, number, number]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(60 * 90 * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([...colour, 255], at);
  return pixels;
}

function secondLine(parts: { number: string; nationality: string; birth: string; sex: string; expiry: string; personal?: string }): string {
  const number = parts.number.padEnd(9, '<');
  const personal = (parts.personal ?? '').padEnd(14, '<');
  const numberDigit = mrzCheckDigit(number);
  const birthDigit = mrzCheckDigit(parts.birth);
  const expiryDigit = mrzCheckDigit(parts.expiry);
  const personalDigit = mrzCheckDigit(personal);
  const whole = mrzCheckDigit(`${number}${numberDigit}${parts.birth}${birthDigit}${parts.expiry}${expiryDigit}${personal}${personalDigit}`);
  return `${number}${numberDigit}${parts.nationality}${parts.birth}${birthDigit}${parts.sex}${parts.expiry}${expiryDigit}${personal}${personalDigit}${whole}`;
}

const firstLine = (country: string, surname: string, given: string): string => `P<${country}${surname.replace(/ /g, '<')}<<${given.replace(/ /g, '<')}`.padEnd(44, '<');

const SALMA_1 = firstLine('MAR', 'EL IDRISSI', 'SALMA');
const SALMA_2 = secondLine({ number: 'AB1234567', nationality: 'MAR', birth: '900215', sex: 'F', expiry: '310430', personal: 'BK123456' });

const AMINA = {
  id: 'p-amina',
  agency_id: 'a1',
  branch_id: 'b1',
  civility: 'MME',
  sex: 'F',
  first_name: 'Amina',
  last_name: 'El Fassi',
  first_name_ar: 'أمينة',
  last_name_ar: 'الفاسي',
  birth_date: '1968-03-14',
  birth_place: 'Fès',
  nationality: 'MAR',
  cin: 'C482913',
  phone: '+212661000001',
  phone2: null,
  whatsapp: null,
  email: null,
  address: null,
  city: 'Fès',
  profession: null,
  emergency_name: null,
  emergency_phone: null,
  special_needs: null,
  notes: null,
  source: null,
  marketing_consent: false,
  consent_at: null,
  is_archived: false,
  created_by: 'u1',
  created_at: '2026-11-02T09:15:00.000Z',
  updated_at: '2026-11-02T09:15:00.000Z',
};

const COUNTS = { bookings_as_customer: 0, bookings_as_traveller: 0, payments: 0, leads: 0, attachments: 0 };
const NO_PASSPORT = { ok: false, passport: null, expires_on: null, reason: 'no_passport', on: '2027-01-05', months: 6, required_until: '2027-07-05' };

const PHOTO = {
  id: 'd-photo',
  agency_id: 'a1',
  person_id: 'p-amina',
  kind: 'photo',
  number: null,
  issuing_country: null,
  issued_on: null,
  expires_on: null,
  surname_latin: null,
  given_names_latin: null,
  mrz_line1: null,
  mrz_line2: null,
  is_primary: true,
  attachment_id: 'att-old',
  notes: null,
  created_at: '2026-12-01T09:16:00.000Z',
  updated_at: '2026-12-01T09:16:00.000Z',
};

const upload = (id: string, entityId: string) => ({ id, agency_id: 'a1', entity_type: 'person_document', entity_id: entityId, kind: 'scan', file_name: 'photo.jpg', mime_type: 'image/jpeg', size_bytes: 15, sha256: 'x', uploaded_by: 'u1', uploaded_by_name: 'Salma Bennani', created_at: '2027-01-05T10:00:00.000Z' });

function customerFile(person: Record<string, unknown>, documents: unknown[], extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'GET /persons/p-amina': { ...person, documents, relations: [], counts: COUNTS },
    'GET /persons/p-amina/passport-check': NO_PASSPORT,
    'GET /persons/p-amina/history': { bookings: [], payments: [], leads: [] },
    ...extra,
  };
}

const field = (label: RegExp | string, inside: HTMLElement = document.body) => within(inside).getByLabelText(label) as HTMLInputElement;

async function typeStrip(user: ReturnType<typeof userEvent.setup>, line1: string, line2: string, inside: HTMLElement = document.body) {
  await user.click(field('Ligne MRZ 1', inside));
  await user.paste(line1);
  await user.click(field('Ligne MRZ 2', inside));
  await user.paste(line2);
}

// --- The strip on a new customer's form ----------------------------------------------------------------------------------

describe('the passport strip on /customers/new', () => {
  it('shows what the two typed lines say, fills the person and the passport, and sends both', async () => {
    const calls = serve({ 'POST /persons': { ...AMINA, documents: [], relations: [], counts: COUNTS }, ...customerFile(AMINA, []) });
    const { user, router } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();

    // Nothing is read from half a strip.
    await user.click(field('Ligne MRZ 1'));
    await user.paste(SALMA_1.toLowerCase());
    expect(screen.queryByRole('region', { name: 'Lu sur la bande du passeport' })).toBeNull();
    await user.click(field('Ligne MRZ 2'));
    await user.paste(SALMA_2);

    const read = await screen.findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('Bande vérifiée')).toBeTruthy();
    expect(within(read).getByText('EL IDRISSI')).toBeTruthy();
    expect(within(read).getByText('SALMA')).toBeTruthy();
    expect(within(read).getByText('AB1234567')).toBeTruthy();
    expect(within(read).getByText('BK123456')).toBeTruthy();
    expect(within(read).getByText('Femme')).toBeTruthy();
    // The form is the user's until they ask for it to be filled.
    expect(field(/^Nom\b(?! en)/).value).toBe('');

    await user.click(within(read).getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    expect(field(/^Nom\b(?! en)/).value).toBe('El Idrissi');
    expect(field(/^Prénom\b(?! en)/).value).toBe('Salma');
    expect(field('Date de naissance').value).toBe('1990-02-15');
    expect(field(/^CIN/).value).toBe('BK123456');
    expect(field(/^N° de passeport/).value).toBe('AB1234567');
    expect(field(/^Date d'expiration/).value).toBe('2031-04-30');
    expect(await screen.findByText('Fiche et passeport remplis depuis la bande. Relisez avant d’enregistrer.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers/p-amina'));
    const posts = sent(calls, 'POST', '/persons');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toMatchObject({
      first_name: 'Salma',
      last_name: 'El Idrissi',
      sex: 'F',
      birth_date: '1990-02-15',
      nationality: 'MAR',
      cin: 'BK123456',
      passport: { number: 'AB1234567', issuing_country: 'MAR', expires_on: '2031-04-30', surname_latin: 'EL IDRISSI', given_names_latin: 'SALMA', mrz_line1: SALMA_1, mrz_line2: SALMA_2 },
    });
  });

  it('keeps a CIN already typed, and takes off a civility the passport contradicts', async () => {
    serve({});
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    await user.selectOptions(field('Civilité'), 'M');
    await user.type(field(/^CIN/), 'T998877');
    await typeStrip(user, SALMA_1, SALMA_2);
    await user.click(await screen.findByRole('button', { name: 'Remplir le formulaire avec la bande' }));

    expect(field(/^CIN/).value).toBe('T998877');
    expect((field('Civilité') as unknown as HTMLSelectElement).value).toBe('');
  });

  it('says which part to read again when a character is mistyped, and fills nothing', async () => {
    const calls = serve({});
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    // The first "1" of the passport number typed as "7".
    await typeStrip(user, SALMA_1, `AB7${SALMA_2.slice(3)}`);

    const read = await screen.findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('À relire')).toBeTruthy();
    expect(within(read).getByText('Un caractère est mal tapé. Relisez sur le passeport :')).toBeTruthy();
    expect(within(read).getByText('le numéro du passeport (ligne 2, caractères 1 à 10)')).toBeTruthy();
    expect(within(read).getByText('la ligne 2 dans son ensemble (son dernier caractère contrôle toute la ligne)')).toBeTruthy();
    expect(within(read).queryByText("la date d'expiration (ligne 2, caractères 22 à 28)")).toBeNull();
    expect(within(read).queryByRole('button', { name: 'Remplir le formulaire avec la bande' })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('says so when the two lines are not a passport’s, and refuses a line that is not 44 characters', async () => {
    const calls = serve({});
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    await typeStrip(user, `I${SALMA_1.slice(1)}`, SALMA_2);
    expect(await screen.findByText("Ces deux lignes ne sont pas celles d'un passeport : la première commence par « P ».")).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Lu sur la bande du passeport' })).toBeNull();

    await user.clear(field('Ligne MRZ 2'));
    await user.type(field('Ligne MRZ 2'), 'AB12');
    await user.type(field(/^Prénom\b(?! en)/), 'Salma');
    await user.type(field(/^Nom\b(?! en)/), 'El Idrissi');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le client' }));
    expect(await screen.findByText('Certains champs sont à corriger avant d’enregistrer.')).toBeTruthy();
    expect(sent(calls, 'POST', '/persons')).toHaveLength(0);
  });

  it('reads the strip in Arabic and in English', async () => {
    serve({});
    const arabic = open('/customers/new', ['crm.read', 'crm.write'], 'ar');
    await pageLoaded();
    await arabic.user.click(field('سطر MRZ الأول'));
    await arabic.user.paste(SALMA_1);
    await arabic.user.click(field('سطر MRZ الثاني'));
    await arabic.user.paste(SALMA_2);
    const read = await screen.findByRole('region', { name: 'ما قُرئ من شريط جواز السفر' });
    expect(within(read).getByText('تم التحقق من الشريط')).toBeTruthy();
    expect(within(read).getByText('أنثى')).toBeTruthy();
    cleanup();

    const english = open('/customers/new', ['crm.read', 'crm.write'], 'en');
    await pageLoaded();
    await english.user.click(field('MRZ line 1'));
    await english.user.paste(SALMA_1);
    await english.user.click(field('MRZ line 2'));
    await english.user.paste(`AB7${SALMA_2.slice(3)}`);
    const reading = await screen.findByRole('region', { name: "Read from the passport's strip" });
    expect(within(reading).getByText('Read again')).toBeTruthy();
  });
});

// --- The strip on a passport added to a customer's papers ---------------------------------------------------------------

describe('the passport strip on a customer’s papers', () => {
  const AMINA_1 = firstLine('MAR', 'EL FASSI', 'AMINA');
  const AMINA_2 = secondLine({ number: 'XA1234567', nationality: 'MAR', birth: '680314', sex: 'F', expiry: '280509', personal: 'C482913' });
  const SAVED = { ...PHOTO, id: 'd-passport', kind: 'passport', number: 'XA1234567', issuing_country: 'MAR', expires_on: '2028-05-09', attachment_id: null };

  it('fills the passport from the strip and stores the two lines with it', async () => {
    const calls = serve(customerFile(AMINA, [], { 'POST /persons/p-amina/documents': SAVED }));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');
    await typeStrip(user, AMINA_1, AMINA_2, dialog);

    const read = await within(dialog).findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('Bande vérifiée')).toBeTruthy();
    // The record says the same as the passport: nothing to settle.
    expect(within(read).queryByRole('checkbox', { name: /Mettre aussi la fiche du client à jour/ })).toBeNull();
    expect(within(read).queryByText(/La fiche garde son écriture/)).toBeNull();

    await user.click(within(read).getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    expect(field(/^Numéro/, dialog).value).toBe('XA1234567');
    expect(field(/^Date d'expiration/, dialog).value).toBe('2028-05-09');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(sent(calls, 'POST', '/persons/p-amina/documents')).toHaveLength(1));
    expect(sent(calls, 'POST', '/persons/p-amina/documents')[0]?.body).toMatchObject({
      kind: 'passport',
      number: 'XA1234567',
      issuing_country: 'MAR',
      expires_on: '2028-05-09',
      surname_latin: 'EL FASSI',
      given_names_latin: 'AMINA',
      mrz_line1: AMINA_1,
      mrz_line2: AMINA_2,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(calls, 'PATCH', '/persons/p-amina')).toHaveLength(0);
  });

  it('shows where the record differs and changes the record only when the user ticks the box', async () => {
    // The passport gives another day of birth and writes the family name in one word with a "y".
    const other1 = firstLine('MAR', 'ELFASSY', 'AMINA');
    const other2 = secondLine({ number: 'XA1234567', nationality: 'MAR', birth: '680315', sex: 'F', expiry: '280509' });
    const calls = serve(customerFile(AMINA, [], { 'POST /persons/p-amina/documents': SAVED, 'PATCH /persons/p-amina': { ...AMINA, birth_date: '1968-03-15', documents: [SAVED], relations: [], counts: COUNTS } }));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');
    await typeStrip(user, other1, other2, dialog);

    const read = await within(dialog).findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('Le passeport écrit « ELFASSY AMINA », la fiche « El Fassi Amina ». La fiche garde son écriture ; celle du passeport est enregistrée avec le passeport.')).toBeTruthy();
    expect(within(read).getByText('Date de naissance : la fiche dit « 14/03/1968 », le passeport « 15/03/1968 ».')).toBeTruthy();
    const box = within(read).getByRole('checkbox', { name: /Mettre aussi la fiche du client à jour/ }) as HTMLInputElement;
    // What the record already says is replaced only on the user's move.
    expect(box.checked).toBe(false);
    await user.click(box);
    expect(box.checked).toBe(true);

    await user.click(within(read).getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/persons/p-amina')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/persons/p-amina')[0]?.body).toEqual({ birth_date: '1968-03-15' });
    expect(await screen.findByText('Fiche du client mise à jour depuis le passeport.')).toBeTruthy();
  });

  it('offers to complete an empty field of the record, ticked, and leaves the record alone when unticked', async () => {
    const bare = { ...AMINA, birth_date: null, sex: null, civility: null };
    const calls = serve(customerFile(bare, [], { 'POST /persons/p-amina/documents': SAVED, 'PATCH /persons/p-amina': { ...AMINA, documents: [SAVED], relations: [], counts: COUNTS } }));
    const first = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await first.user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    let dialog = await screen.findByRole('dialog');
    await typeStrip(first.user, AMINA_1, AMINA_2, dialog);
    let read = await within(dialog).findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('Date de naissance : la fiche dit « rien », le passeport « 14/03/1968 ».')).toBeTruthy();
    expect(within(read).getByText('Sexe : la fiche dit « rien », le passeport « Femme ».')).toBeTruthy();
    expect((within(read).getByRole('checkbox', { name: /Mettre aussi la fiche du client à jour/ }) as HTMLInputElement).checked).toBe(true);
    await first.user.click(within(read).getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    await first.user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(sent(calls, 'PATCH', '/persons/p-amina')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/persons/p-amina')[0]?.body).toEqual({ birth_date: '1968-03-14', sex: 'F' });
    cleanup();

    const again = serve(customerFile(bare, [], { 'POST /persons/p-amina/documents': SAVED }));
    const second = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await second.user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    dialog = await screen.findByRole('dialog');
    await typeStrip(second.user, AMINA_1, AMINA_2, dialog);
    read = await within(dialog).findByRole('region', { name: 'Lu sur la bande du passeport' });
    await second.user.click(within(read).getByRole('checkbox', { name: /Mettre aussi la fiche du client à jour/ }));
    await second.user.click(within(read).getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    await second.user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(again, 'POST', '/persons/p-amina/documents')).toHaveLength(1);
    expect(sent(again, 'PATCH', '/persons/p-amina')).toHaveLength(0);
  });

  it('reads no strip for a document that is not a passport', async () => {
    serve(customerFile(AMINA, []));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Type de document/), 'cin');
    expect(within(dialog).queryByLabelText('Ligne MRZ 1')).toBeNull();
  });
});

// --- The identity photo --------------------------------------------------------------------------------------------------

const photoCard = () => screen.getByRole('heading', { name: "Photo d'identité" }).closest('section, article, div.bv-card') as HTMLElement;
const pickerOf = (card: HTMLElement, capture: boolean) => Array.from(card.querySelectorAll<HTMLInputElement>('input[type="file"]')).find((input) => input.hasAttribute('capture') === capture) as HTMLInputElement;
const picture = () => new File(['what the camera took'], 'IMG_2041.jpg', { type: 'image/jpeg' });

describe('the identity photo on a customer’s file', () => {
  it('offers the camera and a file when there is no photo, crops to the format and saves the crop as the person’s photo', async () => {
    const created = { ...PHOTO, attachment_id: null };
    const calls = serve(
      customerFile(AMINA, [], {
        'POST /persons/p-amina/documents': created,
        'POST /attachments': upload('att-new', 'd-photo'),
        'PATCH /persons/p-amina/documents/d-photo': { ...created, attachment_id: 'att-new' },
      }),
    );
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    const card = photoCard();
    expect(within(card).getByText('Aucune photo pour ce client')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Prendre une photo' })).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Choisir un fichier' })).toBeTruthy();
    // The phone opens its back camera; the file picker takes the three picture types the server stores.
    expect(pickerOf(card, true).getAttribute('capture')).toBe('environment');
    expect(pickerOf(card, false).getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');

    const taken = picture();
    await user.upload(pickerOf(card, true), taken);
    const dialog = await screen.findByRole('dialog', { name: 'Recadrer la photo de Amina El Fassi' });
    expect(vi.mocked(loadImage)).toHaveBeenCalledWith(taken);
    expect(await within(dialog).findByRole('img', { name: 'Aperçu du recadrage' })).toBeTruthy();
    expect(within(dialog).getByText('Pour un visa Omra, suivez le format que demande votre partenaire ou Nusuk.')).toBeTruthy();
    // A white wall, a large picture: no warning.
    await waitFor(() => expect(vi.mocked(cropPixels)).toHaveBeenCalled());
    expect(within(dialog).queryByText(/Le fond ne semble pas blanc/)).toBeNull();
    expect(within(dialog).queryByText(/L'image est petite pour ce format/)).toBeNull();

    // Closer, and a little higher.
    fireEvent.change(within(dialog).getByLabelText('Zoom'), { target: { value: '2' } });
    fireEvent.change(within(dialog).getByLabelText('Déplacer vers le haut ou le bas'), { target: { value: '0.25' } });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer la photo' }));

    await waitFor(() => expect(sent(calls, 'PATCH', '/persons/p-amina/documents/d-photo')).toHaveLength(1));
    // 2400 × 3200 holds a 35 × 45 frame 2400 wide; zoom 2 keeps half of it.
    const [image, box, format] = vi.mocked(renderCrop).mock.calls[0] ?? [];
    expect(image?.url).toBe('blob:picked');
    expect(format).toMatchObject({ id: 'id_35x45', width: 826, height: 1062 });
    expect(box?.width).toBeCloseTo(1200, 6);
    expect(box?.height).toBeCloseTo((1200 * 1062) / 826, 6);
    expect(box?.x).toBeCloseTo(600, 6);
    expect(box?.y).toBeCloseTo((3200 - (1200 * 1062) / 826) * 0.25, 6);

    const post = sent(calls, 'POST', '/persons/p-amina/documents')[0];
    expect(post?.body).toEqual({ kind: 'photo', number: null, issuing_country: null, issued_on: null, expires_on: null, is_primary: true, notes: null });
    expect(post?.headers['idempotency-key']).toMatch(/\S{8,}/);
    const stored = sent(calls, 'POST', '/attachments')[0];
    expect(Object.fromEntries(stored?.query ?? [])).toEqual({ entity_type: 'person_document', entity_id: 'd-photo', kind: 'scan', file_name: 'photo-id_35x45.jpg' });
    expect(stored?.headers['content-type']).toBe('image/jpeg');
    expect(sent(calls, 'PATCH', '/persons/p-amina/documents/d-photo')[0]?.body).toEqual({ attachment_id: 'att-new' });
    expect(await screen.findByText('Photo enregistrée.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(release).toHaveBeenCalled();
  });

  it('warns about a background that is not white and a picture too small, and saves all the same', async () => {
    vi.mocked(loadImage).mockResolvedValue({ width: 300, height: 400, url: 'blob:picked', source: {} as CanvasImageSource, release });
    vi.mocked(cropPixels).mockReturnValue(wall([70, 110, 200]));
    const created = { ...PHOTO, attachment_id: null };
    const calls = serve(customerFile(AMINA, [], { 'POST /persons/p-amina/documents': created, 'POST /attachments': upload('att-new', 'd-photo'), 'PATCH /persons/p-amina/documents/d-photo': { ...created, attachment_id: 'att-new' } }));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.upload(pickerOf(photoCard(), false), picture());
    const dialog = await screen.findByRole('dialog', { name: 'Recadrer la photo de Amina El Fassi' });

    expect(await within(dialog).findByText(/Le fond ne semble pas blanc\. Les consulats demandent un fond blanc uni/)).toBeTruthy();
    expect(within(dialog).getByText("L'image est petite pour ce format : la photo imprimée sera floue.")).toBeTruthy();

    // The Saudi electronic visa wants a small square: this picture is large enough for it.
    await user.selectOptions(within(dialog).getByLabelText('Format'), 'sa_evisa');
    await waitFor(() => expect(within(dialog).queryByText(/L'image est petite pour ce format/)).toBeNull());

    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer la photo' }));
    await waitFor(() => expect(sent(calls, 'POST', '/attachments')).toHaveLength(1));
    const [, box, format] = vi.mocked(renderCrop).mock.calls[0] ?? [];
    expect(format).toEqual({ id: 'sa_evisa', width: 200, height: 200, maxBytes: 100_000 });
    expect(box).toEqual({ x: 0, y: 50, width: 300, height: 300 });
    expect(sent(calls, 'POST', '/attachments')[0]?.query.get('file_name')).toBe('photo-sa_evisa.jpg');
  });

  it('shows the saved photo, replaces it on the same document and removes the old picture', async () => {
    const calls = serve(
      customerFile(AMINA, [PHOTO], {
        'GET /attachments/att-old/download': { any: 'bytes' },
        'POST /attachments': upload('att-new', 'd-photo'),
        'PATCH /persons/p-amina/documents/d-photo': { ...PHOTO, attachment_id: 'att-new' },
        'DELETE /attachments/att-old': { ok: true },
      }),
    );
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    const card = photoCard();

    const shown = (await within(card).findByRole('img', { name: "Photo d'identité de Amina El Fassi" })) as HTMLImageElement;
    expect(shown.getAttribute('src')).toBe('blob:saved-photo');
    expect(within(card).getByText('Enregistrée le 01/12/2026')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Télécharger' })).toBeTruthy();
    expect(within(card).queryByText('Aucune photo pour ce client')).toBeNull();

    expect(within(card).getByRole('button', { name: 'Remplacer la photo' })).toBeTruthy();
    await user.upload(pickerOf(card, false), picture());
    const dialog = await screen.findByRole('dialog', { name: 'Recadrer la photo de Amina El Fassi' });
    await within(dialog).findByRole('img', { name: 'Aperçu du recadrage' });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer la photo' }));

    await waitFor(() => expect(sent(calls, 'DELETE', '/attachments/att-old')).toHaveLength(1));
    expect(sent(calls, 'POST', '/persons/p-amina/documents')).toHaveLength(0);
    expect(sent(calls, 'POST', '/attachments')[0]?.query.get('entity_id')).toBe('d-photo');
    expect(sent(calls, 'PATCH', '/persons/p-amina/documents/d-photo')[0]?.body).toEqual({ attachment_id: 'att-new' });
  });

  it('deletes the photo only after the user confirms', async () => {
    const calls = serve(
      customerFile(AMINA, [PHOTO], {
        'GET /attachments/att-old/download': { any: 'bytes' },
        'PATCH /persons/p-amina/documents/d-photo': { ...PHOTO, attachment_id: null },
        'GET /attachments': { items: [upload('att-old', 'd-photo')], total: 1 },
        'DELETE /attachments/att-old': { ok: true },
        'DELETE /persons/p-amina/documents/d-photo': { ok: true },
      }),
    );
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    const card = photoCard();
    await within(card).findByRole('img', { name: "Photo d'identité de Amina El Fassi" });

    await user.click(within(card).getByRole('button', { name: 'Supprimer la photo' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText('Supprimer la photo de Amina El Fassi ?')).toBeTruthy();
    expect(sent(calls, 'DELETE', '/persons/p-amina/documents/d-photo')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Supprimer la photo' }));

    await waitFor(() => expect(sent(calls, 'DELETE', '/persons/p-amina/documents/d-photo')).toHaveLength(1));
    expect(sent(calls, 'PATCH', '/persons/p-amina/documents/d-photo')[0]?.body).toEqual({ attachment_id: null });
    expect(sent(calls, 'DELETE', '/attachments/att-old')).toHaveLength(1);
    expect(await screen.findByText('Photo supprimée.')).toBeTruthy();
  });

  it('says so when the picked file is not a picture, and saves nothing', async () => {
    vi.mocked(loadImage).mockRejectedValue(new Error('not a picture'));
    const calls = serve(customerFile(AMINA, []));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.upload(pickerOf(photoCard(), false), new File(['%PDF-1.4 '], 'photo.png', { type: 'image/png' }));
    const dialog = await screen.findByRole('dialog', { name: 'Recadrer la photo de Amina El Fassi' });

    expect(await within(dialog).findByText("Cette image n'a pas pu être lue. Choisissez une photo JPEG, PNG ou WebP.")).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Enregistrer la photo' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(calls, 'POST', '/persons/p-amina/documents')).toHaveLength(0);
    expect(vi.mocked(renderCrop)).not.toHaveBeenCalled();
  });

  it('keeps the crop open and says why when the server refuses the picture', async () => {
    const created = { ...PHOTO, attachment_id: null };
    const calls = serve(
      customerFile(AMINA, [], {
        'POST /persons/p-amina/documents': created,
        'POST /attachments': new Reply(415, { error: { code: 'unsupported_file', message: 'This kind of file is not accepted' } }),
      }),
    );
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.upload(pickerOf(photoCard(), false), picture());
    const dialog = await screen.findByRole('dialog', { name: 'Recadrer la photo de Amina El Fassi' });
    await within(dialog).findByRole('img', { name: 'Aperçu du recadrage' });
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer la photo' }));

    await waitFor(() => expect(sent(calls, 'POST', '/attachments')).toHaveLength(1));
    expect(screen.queryByText('Photo enregistrée.')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Recadrer la photo de Amina El Fassi' })).toBeTruthy();
  });

  it('shows a reader the photo and nothing that changes it, in Arabic too', async () => {
    serve(customerFile(AMINA, [PHOTO], { 'GET /attachments/att-old/download': { any: 'bytes' } }));
    open('/customers/p-amina', ['crm.read']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    const card = photoCard();
    await within(card).findByRole('img', { name: "Photo d'identité de Amina El Fassi" });
    expect(within(card).getByRole('button', { name: 'Télécharger' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Prendre une photo' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Remplacer la photo' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Supprimer la photo' })).toBeNull();
    expect(card.querySelector('input[type="file"]')).toBeNull();
    cleanup();

    serve(customerFile(AMINA, []));
    open('/customers/p-amina', ['crm.read', 'crm.write'], 'ar');
    expect(await screen.findByRole('heading', { name: 'الصورة الشخصية' })).toBeTruthy();
    expect(screen.getByText('لا توجد صورة لهذا العميل')).toBeTruthy();
  });
});

// --- The strip read from a photo of the passport ------------------------------------------------------------------------

const stripPicker = (inside: HTMLElement = document.body) => inside.querySelector('.crm-strip-photo input[type="file"]') as HTMLInputElement;
const passportPhoto = (size = 20) => new File([new Uint8Array(size)], 'passeport.jpg', { type: 'image/jpeg' });
const drawn = (name: string) => {
  const lines = DRAWN[name];
  if (!lines) throw new Error(`${name} has no strip`);
  return lines;
};

describe('the passport strip read from a photo', () => {
  it('copies the two lines read on the new customer form, then fills the form only when the user asks', async () => {
    const calls = serve({});
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    expect(await screen.findByRole('button', { name: 'Lire la bande sur une photo' })).toBeTruthy();
    expect(screen.getByText(/Elle reste sur cet appareil : elle n'est ni envoyée ni enregistrée\./)).toBeTruthy();
    // Any picture, from the camera or from a file; the phone offers both.
    expect(stripPicker().getAttribute('accept')).toBe('image/*');
    expect(stripPicker().hasAttribute('capture')).toBe(false);

    const photo = passportPhoto();
    await user.upload(stripPicker(), photo);
    const { line1, line2 } = drawn('scan-flat.png');
    await waitFor(() => expect(field('Ligne MRZ 1').value).toBe(line1));
    expect(field('Ligne MRZ 2').value).toBe(line2);
    expect(vi.mocked(loadImage)).toHaveBeenCalledWith(photo);
    expect(vi.mocked(picturePixels).mock.calls[0]?.[1]).toBe(1600);
    expect(release).toHaveBeenCalled();
    expect(screen.getByText('Bande lue sur la photo')).toBeTruthy();
    expect(screen.getByText("La ligne 1 (le nom) n'a pas de chiffre de contrôle : relisez le nom sur le passeport.")).toBeTruthy();

    // What the lines say is shown as for typed lines; nothing else is filled until the user asks.
    const read = await screen.findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('Bande vérifiée')).toBeTruthy();
    expect(within(read).getByText('BENNANI')).toBeTruthy();
    expect(field(/^Nom\b(?! en)/).value).toBe('');
    await user.click(within(read).getByRole('button', { name: 'Remplir le formulaire avec la bande' }));
    expect(field(/^Nom\b(?! en)/).value).toBe('Bennani');
    expect(field(/^N° de passeport/).value).toBe('XK4581207');
    expect(field('Date de naissance').value).toBe('1990-02-15');
    // The photo itself goes nowhere.
    expect(calls).toHaveLength(0);
  });

  it('copies the lines into a passport added to a customer’s papers', async () => {
    vi.mocked(picturePixels).mockReturnValue(rgbaOf(grayPng('phone-table.png')));
    const calls = serve(customerFile(AMINA, []));
    const { user } = open('/customers/p-amina', ['crm.read', 'crm.write']);
    await screen.findByRole('heading', { name: 'Amina El Fassi' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un document' }));
    const dialog = await screen.findByRole('dialog');

    await user.upload(stripPicker(dialog), passportPhoto());
    const { line1, line2 } = drawn('phone-table.png');
    await waitFor(() => expect(field('Ligne MRZ 1', dialog).value).toBe(line1));
    expect(field('Ligne MRZ 2', dialog).value).toBe(line2);
    const read = await within(dialog).findByRole('region', { name: 'Lu sur la bande du passeport' });
    expect(within(read).getByText('Bande vérifiée')).toBeTruthy();
    expect(sent(calls, 'POST', '/persons/p-amina/documents')).toHaveLength(0);
  });

  it('lists the characters the reader hesitated on, for the user to compare with the passport', async () => {
    serve({});
    const { line1, line2 } = drawn('scan-flat.png');
    const truth = realReadStrip(grayPng('scan-flat.png'), '2026-12-14');
    if (truth.status !== 'read') throw new Error('the drawn picture should be read');
    vi.mocked(readStripFromImage).mockReturnValueOnce({ ...truth, doubts: [{ line: 2, place: 4, read: '5', other: 'S' }, { line: 1, place: 20, read: 'E', other: 'F' }] });
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    await screen.findByRole('button', { name: 'Lire la bande sur une photo' });
    await user.upload(stripPicker(), passportPhoto());

    expect(await screen.findByText('Vérifiez d’abord ces caractères sur le passeport :')).toBeTruthy();
    expect(screen.getByText('ligne 2, caractère 4 : lu « 5 », peut-être « S »')).toBeTruthy();
    expect(screen.getByText('ligne 1, caractère 20 : lu « E », peut-être « F »')).toBeTruthy();
    expect(field('Ligne MRZ 1').value).toBe(line1);
    expect(field('Ligne MRZ 2').value).toBe(line2);
  });

  it('copies nothing when the check digits do not match, and says what to do', async () => {
    serve({});
    vi.mocked(readStripFromImage).mockReturnValueOnce({ status: 'unsure', line1: drawn('scan-flat.png').line1, line2: drawn('scan-flat.png').line2.replace('9002155', '9002165') });
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    await screen.findByRole('button', { name: 'Lire la bande sur une photo' });
    await user.upload(stripPicker(), passportPhoto());

    expect(await screen.findByText(/Une bande a été trouvée, mais ses chiffres de contrôle ne correspondent pas : rien n'a été recopié\./)).toBeTruthy();
    expect(field('Ligne MRZ 1').value).toBe('');
    expect(field('Ligne MRZ 2').value).toBe('');
    expect(screen.queryByText('Bande lue sur la photo')).toBeNull();
  });

  it('says so when the photo has no strip, is too small, cannot be opened or is too heavy', async () => {
    serve({});
    const { user } = open('/customers/new', ['crm.read', 'crm.write']);
    await pageLoaded();
    await screen.findByRole('button', { name: 'Lire la bande sur une photo' });

    vi.mocked(picturePixels).mockReturnValue(rgbaOf(grayPng('no-strip.png')));
    await user.upload(stripPicker(), passportPhoto());
    expect(await screen.findByText(/Aucune bande lisible sur cette photo\./)).toBeTruthy();

    vi.mocked(readStripFromImage).mockClear();
    vi.mocked(picturePixels).mockReturnValue({ width: 300, height: 200, data: new Uint8ClampedArray(300 * 200 * 4) });
    await user.upload(stripPicker(), passportPhoto());
    expect(await screen.findByText(/La photo est trop petite pour lire la bande\./)).toBeTruthy();
    expect(vi.mocked(readStripFromImage)).not.toHaveBeenCalled();
    expect(screen.queryByText(/Aucune bande lisible/)).toBeNull();

    vi.mocked(loadImage).mockRejectedValueOnce(new Error('not a picture'));
    await user.upload(stripPicker(), passportPhoto());
    expect(await screen.findByText("Cette image n'a pas pu être ouverte. Choisissez une photo JPEG, PNG ou WebP.")).toBeTruthy();

    vi.mocked(loadImage).mockClear();
    const heavy = passportPhoto();
    Object.defineProperty(heavy, 'size', { value: 30 * 1024 * 1024 + 1 });
    await user.upload(stripPicker(), heavy);
    expect(await screen.findByText('Cette image dépasse 30 Mo. Choisissez une photo plus légère.')).toBeTruthy();
    expect(vi.mocked(loadImage)).not.toHaveBeenCalled();
    expect(field('Ligne MRZ 1').value).toBe('');
  });

  it('speaks Arabic and English', async () => {
    serve({});
    const arabic = open('/customers/new', ['crm.read', 'crm.write'], 'ar');
    await pageLoaded();
    await screen.findByRole('button', { name: 'قراءة الشريط من صورة' });
    await arabic.user.upload(stripPicker(), passportPhoto());
    expect(await screen.findByText('تمت قراءة الشريط من الصورة')).toBeTruthy();
    expect(field('سطر MRZ الأول').value).toBe(drawn('scan-flat.png').line1);
    cleanup();

    const english = open('/customers/new', ['crm.read', 'crm.write'], 'en');
    await pageLoaded();
    await screen.findByRole('button', { name: 'Read the strip from a photo' });
    vi.mocked(picturePixels).mockReturnValue(rgbaOf(grayPng('no-strip.png')));
    await english.user.upload(stripPicker(), passportPhoto());
    expect(await screen.findByText(/No readable strip on this photo\./)).toBeTruthy();
  });
});
