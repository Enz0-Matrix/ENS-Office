// SPDX-License-Identifier: AGPL-3.0-or-later
// Общий код ENS-Text и ENS-Slides (ADR-016, ADR-047).
// «Умные направляющие»: привязка размера и положения объекта к соседним объектам (рисункам, фигурам, надписям).
// Чистые функции без DOM: считают, куда «примагнитить» размер и отступ; рисует их images-ui.ts.
// Единицы — px листа, допуск tol берётся с учётом увеличения (экранных px).

export interface Box { left: number; top: number; w: number; h: number }

export interface Guide {
  /** Линия направляющей в координатах листа. */
  x1: number; y1: number; x2: number; y2: number;
  /** Подпись («та же ширина», «одинаковый отступ»). */
  label?: string;
  /** Соседний объект, с которым совпало (его подсвечиваем). */
  other?: Box;
}

const EPS = 0.01;

/**
 * Привязка размера: ширина и высота подтягиваются к размеру ближайшего соседа, если разница не больше tol.
 * ratio — отношение h/w, если пропорции заблокированы (Shift): тогда привязывается только одна сторона,
 * вторая следует за ней; выбирается та, что ближе.
 */
export function snapSize(w: number, h: number, others: Box[], tol: number, ratio?: number): { w: number; h: number; guides: Guide[]; sameW?: Box; sameH?: Box } {
  let bw: Box | undefined, bh: Box | undefined;
  let dw = tol + EPS, dh = tol + EPS;
  for (const o of others) {
    const a = Math.abs(o.w - w);
    if (a < dw && a > 0 - EPS) { dw = a; bw = o; }
    const b = Math.abs(o.h - h);
    if (b < dh && b > 0 - EPS) { dh = b; bh = o; }
  }
  if (ratio !== undefined) {
    // Пропорции фиксированы: берём ближайшую из двух сторон и пересчитываем вторую.
    if (bw && (!bh || dw <= dh)) { w = bw.w; h = w * ratio; bh = others.find((o) => Math.abs(o.h - h) <= EPS); }
    else if (bh) { h = bh.h; w = ratio ? h / ratio : w; bw = others.find((o) => Math.abs(o.w - w) <= EPS); }
    else { bw = undefined; bh = undefined; }
  } else {
    if (bw) w = bw.w;
    if (bh) h = bh.h;
  }
  const guides: Guide[] = [];
  if (bw && Math.abs(bw.w - w) <= EPS) guides.push({ x1: bw.left, y1: bw.top + bw.h, x2: bw.left + bw.w, y2: bw.top + bw.h, label: 'Та же ширина', other: bw });
  if (bh && Math.abs(bh.h - h) <= EPS) guides.push({ x1: bh.left + bh.w, y1: bh.top, x2: bh.left + bh.w, y2: bh.top + bh.h, label: 'Та же высота', other: bh });
  return { w, h, guides, sameW: guides.find((g) => g.label === 'Та же ширина')?.other, sameH: guides.find((g) => g.label === 'Та же высота')?.other };
}

interface Cand { delta: number; guide: Guide }

/** Пересекаются ли отрезки [a1,a2] и [b1,b2] по оси. */
const overlap = (a1: number, a2: number, b1: number, b2: number) => Math.min(a2, b2) - Math.max(a1, b1) > 0;

/**
 * Привязка положения при перетаскивании: выравнивание краёв и центров с соседями и одинаковые отступы
 * (расстояние до соседа равно уже существующему промежутку между двумя другими объектами).
 * Возвращает поправку (dx, dy) к положению и направляющие, которые показать.
 */
