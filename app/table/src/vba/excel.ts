// SPDX-License-Identifier: AGPL-3.0-or-later
// Объектная модель Excel для макросов (ADR-039, этап 2.3): Application, Workbook, Worksheets, Range и
// оформление поверх движка ENS-Table. Только книга в памяти: файлы, сеть и программы недоступны.
// Пересчёт на паузе, пока макрос только пишет; перед чтением пересчитываем. Отмену одним шагом делает вызывающий.
import type { Area, Model } from '../engine.ts';
import { VbaStop, type Request, type VbaHost } from '../../../shared/src/vba/interpreter.ts';
import { compare, deref } from '../../../shared/src/vba/ops.ts';
import { NOTHING, VbaArray, VbaDate, VbaError, VbaObject, MAX_ARRAY, toBool, toNumber, toText, type Value } from '../../../shared/src/vba/values.ts';
import { WordObj } from './word.ts';
import { ChartObjectsObj, ShapesObj, type ChartObj } from './charts.ts';
import { OutlookObj, type Draft } from './mail.ts';
import { applyAutoFilter, criterion, removeAutoFilter, showAllData, type Predicate } from './autofilter.ts';
import { FormatConditionsObj } from './condformat.ts';
import { PageSetupObj } from './pagesetup.ts';

const MAX_ROW = 1_048_576;
const MAX_COL = 16_384;
/** Столько ячеек за один раз читает и пишет диапазон (чтобы макрос не «съел» память). */
const MAX_CELLS = 2_000_000;

const X = {
  up: -4162, down: -4121, toLeft: -4159, toRight: -4161, none: -4142, center: -4108, left: -4131, right: -4152,
  top: -4160, bottom: -4107, values: -4163, formulas: -4123, part: 2, whole: 1, yes: 1, descending: 2, landscape: 2, portrait: 1, and: 1, or: 2, filterValues: 7,
  pasteValues: -4163, pasteAll: -4104, pasteFormulas: -4123, blanks: 4, visible: 12, hidden: 0, veryHidden: 2, shown: -1,
};

export const XL_CONSTANTS: Record<string, number> = {
  xlcolumnclustered: 51, xlcolumnstacked: 52, xlbarclustered: 57, xlbarstacked: 58, xlline: 4, xllinemarkers: 65, xlpie: 5, xldoughnut: -4120, xlarea: 1, xlxyscatter: -4169, xlcategory: 1, xlvalue: 2, xllegendpositionbottom: -4107, xllegendpositionright: -4152, xlrows: 1, xlcolumns: 2, olmailitem: 0, olto: 1, olcc: 2, olbcc: 3, olimportancehigh: 2, olimportancenormal: 1, olformatplain: 1, olformathtml: 2, xlup: X.up, xldown: X.down, xltoleft: X.toLeft, xltoright: X.toRight, xlnone: X.none, xlcontinuous: 1, xlcenter: X.center,
  xlleft: X.left, xlright: X.right, xltop: X.top, xlbottom: X.bottom, xlvalues: X.values, xlformulas: X.formulas, xlpart: X.part,
  xlwhole: X.whole, xlportrait: X.portrait, xllandscape: X.landscape, xlpaperletter: 1, xlpapera3: 8, xlpapera4: 9, xlpapera5: 11,
  xlcellvalue: 1, xlexpression: 2, xlblankscondition: 10, xlerrorscondition: 16, xlbetween: 1, xlnotbetween: 2, xlequal: 3,
  xlnotequal: 4, xlgreater: 5, xlless: 6, xlgreaterequal: 7, xllessequal: 8, xlunique: 0, xlduplicate: 1, xland: X.and, xlor: X.or, xlfiltervalues: X.filterValues, xlyes: X.yes, xlno: 2, xlguess: 0, xlascending: 1, xldescending: X.descending, xlpastevalues: X.pasteValues,
  xlpasteall: X.pasteAll, xlpasteformulas: X.pasteFormulas, xlthin: 2, xlmedium: -4138, xlthick: 4, xlhairline: 1,
  xlcalculationmanual: -4135, xlcalculationautomatic: -4105, xlsheetvisible: X.shown, xlsheethidden: X.hidden,
  xlsheetveryhidden: X.veryHidden, xlcsv: 6, xlcsvutf8: 62, xlopenxmlworkbook: 51, xlopenxmlworkbookmacroenabled: 52, xltypepdf: 0, xlcelltypeblanks: X.blanks, xlcelltypevisible: X.visible, xlsolid: 1, xlautomatic: -4105,
};

const COLOR_INDEX = ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF', '#800000', '#008000',
  '#000080', '#808000', '#800080', '#008080', '#C0C0C0', '#808080'];

const bad = (what: string): never => { throw new VbaError(438, `Пока не поддерживается: ${what}`); };
const appError = (message: string): never => { throw new VbaError(1004, message); };

export const colLetters = (c: number): string => {
  let s = '';
  for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const colNumber = (letters: string): number => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

export interface Rect { r1: number; c1: number; r2: number; c2: number }

/** Ссылка вида A1, A1:B2, A:C, 3:5 (со знаками $). */
export function parseRef(text: string): Rect | null {
  const parts = text.trim().replace(/\$/g, '').split(':');
  if (parts.length > 2) return null;
  const one = (p: string) => {
    const m = /^([A-Za-z]{1,3})?(\d{1,7})?$/.exec(p);
    if (!m || (!m[1] && !m[2])) return null;
    const c = m[1] ? colNumber(m[1]) : 0;
    const r = m[2] ? Number(m[2]) : 0;
    return c > MAX_COL || r > MAX_ROW ? null : { c, r };
  };
  const a = one(parts[0]);
  const b = parts[1] !== undefined ? one(parts[1]) : a;
  if (!a || !b) return null;
  // Одна буква или цифра без двоеточия это не ссылка.
  if (parts.length === 1 && (!a.c || !a.r)) return null;
  if (!!a.c !== !!b.c || !!a.r !== !!b.r) return null;
  return {
    r1: a.r ? Math.min(a.r, b.r) : 1, r2: a.r ? Math.max(a.r, b.r) : MAX_ROW,
    c1: a.c ? Math.min(a.c, b.c) : 1, c2: a.c ? Math.max(a.c, b.c) : MAX_COL,
  };
}

export interface ExcelOptions {
  /** Прочитать файл другой книги и создать пустую (`Workbooks.Open`, `Workbooks.Add`). */
  loadBook?(bytes: Uint8Array, path: string): Model;
  newBook?(): Model;
  /** Разделитель дробной части в книге. */
  decimal?: string;
  /** Слова «истина» и «ложь» на языке книги. */
  booleans?: [string, string];
  workbookName?: string;
  /** Полный путь книги (ThisWorkbook.FullName) и сообщения пользователю. */
  bookPath?: string;
  notify?: (text: string) => void;
  /** Папка файла книги (ThisWorkbook.Path). */
  workbookPath?: string;
  /** Активный лист и ячейка на начало. */
  sheet?: number;
  row?: number;
  column?: number;
}

/** Состояние одного запуска: текущий лист, выделение, буфер, пересчёт. */
export class ExcelContext {
  readonly model: Model;
  readonly opts: Required<Omit<ExcelOptions, 'loadBook' | 'newBook'>> & Pick<ExcelOptions, 'loadBook' | 'newBook'>;
  sheet: number;
  /** Что искал последний `Find`: для `FindNext`. */
  lastFind: { needle: string; whole: boolean } | null = null;
  sel: Rect;
  clipboard: { range: RangeObj; cut: boolean; sheet: string } | null = null;
  /** Что означает Me в модуле листа или книги. */
  me: VbaObject | null = null;
  /** Поручение вызывающему после метода книги или листа. */
  request: Request | undefined;
  /** Черновики писем, которые макрос просил показать или отправить: открываются после него. */
  mails = new Set<() => Draft>();
  /** Макрос вызывал `Send`: пользователю надо сказать, что письма не ушли. */
  mailSend = false;
  // Свойства окна программы (Visible и другие) запоминаются, но на окно не влияют: макрос не может спрятать книгу.
  sorts: Record<number, VbaObject> = {};
  settings = { screenupdating: true, enableevents: true, displayalerts: true, calculation: -4105, visible: true, displayformulabar: true, displaystatusbar: true };
  /** Диаграмма после `Activate`/`Select` (`ActiveChart`). */
  activeChart: ChartObj | null = null;
  private dirty = false;
  private paused = false;
  /** Книга запуска (с макросом); у открытых макросом книг — она же. */
  root: ExcelContext = this;
  /** Открытые макросом книги (только у `root`) и активная из них (`null` — своя). */
  books: ExcelContext[] = [];
  activeBook: ExcelContext | null = null;
  /** Открытая макросом книга изменялась и ещё не сохранена копией. */
  unsaved = false;

  constructor(model: Model, opts: ExcelOptions = {}) {
    this.model = model;
    this.opts = { decimal: ',', booleans: ['ИСТИНА', 'ЛОЖЬ'], workbookName: 'Книга1.xlsm', workbookPath: '', sheet: 0, row: 1, column: 1, bookPath: '', notify: () => {}, ...opts };
    this.sheet = this.opts.sheet;
    this.sel = { r1: this.opts.row, c1: this.opts.column, r2: this.opts.row, c2: this.opts.column };
  }

  get active(): ExcelContext { return this.root.activeBook ?? this.root; }

  /** Ещё одна книга того же запуска: общие поручения, буфер и настройки. */
  attach(model: Model, path: string, name: string): ExcelContext {
    const root = this.root;
    const book = new ExcelContext(model, { ...root.opts, workbookName: name, bookPath: path, workbookPath: path.replace(/[\\/][^\\/]*$/, ''), sheet: 0, row: 1, column: 1 });
    book.root = root;
    book.settings = root.settings;
    for (const key of ['request', 'clipboard'] as const) Object.defineProperty(book, key, { get: () => root[key], set: (v) => { (root as unknown as Record<string, unknown>)[key] = v; } });
    book.begin();
    root.books.push(book);
    root.activeBook = book;
    return book;
  }

  begin(): void { this.model.pauseEvaluation(); this.paused = true; }

  end(): void {
    for (const book of this.books) book.end();
    if (!this.paused) return;
    this.paused = false;
    this.model.resumeEvaluation();
    this.model.evaluate();
  }

  changed(): void { this.dirty = true; if (this.root !== this) this.unsaved = true; }

  fresh(): void {
    for (const book of this.books) book.fresh();
    if (!this.dirty) return;
    this.dirty = false;
    this.model.resumeEvaluation();
    this.model.evaluate();
    this.model.pauseEvaluation();
  }

  sheetNames(): string[] { return this.model.getWorksheetsProperties().filter((p) => !p.name.startsWith('[')).map((p) => p.name); }

  sheetIndex(key: Value): number {
    const names = this.sheetNames();
    const k = deref(key);
    if (typeof k === 'string') {
      const i = names.findIndex((n) => n.toLowerCase() === k.toLowerCase());
      if (i < 0) throw new VbaError(9, `Нет листа «${k}»`);
      return i;
    }
    const i = Math.trunc(toNumber(k, { decimal: this.opts.decimal })) - 1;
    if (i < 0 || i >= names.length) throw new VbaError(9);
    return i;
  }

  // ---------- ячейки ----------

  hasData(s: number, r: number, c: number): boolean {
    return this.model.getCellContent(s, r, c) !== '' || this.model.getFormattedCellValue(s, r, c) !== '';
  }

  read(s: number, r: number, c: number): Value {
    this.fresh();
    const text = this.model.getFormattedCellValue(s, r, c);
    if (text === '' && this.model.getCellContent(s, r, c) === '') return undefined;
    const type = this.model.getCellType(s, r, c);
    if (type === 1) {
      const n = this.model.getRangeNumbers(s, r, c, r, c)[0];
      if (!Number.isNaN(n)) return isDateFormat(this.model.getCellStyle(s, r, c).style.num_fmt) ? new VbaDate(n) : n;
    }
    if (type === 4) return text.toUpperCase() === this.opts.booleans[0] || text.toUpperCase() === 'TRUE';
    return text;
  }

  write(s: number, r: number, c: number, value: Value): void {
    const v = deref(value);
    let input: string;
    if (v === undefined || v === null) input = '';
    else if (typeof v === 'number') input = this.numberInput(v);
    else if (typeof v === 'boolean') input = this.opts.booleans[v ? 0 : 1];
    else if (v instanceof VbaDate) input = this.numberInput(v.serial);
    else if (typeof v === 'string') input = v.startsWith('=') && v.length > 1 ? this.formula(s, r, c, v, false) : v;
    else throw new VbaError(13);
    this.model.setUserInput(s, r, c, input);
    if (v instanceof VbaDate && /^general$/i.test(this.model.getCellStyle(s, r, c).style.num_fmt)) {
      this.style(s, { r1: r, c1: c, r2: r, c2: c }, 'num_fmt', Number.isInteger(v.serial) ? 'dd.mm.yyyy' : 'dd.mm.yyyy hh:mm');
    }
    this.changed();
  }

  private numberInput(n: number): string {
    const t = String(n);
    return this.opts.decimal === '.' ? t : t.replace('.', this.opts.decimal);
  }

  formula(s: number, r: number, c: number, english: string, r1c1: boolean): string {
    if (!this.model.formulaFromEnglish) return bad('формулы в этом движке');
    const text = r1c1 ? fullR1C1(english) : english;
    try { return this.model.formulaFromEnglish(s, r, c, text, r1c1); }
    catch (e) { return appError(`Неверная формула «${english}»: ${e instanceof Error ? e.message : String(e)}`); }
  }

  get locale() { return { decimal: this.opts.decimal }; }

  /** Прямоугольник по адресу «$A$1:$F$50» или имени. */
  rect(s: number, address: string): Rect { return rangeFrom(this, s, address).rect; }

  area(s: number, rect: Rect): Area {
    return { sheet: s, row: rect.r1, column: rect.c1, width: rect.c2 - rect.c1 + 1, height: rect.r2 - rect.r1 + 1 };
  }

  style(s: number, rect: Rect, path: string, value: string): void {
    this.model.updateRangeStyle(this.area(s, rect), path, value);
  }

  /** Обрезать «целый столбец или строку» до занятой части листа. */
  clip(s: number, rect: Rect): Rect {
    if (rect.r2 < MAX_ROW && rect.c2 < MAX_COL) return rect;
    const [, , lastRow, lastCol] = this.model.getSheetDimension(s);
    return { r1: rect.r1, c1: rect.c1, r2: rect.r2 >= MAX_ROW ? Math.max(rect.r1, lastRow) : rect.r2, c2: rect.c2 >= MAX_COL ? Math.max(rect.c1, lastCol) : rect.c2 };
  }
}

/** Движок требует смещения явно: «RC[-1]» записываем как «R[0]C[-1]» (вне строк в кавычках). */
export const fullR1C1 = (formula: string): string =>
  formula.replace(/("(?:[^"]|"")*"|'(?:[^']|'')*')|(?<![\p{L}\p{N}_.])R(\[-?\d+\]|\d+)?C(\[-?\d+\]|\d+)?(?![\p{L}\p{N}_(\[])/gu,
    (m, quoted, row, col) => (quoted ? m : `R${row ?? '[0]'}C${col ?? '[0]'}`));

