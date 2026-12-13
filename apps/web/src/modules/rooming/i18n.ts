// The rooming module's texts: French (the source), Arabic and English side by side, so a missing one is seen.
// Common words and the labels of closed lists (plan status, room tag, room size, fare type) come from the kit.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];
/** Counted forms. Arabic has its own for one, two, a few (3–10) and many (11–99). */
type Counted = { fr: [one: string, other: string]; ar: [one: string, two: string, few: string, many: string, other: string]; en: [one: string, other: string] };

const TEXTS: Record<string, Tri> = {
  'rooming.title': ['Rooming', 'توزيع الغرف', 'Rooming'],
  'rooming.title_of': ['Rooming · {code}', 'توزيع الغرف · {code}', 'Rooming · {code}'],
  'rooming.stays': ['Séjours hôtel', 'الإقامات الفندقية', 'Hotel stays'],
  'rooming.stay_tab': ['{seq}. {city}', '{seq}. {city}', '{seq}. {city}'],
  'rooming.no_hotel': ['Hôtel non choisi', 'لم يُحدَّد الفندق', 'No hotel chosen'],
  'rooming.no_stays': ['Ce départ n’a aucun séjour hôtel', 'لا توجد أي إقامة فندقية في هذه الرحلة', 'This departure has no hotel stay'],
  'rooming.no_stays_hint': ['Ajoutez les hôtels du départ : le rooming se prépare séjour par séjour.', 'أضف فنادق الرحلة: يُعَدّ توزيع الغرف إقامةً بإقامة.', 'Add the departure’s hotels: rooming is prepared stay by stay.'],
  'rooming.open_stays': ['Ouvrir les séjours', 'فتح الإقامات', 'Open the stays'],
  'rooming.departure_closed': ['Départ terminé ou annulé', 'رحلة منتهية أو ملغاة', 'Departure completed or cancelled'],
  'rooming.departure_closed_text': ['Le rooming de ce départ ne peut plus être modifié : il reste consultable et imprimable.', 'لم يعد من الممكن تعديل توزيع الغرف لهذه الرحلة، لكن يمكن الاطلاع عليه وطبعه.', 'The rooming of this departure can no longer be changed: it can still be read and printed.'],
  'rooming.check_in': ['Arrivée', 'الوصول', 'Check-in'],
  'rooming.check_out': ['Départ', 'المغادرة', 'Check-out'],
  'rooming.nights': ['Nuits', 'الليالي', 'Nights'],
  'rooming.meal_plan': ['Pension', 'نظام الإطعام', 'Board'],
  'rooming.tier': ['Formule', 'الصيغة', 'Package'],
  'rooming.all_tiers': ['Toutes les formules', 'كل الصيغ', 'All packages'],
  'rooming.travellers': ['Voyageurs à loger', 'المسافرون المطلوب إسكانهم', 'Travellers to room'],
  'rooming.version': ['Version {version}', 'النسخة {version}', 'Version {version}'],
  'rooming.print': ['Imprimer la liste', 'طباعة اللائحة', 'Print the list'],
  'rooming.print_version': ['Imprimer la v{version}', 'طباعة النسخة {version}', 'Print v{version}'],
  'rooming.csv': ['Télécharger (CSV)', 'تنزيل (CSV)', 'Download (CSV)'],
  'rooming.changed_title': ['La liste en vigueur ne correspond plus aux voyageurs', 'اللائحة المعتمدة لم تعد مطابقة للمسافرين', 'The list in force no longer matches the travellers'],
  'rooming.changed_text': [
    'Depuis la publication : {gone} voyageur(s) placé(s) ne voyagent plus, {missing} voyageur(s) n’ont pas de chambre, {beds} besoin(s) de lit ont changé. Préparez et publiez une nouvelle version.',
    'منذ النشر: {gone} مسافر(ين) موزَّع(ين) لم يعودوا مسافرين، و{missing} مسافر(ين) بدون غرفة، و{beds} تغيير(ات) في الحاجة إلى سرير. أعدّ نسخة جديدة وانشرها.',
    'Since publication: {gone} placed traveller(s) no longer travel, {missing} traveller(s) have no room, {beds} bed need(s) changed. Prepare and publish a new version.',
  ],

  // Plans and their steps
  'rooming.plan.none': ['Pas encore de rooming pour ce séjour', 'لا يوجد توزيع غرف لهذه الإقامة بعد', 'No rooming for this stay yet'],
  'rooming.plan.none_hint': ['Préparez un brouillon : vide, ou repris d’une version existante.', 'أعدّ مسودة: فارغة أو منسوخة من نسخة موجودة.', 'Prepare a draft: empty, or taken from an existing version.'],
  'rooming.plan.prepare': ['Préparer le rooming', 'إعداد توزيع الغرف', 'Prepare the rooming'],
  'rooming.plan.new_title': ['Nouveau brouillon', 'مسودة جديدة', 'New draft'],
  'rooming.plan.create': ['Créer le brouillon', 'إنشاء المسودة', 'Create the draft'],
  'rooming.plan.created': ['Brouillon v{version} créé', 'تم إنشاء المسودة {version}', 'Draft v{version} created'],
  'rooming.plan.copy_from': ['Partir de', 'الانطلاق من', 'Start from'],
  'rooming.plan.copy_hint': [
    'Les chambres et les placements des voyageurs encore logés sur ce séjour sont repris, avec les exceptions acceptées.',
    'تُنسخ الغرف وتوزيع المسافرين الذين ما زالوا ضمن هذه الإقامة، مع الاستثناءات المقبولة.',
    'Rooms and the placements of travellers still roomed on this stay are copied, with the accepted exceptions.',
  ],
  'rooming.plan.copy_none': ['Un plan vide', 'مخطط فارغ', 'An empty plan'],
  'rooming.plan.copy_option': ['{city} · v{version} ({status})', '{city} · النسخة {version} ({status})', '{city} · v{version} ({status})'],
  'rooming.plan.new_version': ['Nouvelle version', 'نسخة جديدة', 'New version'],
  'rooming.plan.publish': ['Publier', 'نشر', 'Publish'],
  'rooming.plan.publish_title': ['Publier la version {version} ?', 'نشر النسخة {version}؟', 'Publish version {version}?'],
  'rooming.plan.publish_text': ['La liste devient celle en vigueur et ne pourra plus être modifiée : une correction passera par une nouvelle version.', 'تصبح اللائحة هي المعتمدة ولن يمكن تعديلها: أي تصحيح يتم عبر نسخة جديدة.', 'The list becomes the one in force and can no longer be changed: a correction goes through a new version.'],
  'rooming.plan.publish_replaces': ['Elle remplacera la version {version} en vigueur. La liste ne pourra plus être modifiée ensuite.', 'ستعوّض النسخة {version} المعتمدة حاليًا، ولن يمكن تعديل اللائحة بعد ذلك.', 'It will replace version {version}, now in force. The list can no longer be changed afterwards.'],
  'rooming.plan.not_ready': ['Pas encore publiable : {unplaced} voyageur(s) sans chambre, {blocking} règle(s) bloquante(s) à résoudre ou à accepter.', 'غير قابل للنشر بعد: {unplaced} مسافر(ين) بدون غرفة و{blocking} قاعدة/قواعد مانعة يجب حلّها أو قبولها.', 'Not ready to publish: {unplaced} traveller(s) without a room, {blocking} blocking rule(s) to resolve or accept.'],
  'rooming.plan.mark_sent': ['Marquer envoyée à l’hôtel', 'تسجيل الإرسال إلى الفندق', 'Mark as sent to the hotel'],
  'rooming.plan.sent_title': ['Liste envoyée à {hotel} ?', 'هل أُرسلت اللائحة إلى {hotel}؟', 'List sent to {hotel}?'],
  'rooming.plan.sent_text': ['Enregistre que l’hôtel a reçu cette liste. Rien n’est envoyé d’ici : imprimez-la ou téléchargez-la pour l’envoyer.', 'يسجّل أن الفندق توصّل بهذه اللائحة. لا يُرسَل شيء من هنا: اطبعها أو نزّلها لإرسالها.', 'Records that the hotel received this list. Nothing is sent from here: print or download it to send it.'],
  'rooming.plan.lock': ['Verrouiller', 'قفل', 'Lock'],
  'rooming.plan.lock_title': ['Verrouiller la version {version} ?', 'قفل النسخة {version}؟', 'Lock version {version}?'],
  'rooming.plan.lock_text': ['Tant qu’elle est verrouillée, aucun nouveau brouillon ni aucune publication n’est possible pour ce séjour.', 'ما دامت مقفلة، لا يمكن إنشاء مسودة جديدة ولا نشر أي نسخة لهذه الإقامة.', 'While it is locked, no new draft and no publication is possible for this stay.'],
  'rooming.plan.locked_hint': ['Liste verrouillée : déverrouillez-la pour préparer une nouvelle version.', 'اللائحة مقفلة: افتحها لإعداد نسخة جديدة.', 'Locked list: unlock it to prepare a new version.'],
  'rooming.plan.unlock': ['Déverrouiller', 'فتح القفل', 'Unlock'],
  'rooming.plan.unlock_title': ['Déverrouiller la version {version} ?', 'فتح قفل النسخة {version}؟', 'Unlock version {version}?'],
  'rooming.plan.unlock_text': ['Un nouveau brouillon pourra être préparé et publié pour ce séjour.', 'سيصبح من الممكن إعداد مسودة جديدة ونشرها لهذه الإقامة.', 'A new draft can then be prepared and published for this stay.'],
  'rooming.plan.delete': ['Supprimer le brouillon', 'حذف المسودة', 'Delete the draft'],
  'rooming.plan.delete_title': ['Supprimer le brouillon v{version} ?', 'حذف المسودة {version}؟', 'Delete draft v{version}?'],
  'rooming.plan.delete_text': ['Ses chambres et ses placements sont perdus. Les versions publiées restent.', 'ستضيع غرفها وتوزيعاتها. تبقى النسخ المنشورة.', 'Its rooms and placements are lost. Published versions stay.'],
  'rooming.plan.live_meanwhile': ['La version {version} reste en vigueur jusqu’à la publication de ce brouillon.', 'تبقى النسخة {version} معتمدة إلى حين نشر هذه المسودة.', 'Version {version} stays in force until this draft is published.'],
  'rooming.plan.done.publish': ['Liste publiée', 'تم نشر اللائحة', 'List published'],
  'rooming.plan.done.send-to-hotel': ['Envoi à l’hôtel enregistré', 'تم تسجيل الإرسال إلى الفندق', 'Sending to the hotel recorded'],
  'rooming.plan.done.lock': ['Liste verrouillée', 'تم قفل اللائحة', 'List locked'],
  'rooming.plan.done.unlock': ['Liste déverrouillée', 'تم فتح قفل اللائحة', 'List unlocked'],
  'rooming.sync.action': ['Vérifier les changements des dossiers', 'التحقق من تغييرات الملفات', 'Check the files for changes'],
  'rooming.sync.none': ['Tout est à jour', 'كل شيء محيَّن', 'Everything is up to date'],
  'rooming.sync.changes': ['{removed} placement(s) retiré(s) des brouillons, {stale} liste(s) publiée(s) à refaire', 'تمت إزالة {removed} توزيع(ات) من المسودات، و{stale} لائحة/لوائح منشورة يجب إعادتها', '{removed} placement(s) removed from drafts, {stale} published list(s) to redo'],

  // Figures and inventory
  'rooming.fig.placed': ['Placés', 'الموزَّعون', 'Placed'],
  'rooming.fig.unplaced': ['À placer', 'في انتظار التوزيع', 'To place'],
  'rooming.fig.rooms': ['Chambres occupées', 'الغرف المشغولة', 'Rooms in use'],
  'rooming.fig.beds': ['Lits occupés', 'الأسرّة المشغولة', 'Beds in use'],
  'rooming.fig.blocking': ['Règles bloquantes', 'قواعد مانعة', 'Blocking rules'],
  'rooming.fig.warnings': ['Avertissements', 'تنبيهات', 'Warnings'],
  'rooming.fig.gone': ['Ne voyagent plus', 'لم يعودوا مسافرين', 'No longer travelling'],
  'rooming.inv.title': ['Chambres réservées à l’hôtel', 'الغرف المحجوزة بالفندق', 'Rooms held at the hotel'],
  'rooming.inv.subtitle': ['Par taille : sur le plan, occupées, et tenues pour ce séjour.', 'حسب الحجم: في المخطط، والمشغولة، والمحجوزة لهذه الإقامة.', 'By size: on the plan, in use, and held for this stay.'],
  'rooming.inv.size': ['Taille', 'الحجم', 'Size'],
  'rooming.inv.on_plan': ['Sur le plan', 'في المخطط', 'On the plan'],
  'rooming.inv.used': ['Occupées', 'مشغولة', 'In use'],
  'rooming.inv.held': ['Réservées', 'محجوزة', 'Held'],
  'rooming.inv.not_recorded': ['Non saisi', 'غير مُدخَل', 'Not recorded'],
  'rooming.inv.ok': ['Dans le contingent', 'ضمن الحصة', 'Within the allotment'],
  'rooming.inventory.accept': ['Accepter le dépassement du contingent', 'قبول تجاوز الحصة', 'Accept exceeding the allotment'],
  'rooming.inventory.accepted': ['Dépassement accepté par {name}', 'قَبِل {name} تجاوز الحصة', 'Exceeding accepted by {name}'],

  // The board
  'rooming.plan_rules': ['Règles du plan', 'قواعد المخطط', 'Plan rules'],
  'rooming.unplaced': ['À placer', 'في انتظار التوزيع', 'To place'],
  'rooming.unplaced_none': ['Tout le monde a une chambre.', 'لكل مسافر غرفة.', 'Everyone has a room.'],
  'rooming.no_rooms_hint': ['Ajoutez des chambres ou lancez la proposition automatique.', 'أضف غرفًا أو شغّل الاقتراح التلقائي.', 'Add rooms or run the automatic proposal.'],
  'rooming.share_group': ['groupe {group}', 'المجموعة {group}', 'group {group}'],
  'rooming.lead': ['responsable du dossier', 'مسؤول الملف', 'file lead'],
  'rooming.sex.M': ['Homme', 'رجل', 'Man'],
  'rooming.sex.F': ['Femme', 'امرأة', 'Woman'],
  'rooming.sex.unknown': ['Sexe non renseigné', 'الجنس غير محدد', 'Sex not recorded'],
  'rooming.bought': ['a acheté : {size}', 'اشترى: {size}', 'bought: {size}'],
  'rooming.relation': ['{relation} : {name}', '{relation}: {name}', '{relation}: {name}'],
  'rooming.gone': ['Ne voyage plus', 'لم يعد مسافرًا', 'No longer travelling'],
  'rooming.place_in': ['Placer {name} dans…', 'وضع {name} في…', 'Place {name} in…'],
  'rooming.person_actions': ['Actions pour {name}', 'إجراءات خاصة بـ {name}', 'Actions for {name}'],
  'rooming.room_actions': ['Actions de la chambre {label}', 'إجراءات الغرفة {label}', 'Actions for room {label}'],
  'rooming.room_name': ['Chambre {label}', 'الغرفة {label}', 'Room {label}'],
  'rooming.move_to': ['Déplacer vers', 'نقل إلى', 'Move to'],
  'rooming.take_out': ['Retirer de la chambre', 'إخراج من الغرفة', 'Take out of the room'],
  'rooming.placed': ['{name} placé(e) en {room}', 'تم وضع {name} في {room}', '{name} placed in {room}'],
  'rooming.placed_with_reason': ['{name} placé(e) en {room}, exception enregistrée', 'تم وضع {name} في {room} مع تسجيل الاستثناء', '{name} placed in {room}, exception recorded'],
  'rooming.unplaced_done': ['{name} n’a plus de chambre', 'لم تعد لـ {name} غرفة', '{name} no longer has a room'],
  'rooming.needs_override_right': ['Seul un utilisateur autorisé à accepter les exceptions peut le faire.', 'وحده مستخدم مخوَّل بقبول الاستثناءات يمكنه ذلك.', 'Only a user allowed to accept exceptions can do this.'],
  'rooming.room_empty': ['Chambre vide', 'غرفة فارغة', 'Empty room'],
  'rooming.room_empty_drop': ['Chambre vide : déposez quelqu’un ici ou utilisez « Placer dans… ».', 'غرفة فارغة: اسحب شخصًا إلى هنا أو استعمل «وضع في…».', 'Empty room: drop someone here or use “Place in…”.'],
  'rooming.hotel_room_no': ['N° hôtel {number}', 'رقم الفندق {number}', 'Hotel no. {number}'],
  'rooming.floor': ['Étage {floor}', 'الطابق {floor}', 'Floor {floor}'],
  'rooming.beds': ['{used} / {capacity} lits', '{used} / {capacity} أسرّة', '{used} / {capacity} beds'],
  'rooming.tag.auto': ['{tag} (selon les occupants)', '{tag} (حسب الشاغلين)', '{tag} (from the occupants)'],
  'rooming.tag.chosen': ['Réservée : {tag}', 'مخصّصة: {tag}', 'Reserved: {tag}'],
  'rooming.level.blocking': ['Bloquant :', 'مانع:', 'Blocking:'],
  'rooming.level.warning': ['Avertissement :', 'تنبيه:', 'Warning:'],
  'rooming.level.accepted': ['Accepté :', 'مقبول:', 'Accepted:'],
  'rooming.blocks_publish': ['(empêche la publication)', '(يمنع النشر)', '(prevents publishing)'],

  // The rules, in words
  'rooming.violation.over_capacity': ['Plus de voyageurs avec lit que de lits ({capacity}) : {names}.', 'عدد المسافرين الذين لهم سرير يفوق عدد الأسرّة ({capacity}): {names}.', 'More travellers with a bed than beds ({capacity}): {names}.'],
  'rooming.violation.traveller_gone': ['Ne voyage plus sur ce séjour : {names}. Publiez une nouvelle version.', 'لم يعد ضمن هذه الإقامة: {names}. انشر نسخة جديدة.', 'No longer travelling on this stay: {names}. Publish a new version.'],
  'rooming.violation.sex_unknown': ['Sexe non renseigné pour {names} : complétez la fiche de la personne.', 'الجنس غير محدد لـ {names}: أكمل بطاقة الشخص.', 'Sex not recorded for {names}: complete the person record.'],
  'rooming.violation.gender_tag': ['{names} ne peut pas occuper une chambre réservée « {tag} ».', 'لا يمكن لـ {names} شغل غرفة مخصّصة لـ«{tag}».', '{names} cannot be in a room reserved for “{tag}”.'],
  'rooming.violation.gender_tag_family': ['Une chambre famille ne reçoit qu’une famille : {names} n’en fait pas partie.', 'الغرفة العائلية لا تستقبل إلا عائلة واحدة: {names} ليس منها.', 'A family room takes one family: {names} is not part of it.'],
  'rooming.violation.mixed_sex': ['Des hommes et des femmes qui ne sont ni époux ni mahram partagent cette chambre : {names}.', 'رجال ونساء ليسوا أزواجًا ولا محارم يتقاسمون هذه الغرفة: {names}.', 'Men and women who are neither spouses nor mahram share this room: {names}.'],
  'rooming.violation.child_without_family': ['{names} n’a aucun adulte de sa famille dans cette chambre.', 'لا يوجد مع {names} أي بالغ من عائلته في هذه الغرفة.', '{names} has no adult of their family in this room.'],
  'rooming.violation.apart_request': ['{names} ont demandé à ne pas partager de chambre.', 'طلب {names} عدم تقاسم الغرفة.', '{names} asked not to share a room.'],
  'rooming.violation.occupancy_mismatch': ['{names} a acheté une chambre {bought} et se trouve dans une {size}.', 'اشترى {names} غرفة {bought} ويوجد في غرفة {size}.', '{names} bought a {bought} room and is in a {size}.'],
  'rooming.violation.together_request': ['{names} ont demandé à partager une chambre et sont séparés.', 'طلب {names} تقاسم غرفة لكنهم موزَّعون على غرف مختلفة.', '{names} asked to share a room and are apart.'],
  'rooming.violation.inventory_exceeded': ['{used} chambre(s) {size} occupée(s) pour {held} réservée(s) à l’hôtel.', '{used} غرفة {size} مشغولة مقابل {held} محجوزة بالفندق.', '{used} {size} room(s) in use for {held} held at the hotel.'],

  // Exceptions
  'rooming.reason': ['Motif', 'السبب', 'Reason'],
  'rooming.reason_hint': ['Gardé avec votre nom et l’heure, visible par l’équipe.', 'يُحفظ مع اسمك والوقت، ويطّلع عليه الفريق.', 'Kept with your name and the time, visible to the team.'],
  'rooming.reason_invalid': ['Écrivez un motif de 3 à 500 caractères.', 'اكتب سببًا من 3 إلى 500 حرف.', 'Write a reason of 3 to 500 characters.'],
  'rooming.override.place_title': ['Placer {name} en {room} malgré la règle ?', 'وضع {name} في {room} رغم القاعدة؟', 'Place {name} in {room} despite the rule?'],
  'rooming.override.place_text': ['Ce placement enfreint une règle que vous pouvez accepter en donnant un motif :', 'هذا التوزيع يخالف قاعدة يمكنك قبولها بذكر السبب:', 'This placement breaks a rule you may accept by giving a reason:'],
  'rooming.override.place_confirm': ['Placer avec ce motif', 'الوضع مع هذا السبب', 'Place with this reason'],
  'rooming.override.title': ['Accepter l’exception pour {name}', 'قبول الاستثناء لـ {name}', 'Accept the exception for {name}'],
  'rooming.override.action': ['Accepter une exception…', 'قبول استثناء…', 'Accept an exception…'],
  'rooming.override.confirm': ['Accepter', 'قبول', 'Accept'],
  'rooming.override.recorded': ['Exception enregistrée', 'تم تسجيل الاستثناء', 'Exception recorded'],
  'rooming.override.by': ['Exception acceptée par {name} :', 'استثناء قبله {name}:', 'Exception accepted by {name}:'],
  'rooming.override.withdraw': ['Retirer l’exception', 'سحب الاستثناء', 'Withdraw the exception'],
  'rooming.override.withdraw_title': ['Retirer l’exception de {name} ?', 'سحب استثناء {name}؟', 'Withdraw the exception of {name}?'],
  'rooming.override.withdraw_text': ['La règle redevient bloquante tant que la chambre n’est pas corrigée.', 'تعود القاعدة مانعة ما لم تُصحَّح الغرفة.', 'The rule blocks again until the room is corrected.'],
  'rooming.override.withdrawn': ['Exception retirée', 'تم سحب الاستثناء', 'Exception withdrawn'],

  // Rooms
  'rooming.rooms.none': ['Aucune chambre sur ce plan pour l’instant.', 'لا توجد أي غرفة في هذا المخطط حاليًا.', 'No room on this plan yet.'],
  'rooming.rooms.add': ['Ajouter des chambres', 'إضافة غرف', 'Add rooms'],
  'rooming.rooms.add_submit': ['Ajouter', 'إضافة', 'Add'],
  'rooming.rooms.size': ['Taille', 'الحجم', 'Size'],
  'rooming.rooms.count': ['Nombre', 'العدد', 'Number'],
  'rooming.rooms.count_invalid': ['Entre 1 et 60 chambres.', 'من 1 إلى 60 غرفة.', 'Between 1 and 60 rooms.'],
  'rooming.rooms.label': ['Nom de la chambre', 'اسم الغرفة', 'Room name'],
  'rooming.rooms.label_hint': ['Vide : numérotées DBL-01, DBL-02…', 'فارغ: ترقيم تلقائي DBL-01 وDBL-02…', 'Empty: numbered DBL-01, DBL-02…'],
  'rooming.rooms.label_invalid': ['De 1 à 40 caractères.', 'من 1 إلى 40 حرفًا.', '1 to 40 characters.'],
  'rooming.rooms.tag': ['Réservée à', 'مخصّصة لـ', 'Reserved for'],
  'rooming.rooms.tag_hint': ['Un choix limite qui peut y entrer. Sans choix, l’étiquette suit les occupants.', 'الاختيار يحدّ ممن يمكنه الدخول. بدونه يتبع الوسم الشاغلين.', 'A choice limits who may enter. Without one, the tag follows the occupants.'],
  'rooming.rooms.tag_auto': ['Selon les occupants', 'حسب الشاغلين', 'From the occupants'],
  'rooming.rooms.hotel_room_no': ['N° de chambre à l’hôtel', 'رقم الغرفة بالفندق', 'Hotel room number'],
  'rooming.rooms.floor': ['Étage', 'الطابق', 'Floor'],
  'rooming.rooms.edit_title': ['Chambre {label}', 'الغرفة {label}', 'Room {label}'],
  'rooming.rooms.frozen_hint': ['Chambre figée : sa taille et son étiquette ne changent pas.', 'غرفة مثبّتة: لا يتغير حجمها ولا وسمها.', 'Frozen room: its size and tag do not change.'],
  'rooming.rooms.frozen': ['Figée', 'مثبّتة', 'Frozen'],
  'rooming.rooms.freeze': ['Figer (la proposition automatique n’y touche plus)', 'تثبيت (لا يمسّها الاقتراح التلقائي)', 'Freeze (the automatic proposal leaves it alone)'],
  'rooming.rooms.unfreeze': ['Ne plus figer', 'إلغاء التثبيت', 'Unfreeze'],
  'rooming.rooms.frozen_done': ['Chambre {label} figée', 'تم تثبيت الغرفة {label}', 'Room {label} frozen'],
  'rooming.rooms.unfrozen': ['Chambre {label} libérée', 'تم إلغاء تثبيت الغرفة {label}', 'Room {label} unfrozen'],
  'rooming.rooms.delete_title': ['Supprimer la chambre {label} ?', 'حذف الغرفة {label}؟', 'Delete room {label}?'],
  'rooming.rooms.auto_made': ['Proposée', 'مقترحة', 'Proposed'],

  // Automatic proposal
  'rooming.auto.title': ['Proposition automatique', 'اقتراح تلقائي', 'Automatic proposal'],
  'rooming.auto.unplaced': ['Placer les voyageurs restants', 'توزيع المسافرين المتبقين', 'Place the remaining travellers'],
  'rooming.auto.all': ['Tout refaire', 'إعادة التوزيع كاملًا', 'Redo everything'],
  'rooming.auto.all_title': ['Refaire tout le rooming ?', 'إعادة توزيع الغرف كاملًا؟', 'Redo the whole rooming?'],
  'rooming.auto.all_text': [
    'Tous les placements des chambres non figées sont retirés, avec leurs exceptions, et les chambres d’une proposition précédente supprimées. Les chambres figées restent telles quelles.',
    'تُزال كل التوزيعات في الغرف غير المثبّتة مع استثناءاتها، وتُحذف غرف الاقتراح السابق. تبقى الغرف المثبّتة كما هي.',
    'Every placement in rooms that are not frozen is removed, with its exceptions, and the rooms of an earlier proposal are deleted. Frozen rooms stay as they are.',
  ],
  'rooming.auto.all_confirm': ['Tout refaire', 'إعادة التوزيع', 'Redo everything'],
  'rooming.auto.done': ['Proposition faite : {placed} placé(s), {rooms} chambre(s) créée(s)', 'تم الاقتراح: {placed} موزَّع(ين) و{rooms} غرفة/غرف جديدة', 'Proposal made: {placed} placed, {rooms} room(s) created'],
  'rooming.auto.summary': ['{placed} voyageur(s) placé(s), {rooms} chambre(s) créée(s)', 'تم توزيع {placed} مسافر(ين) وإنشاء {rooms} غرفة/غرف', '{placed} traveller(s) placed, {rooms} room(s) created'],
  'rooming.auto.everyone': ['Tout le monde a été placé sans enfreindre de règle.', 'تم توزيع الجميع دون مخالفة أي قاعدة.', 'Everyone was placed without breaking a rule.'],
  'rooming.auto.left_out': ['Restent à placer à la main :', 'يبقى توزيعهم يدويًا:', 'Still to place by hand:'],
  'rooming.auto.code.sex_unknown': ['sexe non renseigné', 'الجنس غير محدد', 'sex not recorded'],
  'rooming.auto.code.child_without_family': ['aucun adulte de sa famille dans le groupe', 'لا يوجد بالغ من عائلته في المجموعة', 'no adult of their family in the group'],
  'rooming.auto.code.mixed_group': ['groupe d’hommes et de femmes qui ne sont ni époux ni mahram', 'مجموعة من الرجال والنساء ليسوا أزواجًا ولا محارم', 'group of men and women who are neither spouses nor mahram'],
  'rooming.auto.code.no_room_fits': ['aucune chambre ne convient', 'لا توجد غرفة مناسبة', 'no room fits'],

  // Versions
  'rooming.versions.title': ['Versions', 'النسخ', 'Versions'],
  'rooming.versions.version': ['Version', 'النسخة', 'Version'],
  'rooming.versions.published_at': ['Publiée le', 'تاريخ النشر', 'Published on'],
  'rooming.versions.sent_at': ['Envoyée le', 'تاريخ الإرسال', 'Sent on'],

  // Wishes
  'rooming.wish.title': ['Souhaits des voyageurs', 'رغبات المسافرين', 'Travellers’ wishes'],
  'rooming.wish.subtitle': ['Valables pour tous les séjours du départ.', 'سارية على كل إقامات الرحلة.', 'Valid for every stay of the departure.'],
  'rooming.wish.none': ['Aucun souhait enregistré', 'لا توجد رغبات مسجلة', 'No wish recorded'],
  'rooming.wish.kind': ['Souhait', 'الرغبة', 'Wish'],
  'rooming.wish.together': ['Ensemble', 'معًا', 'Together'],
  'rooming.wish.apart': ['Séparés', 'منفصلين', 'Apart'],
  'rooming.wish.first': ['Voyageur', 'المسافر', 'Traveller'],
  'rooming.wish.second': ['Avec', 'مع', 'With'],
  'rooming.wish.add': ['Nouveau souhait', 'رغبة جديدة', 'New wish'],
  'rooming.wish.add_submit': ['Enregistrer le souhait', 'تسجيل الرغبة', 'Record the wish'],
  'rooming.wish.added': ['Souhait enregistré', 'تم تسجيل الرغبة', 'Wish recorded'],
  'rooming.wish.remove': ['Supprimer le souhait de {a} et {b}', 'حذف رغبة {a} و{b}', 'Delete the wish of {a} and {b}'],
  'rooming.wish.same': ['Choisissez deux voyageurs différents.', 'اختر مسافرَين مختلفَين.', 'Choose two different travellers.'],
  'rooming.wish.note_long': ['2000 caractères au plus.', '2000 حرف على الأكثر.', '2000 characters at most.'],
  'rooming.wish.needs_plan': ['Préparez le rooming d’un séjour pour choisir les voyageurs d’un souhait.', 'أعدّ توزيع غرف إحدى الإقامات لاختيار مسافري الرغبة.', 'Prepare the rooming of a stay to choose the travellers of a wish.'],

  // The printed list
  'rooming.print.title': ['Liste des chambres', 'لائحة الغرف', 'Rooming list'],
  'rooming.print.title_of': ['Liste des chambres {code} · {city}', 'لائحة الغرف {code} · {city}', 'Rooming list {code} · {city}'],
  'rooming.print.published_on': ['publiée le', 'نُشرت بتاريخ', 'published on'],
  'rooming.print.draft': ['Brouillon', 'مسودة', 'Draft'],
  'rooming.print.superseded': ['Version remplacée', 'نسخة معوَّضة', 'Superseded version'],
  'rooming.print.not_official': ['Ce n’est pas la liste en vigueur : ne l’envoyez pas à l’hôtel.', 'هذه ليست اللائحة المعتمدة: لا ترسلها إلى الفندق.', 'This is not the list in force: do not send it to the hotel.'],
  'rooming.print.empty': ['Personne n’est placé sur cette version.', 'لا أحد موزَّع في هذه النسخة.', 'Nobody is placed on this version.'],
  'rooming.print.room': ['Chambre', 'الغرفة', 'Room'],
  'rooming.print.type': ['Type', 'النوع', 'Type'],
  'rooming.print.name': ['Nom', 'الاسم', 'Name'],
  'rooming.print.name_ar': ['Nom (arabe)', 'الاسم بالعربية', 'Name (Arabic)'],
  'rooming.print.sex': ['Sexe', 'الجنس', 'Sex'],
  'rooming.print.birth_date': ['Naissance', 'تاريخ الازدياد', 'Born'],
  'rooming.print.nationality': ['Nationalité', 'الجنسية', 'Nationality'],
  'rooming.print.passport': ['Passeport', 'جواز السفر', 'Passport'],
  'rooming.print.bed': ['Lit', 'سرير', 'Bed'],
  'rooming.print.no_bed': ['Sans lit', 'بدون سرير', 'No bed'],
  'rooming.print.file': ['Dossier', 'الملف', 'File'],
  'rooming.print.totals': [
    'Total : {rooms} chambre(s), {travellers} voyageur(s), {beds} lit(s) · {men} homme(s), {women} femme(s)',
    'المجموع: {rooms} غرفة/غرف، {travellers} مسافر(ين)، {beds} سرير/أسرّة · {men} رجل/رجال، {women} امرأة/نساء',
    'Total: {rooms} room(s), {travellers} traveller(s), {beds} bed(s) · {men} men, {women} women',
  ],

  // The server's refusals (rule codes of apps/server/src/modules/rooming)
  'error.departure_locked': ['Ce départ est terminé ou annulé : son rooming ne change plus.', 'هذه الرحلة منتهية أو ملغاة: لم يعد توزيع غرفها يتغير.', 'This departure is completed or cancelled: its rooming no longer changes.'],
  'error.plan_not_editable': ['Seul un brouillon se modifie : préparez une nouvelle version.', 'لا تُعدَّل إلا المسودة: أعدّ نسخة جديدة.', 'Only a draft can be changed: prepare a new version.'],
  'error.draft_exists': ['Ce séjour a déjà un brouillon (v{version}) : travaillez dessus ou supprimez-le.', 'لهذه الإقامة مسودة من قبل (النسخة {version}): اشتغل عليها أو احذفها.', 'This stay already has a draft (v{version}): work on it or delete it.'],
  'error.plan_locked': ['La liste de ce séjour est verrouillée : déverrouillez-la d’abord.', 'لائحة هذه الإقامة مقفلة: افتح قفلها أولًا.', 'The list of this stay is locked: unlock it first.'],
  'error.plan_not_ready': ['Pas encore publiable : placez tout le monde et résolvez ou acceptez les règles bloquantes.', 'غير قابل للنشر بعد: وزّع الجميع وحُلّ القواعد المانعة أو اقبلها.', 'Not ready to publish: place everyone and resolve or accept the blocking rules.'],
  'error.nothing_to_override': ['Il n’y a rien à accepter ici.', 'لا يوجد ما يُقبَل هنا.', 'There is nothing to accept here.'],
  'error.label_taken': ['Une autre chambre du plan porte déjà ce nom.', 'غرفة أخرى في المخطط تحمل هذا الاسم.', 'Another room of the plan already has this name.'],
  'error.room_frozen': ['Cette chambre est figée : ne plus la figer avant de la changer.', 'هذه الغرفة مثبّتة: ألغِ تثبيتها قبل تغييرها.', 'This room is frozen: unfreeze it before changing it.'],
  'error.room_not_empty': ['Cette chambre n’est pas vide : retirez d’abord ses occupants.', 'هذه الغرفة ليست فارغة: أخرج شاغليها أولًا.', 'This room is not empty: take its occupants out first.'],
  'error.already_placed': ['Ce voyageur a déjà une chambre sur ce plan.', 'لهذا المسافر غرفة في هذا المخطط.', 'This traveller already has a room on this plan.'],
  'error.not_placed': ['Ce voyageur n’a pas de chambre sur ce plan.', 'ليس لهذا المسافر غرفة في هذا المخطط.', 'This traveller has no room on this plan.'],
  'error.same_room': ['Ces deux voyageurs sont déjà dans la même chambre.', 'هذان المسافران في الغرفة نفسها.', 'These two travellers are already in the same room.'],
  'error.traveller_not_eligible': ['Ce voyageur n’est pas logé sur ce séjour (annulé, dossier non confirmé ou autre formule).', 'هذا المسافر غير معني بهذه الإقامة (ملغى أو ملف غير مؤكد أو صيغة أخرى).', 'This traveller is not roomed on this stay (cancelled, file not confirmed or another package).'],
  'error.same_traveller': ['Choisissez deux voyageurs différents.', 'اختر مسافرَين مختلفَين.', 'Choose two different travellers.'],
  'error.duplicate_request': ['Ces deux voyageurs ont déjà un souhait enregistré.', 'لهذين المسافرَين رغبة مسجلة من قبل.', 'These two travellers already have a recorded wish.'],
  'error.over_capacity': ['Plus de lits occupés que la chambre n’en a.', 'عدد الأسرّة المشغولة يفوق ما في الغرفة.', 'More beds in use than the room has.'],
  'error.sex_unknown': ['Le sexe de ce voyageur n’est pas renseigné : complétez sa fiche.', 'جنس هذا المسافر غير محدد: أكمل بطاقته.', 'This traveller’s sex is not recorded: complete their record.'],
  'error.gender_tag': ['Les occupants ne correspondent pas à la réservation de la chambre (hommes, femmes ou famille).', 'الشاغلون لا يطابقون تخصيص الغرفة (رجال أو نساء أو عائلة).', 'The occupants do not match what the room is reserved for (men, women or family).'],
  'error.mixed_sex': ['Des hommes et des femmes qui ne sont ni époux ni mahram partageraient cette chambre.', 'سيتقاسم هذه الغرفة رجال ونساء ليسوا أزواجًا ولا محارم.', 'Men and women who are neither spouses nor mahram would share this room.'],
  'error.child_without_family': ['Cet enfant n’aurait aucun adulte de sa famille dans la chambre.', 'لن يكون مع هذا الطفل أي بالغ من عائلته في الغرفة.', 'This child would have no adult of their family in the room.'],
  'error.apart_request': ['Ces voyageurs ont demandé à ne pas partager de chambre.', 'طلب هؤلاء المسافرون عدم تقاسم الغرفة.', 'These travellers asked not to share a room.'],
};