export function snapMove(b: Box, others: Box[], tol: number): { dx: number; dy: number; guides: Guide[] } {
  const xs: Cand[] = [], ys: Cand[] = [];
  const bl = b.left, br = b.left + b.w, bc = b.left + b.w / 2;
  const bt = b.top, bb = b.top + b.h, bm = b.top + b.h / 2;
  for (const o of others) {
    const ol = o.left, or = o.left + o.w, oc = o.left + o.w / 2;
    const ot = o.top, ob = o.top + o.h, om = o.top + o.h / 2;
    const y1 = Math.min(bt, ot), y2 = Math.max(bb, ob);
    const x1 = Math.min(bl, ol), x2 = Math.max(br, or);
    for (const [mine, theirs, label] of [[bl, ol, 'По левому краю'], [bl, or, ''], [br, ol, ''], [br, or, 'По правому краю'], [bc, oc, 'По центру']] as [number, number, string][]) {
      const d = theirs - mine;
      if (Math.abs(d) <= tol) xs.push({ delta: d, guide: { x1: theirs, y1, x2: theirs, y2, label: label || undefined, other: o } });
    }
    for (const [mine, theirs, label] of [[bt, ot, 'По верхнему краю'], [bt, ob, ''], [bb, ot, ''], [bb, ob, 'По нижнему краю'], [bm, om, 'По центру']] as [number, number, string][]) {
      const d = theirs - mine;
      if (Math.abs(d) <= tol) ys.push({ delta: d, guide: { x1, y1: theirs, x2, y2: theirs, label: label || undefined, other: o } });
    }
  }
  // Одинаковые отступы: промежутки между парами соседей по горизонтали и вертикали.
  const gapsX: number[] = [], gapsY: number[] = [];
  for (const p of others) for (const q of others) {
    if (p === q) continue;
    if (overlap(p.top, p.top + p.h, q.top, q.top + q.h) && q.left >= p.left + p.w) gapsX.push(q.left - (p.left + p.w));
    if (overlap(p.left, p.left + p.w, q.left, q.left + q.w) && q.top >= p.top + p.h) gapsY.push(q.top - (p.top + p.h));
  }
  for (const o of others) {
    if (overlap(bt, bb, o.top, o.top + o.h)) {
      const gapR = bl - (o.left + o.w); // я справа от o
      const gapL = o.left - br; // я слева от o
      for (const g of gapsX) {
        if (gapR >= 0 && Math.abs(gapR - g) <= tol) xs.push({ delta: g - gapR, guide: { x1: o.left + o.w, y1: Math.max(bt, o.top), x2: o.left + o.w + g, y2: Math.max(bt, o.top), label: 'Одинаковый отступ', other: o } });
        if (gapL >= 0 && Math.abs(gapL - g) <= tol) xs.push({ delta: gapL - g, guide: { x1: br + (gapL - g), y1: Math.max(bt, o.top), x2: o.left, y2: Math.max(bt, o.top), label: 'Одинаковый отступ', other: o } });
      }
    }
    if (overlap(bl, br, o.left, o.left + o.w)) {
      const gapB = bt - (o.top + o.h);
      const gapA = o.top - bb;
      for (const g of gapsY) {
        if (gapB >= 0 && Math.abs(gapB - g) <= tol) ys.push({ delta: g - gapB, guide: { x1: Math.max(bl, o.left), y1: o.top + o.h, x2: Math.max(bl, o.left), y2: o.top + o.h + g, label: 'Одинаковый отступ', other: o } });
        if (gapA >= 0 && Math.abs(gapA - g) <= tol) ys.push({ delta: gapA - g, guide: { x1: Math.max(bl, o.left), y1: bb + (gapA - g), x2: Math.max(bl, o.left), y2: o.top, label: 'Одинаковый отступ', other: o } });
      }
    }
  }
  const best = (c: Cand[]): Cand | null => c.reduce<Cand | null>((m, x) => (!m || Math.abs(x.delta) < Math.abs(m.delta) ? x : m), null);
  const bx = best(xs), by = best(ys);
  const guides: Guide[] = [];
  const dx = bx ? bx.delta : 0, dy = by ? by.delta : 0;
  // Направляющие показываем только для выбранного сдвига; одинаковые линии (в пределах 0,5 px) не повторяем.
  if (bx) for (const c of xs) if (Math.abs(c.delta - dx) < 0.5) guides.push(c.guide);
  if (by) for (const c of ys) if (Math.abs(c.delta - dy) < 0.5) guides.push(c.guide);
  return { dx, dy, guides };
}
