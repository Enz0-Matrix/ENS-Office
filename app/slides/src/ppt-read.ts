// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтение .ppt (PowerPoint 97–2003, [MS-PPT] и [MS-ODRAW]) в модель ENS-Slides. Только открытие: сохраняется всегда новый
// .pptx, исходный файл не меняется. Всё, что не перенесено, считается и попадает в meta.lossy.

import { readCfb } from '../../shared/src/cfb';
import type { Cell, CustCmd, CustPath, Fill, Line, Obj, Para, Pres, Run, Slide, TextBody } from './model';
import { newSlideId } from './model';
import { shapePath } from './geometry';

/** Запись потока: заголовок 8 байт и тело; у контейнера (ver = 0xF) тело — вложенные записи. */
interface Rec { type: number; ver: number; inst: number; data: Uint8Array }

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const i16 = (b: Uint8Array, i: number) => (u16(b, i) << 16) >> 16;
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const i32 = (b: Uint8Array, i: number) => u32(b, i) | 0;

function recAt(b: Uint8Array, o: number): Rec | null {
  if (o < 0 || o + 8 > b.length) return null;
  const vi = u16(b, o), len = u32(b, o + 4);
  return { ver: vi & 15, inst: vi >> 4, type: u16(b, o + 2), data: b.subarray(o + 8, Math.min(b.length, o + 8 + len)) };
}
function children(r: Rec | undefined): Rec[] {
  const out: Rec[] = [];
  if (!r) return out;
  for (let o = 0; o + 8 <= r.data.length;) {
    const c = recAt(r.data, o)!;
    out.push(c);
    o += 8 + u32(r.data, o + 4);
  }
  return out;
}
const child = (r: Rec | undefined, type: number, inst?: number) => children(r).find((c) => c.type === type && (inst === undefined || c.inst === inst));
/** Все записи вида type на любой глубине. */
function deep(r: Rec, type: number, depth = 0, out: Rec[] = []): Rec[] {
  if (r.type === type) out.push(r);
  if (r.ver === 15 && depth < 32) for (const c of children(r)) deep(c, type, depth + 1, out);
  return out;
}

const utf16 = (b: Uint8Array) => new TextDecoder('utf-16le').decode(b);
/** Мастер-единицы (576 на дюйм) → EMU. */
const emu = (v: number) => Math.round(v * 1587.5);

// ---------- оформление текста ----------

interface PF { bullet?: boolean; char?: string; align?: number }
interface CF { b?: boolean; i?: boolean; u?: boolean; font?: number; size?: number; color?: Uint8Array; pos?: number }

/** TextPFException: поля идут в порядке, заданном форматом, и только те, что отмечены в маске. */
function readPF(b: Uint8Array, o: number): [PF, number] {
  const mask = u32(b, o);
  o += 4;
  const p: PF = {};
  if (mask & 0xf) { if (mask & 1) p.bullet = !!(u16(b, o) & 1); o += 2; }
  if (mask & 0x80) { p.char = String.fromCharCode(u16(b, o)); o += 2; }
  if (mask & 0x10) o += 2;
  if (mask & 0x40) o += 2;
  if (mask & 0x20) o += 4;
  if (mask & 0x800) { p.align = u16(b, o); o += 2; }
  for (const bit of [0x1000, 0x2000, 0x4000, 0x100, 0x400, 0x8000]) if (mask & bit) o += 2;
  if (mask & 0x100000) o += 2 + u16(b, o) * 4;
  if (mask & 0x10000) o += 2;
  if (mask & 0xe0000) o += 2;
  if (mask & 0x200000) o += 2;
  return [p, o];
}
function readCF(b: Uint8Array, o: number): [CF, number] {
  const mask = u32(b, o);
  o += 4;
  const c: CF = {};
  if (mask & 0xffff) {
    const s = u16(b, o);
    if (mask & 1) c.b = !!(s & 1);
    if (mask & 2) c.i = !!(s & 2);
    if (mask & 4) c.u = !!(s & 4);
    o += 2;
  }
  if (mask & 0x10000) { c.font = u16(b, o); o += 2; }
  if (mask & 0x200000) o += 2;
  if (mask & 0x400000) o += 2;
  if (mask & 0x800000) o += 2;
  if (mask & 0x20000) { c.size = i16(b, o); o += 2; }
  if (mask & 0x40000) { c.color = b.subarray(o, o + 4); o += 4; }
  if (mask & 0x80000) { c.pos = i16(b, o); o += 2; }
  return [c, o];
}

type Levels = { pf: PF; cf: CF }[];
function readMasterStyle(r: Rec): Levels {
  const out: Levels = [];
  const b = r.data;
  let o = 2;
  for (let i = 0; i < Math.min(u16(b, 0), 5) && o + 8 <= b.length; i++) {
    if (r.inst >= 5) o += 2;
    const [pf, o1] = readPF(b, o);
    const [cf, o2] = readCF(b, o1);
    o = o2;
    out.push({ pf: { ...out[i - 1]?.pf, ...pf }, cf: { ...out[i - 1]?.cf, ...cf } });
  }
  return out;
}

// ---------- общее состояние ----------

