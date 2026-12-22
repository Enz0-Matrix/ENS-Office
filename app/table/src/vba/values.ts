// SPDX-License-Identifier: AGPL-3.0-or-later
// Значения VBA и правила приведения типов (ADR-039, этап 2.2).
// Empty это undefined, Null это null, числа и строки обычные, дата — VbaDate, массив — VbaArray.

/** Ошибка выполнения VBA: номер как в VBA (11 деление на ноль, 13 несовпадение типов и т. п.). */
export class VbaError extends Error {
  number: number;
  line = 0;
  constructor(number: number, message?: string) {
    super(message ?? DEFAULT_MESSAGES[number] ?? `Ошибка ${number}`);
    this.name = 'VbaError';
    this.number = number;
  }
}

export const DEFAULT_MESSAGES: Record<number, string> = {
  5: 'Недопустимый вызов или аргумент процедуры',
  6: 'Переполнение',
  7: 'Не хватает памяти',
  9: 'Индекс вне допустимого диапазона',
  10: 'Массив зафиксирован или временно заблокирован',
  11: 'Деление на ноль',
  13: 'Несовпадение типов',
  28: 'Переполнение стека',
  91: 'Не задана объектная переменная',
  94: 'Недопустимое использование Null',
  424: 'Требуется объект',
  429: 'Нельзя создать объект',
  438: 'Объект не поддерживает это свойство или метод',
  449: 'Аргумент обязателен',
  450: 'Неверное число аргументов',
  457: 'Такой ключ уже есть в коллекции',
  1004: 'Ошибка приложения или объекта',
};

export class VbaDate {
  /** Дни от 30.12.1899, дробная часть — время (как в Excel и VBA). */
  serial: number;
  constructor(serial: number) { this.serial = serial; }
}

export const NOTHING: { readonly vbaType: 'Nothing' } = Object.freeze({ vbaType: 'Nothing' as const });

/** Объект, который видит макрос: объектная модель книги (этап 2.3), Collection, Dictionary, Err. */
export abstract class VbaObject {
  abstract readonly vbaType: string;
  /** Чтение свойства или вызов метода. `name` в нижнем регистре; пустое имя — свойство по умолчанию. */
  abstract get(name: string, args: Value[], named: Map<string, Value>): Value;
  set(name: string, _args: Value[], _value: Value): void { throw new VbaError(438, `Нельзя изменить свойство «${name}» объекта ${this.vbaType}`); }
  /** Элементы для For Each. */
  iterate(): Value[] { throw new VbaError(438, `По объекту ${this.vbaType} нельзя пройти циклом For Each`); }
}

export class VbaArray {
  dims: { low: number; high: number }[];
  data: Value[];
  elementType: string;
  dynamic: boolean;
  constructor(dims: { low: number; high: number }[], elementType = 'variant', dynamic = false) {
    this.dims = dims;
    this.elementType = elementType;
    this.dynamic = dynamic;
    const n = dims.length ? dims.reduce((p, d) => p * Math.max(0, d.high - d.low + 1), 1) : 0;
    if (n > MAX_ARRAY) throw new VbaError(7, 'Массив слишком велик');
    this.data = new Array<Value>(n).fill(defaultFor(elementType));
  }
  offset(index: number[]): number {
    if (index.length !== this.dims.length) throw new VbaError(9);
    let pos = 0;
    for (let i = 0; i < index.length; i++) {
      const d = this.dims[i];
      const k = index[i];
      if (k < d.low || k > d.high) throw new VbaError(9);
      pos = pos * (d.high - d.low + 1) + (k - d.low);
    }
    return pos;
  }
  clone(): VbaArray {
    const a = new VbaArray([], this.elementType, this.dynamic);
    a.dims = this.dims.map((d) => ({ ...d }));
    a.data = this.data.slice();
    return a;
  }
}

export const MAX_ARRAY = 5_000_000;
export const MAX_STRING = 20_000_000;

export type Value = undefined | null | number | string | boolean | VbaDate | VbaArray | VbaObject | typeof NOTHING;

export interface Locale { decimal: string; }

