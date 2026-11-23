// SPDX-License-Identifier: AGPL-3.0-or-later
// Диаграммы слайда в SVG по данным из кэша диаграммы PPTX (c:numCache/c:strCache): гистограмма, линейчатая,
// график, круговая и кольцевая. Правка данных — в следующих версиях (docs/09-ens-slides-plan.md, раздел 8.1).

import type { Chart } from './model';

export const CHART_COLORS = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47', '#264478', '#9E480E', '#636363', '#997300'];
const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

const fmt = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('ru-RU') : String(Math.round(v * 100) / 100).replace('.', ','));

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= v) return k * p;
  return 10 * p;
}

export function drawChart(c: Chart, w: number, h: number): SVGSVGElement {
  const root = el('svg', { class: 'chart', width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'font-family': 'Carlito, Arimo, sans-serif', 'font-size': 12 });
  if (c.bg !== null) root.append(el('rect', { width: w, height: h, fill: c.bg ?? '#FFFFFF' }));
  let top = 8;
  if (c.title) { root.append(el('text', { x: w / 2, y: 22, 'text-anchor': 'middle', 'font-size': 16, fill: '#404040' }, c.title)); top = 32; }
  const round = c.kind === 'pie' || c.kind === 'doughnut';
  const legendItems = round ? c.cats : c.series.map((s) => s.name);
  const legendH = c.legend === false ? 0 : Math.ceil(legendItems.length / 3) * 18 + 6;
  const area = c.plot ? { x: c.plot[0] * w, y: c.plot[1] * h, w: c.plot[2] * w, h: c.plot[3] * h } : { x: 8, y: top, w: w - 16, h: h - top - legendH - 4 };
  const color = (i: number, own?: string) => own ?? CHART_COLORS[i % CHART_COLORS.length];

  if (round) {
    const vals = c.series[0]?.values ?? [];
    const sum = vals.reduce((a, b) => a + Math.max(b, 0), 0) || 1;
    const r = Math.max(Math.min(area.w, area.h) / 2 - (c.plot ? 0 : 4), 4), cx = area.x + area.w / 2, cy = area.y + area.h / 2;
    const ri = c.kind === 'doughnut' ? r * ((c.hole ?? 50) / 100) : 0;
    const pts = c.series[0]?.points ?? [];
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (Math.max(v, 0) / sum) * Math.PI * 2;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rr: number, a: number) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      const d = ri
        ? `M${p(r, a0)}A${r},${r} 0 ${big} 1 ${p(r, a1)}L${p(ri, a1)}A${ri},${ri} 0 ${big} 0 ${p(ri, a0)}Z`
        : `M${cx},${cy}L${p(r, a0)}A${r},${r} 0 ${big} 1 ${p(r, a1)}Z`;
      root.append(el('path', { d: vals.length === 1 ? `M${cx - r},${cy}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0` : d, fill: pts[i] ?? color(i), stroke: '#fff', 'stroke-width': 1 }));
      if (c.labels !== false && v > 0) {
        const am = (a0 + a1) / 2, rr = ri ? (r + ri) / 2 : r * 0.65;
        root.append(el('text', { x: cx + rr * Math.cos(am), y: cy + rr * Math.sin(am) + 4, 'text-anchor': 'middle', fill: c.labelColor ?? '#fff', 'font-size': 11 }, fmt(v)));
      }
      a0 = a1;
    });
  } else {
    const all = c.series.flatMap((s) => s.values);
    const max = niceMax(Math.max(0, ...all)), min = Math.min(0, ...all);
    const axisW = 34, plot = { x: area.x + axisW, y: area.y + 4, w: area.w - axisW, h: area.h - 22 };
    const horizontal = c.kind === 'bar';
    const scale = (v: number) => ((v - min) / (max - min || 1));
    for (let k = 0; k <= 4; k++) {
      const v = min + ((max - min) * k) / 4;
      if (horizontal) {
        const x = plot.x + plot.w * (k / 4);
        root.append(el('line', { x1: x, y1: plot.y, x2: x, y2: plot.y + plot.h, stroke: '#d9d9d9' }));
        root.append(el('text', { x, y: plot.y + plot.h + 14, 'text-anchor': 'middle', fill: '#595959', 'font-size': 10 }, fmt(v)));
      } else {
        const y = plot.y + plot.h - plot.h * (k / 4);
        root.append(el('line', { x1: plot.x, y1: y, x2: plot.x + plot.w, y2: y, stroke: '#d9d9d9' }));
        root.append(el('text', { x: plot.x - 4, y: y + 4, 'text-anchor': 'end', fill: '#595959', 'font-size': 10 }, fmt(v)));
      }
    }
    const n = Math.max(c.cats.length, 1);
    const band = (horizontal ? plot.h : plot.w) / n;
    c.cats.forEach((cat, i) => {
      const mid = (horizontal ? plot.y : plot.x) + band * (i + 0.5);
      if (horizontal) root.append(el('text', { x: plot.x - 4, y: mid + 4, 'text-anchor': 'end', fill: '#595959', 'font-size': 10 }, cat));
      else root.append(el('text', { x: mid, y: plot.y + plot.h + 14, 'text-anchor': 'middle', fill: '#595959', 'font-size': 10 }, cat));
    });
    if (c.kind === 'line') {
      c.series.forEach((s, si) => {
        const pts = s.values.map((v, i) => `${plot.x + band * (i + 0.5)},${plot.y + plot.h - plot.h * scale(v)}`);
        root.append(el('polyline', { points: pts.join(' '), fill: 'none', stroke: color(si, s.color), 'stroke-width': 2.25 }));
        pts.forEach((p) => { const [x, y] = p.split(','); root.append(el('circle', { cx: x, cy: y, r: 3, fill: color(si, s.color) })); });
      });
    } else {
      const k = c.series.length || 1, gap = band * 0.3, bw = (band - gap) / k;
      c.series.forEach((s, si) => s.values.forEach((v, i) => {
        const len = (horizontal ? plot.w : plot.h) * (scale(v) - scale(0));
        const start = (horizontal ? plot.y : plot.x) + band * i + gap / 2 + bw * si;
        root.append(horizontal
          ? el('rect', { x: plot.x + plot.w * scale(0), y: start, width: Math.max(len, 0), height: bw, fill: color(si, s.color) })
          : el('rect', { x: start, y: plot.y + plot.h - plot.h * scale(0) - Math.max(len, 0), width: bw, height: Math.max(len, 0), fill: color(si, s.color) }));
      }));
    }
  }
  if (legendH) {
    const cols = Math.min(3, legendItems.length) || 1, cw = (w - 16) / cols;
    legendItems.forEach((name, i) => {
      const x = 8 + (i % cols) * cw + 6, y = h - legendH + Math.floor(i / cols) * 18 + 10;
      root.append(el('rect', { x, y: y - 8, width: 9, height: 9, fill: round ? (c.series[0]?.points?.[i] ?? color(i)) : color(i, c.series[i]?.color) }));
      root.append(el('text', { x: x + 13, y, fill: '#595959', 'font-size': 11 }, name));
    });
  }
  return root;
}
