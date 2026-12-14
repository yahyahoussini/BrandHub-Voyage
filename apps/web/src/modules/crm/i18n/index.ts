// The crm dictionary: one file per group of pages, each with its three languages side by side.
import * as customers from './customers';
import * as errors from './errors';
import * as imports from './import';
import * as leads from './leads';
import * as organisations from './organisations';
import * as passport from './passport';

export const fr = { ...customers.fr, ...passport.fr, ...organisations.fr, ...leads.fr, ...imports.fr, ...errors.fr };
export const ar: typeof fr = { ...customers.ar, ...passport.ar, ...organisations.ar, ...leads.ar, ...imports.ar, ...errors.ar };
export const en: typeof fr = { ...customers.en, ...passport.en, ...organisations.en, ...leads.en, ...imports.en, ...errors.en };
