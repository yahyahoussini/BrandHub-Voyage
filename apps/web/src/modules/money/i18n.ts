// The module's texts. Each entry is written [fr, ar, en] side by side (texts/*.ts), so a missing or drifting
// translation shows at a glance and a forgotten language is a type error. French is the source.
import type { Dictionaries, Dictionary } from '@voyage/ui';
import { TEXTS } from './texts';

function build(): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  for (const [key, [french, arabic, english]] of Object.entries(TEXTS)) {
    fr[key] = french;
    ar[key] = arabic;
    en[key] = english;
  }
  return { fr, ar, en };
}

export const { fr, ar, en } = build();
