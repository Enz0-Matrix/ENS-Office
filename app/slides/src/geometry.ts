// SPDX-License-Identifier: AGPL-3.0-or-later
// Контуры стандартных фигур PowerPoint (prstGeom) в виде пути SVG в координатах 0..w × 0..h.
// Пропорции — как у фигур PowerPoint с настройками по умолчанию (adj). Незнакомая фигура рисуется прямоугольником.

export const GEOMS: { id: string; label: string }[] = [
  { id: 'rect', label: 'Прямоугольник' },
  { id: 'roundRect', label: 'Скруглённый прямоугольник' },
  { id: 'ellipse', label: 'Овал' },
  { id: 'triangle', label: 'Треугольник' },
  { id: 'rightArrow', label: 'Стрелка вправо' },
  { id: 'line', label: 'Линия' },
  { id: 'star5', label: 'Звезда' },
  { id: 'diamond', label: 'Ромб' },
];

const n = (v: number) => Math.round(v * 100) / 100;

function star(w: number, h: number, points: number, inner: number): string {
  const cx = w / 2, cy = h / 2;
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const r = i % 2 ? inner : 1;
    pts.push(`${n(cx + Math.cos(a) * r * w / 2)},${n(cy + Math.sin(a) * r * h / 2)}`);
  }
  return `M${pts.join('L')}Z`;
}

import type { CustPath } from './model';

/** Пути произвольной формы: масштаб долей 0..1 в размер фигуры. Каждый контур рисуется отдельно (у него свои заливка и штрих). */
export function customPaths(custom: CustPath[], w: number, h: number): { d: string; fill: boolean; stroke: boolean }[] {
  return custom.map((p) => ({
    fill: p.fill, stroke: p.stroke,
    d: p.cmds.map((c) => c[0] === 'Z' ? 'Z' : c[0] + c.slice(1).map((v, i) => n((v as number) * (i % 2 ? h : w))).join(',')).join(''),
  }));
}

/** Жёлтый ромб формы: где стоит (в единицах w и h) и какое значение даёт положение мыши. */
export interface AdjustHandle { name: string; x: number; y: number; value(x: number, y: number): number }

export function adjustHandles(geom: string | undefined, w: number, h: number, adj: Record<string, number> = {}): AdjustHandle[] {
  const m = Math.min(w, h) || 1;
  const val = (name: string, def: number) => adj[name] ?? def;
  const clamp = (v: number, max: number) => Math.round(Math.max(0, Math.min(max, v)));
  /** Ромб на верхней стороне: значение — отступ от левого края в долях меньшей стороны. */
  const top = (def: number, max: number): AdjustHandle[] => [{ name: 'adj', x: (m * val('adj', def)) / 100000, y: 0, value: (x) => clamp((x / m) * 100000, max) }];
  const maxBy = (side: number) => (side / m) * 100000;
  switch (geom) {
    case 'roundRect': case 'flowChartAlternateProcess': return top(16667, 50000);
    case 'triangle': return [{ name: 'adj', x: (w * val('adj', 50000)) / 100000, y: 0, value: (x) => clamp((x / (w || 1)) * 100000, 100000) }];
    case 'parallelogram': return top(25000, maxBy(w));
    case 'trapezoid': case 'hexagon': return top(25000, maxBy(w / 2));
    case 'plus': return top(25000, 50000);
    case 'homePlate': case 'chevron': return [{ name: 'adj', x: w - (m * val('adj', 50000)) / 100000, y: 0, value: (x) => clamp(((w - x) / m) * 100000, maxBy(w)) }];
    case 'star4': case 'star5': return [{ name: 'adj', x: w / 2, y: (h / 2) * (1 - (2 * val('adj', 19000)) / 100000), value: (_, y) => clamp((1 - y / (h / 2 || 1)) * 50000, 50000) }];
    case 'rightArrow': case 'leftArrow': {
      const flip = geom === 'leftArrow', head = (m * val('adj2', 50000)) / 100000, at = (x: number) => (flip ? x : w - x);
      return [
        { name: 'adj1', x: flip ? w : 0, y: (h * (1 - val('adj1', 50000) / 100000)) / 2, value: (_, y) => clamp((1 - (2 * y) / (h || 1)) * 100000, 100000) },
        { name: 'adj2', x: at(head), y: 0, value: (x) => clamp((at(x) / m) * 100000, maxBy(w)) },
      ];
    }
    case 'upArrow': case 'downArrow': {
      const flip = geom === 'downArrow', head = (m * val('adj2', 50000)) / 100000, at = (y: number) => (flip ? h - y : y);
      return [
        { name: 'adj1', x: (w * (1 - val('adj1', 50000) / 100000)) / 2, y: flip ? 0 : h, value: (x) => clamp((1 - (2 * x) / (w || 1)) * 100000, 100000) },
        { name: 'adj2', x: 0, y: at(head), value: (_, y) => clamp((at(y) / m) * 100000, maxBy(h)) },
      ];
    }
    default: return [];
  }
}

