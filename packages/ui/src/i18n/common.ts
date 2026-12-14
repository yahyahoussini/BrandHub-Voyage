// The words every screen needs, in the three languages: French as Moroccan agencies write it,
// Modern Standard Arabic as it appears on Moroccan documents, plain English.
// Each entry is [fr, ar, en] side by side so a missing or drifting translation is visible at a glance.
import {
  OCCUPANCY_LABELS,
  type AgencyStatus,
  type BookingKind,
  type BookingLineKind,
  type BookingLineStatus,
  type BookingStatus,
  type CommissionBasis,
  type DepartureKind,
  type DepartureStatus,
  type DocumentCheckStatus,
  type ExpenseCategory,
  type IncidentCategory,
  type IncidentSeverity,
  type InstrumentStatus,
  type LeadSource,
  type LeadStatus,
  type Locale,
  type MealPlan,
  type OutMethod,
  type PartnerKind,
  type PassportAction,
  type PaxType,
  type PaymentMethod,
  type PersonDocumentKind,
  type PersonRelation,
  type RefundStatus,
  type RoomGenderTag,
  type RoomingPlanStatus,
  type ServiceKind,
  type SupplierContractKind,
  type SupplierKind,
  type VatRegime,
  type VisaStatus,
  type WhatsappMessageKind,
  type WhatsappValueName,
} from '@voyage/shared';
import type { Dictionaries, Dictionary } from './I18nProvider';

type Tri = readonly [fr: string, ar: string, en: string];

