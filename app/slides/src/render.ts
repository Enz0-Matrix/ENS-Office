// SPDX-License-Identifier: AGPL-3.0-or-later
// Отрисовка слайда: DOM + SVG в координатах слайда (1 px = 9525 EMU), масштаб — transform: scale() у контейнера.
// Текст — настоящий DOM (выделение, IME, проверка орфографии), фигуры — SVG. Тот же код рисует миниатюры,
// показ и печать, поэтому они не расходятся (docs/09-ens-slides-plan.md, раздел 1).

import { tableLooks } from './tablestyle';
import { DEFAULT_SHADOW } from './shadow';
import { fontStack } from '../../shared/src/fonts';
import { drawChart } from './charts';
import { customPaths, shapePath } from './geometry';
import { EMU_PER_PT, EMU_PER_PX, isEmptyText, placeholderHint, type Fill, type LineEnd, type Obj, type Para, type Pres, type Run, type Slide, type TextBody } from './model';

const px = (emu: number) => emu / EMU_PER_PX;
const ptPx = (pt: number) => (pt * 96) / 72;
/** Поля надписи PowerPoint по умолчанию: 0,25 см слева и справа, 0,13 см сверху и снизу. */
export const DEFAULT_INSETS: [number, number, number, number] = [91440, 45720, 91440, 45720];

const NS = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

let gradSeq = 0;
/** Заливка для SVG (цвет или ссылка на градиент, который добавляется в defs). */
/** Картинки презентации на время отрисовки (заливка фигур рисунком). */
let MEDIA: Record<string, string> = {};

function svgFill(fill: Fill | undefined, defs: SVGDefsElement, w = 0, h = 0): string {
  if (!fill) return 'none';
  if (typeof fill === 'string') return fill;
  if ('pic' in fill) {
    const id = `p${++gradSeq}`;
    const pat = svg('pattern', { id, patternUnits: 'userSpaceOnUse', width: w, height: h });
    pat.append(svg('image', { href: MEDIA[fill.pic] ?? '', width: w, height: h, preserveAspectRatio: 'none' }));
    defs.append(pat);
    return `url(#${id})`;
  }
  const id = `g${++gradSeq}`;
  const rad = (fill.angle * Math.PI) / 180;
  const g = svg('linearGradient', { id, x1: n(0.5 - Math.cos(rad) / 2), y1: n(0.5 - Math.sin(rad) / 2), x2: n(0.5 + Math.cos(rad) / 2), y2: n(0.5 + Math.sin(rad) / 2) });
  for (const s of fill.stops) g.append(svg('stop', { offset: s.pos, 'stop-color': s.color }));
  defs.append(g);
  return `url(#${id})`;
}
const n = (v: number) => Math.round(v * 1000) / 1000;

/** Заливка для CSS (фон слайда, ячейки таблицы). */
export function cssFill(fill: Fill | undefined): string {
  if (!fill) return 'transparent';
  if (typeof fill === 'string') return fill;
  if ('pic' in fill) return `url("${MEDIA[fill.pic] ?? ''}") center / 100% 100% no-repeat`;
  return `linear-gradient(${fill.angle + 90}deg, ${fill.stops.map((s) => `${s.color} ${Math.round(s.pos * 100)}%`).join(', ')})`;
}

const DASH: Record<string, string> = { dash: '8 4', sysDash: '6 2', dot: '2 3', sysDot: '2 2', dashDot: '8 3 2 3', lgDash: '14 5' };

export interface RenderOpts {
  /** Подсказки в пустых заполнителях («Заголовок слайда»): только в редакторе. */
  hints?: boolean;
  /** Объекты, скрытые в начале показа (появятся по щелчку). */
  hidden?: Set<number>;
  /** Объект, который сейчас редактируется: его текст рисует ProseMirror. */
  editing?: number;
}

