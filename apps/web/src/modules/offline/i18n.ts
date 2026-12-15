// The offline module's texts: French (the source), Arabic and English, side by side so a missing one is seen.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];

const TEXTS: Record<string, Tri> = {
  'offline.nav': ['Hors connexion', 'دون اتصال', 'Offline'],
  'offline.title': ['Travail hors connexion', 'العمل دون اتصال', 'Working offline'],
  'offline.subtitle': [
    "Ce que cet appareil garde quand internet coupe, et ce qu'il enverra au retour de la connexion.",
    'ما يحفظه هذا الجهاز عند انقطاع الإنترنت، وما سيرسله عند عودة الاتصال.',
    'What this device keeps when the internet drops, and what it will send when the connection returns.',
  ],
  'offline.not_ready': ['Cet appareil ne garde rien pour le moment', 'هذا الجهاز لا يحفظ شيئًا حاليًا', 'This device keeps nothing for now'],
  'offline.not_ready_text': [
    "Le travail hors connexion démarre à la connexion, quand le serveur répond. Rechargez la page avec la connexion pour l'activer.",
    'يبدأ العمل دون اتصال عند تسجيل الدخول حين يجيب الخادم. أعد تحميل الصفحة مع وجود الاتصال لتفعيله.',
    'Working offline starts at sign-in, when the server answers. Reload the page with the connection to turn it on.',
  ],
  'offline.state.online': ['Connecté', 'متصل', 'Connected'],
  'offline.state.offline': ['Pas de connexion', 'لا يوجد اتصال', 'No connection'],
  'offline.device': ['Cet appareil', 'هذا الجهاز', 'This device'],
  'offline.device_code': ['Série des reçus provisoires', 'سلسلة الوصولات المؤقتة', 'Provisional receipt series'],
  'offline.last_sync': ['Dernier envoi', 'آخر إرسال', 'Last sent'],
  'offline.never': ['Jamais', 'أبدًا', 'Never'],
  'offline.send_now': ['Envoyer maintenant', 'إرسال الآن', 'Send now'],
  'offline.save': ['Préparer pour le hors connexion', 'التحضير للعمل دون اتصال', 'Get ready for offline'],
  'offline.save_hint': [
    "Enregistre sur l'appareil les départs, les dossiers récents et leur compte, et les listes des formulaires. Les pages que vous ouvrez sont aussi gardées.",
    'يحفظ على الجهاز الرحلات والملفات الأخيرة وحساباتها وقوائم الاستمارات. الصفحات التي تفتحها تُحفظ أيضًا.',
    'Saves on the device the departures, the recent files and their account, and the lists the forms pick from. Pages you open are kept too.',
  ],
  'offline.saving': ['Enregistrement… {done} / {total}', 'جارٍ الحفظ… {done} / {total}', 'Saving… {done} / {total}'],
  'offline.saved': ['{saved} pages enregistrées sur cet appareil.', 'تم حفظ {saved} صفحة على هذا الجهاز.', '{saved} pages saved on this device.'],
  'offline.saved_some': [
    '{saved} pages enregistrées, {failed} non enregistrées (pas de connexion ou pas de droit).',
    'تم حفظ {saved} صفحة، ولم تُحفظ {failed} (لا اتصال أو لا صلاحية).',
    '{saved} pages saved, {failed} not saved (no connection, or no right to them).',
  ],
  'offline.devices': ['Appareils', 'الأجهزة', 'Devices'],
  'offline.online_only_title': ['Ce qui attend toujours la connexion', 'ما ينتظر الاتصال دائمًا', 'What always waits for the connection'],
  'offline.online_only_text': [
    "Confirmer une place ou une chambre, publier le rooming, annuler un dossier, les totaux et la caisse du jour : faits sans connexion, la même place, le même lit ou le même montant pourrait compter deux fois.",
    'تأكيد مقعد أو غرفة، نشر توزيع الغرف، إلغاء ملف، المجاميع وصندوق اليوم: إن تمت دون اتصال قد يُحتسب نفس المقعد أو السرير أو المبلغ مرتين.',
    "Confirming a seat or a room, publishing rooming, cancelling a file, totals and the day's cash desk: done offline, the same seat, bed or amount could be counted twice.",
  ],

  'offline.section.review': ['À décider', 'للحسم', 'To decide'],
  'offline.section.review_hint': [
    "Le serveur n'a pas accepté ces changements. Rien n'est perdu tant que vous n'avez pas décidé.",
    'لم يقبل الخادم هذه التغييرات. لا يضيع شيء ما دمت لم تقرر.',
    'The server did not accept these changes. Nothing is lost until you decide.',
  ],
  'offline.section.waiting': ["En attente d'envoi", 'في انتظار الإرسال', 'Waiting to be sent'],
  'offline.section.waiting_hint': [
    "Envoyés dans l'ordre où ils ont été faits, dès que la connexion revient. Chacun ne compte qu'une fois, même envoyé deux fois.",
    'تُرسل بالترتيب الذي تمت به فور عودة الاتصال. كل واحد يُحتسب مرة واحدة حتى لو أُرسل مرتين.',
    'Sent in the order they were made, as soon as the connection returns. Each one counts once, even if sent twice.',
  ],
  'offline.section.sent': ['Envoyés récemment', 'أُرسلت مؤخرًا', 'Sent recently'],
  'offline.empty.review': ['Rien à décider.', 'لا شيء للحسم.', 'Nothing to decide.'],
  'offline.empty.waiting': ['Rien en attente.', 'لا شيء في الانتظار.', 'Nothing waiting.'],
  'offline.empty.sent': ['Rien envoyé ces 14 derniers jours.', 'لم يُرسل شيء خلال 14 يومًا الماضية.', 'Nothing sent in the last 14 days.'],

  'offline.kind.customer': ['Nouveau client', 'عميل جديد', 'New customer'],
  'offline.kind.customer_edit': ['Modification de client', 'تعديل عميل', 'Customer edit'],
  'offline.kind.booking': ['Nouveau dossier', 'ملف جديد', 'New file'],
  'offline.kind.booking_edit': ['Modification de dossier', 'تعديل ملف', 'File edit'],
  'offline.kind.payment': ['Encaissement', 'قبض', 'Payment'],

  'offline.status.waiting': ['En attente', 'في الانتظار', 'Waiting'],
  'offline.status.sending': ['Envoi…', 'جارٍ الإرسال…', 'Sending…'],
  'offline.status.sent': ['Envoyé', 'أُرسل', 'Sent'],
  'offline.status.refused': ['Refusé', 'مرفوض', 'Refused'],
  'offline.status.conflict': ['En conflit', 'في تعارض', 'In conflict'],

  'offline.col.what': ['Changement', 'التغيير', 'Change'],
  'offline.col.made': ['Fait le', 'تم في', 'Made on'],
  'offline.col.status': ['État', 'الحالة', 'Status'],
  'offline.made_at': ['Fait le {date}', 'تم في {date}', 'Made on {date}'],
  'offline.provisional': ['Reçu provisoire {no}', 'وصل مؤقت {no}', 'Provisional receipt {no}'],
  'offline.legal': ['Reçu {no} (numéro légal)', 'الوصل {no} (الرقم القانوني)', 'Receipt {no} (legal number)'],
  'offline.print_provisional': ['Imprimer le reçu provisoire', 'طباعة الوصل المؤقت', 'Print the provisional receipt'],
  'offline.print_legal': ['Imprimer le reçu', 'طباعة الوصل', 'Print the receipt'],
  'offline.open_record': ['Ouvrir', 'فتح', 'Open'],
  'offline.refusal': ['Refus du serveur : {message}', 'رفض الخادم: {message}', "The server's refusal: {message}"],
  'offline.retry': ['Renvoyer', 'إعادة الإرسال', 'Send again'],
  'offline.discard': ['Abandonner', 'التخلي', 'Give up'],
  'offline.discard_title': ['Abandonner ce changement ?', 'التخلي عن هذا التغيير؟', 'Give up this change?'],
  'offline.discard_text': [
    "Il ne sera jamais envoyé. Le journal de l'agence garde une ligne : ce qui a été abandonné, quand il avait été fait et pourquoi.",
    'لن يُرسل أبدًا. يحتفظ سجل الوكالة بسطر: ما تم التخلي عنه، ومتى تم، ولماذا.',
    "It will never be sent. The agency's journal keeps a line: what was given up, when it was made and why.",
  ],
  'offline.discard_payment_text': [
    "Le reçu provisoire {no} a peut-être été remis au client. Il ne sera jamais enregistré : reprenez contact avec le client. Le journal de l'agence garde une ligne avec ce numéro.",
    'ربما سُلّم الوصل المؤقت {no} للعميل. لن يُسجّل أبدًا: تواصل مع العميل. يحتفظ سجل الوكالة بسطر بهذا الرقم.',
    "Provisional receipt {no} may have been handed to the customer. It will never be recorded: contact the customer. The agency's journal keeps a line with this number.",
  ],
  'offline.discard_confirm': ['Abandonner', 'التخلي', 'Give up'],
  'offline.discard_reason': ['Abandonné après refus : {message}', 'تم التخلي بعد الرفض: {message}', 'Given up after refusal: {message}'],
  'offline.discarded': ['Changement abandonné, noté au journal.', 'تم التخلي عن التغيير وتسجيله في السجل.', 'Change given up, noted in the journal.'],

  'offline.conflict_text': [
    "Quelqu'un a modifié la même fiche pendant que cet appareil était hors connexion. Rien n'a été écrasé. C'est à vous de choisir quelle version reste ; l'autre est notée au journal.",
    'قام شخص بتعديل نفس البطاقة بينما كان هذا الجهاز دون اتصال. لم يُكتب فوق أي شيء. اختر النسخة التي تبقى؛ الأخرى تُسجّل في السجل.',
    'Someone changed the same record while this device was offline. Nothing was overwritten. You choose which version stays; the other is noted in the journal.',
  ],
  'offline.conflict.field': ['Champ', 'الحقل', 'Field'],
  'offline.conflict.mine': ['Sur cet appareil', 'على هذا الجهاز', 'On this device'],
  'offline.conflict.theirs': ['Sur le serveur maintenant', 'على الخادم الآن', 'On the server now'],
  'offline.keep_mine': ['Garder ma version', 'الإبقاء على نسختي', 'Keep my version'],
  'offline.keep_theirs': ['Garder celle du serveur', 'الإبقاء على نسخة الخادم', "Keep the server's"],
  'offline.kept_theirs': ['Version du serveur gardée ; la vôtre est notée au journal.', 'تم الإبقاء على نسخة الخادم؛ نسختك مسجلة في السجل.', "The server's version stays; yours is noted in the journal."],
  'offline.reason.kept_theirs': ["Conflit : la version du serveur a été gardée", 'تعارض: تم الإبقاء على نسخة الخادم', "Conflict: the server's version was kept"],

  'offline.devices.title': ['Appareils hors connexion', 'أجهزة العمل دون اتصال', 'Offline devices'],
  'offline.devices.subtitle': [
    "Chaque connexion crée un appareil, avec sa série de reçus provisoires. Retirer un appareil rend illisible ce qu'il garde et refuse ce qu'il n'a pas encore envoyé.",
    'كل تسجيل دخول ينشئ جهازًا بسلسلة وصولاته المؤقتة. سحب جهاز يجعل ما يحفظه غير مقروء ويرفض ما لم يرسله بعد.',
    'Each sign-in creates a device, with its own provisional receipt series. Revoking a device makes what it keeps unreadable and refuses what it has not sent yet.',
  ],
  'offline.devices.back': ['Retour au travail hors connexion', 'العودة إلى العمل دون اتصال', 'Back to working offline'],
  'offline.devices.all': ["Tous les appareils de l'agence", 'كل أجهزة الوكالة', "All the agency's devices"],
  'offline.devices.mine': ['Mes appareils', 'أجهزتي', 'My devices'],
  'offline.devices.col.code': ['Série', 'السلسلة', 'Series'],
  'offline.devices.col.label': ['Appareil', 'الجهاز', 'Device'],
  'offline.devices.col.user': ['Utilisateur', 'المستخدم', 'User'],
  'offline.devices.col.created': ['Créé le', 'أُنشئ في', 'Created'],
  'offline.devices.col.seen': ['Vu le', 'شوهد في', 'Last seen'],
  'offline.devices.col.offline': ['Dernier travail hors connexion', 'آخر عمل دون اتصال', 'Last offline work'],
  'offline.devices.col.receipts': ['Reçus provisoires', 'وصولات مؤقتة', 'Provisional receipts'],
  'offline.devices.col.state': ['État', 'الحالة', 'Status'],
  'offline.devices.active': ['Actif', 'نشط', 'Active'],
  'offline.devices.revoked': ['Retiré le {date}', 'سُحب في {date}', 'Revoked on {date}'],
  'offline.devices.this_one': ['Cet appareil', 'هذا الجهاز', 'This device'],
  'offline.devices.revoke': ['Retirer', 'سحب', 'Revoke'],
  'offline.devices.revoke_title': ["Retirer l'appareil {code} ?", 'سحب الجهاز {code}؟', 'Revoke device {code}?'],
  'offline.devices.revoke_text': [
    "Ce qu'il garde devient illisible et ce qu'il n'a pas encore envoyé sera refusé. À faire pour un appareil perdu, volé ou qui ne sert plus.",
    'يصبح ما يحفظه غير مقروء وسيُرفض ما لم يرسله بعد. يُفعل ذلك لجهاز ضائع أو مسروق أو لم يعد مستعملًا.',
    'What it keeps becomes unreadable and what it has not sent yet will be refused. Do this for a device that is lost, stolen or no longer used.',
  ],
  'offline.devices.revoked_toast': ['Appareil {code} retiré.', 'تم سحب الجهاز {code}.', 'Device {code} revoked.'],
  'offline.devices.empty': ['Aucun appareil.', 'لا توجد أجهزة.', 'No device.'],
  'offline.devices.load_failed': ['La liste des appareils n’a pas pu être chargée.', 'تعذّر تحميل قائمة الأجهزة.', 'The list of devices could not be loaded.'],

  'offline.print.title': ['Reçu provisoire', 'وصل مؤقت', 'Provisional receipt'],
  'offline.print.missing': ["Ce reçu provisoire n'est pas sur cet appareil.", 'هذا الوصل المؤقت غير موجود على هذا الجهاز.', 'This provisional receipt is not on this device.'],
  'offline.print.date': ['Pris le {date}', 'أُخذ في {date}', 'Taken on {date}'],
  'offline.print.cashier': ['Caissier : {name}', 'أمين الصندوق: {name}', 'Cashier: {name}'],
  'offline.print.received_from': ['Reçu de', 'استُلم من', 'Received from'],
  'offline.print.amount': ['Montant', 'المبلغ', 'Amount'],
  'offline.print.method': ['Mode de paiement', 'طريقة الأداء', 'Payment method'],
  'offline.print.file': ['Dossier', 'الملف', 'File'],
  'offline.print.notice': [
    "Reçu pris sans connexion. Il sera enregistré par l'agence avec un numéro de reçu légal au retour de la connexion ; ce numéro provisoire reste lié à ce reçu dans le système.",
    'وصل أُخذ دون اتصال. ستسجله الوكالة برقم وصل قانوني عند عودة الاتصال؛ ويبقى هذا الرقم المؤقت مرتبطًا بهذا الوصل في النظام.',
    "Receipt taken without the connection. The agency records it with a legal receipt number when the connection returns; this provisional number stays linked to it in the system.",
  ],
  'offline.print.legal_no': ['Numéro de reçu légal : {no}', 'رقم الوصل القانوني: {no}', 'Legal receipt number: {no}'],
  'offline.print.signature_customer': ['Le client', 'العميل', 'The customer'],
  'offline.print.signature_agency': ["Pour l'agence", 'عن الوكالة', 'For the agency'],
  // What the server answers about the device or a change made offline.
  'error.device_unknown': ["Cet appareil n'est pas enregistré pour vous : reconnectez-vous.", 'هذا الجهاز غير مسجل لك: سجّل الدخول من جديد.', 'This device is not registered for you: sign in again.'],
  'error.device_revoked': [
    'Cet appareil a été retiré : ce qu’il gardait ne peut plus être envoyé.',
    'تمت إزالة هذا الجهاز: لم يعد بالإمكان إرسال ما كان يحفظه.',
    'This device was revoked: what it kept can no longer be sent.',
  ],
  'error.device_already_revoked': ['Cet appareil est déjà retiré.', 'هذا الجهاز أُزيل من قبل.', 'This device is already revoked.'],
  'error.no_device_code': ["Aucune série libre n'a été trouvée pour cet appareil. Réessayez.", 'لم يُعثر على سلسلة متاحة لهذا الجهاز. أعد المحاولة.', 'No free series was found for this device. Try again.'],
  'error.offline_too_old': [
    'Ce changement a été fait hors connexion il y a plus de {max_days} jours : il n’est plus accepté.',
    'تم هذا التغيير دون اتصال قبل أكثر من {max_days} يومًا: لم يعد مقبولًا.',
    'This change was made offline more than {max_days} days ago: it is no longer accepted.',
  ],
  'error.offline_receipt_taken': [
    'Ce numéro de reçu provisoire est déjà enregistré pour un autre paiement.',
    'رقم الوصل المؤقت هذا مسجل من قبل لأداء آخر.',
    'This provisional receipt number is already recorded for another payment.',
  ],
  'error.offline_receipt_other_device': ['Ce numéro provisoire appartient à un autre appareil.', 'هذا الرقم المؤقت يخص جهازًا آخر.', 'This provisional number belongs to another device.'],
  'error.offline_receipt_without_device': [
    "Un numéro de reçu provisoire n'est envoyé que par l'appareil qui l'a imprimé.",
    'لا يرسل رقم الوصل المؤقت إلا الجهاز الذي طبعه.',
    'A provisional receipt number is sent only by the device that printed it.',
  ],
  'error.offline_device_required': ["Seul un appareil enregistré peut signaler ce qu'il n'a pas envoyé.", 'لا يبلّغ عما لم يُرسل إلا جهاز مسجل.', 'Only a registered device reports what it did not send.'],
  'error.offline_receipt_required': [
    'Un reçu pris hors connexion est signalé avec son numéro provisoire.',
    'يُبلَّغ عن الوصل المأخوذ دون اتصال برقمه المؤقت.',
    'A receipt taken offline is reported with its provisional number.',
  ],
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
  return { fr, ar, en };
}

export const OFFLINE_DICTIONARY: Required<Dictionaries> = build();
