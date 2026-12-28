// SPDX-License-Identifier: AGPL-3.0-or-later
// «Сводная таблица»: окно полей, построение на листе, «Обновить», «Удалить».

import { ask } from '../../shared/src/platform';
import { columnName, columnNumber, nextSheetName, realSheetCount, type Model } from './engine';
import { modal, overlay } from './data-tools';
import { build, cacheXml, expand, groupError, FUNCS, itemsOf, keyOf, parsePivot, remap, tableXml, BLANK, type DateUnit, type Func, type Calculated, DIV0, type Parsed, type Source, type Spec, type Value } from './pivot';

export interface Rect { r1: number; c1: number; r2: number; c2: number }
export interface PivotHost {
  model(): Model;
  sheet(): number;
  selection(): Rect & { row: number; column: number };
  region(row: number, column: number, start?: Rect): Rect;
  decimal(): '.' | ',';
  /** Показать лист и выделить ячейку. */
  go(sheet: number, row: number, column: number): void;
  refresh(): void;
  toast(text: string): void;
  focus(): void;
}

export interface PivotInfo {
  xml: string; definition: string; records: string;
  location: [number, number, number, number];
  sourceSheet?: number | null; sourceArea?: [number, number, number, number] | null;
}

const MAX_ROWS = 200_000;
export const pivotsOf = (model: Model, sheet: number) => model.getPivots(sheet) as PivotInfo[];
const address = (r: Rect) => `${columnName(r.c1)}${r.r1}:${columnName(r.c2)}${r.r2}`;
const sheetNames = (m: Model) => m.getWorksheetsProperties().map((p) => p.name);

/** Число фильтров отчёта над таблицей: они занимают строки и пустую строку под ними. */
const pageRowsOf = (info: PivotInfo) => { const n = Number(/rowPageCount="(\d+)"/.exec(info.xml)?.[1] ?? 0); return n ? n + 1 : 0; };
export const areaOf = (info: PivotInfo): Rect => ({ r1: Math.max(1, info.location[0] - pageRowsOf(info)), c1: info.location[1], r2: info.location[2], c2: info.location[3] });

export function pivotAt(model: Model, sheet: number, row: number, column: number): number {
  return pivotsOf(model, sheet).findIndex((p) => { const a = areaOf(p); return row >= a.r1 && row <= a.r2 && column >= a.c1 && column <= a.c2; });
}

const isDateFormat = (code: string) => /[ydд]|гг|mmm|МММ/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

/** Читает диапазон с заголовком; строка — почему нельзя. */
export function readSource(model: Model, sheet: number, r: Rect): Source | string {
  if (r.r2 <= r.r1) return 'Нужна строка заголовков и хотя бы одна строка данных.';
  if (r.r2 - r.r1 > MAX_ROWS) return `Слишком много строк: не больше ${MAX_ROWS}.`;
  const headers: string[] = [];
  for (let c = r.c1; c <= r.c2; c++) {
    const h = model.getFormattedCellValue(sheet, r.r1, c);
    if (!h.trim()) return `Пустой заголовок в столбце ${columnName(c)}: у каждого поля должно быть название.`;
    if (headers.some((x) => x.toLowerCase() === h.toLowerCase())) return `Заголовок «${h}» повторяется.`;
    headers.push(h);
  }
  const width = headers.length;
  const numbers = model.getRangeNumbers(sheet, r.r1 + 1, r.c1, r.r2, r.c2);
  const dates: boolean[] = headers.map(() => false), checked = headers.map(() => false);
  const rows: Value[][] = [];
  for (let row = r.r1 + 1, at = 0; row <= r.r2; row++) {
    const line: Value[] = [];
    for (let i = 0; i < width; i++, at++) {
      const column = r.c1 + i, n = numbers[at];
      if (Number.isFinite(n)) {
        if (!checked[i]) { checked[i] = true; dates[i] = isDateFormat(model.getCellStyle(sheet, row, column).style.num_fmt); }
        line.push({ t: 'n', v: n, text: dates[i] ? model.getFormattedCellValue(sheet, row, column) : String(n) });
        continue;
      }
      const text = model.getFormattedCellValue(sheet, row, column);
      const type = model.getCellType(sheet, row, column);
      if (text === '') line.push({ t: 'm', v: '', text: BLANK });
      else if (type === 4) line.push({ t: 'b', v: /^(истина|true)$/i.test(text) ? 1 : 0, text });
      else if (type === 16) line.push({ t: 'e', v: text, text });
      else line.push({ t: 's', v: text, text });
    }
    rows.push(line);
  }
  // Даты подписываются так, как показаны в ячейках.
  return { headers, rows, dates };
}