const WORDS: Record<string, Tri> = {
  // Actions
  'common.save': ['Enregistrer', 'حفظ', 'Save'],
  'common.cancel': ['Annuler', 'إلغاء', 'Cancel'],
  'common.close': ['Fermer', 'إغلاق', 'Close'],
  'common.confirm': ['Confirmer', 'تأكيد', 'Confirm'],
  'common.delete': ['Supprimer', 'حذف', 'Delete'],
  'common.remove': ['Retirer', 'إزالة', 'Remove'],
  'common.edit': ['Modifier', 'تعديل', 'Edit'],
  'common.add': ['Ajouter', 'إضافة', 'Add'],
  'common.create': ['Créer', 'إنشاء', 'Create'],
  'common.new': ['Nouveau', 'جديد', 'New'],
  'common.duplicate': ['Dupliquer', 'إنشاء نسخة', 'Duplicate'],
  'common.search': ['Rechercher', 'بحث', 'Search'],
  'common.search_placeholder': ['Rechercher…', 'ابحث…', 'Search…'],
  'common.clear': ['Effacer', 'مسح', 'Clear'],
  'common.filter': ['Filtrer', 'تصفية', 'Filter'],
  'common.filters': ['Filtres', 'عوامل التصفية', 'Filters'],
  'common.reset': ['Réinitialiser', 'إعادة تعيين', 'Reset'],
  'common.apply': ['Appliquer', 'تطبيق', 'Apply'],
  'common.yes': ['Oui', 'نعم', 'Yes'],
  'common.no': ['Non', 'لا', 'No'],
  'common.ok': ['OK', 'موافق', 'OK'],
  'common.back': ['Retour', 'رجوع', 'Back'],
  'common.next': ['Suivant', 'التالي', 'Next'],
  'common.previous': ['Précédent', 'السابق', 'Previous'],
  'common.continue': ['Continuer', 'متابعة', 'Continue'],
  'common.finish': ['Terminer', 'إنهاء', 'Finish'],
  'common.submit': ['Valider', 'تأكيد الإرسال', 'Submit'],
  'common.send': ['Envoyer', 'إرسال', 'Send'],
  'common.retry': ['Réessayer', 'إعادة المحاولة', 'Try again'],
  'common.refresh': ['Actualiser', 'تحديث', 'Refresh'],
  'common.print': ['Imprimer', 'طباعة', 'Print'],
  'common.download': ['Télécharger', 'تنزيل', 'Download'],
  'common.upload': ['Joindre un fichier', 'إرفاق ملف', 'Attach a file'],
  'common.choose_file': ['Choisir un fichier', 'اختيار ملف', 'Choose a file'],
  'common.export': ['Exporter', 'تصدير', 'Export'],
  'common.import': ['Importer', 'استيراد', 'Import'],
  'common.copy': ['Copier', 'نسخ', 'Copy'],
  'common.copied': ['Copié', 'تم النسخ', 'Copied'],
  'common.view': ['Voir', 'عرض', 'View'],
  'common.open': ['Ouvrir', 'فتح', 'Open'],
  'common.select': ['Sélectionner', 'اختيار', 'Select'],
  'common.show': ['Afficher', 'إظهار', 'Show'],
  'common.hide': ['Masquer', 'إخفاء', 'Hide'],
  'common.actions': ['Actions', 'إجراءات', 'Actions'],
  'common.more': ['Plus', 'المزيد', 'More'],
  'common.details': ['Détails', 'التفاصيل', 'Details'],
  'common.menu': ['Menu', 'القائمة', 'Menu'],

  // States
  'common.loading': ['Chargement…', 'جارٍ التحميل…', 'Loading…'],
  'common.saving': ['Enregistrement…', 'جارٍ الحفظ…', 'Saving…'],
  'common.saved': ['Modifications enregistrées', 'تم حفظ التعديلات', 'Changes saved'],
  'common.created': ['Création effectuée', 'تم الإنشاء', 'Created'],
  'common.deleted': ['Suppression effectuée', 'تم الحذف', 'Deleted'],
  'common.none': ['Aucun', 'لا شيء', 'None'],
  'common.all': ['Tous', 'الكل', 'All'],
  'common.optional': ['Facultatif', 'اختياري', 'Optional'],
  'common.required': ['Obligatoire', 'إلزامي', 'Required'],
  'common.active': ['Actif', 'نشط', 'Active'],
  'common.inactive': ['Inactif', 'غير نشط', 'Inactive'],
  'common.archived': ['Archivé', 'مؤرشف', 'Archived'],
  'common.enabled': ['Activé', 'مفعّل', 'Enabled'],
  'common.disabled': ['Désactivé', 'معطّل', 'Disabled'],
  'common.no_results': ['Aucun résultat', 'لا توجد نتائج', 'No results'],
  'common.empty': ['Aucun élément à afficher', 'لا توجد عناصر للعرض', 'Nothing to show yet'],

  // Field names found on most screens
  'common.name': ['Nom', 'الاسم', 'Name'],
  'common.full_name': ['Nom complet', 'الاسم الكامل', 'Full name'],
  'common.phone': ['Téléphone', 'الهاتف', 'Phone'],
  'common.email': ['E-mail', 'البريد الإلكتروني', 'Email'],
  'common.address': ['Adresse', 'العنوان', 'Address'],
  'common.city': ['Ville', 'المدينة', 'City'],
  'common.country': ['Pays', 'البلد', 'Country'],
  'common.notes': ['Notes', 'ملاحظات', 'Notes'],
  'common.comment': ['Commentaire', 'تعليق', 'Comment'],
  'common.reason': ['Motif', 'السبب', 'Reason'],
  'common.description': ['Description', 'الوصف', 'Description'],
  'common.reference': ['Référence', 'المرجع', 'Reference'],
  'common.status': ['Statut', 'الحالة', 'Status'],
  'common.type': ['Type', 'النوع', 'Type'],
  'common.date': ['Date', 'التاريخ', 'Date'],
  'common.from': ['Du', 'من', 'From'],
  'common.to': ['Au', 'إلى', 'To'],
  'common.today': ["Aujourd'hui", 'اليوم', 'Today'],
  'common.amount': ['Montant', 'المبلغ', 'Amount'],
  'common.currency': ['Devise', 'العملة', 'Currency'],
  'common.quantity': ['Quantité', 'الكمية', 'Quantity'],
  'common.price': ['Prix', 'الثمن', 'Price'],
  'common.total': ['Total', 'المجموع', 'Total'],
  'common.subtotal': ['Sous-total', 'المجموع الفرعي', 'Subtotal'],
  'common.paid': ['Payé', 'المؤدى', 'Paid'],
  'common.balance': ['Reste à payer', 'الباقي', 'Balance due'],
  'common.deposit': ['Acompte', 'التسبيق', 'Deposit'],
  'common.branch': ['Agence', 'الفرع', 'Branch'],
  'common.created_at': ['Créé le', 'تاريخ الإنشاء', 'Created on'],
  'common.updated_at': ['Modifié le', 'آخر تعديل', 'Last changed'],
  'common.created_by': ['Créé par', 'أنشأه', 'Created by'],

  // Dialogs and forms
  'common.confirm.title': ['Confirmation', 'تأكيد', 'Please confirm'],
  'common.confirm.message': ['Voulez-vous vraiment continuer ?', 'هل تريد المتابعة فعلًا؟', 'Do you really want to continue?'],
  'common.unsaved': [
    'Des modifications ne sont pas enregistrées. Quitter quand même ?',
    'توجد تعديلات غير محفوظة. هل تريد المغادرة؟',
    'You have unsaved changes. Leave anyway?',
  ],
  'common.field.required': ['Ce champ est obligatoire', 'هذا الحقل إلزامي', 'This field is required'],
  'common.field.invalid_amount': ['Montant non valide', 'مبلغ غير صالح', 'Not a valid amount'],
  'common.field.invalid_date': ['Date non valide', 'تاريخ غير صالح', 'Not a valid date'],
  'common.field.invalid_email': ['Adresse e-mail non valide', 'بريد إلكتروني غير صالح', 'Not a valid email address'],
  'common.field.invalid_phone': ['Numéro de téléphone non valide', 'رقم هاتف غير صالح', 'Not a valid phone number'],
  'common.password.show': ['Afficher le mot de passe', 'إظهار كلمة المرور', 'Show the password'],
  'common.password.hide': ['Masquer le mot de passe', 'إخفاء كلمة المرور', 'Hide the password'],
  'common.async.type_to_search': ['Saisissez quelques lettres pour rechercher', 'اكتب بضعة أحرف للبحث', 'Type a few letters to search'],
  'common.async.create': ['Créer « {query} »', 'إنشاء «{query}»', 'Create “{query}”'],

  // Lists, pages, steps
  'common.range': ['{from}–{to} sur {total}', '{from}–{to} من {total}', '{from}–{to} of {total}'],
  'common.pagination': ['Pagination', 'التنقل بين الصفحات', 'Pagination'],
  'common.page.previous': ['Page précédente', 'الصفحة السابقة', 'Previous page'],
  'common.page.next': ['Page suivante', 'الصفحة التالية', 'Next page'],
  'common.page.size': ['Lignes par page', 'عدد الأسطر في الصفحة', 'Rows per page'],
  'common.page.per_page': ['{count} par page', '{count} في الصفحة', '{count} per page'],
  'common.step_of': ['Étape {current} sur {total}', 'الخطوة {current} من {total}', 'Step {current} of {total}'],
  'common.notifications': ['Notifications', 'الإشعارات', 'Notifications'],
  'common.skip_to_content': ['Aller au contenu', 'انتقل إلى المحتوى', 'Skip to content'],
  'common.print.printed_on': ['Imprimé le {date}', 'طُبع بتاريخ {date}', 'Printed on {date}'],
  'common.print.licence': ['Licence', 'رخصة', 'Licence'],
  'common.print.patente': ['Patente', 'الرسم المهني', 'Business tax no.'],
  'common.language': ['Langue', 'اللغة', 'Language'],

  // Quick lock. The lock screen names nothing: neither the product nor the person.
  'common.lock.action': ['Verrouiller', 'قفل', 'Lock'],
  'common.lock.action_hint': ['Verrouiller l’écran (Ctrl + Maj + L)', 'قفل الشاشة (Ctrl + Shift + L)', 'Lock the screen (Ctrl + Shift + L)'],
  'common.lock.tab': ['Nouvel onglet', 'علامة تبويب جديدة', 'New tab'],
  'common.lock.password': ['Mot de passe', 'كلمة المرور', 'Password'],
  'common.lock.open': ['Déverrouiller', 'فتح القفل', 'Unlock'],
  'common.lock.wrong': ['Mot de passe erroné. Essais restants : {count}', 'كلمة المرور غير صحيحة. المحاولات المتبقية: {count}', 'Wrong password. Tries left: {count}'],
  'common.lock.wrong_plain': ['Mot de passe erroné.', 'كلمة المرور غير صحيحة.', 'Wrong password.'],
  'common.lock.failed': ['Le serveur ne répond pas. Réessayez.', 'الخادم لا يستجيب. حاول مرة أخرى.', 'The server does not answer. Try again.'],
  'common.lock.sign_out': ['Se déconnecter', 'تسجيل الخروج', 'Sign out'],

  // Failures
  'common.error.title': ['Une erreur est survenue', 'حدث خطأ', 'Something went wrong'],
  'common.error.unexpected': [
    "Une erreur inattendue s'est produite. Réessayez.",
    'حدث خطأ غير متوقع. حاول مرة أخرى.',
    'An unexpected error occurred. Please try again.',
  ],
  'common.error.load': ['Impossible de charger les données', 'تعذّر تحميل البيانات', 'The data could not be loaded'],
  'common.error.stale': [
    'La mise à jour a échoué : les données affichées ne sont peut-être plus à jour.',
    'تعذّر التحديث: قد لا تكون البيانات المعروضة محدَّثة.',
    'The update failed: the data shown may be out of date.',
  ],
  'common.error.reload': ['Recharger la page', 'إعادة تحميل الصفحة', 'Reload the page'],

  // The API's general error codes. Module-specific codes are translated by their module ("error.<code>").
  'error.network': [
    'Connexion au serveur impossible. Vérifiez votre connexion et réessayez.',
    'تعذّر الاتصال بالخادم. تحقق من اتصالك ثم حاول مرة أخرى.',
    'The server cannot be reached. Check your connection and try again.',
  ],
  'error.unauthorized': ['Votre session a expiré. Reconnectez-vous.', 'انتهت جلستك. سجّل الدخول من جديد.', 'Your session has expired. Sign in again.'],
  'error.session_locked': ['L’écran est verrouillé. Saisissez votre mot de passe.', 'الشاشة مقفلة. أدخل كلمة المرور.', 'The screen is locked. Type your password.'],
  'error.session_ended': [
    'Trop de mots de passe erronés : la session est fermée. Reconnectez-vous.',
    'كلمات مرور خاطئة كثيرة: أُغلقت الجلسة. سجّل الدخول من جديد.',
    'Too many wrong passwords: the session is closed. Sign in again.',
  ],
  'error.forbidden': [
    "Vous n'avez pas le droit d'effectuer cette action.",
    'ليست لديك صلاحية القيام بهذا الإجراء.',
    'You do not have the right to do this.',
  ],
  'error.not_found': ['Élément introuvable.', 'العنصر غير موجود.', 'Not found.'],
  'error.validation': [
    'Certaines valeurs ne sont pas valides. Vérifiez la saisie.',
    'بعض القيم غير صالحة. المرجو التحقق من المعطيات المدخلة.',
    'Some values are not valid. Check what you entered.',
  ],
  'error.bad_request': ["La demande n'a pas pu être traitée.", 'تعذّرت معالجة الطلب.', 'The request could not be processed.'],
  'error.check_failed': [
    'Une valeur est en dehors de ce qui est autorisé.',
    'إحدى القيم خارج الحدود المسموح بها.',
    'A value is outside what is allowed.',
  ],
  'error.bad_status': [
    "Cette action n'est pas possible dans l'état actuel de l'élément.",
    'هذا الإجراء غير ممكن في الحالة الراهنة للعنصر.',
    'This action is not possible in the current state.',
  ],
  // Codes that several modules' rules share: one wording each, here, so that no module's copy hides another's.
  'error.conflict': [
    'Cet élément a été modifié entre-temps, ou cette demande a déjà été envoyée. Rechargez la page, puis recommencez.',
    'تم تعديل هذا العنصر في الأثناء، أو سبق إرسال هذا الطلب. أعد تحميل الصفحة ثم أعد المحاولة.',
    'This was changed meanwhile, or this request was already sent. Reload the page, then try again.',
  ],
  'error.user_inactive': ["Cet utilisateur n'est plus actif.", 'هذا المستخدم لم يعد نشطًا.', 'This user is no longer active.'],
  'error.supplier_archived': [
    "Ce fournisseur est archivé. Remettez-le en service avant de l'utiliser.",
    'هذا المورّد مؤرشف. أعده إلى الاستعمال قبل استخدامه.',
    'This supplier is archived. Put it back in use before using it.',
  ],
  'error.bad_dates': [
    "Les dates ne se suivent pas : la fin doit être après le début, l'expiration après la délivrance.",
    'التواريخ غير متتابعة: يجب أن تكون النهاية بعد البداية، وتاريخ الانتهاء بعد تاريخ الإصدار.',
    'The dates are out of order: the end must be after the start, the expiry after the issue.',
  ],
  'error.possible_duplicate': [
    'Cette personne existe peut-être déjà. Vérifiez les fiches proposées.',
    'قد يكون هذا الشخص مسجَّلًا من قبل. راجع الملفات المقترحة.',
    'This person may already be recorded. Check the files suggested.',
  ],
  'error.passport_incomplete': [
    "Un passeport a besoin de son numéro et de sa date d'expiration.",
    'يحتاج جواز السفر إلى رقمه وتاريخ انتهاء صلاحيته.',
    'A passport needs its number and its expiry date.',
  ],
  'error.traveller_cancelled': ['Ce voyageur a été annulé sur le dossier.', 'أُلغي هذا المسافر من الملف.', 'This traveller was cancelled on the booking.'],
  'error.departure_locked': [
    'Ce départ est terminé ou annulé : il ne peut plus être modifié.',
    'هذه الرحلة منتهية أو ملغاة: لم يعد بالإمكان تعديلها.',
    'This departure is completed or cancelled: it can no longer be changed.',
  ],
  'error.currency_mismatch': [
    'Les devises ne correspondent pas : {expected} attendu, {got} reçu.',
    'العملات غير متطابقة: المنتظر {expected} والمستلم {got}.',
    'The currencies do not match: {expected} expected, {got} given.',
  ],
  'error.no_open_session': [
    "Aucune session de caisse n'est ouverte pour cette opération. Ouvrez la caisse puis recommencez.",
    'لا توجد جلسة صندوق مفتوحة لهذه العملية. افتح الصندوق ثم أعد المحاولة.',
    'No cash session is open for this. Open the cash desk and try again.',
  ],
  'error.session_closed': [
    'Cette session de caisse est clôturée : elle ne peut plus recevoir de mouvement.',
    'جلسة الصندوق هذه مغلقة: لا يمكن تسجيل حركات فيها.',
    'This cash session is closed: nothing more can be recorded in it.',
  ],
  'error.not_enough_cash': [
    'La caisse ne contient que {drawer} : impossible de sortir {requested}.',
    'الصندوق لا يحتوي إلا على {drawer}: لا يمكن إخراج {requested}.',
    'The drawer only holds {drawer}: {requested} cannot be taken out.',
  ],
  'error.bank_account_inactive': ["Ce compte bancaire n'est plus utilisé.", 'هذا الحساب البنكي لم يعد مستعملًا.', 'This bank account is no longer in use.'],
  'error.unsupported_file': [
    'Seuls les fichiers PDF, JPEG, PNG et WebP sont acceptés.',
    'تُقبل فقط ملفات PDF وJPEG وPNG وWebP.',
    'Only PDF, JPEG, PNG and WebP files are accepted.',
  ],
  'error.empty_file': ['Ce fichier est vide.', 'هذا الملف فارغ.', 'This file is empty.'],
  'error.file_too_large': ['Ce fichier dépasse 10 Mo.', 'حجم هذا الملف يتجاوز 10 ميغابايت.', 'This file is larger than 10 MB.'],
  'error.retry': [
    "Une autre personne a modifié cet élément au même moment. Réessayez.",
    'قام شخص آخر بتعديل هذا العنصر في نفس الوقت. حاول مرة أخرى.',
    'Someone else changed this at the same time. Try again.',
  ],
  'error.duplicate': ['Cet élément existe déjà.', 'هذا العنصر موجود مسبقًا.', 'This already exists.'],
  'error.still_referenced': [
    'Suppression impossible : cet élément est encore utilisé ailleurs.',
    'لا يمكن الحذف: هذا العنصر ما زال مستعملًا في مكان آخر.',
    'Cannot delete: this is still used elsewhere.',
  ],
  'error.too_many_requests': [
    'Trop de tentatives. Réessayez dans quelques minutes.',
    'محاولات كثيرة. حاول بعد بضع دقائق.',
    'Too many attempts. Try again in a few minutes.',
  ],
  'error.bad_credentials': ['E-mail ou mot de passe incorrect.', 'البريد الإلكتروني أو كلمة المرور غير صحيحة.', 'Email or password is not right.'],
  'error.same_password': [
    "Choisissez un mot de passe différent de l'actuel.",
    'اختر كلمة مرور مختلفة عن الحالية.',
    'Choose a password different from the current one.',
  ],
  'error.password_change_required': [
    'Remplacez votre mot de passe provisoire avant de continuer.',
    'غيّر كلمة المرور المؤقتة قبل المتابعة.',
    'Replace your temporary password before going on.',
  ],
  'error.secret_not_kept': [
    "Cette action a déjà été faite. Le mot de passe provisoire n'est pas conservé : réinitialisez-le de nouveau.",
    'تم تنفيذ هذا الإجراء من قبل. كلمة المرور المؤقتة لا تُحفظ: أعد تعيينها من جديد.',
    'This was already done. The temporary password is not kept: reset it again.',
  ],
  'error.agency_suspended': [
    'Le compte de cette agence est suspendu. Contactez BrandHub.',
    'حساب هذه الوكالة موقوف. اتصل بـ BrandHub.',
    'This agency account is suspended. Contact BrandHub.',
  ],
  'error.agency_closed': ['Le compte de cette agence est clôturé.', 'حساب هذه الوكالة مغلق.', 'This agency account is closed.'],
  'error.csrf': [
    'Requête refusée. Rechargez la page et réessayez.',
    'تم رفض الطلب. أعد تحميل الصفحة ثم حاول مجددًا.',
    'Request refused. Reload the page and try again.',
  ],
  'error.internal': [
    "Une erreur s'est produite de notre côté. Réessayez dans un instant.",
    'حدث خطأ من جهتنا. حاول بعد قليل.',
    'Something went wrong on our side. Try again in a moment.',
  ],
};

