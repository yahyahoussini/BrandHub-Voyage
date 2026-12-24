// Every screen of the two applications in a real Chrome, in French and in Arabic, on a computer and on a phone.
// A screen fails on a script error, a refused request, a blank page, a "page not found", the wrong language or
// writing direction, or anything wider than the screen. A picture of each is kept in results/screens.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'playwright/test';
import { looksWrong, reloadSignedIn, settled, signIn, signInOffice, watch } from './lib/page.mjs';
import { OPENED_ELSEWHERE, agencyScreens, officeScreens } from './lib/screens.mjs';
import { readWorld } from './lib/world.mjs';

const REPO = path.resolve(import.meta.dirname, '..');
const SIZES = {
  computer: { viewport: { width: 1366, height: 768 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

const declared = (files) => new Set(files.flatMap((file) => [...fs.readFileSync(path.join(REPO, file), 'utf8').matchAll(/\{ path: '([^'*/][^'*]*)'/g)].map((m) => m[1])));

test('no screen is left out of the list', () => {
  const modules = fs.readdirSync(path.join(REPO, 'apps/web/src/modules')).map((name) => `apps/web/src/modules/${name}/index.tsx`);
  const agency = new Set([...agencyScreens({}).map(([route]) => route), ...OPENED_ELSEWHERE]);
  expect([...declared([...modules, 'apps/web/src/core/routes.tsx'])].filter((route) => !agency.has(route))).toEqual([]);
  const office = new Set(officeScreens({}).map(([route]) => route));
  expect([...declared(['apps/console/src/core/routes.tsx'])].filter((route) => !office.has(route))).toEqual([]);
});

async function openAll({ page, seen, origin, screens, lang, folder, size }) {
  fs.mkdirSync(folder, { recursive: true });
  const problems = [];
  seen.take();
  for (const [route, address] of screens) {
    const name = (address.split('?')[0].split('/').filter(Boolean).slice(0, 1).concat(route.split('/').slice(1)).join('-') || 'home').replace(/[^\w-]/g, '');
    let wrong = [];
    try {
      await page.goto(origin + address);
      await settled(page);
      wrong = await looksWrong(page, { lang });
    } catch (error) {
      wrong = [`did not finish loading: ${error.message.split('\n')[0]}`];
    }
    wrong.push(...seen.take());
    const shown = address.startsWith('/avis/') ? '/avis/…' : address;
    if (wrong.length > 0) problems.push(`${shown}\n${wrong.map((line) => `      ${line}`).join('\n')}`);
    const part = address.match(/\/(badges|tags|booklet)$/)?.[1];
    await page.screenshot({ path: path.join(folder, `${name}${part ? `-${part}` : ''}.jpg`), type: 'jpeg', quality: 55, fullPage: true, scale: 'css' }).catch(() => {});
    // Somebody is at the screen: the application does not lock itself in the middle.
    await page.mouse.move(20 + (problems.length % 5), 200).catch(() => {});
  }
  expect(problems, `${problems.length} of ${screens.length} screens, ${lang}, ${size}:\n\n  ${problems.join('\n  ')}\n`).toEqual([]);
}

for (const [size, device] of Object.entries(SIZES)) {
  for (const lang of ['fr', 'ar']) {
    test(`agency application, ${lang}, ${size}`, async ({ browser }) => {
      const world = readWorld();
      const context = await browser.newContext(device);
      // This tab stays open beside the other: like a person's second tab, it hands the launch key to each new page.
      const first = await context.newPage();
      await signIn(first, world);
      await first.evaluate(async (locale) => {
        const key = Object.values(globalThis.__bvLaunch ?? {})[0]?.key;
        const answer = await fetch('/api/auth/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'VoyageApp', 'X-Voyage-Launch': key }, body: JSON.stringify({ locale }) });
        if (!answer.ok) throw new Error(`language: ${answer.status}`);
      }, lang);
      await reloadSignedIn(first);
      const page = await context.newPage();
      await openAll({ page, seen: watch(page), origin: world.agency, screens: agencyScreens(world.ids), lang, size, folder: path.join(import.meta.dirname, 'results/screens', `agency-${lang}-${size}`) });
      await context.close();
    });

    test(`back office, ${lang}, ${size}`, async ({ browser }) => {
      const world = readWorld();
      const context = await browser.newContext(device);
      // The back office remembers the language in this browser (apps/console/src/core/i18n.tsx).
      await context.addInitScript((value) => window.localStorage.setItem('bvc.lang', value), lang);
      const first = await context.newPage();
      await signInOffice(first, world);
      const page = await context.newPage();
      await openAll({ page, seen: watch(page), origin: world.office, screens: officeScreens(world.ids), lang, size, folder: path.join(import.meta.dirname, 'results/screens', `office-${lang}-${size}`) });
      await context.close();
    });
  }
}
