// A text in the three languages of the product, in this order: français, العربية, English.
// Writing the three side by side makes a missing translation a type error.
import type { Dictionaries } from '@voyage/ui';

export type Tri = readonly [fr: string, ar: string, en: string];

export function buildDictionaries(tables: ReadonlyArray<Record<string, Tri>>): Required<Dictionaries> {
  const fr: Record<string, string> = {};
  const ar: Record<string, string> = {};
  const en: Record<string, string> = {};
  for (const table of tables) {
    for (const [key, [f, a, e]] of Object.entries(table)) {
      fr[key] = f;
      ar[key] = a;
      en[key] = e;
    }
  }
  return { fr, ar, en };
}
