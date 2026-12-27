// SPDX-License-Identifier: AGPL-3.0-or-later
// Режим «Выделить»: щелчок по странице выбирает строку текста, картинку или фигуру; их можно перетащить,
// подвинуть стрелками и удалить. Сами изменения — операции журнала (main.ts).

import { call } from './engine';
import type { ObjectOp, PageObject } from './engine-types';
import { lines, paragraph } from './lines';

export interface Host {
  root: HTMLElement;
  frame(page: number): HTMLElement | undefined;
  /** Размер страницы в пунктах. */
  size(page: number): { w: number; h: number };
  act(op: ObjectOp): void;
  toast(text: string): void;
  status(text: string): void;
  /** Выделение изменилось: что выбрано (для списков «Шрифт», «Кегль», «Цвет»). */
  selected(list: PageObject[]): void;
}

interface Loaded { list: PageObject[]; line: Map<number, number[]> }

export class Objects {
  on = false;
  private page = -1;
  private ids = new Set<number>();
  private cache = new Map<number, Promise<Loaded>>();
  private generation = 0;
  private editor: HTMLInputElement | HTMLTextAreaElement | null = null;
  private placing = false;
  private chosen: PageObject[] = [];
  private pressed: Promise<void> = Promise.resolve();
  private drag: { x: number; y: number; dx: number; dy: number; pointer: number } | null = null;

  constructor(private host: Host) {
    host.root.addEventListener('pointerdown', (e) => { this.pressed = this.down(e); });
    host.root.addEventListener('pointermove', (e) => this.move(e));
    host.root.addEventListener('pointerup', (e) => this.up(e));
    host.root.addEventListener('pointercancel', () => { this.drag = null; this.draw(); });
    // Двойной щелчок приходит раньше, чем прочитаны объекты страницы: ждём выбора.
    host.root.addEventListener('dblclick', (e) => { if (this.on && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) void this.pressed.then(() => this.edit()); });
  }

  setMode(on: boolean): void {
    this.on = on;
    this.host.root.classList.toggle('selecting', on);
    if (!on) { this.cancelEditor(); this.setPlacing(false); this.clear(); }
  }

