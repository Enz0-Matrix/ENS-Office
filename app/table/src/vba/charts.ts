// SPDX-License-Identifier: AGPL-3.0-or-later
// Диаграммы из макроса (ADR-039): ChartObjects, Shapes.AddChart2 и свойства Chart над диаграммами книги.
// Диаграмма появляется на листе, как только у неё есть данные. Виды: гистограмма, график, круговая,
// с накоплением, линейчатая, с областями, кольцевая. Листы диаграмм и отдельные ряды не поддерживаются.
import type { Chart } from '../engine';
import type { ExcelContext } from './excel.ts';
import { VbaError, VbaObject, toBool, toNumber, toText, type Value } from '../../../shared/src/vba/values.ts';

/** xlChartType → вид диаграммы книги. */
const KINDS: Record<number, number> = {
  51: 0, 4: 1, 65: 1, 5: 2, 69: 2, [-4102]: 2, 52: 3, 53: 3, 57: 4, 1: 5, 76: 5, 77: 5, [-4120]: 6, 58: 7, 59: 7, 54: 0, [-4100]: 0, 60: 4,
};
const TYPES = [51, 4, 5, 52, 57, 1, -4120, 58];

const unsupported = (what: string): never => { throw new VbaError(438, `Диаграммы из макроса: ${what} не поддерживается`); };
const num = (v: Value) => toNumber(v, { decimal: '.' });
const str = (v: Value) => toText(v, { decimal: ',' });
const flag = (v: Value) => toBool(v, { decimal: '.' });
/** Пункты (как в Excel) ↔ единицы листа. */
const px = (points: number) => points / 0.75;
const pt = (units: number) => Math.round(units * 0.75 * 100) / 100;

type Box = { left: number; top: number; width: number; height: number };

/** Диапазон, который знает о себе лист и адрес: `RangeObj`, без кольцевой зависимости модулей. */
export interface SourceRange { ctx: ExcelContext; sheet: number; rect: { r1: number; c1: number; r2: number; c2: number } }
export type AsRange = (v: Value) => SourceRange | null;

/** Ячейка и сдвиг внутри неё по расстоянию от края листа. */
function cellAt(offset: number, size: (i: number) => number): [number, number] {
  let i = 1;
  let rest = Math.max(0, offset);
  while (i < 20_000 && rest >= size(i)) { rest -= size(i); i++; }
  return [i, Math.round(rest)];
}

/** Одна диаграмма листа: уже записанная (`index`) или ещё без данных. */
class State {
  ctx: ExcelContext;
  sheet: number;
  index: number | null;
  private draft: Chart;
  constructor(ctx: ExcelContext, sheet: number, index: number | null, box?: Box) {
    this.ctx = ctx;
    this.sheet = sheet;
    this.index = index;
    const b = box ?? { left: 0, top: 0, width: 360, height: 216 };
    const [column, dx] = cellAt(px(b.left), (c) => ctx.model.getColumnWidth(sheet, c));
    const [row, dy] = cellAt(px(b.top), (r) => ctx.model.getRowHeight(sheet, r));
    this.draft = {
      kind: 0, title: '', range: '', row, column, dx, dy, width: Math.round(px(b.width)), height: Math.round(px(b.height)), colors: [], legend: 0, labels: false,
      x_title: '', y_title: '', y_min: null, y_max: null, no_grid: false, no_markers: false, smooth: false, thick: false,
    };
  }
  get chart(): Chart {
    if (this.index === null) return this.draft;
    const found = this.ctx.model.getCharts(this.sheet)[this.index];
    if (!found) throw new VbaError(91, 'Диаграмма уже удалена');
    return found;
  }
  change(patch: Partial<Chart>): void {
    const next = { ...this.chart, ...patch };
    if (this.index === null) {
      this.draft = next;
      if (!next.range) return;
      const list = this.ctx.model.getCharts(this.sheet);
      this.index = list.length;
      this.ctx.model.setCharts(this.sheet, [...list, next]);
    } else this.ctx.model.setCharts(this.sheet, this.ctx.model.getCharts(this.sheet).map((c, k) => (k === this.index ? next : c)));
    this.ctx.changed();
  }
  remove(): void {
    if (this.index === null) return;
    this.ctx.model.setCharts(this.sheet, this.ctx.model.getCharts(this.sheet).filter((_, k) => k !== this.index));
    this.index = null;
    this.draft = { ...this.draft, range: '' };
    this.ctx.changed();
  }
  source(range: SourceRange): void {
    if (range.ctx !== this.ctx) unsupported('данные из другой книги');
    const { r1, c1, r2, c2 } = this.ctx.clip(range.sheet, range.rect);
    if (r2 === r1 || c2 === c1) throw new VbaError(1004, 'Диаграмме нужны столбец подписей и столбцы значений (не меньше двух строк и столбцов)');
    const letters = (c: number): string => (c > 26 ? letters(Math.floor((c - 1) / 26)) : '') + String.fromCharCode(65 + ((c - 1) % 26));
    const address = `${letters(c1)}${r1}:${letters(c2)}${r2}`;
    this.change({ range: range.sheet === this.sheet ? address : `${this.ctx.sheetNames()[range.sheet]}!${address}` });
  }
}

