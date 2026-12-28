// SPDX-License-Identifier: AGPL-3.0-or-later
// «Область»: рамкой выделить любой кусок листа, перетащить, скопировать, вырезать, вставить или удалить.
// Удаление настоящее: текст и точки картинок внутри рамки убираются из файла (движок, `wipe`).

import { call } from './engine';
import type { ObjectOp, Rect } from './engine-types';

export interface AreaHost {
  root: HTMLElement;
  frame(page: number): HTMLElement | undefined;
  size(page: number): { w: number; h: number };
  current(): number;
  act(op: ObjectOp): void;
  status(text: string): void;
  toast(text: string): void;
}

/** Скопированный кусок: точки RGBA и размер на листе в пунктах. */
interface Clip { pixels: Uint8Array; pw: number; ph: number; w: number; h: number; from: { page: number; x: number; y: number } | null }

export class Area {
  on = false;
  private page = -1;
  private rect: Rect | null = null;
  private clip: Clip | null = null;
  private drag: { pointer: number; x: number; y: number; start: Rect; move: boolean } | null = null;

  constructor(private host: AreaHost) {
    host.root.addEventListener('pointerdown', (e) => this.down(e));
    host.root.addEventListener('pointermove', (e) => this.move(e));
    host.root.addEventListener('pointerup', (e) => this.up(e));
    host.root.addEventListener('pointercancel', () => { this.drag = null; this.draw(); });
    // Картинка из системного буфера (снимок экрана): ставим в середину листа.
    document.addEventListener('paste', (e) => {
      if (e.target instanceof HTMLInputElement || this.clip) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      void this.pasteImage(file).catch(() => this.host.toast('Не удалось вставить картинку из буфера обмена.'));
    });
  }

  setMode(on: boolean): void {
    this.on = on;
    this.host.root.classList.toggle('area-mode', on);
    if (!on) this.clear();
  }

  clear(): void {
    this.rect = null;
    this.drag = null;
    this.draw();
  }

  /** Страницы перерисованы: рамка остаётся на месте. */
  redraw(): void { this.draw(); }

  get selected(): boolean { return !!this.rect; }
  get canPaste(): boolean { return !!this.clip; }

  private point(e: PointerEvent, frame: HTMLElement): [number, number] {
    const r = frame.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
  }

  private down(e: PointerEvent): void {
    if (!this.on || e.button !== 0) return;
    const frame = (e.target as HTMLElement).closest<HTMLElement>('.sheet');
    if (!frame) return;
    e.preventDefault();
    this.host.root.focus({ preventScroll: true });
    const page = Number(frame.dataset.sheet);
    const [x, y] = this.point(e, frame);
    const r = this.rect;
    const inside = !!r && page === this.page && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    this.page = page;
    if (!inside) this.rect = { x, y, w: 0, h: 0 };
    this.drag = { pointer: e.pointerId, x, y, start: { ...this.rect! }, move: inside };
    try { this.host.root.setPointerCapture(e.pointerId); } catch { /* уже отпущен */ }
    this.draw();
    if (!inside) void this.grab(page, x, y, this.drag);
  }

  /** Нажали на вставленный раньше кусок: берём его целиком, а не начинаем новую рамку. */
  private async grab(page: number, x: number, y: number, drag: NonNullable<Area['drag']>): Promise<void> {
    const hit = (await call('floats', page)).reverse().find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (!hit || this.page !== page) return;
    if (this.drag === drag) {
      drag.move = true;
      drag.start = { ...hit };
      // Пока ждали ответа, указатель мог уйти: догоняем.
      const moved = this.rect!;
      const dx = moved.w || moved.h ? (moved.x === x ? moved.x + moved.w : moved.x) - x : 0;
      const dy = moved.w || moved.h ? (moved.y === y ? moved.y + moved.h : moved.y) - y : 0;
      this.rect = { ...hit, x: hit.x + dx, y: hit.y + dy };
    } else if (!this.drag) this.rect = { ...hit }; // щелчок: просто выделить
    else return;
    this.draw();
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    const frame = this.host.frame(this.page);
    if (!d || e.pointerId !== d.pointer || !frame) return;
    const [x, y] = this.point(e, frame);
    this.rect = d.move
      ? { ...d.start, x: Math.max(0, Math.min(1 - d.start.w, d.start.x + x - d.x)), y: Math.max(0, Math.min(1 - d.start.h, d.start.y + y - d.y)) }
      : { x: Math.min(x, d.x), y: Math.min(y, d.y), w: Math.abs(x - d.x), h: Math.abs(y - d.y) };
    this.draw();
  }