export const isDateFormat = (fmt: string): boolean => /[dy]|h:|m\/|mmm/i.test(fmt.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')) && !/^general$/i.test(fmt);

const n = (v: Value): number => toNumber(deref(v), { decimal: ',' });
const s = (v: Value): string => toText(deref(v), { decimal: ',' });
const b = (v: Value): boolean => toBool(deref(v), { decimal: ',' });
const int = (v: Value): number => Math.trunc(n(v));
const hexOfRgb = (rgb: number) => `#${[rgb & 255, (rgb >> 8) & 255, (rgb >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const rgbOfHex = (hex: string) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex); return m ? parseInt(m[1], 16) + parseInt(m[2], 16) * 256 + parseInt(m[3], 16) * 65536 : 0; };
const asRange = (v: Value) => (v instanceof RangeObj ? v : null);
const arg = (args: Value[], named: Map<string, Value>, i: number, name: string): Value => args[i] ?? named.get(name);

export class RangeObj extends VbaObject {
  readonly vbaType = 'Range';
  readonly ctx: ExcelContext;
  readonly sheet: number;
  readonly rect: Rect;
  /** Что считает .Count и перебирает For Each: ячейки, строки или столбцы. */
  readonly unit: 'cells' | 'rows' | 'columns';
  /** Несмежный набор ячеек (`SpecialCells`): `rect` тогда его рамка. */
  only?: [number, number][];
  constructor(ctx: ExcelContext, sheet: number, rect: Rect, unit: 'cells' | 'rows' | 'columns' = 'cells') {
    super();
    if (rect.r1 < 1 || rect.c1 < 1 || rect.r2 > MAX_ROW || rect.c2 > MAX_COL) appError('Диапазон вне листа');
    this.ctx = ctx;
    this.sheet = sheet;
    this.rect = rect;
    this.unit = unit;
  }

  private sub(rect: Rect, unit: 'cells' | 'rows' | 'columns' = 'cells'): RangeObj { return new RangeObj(this.ctx, this.sheet, rect, unit); }
  get height(): number { return this.rect.r2 - this.rect.r1 + 1; }
  get width(): number { return this.rect.c2 - this.rect.c1 + 1; }
  get single(): boolean { return this.height === 1 && this.width === 1; }
  private entireRows(): boolean { return this.rect.c1 === 1 && this.rect.c2 === MAX_COL; }
  private entireColumns(): boolean { return this.rect.r1 === 1 && this.rect.r2 === MAX_ROW; }

  address(): string {
    const { r1, c1, r2, c2 } = this.rect;
    if (this.entireRows()) return `$${r1}:$${r2}`;
    if (this.entireColumns()) return `$${colLetters(c1)}:$${colLetters(c2)}`;
    const a = `$${colLetters(c1)}$${r1}`;
    return this.single ? a : `${a}:$${colLetters(c2)}$${r2}`;
  }

  /** Обход ячеек сверху вниз, слева направо (занятая часть, если диапазон «весь столбец»). */
  *cellsList(): Generator<[number, number]> {
    if (this.only) { yield* this.only; return; }
    const c = this.ctx.clip(this.sheet, this.rect);
    if ((c.r2 - c.r1 + 1) * (c.c2 - c.c1 + 1) > MAX_CELLS) throw new VbaError(7, 'Диапазон слишком велик');
    for (let r = c.r1; r <= c.r2; r++) for (let col = c.c1; col <= c.c2; col++) yield [r, col];
  }

  values(): Value {
    if (this.single) return this.ctx.read(this.sheet, this.rect.r1, this.rect.c1);
    const c = this.ctx.clip(this.sheet, this.rect);
    const h = c.r2 - c.r1 + 1;
    const w = c.c2 - c.c1 + 1;
    if (h * w > MAX_ARRAY) throw new VbaError(7, 'Диапазон слишком велик');
    const a = new VbaArray([{ low: 1, high: h }, { low: 1, high: w }]);
    let i = 0;
    for (const [r, col] of this.cellsList()) a.data[i++] = this.ctx.read(this.sheet, r, col);
    return a;
  }

  setValue(value: Value): void {
    if (value instanceof VbaArray) {
      const two = value.dims.length === 2;
      const rows = two ? value.dims[0].high - value.dims[0].low + 1 : 1;
      const cols = value.dims[value.dims.length - 1].high - value.dims[value.dims.length - 1].low + 1;
      for (const [r, c] of this.cellsList()) {
        // Одномерный массив ложится в строку и повторяется по строкам, как в Excel.
        const i = two ? r - this.rect.r1 : 0;
        const j = c - this.rect.c1;
        if (i < rows && j < cols) this.ctx.write(this.sheet, r, c, value.data[i * cols + j]);
        else this.ctx.write(this.sheet, r, c, '#Н/Д');
      }
      return;
    }
    for (const [r, c] of this.cellsList()) this.ctx.write(this.sheet, r, c, value);
  }

  private setFormula(value: Value, r1c1: boolean): void {
    const text = s(value);
    for (const [r, c] of this.cellsList()) {
      if (!text.startsWith('=')) { this.ctx.write(this.sheet, r, c, text); continue; }
      // Формула из первой ячейки диапазона сдвигает относительные ссылки, как в Excel.
      const base = r1c1 ? [r, c] : [this.rect.r1, this.rect.c1];
      let input = this.ctx.formula(this.sheet, base[0], base[1], text, r1c1);
      if (!r1c1 && (r !== this.rect.r1 || c !== this.rect.c1)) input = shiftRefs(input, r - this.rect.r1, c - this.rect.c1);
      this.ctx.model.setUserInput(this.sheet, r, c, input);
      this.ctx.changed();
    }
  }

  private find(what: Value, named: Map<string, Value>): Value {
    const needle = s(arg([what], named, 0, 'what')).toLowerCase();
    const whole = n(named.get('lookat') ?? X.part) === X.whole;
    this.ctx.lastFind = { needle, whole };
    return this.seek(named.get('after'), 1);
  }

  /** Следующая (или предыдущая) ячейка с искомым текстом после `after`, по кругу, как `FindNext`. */
  private seek(after: Value, step: 1 | -1): Value {
    const last = this.ctx.lastFind;
    if (!last) return NOTHING;
    const { needle, whole } = last;
    this.ctx.fresh();
    const r = this.ctx.clip(this.sheet, this.rect);
    const width = r.c2 - r.c1 + 1;
    const total = (r.r2 - r.r1 + 1) * width;
    if (total > MAX_CELLS) throw new VbaError(7, 'Диапазон слишком велик');
    const from = after instanceof RangeObj ? (after.rect.r1 - r.r1) * width + (after.rect.c1 - r.c1) : step === 1 ? -1 : total;
    for (let k = 1; k <= total; k++) {
      const at = (((from + step * k) % total) + total) % total;
      const row = r.r1 + Math.floor(at / width);
      const col = r.c1 + (at % width);
      const hay = this.ctx.model.getFormattedCellValue(this.sheet, row, col).toLowerCase();
      if (hay !== '' && (whole ? hay === needle : hay.includes(needle))) return this.sub({ r1: row, c1: col, r2: row, c2: col });
    }
    return NOTHING;
  }

  private end(dir: number): RangeObj {
    let { r1: r, c1: c } = this.rect;
    const vertical = dir === X.up || dir === X.down;
    const forward = dir === X.down || dir === X.toRight;
    const limit = vertical ? MAX_ROW : MAX_COL;
    // Оформленная пустая ячейка для Excel пуста: учитываем только ячейки с содержимым.
    const found = Array.from(vertical ? this.ctx.model.getRowsWithData(this.sheet, c) : this.ctx.model.getColumnsWithData(this.sheet, r));
    const filled = new Set<number>(found.filter((k) => this.ctx.model.getCellContent(this.sheet, vertical ? k : r, vertical ? c : k) !== ''));
    let at = vertical ? r : c;
    const step = forward ? 1 : -1;
    const edge = forward ? limit : 1;
    if (at !== edge) {
      if (filled.has(at) && filled.has(at + step)) {
        while (at !== edge && filled.has(at + step)) at += step;
      } else {
        let next: number | null = null;
        for (const k of filled) if ((forward ? k > at : k < at) && (next === null || (forward ? k < next : k > next))) next = k;
        at = next ?? edge;
      }
    }
    if (vertical) r = at; else c = at;
    return this.sub({ r1: r, c1: c, r2: r, c2: c });
  }

  private specialCells(type: number): RangeObj {
    this.ctx.fresh();
    const r = this.ctx.clip(this.sheet, this.rect);
    const [, , lastRow, lastColumn] = this.ctx.model.getSheetDimension(this.sheet);
    if (type === 11) return this.sub({ r1: lastRow, r2: lastRow, c1: lastColumn, c2: lastColumn });
    const box = { r1: r.r1, c1: r.c1, r2: Math.min(r.r2, Math.max(r.r1, lastRow)), c2: Math.min(r.c2, Math.max(r.c1, lastColumn)) };
    if ((box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1) > MAX_CELLS) throw new VbaError(7, 'Диапазон слишком велик');
    const found: [number, number][] = [];
    for (let row = box.r1; row <= box.r2; row++) {
      const shown = type !== X.visible || this.ctx.model.getRowHeight(this.sheet, row) > 0;
      for (let col = box.c1; shown && col <= box.c2; col++) {
        const content = this.ctx.model.getCellContent(this.sheet, row, col);
        const match = type === X.visible ? this.ctx.model.getColumnWidth(this.sheet, col) > 0
          : type === X.blanks ? content === ''
            : type === 2 ? content !== '' && !content.startsWith('=')
              : type === -4123 ? content.startsWith('=') : bad(`Range.SpecialCells(${type})`);
        if (match) found.push([row, col]);
      }
    }
    if (!found.length) appError('Не найдено ни одной ячейки');
    const rows = found.map(([row]) => row);
    const cols = found.map(([, col]) => col);
    const out = this.sub({ r1: Math.min(...rows), r2: Math.max(...rows), c1: Math.min(...cols), c2: Math.max(...cols) });
    out.only = found;
    return out;
  }

  /** `Replace(What, Replacement, LookAt, …, MatchCase)`: в содержимом ячеек, без учёта регистра по умолчанию. */
  private replaceText(args: Value[], named: Map<string, Value>): boolean {
    const what = s(arg(args, named, 0, 'what'));
    const to = s(arg(args, named, 1, 'replacement'));
    if (!what) return false;
    const whole = n(arg(args, named, 2, 'lookat') ?? X.part) === X.whole;
    const exact = b(arg(args, named, 4, 'matchcase') ?? false);
    const pattern = what.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\])/g, (_m, literal, star, special) => (literal ? `\\${literal}` : star ? (star === '*' ? '.*?' : '.') : `\\${special}`));
    const re = new RegExp(whole ? `^(?:${pattern.replace(/\.\*\?/g, '.*')})$` : pattern, exact ? 'g' : 'gi');
    for (const [r, c] of this.cellsList()) {
      const content = this.ctx.model.getCellContent(this.sheet, r, c);
      if (!content) continue;
      const next = content.replace(re, () => to);
      if (next !== content) { this.ctx.model.setUserInput(this.sheet, r, c, next); this.ctx.changed(); }
    }
    return true;
  }

  private currentRegion(): RangeObj {
    const [, , lastRow, lastCol] = this.ctx.model.getSheetDimension(this.sheet);
    let { r1, c1, r2, c2 } = this.rect;
    const used = (r: number, c: number) => r >= 1 && c >= 1 && r <= lastRow && c <= lastCol && this.ctx.hasData(this.sheet, r, c);
    for (let grew = true; grew;) {
      grew = false;
      const line = (cells: [number, number][]) => cells.some(([r, c]) => used(r, c));
      const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
      if (line(span(c1 - 1, c2 + 1).map((c) => [r1 - 1, c]))) { r1--; grew = true; }
      if (line(span(c1 - 1, c2 + 1).map((c) => [r2 + 1, c]))) { r2++; grew = true; }
      if (line(span(r1 - 1, r2 + 1).map((r) => [r, c1 - 1]))) { c1--; grew = true; }
      if (line(span(r1 - 1, r2 + 1).map((r) => [r, c2 + 1]))) { c2++; grew = true; }
    }
    return this.sub({ r1, c1, r2, c2 });
  }

  private sort(args: Value[], named: Map<string, Value>): void {
    const header = n(named.get('header') ?? 2) === X.yes;
    const r = this.ctx.clip(this.sheet, this.rect);
    // Ключи Key1…Key3 с порядком, как в записи Excel.
    const keys: number[] = [];
    for (const [i, key, order] of [[0, 'key1', 'order1'], [2, 'key2', 'order2'], [4, 'key3', 'order3']] as const) {
      const k = arg(args, named, i, key);
      if (k === undefined && key !== 'key1') continue;
      const column = k instanceof RangeObj ? k.rect.c1 : this.rect.c1;
      if (column < r.c1 || column > r.c2) appError('Ключ сортировки вне диапазона');
      keys.push(column, n(named.get(order) ?? (key === 'key1' ? args[1] : undefined) ?? 1) === X.descending ? 1 : 0);
    }
    if (header && r.r2 > r.r1) r.r1++;
    this.ctx.fresh();
    // При фильтре, как в Excel, переставляются только видимые строки.
    this.ctx.model.sortRangeBy(this.ctx.area(this.sheet, r), keys, 0, this.ctx.model.getAutoFilter(this.sheet).length === 4);
    this.ctx.changed();
  }

  /** `AutoFilter [Field, Criteria1, Operator, Criteria2]`; без аргументов включает и выключает фильтр. */
  private autoFilter(args: Value[], named: Map<string, Value>): void {
    const m = this.ctx.model;
    const field = arg(args, named, 0, 'field');
    const first = arg(args, named, 1, 'criteria1');
    const operator = n(arg(args, named, 2, 'operator') ?? X.and);
    const second = arg(args, named, 3, 'criteria2');
    this.ctx.fresh();
    if (field === undefined && first === undefined && m.getAutoFilter(this.sheet).length === 4) { removeAutoFilter(m, this.sheet); this.ctx.changed(); return; }
    // Одна ячейка означает всю таблицу вокруг неё.
    const region = this.single ? this.currentRegion() : this;
    const area = region.ctx.clip(region.sheet, region.rect);
    const column = field === undefined ? undefined : int(field);
    if (column !== undefined && (column < 1 || column > area.c2 - area.c1 + 1)) appError('AutoFilter: номер столбца вне диапазона');
    const decimal = this.ctx.opts.decimal;
    let test: Predicate | undefined;
    if (first !== undefined) {
      if (operator === X.filterValues) {
        const list = (first instanceof VbaArray ? first.data : [first]).map((v) => criterion(`=${s(v)}`, decimal));
        test = (c) => list.some((f) => f(c));
      } else if (operator === X.and || operator === X.or) {
        const a = criterion(s(first), decimal);
        const z = second === undefined ? undefined : criterion(s(second), decimal);
        test = !z ? a : operator === X.or ? (c) => a(c) || z(c) : (c) => a(c) && z(c);
      } else bad('Range.AutoFilter с этим Operator (поддерживаются xlAnd, xlOr, xlFilterValues)');
    }
    const read = (r: number, c: number) => ({ value: this.ctx.read(this.sheet, r, c), shown: m.getFormattedCellValue(this.sheet, r, c) });
    if (!applyAutoFilter(m, this.sheet, area, column, test, read)) bad('AutoFilter вместе с отбором по цвету');
    this.ctx.changed();
  }

  /** Заполнить `dest` (включает этот диапазон) по образцу, вниз или вправо. */
  private autoFill(dest: Value, type: Value): void {
    if (!(dest instanceof RangeObj)) throw new VbaError(424);
    if (type !== undefined && n(type) !== 0) bad('Range.AutoFill с параметром Type');
    const s0 = this.rect;
    const d = dest.rect;
    const down = dest.sheet === this.sheet && d.c1 === s0.c1 && d.c2 === s0.c2 && d.r1 === s0.r1 && d.r2 > s0.r2;
    const right = dest.sheet === this.sheet && d.r1 === s0.r1 && d.r2 === s0.r2 && d.c1 === s0.c1 && d.c2 > s0.c2;
    if (!down && !right) appError('AutoFill: назначение должно начинаться с образца и продолжать его вниз или вправо');
    this.ctx.fresh();
    const area = this.ctx.area(this.sheet, s0);
    if (down) this.ctx.model.autoFillRows(area, d.r2);
    else this.ctx.model.autoFillColumns(area, d.c2);
    this.ctx.changed();
  }

  /** Как в Excel: остаётся первая из одинаковых строк диапазона, остальные ячейки сдвигаются вверх. */
  private removeDuplicates(columns: Value, header: Value): void {
    const r = this.ctx.clip(this.sheet, this.rect);
    const list = columns === undefined ? Array.from({ length: r.c2 - r.c1 + 1 }, (_, i) => i + 1)
      : columns instanceof VbaArray ? columns.data.map((x) => int(x)) : [int(columns)];
    if (list.some((c) => c < 1 || c > this.width)) appError('RemoveDuplicates: столбец вне диапазона');
    const first = r.r1 + (header !== undefined && n(header) === X.yes ? 1 : 0);
    this.ctx.fresh();
    const seen = new Set<string>();
    const keep: number[] = [];
    for (let row = first; row <= r.r2; row++) {
      const key = JSON.stringify(list.map((c) => this.ctx.model.getFormattedCellValue(this.sheet, row, r.c1 + c - 1).toLowerCase()));
      if (!seen.has(key)) { seen.add(key); keep.push(row); }
    }
    if (keep.length === Math.max(0, r.r2 - first + 1)) return;
    const line = (row: number) => this.sub({ r1: row, r2: row, c1: r.c1, c2: r.c2 });
    keep.forEach((from, i) => { if (from !== first + i) line(first + i).paste(line(from), X.pasteAll, false); });
    const tail = this.sub({ r1: first + keep.length, r2: r.r2, c1: r.c1, c2: r.c2 });
    tail.get('clear', [], new Map());
  }

  private copy(dest: Value, cut: boolean): void {
    if (dest === undefined) { this.ctx.clipboard = { range: this, cut, sheet: this.ctx.sheetNames()[this.sheet] }; return; }
    if (!(dest instanceof RangeObj)) throw new VbaError(424);
    dest.paste(this, X.pasteAll, cut);
  }

  /** Вставить скопированное в этот диапазон (левый верхний угол). */
  paste(from: RangeObj, mode: number, cut: boolean): void {
    // Из несмежного набора строки вставляются подряд, как в Excel.
    if (from.only) {
      const rows = [...new Set(from.only.map(([r]) => r))];
      const columns = [...new Set(from.only.map(([, c]) => c))].sort((a, b) => a - b);
      const solid = columns.length === columns[columns.length - 1] - columns[0] + 1;
      if (!solid || from.only.length !== rows.length * columns.length) appError('Копирование такого несмежного выделения не поддерживается');
      rows.forEach((r, i) => this.sub({ r1: this.rect.r1 + i, r2: this.rect.r1 + i, c1: this.rect.c1, c2: this.rect.c1 + columns.length - 1 }).paste(from.sub({ r1: r, r2: r, c1: columns[0], c2: columns[columns.length - 1] }), mode, cut));
      return;
    }
    this.ctx.fresh();
    const source = from.ctx;
    source.fresh();
    const src = source.clip(from.sheet, from.rect);
    const h = src.r2 - src.r1 + 1;
    const w = src.c2 - src.c1 + 1;
    if (h * w > MAX_CELLS) throw new VbaError(7);
    const { r1, c1 } = this.rect;
    const cells: { r: number; c: number; input: string; style: ReturnType<Model['getCellStyle']>['style'] }[] = [];
    for (let i = 0; i < h; i++) {
      for (let j = 0; j < w; j++) {
        const r = src.r1 + i;
        const c = src.c1 + j;
        let input = source.model.getCellContent(from.sheet, r, c);
        if (mode === X.pasteValues) {
          const v = source.read(from.sheet, r, c);
          input = v === undefined ? '' : v instanceof VbaDate ? String(v.serial) : typeof v === 'number' ? String(v).replace('.', this.ctx.opts.decimal) : typeof v === 'boolean' ? this.ctx.opts.booleans[v ? 0 : 1] : String(v);
        } else if (input.startsWith('=') && !cut) input = shiftRefs(input, r1 - src.r1, c1 - src.c1);
        cells.push({ r: r1 + i, c: c1 + j, input, style: source.model.getCellStyle(from.sheet, r, c).style });
      }
    }
    if (cut) { source.model.rangeClearContents(from.sheet, src.r1, src.c1, src.r2, src.c2); source.changed(); }
    for (const cell of cells) {
      this.ctx.model.setUserInput(this.sheet, cell.r, cell.c, cell.input);
      if (mode !== X.pasteValues) copyStyle(this.ctx, this.sheet, cell.r, cell.c, cell.style);
    }
    this.ctx.changed();
  }

  get(name: string, args: Value[], named: Map<string, Value>): Value {
    const { r1, c1 } = this.rect;
    switch (name) {
      case '': case 'item': {
        if (!args.length) return this.values();
        const row = int(args[0]);
        if (args.length === 1) {
          if (this.unit === 'rows') return this.sub({ r1: r1 + row - 1, c1, r2: r1 + row - 1, c2: this.rect.c2 }, 'rows');
          if (this.unit === 'columns') return this.sub({ r1, c1: c1 + row - 1, r2: this.rect.r2, c2: c1 + row - 1 }, 'columns');
          const i = row - 1;
          return this.sub({ r1: r1 + Math.floor(i / this.width), c1: c1 + (i % this.width), r2: r1 + Math.floor(i / this.width), c2: c1 + (i % this.width) });
        }
        const col = typeof deref(args[1]) === 'string' ? colNumber(s(args[1])) : int(args[1]);
        const r = r1 + row - 1;
        const c = c1 + col - 1;
        return this.sub({ r1: r, c1: c, r2: r, c2: c });
      }
      case 'value': case 'value2': return this.values();
      case 'text': this.ctx.fresh(); return this.ctx.model.getFormattedCellValue(this.sheet, r1, c1);
      case 'formula': case 'formulalocal': { const t = this.ctx.model.getCellContent(this.sheet, r1, c1); return t; }
      case 'hasformula': return this.ctx.model.getCellContent(this.sheet, r1, c1).startsWith('=');
      case 'address': {
        // Address(RowAbsolute, ColumnAbsolute): по умолчанию обе части с «$».
        const flag = (i: number, key: string) => b(arg(args, named, i, key) ?? true);
        const rowAbs = flag(0, 'rowabsolute');
        const colAbs = flag(1, 'columnabsolute');
        return this.address().replace(/\$([A-Z]+)/g, colAbs ? '$$$1' : '$1').replace(/\$(\d+)/g, rowAbs ? '$$$1' : '$1');
      }
      case 'row': return r1;
      case 'column': return c1;
      case 'count': return this.only ? this.only.length : this.unit === 'rows' ? this.height : this.unit === 'columns' ? this.width : this.height * this.width;
      // `Rows(5).Cells(1)` это ячейка, а не строка: `Cells` всегда считает ячейки.
      case 'cells': return args.length ? this.sub(this.rect).get('item', args, named) : this.sub(this.rect);
      case 'rows': { const x = this.sub(this.rect, 'rows'); return args.length ? x.get('item', args, named) : x; }
      case 'columns': { const x = this.sub(this.rect, 'columns'); return args.length ? x.get('item', args, named) : x; }
      case 'range': { const p = parseRef(s(args[0])) ?? appError('Неверная ссылка'); return this.sub({ r1: r1 + p.r1 - 1, c1: c1 + p.c1 - 1, r2: r1 + p.r2 - 1, c2: c1 + p.c2 - 1 }); }
      case 'offset': { const dr = args.length ? int(args[0] ?? 0) : 0; const dc = args.length > 1 ? int(args[1]) : 0; return this.sub({ r1: r1 + dr, c1: c1 + dc, r2: this.rect.r2 + dr, c2: this.rect.c2 + dc }, this.unit); }
      case 'resize': { const h = args[0] === undefined ? this.height : int(args[0]); const w = args[1] === undefined ? this.width : int(args[1]); if (h < 1 || w < 1) appError('Неверный размер'); return this.sub({ r1, c1, r2: r1 + h - 1, c2: c1 + w - 1 }); }
      case 'entirerow': return this.sub({ r1, c1: 1, r2: this.rect.r2, c2: MAX_COL }, 'rows');
      case 'entirecolumn': return this.sub({ r1: 1, c1, r2: MAX_ROW, c2: this.rect.c2 }, 'columns');
      case 'currentregion': return this.currentRegion();
      case 'end': return this.end(n(args[0]));
      // Соседняя ячейка справа и слева.
      case 'next': return this.sub({ r1, c1: c1 + 1, r2: r1, c2: c1 + 1 });
      case 'previous': return this.sub({ r1, c1: c1 - 1, r2: r1, c2: c1 - 1 });
      case 'worksheet': case 'parent': return new SheetObj(this.ctx, this.sheet);
      case 'font': return new FontObj(this);
      case 'interior': return new InteriorObj(this);
      case 'borders': return new BordersObj(this);
      case 'numberformat': return this.ctx.model.getCellStyle(this.sheet, r1, c1).style.num_fmt;
      case 'horizontalalignment': { const h = this.ctx.model.getCellStyle(this.sheet, r1, c1).style.alignment?.horizontal; return h === 'center' ? X.center : h === 'left' ? X.left : h === 'right' ? X.right : 1; }
      case 'left': case 'top': case 'width': case 'height': {
        const across = name === 'left' || name === 'width';
        const [from, to] = across ? [this.rect.c1, this.rect.c2] : [this.rect.r1, this.rect.r2];
        const size = (i: number) => (across ? this.ctx.model.getColumnWidth(this.sheet, i) : this.ctx.model.getRowHeight(this.sheet, i));
        const [a, z] = name === 'left' || name === 'top' ? [1, from - 1] : [from, to];
        let total = 0;
        for (let i = a; i <= Math.min(z, a + 20_000); i++) total += size(i);
        return Math.round(total * 0.75 * 100) / 100;
      }
      case 'columnwidth': return Math.round(((this.ctx.model.getColumnWidth(this.sheet, c1) - 5) / 7) * 100) / 100;
      case 'rowheight': return Math.round(this.ctx.model.getRowHeight(this.sheet, r1) * 0.75 * 100) / 100;
      case 'find': return this.find(args[0], named);
      case 'specialcells': return this.specialCells(n(arg(args, named, 0, 'type')));
      case 'replace': return this.replaceText(args, named);
      case 'addcomment': this.ctx.model.setComment(this.sheet, r1, c1, args.length ? s(args[0]) : '', 'Макрос'); this.ctx.changed(); return true;
      case 'clearcomments': for (const c of this.ctx.model.getComments(this.sheet)) { const x = parseRef(c.ref); if (x && x.r1 >= r1 && x.r1 <= this.rect.r2 && x.c1 >= c1 && x.c1 <= this.rect.c2) this.ctx.model.deleteComment(this.sheet, x.r1, x.c1); } this.ctx.changed(); return true;
      case 'findnext': return this.seek(arg(args, named, 0, 'after'), 1);
      case 'findprevious': return this.seek(arg(args, named, 0, 'before'), -1);
      case 'select': case 'activate': this.ctx.sheet = this.sheet; this.ctx.sel = this.rect; return true;
      case 'clearcontents': this.clearContents(); return true;
      case 'clear': {
        this.clearContents();
        for (const [path, v] of [['fill.color', ''], ['font.b', 'false'], ['font.i', 'false'], ['num_fmt', 'general']]) this.ctx.style(this.sheet, this.ctx.clip(this.sheet, this.rect), path, v);
        return true;
      }
      case 'delete': case 'insert': this.shift(name); return true;
      case 'merge': this.ctx.model.mergeCells(this.ctx.area(this.sheet, this.rect)); return true;
      case 'unmerge': this.ctx.model.unmergeCells(this.ctx.area(this.sheet, this.rect)); return true;
      case 'autofit': return true;
      case 'sort': this.sort(args, named); return true;
      case 'formatconditions': {
        const all = new FormatConditionsObj(this.ctx, this.sheet, this.ctx.clip(this.sheet, this.rect));
        return args.length ? all.get('item', args, named) : all;
      }
      case 'autofilter': this.autoFilter(args, named); return true;
      case 'autofill': this.autoFill(arg(args, named, 0, 'destination'), arg(args, named, 1, 'type')); return true;
      case 'removeduplicates': this.removeDuplicates(arg(args, named, 0, 'columns'), arg(args, named, 1, 'header')); return true;
      case 'copy': this.copy(arg(args, named, 0, 'destination'), false); return true;
      case 'cut': this.copy(arg(args, named, 0, 'destination'), true); return true;
      case 'pastespecial': {
        const clip = this.ctx.clipboard ?? appError('Нечего вставлять: сначала Copy');
        // Лист ищем по имени: после добавления листов номера сдвигаются.
        const from = clip.range.ctx;
        const source = from.sheetIndex(clip.sheet);
        if (source !== clip.range.sheet) { const moved = new RangeObj(from, source, clip.range.rect, clip.range.unit); moved.only = clip.range.only; clip.range = moved; }
        this.paste(clip.range, args.length || named.has('paste') ? n(arg(args, named, 0, 'paste')) : X.pasteAll, clip.cut);
        return true;
      }
      case 'calculate': this.ctx.fresh(); return true;
      default: return bad(`Range.${name}`);
    }
  }

  private clearContents(): void {
    const r = this.ctx.clip(this.sheet, this.rect);
    this.ctx.model.rangeClearContents(this.sheet, r.r1, r.c1, r.r2, r.c2);
    this.ctx.changed();
  }

  private shift(name: 'delete' | 'insert'): void {
    const m = this.ctx.model;
    if (this.entireRows()) m[name === 'delete' ? 'deleteRows' : 'insertRows'](this.sheet, this.rect.r1, this.height);
    else if (this.entireColumns()) m[name === 'delete' ? 'deleteColumns' : 'insertColumns'](this.sheet, this.rect.c1, this.width);
    else bad('сдвиг части строк и столбцов (используйте EntireRow или EntireColumn)');
    this.ctx.changed();
  }

  set(name: string, args: Value[], value: Value): void {
    if (args.length) { const t = this.get('item', args, new Map()) as RangeObj; t.set(name, [], value); return; }
    const rect = () => this.ctx.clip(this.sheet, this.rect);
    switch (name) {
      case '': case 'value': case 'value2': this.setValue(value); return;
      case 'formula': case 'formulalocal': this.setFormula(value, false); return;
      case 'formular1c1': this.setFormula(value, true); return;
      case 'numberformat': this.ctx.style(this.sheet, rect(), 'num_fmt', s(value)); return;
      case 'horizontalalignment': { const v = n(value); this.ctx.style(this.sheet, rect(), 'alignment.horizontal', v === X.center ? 'center' : v === X.left ? 'left' : v === X.right ? 'right' : 'general'); return; }
      case 'verticalalignment': { const v = n(value); this.ctx.style(this.sheet, rect(), 'alignment.vertical', v === X.center ? 'center' : v === X.top ? 'top' : 'bottom'); return; }
      case 'wraptext': this.ctx.style(this.sheet, rect(), 'alignment.wrap_text', String(b(value))); return;
      case 'columnwidth': this.ctx.model.setColumnsWidth(this.sheet, this.rect.c1, this.rect.c2, Math.round(n(value) * 7 + 5)); return;
      case 'rowheight': this.ctx.model.setRowsHeight(this.sheet, this.rect.r1, Math.min(this.rect.r2, this.rect.r1 + 10000), n(value) / 0.75); return;
      case 'hidden': {
        if (this.entireColumns()) this.ctx.model.setColumnsHidden(this.sheet, this.rect.c1, this.rect.c2, b(value));
        else this.ctx.model.setRowsHidden(this.sheet, this.rect.r1, rect().r2, b(value));
        return;
      }
      default: super.set(name, args, value);
    }
  }

  iterate(): Value[] {
    const c = this.ctx.clip(this.sheet, this.rect);
    if (this.unit === 'rows') return Array.from({ length: c.r2 - c.r1 + 1 }, (_, i) => this.sub({ r1: c.r1 + i, r2: c.r1 + i, c1: this.rect.c1, c2: this.rect.c2 }, 'rows'));
    if (this.unit === 'columns') return Array.from({ length: c.c2 - c.c1 + 1 }, (_, i) => this.sub({ c1: c.c1 + i, c2: c.c1 + i, r1: this.rect.r1, r2: this.rect.r2 }, 'columns'));
    return [...this.cellsList()].map(([r, col]) => this.sub({ r1: r, c1: col, r2: r, c2: col }));
  }
}

/** Сдвинуть относительные ссылки A1 в тексте формулы на (dr, dc); строки в кавычках не трогаем. */
export function shiftRefs(formula: string, dr: number, dc: number): string {
  return formula.replace(/("(?:[^"]|"")*"|'(?:[^']|'')*')|(?<![\p{L}\p{N}_.])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\p{L}\p{N}_(!])/gu, (m, quoted, ac, letters, ar, digits) => {
    if (quoted) return m;
    const col = ac ? colNumber(letters) : colNumber(letters) + dc;
    const row = ar ? Number(digits) : Number(digits) + dr;
    return col < 1 || row < 1 ? '#REF!' : `${ac}${colLetters(col)}${ar}${row}`;
  });
}

function copyStyle(ctx: ExcelContext, sheet: number, r: number, c: number, st: ReturnType<Model['getCellStyle']>['style']): void {
  const rect = { r1: r, c1: c, r2: r, c2: c };
  const hex = (col: Parameters<Model['resolveColor']>[0] | undefined) => (col === undefined ? '' : ctx.model.resolveColor(col));
  ctx.style(sheet, rect, 'num_fmt', st.num_fmt);
  ctx.style(sheet, rect, 'font.b', String(!!st.font.b));
  ctx.style(sheet, rect, 'font.i', String(!!st.font.i));
  ctx.style(sheet, rect, 'fill.color', hex(st.fill?.color));
  ctx.style(sheet, rect, 'font.color', hex(st.font.color));
}

class FontObj extends VbaObject {
  readonly vbaType = 'Font';
  private r: RangeObj;
  constructor(r: RangeObj) { super(); this.r = r; }
  private style() { return this.r.ctx.model.getCellStyle(this.r.sheet, this.r.rect.r1, this.r.rect.c1).style.font; }
  private put(path: string, v: string): void { this.r.ctx.style(this.r.sheet, this.r.ctx.clip(this.r.sheet, this.r.rect), path, v); }
  get(name: string): Value {
    const f = this.style();
    switch (name) {
      case 'bold': return !!f.b;
      case 'italic': return !!f.i;
      case 'underline': return !!f.u;
      case 'strikethrough': return !!f.strike;
      case 'size': return f.sz;
      case 'name': return f.name;
      case 'color': return f.color === undefined ? 0 : rgbOfHex(this.r.ctx.model.resolveColor(f.color));
      default: return bad(`Font.${name}`);
    }
  }
  set(name: string, _a: Value[], value: Value): void {
    switch (name) {
      case 'bold': this.put('font.b', String(b(value))); return;
      case 'italic': this.put('font.i', String(b(value))); return;
      case 'underline': this.put('font.u', String(typeof deref(value) === 'number' ? n(value) !== X.none : b(value))); return;
      case 'strikethrough': this.put('font.strike', String(b(value))); return;
      case 'size': this.put('font.size_delta', String(n(value) - this.style().sz)); return;
      case 'name': this.put('font.name', s(value)); return;
      case 'color': this.put('font.color', hexOfRgb(int(value))); return;
      case 'colorindex': this.put('font.color', int(value) >= 1 ? COLOR_INDEX[int(value) - 1] ?? '' : ''); return;
      default: super.set(name, [], value);
    }
  }
}

class InteriorObj extends VbaObject {
  readonly vbaType = 'Interior';
  private r: RangeObj;
  constructor(r: RangeObj) { super(); this.r = r; }
  private put(v: string): void { this.r.ctx.style(this.r.sheet, this.r.ctx.clip(this.r.sheet, this.r.rect), 'fill.color', v); }
  private color(): string | undefined {
    const c = this.r.ctx.model.getCellStyle(this.r.sheet, this.r.rect.r1, this.r.rect.c1).style.fill?.color;
    return c === undefined ? undefined : this.r.ctx.model.resolveColor(c) || undefined;
  }
  get(name: string): Value {
    const c = this.color();
    switch (name) {
      case 'color': return c ? rgbOfHex(c) : 16777215;
      case 'colorindex': { if (!c) return X.none; const i = COLOR_INDEX.indexOf(c.toUpperCase().slice(0, 7)); return i < 0 ? X.none : i + 1; }
      case 'pattern': return c ? 1 : X.none;
      default: return bad(`Interior.${name}`);
    }
  }
  set(name: string, _a: Value[], value: Value): void {
    const v = int(value);
    switch (name) {
      case 'color': this.put(hexOfRgb(v)); return;
      case 'colorindex': this.put(v >= 1 ? COLOR_INDEX[v - 1] ?? '' : ''); return;
      case 'pattern': if (v === X.none) this.put(''); return;
      default: super.set(name, [], value);
    }
  }
}

class BordersObj extends VbaObject {
  readonly vbaType = 'Borders';
  private r: RangeObj;
  private weight: 'thin' | 'medium' | 'thick' = 'thin';
  constructor(r: RangeObj) { super(); this.r = r; }
  get(name: string): Value { return bad(`Borders.${name}`); }
  private apply(type: 'All' | 'None'): void {
    const c = this.r.ctx.clip(this.r.sheet, this.r.rect);
    this.r.ctx.model.setAreaWithBorder(this.r.ctx.area(this.r.sheet, c), { item: { style: this.weight, color: '#000000' }, type });
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'linestyle') this.apply(int(value) === X.none ? 'None' : 'All');
    else if (name === 'weight') { this.weight = int(value) === -4138 ? 'medium' : int(value) === 4 ? 'thick' : 'thin'; this.apply('All'); }
    else super.set(name, [], value);
  }
}

/** `SaveAs путь, формат`: сохраняется копия, открытая книга и её файл не меняются. */
function saveRequest(ctx: ExcelContext, sheet: number, args: Value[], named: Map<string, Value>): void {
  const name = s(arg(args, named, 0, 'filename')).trim();
  if (!name) appError('Не задано имя файла');
  const format = arg(args, named, 1, 'fileformat');
  const code = format === undefined ? undefined : int(format);
  const ext = /\.([^.\\/]+)$/.exec(name)?.[1].toLowerCase();
  const csv = code === 6 || code === 62 || (code === undefined && ext === 'csv');
  if (!csv && code !== undefined && code !== 51) throw new VbaError(429, 'Макрос может сохранить только копию в .xlsx или лист в CSV');
  ctx.request = { type: 'save', format: csv ? 'csv' : 'xlsx', path: ext ? name : `${name}.${csv ? 'csv' : 'xlsx'}`, sheet };
}

export class SheetObj extends VbaObject {
  readonly vbaType = 'Worksheet';
  private ctx: ExcelContext;
  readonly index: number;
  constructor(ctx: ExcelContext, index: number) { super(); this.ctx = ctx; this.index = index; }
  range(a: Value, c?: Value): RangeObj { return rangeFrom(this.ctx, this.index, a, c); }
  /** Копия листа перед или после указанного; она становится активной. */
  private copySheet(before: Value, after: Value): void {
    const target = before instanceof SheetObj ? before : after instanceof SheetObj ? after : null;
    if ((before !== undefined || after !== undefined) && !target) throw new VbaError(424);
    if (!target) { this.copyToNewBook(); return; }
    if (target.ctx !== this.ctx) { this.copyToBook(target.ctx, target.index + (before !== undefined ? 0 : 1)); return; }
    const names = new Set(this.ctx.sheetNames());
    this.ctx.model.duplicateSheet(this.index);
    const made = this.ctx.sheetNames().findIndex((x) => !names.has(x));
    let to = target!.index + (made <= target!.index ? 1 : 0) + (before !== undefined ? 0 : 1);
    to = Math.min(to > made ? to - 1 : to, this.ctx.sheetNames().length - 1);
    if (to !== made) this.ctx.model.moveSheet(made, to);
    this.ctx.sheet = to;
    this.ctx.changed();
  }
  /** Лист целиком (с оформлением) в другую открытую книгу. */
  private copyToBook(book: ExcelContext, at: number): void {
    const { model } = this.ctx;
    if (!model.exportSheet || !book.model.importSheet) bad('копирование листа в другую книгу в этом движке');
    this.ctx.fresh();
    const bytes = model.exportSheet!(this.index, this.ctx.opts.workbookName, this.ctx.opts.bookPath);
    book.sheet = book.model.importSheet!(bytes, Math.min(at, book.sheetNames().length));
    book.root.activeBook = book === book.root ? null : book;
    book.changed();
  }
  /** `Worksheet.Copy` без места: новая книга из этого листа. */
  private copyToNewBook(): void {
    const make = this.ctx.opts.newBook ?? (() => bad('новая книга'));
    const book = this.ctx.attach(make(), '', `Книга${this.ctx.root.books.length + 1}`);
    book.model.renameSheet(0, '_пусто_');
    this.copyToBook(book, 0);
    book.model.deleteSheet(book.sheetNames().indexOf('_пусто_'));
    book.sheet = 0;
  }
  private whole(unit: 'cells' | 'rows' | 'columns' = 'cells'): RangeObj { return new RangeObj(this.ctx, this.index, { r1: 1, c1: 1, r2: MAX_ROW, c2: MAX_COL }, unit); }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case 'name': case 'codename': return this.ctx.sheetNames()[this.index];
      case 'index': return this.index + 1;
      case 'range': return this.range(args[0], args[1]);
      case 'cells': return args.length ? this.whole().get('item', args, named) : this.whole();
      case 'rows': return args.length ? rangeRows(this.ctx, this.index, args[0]) : this.whole('rows');
      case 'columns': return args.length ? rangeColumns(this.ctx, this.index, args[0]) : this.whole('columns');
      case 'usedrange': { const [r1, c1, r2, c2] = this.ctx.model.getSheetDimension(this.index); return new RangeObj(this.ctx, this.index, { r1, c1, r2, c2 }); }
      case 'activate': case 'select': this.ctx.sheet = this.index; return true;
      case 'visible': return this.ctx.model.getWorksheetsProperties()[this.index].state === 'visible' ? X.shown : X.hidden;
      case 'delete': if (this.ctx.sheetNames().length < 2) appError('Нельзя удалить единственный лист'); this.ctx.model.deleteSheet(this.index); this.ctx.sheet = Math.max(0, Math.min(this.ctx.sheet, this.ctx.sheetNames().length - 1)); this.ctx.changed(); return true;
      case 'chartobjects': { const all = new ChartObjectsObj(this.ctx, this.index, asRange); return args.length ? all.get('item', args, named) : all; }
      case 'shapes': return new ShapesObj(this.ctx, this.index, asRange);
      case 'pagesetup': return new PageSetupObj(this.ctx, this.index);
      case 'copy': this.copySheet(arg(args, named, 0, 'before'), arg(args, named, 1, 'after')); return true;
      case 'sort': return (this.ctx.sorts[this.index] ??= new SortObj(this.ctx, this.index));
      case 'hyperlinks': return new HyperlinksObj(this.ctx, this.index);
      case 'autofiltermode': return this.ctx.model.getAutoFilter(this.index).length === 4;
      case 'showalldata': showAllData(this.ctx.model, this.index); this.ctx.changed(); return true;
      case 'protect': this.ctx.model.setSheetProtected(this.index, true); return true;
      case 'saveas': saveRequest(this.ctx, this.index, args, named); return true;
      case 'printout': case 'printpreview': case 'exportasfixedformat': this.ctx.request = { type: 'save', format: 'print', path: '', sheet: this.index }; return true;
      case 'unprotect': this.ctx.model.setSheetProtected(this.index, false); return true;
      default: return bad(`Worksheet.${name}`);
    }
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'autofiltermode') {
      if (b(value)) appError('AutoFilterMode можно только выключить');
      removeAutoFilter(this.ctx.model, this.index);
      this.ctx.changed();
      return;
    }
    if (name === 'name') { this.ctx.model.renameSheet(this.index, s(value)); this.ctx.changed(); return; }
    if (name === 'visible') {
      const v = typeof deref(value) === 'boolean' ? (b(value) ? X.shown : X.hidden) : int(value);
      if (v === X.shown) this.ctx.model.unhideSheet(this.index); else this.ctx.model.hideSheet(this.index);
      return;
    }
    super.set(name, [], value);
  }
}

function rangeRows(ctx: ExcelContext, sheet: number, key: Value): RangeObj {
  const k = deref(key);
  const m = typeof k === 'string' ? /^(\d+)(?::(\d+))?$/.exec(k.trim()) : null;
  const a = m ? +m[1] : int(k);
  const z = m ? +(m[2] ?? m[1]) : a;
  return new RangeObj(ctx, sheet, { r1: a, r2: z, c1: 1, c2: MAX_COL }, 'rows');
}

function rangeColumns(ctx: ExcelContext, sheet: number, key: Value): RangeObj {
  const k = deref(key);
  const m = typeof k === 'string' ? /^([A-Za-z]{1,3})(?::([A-Za-z]{1,3}))?$/.exec(k.trim()) : null;
  const a = m ? colNumber(m[1]) : int(k);
  const z = m ? colNumber(m[2] ?? m[1]) : a;
  return new RangeObj(ctx, sheet, { r1: 1, r2: MAX_ROW, c1: a, c2: z }, 'columns');
}

/** Range("A1"), Range("Лист!A1:B2"), Range(ячейка, ячейка), имя диапазона. */
export function rangeFrom(ctx: ExcelContext, sheet: number, a: Value, c?: Value): RangeObj {
  if (c !== undefined) {
    const x = a instanceof RangeObj ? a : rangeFrom(ctx, sheet, a);
    const y = c instanceof RangeObj ? c : rangeFrom(ctx, sheet, c);
    return new RangeObj(ctx, x.sheet, { r1: Math.min(x.rect.r1, y.rect.r1), c1: Math.min(x.rect.c1, y.rect.c1), r2: Math.max(x.rect.r2, y.rect.r2), c2: Math.max(x.rect.c2, y.rect.c2) });
  }
  if (a instanceof RangeObj) return a;
  let text = s(a).trim();
  let on = sheet;
  const bang = text.lastIndexOf('!');
  if (bang >= 0) { on = ctx.sheetIndex(text.slice(0, bang).replace(/^=/, '').replace(/^'|'$/g, '')); text = text.slice(bang + 1); }
  const rect = parseRef(text);
  if (rect) return new RangeObj(ctx, on, rect);
  const named = ctx.model.getDefinedNameList().find((d) => d.name.toLowerCase() === text.toLowerCase());
  if (named && named.formula.includes('!')) return rangeFrom(ctx, on, named.formula.replace(/^=/, ''));
  return appError(`Неизвестный диапазон «${text}»`);
}

class SheetsObj extends VbaObject {
  readonly vbaType = 'Sheets';
  private ctx: ExcelContext;
  constructor(ctx: ExcelContext) { super(); this.ctx = ctx; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case '': case 'item': return new SheetObj(this.ctx, this.ctx.sheetIndex(args[0]));
      case 'count': return this.ctx.sheetNames().length;
      case 'add': {
        const before = named.get('before') ?? args[0];
        const after = named.get('after') ?? args[1];
        const at = before instanceof SheetObj ? before.index : after instanceof SheetObj ? after.index + 1 : this.ctx.sheet;
        this.ctx.model.newSheet();
        const last = this.ctx.sheetNames().length - 1;
        if (at < last) this.ctx.model.moveSheet(last, at);
        const i = Math.min(at, last);
        this.ctx.sheet = i;
        this.ctx.changed();
        return new SheetObj(this.ctx, i);
      }
      default: return bad(`Worksheets.${name}`);
    }
  }
  iterate(): Value[] { return this.ctx.sheetNames().map((_, i) => new SheetObj(this.ctx, i)); }
}

/** `Worksheet.Sort`: ключи, область и `Apply`. */
class SortObj extends VbaObject {
  readonly vbaType = 'Sort';
  private ctx: ExcelContext;
  private sheet: number;
  private keys: [number, number][] = [];
  private area: RangeObj | null = null;
  private header = 2;
  constructor(ctx: ExcelContext, sheet: number) { super(); this.ctx = ctx; this.sheet = sheet; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name === 'sortfields') return this;
    if (name === 'clear') { this.keys = []; return undefined; }
    if (name === 'add' || name === 'add2') {
      const key = arg(args, named, 0, 'key');
      if (!(key instanceof RangeObj)) throw new VbaError(424);
      this.keys.push([key.rect.c1, n(arg(args, named, 2, 'order') ?? 1) === X.descending ? 1 : 0]);
      return undefined;
    }
    if (name === 'setrange') { const r = args[0]; if (!(r instanceof RangeObj)) throw new VbaError(424); this.area = r; return undefined; }
    if (name === 'apply') {
      if (!this.area || !this.keys.length) return appError('Задайте SetRange и ключи сортировки');
      const r = this.ctx.clip(this.sheet, this.area.rect);
      if (this.header === X.yes && r.r2 > r.r1) r.r1++;
      this.ctx.fresh();
      this.ctx.model.sortRangeBy(this.ctx.area(this.sheet, r), this.keys.flat(), 0, this.ctx.model.getAutoFilter(this.sheet).length === 4);
      this.ctx.changed();
      return undefined;
    }
    return bad(`Sort.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'header') { this.header = n(value); return; }
    if (name === 'matchcase' || name === 'orientation' || name === 'sortmethod') return;
    super.set(name, [], value);
  }
}

