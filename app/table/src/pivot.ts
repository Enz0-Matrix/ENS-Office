// SPDX-License-Identifier: AGPL-3.0-or-later
// Сводная таблица: расчёт, раскладка на листе и XML для xlsx (без обращения к интерфейсу).
// Раскладка табличная, без промежуточных итогов; Excel при открытии строит её по тому же описанию.

export type Func = 'sum' | 'count' | 'average' | 'min' | 'max';
export const FUNCS: [Func, string][] = [['sum', 'Сумма'], ['count', 'Количество'], ['average', 'Среднее'], ['min', 'Минимум'], ['max', 'Максимум']];
export interface Value { t: 'n' | 's' | 'b' | 'e' | 'm'; v: number | string; text: string }
export interface Source { headers: string[]; rows: Value[][]; dates: boolean[] }
export interface Spec {
  rows: number[];
  cols: number[];
  values: { field: number; func: Func }[];
  /** Поле фильтра отчёта; item — ключ выбранного значения (null — все). */
  filters: { field: number; item: string | null }[];
  /** Снятые галочки значений (из чужих файлов): сохраняются при обновлении. */
  hidden: Record<number, string[]>;
}
export interface Built {
  /** Ячейки от левого верхнего угла (вместе с фильтрами): число, текст или пусто. */
  cells: (number | string | null)[][];
  /** Сколько строк занимают фильтры с пустой строкой под ними. */
  pageRows: number;
  headerRows: number;
  labelColumns: number;
  totalRow: boolean;
}

export const BLANK = '(пусто)';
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
    const base = `${funcName(v.func)} по полю ${source.headers[v.field]}`;
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const MAX_CELLS = 200_000;

export function build(source: Source, spec: Spec): Built {
  const { rows: R, cols: C, values: V } = spec;
  const hidden = Object.entries(spec.hidden).map(([f, keys]) => [Number(f), new Set(keys)] as const);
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
    if (!a) cellsAcc.set(key, a = V.map(empty));
    return a;
  };
  for (const row of data) {
    const r = tuple(row, R), c = tuple(row, C);
    const rk = r.join(','), ck = c.join(',');
    rowKeys.set(rk, r);
    colKeys.set(ck, c);
    for (const key of [`${rk}|${ck}`, `${rk}|*`, `*|${ck}`, '*|*']) {
      const a = accs(key);
      V.forEach((v, i) => add(a[i], row[v.field]));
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
  const label = (f: number, i: number) => { const v = items.get(f)![i]; return v.t === 'm' ? BLANK : v.t === 'n' ? v.v as number : v.text; };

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
    colList.forEach(([ck], k) => V.forEach((v, i) => { line[labelColumns + k * perKey + i] = result(cellsAcc.get(`${rk}|${C.length ? ck : '*'}`)?.[i], v.func); }));
    if (C.length) V.forEach((v, i) => { line[labelColumns + colList.length * perKey + i] = result(cellsAcc.get(`${rk}|*`)?.[i], v.func); });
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
    const item = f.item === null ? null : itemsOf(source, f.field).find((v) => keyOf(v) === f.item);
    line[1] = !item ? '(Все)' : item.t === 'm' ? BLANK : item.t === 'n' ? item.v : item.text;
    return line;
  });
  if (pages.length) pages.push(new Array(width).fill(null));
  return { cells: [...pages, ...grid], pageRows: pages.length, headerRows, labelColumns, totalRow: !!R.length };
}

// --- XML ---

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
/** Порядковый номер даты Excel → `2026-12-25T00:00:00`. */
const isoDate = (n: number) => new Date(Math.round((n - 25569) * 86_400_000)).toISOString().slice(0, 19);
const fromIso = (s: string) => Date.parse(`${s}Z`) / 86_400_000 + 25569;

export function cacheXml(source: Source, ref: string, sheetName: string): { definition: string; records: string } {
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
    return `<cacheField name="${esc(name)}" numFmtId="${date ? 14 : 0}"><sharedItems${attrs} count="${list.length}">${body}</sharedItems></cacheField>`;
  }).join('');
  const definition = `${HEAD}<pivotCacheDefinition xmlns="${NS}" createdVersion="6" refreshedVersion="6" minRefreshableVersion="3" recordCount="${source.rows.length}">`
    + `<cacheSource type="worksheet"><worksheetSource ref="${ref}" sheet="${esc(sheetName)}"/></cacheSource>`
    + `<cacheFields count="${source.headers.length}">${fields}</cacheFields></pivotCacheDefinition>`;
  const records = `${HEAD}<pivotCacheRecords xmlns="${NS}" count="${source.rows.length}">`
    + source.rows.map((row) => `<r>${row.map((v, f) => `<x v="${index[f].get(keyOf(v))}"/>`).join('')}</r>`).join('')
    + '</pivotCacheRecords>';
  return { definition, records };
}

/** Метка «сводная построена этой программой»: чужую перед обновлением переспрашиваем. */
export const OWN_MARK = '<!--ens-office-->';

