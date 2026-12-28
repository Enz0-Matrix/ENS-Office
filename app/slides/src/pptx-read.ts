// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтение .pptx (PresentationML + DrawingML) в модель ENS-Slides.
// Версия 0.0.1: размеры и положение из макета и образца, тема (цвета и шрифты), фигуры, надписи, рисунки,
// таблицы, диаграммы (по кэшу), группы, заметки, фон, переходы и шаги анимаций. Что не понято, попадает
// в meta.lossy: программа говорит об этом при открытии и не пишет поверх исходного файла (ADR-005).

import { keepElement, type Source } from './keep';
import { unzipSync } from 'fflate';
import type { Sound, AnimClass, AnimEffect, Cell, Chart, PicEffects, CustCmd, CustPath, Fill, Gradient, Line, Obj, Para, Pres, Run, Series, Slide, Step, TextBody } from './model';
import { isEmptyText, newSlideId, SLIDE_H, SLIDE_W } from './model';
import { EXTRA_FX } from './anim-fx';
import { chartSig } from './chartbook';
import { knownStyle, NO_STYLE } from './tablestyle';
import { shapePath } from './geometry';
import { transitionLoss } from './transitions';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const dec = new TextDecoder();
const parse = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const kids = (e: Element | null | undefined, name?: string): Element[] => (e ? [...e.children].filter((c) => !name || c.localName === name) : []);
const kid = (e: Element | null | undefined, name: string): Element | undefined => kids(e, name)[0];
const path = (e: Element | null | undefined, ...names: string[]): Element | undefined => names.reduce<Element | undefined>((x, nm) => kid(x, nm), e ?? undefined);
const num = (v: string | null | undefined, d = 0) => (v == null || v === '' || isNaN(+v) ? d : +v);
const rid = (e: Element, name: string) => e.getAttributeNS(R, name) ?? e.getAttribute(`r:${name}`);

interface Rels { [id: string]: { target: string; type: string; external: boolean; uri: string } }
interface Ctx {
  source: Source;
  files: Record<string, Uint8Array>;
  theme: { colors: Record<string, string>; major: string; minor: string };
  clrMap: Record<string, string>;
  lossy: Map<string, number>;
  media: Record<string, string>;
}

/** custGeom → контуры в долях 0..1. null — есть формулы (gdLst) или непонятные команды: фигуру рисуют прямоугольником. */
export function readCustGeom(cg: Element, shapeW: number, shapeH: number): CustPath[] | null {
  const out: CustPath[] = [];
  for (const p of kids(kid(cg, 'pathLst'), 'path')) {
    const pw = num(p.getAttribute('w')) || shapeW, ph = num(p.getAttribute('h')) || shapeH;
    if (!pw || !ph) return null;
    const cmds: CustCmd[] = [];
    let cx = 0, cy = 0, sx = 0, sy = 0;
    let bad = false;
    const pts = (c: Element): [number, number][] => kids(c, 'pt').map((t) => {
      const x = t.getAttribute('x') ?? '', y = t.getAttribute('y') ?? '';
      if (x === '' || y === '' || isNaN(+x) || isNaN(+y)) bad = true;
      return [+x, +y];
    });
    const nx = (v: number) => v / pw, ny = (v: number) => v / ph;
    for (const c of kids(p)) {
      switch (c.localName) {
        case 'moveTo': { const [a] = pts(c); if (!a) return null; [cx, cy] = a; [sx, sy] = a; cmds.push(['M', nx(cx), ny(cy)]); break; }
        case 'lnTo': { const [a] = pts(c); if (!a) return null; [cx, cy] = a; cmds.push(['L', nx(cx), ny(cy)]); break; }
        case 'quadBezTo': { const [a, b] = pts(c); if (!b) return null; cmds.push(['Q', nx(a[0]), ny(a[1]), nx(b[0]), ny(b[1])]); [cx, cy] = b; break; }
        case 'cubicBezTo': { const [a, b, d] = pts(c); if (!d) return null; cmds.push(['C', nx(a[0]), ny(a[1]), nx(b[0]), ny(b[1]), nx(d[0]), ny(d[1])]); [cx, cy] = d; break; }
        case 'arcTo': {
          const wR = c.getAttribute('wR') ?? '', hR = c.getAttribute('hR') ?? '', st = c.getAttribute('stAng') ?? '', sw = c.getAttribute('swAng') ?? '';
          if ([wR, hR, st, sw].some((v) => v === '' || isNaN(+v))) return null;
          const arc = arcToCubics(cx, cy, +wR, +hR, (+st / 60000) * Math.PI / 180, (+sw / 60000) * Math.PI / 180);
          for (const s of arc.segs) cmds.push(['C', nx(s[0]), ny(s[1]), nx(s[2]), ny(s[3]), nx(s[4]), ny(s[5])]);
          [cx, cy] = arc.end;
          break;
        }
        case 'close': cmds.push(['Z']); cx = sx; cy = sy; break;
        default: return null;
      }
      if (bad) return null;
    }
    out.push({ cmds, fill: p.getAttribute('fill') !== 'none', stroke: p.getAttribute('stroke') !== '0' && p.getAttribute('stroke') !== 'false' });
  }
  return out.length ? out : null;
}

/** Дуга DrawingML (arcTo: углы «видимые», от текущей точки) → кубические кривые Безье. */
function arcToCubics(x0: number, y0: number, wR: number, hR: number, st: number, sw: number): { segs: number[][]; end: [number, number] } {
  const par = (a: number) => Math.atan2(wR * Math.sin(a), hR * Math.cos(a));
  const t1 = par(st);
  let dt = par(st + sw) - t1;
  if (Math.abs(sw) >= 2 * Math.PI - 1e-9) dt = sw;
  else {
    while (sw > 0 && dt < 0) dt += 2 * Math.PI;
    while (sw < 0 && dt > 0) dt -= 2 * Math.PI;
  }
  const cx = x0 - wR * Math.cos(t1), cy = y0 - hR * Math.sin(t1);
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const d = dt / n, k = (4 / 3) * Math.tan(d / 4);
  const segs: number[][] = [];
  let t = t1;
  for (let i = 0; i < n; i++) {
    const t2 = t + d;
    const p = (a: number, dx: number, dy: number, f: number) => [cx + wR * (Math.cos(a) + f * dx), cy + hR * (Math.sin(a) + f * dy)];
    const c1 = p(t, -Math.sin(t), Math.cos(t), k), c2 = p(t2, -Math.sin(t2), Math.cos(t2), -k), e = p(t2, 0, 0, 0);
    segs.push([...c1, ...c2, ...e]);
    t = t2;
  }
  const last = segs[segs.length - 1];
  return { segs, end: [last[4], last[5]] };
}

function readShadow(ctx: Ctx, o: Obj, spPr: Element | undefined): void {
  const e = kid(kid(spPr, 'effectLst'), 'outerShdw');
  if (!e) return;
  o.shadow = true;
  o.shdw = { color: color(ctx, e, undefined, true) ?? '#00000066', blur: num(e.getAttribute('blurRad')), dist: num(e.getAttribute('dist')), dir: num(e.getAttribute('dir')) / 60000 };
}

/** Эффекты фигуры (тень со всеми параметрами, свечение, отражение, мягкие края, 3D): хранятся XML-текстом и пишутся обратно. */
function readFx(ctx: Ctx, spPr: Element | undefined): string | undefined {
  const parts = kids(spPr).filter((e) => ['effectLst', 'effectDag', 'scene3d', 'sp3d'].includes(e.localName));
  if (!parts.length) return undefined;
  const hidden = parts.flatMap((e) => (e.localName === 'effectLst' ? kids(e).filter((c) => c.localName !== 'outerShdw') : [e]));
  const names = new Set(hidden.map((e) => e.localName));
  if (names.size) lose(ctx, `эффекты фигур и рисунков (${[...names].map((n) => FX_RU[n] ?? n).join(', ')}): сохраняются в файле, но не показываются`);
  const ser = new XMLSerializer();
  return parts.map((e) => ser.serializeToString(e)).join('');
}
const FX_RU: Record<string, string> = { glow: 'свечение', reflection: 'отражение', softEdge: 'мягкие края', innerShdw: 'внутренняя тень', prstShdw: 'тень', blur: 'размытие', fillOverlay: 'наложение заливки', effectDag: 'набор эффектов', scene3d: '3D-поворот', sp3d: 'объём и скос' };

const lose = (ctx: Ctx, what: string) => ctx.lossy.set(what, (ctx.lossy.get(what) ?? 0) + 1);

