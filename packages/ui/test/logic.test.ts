import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  COMMON_DICTIONARY,
  addDays,
  amountText,
  createApi,
  cx,
  enumKey,
  errorText,
  formatDate,
  formatNumber,
  formatPercent,
  isLockShortcut,
  mergeDictionaries,
  parseAmount,
  toIsoDate,
  translate,
  type Translate,
} from '../src/index';

describe('amounts', () => {
  it('writes minor units the way the product does', () => {
    expect(amountText(125000)).toBe('1 250,00');
    expect(amountText(5)).toBe('0,05');
    expect(amountText(-1250)).toBe('-12,50');
    expect(amountText(null)).toBe('');
  });

  it('reads what people type', () => {
    expect(parseAmount('1 250,00')).toEqual({ ok: true, minor: 125000 });
    expect(parseAmount('1250.5')).toEqual({ ok: true, minor: 125050 });
    expect(parseAmount('1 250,00')).toEqual({ ok: true, minor: 125000 });
    expect(parseAmount('١٢٥٠٫٥٠')).toEqual({ ok: true, minor: 125050 });
    expect(parseAmount('')).toEqual({ ok: true, minor: null });
  });

  it('refuses what is not an amount, and negatives unless allowed', () => {
    expect(parseAmount('12,')).toEqual({ ok: false });
    expect(parseAmount('abc')).toEqual({ ok: false });
    expect(parseAmount('12,345')).toEqual({ ok: false });
    expect(parseAmount('-12,5')).toEqual({ ok: false });
    expect(parseAmount('−12,5', true)).toEqual({ ok: true, minor: -1250 });
  });
});

describe('translations', () => {
  const merged = mergeDictionaries([
    COMMON_DICTIONARY,
    { fr: { 'x.hello': 'Bonjour {name}', 'x.only_fr': 'Seulement', 'x.count#one': '{count} hôtel', 'x.count#other': '{count} hôtels' }, ar: { 'x.hello': 'مرحبًا {name}' } },
    { fr: { 'common.save': 'Valider' } },
  ]);

  it('uses the language, then French, then the key', () => {
    expect(translate(merged, 'ar', 'x.hello', { name: 'Salma' })).toBe('مرحبًا Salma');
    expect(translate(merged, 'ar', 'x.only_fr')).toBe('Seulement');
    expect(translate(merged, 'en', 'x.missing')).toBe('x.missing');
  });

  it('lets a later source win and keeps unknown placeholders visible', () => {
    expect(translate(merged, 'fr', 'common.save')).toBe('Valider');
    expect(translate(merged, 'en', 'common.save')).toBe('Save');
    expect(translate(merged, 'fr', 'x.hello', {})).toBe('Bonjour {name}');
  });

  it('picks the plural form from count', () => {
    expect(translate(merged, 'fr', 'x.count', { count: 1 })).toBe('1 hôtel');
    expect(translate(merged, 'fr', 'x.count', { count: 12 })).toBe('12 hôtels');
  });

  it('has every common key and enum label in the three languages', () => {
    const keys = Object.keys(COMMON_DICTIONARY.fr);
    expect(keys.length).toBeGreaterThan(300);
    for (const key of keys) {
      expect(COMMON_DICTIONARY.ar[key], `ar ${key}`).toBeTruthy();
      expect(COMMON_DICTIONARY.en[key], `en ${key}`).toBeTruthy();
    }
    expect(COMMON_DICTIONARY.fr[enumKey('booking_status', 'confirmed')]).toBeTruthy();
    expect(COMMON_DICTIONARY.fr[enumKey('occupancy', 2)]).toBeTruthy();
  });
});

describe('formats', () => {
  it('writes dates with Western digits in the three languages', () => {
    // The month's abbreviation comes from the browser's own locale data: only its shape is fixed here.
    expect(formatDate('2027-02-10', 'fr')).toMatch(/^10 fév\S* 2027$/);
    expect(formatDate('2027-02-10', 'en')).toMatch(/^10 Feb\S* 2027$/);
    expect(formatDate('2027-02-10', 'ar')).toMatch(/10.*2027/);
    expect(formatDate('2027-02-10', 'fr', 'short')).toBe('10/02/2027');
    expect(formatDate(null, 'fr')).toBe('—');
    expect(formatDate('not a date', 'fr')).toBe('—');
  });

  it('groups numbers like amounts', () => {
    expect(formatNumber(12500.5, 'fr').replace(/\s/g, ' ')).toBe('12 500,5');
    expect(formatNumber(12500.5, 'ar').replace(/\s/g, ' ')).toBe('12 500,5');
    expect(formatNumber(12500.5, 'en')).toBe('12,500.5');
    expect(formatPercent(1050, 'fr').replace(/\s/g, ' ')).toBe('10,5 %');
    expect(formatNumber(null, 'fr')).toBe('—');
  });

  it('moves calendar days without drifting', () => {
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-28', 1)).toBe('2027-03-29');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('nope', 1)).toBe('');
    expect(toIsoDate(new Date(2027, 0, 5))).toBe('2027-01-05');
  });

  it('joins class names', () => {
    expect(cx('a', false, null, undefined, 'b', 0 as unknown as string)).toBe('a b');
  });
});

