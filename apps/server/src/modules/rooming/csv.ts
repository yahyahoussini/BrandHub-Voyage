// CSV as the agencies' spreadsheets open it: semicolon-separated, UTF-8 with a byte-order mark (Arabic names stay
// readable in Excel), CRLF line ends. A cell a spreadsheet would run as a formula is prefixed with an apostrophe.
type Cell = string | number | null | undefined;

const BYTE_ORDER_MARK = '﻿';

function neutralise(text: string): string {
  if (/^[=@\t\r]/.test(text)) return `'${text}`;
  // A sign followed only by digits and separators is a number or a phone number, left as typed.
  if (/^[+-]/.test(text) && !/^[+-][\d\s().-]*$/.test(text)) return `'${text}`;
  return text;
}

function cell(value: Cell): string {
  if (value === null || value === undefined) return '';
  const text = neutralise(String(value));
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: Cell[][]): string {
  return `${BYTE_ORDER_MARK}${[headers, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}
