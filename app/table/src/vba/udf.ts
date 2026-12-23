// SPDX-License-Identifier: AGPL-3.0-or-later
// Функции VBA в формулах (ADR-039, UDF). Функция получает только аргументы: книгу она не читает и не
// меняет, окон не показывает, к файлам не обращается. Аргумент-диапазон это копия значений с Cells,
// Count, Rows, Columns, Value и For Each. Лимиты времени на вызов и на пересчёт.
import type { Module } from '../../../shared/src/vba/ast.ts';
import { FunctionsObj, parseRef } from './excel.ts';
import { Interpreter, VbaStop, type VbaHost } from '../../../shared/src/vba/interpreter.ts';
import { listArray } from '../../../shared/src/vba/objects.ts';
import { VbaArray, VbaDate, VbaError, VbaObject, type Value } from '../../../shared/src/vba/values.ts';

export type UdfValue = undefined | null | number | string | boolean | UdfValue[][] | { error: string };
export type UdfArg = { value: UdfValue } | { sheet: number; row: number; column: number; values: UdfValue[][] };

export interface UdfLimits { perCallMs: number; totalMs: number }
export const UDF_LIMITS: UdfLimits = { perCallMs: 1000, totalMs: 10_000 };

const scalar = (v: UdfValue): Value => (v === null || v === undefined ? undefined : typeof v === 'object' ? ('error' in v ? (v as { error: string }).error : undefined) : v);

/** Диапазон: аргумент функции (значения уже переданы) или ссылка на ячейки (читаются при обращении). */
export class UdfRange extends VbaObject {
  readonly vbaType = 'Range';
  readonly row: number;
  readonly column: number;
  private data: Value[][] | null;
  private source: { book: Sheets; sheet: number; height: number; width: number } | null = null;
  /** Что перебирают For Each и считает Count. */
  private unit: 'cells' | 'rows' | 'columns';
  private book: Sheets | null;
  private sheet: number;
  constructor(row: number, column: number, values: Value[][] | null, unit: 'cells' | 'rows' | 'columns' = 'cells', book: Sheets | null = null, sheet = 0) {
    super();
    this.row = row;
    this.column = column;
    this.data = values;
    this.unit = unit;
    this.book = book;
    this.sheet = sheet;
  }
  static lazy(book: Sheets, sheet: number, row: number, column: number, height: number, width: number): UdfRange {
    const r = new UdfRange(row, column, null, 'cells', book, sheet);
    r.source = { book, sheet, height, width };
    return r;
  }
  get values(): Value[][] {
    if (!this.data) {
      const { book, sheet, height, width } = this.source!;
      const rows = book.context && book.read(sheet, this.row, this.column, this.row + height - 1, this.column + width - 1);
      if (!rows) throw new VbaError(1004, 'Диапазон слишком велик для функции в формуле');
      this.data = rows.map((r) => r.map(scalar));
    }
    return this.data;
  }
  get height() { return this.source?.height ?? this.values.length; }
  get width() { return this.source?.width ?? this.values[0]?.length ?? 0; }

  /** Часть диапазона (или соседняя область листа, если книга доступна). */
  private part(dr: number, dc: number, h: number, w: number, unit: 'cells' | 'rows' | 'columns' = 'cells'): UdfRange {
    if (dr >= 0 && dc >= 0 && dr + h <= this.height && dc + w <= this.width && (this.data || !this.book)) {
      return new UdfRange(this.row + dr, this.column + dc, this.values.slice(dr, dr + h).map((r) => r.slice(dc, dc + w)), unit, this.book, this.sheet);
    }
    if (!this.book) throw new VbaError(1004, 'Вне диапазона аргумента');
    const r = this.book.range(this.sheet, this.row + dr, this.column + dc, this.row + dr + h - 1, this.column + dc + w - 1);
    r.unit = unit;
    return r;
  }

  private all(): Value {
    if (this.height === 1 && this.width === 1) return this.values[0]?.[0];
    const a = new VbaArray([{ low: 1, high: this.values.length }, { low: 1, high: this.values[0]?.length ?? 0 }]);
    a.data = this.values.flat();
    return a;
  }

