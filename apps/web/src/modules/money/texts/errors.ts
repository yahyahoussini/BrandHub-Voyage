// One sentence per rule code the money endpoints can answer (HTTP 422), as `error.<code>`.
// `{name}` comes from the error's details; amounts arrive already written as money (see lib.tsx: `x_minor` → `{x}`).
import type { Texts } from './tri';

export const ERRORS: Texts = {
  'error.schedule_total_mismatch': [
    "Les échéances totalisent {lines_total} alors que le dossier s'élève à {booking_total}. Ajustez les montants.",
    'مجموع الأقساط هو {lines_total} بينما مبلغ الملف هو {booking_total}. عدّل المبالغ.',
    'The instalments add up to {lines_total} but the file totals {booking_total}. Adjust the amounts.',
  ],
  'error.due_after_departure': [
    'Une échéance tombe après le départ ({travel_start}). Confirmez pour enregistrer quand même.',
    'يوجد قسط يحل أجله بعد تاريخ السفر ({travel_start}). أكّد للحفظ على أي حال.',
    'An instalment falls after the trip starts ({travel_start}). Confirm to save it anyway.',
  ],
  'error.allocation_mismatch': [
    "L'affectation ({allocations}) ne correspond pas au montant reçu ({amount}).",
    'التوزيع ({allocations}) لا يطابق المبلغ المقبوض ({amount}).',
    'The allocation ({allocations}) does not match the amount received ({amount}).',
  ],
  'error.over_allocation': [
    'Le dossier {booking_ref} ne doit plus que {balance} : il ne peut pas recevoir {requested}.',
    'الملف {booking_ref} لم يبق عليه سوى {balance}: لا يمكن أن يُقبض له {requested}.',
    'File {booking_ref} only owes {balance}: it cannot take {requested}.',
  ],
  'error.booking_not_payable': [
    "Le dossier {booking_ref} n'est pas encore confirmé : confirmez-le avant d'encaisser. La confirmation crée l'échéancier où l'argent est enregistré.",
    'الملف {booking_ref} غير مؤكَّد بعد: أكّده قبل التحصيل. التأكيد ينشئ جدول الأقساط الذي تُسجَّل عليه الدفعات.',
    'File {booking_ref} is not confirmed yet: confirm it before taking money. Confirming writes the payment plan the money is recorded on.',
  ],
  'error.schedule_not_in_booking': [
    "Cette échéance n'appartient pas au dossier ou a été annulée. Actualisez la page.",
    'هذا القسط لا ينتمي إلى الملف أو تم إلغاؤه. حدّث الصفحة.',
    'This instalment does not belong to the file or was cancelled. Refresh the page.',
  ],
  'error.currency_mismatch': [
    "Les devises ne correspondent pas : le dossier, la caisse et le compte bancaire doivent être dans la même devise.",
    'العملات غير متطابقة: يجب أن يكون الملف والصندوق والحساب البنكي بالعملة نفسها.',
    'The currencies do not match: the file, the cash desk and the bank account must use the same currency.',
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
  'error.bank_account_inactive': ["Ce compte bancaire n'est plus utilisé.", 'هذا الحساب البنكي لم يعد مستعملًا.', 'This bank account is no longer in use.'],
  'error.bank_account_in_use': [
    'Des opérations existent déjà sur ce compte : sa devise ne peut plus changer.',
    'توجد عمليات مسجلة على هذا الحساب: لا يمكن تغيير عملته.',
    'Money was already recorded on this account: its currency can no longer change.',
  ],
  'error.bad_status': [
    "Cette action n'est plus possible : l'état de l'élément a changé. Actualisez la page.",
    'هذا الإجراء لم يعد ممكنًا: تغيّرت حالة العنصر. حدّث الصفحة.',
    'This is no longer possible: the record has changed. Refresh the page.',
  ],
  'error.instrument_not_in_hand': [
    "Ce chèque ou cet effet n'est plus en portefeuille : son reçu ne peut plus être annulé ni remis en banque.",
    'هذا الشيك أو الكمبيالة لم يعد في المحفظة: لا يمكن إلغاء وصله ولا إيداعه في البنك.',
    'This cheque or LCN has left the drawer: its receipt can no longer be voided or put on a deposit slip.',
  ],
  'error.would_overdraw': [
    "Un remboursement s'appuie sur ce reçu : le dossier {booking_ref} aurait moins d'encaissé ({paid_after}) que de remboursements demandés ({refunds}).",
    'هناك استرداد يعتمد على هذا الوصل: سيصبح المقبوض في الملف {booking_ref} ({paid_after}) أقل من الاستردادات المطلوبة ({refunds}).',
    'A refund relies on this receipt: file {booking_ref} would have less paid ({paid_after}) than refunds claimed ({refunds}).',
  ],
  'error.not_an_instrument': ["Ce reçu n'est ni un chèque ni un effet.", 'هذا الوصل ليس شيكًا ولا كمبيالة.', 'This receipt is not a cheque or an LCN.'],
  'error.refund_too_high': [
    'Ce montant dépasse ce qui peut être remboursé sur ce dossier : {refundable} au plus.',
    'هذا المبلغ يتجاوز ما يمكن استرداده في هذا الملف: {refundable} على الأكثر.',
    'This is more than can be refunded on this file: {refundable} at most.',
  ],
  'error.four_eyes': [
    "Un remboursement est approuvé par une autre personne que celle qui l'a demandé.",
    'يوافق على الاسترداد شخص غير الذي طلبه.',
    'A refund is approved by someone other than the person who asked for it.',
  ],
  'error.funds_not_cleared': [
    "Ce remboursement rendrait un chèque ou un effet pas encore encaissé ({pending_instrument} en attente). Montant remboursable aujourd'hui : {cleared}.",
    'هذا الاسترداد سيعيد شيكًا أو كمبيالة لم تُحصَّل بعد ({pending_instrument} قيد الانتظار). المبلغ القابل للاسترداد اليوم: {cleared}.',
    'This refund would give back a cheque or an LCN that has not cleared yet ({pending_instrument} pending). Refundable today: {cleared}.',
  ],
  'error.session_already_open': [
    'Une session est déjà ouverte sur cette caisse.',
    'توجد جلسة مفتوحة مسبقًا على هذا الصندوق.',
    'A session is already open on this cash desk.',
  ],
  'error.user_session_already_open': [
    'Vous avez déjà une session ouverte sur une autre caisse. Clôturez-la avant.',
    'لديك جلسة مفتوحة على صندوق آخر. أغلقها أولًا.',
    'You already have an open session on another cash desk. Close it first.',
  ],
  'error.desk_inactive': ["Cette caisse n'est plus utilisée.", 'هذا الصندوق لم يعد مستعملًا.', 'This cash desk is no longer in use.'],
  'error.session_open': [
    "Clôturez d'abord la session ouverte sur cette caisse.",
    'أغلق أولًا الجلسة المفتوحة على هذا الصندوق.',
    'Close the open session of this cash desk first.',
  ],
  'error.last_desk_of_branch': [
    "C'est la seule caisse active de son agence : elle ne peut être ni désactivée ni déplacée.",
    'هذا هو الصندوق النشط الوحيد في فرعه: لا يمكن تعطيله ولا نقله.',
    'This is the only active cash desk of its branch: it cannot be switched off or moved.',
  ],
  'error.not_enough_cash': [
    'La caisse ne contient que {drawer} : impossible de sortir {requested}.',
    'الصندوق لا يحتوي إلا على {drawer}: لا يمكن إخراج {requested}.',
    'The drawer only holds {drawer}: {requested} cannot be taken out.',
  ],
  'error.variance_needs_note': [
    "Le comptage ({counted}) diffère du montant attendu ({expected}) : expliquez l'écart de {variance}.",
    'المبلغ المعدود ({counted}) يختلف عن المبلغ المنتظر ({expected}): اشرح الفارق البالغ {variance}.',
    'The count ({counted}) differs from the expected cash ({expected}): explain the difference of {variance}.',
  ],
  'error.attachment_not_of_expense': [
    "Ce fichier n'a pas été joint à cette dépense.",
    'هذا الملف لم يُرفق بهذا المصروف.',
    'This file was not uploaded on this expense.',
  ],
  'error.booking_not_invoiceable': [
    "Ce dossier ne peut pas être facturé : il n'est pas confirmé, ou il ne doit rien.",
    'لا يمكن فوترة هذا الملف: لم يتم تأكيده بعد، أو لا يستحق عليه أي مبلغ.',
    'This file cannot be invoiced: it is not confirmed yet, or it owes nothing.',
  ],
  'error.mixed_vat_regime': [
    'Ce dossier contient des prestations sous plusieurs régimes de TVA : émettez une facture par régime, avec ses lignes.',
    'هذا الملف يضم خدمات تخضع لأنظمة مختلفة للضريبة على القيمة المضافة: أصدر فاتورة لكل نظام مع بنودها.',
    'This file holds services under several VAT regimes: issue one invoice per regime, with its own lines.',
  ],
  'error.nothing_to_invoice': [
    'Le total des lignes de la facture doit être supérieur à zéro.',
    'يجب أن يكون مجموع بنود الفاتورة أكبر من صفر.',
    'The lines of the invoice must add up to an amount above zero.',
  ],
  'error.over_invoiced': [
    'Ce dossier ne peut plus être facturé que pour {remaining} : la facture demandée est de {requested}.',
    'لم يبق للفوترة في هذا الملف سوى {remaining}: الفاتورة المطلوبة قيمتها {requested}.',
    'This file can only be invoiced for {remaining} more: the invoice asked for is {requested}.',
  ],
  'error.not_an_invoice': [
    "Un avoir s'émet sur une facture, pas sur un autre avoir.",
    'يُصدر إشعار الدائن على فاتورة، لا على إشعار دائن آخر.',
    'A credit note is issued against an invoice, not against another credit note.',
  ],
  'error.credit_note_too_high': [
    "Il ne reste que {remaining} à créditer sur cette facture : l'avoir demandé est de {requested}.",
    'لم يبق في هذه الفاتورة سوى {remaining} قابلة للإلغاء: إشعار الدائن المطلوب قيمته {requested}.',
    'Only {remaining} is left to credit on this invoice: the credit note asked for is {requested}.',
  ],
  'error.conflict': [
    'Cette demande a déjà été envoyée sous une autre forme. Rechargez la page avant de recommencer.',
    'سبق إرسال هذا الطلب بصيغة أخرى. أعد تحميل الصفحة قبل المحاولة من جديد.',
    'This request was already sent in another form. Reload the page before trying again.',
  ],
};