export function renderSlide(pres: Pres, slide: Slide, opts: RenderOpts = {}): HTMLElement {
  MEDIA = pres.media;
  const root = document.createElement('div');
  root.className = 'slide';
  root.style.width = `${px(pres.w)}px`;
  root.style.height = `${px(pres.h)}px`;
  root.style.background = slide.bg ? cssFill(slide.bg) : '#ffffff';
  for (const o of slide.objs) root.append(renderObj(pres, o, opts));
  return root;
}

export function renderObj(pres: Pres, o: Obj, opts: RenderOpts = {}): HTMLElement {
  MEDIA = pres.media;
  const el = document.createElement('div');
  el.className = `obj obj-${o.kind}`;
  el.dataset.id = String(o.id);
  const s = el.style;
  s.left = `${px(o.x)}px`;
  s.top = `${px(o.y)}px`;
  s.width = `${px(o.w)}px`;
  s.height = `${px(o.h)}px`;
  const tf: string[] = [];
  if (o.rot) tf.push(`rotate(${o.rot}deg)`);
  if (o.flipH) tf.push('scaleX(-1)');
  if (o.flipV) tf.push('scaleY(-1)');
  if (tf.length) s.transform = tf.join(' ');
  if (opts.hidden?.has(o.id)) s.visibility = 'hidden';
  if (o.shadow) {
    const h = o.shdw ?? DEFAULT_SHADOW, a = (h.dir * Math.PI) / 180;
    s.filter = `drop-shadow(${px(h.dist * Math.cos(a)).toFixed(1)}px ${px(h.dist * Math.sin(a)).toFixed(1)}px ${(px(h.blur) / 2).toFixed(1)}px ${h.color})`;
  }

  if (o.kind === 'group' && o.children) {
    // Дети группы хранятся в координатах слайда: снимаем сдвиг группы.
    for (const c of o.children) {
      const ce = renderObj(pres, { ...c, x: c.x - o.x, y: c.y - o.y }, opts);
      el.append(ce);
    }
    return el;
  }
  if (o.kind === 'shape' || (o.kind === 'text' && (o.fill || o.line))) el.append(shapeSvg(o));
  if (o.kind === 'pic') {
    el.append(picture(pres, o));
    if (o.line) el.append(shapeSvg({ ...o, kind: 'shape', fill: null }));
  }
  if (o.kind === 'table' && o.table) {
    fitTable(pres, o);
    Object.assign(s, { width: `${px(o.w)}px`, height: `${px(o.h)}px` });
    el.append(table(pres, o));
  }
  if (o.kind === 'chart' && o.chart) el.append(drawChart(o.chart, px(o.w), px(o.h)));
  if (o.kind === 'other' && o.preview) {
    el.classList.add('obj-preview');
    const box = document.createElement('div');
    box.className = 'preview';
    box.style.transform = `scale(${o.w / o.preview.w}, ${o.h / o.preview.h})`;
    for (const c of o.preview.objs) box.append(renderObj(pres, c, { ...opts, editing: undefined, hints: false }));
    el.append(box);
  } else if (o.kind === 'other') {
    el.classList.add('obj-unknown');
    el.textContent = o.note ?? 'Объект';
  }
  if (o.text && o.kind !== 'table' && opts.editing !== o.id) el.append(textBox(o.text, opts.hints && isEmptyText(o.text) ? placeholderHint(o) : ''));
  return el;
}

