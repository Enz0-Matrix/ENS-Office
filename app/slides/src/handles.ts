// SPDX-License-Identifier: AGPL-3.0-or-later
// Маркеры выделенного объекта, как в PowerPoint: размер (с учётом поворота), поворот, концы линии, жёлтые ромбы формы
// и границы столбцов и строк таблицы. Всё меняется мышью; курсоры — общий набор app/shared/src/cursors.ts.

import { resizeCursor, rotateCursor, type Handle } from '../../shared/src/cursors';
import { adjustHandles } from './geometry';
import type { Obj } from './model';

const SIDES: [Handle, number, number][] = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
/** Расстояние маркера поворота над рамкой, px экрана. */
const ROT_GAP = 26;
const MIN = 9525;

const turn = (x: number, y: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

export const isLine = (o: Obj): boolean => o.kind === 'shape' && (o.geom === 'line' || o.geom === 'straightConnector1');

/** Концы линии с учётом отражения: начало и конец, EMU. */
function ends(o: Obj): [[number, number], [number, number]] {
  const xs = o.flipH ? [o.x + o.w, o.x] : [o.x, o.x + o.w];
  const ys = o.flipV ? [o.y + o.h, o.y] : [o.y, o.y + o.h];
  return [[xs[0], ys[0]], [xs[1], ys[1]]];
}

/** Нарисовать маркеры объекта на холсте; k — px экрана на EMU. */
export function drawHandles(canvas: HTMLElement, o: Obj, k: number, cropping: boolean): void {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, rot = o.rot ?? 0;
  /** Точка в осях объекта (EMU от левого верхнего угла рамки) → px холста с поворотом. */
  const at = (x: number, y: number, up = 0): [number, number] => {
    const [dx, dy] = turn((o.x + x - cx) * k, (o.y + y - cy) * k - up, rot);
    return [cx * k + dx, cy * k + dy];
  };
  const add = (cls: string, h: string, [left, top]: [number, number], cursor: string) => {
    const d = document.createElement('div');
    d.className = `handle${cls}`;
    d.dataset.h = h;
    Object.assign(d.style, { left: `${left}px`, top: `${top}px`, cursor });
    canvas.append(d);
    return d;
  };
  if (isLine(o) && !rot) {
    ends(o).forEach(([x, y], i) => add('', `p${i}`, [x * k, y * k], 'crosshair'));
    return;
  }
  for (const [h, fx, fy] of SIDES) add(cropping ? ' crop' : '', h, at(o.w * fx, o.h * fy), resizeCursor(h, rot));
  if (cropping) return;
  add(' rot', 'rot', at(o.w / 2, 0, ROT_GAP), rotateCursor());
  if (o.kind === 'shape' && !o.custom) {
    for (const a of adjustHandles(o.geom, o.w, o.h, o.adj)) {
      add(' adj', `adj:${a.name}`, at(o.flipH ? o.w - a.x : a.x, o.flipV ? o.h - a.y : a.y), 'pointer');
    }
  }
  if (o.kind === 'table' && o.table && !rot) {
    let x = 0;
    o.table.cols.forEach((w, i) => { x += w; const d = add(' grid col', `col:${i}`, [(o.x + x) * k, o.y * k], 'col-resize'); d.style.height = `${o.h * k}px`; });
    let y = 0;
    o.table.rows.forEach((r, i) => { y += r.h; const d = add(' grid row', `row:${i}`, [o.x * k, (o.y + y) * k], 'row-resize'); d.style.width = `${o.w * k}px`; });
  }
}

/**
 * Перетаскивание маркера: base — объект до начала, start и p — мышь на слайде (EMU).
 * shift: пропорции при размере, шаг 15° при повороте, кратные 45° у линии.
 */
export function dragHandle(o: Obj, base: Obj, h: string, start: { x: number; y: number }, p: { x: number; y: number }, shift: boolean): void {
  const dx = p.x - start.x, dy = p.y - start.y;
  if (h === 'rot') {
    let a = (Math.atan2(p.y - (base.y + base.h / 2), p.x - (base.x + base.w / 2)) * 180) / Math.PI + 90;
    a = ((a % 360) + 360) % 360;
    const step = shift ? 15 : 90;
    const near = Math.round(a / step) * step;
    if (shift || Math.abs(near - a) < 3) a = near % 360;
    a = Math.round(a * 10) / 10;
    if (a) o.rot = a; else delete o.rot;
    return;
  }
  if (h === 'p0' || h === 'p1') {
    const pts = ends(base);
    const i = h === 'p0' ? 0 : 1, other = pts[1 - i];
    let x = pts[i][0] + dx, y = pts[i][1] + dy;
    if (shift) {
      const a = Math.round(Math.atan2(y - other[1], x - other[0]) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(x - other[0], y - other[1]);
      x = other[0] + len * Math.cos(a); y = other[1] + len * Math.sin(a);
    }
    const [a, b] = i === 0 ? [[x, y], other] : [other, [x, y]];
    Object.assign(o, { x: Math.round(Math.min(a[0], b[0])), y: Math.round(Math.min(a[1], b[1])), w: Math.round(Math.abs(b[0] - a[0])), h: Math.round(Math.abs(b[1] - a[1])) });
    if (a[0] > b[0]) o.flipH = true; else delete o.flipH;
    if (a[1] > b[1]) o.flipV = true; else delete o.flipV;
    return;
  }
  // Смещение мыши в осях объекта.
  let [lx, ly] = turn(dx, dy, -(base.rot ?? 0));
  if (h.startsWith('adj:')) {
    const name = h.slice(4);
    const a = adjustHandles(base.geom, base.w, base.h, base.adj).find((x) => x.name === name);
    if (!a) return;
    if (base.flipH) lx = -lx;
    if (base.flipV) ly = -ly;
    o.adj = { ...base.adj, [name]: Math.round(a.value(a.x + lx, a.y + ly)) };
    return;
  }
  const [what, index] = h.split(':');
  if ((what === 'col' || what === 'row') && o.table && base.table) {
    const i = Number(index);
    if (what === 'col') {
      const cols = [...base.table.cols];
      // Внутренняя граница делит ширину соседей, правая меняет ширину таблицы.
      const d = Math.max(MIN * 10 - cols[i], i + 1 < cols.length ? Math.min(dx, cols[i + 1] - MIN * 10) : dx);
      cols[i] += d;
      if (i + 1 < cols.length) cols[i + 1] -= d; else o.w = Math.round(base.w + d);
      o.table.cols = cols.map(Math.round);
    } else {
      const d = Math.max(MIN * 10 - base.table.rows[i].h, dy);
      o.table.rows = base.table.rows.map((r, j) => (j === i ? { ...r, h: Math.round(r.h + d), min: Math.round(r.h + d) } : r));
      o.h = Math.round(base.h + d);
    }
    return;
  }
  let x = base.x, y = base.y, w = base.w, hh = base.h;
  if (h.includes('e')) w = base.w + lx;
  if (h.includes('s')) hh = base.h + ly;
  if (h.includes('w')) { x = base.x + lx; w = base.w - lx; }
  if (h.includes('n')) { y = base.y + ly; hh = base.h - ly; }
  const ratio = base.h ? base.w / base.h : 1;
  if ((shift || o.kind === 'pic') && h.length === 2 && ratio) {
    if (Math.abs(w / ratio) > Math.abs(hh)) { const nh = w / ratio; if (h.includes('n')) y += hh - nh; hh = nh; }
    else { const nw = hh * ratio; if (h.includes('w')) x += w - nw; w = nw; }
  }
  const line = isLine(o);
  if (!line) { if (w < 0) { x += w; w = -w; } if (hh < 0) { y += hh; hh = -hh; } }
  w = Math.max(line ? w : MIN, w);
  hh = line ? hh : Math.max(MIN, hh);
  // У повёрнутого объекта противоположная сторона остаётся на месте: сдвиг центра поворачивается вместе с ним.
  const [sx, sy] = turn(x + w / 2 - (base.x + base.w / 2), y + hh / 2 - (base.y + base.h / 2), base.rot ?? 0);
  Object.assign(o, { x: Math.round(base.x + base.w / 2 + sx - w / 2), y: Math.round(base.y + base.h / 2 + sy - hh / 2), w: Math.round(w), h: Math.round(hh) });
}