function put(host: PivotHost, sheet: number, row: number, column: number, value: number | string): void {
  const model = host.model();
  if (typeof value === 'number') { model.setUserInput(sheet, row, column, String(value).replace('.', host.decimal())); return; }
  model.setUserInput(sheet, row, column, value);
  if (value === DIV0 && model.getCellType(sheet, row, column) === 16) return;
  // Текст «01», «=x» или «1.5» должен остаться текстом.
  if (model.getCellType(sheet, row, column) !== 2 || model.getCellContent(sheet, row, column) !== value) model.setUserInput(sheet, row, column, `'${value}`);
}

export interface Request {
  source: { sheet: number; area: Rect };
  spec: Spec;
  /** Куда: лист и левый верхний угол; sheet = null — новый лист. */
  target: { sheet: number | null; row: number; column: number };
  /** Номер заменяемой сводной на листе назначения. */
  replace: number | null;
  name: string;
}

/** Строит (или перестраивает) сводную одним шагом отмены; строка — почему не получилось. */
export async function apply(host: PivotHost, req: Request): Promise<string | null> {
  const model = host.model();
  const source = readSource(model, req.source.sheet, req.source.area);
  if (typeof source === 'string') return source;
  if (!req.spec.values.length && !req.spec.rows.length && !req.spec.cols.length) return 'Выберите хотя бы одно поле.';
  let built;
  try { built = build(source, req.spec); } catch (e) { return (e as Error).message; }
  const height = built.cells.length, width = built.cells[0].length;
  const old = req.replace !== null && req.target.sheet !== null ? pivotsOf(model, req.target.sheet)[req.replace] : null;
  const { row, column } = req.target;
  if (row + height - 1 > 1_048_576 || column + width - 1 > 16_384) return 'Сводная не помещается на листе.';
  const area: Rect = { r1: row, c1: column, r2: row + height - 1, c2: column + width - 1 };
  const before = old ? areaOf(old) : null;
  if (req.target.sheet !== null) {
    const sheet = req.target.sheet;
    if (model.isSheetProtected(sheet)) return 'Лист защищён: снимите защиту.';
    const overlaps = (a: Rect, b: Rect) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
    if (sheet === req.source.sheet && overlaps(area, req.source.area)) return 'Сводная накрывает свой источник: выберите другое место.';
    if (pivotsOf(model, sheet).some((p, i) => i !== req.replace && overlaps(area, areaOf(p)))) return 'Здесь уже стоит другая сводная таблица.';
    if (model.getMergedCells(sheet).some((m) => overlaps(area, { r1: m.row, c1: m.column, r2: m.row + m.height - 1, c2: m.column + m.width - 1 }))) return 'В этом месте есть объединённые ячейки.';
    const d = model.getSheetDimension(sheet);
    let busy = false;
    for (let r = area.r1; r <= Math.min(area.r2, d[2]) && !busy; r++) {
      for (let c = area.c1; c <= Math.min(area.c2, d[3]) && !busy; c++) {
        if (before && r >= before.r1 && r <= before.r2 && c >= before.c1 && c <= before.c2) continue;
        busy = model.getCellContent(sheet, r, c) !== '';
      }
    }
    if (busy && !await ask(`В диапазоне ${address(area)} есть данные. Заменить их сводной таблицей?`, 'Заменить', 'Отмена')) return 'Сводная не построена: место занято.';
  }

  // Числовой формат значений берётся из первого числа столбца-источника.
  const formats = req.spec.values.map((v) => {
    if (v.func === 'count' || v.field < 0) return 'general';
    const at = source.rows.findIndex((r) => r[v.field].t === 'n');
    return at < 0 ? 'general' : model.getCellStyle(req.source.sheet, req.source.area.r1 + 1 + at, req.source.area.c1 + v.field).style.num_fmt;
  });
  const sourceName = sheetNames(model)[req.source.sheet];
  const mark = model.undoMark();
  let sheet = req.target.sheet, sourceSheet = req.source.sheet;
  try {
    if (sheet === null) {
      const name = nextSheetName(model);
      model.newSheet();
      sheet = realSheetCount(model) - 1;
      model.renameSheet(sheet, name);
      if (sourceSheet >= sheet) sourceSheet++; // служебные листы внешних связей сдвинулись
    }
    if (before) {
      model.rangeClearContents(sheet, before.r1, before.c1, before.r2, before.c2);
      model.rangeClearFormatting(sheet, before.r1, before.c1, before.r2, before.c2);
    }
    model.rangeClearContents(sheet, area.r1, area.c1, area.r2, area.c2);
    model.pauseEvaluation();
    try {
      built.cells.forEach((line, i) => line.forEach((v, j) => { if (v !== null) put(host, sheet!, row + i, column + j, v); }));
    } finally {
      model.resumeEvaluation();
      model.evaluate();
    }
    const top = row + built.pageRows;
    const style = (r1: number, c1: number, h: number, w: number, path: string, value: string) => {
      if (h > 0 && w > 0) model.updateRangeStyle({ sheet: sheet!, row: r1, column: c1, height: h, width: w }, path, value);
    };
    style(top, column, built.headerRows, width, 'font.b', 'true');
    if (built.totalRow) style(area.r2, column, 1, width, 'font.b', 'true');
    const dataRows = area.r2 - top - built.headerRows + 1;
    const dataColumns = width - built.labelColumns;
    formats.forEach((code, i) => {
      if (code === 'general') return;
      for (let k = i; k < dataColumns; k += formats.length) style(top + built.headerRows, column + built.labelColumns + k, dataRows, 1, 'num_fmt', code);
    });
    // Даты в подписях строк.
    expand(source, req.spec).spec.rows.forEach((f, i) => {
      if (source.dates[f] && !req.spec.groups?.[f]?.length) style(top + built.headerRows, column + i, dataRows - (built.totalRow ? 1 : 0), 1, 'num_fmt', 'dd.mm.yyyy');
    });
    // На новом листе столбцы — по длине подписей.
    if (req.target.sheet === null) {
      for (let j = 0; j < width; j++) {
        const longest = built.cells.reduce((n, line) => Math.max(n, String(line[j] ?? '').length), 0);
        model.setColumnsWidth(sheet, column + j, column + j, Math.min(320, Math.max(90, longest * 9 + 16)));
      }
    }
    const location: PivotInfo['location'] = [top, column, area.r2, area.c2];
    const info: PivotInfo = {
      xml: tableXml(source, req.spec, built, address({ r1: top, c1: column, r2: area.r2, c2: area.c2 }), req.name),
      ...cacheXml(source, address(req.source.area), sourceName, req.spec),
      location,
      sourceSheet,
      sourceArea: [req.source.area.r1, req.source.area.c1, req.source.area.r2, req.source.area.c2],
    };
    model.setPivot(sheet, req.replace ?? -1, info);
    model.evaluate(); // ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ читает новое описание
  } finally {
    model.mergeUndoSince(mark);
  }
  host.go(sheet, row, column);
  host.refresh();
  return null;
}

