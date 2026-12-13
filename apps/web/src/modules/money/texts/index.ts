// Every text of the module, one entry per key: [French, Arabic, English].
import { CASH } from './cash';
import { DOCUMENTS } from './documents';
import { ERRORS } from './errors';
import { LISTS } from './lists';
import { PAYMENT } from './payment';
import { PRINT } from './print';
import { SHARED } from './shared';
import type { Texts } from './tri';

export const TEXTS: Texts = {
  ...SHARED,
  ...PAYMENT,
  ...CASH,
  ...LISTS,
  ...DOCUMENTS,
  ...PRINT,
  ...ERRORS,
};
