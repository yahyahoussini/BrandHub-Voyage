// The reader of uploaded lists: real files written by Excel-like programs, then the odd and hostile ones.
import { describe, expect, it } from 'vitest';
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS, readSheetFile, serialToDay, type Sheet, UnreadableFile } from '../src/modules/crm/import-file';
import { fixture, workbook, zip } from './import.fixtures';

const texts = (sheet: Sheet, line: number): string[] => (sheet.rows[line - 1] ?? []).map((cell) => cell.date ?? cell.text);

function reasonOf(bytes: Buffer): string {
  try {
    readSheetFile(bytes);
  } catch (err) {
    if (err instanceof UnreadableFile) return err.reason;
    throw err;
  }
  return 'read';
}

describe('workbooks written by other programs', () => {
  it('reads an agency list saved by openpyxl: title line, empty lines, dates, numbers, Arabic, and leaves the hidden sheet out', () => {
    const file = readSheetFile(fixture('clients-agence.xlsx'));
    expect(file.kind).toBe('xlsx');
    expect(file.sheets.map((s) => s.name)).toEqual(['Clients', 'Notes']);
    const sheet = file.sheets[0] as Sheet;
    expect(sheet.rows).toHaveLength(15);
    expect(texts(sheet, 1)).toEqual(['Agence Atlas Voyages - Liste des clients 2026']);
    expect(sheet.rows[1]).toEqual([]);
    expect(texts(sheet, 3).slice(0, 4)).toEqual(['N°', 'Civilité', 'Nom', 'Prénom']);
    // A date cell gives its day; the text beside it is kept as typed.
    expect(texts(sheet, 4)).toEqual(['1', 'M.', 'BENALI', 'Ahmed', 'بنعلي', 'أحمد', '1965-03-12', 'Fès', 'BE100101', '0600000101', 'AB1000101', '2030-05-20', 'Fès', 'F1']);
    expect(sheet.rows[3]?.[6]).toMatchObject({ date: '1965-03-12' });
    expect(texts(sheet, 7)[6]).toBe('28/02/2016');
    expect(sheet.rows[6]?.[6]?.date).toBeUndefined();
    // The empty line inside the list stays where it is, so line numbers are the file's own.
    expect(sheet.rows[7]).toEqual([]);
    // A phone Excel holds as a number comes back as its digits, not as 6.00000105E8.
    expect(texts(sheet, 9)[9]).toBe('600000105');
    expect(texts(sheet, 9)[6]).toBe('1958');
  });

  it('reads an Arabic list saved by xlsxwriter (shared strings, a real date among typed ones)', () => {
    const sheet = readSheetFile(fixture('liste-omra-ar.xlsx')).sheets[0] as Sheet;
    expect(sheet.name).toBe('لائحة المعتمرين');
    expect(texts(sheet, 1).slice(1, 5)).toEqual(['الاسم العائلي', 'الاسم الشخصي', 'الجنس', 'تاريخ الازدياد']);
    expect(texts(sheet, 2)).toEqual(['1', 'الفاسي', 'عبد الرحمان', 'ذكر', '١٥/٠٨/١٩٦٠', 'C200201', '٠٦٠٠٠٠٠٢٠١', 'KL2000201', '2031-03-10', 'مغربية', '1', '', 'رباعية']);
    expect(sheet.rows[1]?.[8]?.date).toBe('2031-03-10');
    expect(texts(sheet, 4)[4]).toBe('٣ غشت ١٩٩٢');
  });

  it('reads a workbook saved by LibreOffice (its own date styles, a note over two lines)', () => {
    const sheet = readSheetFile(fixture('export-libreoffice.xlsx')).sheets[0] as Sheet;
    expect(texts(sheet, 1)).toEqual(['First name', 'Last name', 'Gender', 'Date of birth', 'Passport No', 'Passport expiry', 'Mobile', 'Notes']);
    expect(texts(sheet, 2)).toEqual(['Karim', 'Sebti', 'Male', '1985-04-12', 'QR4000401', '2031-03-05', '212600000401', 'Travels with his mother, needs a ground-floor room']);
    // LibreOffice did not recognise this spelling as a date: it stays text for the import to read.
    expect(texts(sheet, 3)[3]).toBe('12 April 1957');
    expect(texts(sheet, 4)[7]).toBe('Line one\nline two');
  });

  it('refuses the old .xls format by name', () => {
    expect(reasonOf(fixture('ancien-excel.xls'))).toBe('old_excel');
  });
});

