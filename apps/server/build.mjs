// Bundles the server into one file: dist/server.js. npm packages stay external (installed next to it).
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  alias: { '@voyage/shared': '../../packages/shared/src/index.ts' },
  logLevel: 'info',
});
