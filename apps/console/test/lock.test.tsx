// @vitest-environment jsdom
// The quick lock of the back office: the real frame, guard and pages against the fake /console-api, which answers a
// locked session the way apps/server/src/core/console.ts does (423 to everything but lock, unlock and logout).
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeBrowser, prepareBrowser, startApp } from './app';
import { FakeServer, type FakeAdmin } from './fake-server';

let server: FakeServer;
let nadia: FakeAdmin;

const PASSWORD = 'un-mot-de-passe-solide';

beforeEach(() => {
  prepareBrowser();
  server = new FakeServer();
  nadia = server.addAdmin({ full_name: 'Nadia Berrada', email: 'nadia@brandhub.test' });
  server.signedInAs(nadia);
  server.addAgency({ trade_name: 'Atlas Évasion' });
});
afterEach(closeBrowser);

const shellIsUp = () => screen.findByRole('navigation', { name: 'Navigation principale' });
const lockBox = () => document.querySelector('.bv-lock') as HTMLElement | null;
const actions = () => server.audit.map((line) => line.action);

/** Nothing of the back office is on the page: no menu, no name, no figure, no word. */
function expectBlank(): void {
  expect(lockBox()).not.toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('main')).toBeNull();
  expect(document.querySelector('header')).toBeNull();
  expect(document.body.textContent).not.toMatch(/BrandHub|Voyage|Back office|Nadia|Atlas/);
  expect(document.title).toBe('Nouvel onglet');
}

describe('quick lock', () => {
  it('blanks the back office at the lock button and opens it again on the password, on the same page', async () => {
    const { user, location } = startApp(server, '/agencies?status=active');
    await shellIsUp();
    expect(await screen.findByText('Atlas Évasion')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Verrouiller l’écran (Ctrl + Maj + L)' }));
    expectBlank();
    expect(lockBox()?.getAttribute('data-shown')).toBe('false');
    await waitFor(() => expect(server.locked).toBe(true));
    expect(server.callsTo('POST', '/auth/lock').map((call) => call.body)).toEqual([{ reason: 'manual' }]);
    expect(window.localStorage.getItem('voyage-console.lock')).toMatch(/^locked:/);

    // A wrong password: said in words, with what is left.
    await user.keyboard('pas-le-bon-mot-de-passe{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Mot de passe erroné. Essais restants : 4');
    expect(server.locked).toBe(true);
    expect(screen.queryByRole('navigation')).toBeNull();

    await user.keyboard(`${PASSWORD}{Enter}`);
    await shellIsUp();
    expect(lockBox()).toBeNull();
    expect(location()).toBe('/agencies?status=active');
    expect(await screen.findByText('Atlas Évasion')).toBeTruthy();
    expect(server.locked).toBe(false);
    expect(document.title).not.toBe('Nouvel onglet');
    expect(actions()).toEqual(['admin.locked', 'admin.unlock_failed', 'admin.unlocked']);
  });

  it('locks from the keyboard and from the account menu', async () => {
    const { user } = startApp(server);
    await shellIsUp();
    fireEvent.keyDown(window, { key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true });
    expectBlank();
    await waitFor(() => expect(server.locked).toBe(true));
    await user.keyboard(`${PASSWORD}{Enter}`);
    await shellIsUp();

    await user.click(screen.getByRole('button', { name: 'Mon compte : Nadia Berrada' }));
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Verrouiller' }));
    expectBlank();
    await waitFor(() => expect(server.callsTo('POST', '/auth/lock')).toHaveLength(2));
  });

  it('goes blank when the server locked by itself, at the first thing the page asks', async () => {
    const { user } = startApp(server);
    await shellIsUp();
    // Ten quiet minutes passed on the server.
    server.locked = true;
    await user.click(within(screen.getByRole('navigation', { name: 'Navigation principale' })).getByRole('link', { name: 'Agences' }));
    await waitFor(() => expect(lockBox()).not.toBeNull());
    expectBlank();
    expect(screen.queryByText('Atlas Évasion')).toBeNull();
  });

  it('starts on the lock when the page is loaded while locked: the back office is never drawn', async () => {
    server.locked = true;
    window.localStorage.setItem('voyage-console.lock', 'locked:1');
    const { user } = startApp(server, '/journal');
    // At the first paint, before the server has said anything.
    expectBlank();
    await waitFor(() => expect(server.callsTo('GET', '/auth/me')).toHaveLength(1));
    expectBlank();
    await user.keyboard(`${PASSWORD}{Enter}`);
    await shellIsUp();
    expect(await screen.findByRole('heading', { level: 1, name: 'Journal' })).toBeTruthy();
  });

  it('asks the password at each launch, on the page that was asked for, though nobody locked it', async () => {
    server.launchLost = true;
    const { user } = startApp(server, '/journal');
    await waitFor(() => expect(lockBox()).not.toBeNull());
    expectBlank();
    // The box is there at once: this is a launch, not somebody hiding the screen.
    expect(lockBox()?.getAttribute('data-shown')).toBe('true');
    expect(screen.queryByText('Atlas Évasion')).toBeNull();
    await user.type(screen.getByLabelText('Mot de passe'), `${PASSWORD}{Enter}`);
    await shellIsUp();
    expect(await screen.findByRole('heading', { level: 1, name: 'Journal' })).toBeTruthy();
    expect(server.callsTo('POST', '/auth/lock')).toHaveLength(0);
  });

  it('closes the session after five wrong passwords', async () => {
    const { user } = startApp(server);
    await shellIsUp();
    await user.click(screen.getByRole('button', { name: 'Verrouiller l’écran (Ctrl + Maj + L)' }));
    await waitFor(() => expect(server.locked).toBe(true));
    for (let left = 4; left >= 1; left -= 1) {
      await user.keyboard('pas-le-bon{Enter}');
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(`Mot de passe erroné. Essais restants : ${left}`));
    }
    await user.keyboard('pas-le-bon{Enter}');
    expect(await screen.findByRole('heading', { name: 'Connexion au back office' })).toBeTruthy();
    expect(server.sessionAdminId).toBeNull();
    expect(actions().at(-1)).toBe('admin.lock_ended');
    expect(window.localStorage.getItem('voyage-console.lock')).toMatch(/^unlocked:/);
  });

  it('lets the person sign out from the lock', async () => {
    const { user } = startApp(server);
    await shellIsUp();
    await user.click(screen.getByRole('button', { name: 'Verrouiller l’écran (Ctrl + Maj + L)' }));
    await waitFor(() => expect(server.locked).toBe(true));
    fireEvent.pointerDown(lockBox() as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('heading', { name: 'Connexion au back office' })).toBeTruthy();
    expect(server.sessionAdminId).toBeNull();
  });

  it('writes its lines in the journal in words', async () => {
    const { user } = startApp(server, '/journal');
    await shellIsUp();
    await user.click(screen.getByRole('button', { name: 'Verrouiller l’écran (Ctrl + Maj + L)' }));
    await waitFor(() => expect(server.locked).toBe(true));
    await user.keyboard('pas-le-bon{Enter}');
    await screen.findByRole('alert');
    await user.keyboard(`${PASSWORD}{Enter}`);
    await shellIsUp();

    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('Écran déverrouillé')).toBeTruthy();
    const locked = table.getByText('Écran verrouillé').closest('tr') as HTMLElement;
    expect(within(locked).getByText('Motif : à la main')).toBeTruthy();
    const refused = table.getByText('Déverrouillage refusé (mot de passe faux)').closest('tr') as HTMLElement;
    expect(within(refused).getByText('Mots de passe faux : 1')).toBeTruthy();
  });
});
