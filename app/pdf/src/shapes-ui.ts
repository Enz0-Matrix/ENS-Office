// SPDX-License-Identifier: AGPL-3.0-or-later
// Вставка объектов: линии, стрелки, фигуры, выноски и комментарии — стандартные пометки PDF (видны в других
// программах). Выбрал инструмент и протянул по листу; готовый объект выделяется щелчком, тянется за середину,
// меняет размер за кружки, удаляется Delete. С Shift — ровные квадрат, круг и угол линии.
// «Умные направляющие» (общий код app/shared): при переносе и растягивании — привязка к соседним объектам; Alt — без неё.

import { snapMove, snapSize, type Box, type Guide } from '../../shared/src/smart-guides';
import { call } from './engine';
import type { ObjectOp, PageShape, Shape, ShapeKind } from './engine-types';
import { isLine, NAMES, vertices } from './shape-geom';
import { distance } from './stroke';

export interface ShapeHost {
  root: HTMLElement;
  frame(page: number): HTMLElement | undefined;
  size(page: number): { w: number; h: number };
  /** true — щелчок по листу достаётся объектам (не включены перо, область и выделение содержимого). */
  free(): boolean;
  act(op: ObjectOp): void;
  status(text: string): void;
  /** Включённый инструмент изменился (кнопки ленты). */
  changed(): void;
  ask(title: string, value: string, done: (text: string) => void): void;
}

const SVG = 'http://www.w3.org/2000/svg';
type Handle = 'a' | 'b' | 'tip' | null;
interface Drag { pointer: number; page: number; x: number; y: number; from: Shape; handle: Handle; creating: boolean; moved: boolean; others: Box[] }

export class Shapes {
  tool: ShapeKind | null = null;
  style = { color: '#c62828', fill: '' as string, width: 2 };
  private page = -1;
  private k = -1;
  private current: Shape | null = null;
  private editable = true;
  private drag: Drag | null = null;
  private guides: Guide[] = [];
  private cache = new Map<number, Promise<PageShape[]>>();
  private generation = 0;
  /** После добавления или замены объект оказывается последним на листе: его и выделяем. */
  private pickLast = false;

  constructor(private host: ShapeHost) {
    host.root.addEventListener('pointerdown', (e) => void this.down(e));
    host.root.addEventListener('pointermove', (e) => this.move(e));
    host.root.addEventListener('pointerup', (e) => this.up(e));
    host.root.addEventListener('pointercancel', () => { this.drag = null; this.guides = []; this.draw(); });
    host.root.addEventListener('dblclick', () => this.editText());
  }

  setTool(tool: ShapeKind | null): void {
    this.tool = tool;
    this.host.root.classList.toggle('shaping', !!tool);
    if (tool) this.clear();
  }

  clear(): void {
    this.k = -1;
    this.current = null;
    this.drag = null;
    this.guides = [];
    this.draw();
  }

  /** Страница или документ изменились. */
  reset(): void {
    this.generation++;
    this.cache.clear();
    const page = this.page;
    if (!this.pickLast) { this.clear(); return; }
    this.pickLast = false;
    const ticket = this.generation;
    void this.load(page).then((list) => {
      const last = list.at(-1);
      if (ticket !== this.generation || !last) return;
      this.select(page, last);
    });
  }

  get selected(): boolean { return !!this.current; }

  private load(page: number): Promise<PageShape[]> {
    let p = this.cache.get(page);
    if (!p) { p = call('shapes', page); this.cache.set(page, p); }
    return p;
  }

  private select(page: number, s: PageShape): void {
    this.page = page;
    this.k = s.k;
    this.current = s.shape;
    this.editable = s.editable;
    if (s.editable) { this.style = { color: s.shape.color, fill: s.shape.fill ?? '', width: s.shape.width }; this.host.changed(); }
    this.draw();
  }

  remove(): void {
    if (this.current) { const page = this.page, k = this.k; this.clear(); this.host.act({ t: 'unink', page, annots: [k] }); }
  }

