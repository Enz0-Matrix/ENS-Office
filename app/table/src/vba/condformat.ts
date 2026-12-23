// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: `Range.FormatConditions` из макроса. Правила те же, что создаёт окно условного форматирования.

import type { CfRule } from '../engine';
import { VbaError, VbaObject, toNumber, toText, type Value } from '../../../shared/src/vba/values.ts';
import type { ExcelContext, Rect } from './excel.ts';

const OPERATORS: Record<number, string> = { 1: 'Between', 2: 'NotBetween', 3: 'Equal', 4: 'NotEqual', 5: 'GreaterThan', 6: 'LessThan', 7: 'GreaterThanOrEqual', 8: 'LessThanOrEqual' };
const unsupported = (what: string): never => { throw new VbaError(438, `Пока не поддерживается: ${what}`); };

interface Look { fill?: string; color?: string; b?: boolean; i?: boolean }

const colName = (c: number): string => { let s = ''; for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const address = (r: Rect): string => `${colName(r.c1)}${r.r1}:${colName(r.c2)}${r.r2}`;
const hexOfRgb = (rgb: number): string => `#${[rgb & 255, (rgb >> 8) & 255, (rgb >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

const inside = (range: string, area: Rect, ctx: ExcelContext, sheet: number): boolean => range.split(/[\s,]+/).every((part) => {
  const r = ctx.rect(sheet, part);
  return r.r1 >= area.r1 && r.c1 >= area.c1 && r.r2 <= area.r2 && r.c2 <= area.c2;
});

/**
 * Правило листа. Узнаётся по приоритету (больше число = выше в списке); перед каждым действием
 * читается из книги, поэтому объект годится и для добавленных макросом, и для имевшихся правил.
 */
class ConditionObj extends VbaObject {
  readonly vbaType = 'FormatCondition';
  private ctx: ExcelContext;
  private sheet: number;
  private priority: number;
  constructor(ctx: ExcelContext, sheet: number, priority: number) {
    super();
    this.ctx = ctx;
    this.sheet = sheet;
    this.priority = priority;
  }

  private view() {
    const view = this.ctx.model.getConditionalFormattingList(this.sheet).find((v) => v.priority === this.priority);
    if (!view) throw new VbaError(1004, 'Правило уже удалено');
    return view;
  }

  /** Поменяться местами с соседними правилами, пока не окажется первым (или последним). */
  move(first: boolean): void {
    for (;;) {
      const view = this.view();
      const next = this.ctx.model.getConditionalFormattingList(this.sheet)
        .map((v) => v.priority)
        .filter((x) => (first ? x > this.priority : x < this.priority))
        .sort((x, y) => (first ? x - y : y - x))[0];
      if (next === undefined) break;
      if (first) this.ctx.model.raiseConditionalFormattingPriority(this.sheet, view.index);
      else this.ctx.model.lowerConditionalFormattingPriority(this.sheet, view.index);
      this.priority = next;
    }
    this.ctx.changed();
  }

  private update(change: (rule: Record<string, unknown>, look: Look) => void): void {
    const view = this.view();
    const rule: Record<string, unknown> = { ...view.cf_rule };
    delete rule.dxf_id;
    const look: Look = {};
    const plain = rule.type !== 'ColorScale' && rule.type !== 'DataBar' && !String(rule.type).startsWith('Icon');
    if (plain) {
      const dxf = this.ctx.model.getDxfForConditionalFormatting(this.sheet, view.index);
      const hex = (c: unknown) => (c ? this.ctx.model.resolveColor(c as never) : undefined);
      Object.assign(look, { fill: hex(dxf?.fill?.color), color: hex(dxf?.font?.color), b: dxf?.font?.b, i: dxf?.font?.i });
    }
    change(rule, look);
    if (plain) rule.format = { fill: look.fill ? { color: look.fill } : null, font: { color: look.color, b: look.b, i: look.i } };
    this.ctx.model.updateConditionalFormatting(this.sheet, view.index, view.range, rule as CfRule);
    this.ctx.changed();
  }

  put(part: keyof Look, value: string | boolean): void {
    this.update((_rule, look) => { (look as Record<string, string | boolean>)[part] = value; });
  }

  get(name: string): Value {
    switch (name) {
      case 'interior': return new LookObj(this, this.ctx, 'interior');
      case 'font': return new LookObj(this, this.ctx, 'font');
      case 'setfirstpriority': this.move(true); return true;
      case 'setlastpriority': this.move(false); return true;
      case 'delete': this.ctx.model.deleteConditionalFormatting(this.sheet, this.view().index); this.ctx.changed(); return true;
      default: return unsupported(`FormatCondition.${name}`);
    }
  }

  set(name: string, _args: Value[], value: Value): void {
    const type = this.view().cf_rule.type;
    if (name === 'dupeunique' && (type === 'DuplicateValues' || type === 'UniqueValues')) {
      this.update((rule) => { rule.type = toNumber(value, this.ctx.locale) === 0 ? 'UniqueValues' : 'DuplicateValues'; });
      return;
    }
    if (name === 'stopiftrue') { this.update((rule) => { rule.stop_if_true = !!value; }); return; }
    unsupported(`FormatCondition.${name}`);
  }
}

class LookObj extends VbaObject {
  readonly vbaType: string;
  private owner: ConditionObj;
  private ctx: ExcelContext;
  constructor(owner: ConditionObj, ctx: ExcelContext, kind: 'interior' | 'font') {
    super();
    this.owner = owner;
    this.ctx = ctx;
    this.vbaType = kind === 'font' ? 'Font' : 'Interior';
  }
  get(name: string): Value { return unsupported(`чтение FormatCondition.${this.vbaType}.${name}`); }
  set(name: string, _args: Value[], value: Value): void {
    const font = this.vbaType === 'Font';
    if (name === 'color') { this.owner.put(font ? 'color' : 'fill', hexOfRgb(toNumber(value, this.ctx.locale))); return; }
    if (font && name === 'bold') { this.owner.put('b', !!value); return; }
    if (font && name === 'italic') { this.owner.put('i', !!value); return; }
    unsupported(`FormatCondition.${this.vbaType}.${name}`);
  }
}

export class FormatConditionsObj extends VbaObject {
  readonly vbaType = 'FormatConditions';
  private ctx: ExcelContext;
  private sheet: number;
  private area: Rect;
  constructor(ctx: ExcelContext, sheet: number, area: Rect) {
    super();
    this.ctx = ctx;
    this.sheet = sheet;
    this.area = area;
  }

  private own() {
    return this.ctx.model.getConditionalFormattingList(this.sheet).filter((v) => inside(v.range, this.area, this.ctx, this.sheet));
  }

  /** Как в VBA, новое правило получает низший приоритет. */
  private add(rule: CfRule): ConditionObj {
    const format = rule.type === 'ColorScale' || rule.type === 'DataBar' ? {} : { stop_if_true: false, format: { fill: null, font: {} } };
    this.ctx.model.addConditionalFormatting(this.sheet, address(this.area), { ...rule, ...format });
    const priority = Math.max(...this.ctx.model.getConditionalFormattingList(this.sheet).map((v) => v.priority));
    const condition = new ConditionObj(this.ctx, this.sheet, priority);
    condition.move(false);
    return condition;
  }

  get(name: string, args: Value[], named: Map<string, Value>): Value {
    const pick = (i: number, key: string): Value => args[i] ?? named.get(key);
    const num = (v: Value) => toNumber(v, this.ctx.locale);
    // Формулы макрос пишет по-английски, движок ждёт их на языке книги.
    const formula = (v: Value): string => {
      const text = toText(v, this.ctx.locale);
      if (typeof v === 'number') return text;
      return text.startsWith('=') ? this.ctx.formula(this.sheet, this.area.r1, this.area.c1, text, false) : `"${text.replace(/"/g, '""')}"`;
    };
    switch (name) {
      case '': case 'item': {
        const list = this.own().sort((a, b) => b.priority - a.priority);
        const view = list[num(args[0]) - 1];
        if (!view) throw new VbaError(9);
        return new ConditionObj(this.ctx, this.sheet, view.priority);
      }
      case 'count': return this.own().length;
      case 'delete': {
        // С конца: удаление сдвигает номера следующих правил.
        for (const v of this.own().sort((a, b) => b.index - a.index)) this.ctx.model.deleteConditionalFormatting(this.sheet, v.index);
        this.ctx.changed();
        return true;
      }
      case 'add': {
        const type = num(pick(0, 'type'));
        if (type === 2) return this.add({ type: 'Formula', formula: formula(pick(2, 'formula1')) });
        if (type === 10) return this.add({ type: 'Blanks' });
        if (type === 16) return this.add({ type: 'Errors' });
        if (type !== 1) return unsupported(`FormatConditions.Add Type:=${type}`);
        const op = OPERATORS[num(pick(1, 'operator'))] ?? unsupported('FormatConditions.Add без Operator');
        const two = op === 'Between' || op === 'NotBetween';
        return this.add({ type: 'CellIs', operator: op, formula: formula(pick(2, 'formula1')), formula2: two ? formula(pick(3, 'formula2')) : null });
      }
      case 'adduniquevalues': return this.add({ type: 'UniqueValues' });
      case 'addcolorscale': {
        const three = num(pick(0, 'colorscaletype') ?? 2) === 3;
        return this.add({
          type: 'ColorScale',
          thresholds: three
            ? [{ cfvo: 'Min', color: '#F8696B' }, { cfvo: { Percentile: 50 }, color: '#FFEB84' }, { cfvo: 'Max', color: '#63BE7B' }]
            : [{ cfvo: 'Min', color: '#FF7128' }, { cfvo: 'Max', color: '#FFEF9C' }],
        });
      }
      case 'adddatabar': return this.add({ type: 'DataBar', min: null, max: null, positive_color: '#638EC6', negative_color: '#FF0000', is_gradient: true, show_value: true });
      default: return unsupported(`FormatConditions.${name}`);
    }
  }
}