/** `ChartTitle`, `AxisTitle`: только текст. */
class TitleObj extends VbaObject {
  readonly vbaType = 'ChartTitle';
  private read: () => string;
  private write: (t: string) => void;
  constructor(read: () => string, write: (t: string) => void) { super(); this.read = read; this.write = write; }
  get(name: string): Value {
    if (name === 'text' || name === 'caption' || name === '') return this.read();
    if (name === 'characters') return this;
    return unsupported(`ChartTitle.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'text' || name === 'caption' || name === '') { this.write(str(value)); return; }
    unsupported(`ChartTitle.${name}`);
  }
}

class AxisObj extends VbaObject {
  readonly vbaType = 'Axis';
  private state: State;
  private value: boolean;
  constructor(state: State, value: boolean) { super(); this.state = state; this.value = value; }
  private key(): 'x_title' | 'y_title' { return this.value ? 'y_title' : 'x_title'; }
  get(name: string): Value {
    const c = this.state.chart;
    if (name === 'hastitle') return !!c[this.key()];
    if (name === 'axistitle') return new TitleObj(() => this.state.chart[this.key()], (t) => this.state.change({ [this.key()]: t }));
    if (name === 'minimumscale' && this.value) return c.y_min ?? 0;
    if (name === 'maximumscale' && this.value) return c.y_max ?? 0;
    if (name === 'hasmajorgridlines' && this.value) return !c.no_grid;
    return unsupported(`Axis.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'hastitle') { if (!flag(value)) this.state.change({ [this.key()]: '' }); return; }
    if (name === 'minimumscale' && this.value) { this.state.change({ y_min: num(value) }); return; }
    if (name === 'maximumscale' && this.value) { this.state.change({ y_max: num(value) }); return; }
    if (name === 'hasmajorgridlines') { if (this.value) this.state.change({ no_grid: !flag(value) }); return; }
    unsupported(`Axis.${name}`);
  }
}