  private replace(shape: Shape): void {
    this.current = shape;
    this.pickLast = true;
    this.host.act({ t: 'shape', page: this.page, shape, replace: this.k });
  }

  /** Цвет, заливка или толщина: для новых объектов и для выделенного. */
  restyle(patch: Partial<{ color: string; fill: string; width: number }>): void {
    Object.assign(this.style, patch);
    if (this.current && this.editable) this.replace({ ...this.current, color: this.style.color, fill: this.style.fill || undefined, width: this.style.width });
  }

  nudge(dx: number, dy: number): void {
    const s = this.current;
    if (!s || !this.editable) return;
    const size = this.host.size(this.page);
    this.replace(shift(s, dx / size.w, dy / size.h));
  }

  private editText(): void {
    const s = this.current;
    if (!s || !this.editable || (s.kind !== 'comment' && s.kind !== 'callout')) return;
    this.host.ask(NAMES[s.kind], s.text ?? '', (text) => { if (text !== (s.text ?? '')) this.replace({ ...s, text }); });
  }

  private point(e: PointerEvent, frame: HTMLElement): [number, number] {
    const r = frame.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
  }

  private async down(e: PointerEvent): Promise<void> {
    if (e.button !== 0 || (!this.tool && !this.host.free())) return;
    const frame = (e.target as HTMLElement).closest<HTMLElement>('.sheet');
    if (!frame) return;
    const page = Number(frame.dataset.sheet);
    const [x, y] = this.point(e, frame);
    const start = { pointer: e.pointerId, page, x, y, moved: false, others: [] as Box[] };
    if (this.tool) {
      e.preventDefault();
      const kind = this.tool;
      if (kind === 'comment') {
        this.setTool(null);
        this.host.changed();
        this.page = page;
        this.host.ask('Комментарий', '', (text) => {
          if (!text.trim()) return;
          this.pickLast = true;
          this.host.act({ t: 'shape', page, shape: { kind, a: [x, y], b: [x, y], color: '#ffd200', width: 1, text } });
        });
        return;
      }
      const from: Shape = { kind, a: [x, y], b: [x, y], color: this.style.color, fill: this.style.fill || undefined, width: this.style.width, ...(kind === 'callout' ? { tip: [x, y] as [number, number], text: '' } : {}) };
      this.page = page;
      this.current = from;
      this.k = -1;
      this.drag = { ...start, from, handle: 'b', creating: true };
      this.capture(e);
      void this.collect(this.drag);
      return;
    }
    // Кружок изменения размера у выделенного объекта.
    const handle = (e.target as HTMLElement).dataset?.handle as Handle;
    if (handle && this.current) {
      e.preventDefault();
      this.drag = { ...start, from: this.current, handle, creating: false };
      this.capture(e);
      void this.collect(this.drag);
      return;
    }
    const ticket = this.generation;
    const slack = e.pointerType === 'mouse' ? 4 : 10;
    const r = frame.getBoundingClientRect();
    let pressed = true;
    const release = () => { pressed = false; };
    window.addEventListener('pointerup', release, { once: true });
    const list = await this.load(page);
    window.removeEventListener('pointerup', release);
    if (ticket !== this.generation || !this.host.free()) return;
    // Последние нарисованы поверх: проверяем с конца.
    const hit = [...list].reverse().find((s) => hits(s.shape, x * r.width, y * r.height, r.width, r.height, slack));
    if (!hit) { if (this.current) this.clear(); return; }
    this.select(page, hit);
    if (hit.shape.kind === 'comment') this.host.status(`Комментарий: ${hit.shape.text ?? ''}`);
    if (pressed && hit.editable) {
      this.drag = { ...start, from: hit.shape, handle: null, creating: false };
      this.capture(e);
      void this.collect(this.drag);
    }
  }

