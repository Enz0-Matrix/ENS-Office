// SPDX-License-Identifier: AGPL-3.0-or-later
// Перо, маркер и ластик. Штрих виден сразу (SVG поверх листа), в файл уходит одним действием журнала.
// Перо пишет с нажимом; обратный конец пера стирает; если перо уже встречалось, палец только листает (ладонь не чертит).

import { call } from './engine';
import type { InkStroke, ObjectOp } from './engine-types';
import { curve, distance, outline, simplify, widthAt, type Sample } from './stroke';

export type Tool = 'pen' | 'marker' | 'eraser' | 'wipe';

export interface PenHost {
  root: HTMLElement;
  size(page: number): { w: number; h: number };
  act(op: ObjectOp): void;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Насколько линия за один шаг догоняет указатель (1 — без стабилизации). */
const FOLLOW = 0.55;

interface Draw { pointer: number; page: number; frame: HTMLElement; tool: Tool; points: [number, number, number][]; layer: SVGSVGElement; path: SVGPathElement;
  /** Только у ластика: штрихи страницы, чтение их и то, что уже задето. */
  inks?: InkStroke[]; loaded?: Promise<void>; doomed: Set<number>;
  /** Последнее положение указателя как есть (`points` — сглаженные) и ждущая перерисовка. */
  raw?: [number, number, number]; frameAsked?: number }

export class Pen {
  tool: Tool | null = null;
  color = '#1f3fbf';
  markerColor = '#ffd400';
  width = 1.6;
  private draw: Draw | null = null;
  private scroll: { pointer: number; x: number; y: number } | null = null;
  private penSeen = false;

  constructor(private host: PenHost) {
    host.root.addEventListener('pointerdown', (e) => this.down(e));
    host.root.addEventListener('pointermove', (e) => this.move(e));
    host.root.addEventListener('pointerup', (e) => void this.up(e, false));
    host.root.addEventListener('pointercancel', (e) => void this.up(e, true));
  }

  setTool(tool: Tool | null): void {
    this.abort();
    this.tool = tool;
    this.host.root.classList.toggle('inking', !!tool);
    this.host.root.classList.toggle('erasing', tool === 'eraser' || tool === 'wipe');
  }

  /** Бросить незаконченный штрих (смена инструмента или документа). */
  abort(): void {
    if (this.draw?.frameAsked) cancelAnimationFrame(this.draw.frameAsked);
    this.draw?.layer.remove();
    this.draw = null;
    this.scroll = null;
  }

