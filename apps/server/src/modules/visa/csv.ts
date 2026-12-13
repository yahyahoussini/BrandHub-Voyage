// CSV as the agencies' spreadsheets open it: semicolon-separated, UTF-8 with a byte-order mark (Arabic names
// stay readable in Excel), CRLF line ends.
type Cell = string | number | null | undefined;

// A cell that a spreadsheet would run as a formula is prefixed with an apostrophe. A phone number such as
// "+212 600-000000" is only digits and separators after its sign, so it is left as typed.
function neutralise(text: string): string {
  if (/^[=@\t\r]/.test(text)) return `'${text}`;
  if (/^[+-]/.test(text) && !/^[+-][\d\s().-]*$/.test(text)) return `'${text}`;
  return text;
}

function cell(value: Cell): string {
  if (value === null || value === undefined) return '';
  const text = neutralise(String(value));
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(cell).join(';'));
  return `﻿${lines.join('\r\n')}\r\n`;
}
