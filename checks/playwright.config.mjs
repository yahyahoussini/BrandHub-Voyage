// The Google Chrome already on the machine (channel "chrome"): no browser is downloaded.
import { defineConfig } from 'playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.mjs',
  globalSetup: './lib/setup.mjs',
  outputDir: 'results/run',
  // One server and one agency for all: the checks go one after the other, and a failure is looked at, not tried again.
  workers: 1,
  retries: 0,
  timeout: 12 * 60_000,
  expect: { timeout: 15_000 },
  // The list is all that is written: no trace and no video, which would hold what was typed.
  reporter: [['list'], ['json', { outputFile: 'results/report.json' }]],
  use: { channel: 'chrome', headless: true, trace: 'off', video: 'off', screenshot: 'off', locale: 'fr-MA', timezoneId: 'Africa/Casablanca', actionTimeout: 15_000, navigationTimeout: 30_000 },
});