  get(name: string, args: Value[]): Value {
    const whole = () => this.part(0, 0, this.height, this.width);
    switch (name) {
      case '': case 'item': case 'cells': {
        if (!args.length) return name === 'cells' ? whole() : this.all();
        const i = Math.trunc(Number(args[0]));
        if (args.length === 1) {
          if (this.unit === 'rows') return this.part(i - 1, 0, 1, this.width, 'rows');
          return this.part(Math.floor((i - 1) / Math.max(1, this.width)), (i - 1) % Math.max(1, this.width), 1, 1);
        }
        return this.part(i - 1, Math.trunc(Number(args[1])) - 1, 1, 1);
      }
      case 'value': case 'value2': return this.all();
      case 'offset': return this.part(Math.trunc(Number(args[0] ?? 0)), Math.trunc(Number(args[1] ?? 0)), this.height, this.width);
      case 'resize': return this.part(0, 0, args[0] === undefined ? this.height : Math.trunc(Number(args[0])), args[1] === undefined ? this.width : Math.trunc(Number(args[1])));
      case 'count': return this.unit === 'rows' ? this.height : this.unit === 'columns' ? this.width : this.height * this.width;
      case 'rows': return args.length ? this.part(Math.trunc(Number(args[0])) - 1, 0, 1, this.width, 'rows') : this.part(0, 0, this.height, this.width, 'rows');
      case 'columns': return args.length ? this.part(0, Math.trunc(Number(args[0])) - 1, this.height, 1, 'columns') : this.part(0, 0, this.height, this.width, 'columns');
      case 'row': return this.row;
      case 'column': return this.column;
      default: throw new VbaError(438, `Функция в формуле читает только значения: «${name}» недоступно`);
    }
  }

  iterate(): Value[] {
    if (this.unit === 'rows') return this.values.map((_, i) => this.part(i, 0, 1, this.width));
    if (this.unit === 'columns') return Array.from({ length: this.width }, (_, c) => this.part(0, c, this.height, 1));
    return this.values.flatMap((r, i) => r.map((_, j) => this.part(i, j, 1, 1)));
  }
}

export type UdfReader = (sheet: number, r1: number, c1: number, r2: number, c2: number) => UdfValue[][] | null;
export interface UdfContext { sheet: number; row: number; column: number; active: number; sheets: string[] }
export interface UdfOutcome { value: UdfValue; volatile?: boolean }

const MAX_ROW = 1_048_576;
const MAX_COL = 16_384;

