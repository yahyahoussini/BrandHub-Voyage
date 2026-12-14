// How a cell of an uploaded list becomes a value the person record takes: a day, a phone, a sex, a country, a family link.
// Each reader answers what it understood, or says that it could not: it never guesses silently and never throws.
import type { PersonRelation } from '@voyage/shared';
import { compactNumber, foldText, normalizePhone } from './common';
import { type Cell, serialToDay } from './import-file';

// ───────────────────────────── text ─────────────────────────────

/** Arabic-Indic (٠١٢…) and Persian (۰۱۲…) digits as 0–9. */
export function latinDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** A cell as a person meant it: no direction marks, no elongation, single spaces. */
export function cleanCell(text: string): string {
  return text
    .replace(/[​-‏‪-‮⁦-⁩﻿ـ]/g, '')
    .replace(/[\s ]+/g, ' ')
    .trim();
}

/** Whether a text is written in Arabic letters. */
export function isArabic(text: string): boolean {
  return /\p{Script=Arabic}/u.test(text);
}

/** The folded form of a word list, with the Arabic article dropped from each word, so "الزوجة" and "زوجة" are one entry. */
function key(text: string): string {
  return foldText(latinDigits(text))
    .split(' ')
    .map((word) => (isArabic(word) && word.startsWith('ال') && word.length > 3 ? word.slice(2) : word))
    .join(' ');
}

function table<T>(entries: [T, string][]): Map<string, T> {
  const map = new Map<string, T>();
  for (const [value, words] of entries) for (const word of words.split(',')) map.set(key(word), value);
  return map;
}

// ───────────────────────────── days ─────────────────────────────

const MONTHS = table<number>([
  [1, 'janvier,janv,jan,january,يناير,كانون الثاني'],
  [2, 'février,fevrier,févr,fevr,fév,fev,february,feb,فبراير,شباط'],
  [3, 'mars,mar,march,مارس,آذار'],
  [4, 'avril,avr,april,apr,أبريل,ابريل,نيسان'],
  [5, 'mai,may,ماي,مايو,أيار'],
  [6, 'juin,june,jun,يونيو,يونيه,حزيران'],
  [7, 'juillet,juil,juill,july,jul,يوليوز,يوليو,يوليه,تموز'],
  [8, 'août,aout,august,aug,غشت,أغسطس,آب'],
  [9, 'septembre,sept,sep,september,شتنبر,سبتمبر,أيلول'],
  [10, 'octobre,oct,october,أكتوبر,تشرين الأول'],
  [11, 'novembre,nov,november,نونبر,نوفمبر,تشرين الثاني'],
  [12, 'décembre,decembre,déc,dec,december,دجنبر,ديسمبر,كانون الأول'],
]);

export type DayRead = { kind: 'empty' } | { kind: 'day'; day: string } | { kind: 'year'; year: number } | { kind: 'bad' };

export interface DayOptions {
  /** A year written with two digits belongs to the past (a birth) or to the years ahead (an expiry). */
  twoDigitYear: 'past' | 'future';
  /** The year the import runs in. */
  thisYear: number;
}