export function defaultFor(type: string): Value {
  switch (type.toLowerCase()) {
    case 'string': return '';
    case 'integer': case 'long': case 'single': case 'double': case 'currency': case 'byte': case 'longlong': case 'longptr': return 0;
    case 'boolean': return false;
    case 'date': return new VbaDate(0);
    case 'variant': return undefined;
    default: return NOTHING;
  }
}

/** Банковское округление, как CInt и CLng в VBA. */
export function roundHalfEven(x: number, digits = 0): number {
  const p = 10 ** digits;
  const v = x * p;
  const f = Math.floor(v);
  const diff = v - f;
  const eps = Math.abs(v) * 1e-12 + 1e-9;
  if (Math.abs(diff - 0.5) <= eps) return (f % 2 === 0 ? f : f + 1) / p;
  return Math.round(v) / p;
}

export function parseNumber(text: string, loc: Locale): number | null {
  let s = text.trim();
  if (!s) return null;
  if (/^&h[0-9a-f]+$/i.test(s)) return parseInt(s.slice(2), 16);
  if (loc.decimal !== '.') {
    s = s.replace(/[\s\u00a0]/g, '').replace(loc.decimal, '.');
  }
  return /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s) ? Number(s) : null;
}

export function toNumber(v: Value, loc: Locale): number {
  if (typeof v === 'number') return v;
  if (v === undefined) return 0;
  if (v === null) throw new VbaError(94);
  if (typeof v === 'boolean') return v ? -1 : 0;
  if (v instanceof VbaDate) return v.serial;
  if (typeof v === 'string') {
    const n = parseNumber(v, loc);
    if (n !== null) return n;
    const d = parseDate(v);
    if (d !== null) return d;
  }
  if (v instanceof VbaObject) return toNumber(v.get('', [], new Map()), loc);
  throw new VbaError(13);
}

export function numberToString(n: number, loc: Locale): string {
  if (!Number.isFinite(n)) throw new VbaError(6);
  let s = Number(n.toPrecision(15)).toString();
  s = s.replace('e', 'E').replace(/E(?=\d)/, 'E+');
  return loc.decimal === '.' ? s : s.replace('.', loc.decimal);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const EPOCH = Date.UTC(1899, 11, 30);

export function serialToParts(serial: number) {
  const ms = EPOCH + Math.round(serial * 86_400_000);
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), n: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay() };
}

export function partsToSerial(y: number, m: number, d: number, h = 0, n = 0, s = 0): number {
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  dt.setUTCHours(h, n, s, 0);
  return (dt.getTime() - EPOCH) / 86_400_000;
}

/** Дата из текста: дд.мм.гггг, гггг-мм-дд, м/д/гггг, с временем. */
export function parseDate(text: string): number | null {
  const s = text.trim();
  let m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:\s+(\d{1,2}):(\d\d)(?::(\d\d))?)?$/.exec(s);
  let y: number, mo: number, d: number;
  if (m) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[\sT]+(\d{1,2}):(\d\d)(?::(\d\d))?)?$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d\d)(?::(\d\d))?(?:\s*([AP]M))?)?$/i.exec(s))) { mo = +m[1]; d = +m[2]; y = +m[3]; }
  else if ((m = /^(\d{1,2}):(\d\d)(?::(\d\d))?(?:\s*([AP]M))?$/i.exec(s))) {
    let h = +m[1];
    if (m[4]) h = (h % 12) + (m[4].toUpperCase() === 'PM' ? 12 : 0);
    return h > 23 || +m[2] > 59 ? null : (h * 3600 + +m[2] * 60 + +(m[3] ?? 0)) / 86400;
  } else return null;
  if (y < 100) y += y < 30 ? 2000 : 1900;
  let h = +(m[4] ?? 0);
  if (m[7]) h = (h % 12) + (m[7].toUpperCase() === 'PM' ? 12 : 0);
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23) return null;
  return partsToSerial(y, mo, d, h, +(m[5] ?? 0), +(m[6] ?? 0));
}

export function dateToString(serial: number): string {
  const p = serialToParts(serial);
  const date = `${pad(p.d)}.${pad(p.m)}.${p.y}`;
  const time = `${p.h}:${pad(p.n)}:${pad(p.s)}`;
  if (Math.abs(serial) < 1) return time;
  return Number.isInteger(serial) ? date : `${date} ${time}`;
}

