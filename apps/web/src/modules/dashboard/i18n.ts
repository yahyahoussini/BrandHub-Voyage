// The dashboard module's texts: French (the source), Arabic and English side by side, so a missing one is seen.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];
/** Counted forms. Arabic has its own for one, two, a few (3–10) and many (11–99). */
type Counted = { fr: [one: string, other: string]; ar: [one: string, two: string, few: string, many: string, other: string]; en: [one: string, other: string] };

const TEXTS: Record<string, Tri> = {
  'dashboard.nav.home': ['Accueil', 'الرئيسية', 'Home'],
  'dashboard.nav.todo': ['À traiter', 'المهام', 'To do'],
  'dashboard.nav.balances': ['Soldes clients', 'أرصدة الزبناء', 'Customer balances'],
  'dashboard.title': ['Tableau de bord', 'لوحة القيادة', 'Dashboard'],
  'dashboard.hello': ['Bonjour {name}', 'مرحبًا {name}', 'Hello {name}'],
  'dashboard.figures': ['Les chiffres du jour', 'أرقام اليوم', 'Today’s figures'],
  'dashboard.open_list': ['Ouvrir la liste', 'فتح اللائحة', 'Open the list'],
  'dashboard.nobody': ['Personne', 'لا أحد', 'Nobody'],

  'dashboard.fig.receipts_today': ['Encaissé aujourd’hui', 'المحصَّل اليوم', 'Collected today'],
  'dashboard.fig.outstanding': ['Reste dû par les clients', 'المتبقي على الزبناء', 'Still owed by customers'],
  'dashboard.fig.overdue': ['Échéances en retard', 'أقساط متأخرة', 'Overdue instalments'],
  'dashboard.fig.cheques': ['Chèques et LCN à déposer', 'شيكات وكمبيالات للإيداع', 'Cheques and LCN to deposit'],
  'dashboard.fig.cash': ['Ma caisse', 'صندوقي', 'My cash desk'],
  'dashboard.fig.cash_open': ['Caisse ouverte · {desk}', 'صندوق مفتوح · {desk}', 'Open cash desk · {desk}'],
  'dashboard.fig.cash_closed': ['Aucune caisse ouverte', 'لا يوجد صندوق مفتوح', 'No open cash desk'],
  'dashboard.fig.departures': ['Départs dans les 60 jours', 'رحلات خلال 60 يومًا', 'Departures within 60 days'],
  'dashboard.fig.options': ['Options qui expirent sous 48 h', 'خيارات تنتهي خلال 48 ساعة', 'Options expiring within 48 h'],
  'dashboard.fig.options_hint': ['À confirmer ou à relâcher', 'للتأكيد أو التحرير', 'To confirm or release'],
  'dashboard.fig.files_month': ['Dossiers du mois', 'ملفات الشهر', 'Files this month'],
  'dashboard.fig.papers': ['Papiers manquants (30 jours)', 'وثائق ناقصة (30 يومًا)', 'Missing papers (30 days)'],
  'dashboard.fig.papers_hint': ['{documents} document(s), {visas} visa(s) non déposé(s)', '{documents} وثيقة/وثائق و{visas} تأشيرة/تأشيرات غير مودعة', '{documents} document(s), {visas} visa(s) not submitted'],
  'dashboard.fig.incidents': ['Incidents ouverts', 'حوادث مفتوحة', 'Open incidents'],
  'dashboard.fig.incidents_hint': ['{critical} critique(s), {high} élevé(s)', '{critical} حرجة و{high} مرتفعة', '{critical} critical, {high} high'],

  'dashboard.todo.title': ['À traiter aujourd’hui', 'مهام اليوم', 'To do today'],
  'dashboard.todo.page': ['À traiter', 'المهام', 'To do'],
  'dashboard.todo.subtitle': ['Les tâches de l’agence qui vous concernent', 'مهام الوكالة التي تخصك', 'The agency’s tasks that concern you'],
  'dashboard.todo.all': ['Tout voir', 'عرض الكل', 'See all'],
  'dashboard.todo.empty': ['Rien à traiter', 'لا توجد مهام', 'Nothing to do'],
  'dashboard.todo.empty_mine': ['Aucune tâche ne vous est assignée', 'لا توجد أي مهمة مسندة إليك', 'No task is assigned to you'],
  'dashboard.todo.empty_hint': ['Les alertes des dossiers, de la caisse et des visas apparaîtront ici.', 'ستظهر هنا تنبيهات الملفات والصندوق والتأشيرات.', 'Alerts from files, cash and visas will show here.'],
  'dashboard.todo.no_match': ['Aucune tâche ne correspond à ces filtres', 'لا توجد مهمة تطابق هذه المرشحات', 'No task matches these filters'],
  'dashboard.todo.due': ['échéance', 'الأجل', 'due'],
  'dashboard.col.priority': ['Priorité', 'الأولوية', 'Priority'],
  'dashboard.col.item': ['Tâche', 'المهمة', 'Task'],
  'dashboard.col.due': ['Échéance', 'الأجل', 'Due'],
  'dashboard.col.assignee': ['Assignée à', 'مسندة إلى', 'Assigned to'],
  'dashboard.priority.urgent': ['Urgente', 'عاجلة', 'Urgent'],
  'dashboard.priority.high': ['Haute', 'مرتفعة', 'High'],
  'dashboard.priority.normal': ['Normale', 'عادية', 'Normal'],
  'dashboard.priority.low': ['Basse', 'منخفضة', 'Low'],
  'dashboard.status.open': ['Ouverte', 'مفتوحة', 'Open'],
  'dashboard.status.done': ['Faite', 'منجزة', 'Done'],
  'dashboard.status.dismissed': ['Écartée', 'مُستبعدة', 'Dismissed'],
  'dashboard.status.snoozed_until': ['Mise de côté jusqu’au', 'مؤجلة إلى', 'Put aside until'],

  'dashboard.filter.scope': ['Quelles tâches', 'أي مهام', 'Which tasks'],
  'dashboard.filter.mine': ['Les miennes', 'مهامي', 'Mine'],
  'dashboard.filter.all': ['Toutes celles que je vois', 'كل ما أراه', 'All I can see'],
  'dashboard.filter.search': ['Rechercher dans les tâches', 'البحث في المهام', 'Search the tasks'],
  'dashboard.filter.status.open': ['Ouvertes', 'المفتوحة', 'Open'],
  'dashboard.filter.status.done': ['Faites', 'المنجزة', 'Done'],
  'dashboard.filter.status.dismissed': ['Écartées', 'المستبعدة', 'Dismissed'],
  'dashboard.filter.status.all': ['Tous les statuts', 'كل الحالات', 'All statuses'],
  'dashboard.filter.all_priorities': ['Toutes les priorités', 'كل الأولويات', 'All priorities'],
  'dashboard.filter.kind': ['Type de tâche', 'نوع المهمة', 'Kind of task'],
  'dashboard.filter.all_kinds': ['Tous les types', 'كل الأنواع', 'All kinds'],
  'dashboard.filter.snoozed': ['Mises de côté', 'المؤجلة', 'Put aside'],
  'dashboard.filter.snoozed_any': ['Mises de côté ou non', 'مؤجلة أو لا', 'Put aside or not'],
  'dashboard.filter.snoozed_no': ['Pas mises de côté', 'غير مؤجلة', 'Not put aside'],
  'dashboard.filter.snoozed_yes': ['Seulement mises de côté', 'المؤجلة فقط', 'Only put aside'],

  'dashboard.kind.task': ['Tâche', 'مهمة', 'Task'],
  'dashboard.kind.instalment_overdue': ['Échéance en retard', 'قسط متأخر', 'Overdue instalment'],
  'dashboard.kind.option_expiring': ['Option qui expire', 'خيار ينتهي', 'Option expiring'],
  'dashboard.kind.paper_to_deposit': ['Chèque ou LCN à déposer', 'شيك أو كمبيالة للإيداع', 'Cheque or LCN to deposit'],
  'dashboard.kind.passport_expiring': ['Passeport qui expire', 'جواز سفر ينتهي', 'Passport expiring'],
  'dashboard.kind.visa_deadline_near': ['Date limite des visas', 'آخر أجل للتأشيرات', 'Visa deadline'],
  'dashboard.kind.cheque_bounced': ['Chèque impayé', 'شيك بدون رصيد', 'Bounced cheque'],
  'dashboard.kind.cash_threshold': ['Seuil d’espèces atteint', 'بلوغ سقف الأداء نقدًا', 'Cash threshold reached'],
  'dashboard.kind.cash_variance': ['Écart de caisse', 'فرق في الصندوق', 'Cash variance'],
  'dashboard.kind.refund_to_approve': ['Remboursement à approuver', 'استرجاع للموافقة', 'Refund to approve'],
  'dashboard.kind.refund_to_pay': ['Remboursement à payer', 'استرجاع للأداء', 'Refund to pay'],
  'dashboard.kind.departure_rescheduled': ['Départ reprogrammé', 'رحلة أُعيدت برمجتها', 'Departure rescheduled'],
  'dashboard.kind.visa_to_cancel': ['Visa à annuler', 'تأشيرة للإلغاء', 'Visa to cancel'],
  'dashboard.kind.rooming_changed': ['Rooming à refaire', 'توزيع غرف يجب إعادته', 'Rooming to redo'],
  'dashboard.kind.low_rating': ['Avis négatif', 'تقييم سلبي', 'Low rating'],
  'dashboard.kind.incident_critical': ['Incident critique', 'حادث حرج', 'Critical incident'],

  'dashboard.item_actions': ['Actions pour « {title} »', 'إجراءات «{title}»', 'Actions for “{title}”'],
  'dashboard.action.done': ['Marquer comme faite', 'تحديد كمنجزة', 'Mark as done'],
  'dashboard.action.snooze': ['Mettre de côté jusqu’à…', 'تأجيل إلى…', 'Put aside until…'],
  'dashboard.action.unsnooze': ['Remettre dans la liste maintenant', 'إرجاعها إلى اللائحة الآن', 'Bring back now'],
  'dashboard.action.take': ['Me l’assigner', 'إسنادها إليّ', 'Assign to me'],
  'dashboard.action.hand': ['Confier à un collègue…', 'إسنادها إلى زميل…', 'Hand to a colleague…'],
  'dashboard.action.release': ['Ne plus l’assigner à personne', 'إلغاء الإسناد', 'Unassign'],
  'dashboard.action.dismiss': ['Écarter', 'استبعاد', 'Dismiss'],
  'dashboard.action.reopen': ['Rouvrir', 'إعادة الفتح', 'Reopen'],
  'dashboard.snooze.tomorrow': ['Demain 8 h', 'غدًا الساعة 8', 'Tomorrow 8:00'],
  'dashboard.snooze.three_days': ['Dans 3 jours, 8 h', 'بعد 3 أيام الساعة 8', 'In 3 days, 8:00'],
  'dashboard.snooze.next_week': ['Lundi prochain 8 h', 'الاثنين المقبل الساعة 8', 'Next Monday 8:00'],
  'dashboard.dismiss_title': ['Écarter « {title} » ?', 'استبعاد «{title}»؟', 'Dismiss “{title}”?'],
  'dashboard.dismiss_text': ['La tâche quitte la liste sans être faite. Elle peut être rouverte.', 'تخرج المهمة من اللائحة دون إنجازها. يمكن إعادة فتحها.', 'The task leaves the list without being done. It can be reopened.'],
  'dashboard.reason_long': ['2000 caractères au plus.', '2000 حرف على الأكثر.', '2000 characters at most.'],
  'dashboard.done.done': ['Tâche faite', 'تم إنجاز المهمة', 'Task done'],
  'dashboard.done.snoozed': ['Tâche mise de côté', 'تم تأجيل المهمة', 'Task put aside'],
  'dashboard.done.unsnoozed': ['Tâche remise dans la liste', 'أُعيدت المهمة إلى اللائحة', 'Task brought back'],
  'dashboard.done.taken': ['Tâche assignée à vous', 'أُسندت المهمة إليك', 'Task assigned to you'],
  'dashboard.done.handed': ['Tâche confiée à {name}', 'أُسندت المهمة إلى {name}', 'Task handed to {name}'],
  'dashboard.done.released': ['Tâche assignée à personne', 'أُلغي إسناد المهمة', 'Task unassigned'],
  'dashboard.done.dismissed': ['Tâche écartée', 'تم استبعاد المهمة', 'Task dismissed'],
  'dashboard.done.reopened': ['Tâche rouverte', 'أُعيد فتح المهمة', 'Task reopened'],

  'dashboard.task.new': ['Nouvelle tâche', 'مهمة جديدة', 'New task'],
  'dashboard.task.create': ['Créer la tâche', 'إنشاء المهمة', 'Create the task'],
  'dashboard.task.created': ['Tâche créée', 'تم إنشاء المهمة', 'Task created'],
  'dashboard.task.title': ['Ce qu’il faut faire', 'ما يجب القيام به', 'What needs doing'],
  'dashboard.task.title_long': ['500 caractères au plus.', '500 حرف على الأكثر.', '500 characters at most.'],
  'dashboard.task.due': ['Pour le', 'قبل يوم', 'Due on'],
  'dashboard.task.due_hint': ['Le soir de ce jour (18 h).', 'مساء ذلك اليوم (الساعة 18).', 'The evening of that day (18:00).'],
  'dashboard.task.due_past': ['Choisissez aujourd’hui ou un jour à venir.', 'اختر اليوم أو يومًا قادمًا.', 'Choose today or a coming day.'],
  'dashboard.task.nobody': ['Personne (toute l’équipe la voit)', 'لا أحد (يراها كل الفريق)', 'Nobody (the whole team sees it)'],
  'dashboard.task.assignee_hint': ['Sans personne, elle est visible par toute l’équipe de votre agence.', 'بدون إسناد، تكون ظاهرة لكل فريق فرعك.', 'With nobody, it is visible to everyone in your branch.'],

  'dashboard.hand.title': ['Confier « {title} »', 'إسناد «{title}»', 'Hand over “{title}”'],
  'dashboard.hand.to': ['Confier à', 'إسناد إلى', 'Hand to'],
  'dashboard.hand.choose': ['Choisir un collègue', 'اختر زميلًا', 'Choose a colleague'],
  'dashboard.hand.required': ['Choisissez la personne à qui confier la tâche.', 'اختر الشخص الذي ستُسند إليه المهمة.', 'Choose who takes the task.'],
  'dashboard.hand.confirm': ['Confier', 'إسناد', 'Hand over'],
  'dashboard.hand.me': ['{name} (moi)', '{name} (أنا)', '{name} (me)'],
  'dashboard.hand.failed': ['La liste des collègues n’a pas pu être lue.', 'تعذّرت قراءة لائحة الزملاء.', 'The list of colleagues could not be read.'],
  'dashboard.hand.nobody_else': ['Aucun autre collègue actif.', 'لا يوجد زميل نشط آخر.', 'No other active colleague.'],

  'dashboard.bal.title': ['Soldes clients', 'أرصدة الزبناء', 'Customer balances'],
  'dashboard.bal.subtitle': ['Ce que les clients doivent encore, dossier par dossier', 'ما بقي على الزبناء، ملفًا بملف', 'What customers still owe, file by file'],
  'dashboard.bal.as_of': ['Situation au', 'الوضعية بتاريخ', 'As of'],
  'dashboard.bal.search': ['Dossier, client, téléphone, code du départ…', 'ملف، زبون، هاتف، رمز الرحلة…', 'File, customer, phone, departure code…'],
  'dashboard.bal.late_only': ['Seulement les dossiers en retard', 'الملفات المتأخرة فقط', 'Only late files'],
  'dashboard.bal.file': ['Dossier', 'الملف', 'File'],
  'dashboard.bal.travel': ['Voyage le', 'تاريخ السفر', 'Travels on'],
  'dashboard.bal.paid': ['Encaissé', 'المحصَّل', 'Collected'],
  'dashboard.bal.balance': ['Reste dû', 'المتبقي', 'Balance'],
  'dashboard.bal.late': ['En retard', 'متأخر', 'Late'],
  'dashboard.bal.late_hint': ['Échéances dépassées et non payées', 'أقساط فات أجلها ولم تُؤدَّ', 'Instalments past their day and unpaid'],
  'dashboard.bal.since': ['depuis le', 'منذ', 'since'],
  'dashboard.bal.not_due': ['Rien en retard', 'لا شيء متأخر', 'Nothing late'],
  'dashboard.bal.collect': ['Encaisser', 'تحصيل', 'Collect'],
  'dashboard.bal.collect_file': ['Encaisser sur le dossier {ref}', 'تحصيل على الملف {ref}', 'Collect on file {ref}'],
  'dashboard.bal.empty': ['Aucun client ne doit d’argent', 'لا يوجد زبون عليه مبلغ', 'No customer owes anything'],
  'dashboard.bal.empty_hint': ['Les dossiers confirmés qui ne sont pas soldés apparaîtront ici.', 'ستظهر هنا الملفات المؤكدة التي لم تُسدَّد كاملة.', 'Confirmed files that are not fully paid will show here.'],
  'dashboard.bal.none_late': ['Aucun dossier en retard', 'لا يوجد ملف متأخر', 'No late file'],
  'dashboard.bal.no_match': ['Aucun dossier ne correspond', 'لا يوجد ملف مطابق', 'No file matches'],
  'dashboard.bal.sums': ['Totaux des soldes', 'مجاميع الأرصدة', 'Balance totals'],
  'dashboard.bal.ages': ['Ancienneté des soldes', 'أعمار الأرصدة', 'Ageing of the balances'],
  'dashboard.bal.ages_hint': ['Chaque solde est réparti sur les échéances du dossier, la plus ancienne d’abord.', 'يوزَّع كل رصيد على أقساط الملف، الأقدم أولًا.', 'Each balance is spread over the file’s instalments, oldest first.'],
  'dashboard.bal.age.not_due_minor': ['Non échu', 'لم يحن أجله', 'Not due'],
  'dashboard.bal.age.late_1_7_minor': ['1 à 7 jours', 'من 1 إلى 7 أيام', '1 to 7 days'],
  'dashboard.bal.age.late_8_30_minor': ['8 à 30 jours', 'من 8 إلى 30 يومًا', '8 to 30 days'],
  'dashboard.bal.age.late_31_60_minor': ['31 à 60 jours', 'من 31 إلى 60 يومًا', '31 to 60 days'],
  'dashboard.bal.age.late_over_60_minor': ['Plus de 60 jours', 'أكثر من 60 يومًا', 'Over 60 days'],

  'dashboard.days.today': ['Aujourd’hui', 'اليوم', 'Today'],
  'dashboard.dep.title': ['Départs à venir', 'الرحلات القادمة', 'Coming departures'],
  'dashboard.dep.subtitle': ['Les 60 prochains jours, places vendues et restantes.', 'الستون يومًا القادمة، المقاعد المبيعة والمتبقية.', 'The next 60 days, seats sold and left.'],
  'dashboard.dep.none': ['Aucun départ dans les 60 jours', 'لا توجد رحلة خلال 60 يومًا', 'No departure within 60 days'],
  'dashboard.dep.departure': ['Départ', 'الرحلة', 'Departure'],
  'dashboard.dep.leaves': ['Date', 'التاريخ', 'Date'],
  'dashboard.dep.in': ['Dans', 'بعد', 'In'],
  'dashboard.dep.taken': ['Places prises', 'المقاعد المحجوزة', 'Seats taken'],
  'dashboard.dep.left': ['Places restantes', 'المقاعد المتبقية', 'Seats left'],
  'dashboard.dep.no_capacity': ['Capacité non fixée', 'السعة غير محددة', 'No capacity set'],
  'dashboard.dep.full': ['Complet', 'مكتملة', 'Full'],
  'dashboard.dep.fill': ['Remplissage', 'نسبة الملء', 'Fill rate'],
  'dashboard.chq.title': ['Chèques et LCN à déposer', 'شيكات وكمبيالات للإيداع', 'Cheques and LCN to deposit'],
  'dashboard.chq.payer': ['Tireur', 'الساحب', 'Drawer'],
  'dashboard.chq.number': ['Banque et numéro', 'البنك والرقم', 'Bank and number'],
  'dashboard.chq.due': ['Échéance', 'تاريخ الاستحقاق', 'Due date'],
  'dashboard.opt.title': ['Options qui expirent', 'خيارات تنتهي', 'Options expiring'],
  'dashboard.opt.file': ['Dossier', 'الملف', 'File'],
  'dashboard.opt.customer': ['Client', 'الزبون', 'Customer'],
  'dashboard.opt.seats': ['Places tenues', 'المقاعد المحجوزة', 'Seats held'],
  'dashboard.opt.expires': ['Expire le', 'ينتهي في', 'Expires'],
  'dashboard.opt.seller': ['Vendeur', 'البائع', 'Seller'],
  'dashboard.pap.title': ['Papiers des départs proches', 'وثائق الرحلات القريبة', 'Papers of near departures'],
  'dashboard.pap.subtitle': ['Départs des 30 prochains jours à qui il manque quelque chose.', 'رحلات الثلاثين يومًا القادمة التي ينقصها شيء.', 'Departures of the next 30 days still missing something.'],
  'dashboard.pap.documents': ['Documents manquants', 'وثائق ناقصة', 'Missing documents'],
  'dashboard.pap.documents_value': ['{documents} ({travellers} voyageurs)', '{documents} ({travellers} مسافرين)', '{documents} ({travellers} travellers)'],
  'dashboard.pap.visas': ['Visas non déposés', 'تأشيرات غير مودعة', 'Visas not submitted'],
  'dashboard.pap.visa_deadline': ['Date limite visas', 'آخر أجل للتأشيرات', 'Visa deadline'],

  'error.already_open': ['La même tâche a été relevée de nouveau et est ouverte : traitez celle-là.', 'المهمة نفسها أُثيرت من جديد وهي مفتوحة: عالج تلك.', 'The same task was raised again and is open: handle that one.'],
  'error.assignee_inactive': ['Cet utilisateur n’a plus accès à l’application.', 'لم يعد لهذا المستخدم ولوج إلى التطبيق.', 'This user no longer has access.'],
  'error.snooze_in_past': ['Choisissez un moment à venir.', 'اختر وقتًا قادمًا.', 'Choose a moment in the future.'],
};

