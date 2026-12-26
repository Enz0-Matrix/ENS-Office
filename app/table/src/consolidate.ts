// SPDX-License-Identifier: AGPL-3.0-or-later
// «Консолидация», как в Excel: несколько диапазонов сводятся в один по положению или по подписям.
// Результат — значения (без связей с источниками), отменяется одним Ctrl+Z.

import { ask } from '../../shared/src/platform';
import { columnName, type Model } from './engine';
import { modal, overlay } from './data-tools';
import { parseRange, type Rect } from './pivot-ui';

export type ConsolidateFunc = 'sum' | 'count' | 'average' | 'max' | 'min' | 'product';
const FUNCS: [ConsolidateFunc, string][] = [['sum', 'Сумма'], ['count', 'Количество'], ['average', 'Среднее'], ['max', 'Максимум'], ['min', 'Минимум'], ['product', 'Произведение']];
/** Ячейка источника: число, непустой текст (string) или пусто (null). */
export type Cell = number | string | null;
export interface Options { func: ConsolidateFunc; top: boolean; left: boolean }

interface Acc { numbers: number[]; filled: number }

function value(a: Acc | undefined, func: ConsolidateFunc): number | null {
  if (!a?.filled) return null;
  if (func === 'count') return a.filled;
  const n = a.numbers;
  if (!n.length) return null;
  if (func === 'sum' || func === 'average') {
    const sum = n.reduce((s, x) => s + x, 0);
    return Number((func === 'sum' ? sum : sum / n.length).toPrecision(15));
  }
  return n.reduce((r, x) => (func === 'max' ? Math.max(r, x) : func === 'min' ? Math.min(r, x) : r * x));
}

/** Сводит таблицы. Подписи сравниваются без учёта регистра, порядок — по первому появлению. */
export function consolidate(sources: Cell[][][], o: Options): Cell[][] {
  const rows = new Map<string, string>(), columns = new Map<string, string>();
  const data = new Map<string, Acc>();
  for (const source of sources) {
    for (let r = o.top ? 1 : 0; r < source.length; r++) {
      const name = o.left ? String(source[r][0] ?? '') : String(r - (o.top ? 1 : 0));
      if (o.left && !name) continue; // строка без подписи не сопоставляется
      const row = name.toLowerCase();
      if (!rows.has(row)) rows.set(row, name);
      for (let c = o.left ? 1 : 0; c < source[r].length; c++) {
        const title = o.top ? String(source[0][c] ?? '') : String(c - (o.left ? 1 : 0));
        if (o.top && !title) continue;
        const column = title.toLowerCase();
        if (!columns.has(column)) columns.set(column, title);
        const cell = source[r][c];
        if (cell === null) continue;
        const key = `${row}\u0000${column}`;
        let a = data.get(key);
        if (!a) data.set(key, a = { numbers: [], filled: 0 });
        a.filled++;
        if (typeof cell === 'number') a.numbers.push(cell);
      }
    }
  }
  const out: Cell[][] = [...rows].map(([row, name]) => [
    ...(o.left ? [name] : []),
    ...[...columns.keys()].map((column) => value(data.get(`${row}\u0000${column}`), o.func)),
  ]);
  if (o.top) out.unshift([...(o.left ? [null] : []), ...columns.values()]);
  return out;
}

export interface ConsolidateHost {
  model(): Model;
  sheet(): number;
  selection(): Rect & { row: number; column: number };
  decimal(): '.' | ',';
  go(sheet: number, row: number, column: number): void;
  refresh(): void;
  toast(text: string): void;
  focus(): void;
}

const MAX_CELLS = 200_000;

function read(model: Model, sheet: number, r: Rect): Cell[][] {
  const d = model.getSheetDimension(sheet);
  const r2 = Math.min(r.r2, d[2]), c2 = Math.min(r.c2, d[3]);
  const out: Cell[][] = [];
  for (let row = r.r1; row <= r2; row++) {
    const line: Cell[] = [];
    const numbers = model.getRangeNumbers(sheet, row, r.c1, row, c2);
    for (let c = r.c1; c <= c2; c++) {
      const n = numbers[c - r.c1];
      const text = Number.isFinite(n) ? '' : model.getFormattedCellValue(sheet, row, c);
      line.push(Number.isFinite(n) ? n : text || null);
    }
    out.push(line);
  }
  return out;
}

