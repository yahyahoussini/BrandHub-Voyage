// Words several screens of the module use: navigation, the vocabulary of receipts and paper, statuses.
import type { Texts } from './tri';

export const SHARED: Texts = {
  // Navigation
  'money.nav.collect': ['Encaisser', 'تحصيل أداء', 'Take a payment'],
  'money.nav.cash': ['Caisse', 'الصندوق', 'Cash desk'],
  'money.nav.receipts': ['Encaissements', 'المقبوضات', 'Receipts'],
  'money.nav.cheques': ['Chèques et effets', 'الشيكات والكمبيالات', 'Cheques and LCN'],
  'money.nav.deposits': ['Remises en banque', 'الإيداعات البنكية', 'Bank deposits'],
  'money.nav.refunds': ['Remboursements', 'الاستردادات', 'Refunds'],
  'money.nav.expenses': ['Dépenses', 'المصاريف', 'Expenses'],
  'money.nav.invoices': ['Factures', 'الفواتير', 'Invoices'],

  // Vocabulary
  'money.receipts.title': ['Encaissements', 'المقبوضات', 'Receipts'],
  'money.booking': ['Dossier', 'الملف', 'File'],
  'money.customer': ['Client', 'الزبون', 'Customer'],
  'money.payer': ['Payeur', 'المؤدّي', 'Payer'],
  'money.method': ['Mode de paiement', 'طريقة الأداء', 'Payment method'],
  'money.receipt_no': ['N° de reçu', 'رقم الوصل', 'Receipt no.'],
  'money.received_at': ['Reçu le', 'تاريخ القبض', 'Received on'],
  'money.received_by': ['Encaissé par', 'قبضه', 'Taken by'],
  'money.stamp_duty': ['Droit de timbre', 'واجب التنبر', 'Stamp duty'],
  'money.stamp_duty_rate': ['Droit de timbre ({rate})', 'واجب التنبر ({rate})', 'Stamp duty ({rate})'],
  'money.total_collected': ['Total encaissé', 'مجموع المقبوض', 'Total collected'],
  'money.bank_account': ['Compte bancaire', 'الحساب البنكي', 'Bank account'],
  'money.cash_desk': ['Caisse', 'الصندوق', 'Cash desk'],
  'money.period_from': ['Du', 'من', 'From'],
  'money.period_to': ['Au', 'إلى', 'To'],
  'money.by': ['Par', 'من طرف', 'By'],
  'money.all_methods': ['Tous les modes', 'كل طرق الأداء', 'All methods'],
  'money.all_statuses': ['Tous les statuts', 'كل الحالات', 'All statuses'],
  'money.all_branches': ['Toutes les agences', 'كل الفروع', 'All branches'],
  'money.all_accounts': ['Tous les comptes', 'كل الحسابات', 'All accounts'],
  'money.reason_required': ['Indiquez le motif (3 caractères au moins).', 'اذكر السبب (3 أحرف على الأقل).', 'Give the reason (at least 3 characters).'],
  'money.amount_required': ['Saisissez un montant supérieur à zéro.', 'أدخل مبلغًا أكبر من صفر.', 'Enter an amount above zero.'],
  'money.history': ['Historique', 'السجل', 'History'],
  'money.period_invalid': ['La période se termine avant de commencer.', 'نهاية الفترة تسبق بدايتها.', 'The period ends before it starts.'],

  // Cheques and LCN
  'money.paper.number': ['N° du chèque / effet', 'رقم الشيك / الكمبيالة', 'Cheque / LCN no.'],
  'money.paper.bank': ['Banque tirée', 'البنك المسحوب عليه', 'Drawee bank'],
  'money.paper.holder': ['Tireur', 'الساحب', 'Drawer'],
  'money.paper.due_on': ["Date d'échéance", 'تاريخ الاستحقاق', 'Due date'],

  // Instalments
  'money.schedule_status.due': ['À payer', 'مستحق الأداء', 'Due'],
  'money.schedule_status.partial': ['Payée en partie', 'مؤدى جزئيًا', 'Partly paid'],
  'money.schedule_status.paid': ['Payée', 'مؤدى', 'Paid'],
  'money.schedule_status.overdue': ['En retard', 'متأخر', 'Overdue'],
  'money.schedule_status.cancelled': ['Annulée', 'ملغى', 'Cancelled'],

  // Receipts
  'money.receipt_status.valid': ['Valide', 'صالح', 'Valid'],
  'money.receipt_status.void': ['Annulé', 'ملغى', 'Void'],

  // The drawer's journal
  'money.movement.payment_in': ['Encaissement', 'قبض', 'Payment received'],
  'money.movement.payment_void': ["Annulation d'un reçu", 'إلغاء وصل', 'Receipt voided'],
  'money.movement.refund_out': ['Remboursement client', 'استرداد لزبون', 'Customer refund'],
  'money.movement.expense_out': ['Dépense', 'مصروف', 'Expense'],
  'money.movement.supplier_payment_out': ['Paiement fournisseur', 'أداء لمورد', 'Supplier payment'],
  'money.movement.deposit_to_bank': ['Versement en banque', 'إيداع في البنك', 'Deposit to the bank'],
  'money.movement.float_in': ['Apport de fonds', 'تزويد الصندوق', 'Cash added'],
  'money.movement.float_out': ['Retrait de fonds', 'سحب من الصندوق', 'Cash taken out'],
  'money.movement.adjustment': ['Régularisation', 'تسوية', 'Adjustment'],
};