function readText(files: Record<string, Uint8Array>, p: string): string | null {
  const f = files[p];
  return f ? dec.decode(f) : null;
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function rels(files: Record<string, Uint8Array>, part: string): Rels {
  const dir = part.split('/').slice(0, -1).join('/');
  const name = part.split('/').pop();
  const xml = readText(files, `${dir}/_rels/${name}.rels`);
  const out: Rels = {};
  if (!xml) return out;
  for (const r of [...parse(xml).getElementsByTagName('Relationship')]) {
    const external = r.getAttribute('TargetMode') === 'External';
    const target = r.getAttribute('Target') ?? '';
    out[r.getAttribute('Id') ?? ''] = { target: external ? target : resolvePath(part, target), type: (r.getAttribute('Type') ?? '').split('/').pop() ?? '', external, uri: r.getAttribute('Type') ?? '' };
  }
  return out;
}

const relOfType = (rs: Rels, type: string) => Object.values(rs).find((r) => r.type === type);

// ---------- цвета ----------

function hex(v: string | null | undefined): string | undefined {
  return v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toUpperCase()}` : undefined;
}

function rgb(h: string): [number, number, number] { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
const toHex = (c: number[]) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** Модификаторы цвета DrawingML: lumMod/lumOff (в HSL), tint, shade. Прозрачность пока не учитывается. */
function modify(base: string, el: Element): string {
  let [r, g, b] = rgb(base).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  let changedL = false;
  for (const m of kids(el)) {
    const v = num(m.getAttribute('val')) / 100000;
    if (m.localName === 'lumMod') { l *= v; changedL = true; }
    if (m.localName === 'lumOff') { l += v; changedL = true; }
    if (m.localName === 'tint') { l = l + (1 - l) * (1 - v); changedL = true; }
    if (m.localName === 'shade') { l *= v; changedL = true; }
  }
  if (!changedL) return base;
  l = Math.max(0, Math.min(1, l));
  const f = (p: number, q: number, t: number) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  if (s === 0) { r = g = b = l; } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    r = f(p, q, h + 1 / 3); g = f(p, q, h); b = f(p, q, h - 1 / 3);
  }
  return toHex([r * 255, g * 255, b * 255]);
}

/** Цвет из элемента-контейнера (solidFill, fontRef, a:srgbClr…); phClr — цвет из стиля фигуры. */
/** Цвет #RRGGBB; с alpha=true и прозрачностью в файле (a:alpha) — #RRGGBBAA (только заливки и линии). */
function color(ctx: Ctx, holder: Element | undefined, phClr?: string, alpha = false): string | undefined {
  if (!holder) return undefined;
  const c = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr'].includes(holder.localName) ? holder : kids(holder).find((e) => ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr'].includes(e.localName));
  if (!c) return undefined;
  let base: string | undefined;
  if (c.localName === 'srgbClr') base = hex(c.getAttribute('val'));
  else if (c.localName === 'sysClr') base = hex(c.getAttribute('lastClr')) ?? (c.getAttribute('val') === 'window' ? '#FFFFFF' : '#000000');
  else if (c.localName === 'prstClr') base = ({ black: '#000000', white: '#FFFFFF', red: '#FF0000', blue: '#0000FF', green: '#008000', yellow: '#FFFF00', gray: '#808080' } as Record<string, string>)[c.getAttribute('val') ?? ''] ?? '#000000';
  else if (c.localName === 'scrgbClr') base = toHex(['r', 'g', 'b'].map((k) => (num(c.getAttribute(k)) / 100000) * 255));
  else {
    const v = c.getAttribute('val') ?? '';
    if (v === 'phClr') base = phClr;
    else base = ctx.theme.colors[ctx.clrMap[v] ?? v];
  }
  if (!base) return undefined;
  const out = modify(base, c);
  const a = kid(c, 'alpha') ? num(kid(c, 'alpha')!.getAttribute('val'), 100000) / 100000 : 1;
  return alpha && a < 1 ? `${out.slice(0, 7)}${Math.round(Math.max(0, a) * 255).toString(16).padStart(2, '0').toUpperCase()}` : out;
}

function fill(ctx: Ctx, spPr: Element | undefined, phClr?: string): Fill | undefined {
  if (!spPr) return undefined;
  if (kid(spPr, 'noFill')) return null;
  const solid = kid(spPr, 'solidFill');
  if (solid) return color(ctx, solid, phClr, true) ?? null;
  const grad = kid(spPr, 'gradFill');
  if (grad) {
    const stops = kids(kid(grad, 'gsLst'), 'gs').map((gs) => ({ pos: num(gs.getAttribute('pos')) / 100000, color: color(ctx, gs, phClr, true) ?? '#FFFFFF' }));
    const ang = num(kid(grad, 'lin')?.getAttribute('ang')) / 60000;
    return stops.length ? ({ angle: ang, stops } as Gradient) : undefined;
  }
  const bf = kid(spPr, 'blipFill');
  if (bf) {
    const blip = kid(bf, 'blip');
    const id = blip ? rid(blip, 'embed') : null;
    const target = id ? (ctx as Partial<SlideCtx>).rels?.[id]?.target : undefined;
    if (target && ctx.files[target]) return { pic: addMedia(ctx, target) };
  }
  if (kid(spPr, 'blipFill') || kid(spPr, 'pattFill')) { lose(ctx, 'заливка рисунком или узором (показана серым)'); return '#D9D9D9'; }
  return undefined;
}

function line(ctx: Ctx, ln: Element | undefined, phClr?: string): Line | null | undefined {
  if (!ln) return undefined;
  if (kid(ln, 'noFill')) return null;
  const c = color(ctx, kid(ln, 'solidFill'), phClr, true);
  const w = num(ln.getAttribute('w'), 9525);
  const dash = kid(ln, 'prstDash')?.getAttribute('val') ?? undefined;
  if (!c) return undefined;
  const end = (n: string) => {
    const e = kid(ln, n);
    const t = e?.getAttribute('type');
    return e && t && t !== 'none' ? { t, w: e.getAttribute('w') ?? undefined, l: e.getAttribute('len') ?? undefined } : undefined;
  };
  const out: Line = { color: c, width: w, dash: dash && dash !== 'solid' ? dash : undefined };
  const head = end('headEnd'), tail = end('tailEnd');
  if (head) out.head = head;
  if (tail) out.tail = tail;
  return out;
}

// ---------- тема и образец ----------

function readTheme(files: Record<string, Uint8Array>, p: string | undefined): Ctx['theme'] {
  const out = { colors: {} as Record<string, string>, major: 'Calibri Light', minor: 'Calibri' };
  const xml = p && readText(files, p);
  if (!xml) return out;
  const d = parse(xml);
  const scheme = d.getElementsByTagNameNS(A, 'clrScheme')[0];
  for (const c of kids(scheme)) {
    const v = kids(c)[0];
    if (!v) continue;
    out.colors[c.localName] = hex(v.getAttribute('val')) ?? hex(v.getAttribute('lastClr')) ?? '#000000';
  }
  out.major = d.getElementsByTagNameNS(A, 'majorFont')[0]?.getElementsByTagNameNS(A, 'latin')[0]?.getAttribute('typeface') || out.major;
  out.minor = d.getElementsByTagNameNS(A, 'minorFont')[0]?.getElementsByTagNameNS(A, 'latin')[0]?.getAttribute('typeface') || out.minor;
  return out;
}

/** Свойства уровня текста из стилей образца/макета/заполнителя (a:lvl1pPr…): кегль, цвет, шрифт, маркер. */
interface LvlStyle { size?: number; color?: string; font?: string; bold?: boolean; bullet?: string | null; align?: Para['align'] }
type LvlStyles = LvlStyle[];

function lvlStyles(ctx: Ctx, lst: Element | undefined): LvlStyles {
  const out: LvlStyles = [];
  if (!lst) return out;
  for (let i = 1; i <= 9; i++) {
    const p = kid(lst, `lvl${i}pPr`);
    if (!p) continue;
    const r = kid(p, 'defRPr');
    const st: LvlStyle = {};
    const sz = r?.getAttribute('sz');
    if (sz) st.size = num(sz) / 100;
    const c = color(ctx, kid(r, 'solidFill'));
    if (c) st.color = c;
    const f = typeface(ctx, kid(r, 'latin')?.getAttribute('typeface'));
    if (f) st.font = f;
    if (r?.getAttribute('b') === '1') st.bold = true;
    if (kid(p, 'buNone')) st.bullet = null;
    const bc = kid(p, 'buChar')?.getAttribute('char');
    if (bc) st.bullet = bc;
    const an = kid(p, 'buAutoNum')?.getAttribute('type');
    if (an) st.bullet = an;
    const al = p.getAttribute('algn');
    if (al) st.align = al as Para['align'];
    out[i - 1] = st;
  }
  return out;
}

const merge = (...lists: (LvlStyles | undefined)[]): LvlStyles => {
  const out: LvlStyles = [];
  for (const l of lists) l?.forEach((s, i) => { if (s) out[i] = { ...(out[i] ?? {}), ...s }; });
  return out;
};

function typeface(ctx: Ctx, f: string | null | undefined): string | undefined {
  if (!f) return undefined;
  if (f === '+mj-lt' || f === '+mj-ea' || f === '+mj-cs') return ctx.theme.major;
  if (f === '+mn-lt' || f === '+mn-ea' || f === '+mn-cs') return ctx.theme.minor;
  return f;
}

interface Placeholder { xfrm?: Element; lst: LvlStyles; bodyPr?: Element; spPr?: Element }
interface Layout { ph: Map<string, Placeholder>; bg?: Fill; objs: Element[]; rels: Rels; part: string }

function phKey(ph: Element | undefined): { type: string; idx: string } {
  return { type: ph?.getAttribute('type') ?? 'body', idx: ph?.getAttribute('idx') ?? '' };
}

function readPlaceholders(ctx: Ctx, tree: Element | undefined): Map<string, Placeholder> {
  const out = new Map<string, Placeholder>();
  for (const sp of kids(tree, 'sp')) {
    const ph = path(sp, 'nvSpPr', 'nvPr', 'ph');
    if (!ph) continue;
    const { type, idx } = phKey(ph);
    const v: Placeholder = { xfrm: path(sp, 'spPr', 'xfrm'), lst: lvlStyles(ctx, path(sp, 'txBody', 'lstStyle')), bodyPr: path(sp, 'txBody', 'bodyPr'), spPr: kid(sp, 'spPr') };
    out.set(`t:${type}`, v);
    if (idx) out.set(`i:${idx}`, v);
  }
  return out;
}

function findPh(map: Map<string, Placeholder> | undefined, type: string, idx: string): Placeholder | undefined {
  if (!map) return undefined;
  const t = type === 'ctrTitle' ? 'title' : type === 'subTitle' ? 'body' : type;
  return (idx ? map.get(`i:${idx}`) : undefined) ?? map.get(`t:${type}`) ?? map.get(`t:${t}`);
}

// ---------- текст ----------

function readRun(ctx: Ctx, r: Element, hrefs: Rels): Run | null {
  if (r.localName === 'br') return { text: '\n' };
  if (r.localName === 'fld') return { text: kid(r, 't')?.textContent ?? '' };
  if (r.localName !== 'r') return null;
  const rPr = kid(r, 'rPr');
  const run: Run = { text: kid(r, 't')?.textContent ?? '' };
  if (rPr) {
    const sz = rPr.getAttribute('sz');
    if (sz) run.size = num(sz) / 100;
    if (rPr.getAttribute('b') === '1') run.b = true;
    if (rPr.getAttribute('b') === '0') run.b = false;
    if (rPr.getAttribute('i') === '1') run.i = true;
    const u = rPr.getAttribute('u');
    if (u && u !== 'none') run.u = true;
    const strike = rPr.getAttribute('strike');
    if (strike && strike !== 'noStrike') run.strike = true;
    const base = num(rPr.getAttribute('baseline'), 0);
    if (base) run.base = base > 0 ? 'sup' : 'sub';
    const hl = color(ctx, kid(rPr, 'highlight'));
    if (hl) run.hl = hl;
    const c = color(ctx, kid(rPr, 'solidFill'));
    if (c) run.color = c;
    const f = typeface(ctx, kid(rPr, 'latin')?.getAttribute('typeface') ?? kid(rPr, 'cs')?.getAttribute('typeface'));
    if (f) run.font = f;
    const link = kid(rPr, 'hlinkClick');
    if (link) { const id = rid(link, 'id'); if (id && hrefs[id]?.external) run.href = hrefs[id].target; }
  }
  return run;
}

function readBody(ctx: Ctx, txBody: Element | undefined, styles: LvlStyles, bodyPrs: (Element | undefined)[], hrefs: Rels): TextBody | undefined {
  if (!txBody) return undefined;
  const t: TextBody = { paras: [] };
  // bodyPr: сначала свойства заполнителя из образца и макета, затем свои.
  for (const bp of [...bodyPrs, kid(txBody, 'bodyPr')]) {
    if (!bp) continue;
    const an = bp.getAttribute('anchor');
    if (an) t.anchor = an as TextBody['anchor'];
    const ins = ['lIns', 'tIns', 'rIns', 'bIns'].map((k) => bp.getAttribute(k));
    if (ins.some((v) => v != null)) {
      const prev = t.insets ?? [91440, 45720, 91440, 45720];
      t.insets = ins.map((v, i) => (v == null ? prev[i] : num(v))) as TextBody['insets'];
    }
    if (bp.getAttribute('wrap') === 'none') t.wrap = false;
    if (kid(bp, 'spAutoFit')) t.autofit = 'shape';
    if (kid(bp, 'noAutofit')) t.autofit = 'none';
    const na = kid(bp, 'normAutofit');
    if (na) { t.autofit = 'norm'; const fs = na.getAttribute('fontScale'); t.fontScale = fs ? num(fs) / 100000 : undefined; }
    if (num(bp.getAttribute('numCol'), 1) > 1) lose(ctx, 'текст в несколько колонок (показан одной колонкой)');
  }
  const local = lvlStyles(ctx, kid(txBody, 'lstStyle'));
  const st = merge(styles, local);
  t.defSize = st[0]?.size;
  t.defColor = st[0]?.color;
  t.defFont = st[0]?.font;
  t.defBold = st[0]?.bold;
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const level = num(pPr?.getAttribute('lvl'));
    const ls = st[level] ?? {};
    const pa: Para = { runs: [], level: level || undefined };
    const al = pPr?.getAttribute('algn') ?? ls.align;
    if (al && al !== 'l') pa.align = al as Para['align'];
    let bullet: string | null | undefined = ls.bullet;
    if (kid(pPr, 'buNone')) bullet = null;
    const bc = kid(pPr, 'buChar')?.getAttribute('char');
    if (bc) bullet = bc;
    const an = kid(pPr, 'buAutoNum')?.getAttribute('type');
    if (an) bullet = an;
    if (bullet) pa.bullet = bullet;
    for (const r of kids(p)) {
      const run = readRun(ctx, r, hrefs);
      if (!run) continue;
      if (run.size === undefined && ls.size && ls.size !== t.defSize) run.size = ls.size;
      if (run.color === undefined && ls.color && ls.color !== t.defColor) run.color = ls.color;
      if (run.font === undefined && ls.font && ls.font !== t.defFont) run.font = ls.font;
      pa.runs.push(run);
    }
    const end = kid(p, 'endParaRPr')?.getAttribute('sz');
    if (end && !pa.runs.length) pa.endSize = num(end) / 100;
    t.paras.push(pa);
  }
  if (!t.paras.length) t.paras.push({ runs: [] });
  return t;
}

// ---------- объекты ----------

interface Xf { x: number; y: number; w: number; h: number; rot?: number; flipH?: boolean; flipV?: boolean; chX?: number; chY?: number; chW?: number; chH?: number }

function xfrm(e: Element | undefined): Xf | undefined {
  if (!e) return undefined;
  const off = kid(e, 'off'), ext = kid(e, 'ext');
  if (!off || !ext) return undefined;
  const out: Xf = { x: num(off.getAttribute('x')), y: num(off.getAttribute('y')), w: num(ext.getAttribute('cx')), h: num(ext.getAttribute('cy')) };
  const rot = num(e.getAttribute('rot')) / 60000;
  if (rot) out.rot = rot;
  if (e.getAttribute('flipH') === '1') out.flipH = true;
  if (e.getAttribute('flipV') === '1') out.flipV = true;
  const co = kid(e, 'chOff'), ce = kid(e, 'chExt');
  if (co && ce) { out.chX = num(co.getAttribute('x')); out.chY = num(co.getAttribute('y')); out.chW = num(ce.getAttribute('cx')); out.chH = num(ce.getAttribute('cy')); }
  return out;
}

/** Перевод координат ребёнка группы в координаты слайда. */
type Map2 = (x: Xf) => Xf;
const identity: Map2 = (x) => x;

interface SlideCtx extends Ctx { rels: Rels; part: string; layout?: Layout; masterPh?: Map<string, Placeholder>; master: { title: LvlStyles; body: LvlStyles; other: LvlStyles }; nextId: number }

/** Регулировки формы: только числовые (val N), формулы оставляются значениями по умолчанию. */
function readAdj(o: Obj, spPr: Element | undefined): void {
  for (const gd of kids(path(spPr, 'prstGeom', 'avLst'), 'gd')) {
    const v = /^val (-?\d+)$/.exec(gd.getAttribute('fmla') ?? '');
    if (v) (o.adj ??= {})[gd.getAttribute('name') ?? 'adj'] = Number(v[1]);
  }
}

function placeObj(o: Obj, x: Xf | undefined, map: Map2): boolean {
  if (!x) return false;
  const m = map(x);
  Object.assign(o, { x: Math.round(m.x), y: Math.round(m.y), w: Math.round(m.w), h: Math.round(m.h) });
  if (m.rot) o.rot = m.rot;
  if (m.flipH) o.flipH = true;
  if (m.flipV) o.flipV = true;
  return true;
}

function readSp(ctx: SlideCtx, sp: Element, map: Map2): Obj | null {
  const nv = kid(sp, 'nvSpPr') ?? kid(sp, 'nvCxnSpPr');
  const cNvPr = kid(nv, 'cNvPr');
  const ph = path(nv, 'nvPr', 'ph');
  const spPr = kid(sp, 'spPr');
  const o: Obj = { id: num(cNvPr?.getAttribute('id'), ctx.nextId++), kind: 'shape', name: cNvPr?.getAttribute('name') ?? undefined, x: 0, y: 0, w: 0, h: 0 };
  let phLayout: Placeholder | undefined, phMaster: Placeholder | undefined;
  if (ph) {
    const { type, idx } = phKey(ph);
    o.ph = type;
    phLayout = findPh(ctx.layout?.ph, type, idx);
    // Из образца берём по виду заполнителя, а не по номеру: номера образца и макета не связаны
    // (idx=2 в макете — правая колонка, в образце — поле даты).
    const kind = path(sp, 'nvSpPr', 'nvPr', 'ph')?.getAttribute('type') ?? 'body';
    phMaster = findPh(ctx.masterPh, kind === 'obj' ? 'body' : kind, '');
    if (['dt', 'ftr', 'sldNum'].includes(type) && !kid(sp, 'txBody')) return null;
  }
  if (!placeObj(o, xfrm(kid(spPr, 'xfrm')) ?? xfrm(phLayout?.xfrm) ?? xfrm(phMaster?.xfrm), map)) return null;
  const geom = kid(spPr, 'prstGeom')?.getAttribute('prst');
  const cg = kid(spPr, 'custGeom');
  if (cg) {
    const cust = readCustGeom(cg, o.w, o.h);
    if (cust) o.custom = cust;
    else { o.geom = 'rect'; lose(ctx, 'фигуры произвольной формы с формулами (показаны прямоугольником)'); }
  }
  else if (geom) {
    o.geom = geom;
    if (!shapePath(geom, 1, 1).known) lose(ctx, `фигура «${geom}» (показана прямоугольником, при сохранении остаётся собой)`);
  }
  const style = kid(sp, 'style');
  const styleFill = color(ctx, kid(style, 'fillRef'));
  const styleLine = color(ctx, kid(style, 'lnRef'));
  const f = fill(ctx, spPr, styleFill) ?? fill(ctx, phLayout?.spPr) ?? (styleFill && num(kid(style, 'fillRef')?.getAttribute('idx')) > 0 ? styleFill : undefined);
  if (f !== undefined) o.fill = f;
  const ln = line(ctx, kid(spPr, 'ln'), styleLine);
  if (ln !== undefined) o.line = ln;
  else if (styleLine && num(kid(style, 'lnRef')?.getAttribute('idx')) > 0) o.line = { color: styleLine, width: 12700 };
  if (!style && o.fill === undefined) o.fill = null;
  if (!style && o.line === undefined) o.line = null;
  readShadow(ctx, o, spPr);
  o.fx = readFx(ctx, spPr);
  readAdj(o, spPr);
  const isText = kid(nv, 'cNvSpPr')?.getAttribute('txBox') === '1';
  const base = o.ph === 'title' || o.ph === 'ctrTitle' ? ctx.master.title : o.ph ? ctx.master.body : ctx.master.other;
  const fontRefColor = color(ctx, kid(style, 'fontRef'));
  o.text = readBody(ctx, kid(sp, 'txBody'), merge(base, phMaster?.lst, phLayout?.lst), [phMaster?.bodyPr, phLayout?.bodyPr], ctx.rels);
  if (o.text && fontRefColor && !o.text.defColor) o.text.defColor = fontRefColor;
  if (o.text && !o.text.defFont) o.text.defFont = o.ph === 'title' || o.ph === 'ctrTitle' ? ctx.theme.major : ctx.theme.minor;
  if (o.text && !o.text.defSize) o.text.defSize = 18;
  if (isText || (o.ph && !geom) || (!geom && !o.custom && o.text && o.fill === undefined && o.line === undefined)) o.kind = 'text';
  if (sp.localName === 'cxnSp') { o.kind = 'shape'; o.geom = geom ?? 'line'; delete o.text; }
  return o;
}

function readPic(ctx: SlideCtx, pic: Element, map: Map2): Obj | null {
  const cNvPr = path(pic, 'nvPicPr', 'cNvPr');
  const o: Obj = { id: num(cNvPr?.getAttribute('id'), ctx.nextId++), kind: 'pic', name: cNvPr?.getAttribute('name') ?? undefined, x: 0, y: 0, w: 0, h: 0 };
  if (!placeObj(o, xfrm(path(pic, 'spPr', 'xfrm')), map)) return null;
  const blip = path(pic, 'blipFill', 'blip');
  const id = blip ? rid(blip, 'embed') : null;
  const target = id ? ctx.rels[id]?.target : undefined;
  if (target && ctx.files[target]) o.media = addMedia(ctx, target);
  else lose(ctx, 'связанные (не вложенные) рисунки');
  const sr = path(pic, 'blipFill', 'srcRect');
  if (sr) {
    const c = ['l', 't', 'r', 'b'].map((k) => num(sr.getAttribute(k)) / 100000) as [number, number, number, number];
    if (c.some((v) => v)) o.crop = c;
  }
  const geom = path(pic, 'spPr', 'prstGeom')?.getAttribute('prst');
  if (geom && geom !== 'rect') o.geom = geom;
  readAdj(o, path(pic, 'spPr'));
  if (blip && kids(blip).length) {
    o.blipFx = kids(blip).map((e) => new XMLSerializer().serializeToString(e)).join('');
    const eff: PicEffects = {};
    const all = [...blip.getElementsByTagName('*')];
    const attr = (e: Element | undefined, n: string) => num(e?.getAttribute(n), 0) / 100000;
    const sharp = all.find((e) => e.localName === 'sharpenSoften');
    if (sharp && attr(sharp, 'amount') < 0) eff.blur = -attr(sharp, 'amount');
    const bc = all.find((e) => e.localName === 'brightnessContrast') ?? all.find((e) => e.localName === 'lum');
    if (bc) { if (attr(bc, 'bright')) eff.bright = attr(bc, 'bright'); if (attr(bc, 'contrast')) eff.contrast = attr(bc, 'contrast'); }
    if (Object.keys(eff).length) o.pfx = eff;
    const art = all.filter((e) => e.localName === 'imgEffect' || e.localName === 'artisticEffect').flatMap((e) => kids(e).map((k) => k.localName)).filter((n) => !['sharpenSoften', 'brightnessContrast'].includes(n));
    if (art.length) lose(ctx, `эффекты рисунков (${[...new Set(art)].join(', ')}): сохраняются в файле, но не показываются`);
  }
  const ln = line(ctx, path(pic, 'spPr', 'ln'));
  if (ln) o.line = ln;
  readShadow(ctx, o, path(pic, 'spPr'));
  o.fx = readFx(ctx, path(pic, 'spPr'));
  if (path(pic, 'nvPicPr', 'nvPr', 'videoFile') || path(pic, 'nvPicPr', 'nvPr', 'audioFile')) {
    o.keep = keepElement(ctx.source, ctx.part, pic);
    lose(ctx, 'видео и звук (в показе только кадр; в файле сохраняются)');
  }
  return o;
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/emf', wmf: 'image/wmf', wav: 'audio/wav' };

/** Вложенный звук по ссылке r:embed; не вложенный или не WAV — не переносится. */
function readSound(ctx: Ctx, el: Element, name: string | null): Sound | undefined {
  const id = rid(el, 'embed');
  const target = id ? (ctx as Partial<SlideCtx>).rels?.[id]?.target : undefined;
  if (!target || !ctx.files[target] || !/\.wav$/i.test(target)) return undefined;
  return { media: addMedia(ctx, target), name: name || target.split('/').pop()! };
}

function addMedia(ctx: Ctx, target: string): string {
  const key = target.split('/').pop() ?? target;
  if (!ctx.media[key]) {
    const ext = key.split('.').pop()?.toLowerCase() ?? 'png';
    if (ext === 'emf' || ext === 'wmf') lose(ctx, 'рисунки EMF/WMF (не показываются)');
    const bytes = ctx.files[target];
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    ctx.media[key] = `data:${MIME[ext] ?? 'application/octet-stream'};base64,${btoa(bin)}`;
  }
  return key;
}

function readTable(ctx: SlideCtx, tbl: Element): Obj['table'] {
  const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => num(g.getAttribute('w')));
  const pr = kid(tbl, 'tblPr');
  const rows = kids(tbl, 'tr').map((tr) => ({
    h: num(tr.getAttribute('h')),
    cells: kids(tr, 'tc').map((tc): Cell => {
      const tcPr = kid(tc, 'tcPr');
      const text = readBody(ctx, kid(tc, 'txBody'), [{ size: 18 }], [], ctx.rels) ?? { paras: [{ runs: [] }] };
      // Шрифт темы, как у надписей: без него ячейки показывались бы шрифтом страницы и переносились иначе.
      text.defFont ??= ctx.theme.minor;
      const an = tcPr?.getAttribute('anchor');
      if (an) text.anchor = an as TextBody['anchor'];
      const ins = ['marL', 'marT', 'marR', 'marB'].map((k) => tcPr?.getAttribute(k));
      text.insets = ins.map((v, i) => (v == null ? [91440, 45720, 91440, 45720][i] : num(v))) as TextBody['insets'];
      const cell: Cell = { text };
      const f = fill(ctx, tcPr);
      if (f !== undefined) cell.fill = f;
      const borders: NonNullable<Cell['borders']> = {};
      for (const [tag, side] of [['lnL', 'l'], ['lnR', 'r'], ['lnT', 't'], ['lnB', 'b']] as const) {
        const ln = kid(tcPr, tag);
        if (!ln) continue;
        const c = color(ctx, kid(ln, 'solidFill'), undefined, true);
        if (kid(ln, 'noFill')) borders[side] = null;
        else if (c) borders[side] = { c, w: num(ln.getAttribute('w'), 12700), ...(ln.getAttribute('cmpd') === 'dbl' ? { double: true } : {}) };
      }
      if (Object.keys(borders).length) cell.borders = borders;
      const ser = new XMLSerializer();
      const own = kids(tcPr).filter((e) => ['lnL', 'lnR', 'lnT', 'lnB', 'lnTlToBr', 'lnBlToTr', 'cell3D'].includes(e.localName));
      if (own.length) cell.tcXml = own.map((e) => ser.serializeToString(e)).join('');
      for (const a of ['vert', 'anchorCtr', 'horzOverflow']) { const v = tcPr?.getAttribute(a); if (v) (cell.tcAttrs ??= {})[a] = v; }
      if (tc.getAttribute('gridSpan')) cell.gridSpan = num(tc.getAttribute('gridSpan'));
      if (tc.getAttribute('rowSpan')) cell.rowSpan = num(tc.getAttribute('rowSpan'));
      if (tc.getAttribute('hMerge') === '1') cell.hMerge = true;
      if (tc.getAttribute('vMerge') === '1') cell.vMerge = true;
      return cell;
    }),
  }));
  const out: NonNullable<Obj['table']> = { cols, rows, firstRow: pr?.getAttribute('firstRow') === '1', bandRow: pr?.getAttribute('bandRow') === '1' };
  const styleId = kid(pr, 'tableStyleId')?.textContent?.trim();
  // Стиль не указан — это таблица без стиля: иначе при сохранении она получила бы стиль по умолчанию.
  out.styleId = styleId || NO_STYLE;
  if (!knownStyle(out.styleId, readText(ctx.files, 'ppt/tableStyles.xml') ?? undefined)) lose(ctx, 'незнакомые стили таблиц (показан стиль по умолчанию; в файле сохраняются)');
  out.colors = { ...ctx.theme.colors };
  for (const f of ['lastRow', 'firstCol', 'lastCol', 'bandCol'] as const) if (pr?.getAttribute(f) === '1') out[f] = true;
  return out;
}

function readChart(ctx: SlideCtx, part: string): Chart | undefined {
  const xml = readText(ctx.files, part);
  if (!xml) return undefined;
  if (relOfType(rels(ctx.files, part), 'chartUserShapes')) lose(ctx, 'надписи и фигуры внутри диаграмм (не показываются)');
  const d = parse(xml);
  const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  const plot = d.getElementsByTagNameNS(C, 'plotArea')[0];
  const types: Record<string, Chart['kind']> = { barChart: 'col', bar3DChart: 'col', lineChart: 'line', line3DChart: 'line', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'doughnut' };
  const node = kids(plot).find((e) => types[e.localName]);
  if (!node) { lose(ctx, 'диаграммы этого вида (показана рамка)'); return undefined; }
  let kind = types[node.localName];
  if (kind === 'col' && kid(node, 'barDir')?.getAttribute('val') === 'bar') kind = 'bar';
  const pts = (cache: Element | undefined) => {
    const out: string[] = [];
    for (const p of kids(cache, 'pt')) out[num(p.getAttribute('idx'))] = kid(p, 'v')?.textContent ?? '';
    return out;
  };
  const cacheOf = (e: Element | undefined) => e && (path(e, 'numRef', 'numCache') ?? path(e, 'strRef', 'strCache') ?? kid(e, 'numLit') ?? kid(e, 'strLit') ?? path(e, 'multiLvlStrRef', 'multiLvlStrCache', 'lvl'));
  let cats: string[] = [];
  const series: Series[] = kids(node, 'ser').map((ser, i) => {
    if (!cats.length) cats = pts(cacheOf(kid(ser, 'cat')));
    const name = pts(cacheOf(kid(ser, 'tx')))[0] ?? `Ряд ${i + 1}`;
    const values = pts(cacheOf(kid(ser, 'val'))).map((v) => num(v));
    const c = color(ctx, kid(kid(ser, 'spPr'), 'solidFill'));
    const points: (string | undefined)[] = [];
    for (const dp of kids(ser, 'dPt')) points[num(kid(dp, 'idx')?.getAttribute('val'))] = color(ctx, kid(kid(dp, 'spPr'), 'solidFill'));
    return { name, values, ...(c ? { color: c } : {}), ...(points.length ? { points } : {}) };
  });
  if (!series.length) return undefined;
  const titleEl = d.getElementsByTagNameNS(C, 'title')[0];
  const title = titleEl ? [...titleEl.getElementsByTagNameNS(A, 't')].map((t) => t.textContent).join('') : '';
  const autoDeleted = d.getElementsByTagNameNS(C, 'autoTitleDeleted')[0]?.getAttribute('val') === '1';
  const ml = path(plot, 'layout', 'manualLayout');
  const lv = (n: string) => kid(ml, n)?.getAttribute('val');
  const plotBox = ml && lv('x') != null && lv('w') != null ? [num(lv('x')), num(lv('y')), num(lv('w')), num(lv('h'))] as [number, number, number, number] : undefined;
  const hole = kid(node, 'holeSize')?.getAttribute('val');
  const spaceSpPr = kids(d.documentElement, 'spPr')[0];
  const bg = spaceSpPr ? fill(ctx, spaceSpPr) : '#FFFFFF';
  const lblColor = color(ctx, node.getElementsByTagNameNS(C, 'dLbls')[0]?.getElementsByTagNameNS(A, 'solidFill')[0]);
  const chart: Chart = {
    kind, cats: cats.length ? cats : series[0].values.map((_, i) => String(i + 1)), series,
    title: title || (!autoDeleted && series.length === 1 && titleEl ? series[0].name : undefined),
    legend: !!d.getElementsByTagNameNS(C, 'legend')[0],
    labels: !!node.getElementsByTagNameNS(C, 'dLbls')[0] && [...node.getElementsByTagNameNS(C, 'showVal')].some((e) => e.getAttribute('val') === '1'),
    ...(plotBox ? { plot: plotBox } : {}), ...(hole ? { hole: num(hole) } : {}), bg: typeof bg === 'string' ? bg : null, ...(lblColor ? { labelColor: lblColor } : {}),
  };
  // Сохраняем исходную разметку и книгу: пока диаграмму не меняли, они пишутся обратно как были.
  const links = rels(ctx.files, part);
  const wbPart = relOfType(links, 'package');
  let wb: string | undefined;
  const bytes = wbPart && ctx.files[wbPart.target];
  if (bytes) {
    wb = `wb:${part}`;
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    ctx.media[wb] = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${btoa(bin)}`;
  }
  // Ссылки на другие части (надписи внутри диаграммы, внешняя книга) не переносятся.
  const raw = xml.replace(/<(?:\w+:)?userShapes\b[^>]*\/>/g, '')
    .replace(/<((?:\w+:)?externalData)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, (tag) => (wb ? tag.replace(/(r:id=")[^"]*"/, '$1rId1"') : ''));
  if (!/r:embed|r:link/.test(raw)) chart.src = { xml: raw, ...(wb ? { wb } : {}), sig: '' };
  if (chart.src) chart.src.sig = chartSig(chart);
  return chart;
}

function readFrame(ctx: SlideCtx, gf: Element, map: Map2): Obj | null {
  const cNvPr = path(gf, 'nvGraphicFramePr', 'cNvPr');
  const o: Obj = { id: num(cNvPr?.getAttribute('id'), ctx.nextId++), kind: 'other', name: cNvPr?.getAttribute('name') ?? undefined, x: 0, y: 0, w: 0, h: 0 };
  if (!placeObj(o, xfrm(kid(gf, 'xfrm')), map)) return null;
  const data = path(gf, 'graphic', 'graphicData');
  const uri = data?.getAttribute('uri') ?? '';
  const tbl = kid(data, 'tbl');
  if (tbl) { o.kind = 'table'; o.table = readTable(ctx, tbl); return o; }
  if (uri.endsWith('/chart')) {
    const c = kid(data, 'chart');
    const id = c ? rid(c, 'id') : null;
    const chart = id ? readChart(ctx, ctx.rels[id]?.target ?? '') : undefined;
    if (chart) { o.kind = 'chart'; o.chart = chart; } else o.note = 'Диаграмма';
    return o;
  }
  // В mc:AlternateContent сохраняем всю обёртку: в ней и новый, и запасной вариант объекта.
  const whole = gf.parentElement?.parentElement?.localName === 'AlternateContent' ? gf.parentElement.parentElement : gf;
  o.keep = keepElement(ctx.source, ctx.part, whole);
  if (uri.includes('diagram')) {
    o.note = 'Рисунок SmartArt';
    const size = xfrm(kid(gf, 'xfrm'))!;
    const objs = readDiagram(ctx, kid(data, 'relIds'));
    if (objs.length && size.w && size.h) o.preview = { w: size.w, h: size.h, objs };
    else lose(ctx, 'рисунки SmartArt без готового рисунка (показана рамка; в файле сохраняются)');
    return o;
  }
  o.note = 'Внедрённый объект';
  lose(ctx, 'внедрённые объекты OLE (показана рамка; в файле сохраняются)');
  return o;
}

/**
 * SmartArt: PowerPoint хранит рядом готовый рисунок (dsp:drawing) из обычных фигур — его и показываем. Номер связи
 * слайда с рисунком записан в данных схемы. Нет рисунка (старые или чужие файлы) — пустой список.
 */
function readDiagram(ctx: SlideCtx, ids: Element | undefined): Obj[] {
  const dm = ids ? rid(ids, 'dm') : null;
  const dataPart = dm ? ctx.rels[dm]?.target : undefined;
  const relId = dataPart ? /\brelId="([^"]+)"/.exec(readText(ctx.files, dataPart) ?? '')?.[1] : undefined;
  const part = relId ? ctx.rels[relId]?.target : undefined;
  const xml = part ? readText(ctx.files, part) : null;
  if (!part || !xml) return [];
  const local: SlideCtx = { ...ctx, part, rels: rels(ctx.files, part) };
  const out: Obj[] = [];
  // Номера отрицательные: эти фигуры не выбираются и не путаются с объектами слайда.
  const add = (o: Obj) => { o.id = -(++ctx.nextId); out.push(o); };
  for (const sp of kids(kid(parse(xml).documentElement, 'spTree'), 'sp')) {
    const o = readSp(local, sp, identity);
    if (!o) continue;
    // Цвет подписи задаёт стиль фигуры: он важнее цвета текста по умолчанию из образца.
    const font = color(local, kid(kid(sp, 'style'), 'fontRef'));
    if (o.text && font) o.text.defColor = font;
    // Текст часто занимает не всю фигуру (шевроны, круги): у него своя рамка dsp:txXfrm.
    const tx = xfrm(kid(sp, 'txXfrm'));
    if (o.text && tx && !isEmptyText(o.text)) {
      const label: Obj = { id: 0, kind: 'text', x: 0, y: 0, w: 0, h: 0, text: o.text };
      placeObj(label, tx, identity);
      delete o.text;
      add(o);
      add(label);
    } else add(o);
  }
  return out;
}

