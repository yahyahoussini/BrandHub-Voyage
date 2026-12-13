// The module's dictionary: every text of the sales screens in French (source), Arabic and English.
// Texts are kept by page under ./texts; each entry holds its three languages side by side.
import { CREATE } from './texts/create';
import { FILE } from './texts/file';
import { LIST } from './texts/list';
import { PRINT } from './texts/print';
import { SHARED } from './texts/shared';
import { buildDictionaries } from './texts/tri';

export const dictionaries = buildDictionaries([SHARED, CREATE, FILE, LIST, PRINT]);
export const { fr, ar, en } = dictionaries;