  /** Прямоугольники остальных объектов листа (в пунктах) — к ним привязываемся. */
  private async collect(d: Drag): Promise<void> {
    const own = d.creating ? -1 : this.k;
    const size = this.host.size(d.page);
    const list = await this.load(d.page);
    d.others = list.filter((s) => s.k !== own).map((s) => boxOf(s.shape, size));
  }

  private capture(e: PointerEvent): void {
    try { this.host.root.setPointerCapture(e.pointerId); } catch { /* уже отпущен */ }
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    const frame = d && this.host.frame(d.page);
    if (!d || !frame || e.pointerId !== d.pointer) return;
    let [x, y] = this.point(e, frame);
    if (Math.hypot((x - d.x) * frame.clientWidth, (y - d.y) * frame.clientHeight) > 3) d.moved = true;
    if (!d.moved) return;
    const size = this.host.size(d.page);
    // Допуск привязки: 6 экранных px, пересчитанные в пункты листа.
    const tol = (6 * size.w) / frame.clientWidth;
    this.guides = [];
    if (!d.handle) {
      let s = shift(d.from, x - d.x, y - d.y);
      if (!e.altKey) {
        const sn = snapMove(boxOf(s, size), [...d.others, { left: 0, top: 0, w: size.w, h: size.h }], tol);
        s = shift(s, sn.dx / size.w, sn.dy / size.h);
        this.guides = sn.guides;
      }
      this.current = s;
      this.draw();
      return;
    }
    if (e.shiftKey && d.handle !== 'tip') {
      const o = d.handle === 'b' ? d.from.a : d.from.b;
      const dx = (x - o[0]) * size.w, dy = (y - o[1]) * size.h;
      if (isLine(d.from.kind)) {
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(dx, dy);
        x = o[0] + (Math.cos(a) * len) / size.w; y = o[1] + (Math.sin(a) * len) / size.h;
      } else {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        x = o[0] + (Math.sign(dx || 1) * side) / size.w; y = o[1] + (Math.sign(dy || 1) * side) / size.h;
      }
    }
    if (!e.altKey) [x, y] = this.snapHandle(d, x, y, size, tol, e.shiftKey);
    this.current = { ...d.from, [d.handle]: [x, y] };
    this.draw();
  }

  /**
   * Привязка тянущегося кружка: край выравнивается с краями и центрами соседей, иначе подбирается та же ширина или
   * высота. Концы линий, остриё выноски и место подписи — просто точки. С Shift пропорции не нарушаем.
   */
  private snapHandle(d: Drag, x: number, y: number, size: { w: number; h: number }, tol: number, shiftKey: boolean): [number, number] {
    const others = [...d.others, { left: 0, top: 0, w: size.w, h: size.h }];
    const X = x * size.w, Y = y * size.h;
    const o = d.handle === 'b' ? d.from.a : d.from.b;
    const ox = o[0] * size.w, oy = o[1] * size.h;
    const point = d.handle === 'tip' || isLine(d.from.kind) || (d.creating && d.from.kind === 'callout');
    if (shiftKey && d.handle !== 'tip') {
      if (point) return [x, y];
      const sn = snapSize(Math.abs(X - ox), Math.abs(Y - oy), d.others, tol, 1);
      this.guides = sn.guides;
      if (!sn.guides.length) return [x, y];
      return [o[0] + (Math.sign(X - ox || 1) * sn.w) / size.w, o[1] + (Math.sign(Y - oy || 1) * sn.h) / size.h];
    }
    if (point) {
      const sn = snapMove({ left: X, top: Y, w: 0, h: 0 }, others, tol);
      this.guides = sn.guides;
      return [(X + sn.dx) / size.w, (Y + sn.dy) / size.h];
    }
    const sx = snapMove({ left: X, top: Math.min(Y, oy), w: 0, h: Math.abs(Y - oy) }, others, tol);
    const sy = snapMove({ left: Math.min(X, ox), top: Y, w: Math.abs(X - ox), h: 0 }, others, tol);
    const same = snapSize(Math.abs(X - ox), Math.abs(Y - oy), d.others, tol);
    const edgeX = sx.guides.some((g) => Math.abs(g.x1 - g.x2) < 0.5), edgeY = sy.guides.some((g) => Math.abs(g.y1 - g.y2) < 0.5);
    let nx = X, ny = Y;
    if (edgeX) { nx = X + sx.dx; this.guides.push(...sx.guides.filter((g) => Math.abs(g.x1 - g.x2) < 0.5)); }
    else if (same.sameW) { nx = ox + Math.sign(X - ox || 1) * same.w; this.guides.push(...same.guides.filter((g) => g.label === 'Та же ширина')); }
    if (edgeY) { ny = Y + sy.dy; this.guides.push(...sy.guides.filter((g) => Math.abs(g.y1 - g.y2) < 0.5)); }
    else if (same.sameH) { ny = oy + Math.sign(Y - oy || 1) * same.h; this.guides.push(...same.guides.filter((g) => g.label === 'Та же высота')); }
    return [nx / size.w, ny / size.h];
  }