/** `Hyperlinks.Add`: ссылка записывается формулой ГИПЕРССЫЛКА. */
class HyperlinksObj extends VbaObject {
  readonly vbaType = 'Hyperlinks';
  private ctx: ExcelContext;
  private sheet: number;
  constructor(ctx: ExcelContext, sheet: number) { super(); this.ctx = ctx; this.sheet = sheet; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name !== 'add') return bad(`Hyperlinks.${name}`);
    const anchor = arg(args, named, 0, 'anchor');
    if (!(anchor instanceof RangeObj)) throw new VbaError(424);
    const address = s(arg(args, named, 1, 'address'));
    if (!/^(https?:|mailto:)/i.test(address)) bad('Hyperlinks: только http, https и mailto');
    const title = arg(args, named, 4, 'texttodisplay');
    const quote = (t: string) => `"${t.replace(/"/g, '""')}"`;
    const { r1, c1 } = anchor.rect;
    this.ctx.model.setUserInput(this.sheet, r1, c1, this.ctx.formula(this.sheet, r1, c1, `=HYPERLINK(${quote(address)},${quote(title === undefined ? address : s(title))})`, false));
    this.ctx.changed();
    return undefined;
  }
}

/** `ActiveWindow`: закрепление областей и сетка; масштаб и прокрутка принимаются без действия. */
class WindowObj extends VbaObject {
  readonly vbaType = 'Window';
  private ctx: ExcelContext;
  constructor(ctx: ExcelContext) { super(); this.ctx = ctx; }
  get(name: string): Value {
    const m = this.ctx.model;
    if (name === 'displaygridlines') return m.getShowGridLines(this.ctx.sheet);
    if (name === 'zoom') return 100;
    return bad(`ActiveWindow.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    const m = this.ctx.model;
    if (name === 'displaygridlines') { m.setShowGridLines(this.ctx.sheet, b(value)); this.ctx.changed(); return; }
    if (name === 'freezepanes') {
      // Закрепляется всё выше и левее выделения.
      const { r1, c1 } = this.ctx.sel;
      m.setFrozenRowsCount(this.ctx.sheet, b(value) ? r1 - 1 : 0);
      m.setFrozenColumnsCount(this.ctx.sheet, b(value) ? c1 - 1 : 0);
      this.ctx.changed();
      return;
    }
    if (['zoom', 'scrollrow', 'scrollcolumn', 'displayheadings', 'splitrow', 'splitcolumn', 'view'].includes(name)) return;
    super.set(name, [], value);
  }
}

class NamesObj extends VbaObject {
  readonly vbaType = 'Names';
  private ctx: ExcelContext;
  constructor(ctx: ExcelContext) { super(); this.ctx = ctx; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name !== 'add') return bad(`Names.${name}`);
    const title = s(arg(args, named, 0, 'name'));
    const ref = arg(args, named, 1, 'refersto');
    const formula = ref instanceof RangeObj ? `'${this.ctx.sheetNames()[ref.sheet]}'!${ref.address()}` : s(ref).replace(/^=/, '');
    this.ctx.model.newDefinedName(title, null, formula);
    this.ctx.changed();
    return undefined;
  }
}

export class WorkbookObj extends VbaObject {
  readonly vbaType = 'Workbook';
  private source: () => ExcelContext;
  constructor(ctx: ExcelContext | (() => ExcelContext)) { super(); this.source = typeof ctx === 'function' ? ctx : () => ctx; }
  private get ctx(): ExcelContext { return this.source(); }
  /** Открытая макросом книга: свой файл она не перезаписывает, закрывается без записи. */
  private other(name: string, args: Value[], named: Map<string, Value>): Value {
    const book = this.ctx;
    const { root } = book;
    switch (name) {
      case 'activate': root.activeBook = book; return true;
      case 'saved': return !book.unsaved;
      case 'close': {
        const save = args[0] ?? named.get('savechanges');
        if (save !== undefined && b(save)) throw new VbaError(1004, `Макрос не перезаписывает «${book.opts.workbookName}»: сохраните копию через SaveAs под другим именем`);
        root.books = root.books.filter((x) => x !== book);
        book.end();
        if (root.activeBook === book) root.activeBook = null;
        return true;
      }
      case 'save': throw new VbaError(1004, `Макрос не перезаписывает «${book.opts.workbookName}»: используйте SaveAs с новым именем`);
      case 'saveas': case 'savecopyas': {
        saveRequest(book, book.sheet, args, named);
        const request = root.request as Extract<Request, { type: 'save' }>;
        if (book.opts.bookPath && request.path.toLowerCase() === book.opts.bookPath.toLowerCase()) {
          root.request = undefined;
          throw new VbaError(1004, `Макрос не перезаписывает открытый файл «${book.opts.workbookName}»: задайте другое имя`);
        }
        request.book = book.model;
        if (name === 'saveas') Object.assign(book.opts, { bookPath: request.path, workbookName: request.path.replace(/^.*[\\/]/, ''), workbookPath: request.path.replace(/[\\/][^\\/]*$/, '') });
        book.unsaved = false;
        return true;
      }
      default: return undefined;
    }
  }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (this.ctx !== this.ctx.root && ['activate', 'saved', 'close', 'save', 'saveas', 'savecopyas'].includes(name)) return this.other(name, args, named);
    switch (name) {
      case 'activate': this.ctx.root.activeBook = null; return true;
      case 'worksheets': case 'sheets': { const x = new SheetsObj(this.ctx); return args.length ? x.get('item', args, named) : x; }
      case 'activesheet': return new SheetObj(this.ctx, this.ctx.sheet);
      case 'names': return new NamesObj(this.ctx);
      case 'name': return this.ctx.opts.workbookName;
      case 'path': return this.ctx.opts.workbookPath;
      case 'fullname': return this.ctx.opts.bookPath || this.ctx.opts.workbookName;
      case 'saveas': case 'savecopyas': saveRequest(this.ctx, this.ctx.sheet, args, named); return true;
      case 'printout': case 'printpreview': case 'exportasfixedformat': this.ctx.request = { type: 'save', format: 'print', path: '', sheet: this.ctx.sheet }; return true;
      case 'close': return finish();
      case 'saved': return true;
      case 'save':
        throw new VbaError(429, 'Макрос не может сохранять открытую книгу: сохраните её сами (или используйте SaveCopyAs)');
      default: return bad(`Workbook.${name}`);
    }
  }
  set(name: string, args: Value[], value: Value): void {
    if (name === 'saved') return;
    super.set(name, args, value);
  }
}

/** Функции листа для Application.WorksheetFunction. */
export class FunctionsObj extends VbaObject {
  readonly vbaType = 'WorksheetFunction';
  private ctx: ExcelContext;
  constructor(ctx: ExcelContext) { super(); this.ctx = ctx; }
  private transpose(v: Value): Value {
    const src = v instanceof RangeObj ? v.values() : v;
    if (!(src instanceof VbaArray)) return src;
    const rows = src.dims[0].high - src.dims[0].low + 1;
    if (src.dims.length === 1) { const out = new VbaArray([{ low: 1, high: rows }, { low: 1, high: 1 }]); out.data = [...src.data]; return out; }
    const cols = src.dims[1].high - src.dims[1].low + 1;
    const out = new VbaArray(cols === 1 ? [{ low: 1, high: rows }] : [{ low: 1, high: cols }, { low: 1, high: rows }]);
    out.data = cols === 1 ? [...src.data] : Array.from({ length: rows * cols }, (_, i) => src.data[(i % rows) * cols + Math.floor(i / rows)]);
    return out;
  }

  private numbers(args: Value[]): number[] {
    const out: number[] = [];
    const add = (v: Value, fromRange: boolean) => {
      if (v instanceof RangeObj) { for (const [r, c] of v.cellsList()) add(this.ctx.read(v.sheet, r, c), true); return; }
      if (v instanceof VbaArray) { v.data.forEach((x) => add(x, fromRange)); return; }
      if (v instanceof VbaObject) { v.iterate().forEach((x) => add(x instanceof VbaObject ? x.get('value', [], new Map()) : x, true)); return; }
      if (typeof v === 'number') out.push(v);
      else if (v instanceof VbaDate) out.push(v.serial);
      else if (!fromRange && v !== undefined) out.push(n(v));
    };
    args.forEach((a) => add(a, false));
    return out;
  }
  private all(v: Value): Value[] {
    if (v instanceof RangeObj) return [...v.cellsList()].map(([r, c]) => this.ctx.read(v.sheet, r, c));
    if (v instanceof VbaArray) return v.data;
    return v instanceof VbaObject ? v.iterate().map((x) => (x instanceof VbaObject ? x.get('value', [], new Map()) : x)) : [v];
  }
  get(name: string, args: Value[]): Value {
    switch (name) {
      case 'transpose': return this.transpose(args[0]);
      case 'sum': return this.numbers(args).reduce((a, x) => a + x, 0);
      case 'count': return this.numbers(args).length;
      case 'counta': return args.flatMap((a) => this.all(a)).filter((v) => v !== undefined).length;
      case 'average': { const l = this.numbers(args); if (!l.length) appError('Нет чисел для среднего'); return l.reduce((a, x) => a + x, 0) / l.length; }
      case 'max': { const l = this.numbers(args); return l.length ? l.reduce((a, x) => Math.max(a, x)) : 0; }
      case 'min': { const l = this.numbers(args); return l.length ? l.reduce((a, x) => Math.min(a, x)) : 0; }
      case 'round': { const p = 10 ** int(args[1]); const x = n(args[0]); return (Math.sign(x) * Math.round(Math.abs(x) * p)) / p; }
      case 'sumif': case 'averageif': {
        const test = criterion(s(args[1]), this.ctx.opts.decimal);
        const keys = this.all(args[0]);
        const values = this.all(args[2] ?? args[0]);
        const picked = keys.flatMap((v, i) => (test({ value: v instanceof VbaDate ? v.serial : v, shown: v === undefined ? '' : String(v) }) && typeof values[i] === 'number' ? [values[i] as number] : []));
        const total = picked.reduce((a, x) => a + x, 0);
        if (name === 'sumif') return total;
        return picked.length ? total / picked.length : appError('Нет чисел для среднего');
      }
      case 'countif': {
        const m = /^(<>|<=|>=|=|<|>)?(.*)$/s.exec(s(args[1]))!;
        const op = m[1] ?? '=';
        const want = m[2];
        const num = Number(want.replace(',', '.'));
        return this.all(args[0]).filter((v) => {
          const c = compare(v, want !== '' && !Number.isNaN(num) && typeof v === 'number' ? num : want, true, { decimal: ',' });
          return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
        }).length;
      }
      case 'match': {
        const list = this.all(args[1]);
        if (args.length > 2 && n(args[2]) !== 0) return bad('WorksheetFunction.Match с приближённым поиском');
        const i = list.findIndex((v) => compare(v, deref(args[0]), true, { decimal: ',' }) === 0);
        if (i < 0) appError('Значение не найдено');
        return i + 1;
      }
      case 'vlookup': {
        const table = args[1];
        if (!(table instanceof RangeObj)) return bad('VLookup не по диапазону');
        if (args.length < 4 || b(args[3])) return bad('WorksheetFunction.VLookup с приближённым поиском (укажите False)');
        const rect = this.ctx.clip(table.sheet, table.rect);
        for (let r = rect.r1; r <= rect.r2; r++) {
          if (compare(this.ctx.read(table.sheet, r, rect.c1), deref(args[0]), true, { decimal: ',' }) === 0) return this.ctx.read(table.sheet, r, rect.c1 + int(args[2]) - 1);
        }
        return appError('Значение не найдено');
      }
      default: return bad(`WorksheetFunction.${name}`);
    }
  }
}

class WorkbooksObj extends VbaObject {
  readonly vbaType = 'Workbooks';
  private root: ExcelContext;
  constructor(ctx: ExcelContext) { super(); this.root = ctx.root; }
  private all(): ExcelContext[] { return [this.root, ...this.root.books]; }
  iterate(): Value[] { return this.all().map((x) => new WorkbookObj(x)); }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    const root = this.root;
    if (name === 'count') return this.all().length;
    if (name === '' || name === 'item') {
      const key = deref(args[0]);
      const found = typeof key === 'string' ? this.all().find((x) => x.opts.workbookName.toLowerCase() === key.toLowerCase()) : this.all()[int(key) - 1];
      if (!found) throw new VbaError(9, `Нет открытой книги «${String(key)}»`);
      return new WorkbookObj(found);
    }
    if (name === 'add') {
      const make = root.opts.newBook ?? (() => bad('новая книга'));
      return new WorkbookObj(root.attach(make(), '', `Книга${root.books.length + 1}`));
    }
    if (name === 'open') {
      const path = s(arg(args, named, 0, 'filename')).trim();
      if (!path) appError('Не задано имя файла');
      const same = this.all().find((x) => x.opts.bookPath.toLowerCase() === path.toLowerCase());
      if (same) { root.activeBook = same === root ? null : same; return new WorkbookObj(same); }
      const load = root.opts.loadBook ?? bad('открытие других книг');
      if (root.books.length >= 20) throw new VbaError(7, 'Открыто слишком много книг');
      let made: ExcelContext | null = null;
      root.request = {
        type: 'file', op: 'load', path,
        deliver: (bytes) => {
          let model: Model;
          try { model = load(bytes, path); } catch (e) { throw new VbaError(1004, `Книгу «${path}» открыть не удалось: ${e instanceof Error ? e.message : String(e)}`); }
          made = root.attach(model, path, path.replace(/^.*[\\/]/, ''));
        },
        failed: () => {},
      };
      return new WorkbookObj(() => made ?? appError(`Книга «${path}» не открыта`));
    }
    return bad(`Workbooks.${name}`);
  }
}

/** `Application.Quit` и `ThisWorkbook.Close`: программу и книгу макрос не закрывает, только сам завершается. */
const finish = (): never => { throw new VbaStop('end', 'End'); };

class ApplicationObj extends VbaObject {
  readonly vbaType = 'Application';
  private ctx: ExcelContext;
  private host: (name: string) => ((args: Value[], named: Map<string, Value>) => Value) | undefined;
  constructor(ctx: ExcelContext, host: ApplicationObj['host']) { super(); this.ctx = ctx; this.host = host; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name in this.ctx.settings) return this.ctx.settings[name as keyof ExcelContext['settings']];
    switch (name) {
      case 'worksheetfunction': return new FunctionsObj(this.ctx);
      case 'calculate': case 'calculatefull': this.ctx.fresh(); return true;
      case 'quit': return finish();
      case 'goto': { const t = args[0]; if (t instanceof RangeObj) t.get('select', [], new Map()); return true; }
      case 'cutcopymode': return this.ctx.clipboard ? 1 : false;
      case 'wait': case 'ontime': if (name === 'ontime') return bad('Application.OnTime'); return true;
      case 'transpose': return new FunctionsObj(this.ctx).get(name, args);
      default: {
        const g = this.host(name);
        if (g) return g(args, named);
        // `Application.Max`, `Application.CountA` — те же функции листа.
        return new FunctionsObj(this.ctx).get(name, args);
      }
    }
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'cutcopymode') { this.ctx.clipboard = null; return; }
    if (name === 'calculation') { this.ctx.settings.calculation = int(value); return; }
    if (name === 'statusbar' || name === 'cursor' || name === 'caption' || name === 'enablecancelkey' || name === 'windowstate') return;
    if (name in this.ctx.settings) { (this.ctx.settings as Record<string, unknown>)[name] = b(value); return; }
    super.set(name, [], value);
  }
}

/** Хост для исполнителя: имена книги Excel, доступные макросу. */
export function excelHost(ctx: ExcelContext): VbaHost {
  // Имена без книги относятся к активной: после `Workbooks.Open` это открытая.
  const cur = () => ctx.active;
  const sheet = () => new SheetObj(cur(), cur().sheet);
  const obj = (make: () => VbaObject) => (args: Value[], named: Map<string, Value>): Value => {
    const o = make();
    return args.length ? o.get('item', args, named) : o;
  };
  const global = (name: string): ((args: Value[], named: Map<string, Value>) => Value) | undefined => {
    if (name in XL_CONSTANTS) return () => XL_CONSTANTS[name];
    switch (name) {
      case 'range': return (a) => sheet().range(a[0], a[1]);
      case 'cells': return (a, m) => sheet().get('cells', a, m);
      case 'rows': return (a, m) => sheet().get('rows', a, m);
      case 'columns': return (a, m) => sheet().get('columns', a, m);
      case 'worksheets': case 'sheets': return obj(() => new SheetsObj(cur()));
      case 'names': return obj(() => new NamesObj(cur()));
      case 'activewindow': return () => new WindowObj(cur());
      case 'activesheet': return () => sheet();
      case 'activechart': return () => cur().activeChart ?? appError('Нет выбранной диаграммы');
      case 'me': return () => ctx.me ?? appError('Me доступно только в модуле листа или книги');
      case 'activecell': return () => new RangeObj(cur(), cur().sheet, { r1: cur().sel.r1, c1: cur().sel.c1, r2: cur().sel.r1, c2: cur().sel.c1 });
      case 'selection': return () => new RangeObj(cur(), cur().sheet, cur().sel);
      case 'thisworkbook': return () => new WorkbookObj(ctx);
      case 'activeworkbook': return () => new WorkbookObj(cur());
      case 'application': return () => new ApplicationObj(ctx, global);
      case 'worksheetfunction': return () => new FunctionsObj(ctx);
      // Открыта всегда одна книга; открыть другую макрос пока не может.
      case 'workbooks': return (a, m) => (a.length ? new WorkbooksObj(ctx).get('item', a, m) : new WorkbooksObj(ctx));
      case 'inchestopoints': return (a) => n(a[0]) * 72;
      case 'centimeterstopoints': return (a) => (n(a[0]) * 72) / 2.54;
      case 'intersect': return (a) => {
        const rs = a.map((x) => (x instanceof RangeObj ? x : appError('Intersect принимает диапазоны')));
        const rect = rs.reduce<Rect | null>((acc, r) => (acc === null ? { ...r.rect } : { r1: Math.max(acc.r1, r.rect.r1), c1: Math.max(acc.c1, r.rect.c1), r2: Math.min(acc.r2, r.rect.r2), c2: Math.min(acc.c2, r.rect.c2) }), null)!;
        return rs.some((r) => r.sheet !== rs[0].sheet) || rect.r1 > rect.r2 || rect.c1 > rect.c2 ? NOTHING : new RangeObj(rs[0].ctx, rs[0].sheet, rect);
      };
      default: {
        // Кодовые имена листов («Лист6.Range(...)») и книги, как они заданы в проекте VBA.
        const sheetAt = (ctx.model.sheetCodeNames?.() ?? []).findIndex((x) => x.toLowerCase() === name);
        return sheetAt < 0 ? undefined : () => new SheetObj(ctx, sheetAt);
      }
    }
  };
  const takeRequest = () => { const r = ctx.request; ctx.request = undefined; return r; };
  // `CreateObject("Word.Application")`: свой объект для документов, Word не запускается.
  const mail = () => new OutlookObj({
    decimal: ctx.opts.decimal,
    add: (draft, send) => {
      if (!ctx.mails.has(draft) && ctx.mails.size >= 50) throw new VbaError(7, 'Слишком много писем за один запуск: не больше 50');
      ctx.mails.add(draft);
      ctx.mailSend ||= send;
    },
  });
  const create = (type: string) => (type.toLowerCase() === 'outlook.application' ? mail() : type.toLowerCase() === 'word.application' ? new WordObj({
    request: (r) => { ctx.request = r; }, notify: (text) => ctx.opts.notify(text), bookPath: ctx.opts.bookPath, decimal: ctx.opts.decimal,
  }) : undefined);
  return { create, locale: { decimal: ctx.opts.decimal }, global, evaluate: (text) => rangeFrom(ctx.active, ctx.active.sheet, text), takeRequest };
}

