// SPDX-License-Identifier: AGPL-3.0-or-later
// Режим «Выделить»: щелчок по странице выбирает строку текста, картинку или фигуру; их можно перетащить,
// подвинуть стрелками и удалить. Сами изменения — операции журнала (main.ts).

import { call } from './engine';
import type { ObjectOp, PageObject } from './engine-types';
import { lines } from './lines';

export interface Host {
  root: HTMLElement;
  frame(page: number): HTMLElement | undefined;
  /** Размер страницы в пунктах. */
  size(page: number): { w: number; h: number };
  act(op: ObjectOp): void;
  status(text: string): void;
}

interface Loaded { list: PageObject[]; line: Map<number, number[]> }

export class Objects {
  on = false;
  private page = -1;
  private ids = new Set<number>();
  private cache = new Map<number, Promise<Loaded>>();
  private generation = 0;
  private drag: { x: number; y: number; dx: number; dy: number; pointer: number } | null = null;

  constructor(private host: Host) {
    host.root.addEventListener('pointerdown', (e) => void this.down(e));
    host.root.addEventListener('pointermove', (e) => this.move(e));
    host.root.addEventListener('pointerup', (e) => this.up(e));
    host.root.addEventListener('pointercancel', () => { this.drag = null; this.draw(); });
  }

  setMode(on: boolean): void {
    this.on = on;
    this.host.root.classList.toggle('selecting', on);
    if (!on) this.clear();
  }

  /** Документ изменился: списки объектов устарели. `keep` — оставить выделение (после перемещения). */
  reset(keep = false): void {
    this.generation++;
    this.cache.clear();
    this.drag = null;
    if (keep) this.draw(); else this.clear();
  }

  clear(): void {
    this.ids.clear();
    this.page = -1;
    this.draw();
  }

  get selection(): { page: number; objs: number[] } | null {
    return this.ids.size ? { page: this.page, objs: [...this.ids].sort((a, b) => a - b) } : null;
  }

  erase(): void {
    const s = this.selection;
    if (s) this.host.act({ t: 'erase', ...s });
  }

  /** Подвинуть выделенное на столько пунктов вправо и вниз (в том виде, как страница на экране). */
  nudge(x: number, y: number): void {
    const s = this.selection;
    if (!s) return;
    const size = this.host.size(s.page);
    this.host.act({ t: 'shift', ...s, dx: x / size.w, dy: y / size.h });
  }

  private load(page: number): Promise<Loaded> {
    let p = this.cache.get(page);
    if (!p) {
      const size = this.host.size(page);
      p = call('objects', page).then((list) => ({ list, line: lines(list, size.h / size.w) }));
      this.cache.set(page, p);
    }
    return p;
  }

  private async down(e: PointerEvent): Promise<void> {
    if (!this.on || e.button !== 0) return;
    const frame = (e.target as HTMLElement).closest<HTMLElement>('.sheet');
    if (!frame) return;
    e.preventDefault();
    this.host.root.focus({ preventScroll: true });
    const page = Number(frame.dataset.sheet);
    const r = frame.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    const ticket = this.generation;
    // Палец и перо: чуть расширяем цель, иначе в тонкую строку не попасть.
    const slack = { x: (e.pointerType === 'mouse' ? 2 : 8) / r.width, y: (e.pointerType === 'mouse' ? 2 : 8) / r.height };
    let pressed = true;
    const release = () => { pressed = false; };
    window.addEventListener('pointerup', release, { once: true });
    const { list, line } = await this.load(page);
    window.removeEventListener('pointerup', release);
    if (ticket !== this.generation || !this.on) return;
    // Из всех объектов под указателем — самый маленький: иначе всё перехватывала бы рамка или фон.
    const hit = list.filter((o) => x >= o.x - slack.x && x <= o.x + o.w + slack.x && y >= o.y - slack.y && y <= o.y + o.h + slack.y)
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    if (page !== this.page) { this.ids.clear(); this.page = page; }
    if (!hit) { if (!add) this.clear(); return; }
    const group = e.altKey ? [hit.i] : line.get(hit.i)!;
    const chosen = group.every((i) => this.ids.has(i));
    if (add && chosen) group.forEach((i) => this.ids.delete(i));
    else {
      // Щелчок по уже выделенному сохраняет выделение (чтобы тащить всё сразу), Alt сужает его до куска.
      if (!add && (!chosen || e.altKey)) this.ids.clear();
      group.forEach((i) => this.ids.add(i));
      if (pressed) {
        this.drag = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, pointer: e.pointerId };
        this.host.root.setPointerCapture(e.pointerId);
      }
    }
    this.draw();
  }

  private move(e: PointerEvent): void {
    if (!this.drag || e.pointerId !== this.drag.pointer) return;
    this.drag.dx = e.clientX - this.drag.x;
    this.drag.dy = e.clientY - this.drag.y;
    this.host.frame(this.page)?.querySelectorAll<HTMLElement>('.obj-box').forEach((b) => { b.style.transform = `translate(${this.drag!.dx}px, ${this.drag!.dy}px)`; });
  }

  private up(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    const s = this.selection;
    const frame = this.host.frame(this.page);
    // Дрожание руки при щелчке — не перемещение.
    if (!s || !frame || Math.hypot(d.dx, d.dy) < 4) { this.draw(); return; }
    this.host.act({ t: 'shift', ...s, dx: d.dx / frame.clientWidth, dy: d.dy / frame.clientHeight });
  }

  /** Рамки выделенного и подпись в строке состояния. */
  private draw(): void {
    this.host.root.querySelectorAll('.obj-box').forEach((b) => b.remove());
    this.host.status('');
    if (!this.ids.size) return;
    const page = this.page;
    const ticket = this.generation;
    void this.load(page).then(({ list }) => {
      if (ticket !== this.generation || page !== this.page) return;
      this.host.root.querySelectorAll('.obj-box').forEach((b) => b.remove());
      const frame = this.host.frame(page);
      const chosen = list.filter((o) => this.ids.has(o.i));
      for (const o of chosen) {
        const box = document.createElement('div');
        box.className = 'obj-box';
        Object.assign(box.style, { left: `${o.x * 100}%`, top: `${o.y * 100}%`, width: `${o.w * 100}%`, height: `${o.h * 100}%` });
        frame?.append(box);
      }
      const text = chosen.map((o) => o.text ?? '').join('').trim();
      const names = { text: 'текст', image: 'картинка', path: 'фигура', shading: 'заливка', form: 'вложенный блок' };
      this.host.status(text ? `Выделено: «${text.length > 60 ? `${text.slice(0, 60)}…` : text}»` : chosen.length === 1 ? `Выделено: ${names[chosen[0].kind]}` : `Выделено объектов: ${chosen.length}`);
    });
  }
}