export function consolidateDialog(host: ConsolidateHost): void {
  const model = host.model(), sheet = host.sheet(), s = host.selection();
  const close = () => { overlay().hidden = true; host.focus(); };
  const m = modal(`<h2>Консолидация</h2>
    <p><label>Функция: <select data-f="func">${FUNCS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label></p>
    <p><label>Диапазоны, по одному в строке:<br><textarea data-f="refs" rows="5" style="width:100%;box-sizing:border-box" placeholder="Лист1!A1:C10&#10;Лист2!A1:C12"></textarea></label></p>
    <p><label><input type="checkbox" data-f="top" checked> Подписи в верхней строке</label>
      <label><input type="checkbox" data-f="left" checked> Значения в левом столбце</label></p>
    <p><label>Куда поместить: <input type="text" data-f="to" style="width:10em" value="${columnName(s.column)}${s.row}"></label></p>
    <p data-f="note" role="alert" style="color:var(--muted)">Результат — значения: при изменении источников повторите консолидацию.</p>
    <div class="rec-actions"><button data-act="ok" class="primary">Свести</button><button data-act="cancel">Отмена</button></div>`, close);
  const field = <T extends HTMLElement>(name: string) => m.querySelector<T>(`[data-f="${name}"]`)!;
  const say = (text: string) => { field('note').textContent = text; };
  field('func').focus();
  const ok = m.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
  ok.addEventListener('click', async () => {
    const lines = field<HTMLTextAreaElement>('refs').value.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return say('Укажите хотя бы один диапазон.');
    const refs = lines.map((l) => parseRange(model, l, sheet));
    const bad = refs.findIndex((r) => !r);
    if (bad >= 0) return say(`Не понял диапазон «${lines[bad]}»: например, Лист2!A1:C10.`);
    const to = parseRange(model, field<HTMLInputElement>('to').value, sheet);
    if (!to) return say('Укажите ячейку для результата, например E1.');
    const d = refs.reduce((n, r) => n + (Math.min(r!.area.r2, model.getSheetDimension(r!.sheet)[2]) - r!.area.r1 + 1) * (r!.area.c2 - r!.area.c1 + 1), 0);
    if (d > MAX_CELLS) return say(`Слишком много ячеек в источниках: не больше ${MAX_CELLS}.`);
    const options: Options = {
      func: field<HTMLSelectElement>('func').value as ConsolidateFunc,
      top: field<HTMLInputElement>('top').checked,
      left: field<HTMLInputElement>('left').checked,
    };
    const out = consolidate(refs.map((r) => read(model, r!.sheet, r!.area)), options);
    const height = out.length, width = out[0]?.length ?? 0;
    if (!height || !width || out.every((l) => l.every((v) => v === null))) return say('В указанных диапазонах нечего сводить.');
    const area: Rect = { r1: to.area.r1, c1: to.area.c1, r2: to.area.r1 + height - 1, c2: to.area.c1 + width - 1 };
    if (area.r2 > 1_048_576 || area.c2 > 16_384) return say('Результат не помещается на листе.');
    const overlaps = (a: Rect, b: Rect) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
    if (refs.some((r) => r!.sheet === to.sheet && overlaps(area, r!.area))) return say('Результат накрывает источник: выберите другое место.');
    if (model.isSheetProtected(to.sheet)) return say('Лист защищён: снимите защиту.');
    if (model.getMergedCells(to.sheet).some((x) => overlaps(area, { r1: x.row, c1: x.column, r2: x.row + x.height - 1, c2: x.column + x.width - 1 }))) return say('В месте результата есть объединённые ячейки.');
    const busy = out.some((_, i) => out[i].some((__, j) => model.getCellContent(to.sheet, area.r1 + i, area.c1 + j) !== ''));
    ok.disabled = true;
    if (busy && !await ask(`В диапазоне ${columnName(area.c1)}${area.r1}:${columnName(area.c2)}${area.r2} есть данные. Заменить?`, 'Заменить', 'Отмена')) { ok.disabled = false; return; }
    // Числовой формат — из первого числа первого источника (кроме «Количества»).
    let format = 'general';
    const first = refs[0]!;
    if (options.func !== 'count') {
      const cells = read(model, first.sheet, first.area);
      for (let i = 0; i < cells.length && format === 'general'; i++) {
        const j = cells[i].findIndex((v, k) => typeof v === 'number' && !(options.left && k === 0) && !(options.top && i === 0));
        if (j >= 0) format = model.getCellStyle(first.sheet, first.area.r1 + i, first.area.c1 + j).style.num_fmt;
      }
    }
    const mark = model.undoMark();
    model.pauseEvaluation();
    try {
      model.rangeClearContents(to.sheet, area.r1, area.c1, area.r2, area.c2);
      out.forEach((line, i) => line.forEach((v, j) => {
        if (v === null) return;
        const row = area.r1 + i, column = area.c1 + j;
        if (typeof v === 'number') model.setUserInput(to.sheet, row, column, String(v).replace('.', host.decimal()));
        else {
          model.setUserInput(to.sheet, row, column, v);
          // Подпись «01» или «=x» остаётся текстом.
          if (model.getCellType(to.sheet, row, column) !== 2 || model.getCellContent(to.sheet, row, column) !== v) model.setUserInput(to.sheet, row, column, `'${v}`);
        }
      }));
      const top = options.top ? 1 : 0, left = options.left ? 1 : 0;
      if (format !== 'general' && height > top && width > left) {
        model.updateRangeStyle({ sheet: to.sheet, row: area.r1 + top, column: area.c1 + left, width: width - left, height: height - top }, 'num_fmt', format);
      }
    } finally {
      model.resumeEvaluation();
      model.evaluate();
      model.mergeUndoSince(mark);
    }
    close();
    host.go(to.sheet, area.r1, area.c1);
    host.refresh();
    host.toast('Консолидация выполнена. Отменить: Ctrl+Z.');
  });
}