  private up(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    this.guides = [];
    // Линии убираем сразу, не дожидаясь перерисовки листа; сам объект остаётся на виду до неё.
    this.host.root.querySelectorAll('.shape-layer .guide, .shape-layer .guide-label').forEach((n) => n.remove());
    let s = this.current!;
    if (!d.creating) {
      // Привязка могла вернуть объект на место: пустой шаг в отмену не кладём.
      if (d.moved && JSON.stringify(s) !== JSON.stringify(d.from)) this.replace(s); else this.draw();
      return;
    }
    const kind = s.kind;
    this.setTool(null);
    this.host.changed();
    if (!d.moved) {
      // Щелчок без протягивания: объект обычного размера.
      const size = this.host.size(d.page);
      s = { ...s, b: [s.a[0] + 110 / size.w, s.a[1] + (isLine(kind) ? 0 : 70 / size.h)] };
    }
    if (kind === 'callout') {
      // Тянули от того, на что указываем, к месту для подписи.
      const size = this.host.size(d.page);
      const [x, y] = s.b;
      s = { ...s, tip: s.a, a: [Math.min(x, 1 - 160 / size.w), Math.min(y, 1 - 40 / size.h)], b: [Math.min(x, 1 - 160 / size.w) + 160 / size.w, Math.min(y, 1 - 40 / size.h) + 40 / size.h] };
      const page = d.page;
      this.current = null;
      this.draw();
      this.host.ask('Выноска', '', (text) => { this.pickLast = true; this.page = page; this.host.act({ t: 'shape', page, shape: { ...s, text } }); });
      return;
    }
    this.pickLast = true;
    this.host.act({ t: 'shape', page: d.page, shape: s });
  }

