// @vitest-environment jsdom
// The launch key in the browser: kept in the memory of the open pages, sent with every request, given to another tab
// that asks, and gone with the last window.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_HEADER, createLaunch } from '../src';

const memory = globalThis as { __bvLaunch?: Record<string, unknown> };

afterEach(() => {
  delete memory.__bvLaunch;
  vi.unstubAllGlobals();
});

describe('the launch key', () => {
  it('goes with every request once there is one, and never after it is forgotten', async () => {
    const sent: Array<Record<string, string>> = [];
    vi.stubGlobal('fetch', async (_input: string, init: RequestInit = {}) => {
      sent.push({ ...(init.headers as Record<string, string>) });
      return new Response('{}');
    });
    const launch = createLaunch('t1');
    await launch.fetch('/api/a', { headers: { Accept: 'x' } });
    launch.set('key-1');
    await launch.fetch('/api/a', { headers: { Accept: 'x' } });
    await launch.fetch('/api/a', { headers: new Headers({ Accept: 'x' }) });
    // Asking for a new key says so in the same header: that word is not overwritten.
    await launch.fetch('/api/auth/unlock', { headers: { [LAUNCH_HEADER]: 'new' } });
    launch.forget();
    await launch.fetch('/api/a');
    expect(sent.map((headers) => headers[LAUNCH_HEADER])).toEqual([undefined, 'key-1', 'key-1', 'new', undefined]);
  });

  it('is found in another open tab, and nowhere once every window is closed', async () => {
    const launch = createLaunch('t2');
    const stop = launch.serve();
    launch.set('key-2');
    const secret = launch.current();
    // The other tab: same application, its own memory.
    const tab = memory.__bvLaunch;
    delete memory.__bvLaunch;
    const opened = createLaunch('t2');
    const asked = opened.recover();
    // The first tab answers from its own memory.
    memory.__bvLaunch = tab;
    expect(await asked).toEqual(secret);
    stop();
    delete memory.__bvLaunch;
    expect(await createLaunch('t2').recover()).toBeNull();
  });

  it('keeps the same seal when the password is typed again, and the two applications apart', () => {
    const launch = createLaunch('t3');
    const seal = launch.seal();
    launch.set('key-3');
    expect(launch.seal()).toBe(seal);
    launch.set('key-4');
    expect(launch.current()).toEqual({ key: 'key-4', seal });
    expect(createLaunch('t3-console').current()).toBeNull();
  });
});