function readTree(ctx: SlideCtx, tree: Element | undefined, map: Map2, out: Obj[]): void {
  for (const e of kids(tree)) {
    const name = e.localName === 'AlternateContent' ? undefined : e.localName;
    const el = name ? e : (kid(e, 'Fallback') ? kids(kid(e, 'Fallback'))[0] : kids(kid(e, 'Choice'))[0]);
    if (!el) continue;
    switch (el.localName) {
      case 'sp': case 'cxnSp': { const o = readSp(ctx, el, map); if (o) out.push(o); break; }
      case 'pic': { const o = readPic(ctx, el, map); if (o) out.push(o); break; }
      case 'graphicFrame': { const o = readFrame(ctx, el, map); if (o) out.push(o); break; }
      case 'grpSp': {
        const x = xfrm(path(el, 'grpSpPr', 'xfrm'));
        const cNvPr = path(el, 'nvGrpSpPr', 'cNvPr');
        if (!x) { readTree(ctx, el, map, out); break; }
        const sx = x.chW ? x.w / x.chW : 1, sy = x.chH ? x.h / x.chH : 1;
        const inner: Map2 = (c) => map({ ...c, x: x.x + (c.x - (x.chX ?? 0)) * sx, y: x.y + (c.y - (x.chY ?? 0)) * sy, w: c.w * sx, h: c.h * sy });
        const children: Obj[] = [];
        readTree(ctx, el, inner, children);
        const g: Obj = { id: num(cNvPr?.getAttribute('id'), ctx.nextId++), kind: 'group', name: cNvPr?.getAttribute('name') ?? undefined, x: 0, y: 0, w: 0, h: 0, children };
        placeObj(g, x, map);
        out.push(g);
        break;
      }
      case 'contentPart': lose(ctx, 'рукописные заметки (не показываются)'); break;
      default: break;
    }
  }
}