interface Master { styles: Map<number, Levels>; scheme: string[]; drawing?: Rec }
interface Text { type: number; text: string; style?: Uint8Array; links: { from: number; to: number; id: number }[]; fields: number[] }
interface Ctx {
  stream: Uint8Array;
  persist: Map<number, number>;
  fonts: string[];
  /** Картинки по номеру в BStore (с 1). */
  blips: (string | undefined)[];
  links: Map<number, string>;
  other?: Levels;
  lossy: Set<string>;
  media: Record<string, string>;
  // текущий слайд
  scheme: string[];
  styles: Map<number, Levels>;
  outline: Text[];
  number: number;
  nextId: number;
}
const lose = (ctx: Ctx, what: string) => ctx.lossy.add(what);

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

function schemeOf(container: Rec | undefined): string[] {
  const a = child(container, 0x7f0, 1);
  if (!a || a.data.length < 32) return ['#FFFFFF', '#000000', '#808080', '#000000', '#BBE0E3', '#333399', '#009999', '#99CC00'];
  return Array.from({ length: 8 }, (_, i) => hex(a.data[i * 4], a.data[i * 4 + 1], a.data[i * 4 + 2]));
}

/** Цвет фигуры (OfficeArtCOLORREF): прямой или номер в цветовой схеме слайда. */
function odrawColor(ctx: Ctx, v: number): string {
  if (v >>> 24 & 0x08) return ctx.scheme[v & 7];
  return hex(v & 255, (v >>> 8) & 255, (v >>> 16) & 255);
}
/** Цвет текста (ColorIndexStruct). */
const textColor = (ctx: Ctx, c: Uint8Array) => (c[3] === 0xfe ? hex(c[0], c[1], c[2]) : c[3] < 8 ? ctx.scheme[c[3]] : undefined);

// ---------- текст ----------

/** Текстовые атомы подряд: после каждого TextHeaderAtom идут его текст, оформление и ссылки. */
function readTexts(list: Rec[]): Text[] {
  const out: Text[] = [];
  let cur: Text | undefined;
  let link = 0;
  for (const r of list) {
    if (r.type === 0xf9f) { cur = { type: u32(r.data, 0), text: '', links: [], fields: [] }; out.push(cur); }
    if (!cur) continue;
    if (r.type === 0xfa0) cur.text = utf16(r.data);
    else if (r.type === 0xfa8) cur.text = Array.from(r.data, (c) => String.fromCharCode(c)).join('');
    else if (r.type === 0xfa1) cur.style = r.data;
    else if (r.type === 0xff2) link = u32(child(r, 0xff3)?.data ?? new Uint8Array(8), 4);
    else if (r.type === 0xfdf && link) cur.links.push({ from: i32(r.data, 0), to: i32(r.data, 4), id: link });
    else if ([0xfd8, 0xff7, 0xff8, 0xff9, 0xffa, 0x1015].includes(r.type)) cur.fields.push(r.type === 0xfd8 ? u32(r.data, 0) : -1);
  }
  return out;
}

/** Отрезки оформления абзацев и знаков: [конец отрезка, свойства, уровень]. */
function styleRuns(t: Text): { pf: [number, PF, number][]; cf: [number, CF][] } {
  const pf: [number, PF, number][] = [], cf: [number, CF][] = [];
  const b = t.style;
  if (!b) return { pf, cf };
  const total = t.text.length + 1;
  let o = 0, at = 0;
  while (at < total && o + 10 <= b.length) {
    at += u32(b, o);
    const level = u16(b, o + 4);
    const [p, next] = readPF(b, o + 6);
    pf.push([at, p, level]);
    o = next;
  }
  at = 0;
  while (at < total && o + 8 <= b.length) {
    at += u32(b, o);
    const [c, next] = readCF(b, o + 4);
    cf.push([at, c]);
    o = next;
  }
  return { pf, cf };
}

/** Уровни образца для вида текста: «по центру», «половина» и т. п. уточняют заголовок или текст. */
function levelsFor(ctx: Ctx, type: number): Levels {
  const base = type === 6 ? 0 : type === 5 || type === 7 || type === 8 ? 1 : type;
  const a = base === 4 ? ctx.other : ctx.styles.get(base);
  const own = type === base ? undefined : ctx.styles.get(type);
  return Array.from({ length: 5 }, (_, i) => {
    const x = a?.[i] ?? a?.[0], y = own?.[i] ?? own?.[0];
    return { pf: { ...x?.pf, ...y?.pf }, cf: { ...x?.cf, ...y?.cf } };
  });
}

