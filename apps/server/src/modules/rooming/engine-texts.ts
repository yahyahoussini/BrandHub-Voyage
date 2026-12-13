// The sentences the rooming engine writes into a proposal (why a room is made, why a traveller is left out), in the
// three languages of the product. The engine stores them as text on the draft, so they are written in the language
// of the person who asked for the proposal.
import type { Locale } from '@voyage/shared';

export interface EngineTexts {
  size(capacity: number): string;
  traveller: string;
  aTraveller: string;
  askedToShare(refs: string[]): string;
  shareGroup(group: string, refs: string[]): string;
  family(refs: string[]): string;
  named(name: string, refs: string[]): string;
  bedsNeeded(needed: number, size: string, capacity: number): string;
  sizeSubstituted(wanted: string, used: string): string;
  oneMoreNeeded(wanted: string): string;
  joinedTheRest(names: string, family: boolean): string;
  mixedGroup(name: string): string;
  askedApart(name: string): string;
  noBedNextToAdult(size: string, name: string): string;
  splitOver(name: string, size: string, rooms: number): string;
  largerThan(name: string, count: number, size: string, index: number, rooms: number): string;
  inTheSizeBought(name: string, count: number, size: string): string;
  keptWithFreeBeds(name: string, size: string, free: number): string;
  keptChildFamilyOnly(name: string, size: string): string;
  groupOf(name: string, count: number): string;
  poolBase(men: boolean, size: string): string;
  partFilled(used: number, capacity: number): string;
  keptTogether(reason: string, groups: string): string;
}

const enFiles = (refs: string[]): string => (refs.length === 1 ? `file ${refs[0]}` : `files ${refs.join(', ')}`);

const EN: EngineTexts = {
  size: (c) => ({ 1: 'single', 2: 'double', 3: 'triple', 4: 'quad', 5: 'quint', 6: 'six-bed' })[c] ?? `${c}-bed`,
  traveller: 'traveller',
  aTraveller: 'a traveller',
  askedToShare: (r) => `travellers of ${enFiles(r)} who asked to share`,
  shareGroup: (g, r) => `share group ${g} of ${enFiles(r)}`.replace('  ', ' '),
  family: (r) => `family on ${enFiles(r)}`,
  named: (n, r) => `${n} (${enFiles(r)})`,
  bedsNeeded: (n, s, c) => `${n} beds are needed and a ${s} has ${c}`,
  sizeSubstituted: (w, o) => `No ${w} is left in the rooms held: a ${o} is used`,
  oneMoreNeeded: (w) => `No room of a fitting size is left in the rooms held: one more ${w} is needed`,
  joinedTheRest: (names, fam) => `${names} joined the rest of the ${fam ? 'family' : 'group'} in this room`,
  mixedGroup: (n) => `${n} has men and women who are neither spouses nor mahram of each other: record the relation, or place them by hand`,
  askedApart: (n) => `Travellers of ${n} asked to be apart: place the children by hand`,
  noBedNextToAdult: (s, n) => `No bed is left next to an adult of the family in a ${s}: the size bought is too small for ${n}`,
  splitOver: (n, s, r) => `${n}, larger than the ${s} bought and split over ${r} rooms`,
  largerThan: (n, c, s, i, r) => `${n} (${c} travellers) is larger than the ${s} bought: room ${i} of ${r}`,
  inTheSizeBought: (n, c, s) => `${n}: ${c} travellers in the ${s} bought`,
  keptWithFreeBeds: (n, s, k) => `${n}: kept together in the ${s} bought, ${k} bed${k > 1 ? 's' : ''} free`,
  keptChildFamilyOnly: (n, s) => `${n}: kept together in the ${s} bought, a child can only share with their own family`,
  groupOf: (n, c) => `${n} (${c} travellers)`,
  poolBase: (men, s) => `${men ? 'Men' : 'Women'} who bought a ${s}`,
  partFilled: (u, c) => `${u} of ${c} beds: left part-filled rather than upgraded or mixed`,
  keptTogether: (r, g) => `${r}; ${g} kept together`,
};

const FR_SIZES: Record<number, string> = { 1: 'individuelle', 2: 'double', 3: 'triple', 4: 'quadruple', 5: 'quintuple', 6: 'de 6 lits' };
const frSize = (c: number): string => `chambre ${FR_SIZES[c] ?? `de ${c} lits`}`;

const frOfFiles = (refs: string[]): string => (refs.length === 1 ? `du dossier ${refs[0]}` : `des dossiers ${refs.join(', ')}`);

