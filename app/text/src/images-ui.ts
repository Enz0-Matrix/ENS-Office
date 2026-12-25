// Работа с рисунками: ручки размера и обрезки мышью, перетаскивание плавающих рисунков, окно «Формат рисунка», подписи, замена.
// Рисунок выделяется щелчком. Рисунок «за текстом» — щелчком там, где над ним нет букв (как в Word); Alt+щелчок — всегда.

import { NodeSelection, TextSelection } from 'prosemirror-state';
import type { Node as PMNode } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import type { PageBox } from './pagination';
import { PX } from './pagination';
import type { Float } from './floats';
import { applyCursor, moveCursor, resizeCursor, rotateCursor, setBodyCursor } from '../../shared/src/cursors';
import { parseImageSrc, saveImageAs } from '../../shared/src/save-image';
import { schema } from './schema';
import { snapMove, snapSize, type Box, type Guide } from '../../shared/src/smart-guides';
import { dialog, el, toast } from './ui';

export interface ImgHost {
  view: () => EditorView;
  sheet: HTMLElement;
  boxes: () => PageBox[];
  /** Увеличение листа (zoom). */
  scale: () => number;
  /** Пересчитать положение плавающих рисунков. */
  relayout: () => void;
  /** Экран «правка колонтитула»: рисунки основного текста не трогаем. */
  locked: () => boolean;
  /** Ширина полосы текста текущей страницы, px. */
  textWidth: () => number;
  update: () => void;
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CM = 96 / 2.54;

let host: ImgHost;
let overlay: HTMLElement;
let cropMode = false;
/** Позиция рисунка, для которого включена обрезка: другой рисунок или снятие выделения режим сбрасывают. */
let cropPos = -1;

export const isCropMode = (): boolean => cropMode;

export interface Obj { pos: number; node: PMNode; dom: HTMLElement | null; frame: boolean }

/** Выделенный рисунок или надпись (рамка). */
export function selectedImage(v: EditorView = host.view()): Obj | null {
  const sel = v.state.selection;
  if (!(sel instanceof NodeSelection)) return null;
  const dom = v.nodeDOM(sel.from);
  if (sel.node.type === schema.nodes.image) return { pos: sel.from, node: sel.node, dom: dom instanceof HTMLElement ? dom : null, frame: false };
  if (sel.node.type === schema.nodes.frame) return { pos: sel.from, node: sel.node, dom: dom instanceof HTMLElement ? (dom.querySelector('.frame-box') as HTMLElement | null) : null, frame: true };
  return null;
}

const imageOnly = (img: Obj | null, what: string): img is Obj => {
  if (!img) { toast('Сначала выделите рисунок или надпись (щёлкните по рисунку; надпись — кнопка «Выделить надпись»).'); return false; }
  if (img.frame) { toast(`${what} — только для рисунков.`); return false; }
  return true;
};

const floatOf = (n: PMNode): Float | null => n.attrs.float as Float | null;
const isAbs = (f: Float | null) => !!f && (f.mode === 'behind' || f.mode === 'front');

/** Исходный размер рисунка, px (по самой картинке). */
export function naturalSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise((res) => {
    const i = new Image();
    i.onload = () => res({ w: i.naturalWidth || 200, h: i.naturalHeight || 150 });
    i.onerror = () => res({ w: 200, h: 150 });
    i.src = src;
  });
}

function setAttrs(pos: number, node: PMNode, next: Record<string, unknown>): void {
  const v = host.view();
  const tr = v.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...next });
  // Рисунок остаётся выделенным: рамка с ручками не пропадает.
  v.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
}

// ---------------------------------------------------------------- рамка с ручками

