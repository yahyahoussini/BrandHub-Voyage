// The harness checked against itself: what it promises about the road between the page and the server
// (files both ways, cookies, refusals, cancelled requests) and about the browser stand-ins.
import { describe, expect, it } from 'vitest';
import { browser, cookiesForApi, createAgency, networkIdle, openApp, refusedRequests, requests, signInAs, takeRefusedRequests } from '../src/harness';

// The smallest picture there is: one transparent pixel.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (char) => char.charCodeAt(0));

interface Attachment {
  id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

describe('files', () => {
  it('go up as the raw body and come back byte for byte, through the application\'s own API client', async () => {
    const { agency } = await signInAs('owner');
    await openApp('/');
    const { api, saveBlob } = await import('../../web/src/core/api');

    const picked = new File([PNG], 'logo agence.png', { type: 'image/png' });
    const stored = await api.upload<Attachment>('/attachments', picked, { query: { entity_type: 'agency', kind: 'logo', file_name: picked.name } });
    expect(stored).toMatchObject({ file_name: 'logo agence.png', mime_type: 'image/png', size_bytes: PNG.length });
    // The home page's own requests may still be in flight, so look for the upload itself.
    expect(requests().filter((exchange) => exchange.method === 'POST' && exchange.path.startsWith('/api/attachments')).at(-1)).toMatchObject({ method: 'POST', status: 200, requestBody: `<${PNG.length} bytes image/png>` });
    // The server really has it, for this agency.
    expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM attachment WHERE id = $1', [stored.id]))).toBe(1);

    const file = await api.download(`/attachments/${stored.id}/download`);
    expect(file.blob).toBeInstanceOf(Blob);
    expect(file.contentType).toBe('image/png');
    expect(file.filename).toBe('logo agence.png');
    expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(PNG);

    // The browser's "save" flow: the file is handed over, the page stays where it is.
    saveBlob(file.blob, stored.file_name);
    expect(browser.downloads).toHaveLength(1);
    expect(browser.downloads[0]?.filename).toBe('logo agence.png');
    expect(await browser.downloads[0]?.bytes()).toEqual(PNG);
    expect(browser.unsupported).toEqual([]);

    // An ArrayBuffer body travels the same way; what is not a picture or a PDF is refused by the server, in its words.
    const refused = await fetch('/api/attachments?entity_type=agency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'VoyageApp' },
      body: new TextEncoder().encode('ceci n’est pas une image').buffer,
    });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: { code: 'unsupported_file' } });
  });
});

describe('the road to the server', () => {
  it('keeps the session in a cookie the page cannot read, per browser profile', async () => {
    const { user } = await signInAs('viewer');
    expect(document.cookie).toBe('');
    expect(cookiesForApi()).toMatch(/^vsid=[\w-]+$/);
    const me = await fetch('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.headers.get('set-cookie')).toBeNull();
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe(user.email);
    // Without credentials the cookie stays home, as in a browser.
    expect((await fetch('/api/auth/me', { credentials: 'omit' })).status).toBe(401);
  });

  it('starts every test signed out', async () => {
    expect(cookiesForApi()).toBe('');
    expect((await fetch('/api/auth/me')).status).toBe(401);
    expect(requests()).toHaveLength(1);
  });

  it('refuses everything that is not this origin\'s /api, and says so', async () => {
    await createAgency();
    for (const address of ['https://example.org/data.json', '/console-api/auth/me', '/assets/app.js', 'http://voyage.test:8080/api/auth/me']) {
      await expect(fetch(address)).rejects.toThrow(/the harness does not serve/);
    }
    await expect(fetch('/api/auth/login', { method: 'POST', body: new FormData() })).rejects.toThrow(/a kind the server never takes/);
    // Each of these would fail the test that caused it; this test is about them, so it takes them off the list.
    expect(refusedRequests()).toHaveLength(5);
    expect(takeRefusedRequests().join('\n')).toContain('GET https://example.org/data.json');
    expect(requests()).toHaveLength(0);
  });

  it('lets the page stop waiting while the server finishes', async () => {
    await signInAs('owner');
    const controller = new AbortController();
    const pending = fetch('/api/auth/me', { signal: controller.signal });
    const sent = (): boolean => requests().some((exchange) => exchange.path === '/api/auth/me');
    while (!sent()) await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    // The request had left: the server answers it all the same, to nobody.
    await networkIdle();
    expect(requests().at(-1)).toMatchObject({ path: '/api/auth/me', aborted: true, status: 200 });

    // Given up before it left: the server never hears of it.
    const count = requests().length;
    const early = new AbortController();
    const unsent = fetch('/api/auth/me', { signal: early.signal });
    early.abort();
    await expect(unsent).rejects.toMatchObject({ name: 'AbortError' });
    const already = new AbortController();
    already.abort();
    await expect(fetch('/api/auth/me', { signal: already.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await networkIdle();
    expect(requests()).toHaveLength(count);
  });

  it('demands the application header on writes, as the server does in production', async () => {
    const agency = await createAgency();
    const bare = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: agency.owner.email, password: agency.owner.password }) });
    expect(bare.status).toBe(403);
    expect(await bare.json()).toMatchObject({ error: { code: 'csrf' } });
    expect(cookiesForApi()).toBe('');
  });
});

describe('the browser stand-ins', () => {
  it('write down a print, a window opened, and what jsdom cannot do', () => {
    window.print();
    window.open('/print/receipts/12');
    expect(browser.prints).toBe(1);
    expect(browser.opened).toEqual(['http://voyage.test/print/receipts/12']);

    window.scrollTo(0, 0);
    document.body.scrollIntoView();
    expect(browser.unsupported).toEqual([]);
    // confirm() has no person to answer it here: it is written down, and would fail the test that relied on it.
    window.confirm('Supprimer ?');
    expect(browser.unsupported).toEqual(["Not implemented: Window's confirm() method"]);
    browser.unsupported = [];
  });

  it('answer the layout questions the kit asks without inventing sizes', () => {
    document.body.innerHTML = '<div><button id="shown">a</button><div hidden><button id="hidden">b</button></div></div><dialog id="dialog"></dialog>';
    const shown = document.getElementById('shown') as HTMLElement;
    expect(shown.getClientRects()).toHaveLength(1);
    expect(shown.getBoundingClientRect().width).toBe(0);
    expect((document.getElementById('hidden') as HTMLElement).getClientRects()).toHaveLength(0);
    expect(document.createElement('button').getClientRects()).toHaveLength(0);
    expect(window.matchMedia('(min-width: 960px)').matches).toBe(true);
    expect(navigator.languages).toEqual(['fr-FR', 'fr']);

    const dialog = document.getElementById('dialog') as HTMLDialogElement;
    let closed = 0;
    dialog.addEventListener('close', () => (closed += 1));
    dialog.showModal();
    expect(dialog.open).toBe(true);
    dialog.close('ok');
    expect([dialog.open, dialog.returnValue, closed]).toEqual([false, 'ok', 1]);
    new ResizeObserver(() => undefined).observe(shown);
    new IntersectionObserver(() => undefined).observe(shown);
  });
});