  /** Документ изменился: списки объектов устарели. `keep` — оставить выделение (после перемещения). */
  reset(keep = false): void {
    this.generation++;
    this.cache.clear();
    this.drag = null;
    this.cancelEditor();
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

  /** Цвет, кегль или шрифт выделенного текста. */
  restyle(patch: { color?: string; size?: number; family?: string }): void {
    const s = this.selection;
    const list = this.chosen;
    if (!s || !list.length || list.some((o) => o.kind !== 'text')) { this.host.toast('Сначала щёлкните строку текста (кнопка «Выделить»).'); return; }
    this.host.act({ t: 'restyle', ...s, ...patch });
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

  /** Следующий щелчок по странице начнёт новую надпись. */
  setPlacing(on: boolean): void {
    this.placing = on;
    this.host.root.classList.toggle('placing', on);
  }

  private cancelEditor(): void {
    const e = this.editor;
    this.editor = null; // до удаления: иначе потеря фокуса запишет отменённое
    e?.remove();
  }

  /** Поле ввода поверх листа; место в долях страницы. Enter или щелчок мимо — записать, Esc — отменить. */
  private openEditor(page: number, box: { x: number; y: number; w: number; h: number }, value: string, commit: (text: string) => void): void {
    const frame = this.host.frame(page);
    if (!frame) return;
    this.cancelEditor();
    const input = document.createElement('input');
    input.className = 'line-edit';
    input.value = value;
    input.spellcheck = true;
    input.setAttribute('aria-label', 'Текст строки');
    Object.assign(input.style, {
      left: `${box.x * 100}%`, top: `${box.y * 100}%`, minWidth: `${Math.max(box.w * 100, 25)}%`, maxWidth: `${(1 - box.x) * 100}%`,
      height: `${box.h * frame.clientHeight + 8}px`, fontSize: `${Math.max(11, box.h * frame.clientHeight * 0.85)}px`,
    });
    input.size = Math.max(10, value.length + 4);
    const done = (save: boolean) => {
      if (this.editor !== input) return;
      const text = input.value;
      this.cancelEditor();
      if (save && text !== value) commit(text);
      this.host.root.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    input.addEventListener('input', () => { input.size = Math.max(10, input.value.length + 4); });
    input.addEventListener('blur', () => done(true));
    this.editor = input;
    frame.append(input);
    input.focus();
  }

  /** Править абзац, в котором выделенная строка: после записи текст переносится по словам заново. */
  async editParagraph(): Promise<void> {
    const s = this.selection;
    const first = this.chosen.find((o) => o.kind === 'text');
    if (!s || !first) { this.host.toast('Сначала щёлкните строку абзаца, который нужно изменить.'); return; }
    const ticket = this.generation;
    const { list, line } = await this.load(s.page);
    const size = this.host.size(s.page);
    const objs = paragraph(list, line, first.i, size.h / size.w);
    const chosen = list.filter((o) => objs.includes(o.i));
    if (!chosen.length) return;
    const text = await call('textParagraph', s.page, objs);
    const frame = this.host.frame(s.page);
    if (ticket !== this.generation || !frame) return;
    this.cancelEditor();
    const x = Math.min(...chosen.map((o) => o.x)), y = Math.min(...chosen.map((o) => o.y));
    const w = Math.max(...chosen.map((o) => o.x + o.w)) - x, h = Math.max(...chosen.map((o) => o.y + o.h)) - y;
    const input = document.createElement('textarea');
    input.className = 'line-edit para-edit';
    input.value = text;
    input.setAttribute('aria-label', 'Текст абзаца');
    const lineHeight = Math.max(...chosen.map((o) => o.h)) * frame.clientHeight;
    Object.assign(input.style, {
      left: `${x * 100}%`, top: `${y * 100}%`, width: `${Math.max(w * frame.clientWidth + 24, 240)}px`,
      height: `${Math.max(h * frame.clientHeight + 2 * lineHeight, 80)}px`, fontSize: `${Math.max(11, Math.min(20, lineHeight * 0.85))}px`,
    });
    const done = (save: boolean) => {
      if (this.editor !== input) return;
      const next = input.value;
      this.cancelEditor();
      if (save && next !== text) this.host.act(next.trim() ? { t: 'reflow', page: s.page, objs, text: next } : { t: 'erase', page: s.page, objs });
      this.host.root.focus({ preventScroll: true });
    };
    input.addEventListener('keydown', (ev) => {
      const e = ev as KeyboardEvent;
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); done(true); }
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('blur', () => done(true));
    this.editor = input;
    frame.append(input);
    input.focus();
  }

  /** Править текст выделенной строки. */
  async edit(): Promise<void> {
    const s = this.selection;
    if (!s) { this.host.toast('Сначала щёлкните строку, которую нужно изменить.'); return; }
    const ticket = this.generation;
    const { list, line } = await this.load(s.page);
    const chosen = list.filter((o) => s.objs.includes(o.i));
    if (chosen.some((o) => o.kind !== 'text') || !chosen.every((o) => line.get(chosen[0].i)!.includes(o.i))) {
      this.host.toast('Править текст можно по одной строке. Картинки и фигуры здесь не меняются.');
      return;
    }
    const text = await call('textLine', s.page, s.objs);
    if (ticket !== this.generation) return;
    const x = Math.min(...chosen.map((o) => o.x)), y = Math.min(...chosen.map((o) => o.y));
    const w = Math.max(...chosen.map((o) => o.x + o.w)) - x, h = Math.max(...chosen.map((o) => o.y + o.h)) - y;
    this.openEditor(s.page, { x, y, w, h }, text, (next) => this.host.act(next ? { t: 'text', ...s, text: next } : { t: 'erase', ...s }));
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
    if (!this.on || e.button !== 0 || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const frame = (e.target as HTMLElement).closest<HTMLElement>('.sheet');
    if (!frame) return;
    e.preventDefault();
    this.host.root.focus({ preventScroll: true });
    const page = Number(frame.dataset.sheet);
    const r = frame.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    if (this.placing) {
      this.setPlacing(false);
      this.clear();
      const size = this.host.size(page);
      const h = 14 / size.h;
      this.openEditor(page, { x, y: y - h / 2, w: 0.25, h }, '', (text) => { if (text.trim()) this.host.act({ t: 'addtext', page, x, y: y + h / 3, text, size: 12 }); });
      return;
    }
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
    if (!this.ids.size) { this.chosen = []; this.host.selected([]); return; }
    const page = this.page;
    const ticket = this.generation;
    void this.load(page).then(({ list }) => {
      if (ticket !== this.generation || page !== this.page) return;
      this.host.root.querySelectorAll('.obj-box').forEach((b) => b.remove());
      const frame = this.host.frame(page);
      const chosen = list.filter((o) => this.ids.has(o.i));
      this.chosen = chosen;
      this.host.selected(chosen);
      for (const o of chosen) {
        const box = document.createElement('div');
        box.className = 'obj-box';
        Object.assign(box.style, { left: `${o.x * 100}%`, top: `${o.y * 100}%`, width: `${o.w * 100}%`, height: `${o.h * 100}%` });
        frame?.append(box);
      }
      const text = chosen.map((o) => o.text ?? '').join('').replace(/\s+/g, ' ').trim();
      const names = { text: 'текст', image: 'картинка', path: 'фигура', shading: 'заливка', form: 'вложенный блок' };
      this.host.status(text ? `Выделено: «${text.length > 60 ? `${text.slice(0, 60)}…` : text}»` : chosen.length === 1 ? `Выделено: ${names[chosen[0].kind]}` : `Выделено объектов: ${chosen.length}`);
    });
  }
}