describe('CSV text files', () => {
  it('reads what French Excel saves: windows-1252, semicolons, commas inside the cells', () => {
    const file = readSheetFile(fixture('contacts-excel-fr.csv'));
    expect(file.kind).toBe('csv');
    const sheet = file.sheets[0] as Sheet;
    expect(texts(sheet, 1)).toEqual(['Nom', 'Prénom', 'Sexe', 'Né(e) le', 'CIN', 'GSM', 'E-mail', 'Adresse', 'Ville', 'Nationalité']);
    expect(texts(sheet, 2)).toEqual(['Aït Benhaddou', 'Saïd', 'H', '04/11/1983', 'P300301', '06 00 00 03 01', 'said.aitbenhaddou@example.com', '12, rue des Orangers', 'Ouarzazate', 'Marocaine']);
    expect(texts(sheet, 5)[1]).toBe('Leïla');
  });

  it('reads UTF-8 with its mark, commas, quotes and a cell over two lines', () => {
    const sheet = readSheetFile(fixture('contacts-utf8.csv')).sheets[0] as Sheet;
    expect(sheet.rows).toHaveLength(4);
    expect(texts(sheet, 1)[0]).toBe('First name');
    expect(texts(sheet, 2)[7]).toBe('Travels with his mother, needs a ground-floor room');
    expect(texts(sheet, 4)[7]).toBe('Line one\nline two');
  });

  it('finds the separator: tab, bar, the "sep=" line Excel writes, and doubled quotes', () => {
    const tab = readSheetFile(Buffer.from('Nom\tPrénom\nTAZI\tOmar\n')).sheets[0] as Sheet;
    expect(texts(tab, 2)).toEqual(['TAZI', 'Omar']);
    const bar = readSheetFile(Buffer.from('Nom|Prénom|Ville\nTAZI|Omar|Fès\n')).sheets[0] as Sheet;
    expect(texts(bar, 2)).toEqual(['TAZI', 'Omar', 'Fès']);
    const hinted = readSheetFile(Buffer.from('sep=,\r\nNom,Note\r\nTAZI,"dit ""Si Omar"", à rappeler"\r\n')).sheets[0] as Sheet;
    expect(texts(hinted, 1)).toEqual(['Nom', 'Note']);
    expect(texts(hinted, 2)).toEqual(['TAZI', 'dit "Si Omar", à rappeler']);
  });

  it('reads UTF-16 (Excel "Unicode text") and Arabic saved in windows-1256', () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('الاسم\tالهاتف\nعمر\t0600000101\n', 'utf16le')]);
    expect(texts(readSheetFile(utf16).sheets[0] as Sheet, 2)).toEqual(['عمر', '0600000101']);
    // "الاسم العائلي;الاسم الشخصي" then "الفاسي;إدريس" in the Arabic Windows code page.
    const cp1256 = Buffer.from('c7e1c7d3e320c7e1dac7c6e1ed3bc7e1c7d3e320c7e1d4ced5ed0ac7e1ddc7d3ed3bc5cfd1edd30a', 'hex');
    const sheet = readSheetFile(cp1256).sheets[0] as Sheet;
    expect(texts(sheet, 1)).toEqual(['الاسم العائلي', 'الاسم الشخصي']);
    expect(texts(sheet, 2)).toEqual(['الفاسي', 'إدريس']);
  });
});

