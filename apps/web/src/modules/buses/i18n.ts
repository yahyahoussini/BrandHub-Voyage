// The buses texts: French (the source), Arabic and English side by side, so a missing one is seen. Refusals of the
// server are under buses.rule.<code>, this module's own, so they never clash with another module's wording.
import type { Dictionaries, Dictionary } from '@voyage/ui';

type Tri = [fr: string, ar: string, en: string];

const TEXTS: Record<string, Tri> = {
  'buses.title': ['Bus et places', 'الحافلات والمقاعد', 'Buses and seats'],
  'buses.title_of': ['Bus et places · {code}', 'الحافلات والمقاعد · {code}', 'Buses and seats · {code}'],
  'buses.intro': [
    'Les bus du départ, pour tout le voyage ou pour un séjour, qui monte dans quel bus et à quelle place, puis les listes de bus imprimées pour les chauffeurs et les guides.',
    'حافلات الرحلة، لكامل الرحلة أو لإقامة واحدة، ومن يركب أي حافلة وفي أي مقعد، ثم قوائم الحافلات المطبوعة للسائقين والمرشدين.',
    'The departure’s buses, for the whole trip or for one stay, who rides which bus and in which seat, then the printed bus lists for the drivers and the guides.',
  ],
  'buses.back': ['Retour au départ', 'العودة إلى الرحلة', 'Back to the departure'],
  'buses.failed': ['Les bus n’ont pas pu être chargés', 'تعذّر تحميل الحافلات', 'The buses could not be loaded'],
  'buses.not_found': ['Départ introuvable', 'الرحلة غير موجودة', 'Departure not found'],
  'buses.locked_title': ['Départ terminé ou annulé', 'رحلة منتهية أو ملغاة', 'Departure completed or cancelled'],
  'buses.locked_text': [
    'Les bus et les places ne peuvent plus être modifiés et aucune nouvelle liste ne peut être émise. Les listes déjà émises restent imprimables.',
    'لم يعد ممكنًا تعديل الحافلات والمقاعد ولا إصدار قائمة جديدة. تبقى القوائم الصادرة قابلة للطباعة.',
    'Buses and seats can no longer be changed and no new list can be issued. Lists already issued can still be printed.',
  ],

  // Legs of the trip
  'buses.leg.label': ['Partie du voyage', 'جزء الرحلة', 'Part of the trip'],
  'buses.leg.whole': ['Tout le voyage', 'كامل الرحلة', 'Whole trip'],
  'buses.leg.stay': ['{city} · {from} → {to}', '{city} · من {from} إلى {to}', '{city} · {from} → {to}'],
  'buses.leg.tier': ['{leg} ({tier})', '{leg} ({tier})', '{leg} ({tier})'],
  'buses.leg.hint': [
    'Un voyageur monte dans un seul bus par partie du voyage. Un bus « tout le voyage » compte pour toutes les parties.',
    'يركب المسافر حافلة واحدة في كل جزء من الرحلة. حافلة «كامل الرحلة» تُحتسب لكل الأجزاء.',
    'A traveller rides one bus per part of the trip. A “whole trip” bus counts for every part.',
  ],

  // Buses
  'buses.list.title': ['Bus de cette partie du voyage', 'حافلات هذا الجزء من الرحلة', 'Buses of this part of the trip'],
  'buses.list.empty': ['Aucun bus pour cette partie du voyage', 'لا توجد حافلة لهذا الجزء من الرحلة', 'No bus for this part of the trip'],
  'buses.list.empty_hint': ['Ajoutez les bus que la société de transport envoie.', 'أضف الحافلات التي ترسلها شركة النقل.', 'Add the buses the transport company sends.'],
  'buses.add': ['Ajouter un bus', 'إضافة حافلة', 'Add a bus'],
  'buses.edit': ['Modifier le bus', 'تعديل الحافلة', 'Edit the bus'],
  'buses.edit_one': ['Modifier {label}', 'تعديل {label}', 'Edit {label}'],
  'buses.delete_one': ['Supprimer {label}', 'حذف {label}', 'Delete {label}'],
  'buses.delete_title': ['Supprimer le bus « {label} » ?', 'حذف الحافلة «{label}»؟', 'Delete the bus “{label}”?'],
  'buses.delete_message': ['Les listes déjà émises ne changent pas.', 'القوائم الصادرة لا تتغير.', 'Lists already issued do not change.'],
  'buses.deleted': ['Bus supprimé', 'تم حذف الحافلة', 'Bus deleted'],
  'buses.seats_of': ['{count} / {capacity} places', '{count} / {capacity} مقعد', '{count} / {capacity} seats'],
  'buses.full': ['Complet', 'ممتلئة', 'Full'],
  'buses.no_guide': ['Pas de guide à bord', 'بدون مرشد على متنها', 'No guide on board'],
  'buses.field.label': ['Nom sur les listes', 'الاسم في القوائم', 'Name on the lists'],
  'buses.field.label_hint': ['Bus 1, Bus hommes, Bus A…', 'الحافلة 1، حافلة الرجال…', 'Bus 1, Men’s bus, Bus A…'],
  'buses.field.label_ar': ['Nom en arabe', 'الاسم بالعربية', 'Name in Arabic'],
  'buses.field.leg': ['Partie du voyage', 'جزء الرحلة', 'Part of the trip'],
  'buses.field.leg_locked': ['Retirez les passagers pour changer de partie du voyage.', 'أنزل الركاب لتغيير جزء الرحلة.', 'Take the passengers off to change the part of the trip.'],
  'buses.field.capacity': ['Places passagers', 'مقاعد الركاب', 'Passenger seats'],
  'buses.field.capacity_hint': ['Sans le chauffeur ni le guide, 90 au plus.', 'بدون السائق والمرشد، 90 على الأكثر.', 'Without the driver or the guide, 90 at most.'],
  'buses.field.company': ['Société de transport', 'شركة النقل', 'Transport company'],
  'buses.field.plate': ['Immatriculation ou n° du bus', 'رقم اللوحة أو رقم الحافلة', 'Plate or bus number'],
  'buses.field.driver_name': ['Chauffeur', 'السائق', 'Driver'],
  'buses.field.driver_phone': ['Téléphone du chauffeur', 'هاتف السائق', 'Driver’s phone'],
  'buses.field.guide': ['Guide à bord', 'المرشد على متنها', 'Guide on board'],
  'buses.field.guide_none': ['Aucun', 'لا أحد', 'None'],
  'buses.field.notes': ['Notes', 'ملاحظات', 'Notes'],
  'buses.field.capacity_range': ['Entre 1 et 90 places.', 'بين 1 و90 مقعدًا.', 'Between 1 and 90 seats.'],
  'buses.field.phone_invalid': ['Chiffres, espaces et + ( ) . - seulement.', 'أرقام ومسافات و + ( ) . - فقط.', 'Digits, spaces and + ( ) . - only.'],
  'buses.unnamed_staff': ['Sans nom', 'بدون اسم', 'No name'],
  'buses.default_label': ['Bus {n}', 'الحافلة {n}', 'Bus {n}'],
  'buses.role.group_leader': ['Chef de groupe', 'رئيس المجموعة', 'Group leader'],
  'buses.role.mourchid': ['Mourchid', 'المرشد الديني', 'Mourchid'],
  'buses.role.guide': ['Guide', 'مرشد', 'Guide'],
  'buses.role.doctor': ['Médecin', 'طبيب', 'Doctor'],
  'buses.role.assistant': ['Assistant', 'مساعد', 'Assistant'],

  // Passengers
  'buses.passengers.seat': ['Place', 'المقعد', 'Seat'],
  'buses.passengers.name': ['Voyageur', 'المسافر', 'Traveller'],
  'buses.passengers.booking': ['Dossier', 'الملف', 'File'],
  'buses.passengers.group': ['Groupe', 'المجموعة', 'Group'],
  'buses.passengers.empty': ['Personne dans ce bus', 'لا أحد في هذه الحافلة', 'Nobody on this bus'],
  'buses.passengers.select_one': ['Choisir {name}', 'اختيار {name}', 'Choose {name}'],
  'buses.passengers.select_all': ['Tout choisir', 'اختيار الكل', 'Choose all'],
  'buses.passengers.selected': ['{count} choisi(s)', '{count} مختار', '{count} chosen'],
  'buses.passengers.seat_of': ['Place de {name}', 'مقعد {name}', 'Seat of {name}'],
  'buses.passengers.save_seats': ['Enregistrer les places', 'حفظ المقاعد', 'Save the seats'],
  'buses.passengers.seats_saved': ['Places enregistrées', 'تم حفظ المقاعد', 'Seats saved'],
  'buses.passengers.seat_invalid': ['Place entre 1 et {capacity}, ou vide.', 'مقعد بين 1 و{capacity} أو فارغ.', 'Seat between 1 and {capacity}, or empty.'],
  'buses.passengers.move_to': ['Changer de bus', 'نقل إلى حافلة', 'Move to a bus'],
  'buses.passengers.choose_bus': ['Choisir un bus', 'اختر حافلة', 'Choose a bus'],
  'buses.passengers.move': ['Déplacer', 'نقل', 'Move'],
  'buses.passengers.remove': ['Retirer du bus', 'إنزال من الحافلة', 'Take off the bus'],
  'buses.passengers.moved': ['{count} voyageur(s) déplacé(s)', 'تم نقل {count} مسافر', '{count} traveller(s) moved'],
  'buses.passengers.removed': ['{count} voyageur(s) retiré(s)', 'تم إنزال {count} مسافر', '{count} traveller(s) taken off'],

  // Travellers not yet on a bus
  'buses.waiting.title': ['Voyageurs sans bus', 'مسافرون بدون حافلة', 'Travellers without a bus'],
  'buses.waiting.subtitle': [
    'Ceux qui séjournent dans cette partie du voyage et ne sont dans aucun de ses bus, par dossier.',
    'من يقيمون في هذا الجزء من الرحلة وليسوا في أي من حافلاته، حسب الملف.',
    'Those who stay in this part of the trip and ride none of its buses, by file.',
  ],
  'buses.waiting.none': ['Tous les voyageurs de cette partie du voyage ont un bus.', 'لكل مسافري هذا الجزء من الرحلة حافلة.', 'Every traveller of this part of the trip has a bus.'],
  'buses.waiting.none_travel': ['Personne ne séjourne dans cette partie du voyage.', 'لا أحد يقيم في هذا الجزء من الرحلة.', 'Nobody stays in this part of the trip.'],
  'buses.waiting.whole_trip': [
    '{count} voyageur(s) sont dans un bus « tout le voyage » : ils ne sont pas comptés ici.',
    '{count} مسافر في حافلة «كامل الرحلة»: لا يُحتسبون هنا.',
    '{count} traveller(s) ride a “whole trip” bus: they are not counted here.',
  ],
  'buses.waiting.family': ['{ref} · {count} voyageur(s)', '{ref} · {count} مسافر', '{ref} · {count} traveller(s)'],
  'buses.waiting.put_on': ['Placer dans', 'إركاب في', 'Put on'],
  'buses.waiting.board': ['Placer', 'إركاب', 'Put on the bus'],
  'buses.waiting.boarded': ['{count} voyageur(s) placé(s)', 'تم إركاب {count} مسافر', '{count} traveller(s) put on the bus'],
  'buses.fill': ['Remplir automatiquement', 'ملء تلقائي', 'Fill automatically'],
  'buses.fill_title': ['Remplir les bus automatiquement ?', 'ملء الحافلات تلقائيًا؟', 'Fill the buses automatically?'],
  'buses.fill_message': [
    'Les voyageurs sans bus sont placés dossier par dossier, sans jamais séparer une famille, dans l’ordre des groupes, dans le premier bus qui a la place pour tout le dossier. Ceux qui sont déjà placés ne bougent pas.',
    'يُركَّب المسافرون بدون حافلة ملفًا بملف، دون تفريق أي عائلة، حسب ترتيب المجموعات، في أول حافلة تتسع للملف كله. من سبق إركابه لا يتغير.',
    'Travellers without a bus are placed file by file, never splitting a family, in the order of the groups, in the first bus with room for the whole file. Those already placed do not move.',
  ],
  'buses.filled': ['{count} voyageur(s) placé(s) automatiquement', 'تم إركاب {count} مسافر تلقائيًا', '{count} traveller(s) placed automatically'],
  'buses.left_out_title': ['Dossiers sans place', 'ملفات بدون مكان', 'Files without room'],
  'buses.left_out_text': [
    'Aucun bus n’a assez de places pour ces dossiers en entier. Ajoutez un bus, ou placez leurs voyageurs à la main.',
    'لا توجد حافلة تتسع لهذه الملفات كاملة. أضف حافلة أو أركب مسافريها يدويًا.',
    'No bus has room for these files whole. Add a bus, or place their travellers by hand.',
  ],

  // Issued lists
  'buses.lists.title': ['Listes de bus émises', 'قوائم الحافلات الصادرة', 'Issued bus lists'],
  'buses.lists.issue': ['Émettre les listes', 'إصدار القوائم', 'Issue the lists'],
  'buses.lists.issue_title': ['Émettre de nouvelles listes de bus ?', 'إصدار قوائم حافلات جديدة؟', 'Issue new bus lists?'],
  'buses.lists.issue_message': [
    'Les listes figent tous les bus et leurs passagers tels qu’ils sont maintenant, sous un numéro. Une modification ultérieure demandera de nouvelles listes.',
    'تثبّت القوائم كل الحافلات وركابها كما هي الآن تحت رقم. أي تعديل لاحق يتطلب قوائم جديدة.',
    'The lists freeze every bus and its passengers as they are now, under a number. A later change needs new lists.',
  ],
  'buses.lists.issued': ['Listes {number} émises', 'تم إصدار القوائم {number}', 'Lists {number} issued'],
  'buses.lists.number': ['Numéro', 'الرقم', 'Number'],
  'buses.lists.issued_at': ['Émises le', 'تاريخ الإصدار', 'Issued on'],
  'buses.lists.buses': ['Bus', 'الحافلات', 'Buses'],
  'buses.lists.travellers': ['Voyageurs', 'المسافرون', 'Travellers'],
  'buses.lists.issued_by': ['Par', 'بواسطة', 'By'],
  'buses.lists.print': ['Imprimer', 'طباعة', 'Print'],
  'buses.lists.print_one': ['Imprimer les listes {number}', 'طباعة القوائم {number}', 'Print the lists {number}'],
  'buses.lists.latest': ['Dernière', 'الأحدث', 'Latest'],
  'buses.lists.empty': ['Aucune liste émise', 'لم تصدر أي قائمة', 'No list issued'],
  'buses.lists.empty_hint': ['Ajoutez les bus et leurs passagers, puis émettez les listes.', 'أضف الحافلات وركابها ثم أصدر القوائم.', 'Add the buses and their passengers, then issue the lists.'],

  // Printed lists (French and Arabic whatever the screen's language)
  'buses.print.title': ['Listes de bus', 'قوائم الحافلات', 'Bus lists'],
  'buses.print.not_found': ['Listes introuvables', 'القوائم غير موجودة', 'Lists not found'],
  'buses.print.not_found_hint': ['Elles n’existent pas ou appartiennent à un départ que vous ne voyez pas.', 'غير موجودة أو تخص رحلة لا تراها.', 'They do not exist or belong to a departure you cannot see.'],
  'buses.print.dates': ['Du {from} au {to}', 'من {from} إلى {to}', 'From {from} to {to}'],
  'buses.print.whole_trip': ['Tout le voyage', 'كامل الرحلة', 'Whole trip'],
  'buses.print.company': ['Société', 'الشركة', 'Company'],
  'buses.print.plate': ['Immatriculation', 'اللوحة', 'Plate'],
  'buses.print.driver': ['Chauffeur', 'السائق', 'Driver'],
  'buses.print.guide': ['Guide', 'المرشد', 'Guide'],
  'buses.print.seats': ['Places', 'المقاعد', 'Seats'],
  'buses.print.count': ['{count} passager(s) / {capacity} places', '{count} راكب / {capacity} مقعد', '{count} passenger(s) / {capacity} seats'],
  'buses.print.no': ['N°', 'رقم', 'No.'],
  'buses.print.seat': ['Place', 'المقعد', 'Seat'],
  'buses.print.name': ['Nom', 'الاسم', 'Name'],
  'buses.print.name_ar': ['الاسم', 'الاسم', 'Name in Arabic'],
  'buses.print.booking': ['Dossier', 'الملف', 'File'],
  'buses.print.group': ['Groupe', 'المجموعة', 'Group'],
  'buses.print.check': ['Présent', 'حاضر', 'Present'],
  'buses.print.empty_bus': ['Aucun passager', 'لا يوجد ركاب', 'No passenger'],
  'buses.print.unplaced': ['Voyageurs sans bus', 'مسافرون بدون حافلة', 'Travellers without a bus'],
  'buses.print.issued': ['Émises le {date} par {name}', 'صدرت في {date} بواسطة {name}', 'Issued on {date} by {name}'],
  'buses.print.issued_no_name': ['Émises le {date}', 'صدرت في {date}', 'Issued on {date}'],

  // Refusals of the server, by code
  'buses.rule.bus_label_taken': ['Un bus de ce départ porte déjà ce nom.', 'توجد حافلة بهذا الاسم في هذه الرحلة.', 'A bus of this departure already has this name.'],
  'buses.rule.stay_not_on_departure': ['Ce séjour n’est plus sur ce départ. Rechargez la page.', 'هذه الإقامة لم تعد في هذه الرحلة. أعد تحميل الصفحة.', 'This stay is no longer on this departure. Reload the page.'],
  'buses.rule.guide_not_on_departure': ['Ce guide n’est pas dans l’équipe de ce départ.', 'هذا المرشد ليس ضمن فريق هذه الرحلة.', 'This guide is not on this departure’s staff.'],
  'buses.rule.too_many_buses': ['Un départ ne peut pas avoir plus de {max} bus.', 'لا يمكن أن تضم الرحلة أكثر من {max} حافلة.', 'A departure cannot have more than {max} buses.'],
  'buses.rule.capacity_below_passengers': [
    '{passenger_count} voyageurs sont déjà dans ce bus : il ne peut pas avoir moins de places.',
    'يوجد {passenger_count} مسافرين في هذه الحافلة: لا يمكن تقليل مقاعدها.',
    '{passenger_count} travellers already ride this bus: it cannot have fewer seats.',
  ],
  'buses.rule.capacity_below_seats': ['La place {highest_seat} est occupée : changez d’abord ce voyageur de place.', 'المقعد {highest_seat} مشغول: غيّر مقعد هذا المسافر أولًا.', 'Seat {highest_seat} is taken: move that traveller to a lower seat first.'],
  'buses.rule.bus_not_empty': ['Des voyageurs sont dans ce bus : retirez-les d’abord.', 'يوجد مسافرون في هذه الحافلة: أنزلهم أولًا.', 'Travellers ride this bus: take them off first.'],
  'buses.rule.traveller_not_on_departure': ['Un voyageur choisi ne voyage plus sur ce départ. Rechargez la page.', 'أحد المسافرين المختارين لم يعد في هذه الرحلة. أعد تحميل الصفحة.', 'A chosen traveller no longer travels on this departure. Reload the page.'],
  'buses.rule.not_on_this_leg': ['Un voyageur choisi ne séjourne pas dans cette partie du voyage (autre formule).', 'أحد المسافرين المختارين لا يقيم في هذا الجزء من الرحلة (باقة أخرى).', 'A chosen traveller does not stay in this part of the trip (another tier).'],
  'buses.rule.already_on_a_bus': ['Un voyageur choisi est déjà dans un autre bus pour cette partie du voyage.', 'أحد المسافرين المختارين في حافلة أخرى لهذا الجزء من الرحلة.', 'A chosen traveller already rides another bus on this part of the trip.'],
  'buses.rule.bus_full': ['Ce bus a {free} place(s) libre(s) pour {asked} voyageur(s).', 'لهذه الحافلة {free} مقعد شاغر لـ {asked} مسافر.', 'This bus has {free} free seat(s) for {asked} traveller(s).'],
  'buses.rule.traveller_not_on_bus': ['Un voyageur n’est plus dans ce bus. Rechargez la page.', 'أحد المسافرين لم يعد في هذه الحافلة. أعد تحميل الصفحة.', 'A traveller is no longer on this bus. Reload the page.'],
  'buses.rule.seat_out_of_range': ['Ce bus a {capacity} places.', 'لهذه الحافلة {capacity} مقعدًا.', 'This bus has {capacity} seats.'],
  'buses.rule.seat_twice': ['Une même place est donnée à deux voyageurs.', 'المقعد نفسه أُعطي لمسافرين اثنين.', 'One seat is given to two travellers.'],
  'buses.rule.seat_taken': ['Une place choisie est déjà prise dans ce bus.', 'أحد المقاعد المختارة مشغول في هذه الحافلة.', 'A chosen seat is already taken on this bus.'],
  'buses.rule.no_buses_on_leg': ['Ajoutez d’abord un bus pour cette partie du voyage.', 'أضف أولًا حافلة لهذا الجزء من الرحلة.', 'Add a bus for this part of the trip first.'],
  'buses.rule.no_buses': ['Ce départ n’a aucun bus : il n’y a pas de liste à imprimer.', 'لا توجد أي حافلة في هذه الرحلة: لا قائمة للطباعة.', 'This departure has no bus: there is no list to print.'],
  'buses.rule.departure_locked': ['Ce départ est terminé ou annulé : il ne peut plus être modifié.', 'هذه الرحلة منتهية أو ملغاة: لا يمكن تعديلها.', 'This departure is completed or cancelled: it can no longer be changed.'],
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

export const BUSES_DICTIONARY: Required<Dictionaries> = build();
