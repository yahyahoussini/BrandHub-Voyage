// The messages an agent sends a customer by WhatsApp, prepared by the system and sent by hand (a wa.me link):
// their kinds, the values each one can carry, the product's own wording, and how a wording becomes a message.
// The server fills them; the settings screen shows the same defaults and checks the same value names.
import type { Locale } from './enums';
import type { Permission } from './permissions';

export const WHATSAPP_MESSAGE_KINDS = ['missing_documents', 'balance_due', 'meeting_invitation', 'programme', 'visa_ready'] as const;
export type WhatsappMessageKind = (typeof WHATSAPP_MESSAGE_KINDS)[number];

/**
 * Who may prepare each kind: the people who already see what the message says. Any one of the listed rights is enough.
 * Missing papers and a visa are the visa desk's; a balance is the file's; the meeting and the programme are the departure's.
 */
export const WHATSAPP_KIND_PERMISSIONS: Record<WhatsappMessageKind, readonly Permission[]> = {
  missing_documents: ['visa.read'],
  balance_due: ['bookings.read'],
  meeting_invitation: ['departures.read', 'bookings.read'],
  programme: ['departures.read', 'bookings.read'],
  visa_ready: ['visa.read'],
};

/** The longest message the system records: WhatsApp itself cuts a link far beyond this. */
export const WHATSAPP_BODY_MAX = 4000;

/** The agency's own wording, per kind and language. A language left out uses the product's wording. */
export type WhatsappTemplates = Partial<Record<WhatsappMessageKind, Partial<Record<Locale, string>>>>;

export const WHATSAPP_TEMPLATE_MAX = 1000;

/** Every value a wording may name, whatever the message. */
export const WHATSAPP_VALUE_NAMES = [
  'prenom',
  'nom',
  'agence',
  'telephone_agence',
  'voyage',
  'date_depart',
  'date_retour',
  'documents',
  'date_limite',
  'dossier',
  'solde',
  'echeance',
  'date_reunion',
  'heure_reunion',
  'lieu_reunion',
  'programme',
  'point_rdv',
  'numero_visa',
] as const;
export type WhatsappValueName = (typeof WHATSAPP_VALUE_NAMES)[number];

const EVERYWHERE = ['prenom', 'nom', 'agence', 'telephone_agence'] as const satisfies readonly WhatsappValueName[];

/** The values a wording may name between braces, per kind. The names are French, like the rest of the product's source. */
export const WHATSAPP_PLACEHOLDERS: Record<WhatsappMessageKind, readonly WhatsappValueName[]> = {
  missing_documents: [...EVERYWHERE, 'voyage', 'date_depart', 'documents', 'date_limite'],
  balance_due: [...EVERYWHERE, 'dossier', 'voyage', 'solde', 'echeance'],
  meeting_invitation: [...EVERYWHERE, 'voyage', 'date_depart', 'date_reunion', 'heure_reunion', 'lieu_reunion'],
  programme: [...EVERYWHERE, 'voyage', 'date_depart', 'date_retour', 'programme', 'point_rdv'],
  visa_ready: [...EVERYWHERE, 'voyage', 'date_depart', 'numero_visa'],
};

/**
 * The product's wording. A passage between square brackets is dropped when one of its values is unknown, so a
 * sentence never ends on "before ." when the departure has no deadline.
 */