// One label per value of each closed list in @voyage/shared. The types make a missing value a compile error.
interface EnumLabels {
  locale: Record<Locale, Tri>;
  booking_kind: Record<BookingKind, Tri>;
  booking_status: Record<BookingStatus, Tri>;
  departure_kind: Record<DepartureKind, Tri>;
  departure_status: Record<DepartureStatus, Tri>;
  pax_type: Record<PaxType, Tri>;
  meal_plan: Record<MealPlan, Tri>;
  supplier_kind: Record<SupplierKind, Tri>;
  supplier_contract_kind: Record<SupplierContractKind, Tri>;
  service_kind: Record<ServiceKind, Tri>;
  booking_line_kind: Record<BookingLineKind, Tri>;
  booking_line_status: Record<BookingLineStatus, Tri>;
  vat_regime: Record<VatRegime, Tri>;
  payment_method: Record<PaymentMethod, Tri>;
  out_method: Record<OutMethod, Tri>;
  instrument_status: Record<InstrumentStatus, Tri>;
  refund_status: Record<RefundStatus, Tri>;
  expense_category: Record<ExpenseCategory, Tri>;
  person_document_kind: Record<PersonDocumentKind, Tri>;
  person_relation: Record<PersonRelation, Tri>;
  lead_status: Record<LeadStatus, Tri>;
  lead_source: Record<LeadSource, Tri>;
  visa_status: Record<VisaStatus, Tri>;
  document_check_status: Record<DocumentCheckStatus, Tri>;
  passport_action: Record<PassportAction, Tri>;
  rooming_plan_status: Record<RoomingPlanStatus, Tri>;
  room_gender_tag: Record<RoomGenderTag, Tri>;
  partner_kind: Record<PartnerKind, Tri>;
  commission_basis: Record<CommissionBasis, Tri>;
  incident_category: Record<IncidentCategory, Tri>;
  incident_severity: Record<IncidentSeverity, Tri>;
  agency_status: Record<AgencyStatus, Tri>;
  whatsapp_message_kind: Record<WhatsappMessageKind, Tri>;
  whatsapp_value: Record<WhatsappValueName, Tri>;
}

