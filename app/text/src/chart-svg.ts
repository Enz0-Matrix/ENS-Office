// SPDX-License-Identifier: AGPL-3.0-or-later
// Диаграммы ENS-Text без интерфейса: данные и рисунок в SVG. Нужны и окну «Вставка → Диаграмма» (graphics.ts), и чтению docx (docx.ts).

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = 'font-family="Arial, Helvetica, sans-serif"';

export interface ChartData { labels: string[]; series: { name: string; values: number[] }[] }
const PALETTE = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47', '#264478', '#9E480E'];

export function chartSvg(kind: 'bar' | 'line' | 'pie', d: ChartData, title: string, W = 520, H = 300): string {
  const t = title.trim() ? `<text x="${W / 2}" y="20" text-anchor="middle" font-size="15" font-weight="bold" ${FONT}>${esc(title.trim())}</text>` : '';
  const top = title.trim() ? 34 : 12;
  if (kind === 'pie') {
    const s = d.series[0], total = s.values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = W * 0.36, cy = top + (H - top) / 2, r = Math.min(W * 0.3, (H - top) / 2 - 8);
    let a0 = -Math.PI / 2, parts = '', legend = '';
    s.values.forEach((v, i) => {
      const a1 = a0 + (Math.max(0, v) / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a: number) => `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
      parts += s.values.length === 1 ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${PALETTE[0]}"/>` : `<path d="M${cx},${cy} L${p(a0)} A${r},${r} 0 ${large} 1 ${p(a1)} Z" fill="${PALETTE[i % PALETTE.length]}" stroke="#fff" stroke-width="1.5"/>`;
      legend += `<rect x="${W * 0.7}" y="${top + 8 + i * 20}" width="12" height="12" fill="${PALETTE[i % PALETTE.length]}"/><text x="${W * 0.7 + 18}" y="${top + 18 + i * 20}" font-size="12" ${FONT}>${esc(d.labels[i])} — ${Math.round((v / total) * 100)}%</text>`;
      a0 = a1;
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${t}${parts}${legend}</svg>`;
  }
  const L = 52, R = d.series.length > 1 ? 130 : 16, B = 40, plotW = W - L - R, plotH = H - top - B;
  const all = d.series.flatMap((s) => s.values);
  const max = Math.max(0, ...all), min = Math.min(0, ...all);
  const step = niceStep((max - min) / 5 || 1);
  const hi = Math.ceil(max / step) * step, lo = Math.floor(min / step) * step;
  const y = (v: number) => top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  let grid = '';
  for (let v = lo; v <= hi + step / 2; v += step) grid += `<line x1="${L}" x2="${L + plotW}" y1="${y(v)}" y2="${y(v)}" stroke="#E0E0E0"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" ${FONT}>${fmt(v)}</text>`;
  const n = d.labels.length, band = plotW / n;
  let marks = '';
  if (kind === 'bar') {
    const bw = (band * 0.7) / d.series.length;
    d.series.forEach((s, k) => s.values.forEach((v, i) => {
      const x = L + i * band + band * 0.15 + k * bw;
      marks += `<rect x="${x}" y="${Math.min(y(v), y(0))}" width="${bw - 1}" height="${Math.abs(y(v) - y(0))}" fill="${PALETTE[k % PALETTE.length]}"/>`;
    }));
  } else {
    d.series.forEach((s, k) => {
      const pts = s.values.map((v, i) => `${L + i * band + band / 2},${y(v)}`);
      marks += `<polyline points="${pts.join(' ')}" fill="none" stroke="${PALETTE[k % PALETTE.length]}" stroke-width="2.5"/>` + pts.map((p) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="3.5" fill="${PALETTE[k % PALETTE.length]}"/>`).join('');
    });
  }
  const labels = d.labels.map((l, i) => `<text x="${L + i * band + band / 2}" y="${top + plotH + 16}" text-anchor="middle" font-size="11" ${FONT}>${esc(l.length > 14 ? l.slice(0, 13) + '…' : l)}</text>`).join('');
  const legend = d.series.length > 1 ? d.series.map((s, k) => `<rect x="${W - R + 10}" y="${top + 8 + k * 20}" width="12" height="12" fill="${PALETTE[k % PALETTE.length]}"/><text x="${W - R + 28}" y="${top + 18 + k * 20}" font-size="12" ${FONT}>${esc(s.name)}</text>`).join('') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${t}${grid}<line x1="${L}" x2="${L + plotW}" y1="${y(0)}" y2="${y(0)}" stroke="#808080"/>${marks}${labels}${legend}</svg>`;
}
function niceStep(raw: number): number { const p = 10 ** Math.floor(Math.log10(raw)); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString('ru-RU') : String(Math.round(v * 100) / 100).replace('.', ','));

/** Замещающий текст диаграммы: вид, заголовок и все данные строками — их видно в Word и программам чтения. */
export const chartAlt = (kind: string, title: string, d: ChartData) =>
  `Диаграмма (${{ bar: 'гистограмма', line: 'график', pie: 'круговая' }[kind]})${title ? `: ${title}` : ''}. ` +
  `${['', ...d.series.map((s) => s.name)].join('; ')}\n` + d.labels.map((l, i) => [l, ...d.series.map((s) => String(s.values[i]))].join('; ')).join('\n');

/** Данные диаграммы текстом (как в окне): первая строка названия рядов, дальше подпись и значения. */
export function chartToText(d: ChartData): string {
  return [['', ...d.series.map((s) => s.name)].join('; '), ...d.labels.map((l, i) => [l, ...d.series.map((s) => String(s.values[i]))].join('; '))].join('\n');
}
