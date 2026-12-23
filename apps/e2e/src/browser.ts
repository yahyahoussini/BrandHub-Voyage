// What a browser has and jsdom does not, and what the "person at the screen" would see leave the page:
// a file saved, a print asked, a window opened. jsdom has no layout engine: nothing here invents sizes or
// positions, the stand-ins only keep the application's own code paths running.

export interface Download {
  /** The name the page asked the browser to save the file under. */
  filename: string;
  blob: Blob;
  /** The file's bytes. */
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

interface BrowserState {
  /** Files the page handed to the browser's "save" flow (a link with `download` that was clicked). */
  downloads: Download[];
  /** How many times the page asked to print. */
  prints: number;
  /** Addresses the page asked to open in another window. */
  opened: string[];
  /** Things the page did that jsdom cannot do (a real navigation, window.confirm…): the harness cannot vouch for them. */
  unsupported: string[];
  /** navigator.languages: what the person's browser prefers before any profile is known. */
  languages: string[];
}

const DEFAULT_LANGUAGES = ['fr-FR', 'fr'];

export const browser: BrowserState = { downloads: [], prints: 0, opened: [], unsupported: [], languages: [...DEFAULT_LANGUAGES] };

const objectUrls = new Map<string, Blob>();
let objectUrlCount = 0;

function define(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, configurable: true, writable: true });
}

function defineIfMissing(target: object, name: string, value: unknown): void {
  if (!(name in target)) define(target, name, value);
}

/** Layout observers have nothing to observe here: they accept everything and never report. */
class SilentObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): unknown[] {
    return [];
  }
}

function isRendered(element: Element): boolean {
  if (!element.isConnected) return false;
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.hasAttribute('hidden')) return false;
    if (node instanceof HTMLElement && node.style.display === 'none') return false;
  }
  return true;
}

function installLayoutStandIns(): void {
  const noop = (): void => undefined;
  defineIfMissing(globalThis, 'ResizeObserver', SilentObserver);
  defineIfMissing(globalThis, 'IntersectionObserver', SilentObserver);
  // jsdom has these on window but only to say "not implemented".
  for (const name of ['scrollTo', 'scroll', 'scrollBy']) define(window, name, noop);
  for (const name of ['scrollTo', 'scroll', 'scrollBy', 'scrollIntoView']) defineIfMissing(Element.prototype, name, noop);
  defineIfMissing(window, 'requestIdleCallback', (callback: () => void) => setTimeout(callback, 0));
  defineIfMissing(window, 'cancelIdleCallback', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));

  // The kit asks "does this element have a box?" to find what Tab can reach inside a dialog. Without layout the
  // honest answer available is: one box when the element is in the page and not switched off by `hidden` or an
  // inline display:none. Sizes stay zero.
  const original = Element.prototype.getBoundingClientRect;
  define(Element.prototype, 'getClientRects', function getClientRects(this: Element) {
    const rects = isRendered(this) ? [original.call(this)] : [];
    return Object.assign(rects, { item: (index: number) => rects[index] ?? null });
  });
}

function installDialog(): void {
  const proto = HTMLDialogElement.prototype;
  defineIfMissing(proto, 'show', function show(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  defineIfMissing(proto, 'showModal', function showModal(this: HTMLDialogElement) {
    if (this.hasAttribute('open')) throw new DOMException('The dialog is already open', 'InvalidStateError');
    this.setAttribute('open', '');
  });
  defineIfMissing(proto, 'close', function close(this: HTMLDialogElement, returnValue?: string) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    if (returnValue !== undefined) this.returnValue = returnValue;
    this.dispatchEvent(new Event('close'));
  });
}

function installFiles(): void {
  define(URL, 'createObjectURL', (blob: Blob): string => {
    objectUrlCount += 1;
    const href = `blob:${window.location.origin}/e2e-${objectUrlCount}`;
    objectUrls.set(href, blob);
    return href;
  });
  define(URL, 'revokeObjectURL', (href: string): void => {
    objectUrls.delete(href);
  });

  // A click on <a download href="blob:…"> is how a page saves a file. A browser starts a download and stays on
  // the page; jsdom would try to navigate. The file is kept for the test to read instead.
  document.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[download]') : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      const blob = objectUrls.get(link.href);
      if (!blob) return;
      event.preventDefault();
      browser.downloads.push({
        filename: link.download,
        blob,
        bytes: async () => new Uint8Array(await blob.arrayBuffer()),
        text: () => blob.text(),
      });
    },
    true,
  );
}

function installWindowActions(): void {
  define(window, 'print', () => {
    browser.prints += 1;
  });
  define(window, 'open', (address?: string | URL) => {
    browser.opened.push(new URL(String(address ?? 'about:blank'), window.location.href).href);
    return null;
  });
  Object.defineProperty(window.navigator, 'languages', { get: () => [...browser.languages], configurable: true });
  Object.defineProperty(window.navigator, 'language', { get: () => browser.languages[0] ?? 'fr-FR', configurable: true });

  // Whatever jsdom still answers with "Not implemented" (a real navigation, confirm(), canvas…) is written down:
  // a step that went through it did not happen the way it would in a browser, and the test must say so.
  const virtualConsole = (globalThis as { jsdom?: { virtualConsole?: { on(event: string, listener: (error: Error & { type?: string }) => void): void } } }).jsdom?.virtualConsole;
  virtualConsole?.on('jsdomError', (error) => {
    if (error.type === 'not-implemented' || /^Not implemented/i.test(error.message)) browser.unsupported.push(error.message);
  });
}

let installed = false;

/** Called once per test file by the setup file, before any application code is loaded. */
export function installBrowserGaps(): void {
  if (installed) return;
  installed = true;
  installLayoutStandIns();
  installDialog();
  installFiles();
  installWindowActions();
}

/**
 * A new browser profile: nothing stored, nothing on the page, French preferred, at the first address.
 * Cookies are the network layer's (resetNetwork).
 */
export function resetBrowserProfile(): void {
  browser.downloads = [];
  browser.prints = 0;
  browser.opened = [];
  browser.unsupported = [];
  browser.languages = [...DEFAULT_LANGUAGES];
  objectUrls.clear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  // What the application kept "on the device" for working offline (no IndexedDB in jsdom: it lives in memory).
  delete (globalThis as { __bvOfflineDisk?: unknown }).__bvOfflineDisk;
  // The key of the launch: a reload finds it again, another browser does not.
  delete (globalThis as { __bvLaunch?: unknown }).__bvLaunch;
  window.history.replaceState(null, '', '/');
  document.body.replaceChildren();
  document.body.removeAttribute('style');
  document.title = 'BrandHub Voyage';
  // As apps/web/index.html ships it.
  document.documentElement.lang = 'fr';
  document.documentElement.dir = 'ltr';
}
