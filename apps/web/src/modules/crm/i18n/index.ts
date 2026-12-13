// The crm dictionary: one file per group of pages, each with its three languages side by side.
import * as customers from './customers';
import * as errors from './errors';
import * as leads from './leads';
import * as organisations from './organisations';

export const fr = { ...customers.fr, ...organisations.fr, ...leads.fr, ...errors.fr };
export const ar: typeof fr = { ...customers.ar, ...organisations.ar, ...leads.ar, ...errors.ar };
export const en: typeof fr = { ...customers.en, ...organisations.en, ...leads.en, ...errors.en };