function textBody(ctx: Ctx, t: Text): TextBody {
  const levels = levelsFor(ctx, t.type);
  const runs = styleRuns(t);
  const runOf = (c: CF): Omit<Run, 'text'> => {
    const r: Omit<Run, 'text'> = {};
    if (c.b !== undefined) r.b = c.b;
    if (c.i) r.i = true;
    if (c.u) r.u = true;
    if (c.size) r.size = c.size;
    const col = c.color && textColor(ctx, c.color);
    if (col) r.color = col;
    const f = c.font !== undefined ? ctx.fonts[c.font] : undefined;
    if (f) r.font = f;
    if (c.pos) r.base = c.pos > 0 ? 'sup' : 'sub';
    return r;
  };
  let text = t.text;
  if (t.fields.length) {
    lose(ctx, 'поля (номер слайда, дата) стали обычным текстом');
    for (const p of t.fields) if (p >= 0 && p < text.length) text = text.slice(0, p) + String.fromCharCode(0xe000) + text.slice(p + 1);
  }
  const paras: Para[] = [];
  let start = 0;
  for (const line of text.split('\r')) {
    const end = start + line.length;
    const [, own, level] = runs.pf.find((x) => x[0] > start) ?? [0, {} as PF, 0];
    const lv = levels[Math.min(level, 4)];
    const pf = { ...lv.pf, ...own };
    const p: Para = { runs: [] };
    for (let pos = start; pos < end;) {
      const cr = runs.cf.find((x) => x[0] > pos);
      const link = t.links.find((l) => pos >= l.from && pos < l.to);
      let stop = Math.min(end, cr?.[0] ?? end, link?.to ?? end);
      for (const l of t.links) if (l.from > pos) stop = Math.min(stop, l.from);
      const brk = text.slice(pos, stop).indexOf('\v');
      if (brk >= 0) stop = pos + brk;
      if (stop > pos) {
        const run: Run = { text: text.slice(pos, stop).replaceAll(String.fromCharCode(0xe000), String(ctx.number)), ...runOf({ ...lv.cf, ...cr?.[1] }) };
        const href = link && ctx.links.get(link.id);
        if (href) run.href = href;
        p.runs.push(run);
      }
      if (brk >= 0) { p.runs.push({ text: '\n' }); stop++; }
      pos = stop;
    }
    if (pf.align === 1) p.align = 'ctr'; else if (pf.align === 2) p.align = 'r'; else if (pf.align === 3) p.align = 'just';
    if (level) p.level = level;
    p.bullet = pf.bullet && p.runs.length ? (pf.char && pf.char.charCodeAt(0) >= 32 && pf.char.charCodeAt(0) < 0xf000 ? pf.char : '•') : null;
    const size = (runs.cf.find((x) => x[0] > start)?.[1].size) ?? lv.cf.size;
    if (size) p.endSize = size;
    paras.push(p);
    start = end + 1;
  }
  const d = runOf(levels[0].cf);
  const body: TextBody = { paras, defSize: d.size ?? 18 };
  if (d.color) body.defColor = d.color;
  if (d.font) body.defFont = d.font;
  if (d.b) body.defBold = true;
  return body;
}

// ---------- фигуры ----------

const GEOM: Record<number, string> = {
  1: 'rect', 2: 'roundRect', 3: 'ellipse', 4: 'diamond', 5: 'triangle', 6: 'rtTriangle', 7: 'parallelogram', 8: 'trapezoid', 9: 'hexagon', 10: 'octagon',
  11: 'plus', 12: 'star5', 13: 'rightArrow', 15: 'homePlate', 16: 'cube', 20: 'line', 22: 'can', 23: 'donut', 32: 'straightConnector1', 33: 'bentConnector2', 34: 'bentConnector3', 38: 'curvedConnector3',
  55: 'chevron', 56: 'pentagon', 57: 'noSmoking', 58: 'star8', 61: 'wedgeRectCallout', 62: 'wedgeRoundRectCallout', 63: 'wedgeEllipseCallout', 66: 'leftArrow', 67: 'downArrow', 68: 'upArrow', 69: 'leftRightArrow', 70: 'upDownArrow',
  74: 'heart', 84: 'bevel', 92: 'star4', 96: 'smileyFace', 106: 'cloudCallout', 109: 'flowChartProcess', 110: 'flowChartDecision', 111: 'flowChartInputOutput', 114: 'flowChartDocument', 116: 'flowChartTerminator', 120: 'flowChartConnector', 176: 'flowChartAlternateProcess', 183: 'sun', 184: 'moon',
};

interface Props { get(id: number): number | undefined; blob(id: number): Uint8Array | undefined }

/** Свойства фигуры из всех FOPT: простые значения и «длинные» данные, идущие за таблицей. */
function props(sp: Rec): Props {
  const vals = new Map<number, number>(), blobs = new Map<number, Uint8Array>();
  for (const r of children(sp)) {
    if (![0xf00b, 0xf121, 0xf122].includes(r.type)) continue;
    let tail = r.inst * 6;
    for (let i = 0; i < r.inst && i * 6 + 6 <= r.data.length; i++) {
      const id = u16(r.data, i * 6), v = u32(r.data, i * 6 + 2);
      vals.set(id & 0x3fff, v);
      if (id & 0x8000) {
        let len = v;
        // Известная особенность формата: у массивов (точки и отрезки контура) длина бывает записана без 6 байт заголовка.
        if (((id & 0x3fff) === 325 || (id & 0x3fff) === 326) && tail + 6 <= r.data.length) {
          const cb = u16(r.data, tail + 4);
          if (v === u16(r.data, tail) * (cb === 0xfff0 ? 4 : cb)) len += 6;
        }
        blobs.set(id & 0x3fff, r.data.subarray(tail, tail + len));
        tail += len;
      }
    }
  }
  return { get: (id) => vals.get(id), blob: (id) => blobs.get(id) };
}

/** Логический признак свойства: действует, только если отмечен и его бит «задано» (старшее слово). */
const flag = (v: number | undefined, bit: number, def: boolean) => (v !== undefined && v & (bit << 16) ? !!(v & bit) : def);

