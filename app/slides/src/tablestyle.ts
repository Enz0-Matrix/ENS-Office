// SPDX-License-Identifier: AGPL-3.0-or-later
// Стили таблиц PowerPoint: что стиль даёт каждой ячейке (заливка, цвет и жирность текста, границы). Встроенные стили в
// файле не записаны (только их GUID), поэтому описаны здесь по семействам; свои стили файла берутся из
// ppt/tableStyles.xml. Только для показа: в .pptx пишутся GUID, признаки строк и столбцов и свои свойства ячеек.

import type { Border, Table } from './model';

export type Colors = Record<string, string>;
/** Цвета темы Office — для новых таблиц и презентаций без своей темы. */
export const OFFICE_COLORS: Colors = { dk1: '#000000', lt1: '#FFFFFF', dk2: '#44546A', lt2: '#E7E6E6', accent1: '#4472C4', accent2: '#ED7D31', accent3: '#A5A5A5', accent4: '#FFC000', accent5: '#5B9BD5', accent6: '#70AD47' };
/** Стиль, который PowerPoint и ENS-Slides дают новой таблице: «Средний стиль 2 — акцент 1». */
export const DEFAULT_STYLE = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';
/** «Нет стиля, без сетки» — так выглядит таблица, у которой в файле стиль не указан. */
export const NO_STYLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';

type Side = 'l' | 'r' | 't' | 'b' | 'h' | 'v';
interface Part { fill?: string | null; color?: string; bold?: boolean; bdr?: Partial<Record<Side, Border | null>> }
type PartName = 'whole' | 'band1V' | 'band2V' | 'band1H' | 'band2H' | 'lastCol' | 'firstCol' | 'lastRow' | 'firstRow';
type Style = Partial<Record<PartName, Part>>;

// ---------- цвета ----------

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const hex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** tint и shade PowerPoint считает в линейном RGB: доля исходного цвета к белому или чёрному. */
const tint = (c: string, k: number) => hex(rgb(c).map((v) => toSrgb(1 - k * (1 - toLin(v)))));
const shade = (c: string, k: number) => hex(rgb(c).map((v) => toSrgb(k * toLin(v))));
/** Полупрозрачный цвет поверх непрозрачного (смешение в sRGB, как при показе). */
const mix = (under: string, over: string, k: number) => hex(rgb(under).map((v, i) => v * (1 - k) + rgb(over)[i] * k));
const alpha = (c: string, k: number) => `${c.slice(0, 7)}${Math.round(k * 255).toString(16).padStart(2, '0').toUpperCase()}`;
function lum(c: string, mod: number, off: number): string {
  const [r, g, b] = rgb(c);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  l = Math.max(0, Math.min(1, l * mod + off));
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h * 2) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return hex([f(0), f(8), f(4)]);
}

// ---------- встроенные стили ----------