const ARROW_SIZE: Record<string, number> = { sm: 2, med: 3, lg: 5 };
let markSeq = 0;
/** Маркер-стрелка (SVG) цвета линии: стрелка, «стелс», ромб, овал; размер в толщинах линии, как в PowerPoint (sm 2, med 3, lg 5). */
function arrowMarker(defs: SVGDefsElement, e: LineEnd, color: string, start: boolean): string {
  const id = `m${++markSeq}`;
  const w = ARROW_SIZE[e.w ?? 'med'] ?? 3, l = ARROW_SIZE[e.l ?? 'med'] ?? 3;
  const m = svg('marker', { id, markerUnits: 'strokeWidth', markerWidth: w, markerHeight: l, refX: e.t === 'oval' || e.t === 'diamond' ? w / 2 : w, refY: l / 2, orient: start ? 'auto-start-reverse' : 'auto', overflow: 'visible' });
  // Рисуем стрелкой вправо в рамке w×l (концом линии): вершина справа.
  const p = (d: string, extra: Record<string, string | number> = {}) => svg('path', { d, fill: color, ...extra });
  if (e.t === 'oval') m.append(svg('ellipse', { cx: w / 2, cy: l / 2, rx: w / 2, ry: l / 2, fill: color }));
  else if (e.t === 'diamond') m.append(p(`M0,${l / 2}L${w / 2},0L${w},${l / 2}L${w / 2},${l}Z`));
  else if (e.t === 'stealth') m.append(p(`M0,0L${w},${l / 2}L0,${l}L${w * 0.3},${l / 2}Z`));
  else if (e.t === 'arrow') m.append(p(`M0,0L${w},${l / 2}L0,${l}`, { fill: 'none', stroke: color, 'stroke-width': 0.4, 'stroke-linejoin': 'miter' }));
  else m.append(p(`M0,0L${w},${l / 2}L0,${l}Z`));
  defs.append(m);
  return `url(#${id})`;
}

function shapeSvg(o: Obj): SVGSVGElement {
  const w = Math.max(px(o.w), 0.5), h = Math.max(px(o.h), 0.5);
  const root = svg('svg', { class: 'shape', width: w, height: h, viewBox: `0 0 ${w} ${h}`, overflow: 'visible' });
  const defs = svg('defs');
  root.append(defs);
  const parts = o.custom && o.kind !== 'text' ? customPaths(o.custom, w, h) : (() => { const { d, open } = shapePath(o.kind === 'text' ? 'rect' : o.geom, w, h, o.adj); return [{ d, fill: !open, stroke: true }]; })();
  for (const part of parts) {
    const path = svg('path', { d: part.d, fill: part.fill ? svgFill(o.fill, defs, w, h) : 'none' });
    if (o.line && part.stroke) {
      path.setAttribute('stroke', o.line.color);
      path.setAttribute('stroke-width', String(Math.max(px(o.line.width), 0.75)));
      if (o.line.dash && DASH[o.line.dash]) path.setAttribute('stroke-dasharray', DASH[o.line.dash]);
      if (!part.d.includes('Z')) {
        if (o.line.head) path.setAttribute('marker-start', arrowMarker(defs, o.line.head, o.line.color, true));
        if (o.line.tail) path.setAttribute('marker-end', arrowMarker(defs, o.line.tail, o.line.color, false));
      }
    }
    root.append(path);
  }
  return root;
}

function picture(pres: Pres, o: Obj): HTMLElement {
  const box = document.createElement('div');
  box.className = 'pic';
  const img = document.createElement('img');
  img.alt = o.name ?? '';
  img.draggable = false;
  img.src = (o.media && pres.media[o.media]) || '';
  const [l, t, r, b] = o.crop ?? [0, 0, 0, 0];
  // Обрезка как в PowerPoint: видимая часть растянута на рамку; картинка целиком — больше рамки.
  const fw = 1 - l - r || 1, fh = 1 - t - b || 1;
  img.style.width = `${100 / fw}%`;
  img.style.height = `${100 / fh}%`;
  img.style.left = `${(-l / fw) * 100}%`;
  img.style.top = `${(-t / fh) * 100}%`;
  const f = o.pfx;
  if (f) {
    const parts: string[] = [];
    // Резкость −100% = сильное размытие: радиус от размера рисунка (не сверено с PowerPoint).
    if (f.blur) parts.push(`blur(${(f.blur * 0.02 * Math.max(px(o.w), px(o.h))).toFixed(1)}px)`);
    if (f.bright) parts.push(`brightness(${(1 + f.bright).toFixed(3)})`);
    if (f.contrast) parts.push(`contrast(${(1 + f.contrast).toFixed(3)})`);
    if (parts.length) img.style.filter = parts.join(' ');
  }
  // Обрезка рисунка по фигуре (скруглённый прямоугольник, овал…).
  if (o.geom && o.geom !== 'rect') {
    const sp = shapePath(o.geom, px(o.w), px(o.h), o.adj);
    if (sp.known && !sp.open) box.style.clipPath = `path("${sp.d}")`;
  }
  box.append(img);
  return box;
}

