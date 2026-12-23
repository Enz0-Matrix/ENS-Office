// SPDX-License-Identifier: AGPL-3.0-or-later
// Встроенная книга Excel диаграммы. Нетронутая диаграмма пишется как была (XML и книга из файла); изменённая получает
// новую книгу с таблицей из окна «Диаграмма», чтобы данные редактировались и в PowerPoint.

import { strToU8, zipSync } from 'fflate';
import type { Chart } from './model';

/** Всё, что меняется в окне «Диаграмма»: по совпадению видно, что диаграмму не трогали. */
export const chartSig = (c: Chart): string => JSON.stringify({ ...c, src: undefined });

/** Изменённая диаграмма из файла: при сохранении её оформление и книга заменяются упрощёнными. */
export const chartSimplified = (c: Chart): boolean => !!c.src && c.src.sig !== chartSig(c);

export const SHEET = 'Лист1';
export const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SML = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** Книга: столбец A — категории, дальше по столбцу на ряд; первая строка — названия рядов. */
export function buildWorkbook(c: Chart): Uint8Array {
  const text = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  const rows = [`<row r="1">${c.series.map((s, j) => text(`${colName(j + 1)}1`, s.name)).join('')}</row>`,
    ...c.cats.map((cat, i) => `<row r="${i + 2}">${text(`A${i + 2}`, cat)}${c.series.map((s, j) => `<c r="${colName(j + 1)}${i + 2}"><v>${s.values[i] ?? 0}</v></c>`).join('')}</row>`)];
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${SML}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${SML}.worksheet+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${DOC}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${DOC}"><sheets><sheet name="${SHEET}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${DOC}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([n, x]) => [n, strToU8(XML + x)])));
}
