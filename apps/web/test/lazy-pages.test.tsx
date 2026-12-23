// Pages arrive when they are opened, and a trip carries its name in the reader's language.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tripTitleIn } from '../src/core/tripTitle';

const MODULES = path.resolve(__dirname, '../src/modules');

describe('pages in files of their own', () => {
  it('no module loads one of its pages with the application', () => {
    for (const name of fs.readdirSync(MODULES)) {
      const file = path.join(MODULES, name, 'index.tsx');
      if (!fs.existsSync(file)) continue;
      const source = fs.readFileSync(file, 'utf8');
      expect(source, name).not.toMatch(/^import \{[^}]*Page\b[^}]*\} from '\.\//m);
      // Every page named in lazyPage() exists in the file it names.
      for (const [, from, page] of source.matchAll(/lazyPage\(\(\) => import\('([^']+)'\), '(\w+)'\)/g)) {
        const target = ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((end) => path.resolve(MODULES, name, `${from}${end}`)).find((one) => fs.existsSync(one));
        expect(target, `${name}: ${from}`).toBeDefined();
        expect(fs.readFileSync(target as string, 'utf8'), `${name}: ${page}`).toMatch(page === 'default' ? /^export default /m : new RegExp(`export (?:(?:async )?function|const|\\{[^}]*)\\s*\\b${page}\\b`));
      }
    }
  });
});

describe("a trip's name", () => {
  it('is the Arabic one on an Arabic screen when there is one, and the main one otherwise', () => {
    const trip = { title: 'Omra du Ramadan', title_ar: 'عمرة رمضان' };
    expect(tripTitleIn('ar', trip)).toBe('عمرة رمضان');
    expect(tripTitleIn('fr', trip)).toBe('Omra du Ramadan');
    expect(tripTitleIn('en', trip)).toBe('Omra du Ramadan');
    expect(tripTitleIn('ar', { title: 'Circuit des villes impériales', title_ar: null })).toBe('Circuit des villes impériales');
    expect(tripTitleIn('ar', { departure_title: 'Omra', departure_title_ar: 'عمرة' })).toBe('عمرة');
    expect(tripTitleIn('fr', { departure_title: null })).toBe('');
  });
});
