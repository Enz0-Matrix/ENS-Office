// SPDX-License-Identifier: AGPL-3.0-or-later
// Вставка таблиц из электронных таблиц и «Специальная вставка» (Ctrl+Alt+V), как в Word.
// Excel кладёт в буфер HTML-таблицу, у ячеек с формулами — атрибут x:fmla (=SUM(B2:B4)) с адресами ЛИСТА, а не
// вставленного куска. Откуда взят кусок, в буфере не сказано, поэтому смещение подбирается проверкой: при верном
// смещении каждая формула, пересчитанная по вставленным значениям, даёт то же число, что показывал Excel.
// Так таблица приходит с живыми формулами (table-formulas.ts): поменяли число — итог пересчитался.

import type { Node as PMNode, Schema } from 'prosemirror-model';
import { colName, computeGrid, parseNum } from './table-formulas';

export interface PastedCell { text: string; formula: string | null; colspan: number; rowspan: number }
export interface PastedTable { rows: PastedCell[][]; withFormulas: number; shifted: boolean }

/** Похоже ли HTML на таблицу из Excel/Calc (а не на таблицу с веб-страницы). */
export const isSpreadsheetHtml = (html: string): boolean =>
  /<table/i.test(html) && /urn:schemas-microsoft-com:office:excel|x:num|x:fmla|ProgId\s*content="Excel|sdval|sdnum|LibreOffice|ENS-Table/i.test(html);

