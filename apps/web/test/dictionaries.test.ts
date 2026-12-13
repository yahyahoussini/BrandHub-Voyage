// @vitest-environment jsdom
// The screens' texts are one dictionary per language, merged from the shell, the shared kit and every module.
// A key two of them define with different words would show whichever loads last: none may.
import { describe, expect, it } from 'vitest';
// The application first, in the order the browser loads it, then the modules it found.
import { App } from '../src/App';
import { modules } from '../src/core/registry';
import { COMMON_DICTIONARY, type Dictionaries } from '@voyage/ui';
import { SHELL_DICTIONARY } from '../src/core/shell-dictionary';

const folders = Object.keys(import.meta.glob('../src/modules/*/index.tsx')).map((file) => file.split('/').at(-2));

describe('texts of the screens', () => {
  it('loads every module and gives each key one wording per language', () => {
    const sources: Array<[string, Dictionaries]> = [
      ['shared kit', COMMON_DICTIONARY],
      ['shell', SHELL_DICTIONARY],
    ];
    expect(App).toBeTypeOf('function');
    // Every folder is a module the application really loaded: none was skipped for being read half-built.
    expect(modules.map((module) => module.id).sort()).toEqual([...folders].sort());
    for (const module of modules) if (module.i18n) sources.push([module.id, module.i18n]);

    const clashes: string[] = [];
    for (const lang of ['fr', 'ar', 'en'] as const) {
      const seen = new Map<string, { from: string; text: unknown }>();
      for (const [from, dictionaries] of sources) {
        for (const [key, text] of Object.entries(dictionaries[lang] ?? {})) {
          const before = seen.get(key);
          if (before && JSON.stringify(before.text) !== JSON.stringify(text)) clashes.push(`${lang} ${key}: ${before.from} / ${from}`);
          else if (!before) seen.set(key, { from, text });
        }
      }
    }
    expect(clashes).toEqual([]);
  });
});