function readBg(ctx: Ctx, cSld: Element | undefined): Fill | undefined {
  const bg = kid(cSld, 'bg');
  if (!bg) return undefined;
  const pr = kid(bg, 'bgPr');
  if (pr) return fill(ctx, pr);
  const ref = kid(bg, 'bgRef');
  if (ref) return color(ctx, ref);
  return undefined;
}

/** Шаги анимации главной последовательности: что появляется и что исчезает на каждом щелчке. */
/** Известные пресеты PowerPoint (presetID): остальные в показе заменяются выцветанием (входа и выхода) или пульсацией (выделения). */
const KNOWN_IN_OUT = [1, 2, 10, 22, 53, ...EXTRA_FX.map((f) => f.preset)];
const KNOWN_PRESETS: Record<string, number[]> = { entr: KNOWN_IN_OUT, exit: KNOWN_IN_OUT, emph: [1, 3, 6, 7, 8, 9, 21, 24, 25, 26, 27, 30, 32], path: [0] };

function readSteps(slide: Element, ctx: Ctx): { steps?: Step[]; raw?: string; extra?: Slide['timingExtra'] } {
  const timing = kid(slide, 'timing');
  if (!timing) return {};
  const main = [...timing.getElementsByTagName('*')].find((e) => e.localName === 'cTn' && e.getAttribute('nodeType') === 'mainSeq');
  // Бывает слайд с одними триггерами — без главной последовательности.
  const rootList = kid(kid(kid(kid(timing, 'tnLst'), 'par'), 'cTn'), 'childTnLst');
  if (!main && !rootList) return {};
  const attrNum = (e: Element | undefined, n: string) => num(e?.getAttribute(n), 0);
  const condDelay = (ctn: Element | undefined) => num(kid(kid(ctn, 'stCondLst'), 'cond')?.getAttribute('delay'), 0);
  const steps: Step[] = [];
  const unknown = new Set<string>();
  const readSeq = (seq: Element | undefined, trigger?: number) => {
  for (const par of kids(kid(seq, 'childTnLst'), 'par')) {
    const step: Step = { show: [], hide: [], fx: [], ...(trigger == null ? {} : { trigger }) };
    const outer = kid(par, 'cTn');
    const conds = kids(kid(outer, 'stCondLst'), 'cond');
    if (trigger == null && conds.length && !conds.some((c) => c.getAttribute('delay') === 'indefinite')) step.auto = true;
    for (const ctn of [...par.getElementsByTagName('*')].filter((e) => e.localName === 'cTn' && e.getAttribute('presetClass'))) {
      const cls = ctn.getAttribute('presetClass') as AnimClass;
      if (!['entr', 'exit', 'emph', 'path'].includes(cls)) continue;
      const tgt = [...ctn.getElementsByTagName('*')].find((e) => e.localName === 'spTgt');
      const id = num(tgt?.getAttribute('spid'), NaN);
      if (isNaN(id)) continue;
      const preset = attrNum(ctn, 'presetID');
      // Группа «после предыдущего»: её задержка прибавляется к задержке эффекта.
      const group = ctn.parentElement?.parentElement?.parentElement;
      const groupDelay = group && group !== outer && group.localName === 'cTn' ? condDelay(group) : 0;
      // Шаги идут друг за другом (у каждого своя задержка) — длительность по самому позднему концу.
      const ends = [...ctn.getElementsByTagName('*')].filter((e) => e.localName === 'cTn' && e !== ctn).map((e) => num(e.getAttribute('dur'), 0) * (e.getAttribute('autoRev') === '1' ? 2 : 1) + (preset === 32 ? condDelay(e) : 0));
      const dur = Math.max(0, ...ends);
      const node = ctn.getAttribute('nodeType');
      const motion = [...ctn.getElementsByTagName('*')].find((e) => e.localName === 'animMotion');
      const fx: AnimEffect = { id, cls, preset, sub: attrNum(ctn, 'presetSubtype'), start: node === 'withEffect' ? 'with' : node === 'afterEffect' ? 'after' : 'click', delay: groupDelay + condDelay(ctn), dur: dur <= 1 ? 0 : dur };
      if (motion?.getAttribute('path')) fx.path = motion.getAttribute('path')!;
      const paint = [...ctn.getElementsByTagName('*')].find((e) => e.localName === 'animClr');
      const to = paint && color(ctx, kid(paint, 'to'));
      if (to && cls === 'emph') fx.color = to;
      const accel = num(ctn.getAttribute('accel'), 0), decel = num(ctn.getAttribute('decel'), 0), repeat = ctn.getAttribute('repeatCount');
      if (accel) fx.accel = accel / 100000;
      if (decel) fx.decel = decel / 100000;
      if (ctn.getAttribute('autoRev') === '1' || ctn.getAttribute('autoRev') === 'true') fx.autoRev = true;
      if (repeat) { const n = repeat === 'indefinite' ? -1 : num(repeat, 1000) / 1000; if (n !== 1) fx.repeat = n; }
      if (ctn.getAttribute('fill') === 'remove') fx.rewind = true;
      const rg = [...ctn.getElementsByTagName('*')].find((e) => e.localName === 'pRg');
      if (rg && rg.getAttribute('st') === rg.getAttribute('end')) fx.para = num(rg.getAttribute('st'), 0);
      const it = kid(ctn, 'iterate');
      const unit = it?.getAttribute('type');
      if (it && (unit === 'lt' || unit === 'wd')) {
        const abs = num(kid(it, 'tmAbs')?.getAttribute('val'), 0);
        fx.iterate = { type: unit, gap: abs && fx.dur ? abs / fx.dur : num(kid(it, 'tmPct')?.getAttribute('val'), 10000) / 100000 };
      }
      // Звук эффекта ссылается на часть пакета, которую мы не переносим: ссылку убираем, об этом предупреждаем.
      const copy = ctn.cloneNode(true) as Element;
      for (const sub of [...copy.getElementsByTagName('*')].filter((e) => e.localName === 'subTnLst' && [...e.getElementsByTagName('*')].some((x) => x.localName === 'sndTgt'))) {
        const t = [...sub.getElementsByTagName('*')].find((x) => x.localName === 'sndTgt')!;
        const sound = readSound(ctx, t, t.getAttribute('name'));
        if (sound) {
          const vol = [...sub.getElementsByTagName('*')].find((x) => x.localName === 'cMediaNode')?.getAttribute('vol');
          if (vol) sound.vol = num(vol, 80000) / 100000;
          fx.sound = sound;
        } else lose(ctx, 'звук анимации (не вложен в файл или не WAV)');
        sub.remove();
      }
      fx.raw = { xml: new XMLSerializer().serializeToString(copy), cls, preset, sub: fx.sub, dur: fx.dur, path: fx.path, para: fx.para, iterate: fx.iterate?.type, color: fx.color };
      if (trigger != null) fx.trigger = trigger;
      step.fx!.push(fx);
      if (fx.para == null && cls === 'entr' && !step.show.includes(id)) step.show.push(id);
      if (fx.para == null && cls === 'exit' && !step.hide.includes(id)) step.hide.push(id);
      if (!(KNOWN_PRESETS[cls] ?? []).includes(preset)) unknown.add(`${cls === 'entr' ? 'входа' : cls === 'exit' ? 'выхода' : cls === 'emph' ? 'выделения' : 'пути'} №${preset}`);
    }
    if (step.fx!.length) steps.push(step);
  }
  };
  readSeq(main);
  const xml = (e: Element) => new XMLSerializer().serializeToString(e);
  const root = rootList;
  // Триггеры (щелчок по объекту) разбираются в шаги; непонятные последовательности сохраняются как есть.
  const other: Element[] = [];
  for (const q of kids(root, 'seq')) {
    const head = kid(q, 'cTn');
    if (head === main) continue;
    const cond = kids(kid(head, 'stCondLst'), 'cond').find((c) => c.getAttribute('evt') === 'onClick');
    const on = num([...(cond?.getElementsByTagName('*') ?? [])].find((e) => e.localName === 'spTgt')?.getAttribute('spid'), NaN);
    const before = steps.length;
    if (!isNaN(on)) readSeq(head, on);
    if (steps.length === before) other.push(q);
  }
  const extra = {
    seqs: other.map(xml),
    bld: kids(kid(timing, 'bldLst')).map(xml),
  };
  if (unknown.size) lose(ctx, `анимации (${[...unknown].join(', ')}): в показе заменены простым выцветанием или пульсацией`);
  return {
    steps: steps.length ? steps : undefined,
    raw: steps.length ? xml(timing) : undefined,
    extra: extra.seqs.length || extra.bld.length ? extra : undefined,
  };
}