/** GUID по семействам: без акцента, затем акценты 1–6. */
const IDS: Record<string, string> = {
  themed1: '2D5ABB26-0587-4C30-8999-92F81FD0307C 3C2FFA5D-87B4-456A-9821-1D502468CF0F 284E427A-3D55-4303-BF80-6455036E1DE7 69C7853C-536D-4A76-A0AE-DD22124D55A5 775DCB02-9BB8-47FD-8907-85C794F793BA 35758FB7-9AC5-4552-8A53-C91805E547FA 08FB837D-C827-4EFA-A057-4D05807E0F7C',
  themed2: '5940675A-B579-460E-94D1-54222C63F5DA D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7 18603FDC-E32A-4AB5-989C-0864C3EAD2B8 306799F8-075E-4A3A-A7F6-7FBC6576F1A4 E269D01E-BC32-4049-B463-5C60D7B0CCD2 327F97BB-C833-4FB7-BDE5-3F7075034690 638B1855-1B75-4FBE-930C-398BA8C253C6',
  light1: '9D7B26C5-4107-4FEC-AEDC-1716B250A1EF 3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5 0E3FDE45-AF77-4B5C-9715-49D594BDF05E C083E6E3-FA7D-4D7B-A595-EF9225AFEA82 D27102A9-8310-4765-A935-A1911B00CA55 5FD0F851-EC5A-4D38-B0AD-8093EC10F338 68D230F3-CF80-4859-8CE7-A43EE81993B5',
  light2: '7E9639D4-E3E2-4D34-9284-5A2195B3D0D7 69012ECD-51FC-41F1-AA8D-1B2483CD663E 72833802-FEF1-4C79-8D5D-14CF1EAF98D9 F2DE63D5-997A-4646-A377-4702673A728D 17292A2E-F333-43FB-9621-5CBBE7FDCDCB 5A111915-BE36-4E01-A7E5-04B1672EAD32 912C8C85-51F0-491E-9774-3900AFEF0FD7',
  light3: '616DA210-FB5B-4158-B5E0-FEB733F419BA BC89EF96-8CEA-46FF-86C4-4CE0E7609802 5DA37D80-6434-44D0-A028-1B22A696006F 8799B23B-EC83-4686-B30A-512413B5E67A ED083AE6-46FA-4A59-8FB0-9F97EB10719F BDBED569-4797-4DF1-A0F4-6AAB3CD982D8 E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3',
  medium1: '793D81CF-94F2-401A-BA57-92F5A7B2D0C5 B301B821-A1FF-4177-AEE7-76D212191A09 9DCAF9ED-07DC-4A11-8D7F-57B35C25682E 1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90 1E171933-4619-4E11-9A3F-F7608DF75F80 FABFCF23-3B69-468F-B69F-88F6DE6A72F2 10A1B5D5-9B99-4C35-A422-299274C87663',
  medium2: '073A0DAA-6AF3-43AB-8588-CEC1D06C72B9 5C22544A-7EE6-4342-B048-85BDC9FD1C3A 21E4AEA4-8DFA-4A89-87EB-49C32662AFE8 F5AB1C69-6EDB-4FF4-983F-18BD219EF322 00A15C55-8517-42AA-B614-E9B94910E393 7DF18680-E054-41AD-8BC1-D1AEF772440D 93296810-A885-4BE3-A3E7-6D5998CB4A75',
  medium3: '8EC20E35-A176-4012-BC5E-935CFFF8708E 6E25E649-3F16-4E02-A733-19D2CDBF48F0 85BE263C-DBD7-4A20-BB59-AAB30ACAA65A EB344D84-9AFB-497E-A393-DC336BA19D2E EB9631B5-78F2-41C9-869B-9F39066F8104 74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6 2A488322-F2BA-4B5B-9748-0D474271808F',
  medium4: 'D7AC3CCA-C797-4891-BE02-D94E43425B78 69CF1AB2-1976-4502-BF36-3FF5EA218861 8A107856-5554-42FB-B03E-39F5DBC370BA 0505E3EF-67EA-436B-97B2-0124C06EBD24 C4B1156A-380E-4F78-BDF5-A606A8083BF9 22838BEF-8BB2-4498-84A7-C5851F593DF1 16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4',
  dark1: 'E8034E78-7F5D-4C2E-B375-FC64B27BC917 125E5076-3810-47DD-B79F-674D7AD40C01 37CE84F3-28C3-443E-9E96-99CF82512B78 D03447BB-5D67-496B-8E87-E561075AD55C E929F9F4-4A8F-4326-A1B4-22849713DDAB 8FD4443E-F989-4FC4-A0C8-D5A2AF1F390B AF606853-7671-496A-8E4F-DF71F8EC918B',
  // Тёмный стиль 2: без акцента и три пары акцентов.
  dark2: '5202B0CA-FC54-4496-8BCA-5EF66A818D29 0660B408-B3CF-4A94-85FC-2B1E0A45F4A2 91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28 46F890A9-2807-4EBB-B81D-B2AA78EC7F39',
};

