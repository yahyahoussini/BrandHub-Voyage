// The module's texts: French is the source, every key exists in the three languages (`typeof fr` checks it).
import * as common from './texts/common';
import * as feedback from './texts/feedback';
import * as incidents from './texts/incidents';
import * as invitations from './texts/invitations';
import * as pub from './texts/public';
import * as suppliers from './texts/suppliers';

export const fr = { ...common.fr, ...feedback.fr, ...incidents.fr, ...invitations.fr, ...pub.fr, ...suppliers.fr };
export const ar: typeof fr = { ...common.ar, ...feedback.ar, ...incidents.ar, ...invitations.ar, ...pub.ar, ...suppliers.ar };
export const en: typeof fr = { ...common.en, ...feedback.en, ...incidents.en, ...invitations.en, ...pub.en, ...suppliers.en };
