// SPDX-License-Identifier: AGPL-3.0-or-later
// Расстановка объектов, как в PowerPoint: «умные направляющие» (общий код с ENS-Text, app/shared/src/smart-guides.ts),
// выравнивание по краям и центрам (друг друга или слайда), равные отступы и одинаковые размеры.

import { snapMove, snapSize, type Box, type Guide } from '../../shared/src/smart-guides';
import type { Obj } from './model';

/** Рамка объекта на слайде с учётом поворота, EMU. */
export function bounds(o: Obj): Box {
  const a = ((o.rot ?? 0) * Math.PI) / 180;
  const w = Math.abs(o.w * Math.cos(a)) + Math.abs(o.h * Math.sin(a));
  const h = Math.abs(o.w * Math.sin(a)) + Math.abs(o.h * Math.cos(a));
  return { left: o.x + o.w / 2 - w / 2, top: o.y + o.h / 2 - h / 2, w, h };
}

const union = (list: Box[]): Box => {
  const left = Math.min(...list.map((b) => b.left)), top = Math.min(...list.map((b) => b.top));
  return { left, top, w: Math.max(...list.map((b) => b.left + b.w)) - left, h: Math.max(...list.map((b) => b.top + b.h)) - top };
};

export function shift(o: Obj, dx: number, dy: number): void {
  o.x = Math.round(o.x + dx); o.y = Math.round(o.y + dy);
  o.children?.forEach((c) => shift(c, dx, dy));
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Выровнять: один объект — по слайду, несколько — по общей рамке выделенных. */
export function align(list: Obj[], mode: AlignMode, slide: Box): void {
  const to = list.length > 1 ? union(list.map(bounds)) : slide;
  for (const o of list) {
    const b = bounds(o);
    const dx = mode === 'left' ? to.left - b.left : mode === 'center' ? to.left + to.w / 2 - b.left - b.w / 2 : mode === 'right' ? to.left + to.w - b.left - b.w : 0;
    const dy = mode === 'top' ? to.top - b.top : mode === 'middle' ? to.top + to.h / 2 - b.top - b.h / 2 : mode === 'bottom' ? to.top + to.h - b.top - b.h : 0;
    shift(o, dx, dy);
  }
}

/** Равные промежутки: от трёх объектов — между крайними, меньше — по всему слайду. */
export function distribute(list: Obj[], axis: 'x' | 'y', slide: Box): void {
  const pos = (b: Box) => (axis === 'x' ? b.left : b.top), size = (b: Box) => (axis === 'x' ? b.w : b.h);
  const items = list.map((o) => ({ o, b: bounds(o) })).sort((a, b) => pos(a.b) - pos(b.b));
  if (!items.length) return;
  const inner = items.length >= 3;
  const from = inner ? pos(items[0].b) : pos(slide);
  const to = inner ? Math.max(...items.map((i) => pos(i.b) + size(i.b))) : pos(slide) + size(slide);
  const gap = (to - from - items.reduce((s, i) => s + size(i.b), 0)) / (inner ? items.length - 1 : items.length + 1);
  let at = from + (inner ? 0 : gap);
  for (const i of items) {
    const d = at - pos(i.b);
    shift(i.o, axis === 'x' ? d : 0, axis === 'y' ? d : 0);
    at += size(i.b) + gap;
  }
}

/** Одинаковая ширина или высота — по первому выделенному на слайде с наибольшим размером. */
export function sameSize(list: Obj[], key: 'w' | 'h'): void {
  const max = Math.max(...list.map((o) => o[key]));
  for (const o of list) o[key] = max;
}

/** Привязка при перетаскивании: поправка к положению общей рамки и линии. */
export function snapDrag(moving: Obj[], others: Obj[], slide: Box, tol: number): { dx: number; dy: number; guides: Guide[] } {
  return snapMove(union(moving.map(bounds)), [...others.map(bounds), slide], tol);
}

/** Привязка при изменении размера за ручку h (объект без поворота): размер соседей, затем края. */
export function snapResize(o: Obj, h: string, others: Obj[], slide: Box, tol: number): Guide[] {
  const boxes = others.map(bounds);
  const guides: Guide[] = [];
  const side = (k: string) => h.includes(k);
  const grow = (dw: number, dh: number) => {
    if (side('w')) o.x = Math.round(o.x - dw);
    if (side('n')) o.y = Math.round(o.y - dh);
    o.w = Math.round(o.w + dw); o.h = Math.round(o.h + dh);
  };
  const same = snapSize(o.w, o.h, boxes, tol);
  const dw = side('e') || side('w') ? same.w - o.w : 0, dh = side('n') || side('s') ? same.h - o.h : 0;
  grow(dw, dh);
  guides.push(...same.guides.filter((g) => (g.label === 'Та же ширина' ? side('e') || side('w') : side('n') || side('s'))));
  const all = [...boxes, slide];
  if ((side('e') || side('w')) && !dw) {
    const edge = side('e') ? o.x + o.w : o.x;
    const s = snapMove({ left: edge, top: o.y, w: 0, h: o.h }, all, tol);
    grow(side('e') ? s.dx : -s.dx, 0);
    guides.push(...s.guides.filter((g) => g.x1 === g.x2));
  }
  if ((side('n') || side('s')) && !dh) {
    const edge = side('s') ? o.y + o.h : o.y;
    const s = snapMove({ left: o.x, top: edge, w: o.w, h: 0 }, all, tol);
    grow(0, side('s') ? s.dy : -s.dy);
    guides.push(...s.guides.filter((g) => g.y1 === g.y2));
  }
  return guides;
}

/** Нарисовать направляющие поверх холста; k — px экрана на EMU. */
export function drawGuides(canvas: HTMLElement, guides: Guide[], k: number): void {
  canvas.querySelectorAll('.smart-guide').forEach((e) => e.remove());
  for (const g of guides) {
    const d = document.createElement('div');
    d.className = 'smart-guide';
    const vertical = Math.abs(g.x2 - g.x1) < Math.abs(g.y2 - g.y1);
    Object.assign(d.style, { left: `${Math.min(g.x1, g.x2) * k}px`, top: `${Math.min(g.y1, g.y2) * k}px`, width: vertical ? '1px' : `${Math.abs(g.x2 - g.x1) * k}px`, height: vertical ? `${Math.abs(g.y2 - g.y1) * k}px` : '1px' });
    if (g.label) d.dataset.label = g.label;
    canvas.append(d);
  }
}
