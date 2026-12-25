// SPDX-License-Identifier: AGPL-3.0-or-later
// Инструменты вкладки «Данные», как в Excel: «Удалить дубликаты», «Текст по столбцам», «Подбор параметра».
// Каждое действие отменяется одним Ctrl+Z.

import { ask } from '../../shared/src/platform';
import { columnName, type Model } from './engine';

export interface Rect { r1: number; c1: number; r2: number; c2: number }

export interface DataHost {
  model(): Model;
  sheet(): number;
  selection(): Rect & { row: number; column: number };
  /** Сплошная область вокруг ячейки (или выделения). */
  region(row: number, column: number, start?: Rect): Rect;
  hasHeader(r: Rect): boolean;
  select(r: Rect): void;
  /** Разделитель дробной части, который понимает ввод в ячейку. */
  decimal(): '.' | ',';
  /** Перерисовать после правки. */
  refresh(): void;
  toast(text: string): void;
  focus(): void;
}

/** Адрес ячейки «B3» или «$B$3» → строка и столбец (с 1). */
export function parseCell(text: string): { row: number; column: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(text.trim());
  if (!m) return null;
  const column = m[1].toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const row = Number(m[2]);
  return row >= 1 && row <= 1_048_576 && column <= 16_384 ? { row, column } : null;
}

/** Разбиение строки по разделителям; текст в кавычках не режется, «""» внутри кавычек — одна кавычка. */
export function splitText(text: string, delimiters: string, merge: boolean): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cur += ch;
      else if (text[i + 1] === '"') { cur += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (delimiters.includes(ch)) {
      if (merge) while (i + 1 < text.length && delimiters.includes(text[i + 1])) i++;
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * Подбор x, при котором f(x) = target: метод секущих, а как только найдены значения по обе стороны — деление отрезка.
 * null — решения не нашлось (или f не даёт числа).
 */
export function solve(f: (x: number) => number | null, start: number, target: number, steps = 120): number | null {
  const eps = 1e-9 * Math.max(1, Math.abs(target));
  const g = (x: number) => { const y = f(x); return y === null || !Number.isFinite(y) ? null : y - target; };
  let x0 = start, y0 = g(x0);
  if (y0 !== null && Math.abs(y0) <= eps) return x0;
  let x1 = start + Math.max(Math.abs(start) * 0.01, 1), y1 = g(x1);
  let low: [number, number] | null = null, high: [number, number] | null = null;
  const note = (x: number, y: number | null) => { if (y === null) return; if (y < 0) low = [x, y]; else high = [x, y]; };
  note(x0, y0);
  note(x1, y1);
  for (let i = 0, wide = 10; i < steps; i++) {
    if (y1 !== null && Math.abs(y1) <= eps) return x1;
    let next: number;
    const l = low as [number, number] | null, h = high as [number, number] | null;
    const secant = y0 !== null && y1 !== null && y1 !== y0 ? x1 - y1 * (x1 - x0) / (y1 - y0) : NaN;
    if (l && h) {
      const inside = secant > Math.min(l[0], h[0]) && secant < Math.max(l[0], h[0]);
      next = inside && i % 3 !== 2 ? secant : (l[0] + h[0]) / 2;
    } else if (Number.isFinite(secant) && Math.abs(secant - x1) < 1e12) next = secant;
    else { next = start + (i % 2 ? -wide : wide); if (i % 2) wide *= 10; } // ровный участок: ищем шире
    if (next === x1) break;
    x0 = x1; y0 = y1;
    x1 = next; y1 = g(x1);
    note(x1, y1);
  }
  // Разрывная функция (ЕСЛИ, ОКРУГЛ): отрезок сошёлся, а значения нужного нет — это не решение.
  return y1 !== null && Math.abs(y1) <= 1e-6 * Math.max(1, Math.abs(target)) ? x1 : null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const overlay = () => document.getElementById('recovery')!;

export function modal(html: string, close: () => void): HTMLElement {
  const o = overlay();
  o.innerHTML = `<div class="modal sort-modal">${html}</div>`;
  o.hidden = false;
  const m = o.querySelector<HTMLElement>('.modal')!;
  m.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); m.querySelector<HTMLButtonElement>('button.primary')?.click(); }
  });
  m.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-act="cancel"]')) close(); });
  (m.querySelector<HTMLElement>('input[type="text"]') ?? m.querySelector<HTMLElement>('button.primary'))?.focus();
  return m;
}