/** The closed lists that have labels: t(enumKey('booking_status', 'confirmed')). `occupancy` takes the number of beds. */
export type EnumName = keyof EnumLabels | 'occupancy';

const OTHER: Tri = ['Autre', 'آخر', 'Other'];
const CASH: Tri = ['Espèces', 'نقدًا', 'Cash'];
const CHEQUE: Tri = ['Chèque', 'شيك', 'Cheque'];
const TRANSFER: Tri = ['Virement', 'تحويل بنكي', 'Bank transfer'];
const CARD: Tri = ['Carte bancaire', 'بطاقة بنكية', 'Card'];

// Shared by the services an agency sells and the lines of a booking.
const SERVICE_LABELS = {
  flight: ['Vol', 'رحلة جوية', 'Flight'],
  hotel: ['Hôtel', 'فندق', 'Hotel'],
  visa: ['Visa', 'تأشيرة', 'Visa'],
  transfer: ['Transfert', 'نقل', 'Transfer'],
  insurance: ['Assurance', 'تأمين', 'Insurance'],
  ziyara: ['Ziyara (visites)', 'مزارات', 'Ziyara (visits)'],
  guide: ['Guide', 'مرشد', 'Guide'],
  meal: ['Repas', 'وجبات', 'Meals'],
  train: ['Train', 'قطار', 'Train'],
  excursion: ['Excursion', 'جولة سياحية', 'Excursion'],
  ferry: ['Ferry', 'عبّارة', 'Ferry'],
  car_rental: ['Location de voiture', 'كراء سيارة', 'Car rental'],
  package: ['Forfait', 'باقة', 'Package'],
  fee: ['Frais', 'رسوم', 'Fee'],
  other: OTHER,
} satisfies Record<ServiceKind, Tri>;