/**
 * Приводит рамку таблицы в соответствие с самой таблицей. Размер объекта поменяли (ручки, «Размер», «одинаковая
 * высота») — растягиваем столбцы и строки; затем строки растут до высоты своего текста, как в PowerPoint.
 * Заданная высота строки запоминается (min), поэтому после удаления текста строка возвращается к ней.
 */
export function fitTable(pres: Pres, o: Obj): void {
  const t = o.table;
  if (!t?.rows.length || !t.cols.length) return;
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  // Только что прочитанная таблица: размер задают её строки и столбцы, а не рамка из файла.
  if (t.rows[0].min !== undefined) {
    const width = sum(t.cols), height = sum(t.rows.map((r) => r.h));
    if (width && Math.abs(o.w - width) > t.cols.length) t.cols = t.cols.map((w) => Math.round((w * o.w) / width));
    if (height && Math.abs(o.h - height) > t.rows.length) for (const r of t.rows) r.min = r.h = Math.round((r.h * o.h) / height);
  }
  for (const r of t.rows) r.min ??= r.h;
  o.w = sum(t.cols);

  const host = document.createElement('div');
  host.className = 'slide';
  host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;overflow:visible';
  const box = document.createElement('div');
  box.className = 'obj';
  box.style.cssText = `position:static;width:${px(o.w)}px`;
  const el = table(pres, o);
  // Без заданной высоты строк: меряем только то, что нужно тексту.
  for (const tr of el.querySelectorAll('tr')) tr.style.height = '';
  box.append(el);
  host.append(box);
  document.body.append(host);
  const need = t.rows.map((r) => r.min!);
  const rows = [...el.querySelectorAll('tr')];
  const cells = rows.flatMap((tr, ri) => [...tr.children].map((td) => ({ td: td as HTMLTableCellElement, ri })));
  // Сначала ячейки в одну строку таблицы, потом объединённые по высоте: недостающее достаётся последней строке.
  cells.sort((a, b) => a.td.rowSpan - b.td.rowSpan);
  for (const { td, ri } of cells) {
    const s = getComputedStyle(td);
    const content = (td.firstElementChild as HTMLElement).offsetHeight + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
    const last = Math.min(ri + td.rowSpan, t.rows.length) - 1;
    const have = sum(need.slice(ri, last + 1));
    const want = Math.ceil(content * EMU_PER_PX);
    // Полпикселя запаса: округление не должно растить строки из файла.
    if (want > have + EMU_PER_PX / 2) need[last] += want - have;
  }
  host.remove();
  t.rows.forEach((r, i) => { r.h = need[i]; });
  o.h = sum(need);
}

