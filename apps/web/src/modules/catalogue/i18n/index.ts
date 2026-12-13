// The catalogue dictionary: one file per group of pages, each with its three languages side by side.
import * as contracts from './contracts';
import * as errors from './errors';
import * as hotels from './hotels';
import * as services from './services';
import * as shared from './shared';
import * as suppliers from './suppliers';

export const fr = { ...shared.fr, ...suppliers.fr, ...hotels.fr, ...services.fr, ...contracts.fr, ...errors.fr };
export const ar: typeof fr = { ...shared.ar, ...suppliers.ar, ...hotels.ar, ...services.ar, ...contracts.ar, ...errors.ar };
export const en: typeof fr = { ...shared.en, ...suppliers.en, ...hotels.en, ...services.en, ...contracts.en, ...errors.en };