const COUNTED: Record<string, Counted> = {
  'dashboard.fig.receipts': { fr: ['{count} reçu', '{count} reçus'], ar: ['وصل واحد', 'وصلان', '{count} وصولات', '{count} وصلًا', '{count} وصل'], en: ['{count} receipt', '{count} receipts'] },
  'dashboard.fig.files_owing': { fr: ['{count} dossier', '{count} dossiers'], ar: ['ملف واحد', 'ملفان', '{count} ملفات', '{count} ملفًا', '{count} ملف'], en: ['{count} file', '{count} files'] },
  'dashboard.fig.files_late': { fr: ['{count} dossier en retard', '{count} dossiers en retard'], ar: ['ملف واحد متأخر', 'ملفان متأخران', '{count} ملفات متأخرة', '{count} ملفًا متأخرًا', '{count} ملف متأخر'], en: ['{count} file late', '{count} files late'] },
  'dashboard.fig.cash_movements': { fr: ['{count} mouvement', '{count} mouvements'], ar: ['حركة واحدة', 'حركتان', '{count} حركات', '{count} حركة', '{count} حركة'], en: ['{count} movement', '{count} movements'] },
  'dashboard.fig.seats_left': { fr: ['{count} place restante', '{count} places restantes'], ar: ['مقعد واحد متبقٍّ', 'مقعدان متبقيان', '{count} مقاعد متبقية', '{count} مقعدًا متبقيًا', '{count} مقعد متبقٍّ'], en: ['{count} seat left', '{count} seats left'] },
  'dashboard.fig.files_created': { fr: ['{count} créé', '{count} créés'], ar: ['أُنشئ ملف واحد', 'أُنشئ ملفان', 'أُنشئت {count} ملفات', 'أُنشئ {count} ملفًا', 'أُنشئ {count} ملف'], en: ['{count} created', '{count} created'] },
  'dashboard.fig.files_confirmed': { fr: ['{count} confirmé', '{count} confirmés'], ar: ['واحد مؤكد', 'اثنان مؤكدان', '{count} مؤكدة', '{count} مؤكدًا', '{count} مؤكد'], en: ['{count} confirmed', '{count} confirmed'] },
  'dashboard.todo.count': { fr: ['{count} tâche', '{count} tâches'], ar: ['مهمة واحدة', 'مهمتان', '{count} مهام', '{count} مهمة', '{count} مهمة'], en: ['{count} task', '{count} tasks'] },
  'dashboard.todo.more': { fr: ['Et {count} autre', 'Et {count} autres'], ar: ['وواحدة أخرى', 'واثنتان أخريان', 'و{count} أخرى', 'و{count} أخرى', 'و{count} أخرى'], en: ['And {count} more', 'And {count} more'] },
  'dashboard.days.in': { fr: ['{count} jour', '{count} jours'], ar: ['يوم واحد', 'يومان', '{count} أيام', '{count} يومًا', '{count} يوم'], en: ['{count} day', '{count} days'] },
  'dashboard.days.late': { fr: ['{count} jour de retard', '{count} jours de retard'], ar: ['متأخر بيوم', 'متأخر بيومين', 'متأخر بـ {count} أيام', 'متأخر بـ {count} يومًا', 'متأخر بـ {count} يوم'], en: ['{count} day late', '{count} days late'] },
  'dashboard.chq.subtitle': { fr: ['{count} à échéance dans les 7 jours ou passée', '{count} à échéance dans les 7 jours ou passée'], ar: ['واحد مستحق خلال 7 أيام أو فات أجله', 'اثنان مستحقان خلال 7 أيام أو فات أجلهما', '{count} مستحقة خلال 7 أيام أو فات أجلها', '{count} مستحقًا خلال 7 أيام أو فات أجله', '{count} مستحق خلال 7 أيام أو فات أجله'], en: ['{count} due within 7 days or past due', '{count} due within 7 days or past due'] },
  'dashboard.opt.subtitle': { fr: ['{count} option expire dans les 48 h', '{count} options expirent dans les 48 h'], ar: ['خيار واحد ينتهي خلال 48 ساعة', 'خياران ينتهيان خلال 48 ساعة', '{count} خيارات تنتهي خلال 48 ساعة', '{count} خيارًا ينتهي خلال 48 ساعة', '{count} خيار ينتهي خلال 48 ساعة'], en: ['{count} option expires within 48 h', '{count} options expire within 48 h'] },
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

export const DASHBOARD_DICTIONARY: Required<Dictionaries> = build();