/** Можно ли переписывать диапазон: лист не защищён и в нём нет объединённых ячеек. */
function refusal(host: DataHost, r: Rect): string | null {
  const model = host.model(), sheet = host.sheet();
  if (model.isSheetProtected(sheet)) return 'Лист защищён: снимите защиту (Рецензирование, «Защитить лист»).';
  if (model.getMergedCells(sheet).some((m) => m.row <= r.r2 && m.row + m.height - 1 >= r.r1 && m.column <= r.c2 && m.column + m.width - 1 >= r.c1)) {
    return 'В диапазоне есть объединённые ячейки: сначала отмените объединение.';
  }
  return null;
}

/** Диапазон с данными: выделение (обрезанное по занятой части) или область вокруг одной ячейки. */
function dataRange(host: DataHost): Rect | null {
  const s = host.selection();
  const single = s.r1 === s.r2 && s.c1 === s.c2;
  const d = host.model().getSheetDimension(host.sheet());
  const r = single ? host.region(s.row, s.column) : { r1: s.r1, c1: s.c1, r2: Math.min(s.r2, d[2]), c2: Math.min(s.c2, d[3]) };
  return r.r2 > r.r1 && r.c2 >= r.c1 ? r : null;
}

// --- Удалить дубликаты ---

/** Строки (номера) из диапазона, повторяющие более раннюю строку по выбранным столбцам; регистр не важен, как в Excel. */
function duplicateRows(host: DataHost, r: Rect, columns: number[], header: boolean): Set<number> {
  const model = host.model(), sheet = host.sheet();
  const seen = new Set<string>(), out = new Set<number>();
  for (let row = header ? r.r1 + 1 : r.r1; row <= r.r2; row++) {
    const key = JSON.stringify(columns.map((c) => model.getFormattedCellValue(sheet, row, c).toLocaleLowerCase('ru')));
    if (seen.has(key)) out.add(row); else seen.add(key);
  }
  return out;
}

/** Убрать строки диапазона: оставшиеся поднимаются внутри него (формулы и оформление переезжают с ними). */
function removeRows(host: DataHost, r: Rect, remove: Set<number>): void {
  const model = host.model(), sheet = host.sheet();
  const mark = model.undoMark();
  try {
    let target = r.r1;
    for (let row = r.r1; row <= r.r2;) {
      if (remove.has(row)) { row++; continue; }
      let end = row;
      while (end < r.r2 && !remove.has(end + 1)) end++;
      if (row !== target) {
        model.setSelectedCell(row, r.c1);
        model.setSelectedRange(row, r.c1, end, r.c2);
        const clip = model.copyToClipboard();
        model.setSelectedCell(target, r.c1);
        model.pasteFromClipboard(clip.sheet, clip.range, clip.data, true);
      }
      target += end - row + 1;
      row = end + 1;
    }
    if (target <= r.r2) {
      model.rangeClearContents(sheet, target, r.c1, r.r2, r.c2);
      model.rangeClearFormatting(sheet, target, r.c1, r.r2, r.c2);
    }
  } finally {
    model.mergeUndoSince(mark);
  }
}

export function duplicatesDialog(host: DataHost): void {
  const r = dataRange(host);
  if (!r) { host.toast('Выделите таблицу или поставьте курсор внутрь неё.'); return; }
  const no = refusal(host, r);
  if (no) { host.toast(no); return; }
  const model = host.model(), sheet = host.sheet();
  const filter = model.getAutoFilter(sheet);
  if (filter.length && filter[0] <= r.r2 && filter[2] >= r.r1) { host.toast('На таблице включён фильтр: выключите его, чтобы удалить дубликаты.'); return; }
  host.select(r);
  const close = () => { overlay().hidden = true; host.focus(); };
  const columns = Array.from({ length: r.c2 - r.c1 + 1 }, (_, i) => r.c1 + i);
  const title = (c: number, header: boolean) => (header && model.getFormattedCellValue(sheet, r.r1, c)) || `Столбец ${columnName(c)}`;
  const m = modal(`<h2>Удалить дубликаты</h2>
    <p>Диапазон ${columnName(r.c1)}${r.r1}:${columnName(r.c2)}${r.r2}. Строка удаляется, если в отмеченных столбцах она повторяет строку выше.</p>
    <p><label><input type="checkbox" data-f="header"${host.hasHeader(r) ? ' checked' : ''}> Мои данные содержат заголовки</label></p>
    <div data-f="columns" style="max-height:220px;overflow:auto;border:1px solid var(--border);padding:6px 8px;border-radius:4px"></div>
    <p data-f="count" aria-live="polite"></p>
    <div class="rec-actions"><button data-act="ok" class="primary">Удалить</button><button data-act="cancel">Отмена</button></div>`, close);
  const header = m.querySelector<HTMLInputElement>('[data-f="header"]')!;
  const list = m.querySelector<HTMLElement>('[data-f="columns"]')!;
  const ok = m.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
  const chosen = () => Array.from(list.querySelectorAll<HTMLInputElement>('input:checked'), (i) => Number(i.value));
  let found = new Set<number>();
  const count = () => {
    const cols = chosen();
    found = cols.length ? duplicateRows(host, r, cols, header.checked) : new Set();
    m.querySelector('[data-f="count"]')!.textContent = !cols.length ? 'Отметьте хотя бы один столбец.'
      : found.size ? `Будет удалено строк: ${found.size}.` : 'Повторов нет.';
    ok.disabled = !found.size;
  };
  const fill = () => {
    const was = new Set(chosen()), first = !list.childElementCount;
    list.innerHTML = columns.map((c) => `<label style="display:block"><input type="checkbox" value="${c}"${first || was.has(c) ? ' checked' : ''}> ${esc(title(c, header.checked))}</label>`).join('');
    count();
  };
  header.addEventListener('change', fill);
  list.addEventListener('change', count);
  ok.addEventListener('click', () => {
    const n = found.size;
    close();
    try { removeRows(host, r, found); } catch (e) { host.toast(`Не удалось удалить дубликаты: ${e}`); }
    host.select(r);
    host.refresh();
    host.toast(`Удалено строк-дубликатов: ${n}. Отменить: Ctrl+Z.`);
  });
  fill();
}