describe('error wording', () => {
  const merged = mergeDictionaries([COMMON_DICTIONARY, { fr: { 'error.guide_in_use': 'Affecté à {count} départ(s)' } }]);
  const t: Translate = (key, vars) => translate(merged, 'fr', key, vars);

  it('translates known codes, fills details, else shows the server message', () => {
    expect(errorText(new ApiError(403, 'forbidden', 'No'), t)).toBe(merged.fr['error.forbidden']);
    expect(errorText(new ApiError(409, 'guide_in_use', 'In use', { count: 3 }), t)).toBe('Affecté à 3 départ(s)');
    expect(errorText(new ApiError(409, 'some_rule', 'The departure is closed'), t)).toBe('The departure is closed');
    expect(errorText(new Error('boom'), t)).toBe('boom');
    expect(errorText(undefined, t)).toBe(merged.fr['common.error.unexpected']);
  });
});

describe('api client', () => {
  const answer = (status: number, body?: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
    new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

  function client(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return respond(String(input), init ?? {});
    });
    return { api: createApi({ prefix: '/api', fetch: fetcher as typeof fetch }), calls };
  }
  const headersOf = (init: RequestInit) => init.headers as Record<string, string>;

  it('builds addresses and leaves empty filters out', async () => {
    const { api, calls } = client(() => answer(200, { items: [], total: 0 }));
    await api.get('/hotels', { query: { search: 'Makkah Tower', limit: 25, offset: 0, city: '', star: null, tag: ['a', 'b'] } });
    expect(calls[0]?.url).toBe('/api/hotels?search=Makkah+Tower&limit=25&offset=0&tag=a&tag=b');
    expect(calls[0]?.init.credentials).toBe('include');
    expect(headersOf(calls[0]?.init ?? {})['X-Requested-With']).toBeUndefined();
    expect(api.url('hotels/1', { a: 1 })).toBe('/api/hotels/1?a=1');
  });

  it('marks writes and carries the idempotency key', async () => {
    const { api, calls } = client(() => answer(200, { id: '1' }));
    await api.post('/payments', { amount_minor: 100 }, { idempotencyKey: 'k-1' });
    const headers = headersOf(calls[0]?.init ?? {});
    expect(headers['X-Requested-With']).toBe('VoyageApp');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['Idempotency-Key']).toBe('k-1');
    expect(calls[0]?.init.body).toBe('{"amount_minor":100}');
    await api.del('/payments/1');
    expect(calls[1]?.init.body).toBeUndefined();
  });

  it('turns API errors into ApiError with field problems', async () => {
    const { api } = client(() => answer(400, { error: { code: 'validation', message: 'Invalid', details: { issues: [{ path: 'full_name', message: 'Too short' }, { path: 'lines.0.qty', message: 'Required' }] } } }));
    const error = await api.post('/guides', {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe('validation');
    expect(apiError.fieldErrors).toEqual({ full_name: 'Too short', 'lines.0.qty': 'Required' });
  });

  it('reports 401 to the session layer, and every failure to onError', async () => {
    const { api } = client(() => answer(401, { error: { code: 'unauthorized', message: 'Sign in first' } }));
    const seen: string[] = [];
    api.onUnauthorized = (error) => seen.push(`401:${error.code}`);
    api.onError = (error) => seen.push(`error:${error.code}`);
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(seen).toEqual(['401:unauthorized', 'error:unauthorized']);
  });

  it('names transport failures, unreadable answers and plain HTTP errors', async () => {
    const down = client(() => {
      throw new TypeError('fetch failed');
    });
    await expect(down.api.get('/x')).rejects.toMatchObject({ status: 0, code: 'network' });
    const garbled = client(() => answer(200, '<html>proxy</html>'));
    await expect(garbled.api.get('/x')).rejects.toMatchObject({ status: 200, code: 'bad_response' });
    const gateway = client(() => answer(502, '<html>Bad gateway</html>', { 'content-type': 'text/html' }));
    await expect(gateway.api.get('/x')).rejects.toMatchObject({ status: 502, code: 'http_502' });
  });

  it('lets a cancelled request through as an abort', async () => {
    const { api } = client(() => {
      throw new DOMException('Aborted', 'AbortError');
    });
    const seen: unknown[] = [];
    api.onError = (error) => seen.push(error);
    await expect(api.get('/x')).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual([]);
  });

  it('answers undefined for an empty body and text for non-JSON', async () => {
    const empty = client(() => answer(204));
    expect(await empty.api.del('/x')).toBeUndefined();
    const text = client(() => answer(200, 'ok', { 'content-type': 'text/plain' }));
    expect(await text.api.get('/x')).toBe('ok');
  });

  it('uploads the raw file with a type the server accepts', async () => {
    const { api, calls } = client(() => answer(200, { id: 'a1' }));
    await api.upload('/attachments', new Blob(['%PDF'], { type: 'application/pdf' }));
    await api.upload('/attachments', new Blob(['x'], { type: 'image/heic' }));
    expect(headersOf(calls[0]?.init ?? {})['Content-Type']).toBe('application/pdf');
    expect(headersOf(calls[1]?.init ?? {})['Content-Type']).toBe('application/octet-stream');
    expect(calls[0]?.init.body).toBeInstanceOf(Blob);
  });

  it('reads the file name of a download', async () => {
    const { api } = client(() => new Response('a;b', { status: 200, headers: { 'content-type': 'text/csv', 'content-disposition': "attachment; filename*=UTF-8''r%C3%A9servations.csv" } }));
    const file = await api.download('/bookings/export.csv');
    expect(file.filename).toBe('réservations.csv');
    expect(file.contentType).toBe('text/csv');
    expect(await file.blob.text()).toBe('a;b');
  });
});

