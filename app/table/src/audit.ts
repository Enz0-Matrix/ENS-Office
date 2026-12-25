// SPDX-License-Identifier: AGPL-3.0-or-later
// Вкладка «Формулы», «Зависимости формул», как в Excel: стрелки влияющих и зависимых ячеек и «Вычислить формулу».
// Книгу эти команды не меняют: стрелки — только на экране.

import { columnName, type Model } from './engine';
import { modal, overlay } from './data-tools';

/** Откуда стрелка: ячейка или диапазон, на который ссылается формула. */
export interface Area { sheet: number; r1: number; c1: number; r2: number; c2: number }
export interface Cell { sheet: number; row: number; column: number }
export interface TraceArrow { from: Area; to: Cell }

export interface AuditHost {
  model(): Model;
  cell(): Cell;
  redraw(): void;
  toast(text: string): void;
  focus(): void;
}

/** Сколько ячеек одного диапазона смотреть при раскрытии следующего уровня и сколько всего стрелок держать. */
const MAX_CELLS = 5000, MAX_ARROWS = 2000;

export function precedentsOf(model: Model, cell: Cell): Area[] {
  const flat = model.getPrecedents(cell.sheet, cell.row, cell.column);
  const out: Area[] = [];
  for (let i = 0; i + 4 < flat.length; i += 5) out.push({ sheet: flat[i], r1: flat[i + 1], c1: flat[i + 2], r2: flat[i + 3], c2: flat[i + 4] });
  return out;
}

export function dependentsOf(model: Model, cell: Cell): Cell[] {
  const flat = model.getDependents(cell.sheet, cell.row, cell.column);
  const out: Cell[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) out.push({ sheet: flat[i], row: flat[i + 1], column: flat[i + 2] });
  return out;
}

const single = (c: Cell): Area => ({ sheet: c.sheet, r1: c.row, c1: c.column, r2: c.row, c2: c.column });
const contains = (a: Area, c: Cell) => a.sheet === c.sheet && c.row >= a.r1 && c.row <= a.r2 && c.column >= a.c1 && c.column <= a.c2;
const cellKey = (c: Cell) => `${c.sheet}:${c.row}:${c.column}`;
const arrowKey = (a: TraceArrow) => `${a.from.sheet}:${a.from.r1}:${a.from.c1}:${a.from.r2}:${a.from.c2}>${cellKey(a.to)}`;

export class Trace {
  private list: TraceArrow[] = [];
  private book: Model | null = null;
  constructor(private host: AuditHost) {}

  /** Стрелки, которые всё ещё соответствуют формулам: после правки, отмены или смены книги лишние пропадают. */
  arrows(): TraceArrow[] {
    if (!this.list.length) return this.list;
    const model = this.host.model();
    if (model !== this.book) return (this.list = []);
    const known = new Map<string, Set<string>>();
    this.list = this.list.filter((a) => {
      let set = known.get(cellKey(a.to));
      if (!set) {
        let areas: Area[] = [];
        try { areas = precedentsOf(model, a.to); } catch { /* лист удалён */ }
        known.set(cellKey(a.to), set = new Set(areas.map((from) => arrowKey({ from, to: a.to }))));
      }
      return set.has(arrowKey(a));
    });
    return this.list;
  }

  clear(): void { this.list = []; this.host.redraw(); }

  /** Каждое нажатие добавляет следующий уровень, как в Excel. */
  show(kind: 'precedents' | 'dependents'): void {
    const model = this.host.model(), start = this.host.cell();
    if (model !== this.book) { this.list = []; this.book = model; }
    const current = this.arrows();
    const have = new Set(current.map(arrowKey));
    const added: TraceArrow[] = [];
    const seen = new Set<string>();
    let level: Cell[] = [start];
    // Идём по уже показанным стрелкам, пока не найдётся уровень с новыми.
    while (level.length && !added.length) {
      const next: Cell[] = [];
      for (const cell of level) {
        if (seen.has(cellKey(cell)) || current.length + added.length >= MAX_ARROWS) continue;
        seen.add(cellKey(cell));
        const found: TraceArrow[] = kind === 'precedents'
          ? precedentsOf(model, cell).map((from) => ({ from, to: cell }))
          : dependentsOf(model, cell).map((to) => ({ from: precedentsOf(model, to).find((a) => contains(a, cell)) ?? single(cell), to }));
        for (const a of found) {
          if (!have.has(arrowKey(a))) { have.add(arrowKey(a)); added.push(a); }
          if (kind === 'dependents') next.push(a.to);
          else next.push(...cellsIn(a.from));
        }
      }
      level = next;
    }
    if (!added.length) {
      this.host.toast(kind === 'precedents'
        ? (current.length ? 'Все влияющие ячейки уже показаны.' : 'В формуле нет ссылок на ячейки: стрелки строить не от чего.')
        : (current.length ? 'Все зависимые ячейки уже показаны.' : 'Ни одна формула не ссылается на эту ячейку.'));
      return;
    }
    this.list = current.concat(added).slice(0, MAX_ARROWS);
    const sheet = start.sheet;
    if (added.some((a) => a.from.sheet !== sheet || a.to.sheet !== sheet)) this.host.toast('Есть связи с другими листами: они отмечены пунктиром и значком листа.');
    this.host.redraw();
  }
}

