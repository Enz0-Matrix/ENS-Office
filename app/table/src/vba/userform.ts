// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: объекты загруженной формы (UserForm) и её элементов для макроса. Без DOM: окно (`macro-form.ts`)
// читает отсюда состояние и передаёт ввод пользователя, обработчики выполняет исполнитель.

import type { FormControl, FormFont, UserForm } from './forms.ts';
import { NOTHING, VbaArray, VbaError, VbaObject, toBool, toNumber, toText, type Value } from './values.ts';

type Locale = { decimal: string };
/** Доступ формы к листу: `RowSource` и `ControlSource`. */
export interface FormSheets { read(ref: string): Value; write(ref: string, value: Value): void }
export interface FormEvent { control: string; event: string }

const WITH_VALUE = new Set(['TextBox', 'ComboBox', 'ListBox', 'CheckBox', 'OptionButton', 'ToggleButton', 'ScrollBar', 'SpinButton', 'MultiPage', 'TabStrip']);
const FLAGS = new Set(['CheckBox', 'OptionButton', 'ToggleButton']);
const NUMBERS = new Set(['ScrollBar', 'SpinButton', 'MultiPage', 'TabStrip']);
const LISTS = new Set(['ComboBox', 'ListBox']);

/** `#rrggbb` ↔ цвет VBA (BGR); системные цвета: `system:N` ↔ &H800000NN. */
export const vbaColor = (css: string | undefined, fallback: number): number => {
  if (!css) return (0x80000000 | fallback) | 0;
  if (css.startsWith('system:')) return (0x80000000 | Number(css.slice(7))) | 0;
  const n = parseInt(css.slice(1), 16);
  return ((n & 255) << 16) | (n & 0xff00) | (n >> 16);
};
export const cssColor = (value: number): string => (value >>> 24 === 0x80 ? `system:${value & 0xffff}`
  : `#${[value & 255, (value >> 8) & 255, (value >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('')}`);

const grid = (value: Value): string[][] => {
  const show = (v: Value) => (v === undefined || v === null ? '' : toText(v, { decimal: ',' }));
  if (!(value instanceof VbaArray)) return value === undefined ? [] : [[show(value)]];
  if (value.dims.length === 1) return value.data.map((v) => [show(v)]);
  const width = value.dims[1].high - value.dims[1].low + 1;
  return Array.from({ length: value.dims[0].high - value.dims[0].low + 1 }, (_, r) => value.data.slice(r * width, (r + 1) * width).map(show));
};

export class ControlObj extends VbaObject {
  readonly vbaType: string;
  readonly def: FormControl;
  readonly form: FormObj;
  readonly children: ControlObj[] = [];
  /** Изменяемое состояние, которое показывает окно. */
  caption: string;
  visible: boolean;
  enabled: boolean;
  locked: boolean;
  left: number; top: number; width: number; height: number;
  backColor?: string;
  foreColor?: string;
  tip: string;
  tag: string;
  text = '';
  passwordChar: string;
  /** Своя копия шрифта: код может менять его, не трогая описание формы. */
  font?: FormFont;
  borderColor?: string;
  border?: boolean;
  align?: 'left' | 'center' | 'right';
  transparent = false;
  checked = false;
  number = 0;
  min: number;
  max: number;
  items: string[][] = [];
  columnWidths: number[];
  selected = -1;
  /** Отмеченные строки списка с множественным выбором. */
  readonly marked = new Set<number>();

  constructor(form: FormObj, def: FormControl) {
    super();
    this.form = form;
    this.def = def;
    this.vbaType = def.type;
    this.caption = def.caption ?? '';
    this.visible = def.visible;
    this.enabled = def.enabled;
    this.locked = def.locked;
    ({ left: this.left, top: this.top, width: this.width, height: this.height } = def);
    this.backColor = def.backColor;
    this.foreColor = def.foreColor;
    this.tip = def.tip ?? '';
    this.tag = def.tag ?? '';
    this.columnWidths = def.columnWidths ?? [];
    this.passwordChar = def.passwordChar ?? '';
    this.font = def.font && { ...def.font };
    this.min = def.min ?? 0;
    this.max = def.max ?? 100;
    const v = def.value ?? '';
    if (FLAGS.has(def.type)) this.checked = v === '1';
    else if (NUMBERS.has(def.type)) this.number = Number(v) || 0;
    else this.text = v;
  }

