// SPDX-License-Identifier: AGPL-3.0-or-later
// Встроенные функции и константы языка VBA (ADR-039, этап 2.2). Функций, выходящих за пределы книги
// (файлы, процессы, сеть, COM), здесь нет: вызов даёт понятную ошибку.
import {
  VbaArray, VbaDate, VbaError, VbaObject, NOTHING, MAX_STRING, coerce, dateToString, defaultFor, parseDate, parseNumber, partsToSerial,
  roundHalfEven, serialToParts, toBool, toNumber, toText, typeName, type Locale, type Value,
} from './values.ts';
import { deref, compare } from './ops.ts';
import { listArray } from './objects.ts';

export interface Env { locale: Locale; now(): number; textCompare: boolean; random: { seed: number } }

export const CONSTANTS: Record<string, Value> = {
  vbcrlf: '\r\n', vbcr: '\r', vblf: '\n', vbnewline: '\n', vbtab: '\t', vbnullstring: '', vbnullchar: '\0',
  vbokonly: 0, vbokcancel: 1, vbabortretryignore: 2, vbyesnocancel: 3, vbyesno: 4, vbretrycancel: 5,
  vbcritical: 16, vbquestion: 32, vbexclamation: 48, vbinformation: 64,
  vbdefaultbutton1: 0, vbdefaultbutton2: 256, vbok: 1, vbcancel: 2, vbabort: 3, vbretry: 4, vbignore: 5, vbyes: 6, vbno: 7,
  vbblack: 0, vbred: 255, vbgreen: 65280, vbyellow: 65535, vbblue: 16711680, vbmagenta: 16711935, vbcyan: 16776960, vbwhite: 16777215,
  vbbinarycompare: 0, vbtextcompare: 1, vbsunday: 1, vbmonday: 2,
  vbuppercase: 1, vblowercase: 2, vbpropercase: 3,
  vbdirectory: 16, vbnormal: 0, vbhidden: 2,
  vbinteger: 2, vblong: 3, vbsingle: 4, vbdouble: 5, vbdate: 7, vbstring: 8, vbboolean: 11, vbvariant: 12, vbempty: 0, vbnull: 1,
  vbobject: 9, vbarray: 8192,
};

/** Внешние операции: пока всегда запрещены, этап 2.6 добавит разрешения для файлов. */
export const FORBIDDEN = new Set(['shell', 'environ', 'kill', 'dir', 'mkdir', 'rmdir', 'filecopy', 'getattr', 'setattr', 'filelen', 'freefile', 'sendkeys', 'getobject', 'getsetting', 'savesetting', 'deletesetting', 'curdir', 'chdir']);

type Fn = (a: Value[], env: Env) => Value;
const n = (v: Value, e: Env) => toNumber(deref(v), e.locale);
const s = (v: Value, e: Env) => (deref(v) === null ? '' : toText(deref(v), e.locale));
const need = (a: Value[], count: number) => { if (a.length < count) throw new VbaError(449); };
const int = (v: Value, e: Env) => roundHalfEven(n(v, e));
const serialOf = (v: Value, e: Env): number => {
  const d = deref(v);
  if (d instanceof VbaDate) return d.serial;
  if (typeof d === 'string') { const p = parseDate(d); if (p !== null) return p; }
  return n(d, e);
};
const part = (v: Value, e: Env) => serialToParts(serialOf(v, e));
const str = (text: string): string => { if (text.length > MAX_STRING) throw new VbaError(14, 'Строка слишком длинна'); return text; };
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const WEEKDAYS = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

const intervalAdd = (interval: string, num: number, serial: number): number => {
  const p = serialToParts(serial);
  const frac = serial - Math.floor(serial);
  const months = (k: number) => {
    const total = (p.y * 12 + (p.m - 1)) + k;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return partsToSerial(y, m, Math.min(p.d, last)) + frac;
  };
  switch (interval) {
    case 'yyyy': return months(num * 12);
    case 'q': return months(num * 3);
    case 'm': return months(num);
    case 'y': case 'd': case 'w': return serial + num;
    case 'ww': return serial + num * 7;
    case 'h': return serial + num / 24;
    case 'n': return serial + num / 1440;
    case 's': return serial + num / 86400;
    default: throw new VbaError(5);
  }
};

