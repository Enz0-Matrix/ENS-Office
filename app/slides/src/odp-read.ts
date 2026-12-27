// SPDX-License-Identifier: AGPL-3.0-or-later
// Чтение .odp (OpenDocument Presentation) в модель ENS-Slides. Только открытие: сохраняется всегда новый .pptx,
// исходный файл не перезаписывается. Переносятся: слайды и размер, фон, рисунки образца, надписи и заполнители,
// списки, фигуры (в том числе свободные контуры), линии, рисунки, группы, таблицы, простые диаграммы, заметки,
// часть переходов. Всё остальное считается и попадает в meta.lossy: программа говорит об этом при открытии.

import { unzipSync } from 'fflate';
import type { Cell, Chart, CustCmd, CustPath, Fill, Line, Obj, Para, Pres, Run, Series, Slide, TextBody } from './model';
import { newSlideId } from './model';
import { adjustHandles, shapePath } from './geometry';

const NS = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  pres: 'urn:oasis:names:tc:opendocument:xmlns:presentation:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  chart: 'urn:oasis:names:tc:opendocument:xmlns:chart:1.0',
  anim: 'urn:oasis:names:tc:opendocument:xmlns:animation:1.0',
};

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff' };

/** Атрибуты ODF читаем по локальному имени: пространства имён у них не пересекаются (кроме оговорённых ниже). */
const at = (e: Element | null | undefined, name: string): string | null => {
  if (!e) return null;
  for (const a of e.attributes) if (a.localName === name) return a.value;
  return null;
};
const kids = (e: Element | null | undefined, name?: string): Element[] => (e ? [...e.children].filter((c) => !name || c.localName === name) : []);
const kid = (e: Element | null | undefined, name: string): Element | undefined => kids(e, name)[0];

/** Длина ODF → EMU. */
function emu(v: string | null | undefined): number | undefined {
  const m = /^\s*(-?[\d.]+)\s*(cm|mm|in|pt|pc|px)?\s*$/.exec(v ?? '');
  if (!m) return undefined;
  const k = { cm: 360000, mm: 36000, in: 914400, pt: 12700, pc: 152400, px: 9525 }[m[2] ?? 'px']!;
  return Math.round(parseFloat(m[1]) * k);
}
const points = (v: string | null | undefined) => { const e = v?.endsWith('%') ? undefined : emu(v); return e === undefined ? undefined : Math.round((e / 12700) * 10) / 10; };
const color = (v: string | null | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : undefined);

/** Свойства стиля: атрибуты всех *-properties под ключами «раздел.имя». */
type Props = Record<string, string>;
interface Style { parent?: string; props: Props; el: Element }

interface Ctx {
  files: Record<string, Uint8Array>;
  /** Стили styles.xml и content.xml раздельно: имена автоматических стилей в них повторяются. */
  common: Map<string, Style>;
  auto: Map<string, Style>;
  lists: Map<string, Element>;
  autoLists: Map<string, Element>;
  gradients: Map<string, Element>;
  fillImages: Map<string, string>;
  fonts: Map<string, string>;
  media: Record<string, string>;
  lossy: Set<string>;
  /** Читаются объекты образца (стили из styles.xml). */
  inMaster: boolean;
  nextId: number;
}

const lose = (ctx: Ctx, what: string) => ctx.lossy.add(what);
const dec = new TextDecoder();

