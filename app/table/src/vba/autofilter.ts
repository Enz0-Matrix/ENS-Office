// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: `Range.AutoFilter` из макроса. Отбор хранится в книге в том же виде, что и у фильтра окна
// (`filter.ts`): область первого фильтра и показываемые значения столбцов; строки скрываются.

import type { Model } from '../engine';

/** Значение ячейки: само значение (число, строка, логическое) и видимый текст. */
export interface FilterCell { value: unknown; shown: string }

export type Predicate = (cell: FilterCell) => boolean;

const EMPTY = '(пустые)';
export const filterKey = (shown: string): string => (shown || EMPTY).toLowerCase();

const toNumber = (text: string, decimal: string): number => {
  const t = text.trim().replace(decimal, '.');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
};

const wildcard = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\])/g,
  (_m, literal, star, special) => (literal ? `\\${literal}` : star ? (star === '*' ? '.*' : '.') : `\\${special}`))}$`, 'is');

/** Условие Excel: «>500», «<>Москва», «=», «*ов». */
export function criterion(text: string, decimal: string): Predicate {
  const m = /^(<>|>=|<=|=|>|<)?([\s\S]*)$/.exec(text)!;
  const op = m[1] ?? '=';
  const operand = m[2];
  const num = toNumber(operand, decimal);
  const re = wildcard(operand);
  const equal: Predicate = (c) => (operand === '' ? c.shown === ''
    : (typeof c.value === 'number' && !Number.isNaN(num) && c.value === num) || re.test(c.shown));
  if (op === '=') return equal;
  if (op === '<>') return (c) => !equal(c);
  const holds = (d: number): boolean => (op === '>' ? d > 0 : op === '<' ? d < 0 : op === '>=' ? d >= 0 : d <= 0);
  if (!Number.isNaN(num)) return (c) => typeof c.value === 'number' && holds(c.value - num);
  return (c) => typeof c.value === 'string' && c.value !== '' && holds(c.value.toLowerCase().localeCompare(operand.toLowerCase(), 'ru'));
}

type Saved = [number, string[]][][];

const saved = (m: Model, sheet: number): Saved => {
  try { const x = JSON.parse(m.getFilterCriteria(sheet) || '[]'); return Array.isArray(x) ? x : []; } catch { return []; }
};

/** Отбор первого фильтра (первый элемент списка), остальные таблицы листа не трогаем. */
function store(m: Model, sheet: number, columns: [number, string[]][]): void {
  const all = saved(m, sheet);
  all[0] = columns;
  m.setFilterCriteria(sheet, all.some((c) => c?.length) ? JSON.stringify(all) : '');
}

/** Последняя строка таблицы: до первой полностью пустой строки. */
function lastRow(m: Model, sheet: number, header: number, c1: number, c2: number): number {
  const filled = new Set<number>();
  for (let c = c1; c <= c2; c++) for (const r of m.getRowsWithData(sheet, c)) if (r > header && m.getCellContent(sheet, r, c) !== '') filled.add(r);
  let r = header + 1;
  while (filled.has(r)) r++;
  return r - 1;
}

export function removeAutoFilter(m: Model, sheet: number): void {
  const r = m.getAutoFilter(sheet);
  if (r.length !== 4) return;
  const last = lastRow(m, sheet, r[0], r[1], r[3]);
  const end = Math.max(r[2], last);
  if (end > r[0]) m.setRowsHidden(sheet, r[0] + 1, end, false);
  store(m, sheet, []);
  m.setAutoFilter(sheet, []);
}

export function showAllData(m: Model, sheet: number): void {
  const r = m.getAutoFilter(sheet);
  if (r.length !== 4) return;
  if (r[2] > r[0]) m.setRowsHidden(sheet, r[0] + 1, r[2], false);
  store(m, sheet, []);
}

/**
 * Включить фильтр на области и (если задан `field`) отобрать по столбцу. Без `test` отбор столбца снимается.
 * Возвращает false, если на листе отбор по цвету: сочетать с ним макрос не умеет.
 */
export function applyAutoFilter(
  m: Model,
  sheet: number,
  area: { r1: number; c1: number; r2: number; c2: number },
  field: number | undefined,
  test: Predicate | undefined,
  read: (row: number, column: number) => FilterCell,
): boolean {
  const old = m.getAutoFilter(sheet);
  const same = old.length === 4 && old[0] === area.r1 && old[1] === area.c1 && old[3] === area.c2;
  if (old.length === 4 && !same) removeAutoFilter(m, sheet);
  const r2 = Math.max(area.r1, lastRow(m, sheet, area.r1, area.c1, area.c2));
  const columns = new Map<number, string[]>(same ? saved(m, sheet)[0] ?? [] : []);
  if ([...columns.values()].some((v) => v.some((x) => /^(fill|font):/.test(x)))) return false;
  const offset = field === undefined ? -1 : field - 1;
  if (offset >= 0) {
    columns.delete(offset);
    if (test) {
      const values = new Set<string>();
      for (let r = area.r1 + 1; r <= r2; r++) {
        const cell = read(r, area.c1 + offset);
        if (test(cell)) values.add(filterKey(cell.shown));
      }
      columns.set(offset, [...values]);
    }
  }
  m.setAutoFilter(sheet, [area.r1, area.c1, r2, area.c2]);
  store(m, sheet, [...columns]);
  if (field !== undefined && r2 > area.r1) {
    const sets = [...columns].map(([off, v]) => [area.c1 + off, new Set(v)] as const);
    const runs: number[] = [];
    for (let r = area.r1 + 1; r <= r2; r++) {
      const hidden = sets.some(([c, set]) => !set.has(filterKey(read(r, c).shown))) ? 1 : 0;
      if (runs.length && runs[runs.length - 1] === hidden) runs[runs.length - 2] = r;
      else runs.push(r, r, hidden);
    }
    m.setRowsHiddenRuns(sheet, Int32Array.from(runs));
  }
  return true;
}