  private down(e: PointerEvent): void {
    if (!this.tool) return;
    if (e.pointerType === 'pen') this.penSeen = true;
    if (e.pointerType === 'touch' && this.penSeen) {
      this.scroll = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    // Второй палец или ладонь во время штриха не мешают.
    if (this.draw) return;
    const rubber = (e.buttons & 32) !== 0 || e.button === 5;
    if (e.button !== 0 && !rubber) return;
    const frame = (e.target as HTMLElement).closest<HTMLElement>('.sheet');
    if (!frame) return;
    e.preventDefault();
    const page = Number(frame.dataset.sheet);
    const size = this.host.size(page);
    const tool = rubber ? 'eraser' : this.tool;
    const layer = document.createElementNS(SVG, 'svg');
    layer.setAttribute('class', `ink-layer ${tool}`);
    layer.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
    const path = document.createElementNS(SVG, 'path');
    if (tool !== 'eraser') {
      path.setAttribute('fill', tool === 'wipe' ? '#ffffff' : tool === 'marker' ? this.markerColor : this.color);
      if (tool === 'marker') path.setAttribute('fill-opacity', '0.45');
    }
    layer.append(path);
    frame.append(layer);
    this.draw = { pointer: e.pointerId, page, frame, tool, points: [], layer, path, doomed: new Set() };
    try { this.host.root.setPointerCapture(e.pointerId); } catch { /* указатель уже отпущен */ }
    if (tool === 'eraser') {
      const draw = this.draw;
      draw.loaded = call('inks', page).then((list) => {
        draw.inks = list;
        draw.points.forEach((_, i) => this.rub(draw, i));
      });
    }
    this.add(e);
  }

  private add(e: PointerEvent): void {
    const d = this.draw!;
    const r = d.frame.getBoundingClientRect();
    let x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    let pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    d.raw = [x, y, pressure];
    const last = d.points.at(-1);
    if (last && d.tool !== 'eraser') {
      // Стабилизация: линия чуть тянется за указателем и не повторяет мелкую дрожь. Нажим выравниваем сильнее.
      x = last[0] + (x - last[0]) * FOLLOW;
      y = last[1] + (y - last[1]) * FOLLOW;
      pressure = last[2] + (pressure - last[2]) * 0.35;
    }
    const size = this.host.size(d.page);
    // Точки ближе трети пункта ничего не добавляют, а файл растёт.
    if (last && Math.hypot((x - last[0]) * size.w, (y - last[1]) * size.h) < 0.35) return;
    d.points.push([x, y, pressure]);
    if (d.tool === 'eraser') this.rub(d, d.points.length - 1);
    // Перерисовка — не чаще кадра экрана: иначе на длинном штрихе линия отстаёт и идёт рывками.
    else d.frameAsked ||= requestAnimationFrame(() => { d.frameAsked = 0; if (this.draw === d) this.preview(d); });
  }

  /** Точки штриха в пунктах страницы; `done` — указатель отпущен: дотянуть до него и убрать дрожь. */
  private shape(d: Draw, done: boolean): Sample[] {
    const size = this.host.size(d.page);
    const all = done && d.raw ? [...d.points, d.raw] : d.points;
    let line = all.map(([x, y, p]) => ({ x: x * size.w, y: y * size.h, p }));
    if (done) line = simplify(line, 0.55);
    return curve(line, 1.5);
  }

  private preview(d: Draw): void {
    let s = '';
    const f = (...n: number[]) => n.map((v) => v.toFixed(2)).join(' ');
    outline(this.shape(d, false).map(({ x, y, p }) => ({ x, y, w: d.tool === 'marker' ? this.width * 7 : d.tool === 'wipe' ? this.width * 7 : widthAt(this.width, p) })), {
      move: (x, y) => { s += `M${f(x, y)}`; },
      line: (x, y) => { s += `L${f(x, y)}`; },
      curve: (a, b, c, e2, x, y) => { s += `C${f(a, b, c, e2, x, y)}`; },
      close: () => { s += 'Z'; },
    });
    d.path.setAttribute('d', s);
  }

  /** Стиратель: след кисти раскладывается на квадраты, по ним движок удаляет содержимое. */
  private wipe(page: number, line: Sample[], width: number): void {
    const size = this.host.size(page);
    const rects: { x: number; y: number; w: number; h: number }[] = [];
    const add = (x: number, y: number) => rects.push({ x: (x - width / 2) / size.w, y: (y - width / 2) / size.h, w: width / size.w, h: width / size.h });
    // Квадраты кладутся вдоль всего следа внахлёст: у прямой линии точек всего две.
    let last = line[0];
    add(last.x, last.y);
    let left = width * 0.6;
    for (const q of line.slice(1)) {
      let len = Math.hypot(q.x - last.x, q.y - last.y);
      while (len >= left) {
        const k = left / len;
        last = { x: last.x + (q.x - last.x) * k, y: last.y + (q.y - last.y) * k, p: 0.5 };
        add(last.x, last.y);
        len -= left;
        left = width * 0.6;
      }
      left -= len;
      last = q;
    }
    add(last.x, last.y);
    this.host.act({ t: 'wipe', page, rects, stroke: { points: line.map((q): [number, number] => [q.x / size.w, q.y / size.h]), width } });
  }

  /** Ластик: стирает штрихи целиком; задетые подсвечиваются, удаляются по отпусканию. */
  private rub(d: Draw, i: number): void {
    if (!d.inks) return;
    const size = this.host.size(d.page);
    const [x, y] = d.points[i];
    const [px, py] = d.points[i - 1] ?? d.points[i];
    for (const ink of d.inks) {
      if (d.doomed.has(ink.k)) continue;
      const reach = 6 + ink.width / 2;
      const hit = ink.paths.some((path) => path.some(([ax, ay], n) => {
        const [bx, by] = path[n + 1] ?? [ax, ay];
        // Проверяем и начало, и середину шага ластика: быстрое движение не должно перепрыгивать штрих.
        return [[x, y], [(x + px) / 2, (y + py) / 2]].some(([qx, qy]) => distance(qx * size.w, qy * size.h, ax * size.w, ay * size.h, bx * size.w, by * size.h) <= reach);
      }));
      if (!hit) continue;
      d.doomed.add(ink.k);
      for (const path of ink.paths) {
        const line = document.createElementNS(SVG, 'polyline');
        line.setAttribute('points', path.map(([ax, ay]) => `${ax * size.w},${ay * size.h}`).join(' '));
        line.setAttribute('stroke-width', String(ink.width + 3));
        d.layer.append(line);
      }
    }
  }

  private move(e: PointerEvent): void {
    if (this.scroll?.pointer === e.pointerId) {
      this.host.root.scrollBy(this.scroll.x - e.clientX, this.scroll.y - e.clientY);
      this.scroll = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    if (this.draw?.pointer !== e.pointerId) return;
    const many = e.getCoalescedEvents?.() ?? [];
    for (const one of many.length ? many : [e]) this.add(one);
  }

  private async up(e: PointerEvent, cancelled: boolean): Promise<void> {
    if (this.scroll?.pointer === e.pointerId) { this.scroll = null; return; }
    const d = this.draw;
    if (!d || d.pointer !== e.pointerId) return;
    this.draw = null;
    // Ластиком провели быстрее, чем прочитаны штрихи: дожидаемся, а не бросаем.
    await d.loaded;
    if (cancelled || (d.tool === 'eraser' ? !d.doomed.size : !d.points.length)) { d.layer.remove(); return; }
    // Слой остаётся до перерисовки страницы, чтобы штрих не мигал.
    d.layer.classList.add('sent');
    if (d.tool === 'eraser') this.host.act({ t: 'unink', page: d.page, annots: [...d.doomed] });
    else {
      if (d.frameAsked) cancelAnimationFrame(d.frameAsked);
      const size = this.host.size(d.page);
      const shaped = this.shape(d, true);
      const points = shaped.map(({ x, y, p }): [number, number, number] => [x / size.w, y / size.h, p]);
      if (d.tool === 'wipe') { this.wipe(d.page, shaped, this.width * 7); return; }
      this.host.act({ t: 'ink', page: d.page, points, color: d.tool === 'marker' ? this.markerColor : this.color, width: d.tool === 'marker' ? this.width * 7 : this.width, marker: d.tool === 'marker' });
    }
  }
}