  private up(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    const frame = this.host.frame(this.page);
    const r = this.rect!;
    // Дрожание при щелчке — не рамка и не перемещение.
    if (!frame || (!d.move && (r.w * frame.clientWidth < 4 || r.h * frame.clientHeight < 4))) { this.clear(); return; }
    if (!d.move) { this.draw(); return; }
    const dx = r.x - d.start.x, dy = r.y - d.start.y;
    if (Math.hypot(dx * frame.clientWidth, dy * frame.clientHeight) < 4) { this.rect = d.start; this.draw(); return; }
    this.host.act({ t: 'areamove', page: this.page, rect: d.start, dx, dy });
  }

  nudge(x: number, y: number): void {
    if (!this.rect) return;
    const size = this.host.size(this.page);
    const start = this.rect, dx = x / size.w, dy = y / size.h;
    this.rect = { ...start, x: start.x + dx, y: start.y + dy };
    this.draw();
    this.host.act({ t: 'areamove', page: this.page, rect: start, dx, dy });
  }

  erase(): void {
    if (this.rect) this.host.act({ t: 'wipe', page: this.page, rects: [this.rect] });
  }

  /** Прямоугольник и лист, выделенные сейчас. */
  get selection(): { page: number; rect: Rect } | null {
    return this.rect ? { page: this.page, rect: { ...this.rect } } : null;
  }

  async copy(): Promise<boolean> {
    if (!this.rect) { this.host.toast('Сначала выделите область рамкой.'); return false; }
    const page = this.page, r = { ...this.rect };
    const size = this.host.size(page);
    const shot = await call('snap', page, r, 200);
    this.clip = { pixels: shot.pixels, pw: shot.w, ph: shot.h, w: r.w * size.w, h: r.h * size.h, from: { page, x: r.x, y: r.y } };
    // В системный буфер — картинкой, чтобы вставить в другую программу. Не получилось — внутри ENS-PDF всё равно есть.
    try {
      const canvas = document.createElement('canvas');
      canvas.width = shot.w;
      canvas.height = shot.h;
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(shot.pixels), shot.w, shot.h), 0, 0);
      const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('png'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    } catch { /* буфер обмена недоступен */ }
    this.host.toast('Область скопирована.');
    return true;
  }

  async cut(): Promise<void> {
    if (await this.copy()) this.erase();
  }

  paste(): void {
    const c = this.clip;
    if (!c) { this.host.toast('Нечего вставлять: скопируйте область.'); return; }
    const page = this.rect ? this.page : this.host.current();
    const size = this.host.size(page);
    const w = c.w / size.w, h = c.h / size.h;
    // На том же листе — чуть со сдвигом, чтобы копию было видно; на другом — на том же месте.
    const shift = c.from?.page === page ? 0.02 : 0;
    this.place(page, { x: Math.min(1 - w, (c.from?.x ?? (1 - w) / 2) + shift), y: Math.min(1 - h, (c.from?.y ?? (1 - h) / 2) + shift), w, h }, c.pixels, c.pw, c.ph);
  }

  private place(page: number, rect: Rect, pixels: Uint8Array, pw: number, ph: number): void {
    this.page = page;
    this.rect = rect;
    this.host.act({ t: 'image', page, rect, pixels, pw, ph });
  }

  /** Картинку из файла или буфера — в середину текущего листа, выделенной областью: её сразу можно перетащить. */
  async pasteImage(file: File): Promise<void> {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const g = canvas.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    const page = this.host.current();
    const size = this.host.size(page);
    // Точка картинки — 1/96 дюйма, как на экране; не шире и не выше 80% листа.
    const k = Math.min(0.75, (size.w * 0.8) / bmp.width, (size.h * 0.8) / bmp.height);
    const w = (bmp.width * k) / size.w, h = (bmp.height * k) / size.h;
    this.place(page, { x: (1 - w) / 2, y: (1 - h) / 2, w, h }, new Uint8Array(g.getImageData(0, 0, bmp.width, bmp.height).data.buffer), bmp.width, bmp.height);
  }

  private draw(): void {
    this.host.root.querySelectorAll('.area-box').forEach((b) => b.remove());
    const r = this.rect;
    if (!r) { this.host.status(''); return; }
    const box = document.createElement('div');
    box.className = 'area-box';
    Object.assign(box.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
    this.host.frame(this.page)?.append(box);
    const size = this.host.size(this.page);
    const mm = (pt: number) => Math.round((pt * 25.4) / 72);
    this.host.status(`Область ${mm(r.w * size.w)}×${mm(r.h * size.h)} мм`);
  }
}
