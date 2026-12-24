// What people do with the application, in a real Chrome, one after the other on the same agency: the password at each
// launch and the quick lock, a sale from the customer to the printed receipt, then a payment taken without the
// network. The words are the ones on the screen (French). Every person is invented.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'playwright/test';
import { reloadSignedIn, settled, signIn, watch } from './lib/page.mjs';
import { readWorld } from './lib/world.mjs';

const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
const FOLDER = path.join(import.meta.dirname, 'results/journeys');
fs.mkdirSync(FOLDER, { recursive: true });
const picture = (page, name) => page.screenshot({ path: path.join(FOLDER, `${name}.jpg`), type: 'jpeg', quality: 60, fullPage: true, scale: 'css' });

test.describe.configure({ mode: 'serial' });
test.setTimeout(4 * 60_000);

let sale = null;

/** Nothing on the page says what it is, whose it is or who was being worked on. */
async function expectNothingShown(page, world) {
  await expect(page.locator('.bv-lock')).toBeAttached();
  await expect(page).toHaveTitle('Nouvel onglet');
  expect(new URL(page.url()).pathname).toBe('/');
  const text = await page.evaluate(() => document.body.innerText);
  for (const word of ['BrandHub', 'Voyage', world.owner.name]) expect(text).not.toContain(word);
  await expect(page.locator('header.app-header')).toHaveCount(0);
}

async function unlock(page, world) {
  await page.locator('.bv-lock input[type="password"]').focus();
  await page.keyboard.type(world.owner.password);
  await page.keyboard.press('Enter');
  await expect(page.locator('header.app-header')).toBeVisible();
  await settled(page);
}

test('the quick lock empties the screen, and each launch asks the password', async ({ browser }) => {
  const world = readWorld();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  let page = await context.newPage();
  await signIn(page, world);
  const address = `/customers/${world.ids.person}`;
  await page.goto(world.agency + address);
  // The address was typed again in the only window: no other page holds the key, so the password is asked.
  await expectNothingShown(page, world);
  await unlock(page, world);
  await expect(page).toHaveURL(world.agency + address);
  const name = await page.getByRole('heading', { level: 1 }).innerText();

  await page.keyboard.press('Control+Shift+KeyL');
  await expectNothingShown(page, world);
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(name);
  await picture(page, '1-locked');
  // The server is shut too, not only the screen.
  expect(await page.evaluate(() => fetch('/api/persons', { headers: { 'X-Requested-With': 'VoyageApp' } }).then((r) => r.status))).toBe(423);
  await unlock(page, world);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);

  // Reload: no password. Every window closed and a new one opened: the password again.
  await reloadSignedIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await page.close();
  page = await context.newPage();
  await page.goto(world.agency + address);
  await expectNothingShown(page, world);
  await picture(page, '2-new-launch');
  await unlock(page, world);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);

  // Alt + Space hides the screen as well, wherever the system leaves that key to the application.
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', altKey: true, bubbles: true, cancelable: true })));
  await expectNothingShown(page, world);
  await context.close();
});

