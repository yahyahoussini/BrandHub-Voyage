// Taking a payment: the file's account, its payment plan, the form, the receipt just made, the file search.
import type { Texts } from './tri';

export const PAYMENT: Texts = {
  // The page
  'money.pay.title': ['Encaisser un paiement', 'تحصيل أداء', 'Take a payment'],
  'money.pay.subtitle': [
    'Enregistrez ce que le client règle sur son dossier et remettez-lui son reçu.',
    'سجّل ما يؤديه الزبون عن ملفه وسلّمه وصله.',
    'Record what the customer pays on their file and hand them the receipt.',
  ],
  'money.pay.pick_hint': [
    'Choisissez le dossier sur lequel le client règle.',
    'اختر الملف الذي يؤدي عنه الزبون.',
    'Choose the file the customer is paying for.',
  ],
  'money.pay.account_failed': ["Le compte du dossier n'a pas pu être chargé", 'تعذّر تحميل حساب الملف', 'The account of the file could not be loaded'],
  'money.pay.other_file': ['Autre dossier', 'ملف آخر', 'Another file'],

  // The form
  'money.pay.form_title': ['Paiement reçu', 'الأداء المستلم', 'Payment received'],
  'money.pay.amount': ['Montant reçu', 'المبلغ المستلم', 'Amount received'],
  'money.pay.amount_hint': ['Au plus {max} sur ce dossier.', '{max} على الأكثر في هذا الملف.', 'At most {max} on this file.'],
  'money.pay.amount_required': ['Saisissez le montant reçu.', 'أدخل المبلغ المستلم.', 'Enter the amount received.'],
  'money.pay.amount_over': [
    'Le dossier ne doit plus que {max}.',
    'لم يبق على الملف سوى {max}.',
    'The file only owes {max}.',
  ],
  'money.pay.quick': ['Remplir avec', 'املأ بـ', 'Fill with'],
  'money.pay.quick_balance': ['Tout le reste : {amount}', 'كل الباقي: {amount}', 'All that is left: {amount}'],
  'money.pay.quick_instalment': ['{label} : {amount}', '{label}: {amount}', '{label}: {amount}'],
  'money.pay.method': ['Mode de paiement', 'طريقة الأداء', 'Payment method'],
  'money.pay.payer': ['Payeur', 'المؤدّي', 'Payer'],
  'money.pay.payer_hint': [
    "Le client du dossier. Changez le nom si une autre personne paie.",
    'زبون الملف. غيّر الاسم إذا كان شخص آخر هو من يؤدي.',
    'The customer of the file. Change the name when someone else pays.',
  ],
  'money.pay.payer_required': ['Indiquez qui paie.', 'اذكر من يؤدي.', 'Say who is paying.'],

  // Cash
  'money.pay.cash_box': ['Espèces et caisse', 'النقد والصندوق', 'Cash and cash desk'],
  'money.pay.cash_no_right': [
    "Vous n'avez pas le droit de tenir une caisse : les espèces ne peuvent pas être encaissées avec votre compte.",
    'ليست لديك صلاحية مسك صندوق: لا يمكن قبض النقد بحسابك.',
    'You are not allowed to run a cash desk: cash cannot be taken with your account.',
  ],
  'money.pay.cash_session': ['Caisse', 'الصندوق', 'Cash desk'],
  'money.pay.cash_opened': ['Session ouverte le', 'فُتحت الجلسة في', 'Session opened on'],
  'money.pay.cash_total': ['À recevoir du client', 'المطلوب استلامه من الزبون', 'To collect from the customer'],
  'money.pay.cash_no_session': ["Votre caisse n'est pas ouverte", 'صندوقك غير مفتوح', 'Your cash desk is not open'],
  'money.pay.cash_no_session_text': [
    'Les espèces entrent dans votre session de caisse. Ouvrez-la avec son fond de caisse, puis revenez encaisser.',
    'النقد يدخل في جلسة صندوقك. افتحها برصيدها الافتتاحي ثم عُد للتحصيل.',
    'Cash goes into your cash session. Open it with its float, then come back to take the payment.',
  ],
  'money.pay.cash_open': ['Ouvrir ma caisse', 'فتح صندوقي', 'Open my cash desk'],
  'money.pay.cash_needed': [
    'Ouvrez votre caisse pour encaisser des espèces, ou choisissez un autre mode de paiement.',
    'افتح صندوقك لقبض النقد، أو اختر طريقة أداء أخرى.',
    'Open your cash desk to take cash, or choose another payment method.',
  ],

  // Cheque and LCN
  'money.pay.cheque_no': ['N° du chèque', 'رقم الشيك', 'Cheque no.'],
  'money.pay.lcn_no': ["N° de l'effet (LCN)", 'رقم الكمبيالة', 'LCN no.'],
  'money.pay.holder_hint': [
    'Le titulaire du compte, tel qu’il figure sur le titre.',
    'صاحب الحساب كما هو مدوّن على السند.',
    'The account holder, as written on the paper.',
  ],
  'money.pay.cheque_due_hint': [
    'La date à laquelle le chèque peut être présenté.',
    'التاريخ الذي يمكن فيه تقديم الشيك.',
    'The day the cheque can be presented.',
  ],
  'money.pay.lcn_due_hint': ["L'échéance inscrite sur l'effet.", 'تاريخ الاستحقاق المدوّن على الكمبيالة.', 'The due date written on the LCN.'],
  'money.pay.due_after_trip': [
    'Attention : cette échéance tombe après le départ du voyage.',
    'تنبيه: هذا الاستحقاق يحل بعد تاريخ السفر.',
    'Careful: this due date falls after the trip starts.',
  ],

  // Transfer, card, deposit made at the bank
  'money.pay.bank_account': ["Compte de l'agence crédité", 'حساب الوكالة المستفيد', 'Agency account credited'],
  'money.pay.bank_account_required': ['Choisissez le compte qui reçoit les fonds.', 'اختر الحساب الذي يستقبل المبلغ.', 'Choose the account that receives the money.'],
  'money.pay.no_bank_account': [
    "Aucun compte bancaire actif en {currency}. Un compte s'ajoute depuis « Remises en banque ».",
    'لا يوجد حساب بنكي نشط بعملة {currency}. يُضاف الحساب من «الإيداعات البنكية».',
    'No active bank account in {currency}. Accounts are added from "Bank deposits".',
  ],
  'money.pay.transfer_reference': ["Référence de l'opération", 'مرجع العملية', 'Reference of the operation'],
  'money.pay.card_reference': ["N° d'autorisation du TPE", 'رقم ترخيص جهاز الأداء', 'Card terminal authorisation no.'],

  // Allocation
  'money.pay.alloc_title': ['Affectation aux échéances', 'التوزيع على الأقساط', 'Allocation to instalments'],
  'money.pay.alloc_manual': ['Répartir moi-même', 'أوزّع بنفسي', 'Allocate myself'],
  'money.pay.alloc_none': [
    "Ce dossier n'a pas d'échéance ouverte : le paiement est porté sur le dossier.",
    'لا توجد أقساط مفتوحة في هذا الملف: يُسجَّل الأداء على الملف.',
    'This file has no open instalment: the payment is recorded on the file.',
  ],
  'money.pay.alloc_auto_hint': [
    "Le paiement solde d'abord les échéances les plus anciennes.",
    'يُسدَّد بالأداء أقدم الأقساط أولًا.',
    'The payment settles the oldest instalments first.',
  ],
  'money.pay.alloc_manual_hint': [
    "Indiquez la part de chaque échéance, sans dépasser ce qu'il lui reste.",
    'حدّد حصة كل قسط دون تجاوز ما بقي منه.',
    'Give each instalment its share, without going over what it still owes.',
  ],
  'money.pay.alloc_this_payment': ['Ce paiement', 'هذا الأداء', 'This payment'],
  'money.pay.alloc_for': ['Part de « {label} »', 'حصة «{label}»', 'Share of "{label}"'],
  'money.pay.alloc_over_line': [
    'Une part dépasse ce qui reste dû sur son échéance.',
    'إحدى الحصص تتجاوز ما بقي مستحقًا على قسطها.',
    'A share is higher than what its instalment still owes.',
  ],
  'money.pay.alloc_over_amount': [
    'Les parts dépassent le montant reçu ({amount}).',
    'الحصص تتجاوز المبلغ المستلم ({amount}).',
    'The shares add up to more than the amount received ({amount}).',
  ],
  'money.pay.alloc_unplaced_manual': [
    '{amount} sans échéance choisie : le serveur les porte sur les échéances ouvertes les plus anciennes.',
    '{amount} دون قسط محدد: يسجّلها الخادم على أقدم الأقساط المفتوحة.',
    '{amount} without a chosen instalment: the server puts it on the oldest open instalments.',
  ],
  'money.pay.alloc_unplaced_auto': [
    '{amount} au-delà des échéances ouvertes : portés sur le dossier, sans échéance.',
    '{amount} زيادة على الأقساط المفتوحة: تُسجَّل على الملف دون قسط.',
    '{amount} beyond the open instalments: recorded on the file, without an instalment.',
  ],
  'money.pay.refused': ["Le paiement n'a pas été enregistré", 'لم يُسجَّل الأداء', 'The payment was not recorded'],
  'money.pay.submit': ['Encaisser', 'تحصيل', 'Take the payment'],
  'money.pay.submit_amount': ['Encaisser {amount}', 'تحصيل {amount}', 'Take {amount}'],

  // When nothing can be taken
  'money.pay.quote_title': ['Ce dossier est encore un devis', 'هذا الملف ما زال عرض ثمن', 'This file is still a quote'],
  'money.pay.quote_text': [
    "Aucun paiement ne peut être encaissé sur {ref} tant qu'il n'est pas passé en option ou confirmé.",
    'لا يمكن تحصيل أي أداء على {ref} ما لم يُحوَّل إلى حجز مؤقت أو يُؤكَّد.',
    'No payment can be taken on {ref} until it becomes an option or is confirmed.',
  ],
  'money.pay.nothing_due_title': ['Rien à encaisser', 'لا يوجد ما يُحصَّل', 'Nothing to collect'],
  'money.pay.nothing_due_text': ['Le dossier {ref} est entièrement réglé.', 'الملف {ref} مؤدى بالكامل.', 'File {ref} is paid in full.'],
  'money.pay.nothing_due_cancelled': [
    'Le dossier {ref} est annulé et ses frais d’annulation sont couverts par ce qui a été payé.',
    'الملف {ref} ملغى ومصاريف إلغائه مغطاة بما تم أداؤه.',
    'File {ref} is cancelled and what was paid covers its cancellation fee.',
  ],

  // The receipt just made
  'money.done.title': ['Reçu {number} enregistré', 'تم تسجيل الوصل {number}', 'Receipt {number} recorded'],
  'money.done.text': ['Paiement de {payer} encaissé.', 'تم تحصيل أداء {payer}.', 'Payment from {payer} taken.'],
  'money.done.warning': ['À signaler', 'يجب التنبيه', 'To report'],
  'money.done.allocations': ['Affecté à', 'خُصّص لـ', 'Allocated to'],
  'money.done.no_instalment': ['Sans échéance', 'دون قسط', 'No instalment'],
  'money.done.balance_left': ['Reste à payer sur {ref} : {amount}.', 'الباقي أداؤه في {ref}: {amount}.', 'Still to pay on {ref}: {amount}.'],
  'money.done.balance_settled': ['Le dossier {ref} est soldé.', 'الملف {ref} مسدَّد بالكامل.', 'File {ref} is settled.'],
  'money.done.again': ['Autre paiement sur ce dossier', 'أداء آخر على هذا الملف', 'Another payment on this file'],
  'money.done.print': ['Imprimer le reçu', 'طباعة الوصل', 'Print the receipt'],

  // What the server warns about
  'money.warning.cash_threshold': [
    'Les espèces reçues sur le dossier {ref} atteignent {total}, au-delà du seuil de {threshold} fixé par l’agence. Prévenez le responsable.',
    'النقد المستلم على الملف {ref} بلغ {total}، أي فوق السقف المحدد من الوكالة وهو {threshold}. أخبر المسؤول.',
    'Cash received on file {ref} now reaches {total}, above the {threshold} threshold set by the agency. Tell the manager.',
  ],
  'money.warning.due_date_past_cheque': [
    'Ce chèque est à présenter le {due}, après le départ du dossier {ref} ({start}).',
    'هذا الشيك يُقدَّم في {due}، أي بعد تاريخ سفر الملف {ref} ({start}).',
    'This cheque is to be presented on {due}, after file {ref} travels ({start}).',
  ],
  'money.warning.due_date_past_lcn': [
    "Cet effet arrive à échéance le {due}, après le départ du dossier {ref} ({start}).",
    'هذه الكمبيالة تُستحق في {due}، أي بعد تاريخ سفر الملف {ref} ({start}).',
    'This LCN falls due on {due}, after file {ref} travels ({start}).',
  ],

  // The account of a file
  'money.account.title': ['Compte du dossier {ref}', 'حساب الملف {ref}', 'Account of file {ref}'],
  'money.account.trip': ['Voyage', 'الرحلة', 'Trip'],
  'money.account.travel_start': ['Départ', 'تاريخ السفر', 'Travel date'],
  'money.account.cin': ['CIN', 'رقم البطاقة الوطنية', 'National ID'],
  'money.account.total': ['Total du dossier', 'مجموع الملف', 'File total'],
  'money.account.fee': ["Frais d'annulation dus", 'مصاريف الإلغاء المستحقة', 'Cancellation fee owed'],
  'money.account.pending_paper': ['dont chèques et effets non encaissés', 'منها شيكات وكمبيالات لم تُحصَّل بعد', 'of which cheques and LCN not cleared yet'],
  'money.account.refunded': ['Remboursé', 'المسترَدّ', 'Refunded'],
  'money.account.owed_to_customer': ['À rendre au client', 'يُرَدّ للزبون', 'Owed back to the customer'],
  'money.account.open_booking': ['Ouvrir le dossier', 'فتح الملف', 'Open the file'],
  'money.account.overdue_title#one': ['Une échéance en retard', 'قسط واحد متأخر', 'One instalment overdue'],
  'money.account.overdue_title#other': ['{count} échéances en retard', 'عدد الأقساط المتأخرة: {count}', '{count} instalments overdue'],
  'money.account.overdue_text': [
    '{amount} auraient déjà dû être réglés.',
    'كان يجب أداء {amount} من قبل.',
    '{amount} should already have been paid.',
  ],

  // The payment plan
  'money.plan.title': ['Échéancier', 'جدول الأداء', 'Payment plan'],
  'money.plan.instalment': ['Échéance', 'القسط', 'Instalment'],
  'money.plan.due_on': ['À payer le', 'يُؤدّى في', 'Due on'],
  'money.plan.remaining': ['Reste dû', 'الباقي', 'Still owed'],
  'money.plan.edit': ['Modifier', 'تعديل', 'Edit'],
  'money.plan.empty': ["Ce dossier n'a pas d'échéancier.", 'لا يوجد جدول أداء لهذا الملف.', 'This file has no payment plan.'],
  'money.plan.out_of_sync_title': ["L'échéancier ne correspond plus au dossier", 'جدول الأداء لم يعد يطابق الملف', 'The plan no longer matches the file'],
  'money.plan.out_of_sync_text': [
    "Les échéances totalisent {plan} alors que le dossier s'élève à {total}.",
    'مجموع الأقساط {plan} بينما مبلغ الملف {total}.',
    'The instalments add up to {plan} but the file totals {total}.',
  ],
  'money.plan.sync': ['Réaligner sur le total', 'مطابقة مع المجموع', 'Realign with the total'],
  'money.plan.sync_done': ["L'échéancier a été réaligné sur le total du dossier.", 'تمت مطابقة جدول الأداء مع مجموع الملف.', 'The plan was realigned with the file total.'],
  'money.plan.sync_nothing': ["L'échéancier correspond déjà au total du dossier.", 'جدول الأداء مطابق مسبقًا لمجموع الملف.', 'The plan already matches the file total.'],
  'money.plan.editor_title': ['Échéancier du dossier {ref}', 'جدول أداء الملف {ref}', 'Payment plan of file {ref}'],
  'money.plan.editor_text': [
    'Les échéances doivent totaliser {total}, le montant du dossier.',
    'يجب أن يساوي مجموع الأقساط {total}، وهو مبلغ الملف.',
    'The instalments must add up to {total}, the total of the file.',
  ],
  'money.plan.save': ["Enregistrer l'échéancier", 'حفظ جدول الأداء', 'Save the plan'],
  'money.plan.saved': ['Échéancier enregistré.', 'تم حفظ جدول الأداء.', 'Plan saved.'],
  'money.plan.label': ['Libellé', 'التسمية', 'Label'],
  'money.plan.amount_required': ['Montant supérieur à zéro.', 'مبلغ أكبر من صفر.', 'An amount above zero.'],
  'money.plan.total_mismatch': [
    "Les échéances totalisent {lines} : elles doivent faire {total}.",
    'مجموع الأقساط {lines}: يجب أن يساوي {total}.',
    'The instalments add up to {lines}: they must make {total}.',
  ],
  'money.plan.late_title': ['Échéance après le départ', 'قسط بعد تاريخ السفر', 'Instalment after the trip starts'],
  'money.plan.late_text': [
    'Au moins une échéance tombe après la date de départ du voyage. Le client partirait sans avoir tout réglé.',
    'يوجد قسط واحد على الأقل يحل بعد تاريخ السفر. سيسافر الزبون قبل أداء كل ما عليه.',
    'At least one instalment falls after the trip starts. The customer would travel before paying in full.',
  ],
  'money.plan.late_confirm': ['Enregistrer quand même', 'حفظ على أي حال', 'Save anyway'],
  'money.plan.reset': ['Échéancier par défaut', 'الجدول الافتراضي', 'Default plan'],
  'money.plan.reset_title': ["Revenir à l'échéancier par défaut ?", 'الرجوع إلى الجدول الافتراضي؟', 'Go back to the default plan?'],
  'money.plan.reset_text': [
    "Les échéances sont recalculées selon les règles de l'agence. Ce qui a déjà été payé reste affecté au dossier.",
    'تُحسب الأقساط من جديد وفق قواعد الوكالة. ما تم أداؤه يبقى مسجّلًا على الملف.',
    'The instalments are worked out again from the agency rules. What was already paid stays on the file.',
  ],
  'money.plan.reset_done': ["L'échéancier par défaut a été rétabli.", 'تمت إعادة الجدول الافتراضي.', 'The default plan was restored.'],
  'money.plan.already_paid': ['Déjà payé : {amount}', 'المؤدى مسبقًا: {amount}', 'Already paid: {amount}'],
  'money.plan.remove_line': ["Supprimer l'échéance {number}", 'حذف القسط {number}', 'Remove instalment {number}'],
  'money.plan.add_line': ['Ajouter une échéance', 'إضافة قسط', 'Add an instalment'],
  'money.plan.new_label': ['Échéance {number}', 'القسط {number}', 'Instalment {number}'],
  'money.plan.lines_total': ['Total des échéances', 'مجموع الأقساط', 'Total of the instalments'],
  'money.plan.gap_missing': ['Il manque {amount}.', 'ينقص {amount}.', '{amount} is missing.'],
  'money.plan.gap_over': ['{amount} de trop.', '{amount} زائدة.', '{amount} too much.'],
  'money.plan.shortcuts': ["Ou laissez l'application recalculer :", 'أو دع التطبيق يعيد الحساب:', 'Or let the application work it out:'],

  // Finding a file
  'money.picker.title': ['Trouver le dossier', 'البحث عن الملف', 'Find the file'],
  'money.picker.search': ['Référence, nom du client, téléphone, CIN…', 'المرجع، اسم الزبون، الهاتف، البطاقة الوطنية…', 'Reference, customer name, phone, national ID…'],
  'money.picker.with_balance': ['Seulement les dossiers avec un reste à payer', 'الملفات التي بقي عليها مبلغ فقط', 'Only files with a balance to pay'],
  'money.picker.forbidden_title': ['Recherche de dossier indisponible', 'البحث عن الملفات غير متاح', 'File search not available'],
  'money.picker.forbidden_text': [
    "Votre compte ne peut pas consulter les dossiers. Ouvrez l'encaissement depuis le lien qui vous a été transmis, ou demandez l'accès à un responsable.",
    'حسابك لا يسمح بالاطلاع على الملفات. افتح التحصيل من الرابط الذي أُرسل إليك، أو اطلب الصلاحية من المسؤول.',
    'Your account cannot read files. Open the payment from the link you were given, or ask a manager for access.',
  ],
  'money.picker.none_title': ['Aucun dossier trouvé', 'لم يُعثر على أي ملف', 'No file found'],
  'money.picker.none_text': ['Vérifiez la référence ou le nom saisi.', 'تحقق من المرجع أو الاسم المُدخل.', 'Check the reference or the name you typed.'],
  'money.picker.none_with_balance': [
    'Aucun dossier avec un reste à payer ne correspond. Décochez la case pour chercher parmi tous les dossiers.',
    'لا يوجد ملف عليه باقٍ يطابق البحث. أزل علامة الخانة للبحث في كل الملفات.',
    'No file with a balance matches. Untick the box to search every file.',
  ],
  'money.picker.more': [
    '{shown} dossiers affichés sur {total}. Précisez la recherche pour voir les autres.',
    'عُرض {shown} ملفًا من أصل {total}. دقّق البحث لرؤية الباقي.',
    '{shown} files shown out of {total}. Narrow the search to see the others.',
  ],
};