function freeform(p: Props): CustPath | null {
  const vb = p.blob(325), sb = p.blob(326);
  if (!vb || vb.length < 6) return null;
  const size = u16(vb, 4) === 0xfff0 ? 4 : u16(vb, 4);
  const pts: [number, number][] = [];
  for (let o = 6; o + size <= vb.length; o += size) pts.push(size === 8 ? [i32(vb, o), i32(vb, o + 4)] : [i16(vb, o), i16(vb, o + 2)]);
  // Значения 0x8000xxxx — ссылки на формулы фигуры: их не вычисляем.
  if (!pts.length || pts.some(([x, y]) => Math.abs(x) > 0x40000000 || Math.abs(y) > 0x40000000)) return null;
  const x0 = (p.get(320) ?? 0) | 0, y0 = (p.get(321) ?? 0) | 0;
  // Если размер поля контура нулевой, берём крайние точки.
  const w = ((p.get(322) ?? 21600) | 0) - x0 || Math.max(...pts.map((q) => q[0])) - x0;
  const h = ((p.get(323) ?? 21600) | 0) - y0 || Math.max(...pts.map((q) => q[1])) - y0;
  if (!w || !h) return null;
  const n = ([x, y]: [number, number]): [number, number] => [(x - x0) / w, (y - y0) / h];
  const cmds: CustCmd[] = [];
  let i = 0, closed = false;
  if (!sb || sb.length < 6) {
    pts.forEach((q, k) => cmds.push([k ? 'L' : 'M', ...n(q)]));
  } else {
    for (let o = 6; o + 2 <= sb.length; o += 2) {
      const v = u16(sb, o), type = v >> 13, count = v & 0x1fff;
      if (type === 0) for (let k = 0; k < Math.max(1, count) && i < pts.length; k++) cmds.push(['L', ...n(pts[i++])]);
      else if (type === 1) for (let k = 0; k < Math.max(1, count) && i + 3 <= pts.length; k++, i += 3) cmds.push(['C', ...n(pts[i]), ...n(pts[i + 1]), ...n(pts[i + 2])]);
      else if (type === 2) { if (i < pts.length) cmds.push(['M', ...n(pts[i++])]); }
      else if (type === 3) { cmds.push(['Z']); closed = true; }
      else if (type === 4) break;
      else if (((v >> 8) & 31) >= 1 && ((v >> 8) & 31) <= 8) return null; // дуги не разбираем
    }
  }
  return cmds.length ? { cmds, fill: closed, stroke: true } : null;
}

function fillOf(ctx: Ctx, p: Props, filled: boolean): Fill {
  if (!flag(p.get(447), 0x10, filled)) return null;
  const type = p.get(384) ?? 0, a = odrawColor(ctx, p.get(385) ?? 0xffffff);
  if (type === 2 || type === 3) {
    const key = ctx.blips[(p.get(390) ?? 0) - 1];
    if (key) return { pic: key };
    lose(ctx, 'заливки рисунком');
    return a;
  }
  if (type >= 4) {
    const b = odrawColor(ctx, p.get(387) ?? 0xffffff);
    lose(ctx, 'градиентные заливки (направление и переходы приблизительные)');
    const angle = ((p.get(395) ?? 0) | 0) / 65536;
    return { angle: (((90 - angle) % 360) + 360) % 360, stops: [{ pos: 0, color: a }, { pos: 1, color: b }] };
  }
  if (type === 1) lose(ctx, 'узорные заливки (показаны сплошным цветом)');
  const op = (p.get(386) ?? 65536) / 65536;
  return op < 1 ? `${a}${Math.round(Math.max(0, op) * 255).toString(16).padStart(2, '0').toUpperCase()}` : a;
}

