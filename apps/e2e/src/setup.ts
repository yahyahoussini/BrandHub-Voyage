// Runs before each test file: gives jsdom what the application needs from a browser, replaces `fetch` by the
// road to the real server, and makes every test start from a new browser profile.
import { configure } from '@testing-library/react';
import { afterAll, afterEach, beforeEach } from 'vitest';
import { browser, installBrowserGaps, resetBrowserProfile } from './browser';
import { closeApp, startServer, stopServer } from './harness';
import { createFetch, describeRequests, networkIdle, refusedRequests, requests, resetNetwork } from './network';

installBrowserGaps();
Object.defineProperty(globalThis, 'fetch', { value: createFetch(startServer), configurable: true, writable: true });

// Updates arrive when the server answers, as in a browser, not inside act(): tests wait for what they expect to see.
// Testing Library still wraps the events it sends, so what a click changes synchronously is on screen when it returns.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

// The server shares the machine with other test runs: a second is not always enough for an answer to show.
configure({ asyncUtilTimeout: 5_000 });

beforeEach(({ onTestFailed }) => {
  resetBrowserProfile();
  resetNetwork();
  onTestFailed(() => {
    console.error(`[e2e] what the page asked the server during the failed test (${requests().length} requests):\n${describeRequests()}`);
  });
});

afterEach(async () => {
  closeApp();
  // Whatever the page had asked for is allowed to finish before the next test changes the profile.
  await networkIdle();
  const problems = [...refusedRequests(), ...browser.unsupported.map((message) => `[e2e] the page relied on something jsdom cannot do, so this step did not happen as in a browser: ${message}`)];
  if (problems.length > 0) throw new Error(problems.join('\n'));
});

afterAll(async () => {
  await stopServer();
});
