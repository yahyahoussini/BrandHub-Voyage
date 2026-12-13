import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const fromHere = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

// Vendor code changes rarely and the application often: separate files let browsers keep the big, stable part cached.
function vendorChunk(id: string): string | undefined {
  // Styles stay together in the application's one stylesheet (the font's @font-face rules come from node_modules).
  if (!id.includes('/node_modules/') || id.endsWith('.css')) return undefined;
  if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
  if (/\/node_modules\/(react-router|react-router-dom|cookie|set-cookie-parser)\//.test(id)) return 'router';
  if (id.includes('/node_modules/@tanstack/')) return 'query';
  if (id.includes('/node_modules/lucide-react/')) return 'icons';
  return 'vendor';
}

// The back office is served at the root of its own host (voyage.brandhubos.cloud). On a development server with no
// CONSOLE_HOST, apps/server/src/core/static.ts serves the same build under /console/: build it for that address with
// `npx vite build --base=/console/` (the router reads the base it was built with).
export default defineConfig({
  plugins: [react()],
  resolve: {
    // The two workspace packages are used from their sources: one build, one type system, no pre-build step.
    alias: [
      { find: /^@voyage\/ui$/, replacement: fromHere('../../packages/ui/src/index.ts') },
      { find: /^@voyage\/ui\//, replacement: fromHere('../../packages/ui/src/') },
      { find: /^@voyage\/shared$/, replacement: fromHere('../../packages/shared/src/index.ts') },
    ],
  },
  server: {
    port: 5174,
    // The API (and its session cookie) is reached through the dev server, so the browser sees one origin as in production.
    proxy: { '/console-api': { target: 'http://127.0.0.1:8080' } },
  },
  preview: {
    port: 4174,
    proxy: { '/console-api': { target: 'http://127.0.0.1:8080' } },
  },
  build: {
    // apps/server/src/core/config.ts looks for the back office in apps/console/dist; static.ts caches /assets/ forever.
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { output: { manualChunks: vendorChunk } },
  },
});