export const WHATSAPP_DEFAULT_TEXTS: Record<WhatsappMessageKind, Record<Locale, string>> = {
  missing_documents: {
    fr: 'Bonjour {prenom}, pour votre voyage {voyage}[ (départ le {date_depart})], il nous manque encore : {documents}.[ Merci de nous les remettre avant le {date_limite}.] {agence}',
    ar: 'السلام عليكم {prenom}، بخصوص رحلتكم {voyage}[ (المغادرة يوم {date_depart})]، ما زالت تنقصنا الوثائق التالية: {documents}.[ المرجو تسليمها قبل {date_limite}.] {agence}',
    en: 'Hello {prenom}, for your trip {voyage}[ (leaving on {date_depart})], we are still missing: {documents}.[ Please bring them before {date_limite}.] {agence}',
  },
  balance_due: {
    fr: 'Bonjour {prenom}, il reste {solde} à régler pour votre dossier {dossier}[ ({voyage})][, à payer avant le {echeance}]. Merci. {agence}',
    ar: 'السلام عليكم {prenom}، المبلغ المتبقي لملفكم {dossier}[ ({voyage})] هو {solde}[، المرجو أداؤه قبل {echeance}]. شكرا لكم. {agence}',
    en: 'Hello {prenom}, {solde} remains to be paid for your file {dossier}[ ({voyage})][, due before {echeance}]. Thank you. {agence}',
  },
  meeting_invitation: {
    fr: 'Bonjour {prenom}, vous êtes invité(e) à la réunion de préparation de votre voyage {voyage} le {date_reunion}[ à {heure_reunion}][, {lieu_reunion}]. Votre présence est importante. {agence}',
    ar: 'السلام عليكم {prenom}، ندعوكم لحضور الاجتماع التحضيري لرحلتكم {voyage} يوم {date_reunion}[ على الساعة {heure_reunion}][، {lieu_reunion}]. حضوركم مهم. {agence}',
    en: 'Hello {prenom}, you are invited to the preparation meeting for your trip {voyage} on {date_reunion}[ at {heure_reunion}][, {lieu_reunion}]. Please come. {agence}',
  },
  programme: {
    fr: 'Bonjour {prenom}, voici le programme de votre voyage {voyage} :\n{programme}[\nRendez-vous : {point_rdv}]\n{agence}[ – {telephone_agence}]',
    ar: 'السلام عليكم {prenom}، هذا برنامج رحلتكم {voyage}:\n{programme}[\nمكان اللقاء: {point_rdv}]\n{agence}[ – {telephone_agence}]',
    en: 'Hello {prenom}, here is the programme of your trip {voyage}:\n{programme}[\nMeeting point: {point_rdv}]\n{agence}[ – {telephone_agence}]',
  },
  visa_ready: {
    fr: 'Bonjour {prenom}, bonne nouvelle : votre visa pour {voyage} est prêt[ (n° {numero_visa})].[ Départ le {date_depart}.] {agence}',
    ar: 'السلام عليكم {prenom}، بشرى سارة: تأشيرتكم لرحلة {voyage} جاهزة[ (رقم {numero_visa})].[ المغادرة يوم {date_depart}.] {agence}',
    en: 'Hello {prenom}, good news: your visa for {voyage} is ready[ (no. {numero_visa})].[ Departure on {date_depart}.] {agence}',
  },
};

const NAME = /\{([^{}]*)\}/g;

/** The names between braces that this kind of message does not know: a typing mistake that would reach the customer as it is. */
export function unknownPlaceholders(kind: WhatsappMessageKind, text: string): string[] {
  const known: readonly string[] = WHATSAPP_PLACEHOLDERS[kind];
  const unknown = new Set<string>();
  for (const match of text.matchAll(NAME)) {
    const name = match[1] ?? '';
    if (!known.includes(name)) unknown.add(name);
  }
  return [...unknown];
}

/** Square brackets must come in pairs and not inside one another. */
export function bracketsBalanced(text: string): boolean {
  let open = false;
  for (const char of text) {
    if (char === '[') {
      if (open) return false;
      open = true;
    } else if (char === ']') {
      if (!open) return false;
      open = false;
    }
  }
  return !open;
}

export interface FilledMessage {
  body: string;
  /** Values the wording names outside any bracketed passage and that are unknown: the message has a hole there. */
  missing: string[];
}

/**
 * Puts the values in a wording. A bracketed passage with an unknown value disappears; an unknown value elsewhere
 * leaves nothing in its place and is reported, so the screen can tell the agent to complete the message.
 */
export function fillWhatsappText(text: string, values: Record<string, string | null | undefined>): FilledMessage {
  const missing = new Set<string>();
  const valueOf = (name: string): string => (values[name] ?? '').trim();
  const optional = text.replace(/\[([^[\]]*)\]/g, (_whole, passage: string) => {
    for (const match of passage.matchAll(NAME)) if (valueOf(match[1] ?? '') === '') return '';
    return passage;
  });
  const body = optional.replace(NAME, (_whole, name: string) => {
    const value = valueOf(name);
    if (value === '') missing.add(name);
    return value;
  });
  return {
    // What a dropped value leaves behind: doubled spaces, a space before a full stop.
    body: body
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/ ([.,])/g, '$1').trim())
      .join('\n')
      .trim(),
    missing: [...missing],
  };
}

/** The wording in use: the agency's when it wrote one for this language, else the product's. */
export function whatsappText(templates: WhatsappTemplates | null | undefined, kind: WhatsappMessageKind, locale: Locale): string {
  const own = templates?.[kind]?.[locale];
  return own !== undefined && own.trim() !== '' ? own : WHATSAPP_DEFAULT_TEXTS[kind][locale];
}

/**
 * The digits WhatsApp wants after wa.me/: country code first, no "+", no spaces. A number kept without its
 * country code (a short or foreign local number) cannot be reached that way: null.
 */
export function whatsappDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const text = phone.trim();
  if (!text.startsWith('+')) return null;
  const digits = text.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** The link that opens WhatsApp on that number with the message typed in, ready to send. */
export function whatsappLink(digits: string, body: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
}
