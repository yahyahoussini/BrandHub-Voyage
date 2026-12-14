// How the cells of an uploaded list are read: the spellings below are the ones agencies' own files use.
import { describe, expect, it } from 'vitest';
import { cleanCell, isArabic, latinDigits, readCivility, readCountry, readDay, readEmail, readIdNumber, readPhones, readRelation, readRoom, readSex, splitFullName } from '../src/modules/crm/import-values';

const birth = { twoDigitYear: 'past', thisYear: 2026 } as const;
const expiry = { twoDigitYear: 'future', thisYear: 2026 } as const;
const day = (text: string, options: typeof birth | typeof expiry = birth) => readDay({ text }, options);

describe('text', () => {
  it('reads Arabic-Indic and Persian digits as figures', () => {
    expect(latinDigits('١٥/٠٨/١٩٦٠')).toBe('15/08/1960');
    expect(latinDigits('۱۲۳')).toBe('123');
  });

  it('removes direction marks, elongation and doubled spaces', () => {
    expect(cleanCell('‏  بنعليــ   أحمد ‎')).toBe('بنعلي أحمد');
    expect(cleanCell('EL IDRISSI\n Fatima')).toBe('EL IDRISSI Fatima');
  });

  it('tells Arabic writing from Latin', () => {
    expect(isArabic('فاطمة')).toBe(true);
    expect(isArabic('Fatima 2')).toBe(false);
  });
});

describe('days', () => {
  it('takes a real Excel date as it is', () => {
    expect(readDay({ text: '46000', date: '1985-04-12' }, birth)).toEqual({ kind: 'day', day: '1985-04-12' });
  });

  it('reads the day first, as Morocco writes it', () => {
    expect(day('28/02/2016')).toEqual({ kind: 'day', day: '2016-02-28' });
    expect(day('15-08-1962')).toEqual({ kind: 'day', day: '1962-08-15' });
    expect(day('5.3.1990')).toEqual({ kind: 'day', day: '1990-03-05' });
    expect(day('05 03 1990')).toEqual({ kind: 'day', day: '1990-03-05' });
    expect(day('31/12/2031', expiry)).toEqual({ kind: 'day', day: '2031-12-31' });
  });

  it('reads month first only when the day cannot be a month', () => {
    expect(day('03/25/1990')).toEqual({ kind: 'day', day: '1990-03-25' });
    expect(day('25/03/1990')).toEqual({ kind: 'day', day: '1990-03-25' });
  });

  it('reads the year first and dates without separators', () => {
    expect(day('1985-04-12')).toEqual({ kind: 'day', day: '1985-04-12' });
    expect(day('٢٠٣٠/٠٦/٠١', expiry)).toEqual({ kind: 'day', day: '2030-06-01' });
    expect(day('19850412')).toEqual({ kind: 'day', day: '1985-04-12' });
    expect(day('12041985')).toEqual({ kind: 'day', day: '1985-04-12' });
    expect(day('1985-04-12 00:00:00')).toEqual({ kind: 'day', day: '1985-04-12' });
    expect(day('12/04/1985 00:00')).toEqual({ kind: 'day', day: '1985-04-12' });
    expect(day('1985-04-12T00:00:00.000Z')).toEqual({ kind: 'day', day: '1985-04-12' });
  });

  it('reads months written in French, English and Arabic', () => {
    expect(day('3 mars 1979')).toEqual({ kind: 'day', day: '1979-03-03' });
    expect(day('1er août 1960')).toEqual({ kind: 'day', day: '1960-08-01' });
    expect(day('12-févr-1988')).toEqual({ kind: 'day', day: '1988-02-12' });
    expect(day('12 April 1957')).toEqual({ kind: 'day', day: '1957-04-12' });
    expect(day('December 1, 1999')).toEqual({ kind: 'day', day: '1999-12-01' });
    expect(day('Mar 5, 2031', expiry)).toEqual({ kind: 'day', day: '2031-03-05' });
    expect(day('12 يناير 1965')).toEqual({ kind: 'day', day: '1965-01-12' });
    expect(day('٣ غشت ١٩٩٢')).toEqual({ kind: 'day', day: '1992-08-03' });
    expect(day('20 دجنبر 2029', expiry)).toEqual({ kind: 'day', day: '2029-12-20' });
    expect(day('5 يوليوز 2001')).toEqual({ kind: 'day', day: '2001-07-05' });
    expect(day('7 أغسطس 1970')).toEqual({ kind: 'day', day: '1970-08-07' });
    expect(day('2 كانون الثاني 1980')).toEqual({ kind: 'day', day: '1980-01-02' });
  });

  it('puts a two-digit year in the past for a birth and ahead for an expiry', () => {
    expect(day('9/1/01')).toEqual({ kind: 'day', day: '2001-01-09' });
    expect(day('9/1/62')).toEqual({ kind: 'day', day: '1962-01-09' });
    expect(day('9/1/26')).toEqual({ kind: 'day', day: '2026-01-09' });
    expect(day('9/1/27')).toEqual({ kind: 'day', day: '1927-01-09' });
    expect(day('9/1/31', expiry)).toEqual({ kind: 'day', day: '2031-01-09' });
  });

  it('reads the day number Excel shows when a date lost its format', () => {
    expect(day('31149')).toEqual({ kind: 'day', day: '1985-04-12' });
  });

  it('says so when only the year is written', () => {
    expect(day('1958')).toEqual({ kind: 'year', year: 1958 });
    expect(day('١٩٥٨')).toEqual({ kind: 'year', year: 1958 });
  });

  it('refuses days that do not exist and text that is not a day', () => {
    expect(day('31/02/1980')).toEqual({ kind: 'bad' });
    expect(day('29/02/2023')).toEqual({ kind: 'bad' });
    expect(day('29/02/2024')).toEqual({ kind: 'day', day: '2024-02-29' });
    expect(day('32/01/1980')).toEqual({ kind: 'bad' });
    expect(day('12 brumaire 1980')).toEqual({ kind: 'bad' });
    expect(day('vers 1960')).toEqual({ kind: 'bad' });
    expect(day('0958')).toEqual({ kind: 'bad' });
    expect(day('inconnue')).toEqual({ kind: 'bad' });
  });

  it('knows an empty cell from a bad one', () => {
    expect(day('')).toEqual({ kind: 'empty' });
    expect(day(' ‏ ')).toEqual({ kind: 'empty' });
  });
});