function day(year: number, month: number, dayOfMonth: number): DayRead {
  if (year < 1000 || month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) return { kind: 'bad' };
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth));
  // 31/02 rolls over to March: the day typed does not exist.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== dayOfMonth) return { kind: 'bad' };
  return { kind: 'day', day: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}` };
}

function fullYear(text: string, options: DayOptions): number {
  const value = Number(text);
  if (text.length !== 2) return value;
  if (options.twoDigitYear === 'future') return 2000 + value;
  return 2000 + value <= options.thisYear ? 2000 + value : 1900 + value;
}

/**
 * The day a cell holds. Understood: a real Excel date, 2031-03-10, 10/03/2031, 10-3-31, 10.03.2031, 20310310, 10032031,
 * "10 mars 2031", "March 10, 2031", "١٠ مارس ٢٠٣١", and an Excel day number typed as text. Day comes before month, as in
 * Morocco, unless that is impossible (13 cannot be a month). A year alone is reported as such, not turned into a date.
 */
export function readDay(cell: Cell, options: DayOptions): DayRead {
  if (cell.date) return { kind: 'day', day: cell.date };
  let text = latinDigits(cleanCell(cell.text));
  if (text === '') return { kind: 'empty' };
  // "1985-04-12 00:00:00" and "12/04/1985 00:00": the hour of a birth or an expiry is never meant.
  text = text.replace(/[T\s]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm|z)?$/i, '').trim();

  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return day(Number(m[1]), Number(m[2]), Number(m[3]));

  m = /^(\d{1,2})[\s./-]+(\d{1,2})[\s./-]+(\d{4}|\d{2})$/.exec(text);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = fullYear(m[3] as string, options);
    return a <= 12 && b > 12 ? day(year, a, b) : day(year, b, a);
  }

  if (/^\d{8}$/.test(text)) {
    const asIso = day(Number(text.slice(0, 4)), Number(text.slice(4, 6)), Number(text.slice(6, 8)));
    if (asIso.kind === 'day' && asIso.day >= '1900' && asIso.day < '2101') return asIso;
    return day(Number(text.slice(4, 8)), Number(text.slice(2, 4)), Number(text.slice(0, 2)));
  }
  if (/^\d{4}$/.test(text)) {
    const year = Number(text);
    return year >= 1900 && year <= 2100 ? { kind: 'year', year } : { kind: 'bad' };
  }
  // A date cell that lost its format shows Excel's day number: 31121 is 15 March 1985.
  if (/^\d{5}$/.test(text)) {
    const fromSerial = serialToDay(Number(text));
    return fromSerial ? { kind: 'day', day: fromSerial } : { kind: 'bad' };
  }

  // "10 mars 2031", "1er janvier 1960", "10-mars-31".
  m = /^(\d{1,2})(?:er|st|nd|rd|th)?[\s./,-]+(\D+?)[\s./,-]+(\d{4}|\d{2})$/i.exec(text);
  if (m) {
    const month = MONTHS.get(key(m[2] as string));
    return month ? day(fullYear(m[3] as string, options), month, Number(m[1])) : { kind: 'bad' };
  }
  // "March 10, 2031".
  m = /^(\D+?)[\s.]+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{4})$/i.exec(text);
  if (m) {
    const month = MONTHS.get(key(m[1] as string));
    return month ? day(Number(m[3]), month, Number(m[2])) : { kind: 'bad' };
  }
  return { kind: 'bad' };
}

// ───────────────────────────── sex and civility ─────────────────────────────

const SEXES = table<'M' | 'F'>([
  ['M', 'm,h,homme,masculin,male,man,garçon,garcon,mr,monsieur,ذكر,رجل,ولد'],
  ['F', 'f,femme,féminin,feminin,female,woman,fille,mme,madame,mlle,mademoiselle,أنثى,انثى,أنثي,امرأة,بنت'],
]);

const CIVILITIES = table<'M' | 'MME' | 'MLLE' | 'ENF'>([
  ['M', 'm,mr,monsieur,sir,السيد,سيد'],
  ['MME', 'mme,madame,mrs,ms,السيدة,سيدة'],
  ['MLLE', 'mlle,melle,mademoiselle,miss,الآنسة,آنسة'],
  ['ENF', 'enf,enfant,child,bébé,bebe,baby,inf,طفل,طفلة,رضيع'],
]);

/** undefined = the cell is empty; null = something is written that is not a sex. */
export function readSex(text: string): 'M' | 'F' | null | undefined {
  const k = key(cleanCell(text));
  if (k === '') return undefined;
  return SEXES.get(k) ?? null;
}

export function readCivility(text: string): 'M' | 'MME' | 'MLLE' | 'ENF' | null | undefined {
  const k = key(cleanCell(text));
  if (k === '') return undefined;
  return CIVILITIES.get(k) ?? null;
}

// ───────────────────────────── phones, numbers, e-mail ─────────────────────────────

export interface PhonesRead {
  /** The numbers understood, in the order written, each in the one form the records use. */
  phones: string[];
  /** Something else was written that is not a phone number. */
  bad: boolean;
}

/** One cell often holds two numbers ("0661… / 0522…"), and Excel drops the first 0 of a number it took for a figure. */
export function readPhones(text: string): PhonesRead {
  const phones: string[] = [];
  let bad = false;
  // Two numbers on two lines of one cell are two numbers: the line break is kept as a separator before the cell is tidied.
  for (const part of latinDigits(cleanCell(text.replace(/[\r\n]+/g, ' / '))).split(/[/;,|]|\s+(?:ou|or|et|and|و)\s+/)) {
    let candidate = part.trim();
    if (candidate === '') continue;
    if (/^[5-7]\d{8}$/.test(candidate)) candidate = `0${candidate}`;
    const phone = normalizePhone(candidate);
    if (!phone) bad = true;
    else if (!phones.includes(phone)) phones.push(phone);
  }
  return { phones, bad };
}

/**
 * A CIN or a passport number: letters and digits, upper case, without the spaces and dashes people add. null = not one.
 * A list often holds a word where the number is missing ("en cours", "néant"): a number has at least one digit.
 */
export function readIdNumber(text: string): string | null | undefined {
  const compact = compactNumber(latinDigits(cleanCell(text)));
  if (compact === '') return undefined;
  return /^[A-Z0-9]{3,30}$/.test(compact) && /\d/.test(compact) ? compact : null;
}

export function readEmail(text: string): string | null | undefined {
  const value = cleanCell(text).toLowerCase();
  if (value === '') return undefined;
  return value.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(value) ? value : null;
}

// ───────────────────────────── names ─────────────────────────────

// Words that open a family name and never stand alone: "El Idrissi", "Ait Ben Haddou", "بن علي".
const PARTICLES = new Set(['el', 'al', 'ait', 'ben', 'bel', 'bou', 'bin', 'ibn', 'ould', 'oulad', 'ouled', 'abou', 'abu', 'de', 'du', 'van', 'von', 'بن', 'ابن', 'ايت', 'ولد', 'اولاد', 'ابو', 'بو', 'ال'].map(foldText));
const isParticle = (word: string): boolean => PARTICLES.has(foldText(word));

export interface NameRead {
  first_name: string;
  last_name: string;
  /** The cut between family name and first name is a guess someone should look at. */
  guessed: boolean;
}

/**
 * Cuts "BENALI Ahmed", "Benali, Ahmed" or "Fatima Zahra El Idrissi" into family name and first name.
 * A comma decides; then capitals (a family name typed in capitals beside a first name that is not); then `order`,
 * keeping "El", "Ait", "Ben"… with the family name they open. null when there is only one word.
 */
export function splitFullName(text: string, order: 'last_first' | 'first_last'): NameRead | null {
  const value = cleanCell(text);
  const comma = value.indexOf(',');
  if (comma > 0 && comma < value.length - 1) {
    const last = value.slice(0, comma).trim();
    const first = value.slice(comma + 1).trim();
    return last && first ? { last_name: last, first_name: first, guessed: false } : null;
  }
  const words = value.split(' ').filter(Boolean);
  if (words.length < 2) return null;

  const shouts = words.map((word) => /\p{Lu}/u.test(word) && word === word.toUpperCase() && word !== word.toLowerCase() && word.replace(/[^\p{L}]/gu, '').length >= 2);
  const count = shouts.filter(Boolean).length;
  if (count > 0 && count < words.length) {
    const lead = shouts.indexOf(false);
    const trail = shouts.lastIndexOf(false);
    // Capitals first: "BEN ALI Ahmed". Capitals last: "Ahmed BEN ALI".
    if (shouts.slice(0, lead).every(Boolean) && lead === count) return { last_name: words.slice(0, lead).join(' '), first_name: words.slice(lead).join(' '), guessed: false };
    if (shouts.slice(trail + 1).every(Boolean) && words.length - trail - 1 === count) return { last_name: words.slice(trail + 1).join(' '), first_name: words.slice(0, trail + 1).join(' '), guessed: false };
  }

  if (order === 'last_first') {
    let end = 0;
    while (end < words.length - 2 && isParticle(words[end] as string)) end += 1;
    return { last_name: words.slice(0, end + 1).join(' '), first_name: words.slice(end + 1).join(' '), guessed: words.length - end > 2 };
  }
  let start = words.length - 1;
  while (start > 1 && isParticle(words[start - 1] as string)) start -= 1;
  return { last_name: words.slice(start).join(' '), first_name: words.slice(0, start).join(' '), guessed: start > 1 };
}

// ───────────────────────────── countries ─────────────────────────────

// ISO 3166-1: two letters then the three letters passports print.
const CODES =
  'ADAND AEARE AFAFG AGATG AIAIA ALALB AMARM AOAGO AQATA ARARG ASASM ATAUT AUAUS AWABW AXALA AZAZE BABIH BBBRB BDBGD BEBEL BFBFA BGBGR BHBHR BIBDI BJBEN BLBLM BMBMU BNBRN BOBOL BQBES BRBRA BSBHS BTBTN BVBVT BWBWA BYBLR BZBLZ CACAN CCCCK CDCOD CFCAF CGCOG CHCHE CICIV CKCOK CLCHL CMCMR CNCHN COCOL CRCRI CUCUB CVCPV CWCUW CXCXR CYCYP CZCZE DEDEU DJDJI DKDNK DMDMA DODOM DZDZA ECECU EEEST EGEGY EHESH ERERI ESESP ETETH FIFIN FJFJI FKFLK FMFSM FOFRO FRFRA GAGAB GBGBR GDGRD GEGEO GFGUF GGGGY GHGHA GIGIB GLGRL GMGMB GNGIN GPGLP GQGNQ GRGRC GSSGS GTGTM GUGUM GWGNB GYGUY HKHKG HMHMD HNHND HRHRV HTHTI HUHUN IDIDN IEIRL ILISR IMIMN ININD IOIOT IQIRQ IRIRN ISISL ITITA JEJEY JMJAM JOJOR JPJPN KEKEN KGKGZ KHKHM KIKIR KMCOM KNKNA KPPRK KRKOR KWKWT KYCYM KZKAZ LALAO LBLBN LCLCA LILIE LKLKA LRLBR LSLSO LTLTU LULUX LVLVA LYLBY MAMAR MCMCO MDMDA MEMNE MFMAF MGMDG MHMHL MKMKD MLMLI MMMMR MNMNG MOMAC MPMNP MQMTQ MRMRT MSMSR MTMLT MUMUS MVMDV MWMWI MXMEX MYMYS MZMOZ NANAM NCNCL NENER NFNFK NGNGA NINIC NLNLD NONOR NPNPL NRNRU NUNIU NZNZL OMOMN PAPAN PEPER PFPYF PGPNG PHPHL PKPAK PLPOL PMSPM PNPCN PRPRI PSPSE PTPRT PWPLW PYPRY QAQAT REREU ROROU RSSRB RURUS RWRWA SASAU SBSLB SCSYC SDSDN SESWE SGSGP SHSHN SISVN SJSJM SKSVK SLSLE SMSMR SNSEN SOSOM SRSUR SSSSD STSTP SVSLV SXSXM SYSYR SZSWZ TCTCA TDTCD TFATF TGTGO THTHA TJTJK TKTKL TLTLS TMTKM TNTUN TOTON TRTUR TTTTO TVTUV TWTWN TZTZA UAUKR UGUGA UMUMI USUSA UYURY UZUZB VAVAT VCVCT VEVEN VGVGB VIVIR VNVNM VUVUT WFWLF WSWSM YEYEM YTMYT ZAZAF ZMZMB ZWZWE';

// How lists name a nationality rather than a country, for the countries Moroccan agencies meet.
const NATIONALITY_WORDS: [string, string][] = [
  ['MAR', 'marocain,marocaine,moroccan,مغربي,مغربية'],
  ['DZA', 'algérien,algérienne,algerian,جزائري,جزائرية'],
  ['TUN', 'tunisien,tunisienne,tunisian,تونسي,تونسية'],
  ['LBY', 'libyen,libyenne,libyan,ليبي,ليبية'],
  ['MRT', 'mauritanien,mauritanienne,mauritanian,موريتاني,موريتانية'],
  ['EGY', 'égyptien,égyptienne,egyptian,مصري,مصرية'],
  ['SEN', 'sénégalais,sénégalaise,senegalese,سنغالي,سنغالية'],
  ['MLI', 'malien,malienne,malian,مالي,مالية'],
  ['CIV', 'ivoirien,ivoirienne,ivorian,cote d ivoire,ivory coast,إيفواري,إيفوارية'],
  ['GIN', 'guinéen,guinéenne,guinean,غيني,غينية'],
  ['FRA', 'français,française,french,فرنسي,فرنسية'],
  ['ESP', 'espagnol,espagnole,spanish,إسباني,إسبانية'],
  ['ITA', 'italien,italienne,italian,إيطالي,إيطالية'],
  ['BEL', 'belge,belgian,بلجيكي,بلجيكية'],
  ['NLD', 'néerlandais,néerlandaise,hollandais,hollandaise,dutch,holland,hollande,هولندي,هولندية'],
  ['DEU', 'allemand,allemande,german,ألماني,ألمانية'],
  ['GBR', 'britannique,british,anglais,anglaise,english,uk,angleterre,england,grande bretagne,great britain,بريطاني,بريطانية,إنجليزي,إنجليزية'],
  ['CHE', 'suisse,swiss,سويسري,سويسرية'],
  ['PRT', 'portugais,portugaise,portuguese,برتغالي,برتغالية'],
  ['USA', 'américain,américaine,american,usa,us,etats unis,états unis d amérique,united states of america,أمريكي,أمريكية'],
  ['CAN', 'canadien,canadienne,canadian,كندي,كندية'],
  ['TUR', 'turc,turque,turkish,turkey,تركي,تركية'],
  ['SAU', 'saoudien,saoudienne,saudi,سعودي,سعودية'],
  ['ARE', 'émirati,émiratie,emirati,emirats,émirats,uae,إماراتي,إماراتية'],
  ['QAT', 'qatari,qatarie,قطري,قطرية'],
  ['KWT', 'koweïtien,koweïtienne,kuwaiti,كويتي,كويتية'],
  ['SYR', 'syrien,syrienne,syrian,سوري,سورية'],
  ['JOR', 'jordanien,jordanienne,jordanian,أردني,أردنية'],
  ['LBN', 'libanais,libanaise,lebanese,لبناني,لبنانية'],
  ['PSE', 'palestinien,palestinienne,palestinian,palestine,فلسطيني,فلسطينية,فلسطين'],
  ['IRQ', 'irakien,irakienne,iraqi,عراقي,عراقية'],
  ['SDN', 'soudanais,soudanaise,sudanese,سوداني,سودانية'],
];

let countries: Map<string, string> | null = null;

/** Every way a country is named in the lists: its codes, its name in French, English and Arabic, and the common adjectives. */
function countryTable(): Map<string, string> {
  if (countries) return countries;
  const map = new Map<string, string>();
  const names = ['fr', 'en', 'ar'].map((language) => new Intl.DisplayNames([language], { type: 'region' }));
  for (const pair of CODES.split(' ')) {
    const alpha2 = pair.slice(0, 2);
    const alpha3 = pair.slice(2);
    map.set(key(alpha3), alpha3);
    for (const display of names) {
      const name = display.of(alpha2);
      if (name && name !== alpha2) map.set(key(name), alpha3);
    }
  }
  // Two letters come after the names: "MA" is Morocco, but a name spelled like a code keeps its meaning.
  for (const pair of CODES.split(' ')) if (!map.has(key(pair.slice(0, 2)))) map.set(key(pair.slice(0, 2)), pair.slice(2));
  for (const [alpha3, words] of NATIONALITY_WORDS) for (const word of words.split(',')) map.set(key(word), alpha3);
  countries = map;
  return map;
}

/** The three-letter code of a country or a nationality, however it is written. null = not recognised. */
export function readCountry(text: string): string | null | undefined {
  const k = key(cleanCell(text));
  if (k === '') return undefined;
  return countryTable().get(k) ?? null;
}

// ───────────────────────────── family and room ─────────────────────────────

/** What a row says of its link to the head of its family: a relation, or that the row is the head. */
export type RelationRead = PersonRelation | 'head';

const RELATIONS = table<RelationRead>([
  ['head', 'chef,chef de famille,chef de groupe,titulaire,responsable,principal,head,lead,self,lui même,elle même,رب الأسرة,رب الاسرة,المسؤول,نفسه,نفسها'],
  ['spouse', 'épouse,epouse,époux,epoux,mari,femme,conjoint,conjointe,wife,husband,spouse,زوج,زوجة,زوجته,زوجها'],
  ['child', 'fils,fille,enfant,son,daughter,child,ابن,ابنة,بنت,ابنه,ابنته,ولد,طفل,طفلة'],
  ['parent', 'père,pere,mère,mere,parent,father,mother,أب,أم,والد,والدة,ام,اب,والده,والدته'],
  ['sibling', 'frère,frere,sœur,soeur,brother,sister,أخ,أخت,اخ,اخت,أخوه,أخته'],
  ['grandparent', 'grand père,grand pere,grand mère,grand mere,grand parent,grandfather,grandmother,جد,جدة'],
  ['grandchild', 'petit fils,petite fille,petit enfant,grandson,granddaughter,grandchild,حفيد,حفيدة'],
  ['mahram', 'mahram,mahrem,محرم'],
  ['guardian', 'tuteur,tutrice,guardian,ولي,وصي'],
  ['other_family', 'oncle,tante,neveu,nièce,niece,cousin,cousine,beau père,belle mère,beau frère,belle sœur,belle soeur,gendre,belle fille,uncle,aunt,nephew,famille,family,عم,عمة,خال,خالة,ابن العم,ابن الخال,صهر,قريب,قريبة'],
]);

/** undefined = empty; null = a word that names no link the records know. */
export function readRelation(text: string): RelationRead | null | undefined {
  const k = key(cleanCell(text));
  if (k === '') return undefined;
  return RELATIONS.get(k) ?? null;
}

const ROOMS = table<number>([
  [0, 'sans lit,no bed,بدون سرير'],
  [1, '1,single,simple,individuelle,individuel,sgl,seul,فردية,مفردة'],
  [2, '2,double,dbl,twin,ثنائية,مزدوجة'],
  [3, '3,triple,tpl,trp,ثلاثية'],
  [4, '4,quadruple,quad,qdp,qpl,رباعية'],
  [5, '5,quintuple,quint,خماسية'],
  [6, '6,sextuple,سداسية'],
]);

/** The room type a traveller asks for, as the number of beds in the room (0 = no bed of their own). */
export function readRoom(text: string): number | null | undefined {
  const k = key(cleanCell(text));
  if (k === '') return undefined;
  // "Chambre double", "غرفة ثنائية", "double room": the word for the room adds nothing.
  const bare = k.replace(/^(chambre|room|ch|غرفة) /, '').replace(/ (room|bed|beds|lits|lit|pax)$/, '');
  return ROOMS.get(k) ?? ROOMS.get(bare) ?? null;
}