/** XML сводной; `{cacheId}` заменит движок. `ref` — место без фильтров отчёта. */
export function tableXml(source: Source, spec: Spec, built: Built, ref: string, name: string): string {
  const flat = 'compact="0" outline="0" showAll="0" defaultSubtotal="0"';
  const data = new Set(spec.values.map((v) => v.field));
  const fields = source.headers.map((_, f) => {
    const axis = spec.rows.includes(f) ? 'axisRow' : spec.cols.includes(f) ? 'axisCol' : spec.filters.some((x) => x.field === f) ? 'axisPage' : null;
    const flag = data.has(f) ? ' dataField="1"' : '';
    if (!axis && !spec.hidden[f]) return `<pivotField${flag} ${flat}/>`;
    const list = itemsOf(source, f);
    const off = new Set(spec.hidden[f] ?? []);
    const items = list.map((v, i) => `<item${off.has(keyOf(v)) ? ' h="1"' : ''} x="${i}"/>`).join('');
    return `<pivotField${axis ? ` axis="${axis}"` : ''}${flag} ${flat}><items count="${list.length}">${items}</items></pivotField>`;
  }).join('');
  const group = (tag: string, list: string[]) => (list.length ? `<${tag}s count="${list.length}">${list.join('')}</${tag}s>` : '');
  const cols = spec.cols.map((f) => `<field x="${f}"/>`);
  if (spec.values.length > 1) cols.push('<field x="-2"/>');
  const names = dataNames(source, spec);
  const pages = spec.filters.map((f) => {
    const at = f.item === null ? -1 : itemsOf(source, f.field).findIndex((v) => keyOf(v) === f.item);
    return `<pageField fld="${f.field}"${at < 0 ? '' : ` item="${at}"`} hier="-1"/>`;
  });
  return `${HEAD}<pivotTableDefinition xmlns="${NS}" name="${esc(name)}" cacheId="{cacheId}" applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" `
    + 'applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="1" dataCaption="Значения" updatedVersion="6" minRefreshableVersion="3" '
    + `itemPrintTitles="1" createdVersion="6" indent="0" compact="0" compactData="0" outline="0" outlineData="0" multipleFieldFilters="0">${OWN_MARK}`
    + `<location ref="${ref}" firstHeaderRow="1" firstDataRow="${built.headerRows}" firstDataCol="${built.labelColumns}"`
    + `${pages.length ? ` rowPageCount="${pages.length}" colPageCount="1"` : ''}/>`
    + `<pivotFields count="${source.headers.length}">${fields}</pivotFields>`
    + group('rowField', spec.rows.map((f) => `<field x="${f}"/>`))
    + group('colField', cols)
    + group('pageField', pages)
    + group('dataField', spec.values.map((v, i) => `<dataField name="${esc(names[i])}" fld="${v.field}"${v.func === 'sum' ? '' : ` subtotal="${v.func}"`} baseField="0" baseItem="0"/>`))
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
  if (all(cache, 'fieldGroup').length) return 'в ней есть группировка';
  const cacheFields = all(cache, 'cacheField');
  if (cacheFields.some((f) => f.hasAttribute('formula'))) return 'в ней есть вычисляемые поля';
  if (all(table, 'dataField').some((f) => (f.getAttribute('showDataAs') ?? 'normal') !== 'normal')) return 'значения показаны как доли или разности';
  if (all(table, 'filter').length) return 'в ней есть фильтры по подписям или значениям';
  const items = cacheFields.map((f) => Array.from(all(f, 'sharedItems')[0]?.children ?? [], (e): string => {
    const v = e.getAttribute('v') ?? '';
    return e.localName === 'm' ? 'm:' : e.localName === 'd' ? `n:${fromIso(v)}` : e.localName === 'n' ? `n:${Number(v)}`
      : e.localName === 'b' ? `b:${v === 'true' || v === '1' ? 1 : 0}` : e.localName === 's' ? `s:${v.toLowerCase()}` : `e:${v}`;
  }));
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
    values: list('dataFields', 'dataField').map((f) => ({ field: Number(f.getAttribute('fld')), func: (f.getAttribute('subtotal') ?? 'sum') as Func })),
    filters: list('pageFields', 'pageField').map((f) => {
      const field = Number(f.getAttribute('fld'));
      const at = f.getAttribute('item');
      const item = at === null ? undefined : itemKey(field, all(pivotFields[field], 'item')[Number(at)]);
      return { field, item: item ?? null };
    }),
    hidden,
  };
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
    values: spec.values.map((v) => ({ ...v, field: to(v.field) })),
    filters: spec.filters.map((v) => ({ ...v, field: to(v.field) })),
    hidden: Object.fromEntries(Object.entries(spec.hidden).map(([f, keys]) => [to(Number(f)), keys])),
  };
  return missing ? `в источнике нет столбца «${missing}»` : out;
}