describe('odd workbooks', () => {
  it('reads inline text, numbers and date serials, compressed as Excel does', () => {
    const bytes = workbook({ Liste: [['Nom', 'Né le', 'Tél'], ['TAZI & Fils <1>', { serial: 28929 }, 661000101], [null, null, 'seul']] }, { deflate: true });
    const sheet = readSheetFile(bytes).sheets[0] as Sheet;
    expect(texts(sheet, 2)).toEqual(['TAZI & Fils <1>', '1979-03-15', '661000101']);
    // Cells before the first filled one are empty cells, not missing ones.
    expect(texts(sheet, 3)).toEqual(['', '', 'seul']);
  });

  it('counts days from 1904 when the workbook says so', () => {
    const sheet = readSheetFile(workbook({ S: [[{ serial: 27467 }]] }, { date1904: true })).sheets[0] as Sheet;
    expect(sheet.rows[0]?.[0]?.date).toBe('1979-03-15');
  });

  it('knows Excel\'s day numbers, its false 29 February 1900 included', () => {
    expect(serialToDay(1)).toBe('1900-01-01');
    expect(serialToDay(59)).toBe('1900-02-28');
    expect(serialToDay(61)).toBe('1900-03-01');
    expect(serialToDay(45000)).toBe('2023-03-15');
    expect(serialToDay(45000.75)).toBe('2023-03-15');
    expect(serialToDay(0)).toBeNull();
    expect(serialToDay(9999999)).toBeNull();
  });

  it('leaves hidden sheets out and refuses a workbook with nothing else', () => {
    const two = workbook({ Liste: [['Nom']], Secret: [['x']] }, { sheetAttributes: { Secret: 'state="hidden"' } });
    expect(readSheetFile(two).sheets.map((s) => s.name)).toEqual(['Liste']);
    expect(reasonOf(workbook({ Secret: [['x']] }, { sheetAttributes: { Secret: 'state="veryHidden"' } }))).toBe('empty');
  });
});

describe('files that are not lists', () => {
  it('says why, in a word', () => {
    expect(reasonOf(Buffer.alloc(0))).toBe('empty');
    expect(reasonOf(Buffer.from('\n\n  \n'))).toBe('empty');
    expect(reasonOf(Buffer.from('%PDF-1.7 …'))).toBe('not_a_spreadsheet');
    expect(reasonOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).toBe('not_a_spreadsheet');
    expect(reasonOf(Buffer.from([0x41, 0x00, 0x42, 0x00, 0x43]))).toBe('not_a_spreadsheet');
    // A zip that is not a workbook (a Word file is one).
    expect(reasonOf(zip({ 'word/document.xml': '<w:document/>' }))).toBe('not_a_spreadsheet');
    // A workbook locked with a password.
    expect(reasonOf(workbook({ S: [['x']] }, { encrypted: true }))).toBe('damaged');
  });

  it('refuses a cut or scrambled archive instead of crashing', () => {
    const good = workbook({ S: [['Nom'], ['TAZI']] }, { deflate: true });
    expect(reasonOf(good.subarray(0, good.length - 30))).toBe('damaged');
    expect(reasonOf(good.subarray(0, 60))).toBe('damaged');
    const scrambled = Buffer.from(good);
    scrambled.fill(0x55, 40, 400);
    expect(['damaged', 'not_a_spreadsheet', 'empty']).toContain(reasonOf(scrambled));
  });

  it('refuses a sheet longer or wider than a list can be, and an archive that unfolds without end', () => {
    const long = Buffer.from(`Nom\n${'TAZI\n'.repeat(MAX_SHEET_ROWS + 1)}`);
    expect(reasonOf(long)).toBe('too_large');
    const wide = Buffer.from(`${'a;'.repeat(MAX_SHEET_COLUMNS + 1)}\n`);
    expect(reasonOf(wide)).toBe('too_large');
    const tall = workbook({ S: Array.from({ length: MAX_SHEET_ROWS + 1 }, () => ['x']) }, { deflate: true });
    expect(reasonOf(tall)).toBe('too_large');
    // 100 MB of the same letter fold into about 100 KB: the reader stops at its limit, long before memory does.
    const bomb = zip({ 'xl/workbook.xml': Buffer.alloc(100 * 1024 * 1024, 0x61) }, { deflate: true });
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(reasonOf(bomb)).toBe('too_large');
  });
});