const FR: EngineTexts = {
  size: frSize,
  traveller: 'voyageur',
  aTraveller: 'un voyageur',
  askedToShare: (r) => `voyageurs ${frOfFiles(r)} qui ont demandé à partager`,
  shareGroup: (g, r) => `groupe de partage ${g} ${frOfFiles(r)}`.replace('  ', ' '),
  family: (r) => `famille ${frOfFiles(r)}`,
  named: (n, r) => `${n} (${r.length === 1 ? `dossier ${r[0]}` : `dossiers ${r.join(', ')}`})`,
  bedsNeeded: (n, s, c) => `Il faut ${n} lits et une ${s} en a ${c}`,
  sizeSubstituted: (w, o) => `Plus de ${w} parmi les chambres réservées : une ${o} est utilisée`,
  oneMoreNeeded: (w) => `Plus de chambre de la bonne taille parmi les chambres réservées : il faut une ${w} de plus`,
  joinedTheRest: (names, fam) => `${names} rejoint le reste ${fam ? 'de la famille' : 'du groupe'} dans cette chambre`,
  mixedGroup: (n) => `${n} compte des hommes et des femmes qui ne sont ni époux ni mahram l'un de l'autre : enregistrez le lien de parenté ou placez-les à la main`,
  askedApart: (n) => `Des voyageurs de ${n} ont demandé à être séparés : placez les enfants à la main`,
  noBedNextToAdult: (s, n) => `Plus de lit à côté d'un adulte de la famille dans une ${s} : la taille achetée est trop petite pour ${n}`,
  splitOver: (n, s, r) => `${n}, plus nombreux que la ${s} achetée, réparti sur ${r} chambres`,
  largerThan: (n, c, s, i, r) => `${n} (${c} voyageurs) dépasse la ${s} achetée : chambre ${i} sur ${r}`,
  inTheSizeBought: (n, c, s) => `${n} : ${c} voyageurs dans la ${s} achetée`,
  keptWithFreeBeds: (n, s, k) => `${n} : gardés ensemble dans la ${s} achetée, ${k} lit${k > 1 ? 's' : ''} libre${k > 1 ? 's' : ''}`,
  keptChildFamilyOnly: (n, s) => `${n} : gardés ensemble dans la ${s} achetée, un enfant ne partage qu'avec sa propre famille`,
  groupOf: (n, c) => `${n} (${c} voyageurs)`,
  poolBase: (men, s) => `${men ? 'Hommes' : 'Femmes'} ayant acheté une ${s}`,
  partFilled: (u, c) => `${u} lit${u > 1 ? 's' : ''} sur ${c} : laissée incomplète plutôt que surclassée ou mixte`,
  keptTogether: (r, g) => `${r} ; ${g} gardés ensemble`,
};

const AR_SIZES: Record<number, string> = { 1: 'غرفة فردية', 2: 'غرفة ثنائية', 3: 'غرفة ثلاثية', 4: 'غرفة رباعية', 5: 'غرفة خماسية', 6: 'غرفة سداسية' };
const arSize = (c: number): string => AR_SIZES[c] ?? `غرفة من ${c} أسرّة`;

const arFiles = (refs: string[]): string => (refs.length === 1 ? `الملف ${refs[0]}` : `الملفات ${refs.join('، ')}`);

const AR: EngineTexts = {
  size: arSize,
  traveller: 'مسافر',
  aTraveller: 'مسافر',
  askedToShare: (r) => `مسافرو ${arFiles(r)} الذين طلبوا السكن معًا`,
  shareGroup: (g, r) => `مجموعة السكن ${g} من ${arFiles(r)}`.replace('  ', ' '),
  family: (r) => `عائلة ${arFiles(r)}`,
  named: (n, r) => `${n} (${arFiles(r)})`,
  bedsNeeded: (n, s, c) => `يلزم ${n} أسرّة، و${s} فيها ${c}`,
  sizeSubstituted: (w, o) => `لم تبق ${w} ضمن الغرف المحجوزة: استُعملت ${o}`,
  oneMoreNeeded: (w) => `لم تبق غرفة بالحجم المناسب ضمن الغرف المحجوزة: تلزم ${w} إضافية`,
  joinedTheRest: (names, fam) => `${names} التحق ببقية ${fam ? 'العائلة' : 'المجموعة'} في هذه الغرفة`,
  mixedGroup: (n) => `في ${n} رجال ونساء ليسوا أزواجًا ولا محارم لبعضهم: سجّل صلة القرابة أو ضعهم يدويًا`,
  askedApart: (n) => `طلب مسافرون من ${n} السكن منفصلين: ضع الأطفال يدويًا`,
  noBedNextToAdult: (s, n) => `لم يبق سرير بجانب بالغ من العائلة في ${s}: الحجم المشترى صغير على ${n}`,
  splitOver: (n, s, r) => `${n} أكبر من ${s} المشتراة، موزعة على ${r} غرف`,
  largerThan: (n, c, s, i, r) => `${n} (${c} مسافرين) أكبر من ${s} المشتراة: الغرفة ${i} من ${r}`,
  inTheSizeBought: (n, c, s) => `${n}: ${c} مسافرين في ${s} المشتراة`,
  keptWithFreeBeds: (n, s, k) => `${n}: معًا في ${s} المشتراة، ${k === 1 ? 'سرير واحد فارغ' : `${k} أسرّة فارغة`}`,
  keptChildFamilyOnly: (n, s) => `${n}: معًا في ${s} المشتراة، فالطفل لا يسكن إلا مع عائلته`,
  groupOf: (n, c) => `${n} (${c} مسافرين)`,
  poolBase: (men, s) => `${men ? 'رجال' : 'نساء'} اشتروا ${s}`,
  partFilled: (u, c) => `${u} من ${c} أسرّة: تُركت غير مكتملة بدل الترقية أو الاختلاط`,
  keptTogether: (r, g) => `${r}؛ ${g} معًا`,
};

export function engineTexts(locale: Locale | undefined): EngineTexts {
  if (locale === 'fr') return FR;
  if (locale === 'ar') return AR;
  return EN;
}