  /** Значение свойства `Value`. */
  value(): Value {
    if (FLAGS.has(this.vbaType)) return this.checked;
    if (NUMBERS.has(this.vbaType)) return this.number;
    if (this.vbaType === 'ListBox') return this.selected < 0 ? null : this.items[this.selected]?.[0] ?? null;
    if (WITH_VALUE.has(this.vbaType)) return this.text;
    return this.caption;
  }

  /** Изменить значение (из кода или вводом). Изменение ставит в очередь события `Change` (и `Click`). */
  setValue(value: Value, loc: Locale): void {
    const before = this.snapshot();
    if (FLAGS.has(this.vbaType)) {
      this.checked = value === '' || value === null ? false : toBool(value, loc);
      if (this.checked && this.vbaType === 'OptionButton') this.form.uncheckGroup(this);
    } else if (NUMBERS.has(this.vbaType)) {
      this.number = Math.trunc(toNumber(value, loc));
      if (this.vbaType === 'SpinButton' || this.vbaType === 'ScrollBar') this.number = Math.min(Math.max(this.number, Math.min(this.min, this.max)), Math.max(this.min, this.max));
    } else if (WITH_VALUE.has(this.vbaType)) {
      const text = value === null || value === undefined ? '' : toText(value, loc);
      if (LISTS.has(this.vbaType)) this.selected = this.items.findIndex((row) => row[0] === text);
      this.text = this.def.maxLength ? text.slice(0, this.def.maxLength) : text;
    } else this.caption = value === null || value === undefined ? '' : toText(value, loc);
    this.changed(before);
  }

  select(index: number): void {
    if (index < -1 || index >= this.items.length) throw new VbaError(380, 'Недопустимое значение ListIndex');
    const before = this.snapshot();
    this.selected = index;
    this.text = index < 0 ? '' : this.items[index][0] ?? '';
    this.changed(before);
  }

  private queue(event: string): void { this.form.queue(this.def.name, event); }
  private snapshot(): string { return `${this.checked}|${this.number}|${this.text}|${this.selected}`; }
  private changed(before: string): void {
    if (before === this.snapshot() || !WITH_VALUE.has(this.vbaType)) return;
    this.form.queue(this.def.name, 'Change');
    if (this.vbaType === 'ListBox' || (FLAGS.has(this.vbaType) && (this.vbaType !== 'OptionButton' || this.checked))) this.form.queue(this.def.name, 'Click');
    if (this.def.controlSource) this.form.sheets.write(this.def.controlSource, this.value());
  }

