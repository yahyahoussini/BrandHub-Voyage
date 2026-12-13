// What each rule code of the crm and files endpoints means, in words. The kit already words the general codes
// (validation, forbidden, not_found, duplicate, still_referenced, bad_status…); those are not repeated here.
export const fr = {
  'error.civility_sex_mismatch': 'La civilité et le sexe ne concordent pas.',
  'error.bad_mrz': 'Chaque ligne MRZ du passeport compte 44 caractères.',
  'error.bad_attachment': 'Le scan doit être un fichier envoyé pour cette personne ou pour ce document.',
  'error.document_has_files': 'Retirez les fichiers joints à ce document avant de le supprimer.',
  'error.self_relation': 'Une personne ne peut pas être liée à elle-même.',
  'error.mahram_must_be_male': 'Un mahram est un homme.',
  'error.lost_reason_required': 'Indiquez pourquoi ce prospect est perdu.',
  'error.booking_required': 'Un prospect est gagné quand son dossier lui est rattaché.',
  'error.person_name_required': 'Indiquez le prénom et le nom de la personne à enregistrer.',
  'error.lead_already_linked': 'Ce prospect est déjà relié à une fiche client.',
};

export const ar: typeof fr = {
  'error.civility_sex_mismatch': 'اللقب والجنس غير متطابقين.',
  'error.bad_mrz': 'كل سطر MRZ في جواز السفر يتكون من 44 رمزًا.',
  'error.bad_attachment': 'يجب أن تكون النسخة الممسوحة ملفًا أُرسل لهذا الشخص أو لهذه الوثيقة.',
  'error.document_has_files': 'احذف الملفات المرفقة بهذه الوثيقة قبل حذفها.',
  'error.self_relation': 'لا يمكن ربط شخص بنفسه.',
  'error.mahram_must_be_male': 'المحرم يكون رجلًا.',
  'error.lost_reason_required': 'اذكر سبب خسارة هذا العميل المحتمل.',
  'error.booking_required': 'يُعتبر العميل المحتمل رابحًا عند ربط ملف حجزه به.',
  'error.person_name_required': 'أدخل الاسم الشخصي والاسم العائلي للشخص المراد تسجيله.',
  'error.lead_already_linked': 'هذا العميل المحتمل مرتبط من قبل بملف عميل.',
};

export const en: typeof fr = {
  'error.civility_sex_mismatch': 'The title and the sex do not agree.',
  'error.bad_mrz': 'Each MRZ line of a passport has 44 characters.',
  'error.bad_attachment': 'The scan must be a file uploaded for this person or this document.',
  'error.document_has_files': 'Remove the files attached to this document before deleting it.',
  'error.self_relation': 'A person cannot be linked to themselves.',
  'error.mahram_must_be_male': 'A mahram is a man.',
  'error.lost_reason_required': 'Say why this lead is lost.',
  'error.booking_required': 'A lead is won when its booking is attached to it.',
  'error.person_name_required': 'Give the first and last name of the person to record.',
  'error.lead_already_linked': 'This lead is already linked to a customer file.',
};