describe('sex and civility', () => {
  it('reads the sex in three languages', () => {
    for (const word of ['M', 'm', 'H', 'Homme', 'Masculin', 'male', 'ذكر', 'Mr']) expect(readSex(word)).toBe('M');
    for (const word of ['F', 'Femme', 'Féminin', 'FEMININ', 'female', 'أنثى', 'انثى', 'Mme']) expect(readSex(word)).toBe('F');
  });

  it('knows empty from unreadable', () => {
    expect(readSex('  ')).toBeUndefined();
    expect(readSex('X')).toBeNull();
    expect(readSex('oui')).toBeNull();
  });

  it('reads the civility', () => {
    expect(readCivility('M.')).toBe('M');
    expect(readCivility('Mr')).toBe('M');
    expect(readCivility('Mme')).toBe('MME');
    expect(readCivility('MLLE')).toBe('MLLE');
    expect(readCivility('Enfant')).toBe('ENF');
    expect(readCivility('السيدة')).toBe('MME');
    expect(readCivility('Dr')).toBeNull();
    expect(readCivility('')).toBeUndefined();
  });
});

describe('phones', () => {
  it('writes every Moroccan spelling one way', () => {
    expect(readPhones('0600000101')).toEqual({ phones: ['+212600000101'], bad: false });
    expect(readPhones('06 00 00 01 01')).toEqual({ phones: ['+212600000101'], bad: false });
    expect(readPhones('+212 6 00 00 01 06')).toEqual({ phones: ['+212600000106'], bad: false });
    expect(readPhones('212600000401')).toEqual({ phones: ['+212600000401'], bad: false });
    expect(readPhones('٠٦٠٠٠٠٠٢٠١')).toEqual({ phones: ['+212600000201'], bad: false });
  });

  it('gives back the 0 Excel dropped from a number it took for a figure', () => {
    expect(readPhones('600000105')).toEqual({ phones: ['+212600000105'], bad: false });
    expect(readPhones('500000105')).toEqual({ phones: ['+212500000105'], bad: false });
  });

  it('keeps a foreign number foreign', () => {
    expect(readPhones('0033 6 00 00 03 02')).toEqual({ phones: ['+33600000302'], bad: false });
  });

  it('reads two numbers written in one cell', () => {
    expect(readPhones('0600000107 / 0500000107')).toEqual({ phones: ['+212600000107', '+212500000107'], bad: false });
    expect(readPhones('0600000107 ou 0500000107')).toEqual({ phones: ['+212600000107', '+212500000107'], bad: false });
    expect(readPhones('0600000107\n0500000107')).toEqual({ phones: ['+212600000107', '+212500000107'], bad: false });
    expect(readPhones('0600000107; 0600000107')).toEqual({ phones: ['+212600000107'], bad: false });
  });

  it('says so when a cell holds something that is not a number', () => {
    expect(readPhones('pas de téléphone')).toEqual({ phones: [], bad: true });
    expect(readPhones('0600000107 / voir fils')).toEqual({ phones: ['+212600000107'], bad: true });
    expect(readPhones('123')).toEqual({ phones: [], bad: true });
    expect(readPhones('')).toEqual({ phones: [], bad: false });
  });
});