/** Что видит функция помимо аргументов: чтение ячеек и место вызова (только чтение). */
class Sheets {
  readonly read: UdfReader;
  readonly context: UdfContext;
  constructor(read: UdfReader, context: UdfContext) { this.read = read; this.context = context; }
  index(key: Value): number {
    if (typeof key === 'string') {
      const i = this.context.sheets.findIndex((n) => n.toLowerCase() === key.toLowerCase());
      if (i < 0) throw new VbaError(9, `Нет листа «${key}»`);
      return i;
    }
    const i = Math.trunc(Number(key)) - 1;
    if (!(i >= 0 && i < this.context.sheets.length)) throw new VbaError(9);
    return i;
  }
  /** Диапазон листа, значения читаются при первом обращении. */
  range(sheet: number, r1: number, c1: number, r2: number, c2: number): UdfRange {
    if (r1 < 1 || c1 < 1 || r2 > MAX_ROW || c2 > MAX_COL || r2 < r1 || c2 < c1) throw new VbaError(1004, 'Диапазон вне листа');
    return UdfRange.lazy(this, sheet, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
  }
  ref(sheet: number, text: string): UdfRange {
    let ref = text.trim();
    let on = sheet;
    const bang = ref.lastIndexOf('!');
    if (bang >= 0) { on = this.index(ref.slice(0, bang).replace(/^'|'$/g, '')); ref = ref.slice(bang + 1); }
    const r = parseRef(ref);
    if (!r) throw new VbaError(1004, `Функция в формуле понимает только адреса: «${text}»`);
    return this.range(on, r.r1, r.c1, r.r2, r.c2);
  }
}

/** Открытые функции обычных модулей: то, что можно писать в формулах. */
export function udfNames(modules: Module[], documentModules: ReadonlySet<string> = new Set()): { name: string; module: string }[] {
  return modules.filter((m) => !documentModules.has(m.name)).flatMap((m) => m.procedures
    .filter((p) => p.kind === 'function' && !p.isPrivate)
    .map((p) => ({ name: p.name, module: m.name })));
}

/** Что сейчас вычисляется: место вызова, чтение ячеек и объявлена ли функция изменчивой. */
interface Call { book: Sheets; volatile: boolean }

const obj = (get: (name: string, args: Value[]) => Value, vbaType: string): VbaObject => new (class extends VbaObject {
  readonly vbaType = vbaType;
  get(name: string, args: Value[]): Value { return get(name, args); }
})();

function udfHost(decimal: string, current: () => Call): VbaHost {
  const functions = new FunctionsObj(null as never);
  // Range без листа, как в Excel, это активный лист.
  const sheetObj = (i: number): VbaObject => obj((name, args) => {
    const book = current().book;
    switch (name) {
      case 'name': return book.context.sheets[i];
      case 'index': return i + 1;
      case 'range': return rangeOf(i, args);
      case 'cells': return cellsOf(i, args);
      default: throw new VbaError(438, `Функция в формуле не может использовать Worksheet.${name}`);
    }
  }, 'Worksheet');
  const rangeOf = (sheet: number, args: Value[]): UdfRange => {
    const book = current().book;
    const a = args[0] instanceof UdfRange ? args[0] : book.ref(sheet, String(args[0]));
    if (args.length < 2) return a;
    const z = args[1] instanceof UdfRange ? args[1] : book.ref(sheet, String(args[1]));
    const bottom = (r: UdfRange) => r.row + r.height - 1;
    const right = (r: UdfRange) => r.column + r.width - 1;
    return book.range(sheet, Math.min(a.row, z.row), Math.min(a.column, z.column), Math.max(bottom(a), bottom(z)), Math.max(right(a), right(z)));
  };
  const cellsOf = (sheet: number, args: Value[]): UdfRange => {
    if (args.length < 2) throw new VbaError(438, 'Функция в формуле: укажите строку и столбец в Cells');
    const r = Math.trunc(Number(args[0]));
    const c = Math.trunc(Number(args[1]));
    return current().book.range(sheet, r, c, r, c);
  };
  const sheets = obj((name, args) => {
    const book = current().book;
    if (name === 'count') return book.context.sheets.length;
    if ((name === '' || name === 'item') && args.length) return sheetObj(book.index(args[0]));
    throw new VbaError(438, `Функция в формуле не может использовать Worksheets.${name}`);
  }, 'Sheets');
  const application = obj((name, args) => {
    const call = current();
    if (name === 'worksheetfunction') return functions;
    if (name === 'volatile') { call.volatile = args.length ? Boolean(args[0]) : true; return undefined; }
    if (name === 'caller' || name === 'thiscell') { const x = call.book.context; return call.book.range(x.sheet, x.row, x.column, x.row, x.column); }
    throw new VbaError(438, `Функция в формуле не может обращаться к Application.${name}`);
  }, 'Application');
  const workbook = obj((name, args) => {
    if (name === 'worksheets' || name === 'sheets') return args.length ? sheets.get('item', args, new Map()) : sheets;
    if (name === 'activesheet') return sheetObj(current().book.context.active);
    throw new VbaError(438, `Функция в формуле не может использовать Workbook.${name}`);
  }, 'Workbook');
  return {
    locale: { decimal },
    global: (name) => {
      switch (name) {
        case 'application': return () => application;
        case 'worksheetfunction': return () => functions;
        case 'thisworkbook': case 'activeworkbook': return () => workbook;
        case 'activesheet': return () => sheetObj(current().book.context.active);
        case 'worksheets': case 'sheets': return (args) => (args.length ? sheets.get('item', args, new Map()) : sheets);
        case 'range': return (args) => rangeOf(current().book.context.active, args);
        case 'cells': return (args) => cellsOf(current().book.context.active, args);
        default: return undefined;
      }
    },
  };
}

const toResult = (v: Value): UdfValue => {
  if (v === undefined) return 0;
  if (v === null) return null;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v instanceof VbaDate) return v.serial;
  if (v instanceof UdfRange) return toResult(v.get('value', []));
  if (v instanceof VbaArray) {
    if (v.dims.length === 1) return [v.data.map((x) => toResult(x) as never)];
    if (v.dims.length === 2) {
      const width = v.dims[1].high - v.dims[1].low + 1;
      return Array.from({ length: v.dims[0].high - v.dims[0].low + 1 }, (_, r) => v.data.slice(r * width, (r + 1) * width).map((x) => toResult(x) as never));
    }
  }
  return { error: 'Функция вернула неподходящее значение' };
};

