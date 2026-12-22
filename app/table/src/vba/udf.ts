// SPDX-License-Identifier: AGPL-3.0-or-later
// Функции VBA в формулах (ADR-039, UDF). Функция получает только аргументы: книгу она не читает и не
// меняет, окон не показывает, к файлам не обращается. Аргумент-диапазон это копия значений с Cells,
// Count, Rows, Columns, Value и For Each. Лимиты времени на вызов и на пересчёт.
import type { Module } from './ast.ts';
import { FunctionsObj } from './excel.ts';
import { Interpreter, VbaStop, type VbaHost } from './interpreter.ts';
import { listArray } from './objects.ts';
import { VbaArray, VbaDate, VbaError, VbaObject, type Value } from './values.ts';

export type UdfValue = undefined | null | number | string | boolean | UdfValue[][] | { error: string };
export type UdfArg = { value: UdfValue } | { sheet: number; row: number; column: number; values: UdfValue[][] };

export interface UdfLimits { perCallMs: number; totalMs: number }
export const UDF_LIMITS: UdfLimits = { perCallMs: 1000, totalMs: 10_000 };

const scalar = (v: UdfValue): Value => (v === null || v === undefined ? undefined : typeof v === 'object' ? ('error' in v ? (v as { error: string }).error : undefined) : v);

/** Диапазон-аргумент: только чтение. */
export class UdfRange extends VbaObject {
  readonly vbaType = 'Range';
  readonly row: number;
  readonly column: number;
  readonly values: Value[][];
  /** Что перебирают For Each и считает Count. */
  private unit: 'cells' | 'rows' | 'columns';
  constructor(row: number, column: number, values: Value[][], unit: 'cells' | 'rows' | 'columns' = 'cells') {
    super();
    this.row = row;
    this.column = column;
    this.values = values;
    this.unit = unit;
  }
  private get height() { return this.values.length; }
  private get width() { return this.values[0]?.length ?? 0; }
  private cell(r: number, c: number): UdfRange { return new UdfRange(this.row + r, this.column + c, [[this.values[r]?.[c]]]); }

  private all(): Value {
    if (this.height === 1 && this.width === 1) return this.values[0][0];
    const a = new VbaArray([{ low: 1, high: this.height }, { low: 1, high: this.width }]);
    a.data = this.values.flat();
    return a;
  }

  get(name: string, args: Value[]): Value {
    switch (name) {
      case '': case 'item': case 'cells': {
        if (!args.length) return name === 'cells' ? new UdfRange(this.row, this.column, this.values) : this.all();
        const i = Math.trunc(Number(args[0]));
        if (args.length === 1) {
          if (this.unit === 'rows') return new UdfRange(this.row + i - 1, this.column, [this.values[i - 1] ?? []], 'rows');
          return this.cell(Math.floor((i - 1) / Math.max(1, this.width)), (i - 1) % Math.max(1, this.width));
        }
        return this.cell(i - 1, Math.trunc(Number(args[1])) - 1);
      }
      case 'value': case 'value2': return this.all();
      case 'count': return this.unit === 'rows' ? this.height : this.unit === 'columns' ? this.width : this.height * this.width;
      case 'rows': return new UdfRange(this.row, this.column, this.values, 'rows');
      case 'columns': return new UdfRange(this.row, this.column, this.values, 'columns');
      case 'row': return this.row;
      case 'column': return this.column;
      default: throw new VbaError(438, `Функция в формуле видит только значения диапазона: «${name}» недоступно`);
    }
  }

  iterate(): Value[] {
    if (this.unit === 'rows') return this.values.map((r, i) => new UdfRange(this.row + i, this.column, [r]));
    if (this.unit === 'columns') return Array.from({ length: this.width }, (_, c) => new UdfRange(this.row, this.column + c, this.values.map((r) => [r[c]])));
    return this.values.flatMap((r, i) => r.map((_, j) => this.cell(i, j)));
  }
}

/** Открытые функции обычных модулей: то, что можно писать в формулах. */
export function udfNames(modules: Module[], documentModules: ReadonlySet<string> = new Set()): { name: string; module: string }[] {
  return modules.filter((m) => !documentModules.has(m.name)).flatMap((m) => m.procedures
    .filter((p) => p.kind === 'function' && !p.isPrivate)
    .map((p) => ({ name: p.name, module: m.name })));
}

const udfHost = (decimal: string): VbaHost => ({
  locale: { decimal },
  global: (name) => (name === 'application' || name === 'worksheetfunction'
    ? () => {
      // Из Application доступны только функции листа по переданным значениям.
      const functions = new FunctionsObj(null as never);
      return name === 'worksheetfunction' ? functions : new ApplicationStub(functions);
    }
    : undefined),
});

class ApplicationStub extends VbaObject {
  readonly vbaType = 'Application';
  private f: VbaObject;
  constructor(f: VbaObject) { super(); this.f = f; }
  get(name: string, args: Value[]): Value {
    if (name === 'worksheetfunction') return this.f;
    if (name === 'volatile') return args.length ? undefined : undefined;
    throw new VbaError(438, `Функция в формуле не может обращаться к Application.${name}`);
  }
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
): (name: string, args: UdfArg[]) => UdfValue {
  const interpreter = new Interpreter(modules, udfHost(decimal), { maxMs: limits.perCallMs, maxDepth: 100 });
  const byName = new Map(functions.map((f) => [f.name.toLowerCase(), f]));
  let spent = 0;
  let disabled = false;
  let resetScheduled = false;
  return (name, args) => {
    const target = byName.get(name.toLowerCase());
    if (!target || disabled) return undefined;
    // Бюджет на один пересчёт: он идёт синхронно, таймер сработает после него.
    if (!resetScheduled) { resetScheduled = true; setTimeout(() => { spent = 0; resetScheduled = false; }, 0); }
    const started = performance.now();
    try {
      const values = args.map((a) => ('values' in a
        ? new UdfRange(a.row, a.column, a.values.map((r) => r.map(scalar)))
        : Array.isArray(a.value) ? listArray(a.value.flat().map(scalar as never)) : scalar(a.value)));
      const run = interpreter.run(`${target.module}.${target.name}`, values);
      let step = run.next();
      while (!step.done) {
        if (step.value.type !== 'pause') throw new VbaError(5, 'Функция в формуле не может показывать окна');
        step = run.next(undefined);
      }
      return toResult(step.value);
    } catch (e) {
      if (e instanceof VbaStop && e.reason !== 'end') {
        disabled = true;
        onDisabled(`Функция «${target.name}» выполняется слишком долго: пользовательские функции отключены до повторного открытия книги.`);
        return undefined;
      }
      return { error: e instanceof Error ? e.message : String(e) };
    } finally {
      spent += performance.now() - started;
      if (spent > limits.totalMs && !disabled) {
        disabled = true;
        onDisabled('Пользовательские функции считают книгу дольше 10 секунд и отключены до повторного открытия книги. В ячейках остаются прежние значения.');
      }
    }
  };
}
