// Texts are written side by side in the three languages ([fr, ar, en]) so a missing or drifting translation shows
// at a glance; the kit wants one dictionary per language.
import type { Dictionaries, Dictionary } from '@voyage/ui';

export type Tri = readonly [fr: string, ar: string, en: string];

export function dictionaryOf(words: Record<string, Tri>): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  for (const [key, [french, arabic, english]] of Object.entries(words)) {
    fr[key] = french;
    ar[key] = arabic;
    en[key] = english;
  }
  return { fr, ar, en };
}