test('a sale, from the new customer to the printed receipt', async ({ browser }) => {
  const world = readWorld();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await signIn(page, world);
  const seen = watch(page);
  const section = async (name) => {
    await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name, exact: true }).click();
    await settled(page);
  };
  // A field by its label, which ends with a star when it is required.
  const field = (label) => page.getByLabel(new RegExp(`^${label}\\s*\\*?$`));

  await section('Clients');
  await page.getByRole('main').getByRole('link', { name: 'Nouveau client' }).first().click();
  await field('Prénom').fill('Zineb');
  await field('Nom').fill('Contrôle');
  await field('CIN').fill('ZZ998877');
  await field('Téléphone').fill('0661998877');
  await page.getByRole('button', { name: 'Enregistrer le client' }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${UUID.source}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zineb Contrôle');

  await section('Nouvelle vente');
  const kind = page.getByRole('radio', { name: /^Omra/ });
  await kind.focus();
  await page.keyboard.press('Space');
  await expect(kind).toBeChecked();
  await page.getByRole('combobox', { name: /^Départ/ }).pressSequentially(world.ids.departureCode, { delay: 20 });
  await page.getByRole('option', { name: new RegExp(world.ids.departureCode) }).click();
  await field('Formule').selectOption({ label: 'Économique' });
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('combobox', { name: /^Client/ }).pressSequentially('Contrôle', { delay: 20 });
  await page.getByRole('option', { name: /Zineb Contrôle/ }).click();
  await expect(page.getByRole('heading', { name: 'Prix calculé par le serveur' })).toBeVisible();
  await settled(page);
  await page.getByRole('button', { name: 'Continuer' }).click();
  // The demonstration departure sells extras: a step of its own, passed without choosing any.
  await expect(page.getByRole('heading', { name: 'Options du départ' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.getByRole('heading', { name: 'Récapitulatif' })).toBeVisible();
  await page.getByRole('button', { name: 'Créer le devis' }).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/${UUID.source}$`));
  const id = page.url().match(UUID)[0];
  const ref = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  await settled(page);
  await page.getByRole('button', { name: 'Confirmer le dossier' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmer le dossier' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await settled(page);
  await picture(page, '3-sale-confirmed');

  await section('Caisse');
  await page.getByRole('combobox', { name: /^Caisse/ }).selectOption({ value: world.ids.desk });
  await field('Fond de caisse').fill('500');
  await page.getByRole('button', { name: 'Ouvrir la caisse' }).click();
  await expect(page.getByText('Caisse Essai est ouverte : vous pouvez encaisser.')).toBeVisible();

  await section('Encaisser');
  await page.getByRole('searchbox').first().pressSequentially(ref, { delay: 20 });
  await page.getByRole('main').getByText(ref).first().click();
  await expect(page.getByRole('heading', { name: 'Paiement reçu' })).toBeVisible();
  await field('Montant reçu').fill('5000');
  // 5 000,00 DH in cash and its 0,25 % stamp duty.
  await page.getByRole('button', { name: /^Encaisser 5\s012,50\sDH$/ }).click();
  await expect(page.getByText(/^Reçu .+ enregistré$/)).toBeVisible();
  const print = await page.getByRole('link', { name: 'Imprimer le reçu' }).getAttribute('href');
  await picture(page, '4-paid');
  expect(seen.take()).toEqual([]);

  // The receipt opens in a tab of its own, and Chrome makes paper of it: one A4 page.
  const paper = await context.newPage();
  await paper.goto(world.agency + print);
  await settled(paper);
  await expect(paper.getByText('Zineb Contrôle').first()).toBeVisible();
  const pdf = await paper.pdf({ path: path.join(FOLDER, '5-receipt.pdf'), format: 'A4', printBackground: true });
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length).toBeGreaterThan(0);
  sale = { id, ref };
  await context.close();
});

test('without the network: reload, take a payment, and send it when the network returns', async ({ browser }) => {
  test.skip(sale === null, 'the sale before it did not finish');
  const world = readWorld();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await signIn(page, world);

  // Everything of the build is on the device: a page never opened before must open too.
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null);
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const wanted = await fetch('/build-files.json').then((r) => r.json());
          const kept = new Set((await (await caches.open('bv-assets-v1')).keys()).map((request) => new URL(request.url).pathname));
          return wanted.filter((file) => file.startsWith('/assets/') && !kept.has(file)).length;
        }),
      { timeout: 60_000, message: 'files of the build not kept on the device yet' },
    )
    .toBe(0);

  await reloadSignedIn(page);
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, `/payments/new?booking_id=${sale.id}`);
  await expect(page.getByRole('heading', { name: 'Paiement reçu' })).toBeVisible();
  await settled(page);
  await page.evaluate(() => globalThis.__bvOfflineEngine.idle());

  // The cable is pulled out, and the page is loaded again.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Paiement reçu' })).toBeVisible();
  await expect(page.locator('.bv-lock')).toHaveCount(0);
  await expect(page.getByText('Pas de connexion').first()).toBeVisible();
  expect(await page.evaluate(() => fetch('/healthz', { cache: 'no-store' }).then(() => 'answered', () => 'cut'))).toBe('cut');
  await picture(page, '6-offline');

  await page.getByLabel(/^Montant reçu\s*\*?$/).fill('1000');
  await page.getByRole('button', { name: /^Encaisser 1\s002,50\sDH$/ }).click();
  await expect(page).toHaveURL(/\/print\/offline-receipts\//);
  await expect(page.getByText('Reçu provisoire').first()).toBeVisible();
  await expect(page.getByText(sale.ref).first()).toBeVisible();
  await expect(page.getByText(/Numéro de reçu légal\s*:/)).toHaveCount(0);
  await picture(page, '7-provisional-receipt');

  // The network is back: the payment goes by itself, once, and the receipt shows its legal number.
  await context.setOffline(false);
  await expect(page.getByText(/Numéro de reçu légal\s*:/)).toBeVisible({ timeout: 45_000 });
  await picture(page, '8-legal-number');
  const taken = await page.evaluate(async (id) => {
    const key = Object.values(globalThis.__bvLaunch ?? {})[0]?.key;
    const answer = await fetch(`/api/bookings/${id}/account`, { headers: { 'X-Requested-With': 'VoyageApp', 'X-Voyage-Launch': key } });
    return (await answer.json()).paid_minor;
  }, sale.id);
  expect(taken).toBe(600_000);
  await context.close();
});