/**
 * Обработчик для движка. `undefined` значит «посчитать нечем» (исчерпан лимит): в ячейке остаётся
 * значение из файла. Ошибка макроса даёт `#VALUE!`.
 */
export function udfHandler(
  modules: Module[],
  functions: { name: string; module: string }[],
  decimal: string,
  onDisabled: (reason: string) => void = () => {},
  limits: UdfLimits = UDF_LIMITS,
): (name: string, args: UdfArg[], context: UdfContext, read: UdfReader) => UdfOutcome | undefined {
  // Чтение ячейки может вычислить формулу с другой функцией: на каждый уровень вложенности свой исполнитель.
  const calls: Call[] = [];
  const pool: Interpreter[] = [];
  const interpreterAt = (level: number) => (pool[level] ??= new Interpreter(modules, udfHost(decimal, () => calls[level]), { maxMs: limits.perCallMs, maxDepth: 100 }));
  const byName = new Map(functions.map((f) => [f.name.toLowerCase(), f]));
  let spent = 0;
  let disabled = false;
  let resetScheduled = false;
  return (name, args, context, read) => {
    const target = byName.get(name.toLowerCase());
    if (!target || disabled) return undefined;
    // Бюджет на один пересчёт: он идёт синхронно, таймер сработает после него.
    if (!resetScheduled) { resetScheduled = true; setTimeout(() => { spent = 0; resetScheduled = false; }, 0); }
    const started = performance.now();
    const level = calls.length;
    if (level > 30) return { value: { error: 'Слишком глубокая вложенность функций' } };
    const call: Call = { book: new Sheets(read, context), volatile: false };
    calls.push(call);
    const interpreter = interpreterAt(level);
    try {
      const values = args.map((a) => ('values' in a
        ? new UdfRange(a.row, a.column, a.values.map((r) => r.map(scalar)), 'cells', call.book, a.sheet)
        : Array.isArray(a.value) ? listArray(a.value.flat().map(scalar as never)) : scalar(a.value)));
      const run = interpreter.run(`${target.module}.${target.name}`, values);
      let step = run.next();
      while (!step.done) {
        if (step.value.type !== 'pause') throw new VbaError(5, 'Функция в формуле не может показывать окна');
        step = run.next(undefined);
      }
      return { value: toResult(step.value), volatile: call.volatile };
    } catch (e) {
      if (e instanceof VbaStop && e.reason !== 'end') {
        disabled = true;
        onDisabled(`Функция «${target.name}» выполняется слишком долго: пользовательские функции отключены до повторного открытия книги.`);
        return undefined;
      }
      return { value: { error: e instanceof Error ? e.message : String(e) }, volatile: call.volatile };
    } finally {
      calls.pop();
      // Вложенные вызовы уже входят во время внешнего.
      if (!level) spent += performance.now() - started;
      if (spent > limits.totalMs && !disabled) {
        disabled = true;
        onDisabled('Пользовательские функции считают книгу дольше 10 секунд и отключены до повторного открытия книги. В ячейках остаются прежние значения.');
      }
    }
  };
}
