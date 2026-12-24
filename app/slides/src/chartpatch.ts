// SPDX-License-Identifier: AGPL-3.0-or-later
// Правка диаграммы из файла без потери оформления: новые данные, названия и изменённые цвета вписываются в исходный XML.
// Что так выразить нельзя (сменили вид, многоуровневые категории, рисунок в заливке), пишется своей разметкой (упрощённо).

import { chartSig, colName, SHEET } from './chartbook';
import type { Chart } from './model';

const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const kids = (e: Element | undefined, name?: string): Element[] => (e ? [...e.children].filter((c) => !name || c.localName === name) : []);
const kid = (e: Element | undefined, name: string): Element | undefined => kids(e, name)[0];

/** Порядок детей c:ser по схеме (общий для гистограмм, графиков и круговых). */
const SER = ['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'marker', 'pictureOptions', 'explosion', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'val', 'smooth', 'shape', 'extLst'];

export function patchChartXml(c: Chart): string | null {
  if (!c.src) return null;
  const was = JSON.parse(c.src.sig) as Chart;
  const bars = (k: string) => k === 'bar' || k === 'col';
  if (was.kind !== c.kind && !(bars(was.kind) && bars(c.kind))) return null;
  if (/\br:(embed|link)=/.test(c.src.xml)) return null;
  const d = new DOMParser().parseFromString(c.src.xml, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) return null;
  const make = (ns: string, name: string, val?: string | number, parent?: Element) => {
    const e = d.createElementNS(ns, `${ns === C ? 'c' : 'a'}:${name}`);
    if (val != null) e.setAttribute('val', String(val));
    parent?.append(e);
    return e;
  };
  const chart = d.getElementsByTagNameNS(C, 'chart')[0];
  const plot = d.getElementsByTagNameNS(C, 'plotArea')[0];
  const node = kids(plot).find((e) => /^(bar|bar3D|line|line3D|pie|pie3D|doughnut)Chart$/.test(e.localName));
  if (!chart || !node || !c.series.length) return null;
  const barDir = kid(node, 'barDir');
  if (barDir && bars(c.kind)) barDir.setAttribute('val', c.kind === 'bar' ? 'bar' : 'col');

  // ---------- ряды ----------
  const sers = kids(node, 'ser');
  if (!sers.length) return null;
  while (sers.length > c.series.length) sers.pop()!.remove();
  while (sers.length < c.series.length) {
    const extra = sers.at(-1)!.cloneNode(true) as Element;
    for (const e of [...kids(extra, 'spPr'), ...kids(extra, 'dPt')]) e.remove();
    sers.at(-1)!.after(extra);
    sers.push(extra);
  }
  const place = (ser: Element, e: Element) => {
    const rank = SER.indexOf(e.localName);
    const next = kids(ser).find((x) => SER.indexOf(x.localName) > rank);
    ser.insertBefore(e, next ?? null);
  };
  const paint = (holder: Element, color: string) => {
    const fill = make(A, 'solidFill');
    const clr = make(A, 'srgbClr', color.slice(1, 7).toUpperCase(), fill);
    if (color.length === 9) make(A, 'alpha', Math.round((parseInt(color.slice(7), 16) / 255) * 100000), clr);
    let sp = kid(holder, 'spPr');
    if (!sp) {
      sp = make(C, 'spPr');
      if (holder.localName === 'ser') place(holder, sp);
      else holder.insertBefore(sp, kid(holder, 'extLst') ?? null);
    }
    const old = kids(sp).find((e) => /^(noFill|solidFill|gradFill|pattFill)$/.test(e.localName));
    if (old) old.replaceWith(fill);
    else sp.insertBefore(fill, kids(sp).find((e) => e.localName !== 'xfrm' && !/Geom$/.test(e.localName)) ?? null);
    // У графика цвет ряда — это цвет линии.
    if (c.kind === 'line' && holder.localName === 'ser') {
      const lf = kid(kid(sp, 'ln'), 'solidFill');
      if (lf) lf.replaceWith(fill.cloneNode(true));
    }
  };
  /** Вписать точки в c:tx, c:cat или c:val; false — вид ссылки не поддерживается. */
  const data = (holder: Element | undefined, values: (string | number)[], ref: string): boolean => {
    if (!holder) return false;
    const by = kids(holder).find((e) => /^(strRef|numRef|strLit|numLit|v)$/.test(e.localName));
    if (!by) return false;
    if (by.localName === 'v') { by.textContent = String(values[0] ?? ''); return true; }
    let cache = by;
    if (by.localName.endsWith('Ref')) {
      const f = kid(by, 'f');
      if (f) f.textContent = `${SHEET}!${ref}`;
      const name = by.localName === 'numRef' ? 'numCache' : 'strCache';
      cache = kid(by, name) ?? make(C, name, undefined, by);
    }
    for (const p of [...kids(cache, 'pt'), ...kids(cache, 'ptCount'), ...kids(cache, 'extLst')]) p.remove();
    make(C, 'ptCount', values.length, cache);
    values.forEach((v, i) => {
      const pt = make(C, 'pt', undefined, cache);
      pt.setAttribute('idx', String(i));
      make(C, 'v', undefined, pt).textContent = String(v);
    });
    return true;
  };
  for (const [i, ser] of sers.entries()) {
    const s = c.series[i], old = was.series[i], col = colName(i + 1), last = c.cats.length + 1;
    kid(ser, 'idx')?.setAttribute('val', String(i));
    kid(ser, 'order')?.setAttribute('val', String(i));
    const tx = kid(ser, 'tx');
    if (tx && !data(tx, [s.name], `$${col}$1`)) return null;
    const cat = kid(ser, 'cat');
    if (cat && !data(cat, c.cats, `$A$2:$A$${last}`)) return null;
    if (!data(kid(ser, 'val'), c.cats.map((_, k) => s.values[k] ?? 0), `$${col}$2:$${col}$${last}`)) return null;
    if (s.color && s.color !== old?.color) paint(ser, s.color);
    for (const dp of kids(ser, 'dPt')) if (Number(kid(dp, 'idx')?.getAttribute('val')) >= c.cats.length) dp.remove();
    (s.points ?? []).forEach((color, k) => {
      if (!color || color === old?.points?.[k]) return;
      let dp = kids(ser, 'dPt').find((x) => Number(kid(x, 'idx')?.getAttribute('val')) === k);
      if (!dp) { dp = make(C, 'dPt'); make(C, 'idx', k, dp); make(C, 'bubble3D', 0, dp); place(ser, dp); }
      paint(dp, color);
    });
  }

  // ---------- название, легенда, подписи ----------
  if ((c.title ?? '') !== (was.title ?? '')) {
    let title = kid(chart, 'title');
    let deleted = kid(chart, 'autoTitleDeleted');
    if (!deleted) { deleted = make(C, 'autoTitleDeleted'); chart.insertBefore(deleted, title ? title.nextSibling : chart.firstChild); }
    deleted.setAttribute('val', c.title ? '0' : '1');
    if (!c.title) title?.remove();
    else {
      const texts = title ? [...title.getElementsByTagNameNS(A, 't')] : [];
      if (texts.length) {
        texts[0].textContent = c.title;
        for (const t of texts.slice(1)) t.parentElement?.remove();
      } else {
        title?.remove();
        title = make(C, 'title');
        const rich = make(C, 'rich', undefined, make(C, 'tx', undefined, title));
        make(A, 'bodyPr', undefined, rich);
        make(A, 'lstStyle', undefined, rich);
        make(A, 't', undefined, make(A, 'r', undefined, make(A, 'p', undefined, rich))).textContent = c.title;
        make(C, 'overlay', 0, title);
        chart.insertBefore(title, chart.firstChild);
      }
    }
  }
  if ((c.legend !== false) !== (was.legend !== false)) {
    kid(chart, 'legend')?.remove();
    if (c.legend !== false) {
      const legend = make(C, 'legend');
      make(C, 'legendPos', 'b', legend);
      make(C, 'overlay', 0, legend);
      plot.after(legend);
    }
  }
  if (!!c.labels !== !!was.labels) {
    for (const e of [...node.getElementsByTagNameNS(C, 'showVal')]) e.setAttribute('val', c.labels ? '1' : '0');
    if (c.labels && !kid(node, 'dLbls')) {
      const dl = make(C, 'dLbls');
      for (const [n, v] of [['showLegendKey', 0], ['showVal', 1], ['showCatName', 0], ['showSerName', 0], ['showPercent', 0], ['showBubbleSize', 0]] as const) make(C, n, v, dl);
      sers.at(-1)!.after(dl);
    }
  }

  // ---------- связь с книгой ----------
  for (const e of [...d.getElementsByTagNameNS(C, 'userShapes')]) e.remove();
  let ext = d.getElementsByTagNameNS(C, 'externalData')[0];
  if (!ext) {
    ext = make(C, 'externalData');
    make(C, 'autoUpdate', 0, ext);
    d.documentElement.insertBefore(ext, kid(d.documentElement, 'extLst') ?? null);
  }
  ext.setAttributeNS(R, 'r:id', 'rId1');
  const xml = new XMLSerializer().serializeToString(d);
  return xml.startsWith('<?xml') ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`;
}

/** Изменённая диаграмма из файла, оформление которой при сохранении придётся упростить. */
export const chartSimplified = (c: Chart): boolean => !!c.src && c.src.sig !== chartSig(c) && !patchChartXml(c);