// --- Текст по столбцам ---

export function textToColumnsDialog(host: DataHost): void {
  const s = host.selection(), model = host.model(), sheet = host.sheet();
  if (s.c1 !== s.c2) { host.toast('Выделите один столбец с текстом.'); return; }
  let r1 = s.r1, r2 = Math.min(s.r2, model.getSheetDimension(sheet)[2]);
  if (s.r1 === s.r2) {
    const filled = new Set(model.getRowsWithData(sheet, s.c1));
    if (filled.has(s.row)) {
      r1 = r2 = s.row;
      while (filled.has(r1 - 1)) r1--;
      while (filled.has(r2 + 1)) r2++;
    }
  }
  // Формулы не режем: их текст пропал бы.
  const rows: { row: number; text: string }[] = [];
  for (let row = r1; row <= r2; row++) {
    if (model.getCellContent(sheet, row, s.c1).startsWith('=')) continue;
    const text = model.getFormattedCellValue(sheet, row, s.c1);
    if (text) rows.push({ row, text });
  }
  if (!rows.length) { host.toast('В выделении нет текста, который можно разделить.'); return; }
  const close = () => { overlay().hidden = true; host.focus(); };
  const has = (ch: string) => rows.some((x) => x.text.includes(ch));
  const guess = has(';') ? ';' : has('\t') ? '\t' : has(',') ? ',' : ' ';
  const box = (ch: string, label: string) => `<label style="margin-right:12px"><input type="checkbox" data-d="${ch === '\t' ? 'tab' : ch}"${ch === guess ? ' checked' : ''}> ${label}</label>`;
  const m = modal(`<h2>Текст по столбцам</h2>
    <p>Разделители: ${box(';', 'точка с запятой')}${box(',', 'запятая')}${box(' ', 'пробел')}${box('\t', 'табуляция')}
      <label>другой: <input type="text" data-f="other" maxlength="1" style="width:3em"></label></p>
    <p><label><input type="checkbox" data-f="merge"${guess === ' ' ? ' checked' : ''}> Считать разделители подряд одним</label></p>
    <p><label><input type="checkbox" data-f="astext"> Оставить всё текстом (сохраняет нули в начале и длинные номера)</label></p>
    <div data-f="preview" style="max-height:200px;overflow:auto;border:1px solid var(--border);border-radius:4px"></div>
    <div class="rec-actions"><button data-act="ok" class="primary">Разделить</button><button data-act="cancel">Отмена</button></div>`, close);
  const flag = (name: string) => m.querySelector<HTMLInputElement>(`[data-f="${name}"]`)!;
  const delimiters = () => Array.from(m.querySelectorAll<HTMLInputElement>('[data-d]:checked'), (i) => (i.dataset.d === 'tab' ? '\t' : i.dataset.d!)).join('') + flag('other').value;
  const split = (text: string) => { const d = delimiters(); return d ? splitText(text, d, flag('merge').checked) : [text]; };
  const preview = () => {
    m.querySelector('[data-f="preview"]')!.innerHTML = `<table style="border-collapse:collapse;width:100%">${rows.slice(0, 6)
      .map((x) => `<tr>${split(x.text).map((p) => `<td style="border:1px solid var(--border);padding:2px 6px;white-space:pre">${esc(p)}</td>`).join('')}</tr>`).join('')}</table>`;
  };
  m.addEventListener('input', preview);
  preview();
  m.querySelector('[data-act="ok"]')!.addEventListener('click', async () => {
    const parts = rows.map((x) => ({ row: x.row, cells: split(x.text) }));
    const width = Math.max(...parts.map((p) => p.cells.length));
    const asText = flag('astext').checked;
    if (width < 2) { host.toast('С этими разделителями текст не делится.'); return; }
    if (s.c1 + width - 1 > 16_384) { host.toast('Столбцов получается больше, чем помещается на листе.'); return; }
    close();
    const target = { r1: parts[0].row, c1: s.c1, r2: parts[parts.length - 1].row, c2: s.c1 + width - 1 };
    const no = refusal(host, target);
    if (no) { host.toast(no); return; }
    const occupied = parts.some((p) => p.cells.some((_, i) => i > 0 && model.getCellContent(sheet, p.row, s.c1 + i) !== ''));
    if (occupied && !await ask('Справа уже есть данные. Заменить их?', 'Заменить', 'Отмена')) return;
    const mark = model.undoMark();
    try {
      for (const p of parts) {
        p.cells.forEach((value, i) => {
          const risky = /^[=+@]/.test(value); // не превращать текст в формулу
          model.setUserInput(sheet, p.row, s.c1 + i, value !== '' && (asText || risky) ? `'${value}` : value);
        });
      }
    } catch (e) {
      host.toast(`Не удалось разделить текст: ${e}`);
    } finally {
      model.mergeUndoSince(mark);
    }
    host.select(target);
    host.refresh();
  });
}

