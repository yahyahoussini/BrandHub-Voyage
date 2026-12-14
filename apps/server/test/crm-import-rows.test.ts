// Reading a list: which line holds the titles, what each title means, and what one line says about one person.
import { describe, expect, it } from 'vitest';
import { readSheetFile, type Cell } from '../src/modules/crm/import-file';
import { fieldOfTitle, fieldsFor, guessHeaderRow, guessMapping, headerKey, type ImportField } from '../src/modules/crm/import-fields';
import { readLine, readList } from '../src/modules/crm/import-rows';
import { fixture } from './import.fixtures';

const cells = (...texts: string[]): Cell[] => texts.map((text) => ({ text }));
const none = new Map<string, ImportField | null>();
const context = { purpose: 'customers' as const, today: '2026-12-14' };
const line = (source: Partial<Record<ImportField, string>>, purpose: 'customers' | 'departure' = 'customers') =>
  readLine(5, Object.fromEntries(Object.entries(source).map(([field, text]) => [field, { text }])), { purpose, today: '2026-12-14' });
const codes = (problems: { code: string }[]) => problems.map((p) => p.code).sort();

describe('column titles', () => {
  it('reads the same title whatever its case, accents, dots and spaces', () => {
    expect(headerKey('  N° Passeport ')).toBe(headerKey('n passeport'));
    expect(headerKey('Téléphone')).toBe(headerKey('TELEPHONE'));
    expect(headerKey('E-mail')).toBe(headerKey('e mail'));
    expect(headerKey('')).toBe('');
  });

  it('knows the usual titles in French, Arabic and English', () => {
    expect(fieldOfTitle('Nom', 'customers', none)).toBe('last_name');
    expect(fieldOfTitle('Prénom', 'customers', none)).toBe('first_name');
    expect(fieldOfTitle('Date de naissance', 'customers', none)).toBe('birth_date');
    expect(fieldOfTitle('الاسم العائلي', 'customers', none)).toBe('last_name');
    expect(fieldOfTitle('رقم جواز السفر', 'customers', none)).toBe('passport_number');
    expect(fieldOfTitle('تاريخ الازدياد', 'customers', none)).toBe('birth_date');
    expect(fieldOfTitle('First name', 'customers', none)).toBe('first_name');
    expect(fieldOfTitle('Passport expiry', 'customers', none)).toBe('passport_expires_on');
    expect(fieldOfTitle('Mobile', 'customers', none)).toBe('phone');
    expect(fieldOfTitle('Couleur préférée', 'customers', none)).toBeNull();
  });

  it('offers the room only for a traveller list', () => {
    expect(fieldsFor('customers')).not.toContain('room');
    expect(fieldsFor('departure')).toContain('room');
    expect(fieldOfTitle('Chambre', 'customers', none)).toBeNull();
    expect(fieldOfTitle('Chambre', 'departure', none)).toBe('room');
  });

  it('lets what the agency said last time win over what the program would guess', () => {
    const remembered = new Map<string, ImportField | null>([
      [headerKey('Réf client'), 'cin'],
      [headerKey('Ville'), null],
    ]);
    expect(guessMapping(cells('Nom', 'Réf client', 'Ville'), 'customers', remembered)).toEqual(['last_name', 'cin', null]);
  });

  it('gives each field to one column: a second phone column is the second phone, a repeated title is left out', () => {
    expect(guessMapping(cells('Nom', 'Prénom', 'Téléphone', 'Téléphone'), 'customers', none)).toEqual(['last_name', 'first_name', 'phone', 'phone2']);
    expect(guessMapping(cells('Nom', 'Nom', 'Prénom'), 'customers', none)).toEqual(['last_name', null, 'first_name']);
  });

  it('finds the title line under a heading and an empty line', () => {
    const sheet = readSheetFile(fixture('clients-agence.xlsx')).sheets[0];
    expect(guessHeaderRow(sheet!.rows, 'customers', none)).toBe(3);
    expect(guessHeaderRow([cells('Liste'), cells('a', 'b')], 'customers', none)).toBe(2);
    expect(guessHeaderRow([cells('Nom', 'Prénom')], 'customers', none)).toBe(1);
  });

  it('matches every column of the committed lists that it should', () => {
    const fr = readSheetFile(fixture('clients-agence.xlsx')).sheets[0]!;
    expect(guessMapping(fr.rows[2]!, 'customers', none)).toEqual([
      null, 'civility', 'last_name', 'first_name', 'last_name_ar', 'first_name_ar', 'birth_date', 'birth_place', 'cin', 'phone',
      'passport_number', 'passport_expires_on', 'city', 'family_group', 'relation', 'notes',
    ]);
    const ar = readSheetFile(fixture('liste-omra-ar.xlsx')).sheets[0]!;
    expect(guessMapping(ar.rows[0]!, 'departure', none)).toEqual([
      null, 'last_name', 'first_name', 'sex', 'birth_date', 'cin', 'phone', 'passport_number', 'passport_expires_on', 'nationality', 'family_group', 'relation', 'room',
    ]);
    const csv = readSheetFile(fixture('contacts-excel-fr.csv')).sheets[0]!;
    expect(guessMapping(csv.rows[0]!, 'customers', none)).toEqual(['last_name', 'first_name', 'sex', 'birth_date', 'cin', 'phone', 'email', 'address', 'city', 'nationality']);
    const en = readSheetFile(fixture('contacts-utf8.csv')).sheets[0]!;
    expect(guessMapping(en.rows[0]!, 'customers', none)).toEqual(['first_name', 'last_name', 'sex', 'birth_date', 'passport_number', 'passport_expires_on', 'phone', 'notes']);
    const dep = readSheetFile(fixture('liste-depart.xlsx')).sheets[0]!;
    expect(guessMapping(dep.rows[0]!, 'departure', none)).toEqual([null, 'full_name', 'sex', 'birth_date', 'passport_number', 'passport_expires_on', 'phone', 'room', 'family_group', 'relation']);
  });
});