export function toText(v: Value, loc: Locale): string {
  if (typeof v === 'string') return v;
  if (v === undefined) return '';
  if (v === null) throw new VbaError(94);
  if (typeof v === 'number') return numberToString(v, loc);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v instanceof VbaDate) return dateToString(v.serial);
  if (v instanceof VbaObject) return toText(v.get('', [], new Map()), loc);
  throw new VbaError(13);
}

export function toBool(v: Value, loc: Locale): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const l = v.trim().toLowerCase();
    if (l === 'true') return true;
    if (l === 'false') return false;
  }
  return toNumber(v, loc) !== 0;
}

const RANGES: Record<string, [number, number]> = { byte: [0, 255], integer: [-32768, 32767], long: [-2147483648, 2147483647] };

/** Привести значение к объявленному типу переменной (присваивание). */
export function coerce(v: Value, type: string, loc: Locale): Value {
  const t = type.toLowerCase();
  switch (t) {
    case 'variant': return v instanceof VbaArray ? v.clone() : v;
    case 'string': return toText(v, loc);
    case 'byte': case 'integer': case 'long': {
      const n = roundHalfEven(toNumber(v, loc));
      const [lo, hi] = RANGES[t];
      if (n < lo || n > hi) throw new VbaError(6);
      return n;
    }
    case 'longlong': case 'longptr': return roundHalfEven(toNumber(v, loc));
    case 'single': return Math.fround(toNumber(v, loc));
    case 'double': return toNumber(v, loc);
    case 'currency': return roundHalfEven(toNumber(v, loc), 4);
    case 'boolean': return toBool(v, loc);
    case 'date': {
      if (v instanceof VbaDate) return v;
      if (typeof v === 'string') {
        const d = parseDate(v);
        if (d !== null) return new VbaDate(d);
      }
      return new VbaDate(toNumber(v, loc));
    }
    default:
      if (v === NOTHING || v instanceof VbaObject) return v;
      throw new VbaError(424);
  }
}

export function typeName(v: Value): string {
  if (v === undefined) return 'Empty';
  if (v === null) return 'Null';
  if (v === NOTHING) return 'Nothing';
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= 2147483647 ? (Math.abs(v) <= 32767 ? 'Integer' : 'Long') : 'Double';
  if (typeof v === 'string') return 'String';
  if (typeof v === 'boolean') return 'Boolean';
  if (v instanceof VbaDate) return 'Date';
  if (v instanceof VbaArray) return 'Variant()';
  return (v as VbaObject).vbaType;
}

/** Значение пользовательского типа. Присваивание копирует его целиком. */
export class UdtObj extends VbaObject {
  readonly vbaType: string;
  readonly fields: Map<string, { v: Value; type: string }>;
  private loc: Locale;
  constructor(type: string, fields: Map<string, { v: Value; type: string }>, loc: Locale) { super(); this.vbaType = type; this.fields = fields; this.loc = loc; }
  private field(name: string) {
    const f = this.fields.get(name);
    if (!f) throw new VbaError(438, `В типе ${this.vbaType} нет поля «${name}»`);
    return f;
  }
  get(name: string, args: Value[]): Value {
    const v = this.field(name).v;
    if (!args.length) return v;
    if (v instanceof VbaArray) return v.data[v.offset(args.map((x) => Math.trunc(Number(x))))];
    throw new VbaError(13);
  }
  set(name: string, args: Value[], value: Value): void {
    const f = this.field(name);
    if (args.length && f.v instanceof VbaArray) { f.v.data[f.v.offset(args.map((x) => Math.trunc(Number(x))))] = coerce(value, f.v.elementType, this.loc); return; }
    f.v = value instanceof UdtObj ? value.copy() : coerce(value, f.type, this.loc);
  }
  copy(): UdtObj {
    const one = (v: Value): Value => (v instanceof UdtObj ? v.copy() : v instanceof VbaArray ? v.clone() : v);
    return new UdtObj(this.vbaType, new Map([...this.fields].map(([k, f]) => [k, { v: one(f.v), type: f.type }])), this.loc);
  }
}
