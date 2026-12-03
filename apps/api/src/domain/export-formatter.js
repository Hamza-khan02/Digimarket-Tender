/**
 * ExportFormatter - streamed CSV / XLSX with spreadsheet formula-injection protection.
 *
 * A cell starting with = + - @ (or tab / carriage return) is executed as a formula by
 * Excel. Text cells are prefixed with an apostrophe so they display literally (OWASP).
 */
import ExcelJS from 'exceljs';

const DANGEROUS = /^[=+\-@\t\r]/;

export function neutralise(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const textValue = String(value);
  return DANGEROUS.test(textValue) ? `'${textValue}` : textValue;
}

export function csvCell(value) {
  const v = neutralise(value);
  const textValue = typeof v === 'string' ? v : String(v);
  return /[",\r\n]/.test(textValue) ? `"${textValue.replace(/"/g, '""')}"` : textValue;
}

export const csvLine = (values) => `${values.map(csvCell).join(',')}\r\n`;

export function setDownloadHeaders(res, filename, type) {
  res.set({
    'Content-Type': type,
    'Content-Disposition': `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
}

/** Streams rows (async iterable or array) as CSV with a UTF-8 BOM so Excel detects UTF-8. */
export async function streamCsv(res, filename, columns, rows) {
  setDownloadHeaders(res, filename, 'text/csv; charset=utf-8');
  res.write(String.fromCharCode(0xfeff)); // UTF-8 BOM so Excel detects the encoding
  res.write(csvLine(columns.map((c) => c.header)));
  for await (const row of rows) res.write(csvLine(columns.map((c) => c.value(row))));
  res.end();
}

export async function streamXlsx(res, filename, sheets) {
  setDownloadHeaders(res, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true });
  workbook.creator = 'PRISM';
  workbook.created = new Date();
  for (const { name, columns, rows } of sheets) {
    const sheet = workbook.addWorksheet(name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = columns.map((c) => ({ header: c.header, key: c.header, width: c.width ?? 18 }));
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).commit();
    for await (const row of rows) {
      sheet.addRow(columns.map((c) => neutralise(c.value(row)))).commit();
    }
    sheet.commit();
  }
  await workbook.commit();
}
