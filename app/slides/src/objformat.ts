// SPDX-License-Identifier: AGPL-3.0-or-later
// «Размер и положение» и «Обрезка», как в PowerPoint: точные значения в сантиметрах и градусах, обрезка ручками.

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

const cm = (v: number): number => Math.round((v / CM) * 100) / 100;
const num = (el: HTMLInputElement, was: number): number => { const v = Number(el.value.replace(',', '.')); return el.value.trim() && Number.isFinite(v) ? v : was; };

/** Поля окна «Размер и положение»; возвращает функцию, применяющую изменённое (вызывать внутри шага отмены). */
export function sizeForm(box: HTMLElement, o: Obj): () => (target: Obj) => void {
  const [l, t, r, b] = o.crop ?? [0, 0, 0, 0];
  const fw = o.w / Math.max(1 - l - r, 0.01), fh = o.h / Math.max(1 - t - b, 0.01);
  const start: Record<string, number> = { x: cm(o.x), y: cm(o.y), w: cm(o.w), h: cm(o.h), rot: Math.round((o.rot ?? 0) * 100) / 100, cl: cm(l * fw), ct: cm(t * fh), cr: cm(r * fw), cb: cm(b * fh) };
  const field = (id: string, label: string) => `<div class="dlg-row"><label for="of-${id}">${label}</label><input id="of-${id}" type="number" step="0.01" value="${start[id]}"></div>`;
  box.innerHTML = `<h3>Размер и положение</h3><div class="of-grid">
    <div><b>Размер, см</b>${field('w', 'Ширина')}${field('h', 'Высота')}<b>Поворот</b>${field('rot', 'Угол, °')}</div>
    <div><b>Положение, см</b>${field('x', 'Слева')}${field('y', 'Сверху')}</div>
    ${o.kind === 'pic' ? `<div><b>Обрезка, см</b>${field('cl', 'Слева')}${field('ct', 'Сверху')}${field('cr', 'Справа')}${field('cb', 'Снизу')}</div>` : ''}
  </div><div class="dlg-actions"><button class="primary">ОК</button><button>Отмена</button></div>`;
  return () => {
    const read = (id: string) => { const el = box.querySelector<HTMLInputElement>(`#of-${id}`); return el ? num(el, start[id]) : start[id]; };
    const v: Record<string, number> = Object.fromEntries(Object.keys(start).map((k) => [k, read(k)]));
    const changed = (k: string) => v[k] !== start[k];
    return (target: Obj) => {
      if (target.kind === 'pic' && ['cl', 'ct', 'cr', 'cb'].some(changed)) {
        setCrop(target, { ...target }, [(v.cl * CM) / fw, (v.ct * CM) / fh, (v.cr * CM) / fw, (v.cb * CM) / fh]);
      }
      if (changed('x')) target.x = Math.round(v.x * CM);
      if (changed('y')) target.y = Math.round(v.y * CM);
      if (changed('w')) target.w = Math.max(9525, Math.round(v.w * CM));
      if (changed('h')) target.h = Math.max(9525, Math.round(v.h * CM));
      if (changed('rot')) { const a = ((v.rot % 360) + 360) % 360; if (a) target.rot = a; else delete target.rot; }
    };
  };
}