function xml(files: Record<string, Uint8Array>, name: string): Element | null {
  const f = files[name];
  if (!f) return null;
  const d = new DOMParser().parseFromString(dec.decode(f), 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error(`${name} повреждён`);
  return d.documentElement;
}

function ownProps(el: Element): Props {
  const out: Props = {};
  for (const c of el.children) {
    if (!c.localName.endsWith('-properties')) continue;
    const group = c.localName.replace(/-properties$/, '');
    for (const a of c.attributes) out[`${group}.${a.localName}`] = a.value;
  }
  return out;
}

function readStyles(ctx: Ctx, root: Element, holder: Element | undefined, map: Map<string, Style>, lists: Map<string, Element>): void {
  for (const s of kids(holder)) {
    const name = at(s, 'name');
    if (s.localName === 'style' && name) map.set(`${at(s, 'family')}:${name}`, { parent: at(s, 'parent-style-name') ?? undefined, props: ownProps(s), el: s });
    else if (s.localName === 'default-style') map.set(`${at(s, 'family')}:`, { props: ownProps(s), el: s });
    else if (s.localName === 'list-style' && name) lists.set(name, s);
    else if (s.localName === 'gradient' && name) ctx.gradients.set(name, s);
    else if (s.localName === 'fill-image' && name) ctx.fillImages.set(name, at(s, 'href') ?? '');
  }
  for (const f of kids(kid(root, 'font-face-decls'))) {
    const n = at(f, 'name'), fam = at(f, 'font-family');
    if (n && fam) ctx.fonts.set(n, fam.replace(/^['"]|['"]$/g, ''));
  }
}

/** Свойства стиля с родителями: автоматический стиль → общие стили styles.xml. */
function resolve(ctx: Ctx, family: string, name: string | null | undefined): Props {
  const chain: Props[] = [];
  let n = name ?? undefined;
  for (let k = 0; n && k < 16; k++) {
    const s = (ctx.inMaster ? undefined : ctx.auto.get(`${family}:${n}`)) ?? ctx.common.get(`${family}:${n}`);
    if (!s) break;
    chain.unshift(s.props);
    n = s.parent;
  }
  return Object.assign({}, ctx.common.get(`${family}:`)?.props, ...chain) as Props;
}

/** Стиль объекта: graphic (draw:style-name) или presentation (presentation:style-name). */
function objStyle(ctx: Ctx, e: Element): Props {
  const p = e.getAttributeNS(NS.pres, 'style-name');
  return p ? resolve(ctx, 'presentation', p) : resolve(ctx, 'graphic', e.getAttributeNS(NS.draw, 'style-name'));
}

function addMedia(ctx: Ctx, href: string): string | undefined {
  const path = href.replace(/^\.\//, '');
  const bytes = ctx.files[path];
  if (!bytes) return undefined;
  const key = path.split('/').pop()!;
  if (!ctx.media[key]) {
    const ext = key.split('.').pop()?.toLowerCase() ?? '';
    let mime = MIME[ext];
    if (!mime) { if (bytes[0] === 0x89 && bytes[1] === 0x50) mime = 'image/png'; else return undefined; }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    ctx.media[key] = `data:${mime};base64,${btoa(bin)}`;
  }
  return key;
}

// ---------- заливка, линия, тень ----------

const alpha = (c: string, opacity: string | undefined) => {
  const o = opacity?.endsWith('%') ? parseFloat(opacity) / 100 : 1;
  return o < 1 ? `${c}${Math.round(Math.max(0, o) * 255).toString(16).padStart(2, '0').toUpperCase()}` : c;
};

function fillOf(ctx: Ctx, p: Props, group = 'graphic'): Fill | undefined {
  const get = (n: string) => p[`${group}.${n}`];
  switch (get('fill')) {
    case 'none': return null;
    case 'solid': return alpha(color(get('fill-color')) ?? '#99CCFF', get('opacity'));
    case 'gradient': {
      const g = ctx.gradients.get(get('fill-gradient-name') ?? '');
      const a = color(at(g, 'start-color')), b = color(at(g, 'end-color'));
      if (!g || !a || !b) { lose(ctx, 'градиентные заливки (показаны сплошным цветом)'); return color(get('fill-color')) ?? null; }
      if (at(g, 'style') !== 'linear') lose(ctx, 'нелинейные градиенты (стали линейными)');
      const angle = parseFloat(at(g, 'angle') ?? '0');
      // В ODF угол против часовой в десятых градуса (или с суффиксом deg), 0 — сверху вниз.
      const deg = /deg$/.test(at(g, 'angle') ?? '') ? angle : angle / 10;
      return { angle: (((90 - deg) % 360) + 360) % 360, stops: [{ pos: 0, color: a }, { pos: 1, color: b }] };
    }
    case 'bitmap': {
      const key = addMedia(ctx, ctx.fillImages.get(get('fill-image-name') ?? '') ?? '');
      if (key) return { pic: key };
      lose(ctx, 'заливки рисунком');
      return null;
    }
    case 'hatch': lose(ctx, 'штриховка (показана сплошным цветом)'); return color(get('fill-color')) ?? null;
    default: return undefined;
  }
}

function lineOf(ctx: Ctx, p: Props): Line | null {
  const stroke = p['graphic.stroke'];
  if (!stroke || stroke === 'none') return null;
  const line: Line = { color: alpha(color(p['graphic.stroke-color']) ?? '#000000', p['graphic.stroke-opacity']), width: emu(p['graphic.stroke-width']) || 9525 };
  if (stroke === 'dash') line.dash = 'dash';
  if (p['graphic.marker-start']) line.head = { t: 'triangle' };
  if (p['graphic.marker-end']) line.tail = { t: 'triangle' };
  if (p['graphic.marker-start'] || p['graphic.marker-end']) lose(ctx, 'вид концов линий (все показаны треугольной стрелкой)');
  return line;
}

function shadowOf(o: Obj, p: Props): void {
  if (p['graphic.shadow'] !== 'visible') return;
  const x = emu(p['graphic.shadow-offset-x']) ?? 76200, y = emu(p['graphic.shadow-offset-y']) ?? 76200;
  o.shadow = true;
  o.shdw = { color: alpha(color(p['graphic.shadow-color']) ?? '#808080', p['graphic.shadow-opacity']), blur: emu(p['graphic.shadow-blur']) ?? 0, dist: Math.round(Math.hypot(x, y)), dir: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
}

// ---------- текст ----------

function runProps(ctx: Ctx, p: Props): Omit<Run, 'text'> {
  const r: Omit<Run, 'text'> = {};
  const w = p['text.font-weight'];
  if (w === 'bold' || Number(w) >= 600) r.b = true; else if (w === 'normal') r.b = false;
  if (/italic|oblique/.test(p['text.font-style'] ?? '')) r.i = true;
  if ((p['text.text-underline-style'] ?? 'none') !== 'none') r.u = true;
  if ((p['text.text-line-through-style'] ?? 'none') !== 'none') r.strike = true;
  const pos = p['text.text-position'];
  if (pos && !/^0%/.test(pos)) r.base = /^(sub|-)/.test(pos) ? 'sub' : 'sup';
  const size = points(p['text.font-size']);
  if (size) r.size = size;
  const c = color(p['text.color']);
  if (c) r.color = c;
  const hl = color(p['text.background-color']);
  if (hl) r.hl = hl;
  const f = p['text.font-name'] ? ctx.fonts.get(p['text.font-name']) ?? p['text.font-name'] : p['text.font-family']?.replace(/^['"]|['"]$/g, '');
  if (f) r.font = f;
  return r;
}

/** Абзацы из text:p и text:list. `outline(level)` — свойства уровня структуры у заполнителя «Текст». */
function readParas(ctx: Ctx, box: Element, base: Props, outline: ((level: number) => Props) | null): Para[] {
  const out: Para[] = [];
  const paragraph = (p: Element, level: number, bullet: string | null) => {
    const lv = outline ? outline(level) : base;
    const ps = resolve(ctx, 'paragraph', p.getAttributeNS(NS.text, 'style-name'));
    const all = { ...lv, ...ps };
    const runs: Run[] = [];
    const walk = (node: Element, props: Props, href?: string) => {
      const push = (text: string) => {
        if (!text) return;
        const run: Run = { text, ...runProps(ctx, props) };
        if (href) run.href = href;
        runs.push(run);
      };
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { push((n.textContent ?? '').replace(/[\t\r\n ]+/g, ' ')); continue; }
        if (n.nodeType !== 1) continue;
        const e = n as Element;
        switch (e.localName) {
          case 'span': walk(e, { ...props, ...resolve(ctx, 'text', e.getAttributeNS(NS.text, 'style-name')) }, href); break;
          case 'a': {
            const url = at(e, 'href') ?? '';
            if (/^(https?:|mailto:)/i.test(url)) walk(e, props, url);
            else { lose(ctx, 'ссылки на слайды и файлы (остался только текст)'); walk(e, props, href); }
            break;
          }
          case 's': push(' '.repeat(Number(at(e, 'c') ?? 1) || 1)); break;
          case 'tab': push('\t'); break;
          case 'line-break': runs.push({ text: '\n' }); break;
          case 'page-number': case 'page-count': case 'date': case 'time': case 'header': case 'footer': case 'date-time':
            lose(ctx, 'поля (номер слайда, дата) стали обычным текстом'); walk(e, props, href); break;
          case 'annotation': lose(ctx, 'примечания'); break;
          default: walk(e, props, href);
        }
      }
    };
    walk(p, all);
    const para: Para = { runs };
    const a = all['paragraph.text-align'];
    if (a === 'center') para.align = 'ctr'; else if (a === 'end' || a === 'right') para.align = 'r'; else if (a === 'justify') para.align = 'just';
    if (level) para.level = level;
    para.bullet = runs.length || bullet ? bullet : null;
    const end = points(all['text.font-size']);
    if (end) para.endSize = end;
    out.push(para);
  };
  const listKind = (name: string | null, level: number): string => {
    const style = name ? (ctx.inMaster ? undefined : ctx.autoLists.get(name)) ?? ctx.lists.get(name) : undefined;
    const lv = kids(style).find((c) => Number(at(c, 'level') ?? 0) === level + 1);
    if (lv?.localName === 'list-level-style-number') {
      const f = at(lv, 'num-format') ?? '1';
      const kind = f === 'a' ? 'alphaLc' : f === 'A' ? 'alphaUc' : f === 'i' ? 'romanLc' : f === 'I' ? 'romanUc' : 'arabic';
      return `${kind}${at(lv, 'num-suffix') === ')' ? 'ParenR' : 'Period'}`;
    }
    return at(lv, 'bullet-char') || '•';
  };
  const walk = (node: Element, level: number, list: string | null, inList: boolean) => {
    for (const e of kids(node)) {
      if (e.localName === 'p' || e.localName === 'h') paragraph(e, level, inList ? listKind(list, level) : null);
      else if (e.localName === 'list') {
        const name = e.getAttributeNS(NS.text, 'style-name') ?? list;
        for (const item of kids(e)) walk(item, inList ? level + 1 : 0, name, true);
      }
    }
  };
  walk(box, 0, null, false);
  return out;
}

/** Надпись объекта: box — элемент с text:p/text:list (draw:text-box или сама фигура). */
function readBody(ctx: Ctx, holder: Element, box: Element, style: Props, shape: boolean): TextBody | undefined {
  const presName = holder.getAttributeNS(NS.pres, 'style-name');
  const master = presName ? (ctx.auto.get(`presentation:${presName}`)?.parent ?? presName) : '';
  const m = /^(.*)-outline1$/.exec(master);
  const outline = m ? (level: number) => ({ ...style, ...(level ? resolve(ctx, 'presentation', `${m[1]}-outline${level + 1}`) : {}) }) : null;
  const textStyle = holder.getAttributeNS(NS.draw, 'text-style-name');
  const base = { ...style, ...(textStyle ? resolve(ctx, 'paragraph', textStyle) : {}) };
  const paras = readParas(ctx, box, base, outline);
  if (!paras.length) return undefined;
  if (shape && paras.every((p) => !p.runs.length)) return undefined;
  const d = runProps(ctx, base);
  const t: TextBody = { paras, defSize: d.size ?? 18 };
  if (d.color) t.defColor = d.color;
  if (d.font) t.defFont = d.font;
  if (d.b) t.defBold = true;
  const va = style['graphic.textarea-vertical-align'];
  t.anchor = va === 'middle' ? 'ctr' : va === 'bottom' ? 'b' : 't';
  t.insets = [emu(style['graphic.padding-left']) ?? 91440, emu(style['graphic.padding-top']) ?? 45720, emu(style['graphic.padding-right']) ?? 91440, emu(style['graphic.padding-bottom']) ?? 45720];
  if (style['graphic.shrink-to-fit'] === 'true') t.autofit = 'norm';
  if (style['graphic.wrap-option'] === 'no-wrap') t.wrap = false;
  return t;
}

// ---------- положение ----------

/** Прямоугольник объекта с учётом draw:transform (поворот вокруг начала координат, затем сдвиг). */
function place(ctx: Ctx, e: Element, o: Obj): void {
  o.w = emu(at(e, 'width')) ?? 0;
  o.h = emu(at(e, 'height')) ?? 0;
  o.x = emu(at(e, 'x')) ?? 0;
  o.y = emu(at(e, 'y')) ?? 0;
  const tr = e.getAttributeNS(NS.draw, 'transform');
  if (!tr) return;
  let angle = 0, tx = o.x, ty = o.y;
  for (const [, op, args] of tr.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = args.trim().split(/[\s,]+/);
    if (op === 'rotate') angle = parseFloat(a[0]);
    else if (op === 'translate') { tx = emu(a[0]) ?? 0; ty = emu(a[1]) ?? 0; }
    else lose(ctx, 'наклон и растяжение фигур');
  }
  // ODF: угол в радианах против часовой; (tx, ty) — куда попадает левый верхний угол.
  const c = Math.cos(-angle), s = Math.sin(-angle);
  const cx = tx + (o.w / 2) * c - (o.h / 2) * s, cy = ty + (o.w / 2) * s + (o.h / 2) * c;
  o.x = Math.round(cx - o.w / 2);
  o.y = Math.round(cy - o.h / 2);
  const deg = Math.round((((-angle * 180) / Math.PI) % 360 + 360) % 360 * 100) / 100;
  if (deg && deg !== 360) o.rot = deg;
}

/** svg:d → контуры в долях 0..1 (viewBox). null — есть дуги или непонятные команды. */
export function svgPath(d: string, box: number[]): CustPath | null {
  const [bx, by, bw, bh] = box;
  if (!bw && !bh) return null;
  const nx = (v: number) => (v - bx) / (bw || 1), ny = (v: number) => (v - by) / (bh || 1);
  const cmds: CustCmd[] = [];
  let x = 0, y = 0, sx = 0, sy = 0, c2x = 0, c2y = 0, closed = false;
  for (const [, cmd, rest] of d.matchAll(/([a-zA-Z])([^a-df-zA-DF-Z]*)/g)) {
    const a = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number);
    const up = cmd.toUpperCase(), rel = cmd !== up;
    const step = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, Z: 0 }[up];
    if (step === undefined) return null;
    if (up === 'Z') { cmds.push(['Z']); closed = true; x = sx; y = sy; continue; }
    for (let i = 0; i + step <= a.length; i += step) {
      const px = (k: number) => a[i + k] + (rel ? x : 0), py = (k: number) => a[i + k] + (rel ? y : 0);
      if (up === 'M' && i === 0) { x = px(0); y = py(1); sx = x; sy = y; cmds.push(['M', nx(x), ny(y)]); }
      else if (up === 'M' || up === 'L') { const X = px(0), Y = py(1); x = X; y = Y; cmds.push(['L', nx(x), ny(y)]); }
      else if (up === 'H') { x = a[i] + (rel ? x : 0); cmds.push(['L', nx(x), ny(y)]); }
      else if (up === 'V') { y = a[i] + (rel ? y : 0); cmds.push(['L', nx(x), ny(y)]); }
      else if (up === 'Q') { const qx = px(0), qy = py(1), X = px(2), Y = py(3); cmds.push(['Q', nx(qx), ny(qy), nx(X), ny(Y)]); x = X; y = Y; }
      else {
        const s = up === 'S';
        const ax = s ? 2 * x - c2x : px(0), ay = s ? 2 * y - c2y : py(1);
        const k = s ? 0 : 2;
        const bx2 = px(k), by2 = py(k + 1), X = px(k + 2), Y = py(k + 3);
        cmds.push(['C', nx(ax), ny(ay), nx(bx2), ny(by2), nx(X), ny(Y)]);
        c2x = bx2; c2y = by2; x = X; y = Y;
        continue;
      }
      c2x = x; c2y = y;
    }
  }
  return cmds.length ? { cmds, fill: closed, stroke: true } : null;
}

/** Фигуры LibreOffice (не из PowerPoint) → prstGeom. */
const GEOM: Record<string, string> = {
  rectangle: 'rect', 'round-rectangle': 'roundRect', ellipse: 'ellipse', 'isosceles-triangle': 'triangle', 'right-triangle': 'rtTriangle',
  diamond: 'diamond', trapezoid: 'trapezoid', parallelogram: 'parallelogram', pentagon: 'pentagon', hexagon: 'hexagon', octagon: 'octagon',
  cross: 'plus', star4: 'star4', star5: 'star5', star8: 'star8', 'right-arrow': 'rightArrow', 'left-arrow': 'leftArrow', 'up-arrow': 'upArrow',
  'down-arrow': 'downArrow', 'left-right-arrow': 'leftRightArrow', 'up-down-arrow': 'upDownArrow', 'pentagon-right': 'homePlate', chevron: 'chevron',
  heart: 'heart', cloud: 'cloud', 'flower': 'star8', ring: 'donut', can: 'can', cube: 'cube', smiley: 'smileyFace', moon: 'moon', sun: 'sun',
  'lightning': 'lightningBolt', forbidden: 'noSmoking', frame: 'frame', 'rectangular-callout': 'wedgeRectCallout', 'round-rectangular-callout': 'wedgeRoundRectCallout', 'round-callout': 'wedgeEllipseCallout', 'cloud-callout': 'cloudCallout',
  'flowchart-process': 'flowChartProcess', 'flowchart-alternate-process': 'flowChartAlternateProcess', 'flowchart-decision': 'flowChartDecision', 'flowchart-connector': 'flowChartConnector', 'flowchart-terminator': 'flowChartTerminator', 'flowchart-data': 'flowChartInputOutput', 'flowchart-document': 'flowChartDocument',
};

function customShape(ctx: Ctx, e: Element, o: Obj): void {
  const g = kid(e, 'enhanced-geometry');
  const type = at(g, 'type') ?? 'rectangle';
  if (at(g, 'mirror-horizontal') === 'true') o.flipH = true;
  if (at(g, 'mirror-vertical') === 'true') o.flipV = true;
  const geom = type.startsWith('ooxml-') ? type.slice(6) : GEOM[type];
  if (geom && geom !== 'non-primitive') {
    o.geom = geom;
    const mods = (at(g, 'modifiers') ?? '').trim().split(/\s+/).map(Number);
    if (type.startsWith('ooxml-')) {
      const names = adjustHandles(geom, o.w, o.h).map((h) => h.name);
      if (names.length === mods.length && mods.every((v) => !isNaN(v))) o.adj = Object.fromEntries(names.map((n, i) => [n, Math.round(mods[i])]));
    }
    if (!shapePath(geom, 100, 100).known) lose(ctx, 'некоторые фигуры (нарисованы прямоугольником; в новом .pptx вид фигуры сохранится)');
    return;
  }
  const custom = enhancedPaths(g);
  if (custom) { o.custom = custom; return; }
  o.geom = 'rect';
  lose(ctx, 'фигуры LibreOffice без соответствия (стали прямоугольниками)');
}

/**
 * Свободный контур draw:enhanced-path: части разделены N, у каждой может быть свой размер (drawooo:sub-view-size),
 * F — без заливки, S — без обводки. Дуги и формулы (кроме ширины и высоты) не разбираются: null.
 */
function enhancedPaths(g: Element | undefined): CustPath[] | null {
  if (!g || /[ABGTUVWXY]/.test(g.getAttributeNS('http://openoffice.org/2010/draw', 'enhanced-path') ?? '')) return null;
  const view = (at(g, 'viewBox') ?? '').split(/\s+/).map(Number);
  const sizes = (g.getAttributeNS('http://openoffice.org/2010/draw', 'sub-view-size') ?? '').trim().split(/\s+/).map(Number);
  const eq = new Map(kids(g, 'equation').map((e) => [at(e, 'name'), at(e, 'formula')]));
  const out: CustPath[] = [];
  const parts = (g.getAttributeNS(NS.draw, 'enhanced-path') ?? '').split('N').filter((p) => p.trim());
  for (const [i, part] of parts.entries()) {
    const k = Math.min(i, Math.floor(sizes.length / 2) - 1);
    const [w, h] = k >= 0 ? [sizes[k * 2], sizes[k * 2 + 1]] : [view[2], view[3]];
    if (!w || !h) return null;
    const d = part.replace(/\?(\w+)/g, (all, n: string) => (eq.get(n) === 'logwidth' ? String(w) : eq.get(n) === 'logheight' ? String(h) : all));
    if (d.includes('?') || d.includes('$')) return null;
    const p = svgPath(d.replace(/[FS]/g, ' '), [view[0] || 0, view[1] || 0, w, h]);
    if (!p) return null;
    p.fill = !d.includes('F') && p.fill;
    p.stroke = !d.includes('S');
    out.push(p);
  }
  return out.length ? out : null;
}

// ---------- таблицы и диаграммы ----------

function readTable(ctx: Ctx, tbl: Element): Obj['table'] {
  const cols: number[] = [];
  const colStyles: (string | null)[] = [];
  for (const c of tbl.getElementsByTagNameNS(NS.table, 'table-column')) {
    const w = emu(resolve(ctx, 'table-column', at(c, 'style-name'))['table-column.column-width']) ?? 914400;
    for (let i = 0; i < (Number(at(c, 'number-columns-repeated') ?? 1) || 1) && cols.length < 200; i++) { cols.push(w); colStyles.push(at(c, 'default-cell-style-name')); }
  }
  const rows = [...tbl.getElementsByTagNameNS(NS.table, 'table-row')].map((tr) => {
    const h = emu(resolve(ctx, 'table-row', at(tr, 'style-name'))['table-row.row-height']) ?? 370840;
    const cells: Cell[] = [];
    for (const tc of kids(tr)) {
      const covered = tc.localName === 'covered-table-cell';
      if (!covered && tc.localName !== 'table-cell') continue;
      // Оформление ячейки бывает задано у строки или столбца (так пишет Impress).
      const name = at(tc, 'style-name') ?? at(tr, 'default-cell-style-name') ?? colStyles[cells.length];
      const s = { ...resolve(ctx, 'graphic', name), ...resolve(ctx, 'table-cell', name) };
      const paras = readParas(ctx, tc, s, null);
      const text: TextBody = { paras: paras.length ? paras : [{ runs: [] }], defSize: points(s['text.font-size']) ?? 18 };
      const cell: Cell = { text };
      const f = fillOf(ctx, s) ?? color(s['table-cell.background-color']);
      if (f !== undefined) cell.fill = f;
      const cs = Number(at(tc, 'number-columns-spanned') ?? 1), rs = Number(at(tc, 'number-rows-spanned') ?? 1);
      if (cs > 1) cell.gridSpan = cs;
      if (rs > 1) cell.rowSpan = rs;
      if (covered) cell.hMerge = true;
      for (let i = 0; i < (Number(at(tc, 'number-columns-repeated') ?? 1) || 1) && cells.length < cols.length; i++) cells.push(i ? structuredClone(cell) : cell);
    }
    return { h, cells };
  });
  // Накрытая ячейка под объединением по вертикали помечается vMerge, по горизонтали — hMerge.
  rows.forEach((r, y) => r.cells.forEach((c, x) => {
    for (let dy = 0; dy < (c.rowSpan ?? 1); dy++) for (let dx = 0; dx < (c.gridSpan ?? 1); dx++) {
      const t = rows[y + dy]?.cells[x + dx];
      if (!t || (!dx && !dy)) continue;
      if (dy) { t.vMerge = true; if (!dx) delete t.hMerge; if (!dx && c.gridSpan) t.gridSpan = c.gridSpan; }
      else { t.hMerge = true; if (c.rowSpan) t.rowSpan = c.rowSpan; }
    }
  }));
  if (at(tbl, 'template-name')) lose(ctx, 'стили таблиц (показано оформление ячеек и стиль по умолчанию)');
  return cols.length && rows.length ? { cols, rows } : undefined;
}

/** Диаграмма из вложенного объекта: тип и локальная таблица данных. Оформление не переносится. */
function readChart(ctx: Ctx, dir: string): Chart | undefined {
  const root = xml(ctx.files, `${dir}/content.xml`);
  const chart = root?.getElementsByTagNameNS(NS.chart, 'chart')[0];
  if (!root || !chart) return undefined;
  const cls = (at(chart, 'class') ?? '').split(':').pop()!;
  const kinds: Record<string, Chart['kind']> = { bar: 'col', line: 'line', circle: 'pie', ring: 'doughnut' };
  let kind = kinds[cls];
  if (!kind) return undefined;
  if (kind === 'col') {
    const plot = kid(chart, 'plot-area');
    const style = at(plot, 'style-name');
    for (const s of root.getElementsByTagNameNS(NS.style, 'style')) {
      if (at(s, 'name') === style && at(kid(s, 'chart-properties'), 'vertical') === 'true') kind = 'bar';
    }
  }
  const table = root.getElementsByTagNameNS(NS.table, 'table')[0];
  if (!table) return undefined;
  const grid = [...table.getElementsByTagNameNS(NS.table, 'table-row')].map((tr) => kids(tr, 'table-cell').map((c) => ({ text: kids(c, 'p').map((p) => p.textContent ?? '').join(' '), value: Number(at(c, 'value') ?? NaN) })));
  if (grid.length < 2 || grid[0].length < 2) return undefined;
  const body = grid.slice(1);
  const series: Series[] = grid[0].slice(1).map((h, i) => ({ name: h.text || `Ряд ${i + 1}`, values: body.map((r) => (isNaN(r[i + 1]?.value ?? NaN) ? 0 : r[i + 1].value)) }));
  const title = kids(kid(chart, 'title'), 'p').map((p) => p.textContent).join(' ');
  lose(ctx, 'оформление диаграмм (перенесены вид и данные)');
  return { kind, cats: body.map((r) => r[0]?.text ?? ''), series, ...(title ? { title } : {}), legend: !!kid(chart, 'legend') };
}

// ---------- объекты ----------

const PH: Record<string, string> = { title: 'title', subtitle: 'subTitle', outline: 'body' };

function readObj(ctx: Ctx, e: Element): Obj | null {
  if (e.namespaceURI !== NS.draw) return null;
  const o: Obj = { id: ctx.nextId++, kind: 'shape', x: 0, y: 0, w: 0, h: 0 };
  const name = e.getAttributeNS(NS.draw, 'name');
  if (name) o.name = name;
  if (kid(e, 'event-listeners')) lose(ctx, 'действия по щелчку и звуки объектов');
  const style = objStyle(ctx, e);
  if (e.localName === 'g') {
    const children = kids(e).map((c) => readObj(ctx, c)).filter((c): c is Obj => !!c);
    if (!children.length) return null;
    o.kind = 'group';
    o.children = children;
    o.x = Math.min(...children.map((c) => c.x));
    o.y = Math.min(...children.map((c) => c.y));
    o.w = Math.max(...children.map((c) => c.x + c.w)) - o.x;
    o.h = Math.max(...children.map((c) => c.y + c.h)) - o.y;
    return o;
  }
  place(ctx, e, o);
  if (e.localName === 'frame') return readFrame(ctx, e, o, style);
  switch (e.localName) {
    case 'rect': o.geom = at(e, 'corner-radius') && emu(at(e, 'corner-radius')) ? 'roundRect' : 'rect'; break;
    case 'ellipse': case 'circle': {
      o.geom = 'ellipse';
      if (!o.w && at(e, 'r')) { const r = emu(at(e, 'r'))!; o.x = emu(at(e, 'cx'))! - r; o.y = emu(at(e, 'cy'))! - r; o.w = o.h = 2 * r; }
      if ((at(e, 'kind') ?? 'full') !== 'full') lose(ctx, 'дуги и секторы (показаны целым овалом)');
      break;
    }
    case 'custom-shape': customShape(ctx, e, o); break;
    case 'line': case 'connector': case 'measure': {
      const x1 = emu(at(e, 'x1')) ?? 0, y1 = emu(at(e, 'y1')) ?? 0, x2 = emu(at(e, 'x2')) ?? 0, y2 = emu(at(e, 'y2')) ?? 0;
      Object.assign(o, { geom: 'line', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
      if (x2 < x1) o.flipH = true;
      if (y2 < y1) o.flipV = true;
      if (e.localName === 'connector' && (at(e, 'type') ?? 'standard') !== 'line') lose(ctx, 'ломаные и изогнутые соединительные линии (стали прямыми)');
      if (e.localName === 'measure') lose(ctx, 'размерные линии (без подписи размера)');
      o.line = lineOf(ctx, style);
      return o;
    }
    case 'path': case 'polygon': case 'polyline': {
      const box = (at(e, 'viewBox') ?? '').split(/\s+/).map(Number);
      const pts = at(e, 'points');
      const d = pts ? `M${pts.trim().split(/\s+/).join(' L')}${e.localName === 'polygon' ? ' Z' : ''}` : at(e, 'd') ?? '';
      const p = box.length === 4 ? svgPath(d, box) : null;
      if (p) o.custom = [p]; else { o.geom = 'rect'; lose(ctx, 'свободные контуры с дугами (стали прямоугольниками)'); }
      break;
    }
    default:
      lose(ctx, `объекты вида «${e.localName}»`);
      return null;
  }
  o.fill = fillOf(ctx, style) ?? null;
  o.line = lineOf(ctx, style);
  shadowOf(o, style);
  const text = readBody(ctx, e, e, style, true);
  if (text) o.text = text;
  return o;
}

function readFrame(ctx: Ctx, e: Element, o: Obj, style: Props): Obj | null {
  const cls = e.getAttributeNS(NS.pres, 'class') ?? '';
  const object = kid(e, 'object'), ole = kid(e, 'object-ole'), plugin = kid(e, 'plugin'), tbl = kid(e, 'table'), image = kid(e, 'image'), box = kid(e, 'text-box');
  if (tbl) { const t = readTable(ctx, tbl); if (!t) return null; o.kind = 'table'; o.table = t; return o; }
  if (object) {
    const chart = readChart(ctx, (at(object, 'href') ?? '').replace(/^\.\//, ''));
    if (chart) { o.kind = 'chart'; o.chart = chart; return o; }
  }
  if (object || ole || plugin) {
    lose(ctx, plugin ? 'видео и звук' : 'вложенные объекты (формулы, диаграммы редких видов, документы)');
    const key = image ? addMedia(ctx, at(image, 'href') ?? '') : undefined;
    if (key) { o.kind = 'pic'; o.media = key; return o; }
    // Ничего не убираем молча: на месте объекта остаётся подписанная рамка.
    o.geom = 'rect'; o.fill = null; o.line = { color: '#808080', width: 12700, dash: 'dash' };
    o.text = { paras: [{ runs: [{ text: plugin ? 'Видео или звук не перенесены' : 'Вложенный объект не перенесён' }], align: 'ctr', bullet: null }], anchor: 'ctr', defSize: 14, defColor: '#808080' };
    return o;
  }
  if (image) {
    const href = at(image, 'href');
    const bin = kid(image, 'binary-data');
    let key = href ? addMedia(ctx, href) : undefined;
    if (!key && bin) { key = `odp${o.id}.png`; ctx.media[key] = `data:image/png;base64,${(bin.textContent ?? '').replace(/\s+/g, '')}`; }
    if (!key) { lose(ctx, 'рисунки SVM/EMF/WMF и внешние ссылки на рисунки'); return null; }
    o.kind = 'pic';
    o.media = key;
    const clip = /rect\(([^)]*)\)/.exec(style['graphic.clip'] ?? '');
    if (clip && clip[1].split(/[, ]+/).some((v) => parseFloat(v))) lose(ctx, 'обрезка рисунков (показан весь рисунок)');
    if (style['graphic.shadow'] === 'visible') shadowOf(o, style);
    const line = lineOf(ctx, style);
    if (line) o.line = line;
    return o;
  }
  if (box) {
    o.kind = 'text';
    const ph = PH[cls];
    if (ph) o.ph = ph;
    o.text = readBody(ctx, e, box, style, false) ?? { paras: [{ runs: [] }], defSize: points(style['text.font-size']) ?? 18 };
    const f = fillOf(ctx, style);
    if (f) o.fill = f;
    const line = lineOf(ctx, style);
    if (line) o.line = line;
    return o;
  }
  lose(ctx, 'рамки неизвестного содержимого');
  return null;
}

// ---------- слайды ----------

const PAGE_SERVICE = new Set(['notes', 'forms', 'par', 'seq', 'animations', 'glue-point', 'layer-set']);

function transition(ctx: Ctx, slide: Slide, p: Props): void {
  const type = p['drawing-page.type'], sub = p['drawing-page.subtype'] ?? '';
  const dir = /Left/.test(sub) ? 'r' : /Right/.test(sub) ? 'l' : /Top/.test(sub) ? 'd' : /Bottom/.test(sub) ? 'u' : undefined;
  const style = p['drawing-page.transition-style'];
  if (type === 'fade' && /crossfade|fadeOverColor|^$/.test(sub)) slide.transition = 'fade';
  else if (type === 'pushWipe') { slide.transition = 'push'; if (dir) slide.trArgs = { dir }; }
  else if (type === 'barWipe') { slide.transition = 'wipe'; }
  else if (type || (style && style !== 'none')) lose(ctx, 'переходы между слайдами части видов');
  if (slide.transition) slide.trSpd = p['drawing-page.transition-speed'] === 'slow' ? 'slow' : p['drawing-page.transition-speed'] === 'fast' ? 'fast' : 'med';
  if (p['drawing-page.transition-type'] === 'automatic') {
    const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?/.exec(p['drawing-page.duration'] ?? '');
    if (m) slide.advTm = Math.round((Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) * 1000);
  }
  if (p['drawing-page.visibility'] === 'hidden') lose(ctx, 'скрытые слайды (стали видимыми)');
}

export function importOdp(bytes: Uint8Array, title = 'Презентация'): { pres: Pres } {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error('это не файл OpenDocument (.odp): архив не читается'); }
  if (!dec.decode(files.mimetype ?? new Uint8Array()).includes('opendocument.presentation')) throw new Error('это не презентация OpenDocument (.odp)');
  if (dec.decode(files['META-INF/manifest.xml'] ?? new Uint8Array()).includes('encryption-data')) throw new Error('файл защищён паролем: снимите защиту в той программе, где он создан');
  const content = xml(files, 'content.xml');
  if (!content) throw new Error('в архиве нет content.xml');
  const styles = xml(files, 'styles.xml');
  const ctx: Ctx = { files, common: new Map(), auto: new Map(), lists: new Map(), autoLists: new Map(), gradients: new Map(), fillImages: new Map(), fonts: new Map(), media: {}, lossy: new Set(), inMaster: false, nextId: 2 };
  // Автоматические стили styles.xml относятся к образцам слайдов, content.xml — к слайдам.
  const masterAuto = new Map<string, Style>(), masterLists = new Map<string, Element>();
  if (styles) {
    readStyles(ctx, styles, kid(styles, 'styles'), ctx.common, ctx.lists);
    readStyles(ctx, styles, kid(styles, 'automatic-styles'), masterAuto, masterLists);
  }
  readStyles(ctx, content, kid(content, 'automatic-styles'), ctx.auto, ctx.autoLists);
  const masters = new Map(kids(kid(styles, 'master-styles'), 'master-page').map((m) => [at(m, 'name') ?? '', m]));

  const body = kid(kid(content, 'body'), 'presentation');
  const pages = kids(body, 'page');
  if (!pages.length) throw new Error('в презентации нет слайдов');
  const layout = kids(kid(styles, 'automatic-styles'), 'page-layout').find((l) => at(l, 'name') === at(masters.get(pages[0].getAttributeNS(NS.draw, 'master-page-name') ?? ''), 'page-layout-name'));
  const lp = kid(layout, 'page-layout-properties');
  const pres: Pres = { w: emu(at(lp, 'page-width')) ?? 10080000, h: emu(at(lp, 'page-height')) ?? 7560000, slides: [], media: ctx.media, meta: { lossy: [], title, source: 'odp' } };

  for (const page of pages) {
    ctx.nextId = 2;
    const slide: Slide = { id: newSlideId(), objs: [], notes: '' };
    const master = masters.get(page.getAttributeNS(NS.draw, 'master-page-name') ?? '');
    const pageStyle = resolve(ctx, 'drawing-page', page.getAttributeNS(NS.draw, 'style-name'));
    const masterProps = masterAuto.get(`drawing-page:${at(master, 'style-name')}`)?.props ?? {};
    const bg = fillOf(ctx, pageStyle, 'drawing-page') ?? fillOf(ctx, masterProps, 'drawing-page');
    if (bg) slide.bg = bg;
    // Рисунки и надписи образца (кроме заполнителей) — под объектами слайда, как при чтении .pptx.
    if (master && pageStyle['drawing-page.background-objects-visible'] !== 'false') {
      const own = ctx.auto;
      ctx.auto = masterAuto;
      const decor = kids(master).filter((e) => e.namespaceURI === NS.draw && !e.getAttributeNS(NS.pres, 'class')).map((e) => readObj(ctx, e)).filter((o): o is Obj => !!o);
      ctx.auto = own;
      decor.forEach((o) => { o.name = `Образец: ${o.name ?? o.id}`; });
      if (decor.length) lose(ctx, 'оформление образца слайдов (сохраняется как обычные объекты)');
      slide.objs.push(...decor);
    }
    for (const e of kids(page)) {
      if (PAGE_SERVICE.has(e.localName)) continue;
      // Пустые заполнители-заготовки без содержимого не переносим.
      if (e.getAttributeNS(NS.pres, 'placeholder') === 'true' && !PH[e.getAttributeNS(NS.pres, 'class') ?? '']) continue;
      const o = readObj(ctx, e);
      if (o) slide.objs.push(o);
      else if (e.namespaceURI !== NS.draw) lose(ctx, `элементы вида «${e.localName}»`);
    }
    const notes = kid(page, 'notes');
    const nbox = kids(notes, 'frame').find((f) => f.getAttributeNS(NS.pres, 'class') === 'notes');
    if (nbox) slide.notes = readParas(ctx, kid(nbox, 'text-box') ?? nbox, {}, null).map((p) => p.runs.map((r) => r.text).join('')).join('\n').trim();
    transition(ctx, slide, pageStyle);
    // Эффекты объектов: в timing-root лежат anim:par с presentation:preset-class.
    if ([...page.getElementsByTagNameNS(NS.anim, '*')].some((a) => at(a, 'preset-class'))) lose(ctx, 'анимации объектов');
    if ([...page.getElementsByTagNameNS(NS.anim, 'audio')].length) lose(ctx, 'звук переходов и анимаций');
    if (page.getElementsByTagNameNS(NS.office, 'annotation').length) lose(ctx, 'примечания');
    pres.slides.push(slide);
  }
  if (Object.keys(files).some((f) => /^(Basic|Scripts)\//.test(f) && !f.endsWith('/') && !/script-l[bc]\.xml$/.test(f))) lose(ctx, 'макросы');
  if (Object.keys(files).some((f) => f.startsWith('Fonts/'))) lose(ctx, 'встроенные шрифты');
  if (kids(body, 'settings').some((s) => s.children.length)) lose(ctx, 'произвольные показы и настройки показа');
  pres.meta.lossy = [...ctx.lossy];
  return { pres };
}
