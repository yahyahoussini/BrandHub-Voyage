// Every text of the back office. French is the source; Arabic and English are complete (test/texts.test.ts checks it).
import type { Dictionaries } from '@voyage/ui';
import { ADMINS_TEXTS } from './admins';
import { AGENCIES_TEXTS } from './agencies';
import { ERRORS_TEXTS } from './errors';
import { JOURNAL_TEXTS } from './journal';
import { OVERVIEW_TEXTS } from './overview';
import { PLANS_TEXTS } from './plans';
import { SHELL_TEXTS } from './shell';
import { SUBSCRIPTIONS_TEXTS } from './subscriptions';
import { dictionaryOf, type Tri } from './tri';

export const CONSOLE_WORDS: Record<string, Tri> = {
  ...SHELL_TEXTS,
  ...ERRORS_TEXTS,
  ...OVERVIEW_TEXTS,
  ...SUBSCRIPTIONS_TEXTS,
  ...AGENCIES_TEXTS,
  ...JOURNAL_TEXTS,
  ...PLANS_TEXTS,
  ...ADMINS_TEXTS,
};

/** A stable array, as I18nProvider asks. */
export const CONSOLE_DICTIONARIES: ReadonlyArray<Dictionaries> = [dictionaryOf(CONSOLE_WORDS)];