describe('numbers and e-mail', () => {
  it('writes identity numbers without spaces, in capitals', () => {
    expect(readIdNumber('be 100-101')).toBe('BE100101');
    expect(readIdNumber('AB1000101')).toBe('AB1000101');
    expect(readIdNumber('')).toBeUndefined();
    expect(readIdNumber('en cours')).toBeNull();
    expect(readIdNumber('néant')).toBeNull();
    expect(readIdNumber('??')).toBeNull();
  });

  it('checks an e-mail address', () => {
    expect(readEmail(' Samir.Alaoui@Example.MA ')).toBe('samir.alaoui@example.ma');
    expect(readEmail("pas d'email")).toBeNull();
    expect(readEmail('samir@example')).toBeNull();
    expect(readEmail('')).toBeUndefined();
  });
});

describe('full names', () => {
  it('lets a comma decide', () => {
    expect(splitFullName('Benali, Ahmed Amine', 'first_last')).toEqual({ last_name: 'Benali', first_name: 'Ahmed Amine', guessed: false });
  });

  it('takes the words in capitals for the family name', () => {
    expect(splitFullName('BERRADA Mohamed', 'first_last')).toEqual({ last_name: 'BERRADA', first_name: 'Mohamed', guessed: false });
    expect(splitFullName('SQALLI HOUSSAINI Rachid', 'last_first')).toEqual({ last_name: 'SQALLI HOUSSAINI', first_name: 'Rachid', guessed: false });
    expect(splitFullName('Fatima Zahra EL IDRISSI', 'last_first')).toEqual({ last_name: 'EL IDRISSI', first_name: 'Fatima Zahra', guessed: false });
  });

  it('follows the order of the column when capitals say nothing', () => {
    expect(splitFullName('Kettani Abdellah', 'last_first')).toEqual({ last_name: 'Kettani', first_name: 'Abdellah', guessed: false });
    expect(splitFullName('ABDELLAH KETTANI', 'first_last')).toEqual({ last_name: 'KETTANI', first_name: 'ABDELLAH', guessed: false });
    expect(splitFullName('بنعلي أحمد', 'last_first')).toEqual({ last_name: 'بنعلي', first_name: 'أحمد', guessed: false });
  });

  it('keeps El, Ait and Ben with the family name they open', () => {
    expect(splitFullName('El Idrissi Fatima', 'last_first')).toEqual({ last_name: 'El Idrissi', first_name: 'Fatima', guessed: false });
    expect(splitFullName('Ait Ben Haddou Lahcen', 'last_first')).toEqual({ last_name: 'Ait Ben Haddou', first_name: 'Lahcen', guessed: false });
    expect(splitFullName('Lahcen Ait Ouahmane', 'first_last')).toEqual({ last_name: 'Ait Ouahmane', first_name: 'Lahcen', guessed: false });
    expect(splitFullName('بن علي أحمد', 'last_first')).toEqual({ last_name: 'بن علي', first_name: 'أحمد', guessed: false });
  });

  it('marks the cut as a guess when three words leave a doubt', () => {
    expect(splitFullName('Benali Ahmed Amine', 'last_first')).toEqual({ last_name: 'Benali', first_name: 'Ahmed Amine', guessed: true });
    expect(splitFullName('Fatima Zahra Bennani', 'first_last')).toEqual({ last_name: 'Bennani', first_name: 'Fatima Zahra', guessed: true });
  });

  it('cannot cut a single word', () => {
    expect(splitFullName('Naima', 'last_first')).toBeNull();
    expect(splitFullName('', 'last_first')).toBeNull();
    expect(splitFullName('Benali,', 'last_first')).toBeNull();
  });
});

