// The dictionary: French is the source, Arabic and English are complete, and everything the server can say
// (refusal codes, journal actions) has its words. The server's sources are read as they stand, so a code or an
// action added there without a text here fails this test.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMON_DICTIONARY } from '@voyage/ui';
import { KNOWN_ACTIONS } from '../src/pages/journal/data';
import { CONSOLE_WORDS } from '../src/texts';

const LANGUAGES = ['fr', 'ar', 'en'] as const;
const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string))].sort();

function serverSources(): string {
  const moduleDir = fileURLToPath(new URL('../../server/src/modules/console/', import.meta.url));
  const files = readdirSync(moduleDir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => `${moduleDir}${name}`);
  files.push(fileURLToPath(new URL('../../server/src/core/console.ts', import.meta.url)));
  return files.map((file) => readFileSync(file, 'utf8')).join('\n');
}

describe('texts', () => {
  it('has every text in French, Arabic and English', () => {
    const missing = Object.entries(CONSOLE_WORDS)
      .filter(([, words]) => words.length !== 3 || words.some((text) => typeof text !== 'string' || text.trim() === ''))
      .map(([key]) => key);
    expect(missing).toEqual([]);
  });

  it('fills the same placeholders in the three languages', () => {
    const drifting: string[] = [];
    for (const [key, [french, arabic, english]] of Object.entries(CONSOLE_WORDS)) {
      const expected = placeholders(french);
      // A plural form may write its number in letters ("one line") instead of the count.
      const allowed = key.includes('#') ? [...expected, 'count'] : expected;
      for (const text of [arabic, english]) {
        const used = placeholders(text);
        const same = key.includes('#') ? used.every((name) => allowed.includes(name)) : used.join() === expected.join();
        if (!same) drifting.push(key);
      }
    }
    expect(drifting).toEqual([]);
  });

  it('gives every counted text the forms Arabic needs', () => {
    const counted = new Set(
      Object.keys(CONSOLE_WORDS)
        .filter((key) => key.includes('#'))
        .map((key) => key.slice(0, key.indexOf('#'))),
    );
    const incomplete = [...counted].filter((base) => ['one', 'two', 'few', 'many', 'other'].some((form) => !(`${base}#${form}` in CONSOLE_WORDS)));
    expect(incomplete).toEqual([]);
  });

  it('has a sentence for every refusal code the server can answer', () => {
    const source = serverSources();
    const codes = new Set<string>(['validation', 'not_found', 'conflict', 'forbidden', 'unauthorized', 'too_many_requests']);
    for (const match of source.matchAll(/ruleViolation\(\s*'([a-z_]+)'/g)) codes.add(match[1] as string);
    for (const match of source.matchAll(/new AppError\(\s*\d+,\s*'([a-z_]+)'/g)) codes.add(match[1] as string);
    expect(codes.size).toBeGreaterThan(15);
    for (const lang of LANGUAGES) {
      const index = LANGUAGES.indexOf(lang);
      const unworded = [...codes].filter((code) => !(CONSOLE_WORDS[`error.${code}`]?.[index] ?? COMMON_DICTIONARY[lang][`error.${code}`]));
      expect(unworded).toEqual([]);
    }
  });

  it('names every action the server writes to the journal', () => {
    const written = new Set([...serverSources().matchAll(/'((?:agency|subscription|plan|admin)\.[a-z_]+)'/g)].map((match) => match[1] as string));
    expect(written.size).toBeGreaterThan(15);
    expect([...written].filter((action) => !(KNOWN_ACTIONS as readonly string[]).includes(action))).toEqual([]);
    expect(KNOWN_ACTIONS.filter((action) => !(`journal.action.${action}` in CONSOLE_WORDS))).toEqual([]);
  });
});