export interface Existing { index: number; info: PivotInfo; parsed: Parsed; area: Rect }

/** Источник существующей сводной и её поля в нынешних столбцах; строка — почему нельзя. */
export function reopen(model: Model, info: PivotInfo, parsed: Parsed): { sheet: number; area: Rect; spec: Spec; source: Source } | string {
  if (info.sourceSheet === null || info.sourceSheet === undefined || !info.sourceArea) {
    return parsed.sourceName ? `источник задан именем «${parsed.sourceName}»` : 'лист с источником удалён';
  }
  const [r1, c1, r2, c2] = info.sourceArea;
  const area = { r1, c1, r2, c2 };
  const source = readSource(model, info.sourceSheet, area);
  if (typeof source === 'string') return source;
  const spec = remap(parsed.spec, parsed.fields, source.headers);
  return typeof spec === 'string' ? spec : { sheet: info.sourceSheet, area, spec, source };
}

export function existing(host: PivotHost, index: number): Existing | string {
  const info = pivotsOf(host.model(), host.sheet())[index];
  const parsed = parsePivot(info.xml, info.definition);
  return typeof parsed === 'string' ? parsed : { index, info, parsed, area: areaOf(info) };
}

export const confirmForeign = (p: Parsed) => p.own ? Promise.resolve(true)
  : ask('Сводная создана в другой программе. После обновления здесь она станет табличной, без промежуточных итогов и своего оформления. Обновить? (Отменить: Ctrl+Z.)', 'Обновить', 'Отмена');