// --- Подбор параметра ---

export function goalSeekDialog(host: DataHost): void {
  const model = host.model(), sheet = host.sheet(), s = host.selection();
  const close = () => { overlay().hidden = true; host.focus(); };
  const m = modal(`<h2>Подбор параметра</h2>
    <p>Программа меняет одну ячейку так, чтобы формула дала нужное значение.</p>
    <p><label>Установить в ячейке (с формулой): <input type="text" data-f="cell" value="${columnName(s.column)}${s.row}" style="width:8em"></label></p>
    <p><label>Значение: <input type="text" data-f="value" inputmode="decimal" style="width:10em"></label></p>
    <p><label>Изменяя значение ячейки: <input type="text" data-f="by" style="width:8em"></label></p>
    <p data-f="note" role="alert" style="color:var(--muted)"></p>
    <div class="rec-actions"><button data-act="ok" class="primary">Подобрать</button><button data-act="cancel">Отмена</button></div>`, close);
  const field = (name: string) => m.querySelector<HTMLInputElement>(`[data-f="${name}"]`)!;
  const say = (text: string) => { m.querySelector('[data-f="note"]')!.textContent = text; };
  field('value').focus();
  m.querySelector('[data-act="ok"]')!.addEventListener('click', () => {
    const cell = parseCell(field('cell').value), by = parseCell(field('by').value);
    const target = Number(field('value').value.replace(/[\s\u00a0]/g, '').replace(',', '.'));
    if (!cell || !model.getCellContent(sheet, cell.row, cell.column).startsWith('=')) return say('В первой ячейке должна быть формула.');
    if (!field('value').value.trim() || !Number.isFinite(target)) return say('Значение должно быть числом.');
    if (!by) return say('Укажите ячейку, которую можно менять, например B2.');
    if (model.getCellContent(sheet, by.row, by.column).startsWith('=')) return say('В изменяемой ячейке не должно быть формулы.');
    const no = refusal(host, { r1: by.row, c1: by.column, r2: by.row, c2: by.column });
    if (no) return say(no);
    const number = (at: { row: number; column: number }) => model.getRangeNumbers(sheet, at.row, at.column, at.row, at.column)[0] ?? null;
    const put = (x: number) => model.setUserInput(sheet, by.row, by.column, String(x).replace('.', host.decimal()));
    const start = number(by) ?? 0;
    const mark = model.undoMark();
    let answer: number | null = null, got: string;
    try {
      answer = solve((x) => { put(x); return number(cell); }, start, target);
      if (answer !== null) put(answer);
      got = model.getFormattedCellValue(sheet, cell.row, cell.column);
    } finally {
      model.mergeUndoSince(mark);
    }
    if (answer === null) {
      model.undo(); // вернуть изменяемую ячейку как была
      host.refresh();
      return say('Решение не найдено: ячейка не изменена. Проверьте, что формула зависит от изменяемой ячейки.');
    }
    close();
    host.select({ r1: by.row, c1: by.column, r2: by.row, c2: by.column });
    host.refresh();
    host.toast(`Подобрано: ${columnName(by.column)}${by.row} = ${model.getFormattedCellValue(sheet, by.row, by.column)}, результат ${got}. Отменить: Ctrl+Z.`);
  });
}
