// What the checks do and watch on a page of the applications.
import { expect } from 'playwright/test';
import { totpCode } from './world.mjs';

const BUSY = '[aria-busy="true"], .bv-spinner';

/** Refusals the applications expect and put in words: anything else a page gets refused is a failure. */
const EXPECTED = [
  [404, '/api/fx-rates/latest'], // an agency that has typed no exchange rate yet
  // A page opened afresh asks who is signed in before another tab has given it the launch key, then asks again.
  // When the key does not come the lock screen stays up, and looksWrong() says so.
  [423, '/api/auth/me'],
  [423, '/console-api/auth/me'],
];

/** Notes everything that goes wrong on a page from now on. take() gives it and starts again from nothing. */
export function watch(page) {
  let wrong = [];
  page.on('pageerror', (error) => wrong.push(`script error: ${error.message.split('\n')[0]}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) wrong.push(`console error: ${message.text().split('\n')[0].slice(0, 300)}`);
  });
  page.on('response', (answer) => {
    const { pathname } = new URL(answer.url());
    if (answer.status() >= 400 && !EXPECTED.some(([status, start]) => answer.status() === status && pathname.startsWith(start))) wrong.push(`${answer.status()} on ${answer.request().method()} ${pathname}`);
  });
  return {
    take: () => {
      const seen = wrong;
      wrong = [];
      return [...new Set(seen)];
    },
  };
}

/** Waits until the page has something to show and nothing is loading any more, for a third of a second in a row. */
export async function settled(page, timeout = 20_000) {
  await page.waitForFunction(
    (busy) => {
      const quiet = document.querySelector(busy) === null && (document.body?.innerText.trim().length ?? 0) > 0;
      window.__quietSince = quiet ? (window.__quietSince ?? performance.now()) : undefined;
      return quiet && performance.now() - window.__quietSince > 350;
    },
    BUSY,
    { timeout, polling: 50 },
  );
}

/** What is wrong with the page as it stands: nothing on it, not a page, or something wider than the screen. */
export async function looksWrong(page, { lang }) {
  return page.evaluate(
    ({ lang }) => {
      const wrong = [];
      const root = document.documentElement;
      const named = (el) => {
        const words = el.innerText?.replace(/\s+/g, ' ').trim().slice(0, 40);
        return `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}${words ? ` "${words}"` : ''}`;
      };
      const text = (document.querySelector('main') ?? document.body).innerText.replace(/\s+/g, ' ').trim();
      if (text.length < 20) wrong.push(`blank page (${text.length} characters)`);
      if (/Page introuvable|الصفحة غير موجودة|Page not found/.test(text)) wrong.push('the application says this page does not exist');
      if (document.querySelector('.bv-lock')) wrong.push('the lock screen is up');
      if (root.lang !== lang || root.dir !== (lang === 'ar' ? 'rtl' : 'ltr')) wrong.push(`the page is in "${root.lang}" (${root.dir}), not in "${lang}"`);
      const over = root.scrollWidth - root.clientWidth;
      if (over > 1) {
        // The innermost elements that stick out, not counting what scrolls inside a frame of its own.
        const framed = (el) => {
          for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return true;
          return false;
        };
        const out = [...document.body.querySelectorAll('*')].filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.right > root.clientWidth + 1 || box.left < -1) && !framed(el);
        });
        const names = out.filter((el) => !out.some((other) => other !== el && el.contains(other))).map(named);
        wrong.push(`${over}px wider than the screen: ${[...new Set(names)].slice(0, 4).join(', ') || 'no single element found'}`);
      }

      // What an eye would see at once: words printed over other words, and a button under something else.
      const cut = (el, box) => {
        // The part of a box that is really shown, or null: hidden for screen readers only, floating, scrolled away.
        let { left, top, right, bottom } = box;
        for (let up = el; up && up !== document.documentElement; up = up.parentElement) {
          const style = getComputedStyle(up);
          if (style.clipPath !== 'none' || style.clip !== 'auto' || style.position === 'fixed' || style.position === 'sticky' || Number(style.opacity) === 0) return null;
          if (style.overflowX !== 'visible' && up !== document.body) {
            const frame = up.getBoundingClientRect();
            [left, top, right, bottom] = [Math.max(left, frame.left), Math.max(top, frame.top), Math.min(right, frame.right), Math.min(bottom, frame.bottom)];
          }
        }
        return right - left > 2 && bottom - top > 2 ? { left, top, right, bottom } : null;
      };
      const pieces = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const el = node.parentElement;
        if (node.data.trim() === '' || !el.checkVisibility({ visibilityProperty: true }) || el.closest('option, svg, script, style')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          // Letters are lower than their line: tight lines may touch.
          const inset = box.height * 0.28;
          const shown = cut(el, { left: box.left, right: box.right, top: box.top + inset, bottom: box.bottom - inset });
          if (shown) pieces.push({ node, el, ...shown });
        }
      }
      const printed = new Set();
      for (let i = 0; i < pieces.length && printed.size < 4; i += 1) {
        for (let j = i + 1; j < pieces.length; j += 1) {
          const [a, b] = [pieces[i], pieces[j]];
          if (a.node === b.node) continue;
          const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (width > 3 && height > 2) printed.add(`${named(a.el)} on ${named(b.el)}`);
        }
      }
      if (printed.size > 0) wrong.push(`words over words: ${[...printed].slice(0, 4).join('; ')}`);
      const under = [...document.querySelectorAll('button, a[href]')].filter((el) => {
        const box = el.getBoundingClientRect();
        const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
        if (box.width < 8 || box.height < 8 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || !el.checkVisibility({ visibilityProperty: true }) || cut(el, box) === null) return false;
        const hit = document.elementFromPoint(x, y);
        if (hit === null || el.contains(hit) || hit.contains(el)) return false;
        for (let up = hit; up; up = up.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(up).position)) return false; // a bar the page slides under
        return true;
      });
      if (under.length > 0) wrong.push(`covered by something else: ${under.slice(0, 4).map(named).join('; ')}`);
      return wrong;
    },
    { lang },
  );
}

/** Signs in on the page itself, as a person does. */
export async function signIn(page, world) {
  await page.goto(`${world.agency}/`);
  await page.locator('input[type="email"]').fill(world.owner.email);
  await page.locator('input[autocomplete="current-password"]').fill(world.owner.password);
  await page.keyboard.press('Enter');
  await expect(page.locator('header.app-header')).toBeVisible();
  await settled(page);
}

export async function signInOffice(page, world) {
  await page.goto(`${world.office}/`);
  await page.locator('input[type="email"]').fill(world.admin.email);
  await page.locator('input[autocomplete="current-password"]').fill(world.admin.password);
  await page.keyboard.press('Enter');
  const code = page.locator('input[autocomplete="one-time-code"]');
  await code.fill(totpCode(world.admin.totp));
  await page.keyboard.press('Enter');
  await expect(page.locator('header.con-header')).toBeVisible();
  await expect(code).toHaveCount(0);
  await settled(page);
}

/** The reload button: the page comes back signed in, because the service worker hands the launch key over. */
export async function reloadSignedIn(page) {
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null);
  await page.reload();
  await expect(page.locator('header.app-header')).toBeVisible();
  await expect(page.locator('.bv-lock')).toHaveCount(0);
  await settled(page);
}
