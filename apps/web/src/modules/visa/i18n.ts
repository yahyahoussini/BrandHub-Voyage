// The visa module's texts: French (the source), Arabic and English, side by side so a missing one is seen.
// Common words and the labels of closed lists (visa_status, document_check_status…) come from the kit.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];
/** Counted forms. Arabic has its own for one, two, a few (3–10) and many (11–99). */
type Counted = { fr: [one: string, other: string]; ar: [one: string, two: string, few: string, many: string, other: string]; en: [one: string, other: string] };

const TEXTS: Record<string, Tri> = {
  'visa.nav': ['Visas', 'التأشيرات', 'Visas'],
  'visa.title': ['Visas', 'التأشيرات', 'Visas'],
  'visa.subtitle': ['Le suivi des demandes de visa, départ par départ', 'تتبّع طلبات التأشيرة، رحلةً برحلة', 'Visa requests, departure by departure'],
  'visa.back': ['Retour aux visas', 'العودة إلى التأشيرات', 'Back to visas'],
  'visa.tab.departures': ['Par départ', 'حسب الرحلة', 'By departure'],
  'visa.tab.cases': ['Tous les dossiers visa', 'كل ملفات التأشيرة', 'All visa cases'],
  'visa.search_departure': ['Code ou titre du départ…', 'رمز الرحلة أو عنوانها…', 'Departure code or title…'],
  'visa.search_case': ['Nom, téléphone, dossier, passeport, n° de visa…', 'الاسم، الهاتف، الملف، الجواز، رقم التأشيرة…', 'Name, phone, file, passport, visa number…'],
  'visa.search_traveller': ['Nom, dossier, passeport…', 'الاسم، الملف، الجواز…', 'Name, file, passport…'],
  'visa.filter.all_statuses': ['Tous les statuts', 'كل الحالات', 'All statuses'],
  'visa.filter.all_kinds': ['Tous les types de visa', 'كل أنواع التأشيرات', 'All visa types'],
  'visa.filter.all_departure_kinds': ['Tous les types de départ', 'كل أنواع الرحلات', 'All departure types'],
  'visa.no_match': ['Aucun résultat ne correspond', 'لا توجد نتيجة مطابقة', 'Nothing matches'],
  'visa.kind.umrah': ['Visa Omra', 'تأشيرة عمرة', 'Umrah visa'],
  'visa.kind.tourist': ['Visa touristique', 'تأشيرة سياحية', 'Tourist visa'],
  'visa.kind.schengen': ['Visa Schengen', 'تأشيرة شنغن', 'Schengen visa'],
  'visa.kind.transit': ['Visa de transit', 'تأشيرة عبور', 'Transit visa'],
  'visa.kind.other': ['Autre visa', 'تأشيرة أخرى', 'Other visa'],

  'visa.col.departure': ['Départ', 'الرحلة', 'Departure'],
  'visa.col.leaves': ['Date de départ', 'تاريخ المغادرة', 'Leaves on'],
  'visa.col.deadline': ['Date limite visas', 'آخر أجل للتأشيرات', 'Visa deadline'],
  'visa.col.progress': ['Avancement', 'مدى التقدّم', 'Progress'],
  'visa.col.traveller': ['Voyageur', 'المسافر', 'Traveller'],
  'visa.col.trip': ['Voyage', 'السفر', 'Trip'],
  'visa.col.file': ['Dossier', 'الملف', 'File'],
  'visa.col.passport': ['Passeport', 'جواز السفر', 'Passport'],
  'visa.col.documents': ['Documents obligatoires', 'الوثائق الإلزامية', 'Mandatory documents'],
  'visa.col.warnings': ['Alertes', 'التنبيهات', 'Warnings'],
  'visa.no_deadline': ['Pas de date limite', 'بدون أجل محدد', 'No deadline'],
  'visa.no_departure': ['Sans départ (vente à la carte)', 'بدون رحلة (بيع حسب الطلب)', 'No departure (sold on its own)'],
  'visa.due_today': ["C'est aujourd'hui", 'اليوم', 'Today'],
  'visa.deadline': ['Date limite visas : {date}', 'آخر أجل للتأشيرات: {date}', 'Visa deadline: {date}'],
  'visa.progress.none': ['Aucun dossier visa', 'لا يوجد ملف تأشيرة', 'No visa case'],
  'visa.departures.empty': ['Aucun départ en préparation', 'لا توجد رحلة قيد التحضير', 'No departure being prepared'],
  'visa.departures.empty_hint': [
    'Les départs ouverts, fermés ou en cours apparaissent ici avec leurs visas.',
    'تظهر هنا الرحلات المفتوحة أو المغلقة أو الجارية مع تأشيراتها.',
    'Open, closed and ongoing departures appear here with their visas.',
  ],
  'visa.cases.empty': ['Aucun dossier visa pour l’instant', 'لا يوجد أي ملف تأشيرة حاليًا', 'No visa case yet'],
  'visa.cases.empty_hint': [
    'Un dossier est créé pour chaque voyageur confirmé d’un départ Omra, et pour chaque visa vendu.',
    'يُنشأ ملف لكل مسافر مؤكَّد في رحلة عمرة، ولكل تأشيرة مبيعة.',
    'A case is created for every confirmed traveller of an Umrah departure, and for every visa sold.',
  ],

  'visa.departure.not_found': ['Départ introuvable', 'الرحلة غير موجودة', 'Departure not found'],
  'visa.departure.not_found_hint': [
    "Ce départ n'existe pas ou n'est pas dans vos agences.",
    'هذه الرحلة غير موجودة أو لا تنتمي إلى فروعك.',
    'This departure does not exist or is not in your branches.',
  ],
  'visa.departure.load_failed': ["Les visas de ce départ n'ont pas pu être chargés.", 'تعذّر تحميل تأشيرات هذه الرحلة.', 'The visas of this departure could not be loaded.'],
  'visa.departure.open': ['Voir le départ', 'عرض الرحلة', 'Open the departure'],
  'visa.link.whatsapp': ['Messages WhatsApp', 'رسائل واتساب', 'WhatsApp messages'],
  'visa.link.whatsapp_missing': ['Réclamer les pièces manquantes', 'طلب الوثائق الناقصة', 'Ask for the missing papers'],
  'visa.link.whatsapp_ready': ['Annoncer les visas prêts', 'إعلان التأشيرات الجاهزة', 'Announce the visas that are ready'],
  'visa.departure.cases': ['Dossiers visa des voyageurs', 'ملفات تأشيرات المسافرين', 'Travellers’ visa cases'],
  'visa.departure.empty': ['Aucun dossier visa pour ce départ', 'لا يوجد ملف تأشيرة لهذه الرحلة', 'No visa case for this departure'],
  'visa.departure.empty_umrah': [
    'Les dossiers sont créés quand un dossier de réservation est confirmé. Synchronisez pour les créer maintenant.',
    'تُنشأ الملفات عند تأكيد ملف الحجز. قم بالمزامنة لإنشائها الآن.',
    'Cases are created when a booking file is confirmed. Synchronise to create them now.',
  ],
  'visa.departure.empty_other': [
    'Ce départ n’a pas de visa vendu : un dossier naît d’une ligne « visa » d’un dossier de réservation.',
    'لا توجد تأشيرة مبيعة لهذه الرحلة: يُنشأ الملف من سطر «تأشيرة» في ملف الحجز.',
    'No visa was sold for this departure: a case comes from a “visa” line of a booking file.',
  ],
  'visa.kpi.travellers': ['Dossiers', 'الملفات', 'Cases'],
  'visa.kpi.preparing': ['À préparer', 'قيد التحضير', 'To prepare'],
  'visa.kpi.ready': ['Prêts à déposer', 'جاهزة للإيداع', 'Ready to submit'],
  'visa.kpi.submitted': ['Déposés', 'مودَعة', 'Submitted'],
  'visa.kpi.approved': ['Accordés', 'مقبولة', 'Approved'],
  'visa.kpi.rejected': ['Refusés', 'مرفوضة', 'Rejected'],

  'visa.chain.broken': ['La chaîne du visa Omra est incomplète', 'سلسلة تأشيرة العمرة غير مكتملة', 'The Umrah visa chain is incomplete'],
  'visa.chain.short': ['Chaîne Omra incomplète', 'سلسلة العمرة ناقصة', 'Umrah chain incomplete'],
  'visa.chain.ok': [
    'Chaîne Omra en ordre : {company}, contrat Nusuk {contract}.',
    'سلسلة العمرة سليمة: {company}، عقد نسك {contract}.',
    'Umrah chain in order: {company}, Nusuk contract {contract}.',
  ],
  'visa.chain.saudi_company_missing': ['Aucune société saoudienne de Omra n’est désignée sur le départ.', 'لم تُحدَّد أي شركة عمرة سعودية للرحلة.', 'No Saudi Umrah company is set on the departure.'],
  'visa.chain.saudi_company_wrong_kind': [
    'Le fournisseur désigné n’est pas une société saoudienne de Omra.',
    'المورّد المحدَّد ليس شركة عمرة سعودية.',
    'The supplier set is not a Saudi Umrah company.',
  ],
  'visa.chain.saudi_company_inactive': ['La société saoudienne de Omra est désactivée.', 'شركة العمرة السعودية معطَّلة.', 'The Saudi Umrah company is inactive.'],
  'visa.chain.nusuk_contract_missing': ['Aucun contrat Nusuk n’est désigné.', 'لم يُحدَّد أي عقد نسك.', 'No Nusuk contract is set.'],
  'visa.chain.nusuk_contract_wrong_kind': ['Le contrat désigné n’est pas un contrat d’agent Nusuk.', 'العقد المحدَّد ليس عقد وكيل نسك.', 'The contract set is not a Nusuk agent contract.'],
  'visa.chain.nusuk_contract_other_company': ['Le contrat Nusuk est signé avec une autre société.', 'عقد نسك مبرم مع شركة أخرى.', 'The Nusuk contract is with another company.'],
  'visa.chain.nusuk_contract_not_active': ['Le contrat Nusuk n’est pas actif.', 'عقد نسك غير ساري المفعول.', 'The Nusuk contract is not active.'],
  'visa.chain.nusuk_contract_not_covering_dates': [
    'Le contrat Nusuk ne couvre pas les dates du voyage.',
    'عقد نسك لا يغطي تواريخ السفر.',
    'The Nusuk contract does not cover the travel dates.',
  ],

  'visa.select_one': ['Choisir {name}', 'اختيار {name}', 'Select {name}'],
  'visa.open_case': ['Ouvrir le dossier de {name}', 'فتح ملف {name}', 'Open the case of {name}'],
  'visa.batch.no_common_move': [
    'Ces dossiers n’ont pas d’étape suivante commune.',
    'لا توجد مرحلة موالية مشتركة بين هذه الملفات.',
    'These cases have no next step in common.',
  ],
  'visa.sync.action': ['Synchroniser les dossiers', 'مزامنة الملفات', 'Synchronise the cases'],
  'visa.sync.done': [
    'Synchronisation faite : {cases} dossier(s) visa créé(s) ou rouvert(s), {checks} document(s) ajouté(s) aux listes.',
    'تمت المزامنة: {cases} ملف تأشيرة أُنشئ أو أُعيد فتحه، و{checks} وثيقة أُضيفت إلى القوائم.',
    'Synchronised: {cases} visa case(s) created or reopened, {checks} document(s) added to the lists.',
  ],
  'visa.auto.action': ['Pointer les passeports valides', 'تسجيل الجوازات الصالحة', 'Mark valid passports as received'],
  'visa.case.title': ['Dossier visa', 'ملف التأشيرة', 'Visa case'],
  'visa.case.not_travelling': ['Ne voyage plus', 'لم يعد مسافرًا', 'No longer travels'],
  'visa.case.travel': ['Dates du voyage', 'تواريخ السفر', 'Travel dates'],
  'visa.case.rejected_on': ['Refusé le {date}', 'رُفض بتاريخ {date}', 'Refused on {date}'],
  'visa.case.cancelled_by_sync': [
    'Annulé automatiquement : le voyageur ne voyage plus ou le visa a été retiré du dossier',
    'أُلغي تلقائيًا: المسافر لم يعد مسافرًا أو حُذفت التأشيرة من الملف',
    'Cancelled automatically: the traveller no longer travels or the visa was removed from the file',
  ],
  'visa.case.cancelled_by_user': ['Annulé par un collaborateur', 'أُلغي من طرف أحد الموظفين', 'Cancelled by a colleague'],
  'visa.case.no_reason': ['Aucun motif indiqué.', 'لم يُذكر أي سبب.', 'No reason given.'],
  'visa.case.moves': ['Étapes possibles', 'المراحل الممكنة', 'Possible steps'],
  'visa.case.moves_hint': [
    'Seules les étapes que le dossier peut franchir depuis son statut actuel sont proposées.',
    'تُعرض فقط المراحل التي يمكن للملف بلوغها انطلاقًا من حالته الحالية.',
    'Only the steps the case can take from where it stands are offered.',
  ],
  'visa.case.corrections': ['Corriger le dossier', 'تصحيح الملف', 'Correct the case'],
  'visa.case.corrections_hint': [
    'Corrige ce qui a été saisi sans changer le statut.',
    'تصحيح ما تم إدخاله دون تغيير الحالة.',
    'Corrects what was typed without changing the status.',
  ],
  'visa.case.closed_hint': [
    'Un dossier annulé n’accepte que des notes. Rouvrez-le pour le modifier.',
    'الملف الملغى لا يقبل إلا الملاحظات. أعد فتحه لتعديله.',
    'A cancelled case only takes notes. Reopen it to change it.',
  ],
  'visa.case.nothing_changed': ['Rien n’a changé.', 'لم يتغيّر أي شيء.', 'Nothing changed.'],

  'visa.status_line.approved': ['Visa n° {number}', 'تأشيرة رقم {number}', 'Visa no. {number}'],
  'visa.status_line.submitted_ref': ['Demande {ref}', 'الطلب {ref}', 'Request {ref}'],
  'visa.status_line.submitted_on': ['Déposé le {date}', 'أُودع بتاريخ {date}', 'Submitted on {date}'],
  'visa.status_line.rejected': ['Motif : {reason}', 'السبب: {reason}', 'Reason: {reason}'],
  'visa.status_line.cancelled_sync': ['Annulé automatiquement', 'أُلغي تلقائيًا', 'Cancelled automatically'],

  'visa.passport.ok': ['Valide (expire le {date})', 'صالح (ينتهي في {date})', 'Valid (expires {date})'],
  'visa.passport.not_on_file': ['Pas au dossier', 'غير موجود في الملف', 'Not on file'],
  'visa.passport.no_expiry_date': ["Date d'expiration manquante", 'تاريخ انتهاء الصلاحية غير مسجَّل', 'No expiry date'],
  'visa.passport.expires_too_soon': [
    'Expire le {date}, doit être valide jusqu’au {until}',
    'ينتهي في {date}، ويجب أن يبقى صالحًا إلى غاية {until}',
    'Expires {date}, must be valid until {until}',
  ],

  'visa.warning.title': ['À surveiller', 'يستوجب الانتباه', 'To watch'],
  'visa.warning.enter_by_before_departure': [
    'Le visa doit être utilisé avant le {enter_by}, alors que le départ est le {departs_on}.',
    'يجب استعمال التأشيرة قبل {enter_by}، بينما المغادرة في {departs_on}.',
    'The visa must be used by {enter_by}, but the departure is on {departs_on}.',
  ],
  'visa.warning.stay_exceeds_visa': [
    'Le séjour dépasse les {days} jours autorisés : le retour est le {returns_on}.',
    'مدة الإقامة تتجاوز {days} يومًا المسموح بها: العودة في {returns_on}.',
    'The stay goes beyond the {days} days allowed: the return is on {returns_on}.',
  ],
  'visa.warning.visa_deadline_near': [
    'La date limite des visas ({deadline}) est proche et la demande n’est pas déposée.',
    'آخر أجل للتأشيرات ({deadline}) قريب والطلب لم يُودَع بعد.',
    'The visa deadline ({deadline}) is near and the request is not submitted.',
  ],

  'visa.field.application_ref': ['Référence de la demande', 'مرجع الطلب', 'Application reference'],
  'visa.field.application_ref_shared': ['Référence commune de la demande', 'مرجع مشترك للطلب', 'Shared application reference'],
  'visa.field.submitted_on': ['Déposé le', 'تاريخ الإيداع', 'Submitted on'],
  'visa.field.visa_no': ['Numéro du visa', 'رقم التأشيرة', 'Visa number'],
  'visa.field.issued_on': ['Délivré le', 'تاريخ الإصدار', 'Issued on'],
  'visa.field.decided_on': ['Décision du', 'تاريخ القرار', 'Decided on'],
  'visa.field.enter_by': ['Entrée au plus tard le', 'آخر أجل للدخول', 'Enter by'],
  'visa.field.max_stay_days': ['Durée de séjour autorisée', 'مدة الإقامة المسموح بها', 'Stay allowed'],
  'visa.field.entered_on': ['Entrée le', 'تاريخ الدخول', 'Entered on'],
  'visa.field.exited_on': ['Sortie le', 'تاريخ الخروج', 'Left on'],
  'visa.field.destination_country': ['Pays de destination', 'بلد الوجهة', 'Destination country'],
  'visa.field.supplier': ['Prestataire', 'مقدّم الخدمة', 'Provider'],
  'visa.field.fee': ['Frais de visa', 'رسوم التأشيرة', 'Visa fee'],
  'visa.field.rejection_reason': ['Motif du refus', 'سبب الرفض', 'Reason for the refusal'],
  'visa.field.cancel_reason': ["Motif de l'annulation", 'سبب الإلغاء', 'Reason for cancelling'],
  'visa.unit.days': ['jours', 'يومًا', 'days'],

  'visa.form.not_after_today': ["Ce jour ne peut pas être après aujourd'hui.", 'لا يمكن أن يكون هذا التاريخ بعد اليوم.', 'This day cannot be after today.'],
  'visa.form.ref_or_day': ['Indiquez la référence de la demande ou le jour du dépôt.', 'أدخل مرجع الطلب أو تاريخ الإيداع.', 'Give the application reference or the day it was submitted.'],
  'visa.form.stay_days_invalid': ['Un nombre de jours entre 1 et 3650.', 'عدد أيام بين 1 و3650.', 'A number of days between 1 and 3650.'],
  'visa.form.reason_required': ['Indiquez le motif.', 'أدخل السبب.', 'Give the reason.'],
  'visa.form.shared_ref_hint': [
    'Pour une demande de groupe. Une référence propre à un voyageur, saisie plus bas, la remplace.',
    'لطلب جماعي. المرجع الخاص بمسافر، المُدخل أسفله، يحلّ محله.',
    'For a group request. A traveller’s own reference, typed below, replaces it.',
  ],
  'visa.form.numbers_legend': ['Numéro de visa de chaque voyageur', 'رقم تأشيرة كل مسافر', 'Each traveller’s visa number'],
  'visa.form.refs_legend': ['Référence propre à un voyageur (facultatif)', 'مرجع خاص بمسافر (اختياري)', 'A traveller’s own reference (optional)'],
  'visa.form.decided_default_issue': ['Par défaut : le jour de délivrance.', 'افتراضيًا: تاريخ الإصدار.', 'By default: the day of issue.'],
  'visa.form.decided_default_today': ["Par défaut : aujourd'hui.", 'افتراضيًا: اليوم.', 'By default: today.'],

  'visa.move.verb.not_started': ['Rouvrir le dossier', 'إعادة فتح الملف', 'Reopen the case'],
  'visa.move.verb.documents_pending': ['Mettre en attente de documents', 'وضعه في انتظار الوثائق', 'Set to documents pending'],
  'visa.move.verb.ready_to_submit': ['Déclarer prêt à déposer', 'التصريح بأنه جاهز للإيداع', 'Mark ready to submit'],
  'visa.move.verb.submitted': ['Enregistrer le dépôt', 'تسجيل الإيداع', 'Record the submission'],
  'visa.move.verb.approved': ["Enregistrer l'accord", 'تسجيل الموافقة', 'Record the approval'],
  'visa.move.verb.rejected': ['Enregistrer le refus', 'تسجيل الرفض', 'Record the refusal'],
  'visa.move.verb.cancelled': ['Annuler le dossier', 'إلغاء الملف', 'Cancel the case'],
  'visa.move.hint.not_started': [
    'Le dossier repart de zéro : référence, numéro et dates sont effacés (ils restent dans le journal).',
    'يبدأ الملف من جديد: يُمحى المرجع والرقم والتواريخ (تبقى في السجل).',
    'The case starts again from scratch: reference, number and dates are cleared (the journal keeps them).',
  ],
  'visa.move.hint.documents_pending': [
    'Les documents du voyageur sont attendus ou à revoir. Après un refus, la nouvelle demande repart sans référence.',
    'وثائق المسافر منتظرة أو تحتاج مراجعة. بعد الرفض، يبدأ الطلب الجديد دون مرجع.',
    'The traveller’s documents are awaited or to be checked again. After a refusal, the new request starts without a reference.',
  ],
  'visa.move.hint.ready_to_submit': [
    'Tous les documents obligatoires doivent être vérifiés ou dispensés ; pour la Omra, la chaîne doit être en ordre.',
    'يجب أن تكون كل الوثائق الإلزامية متحقَّقًا منها أو معفى منها؛ وبالنسبة للعمرة يجب أن تكون السلسلة سليمة.',
    'Every mandatory document must be verified or waived; for Umrah, the chain must be in order.',
  ],
  'visa.move.hint.submitted': [
    'La demande est envoyée à l’émetteur. Le jour du dépôt est aujourd’hui si vous ne le changez pas.',
    'أُرسل الطلب إلى الجهة المصدِرة. تاريخ الإيداع هو اليوم ما لم تغيّره.',
    'The request is sent to the issuer. The day of submission is today unless you change it.',
  ],
  'visa.move.hint.approved': [
    'Le numéro et le jour de délivrance sont obligatoires. La date limite d’entrée et la durée sont celles écrites sur le visa.',
    'الرقم وتاريخ الإصدار إلزاميان. آخر أجل للدخول والمدة هما المكتوبان على التأشيرة.',
    'The number and the day of issue are required. The entry deadline and length of stay are those written on the visa.',
  ],
  'visa.move.hint.rejected': [
    'Le motif est montré tel quel au dossier : écrivez-le pour l’équipe et le client.',
    'يُعرض السبب كما هو في الملف: اكتبه للفريق وللزبون.',
    'The reason is shown as written: write it for the team and the customer.',
  ],
  'visa.move.hint.cancelled': [
    'Un dossier annulé peut être rouvert plus tard. Un visa déjà accordé doit aussi être annulé auprès de l’émetteur.',
    'يمكن إعادة فتح الملف الملغى لاحقًا. التأشيرة الممنوحة يجب إلغاؤها أيضًا لدى الجهة المصدِرة.',
    'A cancelled case can be reopened later. A visa already granted must also be cancelled with the issuer.',
  ],
  'visa.move.done_one': ['Dossier passé à « {status} ».', 'انتقل الملف إلى «{status}».', 'Case moved to “{status}”.'],

  'visa.docs.title': ['Documents du voyageur', 'وثائق المسافر', 'Traveller’s documents'],
  'visa.docs.done': ['{done}/{total} vérifiés', '{done}/{total} تم التحقق منها', '{done}/{total} verified'],
  'visa.docs.none': ['Aucun document demandé pour ce voyageur.', 'لا توجد وثيقة مطلوبة لهذا المسافر.', 'No document is asked of this traveller.'],
  'visa.docs.needs_sync': [
    'Certains documents ne sont pas encore suivis : synchronisez les dossiers du départ.',
    'بعض الوثائق غير متتبَّعة بعد: قم بمزامنة ملفات الرحلة.',
    'Some documents are not tracked yet: synchronise the departure’s cases.',
  ],
  'visa.docs.change': ['Changer le statut de « {label} »', 'تغيير حالة «{label}»', 'Change the status of “{label}”'],
  'visa.docs.changed': ['« {label} » : {status}', 'الوثيقة «{label}»: {status}', '“{label}”: {status}'],
  'visa.docs.to.received': ['Marquer reçu', 'تسجيله كمتوصَّل به', 'Mark received'],
  'visa.docs.to.verified': ['Marquer vérifié', 'تسجيله كمتحقَّق منه', 'Mark verified'],
  'visa.docs.to.rejected': ['Refuser le document', 'رفض الوثيقة', 'Refuse the document'],
  'visa.docs.to.waived': ['Dispenser', 'الإعفاء منها', 'Waive'],
  'visa.docs.to.missing': ['Remettre en manquant', 'إرجاعها إلى ناقصة', 'Set back to missing'],
  'visa.docs.reject_title': ['Refuser « {label} »', 'رفض «{label}»', 'Refuse “{label}”'],
  'visa.docs.reject_note': ['Ce qui ne va pas', 'ما الخلل', 'What is wrong'],

  'visa.travel.title': ['Entrée et sortie du pays', 'الدخول إلى البلد والخروج منه', 'Entry and exit'],
  'visa.travel.hint': [
    'Pour suivre qui est encore sur place après le retour du groupe.',
    'لتتبّع من لا يزال هناك بعد عودة المجموعة.',
    'To follow who is still there after the group came back.',
  ],

  'visa.rule.documents_incomplete_list': ['Documents obligatoires pas encore vérifiés : {list}.', 'وثائق إلزامية لم يتم التحقق منها بعد: {list}.', 'Mandatory documents not verified yet: {list}.'],
  'visa.rule.chain_incomplete_list': ['La chaîne du visa Omra est incomplète : {list}', 'سلسلة تأشيرة العمرة غير مكتملة: {list}', 'The Umrah visa chain is incomplete: {list}'],
  'visa.rule.approval_details_required_list': ['Il manque pour enregistrer l’accord : {list}.', 'ينقص لتسجيل الموافقة: {list}.', 'Missing to record the approval: {list}.'],
  'visa.rule.submission_details_required_list': ['Il manque pour enregistrer le dépôt : {list}.', 'ينقص لتسجيل الإيداع: {list}.', 'Missing to record the submission: {list}.'],
  'visa.rule.bad_move': ['Un dossier « {from} » ne peut pas passer à « {to} ».', 'لا يمكن للملف في حالة «{from}» أن ينتقل إلى «{to}».', 'A case in “{from}” cannot move to “{to}”.'],
  'visa.rule.bad_status': ['Cette étape n’est pas possible depuis le statut actuel.', 'هذه المرحلة غير ممكنة انطلاقًا من الحالة الحالية.', 'This step is not possible from the current status.'],
  'visa.rule.date_in_future_field': ["« {field} » ne peut pas être après aujourd'hui ({today}).", 'لا يمكن أن يكون «{field}» بعد اليوم ({today}).', '“{field}” cannot be after today ({today}).'],
  'visa.rule.reason_required': ['Indiquez pourquoi le visa a été refusé.', 'اذكر سبب رفض التأشيرة.', 'Say why the visa was refused.'],
  'visa.rule.departure_locked': ['Ce départ est terminé ou annulé : sa liste ne change plus.', 'هذه الرحلة منتهية أو ملغاة: لم تعد قائمتها تتغيّر.', 'This departure is completed or cancelled: its list no longer changes.'],

  'error.not_travelling': [
    'Ce voyageur ne voyage plus : son dossier visa peut seulement être annulé.',
    'هذا المسافر لم يعد مسافرًا: لا يمكن إلا إلغاء ملف تأشيرته.',
    'This traveller no longer travels: the visa case can only be cancelled.',
  ],
  'error.check_not_applicable': ['Ce document n’est plus demandé à ce voyageur.', 'لم تعد هذه الوثيقة مطلوبة من هذا المسافر.', 'This document is no longer asked of this traveller.'],
  'error.note_required': ['Dites pourquoi le document est refusé.', 'اذكر سبب رفض الوثيقة.', 'Say why the document is refused.'],
  'error.document_not_of_traveller': ['Ce document appartient à une autre personne.', 'هذه الوثيقة تخص شخصًا آخر.', 'This document belongs to another person.'],
  'error.document_wrong_kind': ['Ce document n’est pas du type demandé.', 'هذه الوثيقة ليست من النوع المطلوب.', 'This document is not of the kind asked for.'],
  'error.documents_incomplete': ['Des documents obligatoires ne sont pas encore vérifiés ou dispensés.', 'وثائق إلزامية لم يتم التحقق منها أو الإعفاء منها بعد.', 'Mandatory documents are not verified or waived yet.'],
  'error.chain_incomplete': [
    'La chaîne du visa Omra (société saoudienne, contrat Nusuk) est incomplète.',
    'سلسلة تأشيرة العمرة (الشركة السعودية، عقد نسك) غير مكتملة.',
    'The Umrah visa chain (Saudi company, Nusuk contract) is incomplete.',
  ],
  'error.submission_details_required': ['Indiquez la référence de la demande ou le jour du dépôt.', 'أدخل مرجع الطلب أو تاريخ الإيداع.', 'Give the application reference or the day it was submitted.'],
  'error.approval_details_required': ['Un visa accordé a besoin de son numéro et de son jour de délivrance.', 'التأشيرة الممنوحة تحتاج إلى رقمها وتاريخ إصدارها.', 'An approved visa needs its number and its day of issue.'],
  'error.date_in_future': ["Cette date ne peut pas être après aujourd'hui.", 'لا يمكن أن يكون هذا التاريخ بعد اليوم.', 'This date cannot be after today.'],
  'error.bulk_refused': ['Certains dossiers ne peuvent pas changer : rien n’a été modifié.', 'بعض الملفات لا يمكن تغييرها: لم يُعدَّل أي شيء.', 'Some cases cannot move: nothing was changed.'],
  'error.case_closed': ['Un dossier annulé n’accepte que des notes. Rouvrez-le pour le modifier.', 'الملف الملغى لا يقبل إلا الملاحظات. أعد فتحه لتعديله.', 'A cancelled case only takes notes. Reopen it to change it.'],
  'error.supplier_from_departure': [
    'Les visas Omra d’un départ passent par la société saoudienne du départ : changez-la sur le départ.',
    'تأشيرات العمرة للرحلة تمر عبر الشركة السعودية للرحلة: غيّرها في الرحلة.',
    'The Umrah visas of a departure go through its Saudi company: change it on the departure.',
  ],
  'error.not_approved': ["Une entrée ne s'enregistre que sur un visa accordé.", 'لا يُسجَّل الدخول إلا على تأشيرة ممنوحة.', 'An entry is only recorded on an approved visa.'],
  'error.not_entered': ["Enregistrez d'abord l'entrée.", 'سجّل الدخول أولًا.', 'Record the entry first.'],
  'error.exit_before_entry': ["La sortie ne peut pas être avant l'entrée.", 'لا يمكن أن يكون الخروج قبل الدخول.', 'The exit cannot be before the entry.'],
  'error.exit_recorded': ["Une sortie est enregistrée : retirez-la avant l'entrée.", 'يوجد خروج مسجَّل: احذفه قبل حذف الدخول.', 'An exit is recorded: remove it before the entry.'],
  'error.requirement_in_use': ['Ce document a déjà été traité pour des voyageurs : rendez-le facultatif.', 'سبق التعامل مع هذه الوثيقة لمسافرين: اجعلها اختيارية.', 'This document was already handled for travellers: make it optional instead.'],
  'error.not_in_custody': ["L'agence ne détient pas ce passeport.", 'الوكالة لا تحتفظ بهذا الجواز.', 'The agency does not hold this passport.'],
  'error.already_in_custody': ["L'agence détient déjà ce passeport.", 'الوكالة تحتفظ بهذا الجواز مسبقًا.', 'The agency already holds this passport.'],
  'error.counterparty_required': ['Dites à qui le passeport est remis.', 'اذكر لمن سُلِّم الجواز.', 'Say who the passport goes to.'],
  'error.slip_mixed': ['Ces lignes ne forment pas une seule remise.', 'هذه الأسطر لا تشكّل عملية تسليم واحدة.', 'These lines are not one hand-over.'],

  // ── Passports in custody ──
  'visa.tab.passports': ['Passeports', 'جوازات السفر', 'Passports'],
  'visa.passports.title': ['Passeports', 'جوازات السفر', 'Passports'],
  'visa.passports.title_of': ['Passeports · {title}', 'جوازات السفر · {title}', 'Passports · {title}'],
  'visa.passports.back': ['Retour aux passeports', 'العودة إلى جوازات السفر', 'Back to passports'],
  'visa.passports.back_to_visas': ['Retour aux visas du départ', 'العودة إلى تأشيرات الرحلة', "Back to the departure's visas"],
  'visa.passports.list': ['Où est chaque passeport', 'مكان كل جواز', 'Where each passport is'],
  'visa.passports.search': ['Nom, téléphone, n° de passeport…', 'الاسم، الهاتف، رقم الجواز…', 'Name, phone, passport number…'],
  'visa.passports.filter.all_holders': ['Tous les passeports', 'كل الجوازات', 'All passports'],
  'visa.passports.empty': ['Aucun passeport enregistré', 'لا يوجد أي جواز مسجَّل', 'No passport recorded'],
  'visa.passports.empty_hint': [
    "Les passeports se reçoivent depuis la page d'un départ : ouvrez un départ, puis « Passeports ».",
    'تُستلَم الجوازات من صفحة الرحلة: افتح رحلة ثم «جوازات السفر».',
    'Passports are taken in from a departure: open a departure, then "Passports".',
  ],
  'visa.passports.empty_departure': ['Aucun voyageur sur ce départ', 'لا يوجد مسافرون في هذه الرحلة', 'No traveller on this departure'],
  'visa.passports.empty_departure_hint': [
    'Les voyageurs apparaissent ici dès qu’un dossier est confirmé sur le départ.',
    'يظهر المسافرون هنا عند تأكيد ملف على هذه الرحلة.',
    'Travellers show here once a file is confirmed on the departure.',
  ],
  'visa.passports.expires': ['Expire le', 'ينتهي في', 'Expires'],
  'visa.passports.no_place': ['Emplacement non noté', 'المكان غير مدوَّن', 'Place not written'],
  'visa.passports.col.where': ['Où il est', 'مكانه', 'Where it is'],
  'visa.passports.col.last': ['Dernier mouvement', 'آخر حركة', 'Last movement'],
  'visa.passports.col.movement': ['Mouvement', 'الحركة', 'Movement'],
  'visa.passports.col.passports': ['Passeports concernés', 'الجوازات المعنية', 'Passports'],
  'visa.passports.col.with': ['Chez / emplacement', 'لدى / المكان', 'With / place'],
  'visa.passports.col.by': ['Enregistré par', 'سجّله', 'Recorded by'],
  'visa.passports.col.slip': ['Bordereau', 'الوصل', 'Slip'],
  'visa.passports.holder.agency': ["À l'agence", 'في الوكالة', 'At the agency'],
  'visa.passports.holder.partner': ['Chez le partenaire', 'لدى الشريك', 'With the partner'],
  'visa.passports.holder.guide': ["Avec l'accompagnateur", 'مع المرافق', 'With the guide'],
  'visa.passports.holder.customer': ['Rendu au client', 'أُعيد إلى الزبون', 'Back with the customer'],
  'visa.passports.holder.lost': ['Perdu', 'ضائع', 'Lost'],
  'visa.passports.holder.none': ['Jamais remis', 'لم يُسلَّم قط', 'Never handed in'],
  'visa.passports.kpi.agency': ["À l'agence", 'في الوكالة', 'At the agency'],
  'visa.passports.kpi.partner': ['Chez le partenaire', 'لدى الشريك', 'With the partner'],
  'visa.passports.kpi.guide': ["Avec l'accompagnateur", 'مع المرافق', 'With the guide'],
  'visa.passports.kpi.customer': ['Rendus aux clients', 'أُعيدت إلى الزبائن', 'Back with customers'],
  'visa.passports.kpi.lost': ['Perdus', 'ضائعة', 'Lost'],
  'visa.passports.kpi.none': ['Jamais remis', 'لم تُسلَّم قط', 'Never handed in'],
  'visa.passports.places.title': ['Emplacements de rangement', 'أماكن الحفظ', 'Storage places'],
  'visa.passports.places.subtitle': [
    "Ce que l'agence garde, emplacement par emplacement. Un clic filtre la liste.",
    'ما تحتفظ به الوكالة، مكانًا بمكان. نقرة واحدة تصفّي القائمة.',
    'What the agency keeps, place by place. A click filters the list.',
  ],
  'visa.passports.action.received_from_customer': ['Recevoir du client', 'استلام من الزبون', 'Receive from the customer'],
  'visa.passports.action.returned_from_partner': ["Retour du partenaire ou de l'accompagnateur", 'استرجاع من الشريك أو المرافق', 'Back from the partner or the guide'],
  'visa.passports.action.stored': ['Ranger / changer d’emplacement', 'حفظ / تغيير المكان', 'Put away / change place'],
  'visa.passports.action.sent_to_partner': ['Envoyer au partenaire', 'إرسال إلى الشريك', 'Send to the partner'],
  'visa.passports.action.handed_to_guide': ["Remettre à l'accompagnateur", 'تسليم للمرافق', 'Hand to the guide'],
  'visa.passports.action.returned_to_customer': ['Rendre au client', 'إعادة إلى الزبون', 'Give back to the customer'],
  'visa.passports.action.lost': ['Déclarer perdu', 'التصريح بالضياع', 'Declare lost'],
  'visa.passports.no_common_action': [
    'Ces passeports ne sont pas au même endroit : aucun mouvement commun.',
    'هذه الجوازات ليست في المكان نفسه: لا توجد حركة مشتركة.',
    'These passports are not in the same place: no movement fits them all.',
  ],
  'visa.passports.select_file': ['Choisir tout le dossier {ref}', 'اختيار كل الملف {ref}', 'Select the whole file {ref}'],
  'visa.passports.open_history': ['Historique du passeport de {name}', 'سجلّ جواز {name}', "History of {name}'s passport"],
  'visa.passports.print_slip': ['Imprimer le bordereau', 'طباعة الوصل', 'Print the slip'],
  'visa.passports.slip': ['Bordereau', 'الوصل', 'Slip'],
  'visa.passports.recent.title': ['Dernières remises', 'آخر عمليات التسليم', 'Latest hand-overs'],
  'visa.passports.recent.subtitle': [
    'Ce qui a été enregistré en une fois forme une remise : son bordereau se réimprime ici.',
    'ما سُجِّل دفعة واحدة يشكّل عملية تسليم واحدة: يُعاد طبع وصلها من هنا.',
    'What was recorded in one go is one hand-over: its slip is printed again from here.',
  ],
  'visa.passports.history.title': ['Historique du passeport', 'سجلّ الجواز', 'Passport history'],
  'visa.passports.history.empty': ["L'agence n'a jamais eu ce passeport en main.", 'لم تستلم الوكالة هذا الجواز قط.', 'The agency never had this passport in hand.'],
  'visa.passports.form.partner': ['Partenaire', 'الشريك', 'Partner'],
  'visa.passports.form.guide': ['Accompagnateur', 'المرافق', 'Guide'],
  'visa.passports.form.partner_required': ['Dites à quel partenaire les passeports sont envoyés.', 'اذكر الشريك الذي تُرسَل إليه الجوازات.', 'Say which partner the passports are sent to.'],
  'visa.passports.form.guide_required': ['Dites quel accompagnateur prend les passeports.', 'اذكر المرافق الذي يستلم الجوازات.', 'Say which guide takes the passports.'],
  'visa.passports.form.partner_back_hint': ['Vide : le nom de celui qui les avait est repris.', 'إن تُرك فارغًا يُؤخذ اسم من كانت لديه.', 'Left empty, the name of whoever had them is kept.'],
  'visa.passports.form.place': ['Emplacement de rangement', 'مكان الحفظ', 'Storage place'],
  'visa.passports.form.place_choose': ['Choisir un emplacement…', 'اختر مكانًا…', 'Choose a place…'],
  'visa.passports.form.place_none': ['Non noté', 'غير مدوَّن', 'Not written'],
  'visa.passports.form.place_required': ['Dites où les passeports sont rangés.', 'اذكر أين تُحفَظ الجوازات.', 'Say where the passports are put away.'],
  'visa.passports.form.place_free': ['Par exemple : coffre, armoire A, boîte 3.', 'مثلًا: الخزنة، الدولاب أ، العلبة 3.', 'For example: safe, cabinet A, box 3.'],
  'visa.passports.form.place_free_admin': [
    "Par exemple : coffre, armoire A, boîte 3. La liste des emplacements se définit dans Paramètres › Agence.",
    'مثلًا: الخزنة، الدولاب أ، العلبة 3. تُحدَّد قائمة الأماكن في الإعدادات › الوكالة.',
    'For example: safe, cabinet A, box 3. The list of places is set in Settings › Agency.',
  ],
  'visa.passports.form.note': ['Note', 'ملاحظة', 'Note'],
  'visa.passports.lost.warning': [
    'Une tâche urgente est créée pour prévenir le client et lancer le remplacement. Elle se ferme quand le passeport revient.',
    'تُنشأ مهمة عاجلة لإخبار الزبون وبدء إجراءات التعويض. تُغلَق عند رجوع الجواز.',
    'An urgent task is raised to warn the customer and start the replacement. It closes when the passport comes back.',
  ],
  'visa.passports.refused.not_in_custody': [
    "Rien n'a été enregistré : l'agence ne détient pas ces passeports.",
    'لم يُسجَّل شيء: الوكالة لا تحتفظ بهذه الجوازات.',
    'Nothing was recorded: the agency does not hold these passports.',
  ],
  'visa.passports.refused.already_in_custody': [
    "Rien n'a été enregistré : l'agence détient déjà ces passeports.",
    'لم يُسجَّل شيء: الوكالة تحتفظ بهذه الجوازات مسبقًا.',
    'Nothing was recorded: the agency already holds these passports.',
  ],
  'visa.rule.location_required': ['Dites où les passeports sont rangés.', 'اذكر أين تُحفَظ الجوازات.', 'Say where the passports are put away.'],
  'visa.rule.no_slip': [
    "Un changement d'emplacement dans l'agence n'est pas une remise : il n'a pas de bordereau.",
    'تغيير المكان داخل الوكالة ليس عملية تسليم: لا وصل له.',
    'Changing place inside the agency is not a hand-over: it has no slip.',
  ],

  // ── The hand-over slip (printed in French and Arabic together) ──
  'visa.slip.title': ['Bordereau de remise de passeports', 'وصل تسليم جوازات السفر', 'Passport hand-over slip'],
  'visa.slip.not_found': ['Bordereau introuvable', 'الوصل غير موجود', 'Slip not found'],
  'visa.slip.not_found_hint': [
    'Ouvrez le bordereau depuis la liste des dernières remises.',
    'افتح الوصل من قائمة آخر عمليات التسليم.',
    'Open the slip from the list of latest hand-overs.',
  ],
  'visa.slip.statement.received_from_customer': [
    "L'agence {agency} reconnaît avoir reçu du client les passeports ci-dessous.",
    'تقرّ وكالة {agency} بأنها استلمت من الزبون جوازات السفر المبيّنة أسفله.',
    'The agency {agency} confirms it received the passports below from the customer.',
  ],
  'visa.slip.statement.returned_to_customer': [
    "Le client reconnaît avoir repris auprès de l'agence {agency} les passeports ci-dessous.",
    'يقرّ الزبون بأنه استرجع من وكالة {agency} جوازات السفر المبيّنة أسفله.',
    'The customer confirms taking back the passports below from the agency {agency}.',
  ],
  'visa.slip.statement.sent_to_partner': [
    "L'agence {agency} remet les passeports ci-dessous à : {party}.",
    'تسلّم وكالة {agency} جوازات السفر المبيّنة أسفله إلى: {party}.',
    'The agency {agency} hands the passports below to: {party}.',
  ],
  'visa.slip.statement.returned_from_partner': [
    "L'agence {agency} reconnaît avoir récupéré les passeports ci-dessous auprès de : {party}.",
    'تقرّ وكالة {agency} بأنها استرجعت جوازات السفر المبيّنة أسفله من: {party}.',
    'The agency {agency} confirms it took back the passports below from: {party}.',
  ],
  'visa.slip.statement.handed_to_guide': [
    "L'agence {agency} remet les passeports ci-dessous à l'accompagnateur : {party}.",
    'تسلّم وكالة {agency} جوازات السفر المبيّنة أسفله للمرافق: {party}.',
    'The agency {agency} hands the passports below to the guide: {party}.',
  ],
  'visa.slip.statement.lost': ['Passeports déclarés perdus.', 'جوازات سفر مصرَّح بضياعها.', 'Passports declared lost.'],
  'visa.slip.kept_at': ['Rangés à : {place}', 'مكان الحفظ: {place}', 'Kept at: {place}'],
  'visa.slip.col.no': ['N°', 'الرقم', 'No.'],
  'visa.slip.col.name': ['Nom et prénom', 'الاسم الكامل', 'Name'],
  'visa.slip.col.name_ar': ['Nom en arabe', 'الاسم بالعربية', 'Name in Arabic'],
  'visa.slip.col.passport': ['N° de passeport', 'رقم الجواز', 'Passport no.'],
  'visa.slip.col.expires': ['Expire le', 'تاريخ الانتهاء', 'Expires'],
  'visa.slip.col.file': ['Dossier', 'الملف', 'File'],
  'visa.slip.total': ['Nombre de passeports : {count}', 'عدد الجوازات: {count}', 'Number of passports: {count}'],
  'visa.slip.hands_over': ['Remis par', 'المسلِّم', 'Handed over by'],
  'visa.slip.receives': ['Reçu par', 'المستلِم', 'Received by'],
  'visa.slip.side.agency': ["L'agence", 'الوكالة', 'The agency'],
  'visa.slip.side.customer': ['Le client', 'الزبون', 'The customer'],
  'visa.slip.side.partner': ['Le partenaire', 'الشريك', 'The partner'],
  'visa.slip.side.guide': ["L'accompagnateur", 'المرافق', 'The guide'],
  'visa.slip.signature': ['Nom, date et signature', 'الاسم والتاريخ والتوقيع', 'Name, date and signature'],
};

