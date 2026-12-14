// The commissions module's texts: French (the source), Arabic and English, side by side so a missing one is seen.
// Common words and the labels of closed lists (booking_kind, commission_basis…) come from the kit.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];

const TEXTS: Record<string, Tri> = {
  'commissions.nav': ['Commissions', 'العمولات', 'Commissions'],
  'commissions.title': ['Commissions', 'العمولات', 'Commissions'],
  'commissions.subtitle': [
    'Ce que gagnent les partenaires, les vendeurs et ce que versent les fournisseurs',
    'ما يكسبه الشركاء والبائعون وما يدفعه المزوّدون',
    'What partners and sellers earn, and what suppliers pay the agency',
  ],
  'commissions.tab.due': ['À régler', 'المستحق للتسوية', 'Due'],
  'commissions.tab.entries': ['Lignes de commission', 'سطور العمولات', 'Commission lines'],
  'commissions.tab.settlements': ['Relevés', 'الكشوف', 'Statements'],
  'commissions.tab.rules': ['Règles', 'القواعد', 'Rules'],
  'commissions.no_match': ['Aucun résultat ne correspond', 'لا توجد نتيجة مطابقة', 'Nothing matches'],

  'commissions.direction.payable': ['À verser', 'للدفع', 'To pay'],
  'commissions.direction.receivable': ['À recevoir', 'للتحصيل', 'To receive'],
  'commissions.earner.partner': ['Partenaire', 'الشريك', 'Partner'],
  'commissions.earner.user': ['Vendeur', 'البائع', 'Seller'],
  'commissions.earner.supplier': ['Fournisseur', 'المزوّد', 'Supplier'],

  'commissions.status.pending': ['En attente', 'قيد الانتظار', 'Pending'],
  'commissions.status.earned': ['Acquise', 'مكتسبة', 'Earned'],
  'commissions.status.settled': ['Réglée', 'مسوّاة', 'Settled'],
  'commissions.status.cancelled': ['Annulée', 'ملغاة', 'Cancelled'],
  'commissions.settlement_status.draft': ['À payer', 'في انتظار الدفع', 'To pay'],
  'commissions.settlement_status.paid': ['Payé', 'مدفوع', 'Paid'],
  'commissions.settlement_status.void': ['Annulé', 'ملغى', 'Void'],
  'commissions.method.cash': ['Espèces', 'نقدًا', 'Cash'],
  'commissions.method.cheque': ['Chèque', 'شيك', 'Cheque'],
  'commissions.method.transfer': ['Virement', 'تحويل بنكي', 'Bank transfer'],
  'commissions.method.card': ['Carte', 'بطاقة', 'Card'],
  'commissions.method.offset': ['Compensation', 'مقاصة', 'Offset'],
  'commissions.value.percent_of_sale': ['{rate} du prix de vente', '{rate} من ثمن البيع', '{rate} of the sale price'],
  'commissions.value.percent_of_margin': ['{rate} de la marge', '{rate} من الهامش', '{rate} of the margin'],
  'commissions.value.fixed_per_pax': ['{amount} par voyageur', '{amount} لكل مسافر', '{amount} per traveller'],
  'commissions.value.fixed_per_booking': ['{amount} par dossier', '{amount} لكل ملف', '{amount} per file'],

  'commissions.col.beneficiary': ['Bénéficiaire', 'المستفيد', 'Beneficiary'],
  'commissions.col.earner': ['Bénéficiaire', 'المستفيد', 'Beneficiary'],
  'commissions.col.direction': ['Sens', 'الاتجاه', 'Direction'],
  'commissions.col.files': ['Dossiers', 'الملفات', 'Files'],
  'commissions.col.file': ['Dossier', 'الملف', 'File'],
  'commissions.col.customer': ['Client', 'الزبون', 'Customer'],
  'commissions.col.earned': ['Acquis', 'المكتسب', 'Earned'],
  'commissions.col.deductions': ['À reprendre', 'المبالغ المسترجعة', 'Deductions'],
  'commissions.col.due': ['Net à régler', 'الصافي للتسوية', 'Net due'],
  'commissions.col.basis': ['Base de calcul', 'أساس الحساب', 'Basis'],
  'commissions.col.settlement': ['Relevé', 'الكشف', 'Statement'],
  'commissions.col.lines': ['Lignes', 'السطور', 'Lines'],
  'commissions.col.value': ['Commission', 'العمولة', 'Commission'],
  'commissions.col.scope': ['S’applique à', 'تُطبَّق على', 'Applies to'],
  'commissions.col.validity': ['Validité', 'مدة الصلاحية', 'Valid'],

  'commissions.filter.all_directions': ['Versées et reçues', 'المدفوعة والمحصّلة', 'Paid out and received'],
  'commissions.filter.all_statuses': ['Tous les statuts', 'كل الحالات', 'All statuses'],
  'commissions.filter.all_rules': ['Actives et inactives', 'النشطة وغير النشطة', 'Active and inactive'],
  'commissions.filter.kind': ['Type de ligne', 'نوع السطر', 'Kind of line'],
  'commissions.filter.all_lines': ['Commissions et reprises', 'العمولات والاسترجاعات', 'Commissions and deductions'],
  'commissions.filter.commissions_only': ['Commissions seulement', 'العمولات فقط', 'Commissions only'],
  'commissions.filter.deductions_only': ['Reprises seulement', 'الاسترجاعات فقط', 'Deductions only'],
  'commissions.filter.earned_from': ['Acquises depuis le', 'مكتسبة ابتداءً من', 'Earned from'],
  'commissions.filter.earned_to': ['Acquises jusqu’au', 'مكتسبة إلى غاية', 'Earned until'],

  'commissions.due.title': ['Net à régler par bénéficiaire', 'الصافي للتسوية حسب المستفيد', 'Net due by beneficiary'],
  'commissions.due.subtitle': [
    'Les commissions acquises qui ne sont sur aucun relevé, moins ce qui reste à reprendre.',
    'العمولات المكتسبة غير المدرجة في أي كشف، ناقص ما تبقّى للاسترجاع.',
    'Earned commissions not on any statement yet, less what is still to be taken back.',
  ],
  'commissions.due.total_payable': ['Total à verser', 'المجموع الواجب دفعه', 'Total to pay'],
  'commissions.due.total_receivable': ['Total à recevoir', 'المجموع الواجب تحصيله', 'Total to receive'],
  'commissions.due.draw_up_payable': ['Établir le relevé et payer', 'إعداد الكشف والدفع', 'Draw up and pay'],
  'commissions.due.draw_up_receivable': ['Établir le relevé et encaisser', 'إعداد الكشف والتحصيل', 'Draw up and record receipt'],
  'commissions.due.drawn_up': ['Relevé {number} établi', 'تم إعداد الكشف {number}', 'Statement {number} drawn up'],
  'commissions.due.only_deductions': ['Seulement des reprises : rien à régler', 'استرجاعات فقط: لا شيء للتسوية', 'Deductions only: nothing to settle'],
  'commissions.due.negative': [
    'Plus à reprendre que d’acquis : attendre de nouvelles commissions',
    'المسترجع أكثر من المكتسب: يجب انتظار عمولات جديدة',
    'More to take back than earned: wait for new commissions',
  ],
  'commissions.due.empty': ['Rien à régler', 'لا شيء للتسوية', 'Nothing due'],
  'commissions.due.empty_hint': [
    'Les commissions apparaissent ici une fois acquises, quand le dossier est soldé ou le voyage commencé.',
    'تظهر العمولات هنا بعد اكتسابها، عند تسديد الملف كاملًا أو بدء السفر.',
    'Commissions appear here once earned, when the file is paid in full or the trip has started.',
  ],
  'commissions.due.search': ['Rechercher un bénéficiaire', 'ابحث عن مستفيد', 'Search a beneficiary'],
  'commissions.due.beneficiaries#one': ['{count} bénéficiaire', 'مستفيد واحد', '{count} beneficiary'],
  'commissions.due.beneficiaries#two': ['{count} bénéficiaires', 'مستفيدان', '{count} beneficiaries'],
  'commissions.due.beneficiaries#few': ['{count} bénéficiaires', '{count} مستفيدين', '{count} beneficiaries'],
  'commissions.due.beneficiaries#many': ['{count} bénéficiaires', '{count} مستفيدًا', '{count} beneficiaries'],
  'commissions.due.beneficiaries#other': ['{count} bénéficiaires', '{count} مستفيد', '{count} beneficiaries'],

  'commissions.entries.search': ['Dossier, client, bénéficiaire…', 'الملف، الزبون، المستفيد…', 'File, customer, beneficiary…'],
  'commissions.entries.totals': ['Totaux du filtre', 'مجاميع التصفية', 'Totals for this filter'],
  'commissions.entries.deduction': ['Reprise', 'استرجاع', 'Deduction'],
  'commissions.entries.deducted': ['Reprise faite', 'تم الاسترجاع', 'Taken back'],
  'commissions.entries.to_deduct': ['À reprendre', 'في انتظار الاسترجاع', 'To take back'],
  'commissions.entries.partner_default': ['Toute vente partenaire', 'كل بيع عبر شريك', 'Any partner sale'],
  'commissions.entries.empty': ['Aucune commission pour l’instant', 'لا توجد أي عمولة حاليًا', 'No commission yet'],
  'commissions.entries.empty_hint': [
    'Les règles calculent une commission sur chaque dossier vendu par un partenaire ou un vendeur.',
    'تحسب القواعد عمولة على كل ملف يبيعه شريك أو بائع.',
    'Rules compute a commission on every file sold by a partner or a seller.',
  ],

  'commissions.settlements.search': ['N° de relevé, bénéficiaire…', 'رقم الكشف، المستفيد…', 'Statement number, beneficiary…'],
  'commissions.settlements.empty': ['Aucun relevé pour l’instant', 'لا يوجد أي كشف حاليًا', 'No statement yet'],
  'commissions.settlements.empty_hint': [
    'Un relevé regroupe les commissions d’un bénéficiaire ; il s’établit depuis l’onglet « À régler ».',
    'يجمع الكشف عمولات مستفيد واحد؛ ويُعَدّ من تبويب «المستحق للتسوية».',
    'A statement gathers one beneficiary’s commissions; draw one up from the “Due” tab.',
  ],
  'commissions.settlement.earned': ['Commissions acquises', 'العمولات المكتسبة', 'Earned commissions'],
  'commissions.settlement.deductions': ['Reprises déduites', 'الاسترجاعات المخصومة', 'Deductions taken back'],
  'commissions.settlement.lines': ['Lignes du relevé', 'سطور الكشف', 'Statement lines'],
  'commissions.settlement.paid_by': ['Payé par', 'دفعه', 'Paid by'],
  'commissions.settlement.drawn_by': ['Établi par', 'أعدّه', 'Drawn up by'],
  'commissions.settlement.cash_desk': ['Caisse', 'الصندوق', 'Cash desk'],
  'commissions.settlement.void_empty': [
    'Ce relevé est annulé : ses commissions sont de nouveau à régler.',
    'هذا الكشف ملغى: عمولاته أصبحت من جديد قابلة للتسوية.',
    'This statement is void: its commissions are due again.',
  ],

  'commissions.pay.action_payable': ['Payer', 'دفع', 'Pay'],
  'commissions.pay.action_receivable': ['Encaisser', 'تحصيل', 'Record receipt'],
  'commissions.pay.title_payable': ['Payer le relevé {number}', 'دفع الكشف {number}', 'Pay statement {number}'],
  'commissions.pay.title_receivable': ['Encaisser le relevé {number}', 'تحصيل الكشف {number}', 'Record receipt of statement {number}'],
  'commissions.pay.confirm_payable': ['Enregistrer le paiement', 'تسجيل الدفع', 'Record the payment'],
  'commissions.pay.confirm_receivable': ['Enregistrer l’encaissement', 'تسجيل التحصيل', 'Record the receipt'],
  'commissions.pay.done_payable': ['Relevé {number} payé', 'تم دفع الكشف {number}', 'Statement {number} paid'],
  'commissions.pay.done_receivable': ['Relevé {number} encaissé', 'تم تحصيل الكشف {number}', 'Statement {number} received'],
  'commissions.pay.reference_hint': ['N° de chèque, de virement…', 'رقم الشيك أو التحويل…', 'Cheque or transfer number…'],
  'commissions.pay.method_hint.cash': [
    'Le montant sort de la caisse dont votre session est ouverte.',
    'يُخرَج المبلغ من الصندوق الذي جلستك مفتوحة فيه.',
    'The amount leaves the cash desk your session is open on.',
  ],
  'commissions.pay.method_hint.cheque': ['Indiquez le n° du chèque en référence.', 'اذكر رقم الشيك في المرجع.', 'Give the cheque number as reference.'],
  'commissions.pay.method_hint.transfer': ['Indiquez la référence du virement.', 'اذكر مرجع التحويل.', 'Give the transfer reference.'],
  'commissions.pay.method_hint.card': ['Indiquez la référence du paiement par carte.', 'اذكر مرجع الدفع بالبطاقة.', 'Give the card payment reference.'],
  'commissions.pay.method_hint.offset': [
    'Rien ne change de mains : le relevé est réglé contre ce que le bénéficiaire doit à l’agence.',
    'لا يتم تبادل أي مبلغ: يُسوّى الكشف مقابل ما يدين به المستفيد للوكالة.',
    'Nothing changes hands: the statement is settled against what the beneficiary owes the agency.',
  ],
  'commissions.void.action': ['Annuler', 'إلغاء', 'Void'],
  'commissions.void.title': ['Annuler le relevé {number}', 'إلغاء الكشف {number}', 'Void statement {number}'],
  'commissions.void.message_draft': [
    'Ses commissions redeviennent à régler. Cette annulation est définitive.',
    'تعود عمولاته قابلة للتسوية. هذا الإلغاء نهائي.',
    'Its commissions become due again. Voiding cannot be undone.',
  ],
  'commissions.void.message_paid': [
    'Le paiement est annulé : un retrait en espèces est remis en caisse et les commissions redeviennent à régler. Cette annulation est définitive.',
    'يُلغى الدفع: يُعاد السحب النقدي إلى الصندوق وتعود العمولات قابلة للتسوية. هذا الإلغاء نهائي.',
    'The payment is cancelled: a cash payout is put back in the drawer and the commissions become due again. Voiding cannot be undone.',
  ],
  'commissions.void.confirm': ['Annuler le relevé', 'إلغاء الكشف', 'Void the statement'],
  'commissions.void.done': ['Relevé {number} annulé', 'تم إلغاء الكشف {number}', 'Statement {number} voided'],

  'commissions.rules.search': ['Nom de la règle…', 'اسم القاعدة…', 'Rule name…'],
  'commissions.rules.new': ['Nouvelle règle', 'قاعدة جديدة', 'New rule'],
  'commissions.rules.edit_named': ['Modifier la règle « {name} »', 'تعديل القاعدة «{name}»', 'Edit rule “{name}”'],
  'commissions.rules.delete_named': ['Supprimer la règle « {name} »', 'حذف القاعدة «{name}»', 'Delete rule “{name}”'],
  'commissions.rules.delete_message': [
    'Une règle qui a déjà produit des commissions est désactivée plutôt que supprimée, pour les expliquer.',
    'القاعدة التي أنتجت عمولات تُعطَّل بدل حذفها، لتبقى مرجعًا لتلك العمولات.',
    'A rule that already produced commissions is switched off instead of deleted, so they stay explained.',
  ],
  'commissions.rules.created': ['Règle « {name} » créée', 'تم إنشاء القاعدة «{name}»', 'Rule “{name}” created'],
  'commissions.rules.saved': ['Règle « {name} » enregistrée', 'تم حفظ القاعدة «{name}»', 'Rule “{name}” saved'],
  'commissions.rules.deleted': ['Règle « {name} » supprimée', 'تم حذف القاعدة «{name}»', 'Rule “{name}” deleted'],
  'commissions.rules.deactivated': [
    'Règle « {name} » désactivée : elle a déjà produit des commissions',
    'تم تعطيل القاعدة «{name}»: سبق أن أنتجت عمولات',
    'Rule “{name}” switched off: it already produced commissions',
  ],
  'commissions.rules.empty': ['Aucune règle de commission', 'لا توجد أي قاعدة عمولة', 'No commission rule'],
  'commissions.rules.empty_hint': [
    'Une règle dit qui gagne combien sur quelles ventes : agents, sous-agents, vendeurs ou fournisseurs.',
    'تحدد القاعدة من يكسب وكم وعلى أي مبيعات: الوكلاء والوكلاء الفرعيون والبائعون أو المزوّدون.',
    'A rule says who earns how much on which sales: agents, sub-agents, sellers or suppliers.',
  ],
  'commissions.rule.seller': ['Vendeur : {name}', 'البائع: {name}', 'Seller: {name}'],
  'commissions.rule.any_partner': ['Toute vente par un partenaire', 'كل بيع عبر شريك', 'Any sale by a partner'],
  'commissions.rule.every_file': ['Tous les dossiers', 'كل الملفات', 'Every file'],
  'commissions.rule.line_only': ['Lignes « {kind} » seulement', 'سطور «{kind}» فقط', '“{kind}” lines only'],
  'commissions.rule.always': ['Toujours', 'دائمًا', 'Always'],

  'commissions.tab.partners': ['Partenaires', 'الشركاء', 'Partners'],
  'commissions.partners.search': ['Nom, téléphone, ville…', 'الاسم، الهاتف، المدينة…', 'Name, phone, city…'],
  'commissions.partners.kind': ['Type de partenaire', 'نوع الشريك', 'Kind of partner'],
  'commissions.partners.all_kinds': ['Tous les types', 'كل الأنواع', 'Every kind'],
  'commissions.partners.all_states': ['Actifs et archivés', 'النشطون والمؤرشفون', 'Active and archived'],
  'commissions.partners.archived_state': ['Archivé', 'مؤرشف', 'Archived'],
  'commissions.partners.contact': ['Contact', 'الاتصال', 'Contact'],
  'commissions.partners.phone': ['Téléphone', 'الهاتف', 'Phone'],
  'commissions.partners.city': ['Ville', 'المدينة', 'City'],
  'commissions.partners.default': ['Commission par défaut', 'العمولة الافتراضية', 'Default commission'],
  'commissions.partners.default_hint': [
    'Appliquée à ses dossiers quand aucune règle ne convient.',
    'تُطبَّق على ملفاته عندما لا تنطبق أي قاعدة.',
    'Applied to their files when no rule fits.',
  ],
  'commissions.partners.default_kind.none': ['Aucune', 'لا شيء', 'None'],
  'commissions.partners.default_kind.rate': ['Un pourcentage du prix de vente', 'نسبة من ثمن البيع', 'A percentage of the sale price'],
  'commissions.partners.default_kind.fixed': ['Un montant par voyageur', 'مبلغ لكل مسافر', 'An amount per traveller'],
  'commissions.partners.fixed_per_pax': ['Montant par voyageur', 'المبلغ لكل مسافر', 'Amount per traveller'],
  'commissions.partners.no_default': ['Selon les règles', 'حسب القواعد', 'By the rules'],
  'commissions.partners.new': ['Nouveau partenaire', 'شريك جديد', 'New partner'],
  'commissions.partners.edit_named': ['Modifier « {name} »', 'تعديل «{name}»', 'Edit “{name}”'],
  'commissions.partners.archive': ['Archiver', 'أرشفة', 'Archive'],
  'commissions.partners.restore': ['Réactiver', 'إعادة التفعيل', 'Restore'],
  'commissions.partners.archive_named': ['Archiver « {name} »', 'أرشفة «{name}»', 'Archive “{name}”'],
  'commissions.partners.restore_named': ['Réactiver « {name} »', 'إعادة تفعيل «{name}»', 'Restore “{name}”'],
  'commissions.partners.created': ['Partenaire « {name} » créé', 'تم إنشاء الشريك «{name}»', 'Partner “{name}” created'],
  'commissions.partners.saved': ['Partenaire « {name} » enregistré', 'تم حفظ الشريك «{name}»', 'Partner “{name}” saved'],
  'commissions.partners.archived': ['Partenaire « {name} » archivé', 'تمت أرشفة الشريك «{name}»', 'Partner “{name}” archived'],
  'commissions.partners.restored': ['Partenaire « {name} » réactivé', 'تمت إعادة تفعيل الشريك «{name}»', 'Partner “{name}” restored'],
  'commissions.partners.empty': ['Aucun partenaire pour l’instant', 'لا يوجد أي شريك حاليًا', 'No partner yet'],
  'commissions.partners.empty_hint': [
    'Mandoubs, agences revendeuses, apporteurs d’affaires : ceux qui amènent des clients et touchent une commission.',
    'المناديب والوكالات الموزِّعة والوسطاء: من يجلبون الزبائن ويتقاضون عمولة.',
    'Mandoubs, reseller agencies, referrers: those who bring customers and earn a commission.',
  ],

  'commissions.field.earner_kind': ['Pour qui', 'لفائدة من', 'For whom'],
  'commissions.earner_kind.partner': ['Un partenaire (agent, sous-agent)', 'شريك (وكيل، وكيل فرعي)', 'A partner (agent, sub-agent)'],
  'commissions.earner_kind.user': ['Un vendeur de l’agence', 'بائع في الوكالة', 'An agency seller'],
  'commissions.earner_kind.any': ['Toute vente par un partenaire', 'كل بيع عبر شريك', 'Any sale by a partner'],
  'commissions.earner_kind.supplier': ['Un fournisseur (commission reçue)', 'مزوّد (عمولة محصّلة)', 'A supplier (commission received)'],
  'commissions.earner_kind_hint.partner': ['L’agence lui verse la commission.', 'تدفع له الوكالة العمولة.', 'The agency pays them the commission.'],
  'commissions.earner_kind_hint.user': [
    'L’agence verse la commission au vendeur du dossier.',
    'تدفع الوكالة العمولة لبائع الملف.',
    'The agency pays the commission to the seller of the file.',
  ],
  'commissions.earner_kind_hint.any': [
    'S’applique au partenaire de chaque dossier qui n’a pas sa propre règle.',
    'تُطبَّق على شريك كل ملف ليست له قاعدة خاصة.',
    'Applies to the partner of every file that has no rule of its own.',
  ],
  'commissions.earner_kind_hint.supplier': ['Le fournisseur verse la commission à l’agence.', 'يدفع المزوّد العمولة للوكالة.', 'The supplier pays the commission to the agency.'],
  'commissions.field.basis': ['Calcul', 'طريقة الحساب', 'Computed as'],
  'commissions.field.rate': ['Taux', 'النسبة', 'Rate'],
  'commissions.field.fixed': ['Montant', 'المبلغ', 'Amount'],
  'commissions.field.booking_kind': ['Type de dossier', 'نوع الملف', 'Kind of file'],
  'commissions.field.line_kind': ['Type de ligne', 'نوع السطر', 'Kind of line'],
  'commissions.field.departure': ['Départ', 'الرحلة', 'Departure'],
  'commissions.field.valid_from': ['Valable à partir du', 'صالحة ابتداءً من', 'Valid from'],
  'commissions.field.valid_to': ['Valable jusqu’au', 'صالحة إلى غاية', 'Valid until'],
  'commissions.field.priority': ['Priorité', 'الأولوية', 'Priority'],
  'commissions.field.method': ['Mode de paiement', 'طريقة الدفع', 'Payment method'],
  'commissions.field.paid_on': ['Date du paiement', 'تاريخ الدفع', 'Paid on'],
  'commissions.form.every_kind': ['Tous les types', 'كل الأنواع', 'Every kind'],
  'commissions.form.every_line': ['Tout le dossier', 'الملف كاملًا', 'The whole file'],
  'commissions.form.every_departure': ['Tous les départs', 'كل الرحلات', 'Every departure'],
  'commissions.form.rate_hint': ['En pourcentage, par ex. 5 ou 2,5', 'بالنسبة المئوية، مثلًا 5 أو 2,5', 'As a percentage, e.g. 5 or 2.5'],
  'commissions.form.fixed_hint': ['Dans la devise de chaque dossier', 'بعملة كل ملف', 'In each file’s currency'],
  'commissions.form.priority_hint': [
    'Quand plusieurs règles conviennent, la plus haute priorité l’emporte.',
    'عند تطابق عدة قواعد، تُطبَّق صاحبة الأولوية الأعلى.',
    'When several rules fit, the highest priority wins.',
  ],
  'commissions.form.active': ['Règle active', 'قاعدة نشطة', 'Rule active'],
  'commissions.form.rate_invalid': ['Un pourcentage entre 0 et 100, deux décimales au plus', 'نسبة بين 0 و100، برقمين عشريين على الأكثر', 'A percentage between 0 and 100, two decimals at most'],
  'commissions.form.amount_invalid': ['Un montant positif', 'مبلغ موجب', 'A positive amount'],
  'commissions.form.priority_invalid': ['Un nombre entier entre -1000 et 1000', 'عدد صحيح بين -1000 و1000', 'A whole number between -1000 and 1000'],
  'commissions.form.ends_before_start': ['La fin vient avant le début', 'تاريخ النهاية قبل تاريخ البداية', 'The end comes before the start'],
  'commissions.form.not_after_today': ['Pas une date à venir', 'لا يمكن أن يكون تاريخًا لاحقًا', 'Not a date to come'],
  'commissions.form.reason_short': ['Trois caractères au moins', 'ثلاثة أحرف على الأقل', 'At least three characters'],

  // Refusals of the server: shared `error.<code>` words for codes only this module meets.
  'error.duplicate_partner': ['Un partenaire actif de ce type porte déjà ce nom.', 'يوجد شريك نشط من هذا النوع بنفس الاسم.', 'An active partner of this kind already has this name.'],
  'error.rule_earner': [
    'Une commission versée va à un partenaire ou à un vendeur ; une commission reçue vient d’un fournisseur.',
    'العمولة المدفوعة تذهب إلى شريك أو بائع؛ والعمولة المحصّلة تأتي من مزوّد.',
    'A commission paid goes to a partner or a seller; a commission received comes from a supplier.',
  ],
  'error.rule_basis': ['Indiquez le taux ou le montant de la commission.', 'أدخل نسبة العمولة أو مبلغها.', 'Give the rate or the amount of the commission.'],
  'error.rule_validity': ['La règle finit avant de commencer.', 'تنتهي القاعدة قبل أن تبدأ.', 'The rule ends before it starts.'],
  'error.rule_scope': ['Ce départ ne vend pas ce type de dossier.', 'هذه الرحلة لا تبيع هذا النوع من الملفات.', 'This departure does not sell that kind of file.'],
  'error.earner_mismatch': [
    'L’agence verse aux partenaires et aux vendeurs, et reçoit des fournisseurs.',
    'تدفع الوكالة للشركاء والبائعين، وتتلقى من المزوّدين.',
    'The agency pays partners and sellers, and is paid by suppliers.',
  ],
  'error.nothing_to_settle': ['Aucune commission acquise n’attend ce relevé.', 'لا توجد عمولة مكتسبة في انتظار هذا الكشف.', 'No earned commission is waiting for this statement.'],
  'error.negative_total': [
    'Il y a plus à reprendre que d’acquis : rien ne peut être réglé avant de nouvelles commissions.',
    'المسترجع أكثر من المكتسب: لا يمكن تسوية أي شيء قبل عمولات جديدة.',
    'More is to be taken back than is due: nothing can be settled until more is earned.',
  ],
  'error.mixed_currencies': ['Ces commissions sont dans plusieurs devises : réglez une devise à la fois.', 'هذه العمولات بعدة عملات: سوِّ عملة واحدة في كل مرة.', 'These commissions are in several currencies: settle one currency at a time.'],
  'error.entry_not_settleable': ['Une de ces commissions ne peut pas aller sur ce relevé.', 'إحدى هذه العمولات لا يمكن إدراجها في هذا الكشف.', 'One of these commissions cannot go on this statement.'],
  'error.cash_not_supported': [
    'Une commission reçue d’un fournisseur ne se met pas en caisse d’ici : enregistrez-la par virement, chèque ou compensation.',
    'العمولة المحصّلة من مزوّد لا تُودَع في الصندوق من هنا: سجّلها بتحويل أو شيك أو مقاصة.',
    'A commission received from a supplier is not put into a drawer from here: record it by transfer, cheque or offset.',
  ],
};

