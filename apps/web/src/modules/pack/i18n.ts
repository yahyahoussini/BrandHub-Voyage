// The pilgrim's pack texts: French (the source), Arabic and English side by side, so a missing one is seen.
// Staff roles reuse the departures module's labels (departures.staff.role.<role>); common words come from the kit.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];

const TEXTS: Record<string, Tri> = {
  'pack.title': ['Pack du pèlerin', 'حقيبة المعتمر', 'Pilgrim’s pack'],
  'pack.title_of': ['Pack du pèlerin · {code}', 'حقيبة المعتمر · {code}', 'Pilgrim’s pack · {code}'],
  'pack.intro': [
    'Badges, étiquettes bagages et livret jour par jour du départ. Préparez les groupes et le programme, puis émettez un pack numéroté : il fige ce qu’il imprime.',
    'شارات وبطاقات الأمتعة وكتيّب الرحلة يومًا بيوم. أعدّ المجموعات والبرنامج، ثم أصدر حقيبة مرقّمة تثبّت ما تطبعه.',
    'Badges, luggage tags and the day-by-day booklet of the departure. Prepare the groups and the programme, then issue a numbered pack: it freezes what it prints.',
  ],
  'pack.link': ['Pack du pèlerin', 'حقيبة المعتمر', 'Pilgrim’s pack'],
  'pack.locked_title': ['Départ terminé ou annulé', 'رحلة منتهية أو ملغاة', 'Departure completed or cancelled'],
  'pack.locked_text': [
    'Les groupes et le programme ne peuvent plus être modifiés et aucun nouveau pack ne peut être émis. Les packs déjà émis restent imprimables.',
    'لم يعد ممكنًا تعديل المجموعات والبرنامج ولا إصدار حقيبة جديدة. تبقى الحقائب الصادرة قابلة للطباعة.',
    'Groups and programme can no longer be changed and no new pack can be issued. Packs already issued can still be printed.',
  ],
  'pack.failed': ['Le pack n’a pas pu être chargé', 'تعذّر تحميل الحقيبة', 'The pack could not be loaded'],
  'pack.back': ['Retour au départ', 'العودة إلى الرحلة', 'Back to the departure'],

  // Readiness
  'pack.warnings.title': ['À vérifier avant d’imprimer', 'للتحقق قبل الطباعة', 'To check before printing'],
  'pack.warnings.none': ['Tout est prêt pour imprimer le pack.', 'كل شيء جاهز لطباعة الحقيبة.', 'Everything is ready to print the pack.'],
  'pack.warnings.hint': [
    'Rien de cela n’empêche l’émission : vous pourrez émettre un nouveau pack quand les éléments manquants seront arrivés.',
    'لا شيء من ذلك يمنع الإصدار: يمكنك إصدار حقيبة جديدة عند وصول ما ينقص.',
    'None of this stops the issue: you can issue a new pack when what is missing arrives.',
  ],
  'pack.warning.no_travellers': ['Aucun voyageur sur ce départ', 'لا يوجد أي مسافر في هذه الرحلة', 'No traveller on this departure'],
  'pack.warning.missing_photos': ['Voyageurs sans photo : {count}', 'مسافرون بدون صورة: {count}', 'Travellers without a photo: {count}'],
  'pack.warning.travellers_without_group': ['Voyageurs sans groupe : {count}', 'مسافرون بدون مجموعة: {count}', 'Travellers without a group: {count}'],
  'pack.warning.no_guide': ['Aucun chef de groupe, mourchid ou guide sur le départ', 'لا يوجد رئيس مجموعة أو مرشد أو دليل في الرحلة', 'No group leader, mourchid or guide on the departure'],
  'pack.warning.guide_without_phone': ['Encadrants sans téléphone : {count}', 'مؤطّرون بدون هاتف: {count}', 'Leaders without a phone: {count}'],
  'pack.warning.no_hotels': ['Aucun hôtel sur le départ', 'لا يوجد أي فندق في الرحلة', 'No hotel on the departure'],
  'pack.warning.hotel_without_address': ['Séjours sans hôtel ou sans adresse : {count}', 'إقامات بدون فندق أو بدون عنوان: {count}', 'Stays without a hotel or an address: {count}'],
  'pack.warning.no_programme': ['Le programme jour par jour est vide', 'البرنامج اليومي فارغ', 'The day-by-day programme is empty'],
  'pack.warning.days_outside_trip': ['Jours du programme après le retour : {count}', 'أيام في البرنامج بعد العودة: {count}', 'Programme days after the return: {count}'],
  'pack.warning.no_agency_phone': ['L’agence n’a pas de téléphone dans ses paramètres', 'لا يوجد هاتف للوكالة في الإعدادات', 'The agency has no phone in its settings'],
  'pack.warning.no_emergency_phone': ['Pas de numéro d’urgence dans les paramètres du pack', 'لا يوجد رقم طوارئ في إعدادات الحقيبة', 'No emergency number in the pack settings'],

  // Staff roles, as printed
  'pack.role.group_leader': ['Chef de groupe', 'رئيس المجموعة', 'Group leader'],
  'pack.role.mourchid': ['Mourchid', 'المرشد الديني', 'Mourchid'],
  'pack.role.guide': ['Guide', 'مرشد', 'Guide'],
  'pack.role.doctor': ['Médecin', 'طبيب', 'Doctor'],
  'pack.role.assistant': ['Assistant', 'مساعد', 'Assistant'],

  // Groups
  'pack.groups.title': ['Groupes', 'المجموعات', 'Groups'],
  'pack.groups.intro': ['Chaque groupe a son guide : son nom et son téléphone vont sur le badge de ses voyageurs.', 'لكل مجموعة دليلها: يُطبع اسمه وهاتفه على شارة مسافريها.', 'Each group has its guide: their name and phone go on the badges of its travellers.'],
  'pack.groups.add': ['Ajouter un groupe', 'إضافة مجموعة', 'Add a group'],
  'pack.groups.edit': ['Modifier le groupe', 'تعديل المجموعة', 'Edit the group'],
  'pack.groups.edit_one': ['Modifier {name}', 'تعديل {name}', 'Edit {name}'],
  'pack.groups.delete_one': ['Supprimer {name}', 'حذف {name}', 'Delete {name}'],
  'pack.groups.delete_title': ['Supprimer le groupe {name} ?', 'حذف المجموعة {name}؟', 'Delete the group {name}?'],
  'pack.groups.delete_message': ['Ses voyageurs restent sur le départ, sans groupe.', 'يبقى مسافروها في الرحلة بدون مجموعة.', 'Its travellers stay on the departure, without a group.'],
  'pack.groups.deleted': ['Groupe supprimé ; voyageurs sans groupe : {count}', 'حُذفت المجموعة؛ مسافرون بدون مجموعة: {count}', 'Group deleted; travellers left without a group: {count}'],
  'pack.groups.empty': ['Aucun groupe', 'لا توجد مجموعات', 'No groups'],
  'pack.groups.empty_hint': ['Sans groupe, chaque badge nomme le premier encadrant du départ.', 'بدون مجموعات، تحمل كل شارة اسم أول مؤطّر في الرحلة.', 'Without groups, each badge names the departure’s first leader.'],
  'pack.groups.name': ['Nom du groupe', 'اسم المجموعة', 'Group name'],
  'pack.groups.name_ar': ['Nom en arabe', 'الاسم بالعربية', 'Name in Arabic'],
  'pack.groups.guide': ['Guide du groupe', 'دليل المجموعة', 'Group guide'],
  'pack.groups.guide_none': ['Aucun (premier encadrant du départ)', 'لا أحد (أول مؤطّر في الرحلة)', 'None (the departure’s first leader)'],
  'pack.groups.guide_hint': ['Choisi parmi l’équipe du départ ; le téléphone imprimé est celui saisi sur son affectation.', 'يُختار من فريق الرحلة؛ والهاتف المطبوع هو المسجّل في تكليفه.', 'Picked from the departure’s staff; the phone printed is the one typed on their assignment.'],
  'pack.groups.travellers': ['Voyageurs', 'المسافرون', 'Travellers'],
  'pack.groups.no_guide': ['Pas de guide', 'بدون دليل', 'No guide'],
  'pack.groups.unnamed_staff': ['Sans nom', 'بدون اسم', 'No name'],

  // Travellers
  'pack.travellers.title': ['Voyageurs', 'المسافرون', 'Travellers'],
  'pack.travellers.empty': ['Aucun voyageur sur ce départ', 'لا يوجد أي مسافر في هذه الرحلة', 'No traveller on this departure'],
  'pack.travellers.select_all': ['Tout sélectionner', 'تحديد الكل', 'Select all'],
  'pack.travellers.select_one': ['Sélectionner {name}', 'تحديد {name}', 'Select {name}'],
  'pack.travellers.selected': ['Sélectionnés : {count}', 'المحدَّدون: {count}', 'Selected: {count}'],
  'pack.travellers.move_to': ['Mettre dans', 'نقل إلى', 'Move to'],
  'pack.travellers.choose_group': ['Choisir un groupe…', 'اختر مجموعة…', 'Choose a group…'],
  'pack.travellers.move': ['Mettre dans le groupe', 'نقل إلى المجموعة', 'Move to the group'],
  'pack.travellers.release': ['Retirer du groupe', 'إخراج من المجموعة', 'Take out of the group'],
  'pack.travellers.moved': ['Voyageurs changés de groupe : {count}', 'مسافرون غيّروا المجموعة: {count}', 'Travellers moved: {count}'],
  'pack.travellers.name': ['Voyageur', 'المسافر', 'Traveller'],
  'pack.travellers.name_ar': ['Nom en arabe', 'الاسم بالعربية', 'Name in Arabic'],
  'pack.travellers.booking': ['Dossier', 'الملف', 'Booking'],
  'pack.travellers.tier': ['Formule', 'الصيغة', 'Package'],
  'pack.travellers.group': ['Groupe', 'المجموعة', 'Group'],
  'pack.travellers.photo': ['Photo', 'الصورة', 'Photo'],
  'pack.travellers.photo_yes': ['Oui', 'نعم', 'Yes'],
  'pack.travellers.photo_no': ['Manquante', 'ناقصة', 'Missing'],
  'pack.travellers.no_group': ['Sans groupe', 'بدون مجموعة', 'No group'],

  // Programme
  'pack.days.title': ['Programme jour par jour', 'البرنامج يومًا بيوم', 'Day-by-day programme'],
  'pack.days.intro': ['Le jour 1 est le jour du départ. Le livret imprime chaque jour avec sa date.', 'اليوم 1 هو يوم السفر. يطبع الكتيّب كل يوم بتاريخه.', 'Day 1 is the departure day. The booklet prints each day with its date.'],
  'pack.days.add': ['Ajouter un jour', 'إضافة يوم', 'Add a day'],
  'pack.days.edit': ['Modifier le jour', 'تعديل اليوم', 'Edit the day'],
  'pack.days.edit_one': ['Modifier le jour {day}', 'تعديل اليوم {day}', 'Edit day {day}'],
  'pack.days.delete_one': ['Supprimer le jour {day}', 'حذف اليوم {day}', 'Delete day {day}'],
  'pack.days.delete_title': ['Supprimer le jour {day} ?', 'حذف اليوم {day}؟', 'Delete day {day}?'],
  'pack.days.delete_message': ['Il disparaît du livret des prochains packs ; les packs déjà émis ne changent pas.', 'يختفي من كتيّب الحقائب القادمة؛ ولا تتغير الحقائب الصادرة.', 'It leaves the booklet of the next packs; packs already issued do not change.'],
  'pack.days.empty': ['Programme vide', 'البرنامج فارغ', 'Empty programme'],
  'pack.days.empty_hint': ['Ajoutez les jours : arrivée, visites, ziyarates, retour.', 'أضف الأيام: الوصول، الزيارات، العودة.', 'Add the days: arrival, visits, ziyarat, return.'],
  'pack.days.day_no': ['Jour', 'اليوم', 'Day'],
  'pack.days.day_n': ['Jour {day}', 'اليوم {day}', 'Day {day}'],
  'pack.days.date': ['Date', 'التاريخ', 'Date'],
  'pack.days.city': ['Ville', 'المدينة', 'City'],
  'pack.days.title_fr': ['Titre', 'العنوان', 'Title'],
  'pack.days.title_ar': ['Titre en arabe', 'العنوان بالعربية', 'Title in Arabic'],
  'pack.days.body': ['Déroulé', 'التفاصيل', 'Details'],
  'pack.days.body_ar': ['Déroulé en arabe', 'التفاصيل بالعربية', 'Details in Arabic'],
  'pack.days.last_day': ['Le dernier jour du voyage est le jour {day}.', 'آخر يوم في الرحلة هو اليوم {day}.', 'The last day of the trip is day {day}.'],

  // Packs
  'pack.packs.title': ['Packs émis', 'الحقائب الصادرة', 'Issued packs'],
  'pack.packs.issue': ['Émettre un pack', 'إصدار حقيبة', 'Issue a pack'],
  'pack.packs.issue_title': ['Émettre un nouveau pack ?', 'إصدار حقيبة جديدة؟', 'Issue a new pack?'],
  'pack.packs.issue_message': [
    'Le pack reçoit un numéro et fige les voyageurs, les groupes, les hôtels, les vols et le programme d’aujourd’hui. Il ne peut pas être supprimé.',
    'تحصل الحقيبة على رقم وتثبّت المسافرين والمجموعات والفنادق والرحلات الجوية والبرنامج كما هي اليوم. ولا يمكن حذفها.',
    'The pack gets a number and freezes today’s travellers, groups, hotels, flights and programme. It cannot be deleted.',
  ],
  'pack.packs.issued': ['Pack {number} émis', 'صدرت الحقيبة {number}', 'Pack {number} issued'],
  'pack.packs.empty': ['Aucun pack émis', 'لم تصدر أي حقيبة', 'No pack issued'],
  'pack.packs.empty_hint': ['Émettez un pack quand les groupes et le programme sont prêts.', 'أصدر حقيبة عندما تكون المجموعات والبرنامج جاهزة.', 'Issue a pack when the groups and the programme are ready.'],
  'pack.packs.number': ['Numéro', 'الرقم', 'Number'],
  'pack.packs.issued_at': ['Émis le', 'تاريخ الإصدار', 'Issued on'],
  'pack.packs.issued_by': ['Par', 'بواسطة', 'By'],
  'pack.packs.count': ['Voyageurs', 'المسافرون', 'Travellers'],
  'pack.packs.print': ['Imprimer', 'طباعة', 'Print'],
  'pack.packs.latest': ['Le plus récent', 'الأحدث', 'Latest'],

  // Print parts
  'pack.part.badges': ['Badges', 'الشارات', 'Badges'],
  'pack.part.tags': ['Étiquettes bagages', 'بطاقات الأمتعة', 'Luggage tags'],
  'pack.part.booklet': ['Livret', 'الكتيّب', 'Booklet'],
  'pack.part.print_one': ['Imprimer : {part} du pack {number}', 'طباعة: {part} للحقيبة {number}', 'Print: {part} of pack {number}'],

  // Contact page and QR
  'pack.contact.title': ['Page contact du QR code', 'صفحة الاتصال لرمز QR', 'Contact page of the QR code'],
  'pack.contact.intro': [
    'Le QR code des badges ouvre cette page : l’agence, le numéro d’urgence, les guides et les hôtels du voyage. Aucun nom ni donnée de voyageur n’y figure. Le voyage n’y est plus montré 30 jours après le retour.',
    'يفتح رمز QR في الشارات هذه الصفحة: الوكالة ورقم الطوارئ والمرشدون وفنادق الرحلة. لا يظهر فيها أي اسم أو معلومة عن المسافرين. ولا تُعرض الرحلة بعد 30 يومًا من العودة.',
    'The badges’ QR code opens this page: the agency, the emergency number, the guides and the trip’s hotels. No traveller name or data is on it. The trip is no longer shown 30 days after the return.',
  ],
  'pack.contact.none': ['La page est créée avec le premier pack.', 'تُنشأ الصفحة مع أول حقيبة.', 'The page is created with the first pack.'],
  'pack.contact.open': ['Ouvrir la page', 'فتح الصفحة', 'Open the page'],
  'pack.contact.qr_label': ['QR code de la page contact du voyage', 'رمز QR لصفحة الاتصال الخاصة بالرحلة', 'QR code of the trip’s contact page'],

  // Printed documents
  'pack.print.badges_title': ['Badges', 'الشارات', 'Badges'],
  'pack.print.tags_title': ['Étiquettes bagages', 'بطاقات الأمتعة', 'Luggage tags'],
  'pack.print.booklet_title': ['Livret du pèlerin', 'كتيّب المعتمر', 'Pilgrim’s booklet'],
  'pack.print.cut_hint': ['Découpez le long des pointillés.', 'قصّ على طول الخط المنقّط.', 'Cut along the dotted lines.'],
  'pack.print.group': ['Groupe', 'المجموعة', 'Group'],
  'pack.print.guide': ['Guide', 'المرشد', 'Guide'],
  'pack.print.agency': ['Agence', 'الوكالة', 'Agency'],
  'pack.print.emergency': ['Urgence', 'الطوارئ', 'Emergency'],
  'pack.print.hotels': ['Hôtels', 'الفنادق', 'Hotels'],
  'pack.print.booking': ['Dossier', 'الملف', 'Booking'],
  'pack.print.dates': ['Du {from} au {to}', 'من {from} إلى {to}', 'From {from} to {to}'],
  'pack.print.tag_of': ['Bagage {n} / {total}', 'الأمتعة {n} / {total}', 'Bag {n} / {total}'],
  'pack.print.if_found': ['Si ce bagage est trouvé, merci d’appeler :', 'إذا وُجدت هذه الأمتعة، يرجى الاتصال بـ:', 'If this bag is found, please call:'],
  'pack.print.no_photo': ['Photo', 'صورة', 'Photo'],
  'pack.print.scan': ['Contacts du voyage', 'أرقام الاتصال بالرحلة', 'Trip contacts'],
  'pack.print.programme': ['Programme', 'البرنامج', 'Programme'],
  'pack.print.flights': ['Vols', 'الرحلات الجوية', 'Flights'],
  'pack.print.flight_dir.outbound': ['Aller', 'الذهاب', 'Outbound'],
  'pack.print.flight_dir.internal': ['Vol intérieur', 'رحلة داخلية', 'Internal flight'],
  'pack.print.flight_dir.return': ['Retour', 'العودة', 'Return'],
  'pack.print.baggage': ['Bagages', 'الأمتعة', 'Baggage'],
  'pack.print.stays': ['Hébergement', 'الإقامة', 'Accommodation'],
  'pack.print.nights': ['Nuits : {count}', 'الليالي: {count}', 'Nights: {count}'],
  'pack.print.address': ['Adresse', 'العنوان', 'Address'],
  'pack.print.team': ['Encadrement', 'التأطير', 'Leaders'],
  'pack.print.phones': ['Numéros utiles', 'أرقام مفيدة', 'Useful numbers'],
  'pack.print.advice': ['Conseils de l’agence', 'نصائح الوكالة', 'The agency’s advice'],
  'pack.print.meeting_point': ['Point de rendez-vous', 'نقطة التجمّع', 'Meeting point'],
  'pack.print.no_programme': ['Programme communiqué par l’agence.', 'البرنامج تُبلغ به الوكالة.', 'Programme given by the agency.'],
  'pack.print.issued': ['Pack {number} du {date}', 'الحقيبة {number} بتاريخ {date}', 'Pack {number} of {date}'],
  'pack.print.not_found': ['Pack introuvable', 'الحقيبة غير موجودة', 'Pack not found'],
  'pack.print.not_found_hint': ['Ce pack n’existe pas ou n’est pas visible pour vous.', 'هذه الحقيبة غير موجودة أو غير متاحة لك.', 'This pack does not exist or is not visible to you.'],
  'pack.print.unknown_part': ['Partie inconnue', 'جزء غير معروف', 'Unknown part'],
  'pack.print.empty': ['Aucun voyageur dans ce pack', 'لا يوجد أي مسافر في هذه الحقيبة', 'No traveller in this pack'],

  // Public contact page
  'pack.public.title': ['Contacts du voyage', 'أرقام الاتصال بالرحلة', 'Trip contacts'],
  'pack.public.unknown_title': ['Page introuvable', 'الصفحة غير موجودة', 'Page not found'],
  'pack.public.unknown_text': ['Ce lien n’existe pas ou l’agence ne l’utilise plus.', 'هذا الرابط غير موجود أو لم تعد الوكالة تستعمله.', 'This link does not exist or the agency no longer uses it.'],
  'pack.public.failed_title': ['La page n’a pas pu être chargée', 'تعذّر تحميل الصفحة', 'The page could not be loaded'],
  'pack.public.emergency': ['Numéro d’urgence', 'رقم الطوارئ', 'Emergency number'],
  'pack.public.agency': ['L’agence', 'الوكالة', 'The agency'],
  'pack.public.guides': ['Encadrement', 'التأطير', 'Leaders'],
  'pack.public.hotels': ['Hôtels', 'الفنادق', 'Hotels'],
  'pack.public.map': ['Voir sur la carte', 'عرض على الخريطة', 'Show on the map'],
  'pack.public.website': ['Site web', 'الموقع الإلكتروني', 'Website'],
  'pack.public.phones': ['Numéros utiles', 'أرقام مفيدة', 'Useful numbers'],
  'pack.public.over': ['Ce voyage est terminé : seuls les contacts de l’agence sont montrés.', 'انتهت هذه الرحلة: تظهر أرقام الوكالة فقط.', 'This trip is over: only the agency’s contacts are shown.'],
  'pack.public.call': ['Appeler {phone}', 'الاتصال بـ {phone}', 'Call {phone}'],
  'pack.public.note': ['Page publiée par l’agence pour les voyageurs de ce départ.', 'صفحة نشرتها الوكالة لمسافري هذه الرحلة.', 'Page published by the agency for the travellers of this departure.'],


  // Refusals of the server, by code
  'error.group_name_taken': ['Un groupe de ce départ porte déjà ce nom.', 'توجد مجموعة بهذا الاسم في هذه الرحلة.', 'A group of this departure already has this name.'],
  'error.guide_not_on_departure': ['Ce guide n’est pas dans l’équipe de ce départ.', 'هذا المرشد ليس ضمن فريق هذه الرحلة.', 'This guide is not on this departure’s staff.'],
  'error.too_many_groups': ['Un départ ne peut pas avoir plus de 50 groupes.', 'لا يمكن أن تضم الرحلة أكثر من 50 مجموعة.', 'A departure cannot have more than 50 groups.'],
  'error.traveller_not_on_departure': ['Un voyageur choisi ne voyage plus sur ce départ. Rechargez la page.', 'أحد المسافرين المختارين لم يعد في هذه الرحلة. أعد تحميل الصفحة.', 'A chosen traveller no longer travels on this departure. Reload the page.'],
  'error.day_outside_trip': ['Le jour {day_no} est après le retour : le dernier jour est le jour {last_day}.', 'اليوم {day_no} بعد العودة: آخر يوم هو اليوم {last_day}.', 'Day {day_no} is after the return: the last day is day {last_day}.'],
  'error.day_taken': ['Ce jour est déjà dans le programme.', 'هذا اليوم موجود في البرنامج.', 'This day is already in the programme.'],
  'pack.rule.no_travellers': ['Aucun voyageur sur ce départ : il n’y a rien à imprimer.', 'لا يوجد أي مسافر في هذه الرحلة: لا شيء للطباعة.', 'No traveller on this departure: there is nothing to print.'],
};

function build(): Required<Dictionaries> {
  const fr: Dictionary = {};
  const ar: Dictionary = {};
  const en: Dictionary = {};
  for (const [key, [f, a, e]] of Object.entries(TEXTS)) {
    fr[key] = f;
    ar[key] = a;
    en[key] = e;
    // `error.<code>` keys are shared by every module; the twin under this module's name is what the pack screens read.
    if (key.startsWith('error.')) {
      const own = `pack.rule.${key.slice('error.'.length)}`;
      fr[own] = f;
      ar[own] = a;
      en[own] = e;
    }
  }
  return { fr, ar, en };
}

export const PACK_DICTIONARY: Required<Dictionaries> = build();