  /** Рамка выделенного (а пока тянут — и сам объект). */
  private draw(): void {
    this.host.root.querySelectorAll('.shape-layer').forEach((n) => n.remove());
    const s = this.current;
    const frame = this.host.frame(this.page);
    if (!s || !frame) { if (!this.tool) this.host.status(''); return; }
    const size = this.host.size(this.page);
    const layer = document.createElementNS(SVG, 'svg');
    layer.setAttribute('class', 'shape-layer');
    layer.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
    const P = ([x, y]: [number, number]): [number, number] => [x * size.w, y * size.h];
    const [ax, ay] = P(s.a), [bx, by] = P(s.b);
    const x = Math.min(ax, bx), y = Math.min(ay, by), w = Math.abs(bx - ax), h = Math.abs(by - ay);
    const add = (tag: string, attrs: Record<string, string | number>) => {
      const el = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      layer.append(el);
      return el;
    };
    const live = !!this.drag;
    const paint = { fill: s.fill ?? 'none', stroke: s.color, 'stroke-width': s.width, class: 'ghost' };
    if (live) {
      if (isLine(s.kind)) add('line', { x1: ax, y1: ay, x2: bx, y2: by, ...paint });
      else if (s.kind === 'ellipse') add('ellipse', { cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, ...paint });
      else if (s.kind === 'rect' || s.kind === 'callout') add('rect', { x, y, width: w, height: h, ...paint });
      else if (s.kind !== 'comment') add('polygon', { points: vertices(s.kind, x, y, w, h).map((q) => q.join()).join(' '), ...paint });
      if (s.tip && !this.drag!.creating) { const [tx, ty] = P(s.tip); add('line', { x1: tx, y1: ty, x2: x + w / 2, y2: y + h / 2, ...paint }); }
    }
    const handle = (at: [number, number], name: string) => add('circle', { cx: at[0], cy: at[1], r: 4.5, class: 'handle', 'data-handle': name });
    if (s.kind === 'comment') add('rect', { x: ax - 2, y: ay - 2, width: 24, height: 24, class: 'frame' });
    else if (!isLine(s.kind)) add('rect', { x, y, width: w, height: h, class: 'frame' });
    if (this.editable && s.kind !== 'comment' && !this.drag?.creating) {
      handle([ax, ay], 'a');
      handle([bx, by], 'b');
      if (s.tip) handle(P(s.tip), 'tip');
    }
    if (live) {
      const px = size.w / (frame.clientWidth || size.w);
      for (const g of this.guides) {
        add('line', { x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2, class: 'guide' });
        if (g.label) add('text', { x: (g.x1 + g.x2) / 2 + 4 * px, y: (g.y1 + g.y2) / 2 - 4 * px, 'font-size': 11 * px, class: 'guide-label' }).textContent = g.label;
      }
    }
    frame.append(layer);
    this.host.status(`${NAMES[s.kind]}${this.editable ? '' : ' (из другой программы: можно только удалить)'}${s.text ? `: ${s.text}` : ''}`);
  }
}

function shift(s: Shape, dx: number, dy: number): Shape {
  const move = ([x, y]: [number, number]): [number, number] => [x + dx, y + dy];
  return { ...s, a: move(s.a), b: move(s.b), ...(s.tip ? { tip: move(s.tip) } : {}) };
}

/** Прямоугольник объекта на листе, в пунктах. Комментарий — значок 20 пунктов. */
function boxOf(s: Shape, size: { w: number; h: number }): Box {
  const ax = s.a[0] * size.w, ay = s.a[1] * size.h, bx = s.b[0] * size.w, by = s.b[1] * size.h;
  if (s.kind === 'comment') return { left: ax, top: ay, w: 20, h: 20 };
  return { left: Math.min(ax, bx), top: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

/** Попадание щелчка (в пикселях листа) в объект. Пустую фигуру берут за контур, залитую — за любое место. */
function hits(s: Shape, x: number, y: number, W: number, H: number, slack: number): boolean {
  const ax = s.a[0] * W, ay = s.a[1] * H, bx = s.b[0] * W, by = s.b[1] * H;
  if (s.kind === 'comment') return x >= ax - slack && x <= ax + 24 * (W / 595) + slack && y >= ay - slack && y <= ay + 24 * (W / 595) + slack;
  if (isLine(s.kind)) return distance(x, y, ax, ay, bx, by) <= slack + 2;
  if (s.tip && distance(x, y, s.tip[0] * W, s.tip[1] * H, (ax + bx) / 2, (ay + by) / 2) <= slack) return true;
  const left = Math.min(ax, bx), right = Math.max(ax, bx), top = Math.min(ay, by), bottom = Math.max(ay, by);
  const inside = x >= left - slack && x <= right + slack && y >= top - slack && y <= bottom + slack;
  if (!inside || s.fill || s.kind === 'callout') return inside;
  return x <= left + slack * 2 || x >= right - slack * 2 || y <= top + slack * 2 || y >= bottom - slack * 2 || s.kind !== 'rect';
}
