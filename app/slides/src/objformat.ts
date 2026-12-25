// SPDX-License-Identifier: AGPL-3.0-or-later
// Обрезка рисунка, как в PowerPoint: ручками и точными значениями (поля — в боковой области формата).

import type { Obj } from './model';

export const CM = 360000;
export type Crop = [number, number, number, number];

const turn = (x: number, y: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

/** Изменить обрезку, не меняя масштаб рисунка: рамка сжимается или растёт с той же стороны (с учётом поворота). */
export function setCrop(o: Obj, base: Pick<Obj, 'x' | 'y' | 'w' | 'h' | 'crop'>, next: Crop): void {
  const [l, t, r, b] = base.crop ?? [0, 0, 0, 0];
  const fw = base.w / Math.max(1 - l - r, 0.01), fh = base.h / Math.max(1 - t - b, 0.01);
  // Каждая сторона — не меньше нуля, видимой остаётся хотя бы сотая часть.
  const clamp = (a: number, other: number) => Math.max(0, Math.min(a, 0.99 - other));
  const nl = clamp(next[0], next[2]), nt = clamp(next[1], next[3]), nr = clamp(next[2], nl), nb = clamp(next[3], nt);
  const w = fw * (1 - nl - nr), h = fh * (1 - nt - nb);
  // Сдвиг центра в собственных осях рисунка (при отражении стороны меняются местами), затем поворот.
  const sx = (((nl - l) - (nr - r)) * fw) / 2 * (o.flipH ? -1 : 1), sy = (((nt - t) - (nb - b)) * fh) / 2 * (o.flipV ? -1 : 1);
  const [dx, dy] = turn(sx, sy, o.rot ?? 0);
  const cx = base.x + base.w / 2 + dx, cy = base.y + base.h / 2 + dy;
  Object.assign(o, { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: Math.round(w), h: Math.round(h) });
  const crop: Crop = [nl, nt, nr, nb];
  if (crop.some((v) => v > 0.00001)) o.crop = crop; else delete o.crop;
}

/** Перетаскивание ручки в режиме обрезки: dx, dy — смещение мыши на слайде, EMU. */
export function dragCrop(o: Obj, base: Obj, handle: string, dx: number, dy: number): void {
  let [lx, ly] = turn(dx, dy, -(base.rot ?? 0));
  if (o.flipH) lx = -lx;
  if (o.flipV) ly = -ly;
  const [l, t, r, b] = base.crop ?? [0, 0, 0, 0];
  const fw = base.w / Math.max(1 - l - r, 0.01), fh = base.h / Math.max(1 - t - b, 0.01);
  const side = (h: string) => (o.flipH ? h.replace(/[ew]/, (c) => (c === 'e' ? 'w' : 'e')) : h).replace(/[ns]/, (c) => (o.flipV ? (c === 'n' ? 's' : 'n') : c));
  const s = side(handle);
  setCrop(o, base, [s.includes('w') ? l + lx / fw : l, s.includes('n') ? t + ly / fh : t, s.includes('e') ? r - lx / fw : r, s.includes('s') ? b - ly / fh : b]);
}
