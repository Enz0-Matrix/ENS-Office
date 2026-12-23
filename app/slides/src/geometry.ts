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

/** Путь SVG фигуры; known=false — фигура незнакома (нарисован прямоугольник). */
export function shapePath(geom: string | undefined, w: number, h: number): { d: string; known: boolean; open?: boolean } {
  const m = Math.min(w, h);
  switch (geom ?? 'rect') {
    case 'rect': case 'flowChartProcess': return { d: `M0,0H${n(w)}V${n(h)}H0Z`, known: true };
    case 'roundRect': case 'flowChartAlternateProcess': {
      const r = m * 0.16667;
      return { d: `M${n(r)},0H${n(w - r)}A${n(r)},${n(r)} 0 0 1 ${n(w)},${n(r)}V${n(h - r)}A${n(r)},${n(r)} 0 0 1 ${n(w - r)},${n(h)}H${n(r)}A${n(r)},${n(r)} 0 0 1 0,${n(h - r)}V${n(r)}A${n(r)},${n(r)} 0 0 1 ${n(r)},0Z`, known: true };
    }
    case 'ellipse': case 'flowChartConnector':
      return { d: `M0,${n(h / 2)}A${n(w / 2)},${n(h / 2)} 0 1 0 ${n(w)},${n(h / 2)}A${n(w / 2)},${n(h / 2)} 0 1 0 0,${n(h / 2)}Z`, known: true };
    case 'triangle': return { d: `M${n(w / 2)},0L${n(w)},${n(h)}H0Z`, known: true };
    case 'rtTriangle': return { d: `M0,0L${n(w)},${n(h)}H0Z`, known: true };
    case 'diamond': case 'flowChartDecision': return { d: `M${n(w / 2)},0L${n(w)},${n(h / 2)}L${n(w / 2)},${n(h)}L0,${n(h / 2)}Z`, known: true };
    case 'parallelogram': { const k = m * 0.25; return { d: `M${n(k)},0H${n(w)}L${n(w - k)},${n(h)}H0Z`, known: true }; }
    case 'trapezoid': { const k = m * 0.25; return { d: `M${n(k)},0H${n(w - k)}L${n(w)},${n(h)}H0Z`, known: true }; }
    // «pentagon» в PowerPoint — правильный пятиугольник, стрелка-пятиугольник называется «homePlate».
    case 'pentagon': return { d: `M${n(w / 2)},0L${n(w)},${n(h * 0.382)}L${n(w * 0.809)},${n(h)}H${n(w * 0.191)}L0,${n(h * 0.382)}Z`, known: true };
    case 'heart': {
      const x = (v: number) => n(w * v), y = (v: number) => n(h * v);
      return { d: `M${x(0.5)},${y(0.25)}C${x(0.6)},${y(-0.08)} ${x(1.06)},${y(-0.02)} ${x(1)},${y(0.35)}C${x(0.96)},${y(0.62)} ${x(0.66)},${y(0.82)} ${x(0.5)},${y(1)}C${x(0.34)},${y(0.82)} ${x(0.04)},${y(0.62)} ${x(0)},${y(0.35)}C${x(-0.06)},${y(-0.02)} ${x(0.4)},${y(-0.08)} ${x(0.5)},${y(0.25)}Z`, known: true };
    }
    case 'homePlate': { const k = m * 0.5; return { d: `M0,0H${n(w - k)}L${n(w)},${n(h / 2)}L${n(w - k)},${n(h)}H0Z`, known: true }; }
    case 'chevron': { const k = m * 0.5; return { d: `M0,0H${n(w - k)}L${n(w)},${n(h / 2)}L${n(w - k)},${n(h)}H0L${n(k)},${n(h / 2)}Z`, known: true }; }
    case 'hexagon': { const k = m * 0.25; return { d: `M${n(k)},0H${n(w - k)}L${n(w)},${n(h / 2)}L${n(w - k)},${n(h)}H${n(k)}L0,${n(h / 2)}Z`, known: true }; }
    case 'rightArrow': {
      const head = m * 0.5, t = h * 0.25;
      return { d: `M0,${n(t)}H${n(w - head)}V0L${n(w)},${n(h / 2)}L${n(w - head)},${n(h)}V${n(h - t)}H0Z`, known: true };
    }
    case 'leftArrow': {
      const head = m * 0.5, t = h * 0.25;
      return { d: `M${n(w)},${n(t)}H${n(head)}V0L0,${n(h / 2)}L${n(head)},${n(h)}V${n(h - t)}H${n(w)}Z`, known: true };
    }
    case 'upArrow': {
      const head = m * 0.5, t = w * 0.25;
      return { d: `M${n(t)},${n(h)}V${n(head)}H0L${n(w / 2)},0L${n(w)},${n(head)}H${n(w - t)}V${n(h)}Z`, known: true };
    }
    case 'downArrow': {
      const head = m * 0.5, t = w * 0.25;
      return { d: `M${n(t)},0V${n(h - head)}H0L${n(w / 2)},${n(h)}L${n(w)},${n(h - head)}H${n(w - t)}V0Z`, known: true };
    }
    case 'star5': return { d: star(w, h, 5, 0.38), known: true };
    case 'star4': return { d: star(w, h, 4, 0.38), known: true };
    case 'plus': { const a = w * 0.25, b = h * 0.25; return { d: `M${n(a)},0H${n(w - a)}V${n(b)}H${n(w)}V${n(h - b)}H${n(w - a)}V${n(h)}H${n(a)}V${n(h - b)}H0V${n(b)}H${n(a)}Z`, known: true }; }
    case 'line': case 'straightConnector1': return { d: `M0,0L${n(w)},${n(h)}`, known: true, open: true };
    case 'bentConnector2': return { d: `M0,0H${n(w)}V${n(h)}`, known: true, open: true };
    case 'bentConnector3': return { d: `M0,0H${n(w / 2)}V${n(h)}H${n(w)}`, known: true, open: true };
    default: return { d: `M0,0H${n(w)}V${n(h)}H0Z`, known: false };
  }
}
