// The module's texts: French is the source, every key exists in the three languages (`typeof fr` checks it).
import * as common from './texts/common';
import * as costs from './texts/costs';
import * as fx from './texts/fx';
import * as payables from './texts/payables';
import * as profit from './texts/profit';

export const fr = { ...common.fr, ...payables.fr, ...costs.fr, ...fx.fr, ...profit.fr };
export const ar: typeof fr = { ...common.ar, ...payables.ar, ...costs.ar, ...fx.ar, ...profit.ar };
export const en: typeof fr = { ...common.en, ...payables.en, ...costs.en, ...fx.en, ...profit.en };