describe('countries', () => {
  it('reads codes, names and nationalities in three languages', () => {
    for (const word of ['MAR', 'ma', 'Maroc', 'Morocco', 'المغرب', 'مغرب', 'Marocaine', 'marocain', 'Moroccan', 'مغربية']) expect(readCountry(word)).toBe('MAR');
    for (const word of ['FRA', 'FR', 'France', 'Française', 'french', 'فرنسا', 'فرنسية']) expect(readCountry(word)).toBe('FRA');
    expect(readCountry('Algérie')).toBe('DZA');
    expect(readCountry('Sénégal')).toBe('SEN');
    expect(readCountry("Côte d'Ivoire")).toBe('CIV');
    expect(readCountry('Pays-Bas')).toBe('NLD');
    expect(readCountry('Espagne')).toBe('ESP');
    expect(readCountry('Belgique')).toBe('BEL');
    expect(readCountry('السعودية')).toBe('SAU');
    expect(readCountry('Arabie saoudite')).toBe('SAU');
    expect(readCountry('United States')).toBe('USA');
    expect(readCountry('Türkiye')).toBe('TUR');
    expect(readCountry('Turquie')).toBe('TUR');
  });

  it('knows empty from unreadable', () => {
    expect(readCountry('')).toBeUndefined();
    expect(readCountry('XYZ')).toBeNull();
    expect(readCountry('Casablanca')).toBeNull();
  });
});

describe('family links and rooms', () => {
  it('reads the link to the head of the family', () => {
    expect(readRelation('Épouse')).toBe('spouse');
    expect(readRelation('mari')).toBe('spouse');
    expect(readRelation('الزوجة')).toBe('spouse');
    expect(readRelation('Fils')).toBe('child');
    expect(readRelation('fille')).toBe('child');
    expect(readRelation('الابن')).toBe('child');
    expect(readRelation('بنت')).toBe('child');
    expect(readRelation('Mère')).toBe('parent');
    expect(readRelation('الأم')).toBe('parent');
    expect(readRelation('frère')).toBe('sibling');
    expect(readRelation('Sœur')).toBe('sibling');
    expect(readRelation('Grand-mère')).toBe('grandparent');
    expect(readRelation('petit-fils')).toBe('grandchild');
    expect(readRelation('Mahram')).toBe('mahram');
    expect(readRelation('محرم')).toBe('mahram');
    expect(readRelation('neveu')).toBe('other_family');
    expect(readRelation('Chef de famille')).toBe('head');
    expect(readRelation('رب الأسرة')).toBe('head');
    expect(readRelation('')).toBeUndefined();
    expect(readRelation('voisin')).toBeNull();
  });

  it('reads the room asked for', () => {
    expect(readRoom('Double')).toBe(2);
    expect(readRoom('DBL')).toBe(2);
    expect(readRoom('Chambre triple')).toBe(3);
    expect(readRoom('Quadruple')).toBe(4);
    expect(readRoom('رباعية')).toBe(4);
    expect(readRoom('غرفة ثنائية')).toBe(2);
    expect(readRoom('٣')).toBe(3);
    expect(readRoom('single')).toBe(1);
    expect(readRoom('Sans lit')).toBe(0);
    expect(readRoom('')).toBeUndefined();
    expect(readRoom('7')).toBeNull();
    expect(readRoom('suite')).toBeNull();
  });
});