const PT = 12700;
const line = (c: string, w = PT, double = false): Border => ({ c, w, ...(double ? { double: true } : {}) });
const all = (b: Border | null): Part['bdr'] => ({ l: b, r: b, t: b, b, h: b, v: b });

function builtin(family: string, n: number, col: Colors): Style {
  const dk = col.dk1, lt = col.lt1;
  /** Основной цвет стиля: акцент или, у стилей без акцента, цвет текста. */
  const a = n ? col[`accent${n}`] : dk;
  const bold = { bold: true };
  const bands = (fill: string): Style => ({ band1H: { fill }, band1V: { fill } });
  switch (family) {
    case 'themed1':
      // «Без акцента» здесь — «Нет стиля, без сетки».
      if (!n) return { whole: { color: dk } };
      return { whole: { color: dk, bdr: all(line(a)) }, ...bands(alpha(a, 0.4)), firstRow: { fill: a, color: lt, ...bold, bdr: { b: line(lt) } }, lastRow: { ...bold, bdr: { t: line(a) } }, firstCol: bold, lastCol: bold };
    case 'themed2':
      // «Без акцента» — «Нет стиля, сетка таблицы».
      if (!n) return { whole: { color: dk, bdr: all(line(dk)) } };
      return { whole: { fill: a, color: lt, bdr: { l: line(tint(a, 0.5)), r: line(tint(a, 0.5)), t: line(tint(a, 0.5)), b: line(tint(a, 0.5)) } }, ...bands(mix(a, '#FFFFFF', 0.2)), firstRow: { ...bold, color: lt, bdr: { b: line(lt, 3 * PT) } }, lastRow: { ...bold, bdr: { t: line(lt, 2 * PT) } }, firstCol: { ...bold, bdr: { r: line(lt, 2 * PT) } }, lastCol: { ...bold, bdr: { l: line(lt, 2 * PT) } } };
    case 'light1':
      return { whole: { color: dk, bdr: { t: line(a), b: line(a) } }, ...bands(alpha(a, 0.2)), firstRow: { ...bold, bdr: { b: line(a) } }, lastRow: { ...bold, bdr: { t: line(a) } }, firstCol: bold, lastCol: bold };
    case 'light2': {
      const band: Part = { bdr: { t: line(a), b: line(a) } };
      return { whole: { color: dk, bdr: { l: line(a), r: line(a), t: line(a), b: line(a) } }, band1H: band, band1V: { bdr: { l: line(a), r: line(a) } }, band2V: { bdr: { l: line(a), r: line(a) } }, firstRow: { fill: a, color: lt, ...bold }, lastRow: { ...bold, bdr: { t: line(a, 4 * PT, true) } }, firstCol: bold, lastCol: bold };
    }
    case 'light3':
      return { whole: { color: dk, bdr: all(line(a)) }, ...bands(alpha(a, 0.2)), firstRow: { color: n ? a : dk, ...bold, bdr: { b: line(a, 2 * PT) } }, lastRow: { ...bold, bdr: { t: line(a, 4 * PT, true) } }, firstCol: bold, lastCol: bold };
    case 'medium1':
      return { whole: { fill: lt, color: dk, bdr: { l: line(a), r: line(a), t: line(a), b: line(a), h: line(a) } }, ...bands(tint(a, 0.2)), firstRow: { fill: a, color: lt, ...bold }, lastRow: { fill: lt, ...bold, bdr: { t: line(a, 4 * PT, true) } }, firstCol: bold, lastCol: bold };
    case 'medium2': {
      const head: Part = { fill: a, color: lt, ...bold };
      return { whole: { fill: tint(a, 0.2), color: dk, bdr: all(line(lt)) }, ...bands(tint(a, 0.4)), firstRow: { ...head, bdr: { b: line(lt, 3 * PT) } }, lastRow: { ...head, bdr: { t: line(lt, 3 * PT) } }, firstCol: head, lastCol: head };
    }
    case 'medium3': {
      const edge: Part = { fill: a, color: lt, ...bold };
      return { whole: { fill: lt, color: dk, bdr: { t: line(dk, 2 * PT), b: line(dk, 2 * PT) } }, ...bands(tint(dk, 0.2)), firstRow: { ...edge, bdr: { b: line(dk, 2 * PT) } }, lastRow: { fill: lt, ...bold, bdr: { t: line(dk, 4 * PT, true) } }, firstCol: edge, lastCol: edge };
    }
    case 'medium4':
      return { whole: { fill: tint(a, 0.2), color: dk, bdr: all(line(a)) }, ...bands(tint(a, 0.4)), firstRow: { fill: tint(a, 0.2), color: n ? a : dk, ...bold }, lastRow: { fill: tint(dk, 0.2), ...bold, bdr: { t: line(dk, 2 * PT) } }, firstCol: bold, lastCol: bold };
    case 'dark1': {
      const body = n ? a : tint(dk, 0.2), strong = n ? shade(a, 0.6) : tint(dk, 0.6);
      return { whole: { fill: body, color: n ? lt : dk }, ...bands(n ? shade(a, 0.4) : tint(dk, 0.4)), firstRow: { fill: dk, color: lt, ...bold, bdr: { b: line(lt, 3 * PT) } }, lastRow: { fill: n ? shade(body, 0.6) : dk, ...bold, color: lt, bdr: { t: line(lt, 3 * PT) } }, firstCol: { fill: strong, ...bold, bdr: { r: line(lt, 3 * PT) } }, lastCol: { fill: strong, ...bold, bdr: { l: line(lt, 3 * PT) } } };
    }
    default: {
      // dark2: n — номер пары (1: акценты 1 и 2, 2: 3 и 4, 3: 5 и 6).
      const body = n ? col[`accent${2 * n - 1}`] : dk, head = n ? col[`accent${2 * n}`] : dk;
      return { whole: { fill: tint(body, 0.2), color: dk }, ...bands(tint(body, 0.4)), firstRow: { fill: head, color: lt, ...bold }, lastRow: { fill: tint(body, 0.2), ...bold, bdr: { t: line(dk, 4 * PT, true) } }, firstCol: bold, lastCol: bold };
    }
  }
}

