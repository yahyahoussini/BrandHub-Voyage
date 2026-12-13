// The settings dictionary: one file per page, each with its three languages side by side.
import * as agency from './agency';
import * as branches from './branches';
import * as errors from './errors';
import * as journal from './journal';
import * as roles from './roles';
import * as users from './users';

export const fr = { ...agency.fr, ...branches.fr, ...users.fr, ...roles.fr, ...journal.fr, ...errors.fr };
export const ar: typeof fr = { ...agency.ar, ...branches.ar, ...users.ar, ...roles.ar, ...journal.ar, ...errors.ar };
export const en: typeof fr = { ...agency.en, ...branches.en, ...users.en, ...roles.en, ...journal.en, ...errors.en };
