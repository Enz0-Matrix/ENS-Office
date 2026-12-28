// SPDX-License-Identifier: AGPL-3.0-or-later
// Показ документа: сплошная лента страниц и миниатюры. Рисуются только видимые страницы, остальные — пустые листы
// нужного размера, поэтому большой документ открывается сразу.

import { call } from './engine';
import type { DocInfo, Rect } from './engine-types';

/** Точки PDF (1/72 дюйма) в пиксели CSS (1/96). */
const PT = 96 / 72;
/** Предел стороны картинки страницы: дальше не хватает памяти. */
const MAX_SIDE = 4096;

interface Sheet { el: HTMLElement; i: number; drawn: number }

export class Pages {
  private sheets: Sheet[] = [];
  private visible = new Set<Sheet>();
  private watch: IntersectionObserver;
  private sizes: DocInfo['sizes'] = [];
  private generation = 0;
  private queue: Promise<void> = Promise.resolve();

  /** `widths` — мерка на одну раскладку: ширину окна читаем один раз, а не для каждого из тысяч листов. */
  constructor(private host: HTMLElement, private widths: () => (pageWidthPt: number) => number, private make: (i: number) => { el: HTMLElement; frame: HTMLElement }, private drawn?: (i: number, frame: HTMLElement) => void) {
    this.watch = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const s = this.sheets[Number((e.target as HTMLElement).dataset.sheet)];
        if (!s) continue;
        if (e.isIntersecting) { this.visible.add(s); this.draw(s); } else { this.visible.delete(s); this.drop(s); }
      }
    }, { root: host, rootMargin: '300px 0px' });
  }

  load(sizes: DocInfo['sizes'], keepScroll = false): void {
    const top = this.host.scrollTop;
    this.watch.disconnect();
    this.visible.clear();
    this.generation++;
    this.sizes = sizes;
    this.sheets = sizes.map((_, i) => {
      const { el, frame } = this.make(i);
      frame.dataset.sheet = String(i);
      return { el: frame, i, drawn: 0, wrap: el };
    });
    this.host.replaceChildren(...this.sheets.map((s) => (s as Sheet & { wrap: HTMLElement }).wrap));
    this.layout();
    for (const s of this.sheets) this.watch.observe(s.el);
    this.host.scrollTop = keepScroll ? top : 0;
  }

  /** Новый масштаб: размеры листов меняются сразу, картинки перерисовываются. */
  layout(): void {
    const width = this.widths();
    for (const s of this.sheets) {
      const size = this.sizes[s.i];
      const w = width(size.w);
      s.el.style.width = `${w}px`;
      s.el.style.height = `${(w * size.h) / size.w}px`;
    }
    for (const s of this.visible) this.draw(s);
  }

  frame(i: number): HTMLElement | undefined { return this.sheets[i]?.el; }

  /** Страница изменилась: нарисовать заново (прежняя картинка держится до замены). */
  redraw(i: number): void {
    const s = this.sheets[i];
    if (!s) return;
    s.drawn = 0;
    if (this.visible.has(s)) this.draw(s);
  }

  private draw(s: Sheet): void {
    const size = this.sizes[s.i];
    let w = Math.round(this.widths()(size.w) * (window.devicePixelRatio || 1));
    const k = Math.min(1, MAX_SIDE / Math.max(w, (w * size.h) / size.w));
    w = Math.max(1, Math.round(w * k));
    if (s.drawn === w) return;
    s.drawn = w;
    const h = Math.max(1, Math.round((w * size.h) / size.w));
    const gen = this.generation;
    this.queue = this.queue.then(async () => {
      // Пока ждали очереди, страницу прокрутили или сменили масштаб.
      if (gen !== this.generation || s.drawn !== w || !this.visible.has(s)) return;
      const data = await call('render', s.i, w, h);
      if (gen !== this.generation || s.drawn !== w) return;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
      s.el.querySelector('canvas')?.remove();
      s.el.querySelectorAll('.ink-layer.stale').forEach((l) => l.remove());
      s.el.prepend(canvas);
      this.drawn?.(s.i, s.el);
    }).catch((e) => {
      s.drawn = 0;
      s.el.title = String((e as Error).message ?? e);
    });
  }

  private drop(s: Sheet): void {
    s.drawn = 0;
    s.el.querySelector('canvas')?.remove();
  }
}

/** Подсветка найденного на листе; `current` — то, на чём стоим. */
export function mark(frame: HTMLElement, hits: Rect[][], current: number): void {
  frame.querySelectorAll('.hit').forEach((e) => e.remove());
  hits.forEach((rects, k) => {
    for (const r of rects) {
      const m = document.createElement('div');
      m.className = `hit${k === current ? ' current' : ''}`;
      Object.assign(m.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
      frame.append(m);
    }
  });
}

export const cssWidth = (pageWidthPt: number, zoom: number): number => Math.round(pageWidthPt * PT * zoom);
