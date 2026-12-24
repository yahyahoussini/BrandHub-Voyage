import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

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

/** The three languages of every module: needed at once by the menu and the titles, but apart from the program itself. */
function appChunk(id: string): string | undefined {
  if (/\/apps\/web\/src\/modules\/[^/]+\/(i18n|texts)(\/|\.ts)/.test(id) || id.endsWith('/core/shell-dictionary.ts')) return 'texts';
  return vendorChunk(id);
}

/** /build-files.json: every file of the build, which the service worker stores for the days without a connection. */
function buildFileList(): Plugin {
  return {
    name: 'voyage-build-file-list',
    apply: 'build',
    // Last of all: Vite itself takes files out of the bundle here (a script that only carried styles), and a file that
    // does not exist must not be on the list.
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = Object.keys(bundle)
          .filter((file) => file.startsWith('assets/') && !file.endsWith('.map'))
          .sort();
        this.emitFile({ type: 'asset', fileName: 'build-files.json', source: JSON.stringify(files.map((file) => `/${file}`)) });
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), buildFileList()],
  resolve: {
    // The two workspace packages are used from their sources: one build, one type system, no pre-build step.
    alias: [
      { find: /^@voyage\/ui$/, replacement: fromHere('../../packages/ui/src/index.ts') },
      { find: /^@voyage\/ui\//, replacement: fromHere('../../packages/ui/src/') },
      { find: /^@voyage\/shared$/, replacement: fromHere('../../packages/shared/src/index.ts') },
    ],
  },
  server: {
    port: 5173,
    // The API (and its session cookie) is reached through the dev server, so the browser sees one origin as in production.
    proxy: { '/api': { target: 'http://127.0.0.1:8080' } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: 'http://127.0.0.1:8080' } },
  },
  build: {
    // apps/server/src/core/config.ts looks for the agency app in apps/web/dist; static.ts caches /assets/ forever.
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { output: { manualChunks: appChunk } },
  },
});