const COUNTED: Record<string, Counted> = {
  'visa.days': {
    fr: ['{count} jour', '{count} jours'],
    ar: ['يوم واحد', 'يومان', '{count} أيام', '{count} يومًا', '{count} يوم'],
    en: ['{count} day', '{count} days'],
  },
  'visa.days_left': {
    fr: ['Dans {count} jour', 'Dans {count} jours'],
    ar: ['بعد يوم واحد', 'بعد يومين', 'بعد {count} أيام', 'بعد {count} يومًا', 'بعد {count} يوم'],
    en: ['In {count} day', 'In {count} days'],
  },
  'visa.days_late': {
    fr: ['Dépassée de {count} jour', 'Dépassée de {count} jours'],
    ar: ['متجاوَز بيوم واحد', 'متجاوَز بيومين', 'متجاوَز بـ {count} أيام', 'متجاوَز بـ {count} يومًا', 'متجاوَز بـ {count} يوم'],
    en: ['{count} day late', '{count} days late'],
  },
  'visa.selected': {
    fr: ['{count} dossier choisi', '{count} dossiers choisis'],
    ar: ['ملف واحد مختار', 'ملفان مختاران', '{count} ملفات مختارة', '{count} ملفًا مختارًا', '{count} ملف مختار'],
    en: ['{count} case selected', '{count} cases selected'],
  },
  'visa.select_visible': {
    fr: ['Choisir le dossier affiché', 'Choisir les {count} dossiers affichés'],
    ar: ['اختيار الملف المعروض', 'اختيار الملفين المعروضين', 'اختيار الملفات {count} المعروضة', 'اختيار {count} ملفًا معروضًا', 'اختيار {count} ملف معروض'],
    en: ['Select the case shown', 'Select the {count} cases shown'],
  },
  'visa.batch.change': {
    fr: ['Changer le statut du dossier', 'Changer le statut des {count} dossiers'],
    ar: ['تغيير حالة الملف', 'تغيير حالة الملفين', 'تغيير حالة {count} ملفات', 'تغيير حالة {count} ملفًا', 'تغيير حالة {count} ملف'],
    en: ['Change the status of the case', 'Change the status of the {count} cases'],
  },
  'visa.move.done_many': {
    fr: ['{count} dossier a changé de statut.', '{count} dossiers ont changé de statut.'],
    ar: ['تغيّرت حالة ملف واحد.', 'تغيّرت حالة ملفين.', 'تغيّرت حالة {count} ملفات.', 'تغيّرت حالة {count} ملفًا.', 'تغيّرت حالة {count} ملف.'],
    en: ['{count} case changed status.', '{count} cases changed status.'],
  },
  'visa.move.unchanged': {
    fr: ['{count} y était déjà.', '{count} y étaient déjà.'],
    ar: ['ملف واحد كان فيها مسبقًا.', 'ملفان كانا فيها مسبقًا.', '{count} ملفات كانت فيها مسبقًا.', '{count} ملفًا كانت فيها مسبقًا.', '{count} ملف كانت فيها مسبقًا.'],
    en: ['{count} was already there.', '{count} were already there.'],
  },
  'visa.move.already_there': {
    fr: ['{count} dossier choisi est déjà à ce statut : il ne changera pas.', '{count} dossiers choisis sont déjà à ce statut : ils ne changeront pas.'],
    ar: ['ملف واحد مختار في هذه الحالة مسبقًا: لن يتغيّر.', 'ملفان مختاران في هذه الحالة مسبقًا: لن يتغيّرا.', '{count} ملفات مختارة في هذه الحالة مسبقًا: لن تتغيّر.', '{count} ملفًا مختارًا في هذه الحالة مسبقًا: لن تتغيّر.', '{count} ملف مختار في هذه الحالة مسبقًا: لن تتغيّر.'],
    en: ['{count} selected case is already in this status: it will not change.', '{count} selected cases are already in this status: they will not change.'],
  },
  'visa.move.refused_title': {
    fr: ['Rien n’a été modifié : {count} dossier bloque', 'Rien n’a été modifié : {count} dossiers bloquent'],
    ar: ['لم يُعدَّل أي شيء: ملف واحد يمنع ذلك', 'لم يُعدَّل أي شيء: ملفان يمنعان ذلك', 'لم يُعدَّل أي شيء: {count} ملفات تمنع ذلك', 'لم يُعدَّل أي شيء: {count} ملفًا يمنع ذلك', 'لم يُعدَّل أي شيء: {count} ملف يمنع ذلك'],
    en: ['Nothing was changed: {count} case is in the way', 'Nothing was changed: {count} cases are in the way'],
  },
  'visa.docs.to_verify': {
    fr: ['{count} reçu à vérifier', '{count} reçus à vérifier'],
    ar: ['وثيقة واحدة للتحقق', 'وثيقتان للتحقق', '{count} وثائق للتحقق', '{count} وثيقة للتحقق', '{count} وثيقة للتحقق'],
    en: ['{count} received to verify', '{count} received to verify'],
  },
  'visa.without_case': {
    fr: [
      '{count} voyageur confirmé n’a pas encore de dossier visa. Synchronisez pour le créer.',
      '{count} voyageurs confirmés n’ont pas encore de dossier visa. Synchronisez pour les créer.',
    ],
    ar: [
      'مسافر مؤكَّد واحد ليس له ملف تأشيرة بعد. قم بالمزامنة لإنشائه.',
      'مسافران مؤكَّدان ليس لهما ملف تأشيرة بعد. قم بالمزامنة لإنشائهما.',
      '{count} مسافرين مؤكَّدين ليس لهم ملف تأشيرة بعد. قم بالمزامنة لإنشائها.',
      '{count} مسافرًا مؤكَّدًا ليس لهم ملف تأشيرة بعد. قم بالمزامنة لإنشائها.',
      '{count} مسافر مؤكَّد ليس لهم ملف تأشيرة بعد. قم بالمزامنة لإنشائها.',
    ],
    en: ['{count} confirmed traveller has no visa case yet. Synchronise to create it.', '{count} confirmed travellers have no visa case yet. Synchronise to create them.'],
  },
  'visa.deadline_passed': {
    fr: ['La date limite des visas est passée : {count} demande n’est pas déposée.', 'La date limite des visas est passée : {count} demandes ne sont pas déposées.'],
    ar: ['انقضى آخر أجل للتأشيرات: طلب واحد لم يُودَع.', 'انقضى آخر أجل للتأشيرات: طلبان لم يُودَعا.', 'انقضى آخر أجل للتأشيرات: {count} طلبات لم تُودَع.', 'انقضى آخر أجل للتأشيرات: {count} طلبًا لم يُودَع.', 'انقضى آخر أجل للتأشيرات: {count} طلب لم يُودَع.'],
    en: ['The visa deadline has passed: {count} request is not submitted.', 'The visa deadline has passed: {count} requests are not submitted.'],
  },
  'visa.board_warning.enter_by_before_departure': {
    fr: ['{count} visa doit être utilisé avant la date du départ.', '{count} visas doivent être utilisés avant la date du départ.'],
    ar: ['تأشيرة واحدة يجب استعمالها قبل تاريخ المغادرة.', 'تأشيرتان يجب استعمالهما قبل تاريخ المغادرة.', '{count} تأشيرات يجب استعمالها قبل تاريخ المغادرة.', '{count} تأشيرة يجب استعمالها قبل تاريخ المغادرة.', '{count} تأشيرة يجب استعمالها قبل تاريخ المغادرة.'],
    en: ['{count} visa must be used before the departure date.', '{count} visas must be used before the departure date.'],
  },
  'visa.board_warning.stay_exceeds_visa': {
    fr: ['{count} voyageur reste plus longtemps que son visa ne le permet.', '{count} voyageurs restent plus longtemps que leur visa ne le permet.'],
    ar: ['مسافر واحد يبقى أكثر مما تسمح به تأشيرته.', 'مسافران يبقيان أكثر مما تسمح به تأشيرتاهما.', '{count} مسافرين يبقون أكثر مما تسمح به تأشيراتهم.', '{count} مسافرًا يبقون أكثر مما تسمح به تأشيراتهم.', '{count} مسافر يبقون أكثر مما تسمح به تأشيراتهم.'],
    en: ['{count} traveller stays longer than the visa allows.', '{count} travellers stay longer than their visas allow.'],
  },
  'visa.progress.preparing': {
    fr: ['{count} à préparer', '{count} à préparer'],
    ar: ['واحد قيد التحضير', 'اثنان قيد التحضير', '{count} قيد التحضير', '{count} قيد التحضير', '{count} قيد التحضير'],
    en: ['{count} to prepare', '{count} to prepare'],
  },
  'visa.progress.submitted': {
    fr: ['{count} déposé', '{count} déposés'],
    ar: ['واحد مودَع', 'اثنان مودَعان', '{count} مودَعة', '{count} مودَعًا', '{count} مودَع'],
    en: ['{count} submitted', '{count} submitted'],
  },
  'visa.progress.approved': {
    fr: ['{count} accordé', '{count} accordés'],
    ar: ['واحد مقبول', 'اثنان مقبولان', '{count} مقبولة', '{count} مقبولًا', '{count} مقبول'],
    en: ['{count} approved', '{count} approved'],
  },
  'visa.progress.rejected': {
    fr: ['{count} refusé', '{count} refusés'],
    ar: ['واحد مرفوض', 'اثنان مرفوضان', '{count} مرفوضة', '{count} مرفوضًا', '{count} مرفوض'],
    en: ['{count} rejected', '{count} rejected'],
  },
  'visa.progress.without_case': {
    fr: ['{count} sans dossier', '{count} sans dossier'],
    ar: ['واحد بدون ملف', 'اثنان بدون ملف', '{count} بدون ملف', '{count} بدون ملف', '{count} بدون ملف'],
    en: ['{count} without a case', '{count} without a case'],
  },
  'visa.warning.count': {
    fr: ['{count} alerte', '{count} alertes'],
    ar: ['تنبيه واحد', 'تنبيهان', '{count} تنبيهات', '{count} تنبيهًا', '{count} تنبيه'],
    en: ['{count} warning', '{count} warnings'],
  },
  'visa.auto.done': {
    fr: ['{count} passeport valide pointé comme reçu.', '{count} passeports valides pointés comme reçus.'],
    ar: ['سُجِّل جواز صالح واحد كمتوصَّل به.', 'سُجِّل جوازان صالحان كمتوصَّل بهما.', 'سُجِّلت {count} جوازات صالحة كمتوصَّل بها.', 'سُجِّل {count} جوازًا صالحًا كمتوصَّل به.', 'سُجِّل {count} جواز صالح كمتوصَّل به.'],
    en: ['{count} valid passport marked as received.', '{count} valid passports marked as received.'],
  },
  'visa.auto.not_valid': {
    fr: ['{count} passeport au dossier ne convient pas.', '{count} passeports au dossier ne conviennent pas.'],
    ar: ['جواز واحد في الملف غير مناسب.', 'جوازان في الملف غير مناسبين.', '{count} جوازات في الملف غير مناسبة.', '{count} جوازًا في الملف غير مناسب.', '{count} جواز في الملف غير مناسب.'],
    en: ['{count} passport on file does not fit.', '{count} passports on file do not fit.'],
  },
  'visa.passports.count': {
    fr: ['{count} passeport', '{count} passeports'],
    ar: ['جواز واحد', 'جوازان', '{count} جوازات', '{count} جوازًا', '{count} جواز'],
    en: ['{count} passport', '{count} passports'],
  },
  'visa.passports.selected': {
    fr: ['{count} passeport choisi', '{count} passeports choisis'],
    ar: ['جواز واحد مختار', 'جوازان مختاران', '{count} جوازات مختارة', '{count} جوازًا مختارًا', '{count} جواز مختار'],
    en: ['{count} passport selected', '{count} passports selected'],
  },
  'visa.passports.select_shown': {
    fr: ['Choisir la ligne affichée', 'Choisir les {count} lignes affichées'],
    ar: ['اختيار السطر المعروض', 'اختيار السطرين المعروضين', 'اختيار الأسطر الـ {count} المعروضة', 'اختيار الـ {count} سطرًا المعروضة', 'اختيار الـ {count} سطر المعروضة'],
    en: ['Select the row shown', 'Select the {count} rows shown'],
  },
  'visa.passports.record': {
    fr: ['Enregistrer un mouvement ({count})', 'Enregistrer un mouvement ({count})'],
    ar: ['تسجيل حركة ({count})', 'تسجيل حركة ({count})', 'تسجيل حركة ({count})', 'تسجيل حركة ({count})', 'تسجيل حركة ({count})'],
    en: ['Record a movement ({count})', 'Record a movement ({count})'],
  },
  'visa.passports.move.for': {
    fr: ['Pour {count} passeport', 'Pour {count} passeports, en une seule remise'],
    ar: ['لجواز واحد', 'لجوازين، في عملية تسليم واحدة', 'لـ {count} جوازات، في عملية تسليم واحدة', 'لـ {count} جوازًا، في عملية تسليم واحدة', 'لـ {count} جواز، في عملية تسليم واحدة'],
    en: ['For {count} passport', 'For {count} passports, as one hand-over'],
  },
  'visa.passports.move.and_more': {
    fr: ['et {count} autre', 'et {count} autres'],
    ar: ['وواحد آخر', 'واثنان آخران', 'و{count} آخرين', 'و{count} آخرًا', 'و{count} آخر'],
    en: ['and {count} more', 'and {count} more'],
  },
  'visa.passports.move.done': {
    fr: ['{count} passeport enregistré : {action}.', '{count} passeports enregistrés : {action}.'],
    ar: ['سُجِّل جواز واحد: {action}.', 'سُجِّل جوازان: {action}.', 'سُجِّلت {count} جوازات: {action}.', 'سُجِّل {count} جوازًا: {action}.', 'سُجِّل {count} جواز: {action}.'],
    en: ['{count} passport recorded: {action}.', '{count} passports recorded: {action}.'],
  },
  'visa.passports.file_selected': {
    fr: ['Dossier {ref} : {count} voyageur choisi.', 'Dossier {ref} : {count} voyageurs choisis.'],
    ar: ['الملف {ref}: اختير مسافر واحد.', 'الملف {ref}: اختير مسافران.', 'الملف {ref}: اختير {count} مسافرين.', 'الملف {ref}: اختير {count} مسافرًا.', 'الملف {ref}: اختير {count} مسافر.'],
    en: ['File {ref}: {count} traveller selected.', 'File {ref}: {count} travellers selected.'],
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
    // `error.<code>` keys are shared by every module; the twin under this module's name is what its screens read.
    if (key.startsWith('error.')) {
      const own = `visa.rule.${key.slice('error.'.length)}`;
      fr[own] = f;
      ar[own] = a;
      en[own] = e;
    }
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

export const VISA_DICTIONARY: Required<Dictionaries> = build();
