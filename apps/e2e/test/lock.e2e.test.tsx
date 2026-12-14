// The quick lock against the real server: in the middle of a customer's record, one press empties the screen (no
// product name, no agency, no person, a neutral tab title and address), the server refuses the session's requests
// until the password comes back, a wrong password is counted, the right one returns to the same record, and a
// page loaded while the session is locked never shows the application. The idle watch runs on timers and is
// tested in apps/web/test/session-lock.test.tsx and apps/server/test/session-lock.test.ts.
// People are invented.
import { fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makePerson, openApp, refusedByServer, signInAs, type AgencyUser, type OpenedApp } from '../src/harness';

const LOCK_BUTTON = 'Verrouiller l’écran (Ctrl + Maj + L)';

async function shellFor(app: OpenedApp, user: Pick<AgencyUser, 'fullName'>): Promise<void> {
  await app.findByRole('button', { name: `Mon compte : ${user.fullName}` });
  await app.settle();
}

const shown = (): string => (document.body.textContent ?? '').replace(/\s+/g, ' ');

/** Nothing on the page says what it is, whose it is or who was being worked on. */
async function expectBlank(app: OpenedApp, words: string[]): Promise<void> {
  await waitFor(() => expect(document.querySelector('.bv-lock')).not.toBeNull());
  expect(document.querySelector('header.app-header')).toBeNull();
  expect(app.queryByRole('navigation')).toBeNull();
  expect(app.queryByRole('main')).toBeNull();
  expect(app.queryByRole('heading')).toBeNull();
  for (const word of ['BrandHub', 'Voyage', ...words]) expect(shown()).not.toContain(word);
  expect(document.title).toBe('Nouvel onglet');
  expect(app.currentPath()).toBe('/');
}

async function typePassword(app: OpenedApp, password: string): Promise<void> {
  const box = app.getByLabelText('Mot de passe');
  await app.user.click(box);
  await app.user.clear(box);
  await app.user.type(box, `${password}{Enter}`);
}

function askServer(path: string): Promise<Response> {
  return fetch(`/api${path}`, { headers: { 'X-Requested-With': 'VoyageApp' } });
}