  get(name: string, args: Value[], named: Map<string, Value>): Value {
    const loc = this.form.locale;
    const int = (i: number) => Math.trunc(toNumber(args[i], loc));
    switch (name) {
      case '': return args.length && this.children.length ? this.child(args[0]) : this.value();
      case 'value': return this.value();
      case 'text': return LISTS.has(this.vbaType) && this.vbaType === 'ListBox' ? String(this.value() ?? '') : this.text;
      case 'caption': return this.caption;
      case 'name': return this.def.name;
      case 'visible': return this.visible;
      case 'enabled': return this.enabled;
      case 'locked': return this.locked;
      case 'left': return this.left;
      case 'top': return this.top;
      case 'width': return this.width;
      case 'height': return this.height;
      case 'tag': return this.tag;
      case 'controltiptext': return this.tip;
      case 'bordercolor': return vbaColor(this.borderColor, 6);
      case 'borderstyle': return this.border ? 1 : 0;
      case 'backcolor': return vbaColor(this.backColor, 15);
      case 'forecolor': return vbaColor(this.foreColor, 18);
      case 'min': return this.min;
      case 'max': return this.max;
      case 'tabindex': return this.def.tabIndex;
      case 'passwordchar': return this.passwordChar;
      case 'listindex': return this.selected;
      case 'listcount': return this.items.length;
      case 'columncount': return this.def.columnCount ?? 1;
      case 'selstart': return this.text.length;
      case 'sellength': return 0;
      case 'list': return args.length ? this.items[int(0)]?.[args.length > 1 ? int(1) : 0] ?? '' : this.table();
      case 'column': return args.length > 1 ? this.items[int(1)]?.[int(0)] ?? '' : this.items[this.selected]?.[int(0)] ?? null;
      case 'selected': return this.def.multiSelect ? this.marked.has(int(0)) : int(0) === this.selected;
      case 'additem': {
        const at = args.length > 1 || named.has('varindex') ? Math.trunc(toNumber(args[1] ?? named.get('varindex'), loc)) : this.items.length;
        const item = args[0] ?? named.get('pvargitem');
        this.items.splice(at, 0, [item === undefined ? '' : toText(item, loc)]);
        return undefined;
      }
      case 'removeitem': {
        const at = int(0);
        if (at < 0 || at >= this.items.length) throw new VbaError(5);
        this.items.splice(at, 1);
        if (this.selected === at) this.selected = -1; else if (this.selected > at) this.selected--;
        return undefined;
      }
      case 'clear': this.items = []; this.selected = -1; if (this.vbaType === 'ListBox') this.text = ''; return undefined;
      case 'setfocus': this.form.focus = this.def.name; return undefined;
      case 'dropdown': case 'repaint': return undefined;
      case 'controls': case 'pages': return args.length ? this.child(args[0]) : new CollectionView(this.children);
      case 'selecteditem': return this.children[this.number] ?? NOTHING;
      case 'font': return new FontStub(this);
      default: {
        const found = this.children.find((c) => c.def.name.toLowerCase() === name);
        if (found) return found;
        throw new VbaError(438, `Пока не поддерживается: ${this.vbaType}.${name}`);
      }
    }
  }

