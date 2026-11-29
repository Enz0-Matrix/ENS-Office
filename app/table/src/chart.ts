// Рисование диаграмм (столбцы, линии, круговая) на canvas по данным ячеек.

import type { Chart, Model } from './engine';

export interface ChartData { cats: string[]; names: string[]; series: number[][] }

/** Оформление диаграммы: цвета рядов (у круговой — долей), легенда (0 — снизу, 1 — справа, 2 — нет), подписи значений. */
export interface ChartLook { colors: string[]; legend: number; labels: boolean }
/** Настройки осей и линий (поля как у Chart). */
export interface ChartAxes { x_title?: string; y_title?: string; y_min?: number | null; y_max?: number | null; no_grid?: boolean; no_markers?: boolean; smooth?: boolean; thick?: boolean }
export interface ChartTemplate extends ChartLook { name: string }

/** Встроенные шаблоны; свои пользователь сохраняет в настройках. */
export const CHART_TEMPLATES: ChartTemplate[] = [
  { name: 'Классика', colors: ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e'], legend: 0, labels: false },
  { name: 'Мягкая', colors: ['#8faadc', '#f4b183', '#c9c9c9', '#ffd966', '#9dc3e6', '#a9d18e', '#b4a7d6', '#e6b8b7'], legend: 0, labels: false },
  { name: 'Контраст', colors: ['#c00000', '#0070c0', '#00b050', '#ffc000', '#7030a0', '#000000', '#ff6600', '#00b0f0'], legend: 1, labels: true },
  { name: 'Зелёная гамма', colors: ['#1e5e3b', '#2e8b57', '#6bbf8a', '#a8dcb9', '#d5efdd', '#8a9a5b', '#4f7942', '#c5e1a5'], legend: 0, labels: false },
  { name: 'Синяя гамма', colors: ['#0b2a5b', '#1f4e9c', '#4472c4', '#7fa1dd', '#b4c7e7', '#2f5597', '#8faadc', '#d9e2f3'], legend: 0, labels: false },
  { name: 'Строгая (ч/б)', colors: ['#222222', '#666666', '#999999', '#bbbbbb', '#dddddd', '#444444', '#808080', '#aaaaaa'], legend: 1, labels: true },
];

export const CHART_COLORS = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e'];

/** «A1:C5» или «Лист!A1:C5» → [строка1, столбец1, строка2, столбец2] или null. */
export function parseRange(range: string): [number, number, number, number] | null {
  const m = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(range.slice(range.lastIndexOf('!') + 1).trim().toUpperCase());
  if (!m) return null;
  const col = (s: string) => s.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const [r1, r2, c1, c2] = [Number(m[2]), Number(m[4]), col(m[1]), col(m[3])];
  return r2 > r1 && c2 > c1 ? [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)] : null;
}

/** Названия видов диаграммы (номер = `Chart::kind` движка; последний допустимый — `CHART_MAX_KIND`). */
export const CHART_NAMES = ['Гистограмма', 'График', 'Круговая', 'Гистограмма с накоплением', 'Линейчатая', 'С областями', 'Кольцевая', 'Линейчатая с накоплением'];

/** Группы галереи «Диаграммы»: название и виды. */
export const CHART_GALLERY: { title: string; kinds: number[] }[] = [
  { title: 'Гистограмма', kinds: [0, 3] },
  { title: 'Линейчатая', kinds: [4, 7] },
  { title: 'График и области', kinds: [1, 5] },
  { title: 'Круговая', kinds: [2, 6] },
];