describe('quick lock shortcut', () => {
  const key = (over: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; code: string; key: string }>) => ({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, code: '', key: '', ...over });

  it('is Ctrl + Shift + L, or Cmd + Shift + L, by the place of the key', () => {
    expect(isLockShortcut(key({ ctrlKey: true, shiftKey: true, code: 'KeyL', key: 'L' }))).toBe(true);
    expect(isLockShortcut(key({ metaKey: true, shiftKey: true, code: 'KeyL', key: 'l' }))).toBe(true);
    // An Arabic keyboard prints another letter on that key: the place decides.
    expect(isLockShortcut(key({ ctrlKey: true, shiftKey: true, code: 'KeyL', key: 'م' }))).toBe(true);
    // A keyboard that does not say which key it was: the letter decides.
    expect(isLockShortcut(key({ ctrlKey: true, shiftKey: true, code: '', key: 'L' }))).toBe(true);
  });

  it('is also Alt + Space, or Cmd + Space, where the system lets the page see them', () => {
    expect(isLockShortcut(key({ altKey: true, code: 'Space', key: ' ' }))).toBe(true);
    expect(isLockShortcut(key({ metaKey: true, code: 'Space', key: ' ' }))).toBe(true);
    expect(isLockShortcut(key({ altKey: true, code: '', key: ' ' }))).toBe(true);
    // A space being typed, or another program's combination, locks nothing.
    expect(isLockShortcut(key({ code: 'Space', key: ' ' }))).toBe(false);
    expect(isLockShortcut(key({ shiftKey: true, code: 'Space', key: ' ' }))).toBe(false);
    expect(isLockShortcut(key({ ctrlKey: true, code: 'Space', key: ' ' }))).toBe(false);
    expect(isLockShortcut(key({ altKey: true, metaKey: true, code: 'Space', key: ' ' }))).toBe(false);
    expect(isLockShortcut(key({ ctrlKey: true, altKey: true, code: 'Space', key: ' ' }))).toBe(false);
  });

  it('is nothing else', () => {
    expect(isLockShortcut(key({ ctrlKey: true, code: 'KeyL', key: 'l' }))).toBe(false);
    expect(isLockShortcut(key({ shiftKey: true, code: 'KeyL', key: 'L' }))).toBe(false);
    expect(isLockShortcut(key({ ctrlKey: true, shiftKey: true, altKey: true, code: 'KeyL', key: 'L' }))).toBe(false);
    expect(isLockShortcut(key({ ctrlKey: true, shiftKey: true, code: 'KeyK', key: 'K' }))).toBe(false);
    expect(isLockShortcut(key({ ctrlKey: true, shiftKey: true, code: 'Semicolon', key: 'l' }))).toBe(false);
  });
});