const ENUMS: EnumLabels = {
  locale: {
    fr: ['Français', 'الفرنسية', 'French'],
    ar: ['Arabe', 'العربية', 'Arabic'],
    en: ['Anglais', 'الإنجليزية', 'English'],
  },
  booking_kind: {
    umrah: ['Omra', 'عمرة', 'Umrah'],
    organised_tour: ['Voyage organisé', 'رحلة منظمة', 'Organised tour'],
    alacarte: ['Voyage à la carte', 'رحلة حسب الطلب', 'Tailor-made trip'],
    umrah_service: ['Prestation Omra', 'خدمة عمرة', 'Umrah service'],
    single_service: ['Prestation seule', 'خدمة منفردة', 'Single service'],
  },
  booking_status: {
    quote: ['Devis', 'عرض سعر', 'Quote'],
    option: ['Option', 'حجز مؤقت', 'Option'],
    confirmed: ['Confirmée', 'مؤكد', 'Confirmed'],
    cancelled: ['Annulée', 'ملغى', 'Cancelled'],
    completed: ['Terminée', 'مكتمل', 'Completed'],
  },
  departure_kind: {
    umrah: ['Omra', 'عمرة', 'Umrah'],
    organised_tour: ['Voyage organisé', 'رحلة منظمة', 'Organised tour'],
  },
  departure_status: {
    draft: ['Brouillon', 'مسودة', 'Draft'],
    open: ['Ouvert à la vente', 'مفتوح للحجز', 'Open for sale'],
    closed: ['Ventes closes', 'أُغلق الحجز', 'Sales closed'],
    departed: ['Parti', 'انطلقت الرحلة', 'Departed'],
    completed: ['Terminé', 'مكتمل', 'Completed'],
    cancelled: ['Annulé', 'ملغى', 'Cancelled'],
  },
  pax_type: {
    adult: ['Adulte', 'بالغ', 'Adult'],
    child_with_bed: ['Enfant avec lit', 'طفل بسرير', 'Child with bed'],
    child_no_bed: ['Enfant sans lit', 'طفل بدون سرير', 'Child without bed'],
    infant: ['Bébé', 'رضيع', 'Infant'],
  },
  meal_plan: {
    RO: ['Logement seul', 'إقامة فقط', 'Room only'],
    BB: ['Petit-déjeuner', 'مبيت وإفطار', 'Bed and breakfast'],
    HB: ['Demi-pension', 'نصف إقامة', 'Half board'],
    FB: ['Pension complète', 'إقامة كاملة', 'Full board'],
    AI: ['Tout compris', 'شامل لكل الخدمات', 'All inclusive'],
  },
  supplier_kind: {
    airline: ['Compagnie aérienne', 'شركة طيران', 'Airline'],
    hotel: ['Hôtel', 'فندق', 'Hotel'],
    saudi_umrah_company: ['Société de Omra (Arabie saoudite)', 'شركة عمرة سعودية', 'Saudi Umrah company'],
    dmc: ['Réceptif (DMC)', 'وكيل استقبال محلي', 'Ground handler (DMC)'],
    transport: ['Transporteur', 'شركة نقل', 'Transport company'],
    consolidator: ['Consolidateur', 'مجمّع تذاكر', 'Consolidator'],
    wholesaler: ['Grossiste', 'وكالة بالجملة', 'Wholesaler'],
    visa_service: ['Service de visas', 'خدمات التأشيرات', 'Visa service'],
    insurance: ['Assurance', 'تأمين', 'Insurance'],
    guide: ['Guide', 'مرشد', 'Guide'],
    restaurant: ['Restaurant', 'مطعم', 'Restaurant'],
    other: OTHER,
  },
  supplier_contract_kind: {
    nusuk_agent: ['Agent Nusuk', 'وكيل نسك', 'Nusuk agent'],
    hotel_allotment: ['Allotement hôtelier', 'حصة فندقية', 'Hotel allotment'],
    flight_block: ['Bloc de sièges', 'حصة مقاعد', 'Flight block'],
    transport: ['Transport', 'نقل', 'Transport'],
    ground_services: ['Services terrestres', 'خدمات أرضية', 'Ground services'],
    general: ['Général', 'عام', 'General'],
  },
  service_kind: SERVICE_LABELS,
  booking_line_kind: {
    ...SERVICE_LABELS,
    extra: ['Extra', 'خدمة إضافية', 'Extra'],
    supplement: ['Supplément', 'مبلغ إضافي', 'Supplement'],
    discount: ['Remise', 'تخفيض', 'Discount'],
    penalty: ['Pénalité', 'غرامة', 'Penalty'],
  },
  booking_line_status: {
    pending: ['En attente', 'قيد الانتظار', 'Pending'],
    confirmed: ['Confirmée', 'مؤكد', 'Confirmed'],
    ticketed: ['Billet émis', 'صدرت التذكرة', 'Ticketed'],
    cancelled: ['Annulée', 'ملغى', 'Cancelled'],
  },
  vat_regime: {
    margin: ['TVA sur la marge', 'الضريبة على الهامش', 'VAT on the margin'],
    standard: ['Régime normal', 'النظام العادي', 'Standard VAT'],
    exempt: ['Exonéré', 'معفى', 'Exempt'],
    out_of_scope: ['Hors champ', 'خارج مجال الضريبة', 'Out of scope'],
  },
  payment_method: {
    cash: CASH,
    cheque: CHEQUE,
    lcn: ['Effet (LCN)', 'كمبيالة', 'Bill of exchange (LCN)'],
    transfer: TRANSFER,
    card: CARD,
    bank_deposit: ['Versement bancaire', 'إيداع بنكي', 'Bank deposit'],
    online: ['Paiement en ligne', 'أداء إلكتروني', 'Online payment'],
  },
  out_method: { cash: CASH, cheque: CHEQUE, transfer: TRANSFER, card: CARD },
  instrument_status: {
    in_hand: ['En portefeuille', 'في المحفظة', 'In hand'],
    deposited: ['Remis à la banque', 'مودع لدى البنك', 'Deposited'],
    cleared: ['Encaissé', 'تم تحصيله', 'Cleared'],
    bounced: ['Impayé', 'رُفض أداؤه', 'Bounced'],
    returned: ['Restitué', 'أُعيد إلى صاحبه', 'Returned'],
  },
  refund_status: {
    requested: ['Demandé', 'مطلوب', 'Requested'],
    approved: ['Approuvé', 'موافق عليه', 'Approved'],
    paid: ['Remboursé', 'تم الاسترجاع', 'Refunded'],
    rejected: ['Refusé', 'مرفوض', 'Rejected'],
  },
  expense_category: {
    rent: ['Loyer', 'كراء', 'Rent'],
    salaries: ['Salaires', 'أجور', 'Salaries'],
    utilities: ['Eau, électricité, télécom', 'ماء وكهرباء واتصالات', 'Utilities'],
    marketing: ['Publicité et marketing', 'إشهار وتسويق', 'Marketing'],
    transport: ['Transport', 'نقل', 'Transport'],
    office: ['Fournitures de bureau', 'لوازم المكتب', 'Office supplies'],
    taxes: ['Impôts et taxes', 'ضرائب ورسوم', 'Taxes'],
    bank_fees: ['Frais bancaires', 'مصاريف بنكية', 'Bank fees'],
    commission: ['Commissions', 'عمولات', 'Commissions'],
    supplier: ['Fournisseurs', 'موردون', 'Suppliers'],
    other: OTHER,
  },
  person_document_kind: {
    passport: ['Passeport', 'جواز السفر', 'Passport'],
    cin: ["Carte nationale d'identité (CIN)", 'البطاقة الوطنية للتعريف', 'National ID card'],
    residence_card: ['Carte de séjour', 'بطاقة الإقامة', 'Residence card'],
    vaccination: ['Carnet de vaccination', 'شهادة التلقيح', 'Vaccination record'],
    photo: ["Photo d'identité", 'صورة شخصية', 'ID photo'],
    family_book: ['Livret de famille', 'الدفتر العائلي', 'Family record book'],
    marriage_certificate: ['Acte de mariage', 'عقد الزواج', 'Marriage certificate'],
    birth_certificate: ['Acte de naissance', 'عقد الازدياد', 'Birth certificate'],
    parental_authorisation: ['Autorisation parentale', 'إذن ولي الأمر', 'Parental authorisation'],
    other: OTHER,
  },
  person_relation: {
    spouse: ['Conjoint(e)', 'زوج / زوجة', 'Spouse'],
    parent: ['Père / mère', 'أب / أم', 'Parent'],
    child: ['Fils / fille', 'ابن / ابنة', 'Child'],
    sibling: ['Frère / sœur', 'أخ / أخت', 'Sibling'],
    grandparent: ['Grand-parent', 'جد / جدة', 'Grandparent'],
    grandchild: ['Petit-enfant', 'حفيد / حفيدة', 'Grandchild'],
    mahram: ['Mahram', 'محرم', 'Mahram'],
    ward: ['Personne à charge', 'مكفول', 'Ward'],
    guardian: ['Tuteur', 'ولي الأمر', 'Guardian'],
    other_family: ['Autre lien familial', 'قرابة أخرى', 'Other relative'],
  },
  lead_status: {
    new: ['Nouveau', 'جديد', 'New'],
    contacted: ['Contacté', 'تم الاتصال', 'Contacted'],
    quoted: ['Devis envoyé', 'أُرسل عرض السعر', 'Quote sent'],
    won: ['Gagné', 'رابح', 'Won'],
    lost: ['Perdu', 'خاسر', 'Lost'],
  },
  lead_source: {
    walk_in: ["Passage à l'agence", 'زيارة للوكالة', 'Walk-in'],
    phone: ['Téléphone', 'هاتف', 'Phone'],
    whatsapp: ['WhatsApp', 'واتساب', 'WhatsApp'],
    facebook: ['Facebook', 'فيسبوك', 'Facebook'],
    instagram: ['Instagram', 'إنستغرام', 'Instagram'],
    tiktok: ['TikTok', 'تيك توك', 'TikTok'],
    website: ['Site web', 'الموقع الإلكتروني', 'Website'],
    referral: ['Recommandation', 'توصية', 'Referral'],
    partner: ['Partenaire', 'شريك', 'Partner'],
    other: OTHER,
  },
  visa_status: {
    not_started: ['Non commencé', 'لم يبدأ', 'Not started'],
    documents_pending: ['Documents en attente', 'في انتظار الوثائق', 'Documents pending'],
    ready_to_submit: ['Prêt à déposer', 'جاهز للإيداع', 'Ready to submit'],
    submitted: ['Déposé', 'تم الإيداع', 'Submitted'],
    approved: ['Accordé', 'تمت الموافقة', 'Approved'],
    rejected: ['Refusé', 'مرفوض', 'Rejected'],
    cancelled: ['Annulé', 'ملغى', 'Cancelled'],
  },
  document_check_status: {
    missing: ['Manquant', 'ناقص', 'Missing'],
    received: ['Reçu', 'تم التوصل به', 'Received'],
    verified: ['Vérifié', 'تم التحقق منه', 'Verified'],
    rejected: ['Refusé', 'مرفوض', 'Rejected'],
    waived: ['Dispensé', 'معفى منه', 'Waived'],
  },
  passport_action: {
    received_from_customer: ['Reçu du client', 'تم استلامه من الزبون', 'Received from the customer'],
    sent_to_partner: ['Envoyé au partenaire', 'أُرسل إلى الشريك', 'Sent to the partner'],
    returned_from_partner: ['Retourné par le partenaire', 'أُعيد من الشريك', 'Returned by the partner'],
    handed_to_guide: ["Remis à l'accompagnateur", 'سُلّم للمرافق', 'Handed to the guide'],
    returned_to_customer: ['Rendu au client', 'أُعيد إلى الزبون', 'Returned to the customer'],
    lost: ['Perdu', 'ضائع', 'Lost'],
    stored: ["Rangé à l'agence", 'حُفظ في الوكالة', 'Put away at the agency'],
  },
  rooming_plan_status: {
    draft: ['Brouillon', 'مسودة', 'Draft'],
    published: ['Publié', 'منشور', 'Published'],
    sent_to_hotel: ["Envoyé à l'hôtel", 'أُرسل إلى الفندق', 'Sent to the hotel'],
    locked: ['Verrouillé', 'مقفل', 'Locked'],
    superseded: ['Remplacé', 'تم تعويضه', 'Superseded'],
  },
  room_gender_tag: {
    M: ['Hommes', 'رجال', 'Men'],
    F: ['Femmes', 'نساء', 'Women'],
    FAMILY: ['Famille', 'عائلة', 'Family'],
    MIXED: ['Mixte', 'مختلطة', 'Mixed'],
  },
  partner_kind: {
    mandoub: ['Mandoub', 'مندوب', 'Mandoub (field agent)'],
    reseller_agency: ['Agence revendeuse', 'وكالة موزِّعة', 'Reseller agency'],
    referrer: ["Apporteur d'affaires", 'وسيط', 'Referrer'],
    corporate: ['Entreprise', 'شركة', 'Company'],
    staff: ['Personnel', 'مستخدم بالوكالة', 'Staff'],
  },
  commission_basis: {
    percent_of_sale: ['% du prix de vente', '% من ثمن البيع', '% of the sale price'],
    percent_of_margin: ['% de la marge', '% من الهامش', '% of the margin'],
    fixed_per_pax: ['Montant fixe par voyageur', 'مبلغ ثابت عن كل مسافر', 'Fixed amount per traveller'],
    fixed_per_booking: ['Montant fixe par réservation', 'مبلغ ثابت عن كل حجز', 'Fixed amount per booking'],
  },
  incident_category: {
    flight: ['Vol', 'رحلة جوية', 'Flight'],
    hotel: ['Hôtel', 'فندق', 'Hotel'],
    visa: ['Visa', 'تأشيرة', 'Visa'],
    health: ['Santé', 'صحة', 'Health'],
    lost_document: ['Document perdu', 'وثيقة ضائعة', 'Lost document'],
    lost_luggage: ['Bagage perdu', 'أمتعة ضائعة', 'Lost luggage'],
    transport: ['Transport', 'نقل', 'Transport'],
    payment: ['Paiement', 'أداء', 'Payment'],
    complaint: ['Réclamation', 'شكاية', 'Complaint'],
    other: OTHER,
  },
  incident_severity: {
    low: ['Faible', 'منخفضة', 'Low'],
    medium: ['Moyenne', 'متوسطة', 'Medium'],
    high: ['Élevée', 'مرتفعة', 'High'],
    critical: ['Critique', 'حرجة', 'Critical'],
  },
  agency_status: {
    trial: ["Période d'essai", 'فترة تجريبية', 'Trial'],
    active: ['Active', 'نشطة', 'Active'],
    suspended: ['Suspendue', 'موقوفة', 'Suspended'],
    closed: ['Clôturée', 'مغلقة', 'Closed'],
  },
  whatsapp_message_kind: {
    missing_documents: ['Pièces manquantes', 'الوثائق الناقصة', 'Missing papers'],
    balance_due: ['Solde à régler', 'الباقي المستحق', 'Balance to pay'],
    meeting_invitation: ['Convocation à la réunion', 'دعوة إلى الاجتماع', 'Meeting invitation'],
    programme: ['Programme du voyage', 'برنامج السفر', 'Trip programme'],
    visa_ready: ['Visa prêt', 'التأشيرة جاهزة', 'Visa ready'],
  },
  whatsapp_value: {
    prenom: ['Prénom de la personne', 'الاسم الشخصي', "Person's first name"],
    nom: ['Nom de la personne', 'الاسم العائلي', "Person's last name"],
    agence: ["Nom de l'agence", 'اسم الوكالة', "Agency's name"],
    telephone_agence: ["Téléphone de l'agence", 'هاتف الوكالة', "Agency's phone"],
    voyage: ['Titre du voyage', 'عنوان السفر', 'Title of the trip'],
    date_depart: ['Date de départ', 'تاريخ المغادرة', 'Departure date'],
    date_retour: ['Date de retour', 'تاريخ العودة', 'Return date'],
    documents: ['Liste des pièces manquantes', 'لائحة الوثائق الناقصة', 'List of the missing papers'],
    date_limite: ['Date limite de remise', 'آخر أجل للتسليم', 'Deadline to hand them in'],
    dossier: ['Référence du dossier', 'مرجع الملف', 'File reference'],
    solde: ['Montant restant à payer', 'المبلغ المتبقي', 'Amount left to pay'],
    echeance: ['Date de la prochaine échéance', 'تاريخ الاستحقاق المقبل', 'Date of the next instalment'],
    date_reunion: ['Jour de la réunion', 'يوم الاجتماع', 'Day of the meeting'],
    heure_reunion: ['Heure de la réunion', 'ساعة الاجتماع', 'Time of the meeting'],
    lieu_reunion: ['Lieu de la réunion', 'مكان الاجتماع', 'Place of the meeting'],
    programme: ['Vols et hôtels du voyageur', 'رحلات وفنادق المسافر', "Traveller's flights and hotels"],
    point_rdv: ['Point de rendez-vous du départ', 'نقطة الالتقاء للرحلة', "Departure's meeting point"],
    numero_visa: ['Numéro du visa', 'رقم التأشيرة', 'Visa number'],
  },
};

/** The dictionary key of an enum value: enumKey('payment_method', 'cheque') → "enum.payment_method.cheque". */
export function enumKey(name: EnumName, value: string | number): string {
  return `enum.${name}.${value}`;
}

function build(): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  const put = (key: string, [f, a, e]: Tri) => {
    fr[key] = f;
    ar[key] = a;
    en[key] = e;
  };
  for (const [key, tri] of Object.entries(WORDS)) put(key, tri);
  for (const [name, values] of Object.entries(ENUMS) as Array<[keyof EnumLabels, Record<string, Tri>]>) {
    for (const [value, tri] of Object.entries(values)) put(enumKey(name, value), tri);
  }
  for (const [beds, label] of Object.entries(OCCUPANCY_LABELS)) put(enumKey('occupancy', beds), [label.fr, label.ar, label.en]);
  return { fr, ar, en };
}

/** Always merged first by I18nProvider; a module may override a key by declaring it again. */
export const COMMON_DICTIONARY: Required<Dictionaries> = build();
