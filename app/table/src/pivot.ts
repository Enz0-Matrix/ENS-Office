// SPDX-License-Identifier: AGPL-3.0-or-later
// Сводная таблица: расчёт, раскладка на листе и XML для xlsx (без обращения к интерфейсу).
// Раскладка табличная, без промежуточных итогов; Excel при открытии строит её по тому же описанию.

export type Func = 'sum' | 'count' | 'average' | 'min' | 'max';
export const FUNCS: [Func, string][] = [['sum', 'Сумма'], ['count', 'Количество'], ['average', 'Среднее'], ['min', 'Минимум'], ['max', 'Максимум']];
export interface Value { t: 'n' | 's' | 'b' | 'e' | 'm'; v: number | string; text: string; /** Подпись группы («янв»): значение v тогда только порядок. */ label?: string }
export interface Source { headers: string[]; rows: Value[][]; dates: boolean[] }
export interface Spec {
  rows: number[];
  cols: number[];
  /** field < 0 — вычисляемое поле `calculated[-1 - field]`. */
  values: { field: number; func: Func }[];
  /** Вычисляемые поля: арифметика над суммами других полей, как в Excel. */
  calculated?: Calculated[];
  /** Поле фильтра отчёта; item — ключ выбранного значения (null — все). */
  filters: { field: number; item: string | null }[];
  /** Снятые галочки значений (из чужих файлов): сохраняются при обновлении. */
  hidden: Record<number, string[]>;
  /** Группировка полей с датами (в строках и столбцах), от крупного к мелкому. */
  groups?: Record<number, DateUnit[]>;
  /** Поля, для которых показаны срезы (панели с кнопками значений). */
  slicers?: number[];
}
export interface Built {
  /** Ячейки от левого верхнего угла (вместе с фильтрами): число, текст или пусто. */
  cells: (number | string | null)[][];
  /** Сколько строк занимают фильтры с пустой строкой под ними. */
  pageRows: number;
  headerRows: number;
  labelColumns: number;
  totalRow: boolean;
  /** Строки и столбцы данных для `rowItems` / `colItems`: по ним Excel и ПОЛУЧИТЬ.ДАННЫЕ.СВОДНОЙ.ТАБЛИЦЫ находят значения. */
  rowLines: Line[];
  colLines: Line[];
}
/** items — номера элементов по полям оси; data — номер значения; grand — общий итог. */
export interface Line { items: number[]; data: number; grand: boolean }

export const BLANK = '(пусто)';
/** Так в ячейке сводной показано деление на ноль. */
export const DIV0 = '#ДЕЛ/0!';

// --- Вычисляемые поля ---

export interface Calculated { name: string; formula: string }
export interface Formula {
  /** Поля источника, на суммах которых считается формула. */
  refs: number[];
  /** Запись для файла: без пробелов, дробная часть через точку. */
  text: string;
  value(sum: (field: number) => number): number;
}
const BARE = /^[\p{L}_][\p{L}\p{N}_.]*$/u;

/** Разбирает «'Цена за штуку'*Количество-100»; строка — что не так. */
export function parseFormula(formula: string, headers: string[]): Formula | string {
  const tokens = formula.trim().replace(/^=/, '').match(/'(?:[^']|'')*'|\d+(?:[.,]\d+)?|[\p{L}_][\p{L}\p{N}_.]*|\S/gu) ?? [];
  const refs = new Set<number>(), text: string[] = [];
  let at = 0;
  type Node = (sum: (field: number) => number) => number;
  const fail = (why: string): never => { throw new Error(why); };
  const take = (...want: string[]) => (want.includes(tokens[at]) ? (text.push(tokens[at]), tokens[at++]) : null);
  const atom = (): Node => {
    if (take('(')) { const inner = sumOf(); if (!take(')')) fail('не закрыта скобка'); return inner; }
    const t = tokens[at++] ?? fail('формула оборвана');
    if (/^\d/.test(t)) { const n = Number(t.replace(',', '.')); text.push(String(n)); return () => n; }
    if (!t.startsWith("'") && !BARE.test(t)) fail(`знак «${t}» здесь не подходит: можно числа, названия полей, + − * / ^ и скобки`);
    const name = t.startsWith("'") ? t.slice(1, -1).replace(/''/g, "'") : t;
    const field = headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());
    if (field < 0) fail(`нет поля «${name}» (название из нескольких слов пишется в апострофах)`);
    refs.add(field);
    text.push(BARE.test(headers[field]) ? headers[field] : `'${headers[field].replace(/'/g, "''")}'`);
    return (sum) => sum(field);
  };
  const unary = (): Node => {
    const sign = take('-', '+');
    if (!sign) return atom();
    const inner = unary();
    return sign === '-' ? (s) => -inner(s) : inner;
  };
  const level = (ops: string[], next: () => Node) => (): Node => {
    let left = next();
    for (let op = take(...ops); op; op = take(...ops)) {
      const a = left, b = next(), o = op;
      left = (s) => (o === '+' ? a(s) + b(s) : o === '-' ? a(s) - b(s) : o === '*' ? a(s) * b(s) : o === '/' ? a(s) / b(s) : a(s) ** b(s));
    }
    return left;
  };
  const power = level(['^'], unary);
  const product = level(['*', '/'], power);
  const sumOf: () => Node = level(['+', '-'], product);
  try {
    const value = sumOf();
    if (at < tokens.length) fail(`лишнее в конце: «${tokens[at]}»`);
    return { refs: [...refs], text: text.join(''), value };
  } catch (e) { return (e as Error).message; }
}