function lineOf(ctx: Ctx, p: Props, lined: boolean): Line | null {
  if (!flag(p.get(511), 8, lined)) return null;
  const line: Line = { color: odrawColor(ctx, p.get(448) ?? 0), width: p.get(459) ?? 9525 };
  if (p.get(462)) line.dash = 'dash';
  const end = (v: number | undefined) => (v ? { t: ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'][v] ?? 'triangle' } : undefined);
  const head = end(p.get(464)), tail = end(p.get(465));
  if (head) line.head = head;
  if (tail) line.tail = tail;
  return line;
}

type Box = { x: number; y: number; w: number; h: number };
type MapBox = (b: Box) => Box;

/** Привязка фигуры: на слайде (мастер-единицы) или внутри группы (её координаты). */
function anchor(sp: Rec, map: MapBox): Box | null {
  const c = child(sp, 0xf00f);
  if (c) return map({ x: i32(c.data, 0), y: i32(c.data, 4), w: i32(c.data, 8) - i32(c.data, 0), h: i32(c.data, 12) - i32(c.data, 4) });
  const a = child(sp, 0xf010);
  if (!a) return null;
  const [t, l, r, b] = a.data.length >= 16 ? [0, 4, 8, 12].map((o) => i32(a.data, o)) : [0, 2, 4, 6].map((o) => i16(a.data, o));
  return { x: l, y: t, w: r - l, h: b - t };
}

interface Shape { obj: Obj }

function readShape(ctx: Ctx, sp: Rec, map: MapBox, decor: boolean): Shape | null {
  const fsp = child(sp, 0xf00a);
  if (!fsp) return null;
  const flags = u32(fsp.data, 4), type = fsp.inst;
  if (flags & (8 | 4 | 0x400)) return null;
  const box = anchor(sp, map);
  if (!box) return null;
  const p = props(sp);
  const o: Obj = { id: ctx.nextId++, kind: 'shape', x: emu(box.x), y: emu(box.y), w: emu(box.w), h: emu(box.h) };
  const name = p.blob(896);
  if (name) o.name = utf16(name).replace(/\0+$/, '');
  if (flags & 0x40) o.flipH = true;
  if (flags & 0x80) o.flipV = true;
  const rot = ((((p.get(4) ?? 0) | 0) / 65536) % 360 + 360) % 360;
  if (rot) {
    o.rot = Math.round(rot * 100) / 100;
    // При повороте около 90° и 270° в файле записан уже повёрнутый прямоугольник.
    if ((rot >= 45 && rot < 135) || (rot >= 225 && rot < 315)) Object.assign(o, { x: Math.round(o.x + (o.w - o.h) / 2), y: Math.round(o.y + (o.h - o.w) / 2), w: o.h, h: o.w });
  }
  const data = child(sp, 0xf011);
  const holder = child(data, 0xbc3);
  if (decor && holder) return null;
  const place = holder ? holder.data[4] : 0;
  if (child(data, 0xff2)) lose(ctx, 'действия по щелчку по объектам');
  if (child(data, 0x1014)) lose(ctx, 'анимации объектов');

  // Текст: свой или ссылка на текст заполнителя из оглавления слайдов.
  const tb = child(sp, 0xf00d);
  let text: Text | undefined;
  if (tb) {
    const inner = children(tb);
    const ref = inner.find((r) => r.type === 0xf9e);
    text = ref ? ctx.outline[u32(ref.data, 0)] : readTexts(inner)[0];
    if (ref && text) text = { ...text, links: [...text.links, ...readTexts([{ ...ref, type: 0xf9f }, ...inner])[0]?.links ?? []] };
  }
  const isPic = type === 75 || (p.get(260) !== undefined && !text);
  const isLine = type === 20 || (type >= 32 && type <= 40);

  if (flags & 0x10 || child(data, 0xbc1)) {
    lose(ctx, 'вложенные объекты, диаграммы, видео и звук (остался только рисунок-заместитель)');
    const key = ctx.blips[(p.get(260) ?? 0) - 1];
    if (key) { o.kind = 'pic'; o.media = key; return { obj: o }; }
    o.geom = 'rect'; o.fill = null; o.line = { color: '#808080', width: 12700, dash: 'dash' };
    o.text = { paras: [{ runs: [{ text: 'Вложенный объект не перенесён' }], align: 'ctr', bullet: null }], anchor: 'ctr', defSize: 14, defColor: '#808080' };
    return { obj: o };
  }
  if (isPic) {
    const key = ctx.blips[(p.get(260) ?? 0) - 1];
    if (!key) { lose(ctx, 'рисунки WMF/EMF/PICT и внешние ссылки на рисунки'); return null; }
    o.kind = 'pic';
    o.media = key;
    if ([256, 257, 258, 259].some((id) => p.get(id))) lose(ctx, 'обрезка рисунков (показан весь рисунок)');
    const line = lineOf(ctx, p, false);
    if (line) o.line = line;
    return { obj: o };
  }

  if (type === 0 || (type === 4095 && p.blob(325))) {
    const path = freeform(p);
    if (path) o.custom = [path]; else { o.geom = 'rect'; lose(ctx, 'контуры с дугами и формулами (стали прямоугольниками)'); }
  } else if (type === 202) {
    o.kind = 'text';
  } else {
    o.geom = GEOM[type] ?? 'rect';
    if (!GEOM[type] || !shapePath(o.geom, 100, 100).known) lose(ctx, 'некоторые фигуры (нарисованы прямоугольником)');
    if (p.get(327) !== undefined) lose(ctx, 'настройки формы фигур (жёлтые ромбы)');
  }
  if (holder) o.kind = 'text';
  o.fill = isLine ? undefined : fillOf(ctx, p, o.kind !== 'text');
  o.line = lineOf(ctx, p, o.kind !== 'text');
  if (flag(p.get(575), 2, false)) o.shadow = true;
  // Заполнители: 13/15 — заголовок, 14 — текст, 16 — подзаголовок.
  if (place === 13 || place === 17) o.ph = 'title';
  else if (place === 15) o.ph = 'ctrTitle';
  else if (place === 16) o.ph = 'subTitle';
  else if (place === 14 || place === 18) o.ph = 'body';

  if (text && (text.text || o.kind === 'text')) {
    o.text = textBody(ctx, text);
    const a = p.get(135) ?? (o.ph === 'title' || o.ph === 'ctrTitle' ? 1 : 0);
    o.text.anchor = a === 1 || a === 4 ? 'ctr' : a === 2 || a === 5 ? 'b' : 't';
    o.text.insets = [p.get(129) ?? 91440, p.get(130) ?? 45720, p.get(131) ?? 91440, p.get(132) ?? 45720];
    if (p.get(133) === 2) o.text.wrap = false;
  }
  if (o.kind === 'text') { if (o.fill === null) delete o.fill; if (o.line === null) delete o.line; if (!o.text) o.text = { paras: [{ runs: [] }], defSize: 18 }; }
  return { obj: o };
}

/** Группа-таблица PowerPoint: ячейки — прямоугольники с текстом, границы — отдельные линии. */
function asTable(group: Obj, cells: Obj[]): Obj {
  const edges = (vals: number[]) => [...new Set(vals.map((v) => Math.round(v / 1600) * 1600))].sort((a, b) => a - b);
  const xs = edges(cells.flatMap((c) => [c.x, c.x + c.w])), ys = edges(cells.flatMap((c) => [c.y, c.y + c.h]));
  const idx = (list: number[], v: number) => list.indexOf(Math.round(v / 1600) * 1600);
  const rows = ys.slice(1).map((y, r) => ({ h: y - ys[r], cells: xs.slice(1).map((): Cell => ({ text: { paras: [{ runs: [] }], defSize: 18 } })) }));
  for (const c of cells) {
    const x0 = idx(xs, c.x), x1 = idx(xs, c.x + c.w), y0 = idx(ys, c.y), y1 = idx(ys, c.y + c.h);
    const head = rows[y0]?.cells[x0];
    if (!head || x1 <= x0 || y1 <= y0) continue;
    if (c.text) head.text = c.text;
    if (c.fill !== undefined) head.fill = c.fill;
    if (x1 - x0 > 1) head.gridSpan = x1 - x0;
    if (y1 - y0 > 1) head.rowSpan = y1 - y0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const t = rows[y].cells[x];
      if (t === head) continue;
      if (x > x0) t.hMerge = true;
      if (y > y0) t.vMerge = true;
      if (y > y0 && head.gridSpan && x === x0) t.gridSpan = head.gridSpan;
      if (x > x0 && head.rowSpan && y === y0) t.rowSpan = head.rowSpan;
    }
  }
  return { ...group, kind: 'table', children: undefined, table: { cols: xs.slice(1).map((x, i) => x - xs[i]), rows } };
}

/** SpgrContainer: первая фигура описывает саму группу, остальные — содержимое. */
function readGroup(ctx: Ctx, spgr: Rec, map: MapBox, decor: boolean, depth = 0): Shape[] {
  const out: Shape[] = [];
  for (const r of children(spgr).slice(1)) {
    if (r.type === 0xf004) { const s = readShape(ctx, r, map, decor); if (s) out.push(s); continue; }
    if (r.type !== 0xf003 || depth > 32) continue;
    const head = child(r, 0xf004);
    const sys = child(head, 0xf009), box = head && anchor(head, map);
    let inner = map;
    if (sys && box) {
      const gx = i32(sys.data, 0), gy = i32(sys.data, 4), gw = i32(sys.data, 8) - gx, gh = i32(sys.data, 12) - gy;
      const sx = gw ? box.w / gw : 1, sy = gh ? box.h / gh : 1;
      inner = (c) => ({ x: box.x + (c.x - gx) * sx, y: box.y + (c.y - gy) * sy, w: c.w * sx, h: c.h * sy });
    }
    const id = ctx.nextId++;
    const kids = readGroup(ctx, r, inner, decor, depth + 1).map((s) => s.obj);
    if (!kids.length) continue;
    const x = Math.min(...kids.map((c) => c.x)), y = Math.min(...kids.map((c) => c.y));
    const g: Obj = { id, kind: 'group', x, y, w: Math.max(...kids.map((c) => c.x + c.w)) - x, h: Math.max(...kids.map((c) => c.y + c.h)) - y, children: kids };
    const table = head && props(head).get(927);
    out.push({ obj: table ? asTable(g, kids.filter((c) => c.geom !== 'line' && !c.geom?.includes('onnector'))) : g });
  }
  return out;
}

const dg = (container: Rec | undefined) => child(child(container, 0x40c), 0xf002);
const shapes = (ctx: Ctx, container: Rec | undefined, decor = false): Shape[] => {
  const root = child(dg(container), 0xf003);
  return root ? readGroup(ctx, root, (b) => b, decor) : [];
};
function background(ctx: Ctx, container: Rec | undefined): Fill | undefined {
  const sp = children(dg(container)).find((r) => r.type === 0xf004);
  if (!sp) return undefined;
  const p = props(sp);
  return p.get(384) === undefined && p.get(385) === undefined ? undefined : fillOf(ctx, p, true) ?? undefined;
}

// ---------- картинки ----------

function readBlips(ctx: Ctx, doc: Rec, pictures: Uint8Array | undefined): void {
  const store = child(child(child(doc, 0x40b), 0xf000), 0xf001);
  children(store).forEach((fbse, i) => {
    ctx.blips[i] = undefined;
    if (fbse.type !== 0xf007 || fbse.data.length < 36) return;
    const offset = u32(fbse.data, 28);
    const blip = fbse.data.length > 44 ? recAt(fbse.data, 36 + fbse.data[33]) : pictures && offset !== 0xffffffff ? recAt(pictures, offset) : null;
    if (!blip) return;
    const kinds: Record<number, [string, string]> = { 0xf01d: ['jpg', 'image/jpeg'], 0xf01e: ['png', 'image/png'], 0xf02a: ['jpg', 'image/jpeg'], 0xf01f: ['bmp', 'image/bmp'] };
    const kind = kinds[blip.type];
    if (!kind) return;
    // Один или два идентификатора (нечётный instance) и байт метки перед самими данными.
    let bytes = blip.data.subarray((blip.inst & 1 ? 32 : 16) + 1);
    if (blip.type === 0xf01f && bytes.length > 40) {
      // DIB без файлового заголовка: дописываем BITMAPFILEHEADER.
      const bits = u16(bytes, 14), colors = u32(bytes, 32) || (bits <= 8 ? 1 << bits : 0);
      const out = new Uint8Array(14 + bytes.length);
      const view = new DataView(out.buffer);
      out.set([0x42, 0x4d]);
      view.setUint32(2, out.length, true);
      view.setUint32(10, 14 + u32(bytes, 0) + colors * 4, true);
      out.set(bytes, 14);
      bytes = out;
    }
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    const key = `ppt${i + 1}.${kind[0]}`;
    ctx.media[key] = `data:${kind[1]};base64,${btoa(bin)}`;
    ctx.blips[i] = key;
  });
}

// ---------- документ ----------

/** Где лежат объекты последней редакции: цепочка UserEditAtom от новых правок к старым. */
function persistMap(stream: Uint8Array, current: Uint8Array): { persist: Map<number, number>; docRef: number } {
  if (current.length >= 16 && u32(current, 12) === 0xf3d1c4df) throw new Error('файл защищён паролем: снимите защиту в той программе, где он создан');
  const persist = new Map<number, number>();
  let docRef = 0;
  const seen = new Set<number>();
  for (let off = current.length >= 20 ? u32(current, 16) : 0; off && !seen.has(off);) {
    seen.add(off);
    const edit = recAt(stream, off);
    if (!edit || edit.type !== 0xff5) break;
    if (edit.data.length >= 32 && u32(edit.data, 28)) throw new Error('файл защищён паролем: снимите защиту в той программе, где он создан');
    docRef ||= u32(edit.data, 16);
    const dir = recAt(stream, u32(edit.data, 12));
    if (dir?.type === 0x1772) {
      for (let o = 0; o + 4 <= dir.data.length;) {
        const head = u32(dir.data, o), first = head & 0xfffff, count = head >>> 20;
        o += 4;
        for (let i = 0; i < count && o + 4 <= dir.data.length; i++, o += 4) if (!persist.has(first + i)) persist.set(first + i, u32(dir.data, o));
      }
    }
    off = u32(edit.data, 8);
  }
  return { persist, docRef };
}

/** Записи оглавления: ссылка на объект, номер слайда и тексты его заполнителей. */
function slideList(doc: Rec, instance: number): { ref: number; id: number; texts: Text[] }[] {
  const list = children(child(doc, 0xff0, instance));
  const out: { ref: number; id: number; recs: Rec[] }[] = [];
  for (const r of list) {
    if (r.type === 0x3f3) out.push({ ref: u32(r.data, 0), id: u32(r.data, 12), recs: [] });
    else out[out.length - 1]?.recs.push(r);
  }
  return out.map((s) => ({ ref: s.ref, id: s.id, texts: readTexts(s.recs) }));
}

export function importPpt(bytes: Uint8Array, title = 'Презентация'): { pres: Pres } {
  let streams: Map<string, Uint8Array>;
  try { streams = readCfb(bytes).streams; } catch { throw new Error('это не файл PowerPoint 97–2003 (.ppt)'); }
  if (streams.has('EncryptedPackage')) throw new Error('файл защищён паролем: снимите защиту в той программе, где он создан');
  const stream = streams.get('PowerPoint Document'), current = streams.get('Current User');
  if (!stream || !current) throw new Error('это не презентация PowerPoint 97–2003 (.ppt)');
  const { persist, docRef } = persistMap(stream, current);
  const at = (ref: number) => (persist.has(ref) ? recAt(stream, persist.get(ref)!) ?? undefined : undefined);
  const doc = at(docRef);
  if (!doc || doc.type !== 0x3e8) throw new Error('файл повреждён: не найдено описание презентации');

  const ctx: Ctx = { stream, persist, fonts: [], blips: [], links: new Map(), lossy: new Set(), media: {}, scheme: schemeOf(undefined), styles: new Map(), outline: [], number: 1, nextId: 2 };
  const env = child(doc, 0x3f2);
  for (const f of deep(doc, 0xfb7)) ctx.fonts[f.inst] = utf16(f.data.subarray(0, 64)).split('\0')[0];
  const other = child(env, 0xfa3, 4);
  if (other) ctx.other = readMasterStyle(other);
  for (const h of deep(doc, 0xfd7)) {
    const id = child(h, 0xfd3), url = child(h, 0xfba, 1) ?? child(h, 0xfba, 0);
    const u = url ? utf16(url.data) : '';
    if (id && /^(https?:|mailto:)/i.test(u)) ctx.links.set(u32(id.data, 0), u);
  }
  readBlips(ctx, doc, streams.get('Pictures'));

  const masterRefs = new Map(slideList(doc, 1).map((m) => [m.id, m.ref]));
  const masters = new Map<number, Master>();
  const masterOf = (id: number, depth = 0): Master => {
    let m = masters.get(id);
    if (m) return m;
    const c = at(masterRefs.get(id) ?? -1);
    // Образец заголовка — обычный слайд: стили текста он берёт у основного образца.
    const parent = c?.type === 0x3ee && depth < 3 ? masterOf(u32(child(c, 0x3ef)?.data ?? new Uint8Array(24), 12), depth + 1) : undefined;
    const styles = new Map(parent?.styles);
    for (const s of children(c)) if (s.type === 0xfa3) styles.set(s.inst, readMasterStyle(s));
    m = { styles, scheme: schemeOf(c), drawing: c };
    masters.set(id, m);
    return m;
  };

  const size = child(doc, 0x3e9);
  if (!size) throw new Error('файл повреждён: нет размера слайда');
  const pres: Pres = { w: emu(i32(size.data, 0)), h: emu(i32(size.data, 4)), slides: [], media: ctx.media, meta: { lossy: [], title, source: 'ppt' } };
  const notes = new Map(slideList(doc, 2).map((n) => [n.id, n]));

  for (const entry of slideList(doc, 0)) {
    const c = at(entry.ref);
    if (!c || c.type !== 0x3ee) { lose(ctx, 'повреждённые слайды (пропущены)'); continue; }
    const atom = child(c, 0x3ef)!.data;
    const master = masterOf(u32(atom, 12));
    const flags = u16(atom, 20);
    ctx.styles = master.styles;
    ctx.scheme = flags & 2 ? master.scheme : schemeOf(c);
    ctx.outline = entry.texts;
    ctx.number = pres.slides.length + 1;
    ctx.nextId = 2;
    const slide: Slide = { id: newSlideId(), objs: [], notes: '' };
    const bg = flags & 4 ? background(ctx, master.drawing) : background(ctx, c);
    if (bg) slide.bg = bg;
    if (flags & 1) {
      const own = ctx.outline;
      ctx.outline = [];
      const decor = shapes(ctx, master.drawing, true).map((s) => s.obj);
      ctx.outline = own;
      decor.forEach((o) => { o.name = `Образец: ${o.name ?? o.id}`; });
      if (decor.length) lose(ctx, 'оформление образца слайдов (сохраняется как обычные объекты)');
      slide.objs.push(...decor);
    }
    slide.objs.push(...shapes(ctx, c).map((s) => s.obj));

    const noteId = u32(atom, 16);
    const note = noteId ? notes.get(noteId) : undefined;
    const nc = note && at(note.ref);
    if (nc) {
      for (const tb of deep(nc, 0x40c).flatMap((d) => findText(d))) {
        const t = readTexts(children(tb))[0];
        if (t?.type === 2) slide.notes = t.text.replace(/[\r\v]/g, '\n').trim();
      }
    }

    const show = child(c, 0x3f9);
    if (show) {
      const time = i32(show.data, 0), dir = show.data[8], effect = show.data[9], f = u16(show.data, 10), speed = show.data[12];
      if (effect === 6 || effect === 23) slide.transition = 'fade';
      else if (effect === 10) slide.transition = 'wipe';
      else if (effect === 20) { slide.transition = 'push'; slide.trArgs = { dir: ['l', 'u', 'r', 'd'][dir] ?? 'l' }; }
      else if (effect !== 0) lose(ctx, 'переходы между слайдами части видов');
      if (slide.transition) slide.trSpd = speed === 0 ? 'slow' : speed === 2 ? 'fast' : 'med';
      if (f & 0x400) slide.advTm = time;
      if (f & 4) lose(ctx, 'скрытые слайды (стали видимыми)');
      if (f & 0x10 && u32(show.data, 4)) lose(ctx, 'звук переходов и анимаций');
    }
    // Анимации PowerPoint 2002+ лежат в дополнительных тегах слайда (узлы времени 0xF144).
    if (deep(c, 0x138b).some((d) => hasRecord(d.data, 0xf13c))) lose(ctx, 'анимации объектов');
    pres.slides.push(slide);
  }
  if (!pres.slides.length) throw new Error('в презентации нет слайдов');
  if (deep(doc, 0x400).some((v) => u32(v.data, 4))) lose(ctx, 'макросы');
  if (deep(doc, 0x7e4).length) lose(ctx, 'звуки');
  if ([...persist.keys()].some((k) => deep(at(k) ?? doc, 0x138b).some((d) => hasRecord(d.data, 0x2ee0)))) lose(ctx, 'примечания');
  if ([...persist.keys()].some((k) => deep(at(k) ?? doc, 0x138b).some((d) => hasRecord(d.data, 0x0fac)))) lose(ctx, 'автонумерация списков (номера могут стать маркерами)');
  pres.meta.lossy = [...ctx.lossy];
  return { pres };
}

/** Надписи рисунка заметок. */
function findText(r: Rec, depth = 0): Rec[] {
  if (r.type === 0xf00d) return [r];
  return depth < 16 && (r.ver === 15 || r.type === 0x40c) ? children(r).flatMap((c) => findText(c, depth + 1)) : [];
}

/** Есть ли запись type в двоичном теге (он хранится атомом, внутри — обычные записи). */
function hasRecord(data: Uint8Array, type: number): boolean {
  for (let o = 0; o + 8 <= data.length; o += 8 + u32(data, o + 4)) {
    if (u16(data, o + 2) === type) return true;
    if ((u16(data, o) & 15) === 15 && hasRecord(data.subarray(o + 8, o + 8 + u32(data, o + 4)), type)) return true;
  }
  return false;
}
