// What each rule code of the catalogue endpoints (and of the file uploads behind contract scans) means, in words.
// The kit already words the general codes (validation, forbidden, not_found, duplicate, still_referenced, bad_status…).
// `bad_dates` is also a code of other modules with another meaning: the catalogue words it as catalogue.rule.bad_dates.
export const fr = {
  'error.kind_in_use': 'Cette société saoudienne de Omra a des contrats Nusuk ou des départs : son type ne peut plus changer.',
  'error.supplier_archived': 'Ce fournisseur est archivé. Remettez-le en service avant de lui rattacher un contrat, un hôtel ou un service.',
  'error.deposit_over_total': 'L’acompte ne peut pas dépasser le montant total du contrat.',
  'error.nusuk_needs_saudi_company': 'Un contrat Nusuk se signe avec un fournisseur de type « société saoudienne de Omra ».',
  'error.nusuk_needs_dates': 'Un contrat Nusuk actif a besoin d’une date de début et d’une date de fin.',
  'error.contract_in_use': 'Un départ ou un allotement utilise ce contrat : il ne peut pas être supprimé (passez-le en « Résilié »), et un contrat Nusuk utilisé ne peut pas changer de type.',
  'error.vat_rate_not_allowed': 'Un service exonéré ou hors champ ne porte pas de taux de TVA.',
  'error.unsupported_file': 'Seuls les fichiers PDF, JPEG, PNG et WebP sont acceptés.',
  'error.empty_file': 'Ce fichier est vide.',
  'error.file_too_large': 'Ce fichier dépasse 10 Mo.',
};

export const ar: typeof fr = {
  'error.kind_in_use': 'لهذه الشركة السعودية للعمرة عقود نسك أو رحلات: لا يمكن تغيير نوعها.',
  'error.supplier_archived': 'هذا المورّد مؤرشف. أعده إلى الاستعمال قبل ربطه بعقد أو فندق أو خدمة.',
  'error.deposit_over_total': 'لا يمكن أن يتجاوز التسبيق المبلغ الإجمالي للعقد.',
  'error.nusuk_needs_saudi_company': 'يُبرم عقد نسك مع مورّد من نوع «شركة سعودية للعمرة».',
  'error.nusuk_needs_dates': 'يحتاج عقد نسك النشط إلى تاريخ بداية وتاريخ نهاية.',
  'error.contract_in_use': 'تستعمل رحلة أو حصة فندقية هذا العقد: لا يمكن حذفه (اجعل حالته «مفسوخ»)، ولا يمكن تغيير نوع عقد نسك مستعمل.',
  'error.vat_rate_not_allowed': 'الخدمة المعفاة أو الخارجة عن نطاق الضريبة لا تحمل نسبة ضريبة على القيمة المضافة.',
  'error.unsupported_file': 'تُقبل فقط ملفات PDF وJPEG وPNG وWebP.',
  'error.empty_file': 'هذا الملف فارغ.',
  'error.file_too_large': 'حجم هذا الملف يتجاوز 10 ميغابايت.',
};

export const en: typeof fr = {
  'error.kind_in_use': 'This Saudi Umrah company has Nusuk contracts or departures: its type can no longer change.',
  'error.supplier_archived': 'This supplier is archived. Put it back in use before linking a contract, a hotel or a service to it.',
  'error.deposit_over_total': 'The deposit cannot be larger than the contract’s total.',
  'error.nusuk_needs_saudi_company': 'A Nusuk contract is signed with a supplier of type “Saudi Umrah company”.',
  'error.nusuk_needs_dates': 'An active Nusuk contract needs a start date and an end date.',
  'error.contract_in_use': 'A departure or an allotment uses this contract: it cannot be deleted (set it to “Terminated”), and a Nusuk contract in use cannot change type.',
  'error.vat_rate_not_allowed': 'An exempt or out-of-scope service carries no VAT rate.',
  'error.unsupported_file': 'Only PDF, JPEG, PNG and WebP files are accepted.',
  'error.empty_file': 'This file is empty.',
  'error.file_too_large': 'This file is larger than 10 MB.',
};