/** Положение рамки: по прямоугольнику выделенного рисунка в координатах листа. */
/** Скругление углов выделенного рисунка: ползунок и число (0–50 % от меньшей стороны), изменения видны сразу. */
export function radiusDialog(): void {
  const img = selectedImage();
  if (!img || img.frame) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  const { pos, node } = img;
  const was = Number(node.attrs.radius) || 0;
  const w = Number(node.attrs.width) || img.dom?.offsetWidth || 200, h = Number(node.attrs.height) || img.dom?.offsetHeight || 150;
  const size = Math.min(w, h);
  dialog((box, close) => {
    const range = el('input', { type: 'range', min: '0', max: '50', step: '1', value: String(was), ariaLabel: 'Скругление углов, %' });
    const num = el('input', { type: 'number', min: '0', max: '50', step: '1', value: String(was), ariaLabel: 'Скругление углов, %' });
    const apply = (v: number) => {
      const r = Math.max(0, Math.min(50, Math.round(v) || 0));
      range.value = String(r);
      num.value = String(r);
      if (img.dom) img.dom.style.borderRadius = r ? `${(size * r / 100).toFixed(1)}px` : '';
      return r;
    };
    range.addEventListener('input', () => apply(Number(range.value)));
    num.addEventListener('input', () => apply(Number(num.value)));
    box.append(el('h2', { textContent: 'Скругление углов' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Радиус, % от меньшей стороны' }), range, num),
      el('div', { class: 'dlg-actions' },
        el('button', { textContent: 'Отмена', onclick: () => { if (img.dom) img.dom.style.borderRadius = was ? `${(size * was / 100).toFixed(1)}px` : ''; close(); } }),
        el('button', { textContent: 'Без скругления', onclick: () => { close(); setAttrs(pos, node, { radius: 0 }); host.relayout(); } }),
        el('button', { class: 'primary', textContent: 'Применить', onclick: () => { const r = apply(Number(num.value)); close(); setAttrs(pos, node, { radius: r }); host.relayout(); } })));
  }, false);
}

export function updateOverlay(): void {
  if (!overlay) return;
  const img = !host.locked() ? selectedImage() : null;
  // Обрезка действует только для выделенного рисунка: при снятии выделения или выборе другого рисунка режим выключается.
  if (cropMode && (!img || img.pos !== cropPos)) { cropMode = false; cropPos = -1; queueMicrotask(() => host.update()); }
  if (!img?.dom) { overlay.hidden = true; return; }
  const s = host.sheet.getBoundingClientRect();
  const r = img.dom.getBoundingClientRect();
  const k = host.scale();
  overlay.hidden = false;
  overlay.classList.toggle('crop', cropMode);
  overlay.classList.toggle('abs', isAbs(floatOf(img.node)));
  const rot = Number(img.node.attrs.rot) || 0;
  if (rot && !img.frame && img.dom.offsetHeight) {
    // Повёрнутый рисунок: рамка по его неповёрнутому размеру вокруг того же центра и поворот на тот же угол.
    const a = rot * Math.PI / 180, c = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
    const ratio = img.dom.offsetWidth / img.dom.offsetHeight;
    const h = (r.width / k) / (ratio * c + sn), w = h * ratio;
    const cx = (r.left + r.width / 2 - s.left) / k, cy = (r.top + r.height / 2 - s.top) / k;
    Object.assign(overlay.style, { left: `${cx - w / 2}px`, top: `${cy - h / 2}px`, width: `${w}px`, height: `${h}px`, transform: `rotate(${rot}deg)` });
  } else {
    Object.assign(overlay.style, { left: `${(r.left - s.left) / k}px`, top: `${(r.top - s.top) / k}px`, width: `${r.width / k}px`, height: `${r.height / k}px`, transform: '' });
  }
  // Курсор над ручкой: направление изменения размера с учётом поворота.
  overlay.querySelectorAll<HTMLElement>('.img-h').forEach((n) => {
    const hd = HANDLES.find((x) => n.classList.contains(`img-h-${x}`));
    if (hd) applyCursor(n, resizeCursor(hd, rot));
  });
}

// ---------------------------------------------------------------- умные направляющие

/** Допуск привязки: 6 экранных px, пересчитанные в px листа. Alt — без привязки. */
const snapTol = (): number => 6 / host.scale();

/** Какой элемент листа соответствует прямоугольнику соседа (чтобы подсветить совпавший объект). */
const nbEls = new Map<Box, HTMLElement>();
function markMatch(b: Box): HTMLElement {
  const n = nbEls.get(b)!;
  n.classList.add('sg-match');
  return n;
}

/** Остальные рисунки, фигуры и надписи листа: к ним привязываем размер и отступы. */
function neighbours(except: HTMLElement | null): Box[] {
  const s = host.sheet.getBoundingClientRect();
  const k = host.scale();
  const out: Box[] = [];
  nbEls.clear();
  host.sheet.querySelectorAll<HTMLElement>('.ProseMirror img:not(.crop-ghost), .ProseMirror .frame-box').forEach((n) => {
    if (n === except || n.closest('.img-ov')) return;
    const r = n.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return;
    const box = { left: (r.left - s.left) / k, top: (r.top - s.top) / k, w: r.width / k, h: r.height / k };
    nbEls.set(box, n);
    out.push(box);
  });
  return out;
}

let guideLayer: HTMLElement | null = null;
const matched: HTMLElement[] = [];

function clearGuides(): void {
  guideLayer?.remove();
  guideLayer = null;
  matched.splice(0).forEach((n) => n.classList.remove('sg-match'));
}

function showGuides(guides: Guide[]): void {
  clearGuides();
  if (!guides.length) return;
  guideLayer = document.createElement('div');
  guideLayer.className = 'sg-layer';
  const seen = new Set<string>();
  for (const g of guides) {
    const key = `${Math.round(g.x1)}:${Math.round(g.y1)}:${Math.round(g.x2)}:${Math.round(g.y2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const line = document.createElement('div');
    line.className = 'sg-line';
    const horizontal = Math.abs(g.y2 - g.y1) < 1;
    Object.assign(line.style, horizontal
      ? { left: `${Math.min(g.x1, g.x2)}px`, top: `${g.y1}px`, width: `${Math.abs(g.x2 - g.x1)}px`, height: '0' }
      : { left: `${g.x1}px`, top: `${Math.min(g.y1, g.y2)}px`, width: '0', height: `${Math.abs(g.y2 - g.y1)}px` });
    line.classList.add(horizontal ? 'h' : 'v');
    guideLayer.append(line);
    if (g.label) {
      const t = document.createElement('div');
      t.className = 'sg-label';
      t.textContent = g.label;
      Object.assign(t.style, { left: `${(g.x1 + g.x2) / 2}px`, top: `${(g.y1 + g.y2) / 2}px` });
      guideLayer.append(t);
    }
  }
  host.sheet.append(guideLayer);
}

interface Drag {
  kind: 'size' | 'crop' | 'move';
  handle?: Handle;
  sx: number;
  sy: number;
  w: number;
  h: number;
  crop: number[];
  /** Положение левого верхнего угла рисунка на листе в начале перетаскивания, px. */
  left: number;
  top: number;
  pos: number;
  node: PMNode;
  dom: HTMLElement;
  frame: boolean;
  /** Последнее значение: что записать при отпускании. */
  out?: { w: number; h: number; crop: number[]; dl?: number; dt?: number };
  /** Соседние объекты (для умных направляющих), считаются один раз за перетаскивание. */
  others?: Box[];
  moved?: { left: number; top: number };
  /** Положение плавающего рисунка (style.left/top) в начале перетаскивания, px. */
  l0?: number;
  t0?: number;
}

let drag: Drag | null = null;
/** Полупрозрачный полный рисунок под обрезаемым: видно, какая часть отрезается. */
let ghost: HTMLImageElement | null = null;

function showGhost(d: Drag, crop: number[], w: number, hh: number): void {
  if (d.frame) return;
  if (!ghost) {
    ghost = document.createElement('img');
    ghost.className = 'crop-ghost';
    ghost.alt = '';
    ghost.src = d.node.attrs.src as string;
    host.sheet.append(ghost);
  }
  const k = host.scale();
  const s = host.sheet.getBoundingClientRect();
  const r = d.dom.getBoundingClientRect();
  const fw = w / (1 - crop[0] - crop[2]), fh = hh / (1 - crop[1] - crop[3]);
  Object.assign(ghost.style, { left: `${(r.left - s.left) / k - crop[0] * fw}px`, top: `${(r.top - s.top) / k - crop[1] * fh}px`, width: `${fw}px`, height: `${fh}px` });
}
const hideGhost = () => { ghost?.remove(); ghost = null; };

/** Размер рисунка без поворота, px листа: у повёрнутого рисунка рамка на экране шире и выше самого рисунка. */
function unrotatedSize(dom: HTMLElement, r: DOMRect, k: number, node: PMNode, frame: boolean): { w: number; h: number } {
  const rot = Number(node.attrs.rot) || 0;
  if (!rot || frame || !dom.offsetHeight) return { w: r.width / k, h: r.height / k };
  const a = rot * Math.PI / 180, c = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
  const ratio = dom.offsetWidth / dom.offsetHeight;
  const h = (r.width / k) / (ratio * c + sn);
  return { w: h * ratio, h };
}

function startDrag(e: MouseEvent, kind: Drag['kind'], handle?: Handle): void {
  const img = selectedImage();
  if (!img?.dom) return;
  e.preventDefault();
  e.stopPropagation();
  const s = host.sheet.getBoundingClientRect();
  const r = img.dom.getBoundingClientRect();
  const k = host.scale();
  const un = unrotatedSize(img.dom, r, k, img.node, img.frame);
  drag = {
    kind, handle, sx: e.clientX, sy: e.clientY, w: un.w, h: un.h,
    crop: (img.node.attrs.crop as number[] | null) ?? [0, 0, 0, 0],
    left: (r.left - s.left) / k, top: (r.top - s.top) / k, pos: img.pos, node: img.node, dom: img.dom, frame: img.frame,
  };
  drag.l0 = parseFloat(img.dom.style.left) || 0;
  drag.t0 = parseFloat(img.dom.style.top) || 0;
  if (kind !== 'move' && handle) setBodyCursor(resizeCursor(handle, Number(img.node.attrs.rot) || 0)); // курсор не меняется, пока мышь вне рамки
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp, { once: true });
  if (kind === 'crop') showGhost(drag, drag.crop, drag.w, drag.h);
}

// ---------------------------------------------------------------- поворот и отражение

const flipCss = (n: PMNode) => `scale(${n.attrs.flipH ? -1 : 1},${n.attrs.flipV ? -1 : 1})`;

/** Перетаскивание ручки поворота: угол от центра рисунка к мыши; Shift: шаг 15°. */
function startRotate(e: MouseEvent): void {
  const img = selectedImage();
  if (!img?.dom || img.frame) return;
  e.preventDefault();
  e.stopPropagation();
  const dom = img.dom, node = img.node, pos = img.pos;
  const r = dom.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const angle = (ev: MouseEvent) => {
    let a = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
    a = ((a % 360) + 360) % 360;
    return Math.round(ev.shiftKey ? Math.round(a / 15) * 15 : a) % 360;
  };
  let cur = Number(node.attrs.rot) || 0;
  setBodyCursor(rotateCursor());
  const mv = (ev: MouseEvent) => {
    cur = angle(ev);
    dom.style.transform = `rotate(${cur}deg) ${flipCss(node)}`;
    updateOverlay();
  };
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', () => {
    document.removeEventListener('mousemove', mv);
    setBodyCursor(null);
    setAttrs(pos, node, { rot: cur });
    host.relayout();
  }, { once: true });
}

/** Повернуть выделенный рисунок на delta градусов (по часовой). */
export function rotateImage(delta: number): void {
  const img = selectedImage();
  if (!img || img.frame) { toast('Сначала выделите рисунок или фигуру (щёлкните по ним).'); return; }
  setAttrs(img.pos, img.node, { rot: ((((Number(img.node.attrs.rot) || 0) + delta) % 360) + 360) % 360 });
  host.relayout();
}

/** Отразить выделенный рисунок слева направо (h) или сверху вниз (v). */
export function flipImage(axis: 'h' | 'v'): void {
  const img = selectedImage();
  if (!img || img.frame) { toast('Сначала выделите рисунок или фигуру (щёлкните по ним).'); return; }
  setAttrs(img.pos, img.node, axis === 'h' ? { flipH: !img.node.attrs.flipH } : { flipV: !img.node.attrs.flipV });
  host.relayout();
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function onMove(e: MouseEvent): void {
  const d = drag;
  if (!d) return;
  const k = host.scale();
  let dx = (e.clientX - d.sx) / k;
  let dy = (e.clientY - d.sy) / k;
  const dom = d.dom;
  const rotA = d.kind === 'size' && !d.frame ? ((Number(d.node.attrs.rot) || 0) * Math.PI) / 180 : 0;
  if (rotA) {
    // Рисунок повёрнут: смещение мыши переводим в оси самого рисунка.
    const c = Math.cos(rotA), sn = Math.sin(rotA);
    [dx, dy] = [dx * c + dy * sn, -dx * sn + dy * c];
  }
  const h = d.handle!;
  const west = h.includes('w'), east = h.includes('e'), north = h.includes('n'), south = h.includes('s');
  const crop = [...d.crop];
  let w = d.w, hh = d.h;
  if (d.kind === 'size') {
    if (east) w = d.w + dx; else if (west) w = d.w - dx;
    if (south) hh = d.h + dy; else if (north) hh = d.h - dy;
    const corner = (west || east) && (north || south);
    // Shift — размер меняется с сохранением пропорций на любой ручке. Без Shift рисунок держит пропорции за угловые
    // ручки (как в Word), а фигура и надпись меняются свободно.
    const shape = String(d.node.attrs.alt ?? '').startsWith('Фигура');
    const lock = e.shiftKey || (corner && !d.frame && !shape);
    if (lock) {
      let f: number;
      if (corner) f = Math.max(w / d.w, hh / d.h);
      else if (west || east) f = w / d.w;
      else f = hh / d.h;
      w = d.w * f;
      hh = d.h * f;
    }
    w = Math.max(12, w);
    hh = Math.max(12, hh);
    if (!e.altKey) {
      // «Умные направляющие»: тот же размер, что у соседнего объекта.
      const sn = snapSize(w, hh, (d.others ??= neighbours(dom)), snapTol(), lock ? d.h / d.w : undefined);
      const changeW = lock || west || east, changeH = lock || north || south;
      if (changeW) w = sn.w;
      if (changeH) hh = sn.h;
      showGuides(sn.guides.filter((g) => (g.label === 'Та же ширина' ? changeW : changeH)));
      if (sn.sameW && changeW) matched.push(markMatch(sn.sameW));
      if (sn.sameH && changeH) matched.push(markMatch(sn.sameH));
    } else clearGuides();
  } else {
    // Обрезка: двигаем край, рисунок «вырезается» без изменения масштаба.
    const full = { w: d.w / (1 - crop[0] - crop[2]), h: d.h / (1 - crop[1] - crop[3]) };
    if (west) { const c = clamp(d.crop[0] + dx / full.w, 0, 0.95 - d.crop[2]); crop[0] = c; w = full.w * (1 - crop[0] - crop[2]); }
    if (east) { const c = clamp(d.crop[2] - dx / full.w, 0, 0.95 - d.crop[0]); crop[2] = c; w = full.w * (1 - crop[0] - crop[2]); }
    if (north) { const c = clamp(d.crop[1] + dy / full.h, 0, 0.95 - d.crop[3]); crop[1] = c; hh = full.h * (1 - crop[1] - crop[3]); }
    if (south) { const c = clamp(d.crop[3] - dy / full.h, 0, 0.95 - d.crop[1]); crop[3] = c; hh = full.h * (1 - crop[1] - crop[3]); }
  }
  d.out = { w, h: hh, crop };
  // Плавающий рисунок (перед/за текстом): ручки слева и сверху двигают свой край, а не противоположный.
  const fl = floatOf(d.node);
  if (fl && isAbs(fl) && fl.hAlign == null && fl.vAlign == null && (west || north || rotA)) {
    // Противоположная сторона стоит на месте: центр смещается на половину изменения размера, в осях рисунка.
    const dw = w - d.w, dh = hh - d.h;
    const sx = east ? 1 : west ? -1 : 0, sy = south ? 1 : north ? -1 : 0;
    const lx = sx * dw / 2, ly = sy * dh / 2;
    const c = Math.cos(rotA), sn = Math.sin(rotA);
    d.out.dl = lx * c - ly * sn - dw / 2;
    d.out.dt = lx * sn + ly * c - dh / 2;
    dom.style.left = `${(d.l0 ?? 0) + d.out.dl}px`;
    dom.style.top = `${(d.t0 ?? 0) + d.out.dt}px`;
  }
  dom.style.width = `${w}px`;
  if (d.frame) dom.style.minHeight = `${hh}px`;
  else { dom.style.height = `${hh}px`; dom.style.aspectRatio = `${w} / ${hh}`; }
  if (d.kind === 'crop') {
    dom.style.setProperty('object-view-box', `inset(${crop[1] * 100}% ${crop[2] * 100}% ${crop[3] * 100}% ${crop[0] * 100}%)`);
    showGhost(d, crop, w, hh);
  }
  updateOverlay();
}

function onUp(): void {
  document.removeEventListener('mousemove', onMove);
  setBodyCursor(null);
  const d = drag;
  drag = null;
  hideGhost();
  clearGuides();
  if (!d) return;
  if (!d.out) return;
  const next: Record<string, unknown> = { width: Math.round(d.out.w), height: Math.round(d.out.h) };
  if (d.kind === 'crop') next.crop = d.out.crop.some((x) => x > 0.0005) ? d.out.crop.map((x) => Math.round(x * 1e5) / 1e5) : null;
  const f0 = floatOf(d.node);
  if (f0 && (d.out.dl || d.out.dt)) next.float = { ...f0, hOff: (f0.hOff ?? 0) + Math.round(d.out.dl ?? 0), vOff: (f0.vOff ?? 0) + Math.round(d.out.dt ?? 0) };
  setAttrs(d.pos, d.node, next);
  host.relayout();
}

// ---------------------------------------------------------------- перетаскивание плавающего рисунка

/** Рисунок «за/перед текстом» перетаскивается целиком; запоминается положение от угла страницы, на которую он попал. */
function finishMove(d: Drag): void {
  const k = host.scale();
  const m = d.moved;
  if (!m) { host.relayout(); return; }
  const boxes = host.boxes();
  const sheetW = (host.view().dom as HTMLElement).offsetWidth;
  const cy = m.top + d.h / 2, cx = m.left + d.w / 2;
  let idx = 0;
  for (let i = 0; i < boxes.length; i++) if (boxes[i].top <= cy && (boxes[i].left ?? 0) <= cx) idx = i;
  const box = boxes[idx];
  if (!box) { host.relayout(); return; }
  const side = (box.left ?? 0) + (sheetW - box.W) / 2;
  const f = floatOf(d.node)!;
  // Поворот: m и d.w/d.h описывают описанный прямоугольник повёрнутого объекта, а смещение хранится для неповёрнутой рамки
  // с тем же центром. Переходим от описанного прямоугольника к рамке, иначе после отпускания объект съезжает.
  const un = unrotatedSize(d.dom!, { width: d.w * k, height: d.h * k } as DOMRect, k, d.node, d.frame);
  const frameLeft = m.left + (d.w - un.w) / 2, frameTop = m.top + (d.h - un.h) / 2;
  const nf: Float = { ...f, hRel: 'page', hOff: Math.round(frameLeft - side), hAlign: null, vRel: 'page', vOff: Math.round(frameTop - box.top), vAlign: null };
  const v = host.view();
  const sheetRect = host.sheet.getBoundingClientRect();
  // Рисунок привязывается к ближайшему абзацу, как в Word (wp:anchor, relativeFrom paragraph): положение по вертикали
  // считается от верха этого абзаца, поэтому при сдвиге текста рисунок едет вместе с ним.
  const anchorAt = v.posAtCoords({ left: sheetRect.left + (side + box.page.left * PX + 20) * k, top: sheetRect.top + (frameTop + 4) * k });
  const topBlock = (pos: number): { start: number; node: PMNode } | null => {
    const $p = v.state.doc.resolve(pos);
    if ($p.depth < 1) return null;
    const node = $p.node(1);
    return node.type === schema.nodes.paragraph || node.type === schema.nodes.heading ? { start: $p.before(1), node } : null;
  };
  const target = !d.frame && anchorAt ? topBlock(anchorAt.pos) : null;
  const targetDom = target ? v.nodeDOM(target.start) : null;
  if (target && targetDom instanceof HTMLElement) {
    const paraTop = (targetDom.getBoundingClientRect().top - sheetRect.top) / k;
    const na: Float = { ...nf, vRel: 'paragraph', vOff: Math.round(frameTop - paraTop) };
    const cur = topBlock(d.pos);
    let tr = v.state.tr;
    if (!cur || cur.start !== target.start) {
      // Другой абзац: рисунок переезжает в него (в конец, чтобы не сдвигать буквы).
      const node = d.node.type.create({ ...d.node.attrs, float: na });
      const end = target.start + target.node.nodeSize - 1;
      tr = tr.delete(d.pos, d.pos + d.node.nodeSize);
      const mapped = tr.mapping.map(end);
      tr = tr.insert(mapped, node);
      v.dispatch(tr.setSelection(NodeSelection.create(tr.doc, mapped)));
      host.relayout();
      return;
    }
    setAttrs(d.pos, d.node, { float: na });
    host.relayout();
    return;
  }
  // Надпись и места вне абзацев: прежняя привязка к странице; при переносе на другую страницу — к абзацу рядом.
  const cur = (() => {
    const para = v.nodeDOM(d.pos)?.parentElement;
    const r = para?.getBoundingClientRect();
    const s = host.sheet.getBoundingClientRect();
    return r ? (r.top - s.top) / k : 0;
  })();
  let curIdx = 0;
  for (let i = 0; i < boxes.length; i++) if (boxes[i].top <= cur + 1) curIdx = i;
  let tr = v.state.tr;
  if (curIdx !== idx) {
    const at = v.posAtCoords({ left: sheetRect.left + (side + box.page.left * PX + 20) * k, top: sheetRect.top + (m.top + 4) * k });
    if (at) {
      // Рисунок встаёт в строку, надпись — между блоками верхнего уровня.
      const $at = v.state.doc.resolve(at.pos);
      const tgt = d.frame ? ($at.depth ? $at.before(1) : at.pos) : at.pos;
      const node = d.node.type.create({ ...d.node.attrs, float: nf });
      tr = tr.delete(d.pos, d.pos + d.node.nodeSize);
      const mapped = tr.mapping.map(tgt);
      tr = tr.insert(mapped, node);
      v.dispatch(tr.setSelection(NodeSelection.create(tr.doc, mapped)));
      host.relayout();
      return;
    }
  }
  setAttrs(d.pos, d.node, { float: nf });
  host.relayout();
}

// ---------------------------------------------------------------- события

/**
 * Перенос рисунка в строке текста своей мышью (вместо «родного» перетаскивания браузера, которое оставляло копию в исходном размере):
 * полупрозрачный призрак в текущем размере, чёрточка на месте вставки, Esc отменяет. Рисунок переезжает на новое место в тексте.
 */
function beginInlineMove(e: MouseEvent, pos: number, node: PMNode, dom: HTMLElement): void {
  e.preventDefault();
  e.stopPropagation();
  const v = host.view();
  const r = dom.getBoundingClientRect();
  const sx = e.clientX, sy = e.clientY;
  let ghost: HTMLElement | null = null;
  let mark: HTMLElement | null = null;
  let target: number | null = null;
  const place = (ev: MouseEvent) => {
    if (!ghost) {
      ghost = dom.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('id');
      Object.assign(ghost.style, { position: 'fixed', width: `${r.width}px`, height: `${r.height}px`, opacity: '.55', pointerEvents: 'none', zIndex: '9999', margin: '0', left: '0', top: '0' });
      mark = document.createElement('div');
      Object.assign(mark.style, { position: 'fixed', width: '2px', background: 'var(--accent, #3868da)', pointerEvents: 'none', zIndex: '9999' });
      document.body.append(ghost, mark);
      setBodyCursor(moveCursor);
    }
    ghost.style.transform = `translate(${r.left + ev.clientX - sx}px, ${r.top + ev.clientY - sy}px)`;
    const at = v.posAtCoords({ left: ev.clientX, top: ev.clientY });
    target = null;
    if (at) {
      const $p = v.state.doc.resolve(at.pos);
      if ($p.parent.inlineContent) target = at.pos;
    }
    if (target == null || (target >= pos && target <= pos + node.nodeSize)) { target = null; mark!.hidden = true; return; }
    const c = v.coordsAtPos(target);
    mark!.hidden = false;
    Object.assign(mark!.style, { left: `${c.left - 1}px`, top: `${c.top}px`, height: `${c.bottom - c.top}px` });
  };
  const end = () => {
    document.removeEventListener('mousemove', mv);
    document.removeEventListener('keydown', key, true);
    ghost?.remove();
    mark?.remove();
    if (ghost) setBodyCursor(null);
  };
  const mv = (ev: MouseEvent) => {
    if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
    place(ev);
  };
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { target = null; ev.preventDefault(); end(); document.removeEventListener('mouseup', up); } };
  const up = () => {
    const t = target;
    end();
    if (t == null) return;
    let tr = v.state.tr.delete(pos, pos + node.nodeSize);
    const at = tr.mapping.map(t);
    tr = tr.insert(at, node);
    v.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)));
    v.focus();
  };
  document.addEventListener('mousemove', mv);
  document.addEventListener('keydown', key, true);
  document.addEventListener('mouseup', up, { once: true });
}

/** Начать перетаскивание выделенного плавающего рисунка или надписи (рамка и сам объект двигаются «живьём»). */
function beginMove(e: MouseEvent): void {
  const img = selectedImage();
  if (img && !img.frame && img.dom && !isAbs(floatOf(img.node))) { beginInlineMove(e, img.pos, img.node, img.dom); return; }
  if (img && isAbs(floatOf(img.node)) && img.dom) {
      // Плавающий рисунок: перетаскиваем «живьём» — сдвигаем рисунок и рамку.
      e.preventDefault();
      e.stopPropagation();
      const k = host.scale();
      const r = img.dom.getBoundingClientRect();
      const s = host.sheet.getBoundingClientRect();
      const start = { x: e.clientX, y: e.clientY, l: parseFloat(img.dom.style.left || '0'), t: parseFloat(img.dom.style.top || '0') };
      const d: Drag = {
        kind: 'move', sx: e.clientX, sy: e.clientY, w: r.width / k, h: r.height / k, crop: [0, 0, 0, 0],
        left: (r.left - s.left) / k, top: (r.top - s.top) / k, pos: img.pos, node: img.node, dom: img.dom, frame: img.frame,
      };
      drag = d;
      setBodyCursor(moveCursor); // четыре стрелки, пока объект несут
      const others = neighbours(img.dom);
      const mv = (ev: MouseEvent) => {
        let dx = (ev.clientX - start.x) / k, dy = (ev.clientY - start.y) / k;
        if (!ev.altKey) {
          // «Умные направляющие»: выравнивание по краям и центрам соседей, одинаковые отступы.
          const sn = snapMove({ left: d.left + dx, top: d.top + dy, w: d.w, h: d.h }, others, snapTol());
          dx += sn.dx;
          dy += sn.dy;
          showGuides(sn.guides);
          sn.guides.forEach((g) => { if (g.other) matched.push(markMatch(g.other)); });
        } else clearGuides();
        img.dom!.style.left = `${start.l + dx}px`;
        img.dom!.style.top = `${start.t + dy}px`;
        d.moved = { left: d.left + dx, top: d.top + dy };
        updateOverlay();
      };
      const up = (ev: MouseEvent) => {
        document.removeEventListener('mousemove', mv);
        setBodyCursor(null);
        drag = null;
        clearGuides();
        // Щелчок без сдвига по букве над рисунком «за текстом» ставит курсор в текст, а не держит рисунок.
        if (!d.moved && floatOf(d.node)?.mode === 'behind') {
          overlay.hidden = true;
          if (overText(ev.clientX, ev.clientY)) {
            const v = host.view();
            const at = v.posAtCoords({ left: ev.clientX, top: ev.clientY });
            if (at) { v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, at.pos))); v.focus(); }
          }
        }
        finishMove(d);
      };
      document.addEventListener('mousemove', mv);
      document.addEventListener('mouseup', up, { once: true });
  }
}

function build(): void {
  overlay = document.createElement('div');
  overlay.className = 'img-ov';
  overlay.hidden = true;
  const body = document.createElement('div');
  body.className = 'img-ov-body';
  body.addEventListener('mousedown', beginMove);
  overlay.append(body);
  const knob = document.createElement('div');
  knob.className = 'img-rot';
  knob.title = 'Повернуть (Shift: шаг 15°)';
  applyCursor(knob, rotateCursor());
  knob.addEventListener('mousedown', startRotate);
  overlay.append(knob);
  for (const h of HANDLES) {
    const n = document.createElement('div');
    n.className = `img-h img-h-${h}`;
    n.addEventListener('mousedown', (e) => startDrag(e, cropMode ? 'crop' : 'size', h));
    overlay.append(n);
  }
  host.sheet.append(overlay);
}

export function initImageTools(h: ImgHost): void {
  host = h;
  build();
  // Alt+щелчок: выбрать рисунок под курсором, в том числе «за текстом».
  // Без Alt — рисунок или надпись «за текстом», если в точке щелчка нет букв: текст над ним по-прежнему
  // ставит курсор, а пустое место (поле, пустая строка, хвост строки) выбирает рисунок.
  // «Родное» перетаскивание картинки браузером отключено: переносы рисунков делаем сами (beginMove, beginInlineMove).
  host.sheet.addEventListener('dragstart', (e) => { if ((e.target as HTMLElement | null)?.closest?.('img')) e.preventDefault(); }, true);
  host.sheet.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || host.locked()) return;
    const v = host.view();
    const hit = (i: Element) => {
      const r = i.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    // Нажатие на плавающий рисунок или фигуру (не под текстом): выделяем его и сразу несём, а не запускаем «родное» перетаскивание
    // картинки браузером (оно вставляло копию «в исходном размере» и тянуло выделенное).
    const tgt = (e.target as HTMLElement | null)?.closest<HTMLElement>('img');
    if (tgt && !e.altKey && v.dom.contains(tgt) && !tgt.closest('.frame-box, .img-ov')) {
      let p0 = -1;
      try { p0 = v.posAtDOM(tgt, 0); } catch { p0 = -1; }
      const n0 = p0 >= 0 ? v.state.doc.nodeAt(p0) : null;
      if (n0 && n0.type === schema.nodes.image && !isAbs(floatOf(n0))) {
        // Рисунок в строке текста или с обтеканием: выделяем и несём своей мышью (без «родного» перетаскивания браузера).
        v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, p0)));
        v.focus();
        beginInlineMove(e, p0, n0, tgt);
        return;
      }
      if (n0 && n0.type === schema.nodes.image && isAbs(floatOf(n0))) {
        e.preventDefault();
        e.stopPropagation();
        v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, p0)));
        v.focus();
        updateOverlay();
        beginMove(e);
        return;
      }
    }
    const imgs = e.altKey
      ? [...v.dom.querySelectorAll<HTMLElement>('img[src], .frame-box')].filter(hit)
      : (e.target as HTMLElement | null)?.closest('.img-ov, img, .frame-box') || overText(e.clientX, e.clientY)
        ? []
        : [...v.dom.querySelectorAll<HTMLElement>('img.fl-behind, .frame-box.fr-behind')].filter(hit);
    if (!imgs.length) return;
    const area = (i: HTMLElement) => i.offsetWidth * i.offsetHeight;
    imgs.sort((a, b) => area(a) - area(b));
    const pick = imgs[0];
    let pos: number;
    if (pick.classList.contains('frame-box')) {
      const $p = v.state.doc.resolve(v.posAtDOM(pick, 0));
      let d = $p.depth;
      while (d > 0 && $p.node(d).type !== schema.nodes.frame) d--;
      if (d === 0) return;
      pos = $p.before(d);
    } else {
      pos = v.posAtDOM(pick, 0);
      if (!(v.state.doc.nodeAt(pos)?.type === schema.nodes.image)) return;
    }
    e.preventDefault();
    e.stopPropagation();
    v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, pos)));
    v.focus();
  }, true);
  // Стрелки сдвигают выделенный плавающий рисунок или фигуру: 1 px, с Ctrl — 0,25 px, с Shift — 10 px (Alt работает как прежде).
  // Текстовый курсор при этом не появляется. У рисунка в строке текста стрелки работают как обычно.
  host.sheet.addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow') || e.metaKey || (e.ctrlKey && e.altKey)) return;
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable="true"] [contenteditable="true"]')) return;
    const img = selectedImage();
    const f = img ? floatOf(img.node) : null;
    if (!img || !f || !isAbs(f)) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 10 : e.ctrlKey ? 0.25 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    setAttrs(img.pos, img.node, { float: { ...f, hAlign: null, vAlign: null, hOff: (f.hOff ?? 0) + dx, vOff: (f.vOff ?? 0) + dy } });
    host.relayout();
  }, true);
  window.addEventListener('resize', updateOverlay);
  host.sheet.parentElement?.addEventListener('scroll', updateOverlay);
}

/** Есть ли буква под точкой (x, y): по прямоугольникам символов рядом с позицией каретки. */
function overText(x: number, y: number): boolean {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const r = doc.caretRangeFromPoint?.(x, y);
  const t = r?.startContainer;
  if (!r || !t || t.nodeType !== Node.TEXT_NODE) return false;
  const len = (t.textContent ?? '').length;
  const probe = document.createRange();
  for (const o of [r.startOffset - 1, r.startOffset]) {
    if (o < 0 || o >= len) continue;
    probe.setStart(t, o);
    probe.setEnd(t, o + 1);
    for (const c of probe.getClientRects()) if (x >= c.left - 1 && x <= c.right + 1 && y >= c.top && y <= c.bottom) return true;
  }
  return false;
}

export function setCropMode(on: boolean): void {
  cropMode = on && !!selectedImage() && !selectedImage()!.frame;
  cropPos = cropMode ? selectedImage()!.pos : -1;
  updateOverlay();
  host.update();
}

// ---------------------------------------------------------------- команды

/** Размер в px после изменения масштаба на k (с учётом обрезки пропорции сохраняются). */
export function scaleImage(k: number): void {
  const img = selectedImage();
  if (!img) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  const w = (img.node.attrs.width as number | null) ?? img.dom?.offsetWidth ?? 200;
  const h = (img.node.attrs.height as number | null) ?? img.dom?.offsetHeight ?? 150;
  setAttrs(img.pos, img.node, { width: Math.max(12, Math.round(w * k)), height: Math.max(12, Math.round(h * k)) });
  host.relayout();
}

export async function resetImageSize(): Promise<void> {
  const img = selectedImage();
  if (!imageOnly(img, 'Исходный размер')) return;
  const n = await naturalSize(img.node.attrs.src as string);
  const c = (img.node.attrs.crop as number[] | null) ?? [0, 0, 0, 0];
  setAttrs(img.pos, img.node, { width: Math.round(n.w * (1 - c[0] - c[2])), height: Math.round(n.h * (1 - c[1] - c[3])) });
  host.relayout();
}

/** По ширине полосы текста. */
export function fitImageWidth(): void {
  const img = selectedImage();
  if (!img) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  const w = (img.node.attrs.width as number | null) ?? img.dom?.offsetWidth ?? 200;
  const h = (img.node.attrs.height as number | null) ?? img.dom?.offsetHeight ?? 150;
  const tw = host.textWidth();
  setAttrs(img.pos, img.node, { width: Math.round(tw), height: Math.round((h * tw) / w) });
  host.relayout();
}

export function clearCrop(): void {
  const img = selectedImage();
  if (!imageOnly(img, 'Обрезка')) return;
  const c = img.node.attrs.crop as number[] | null;
  if (!c) return;
  const w = (img.node.attrs.width as number) / (1 - c[0] - c[2]);
  const h = (img.node.attrs.height as number) / (1 - c[1] - c[3]);
  setAttrs(img.pos, img.node, { crop: null, width: Math.round(w), height: Math.round(h) });
  host.relayout();
}

/** Следующий рисунок документа (по кругу). */
export function selectNextImage(): void {
  const v = host.view();
  const list: number[] = [];
  v.state.doc.descendants((n, pos) => { if (n.type === schema.nodes.image || n.type === schema.nodes.frame) list.push(pos); return n.type !== schema.nodes.frame; });
  if (!list.length) { toast('В документе нет рисунков.'); return; }
  const cur = selectedImage()?.pos ?? v.state.selection.from - 1;
  const next = list.find((p) => p > cur) ?? list[0];
  v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, next)).scrollIntoView());
  v.focus();
}

/** Рисунок «на передний/задний план»: перед текстом или за текстом (положение сохраняется). */
export function arrangeImage(front: boolean): void {
  const img = selectedImage();
  if (!img) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  const f = floatOf(img.node);
  const base: Float = f ?? { mode: 'front', hRel: 'column', hOff: 0, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 8, 8] };
  setAttrs(img.pos, img.node, { float: { ...base, mode: front ? 'front' : 'behind' } });
  host.relayout();
}

/** Выровнять плавающий рисунок относительно страницы. */
export function alignImage(how: string): void {
  const img = selectedImage();
  const f = img ? floatOf(img.node) : null;
  if (!img) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  if (!f || !isAbs(f)) { toast('Выравнивание по странице работает для рисунков «за текстом» и «перед текстом».'); return; }
  const next: Float = { ...f };
  if (how === 'left' || how === 'center' || how === 'right') { next.hRel = 'page'; next.hAlign = how; next.hOff = null; }
  else { next.vRel = 'page'; next.vAlign = (how === 'middle' ? 'center' : how) as 'top' | 'center' | 'bottom'; next.vOff = null; }
  setAttrs(img.pos, img.node, { float: next });
  host.relayout();
}

export function deleteImage(): void {
  const img = selectedImage();
  if (!img) { toast('Сначала выделите рисунок (щёлкните по нему).'); return; }
  const v = host.view();
  v.dispatch(v.state.tr.delete(img.pos, img.pos + img.node.nodeSize).scrollIntoView());
  v.focus();
}

/** Заменить картинку, сохранив размер, положение и обтекание. */
export function replaceImage(): void {
  const img = selectedImage();
  if (!imageOnly(img, 'Замена картинки')) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/gif,image/bmp,image/webp,image/svg+xml';
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    const src = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
    const cur = selectedImage();
    if (cur) setAttrs(cur.pos, cur.node, { src, crop: null, fx: null, orig: null });
    host.relayout();
  });
  input.click();
}

/** Подпись под рисунком: «Рисунок N — » по центру отдельным абзацем; курсор в конце. */
export function addCaption(): void {
  const img = selectedImage();
  if (!imageOnly(img, 'Подпись')) return;
  const v = host.view();
  const $p = v.state.doc.resolve(img.pos);
  const after = $p.after($p.depth);
  let n = 1;
  v.state.doc.descendants((node) => { if (node.isTextblock && /^Рисунок\s+\d+/.test(node.textContent)) n++; });
  const text = `Рисунок ${n} — `;
  const para = schema.nodes.paragraph.create({ align: 'center', before: 6, after: 12 }, schema.text(text));
  let tr = v.state.tr.insert(after, para);
  tr = tr.setSelection(TextSelection.create(tr.doc, after + 1 + text.length));
  v.dispatch(tr.scrollIntoView());
  v.focus();
}

// ---------------------------------------------------------------- окно «Формат рисунка»

const toCm = (px: number | null | undefined) => (px == null ? '' : String(Math.round((px / CM) * 100) / 100));
const fromCm = (s: string) => { const v = parseFloat(s.replace(',', '.')); return Number.isFinite(v) && v > 0 ? v * CM : null; };

export async function imageDialog(): Promise<void> {
  const img = selectedImage();
  if (!img) { toast('Сначала выделите рисунок или надпись (щёлкните по рисунку; надпись — кнопка «Выделить надпись»).'); return; }
  if (img.frame) { frameDialog(img); return; }
  const natural = await naturalSize(img.node.attrs.src as string);
  const a = img.node.attrs;
  const w0 = (a.width as number | null) ?? natural.w;
  const h0 = (a.height as number | null) ?? natural.h;
  const crop0 = (a.crop as number[] | null) ?? [0, 0, 0, 0];
  const f0 = a.float as Float | null;
  dialog((box, close) => {
    const row = (label: string, ...k: Node[]) => el('div', { class: 'dlg-row' }, el('label', { textContent: label }), ...k);
    const num = (v: string) => el('input', { type: 'text', value: v, size: 7 });
    const width = num(toCm(w0)), height = num(toCm(h0));
    const lock = el('input', { type: 'checkbox', checked: true });
    const ratio = w0 / h0;
    width.addEventListener('input', () => { if (lock.checked) { const w = fromCm(width.value); if (w) height.value = toCm(w / ratio); } });
    height.addEventListener('input', () => { if (lock.checked) { const h = fromCm(height.value); if (h) width.value = toCm(h * ratio); } });
    const cs = crop0.map((c) => num(String(Math.round(c * 1000) / 10)));
    const wrap = el('select', {},
      ...[['inline', 'В тексте'], ['left', 'Слева, текст справа'], ['right', 'Справа, текст слева'], ['behind', 'За текстом'], ['front', 'Перед текстом']].map(([v, t]) => new Option(t, v)));
    wrap.value = !f0 ? 'inline' : f0.mode === 'wrap' ? (f0.side ?? 'left') : f0.mode;
    const hRel = el('select', {}, ...[['page', 'страницы'], ['margin', 'поля'], ['character', 'абзаца']].map(([v, t]) => new Option(t, v)));
    hRel.value = f0?.hRel === 'column' ? 'margin' : f0?.hRel ?? 'page';
    const hAl = el('select', {}, ...[['', 'смещение, см →'], ['left', 'слева'], ['center', 'по центру'], ['right', 'справа']].map(([v, t]) => new Option(t, v)));
    hAl.value = f0?.hAlign ?? '';
    const hOff = num(toCm(f0?.hOff ?? 0));
    const vRel = el('select', {}, ...[['page', 'страницы'], ['margin', 'поля'], ['paragraph', 'абзаца']].map(([v, t]) => new Option(t, v)));
    vRel.value = f0?.vRel === 'line' ? 'paragraph' : f0?.vRel ?? 'page';
    const vAl = el('select', {}, ...[['', 'смещение, см →'], ['top', 'вверху'], ['center', 'по центру'], ['bottom', 'внизу']].map(([v, t]) => new Option(t, v)));
    vAl.value = f0?.vAlign ?? '';
    const vOff = num(toCm(f0?.vOff ?? 0));
    const alt = el('input', { type: 'text', value: String(a.alt ?? ''), placeholder: 'Описание для программ экранного чтения' });
    const posBox = el('div', {},
      row('По горизонтали от', hRel, hAl, hOff),
      row('По вертикали от', vRel, vAl, vOff));
    const showPos = () => { posBox.hidden = wrap.value !== 'behind' && wrap.value !== 'front'; };
    wrap.addEventListener('change', showPos);
    showPos();
    const natBtn = el('button', { textContent: 'Исходный размер', onclick: () => { const k = [1 - crop0[0] - crop0[2], 1 - crop0[1] - crop0[3]]; width.value = toCm(natural.w * k[0]); height.value = toCm(natural.h * k[1]); } });
    const ok = el('button', { class: 'primary', textContent: 'Применить', onclick: () => {
      const w = fromCm(width.value) ?? w0, h = fromCm(height.value) ?? h0;
      const cr = cs.map((c) => Math.min(0.9, Math.max(0, (parseFloat(c.value.replace(',', '.')) || 0) / 100)));
      if (cr[0] + cr[2] > 0.95 || cr[1] + cr[3] > 0.95) { toast('Обрезка слишком большая.'); return; }
      let float: Float | null = null;
      const mode = wrap.value;
      const cm = (s: string) => { const v = parseFloat(s.replace(',', '.')); return Number.isFinite(v) ? Math.round(v * CM) : 0; };
      const base: Float = f0 ?? { mode: 'behind', hRel: 'page', hOff: 0, hAlign: null, vRel: 'page', vOff: 0, vAlign: null, dist: [0, 0, 8, 8] };
      if (mode === 'behind' || mode === 'front') {
        float = { ...base, mode, hRel: hRel.value as Float['hRel'], hAlign: (hAl.value || null) as Float['hAlign'], hOff: hAl.value ? null : cm(hOff.value), vRel: vRel.value as Float['vRel'], vAlign: (vAl.value || null) as Float['vAlign'], vOff: vAl.value ? null : cm(vOff.value) };
      } else if (mode === 'left' || mode === 'right') float = { ...base, mode: 'wrap', side: mode, dist: f0?.mode === 'wrap' ? f0.dist : [0, 4, 8, 8] };
      close();
      const cur = selectedImage();
      if (!cur) return;
      setAttrs(cur.pos, cur.node, { width: Math.round(w), height: Math.round(h), crop: cr.some((x) => x > 0) ? cr : null, float, alt: alt.value });
      host.relayout();
    } });
    box.append(
      el('h2', { textContent: 'Формат рисунка' }),
      row('Ширина, см', width, el('label', {}, lock, ' пропорционально')),
      row('Высота, см', height, natBtn),
      row('Обрезка, %', el('span', { class: 'img-crop-fields' }, 'слева ', cs[0], ' сверху ', cs[1], ' справа ', cs[2], ' снизу ', cs[3])),
      row('Обтекание', wrap),
      posBox,
      row('Описание', alt),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), ok),
    );
  }, false);
}

/** Окно «Формат надписи»: размер, рамка, заливка, поля внутри, обтекание и положение. */
function frameDialog(img: Obj): void {
  const a = img.node.attrs;
  const f0 = a.float as Float | null;
  const bd0 = a.border as { w: number; c: string; s: string } | null;
  const dom = img.dom;
  const w0 = (a.width as number | null) ?? dom?.offsetWidth ?? 240;
  const h0 = (a.height as number | null) ?? dom?.offsetHeight ?? 60;
  const pad0 = (a.pad as number[] | null) ?? [5, 10, 5, 10];
  dialog((box, close) => {
    const row = (label: string, ...k: Node[]) => el('div', { class: 'dlg-row' }, el('label', { textContent: label }), ...k);
    const num = (v: string) => el('input', { type: 'text', value: v, size: 6 });
    const width = num(toCm(w0)), height = num(toCm(h0));
    const kind = el('select', {}, new Option('нет', 'none'), new Option('сплошная', 'solid'), new Option('пунктир', 'dashed'), new Option('точки', 'dotted'), new Option('двойная', 'double'));
    kind.value = bd0?.s ?? 'none';
    const bw = el('select', {}, ...[0.25, 0.5, 0.75, 1, 1.5, 2.25, 3].map((w) => new Option(`${String(w).replace('.', ',')} пт`, String(w))));
    bw.value = String(bd0?.w ?? 0.75);
    if (![...bw.options].some((o) => o.value === bw.value)) bw.add(new Option(`${bw.value} пт`, bw.value), 0), bw.value = String(bd0?.w);
    const bc = el('input', { type: 'color', value: (bd0?.c ?? '#000000').toLowerCase() });
    const fillOn = el('input', { type: 'checkbox', checked: !!a.fill });
    const fill = el('input', { type: 'color', value: ((a.fill as string | null) ?? '#fff2cc').toLowerCase() });
    const pad = num(toCm(pad0[1]));
    const wrap = el('select', {}, ...[['inline', 'В тексте (блок)'], ['left', 'Слева, текст справа'], ['right', 'Справа, текст слева'], ['behind', 'За текстом'], ['front', 'Перед текстом']].map(([v, t]) => new Option(t, v)));
    wrap.value = !f0 ? 'inline' : f0.mode === 'wrap' ? (f0.side ?? 'left') : f0.mode;
    const hRel = el('select', {}, ...[['page', 'страницы'], ['margin', 'поля'], ['character', 'абзаца']].map(([v, t]) => new Option(t, v)));
    hRel.value = f0?.hRel === 'column' ? 'margin' : f0?.hRel ?? 'page';
    const hAl = el('select', {}, ...[['', 'смещение, см →'], ['left', 'слева'], ['center', 'по центру'], ['right', 'справа']].map(([v, t]) => new Option(t, v)));
    hAl.value = f0?.hAlign ?? '';
    const hOff = num(toCm(f0?.hOff ?? 0));
    const vRel = el('select', {}, ...[['page', 'страницы'], ['margin', 'поля'], ['paragraph', 'абзаца']].map(([v, t]) => new Option(t, v)));
    vRel.value = f0?.vRel === 'line' ? 'paragraph' : f0?.vRel ?? 'page';
    const vAl = el('select', {}, ...[['', 'смещение, см →'], ['top', 'вверху'], ['center', 'по центру'], ['bottom', 'внизу']].map(([v, t]) => new Option(t, v)));
    vAl.value = f0?.vAlign ?? '';
    const vOff = num(toCm(f0?.vOff ?? 0));
    const posBox = el('div', {}, row('По горизонтали от', hRel, hAl, hOff), row('По вертикали от', vRel, vAl, vOff));
    const showPos = () => { posBox.hidden = wrap.value === 'inline'; };
    wrap.addEventListener('change', showPos);
    showPos();
    const ok = el('button', { class: 'primary', textContent: 'Применить', onclick: () => {
      const cm = (s: string) => { const v = parseFloat(s.replace(',', '.')); return Number.isFinite(v) ? Math.round(v * CM) : 0; };
      const mode = wrap.value;
      const base: Float = f0 ?? { mode: 'front', hRel: 'margin', hOff: 0, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 8, 8] };
      let float: Float | null = null;
      if (mode === 'behind' || mode === 'front') float = { ...base, mode, hRel: hRel.value as Float['hRel'], hAlign: (hAl.value || null) as Float['hAlign'], hOff: hAl.value ? null : cm(hOff.value), vRel: vRel.value as Float['vRel'], vAlign: (vAl.value || null) as Float['vAlign'], vOff: vAl.value ? null : cm(vOff.value) };
      else if (mode === 'left' || mode === 'right') float = { ...base, mode: 'wrap', side: mode, hRel: hRel.value as Float['hRel'], hAlign: (hAl.value || mode) as Float['hAlign'], hOff: null, vRel: vRel.value as Float['vRel'], vAlign: null, vOff: vRel.value === 'paragraph' ? cm(vOff.value) : null, dist: f0?.mode === 'wrap' ? f0.dist : [0, 4, 8, 8] };
      const p = Math.max(0, cm(pad.value));
      close();
      const cur = selectedImage();
      if (!cur) return;
      setAttrs(cur.pos, cur.node, {
        width: Math.round(fromCm(width.value) ?? w0), height: Math.round(fromCm(height.value) ?? h0), float,
        border: kind.value === 'none' ? null : { w: parseFloat(bw.value), c: bc.value.toUpperCase(), s: kind.value },
        fill: fillOn.checked ? fill.value.toUpperCase() : null, pad: [Math.round(p * 0.6), p, Math.round(p * 0.6), p],
      });
      host.relayout();
    } });
    box.append(
      el('h2', { textContent: 'Формат надписи' }),
      row('Ширина, см', width), row('Высота (не меньше), см', height),
      row('Рамка', kind, bw, bc),
      row('Заливка', el('label', {}, fillOn, ' залить '), fill),
      row('Поле внутри, см', pad),
      row('Обтекание', wrap),
      posBox,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), ok),
    );
  }, false);
}

/** Выделить надпись, в которой стоит курсор. */
export function selectFrame(): void {
  const v = host.view();
  const $f = v.state.selection.$from;
  for (let d = $f.depth; d > 0; d--) {
    if ($f.node(d).type === schema.nodes.frame) {
      v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, $f.before(d))));
      v.focus();
      return;
    }
  }
  toast('Поставьте курсор внутрь надписи.');
}

/** Вставить надпись: перед текущим блоком, перед текстом, с рамкой; курсор внутри. */
export function insertTextBox(): void {
  const v = host.view();
  const $f = v.state.selection.$from;
  const pos = $f.depth ? $f.before(1) : $f.pos;
  const float: Float = { mode: 'front', hRel: 'margin', hOff: 40, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 8, 8] };
  const node = schema.nodes.frame.create({ float, width: 220, height: 80, border: { w: 0.75, c: '#000000', s: 'solid' }, fill: null, pad: [6, 10, 6, 10], kind: 'textbox' },
    schema.nodes.paragraph.create(null, schema.text('Текст надписи')));
  let tr = v.state.tr.insert(pos, node);
  tr = tr.setSelection(TextSelection.create(tr.doc, pos + 2, pos + 2 + 'Текст надписи'.length));
  v.dispatch(tr.scrollIntoView());
  v.focus();
  host.relayout();
  toast('Надпись вставлена. Esc или «Выделить надпись» — чтобы тянуть и менять размер.');
}

/** Адрес data: из Blob. */
const blobToDataUrl = (b: Blob): Promise<string> => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

const loadImg = (src: string): Promise<HTMLImageElement> => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('image')); i.src = src; });

/**
 * Рисунок «в текущем виде» отрисовывается на холсте: обрезка, скругление углов, отражение и поворот; фон прозрачный (PNG)
 * или белый (JPEG). Без изменений и без перекодирования отдаётся сам файл.
 */
async function renderPicture(node: PMNode, src: string, fmt: 'auto' | 'png' | 'jpeg', current: boolean): Promise<string> {
  const crop = current ? (node.attrs.crop as number[] | null) : null;
  const radius = current ? Math.max(0, Math.min(50, Number(node.attrs.radius) || 0)) : 0;
  const rot = current ? (((Number(node.attrs.rot) || 0) % 360) + 360) % 360 : 0;
  const flipH = current && !!node.attrs.flipH, flipV = current && !!node.attrs.flipV;
  const altered = !!(crop && crop.some((x) => x > 0)) || radius > 0 || rot > 0 || flipH || flipV;
  if (!altered && fmt === 'auto') return src;
  const file = parseImageSrc(src);
  if (!altered && file && ((fmt === 'png' && file.ext === 'png') || (fmt === 'jpeg' && file.ext === 'jpg'))) return src;
  const img = await loadImg(src);
  const nw = img.naturalWidth || Number(node.attrs.width) || 200, nh = img.naturalHeight || Number(node.attrs.height) || 150;
  const [cl, ct, cr, cb] = crop && crop.some((x) => x > 0) ? crop : [0, 0, 0, 0];
  const sx = nw * cl, sy = nh * ct, sw = Math.max(1, nw * (1 - cl - cr)), sh = Math.max(1, nh * (1 - ct - cb));
  const a = rot * Math.PI / 180;
  const W = Math.ceil(Math.abs(sw * Math.cos(a)) + Math.abs(sh * Math.sin(a))), H = Math.ceil(Math.abs(sw * Math.sin(a)) + Math.abs(sh * Math.cos(a)));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;
  const jpeg = fmt === 'jpeg';
  if (jpeg) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); }
  ctx.translate(W / 2, H / 2);
  ctx.rotate(a);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  if (radius > 0) {
    const r = Math.min(sw, sh) * radius / 100;
    ctx.beginPath();
    ctx.roundRect(-sw / 2, -sh / 2, sw, sh, r);
    ctx.clip();
  }
  ctx.drawImage(img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, jpeg ? 'image/jpeg' : 'image/png', 0.92));
  if (!blob) throw new Error('canvas');
  return blobToDataUrl(blob);
}

/** «Сохранить как рисунок»: окно выбора вида (текущий или исходный) и формата (PNG с прозрачностью, JPEG с белым фоном, как в документе). */
export async function saveImageFile(): Promise<void> {
  const img = selectedImage();
  if (!img || img.frame) { toast('Сначала выделите рисунок или фигуру (щёлкните по ним).'); return; }
  const node = img.node;
  const cur = String(node.attrs.src ?? '');
  const orig = typeof node.attrs.orig === 'string' && node.attrs.orig ? (node.attrs.orig as string) : '';
  const alt = String(node.attrs.alt ?? '');
  if (!parseImageSrc(cur)) { toast('Этот рисунок нельзя сохранить отдельным файлом: он не встроен в документ.'); return; }
  dialog((box, close) => {
    const view = el('select', { ariaLabel: 'Вид рисунка' }) as HTMLSelectElement;
    view.add(new Option('В текущем виде (с обрезкой, скруглением, поворотом, эффектами)', 'current'));
    if (orig) view.add(new Option('Исходный вид изображения (до эффектов)', 'orig'));
    const fmt = el('select', { ariaLabel: 'Формат файла' }) as HTMLSelectElement;
    fmt.add(new Option('Как в документе (PNG, если вид изменён)', 'auto'));
    fmt.add(new Option('PNG (с прозрачностью)', 'png'));
    fmt.add(new Option('JPEG с белым фоном', 'jpeg'));
    box.append(el('h2', { textContent: 'Сохранить как рисунок' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Вид' }), view),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Формат' }), fmt),
      el('div', { class: 'dlg-actions' },
        el('button', { textContent: 'Отмена', onclick: close }),
        el('button', { class: 'primary', textContent: 'Сохранить', onclick: async () => {
          const mode = view.value, f = fmt.value as 'auto' | 'png' | 'jpeg';
          close();
          try {
            const src = mode === 'orig' ? orig : cur;
            const data = await renderPicture(node, src, f, mode !== 'orig');
            const res = await saveImageAs(data, { alt });
            if (res === 'unsupported') toast('Этот рисунок нельзя сохранить отдельным файлом: он не встроен в документ.');
            else if (res === 'saved') toast('Рисунок сохранён отдельным файлом.');
          } catch { toast('Не удалось подготовить рисунок для сохранения.'); }
        } })));
  }, false);
}
