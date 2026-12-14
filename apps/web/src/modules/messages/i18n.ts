// The messages module's texts: French (the source), Arabic and English, side by side so a missing one is seen.
// These are the words of the screens. The words of the messages themselves are in @voyage/shared (messages.ts) and in
// the agency's own wording.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];
/** Counted forms. Arabic has its own for one, two, a few (3–10) and many (11–99). */
type Counted = { fr: [one: string, other: string]; ar: [one: string, two: string, few: string, many: string, other: string]; en: [one: string, other: string] };

const TEXTS: Record<string, Tri> = {
  'messages.title': ['Messages WhatsApp', 'رسائل واتساب', 'WhatsApp messages'],
  'messages.person.title': ['Message WhatsApp', 'رسالة واتساب', 'WhatsApp message'],
  'messages.person.title_of': ['Message WhatsApp · {name}', 'رسالة واتساب · {name}', 'WhatsApp message · {name}'],
  'messages.person.subtitle': [
    "Le texte est préparé ici. Il part de votre WhatsApp, quand vous appuyez sur Envoyer dans WhatsApp.",
    'يُحضَّر النص هنا، ويُرسَل من واتساب الخاص بكم عند الضغط على «إرسال» داخل واتساب.',
    'The text is prepared here. It leaves from your WhatsApp, when you press Send in WhatsApp.',
  ],
  'messages.person.back': ['Retour à la fiche', 'العودة إلى البطاقة', 'Back to the customer'],
  'messages.person.not_found': ['Personne introuvable', 'الشخص غير موجود', 'Person not found'],
  'messages.person.not_found_hint': [
    "Cette fiche n'existe pas ou n'est plus accessible.",
    'هذه البطاقة غير موجودة أو لم يعد الوصول إليها ممكنًا.',
    'This record does not exist or can no longer be opened.',
  ],
  'messages.person.to_customers': ['Aller aux clients', 'الذهاب إلى الزبناء', 'Go to customers'],
  'messages.load_failed': ['Le message n’a pas pu être préparé.', 'تعذّر تحضير الرسالة.', 'The message could not be prepared.'],

  'messages.departure.title': ['Messages WhatsApp du départ', 'رسائل واتساب للرحلة', 'WhatsApp messages of the departure'],
  'messages.departure.title_of': ['Messages WhatsApp · {title}', 'رسائل واتساب · {title}', 'WhatsApp messages · {title}'],
  'messages.departure.back': ['Retour au départ', 'العودة إلى الرحلة', 'Back to the departure'],
  'messages.departure.not_found': ['Départ introuvable', 'الرحلة غير موجودة', 'Departure not found'],
  'messages.departure.not_found_hint': [
    "Ce départ n'existe pas ou n'est pas dans vos agences.",
    'هذه الرحلة غير موجودة أو ليست ضمن وكالاتكم.',
    'This departure does not exist or is not in your branches.',
  ],
  'messages.departure.to_departures': ['Aller aux départs', 'الذهاب إلى الرحلات', 'Go to departures'],
  'messages.departure.hint': [
    'Un message par voyageur. Ouvrez-les un par un : chaque ouverture est notée ici.',
    'رسالة لكل مسافر. افتحوها واحدة تلو الأخرى: كل فتح يُسجَّل هنا.',
    'One message per traveller. Open them one by one: each opening is noted here.',
  ],
  'messages.departure.hint_balance': [
    'Un message par dossier, adressé au client du dossier.',
    'رسالة لكل ملف، موجّهة إلى زبون الملف.',
    'One message per file, addressed to the customer of the file.',
  ],
  'messages.departure.only_concerned': ['Seulement les personnes concernées', 'المعنيّون فقط', 'Only the people concerned'],
  'messages.departure.empty': ['Aucun voyageur sur ce départ', 'لا يوجد مسافرون في هذه الرحلة', 'No traveller on this departure'],
  'messages.departure.empty_concerned': [
    "Personne n'est concerné par ce message pour le moment.",
    'لا أحد معنيّ بهذه الرسالة حاليًا.',
    'Nobody is concerned by this message for now.',
  ],
  'messages.counts.concerned': ['Concernés : {count} sur {total}', 'المعنيّون: {count} من {total}', 'Concerned: {count} of {total}'],
  'messages.counts.opened': ['Déjà ouverts : {count}', 'سبق فتحها: {count}', 'Already opened: {count}'],
  'messages.counts.without_number': ['Sans numéro : {count}', 'بدون رقم: {count}', 'Without a number: {count}'],

  'messages.field.kind': ['Message', 'الرسالة', 'Message'],
  'messages.field.locale': ['Langue du message', 'لغة الرسالة', 'Language of the message'],
  'messages.field.file': ['Dossier', 'الملف', 'File'],
  'messages.field.meeting_date': ['Jour de la réunion', 'يوم الاجتماع', 'Day of the meeting'],
  'messages.field.meeting_time': ['Heure', 'الساعة', 'Time'],
  'messages.field.meeting_place': ['Lieu', 'المكان', 'Place'],
  'messages.field.meeting_place_hint': ["Par exemple : à l'agence", 'مثلًا: في الوكالة', 'For example: at the agency'],
  'messages.field.text': ['Texte du message', 'نص الرسالة', 'Text of the message'],
  'messages.field.text_hint': [
    'Vous pouvez le corriger avant de l’ouvrir. La correction vaut pour ce message seulement.',
    'يمكنكم تصحيحه قبل فتحه. التصحيح يخصّ هذه الرسالة فقط.',
    'You can correct it before opening it. The correction is for this message only.',
  ],
  'messages.text.reset': ['Revenir au texte préparé', 'العودة إلى النص المُحضَّر', 'Return to the prepared text'],
  'messages.text.too_long': ['Le texte dépasse {max} caractères.', 'النص يتجاوز {max} حرفًا.', 'The text is longer than {max} characters.'],
  'messages.text.empty': ['Le texte est vide.', 'النص فارغ.', 'The text is empty.'],

  'messages.reason.nothing_missing': [
    'Aucune pièce ne manque pour ce voyageur : il n’y a rien à réclamer.',
    'لا تنقص أي وثيقة لهذا المسافر: لا شيء يُطلب.',
    'No paper is missing for this traveller: there is nothing to ask for.',
  ],
  'messages.reason.no_balance': ['Ce dossier est soldé : il n’y a rien à réclamer.', 'هذا الملف مُسدَّد: لا شيء يُطلب.', 'This file is paid in full: there is nothing to ask for.'],
  'messages.reason.no_departure': [
    "Ce dossier n'est pas rattaché à un départ : ce message ne s'applique pas.",
    'هذا الملف غير مرتبط برحلة: هذه الرسالة لا تنطبق.',
    'This file is not on a departure: this message does not apply.',
  ],
  'messages.reason.visa_not_ready': [
    "Le visa de ce voyageur n'est pas encore accordé.",
    'تأشيرة هذا المسافر لم تُمنح بعد.',
    'This traveller’s visa is not granted yet.',
  ],
  'messages.reason.short.nothing_missing': ['Rien ne manque', 'لا شيء ناقص', 'Nothing missing'],
  'messages.reason.short.no_balance': ['Soldé', 'مُسدَّد', 'Paid in full'],
  'messages.reason.short.no_departure': ['Sans départ', 'بدون رحلة', 'No departure'],
  'messages.reason.short.visa_not_ready': ['Visa pas encore accordé', 'التأشيرة لم تُمنح بعد', 'Visa not granted yet'],

  'messages.no_file.title': ['Aucun dossier en cours', 'لا يوجد ملف جارٍ', 'No open file'],
  'messages.no_file.text': [
    "Cette personne n'est sur aucun dossier en cours auquel ce message peut se rapporter.",
    'هذا الشخص ليس ضمن أي ملف جارٍ يمكن أن تتعلق به هذه الرسالة.',
    'This person is on no open file this message could be about.',
  ],
  'messages.no_number.title': ['Aucun numéro utilisable', 'لا يوجد رقم صالح', 'No usable number'],
  'messages.no_number.text': [
    'Ni cette personne ni le client du dossier n’ont un numéro complet, avec l’indicatif du pays (par exemple +212…).',
    'لا هذا الشخص ولا زبون الملف لديهما رقم كامل برمز البلد (مثلًا ‎+212…).',
    'Neither this person nor the customer of the file has a full number with its country code (for example +212…).',
  ],
  'messages.no_number.fix': ['Corriger la fiche', 'تصحيح البطاقة', 'Correct the record'],
  'messages.no_number.short': ['Aucun numéro', 'لا يوجد رقم', 'No number'],
  'messages.recipient.label': ['Destinataire', 'المرسَل إليه', 'Recipient'],
  'messages.recipient.via_customer': [
    'Ce voyageur n’a pas de numéro utilisable : le message va au client du dossier, {name}.',
    'هذا المسافر ليس له رقم صالح: الرسالة تذهب إلى زبون الملف، {name}.',
    'This traveller has no usable number: the message goes to the customer of the file, {name}.',
  ],
  'messages.recipient.via_customer_short': ['Par {name}', 'عبر {name}', 'Through {name}'],
  'messages.missing.title': ['Informations manquantes', 'معلومات ناقصة', 'Missing information'],
  'messages.missing.text': [
    'Le système ne connaît pas : {names}. Les passages qui en dépendent ont été retirés ou sont à compléter à la main.',
    'النظام لا يعرف: {names}. المقاطع المرتبطة بها حُذفت أو ينبغي إتمامها يدويًا.',
    'The system does not know: {names}. The passages that depend on them were removed or are to be completed by hand.',
  ],
  'messages.missing.short': ['À compléter : {names}', 'يُستكمل: {names}', 'To complete: {names}'],

  'messages.open': ['Ouvrir WhatsApp', 'فتح واتساب', 'Open WhatsApp'],
  'messages.open_again': ['Rouvrir WhatsApp', 'إعادة فتح واتساب', 'Open WhatsApp again'],
  'messages.open_for': ['Ouvrir WhatsApp pour {name}', 'فتح واتساب لـ {name}', 'Open WhatsApp for {name}'],
  'messages.opened_toast': ['Ouverture notée pour {name}', 'سُجِّل الفتح لـ {name}', 'Opening noted for {name}'],
  'messages.record_failed': [
    'WhatsApp s’est ouvert, mais l’ouverture n’a pas pu être notée : {reason}',
    'فُتح واتساب، لكن تعذّر تسجيل الفتح: {reason}',
    'WhatsApp opened, but the opening could not be noted: {reason}',
  ],
  'messages.last_opened': ['Ouvert le {date} par {user}', 'فُتحت يوم {date} من طرف {user}', 'Opened on {date} by {user}'],
  'messages.last_opened_nouser': ['Ouvert le {date}', 'فُتحت يوم {date}', 'Opened on {date}'],
  'messages.never_opened': ['Pas encore ouvert', 'لم تُفتح بعد', 'Not opened yet'],
  'messages.opened_note': [
    'Ouvert ne veut pas dire envoyé : seul WhatsApp sait si le message est parti.',
    '«فُتحت» لا تعني «أُرسلت»: واتساب وحده يعلم إن كانت الرسالة قد أُرسلت.',
    'Opened does not mean sent: only WhatsApp knows whether the message left.',
  ],

  'messages.row.correct': ['Corriger le texte', 'تصحيح النص', 'Correct the text'],
  'messages.row.correct_for': ['Corriger le texte pour {name}', 'تصحيح النص لـ {name}', 'Correct the text for {name}'],
  'messages.col.traveller': ['Voyageur', 'المسافر', 'Traveller'],
  'messages.col.customer': ['Client', 'الزبون', 'Customer'],
  'messages.col.file': ['Dossier', 'الملف', 'File'],
  'messages.col.number': ['Numéro', 'الرقم', 'Number'],
  'messages.col.text': ['Texte', 'النص', 'Text'],
  'messages.col.state': ['État', 'الحالة', 'State'],
  'messages.col.kind': ['Message', 'الرسالة', 'Message'],
  'messages.col.by': ['Par', 'من طرف', 'By'],
  'messages.col.to': ['Numéro', 'الرقم', 'Number'],
  'messages.col.trip': ['Voyage', 'السفر', 'Trip'],

  'messages.history.title': ['Messages WhatsApp ouverts', 'رسائل واتساب المفتوحة', 'WhatsApp messages opened'],
  'messages.history.subtitle': [
    'Ce que l’agence a préparé pour cette personne, du plus récent au plus ancien.',
    'ما حضّرته الوكالة لهذا الشخص، من الأحدث إلى الأقدم.',
    'What the agency prepared for this person, newest first.',
  ],
  'messages.history.empty': ['Aucun message ouvert pour cette personne', 'لم تُفتح أي رسالة لهذا الشخص', 'No message opened for this person'],
  'messages.history.load_failed': ['Les messages n’ont pas pu être chargés.', 'تعذّر تحميل الرسائل.', 'The messages could not be loaded.'],
  'messages.history.prepare': ['Préparer un message', 'تحضير رسالة', 'Prepare a message'],
  'messages.history.show_text': ['Voir le texte', 'عرض النص', 'Show the text'],

  'error.not_on_file': [
    "Cette personne n'est pas sur ce dossier, ou ce message ne s'y applique pas.",
    'هذا الشخص ليس ضمن هذا الملف، أو هذه الرسالة لا تنطبق عليه.',
    'This person is not on this file, or this message does not apply to it.',
  ],
  'error.unknown_number': [
    "Ce numéro n'est ni celui de la personne ni celui du client du dossier.",
    'هذا الرقم ليس رقم الشخص ولا رقم زبون الملف.',
    'This number is neither the person’s nor the file customer’s.',
  ],
};

const COUNTED: Record<string, Counted> = {
  'messages.opened_times': {
    fr: ['ouvert {count} fois', 'ouvert {count} fois'],
    ar: ['فُتحت مرة واحدة', 'فُتحت مرتين', 'فُتحت {count} مرات', 'فُتحت {count} مرة', 'فُتحت {count} مرة'],
    en: ['opened once', 'opened {count} times'],
  },
};

function build(): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  for (const [key, [f, a, e]] of Object.entries(TEXTS)) {
    fr[key] = f;
    ar[key] = a;
    en[key] = e;
  }
  for (const [key, forms] of Object.entries(COUNTED)) {
    fr[`${key}#one`] = forms.fr[0];
    fr[`${key}#other`] = forms.fr[1];
    en[`${key}#one`] = forms.en[0];
    en[`${key}#other`] = forms.en[1];
    const [one, two, few, many, other] = forms.ar;
    ar[`${key}#one`] = one;
    ar[`${key}#two`] = two;
    ar[`${key}#few`] = few;
    ar[`${key}#many`] = many;
    ar[`${key}#other`] = other;
  }
  return { fr, ar, en };
}

export const MESSAGES_DICTIONARY: Required<Dictionaries> = build();
