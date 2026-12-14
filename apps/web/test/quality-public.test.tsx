// @vitest-environment jsdom
// The two pages anyone opens without signing in (/avis/<token>, /agences/<slug>/avis), drawn with no session at all,
// against a made-up server that answers with the shapes of apps/server/src/modules/quality/public.ts.
import { MemoryRouter, Link, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, KitProvider, type AppLinkProps, type Lang } from '@voyage/ui';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';
import quality from '../src/modules/quality';
import type { FeedbackForm, PublicReviews } from '../src/modules/quality/data/public';

// core/i18n reads the registry, which loads every module of the application: these tests only need this one.
vi.mock('../src/core/registry', () => ({ modules: [], moduleDictionaries: [], moduleNavItems: [], homeModule: undefined, shellRoutes: [], hasModuleHome: false, printRoutes: [], publicRoutes: [], isPublicAddress: () => false }));

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  credentials: RequestCredentials | undefined;
}
type Answer = { status?: number; body: unknown } | ((call: Call) => { status?: number; body: unknown });

function fakeServer(routes: Record<string, Answer>) {
  const calls: Call[] = [];
  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://app.test');
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      credentials: init?.credentials,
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

/** The module's own public pages at their own addresses, with no session and no shell around them. */
function open(path: string, lang: Lang = 'fr') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[SHELL_DICTIONARY, quality.i18n]}>
        <KitProvider link={TestLink}>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              {(quality.publicRoutes ?? []).map((page) => (
                <Route key={page.path} path={`/${page.path}`} element={page.element} />
              ))}
            </Routes>
          </MemoryRouter>
        </KitProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const said = (element: HTMLElement = document.body) => (element.textContent ?? '').replace(/[\u00a0\u202f]/g, ' ');