const dateDiff = (interval: string, a: number, b: number): number => {
  const x = serialToParts(a);
  const y = serialToParts(b);
  switch (interval) {
    case 'yyyy': return y.y - x.y;
    case 'q': return (y.y * 4 + Math.floor((y.m - 1) / 3)) - (x.y * 4 + Math.floor((x.m - 1) / 3));
    case 'm': return (y.y * 12 + y.m) - (x.y * 12 + x.m);
    case 'y': case 'd': return Math.floor(b) - Math.floor(a);
    case 'w': return Math.trunc((Math.floor(b) - Math.floor(a)) / 7);
    case 'ww': return Math.floor((Math.floor(b) - x.wd) / 7) - Math.floor((Math.floor(a) - x.wd) / 7);
    case 'h': return Math.trunc(Math.round((b - a) * 86400) / 3600);
    case 'n': return Math.trunc(Math.round((b - a) * 86400) / 60);
    case 's': return Math.round((b - a) * 86400);
    default: throw new VbaError(5);
  }
};

/** Format(значение, формат): даты, числа и несколько именованных форматов. */
export function formatValue(v: Value, fmt: string, loc: Locale): string {
  if (v === null) return '';
  if (!fmt) return toText(v, loc);
  const named: Record<string, string> = {
    'general number': '', fixed: '0.00', standard: '#,##0.00', percent: '0.00%', 'short date': 'dd.mm.yyyy', 'long date': 'd mmmm yyyy',
    'short time': 'hh:nn', 'long time': 'hh:nn:ss', 'general date': '',
  };
  const lower = fmt.toLowerCase();
  if (lower in named) { if (!named[lower]) return toText(v, loc); fmt = named[lower]; }
  const isDateFmt = /[dyhns]|m(?!.*[0#])/i.test(fmt.replace(/"[^"]*"|\\./g, ''));
  if (isDateFmt) {
    const d = v instanceof VbaDate ? v.serial : typeof v === 'string' && parseDate(v) !== null ? parseDate(v)! : toNumber(v, loc);
    const p = serialToParts(d);
    const ampm = /am\/pm/i.test(fmt);
    let afterHour = false;
    return fmt.replace(/"([^"]*)"|\\(.)|am\/pm|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|nn|n|ss|s|[\s\S]/gi, (tok, quoted, esc) => {
      if (quoted !== undefined) return quoted;
      if (esc !== undefined) return esc;
      const t = tok.toLowerCase();
      const h = ampm ? p.h % 12 || 12 : p.h;
      const was = afterHour;
      if (t[0] === 'h') afterHour = true; else if (/^[dynms]/.test(t)) afterHour = false;
      const two = (x: number) => String(x).padStart(2, '0');
      switch (t) {
        case 'yyyy': return String(p.y);
        case 'yy': return two(p.y % 100);
        case 'mmmm': return /d/i.test(fmt.replace(/dddd|ddd/gi, '')) ? GENITIVE[p.m - 1] : MONTHS[p.m - 1];
        case 'mmm': return MONTHS[p.m - 1].slice(0, 3).toLowerCase();
        case 'mm': return two(was ? p.n : p.m);
        case 'm': return String(was ? p.n : p.m);
        case 'dddd': return WEEKDAYS[p.wd];
        case 'ddd': return WEEKDAYS[p.wd].slice(0, 2);
        case 'dd': return two(p.d);
        case 'd': return String(p.d);
        case 'hh': return two(h);
        case 'h': return String(h);
        case 'nn': return two(p.n);
        case 'n': return String(p.n);
        case 'ss': return two(p.s);
        case 's': return String(p.s);
        case 'am/pm': return p.h < 12 ? 'AM' : 'PM';
        default: return tok;
      }
    });
  }
  if (!/[0#]/.test(fmt)) return fmt.replace(/@/, toText(v, loc));
  const num = toNumber(v, loc);
  const sections = fmt.split(';');
  let section = sections[0];
  let value = num;
  if (num < 0 && sections[1] !== undefined) { section = sections[1]; value = -num; }
  else if (num === 0 && sections[2] !== undefined) section = sections[2];
  const percent = section.includes('%');
  if (percent) value *= 100;
  const m = /[#0][#0,]*(\.[0#]*)?|\.[0#]+/.exec(section);
  if (!m) return section.replace(/"/g, '');
  const body = m[0];
  const [intFmt, decFmt = ''] = body.split('.');
  const places = decFmt.length;
  const rounded = Math.abs(roundHalfAway(value, places)).toFixed(places);
  let [ip, dp = ''] = rounded.split('.');
  const minInt = (intFmt.match(/0/g) ?? []).length;
  if (ip === '0' && minInt === 0) ip = '';
  ip = ip.padStart(minInt, '0');
  if (intFmt.includes(',')) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, loc.decimal === ',' ? '\u00a0' : ',');
  const required = (decFmt.match(/0/g) ?? []).length;
  while (dp.length > required && dp.endsWith('0')) dp = dp.slice(0, -1);
  const out = ip + (dp ? loc.decimal + dp : '');
  const prefix = section.slice(0, m.index).replace(/"/g, '');
  const suffix = section.slice(m.index + body.length).replace(/"/g, '');
  const sign = value < 0 && /[1-9]/.test(rounded) && section === sections[0] ? '-' : '';
  return sign + prefix + out + suffix;
}

const roundHalfAway = (x: number, places: number): number => {
  const p = 10 ** places;
  return Math.sign(x) * Math.round(Math.abs(x) * p + 1e-9) / p;
};

const isArray = (v: Value): VbaArray => { if (!(v instanceof VbaArray)) throw new VbaError(13); return v; };
const bound = (a: Value[], e: Env, upper: boolean) => {
  const arr = isArray(a[0]);
  const d = arr.dims[(a.length > 1 ? int(a[1], e) : 1) - 1];
  if (!d) throw new VbaError(9);
  return upper ? d.high : d.low;
};
const trimSpaces = (t: string, left: boolean, right: boolean) => t.replace(left ? /^ +/ : /(?!)/, '').replace(right ? / +$/ : /(?!)/, '');
const find = (hay: string, needle: string, from: number, text: boolean, last = false) => {
  const h = text ? hay.toLowerCase() : hay;
  const nd = text ? needle.toLowerCase() : needle;
  return (last ? h.lastIndexOf(nd, from) : h.indexOf(nd, from)) + 1;
};

export const FUNCTIONS: Record<string, Fn> = {
  len: (a, e) => (deref(a[0]) === null ? null : s(a[0], e).length),
  left: (a, e) => { need(a, 2); const k = int(a[1], e); if (k < 0) throw new VbaError(5); return s(a[0], e).slice(0, k); },
  right: (a, e) => { need(a, 2); const k = int(a[1], e); if (k < 0) throw new VbaError(5); const t = s(a[0], e); return k === 0 ? '' : t.slice(-k); },
  mid: (a, e) => { need(a, 2); const t = s(a[0], e); const st = int(a[1], e); if (st < 1) throw new VbaError(5); const k = a.length > 2 ? int(a[2], e) : t.length; if (k < 0) throw new VbaError(5); return t.slice(st - 1, st - 1 + k); },
  instr: (a, e) => {
    // InStr([start,] string1, string2 [, compare])
    const hasStart = a.length > 3 || (a.length === 3 && typeof deref(a[0]) === 'number');
    const st = hasStart ? int(a[0], e) : 1;
    const [x, y, mode] = hasStart ? a.slice(1) : a;
    const text = mode === undefined ? e.textCompare : int(mode, e) === 1;
    const hay = s(x, e);
    const needle = s(y, e);
    if (st < 1) throw new VbaError(5);
    if (!hay || st > hay.length) return 0;
    if (!needle) return st;
    return find(hay, needle, st - 1, text);
  },
  instrrev: (a, e) => { const hay = s(a[0], e); const needle = s(a[1], e); const st = a.length > 2 ? int(a[2], e) : -1; const text = a.length > 3 ? int(a[3], e) === 1 : e.textCompare; return !hay || !needle ? 0 : find(hay, needle, st < 0 ? hay.length : st - needle.length, text, true); },
  replace: (a, e) => {
    need(a, 3);
    const t = s(a[0], e); const what = s(a[1], e); const by = s(a[2], e);
    const st = a.length > 3 ? int(a[3], e) : 1; let count = a.length > 4 ? int(a[4], e) : -1;
    const text = a.length > 5 ? int(a[5], e) === 1 : e.textCompare;
    let rest = t.slice(st - 1);
    if (!what) return rest;
    let out = '';
    while (count !== 0) {
      const i = find(rest, what, 0, text) - 1;
      if (i < 0) break;
      out = str(out + rest.slice(0, i) + by);
      rest = rest.slice(i + what.length);
      count--;
    }
    return str(out + rest);
  },
  trim: (a, e) => trimSpaces(s(a[0], e), true, true),
  ltrim: (a, e) => trimSpaces(s(a[0], e), true, false),
  rtrim: (a, e) => trimSpaces(s(a[0], e), false, true),
  ucase: (a, e) => (deref(a[0]) === null ? null : s(a[0], e).toUpperCase()),
  lcase: (a, e) => (deref(a[0]) === null ? null : s(a[0], e).toLowerCase()),
  strconv: (a, e) => { const t = s(a[0], e); const m = int(a[1], e); return m === 1 ? t.toUpperCase() : m === 2 ? t.toLowerCase() : m === 3 ? t.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, p, c) => p + c.toUpperCase()) : t; },
  space: (a, e) => str(' '.repeat(Math.min(Math.max(0, int(a[0], e)), MAX_STRING + 1))),
  string: (a, e) => { const k = int(a[0], e); if (k < 0) throw new VbaError(5); if (k > MAX_STRING) throw new VbaError(14); const c = typeof deref(a[1]) === 'number' ? String.fromCharCode(int(a[1], e)) : s(a[1], e)[0] ?? ''; return c.repeat(k); },
  strreverse: (a, e) => [...s(a[0], e)].reverse().join(''),
  strcomp: (a, e) => compare(s(a[0], e), s(a[1], e), a.length > 2 ? int(a[2], e) === 1 : e.textCompare, e.locale),
  split: (a, e) => {
    const t = s(a[0], e); const d = a.length > 1 ? s(a[1], e) : ' '; const lim = a.length > 2 ? int(a[2], e) : -1;
    if (!t) return listArray([]);
    let parts = d ? t.split(d) : [t];
    if (lim > 0 && parts.length > lim) parts = [...parts.slice(0, lim - 1), parts.slice(lim - 1).join(d)];
    return listArray(parts);
  },
  join: (a, e) => str(isArray(a[0]).data.map((x) => (x === null ? '' : toText(deref(x), e.locale))).join(a.length > 1 ? s(a[1], e) : ' ')),
  filter: (a, e) => { const needle = s(a[1], e); const inc = a.length > 2 ? toBool(a[2], e.locale) : true; return listArray(isArray(a[0]).data.filter((x) => s(x, e).includes(needle) === inc)); },
  chr: (a, e) => { const c = int(a[0], e); if (c < 0 || c > 255) throw new VbaError(5); return c < 128 ? String.fromCharCode(c) : new TextDecoder('windows-1251').decode(new Uint8Array([c])); },
  chrw: (a, e) => String.fromCharCode(int(a[0], e) & 0xffff),
  asc: (a, e) => { const t = s(a[0], e); if (!t) throw new VbaError(5); const c = t.charCodeAt(0); if (c < 128) return c; for (let i = 128; i < 256; i++) if (new TextDecoder('windows-1251').decode(new Uint8Array([i])) === t[0]) return i; return 63; },
  ascw: (a, e) => { const t = s(a[0], e); if (!t) throw new VbaError(5); return t.charCodeAt(0); },
  val: (a, e) => { const m = /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(s(a[0], e).replace(/(\d)[ \t]+(?=\d)/g, '$1')); return m ? Number(m[0]) : 0; },
  str: (a, e) => { const x = n(a[0], e); return `${x < 0 ? '' : ' '}${x}`; },
  hex: (a, e) => (int(a[0], e) >>> 0).toString(16).toUpperCase(),
  oct: (a, e) => (int(a[0], e) >>> 0).toString(8),
  abs: (a, e) => Math.abs(n(a[0], e)),
  sgn: (a, e) => Math.sign(n(a[0], e)),
  int: (a, e) => Math.floor(n(a[0], e)),
  fix: (a, e) => Math.trunc(n(a[0], e)),
  round: (a, e) => roundHalfEven(n(a[0], e), a.length > 1 ? int(a[1], e) : 0),
  sqr: (a, e) => { const x = n(a[0], e); if (x < 0) throw new VbaError(5); return Math.sqrt(x); },
  exp: (a, e) => { const r = Math.exp(n(a[0], e)); if (!Number.isFinite(r)) throw new VbaError(6); return r; },
  log: (a, e) => { const x = n(a[0], e); if (x <= 0) throw new VbaError(5); return Math.log(x); },
  sin: (a, e) => Math.sin(n(a[0], e)), cos: (a, e) => Math.cos(n(a[0], e)), tan: (a, e) => Math.tan(n(a[0], e)), atn: (a, e) => Math.atan(n(a[0], e)),
  rnd: (_a, e) => { e.random.seed = (e.random.seed * 1140671485 + 12820163) % 16777216; return e.random.seed / 16777216; },
  randomize: (a, e) => { e.random.seed = Math.abs(Math.trunc((a.length ? n(a[0], e) : e.now() * 86400) % 16777216)); return undefined; },
  cstr: (a, e) => { if (deref(a[0]) === null) throw new VbaError(94); return s(a[0], e); },
  cint: (a, e) => coerce(deref(a[0]), 'integer', e.locale),
  clng: (a, e) => coerce(deref(a[0]), 'long', e.locale),
  clnglng: (a, e) => coerce(deref(a[0]), 'longlong', e.locale),
  cbyte: (a, e) => coerce(deref(a[0]), 'byte', e.locale),
  cdbl: (a, e) => coerce(deref(a[0]), 'double', e.locale),
  csng: (a, e) => coerce(deref(a[0]), 'single', e.locale),
  ccur: (a, e) => coerce(deref(a[0]), 'currency', e.locale),
  cbool: (a, e) => coerce(deref(a[0]), 'boolean', e.locale),
  cdate: (a, e) => coerce(deref(a[0]), 'date', e.locale),
  cvar: (a) => deref(a[0]),
  isnumeric: (a, e) => { const v = deref(a[0]); return typeof v === 'number' || typeof v === 'boolean' || v === undefined || (typeof v === 'string' && parseNumber(v, e.locale) !== null); },
  isdate: (a) => { const v = deref(a[0]); return v instanceof VbaDate || (typeof v === 'string' && parseDate(v) !== null); },
  isempty: (a) => deref(a[0]) === undefined,
  isnull: (a) => deref(a[0]) === null,
  isarray: (a) => a[0] instanceof VbaArray,
  isobject: (a) => a[0] === NOTHING || a[0] instanceof VbaObject,
  iserror: () => false,
  ismissing: (a) => a[0] === undefined,
  typename: (a) => typeName(a[0]),
  vartype: (a) => { const v = deref(a[0]); return v === undefined ? 0 : v === null ? 1 : typeof v === 'string' ? 8 : typeof v === 'boolean' ? 11 : v instanceof VbaDate ? 7 : v instanceof VbaArray ? 8204 : Number.isInteger(v) && Math.abs(v as number) <= 32767 ? 2 : typeof v === 'number' && Number.isInteger(v) ? 3 : 5; },
  array: (a) => listArray(a),
  lbound: (a, e) => bound(a, e, false),
  ubound: (a, e) => bound(a, e, true),
  date: (_a, e) => new VbaDate(Math.floor(e.now())),
  now: (_a, e) => new VbaDate(e.now()),
  time: (_a, e) => new VbaDate(e.now() - Math.floor(e.now())),
  timer: (_a, e) => Math.round((e.now() - Math.floor(e.now())) * 86400 * 100) / 100,
  year: (a, e) => part(a[0], e).y, month: (a, e) => part(a[0], e).m, day: (a, e) => part(a[0], e).d,
  hour: (a, e) => part(a[0], e).h, minute: (a, e) => part(a[0], e).n, second: (a, e) => part(a[0], e).s,
  weekday: (a, e) => ((part(a[0], e).wd - ((a.length > 1 ? int(a[1], e) : 1) - 1) + 7) % 7) + 1,
  dateserial: (a, e) => new VbaDate(partsToSerial(int(a[0], e), int(a[1], e), int(a[2], e))),
  timeserial: (a, e) => new VbaDate((int(a[0], e) * 3600 + int(a[1], e) * 60 + int(a[2], e)) / 86400),
  datevalue: (a, e) => new VbaDate(Math.floor(serialOf(a[0], e))),
  timevalue: (a, e) => { const x = serialOf(a[0], e); return new VbaDate(x - Math.floor(x)); },
  dateadd: (a, e) => new VbaDate(intervalAdd(s(a[0], e).toLowerCase(), int(a[1], e), serialOf(a[2], e))),
  datediff: (a, e) => dateDiff(s(a[0], e).toLowerCase(), serialOf(a[1], e), serialOf(a[2], e)),
  datepart: (a, e) => { const i = s(a[0], e).toLowerCase(); const p = part(a[1], e); return i === 'yyyy' ? p.y : i === 'm' ? p.m : i === 'd' ? p.d : i === 'q' ? Math.floor((p.m - 1) / 3) + 1 : i === 'h' ? p.h : i === 'n' ? p.n : i === 's' ? p.s : i === 'w' ? p.wd + 1 : (() => { throw new VbaError(5); })(); },
  monthname: (a, e) => { const m = MONTHS[int(a[0], e) - 1]; if (!m) throw new VbaError(5); return a.length > 1 && toBool(a[1], e.locale) ? m.slice(0, 3) : m; },
  weekdayname: (a, e) => { const w = WEEKDAYS[(int(a[0], e) - 1 + ((a.length > 2 ? int(a[2], e) : 1) - 1)) % 7]; if (!w) throw new VbaError(5); return w; },
  format: (a, e) => formatValue(deref(a[0]), a.length > 1 ? s(a[1], e) : '', e.locale),
  formatnumber: (a, e) => formatValue(n(a[0], e), `#,##0.${'0'.repeat(a.length > 1 ? int(a[1], e) : 2)}`.replace(/\.$/, ''), e.locale),
  formatdatetime: (a, e) => dateToString(serialOf(a[0], e)),
  iif: (a, e) => (toBool(deref(a[0]), e.locale) ? a[1] : a[2]),
  choose: (a, e) => { const i = int(a[0], e); return i >= 1 && i < a.length ? a[i] : null; },
  switch: (a, e) => { for (let i = 0; i + 1 < a.length; i += 2) if (toBool(deref(a[i]), e.locale)) return a[i + 1]; return null; },
  rgb: (a, e) => { const c = (v: Value) => Math.min(255, Math.max(0, int(v, e))); return c(a[0]) + c(a[1]) * 256 + c(a[2]) * 65536; },
  nz: (a) => a[0] ?? '',
  doevents: () => 0,
  beep: () => undefined,
  varptr: () => { throw new VbaError(5, 'Работа с памятью не поддерживается из соображений безопасности'); },
};

export const defaultValue = defaultFor;