/** Формулы всех вычисляемых полей; ошибка — с названием поля. */
function formulas(headers: string[], list: Calculated[] = []): Formula[] {
  const used = new Set(headers.map((h) => h.toLowerCase()));
  return list.map(({ name, formula }) => {
    if (!name.trim()) throw new Error('У вычисляемого поля нет названия.');
    if (used.has(name.toLowerCase())) throw new Error(`Поле «${name}» уже есть: дайте вычисляемому полю другое название.`);
    used.add(name.toLowerCase());
    const f = parseFormula(formula, headers);
    if (typeof f === 'string') throw new Error(`Формула поля «${name}»: ${f}.`);
    return f;
  });
}

// --- Группировка дат ---

export type DateUnit = 'years' | 'quarters' | 'months';
export const DATE_UNITS: DateUnit[] = ['years', 'quarters', 'months'];
const UNIT_NAMES: Record<DateUnit, string> = { years: 'Годы', quarters: 'Кварталы', months: 'Месяцы' };
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const dateOf = (n: number) => new Date(Math.round((n - 25569) * 86_400_000));
const dmy = (n: number) => { const d = dateOf(n); return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`; };

export interface Group { base: number; unit: DateUnit; items: string[]; from: number; to: number }
export interface Expanded {
  /** Источник с добавленными столбцами групп; в столбце даты — самая мелкая группа. */
  source: Source;
  spec: Spec;
  /** Поле (своё или добавленное) → его группы. */
  groups: Map<number, Group>;
}

/** Почему поле нельзя сгруппировать по датам, или null. */
export function groupError(source: Source, field: number): string | null {
  return source.dates[field] && source.rows.every((r) => r[field].t === 'n' && (r[field].v as number) >= 61) ? null
    : `Группировать можно только столбец, где во всех строках даты: «${source.headers[field]}» не подходит.`;
}

/** Добавляет столбцы групп, как это делает Excel: годы и кварталы — новые поля, самое мелкое — само поле даты. */
export function expand(source: Source, spec: Spec): Expanded {
  const groups = new Map<number, Group>();
  const wanted = Object.entries(spec.groups ?? {}).map(([f, units]) => [Number(f), DATE_UNITS.filter((u) => units.includes(u))] as const)
    .filter(([f, units]) => units.length && (spec.rows.includes(f) || spec.cols.includes(f)));
  if (!wanted.length) return { source, spec, groups };
  const out: Source = { headers: [...source.headers], dates: [...source.dates], rows: source.rows.map((r) => [...r]) };
  const used = new Set(out.headers.map((h) => h.toLowerCase()));
  let rows = [...spec.rows], cols = [...spec.cols];
  for (const [f, units] of wanted) {
    const error = groupError(source, f);
    if (error) throw new Error(error);
    let from = Infinity, to = -Infinity;
    for (const r of source.rows) { from = Math.min(from, r[f].v as number); to = Math.max(to, r[f].v as number); }
    const years: number[] = [];
    for (let y = dateOf(from).getUTCFullYear(); y <= dateOf(to).getUTCFullYear(); y++) years.push(y);
    const all = (inner: string[]) => [`<${dmy(from)}`, ...inner, `>${dmy(to)}`];
    const items: Record<DateUnit, string[]> = { years: all(years.map(String)), quarters: all(['Кв-л1', 'Кв-л2', 'Кв-л3', 'Кв-л4']), months: all(MONTHS) };
    const at = (unit: DateUnit, n: number) => {
      const d = dateOf(n);
      return unit === 'years' ? d.getUTCFullYear() - years[0] + 1 : unit === 'quarters' ? Math.floor(d.getUTCMonth() / 3) + 1 : d.getUTCMonth() + 1;
    };
    const value = (unit: DateUnit, n: number): Value => { const i = at(unit, n); return { t: 'n', v: i, text: items[unit][i], label: items[unit][i] }; };
    const added = units.map((unit, k) => {
      const own = k === units.length - 1;
      let index = f;
      if (!own) {
        let name = UNIT_NAMES[unit];
        for (let i = 2; used.has(name.toLowerCase()); i++) name = `${UNIT_NAMES[unit]}${i}`;
        used.add(name.toLowerCase());
        index = out.headers.push(name) - 1;
        out.dates.push(false);
      }
      out.rows.forEach((r, n) => { r[index] = value(unit, source.rows[n][f].v as number); });
      groups.set(index, { base: f, unit, items: items[unit], from, to });
      return index;
    });
    const replace = (list: number[]) => list.flatMap((x) => (x === f ? added : [x]));
    rows = replace(rows);
    cols = replace(cols);
  }
  return { source: out, spec: { ...spec, rows, cols }, groups };
}
export const keyOf = (v: Value) => (v.t === 's' ? `s:${(v.v as string).toLowerCase()}` : `${v.t}:${v.v}`);
const RANK = { n: 0, s: 1, b: 2, e: 3, m: 4 };
const compare = (a: Value, b: Value) => RANK[a.t] - RANK[b.t]
  || (a.t === 'n' || a.t === 'b' ? (a.v as number) - (b.v as number) : String(a.v).localeCompare(String(b.v), 'ru'));

/** Значения поля по порядку, как в списке Excel. */
export function itemsOf(source: Source, field: number): Value[] {
  const seen = new Map<string, Value>();
  for (const row of source.rows) if (!seen.has(keyOf(row[field]))) seen.set(keyOf(row[field]), row[field]);
  return [...seen.values()].sort(compare);
}

interface Acc { sum: number; n: number; count: number; min: number; max: number }
const empty = (): Acc => ({ sum: 0, n: 0, count: 0, min: Infinity, max: -Infinity });
function add(a: Acc, v: Value): void {
  if (v.t === 'm') return;
  a.count++;
  if (v.t !== 'n') return;
  const x = v.v as number;
  a.n++; a.sum += x; a.min = Math.min(a.min, x); a.max = Math.max(a.max, x);
}
function result(a: Acc | undefined, func: Func): number | null {
  if (!a || !a.count) return null;
  if (func === 'count') return a.count;
  if (func === 'sum') return a.sum;
  if (!a.n) return null;
  return func === 'average' ? a.sum / a.n : func === 'min' ? a.min : a.max;
}

export const funcName = (f: Func) => FUNCS.find((x) => x[0] === f)![1];
export function dataNames(source: Source, spec: Spec): string[] {
  const used = new Set(source.headers.map((h) => h.toLowerCase()));
  return spec.values.map((v) => {
    const base = `${funcName(v.func)} по полю ${v.field < 0 ? spec.calculated![-1 - v.field].name : source.headers[v.field]}`;
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const MAX_CELLS = 200_000;

export function build(original: Source, chosen: Spec): Built {
  const { source, spec } = expand(original, chosen);
  const { rows: R, cols: C, values: V } = spec;
  const hidden = Object.entries(spec.hidden).map(([f, keys]) => [Number(f), new Set(keys)] as const);
  const calc = formulas(original.headers, spec.calculated);
  // Что накапливать: поля значений и поля, на которые ссылаются формулы.
  const slots = [...new Set(V.flatMap((v) => (v.field < 0 ? calc[-1 - v.field].refs : [v.field])))];
  const valueOf = (a: Acc[] | undefined, v: Spec['values'][number]): number | string | null => {
    if (v.field >= 0) return result(a?.[slots.indexOf(v.field)], v.func);
    if (!a) return null;
    const x = calc[-1 - v.field].value((f) => a[slots.indexOf(f)].sum);
    return Number.isFinite(x) ? x : DIV0;
  };
  const data = source.rows.filter((row) => spec.filters.every((f) => f.item === null || keyOf(row[f.field]) === f.item)
    && hidden.every(([f, keys]) => !keys.has(keyOf(row[f]))));

  // Порядок значений каждого поля — общий для всех строк.
  const order = new Map<number, Map<string, number>>();
  const items = new Map<number, Value[]>();
  for (const f of [...R, ...C]) {
    const list = itemsOf(source, f);
    items.set(f, list);
    order.set(f, new Map(list.map((v, i) => [keyOf(v), i])));
  }
  const tuple = (row: Value[], fields: number[]) => fields.map((f) => order.get(f)!.get(keyOf(row[f]))!);
  const rowKeys = new Map<string, number[]>(), colKeys = new Map<string, number[]>();
  const cellsAcc = new Map<string, Acc[]>();
  const accs = (key: string) => {
    let a = cellsAcc.get(key);
    if (!a) cellsAcc.set(key, a = slots.map(empty));
    return a;
  };
  for (const row of data) {
    const r = tuple(row, R), c = tuple(row, C);
    const rk = r.join(','), ck = c.join(',');
    rowKeys.set(rk, r);
    colKeys.set(ck, c);
    for (const key of [`${rk}|${ck}`, `${rk}|*`, `*|${ck}`, '*|*']) {
      const a = accs(key);
      slots.forEach((f, i) => add(a[i], row[f]));
    }
  }
  const lex = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  const rowList = R.length ? [...rowKeys.entries()].sort((a, b) => lex(a[1], b[1])) : [['', []] as [string, number[]]];
  const colList = C.length ? [...colKeys.entries()].sort((a, b) => lex(a[1], b[1])) : [['', []] as [string, number[]]];

  const labelColumns = Math.max(R.length, 1);
  const headerRows = C.length ? 1 + C.length + (V.length > 1 ? 1 : 0) : 1;
  const perKey = Math.max(V.length, 1);
  const width = labelColumns + colList.length * perKey + (C.length ? perKey : 0);
  const height = headerRows + rowList.length + (R.length ? 1 : 0);
  if (width > 16_000 || width * height > MAX_CELLS) throw new Error('Сводная получается слишком большой: уберите поле из столбцов или строк.');
  const names = dataNames(source, spec);
  const grid: (number | string | null)[][] = Array.from({ length: height }, () => new Array(width).fill(null));
  const label = (f: number, i: number) => { const v = items.get(f)![i]; return v.t === 'm' ? BLANK : v.label ?? (v.t === 'n' ? v.v as number : v.text); };

  if (C.length) {
    if (V.length === 1) grid[0][0] = names[0];
    C.forEach((f, i) => { if (labelColumns + i < width) grid[0][labelColumns + i] = source.headers[f]; });
  }
  R.forEach((f, i) => { grid[headerRows - 1][i] = source.headers[f]; });
  let previous: number[] = [];
  colList.forEach(([, tupleC], k) => {
    const at = labelColumns + k * perKey;
    // Повторяющиеся подписи верхних уровней не пишутся.
    let changed = false;
    tupleC.forEach((item, level) => {
      changed ||= previous[level] !== item;
      if (changed) grid[1 + level][at] = label(C[level], item);
    });
    previous = tupleC;
    if (V.length > 1 || !C.length) names.forEach((n, i) => { grid[headerRows - 1][at + i] = n; });
  });
  if (C.length) {
    const at = labelColumns + colList.length * perKey;
    grid[1][at] = 'Общий итог';
    if (V.length > 1) names.forEach((n, i) => { grid[headerRows - 1][at + i] = `Итог: ${n}`; });
  }
  const fill = (line: (number | string | null)[], rk: string) => {
    colList.forEach(([ck], k) => V.forEach((v, i) => { line[labelColumns + k * perKey + i] = valueOf(cellsAcc.get(`${rk}|${C.length ? ck : '*'}`), v); }));
    if (C.length) V.forEach((v, i) => { line[labelColumns + colList.length * perKey + i] = valueOf(cellsAcc.get(`${rk}|*`), v); });
  };
  previous = [];
  rowList.forEach(([rk, tupleR], n) => {
    const line = grid[headerRows + n];
    let changed = false;
    tupleR.forEach((item, level) => {
      changed ||= previous[level] !== item;
      if (changed) line[level] = label(R[level], item);
    });
    previous = tupleR;
    if (!R.length) line[0] = 'Итог';
    fill(line, R.length ? rk : '*');
  });
  if (R.length) {
    grid[height - 1][0] = 'Общий итог';
    fill(grid[height - 1], '*');
  }

  const pages: (number | string | null)[][] = spec.filters.map((f) => {
    const line = new Array(width < 2 ? 2 : width).fill(null);
    line[0] = source.headers[f.field];
    const off = new Set(spec.hidden[f.field] ?? []);
    const all = itemsOf(source, f.field);
    const left = all.filter((v) => !off.has(keyOf(v)));
    const item = f.item !== null ? all.find((v) => keyOf(v) === f.item) : off.size && left.length === 1 ? left[0] : null;
    line[1] = !item ? (left.length < all.length ? '(несколько элементов)' : '(Все)') : item.t === 'm' ? BLANK : item.t === 'n' ? item.v : item.text;
    return line;
  });
  if (pages.length) pages.push(new Array(width).fill(null));
  // Номер элемента поля сводной: у группированного — номер группы, иначе место в списке значений.
  const { groups } = expand(original, chosen);
  const element = (f: number, i: number) => (groups.has(f) ? items.get(f)![i].v as number : i);
  const rowLines: Line[] = rowList.map(([, tupleR]) => ({ items: tupleR.map((i, level) => element(R[level], i)), data: 0, grand: false }));
  if (R.length) rowLines.push({ items: [], data: 0, grand: true });
  const colLines: Line[] = colList.flatMap(([, tupleC]) => Array.from({ length: perKey }, (_, data) => ({
    items: [...tupleC.map((i, level) => element(C[level], i)), ...(V.length > 1 ? [data] : [])], data, grand: false,
  })));
  if (C.length) for (let data = 0; data < perKey; data++) colLines.push({ items: [], data, grand: true });
  return { cells: [...pages, ...grid], pageRows: pages.length, headerRows, labelColumns, totalRow: !!R.length, rowLines, colLines };
}

// --- XML ---

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
/** Порядковый номер даты Excel → `2026-12-25T00:00:00`. */
const isoDate = (n: number) => new Date(Math.round((n - 25569) * 86_400_000)).toISOString().slice(0, 19);
const fromIso = (s: string) => Date.parse(`${s}Z`) / 86_400_000 + 25569;

export function cacheXml(source: Source, ref: string, sheetName: string, spec?: Spec): { definition: string; records: string } {
  const grouped = spec ? expand(source, spec) : null;
  const added = grouped ? grouped.source.headers.length - source.headers.length : 0;
  const fieldGroup = (index: number) => {
    const g = grouped?.groups.get(index);
    if (!g) return '';
    // par — следующее, более крупное поле той же даты.
    const family = [...grouped!.groups].filter(([, x]) => x.base === g.base).sort((a, b) => DATE_UNITS.indexOf(b[1].unit) - DATE_UNITS.indexOf(a[1].unit));
    const parent = family[family.findIndex(([i]) => i === index) + 1]?.[0];
    return `<fieldGroup${index === g.base && parent !== undefined ? ` par="${parent}"` : ''} base="${g.base}">`
      + `<rangePr groupBy="${g.unit}" startDate="${isoDate(g.from)}" endDate="${isoDate(g.to)}"/>`
      + `<groupItems count="${g.items.length}">${g.items.map((s) => `<s v="${esc(s)}"/>`).join('')}</groupItems></fieldGroup>`;
  };
  const derived = Array.from({ length: added }, (_, i) => {
    const index = source.headers.length + i;
    return `<cacheField name="${esc(grouped!.source.headers[index])}" numFmtId="0" databaseField="0">${fieldGroup(index)}</cacheField>`;
  }).join('');
  // Вычисляемые поля идут последними и в записях кэша не участвуют.
  const calc = formulas(source.headers, spec?.calculated);
  const computed = calc.map((f, i) => `<cacheField name="${esc(spec!.calculated![i].name)}" numFmtId="0" formula="${esc(f.text)}" databaseField="0"/>`).join('');
  const all = source.headers.map((_, f) => itemsOf(source, f));
  const index = all.map((list) => new Map(list.map((v, i) => [keyOf(v), i])));
  const fields = source.headers.map((name, f) => {
    const list = all[f];
    const has = (t: Value['t']) => list.some((v) => v.t === t);
    const numbers = list.filter((v) => v.t === 'n').map((v) => v.v as number);
    const date = source.dates[f] && numbers.length > 0 && numbers.every((n) => n >= 61);
    const other = has('s') || has('b') || has('e');
    let attrs = '';
    if (numbers.length) {
      if (!other && !has('m')) attrs += ' containsSemiMixedTypes="0"';
      if (date && !other) attrs += ' containsNonDate="0"';
      if (date) attrs += ' containsDate="1"';
      if (!other) attrs += ' containsString="0"';
      if (has('m')) attrs += ' containsBlank="1"';
      if (other) attrs += ' containsMixedTypes="1"';
      let low = Infinity, high = -Infinity;
      for (const n of numbers) { low = Math.min(low, n); high = Math.max(high, n); }
      attrs += date ? ` minDate="${isoDate(low)}" maxDate="${isoDate(high)}"`
        : ` containsNumber="1"${numbers.every(Number.isInteger) ? ' containsInteger="1"' : ''} minValue="${low}" maxValue="${high}"`;
    } else if (has('m')) attrs += ' containsBlank="1"';
    const body = list.map((v) => (v.t === 'm' ? '<m/>' : v.t === 'n' ? (date ? `<d v="${isoDate(v.v as number)}"/>` : `<n v="${v.v}"/>`)
      : v.t === 'b' ? `<b v="${v.v}"/>` : v.t === 'e' ? `<e v="${esc(String(v.v))}"/>` : `<s v="${esc(String(v.v))}"/>`)).join('');
    return `<cacheField name="${esc(name)}" numFmtId="${date ? 14 : 0}"><sharedItems${attrs} count="${list.length}">${body}</sharedItems>${fieldGroup(f)}</cacheField>`;
  }).join('');
  const definition = `${HEAD}<pivotCacheDefinition xmlns="${NS}" createdVersion="6" refreshedVersion="6" minRefreshableVersion="3" recordCount="${source.rows.length}">`
    + `<cacheSource type="worksheet"><worksheetSource ref="${ref}" sheet="${esc(sheetName)}"/></cacheSource>`
    + `<cacheFields count="${source.headers.length + added + calc.length}">${fields}${derived}${computed}</cacheFields></pivotCacheDefinition>`;
  const records = `${HEAD}<pivotCacheRecords xmlns="${NS}" count="${source.rows.length}">`
    + source.rows.map((row) => `<r>${row.map((v, f) => `<x v="${index[f].get(keyOf(v))}"/>`).join('')}</r>`).join('')
    + '</pivotCacheRecords>';
  return { definition, records };
}

/** Метка «сводная построена этой программой»: чужую перед обновлением переспрашиваем. */
export const OWN_MARK = '<!--ens-office-->';

/** XML сводной; `{cacheId}` заменит движок. `ref` — место без фильтров отчёта. */
export function tableXml(original: Source, chosen: Spec, built: Built, ref: string, name: string): string {
  const { source, spec, groups } = expand(original, chosen);
  const flat = 'compact="0" outline="0" showAll="0" defaultSubtotal="0"';
  const data = new Set(spec.values.map((v) => v.field));
  const fields = source.headers.map((_, f) => {
    const axis = spec.rows.includes(f) ? 'axisRow' : spec.cols.includes(f) ? 'axisCol' : spec.filters.some((x) => x.field === f) ? 'axisPage' : null;
    const flag = data.has(f) ? ' dataField="1"' : '';
    if (!axis && !spec.hidden[f]) return `<pivotField${flag} ${flat}/>`;
    // У группированного поля перечисляются все группы, даже пустые.
    const list: Value[] = groups.get(f)?.items.map((text, i) => ({ t: 'n', v: i, text })) ?? itemsOf(source, f);
    const off = new Set(spec.hidden[f] ?? []);
    const items = list.map((v, i) => `<item${off.has(keyOf(v)) ? ' h="1"' : ''} x="${i}"/>`).join('');
    const several = axis === 'axisPage' && off.size ? ' multipleItemSelectionAllowed="1"' : '';
    return `<pivotField${axis ? ` axis="${axis}"` : ''}${flag}${several} ${flat}><items count="${list.length}">${items}</items></pivotField>`;
  }).join('') + (spec.calculated ?? []).map((_, k) => `<pivotField${data.has(-1 - k) ? ' dataField="1"' : ''} dragToRow="0" dragToCol="0" dragToPage="0" ${flat}/>`).join('');
  const group = (tag: string, list: string[]) => (list.length ? `<${tag}s count="${list.length}">${list.join('')}</${tag}s>` : '');
  const cols = spec.cols.map((f) => `<field x="${f}"/>`);
  if (spec.values.length > 1) cols.push('<field x="-2"/>');
  const x = (v: number) => (v ? `<x v="${v}"/>` : '<x/>');
  const lines = (tag: string, list: Line[]) => `<${tag} count="${list.length}">${list.map((l) => {
    const attrs = `${l.grand ? ' t="grand"' : ''}${l.data ? ` i="${l.data}"` : ''}`;
    const body = l.grand ? '<x/>' : l.items.map(x).join('');
    return body ? `<i${attrs}>${body}</i>` : `<i${attrs}/>`;
  }).join('')}</${tag}>`;
  const names = dataNames(source, spec);
  const pages = spec.filters.map((f) => {
    const at = f.item === null ? -1 : itemsOf(source, f.field).findIndex((v) => keyOf(v) === f.item);
    return `<pageField fld="${f.field}"${at < 0 ? '' : ` item="${at}"`} hier="-1"/>`;
  });
  return `${HEAD}<pivotTableDefinition xmlns="${NS}" name="${esc(name)}" cacheId="{cacheId}" applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" `
    + 'applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="1" dataCaption="Значения" updatedVersion="6" minRefreshableVersion="3" '
    + `itemPrintTitles="1" createdVersion="6" indent="0" compact="0" compactData="0" outline="0" outlineData="0" multipleFieldFilters="0">${OWN_MARK}`
    + (spec.slicers?.length ? `<!--ens-slicers:${spec.slicers.join(',')}-->` : '')
    + `<location ref="${ref}" firstHeaderRow="1" firstDataRow="${built.headerRows}" firstDataCol="${built.labelColumns}"`
    + `${pages.length ? ` rowPageCount="${pages.length}" colPageCount="1"` : ''}/>`
    + `<pivotFields count="${source.headers.length + (spec.calculated?.length ?? 0)}">${fields}</pivotFields>`
    + group('rowField', spec.rows.map((f) => `<field x="${f}"/>`))
    + lines('rowItems', built.rowLines)
    + group('colField', cols)
    + lines('colItems', built.colLines)
    + group('pageField', pages)
    + group('dataField', spec.values.map((v, i) => `<dataField name="${esc(names[i])}" fld="${v.field < 0 ? source.headers.length - 1 - v.field : v.field}"${v.func === 'sum' ? '' : ` subtotal="${v.func}"`} baseField="0" baseItem="0"/>`))
    + '<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1" showRowStripes="0" showColStripes="0" showLastColumn="1"/>'
    + '</pivotTableDefinition>';
}