export interface Imported { pres: Pres }

export function importPptx(bytes: Uint8Array, title = 'Презентация'): Imported {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error('это не файл PowerPoint (.pptx): архив не читается'); }
  const ct = readText(files, '[Content_Types].xml') ?? '';
  if (!ct.includes('presentationml')) throw new Error('это не презентация PowerPoint (.pptx)');
  if (ct.includes('macroEnabled')) throw new Error('презентация с макросами (.pptm) пока не поддерживается');
  const root = rels(files, '_rels/.rels');
  const presPart = relOfType(root, 'officeDocument')?.target ?? 'ppt/presentation.xml';
  const presXml = readText(files, presPart);
  if (!presXml) throw new Error('в файле нет ppt/presentation.xml');
  const pd = parse(presXml).documentElement;
  const presRels = rels(files, presPart);
  const sz = kid(pd, 'sldSz');
  const parts: NonNullable<Pres['parts']> = {};
  const source: Source = { files, parts, rels: (part) => rels(files, part) };
  const ctx: Ctx = { files, source, theme: readTheme(files, relOfType(presRels, 'theme')?.target), clrMap: {}, lossy: new Map(), media: {} };
  const pres: Pres = { w: num(sz?.getAttribute('cx'), SLIDE_W), h: num(sz?.getAttribute('cy'), SLIDE_H), slides: [], media: ctx.media, parts, meta: { lossy: [], title, source: 'pptx' } };
  const colors = readTheme(files, relOfType(presRels, 'theme')?.target).colors;
  if (Object.keys(colors).length) pres.themeColors = colors;
  const styles = readText(files, 'ppt/tableStyles.xml');
  if (styles?.includes('<a:tblStyle ')) pres.tableStyles = styles;

  const masters = new Map<string, { ph: Map<string, Placeholder>; styles: { title: LvlStyles; body: LvlStyles; other: LvlStyles }; clrMap: Record<string, string>; bg?: Fill; theme: Ctx['theme']; tree?: Element; rels: Rels; part: string }>();
  const layouts = new Map<string, Layout & { master: string }>();
  const masterOf = (part: string) => {
    let m = masters.get(part);
    if (m) return m;
    const d = parse(readText(files, part) ?? '<x/>').documentElement;
    const mr = rels(files, part);
    const theme = readTheme(files, relOfType(mr, 'theme')?.target);
    const clrMap: Record<string, string> = {};
    for (const a of [...(kid(d, 'clrMap')?.attributes ?? [])]) clrMap[a.name] = a.value;
    const local: Ctx = { ...ctx, theme, clrMap };
    const tx = kid(d, 'txStyles');
    m = {
      ph: readPlaceholders(local, path(d, 'cSld', 'spTree')),
      styles: { title: lvlStyles(local, kid(tx, 'titleStyle')), body: lvlStyles(local, kid(tx, 'bodyStyle')), other: lvlStyles(local, kid(tx, 'otherStyle')) },
      clrMap, bg: readBg(local, kid(d, 'cSld')), theme, tree: path(d, 'cSld', 'spTree'), rels: mr, part,
    };
    masters.set(part, m);
    return m;
  };
  const layoutOf = (part: string) => {
    let l = layouts.get(part);
    if (l) return l;
    const d = parse(readText(files, part) ?? '<x/>').documentElement;
    const lr = rels(files, part);
    const master = relOfType(lr, 'slideMaster')?.target ?? '';
    const m = masterOf(master);
    const local: Ctx = { ...ctx, theme: m.theme, clrMap: m.clrMap };
    l = { ph: readPlaceholders(local, path(d, 'cSld', 'spTree')), bg: readBg(local, kid(d, 'cSld')), objs: kids(path(d, 'cSld', 'spTree')), rels: lr, part, master };
    if (d.getAttribute('showMasterSp') === '0') (l as { hideMaster?: boolean }).hideMaster = true;
    layouts.set(part, l);
    return l;
  };

  const ids = kids(kid(pd, 'sldIdLst'), 'sldId');
  for (const sid of ids) {
    const id = rid(sid, 'id');
    const part = id ? presRels[id]?.target : undefined;
    const xml = part && readText(files, part);
    if (!part || !xml) continue;
    const d = parse(xml).documentElement;
    const sr = rels(files, part);
    const layout = layoutOf(relOfType(sr, 'slideLayout')?.target ?? '');
    const master = masterOf(layout.master);
    const clrOver = path(d, 'clrMapOvr', 'overrideClrMapping');
    const clrMap: Record<string, string> = { ...master.clrMap };
    for (const a of [...(clrOver?.attributes ?? [])]) clrMap[a.name] = a.value;
    const sctx: SlideCtx = { ...ctx, theme: master.theme, clrMap, rels: sr, part, layout, masterPh: master.ph, master: master.styles, nextId: 1000 };
    const slide: Slide = { id: newSlideId(), objs: [], notes: '' };
    // Рисунки и фигуры образца и макета (логотипы, полосы), кроме заполнителей — под объектами слайда.
    const decor: Obj[] = [];
    const nonPh = (tree: Element | undefined, r: Rels, p: string) => {
      const t = tree ? (tree.cloneNode(true) as Element) : undefined;
      if (!t) return;
      for (const sp of [...t.children]) if (path(sp, 'nvSpPr', 'nvPr', 'ph') || path(sp, 'nvPicPr', 'nvPr', 'ph')) sp.remove();
      readTree({ ...sctx, rels: r, part: p, nextId: 900000 }, t, identity, decor);
    };
    if (d.getAttribute('showMasterSp') !== '0' && !(layout as { hideMaster?: boolean }).hideMaster) nonPh(master.tree, master.rels, master.part);
    const lt = parse(readText(files, layout.part) ?? '<x/>').documentElement;
    nonPh(path(lt, 'cSld', 'spTree'), layout.rels, layout.part);
    decor.forEach((o, i) => { o.id = 900000 + i; o.name = `Образец: ${o.name ?? ''}`; });
    readTree(sctx, path(d, 'cSld', 'spTree'), identity, slide.objs);
    if (decor.length) { slide.objs.unshift(...decor); lose(sctx, 'оформление образца слайдов (сохраняется как обычные объекты)'); }
    slide.bg = readBg(sctx, kid(d, 'cSld')) ?? layout.bg ?? master.bg;
    // Сначала вариант PowerPoint 2010+ (Choice, p14:prism и др.), иначе обычный или запасной (Fallback).
    const tr = path(d, 'AlternateContent', 'Choice', 'transition') ?? kid(d, 'transition') ?? path(d, 'AlternateContent', 'Fallback', 'transition');
    const effect = kids(tr).find((c) => c.localName !== 'sndAc' && c.localName !== 'extLst');
    const kind = effect?.localName;
    const st = path(kid(tr, 'sndAc'), 'stSnd');
    const snd = kid(st, 'snd');
    if (snd) {
      const sound = readSound(sctx, snd, snd.getAttribute('name'));
      if (sound) { if (st!.getAttribute('loop') === '1') sound.loop = true; slide.trSound = sound; }
      else lose(sctx, 'звук перехода (не вложен в файл или не WAV)');
    } else if (kid(tr, 'sndAc')) lose(sctx, 'остановка предыдущего звука при переходе');
    if (tr && kind) {
      slide.transition = kind;
      const spd = tr.getAttribute('spd');
      if (spd) slide.trSpd = spd;
      const dur = [...tr.attributes].find((a) => a.localName === 'dur')?.value;
      if (dur && !isNaN(+dur)) slide.trDur = +dur;
      if (tr.getAttribute('advClick') === '0') slide.advClick = false;
      const adv = tr.getAttribute('advTm');
      if (adv && !isNaN(+adv)) slide.advTm = +adv;
      const args: Record<string, string> = {};
      for (const a of effect ? [...effect.attributes] : []) args[a.localName] = a.value;
      if (Object.keys(args).length) slide.trArgs = args;
      const loss = transitionLoss(kind, args);
      if (loss) lose(sctx, loss);
    } else {
      // Без перехода, но с автопереходом (<p:transition advTm=…/> без вложенного элемента).
      const bare = kid(d, 'transition');
      const adv = bare?.getAttribute('advTm');
      if (adv && !isNaN(+adv)) slide.advTm = +adv;
      if (bare?.getAttribute('advClick') === '0') slide.advClick = false;
    }
    const anim = readSteps(d, sctx);
    slide.steps = anim.steps;
    slide.timingRaw = anim.raw;
    if (anim.extra) slide.timingExtra = anim.extra;
    const notesPart = relOfType(sr, 'notesSlide')?.target;
    const nx = notesPart && readText(files, notesPart);
    if (nx) {
      const nd = parse(nx).documentElement;
      for (const sp of kids(path(nd, 'cSld', 'spTree'), 'sp')) {
        if (path(sp, 'nvSpPr', 'nvPr', 'ph')?.getAttribute('type') !== 'body') continue;
        slide.notes = kids(kid(sp, 'txBody'), 'p').map((p) => [...p.getElementsByTagNameNS(A, 't')].map((t) => t.textContent).join('')).join('\n');
      }
    }
    if (d.getElementsByTagName('p:extLst').length || kid(d, 'extLst')) { /* расширения PowerPoint 2010+ — не теряем, при сохранении пишем своё */ }
    pres.slides.push(slide);
  }
  if (!pres.slides.length) throw new Error('в презентации нет слайдов');
  if (files['ppt/commentAuthors.xml'] || Object.keys(files).some((f) => f.startsWith('ppt/comments/'))) lose(ctx, 'примечания');
  if (Object.keys(files).some((f) => f.startsWith('ppt/fonts/'))) lose(ctx, 'встроенные шрифты');
  if (presXml.includes('sectionLst')) lose(ctx, 'разделы');
  pres.meta.lossy = [...ctx.lossy.keys()];
  return { pres };
}
