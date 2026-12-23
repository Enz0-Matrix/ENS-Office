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