export interface Parsed {
  name: string;
  own: boolean;
  /** Имена полей кэша: индексы `spec` относятся к ним. */
  fields: string[];
  spec: Spec;
  /** Источник задан именем (таблица, определённое имя). */
  sourceName: string | null;
}

/** Разбирает XML сводной; строка — почему её нельзя изменить здесь. */
export function parsePivot(xml: string, definition: string): Parsed | string {
  const parse = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
  const table = parse(xml), cache = parse(definition);
  const all = (doc: Document | Element, tag: string) => Array.from(doc.getElementsByTagNameNS('*', tag));
  const root = all(table, 'pivotTableDefinition')[0];
  if (!root || !all(cache, 'cacheFields')[0]) return 'описание сводной не читается';
  const cacheFields = all(cache, 'cacheField');
  // Группировка по годам, кварталам и месяцам — наша же раскладка; прочую не трогаем.
  const grouped = new Map<number, { base: number; unit: DateUnit; count: number }>();
  for (const [i, f] of cacheFields.entries()) {
    const group = all(f, 'fieldGroup')[0];
    if (!group) continue;
    const unit = all(group, 'rangePr')[0]?.getAttribute('groupBy') as DateUnit;
    if (!DATE_UNITS.includes(unit)) return 'в ней есть группировка, кроме годов, кварталов и месяцев';
    grouped.set(i, { base: Number(group.getAttribute('base') ?? i), unit, count: all(group, 'groupItems')[0]?.children.length ?? 0 });
  }
  if (all(cache, 'calculatedItem').length) return 'в ней есть вычисляемые элементы';
  // Вычисляемые поля: только арифметика над полями источника.
  const computed = cacheFields.map((f, i) => i).filter((i) => cacheFields[i].hasAttribute('formula'));
  const plain = cacheFields.map((f) => (f.hasAttribute('formula') || f.getAttribute('databaseField') === '0' ? '' : f.getAttribute('name') ?? ''));
  const calculated = computed.map((i) => ({ name: cacheFields[i].getAttribute('name') ?? '', formula: cacheFields[i].getAttribute('formula')! }));
  if (calculated.some((c) => typeof parseFormula(c.formula, plain) === 'string')) return 'в ней есть вычисляемые поля с функциями или ссылками на другие вычисляемые поля';
  if (all(table, 'dataField').some((f) => (f.getAttribute('showDataAs') ?? 'normal') !== 'normal')) return 'значения показаны как доли или разности';
  if (all(table, 'filter').length) return 'в ней есть фильтры по подписям или значениям';
  const items = cacheFields.map((f, i) => (grouped.has(i) ? Array.from({ length: grouped.get(i)!.count }, (_, n) => `n:${n}`) : Array.from(all(f, 'sharedItems')[0]?.children ?? [], (e): string => {
    const v = e.getAttribute('v') ?? '';
    return e.localName === 'm' ? 'm:' : e.localName === 'd' ? `n:${fromIso(v)}` : e.localName === 'n' ? `n:${Number(v)}`
      : e.localName === 'b' ? `b:${v === 'true' || v === '1' ? 1 : 0}` : e.localName === 's' ? `s:${v.toLowerCase()}` : `e:${v}`;
  })));
  const pivotFields = all(table, 'pivotField');
  const itemKey = (field: number, item: Element | undefined) => (item?.hasAttribute('x') ? items[field]?.[Number(item.getAttribute('x'))] : undefined);
  const hidden: Record<number, string[]> = {};
  pivotFields.forEach((f, i) => {
    const off = all(f, 'item').filter((e) => e.getAttribute('h') === '1').map((e) => itemKey(i, e)).filter((k): k is string => k !== undefined);
    if (off.length) hidden[i] = off;
  });
  const list = (parent: string, tag: string) => all(table, parent).flatMap((p) => all(p, tag));
  const spec: Spec = {
    rows: list('rowFields', 'field').map((f) => Number(f.getAttribute('x'))).filter((x) => x >= 0),
    cols: list('colFields', 'field').map((f) => Number(f.getAttribute('x'))).filter((x) => x >= 0),
    values: list('dataFields', 'dataField').map((f) => {
      const fld = Number(f.getAttribute('fld')), k = computed.indexOf(fld);
      return { field: k < 0 ? fld : -1 - k, func: (f.getAttribute('subtotal') ?? 'sum') as Func };
    }),
    filters: list('pageFields', 'pageField').map((f) => {
      const field = Number(f.getAttribute('fld'));
      const at = f.getAttribute('item');
      const item = at === null ? undefined : itemKey(field, all(pivotFields[field], 'item')[Number(at)]);
      return { field, item: item ?? null };
    }),
    hidden,
  };
  const slicers = /<!--ens-slicers:([\d,]+)-->/.exec(xml)?.[1].split(',').map(Number).filter((f) => f < cacheFields.length);
  if (slicers?.length) spec.slicers = slicers;
  if (calculated.length) spec.calculated = calculated;
  if (grouped.size) {
    if ([...grouped.keys()].some((i) => hidden[i])) return 'в группах дат сняты галочки';
    const groups: Record<number, DateUnit[]> = {};
    for (const { base, unit } of grouped.values()) (groups[base] ??= []).push(unit);
    for (const units of Object.values(groups)) units.sort((a, b) => DATE_UNITS.indexOf(a) - DATE_UNITS.indexOf(b));
    const collapse = (list: number[]) => [...new Set(list.map((f) => grouped.get(f)?.base ?? f))];
    spec.rows = collapse(spec.rows);
    spec.cols = collapse(spec.cols);
    spec.groups = groups;
  }
  if (spec.values.some((v) => !FUNCS.some(([f]) => f === v.func))) return 'итог считается функцией, которой здесь нет';
  const range = all(cache, 'worksheetSource')[0];
  return {
    name: root.getAttribute('name') ?? 'Сводная таблица',
    own: xml.includes(OWN_MARK),
    fields: cacheFields.map((f) => f.getAttribute('name') ?? ''),
    spec,
    sourceName: range?.getAttribute('name') ?? null,
  };
}