  private table(): Value {
    if (!this.items.length) return null;
    const width = Math.max(...this.items.map((r) => r.length));
    const a = new VbaArray([{ low: 0, high: this.items.length - 1 }, { low: 0, high: width - 1 }]);
    a.data = this.items.flatMap((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
    return a;
  }

  private child(key: Value): ControlObj {
    const found = typeof key === 'string' ? this.children.find((c) => c.def.name.toLowerCase() === key.toLowerCase())
      : this.children[Math.trunc(toNumber(key, this.form.locale))];
    if (!found) throw new VbaError(9);
    return found;
  }

  set(name: string, args: Value[], value: Value): void {
    const loc = this.form.locale;
    const num = () => toNumber(value, loc);
    const str = () => (value === null || value === undefined ? '' : toText(value, loc));
    switch (name) {
      case '': case 'value': this.setValue(value, loc); return;
      case 'text': this.setValue(value, loc); return;
      case 'caption': this.caption = str(); return;
      case 'visible': this.visible = toBool(value, loc); return;
      case 'enabled': this.enabled = toBool(value, loc); return;
      case 'locked': this.locked = toBool(value, loc); return;
      case 'left': this.left = num(); return;
      case 'top': this.top = num(); return;
      case 'width': this.width = num(); return;
      case 'height': this.height = num(); return;
      case 'tag': this.tag = str(); return;
      case 'controltiptext': this.tip = str(); return;
      case 'backcolor': this.backColor = cssColor(num()); return;
      case 'forecolor': this.foreColor = cssColor(num()); return;
      case 'min': this.min = Math.trunc(num()); return;
      case 'max': this.max = Math.trunc(num()); return;
      case 'passwordchar': this.passwordChar = str(); return;
      case 'selected': {
        const i = Math.trunc(toNumber(args[0], loc));
        if (!(i >= 0 && i < this.items.length)) throw new VbaError(380, 'Нет такой строки списка');
        const on = toBool(value, loc);
        if (!this.def.multiSelect) { if (on) this.select(i); else if (this.selected === i) this.select(-1); return; }
        if (on) this.marked.add(i); else this.marked.delete(i);
        this.queue('Change');
        return;
      }
      case 'listindex': this.select(Math.trunc(num())); return;
      case 'list':
        if (args.length) { const r = Math.trunc(toNumber(args[0], loc)); const c = args.length > 1 ? Math.trunc(toNumber(args[1], loc)) : 0; if (!this.items[r]) throw new VbaError(381, 'Нет такой строки списка'); this.items[r][c] = str(); } else { this.items = grid(value); this.selected = -1; }
        return;
      case 'rowsource': this.items = str() ? grid(this.form.sheets.read(str())) : []; this.selected = -1; return;
      // `Column(столбец, строка) = значение`, `List` в повёрнутом виде.
      case 'column': {
        const c = Math.trunc(toNumber(args[0], loc));
        const r = args.length > 1 ? Math.trunc(toNumber(args[1], loc)) : Math.max(0, this.selected);
        if (!this.items[r] || c < 0 || c > 1000) throw new VbaError(381, 'Нет такой ячейки списка');
        this.items[r][c] = str();
        return;
      }
      case 'bordercolor': this.borderColor = cssColor(num()); this.border = true; return;
      case 'borderstyle': this.border = num() !== 0; return;
      case 'backstyle': this.transparent = num() === 0; return;
      case 'textalign': this.align = num() === 2 ? 'center' : num() === 3 ? 'right' : 'left'; return;
      // Оформление, которого окно не показывает: принимается без действия.
      case 'columnwidths': this.columnWidths = str().split(';').map((w) => (w.trim() === '' ? -1 : parseFloat(w.replace(',', '.')))); return;
      case 'selstart': case 'sellength': case 'columncount': case 'specialeffect': case 'mousepointer': case 'wordwrap': case 'autosize': case 'tabstop': case 'takefocusonclick': return;
      default: super.set(name, args, value);
    }
  }

  iterate(): Value[] { return this.children; }
}

/** `Font.Bold = True` у элемента: пока только жирный и размер. */
class FontStub extends VbaObject {
  readonly vbaType = 'Font';
  private owner: ControlObj;
  constructor(owner: ControlObj) { super(); this.owner = owner; }
  private font() { return (this.owner.font ??= { name: 'Tahoma', size: 8, bold: false, italic: false, underline: false, strike: false }); }
  get(name: string): Value {
    const f = this.font();
    if (name === 'bold') return f.bold;
    if (name === 'size') return f.size;
    if (name === 'name') return f.name;
    if (name === 'italic') return f.italic;
    throw new VbaError(438, `Пока не поддерживается: Font.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    const f = this.font();
    if (name === 'bold') f.bold = toBool(value, this.owner.form.locale);
    else if (name === 'italic') f.italic = toBool(value, this.owner.form.locale);
    else if (name === 'size') f.size = toNumber(value, this.owner.form.locale);
    else if (name === 'name') f.name = toText(value, this.owner.form.locale);
    else super.set(name, [], value);
  }
}

/** `Controls`: по имени, номеру и в `For Each`. */
class CollectionView extends VbaObject {
  readonly vbaType = 'Controls';
  private list: ControlObj[];
  constructor(list: ControlObj[]) { super(); this.list = list; }
  get(name: string, args: Value[]): Value {
    if (name === 'count') return this.list.length;
    if ((name === '' || name === 'item') && args.length) {
      const key = args[0];
      const found = typeof key === 'string' ? this.list.find((c) => c.def.name.toLowerCase() === key.toLowerCase()) : this.list[Math.trunc(Number(key))];
      if (!found) throw new VbaError(9, `Нет элемента «${String(key)}»`);
      return found;
    }
    throw new VbaError(438, `Пока не поддерживается: Controls.${name}`);
  }
  iterate(): Value[] { return this.list; }
}

export class FormObj extends VbaObject {
  readonly vbaType: string;
  readonly def: UserForm;
  readonly locale: Locale;
  readonly sheets: FormSheets;
  /** Все элементы, включая вложенные, по имени строчными. */
  readonly byName = new Map<string, ControlObj>();
  readonly controls: ControlObj[] = [];
  caption: string;
  width: number;
  height: number;
  backColor?: string;
  tag = '';
  visible = false;
  loaded = true;
  focus = '';
  /** События, вызванные изменениями значений, ждут выполнения после текущего оператора. */
  readonly pending: FormEvent[] = [];

  constructor(def: UserForm, locale: Locale, sheets: FormSheets) {
    super();
    this.def = def;
    this.vbaType = def.name;
    this.locale = locale;
    this.sheets = sheets;
    this.caption = def.caption;
    this.width = def.width;
    this.height = def.height;
    this.backColor = def.backColor;
    const build = (defs: FormControl[], parent: ControlObj[]) => {
      for (const d of defs) {
        const c = new ControlObj(this, d);
        parent.push(c);
        this.byName.set(d.name.toLowerCase(), c);
        if (d.children) build(d.children, c.children);
      }
    };
    const top: ControlObj[] = [];
    build(def.controls, top);
    this.controls.push(...top);
    // RowSource и ControlSource читаются при загрузке.
    for (const c of this.byName.values()) {
      if (c.def.rowSource) c.items = grid(sheets.read(c.def.rowSource));
      if (c.def.controlSource) { c.setValue(sheets.read(c.def.controlSource), locale); }
    }
    this.pending.length = 0;
  }

  queue(control: string, event: string): void { if (this.loaded && this.pending.length < 1000) this.pending.push({ control, event }); }

  uncheckGroup(chosen: ControlObj): void {
    const group = (c: ControlObj) => c.def.group || null;
    const siblings = (list: ControlObj[]): ControlObj[] => (list.includes(chosen) ? list : list.flatMap((c) => siblings(c.children)));
    const pool = group(chosen) ? [...this.byName.values()].filter((c) => group(c) === group(chosen)) : siblings(this.controls);
    for (const c of pool) if (c !== chosen && c.vbaType === 'OptionButton') c.checked = false;
  }

  /** Есть ли у формы такое свойство или элемент (имя без указания формы в её коде). */
  has(name: string): boolean {
    return this.byName.has(name) || ['caption', 'width', 'height', 'controls', 'hide', 'visible', 'backcolor', 'tag', 'repaint', 'name', 'startupposition', 'left', 'top'].includes(name);
  }

  get(name: string, args: Value[]): Value {
    const control = this.byName.get(name);
    if (control) return args.length ? control.get('', args, new Map()) : control;
    switch (name) {
      case 'caption': return this.caption;
      case 'name': return this.def.name;
      case 'width': return this.width;
      case 'height': return this.height;
      case 'left': case 'top': return 0;
      case 'visible': return this.visible;
      case 'tag': return this.tag;
      case 'backcolor': return vbaColor(this.backColor, 15);
      case 'controls': {
        const all = new CollectionView([...this.byName.values()]);
        return args.length ? all.get('item', args) : all;
      }
      case 'hide': this.visible = false; return undefined;
      case 'repaint': case 'setfocus': return undefined;
      case '': if (args.length) return this.get('controls', args);
    }
    throw new VbaError(438, `Пока не поддерживается: ${this.def.name}.${name}`);
  }

  set(name: string, args: Value[], value: Value): void {
    const control = this.byName.get(name);
    if (control) { control.set('', args, value); return; }
    switch (name) {
      case 'caption': this.caption = toText(value, this.locale); return;
      case 'width': this.width = toNumber(value, this.locale); return;
      case 'height': this.height = toNumber(value, this.locale); return;
      case 'tag': this.tag = toText(value, this.locale); return;
      case 'backcolor': this.backColor = cssColor(toNumber(value, this.locale)); return;
      case 'left': case 'top': case 'startupposition': return;
      default: super.set(name, args, value);
    }
  }
}
