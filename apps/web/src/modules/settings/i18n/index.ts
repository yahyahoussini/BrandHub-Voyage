// The settings dictionary: one file per page, each with its three languages side by side.
import * as agency from './agency';
import * as branches from './branches';
import * as errors from './errors';

export const fr = { ...agency.fr, ...branches.fr, ...errors.fr };
export const ar: typeof fr = { ...agency.ar, ...branches.ar, ...errors.ar };
export const en: typeof fr = { ...agency.en, ...branches.en, ...errors.en };