/** «Обновить»: сводная под курсором, иначе все на листе. */
export async function refreshPivots(host: PivotHost): Promise<void> {
  const model = host.model(), sheet = host.sheet(), s = host.selection();
  const under = pivotAt(model, sheet, s.row, s.column);
  const indexes = under >= 0 ? [under] : pivotsOf(model, sheet).map((_, i) => i);
  if (!indexes.length) { host.toast('На этом листе нет сводных таблиц.'); return; }
  let done = 0;
  for (const i of indexes) {
    const found = existing(host, i);
    const data = typeof found === 'string' ? found : reopen(model, found.info, found.parsed);
    if (typeof found === 'string' || typeof data === 'string') { host.toast(`Обновить здесь нельзя: ${typeof found === 'string' ? found : data}. Excel пересчитает сводную при открытии файла.`); continue; }
    if (!await confirmForeign(found.parsed)) continue;
    const no = await apply(host, {
      source: { sheet: data.sheet, area: data.area }, spec: data.spec, replace: i, name: found.parsed.name,
      target: { sheet, row: found.area.r1, column: found.area.c1 },
    });
    if (no) host.toast(no); else done++;
  }
  if (done) host.toast(done > 1 ? `Обновлено сводных таблиц: ${done}.` : 'Сводная таблица обновлена.');
}

/** «A1:D10» или «Лист2!A1:D10». */
export function parseRange(model: Model, text: string, current: number): { sheet: number; area: Rect } | null {
  const m = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(text.trim());
  if (!m) return null;
  const name = m[1]?.replace(/''/g, "'") ?? m[2];
  const sheet = name === undefined ? current : sheetNames(model).findIndex((n) => n.toLowerCase() === name.toLowerCase());
  const a = columnNumber(m[3]), b = m[5] ? columnNumber(m[5]) : a, x = Number(m[4]), y = m[6] ? Number(m[6]) : x;
  const area = { r1: Math.min(x, y), c1: Math.min(a, b), r2: Math.max(x, y), c2: Math.max(a, b) };
  return sheet >= 0 && area.r1 >= 1 && area.r2 <= 1_048_576 && area.c2 <= 16_384 ? { sheet, area } : null;
}