describe('the quick lock', () => {
  it('empties the screen in the middle of a record, shuts the server, and gives the record back for the password', async () => {
    const { agency, user } = await signInAs('owner');
    const person = await makePerson(agency, { first_name: 'Imane', last_name: 'Bennani', phone: '0661000001' });
    const hidden = ['Agence Atlas Essai', 'Imane', 'Bennani', user.fullName, '0661000001'];

    const app = await openApp(`/customers/${person.id}`);
    await shellFor(app, user);
    await app.findByRole('heading', { level: 1, name: 'Imane Bennani' });
    const titleBefore = document.title;

    // 1. One press: the page is gone, and the tab and the address say nothing.
    await app.user.click(app.getByRole('button', { name: LOCK_BUTTON }));
    await expectBlank(app, hidden);

    // 2. The session itself is shut: asking the server directly, as the developer tools could, gets nothing.
    await waitFor(async () => expect((await askServer(`/persons/${person.id}`)).status).toBe(423));
    const refused = await askServer('/persons');
    expect(refused.status).toBe(423);
    expect(JSON.stringify(await refused.json())).not.toContain('Bennani');
    expect((await askServer('/auth/me')).status).toBe(423);

    // 3. A wrong password is refused in words and counted; the screen stays empty of the work.
    await typePassword(app, 'pas-le-bon-mot');
    expect((await app.findByRole('alert')).textContent).toBe('Mot de passe erroné. Essais restants : 4');
    for (const word of hidden) expect(shown()).not.toContain(word);
    expect(document.querySelector('header.app-header')).toBeNull();

    // 4. The right one gives back the same record, its address and the tab's title.
    await typePassword(app, user.password);
    await shellFor(app, user);
    await app.findByRole('heading', { level: 1, name: 'Imane Bennani' });
    expect(app.currentPath()).toBe(`/customers/${person.id}`);
    expect(document.title).toBe(titleBefore);
    expect(document.querySelector('.bv-lock')).toBeNull();
    expect((await askServer(`/persons/${person.id}`)).status).toBe(200);

    // 5. The journal says who locked, the wrong try and the return. Read by another session of the same owner:
    //    the lock belongs to one session, so the owner's other devices keep working.
    const journal = await agency.api.get('/audit-log?action=auth.&limit=20');
    expect(journal.status).toBe(200);
    const actions: string[] = journal.body.items.map((line: { action: string }) => line.action);
    expect(actions.filter((action) => action !== 'auth.login')).toEqual(['auth.unlocked', 'auth.unlock_failed', 'auth.locked']);
    const locked = journal.body.items.find((line: { action: string }) => line.action === 'auth.locked');
    expect(locked.detail).toMatchObject({ reason: 'manual' });
    expect(locked.action_label.fr).toBe('Session verrouillée');

    // Only the refusals this test asked for: nothing the application itself sent was turned away by surprise.
    const unexpected = refusedByServer().filter((exchange) => ![423, 400].includes(exchange.status));
    expect(unexpected).toEqual([]);
  });

  it('locks from the keyboard, and a page loaded while locked never shows the application', async () => {
    const { agency, user } = await signInAs('sales_agent');
    const person = await makePerson(agency, { first_name: 'Yassine', last_name: 'Tazi' });
    const hidden = ['Agence Atlas Essai', 'Yassine', 'Tazi', user.fullName];

    let app = await openApp(`/customers/${person.id}`);
    await shellFor(app, user);
    await app.findByRole('heading', { level: 1, name: 'Yassine Tazi' });

    // Ctrl + Shift + L, from wherever the cursor is.
    fireEvent.keyDown(document.body, { key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true });
    await expectBlank(app, hidden);
    await waitFor(async () => expect((await askServer('/auth/me')).status).toBe(423));

    // Somebody presses reload, or types the record's address again: the lock screen, at once and only that.
    app = await openApp('/');
    await expectBlank(app, hidden);
    app = await openApp(`/customers/${person.id}`);
    await waitFor(() => expect(document.querySelector('.bv-lock')).not.toBeNull());
    await app.settle();
    for (const word of ['BrandHub', ...hidden]) expect(shown()).not.toContain(word);
    expect(document.querySelector('header.app-header')).toBeNull();
    expect(document.title).toBe('Nouvel onglet');
    expect(app.currentPath()).toBe('/');

    // A browser profile that never heard of the lock (the flag wiped by hand) still gets nothing: the server holds it.
    window.localStorage.clear();
    app = await openApp(`/customers/${person.id}`);
    await expectBlank(app, hidden);

    // The password opens it again.
    await typePassword(app, user.password);
    await shellFor(app, user);
    expect(shown()).toContain(user.fullName);
    expect((await askServer('/auth/me')).status).toBe(200);
  });

  it('ends the session after five wrong passwords, and signing out from the lock works without one', async () => {
    const { user } = await signInAs('cashier');
    let app = await openApp('/');
    await shellFor(app, user);
    await app.user.click(app.getByRole('button', { name: LOCK_BUTTON }));
    await waitFor(() => expect(document.querySelector('.bv-lock')).not.toBeNull());

    for (let left = 4; left >= 1; left -= 1) {
      await typePassword(app, `faux-${left}`);
      await waitFor(() => expect(app.getByRole('alert').textContent).toBe(`Mot de passe erroné. Essais restants : ${left}`));
    }
    await typePassword(app, 'faux-0');
    await app.findByRole('heading', { name: 'Connexion' });
    expect(document.querySelector('.bv-lock')).toBeNull();
    expect((await askServer('/auth/me')).status).toBe(401);

    // Signing in again, locking, then leaving by the small link: the sign-in page, and the session is over.
    const { user: other } = await signInAs('viewer');
    app = await openApp('/');
    await shellFor(app, other);
    await app.user.click(app.getByRole('button', { name: LOCK_BUTTON }));
    await waitFor(() => expect(document.querySelector('.bv-lock')).not.toBeNull());
    await app.user.click(app.getByLabelText('Mot de passe'));
    await app.user.click(await app.findByRole('button', { name: 'Se déconnecter' }));
    await app.findByRole('heading', { name: 'Connexion' });
    expect((await askServer('/auth/me')).status).toBe(401);
  });
});