class LegendObj extends VbaObject {
  readonly vbaType = 'Legend';
  private state: State;
  constructor(state: State) { super(); this.state = state; }
  get(name: string): Value {
    if (name === 'position') return this.state.chart.legend === 1 ? -4152 : -4107;
    return unsupported(`Legend.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name !== 'position') unsupported(`Legend.${name}`);
    this.state.change({ legend: num(value) === -4152 ? 1 : 0 });
  }
}

export class ChartObj extends VbaObject {
  readonly vbaType = 'Chart';
  private state: State;
  private asRange: AsRange;
  constructor(state: State, asRange: AsRange) { super(); this.state = state; this.asRange = asRange; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case 'setsourcedata': {
        const source = this.asRange(args[0] ?? named.get('source')) ?? unsupported('источник не диапазон');
        const by = args[1] ?? named.get('plotby');
        if (by !== undefined && num(by) === 1) unsupported('ряды по строкам (xlRows)');
        this.state.source(source);
        return undefined;
      }
      case 'charttype': return TYPES[this.state.chart.kind];
      case 'hastitle': return !!this.state.chart.title;
      case 'charttitle': return new TitleObj(() => this.state.chart.title, (t) => this.state.change({ title: t }));
      case 'haslegend': return this.state.chart.legend !== 2;
      case 'legend': return new LegendObj(this.state);
      case 'axes': {
        const type = num(args[0] ?? named.get('type') ?? 1);
        if (type !== 1 && type !== 2) unsupported('третья ось');
        return new AxisObj(this.state, type === 2);
      }
      case 'applydatalabels': this.state.change({ labels: true }); return undefined;
      case 'select': case 'activate': case 'refresh': return true;
      case 'parent': return new ChartBoxObj(this.state, this.asRange);
      default: return unsupported(`Chart.${name}`);
    }
  }
  set(name: string, _a: Value[], value: Value): void {
    if (name === 'charttype') { const kind = KINDS[num(value)]; if (kind === undefined) unsupported(`вид ${num(value)}`); this.state.change({ kind }); return; }
    if (name === 'hastitle') { if (!flag(value)) this.state.change({ title: '' }); return; }
    if (name === 'haslegend') { this.state.change({ legend: flag(value) ? 0 : 2 }); return; }
    // Оформление, которого у диаграмм книги нет.
    if (name === 'chartstyle' || name === 'chartcolor') return;
    unsupported(`Chart.${name}`);
  }
}

/** `ChartObject` (и фигура, которую возвращает `AddChart2`). */
export class ChartBoxObj extends VbaObject {
  readonly vbaType = 'ChartObject';
  private state: State;
  private asRange: AsRange;
  constructor(state: State, asRange: AsRange) { super(); this.state = state; this.asRange = asRange; }
  private activate(): void { this.state.ctx.activeChart = new ChartObj(this.state, this.asRange); }
  get(name: string): Value {
    const c = this.state.chart;
    const { model } = this.state.ctx;
    const sum = (to: number, size: (i: number) => number) => { let s = 0; for (let i = 1; i < to; i++) s += size(i); return s; };
    switch (name) {
      case 'chart': return new ChartObj(this.state, this.asRange);
      case 'activate': case 'select': this.activate(); return true;
      case 'delete': this.state.remove(); return true;
      case 'left': return pt(sum(c.column, (i) => model.getColumnWidth(this.state.sheet, i)) + c.dx);
      case 'top': return pt(sum(c.row, (i) => model.getRowHeight(this.state.sheet, i)) + c.dy);
      case 'width': return pt(c.width);
      case 'height': return pt(c.height);
      case 'name': return `Диаграмма ${(this.state.index ?? model.getCharts(this.state.sheet).length) + 1}`;
      default: return unsupported(`ChartObject.${name}`);
    }
  }
  set(name: string, _a: Value[], value: Value): void {
    const { model } = this.state.ctx;
    const sheet = this.state.sheet;
    if (name === 'width' || name === 'height') { this.state.change({ [name]: Math.max(20, Math.round(px(num(value)))) }); return; }
    if (name === 'left') { const [column, dx] = cellAt(px(num(value)), (i) => model.getColumnWidth(sheet, i)); this.state.change({ column, dx }); return; }
    if (name === 'top') { const [row, dy] = cellAt(px(num(value)), (i) => model.getRowHeight(sheet, i)); this.state.change({ row, dy }); return; }
    if (name === 'name' || name === 'placement') return;
    unsupported(`ChartObject.${name}`);
  }
}

const box = (args: Value[], named: Map<string, Value>, from: number): Box => {
  const at = (i: number, name: string, def: number) => { const v = args[from + i] ?? named.get(name); return v === undefined ? def : num(v); };
  return { left: at(0, 'left', 0), top: at(1, 'top', 0), width: at(2, 'width', 360), height: at(3, 'height', 216) };
};

/** `Worksheet.ChartObjects`. */
export class ChartObjectsObj extends VbaObject {
  readonly vbaType = 'ChartObjects';
  private ctx: ExcelContext;
  private sheet: number;
  private asRange: AsRange;
  constructor(ctx: ExcelContext, sheet: number, asRange: AsRange) { super(); this.ctx = ctx; this.sheet = sheet; this.asRange = asRange; }
  private at(index: number): ChartBoxObj { return new ChartBoxObj(new State(this.ctx, this.sheet, index), this.asRange); }
  iterate(): Value[] { return this.ctx.model.getCharts(this.sheet).map((_, i) => this.at(i)); }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    const count = this.ctx.model.getCharts(this.sheet).length;
    if (name === 'count') return count;
    if (name === 'add') return new ChartBoxObj(new State(this.ctx, this.sheet, null, box(args, named, 0)), this.asRange);
    if (name === 'delete') { if (count) { this.ctx.model.setCharts(this.sheet, []); this.ctx.changed(); } return true; }
    if (name === '' || name === 'item') {
      const key = args[0];
      const i = typeof key === 'string' ? Number(/(\d+)$/.exec(key)?.[1]) - 1 : num(key) - 1;
      if (!(i >= 0 && i < count)) throw new VbaError(1004, `На листе нет диаграммы ${str(key)}`);
      return this.at(i);
    }
    return unsupported(`ChartObjects.${name}`);
  }
}

/** `Shapes.AddChart2(стиль, вид, …)` и старый `AddChart(вид, …)`; данные берутся из выделения, как в Excel. */
export class ShapesObj extends VbaObject {
  readonly vbaType = 'Shapes';
  private ctx: ExcelContext;
  private sheet: number;
  private asRange: AsRange;
  constructor(ctx: ExcelContext, sheet: number, asRange: AsRange) { super(); this.ctx = ctx; this.sheet = sheet; this.asRange = asRange; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name !== 'addchart' && name !== 'addchart2') return unsupported(`Shapes.${name}`);
    const first = name === 'addchart2' ? 1 : 0;
    const type = args[first] ?? named.get('xlcharttype') ?? named.get('type');
    const state = new State(this.ctx, this.sheet, null, box(args, named, first + 1));
    const chart = new ChartObj(state, this.asRange);
    if (type !== undefined) chart.set('charttype', [], type);
    const { r1, c1, r2, c2 } = this.ctx.sel;
    if (this.ctx.sheet === this.sheet && r2 > r1 && c2 > c1) state.source({ ctx: this.ctx, sheet: this.sheet, rect: { r1, c1, r2, c2 } });
    return new ChartBoxObj(state, this.asRange);
  }
}