function cellsIn(a: Area): Cell[] {
  const out: Cell[] = [];
  for (let row = a.r1; row <= a.r2 && out.length < MAX_CELLS; row++) {
    for (let column = a.c1; column <= a.c2 && out.length < MAX_CELLS; column++) out.push({ sheet: a.sheet, row, column });
    if (a.r2 - a.r1 > MAX_CELLS && row - a.r1 >= MAX_CELLS) break;
  }
  return out;
}

type Rect = { x: number; y: number; w: number; h: number };
const BLUE = '#1f5fd0', OFF = '#222';

/** Рисует стрелки листа `sheet`; `rect` — прямоугольник ячейки на холсте. */
export function drawArrows(ctx: CanvasRenderingContext2D, arrows: TraceArrow[], sheet: number, rect: (row: number, column: number) => Rect): void {
  if (!arrows.length) return;
  const centre = (r: Rect) => ({ x: r.x + Math.min(r.w / 2, 18), y: r.y + r.h / 2 });
  ctx.save();
  ctx.lineWidth = 1.5;
  for (const { from, to } of arrows) {
    const fromHere = from.sheet === sheet, toHere = to.sheet === sheet;
    if (!fromHere && !toHere) continue;
    let a = fromHere ? centre(rect(from.r1, from.c1)) : null;
    let b = toHere ? centre(rect(to.row, to.column)) : null;
    if (fromHere && (from.r1 !== from.r2 || from.c1 !== from.c2)) {
      const p = rect(from.r1, from.c1), q = rect(Math.min(from.r2, 1_048_576), Math.min(from.c2, 16_384));
      ctx.strokeStyle = BLUE;
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x + 0.5, p.y + 0.5, q.x + q.w - p.x - 1, q.y + q.h - p.y - 1);
      ctx.lineWidth = 1.5;
    }
    const color = a && b ? BLUE : OFF;
    const icon = !a || !b;
    a ??= { x: b!.x + 30, y: b!.y - 28 };
    b ??= { x: a.x + 30, y: a.y - 28 };
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.setLineDash(icon ? [4, 3] : []);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - 9 * Math.cos(angle - 0.4), b.y - 9 * Math.sin(angle - 0.4));
    ctx.lineTo(b.x - 9 * Math.cos(angle + 0.4), b.y - 9 * Math.sin(angle + 0.4));
    ctx.fill();
    ctx.beginPath();
    ctx.arc(a.x, a.y, 3, 0, 2 * Math.PI);
    ctx.fill();
    if (icon) {
      // Значок «другой лист»: маленькая таблица у свободного конца.
      const at = fromHere ? b : a;
      ctx.lineWidth = 1;
      ctx.fillStyle = '#fff';
      ctx.fillRect(at.x - 7, at.y - 6, 14, 12);
      ctx.strokeRect(at.x - 6.5, at.y - 5.5, 13, 11);
      ctx.beginPath();
      ctx.moveTo(at.x - 6.5, at.y - 1.5); ctx.lineTo(at.x + 6.5, at.y - 1.5);
      ctx.moveTo(at.x - 0.5, at.y - 5.5); ctx.lineTo(at.x - 0.5, at.y + 5.5);
      ctx.stroke();
      ctx.lineWidth = 1.5;
    }
  }
  ctx.restore();
}

/** Окно «Вычислить формулу»: по шагам, вычисляемая часть подчёркнута. */
export function evaluateDialog(host: AuditHost): void {
  const model = host.model(), at = host.cell();
  const data = model.getEvaluationSteps(at.sheet, at.row, at.column) as { steps: { formula: string; start: number; end: number }[]; result: string } | undefined;
  if (!data) { host.toast('В ячейке нет формулы: вычислять нечего.'); return; }
  const close = () => { overlay().hidden = true; host.focus(); };
  const sheetName = model.getWorksheetsProperties()[at.sheet].name;
  const m = modal(`<h2>Вычислить формулу</h2>
    <p data-f="where"></p>
    <div data-f="formula" aria-live="polite" style="font-family:monospace;border:1px solid var(--border, #999);padding:8px;min-height:4.5em;max-height:40vh;overflow:auto;white-space:pre-wrap;word-break:break-all"></div>
    <p data-f="note" style="color:var(--muted)">Подчёркнутая часть вычисляется следующим нажатием.</p>
    <div class="rec-actions"><button data-act="step" class="primary">Вычислить</button><button data-act="restart">Сначала</button><button data-act="cancel">Закрыть</button></div>`, close);
  m.querySelector('[data-f="where"]')!.textContent = `Ячейка ${sheetName}!${columnName(at.column)}${at.row}`;
  const box = m.querySelector<HTMLElement>('[data-f="formula"]')!;
  const step = m.querySelector<HTMLButtonElement>('[data-act="step"]')!;
  let index = 0;
  const show = () => {
    const s = data.steps[index];
    box.replaceChildren();
    if (s) {
      const u = document.createElement('u');
      u.textContent = s.formula.slice(s.start, s.end);
      box.append(s.formula.slice(0, s.start), u, s.formula.slice(s.end));
    } else box.textContent = `=${data.result}`;
    step.disabled = !s;
  };
  step.addEventListener('click', () => { index++; show(); });
  m.querySelector('[data-act="restart"]')!.addEventListener('click', () => { index = 0; show(); step.focus(); });
  show();
  step.focus();
}
