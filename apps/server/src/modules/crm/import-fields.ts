// What a column of an uploaded list can fill, and how the column titles agencies use are recognised.
// A title the program does not know is matched by hand once; the agency's answer is remembered (table import_mapping).
import { foldText } from './common';
import type { Cell } from './import-file';
import { cleanCell, latinDigits } from './import-values';

export type ImportPurpose = 'customers' | 'departure';

export const IMPORT_FIELDS = [
  'civility',
  'sex',
  'last_name',
  'first_name',
  'full_name',
  'full_name_first',
  'last_name_ar',
  'first_name_ar',
  'birth_date',
  'birth_place',
  'nationality',
  'cin',
  'phone',
  'phone2',
  'whatsapp',
  'email',
  'address',
  'city',
  'profession',
  'emergency_name',
  'emergency_phone',
  'special_needs',
  'notes',
  'passport_number',
  'passport_issued_on',
  'passport_expires_on',
  'passport_country',
  'family_group',
  'relation',
  'room',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/** Fields that only mean something on a departure's traveller list. */
const DEPARTURE_ONLY: ReadonlySet<ImportField> = new Set(['room']);

export function fieldsFor(purpose: ImportPurpose): ImportField[] {
  return IMPORT_FIELDS.filter((field) => purpose === 'departure' || !DEPARTURE_ONLY.has(field));
}

export function isImportField(value: unknown, purpose: ImportPurpose): value is ImportField {
  return typeof value === 'string' && (fieldsFor(purpose) as string[]).includes(value);
}

/** A column title as it is compared: lower case, no accents, Latin digits, no Arabic article, punctuation as spaces. */
export function headerKey(text: string): string {
  return foldText(latinDigits(cleanCell(text)))
    .split(' ')
    .map((word) => (/\p{Script=Arabic}/u.test(word) && word.startsWith('ال') && word.length > 3 ? word.slice(2) : word))
    .join(' ')
    .slice(0, 120);
}

// The titles met in agencies' files, in French, Arabic and English. One title means one field.
const TITLES: [ImportField, string][] = [
  ['civility', 'civilité,civ,titre,title,salutation,الصفة'],
  ['sex', 'sexe,genre,sex,gender,s,الجنس,النوع'],
  ['last_name', 'nom,nom de famille,nom famille,last name,lastname,surname,family name,الاسم العائلي,النسب,اسم العائلة,اللقب العائلي,الاسم العائلي بالفرنسية,nom latin,nom fr,nom (fr)'],
  ['first_name', 'prénom,prenom,prénoms,prenoms,first name,firstname,given name,given names,الاسم الشخصي,الاسم الشخصي بالفرنسية,prénom latin,prénom fr,prénom (fr)'],
  ['full_name', 'nom et prénom,nom et prenom,nom prénom,nom prenom,nom & prénom,nom complet,nom et prénoms,noms et prénoms,full name,name,pèlerin,pelerin,passager,client,voyageur,الاسم الكامل,الاسم والنسب,النسب والاسم,الاسم العائلي والشخصي,المعتمر,الحاج'],
  ['full_name_first', 'prénom et nom,prenom et nom,prénom nom,prenom nom,الاسم الشخصي والعائلي'],
  ['last_name_ar', 'nom arabe,nom (arabe),nom ar,nom (ar),nom en arabe,الاسم العائلي بالعربية,النسب بالعربية,last name arabic,last name (arabic)'],
  ['first_name_ar', 'prénom arabe,prénom (arabe),prénom ar,prénom (ar),prénom en arabe,الاسم الشخصي بالعربية,الاسم بالعربية,first name arabic,first name (arabic)'],
  ['birth_date', 'date de naissance,date naissance,né le,née le,né(e) le,ne le,naissance,ddn,date of birth,birth date,birthdate,dob,born,تاريخ الازدياد,تاريخ الميلاد,تاريخ الولادة,الازدياد'],
  ['birth_place', 'lieu de naissance,lieu naissance,né à,née à,né(e) à,place of birth,birth place,birthplace,مكان الازدياد,مكان الميلاد,مكان الولادة'],
  ['nationality', 'nationalité,nationalite,nat,nationality,citizenship,الجنسية'],
  ['cin', 'cin,cni,cnie,n° cin,n cin,numéro cin,numero cin,n° cni,carte nationale,carte d identité,n° carte nationale,id card,national id,id number,رقم البطاقة الوطنية,البطاقة الوطنية,رقم البطاقة,رقم ب و,ب و ت'],
  ['phone', 'téléphone,telephone,tél,tel,tél.,gsm,mobile,portable,n° téléphone,n° tél,n° tel,numéro de téléphone,téléphone 1,tel 1,tél 1,phone,phone number,cell,cell phone,الهاتف,رقم الهاتف,الجوال,المحمول,الهاتف المحمول,النقال'],
  ['phone2', 'téléphone 2,tel 2,tél 2,2ème téléphone,autre téléphone,tél fixe,tel fixe,fixe,téléphone fixe,phone 2,other phone,landline,الهاتف 2,هاتف آخر,الهاتف الثابت'],
  ['whatsapp', 'whatsapp,n° whatsapp,numéro whatsapp,whats app,واتساب,رقم الواتساب,الواتساب'],
  ['email', 'e-mail,email,mail,courriel,adresse e-mail,adresse email,adresse mail,email address,البريد الإلكتروني,البريد الالكتروني,الإيميل,الايميل'],
  ['address', 'adresse,adresse postale,domicile,address,street,العنوان,عنوان السكن'],
  ['city', 'ville,localité,city,town,المدينة'],
  ['profession', 'profession,métier,metier,fonction,job,occupation,المهنة,الوظيفة'],
  ['emergency_name', "contact d'urgence,personne à prévenir,personne a prevenir,à prévenir,emergency contact,emergency name,شخص للاتصال,الاتصال في حالة الطوارئ"],
  ['emergency_phone', "téléphone d'urgence,tél urgence,tel urgence,téléphone urgence,emergency phone,هاتف الطوارئ"],
  ['special_needs', 'besoins particuliers,besoin particulier,assistance,santé,sante,mobilité,fauteuil roulant,special needs,medical,احتياجات خاصة,الحالة الصحية'],
  ['notes', 'remarques,remarque,observations,observation,obs,notes,note,commentaire,commentaires,comments,comment,remarks,ملاحظات,ملاحظة'],
  [
    'passport_number',
    'passeport,n° passeport,n passeport,no passeport,numéro passeport,numéro de passeport,numero de passeport,n° de passeport,n° du passeport,passport,passport no,passport number,passport n°,passport #,رقم جواز السفر,جواز السفر,رقم الجواز,الجواز',
  ],
  ['passport_issued_on', "date de délivrance,délivré le,delivre le,date d'émission,date émission,date délivrance passeport,délivrance passeport,passport issue date,issue date,date of issue,issued on,تاريخ الإصدار,تاريخ إصدار الجواز,تاريخ التسليم"],
  [
    'passport_expires_on',
    "date d'expiration,date expiration,expiration,expire le,expiration passeport,date d'expiration passeport,date expiration passeport,validité passeport,validité,valable jusqu'au,passport expiry,passport expiry date,expiry date,expiry,date of expiry,expires on,expires,تاريخ انتهاء الجواز,تاريخ الانتهاء,تاريخ انتهاء الصلاحية,صلاحية الجواز,تاريخ نهاية الصلاحية",
  ],
  ['passport_country', "pays de délivrance,pays d'émission,pays passeport,pays du passeport,issuing country,passport country,country of issue,بلد الإصدار,بلد الجواز"],
  ['family_group', 'famille,dossier,n° dossier,n° famille,groupe,groupe familial,n° groupe,family,group,file,booking,رقم الملف,الملف,العائلة,الأسرة,المجموعة'],
  ['relation', 'lien,lien de parenté,lien parenté,parenté,lien familial,relation,relationship,القرابة,صلة القرابة,درجة القرابة'],
  ['room', 'chambre,type de chambre,type chambre,hébergement,room,room type,الغرفة,نوع الغرفة'],
];

let known: Map<string, ImportField> | null = null;
function knownTitles(): Map<string, ImportField> {
  if (known) return known;
  known = new Map();
  for (const [field, titles] of TITLES) for (const title of titles.split(',')) known.set(headerKey(title), field);
  return known;
}

/** What the agency answered before for a column title: a field, or null for "leave it out". */
export type RememberedTitles = ReadonlyMap<string, ImportField | null>;

/** The field a column title names, or null when it names none the program or the agency knows. */
export function fieldOfTitle(title: string, purpose: ImportPurpose, remembered: RememberedTitles): ImportField | null {
  const key = headerKey(title);
  if (key === '') return null;
  const field = remembered.has(key) ? remembered.get(key) : knownTitles().get(key);
  return field && isImportField(field, purpose) ? field : null;
}

/**
 * One field per column, left to right. A field is given once: when two columns carry the same title, the first keeps it
 * (two "Téléphone" columns become phone and phone2).
 */
export function guessMapping(titles: Cell[], purpose: ImportPurpose, remembered: RememberedTitles): (ImportField | null)[] {
  const taken = new Set<ImportField>();
  return titles.map((cell) => {
    let field = fieldOfTitle(cell.text, purpose, remembered);
    if (field === 'phone' && taken.has('phone')) field = 'phone2';
    if (!field || taken.has(field)) return null;
    taken.add(field);
    return field;
  });
}

const HEADER_SEARCH_ROWS = 30;

/**
 * The line that holds the column titles: the one, among the first lines, where most cells are titles the program or the
 * agency knows. Lists often open with a title line and an empty one. Falls back to the first line with two cells or more.
 * Lines are numbered from 1, as Excel shows them.
 */
export function guessHeaderRow(rows: Cell[][], purpose: ImportPurpose, remembered: RememberedTitles): number {
  let best = 0;
  let bestScore = 1;
  for (const [index, row] of rows.slice(0, HEADER_SEARCH_ROWS).entries()) {
    const score = guessMapping(row, purpose, remembered).filter(Boolean).length;
    if (score > bestScore) {
      best = index + 1;
      bestScore = score;
    }
  }
  if (best > 0) return best;
  const firstWide = rows.slice(0, HEADER_SEARCH_ROWS).findIndex((row) => row.filter((cell) => cell.text.trim() !== '').length >= 2);
  return firstWide >= 0 ? firstWide + 1 : 1;
}