const quoted = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/** Окно «Сводная таблица»: новая или та, в которой стоит курсор. */
export function pivotDialog(host: PivotHost): void {
  const model = host.model(), sheet = host.sheet(), s = host.selection();
  const index = pivotAt(model, sheet, s.row, s.column);
  let old: Existing | null = null;
  let initial: { sheet: number; area: Rect; spec: Spec } | null = null;
  if (index >= 0) {
    const found = existing(host, index);
    const data = typeof found === 'string' ? found : reopen(model, found.info, found.parsed);
    if (typeof found === 'string' || typeof data === 'string') { host.toast(`Изменить здесь нельзя: ${typeof found === 'string' ? found : data}. Excel пересчитает сводную при открытии файла.`); return; }
    old = found;
    initial = data;
  } else {
    const area = s.r1 === s.r2 && s.c1 === s.c2 ? host.region(s.row, s.column) : { r1: s.r1, c1: s.c1, r2: s.r2, c2: s.c2 };
    const d = model.getSheetDimension(sheet);
    area.r2 = Math.min(area.r2, d[2]);
    area.c2 = Math.min(area.c2, d[3]);
    initial = { sheet, area, spec: { rows: [], cols: [], values: [], filters: [], hidden: {} } };
  }
  const close = () => { overlay().hidden = true; host.focus(); };
  const m = modal(`<h2>Сводная таблица</h2>
    <p><label>Источник (с заголовками): <input type="text" data-f="range" style="width:16em"></label></p>
    <div data-f="fields" style="max-height:40vh;overflow:auto;border:1px solid var(--border);border-radius:4px;padding:4px 8px;margin-bottom:12px"></div>
    <div data-f="calc" style="margin-bottom:12px"></div>
    <p><button type="button" data-act="calc">Добавить вычисляемое поле</button></p>
    <p data-f="place"><label><input type="radio" name="pv-place" value="new" checked> На новый лист</label>
      <label><input type="radio" name="pv-place" value="here"> В ячейку</label> <input type="text" data-f="cell" style="width:10em" aria-label="Ячейка для сводной"></p>
    <p data-f="note" role="alert" style="color:var(--muted)"></p>
    <div class="rec-actions"><button data-act="ok" class="primary">${old ? 'Изменить' : 'Создать'}</button>${old ? '<button data-act="delete" class="danger">Удалить сводную</button>' : ''}<button data-act="cancel">Отмена</button></div>`, close);
  const field = <T extends HTMLElement>(name: string) => m.querySelector<T>(`[data-f="${name}"]`)!;
  const range = field<HTMLInputElement>('range'), list = field('fields'), cell = field<HTMLInputElement>('cell');
  const say = (text: string) => { field('note').textContent = text; };
  range.value = `${quoted(sheetNames(model)[initial.sheet])}!${address(initial.area)}`;
  if (old) field('place').hidden = true;

  let spec = initial.spec;
  let source: Source | null = null;
  const option = (value: string, label: string, selected: boolean) => { const o = new Option(label, value); o.selected = selected; return o; };
  const fill = () => {
    const at = parseRange(model, range.value, sheet);
    const read = at ? readSource(model, at.sheet, at.area) : 'Диапазон записан неверно: например, A1:D20 или Лист2!A1:D20.';
    list.replaceChildren();
    if (typeof read === 'string') { source = null; say(read); return; }
    say('');
    // Смена источника: выбранные поля переносятся по названиям.
    if (source) {
      const moved = remap(spec, source.headers, read.headers);
      spec = typeof moved === 'string' ? { rows: [], cols: [], values: [], filters: [], hidden: {} } : moved;
    }
    source = read;
    read.headers.forEach((name, f) => {
      const line = document.createElement('div');
      line.style.cssText = 'display:flex;gap:8px;align-items:center;margin:4px 0';
      const title = document.createElement('span');
      title.textContent = name;
      title.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      const where = document.createElement('select');
      where.dataset.field = String(f);
      where.setAttribute('aria-label', `Поле «${name}»`);
      const value = spec.values.find((v) => v.field === f);
      const current = spec.rows.includes(f) ? 'row' : spec.cols.includes(f) ? 'col' : spec.filters.some((x) => x.field === f) ? 'page' : value ? `v:${value.func}` : '';
      where.append(option('', 'не использовать', current === ''), option('row', 'в строки', current === 'row'), option('col', 'в столбцы', current === 'col'),
        option('page', 'в фильтр', current === 'page'), ...FUNCS.map(([id, label]) => option(`v:${id}`, `значения: ${label.toLowerCase()}`, current === `v:${id}`)));
      const only = document.createElement('select');
      only.dataset.filter = String(f);
      only.setAttribute('aria-label', `Значение фильтра «${name}»`);
      only.style.maxWidth = '12em';
      const chosen = spec.filters.find((x) => x.field === f)?.item ?? null;
      const items = () => {
        only.hidden = where.value !== 'page';
        if (only.hidden || only.options.length) return;
        only.append(option('', '(Все)', chosen === null), ...itemsOf(read, f).slice(0, 2000).map((v) => option(keyOf(v), v.t === 'm' ? BLANK : v.text, keyOf(v) === chosen)));
      };
      where.addEventListener('change', items);
      items();
      line.append(title, where, only);
      // Даты в строках и столбцах можно сгруппировать.
      if (!groupError(read, f)) {
        const group = document.createElement('select');
        group.dataset.group = String(f);
        group.setAttribute('aria-label', `Группировка поля «${name}»`);
        const now = (spec.groups?.[f] ?? []).join(',');
        for (const [value, label] of [['', 'без группировки'], ['months', 'по месяцам'], ['quarters', 'по кварталам'], ['years', 'по годам'], ['years,quarters', 'годы и кварталы'], ['years,months', 'годы и месяцы'], ['years,quarters,months', 'годы, кварталы, месяцы']]) {
          group.append(option(value, label, value === now));
        }
        const show = () => { group.hidden = where.value !== 'row' && where.value !== 'col'; };
        where.addEventListener('change', show);
        show();
        line.append(group);
      }
      list.append(line);
    });
  };
  range.addEventListener('change', fill);
  fill();

  /** Строка вычисляемого поля: название, формула, показывать ли в значениях. */
  const calcLine = (c: Calculated, shown: boolean) => {
    const line = document.createElement('div');
    line.style.cssText = 'display:flex;gap:8px;align-items:center;margin:4px 0';
    const input = (label: string, value: string, hint: string, css: string) => {
      const e = document.createElement('input');
      Object.assign(e, { type: 'text', value, placeholder: hint });
      e.style.cssText = css;
      e.dataset.calc = label === 'Название вычисляемого поля' ? 'name' : 'formula';
      e.setAttribute('aria-label', label);
      return e;
    };
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = shown;
    const label = document.createElement('label');
    label.append(check, ' в значениях');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = 'Удалить вычисляемое поле';
    remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', () => line.remove());
    line.append(input('Название вычисляемого поля', c.name, 'Название', 'width:10em'),
      input('Формула вычисляемого поля', c.formula, "Сумма*0,2 или 'Цена за штуку'*2", 'flex:1'), label, remove);
    field('calc').append(line);
  };
  spec.calculated?.forEach((c, k) => calcLine(c, spec.values.some((v) => v.field === -1 - k)));
  m.querySelector('[data-act="calc"]')!.addEventListener('click', () => calcLine({ name: '', formula: '' }, true));

  /** Выбор из списков; порядок уже выбранных полей сохраняется. */
  const collect = (): Spec => {
    const chosen = Array.from(list.querySelectorAll<HTMLSelectElement>('select[data-field]'), (e) => ({ f: Number(e.dataset.field), where: e.value }));
    const inOrder = (now: number[], before: number[]) => [...before.filter((f) => now.includes(f)), ...now.filter((f) => !before.includes(f))];
    const at = (w: string) => chosen.filter((c) => c.where === w).map((c) => c.f);
    const values = chosen.filter((c) => c.where.startsWith('v:'));
    const lines = Array.from(field('calc').children, (line) => ({
      name: line.querySelector<HTMLInputElement>('[data-calc="name"]')!.value.trim(),
      formula: line.querySelector<HTMLInputElement>('[data-calc="formula"]')!.value.trim(),
      shown: line.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked,
    })).filter((c) => c.name || c.formula);
    // Порядок значений сохраняется: вычисляемые узнаются по названию.
    const key = (f: number) => (f < 0 ? `c:${spec.calculated![-1 - f].name}` : `f:${f}`);
    const picked = new Map<string, Spec['values'][number]>([
      ...values.map((c) => [`f:${c.f}`, { field: c.f, func: c.where.slice(2) as Func }] as const),
      ...lines.flatMap((c, k) => (c.shown ? [[`c:${c.name}`, { field: -1 - k, func: 'sum' as Func }] as const] : [])),
    ]);
    const before = spec.values.map((v) => key(v.field)).filter((k) => picked.has(k));
    return {
      calculated: lines.length ? lines.map(({ name, formula }) => ({ name, formula })) : undefined,
      rows: inOrder(at('row'), spec.rows),
      cols: inOrder(at('col'), spec.cols),
      filters: inOrder(at('page'), spec.filters.map((x) => x.field)).map((f) => ({ field: f, item: list.querySelector<HTMLSelectElement>(`select[data-filter="${f}"]`)!.value || null })),
      values: [...before, ...[...picked.keys()].filter((k) => !before.includes(k))].map((k) => picked.get(k)!),
      // Явный выбор значения фильтра в окне отменяет галочки среза.
      hidden: Object.fromEntries(Object.entries(spec.hidden).filter(([f]) => !list.querySelector<HTMLSelectElement>(`select[data-filter="${f}"]`)?.value)),
      slicers: spec.slicers,
      groups: Object.fromEntries(Array.from(list.querySelectorAll<HTMLSelectElement>('select[data-group]'), (e) => [e.dataset.group!, e.hidden || !e.value ? [] : e.value.split(',') as DateUnit[]])
        .filter(([, units]) => (units as DateUnit[]).length)),
    };
  };

  const ok = m.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
  ok.addEventListener('click', async () => {
    const at = parseRange(model, range.value, sheet);
    if (!at || !source) { fill(); return; }
    let target: Request['target'] = { sheet: null, row: 3, column: 1 };
    if (old) target = { sheet, row: old.area.r1, column: old.area.c1 };
    else if (m.querySelector<HTMLInputElement>('input[value="here"]')!.checked) {
      const to = parseRange(model, cell.value, sheet);
      if (!to) { say('Укажите ячейку, например F3 или Лист2!A1.'); return; }
      target = { sheet: to.sheet, row: to.area.r1, column: to.area.c1 };
    }
    ok.disabled = true;
    if (old && !await confirmForeign(old.parsed)) { ok.disabled = false; return; }
    const count = sheetNames(model).reduce((n, _, i) => n + pivotsOf(model, i).length, 0);
    const no = await apply(host, {
      source: at, spec: collect(), target, replace: old ? old.index : null,
      name: old?.parsed.name ?? `Сводная таблица${count + 1}`,
    });
    ok.disabled = false;
    if (no) say(no); else close();
  });
  cell.addEventListener('input', () => { m.querySelector<HTMLInputElement>('input[value="here"]')!.checked = true; });
  m.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
    if (model.isSheetProtected(sheet)) { say('Лист защищён: снимите защиту.'); return; }
    const a = old!.area, mark = model.undoMark();
    model.rangeClearContents(sheet, a.r1, a.c1, a.r2, a.c2);
    model.rangeClearFormatting(sheet, a.r1, a.c1, a.r2, a.c2);
    model.mergeUndoSince(mark);
    close();
    host.refresh();
    // Описание остаётся в книге: пустая сводная не записывается в файл, а отмена возвращает всё.
    host.toast('Сводная таблица удалена. Отменить: Ctrl+Z.');
  });
}