export function table(pres: Pres, o: Obj): HTMLElement {
  const t = o.table!;
  const el = document.createElement('table');
  el.className = 'tbl';
  const cg = document.createElement('colgroup');
  for (const w of t.cols) { const c = document.createElement('col'); c.style.width = `${px(w)}px`; cg.append(c); }
  el.append(cg);
  const looks = tableLooks(t, t.colors ?? pres.themeColors, pres.tableStyles);
  t.rows.forEach((row, ri) => {
    const tr = document.createElement('tr');
    tr.style.height = `${px(row.h)}px`;
    row.cells.forEach((cell, ci) => {
      if (cell.hMerge || cell.vMerge) return;
      const td = document.createElement('td');
      if (cell.gridSpan && cell.gridSpan > 1) td.colSpan = cell.gridSpan;
      if (cell.rowSpan && cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
      const look = looks[ri][ci];
      const background = cell.fill !== undefined ? cssFill(cell.fill) : look.fill ?? 'transparent';
      td.style.background = background;
      // Линии — внутренней тенью: она не добавляет строке высоты. Общую границу соседи рисуют пополам.
      const lines: string[] = [];
      const last = { l: ci === 0, t: ri === 0, r: ci + (cell.gridSpan ?? 1) >= t.cols.length, b: ri + (cell.rowSpan ?? 1) >= t.rows.length };
      for (const [side, x, y] of [['l', 1, 0], ['r', -1, 0], ['t', 0, 1], ['b', 0, -1]] as const) {
        const b = look.bdr[side];
        if (!b) continue;
        const w = Math.max(0.5, px(b.w) / (last[side] || b.double ? 1 : 2));
        const shadow = (d: number, c: string) => `inset ${x * d}px ${y * d}px 0 0 ${c}`;
        if (b.double) lines.push(shadow(w / 3, b.c), shadow((w * 2) / 3, look.fill ?? '#FFFFFF'), shadow(w, b.c));
        else lines.push(shadow(w, b.c));
      }
      td.style.boxShadow = lines.join(', ');
      td.style.verticalAlign = cell.text.anchor === 'ctr' ? 'middle' : cell.text.anchor === 'b' ? 'bottom' : 'top';
      const body = { ...cell.text, defColor: cell.text.defColor ?? look.color, defBold: cell.text.defBold ?? look.bold };
      const [l, tp, r, b] = cell.text.insets ?? DEFAULT_INSETS;
      td.style.padding = `${px(tp)}px ${px(r)}px ${px(b)}px ${px(l)}px`;
      td.append(paragraphs(body));
      tr.append(td);
    });
    el.append(tr);
  });
  return el;
}

/** Текст надписи: поля, вертикальное выравнивание, «сжать текст» (fontScale). */
export function textBox(t: TextBody, hint = ''): HTMLElement {
  const box = document.createElement('div');
  box.className = `txt anchor-${t.anchor ?? 't'}`;
  const [l, tp, r, b] = t.insets ?? DEFAULT_INSETS;
  box.style.padding = `${px(tp)}px ${px(r)}px ${px(b)}px ${px(l)}px`;
  if (t.wrap === false) box.style.whiteSpace = 'nowrap';
  const inner = paragraphs(t, hint);
  box.append(inner);
  return box;
}

export function paragraphs(t: TextBody, hint = ''): HTMLElement {
  const inner = document.createElement('div');
  inner.className = 'paras';
  const scale = t.autofit === 'norm' && t.fontScale ? t.fontScale : 1;
  const counters: number[] = [];
  if (hint) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = hint;
    p.style.textAlign = alignCss(t.paras[0]?.align);
    p.style.fontSize = `${ptPx((t.defSize ?? 18) * scale)}px`;
    inner.append(p);
    return inner;
  }
  for (const pa of t.paras) inner.append(paragraph(pa, t, scale, counters));
  return inner;
}

const alignCss = (a?: string) => (a === 'ctr' ? 'center' : a === 'r' ? 'right' : a === 'just' ? 'justify' : 'left');