/** Индексы полей старого кэша → столбцы нынешнего источника (по именам); строка — чего не хватает. */
export function remap(spec: Spec, fields: string[], headers: string[]): Spec | string {
  let missing = '';
  const to = (f: number) => {
    const i = headers.findIndex((h) => h.toLowerCase() === fields[f]?.toLowerCase());
    if (i < 0) missing = fields[f] ?? '?';
    return i;
  };
  const out: Spec = {
    rows: spec.rows.map(to),
    cols: spec.cols.map(to),
    values: spec.values.map((v) => ({ ...v, field: v.field < 0 ? v.field : to(v.field) })),
    calculated: spec.calculated,
    filters: spec.filters.map((v) => ({ ...v, field: to(v.field) })),
    hidden: Object.fromEntries(Object.entries(spec.hidden).map(([f, keys]) => [to(Number(f)), keys])),
    groups: Object.fromEntries(Object.entries(spec.groups ?? {}).map(([f, units]) => [to(Number(f)), units])),
    slicers: spec.slicers?.map(to),
  };
  // Поля, на которые ссылаются формулы, тоже должны остаться в источнике.
  for (const c of spec.calculated ?? []) {
    const f = parseFormula(c.formula, fields);
    if (typeof f !== 'string') f.refs.forEach(to);
  }
  return missing ? `в источнике нет столбца «${missing}»` : out;
}