describe('one line of a list', () => {
  it('reads a complete person', () => {
    const read = line({
      civility: 'Mme', last_name: 'el idrissi', first_name: 'Fatima Zahra', last_name_ar: 'الإدريسي', first_name_ar: 'فاطمة الزهراء', birth_date: '01/07/1970',
      cin: 'be 100102', phone: '06 00 00 01 02', email: 'F.Z@Example.com', nationality: 'Marocaine', city: 'Fès',
      passport_number: 'ab1000102', passport_expires_on: '02/11/2029', family_group: 'F1', relation: 'épouse',
    });
    expect(read.errors).toEqual([]);
    expect(read.warnings).toEqual([]);
    expect(read.person).toMatchObject({
      civility: 'MME', sex: 'F', last_name: 'el idrissi', first_name: 'Fatima Zahra', last_name_ar: 'الإدريسي', birth_date: '1970-07-01',
      cin: 'BE100102', phone: '+212600000102', email: 'f.z@example.com', nationality: 'MAR', city: 'Fès',
    });
    expect(read.passport).toMatchObject({ number: 'AB1000102', expires_on: '2029-11-02' });
    expect(read.family).toBe('f1');
    expect(read.relation).toBe('spouse');
  });

  it('refuses a line without a name, with an impossible date or with a title that contradicts the sex', () => {
    expect(codes(line({ first_name: 'Naima' }).errors)).toEqual(['name_incomplete']);
    expect(codes(line({ last_name: 'Amrani', first_name: 'Hicham', birth_date: '31/02/1980' }).errors)).toEqual(['birth_date_unreadable']);
    expect(codes(line({ last_name: 'Amrani', first_name: 'Hicham', birth_date: '12/05/2031' }).errors)).toEqual(['birth_date_out_of_range']);
    expect(codes(line({ last_name: 'Amrani', first_name: 'Hicham', civility: 'M.', sex: 'F' }).errors)).toEqual(['civility_sex_mismatch']);
    expect(codes(line({ last_name: 'Amrani', first_name: 'Hicham', nationality: 'Atlantide' }).errors)).toEqual(['nationality_unreadable']);
    expect(codes(line({ last_name: 'Amrani', first_name: 'Hicham', cin: 'B-12 ??' }).errors)).toEqual(['cin_unreadable']);
    expect(codes(line({ last_name: 'Amrani', first_name: 'Hicham', passport_number: 'XY1000001', passport_expires_on: 'bientôt' }).errors)).toEqual(['passport_expiry_unreadable']);
    expect(codes(line({ last_name: 'A'.repeat(130), first_name: 'Hicham' }).errors)).toEqual(['too_long']);
  });

  it('keeps a line whose side details cannot be read, and says which', () => {
    const read = line({ last_name: 'Tazi', first_name: 'Omar', sex: 'zz', phone: 'voir fils', email: "pas d'email", cin: 'en cours', birth_date: '1958', relation: 'voisin' });
    expect(read.errors).toEqual([]);
    expect(codes(read.warnings)).toEqual(['birth_year_only', 'cin_unreadable', 'email_unreadable', 'phone_unreadable', 'relation_unreadable', 'sex_unreadable']);
    expect(read.person).toMatchObject({ cin: null, phone: null, email: null, birth_date: null, sex: null });
  });

  it('takes the sex from the title, and warns when neither says it', () => {
    expect(line({ last_name: 'Tazi', first_name: 'Omar', civility: 'M.' }).person.sex).toBe('M');
    expect(codes(line({ last_name: 'Benali', first_name: 'Salma', birth_date: '28/02/2016' }).warnings)).toEqual(['sex_missing']);
  });

  it('splits a whole name, family name first or first name first, and says when it guessed', () => {
    const upper = line({ full_name: 'SQALLI HOUSSAINI Rachid', sex: 'M', birth_date: '11/08/1972' });
    expect(upper.person).toMatchObject({ last_name: 'SQALLI HOUSSAINI', first_name: 'Rachid' });
    expect(upper.warnings).toEqual([]);
    const two = line({ full_name: 'Berrada Mohamed', sex: 'M', birth_date: '20/01/1960' });
    expect(two.person).toMatchObject({ last_name: 'Berrada', first_name: 'Mohamed' });
    expect(two.warnings).toEqual([]);
    const guessed = line({ full_name: 'Sqalli Houssaini Rachid', sex: 'M', birth_date: '11/08/1972' });
    expect(guessed.person).toMatchObject({ last_name: 'Sqalli', first_name: 'Houssaini Rachid' });
    expect(codes(guessed.warnings)).toEqual(['name_split_guessed']);
    const first = line({ full_name_first: 'Karim El Fassi', sex: 'M', birth_date: '20/01/1960' });
    expect(first.person).toMatchObject({ last_name: 'El Fassi', first_name: 'Karim' });
    expect(codes(line({ full_name: 'Madonna', sex: 'F' }).errors)).toEqual(['name_incomplete']);
  });

  it('writes an Arabic name in the Arabic fields and asks for the Latin one of the passport', () => {
    const read = line({ last_name: 'الفاسي', first_name: 'مريم', sex: 'أنثى', birth_date: '1995-11-30' });
    expect(read.person).toMatchObject({ last_name: 'الفاسي', first_name: 'مريم', last_name_ar: 'الفاسي', first_name_ar: 'مريم', sex: 'F' });
    expect(codes(read.warnings)).toEqual(['latin_name_missing']);
  });

  it('reads two phones written in one cell', () => {
    const read = line({ last_name: 'Tazi', first_name: 'Omar', sex: 'M', birth_date: '03/03/1979', phone: '0600000107 / 0500000107' });
    expect(read.person).toMatchObject({ phone: '+212600000107', phone2: '+212500000107' });
  });

  it('judges a passport: no expiry, no number, expired', () => {
    const base = { last_name: 'Tazi', first_name: 'Omar', sex: 'M', birth_date: '03/03/1979' };
    const noExpiry = line({ ...base, passport_number: 'EF1000107' });
    expect(noExpiry.passport).toBeNull();
    expect(codes(noExpiry.warnings)).toEqual(['passport_no_expiry']);
    expect(codes(line({ ...base, passport_expires_on: '30/06/2027' }).warnings)).toEqual(['passport_no_number']);
    const expired = line({ ...base, passport_number: 'EF1000107', passport_expires_on: '30/06/2024' });
    expect(expired.passport).toMatchObject({ number: 'EF1000107', expires_on: '2024-06-30' });
    expect(codes(expired.warnings)).toEqual(['passport_expired']);
  });

  it('reads the room of a traveller list and refuses one it cannot read', () => {
    const base = { last_name: 'Tazi', first_name: 'Omar', sex: 'M', birth_date: '03/03/1979' };
    expect(line({ ...base, room: 'Double' }, 'departure').room).toBe(2);
    expect(line({ ...base, room: 'رباعية' }, 'departure').room).toBe(4);
    expect(line({ ...base, room: '' }, 'departure').room).toBeNull();
    expect(codes(line({ ...base, room: 'suite royale' }, 'departure').errors)).toEqual(['room_unreadable']);
  });

  it('warns about a relation with no family, and a mahram who is a woman', () => {
    const base = { last_name: 'Tazi', first_name: 'Omar', birth_date: '03/03/1979' };
    expect(codes(line({ ...base, sex: 'M', relation: 'fils' }).warnings)).toEqual(['relation_without_family']);
    expect(codes(line({ ...base, sex: 'F', relation: 'mahram', family_group: 'A' }).warnings)).toEqual(['mahram_must_be_male']);
  });
});