/** Сдвинуть адреса в формуле на (-dr, -dc): с адресов листа на адреса вставленной таблицы. null — адрес вне таблицы. */
export function shiftFormula(f: string, dr: number, dc: number, rows: number, cols: number): string | null {
  let bad = false;
  const out = f.replace(/(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w(])/g, (_m, _d1, letters: string, _d2, digits: string) => {
    const c = [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 - dc;
    const r = parseInt(digits, 10) - 1 - dr;
    if (r < 0 || c < 0 || r >= rows || c >= cols) bad = true;
    return `${colName(Math.max(0, c))}${Math.max(0, r) + 1}`;
  });
  return bad ? null : out;
}

// Ссылка в стиле R1C1 (так Excel пишет x:fmla в буфере обмена на Windows): RC[-1], R[-2]C, R2C3, R[1]C[1].
const RE_R1C1 = /(?<![A-Za-z_\d.])R(?:\[(-?\d+)\]|(\d+))?C(?:\[(-?\d+)\]|(\d+))?(?![A-Za-z_\d(])/g;

/** Формула в стиле R1C1? (хотя бы одна ссылка вида RC, R[-1]C, R2C3). */
export const isR1C1 = (f: string): boolean => { RE_R1C1.lastIndex = 0; return RE_R1C1.test(f); };

/**
 * R1C1 → A1 для ячейки (r, c) вставленной таблицы. Относительные ссылки (RC[-1], R[-2]C) считаются от самой ячейки, поэтому
 * смещение подбирать не нужно; абсолютные (R2C3) привязаны к листу Excel, их положение в таблице неизвестно: null.
 * Ссылка вне таблицы — тоже null.
 */
export function r1c1ToA1(f: string, r: number, c: number, rows: number, cols: number): string | null {
  let bad = false;
  const out = f.replace(RE_R1C1, (_m, rr: string | undefined, ra: string | undefined, cr: string | undefined, ca: string | undefined) => {
    if (ra != null || ca != null) { bad = true; return ''; }
    const tr = r + (rr != null ? parseInt(rr, 10) : 0), tc = c + (cr != null ? parseInt(cr, 10) : 0);
    if (tr < 0 || tc < 0 || tr >= rows || tc >= cols) { bad = true; return ''; }
    return `${colName(tc)}${tr + 1}`;
  });
  return bad ? null : out;
}

/** Адреса в формуле: наименьшая строка и столбец (с нуля) — откуда начинать подбор смещения. */
function refsOf(f: string): { r: number; c: number }[] {
  return [...f.matchAll(/\$?([A-Za-z]{1,3})\$?(\d{1,7})(?![\w(])/g)].map((m) => ({ c: [...m[1].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1, r: parseInt(m[2], 10) - 1 }));
}

/** Разобрать HTML с таблицей: ячейки, объединения, формулы x:fmla с подбором смещения. */
export function parseSpreadsheetHtml(html: string): PastedTable | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return null;
  const rows: PastedCell[][] = [];
  const raw: { r: number; c: number; fmla: string; shown: number }[] = [];
  const taken: boolean[][] = [];
  [...table.querySelectorAll('tr')].forEach((tr, r) => {
    rows[r] ??= [];
    taken[r] ??= [];
    let c = 0;
    for (const td of tr.querySelectorAll('td, th')) {
      while (taken[r][c]) c++;
      const colspan = Math.max(1, parseInt(td.getAttribute('colspan') ?? '1', 10) || 1);
      const rowspan = Math.max(1, parseInt(td.getAttribute('rowspan') ?? '1', 10) || 1);
      const text = (td.textContent ?? '').replace(/\s+/g, ' ').trim();
      const fmla = td.getAttribute('x:fmla');
      rows[r][c] = { text, formula: null, colspan, rowspan };
      if (fmla) {
        const xn = td.getAttribute('x:num');
        const shown = xn != null && xn !== '' ? parseFloat(xn) : parseNum(text);
        raw.push({ r, c, fmla, shown });
      }
      for (let a = 0; a < rowspan; a++) for (let b = 0; b < colspan; b++) { (taken[r + a] ??= [])[c + b] = true; }
      c += colspan;
    }
  });
  const nRows = rows.length, nCols = Math.max(0, ...rows.map((r) => r.length));
  if (!nRows || !nCols) return null;
  let shifted = false;
  if (raw.length) {
    const text = Array.from({ length: nRows }, (_, r) => Array.from({ length: nCols }, (_, c) => rows[r]?.[c]?.text ?? ''));
    // Кандидаты смещения: адреса формул минус адрес внутри таблицы, от которого они могли прийти.
    // Формулы R1C1 (Excel на Windows) переводим в адреса таблицы сразу; A1 (LibreOffice, ENS-Table) — с подбором смещения.
    const direct = new Set<(typeof raw)[number]>();
    for (const x of [...raw]) {
      if (!isR1C1(x.fmla)) continue;
      const a = r1c1ToA1(x.fmla, x.r, x.c, nRows, nCols);
      if (a) { x.fmla = a; direct.add(x); } else raw.splice(raw.indexOf(x), 1); // абсолютная ссылка на лист: останется значение
    }
    const refs = raw.filter((x) => !direct.has(x)).flatMap((x) => refsOf(x.fmla));
    const minR = refs.length ? Math.min(...refs.map((x) => x.r)) : 0, minC = refs.length ? Math.min(...refs.map((x) => x.c)) : 0;
    const fits = (dr: number, dc: number): (string | null)[][] | null => {
      const formulas = Array.from({ length: nRows }, () => Array<string | null>(nCols).fill(null));
      for (const x of raw) {
        const f = direct.has(x) ? x.fmla : shiftFormula(x.fmla, dr, dc, nRows, nCols);
        if (!f) return null;
        formulas[x.r][x.c] = f;
      }
      const res = computeGrid(text, formulas);
      for (const x of raw) {
        const v = parseNum(res.get(`${x.r},${x.c}`) ?? '');
        if (Number.isNaN(x.shown)) continue; // не с чем сверить — не мешаем
        if (Number.isNaN(v) || Math.abs(v - x.shown) > Math.max(0.01, Math.abs(x.shown) * 1e-6)) return null;
      }
      return formulas;
    };
    let found: (string | null)[][] | null = null;
    for (let dr = Math.max(0, minR - nRows + 1); dr <= minR && !found; dr++) {
      for (let dc = Math.max(0, minC - nCols + 1); dc <= minC && !found; dc++) {
        found = fits(dr, dc);
        if (found && (dr || dc)) shifted = true;
      }
    }
    if (found) for (const x of raw) rows[x.r][x.c].formula = found[x.r][x.c];
  }
  return { rows, withFormulas: rows.flat().filter((c) => c?.formula).length, shifted };
}

/** Таблица из текста с табуляцией (так копирует ENS-Table и любая электронная таблица): строки — по переводу строки. */
export function parseTsv(text: string): PastedTable | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (!lines.length || !lines.some((l) => l.includes('\t'))) return null;
  const rows = lines.map((l) => l.split('\t').map((t) => ({ text: t.trim(), formula: /^=/.test(t.trim()) ? t.trim() : null, colspan: 1, rowspan: 1 })));
  return { rows, withFormulas: rows.flat().filter((c) => c.formula).length, shifted: false };
}

/** Узел таблицы ProseMirror из разобранной таблицы (границы — как у обычной вставленной таблицы). */
export function tableNode(schema: Schema, t: PastedTable): PMNode {
  const n = schema.nodes;
  const rows = t.rows.map((r) => n.table_row.create(null, r.filter(Boolean).map((c) => {
    const right = !Number.isNaN(parseNum(c.text)) || !!c.formula;
    const para = n.paragraph.create(right ? { align: 'right' } : null, c.text ? schema.text(c.text) : undefined);
    return n.table_cell.create({ colspan: c.colspan, rowspan: c.rowspan, formula: c.formula }, para);
  })));
  return n.table.create({ borders: true }, rows);
}