function paragraph(pa: Para, t: TextBody, scale: number, counters: number[]): HTMLElement {
  const p = document.createElement('p');
  p.style.textAlign = alignCss(pa.align);
  const lvl = pa.level ?? 0;
  const size = (pa.runs.find((r) => r.size)?.size ?? pa.endSize ?? t.defSize ?? 18) * scale;
  p.style.fontSize = `${ptPx(size)}px`;
  if (pa.bullet) {
    const indent = 0.3 + lvl * 0.5;
    p.style.paddingLeft = `${indent * 96}px`;
    p.style.textIndent = `${-0.3 * 96}px`;
    const mark = document.createElement('span');
    mark.className = 'bullet';
    // Маркер берёт цвет начала текста, как в PowerPoint.
    const color = pa.runs.find((r) => r.text)?.color ?? t.defColor;
    if (color) mark.style.color = color;
    mark.style.display = 'inline-block';
    mark.style.width = `${0.3 * 96}px`;
    mark.style.textIndent = '0';
    counters.length = Math.max(counters.length, lvl + 1);
    for (let i = lvl + 1; i < counters.length; i++) counters[i] = 0;
    if (/^[a-z]/i.test(pa.bullet) && pa.bullet.length > 1) {
      counters[lvl] = (counters[lvl] ?? 0) + 1;
      mark.textContent = numberLabel(pa.bullet, counters[lvl]);
    } else {
      counters[lvl] = 0;
      mark.textContent = pa.bullet;
    }
    p.append(mark);
  } else {
    counters.length = 0;
  }
  if (!pa.runs.length || pa.runs.every((r) => !r.text)) p.append(document.createElement('br'));
  for (const r of pa.runs) p.append(runEl(r, t, scale));
  return p;
}

function runEl(r: Run, t: TextBody, scale: number): HTMLElement {
  const el = document.createElement(r.href ? 'a' : 'span');
  if (r.href) (el as HTMLAnchorElement).href = r.href;
  el.textContent = r.text;
  const st = el.style;
  const size = r.size ?? t.defSize;
  if (size) st.fontSize = `${ptPx(size * scale)}px`;
  const font = r.font ?? t.defFont;
  if (font) st.fontFamily = fontStack(font);
  const color = r.color ?? t.defColor;
  if (color) st.color = color;
  if (r.b ?? t.defBold) st.fontWeight = 'bold';
  if (r.i) st.fontStyle = 'italic';
  const lines = [r.u || r.href ? 'underline' : '', r.strike ? 'line-through' : ''].filter(Boolean);
  if (lines.length) st.textDecoration = lines.join(' ');
  if (r.hl) st.backgroundColor = r.hl;
  if (r.base) { st.verticalAlign = r.base === 'sup' ? 'super' : 'sub'; if (size) st.fontSize = `${ptPx(size * scale * 0.66)}px`; }
  return el;
}

const ROMAN: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const roman = (v: number) => ROMAN.reduce((s, [k, r]) => { while (v >= k) { s += r; v -= k; } return s; }, '');
const RU = 'абвгдежзиклмнопрстуфхцчшщэюя';

/** Номер по схеме PowerPoint: arabicPeriod → «1.», alphaLcParenR → «a)», romanUcPeriod → «I.». */
export function numberLabel(scheme: string, i: number): string {
  const m = /^(arabic|alphaLc|alphaUc|romanLc|romanUc|ea1Jpn|hebrew2Minus|thaiAlpha)?(ParenBoth|ParenR|Period|Plain)?/.exec(scheme) ?? [];
  const kind = m[1] ?? 'arabic', tail = m[2] ?? 'Period';
  let v = String(i);
  if (kind === 'alphaLc') v = 'abcdefghijklmnopqrstuvwxyz'[(i - 1) % 26];
  if (kind === 'alphaUc') v = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[(i - 1) % 26];
  if (kind === 'romanLc') v = roman(i).toLowerCase();
  if (kind === 'romanUc') v = roman(i);
  if (scheme.startsWith('ens-ru')) v = RU[(i - 1) % RU.length];
  return tail === 'ParenBoth' ? `(${v})` : tail === 'ParenR' ? `${v})` : tail === 'Plain' ? v : `${v}.`;
}

export { px, ptPx, EMU_PER_PT };