/** Codes other modules also word under `error.<code>`: this module's own sentence lives only under its name. */
const OWN_RULES: Record<string, Tri> = {
  bad_status: ['Ce relevé n’est plus à payer : il a déjà été payé ou annulé.', 'هذا الكشف لم يعد للدفع: سبق دفعه أو إلغاؤه.', 'This statement is no longer to pay: it was already paid or voided.'],
  zero_total: ['Rien ne change de mains sur ce relevé : réglez-le par compensation.', 'لا يتم تبادل أي مبلغ في هذا الكشف: سوِّه بالمقاصة.', 'Nothing changes hands on this statement: settle it by offset.'],
  not_enough_cash: ['La caisse ne contient pas autant d’espèces.', 'الصندوق لا يحتوي على هذا القدر من النقد.', 'The drawer does not hold that much cash.'],
  not_enough_cash_amount: ['La caisse ne contient que {amount} en espèces.', 'لا يحتوي الصندوق إلا على {amount} نقدًا.', 'The drawer holds only {amount} in cash.'],
  no_open_session: [
    'Aucune session n’est ouverte sur la caisse concernée : ouvrez-en une d’abord.',
    'لا توجد جلسة مفتوحة في الصندوق المعني: افتح جلسة أولًا.',
    'No session is open on the cash desk concerned: open one first.',
  ],
  session_closed: ['Cette session de caisse est clôturée.', 'جلسة الصندوق هذه مغلقة.', 'This cash session is closed.'],
  currency_mismatch: ['Votre caisse n’est pas dans la devise de ce relevé.', 'صندوقك ليس بعملة هذا الكشف.', 'Your cash desk is not in this statement’s currency.'],
  mixed_currencies_list: ['Ces commissions sont en {list} : réglez une devise à la fois.', 'هذه العمولات بـ {list}: سوِّ عملة واحدة في كل مرة.', 'These commissions are in {list}: settle one currency at a time.'],
  'entry_not_settleable.other_earner': ['Une de ces commissions est celle d’un autre bénéficiaire.', 'إحدى هذه العمولات تخص مستفيدًا آخر.', 'One of these commissions belongs to another beneficiary.'],
  'entry_not_settleable.deduction': ['Une reprise ne se choisit pas : elle s’ajoute d’elle-même au relevé.', 'لا يُختار الاسترجاع: يُضاف تلقائيًا إلى الكشف.', 'A deduction is not picked: it is added to the statement by itself.'],
  'entry_not_settleable.already_in_a_settlement': ['Une de ces commissions est déjà sur un relevé.', 'إحدى هذه العمولات مدرجة سلفًا في كشف.', 'One of these commissions is already on a statement.'],
  'entry_not_settleable.not_earned': ['Une de ces commissions n’est plus acquise.', 'إحدى هذه العمولات لم تعد مكتسبة.', 'One of these commissions is no longer earned.'],
};

function build(): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  const put = (key: string, [f, a, e]: Tri) => {
    fr[key] = f;
    ar[key] = a;
    en[key] = e;
  };
  for (const [key, tri] of Object.entries(TEXTS)) {
    put(key, tri);
    // `error.<code>` keys are shared by every module; the twin under this module's name is what its screens read.
    if (key.startsWith('error.')) put(`commissions.rule_text.${key.slice('error.'.length)}`, tri);
  }
  for (const [code, tri] of Object.entries(OWN_RULES)) put(`commissions.rule_text.${code}`, tri);
  return { fr, ar, en };
}

export const COMMISSIONS_DICTIONARY: Required<Dictionaries> = build();
