// SPDX-License-Identifier: AGPL-3.0-or-later
// Контур штриха переменной толщины: кружки в точках и перемычки между ними одним путём с одним направлением обхода —
// заливка объединяет их без просветов и двойной прозрачности. Один и тот же контур идёт на экран и в PDF.

/** Точка штриха: место и толщина в одних единицах. */
export interface Dot { x: number; y: number; w: number }

export interface Sink {
  move(x: number, y: number): void;
  line(x: number, y: number): void;
  curve(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
  close(): void;
}

const K = 0.5523;

export function outline(dots: Dot[], out: Sink): void {
  dots.forEach((d, i) => {
    const r = d.w / 2;
    const k = r * K;
    out.move(d.x + r, d.y);
    out.curve(d.x + r, d.y + k, d.x + k, d.y + r, d.x, d.y + r);
    out.curve(d.x - k, d.y + r, d.x - r, d.y + k, d.x - r, d.y);
    out.curve(d.x - r, d.y - k, d.x - k, d.y - r, d.x, d.y - r);
    out.curve(d.x + k, d.y - r, d.x + r, d.y - k, d.x + r, d.y);
    out.close();
    const n = dots[i + 1];
    if (!n) return;
    const len = Math.hypot(n.x - d.x, n.y - d.y);
    if (!len) return;
    const nx = -(n.y - d.y) / len, ny = (n.x - d.x) / len;
    // Тот же обход, что у кружков (от +x к +y), иначе перекрытия вычлись бы.
    out.move(d.x - nx * r, d.y - ny * r);
    out.line(n.x - nx * n.w / 2, n.y - ny * n.w / 2);
    out.line(n.x + nx * n.w / 2, n.y + ny * n.w / 2);
    out.line(d.x + nx * r, d.y + ny * r);
    out.close();
  });
}

/** Толщина по нажиму: у мыши и пальца нажим 0,5 — ровно выбранная толщина. */
export const widthAt = (base: number, pressure: number): number => base * (0.35 + 1.3 * Math.max(0, Math.min(1, pressure)));

/** Расстояние от точки до отрезка. */
export function distance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// ---------- сглаживание ----------

/** Точка пути: место в пунктах и нажим 0…1. */
export interface Sample { x: number; y: number; p: number }

/**
 * Убрать дрожь руки и «лесенку» мыши, сохранив углы: точки, отстоящие от прямой меньше чем на `tolerance`,
 * выбрасываются (Дуглас — Пекер).
 */
export function simplify(points: Sample[], tolerance: number): Sample[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = 0, at = 0;
    for (let i = a + 1; i < b; i++) {
      // Нажим тоже бережём: по нему меняется толщина.
      const d = distance(points[i].x, points[i].y, points[a].x, points[a].y, points[b].x, points[b].y) + Math.abs(points[i].p - (points[a].p + points[b].p) / 2) * tolerance;
      if (d > far) { far = d; at = i; }
    }
    if (far <= tolerance) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Плавная кривая через все точки (центростремительный сплайн Катмулла — Рома: без петель и выбросов),
 * разложенная на отрезки не длиннее `step`.
 */
export function curve(points: Sample[], step: number): Sample[] {
  if (points.length < 3) return points;
  const out: Sample[] = [points[0]];
  for (let i = 0; i + 1 < points.length; i++) {
    const p1 = points[i], p2 = points[i + 1];
    const p0 = points[i - 1] ?? { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y, p: p1.p };
    const p3 = points[i + 2] ?? { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y, p: p2.p };
    const knot = (a: Sample, b: Sample) => Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
    const d1 = knot(p0, p1), d2 = knot(p1, p2), d3 = knot(p2, p3);
    // Касательные в концах участка, переведённые в опорные точки Безье.
    const control = (axis: 'x' | 'y'): [number, number] => {
      const m1 = p2[axis] - p1[axis] + d2 * ((p1[axis] - p0[axis]) / d1 - (p2[axis] - p0[axis]) / (d1 + d2));
      const m2 = p2[axis] - p1[axis] + d2 * ((p3[axis] - p2[axis]) / d3 - (p3[axis] - p1[axis]) / (d2 + d3));
      return [p1[axis] + m1 / 3, p2[axis] - m2 / 3];
    };
    const [x1, x2] = control('x'), [y1, y2] = control('y');
    const parts = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
    for (let k = 1; k <= parts; k++) {
      const t = k / parts, u = 1 - t;
      const mix = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
      out.push({ x: mix(p1.x, x1, x2, p2.x), y: mix(p1.y, y1, y2, p2.y), p: p1.p + (p2.p - p1.p) * t });
    }
  }
  return out;
}