/** Значок вида диаграммы для галереи: SVG 30×24 (цвета как в классическом шаблоне). */
export function chartIconSvg(kind: number): string {
  const [a, b, c] = ['#4472c4', '#ed7d31', '#a5a5a5'];
  const wrap = (body: string) => `<svg width="30" height="24" viewBox="0 0 30 24">${body}</svg>`;
  const axes = '<path d="M3 2V21H28" fill="none" stroke="#888" stroke-width="1"/>';
  switch (kind) {
    case 0: return wrap(`${axes}<rect x="6" y="11" width="4" height="10" fill="${a}"/><rect x="10" y="7" width="4" height="14" fill="${b}"/><rect x="17" y="13" width="4" height="8" fill="${a}"/><rect x="21" y="5" width="4" height="16" fill="${b}"/>`);
    case 3: return wrap(`${axes}<rect x="6" y="12" width="7" height="9" fill="${a}"/><rect x="6" y="6" width="7" height="6" fill="${b}"/><rect x="17" y="9" width="7" height="12" fill="${a}"/><rect x="17" y="3" width="7" height="6" fill="${b}"/>`);
    case 4: return wrap(`${axes}<rect x="4" y="5" width="14" height="4" fill="${a}"/><rect x="4" y="9" width="20" height="4" fill="${b}"/><rect x="4" y="15" width="9" height="4" fill="${a}"/>`);
    case 7: return wrap(`${axes}<rect x="4" y="4" width="10" height="6" fill="${a}"/><rect x="14" y="4" width="8" height="6" fill="${b}"/><rect x="4" y="13" width="14" height="6" fill="${a}"/><rect x="18" y="13" width="6" height="6" fill="${b}"/>`);
    case 1: return wrap(`${axes}<polyline points="5,17 11,9 17,14 26,4" fill="none" stroke="${a}" stroke-width="2"/><polyline points="5,20 11,15 17,18 26,11" fill="none" stroke="${b}" stroke-width="2"/>`);
    case 5: return wrap(`${axes}<polygon points="4,21 4,13 11,7 18,12 27,4 27,21" fill="${a}" opacity=".85"/><polygon points="4,21 4,18 11,14 18,17 27,12 27,21" fill="${c}" opacity=".85"/>`);
    case 2: return wrap(`<circle cx="15" cy="12" r="10" fill="${b}"/><path d="M15 12 V2 A10 10 0 0 1 24.5 15 Z" fill="${a}"/><path d="M15 12 L24.5 15 A10 10 0 0 1 11 21.5 Z" fill="${c}"/>`);
    default: return wrap(`<circle cx="15" cy="12" r="10" fill="${b}"/><path d="M15 12 V2 A10 10 0 0 1 24.5 15 Z" fill="${a}"/><path d="M15 12 L24.5 15 A10 10 0 0 1 11 21.5 Z" fill="${c}"/><circle cx="15" cy="12" r="5" fill="#fff"/>`);
  }
}

/** Круглые деления шкалы: [минимум, максимум, шаг]. */
function niceScale(min: number, max: number): [number, number, number] {
  if (min === max) { max = min + 1; }
  const raw = (max - min) / 5, pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((k) => k * pow >= raw) ?? 10) * pow;
  return [Math.floor(min / step) * step, Math.ceil(max / step) * step, step];
}