/** Only under this module's name: the kit words the general code for every other screen. */
const RULES_ONLY: Record<string, Tri> = {
  'rooming.rule.bad_status': ['Impossible dans l’état actuel de la liste ({status}).', 'غير ممكن في الحالة الحالية للائحة ({status}).', 'Not possible in the list’s current state ({status}).'],
};

const COUNTED: Record<string, Counted> = {
  'rooming.age': { fr: ['{count} an', '{count} ans'], ar: ['سنة واحدة', 'سنتان', '{count} سنوات', '{count} سنة', '{count} سنة'], en: ['{count} year', '{count} years'] },
  'rooming.nights_count': { fr: ['{count} nuit', '{count} nuits'], ar: ['ليلة واحدة', 'ليلتان', '{count} ليالٍ', '{count} ليلة', '{count} ليلة'], en: ['{count} night', '{count} nights'] },
  'rooming.place_option': {
    fr: ['{label} · {count} lit libre {tag}', '{label} · {count} lits libres {tag}'],
    ar: ['{label} · سرير واحد شاغر {tag}', '{label} · سريران شاغران {tag}', '{label} · {count} أسرّة شاغرة {tag}', '{label} · {count} سريرًا شاغرًا {tag}', '{label} · {count} سرير شاغر {tag}'],
    en: ['{label} · {count} free bed {tag}', '{label} · {count} free beds {tag}'],
  },
  'rooming.rooms.added': { fr: ['{count} chambre ajoutée', '{count} chambres ajoutées'], ar: ['تمت إضافة غرفة واحدة', 'تمت إضافة غرفتين', 'تمت إضافة {count} غرف', 'تمت إضافة {count} غرفة', 'تمت إضافة {count} غرفة'], en: ['{count} room added', '{count} rooms added'] },
  'rooming.inv.over': { fr: ['{count} de trop', '{count} de trop'], ar: ['زائدة بواحدة', 'زائدة باثنتين', 'زائدة بـ {count}', 'زائدة بـ {count}', 'زائدة بـ {count}'], en: ['{count} too many', '{count} too many'] },
  'rooming.violation.underfilled': { fr: ['{count} lit libre', '{count} lits libres'], ar: ['سرير واحد شاغر', 'سريران شاغران', '{count} أسرّة شاغرة', '{count} سريرًا شاغرًا', '{count} سرير شاغر'], en: ['{count} free bed', '{count} free beds'] },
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
    // `error.<code>` keys are shared by every module, and another module may word the same code for its own records.
    // The twin under this module's name is what the rooming screens read.
    if (key.startsWith('error.')) put(`rooming.rule.${key.slice('error.'.length)}`, tri);
  }
  for (const [key, tri] of Object.entries(RULES_ONLY)) put(key, tri);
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

export const ROOMING_DICTIONARY: Required<Dictionaries> = build();
