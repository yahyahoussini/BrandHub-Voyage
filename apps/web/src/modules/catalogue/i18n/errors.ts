// What each rule code of the catalogue endpoints (and of the file uploads behind contract scans) means, in words.
// The kit already words the general codes (validation, forbidden, not_found, duplicate, still_referenced, bad_status…).
// `bad_dates` is also a code of other modules with another meaning: the catalogue words it as catalogue.rule.bad_dates.
export const fr = {
  'error.kind_in_use': 'Cette société saoudienne de Omra a des contrats Nusuk ou des départs : son type ne peut plus changer.',
  'error.deposit_over_total': 'L’acompte ne peut pas dépasser le montant total du contrat.',
  'error.nusuk_needs_saudi_company': 'Un contrat Nusuk se signe avec un fournisseur de type « société saoudienne de Omra ».',
  'error.nusuk_needs_dates': 'Un contrat Nusuk actif a besoin d’une date de début et d’une date de fin.',
  'error.contract_in_use': 'Un départ ou un allotement utilise ce contrat : il ne peut pas être supprimé (passez-le en « Résilié »), et un contrat Nusuk utilisé ne peut pas changer de type.',
  'error.vat_rate_not_allowed': 'Un service exonéré ou hors champ ne porte pas de taux de TVA.',
};

export const ar: typeof fr = {
  'error.kind_in_use': 'لهذه الشركة السعودية للعمرة عقود نسك أو رحلات: لا يمكن تغيير نوعها.',
  'error.deposit_over_total': 'لا يمكن أن يتجاوز التسبيق المبلغ الإجمالي للعقد.',
  'error.nusuk_needs_saudi_company': 'يُبرم عقد نسك مع مورّد من نوع «شركة سعودية للعمرة».',
  'error.nusuk_needs_dates': 'يحتاج عقد نسك النشط إلى تاريخ بداية وتاريخ نهاية.',
  'error.contract_in_use': 'تستعمل رحلة أو حصة فندقية هذا العقد: لا يمكن حذفه (اجعل حالته «مفسوخ»)، ولا يمكن تغيير نوع عقد نسك مستعمل.',
  'error.vat_rate_not_allowed': 'الخدمة المعفاة أو الخارجة عن نطاق الضريبة لا تحمل نسبة ضريبة على القيمة المضافة.',
};

export const en: typeof fr = {
  'error.kind_in_use': 'This Saudi Umrah company has Nusuk contracts or departures: its type can no longer change.',
  'error.deposit_over_total': 'The deposit cannot be larger than the contract’s total.',
  'error.nusuk_needs_saudi_company': 'A Nusuk contract is signed with a supplier of type “Saudi Umrah company”.',
  'error.nusuk_needs_dates': 'An active Nusuk contract needs a start date and an end date.',
  'error.contract_in_use': 'A departure or an allotment uses this contract: it cannot be deleted (set it to “Terminated”), and a Nusuk contract in use cannot change type.',
  'error.vat_rate_not_allowed': 'An exempt or out-of-scope service carries no VAT rate.',
};
