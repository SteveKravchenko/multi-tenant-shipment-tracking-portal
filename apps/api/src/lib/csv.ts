/**
 * CSV writing for exports. Cells that a spreadsheet would treat as a formula (=, +, -, @,
 * tab, carriage return) are prefixed with an apostrophe, so a value coming from the TMS can
 * never run as a formula on a customer's computer.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvRow(values: unknown[]): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}