/** Путь SVG фигуры; known=false — фигура незнакома (нарисован прямоугольник). */
export function shapePath(geom: string | undefined, w: number, h: number, adj: Record<string, number> = {}): { d: string; known: boolean; open?: boolean } {
  const m = Math.min(w, h);
  /** Значение регулировки PowerPoint (a:gd): доля в стотысячных. */
  const av = (name: string, def: number) => (adj[name] ?? def) / 100000;
  switch (geom ?? 'rect') {
    case 'rect': case 'flowChartProcess': return { d: `M0,0H${n(w)}V${n(h)}H0Z`, known: true };
    case 'roundRect': case 'flowChartAlternateProcess': {
      const r = m * av('adj', 16667);
      return { d: `M${n(r)},0H${n(w - r)}A${n(r)},${n(r)} 0 0 1 ${n(w)},${n(r)}V${n(h - r)}A${n(r)},${n(r)} 0 0 1 ${n(w - r)},${n(h)}H${n(r)}A${n(r)},${n(r)} 0 0 1 0,${n(h - r)}V${n(r)}A${n(r)},${n(r)} 0 0 1 ${n(r)},0Z`, known: true };
    }
    case 'ellipse': case 'flowChartConnector':
      return { d: `M0,${n(h / 2)}A${n(w / 2)},${n(h / 2)} 0 1 0 ${n(w)},${n(h / 2)}A${n(w / 2)},${n(h / 2)} 0 1 0 0,${n(h / 2)}Z`, known: true };
    case 'triangle': return { d: `M${n(w * av('adj', 50000))},0L${n(w)},${n(h)}H0Z`, known: true };
    case 'rtTriangle': return { d: `M0,0L${n(w)},${n(h)}H0Z`, known: true };
    case 'diamond': case 'flowChartDecision': return { d: `M${n(w / 2)},0L${n(w)},${n(h / 2)}L${n(w / 2)},${n(h)}L0,${n(h / 2)}Z`, known: true };
    case 'parallelogram': { const k = m * av('adj', 25000); return { d: `M${n(k)},0H${n(w)}L${n(w - k)},${n(h)}H0Z`, known: true }; }
    case 'trapezoid': { const k = m * av('adj', 25000); return { d: `M${n(k)},0H${n(w - k)}L${n(w)},${n(h)}H0Z`, known: true }; }
    // «pentagon» в PowerPoint — правильный пятиугольник, стрелка-пятиугольник называется «homePlate».
    case 'pentagon': return { d: `M${n(w / 2)},0L${n(w)},${n(h * 0.382)}L${n(w * 0.809)},${n(h)}H${n(w * 0.191)}L0,${n(h * 0.382)}Z`, known: true };
    case 'heart': {
      const x = (v: number) => n(w * v), y = (v: number) => n(h * v);
      return { d: `M${x(0.5)},${y(0.25)}C${x(0.6)},${y(-0.08)} ${x(1.06)},${y(-0.02)} ${x(1)},${y(0.35)}C${x(0.96)},${y(0.62)} ${x(0.66)},${y(0.82)} ${x(0.5)},${y(1)}C${x(0.34)},${y(0.82)} ${x(0.04)},${y(0.62)} ${x(0)},${y(0.35)}C${x(-0.06)},${y(-0.02)} ${x(0.4)},${y(-0.08)} ${x(0.5)},${y(0.25)}Z`, known: true };
    }
    case 'homePlate': { const k = m * av('adj', 50000); return { d: `M0,0H${n(w - k)}L${n(w)},${n(h / 2)}L${n(w - k)},${n(h)}H0Z`, known: true }; }
    case 'chevron': { const k = m * av('adj', 50000); return { d: `M0,0H${n(w - k)}L${n(w)},${n(h / 2)}L${n(w - k)},${n(h)}H0L${n(k)},${n(h / 2)}Z`, known: true }; }
    case 'hexagon': { const k = m * av('adj', 25000); return { d: `M${n(k)},0H${n(w - k)}L${n(w)},${n(h / 2)}L${n(w - k)},${n(h)}H${n(k)}L0,${n(h / 2)}Z`, known: true }; }
    case 'rightArrow': {
      const head = m * av('adj2', 50000), t = (h * (1 - av('adj1', 50000))) / 2;
      return { d: `M0,${n(t)}H${n(w - head)}V0L${n(w)},${n(h / 2)}L${n(w - head)},${n(h)}V${n(h - t)}H0Z`, known: true };
    }
    case 'leftArrow': {
      const head = m * av('adj2', 50000), t = (h * (1 - av('adj1', 50000))) / 2;
      return { d: `M${n(w)},${n(t)}H${n(head)}V0L0,${n(h / 2)}L${n(head)},${n(h)}V${n(h - t)}H${n(w)}Z`, known: true };
    }
    case 'upArrow': {
      const head = m * av('adj2', 50000), t = (w * (1 - av('adj1', 50000))) / 2;
      return { d: `M${n(t)},${n(h)}V${n(head)}H0L${n(w / 2)},0L${n(w)},${n(head)}H${n(w - t)}V${n(h)}Z`, known: true };
    }
    case 'downArrow': {
      const head = m * av('adj2', 50000), t = (w * (1 - av('adj1', 50000))) / 2;
      return { d: `M${n(t)},0V${n(h - head)}H0L${n(w / 2)},${n(h)}L${n(w)},${n(h - head)}H${n(w - t)}V0Z`, known: true };
    }
    case 'star5': return { d: star(w, h, 5, adj.adj == null ? 0.38 : (2 * adj.adj) / 100000), known: true };
    case 'star4': return { d: star(w, h, 4, adj.adj == null ? 0.38 : (2 * adj.adj) / 100000), known: true };
    case 'plus': { const a = adj.adj == null ? w * 0.25 : (m * adj.adj) / 100000, b = adj.adj == null ? h * 0.25 : (m * adj.adj) / 100000; return { d: `M${n(a)},0H${n(w - a)}V${n(b)}H${n(w)}V${n(h - b)}H${n(w - a)}V${n(h)}H${n(a)}V${n(h - b)}H0V${n(b)}H${n(a)}Z`, known: true }; }
    case 'line': case 'straightConnector1': return { d: `M0,0L${n(w)},${n(h)}`, known: true, open: true };
    case 'bentConnector2': return { d: `M0,0H${n(w)}V${n(h)}`, known: true, open: true };
    case 'bentConnector3': return { d: `M0,0H${n(w / 2)}V${n(h)}H${n(w)}`, known: true, open: true };
    default: return { d: `M0,0H${n(w)}V${n(h)}H0Z`, known: false };
  }
}