const FORM: FeedbackForm = {
  state: 'open',
  expires_at: '2027-03-31T12:00:00.000Z',
  agency: { trade_name: 'Atlas Voyages Essai', default_locale: 'fr' },
  trip_label: 'Omra Ramadan 2027',
  first_name: 'Salma',
};
const TOKEN = 'k3Jf8aQ2xWm0Zr7T';
const PATH = `/public/feedback/${TOKEN}`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the review form behind an invitation link', () => {
  it('is among the pages the module opens to anyone', () => {
    expect((quality.publicRoutes ?? []).map((page) => page.path)).toEqual(['avis/:token', 'agences/:slug/avis']);
  });

  it('greets the traveller, names the agency and the trip, and says until when the link works', async () => {
    const server = fakeServer({ [`GET ${PATH}`]: { body: FORM } });
    open(`/avis/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Votre avis' })).toBeTruthy();
    expect(said()).toContain('Bonjour Salma,');
    expect(said()).toContain('Atlas Voyages Essai vous remercie');
    expect(said()).toContain('« Omra Ramadan 2027 »');
    expect(said()).toContain('valable jusqu’au mercredi 31 mars 2027');
    expect(server.calls).toHaveLength(1);
    // Nothing but the public address was called: no session is looked for.
    expect(server.calls[0]?.path).toBe(PATH);
  });

  it('sends the answer and thanks the traveller; with consent the agency reads it before publishing', async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      [`GET ${PATH}`]: { body: FORM },
      [`POST ${PATH}`]: { body: { ok: true, state: 'used', review_status: 'pending' } },
    });
    open(`/avis/${TOKEN}`);
    const overall = await screen.findByRole('radiogroup', { name: /Votre note globale/ });
    await user.click(within(overall).getByRole('radio', { name: '5 ★' }));
    await user.click(within(screen.getByRole('radiogroup', { name: /L’hébergement/ })).getByRole('radio', { name: '4 ★' }));
    await user.click(within(screen.getByRole('radiogroup', { name: /Le transport/ })).getByRole('radio', { name: '2 ★' }));
    // A rating given by mistake is taken back.
    await user.click(screen.getByRole('button', { name: 'Ne pas noter : Le transport' }));
    await user.click(within(screen.getByRole('radiogroup', { name: /Recommanderiez-vous/ })).getByRole('radio', { name: 'Oui' }));
    await user.type(screen.getByRole('textbox', { name: /Votre commentaire/ }), '  Très bonne organisation.  ');
    expect(said()).toContain('1972 caractères restants');
    await user.click(screen.getByRole('checkbox', { name: /J’accepte que mon avis soit publié/ }));
    const name = screen.getByRole('textbox', { name: /Nom à afficher/ }) as HTMLInputElement;
    expect(name.value).toBe('Salma');
    await user.clear(name);
    await user.type(name, 'Salma B.');
    await user.click(screen.getByRole('button', { name: 'Envoyer mon avis' }));

    expect(await screen.findByText('Merci, votre avis est bien enregistré')).toBeTruthy();
    expect(said()).toContain('le lira avant de le publier');
    expect(server.sent('POST', PATH)[0]?.body).toEqual({
      rating_overall: 5,
      rating_hotel: 4,
      rating_transport: null,
      rating_guide: null,
      rating_organisation: null,
      comment: 'Très bonne organisation.',
      would_recommend: true,
      consent_publish: true,
      display_name: 'Salma B.',
    });
    expect(screen.queryByRole('button', { name: 'Envoyer mon avis' })).toBeNull();
  });

  it('keeps the answer private without consent and sends no name', async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      [`GET ${PATH}`]: { body: { ...FORM, first_name: null, trip_label: null } },
      [`POST ${PATH}`]: { body: { ok: true, state: 'used', review_status: null } },
    });
    open(`/avis/${TOKEN}`);
    await user.click(within(await screen.findByRole('radiogroup', { name: /Votre note globale/ })).getByRole('radio', { name: '3 ★' }));
    expect(said()).toContain('Bonjour, Atlas Voyages Essai vous remercie');
    expect(screen.queryByRole('textbox', { name: /Nom à afficher/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Envoyer mon avis' }));
    expect(await screen.findByText('Merci, votre avis est bien enregistré')).toBeTruthy();
    expect(said()).toContain('Atlas Voyages Essai l’a reçu. Vous pouvez fermer cette page.');
    expect(server.sent('POST', PATH)[0]?.body).toEqual({
      rating_overall: 3,
      rating_hotel: null,
      rating_transport: null,
      rating_guide: null,
      rating_organisation: null,
      comment: null,
      would_recommend: null,
      consent_publish: false,
      display_name: null,
    });
  });

  it('asks for the overall rating, and for a name with the consent, before anything is sent', async () => {
    const user = userEvent.setup();
    const server = fakeServer({ [`GET ${PATH}`]: { body: { ...FORM, first_name: null } } });
    open(`/avis/${TOKEN}`);
    await screen.findByRole('radiogroup', { name: /Votre note globale/ });
    await user.click(screen.getByRole('checkbox', { name: /J’accepte que mon avis soit publié/ }));
    await user.click(screen.getByRole('button', { name: 'Envoyer mon avis' }));
    expect(said()).toContain('Obligatoire');
    expect(said()).toContain('Indiquez le nom à afficher à côté de votre avis.');
    expect(screen.getByText('Vérifiez les champs signalés.')).toBeTruthy();
    expect(server.sent('POST', PATH)).toHaveLength(0);
  });

  it('shows what the server refuses: a name asked for, a field problem, too many tries', async () => {
    const user = userEvent.setup();
    let turn = 0;
    fakeServer({
      [`GET ${PATH}`]: { body: FORM },
      [`POST ${PATH}`]: () => {
        turn += 1;
        if (turn === 1) return rule('display_name_required', 'A display name is required to publish');
        if (turn === 2) return { status: 400, body: { error: { code: 'validation_failed', message: 'Invalid', details: { issues: [{ path: ['comment'], message: 'Texte trop long' }] } } } };
        return { status: 429, body: { error: { code: 'too_many_requests', message: 'Too many requests' } } };
      },
    });
    open(`/avis/${TOKEN}`);
    await user.click(within(await screen.findByRole('radiogroup', { name: /Votre note globale/ })).getByRole('radio', { name: '4 ★' }));
    const send = screen.getByRole('button', { name: 'Envoyer mon avis' });
    await user.click(send);
    expect(await screen.findByText('Vérifiez les champs signalés.')).toBeTruthy();
    await user.click(send);
    expect(await screen.findByText('Texte trop long')).toBeTruthy();
    await user.click(send);
    await waitFor(() => expect(screen.queryByText('Vérifiez les champs signalés.')).toBeNull());
    expect(said()).toContain('Trop de tentatives');
    // The form is still there with what was typed: nothing is lost by a refusal.
    expect((within(screen.getByRole('radiogroup', { name: /Votre note globale/ })).getByRole('radio', { name: '4 ★' }) as HTMLInputElement).checked).toBe(true);
  });

  it('says so when the link already served or expired, before or at the moment of sending', async () => {
    const user = userEvent.setup();
    fakeServer({ [`GET ${PATH}`]: { body: { ...FORM, state: 'used' } } });
    const first = open(`/avis/${TOKEN}`);
    expect(await screen.findByText('Ce lien a déjà servi')).toBeTruthy();
    expect(said()).toContain('contactez Atlas Voyages Essai');
    expect(screen.queryByRole('button', { name: 'Envoyer mon avis' })).toBeNull();
    first.unmount();

    fakeServer({ [`GET ${PATH}`]: { body: { ...FORM, state: 'expired' } } });
    const second = open(`/avis/${TOKEN}`);
    expect(await screen.findByText('Ce lien n’est plus valable')).toBeTruthy();
    second.unmount();

    fakeServer({ [`GET ${PATH}`]: { body: FORM }, [`POST ${PATH}`]: rule('invitation_expired', 'This invitation has expired') });
    const third = open(`/avis/${TOKEN}`);
    await user.click(within(await screen.findByRole('radiogroup', { name: /Votre note globale/ })).getByRole('radio', { name: '4 ★' }));
    await user.click(screen.getByRole('button', { name: 'Envoyer mon avis' }));
    expect(await screen.findByText('Ce lien n’est plus valable')).toBeTruthy();
    third.unmount();

    fakeServer({ [`GET ${PATH}`]: { body: FORM }, [`POST ${PATH}`]: rule('already_used', 'This invitation was already used') });
    open(`/avis/${TOKEN}`);
    await user.click(within(await screen.findByRole('radiogroup', { name: /Votre note globale/ })).getByRole('radio', { name: '4 ★' }));
    await user.click(screen.getByRole('button', { name: 'Envoyer mon avis' }));
    expect(await screen.findByText('Ce lien a déjà servi')).toBeTruthy();
  });

  it('tells an unknown link from a server that cannot be reached, and lets the traveller try again', async () => {
    const user = userEvent.setup();
    fakeServer({});
    const first = open('/avis/nimportequoi');
    expect(await screen.findByText('Lien introuvable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
    first.unmount();

    let up = false;
    fakeServer({ [`GET ${PATH}`]: () => (up ? { body: FORM } : { status: 500, body: { error: { code: 'internal', message: 'Erreur du serveur' } } }) });
    open(`/avis/${TOKEN}`);
    expect(await screen.findByText('La page n’a pas pu être chargée')).toBeTruthy();
    up = true;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'Votre avis' })).toBeTruthy();
  });

  it('reads right to left in Arabic and in English, every text found', async () => {
    fakeServer({ [`GET ${PATH}`]: { body: FORM } });
    const arabic = open(`/avis/${TOKEN}`, 'ar');
    expect(await screen.findByRole('heading', { name: 'رأيكم' })).toBeTruthy();
    expect(said()).not.toMatch(/quality\.public\./);
    arabic.unmount();
    open(`/avis/${TOKEN}`, 'en');
    expect(await screen.findByRole('heading', { name: 'Your review' })).toBeTruthy();
    expect(said()).not.toMatch(/quality\.public\./);
  });
});

const REVIEWS: PublicReviews = {
  agency: { slug: 'atlas-essai', trade_name: 'Atlas Voyages Essai' },
  average: 4.5,
  count: 12,
  total: 12,
  items: [
    { id: 'r1', display_name: 'Salma B.', rating: 5, body: 'Très bonne organisation.', trip_label: 'Omra Ramadan 2027', agency_reply: 'Merci Salma, à bientôt.', month: '2027-03' },
    { id: 'r2', display_name: 'Famille T.', rating: 4, body: '', trip_label: null, agency_reply: null, month: '2027-02' },
  ],
};
const REVIEWS_PATH = '/public/agencies/atlas-essai/reviews';

describe('the published reviews of an agency', () => {
  it('shows the average, each review with its trip and month, and the agency’s reply', async () => {
    const server = fakeServer({ [`GET ${REVIEWS_PATH}`]: { body: { ...REVIEWS, average: '4.50' } } });
    open('/agences/atlas-essai/avis');
    expect(await screen.findByRole('heading', { name: 'Avis des voyageurs de Atlas Voyages Essai' })).toBeTruthy();
    expect(said()).toContain('Moyenne de 4,5 sur 5, d’après 12 avis publiés.');
    const list = screen.getByRole('list', { name: 'Avis publiés' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(said(first)).toContain('Salma B.');
    expect(said(first)).toContain('Omra Ramadan 2027 · mars 2027');
    expect(said(first)).toContain('Très bonne organisation.');
    expect(said(first)).toContain('Réponse de Atlas Voyages Essai');
    expect(said(first)).toContain('Merci Salma, à bientôt.');
    expect(said(second)).toContain('Famille T.');
    expect(said(second)).toContain('février 2027');
    expect(said(second)).toContain('Note sans commentaire.');
    expect(said(second)).not.toContain('Réponse de');
    expect(server.calls[0]?.query.get('limit')).toBe('10');
    expect(server.calls[0]?.query.get('offset')).toBe('0');
    // 12 reviews, 10 a page: a second page exists.
    expect(screen.getByRole('navigation')).toBeTruthy();
  });

  it('loads the next page from the server', async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      [`GET ${REVIEWS_PATH}`]: (call) => ({ body: call.query.get('offset') === '10' ? { ...REVIEWS, items: [{ ...REVIEWS.items[1], id: 'r11', display_name: 'Youssef K.' }] } : REVIEWS }),
    });
    open('/agences/atlas-essai/avis');
    await screen.findByText('Salma B.');
    vi.stubGlobal('scrollTo', () => undefined);
    await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /suivante/i }));
    expect(await screen.findByText('Youssef K.')).toBeTruthy();
    expect(server.calls.at(-1)?.query.get('offset')).toBe('10');
  });

  it('says so when nothing is published yet, and when the agency is unknown', async () => {
    fakeServer({ [`GET ${REVIEWS_PATH}`]: { body: { ...REVIEWS, average: null, count: 0, total: 0, items: [] } } });
    const first = open('/agences/atlas-essai/avis');
    expect(await screen.findByText('Aucun avis publié pour l’instant')).toBeTruthy();
    expect(said()).not.toContain('Moyenne de');
    expect(screen.queryByRole('navigation')).toBeNull();
    first.unmount();

    fakeServer({});
    open('/agences/inconnue/avis');
    expect(await screen.findByText('Agence introuvable')).toBeTruthy();
  });
});