// У двух стилей в разных источниках разные окончания GUID: понимаем оба.
const ALIASES: Record<string, string> = { '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}': '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}', '{93296810-A885-4BE3-A3E7-6D5BEEA58F35}': '{93296810-A885-4BE3-A3E7-6D5998CB4A75}' };

// ---------- свои стили файла ----------

const kid = (e: Element | undefined, name: string) => (e ? [...e.children].find((c) => c.localName === name) : undefined);

function xmlColor(holder: Element | undefined, col: Colors): string | undefined {
  const c = holder && [...holder.children].find((e) => ['srgbClr', 'schemeClr', 'prstClr', 'sysClr'].includes(e.localName));
  if (!c) return undefined;
  const v = c.getAttribute('val') ?? '';
  let out = c.localName === 'srgbClr' ? `#${v.toUpperCase()}` : c.localName === 'sysClr' ? `#${c.getAttribute('lastClr') ?? '000000'}`
    : c.localName === 'prstClr' ? (v === 'white' ? '#FFFFFF' : '#000000') : col[({ tx1: 'dk1', tx2: 'dk2', bg1: 'lt1', bg2: 'lt2' } as Record<string, string>)[v] ?? v] ?? '#000000';
  const val = (n: string) => { const e = kid(c, n); return e ? Number(e.getAttribute('val')) / 100000 : undefined; };
  const t = val('tint'), s = val('shade'), mod = val('lumMod'), off = val('lumOff'), al = val('alpha');
  if (t !== undefined) out = tint(out, t);
  if (s !== undefined) out = shade(out, s);
  if (mod !== undefined || off !== undefined) out = lum(out, mod ?? 1, off ?? 0);
  return al === undefined ? out : alpha(out, al);
}