const fmt = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toPrecision(3)}M` : String(+n.toPrecision(6))).replace('.', ',');

/** Круговая и кольцевая: один ряд, подписи легенды — категории. */
export const isPieKind = (kind: number): boolean => kind === 2 || kind === 6;

export function drawChart(ctx: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number },
  kind: number, title: string, d: ChartData, look: Partial<ChartLook> & ChartAxes = {}, textColor = '#333'): void {
  const color = (i: number) => look.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length];
  const legendPos = look.legend ?? 0, labels = !!look.labels;
  ctx.save();
  ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
  ctx.fillStyle = '#fff'; ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = '#c8c8c8'; ctx.lineWidth = 1; ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  ctx.fillStyle = textColor; ctx.textBaseline = 'middle';
  let top = r.y + 8;
  if (title) {
    ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(title, r.x + r.w / 2, r.y + 16, r.w - 16);
    top = r.y + 32;
  }
  // Легенда: снизу, справа или без неё; ряды (для круговой — категории).
  const legend = isPieKind(kind) ? d.cats : d.names;
  ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
  const legendRows: [string, number, number, number][] = [];
  let right = r.x + r.w, bottom = r.y + r.h - 8, extra = 0;
  if (legendPos === 1) {
    const wMax = Math.min(r.w * 0.35, Math.max(0, ...legend.map((t) => ctx.measureText(t).width)) + 26);
    legend.forEach((name, i) => legendRows.push([name, i, r.x + r.w - wMax - 4, top + 8 + i * 17]));
    right = r.x + r.w - wMax - 10;
  } else if (legendPos === 0) {
    let lx = r.x + 10, ly = r.y + r.h - 12;
    for (const [i, name] of legend.entries()) {
      const w = ctx.measureText(name).width + 24;
      if (lx + w > r.x + r.w - 6 && lx > r.x + 10) { lx = r.x + 10; ly += 16; }
      legendRows.push([name, i, lx, ly]);
      lx += w;
    }
    extra = ly - (r.y + r.h - 12);
    bottom = r.y + r.h - 28 - extra;
  }
  for (const [name, i, x, y] of legendRows) {
    const yy = legendPos === 0 ? y - extra : y;
    ctx.fillStyle = color(i); ctx.fillRect(x, yy - 5, 10, 10);
    ctx.fillStyle = textColor; ctx.fillText(name, x + 14, yy, Math.max(20, r.x + r.w - x - 18));
  }
  const n = d.cats.length;
  if (isPieKind(kind)) {
    const vals = (d.series[0] ?? []).map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const cx = (r.x + right) / 2, cy = (top + bottom) / 2, rad = Math.max(10, Math.min((right - r.x) / 2 - 20, (bottom - top) / 2 - 4));
    if (total > 0) {
      let a = -Math.PI / 2;
      vals.forEach((v, i) => {
        const da = (v / total) * Math.PI * 2;
        ctx.fillStyle = color(i);
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, rad, a, a + da); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.stroke();
        if (labels && v / total > 0.04) {
          ctx.fillStyle = '#fff'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
          const at = kind === 6 ? 0.75 : 0.65;
          ctx.fillText(`${Math.round((v / total) * 100)}%`, cx + Math.cos(a + da / 2) * rad * at, cy + Math.sin(a + da / 2) * rad * at);
        }
        a += da;
      });
      if (kind === 6) {
        // Кольцевая: «дырка» заливается фоном диаграммы.
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
    return;
  }
  const stacked = kind === 3 || kind === 7, horizontal = kind === 4 || kind === 7;
  // С накоплением шкала строится по суммам положительных и отрицательных значений в каждой категории.
  const all = stacked
    ? d.cats.flatMap((_, i) => [d.series.reduce((a, v) => a + Math.max(0, v[i] || 0), 0), d.series.reduce((a, v) => a + Math.min(0, v[i] || 0), 0)])
    : d.series.flat().filter(Number.isFinite);
  let [lo, hi, step] = niceScale(Math.min(0, ...all, 0), Math.max(0, ...all, 0));
  if (look.y_min != null || look.y_max != null) {
    lo = look.y_min ?? Math.min(lo, look.y_max! - 1);
    hi = look.y_max ?? Math.max(hi, lo + 1);
    if (hi <= lo) hi = lo + 1;
    step = niceScale(lo, hi)[2];
  }
  if (horizontal) {
    drawHorizontalBars(ctx, r, { top, bottom, right }, d, { lo, hi, step, stacked }, look, color, textColor);
    ctx.restore();
    return;
  }
  ctx.font = '11px sans-serif';
  const labelW = Math.max(...[lo, hi].map((v) => ctx.measureText(fmt(v)).width)) + 8;
  const yTitle = look.y_title ? 16 : 0, xTitle = look.x_title ? 16 : 0;
  const px0 = r.x + labelW + 8 + yTitle, px1 = right - 12, py0 = top + 4, py1 = bottom - 18 - xTitle;
  const yOf = (v: number) => py1 - ((v - lo) / (hi - lo)) * (py1 - py0);
  ctx.textAlign = 'right';
  for (let v = lo; v <= hi + step / 2; v += step) {
    const y = Math.round(yOf(v)) + 0.5;
    if (!look.no_grid) { ctx.strokeStyle = '#e3e3e3'; ctx.beginPath(); ctx.moveTo(px0, y); ctx.lineTo(px1, y); ctx.stroke(); }
    ctx.fillStyle = textColor; ctx.fillText(fmt(v), px0 - 6, y);
  }
  ctx.fillStyle = textColor; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
  if (look.x_title) ctx.fillText(look.x_title, (px0 + px1) / 2, py1 + 14 + 14, px1 - px0);
  if (look.y_title) { ctx.save(); ctx.translate(r.x + 12, (py0 + py1) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(look.y_title, 0, 0, py1 - py0); ctx.restore(); }
  const slot = (px1 - px0) / Math.max(1, n);
  ctx.textAlign = 'center';
  d.cats.forEach((c, i) => { ctx.fillStyle = textColor; ctx.fillText(c, px0 + slot * (i + 0.5), py1 + 12, slot - 2); });
  const zero = yOf(0);
  if (stacked) {
    const bw = Math.min(60, slot * 0.7);
    d.cats.forEach((_, i) => {
      let pos = 0, neg = 0;
      d.series.forEach((vals, sIdx) => {
        const v = vals[i];
        if (!Number.isFinite(v) || v === 0) return;
        const from = v > 0 ? pos : neg, to = from + v;
        if (v > 0) pos = to; else neg = to;
        const x = px0 + slot * (i + 0.5) - bw / 2, y1 = yOf(from), y2 = yOf(to);
        ctx.fillStyle = color(sIdx); ctx.fillRect(x, Math.min(y1, y2), bw, Math.abs(y1 - y2));
        if (labels && Math.abs(y1 - y2) > 12) { ctx.fillStyle = '#fff'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(fmt(v), x + bw / 2, (y1 + y2) / 2); }
      });
    });
  } else if (kind === 0) {
    const k = Math.max(1, d.series.length), bw = Math.min(40, (slot * 0.7) / k);
    d.series.forEach((vals, s) => {
      ctx.fillStyle = color(s);
      vals.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const x = px0 + slot * (i + 0.5) - (bw * k) / 2 + bw * s, y = yOf(v);
        ctx.fillRect(x, Math.min(y, zero), bw - 1, Math.abs(zero - y));
        if (labels) { ctx.fillStyle = textColor; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(fmt(v), x + bw / 2, v >= 0 ? y - 7 : y + 8); ctx.fillStyle = color(s); }
      });
    });
  } else {
    d.series.forEach((vals, s) => {
      const col = color(s);
      if (kind === 5) {
        // Область: заливка от линии до нуля; ряды рисуются по порядку, поздние поверх ранних (как в Excel).
        ctx.fillStyle = col; ctx.globalAlpha = 0.85; ctx.beginPath();
        let first = -1, last = -1;
        vals.forEach((v, i) => { if (Number.isFinite(v)) { if (first < 0) first = i; last = i; } });
        if (first >= 0) {
          for (let i = first; i <= last; i++) { const x = px0 + slot * (i + 0.5), y = yOf(Number.isFinite(vals[i]) ? vals[i] : 0); if (i === first) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
          ctx.lineTo(px0 + slot * (last + 0.5), zero); ctx.lineTo(px0 + slot * (first + 0.5), zero); ctx.closePath(); ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (labels) vals.forEach((v, i) => { if (Number.isFinite(v)) { ctx.fillStyle = textColor; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(fmt(v), px0 + slot * (i + 0.5), yOf(v) - 8); } });
        return;
      }
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = look.thick ? 4 : 2; ctx.beginPath();
      const pts = vals.map((v, i) => (Number.isFinite(v) ? [px0 + slot * (i + 0.5), yOf(v)] as const : null));
      let prev: readonly [number, number] | null = null;
      for (const pt of pts) {
        if (!pt) { prev = null; continue; }
        if (!prev) ctx.moveTo(pt[0], pt[1]);
        else if (look.smooth) { const mx = (prev[0] + pt[0]) / 2; ctx.bezierCurveTo(mx, prev[1], mx, pt[1], pt[0], pt[1]); }
        else ctx.lineTo(pt[0], pt[1]);
        prev = pt;
      }
      ctx.stroke(); ctx.lineWidth = 1;
      vals.forEach((v, i) => {
        const pt = pts[i];
        if (!pt) return;
        if (!look.no_markers) { ctx.beginPath(); ctx.arc(pt[0], pt[1], look.thick ? 4 : 3, 0, Math.PI * 2); ctx.fill(); }
        if (labels) { ctx.fillStyle = textColor; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(fmt(v), pt[0], pt[1] - 9); ctx.fillStyle = col; }
      });
    });
  }
  ctx.strokeStyle = '#888'; ctx.beginPath(); ctx.moveTo(px0, Math.round(zero) + 0.5); ctx.lineTo(px1, Math.round(zero) + 0.5); ctx.stroke();
  ctx.restore();
}

/** Линейчатая (горизонтальные столбцы), обычная и с накоплением: категории слева, значения снизу. */
function drawHorizontalBars(ctx: CanvasRenderingContext2D, r: { x: number; y: number; w: number; h: number },
  area: { top: number; bottom: number; right: number }, d: ChartData, sc: { lo: number; hi: number; step: number; stacked: boolean },
  look: Partial<ChartLook> & ChartAxes, color: (i: number) => string, textColor: string): void {
  const { lo, hi, step, stacked } = sc, labels = !!look.labels;
  ctx.font = '11px sans-serif';
  const catW = Math.min(r.w * 0.3, Math.max(0, ...d.cats.map((c) => ctx.measureText(c).width)) + 8);
  const yTitle = look.x_title ? 16 : 0, xTitle = look.y_title ? 16 : 0;
  const px0 = r.x + catW + 8 + yTitle, px1 = area.right - 14, py0 = area.top + 4, py1 = area.bottom - 18 - xTitle;
  const xOf = (v: number) => px0 + ((v - lo) / (hi - lo)) * (px1 - px0);
  ctx.textAlign = 'center';
  for (let v = lo; v <= hi + step / 2; v += step) {
    const x = Math.round(xOf(v)) + 0.5;
    if (!look.no_grid) { ctx.strokeStyle = '#e3e3e3'; ctx.beginPath(); ctx.moveTo(x, py0); ctx.lineTo(x, py1); ctx.stroke(); }
    ctx.fillStyle = textColor; ctx.fillText(fmt(v), x, py1 + 12);
  }
  if (look.y_title) ctx.fillText(look.y_title, (px0 + px1) / 2, py1 + 14 + 14, px1 - px0);
  if (look.x_title) { ctx.save(); ctx.translate(r.x + 12, (py0 + py1) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(look.x_title, 0, 0, py1 - py0); ctx.restore(); }
  const n = Math.max(1, d.cats.length), slot = (py1 - py0) / n;
  ctx.textAlign = 'right';
  // Как в Excel, первая категория — снизу (после «сохранить → открыть» вид не меняется).
  const rowOf = (i: number) => py0 + slot * (n - 1 - i + 0.5);
  d.cats.forEach((c, i) => { ctx.fillStyle = textColor; ctx.fillText(c, px0 - 6, rowOf(i), catW); });
  const zero = xOf(0);
  if (stacked) {
    const bh = Math.min(40, slot * 0.7);
    d.cats.forEach((_, i) => {
      let pos = 0, neg = 0;
      d.series.forEach((vals, sIdx) => {
        const v = vals[i];
        if (!Number.isFinite(v) || v === 0) return;
        const from = v > 0 ? pos : neg, to = from + v;
        if (v > 0) pos = to; else neg = to;
        const y = rowOf(i) - bh / 2, x1 = xOf(from), x2 = xOf(to);
        ctx.fillStyle = color(sIdx); ctx.fillRect(Math.min(x1, x2), y, Math.abs(x1 - x2), bh);
        if (labels && Math.abs(x1 - x2) > 24) { ctx.fillStyle = '#fff'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(fmt(v), (x1 + x2) / 2, y + bh / 2); }
      });
    });
  } else {
    const k = Math.max(1, d.series.length), bh = Math.min(30, (slot * 0.7) / k);
    d.series.forEach((vals, sIdx) => {
      vals.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const y = rowOf(i) - (bh * k) / 2 + bh * sIdx, x = xOf(v);
        ctx.fillStyle = color(sIdx); ctx.fillRect(Math.min(x, zero), y, Math.abs(x - zero), bh - 1);
        if (labels) { ctx.fillStyle = textColor; ctx.font = '10px sans-serif'; ctx.textAlign = v >= 0 ? 'left' : 'right'; ctx.fillText(fmt(v), v >= 0 ? x + 4 : x - 4, y + bh / 2); }
      });
    });
  }
  ctx.strokeStyle = '#888'; ctx.beginPath(); ctx.moveTo(Math.round(zero) + 0.5, py0); ctx.lineTo(Math.round(zero) + 0.5, py1); ctx.stroke();
}

/** Данные диаграммы из ячеек её диапазона (первая строка — имена рядов, первый столбец — подписи). */
export function readChartData(m: Model, sheet: number, c: Chart): ChartData {
  const empty: ChartData = { cats: [], names: [], series: [] };
  // Данные могут лежать на другом листе: «Свод1!A3:C6».
  const bang = c.range.lastIndexOf('!');
  const rg = parseRange(c.range);
  if (!rg) return empty;
  if (bang >= 0) {
    const name = c.range.slice(0, bang).replace(/^'|'$/g, '');
    const idx = m.getWorksheetsProperties().findIndex((p) => p.name === name);
    if (idx < 0) return empty;
    sheet = idx;
  }
  const [r1, c1, r2, c2] = rg;
  const cats: string[] = [];
  for (let r = r1 + 1; r <= r2; r++) cats.push(m.getFormattedCellValue(sheet, r, c1));
  const names: string[] = [], series: number[][] = [];
  const cols = isPieKind(c.kind) ? 1 : c2 - c1;
  for (let k = 1; k <= cols; k++) {
    names.push(m.getFormattedCellValue(sheet, r1, c1 + k));
    series.push(Array.from(m.getRangeNumbers(sheet, r1 + 1, c1 + k, r2, c1 + k)));
  }
  return { cats, names, series };
}