describe('a whole list', () => {
  it('passes over empty lines and keeps the line numbers of the file', () => {
    const sheet = readSheetFile(fixture('clients-agence.xlsx')).sheets[0]!;
    const mapping = guessMapping(sheet.rows[2]!, 'customers', none);
    const list = readList(sheet.rows, 3, mapping, context);
    expect(list.lines.map((l) => l.line)).toEqual([4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]);
    expect(list.empty).toBe(1);
    expect(list.lines.filter((l) => l.errors.length > 0).map((l) => [l.line, codes(l.errors)])).toEqual([
      [13, ['birth_date_unreadable']],
      [14, ['name_incomplete']],
    ]);
    expect(list.lines.find((l) => l.line === 9)?.person).toMatchObject({ last_name: 'AIT OUAHMANE', first_name: 'Lahcen', birth_date: null, phone: '+212600000105', cin: 'JB100105' });
    expect(list.lines.find((l) => l.line === 7)?.person.birth_date).toBe('2016-02-28');
  });

  it('reads the Arabic Umrah list: dates in Arabic digits and Moroccan month names', () => {
    const sheet = readSheetFile(fixture('liste-omra-ar.xlsx')).sheets[0]!;
    const list = readList(sheet.rows, 1, guessMapping(sheet.rows[0]!, 'departure', none), { purpose: 'departure', today: '2026-12-14' });
    expect(list.lines.map((l) => l.errors)).toEqual([[], [], [], [], [], []]);
    expect(list.lines.map((l) => l.person.birth_date)).toEqual(['1960-08-15', '1965-01-12', '1992-08-03', '1995-11-30', '1955-07-07', '1959-09-01']);
    expect(list.lines.map((l) => l.passport?.expires_on)).toEqual(['2031-03-10', '2030-06-01', '2029-12-20', '2030-01-15', '2028-09-09', '2028-09-09']);
    expect(list.lines.map((l) => l.room)).toEqual([4, 4, 4, 4, 2, 2]);
    expect(list.lines.map((l) => l.relation)).toEqual([null, 'spouse', 'child', 'child', null, 'spouse']);
    expect(list.lines[0]?.person).toMatchObject({ phone: '+212600000201', cin: 'C200201', sex: 'M', nationality: 'MAR', last_name_ar: 'الفاسي' });
  });
});