function xmlBorder(e: Element | undefined, col: Colors): Border | null | undefined {
  if (!e) return undefined;
  const ref = kid(e, 'lnRef');
  if (ref) { const c = xmlColor(ref, col); return c && ref.getAttribute('idx') !== '0' ? line(c) : null; }
  const ln = kid(e, 'ln');
  const c = xmlColor(kid(ln, 'solidFill'), col);
  return c ? line(c, Number(ln!.getAttribute('w')) || PT, ln!.getAttribute('cmpd') === 'dbl') : null;
}

function custom(el: Element, col: Colors): Style {
  const out: Style = {};
  const names: [string, PartName][] = [['wholeTbl', 'whole'], ['band1H', 'band1H'], ['band2H', 'band2H'], ['band1V', 'band1V'], ['band2V', 'band2V'], ['firstRow', 'firstRow'], ['lastRow', 'lastRow'], ['firstCol', 'firstCol'], ['lastCol', 'lastCol']];
  const sides: [string, Side][] = [['left', 'l'], ['right', 'r'], ['top', 't'], ['bottom', 'b'], ['insideH', 'h'], ['insideV', 'v']];
  for (const [tag, key] of names) {
    const p = kid(el, tag);
    if (!p) continue;
    const part: Part = {};
    const tx = kid(p, 'tcTxStyle'), tc = kid(p, 'tcStyle'), fill = kid(tc, 'fill');
    if (tx?.getAttribute('b') === 'on') part.bold = true;
    const color = xmlColor(tx, col);
    if (color) part.color = color;
    if (kid(fill, 'noFill')) part.fill = null;
    else { const f = xmlColor(kid(fill, 'solidFill') ?? kid(tc, 'fillRef'), col); if (f) part.fill = f; }
    const bdr = kid(tc, 'tcBdr');
    for (const [name, side] of sides) {
      const b = xmlBorder(kid(bdr, name), col);
      if (b !== undefined) (part.bdr ??= {})[side] = b;
    }
    out[key] = part;
  }
  return out;
}

let parsed: { xml: string; doc: Document } | null = null;
const ownStyle = (xml: string | undefined, id: string): Element | undefined => {
  if (!xml) return undefined;
  if (parsed?.xml !== xml) parsed = { xml, doc: new DOMParser().parseFromString(xml, 'application/xml') };
  return [...parsed.doc.getElementsByTagName('*')].find((e) => e.localName === 'tblStyle' && e.getAttribute('styleId') === id);
};

const BUILTIN = new Map<string, readonly [string, number]>(Object.entries(IDS).flatMap(([family, ids]) => ids.split(' ').map((g, n) => [`{${g}}`, [family, n] as const] as const)));
for (const [other, id] of Object.entries(ALIASES)) BUILTIN.set(other, BUILTIN.get(id)!);

/** Знаем ли стиль: встроенный или описанный в файле. */
export const knownStyle = (id: string, xml?: string): boolean => BUILTIN.has(id.toUpperCase()) || !!ownStyle(xml, id);

// ---------- ячейки ----------

export interface CellLook { fill: string | null; color: string; bold: boolean; bdr: { l: Border | null; r: Border | null; t: Border | null; b: Border | null } }

