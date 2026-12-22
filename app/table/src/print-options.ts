// SPDX-License-Identifier: AGPL-3.0-or-later
// Параметры печати листа: общие для окна печати (`print.ts`) и макросов (`vba/pagesetup.ts`), без DOM.

export type Paper = 'A4' | 'A3' | 'A5' | 'Letter';
type Margins = 'normal' | 'narrow' | 'wide' | 'custom';

export interface PrintOptions {
  what: 'sheet' | 'selection';
  landscape: boolean;
  paper: Paper;
  fit: 'none' | 'width' | 'page';
  margins: Margins;
  /** Поля, мм: верх, право, низ, лево (для «Настраиваемые»). */
  marginMm: [number, number, number, number];
  gridlines: boolean;
  /** Заголовок (первая строка или закреплённые строки) — на каждой странице. */
  repeatHeader: boolean;
  /** По центру страницы по горизонтали. */
  centerH: boolean;
  /** Колонтитулы в записи Excel: &L/&C/&R — части, &P — страница, &N — страниц,
   *  &F — файл, &A — лист, &D — дата, &T — время. */
  header: string;
  footer: string;
}

export const DEFAULT_PRINT: PrintOptions = {
  what: 'sheet', landscape: false, paper: 'A4', fit: 'width', margins: 'normal', marginMm: [19, 18, 19, 18],
  gridlines: false, repeatHeader: false, centerH: false, header: '', footer: '',
};

interface Range { r1: number; c1: number; r2: number; c2: number }

export const PAPERS: Record<Paper, [number, number]> = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [216, 279] };
// Как в Excel: обычные, узкие, широкие (мм: верх, право, низ, лево).
const MARGINS_MM: Record<Exclude<Margins, 'custom'>, [number, number, number, number]> = {
  normal: [19, 18, 19, 18], narrow: [19, 6, 19, 6], wide: [25, 25, 25, 25],
};

export function marginsOf(o: PrintOptions): [number, number, number, number] {
  return o.margins === 'custom' ? o.marginMm : MARGINS_MM[o.margins];
}

export function paperOf(o: PrintOptions): [number, number] {
  const [w, h] = PAPERS[o.paper] ?? PAPERS.A4;
  return o.landscape ? [h, w] : [w, h];
}

/** Параметры листа из книги (Worksheet.ens_page_setup, из xlsx — pageSetup Excel). */
export function fromSaved(json: string): PrintOptions {
  const o: PrintOptions = { ...DEFAULT_PRINT };
  let v: Partial<PrintOptions> = {};
  try { v = json ? JSON.parse(json) : {}; } catch { /* по умолчанию */ }
  if (typeof v.landscape === 'boolean') o.landscape = v.landscape;
  if (v.paper && v.paper in PAPERS) o.paper = v.paper;
  if (v.fit === 'none' || v.fit === 'width' || v.fit === 'page') o.fit = v.fit;
  for (const k of ['gridlines', 'repeatHeader', 'centerH'] as const) if (typeof v[k] === 'boolean') o[k] = v[k];
  for (const k of ['header', 'footer'] as const) if (typeof v[k] === 'string') o[k] = v[k];
  if (Array.isArray(v.marginMm) && v.marginMm.length === 4 && v.marginMm.every((x) => typeof x === 'number')) {
    o.marginMm = v.marginMm;
    const preset = (Object.keys(MARGINS_MM) as (keyof typeof MARGINS_MM)[])
      .find((k) => MARGINS_MM[k].every((x, i) => Math.abs(x - o.marginMm[i]) < 1.5));
    o.margins = preset ?? 'custom';
  }
  return o;
}

export function toSaved(o: PrintOptions): string {
  const { landscape, paper, fit, gridlines, repeatHeader, centerH, header, footer } = o;
  return JSON.stringify({ landscape, paper, fit, marginMm: marginsOf(o), gridlines, repeatHeader, centerH, header, footer });
}
