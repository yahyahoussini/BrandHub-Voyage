import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const fromHere = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@voyage\/ui$/, replacement: fromHere('../../packages/ui/src/index.ts') },
      { find: /^@voyage\/ui\//, replacement: fromHere('../../packages/ui/src/') },
      { find: /^@voyage\/shared$/, replacement: fromHere('../../packages/shared/src/index.ts') },
    ],
  },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://voyage.test/' } },
    include: ['test/**/*.e2e.test.tsx'],
    globalSetup: ['src/global-setup.ts'],
    setupFiles: ['src/setup.ts'],
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