/** Оформление каждой ячейки таблицы: стиль с учётом признаков строк и столбцов, поверх него свои границы ячеек. */
export function tableLooks(t: Table, colors: Colors = OFFICE_COLORS, xml?: string): CellLook[][] {
  const col = { ...OFFICE_COLORS, ...colors };
  const id = t.styleId ?? DEFAULT_STYLE;
  const own = ownStyle(xml, id);
  const known = BUILTIN.get(id.toUpperCase()) ?? BUILTIN.get(DEFAULT_STYLE)!;
  const style = own ? custom(own, col) : builtin(known[0], known[1], col);
  const rows = t.rows.length, cols = t.cols.length;
  const parts = (r: number, c: number): { p: Part; rank: number; box: [number, number, number, number] }[] => {
    const out: { p: Part; rank: number; box: [number, number, number, number] }[] = [];
    const add = (name: PartName, rank: number, box: [number, number, number, number]) => { const p = style[name]; if (p) out.push({ p, rank, box }); };
    add('whole', 0, [0, 0, rows - 1, cols - 1]);
    const firstRow = !!t.firstRow && r === 0, lastRow = !!t.lastRow && r === rows - 1;
    const firstCol = !!t.firstCol && c === 0, lastCol = !!t.lastCol && c === cols - 1;
    if (t.bandCol && !firstCol && !lastCol) add((c - (t.firstCol ? 1 : 0)) % 2 ? 'band2V' : 'band1V', 1, [0, c, rows - 1, c]);
    if (t.bandRow && !firstRow && !lastRow) add((r - (t.firstRow ? 1 : 0)) % 2 ? 'band2H' : 'band1H', 2, [r, 0, r, cols - 1]);
    if (lastCol) add('lastCol', 3, [0, c, rows - 1, c]);
    if (firstCol) add('firstCol', 4, [0, c, rows - 1, c]);
    if (lastRow) add('lastRow', 5, [r, 0, r, cols - 1]);
    if (firstRow) add('firstRow', 6, [r, 0, r, cols - 1]);
    return out;
  };
  const grid = t.rows.map((row, r) => row.cells.map((cell, c) => {
    const r1 = r + (cell.rowSpan ?? 1) - 1, c1 = c + (cell.gridSpan ?? 1) - 1;
    const look = { fill: null as string | null, color: col.dk1, bold: false };
    const edge: Record<'l' | 'r' | 't' | 'b', { b: Border | null; rank: number }> = { l: { b: null, rank: -1 }, r: { b: null, rank: -1 }, t: { b: null, rank: -1 }, b: { b: null, rank: -1 } };
    for (const { p, rank, box: [top, left, bottom, right] } of parts(r, c)) {
      if (p.fill !== undefined) look.fill = p.fill;
      if (p.color) look.color = p.color;
      if (p.bold) look.bold = true;
      // Край области берёт внешнюю границу части стиля, стык внутри неё — внутреннюю.
      const at: [keyof typeof edge, boolean, Side][] = [['t', r <= top, 'h'], ['b', r1 >= bottom, 'h'], ['l', c <= left, 'v'], ['r', c1 >= right, 'v']];
      for (const [side, outer, inner] of at) {
        const b = p.bdr?.[outer ? side : inner];
        if (b !== undefined) edge[side] = { b, rank };
      }
    }
    return { ...look, edge };
  }));
  return grid.map((row, r) => row.map((x, c) => {
    const cell = t.rows[r].cells[c];
    // Общая граница соседей — от той части стиля, что главнее (низ заголовка важнее верха строки под ним).
    const near: Record<'l' | 'r' | 't' | 'b', { b: Border | null; rank: number } | undefined> = {
      t: grid[r - 1]?.[c]?.edge.b, b: grid[r + (cell.rowSpan ?? 1)]?.[c]?.edge.t, l: row[c - 1]?.edge.r, r: row[c + (cell.gridSpan ?? 1)]?.edge.l,
    };
    const pick = (s: 'l' | 'r' | 't' | 'b') => {
      const own = cell.borders?.[s];
      return own !== undefined ? own : (near[s] && near[s]!.rank > x.edge[s].rank ? near[s]!.b : x.edge[s].b);
    };
    return { fill: x.fill, color: x.color, bold: x.bold, bdr: { l: pick('l'), r: pick('r'), t: pick('t'), b: pick('b') } };
  }));
}
