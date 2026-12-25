// SPDX-License-Identifier: AGPL-3.0-or-later
// Область «Формат фигуры» (как в PowerPoint): заливка, контур со стрелками, тень; цвет и прозрачность.
// Применяется ко всем выделенным фигурам; изменение одного поля — один шаг отмены.

import { EMU_PER_PT, type Fill, type Line, type LineEnd, type Obj, type Shadow } from './model';
import { CM, setCrop, type Crop } from './objformat';
import { DEFAULT_SHADOW, patchShadow } from './shadow';

export interface ShapeHost {
  /** Выделенные объекты (группы раскрыты). */
  objs(): Obj[];
  /** Выделенные объекты как есть (для размера и положения). */
  top(): Obj[];
  edit(fn: () => void): void;
}

let host: ShapeHost | undefined;
let pane: HTMLElement | null = null;

export function initShapePanel(h: ShapeHost): void {
  host = h;
  const work = document.getElementById('work');
  if (!work) return;
  pane = document.createElement('aside');
  pane.className = 'animpane shapepane';
  pane.id = 'shapepane';
  pane.hidden = true;
  pane.setAttribute('aria-label', 'Формат фигуры');
  // Изменение поля по Enter и при уходе из него.
  pane.addEventListener('keydown', (e) => { if (e.key === 'Enter') (e.target as HTMLElement).blur(); });
  work.append(pane);
}

export const shapePaneOpen = (): boolean => !!pane && !pane.hidden;

export function toggleShapePane(open?: boolean): void {
  if (!pane) return;
  pane.hidden = open === undefined ? !pane.hidden : !open;
  renderShapePane();
}

const hasFill = (o: Obj) => o.kind === 'shape' || o.kind === 'text';
const hasLine = (o: Obj) => hasFill(o) || o.kind === 'pic';
const isOpen = (o: Obj) => o.kind === 'shape' && /^line$|Connector/.test(o.geom ?? '');

const rgb = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) : fallback).toLowerCase();
/** Прозрачность, %: из двух последних знаков #RRGGBBAA. */
const clearOf = (c: string | undefined) => (c && c.length === 9 ? Math.round(100 - (parseInt(c.slice(7), 16) / 255) * 100) : 0);
const withClear = (c: string, t: number) => (t > 0 ? `${c.slice(0, 7)}${Math.round((1 - Math.min(t, 100) / 100) * 255).toString(16).padStart(2, '0')}` : c.slice(0, 7)).toUpperCase();

const DASHES: [string, string][] = [['', 'Сплошная'], ['sysDot', 'Точки'], ['dot', 'Редкие точки'], ['sysDash', 'Короткий штрих'], ['dash', 'Штрих'], ['lgDash', 'Длинный штрих'], ['dashDot', 'Штрих-пунктир']];
const ENDS: [string, string][] = [['', 'Нет'], ['triangle', 'Треугольник'], ['arrow', 'Открытая'], ['stealth', 'Острая'], ['diamond', 'Ромб'], ['oval', 'Круг']];
const SIZES: [string, string][] = [['sm', 'Малая'], ['med', 'Средняя'], ['lg', 'Большая']];

const select = (k: string, label: string, options: [string, string][], value: string) =>
  `<label class="sp-row"><span>${label}</span><select data-k="${k}">${options.map(([v, t]) => `<option value="${v}"${v === value ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
const colorRow = (k: string, label: string, value: string) => `<label class="sp-row"><span>${label}</span><input type="color" data-k="${k}" value="${value}"></label>`;
const numRow = (k: string, label: string, value: number, max: number, step = 1) =>
  `<label class="sp-row"><span>${label}</span><input type="number" data-k="${k}" min="0" max="${max}" step="${step}" value="${Math.round(value * 100) / 100}"></label>`;

export function renderShapePane(): void {
  if (!pane || !host || pane.hidden) return;
  // Пока идёт выбор цвета или набор числа, область не перерисовываем.
  if (document.activeElement instanceof HTMLInputElement && pane.contains(document.activeElement) && pane.dataset.sig === signature()) return;
  pane.dataset.sig = signature();
  const list = host.objs();
  const o = list.find(hasFill) ?? list.find(hasLine);
  let html = '<div class="ap-head"><b>Формат фигуры</b><button class="ap-x" title="Закрыть" aria-label="Закрыть">×</button></div><div class="sp-body">';
  const first = host.top()[0];
  if (!first) html += '<p class="ap-empty">Выделите объект на слайде.</p>';
  if (o) {
    if (hasFill(o) && !isOpen(o)) {
      const f = o.fill;
      const kind = !f ? 'none' : typeof f === 'string' ? 'solid' : 'pic' in f ? 'pic' : 'grad';
      html += '<h4>Заливка</h4>' + select('fill', 'Вид', [['none', 'Нет заливки'], ['solid', 'Сплошная'], ['grad', 'Градиент'], ...(kind === 'pic' ? [['pic', 'Рисунок'] as [string, string]] : [])], kind);
      if (typeof f === 'string') html += colorRow('fill.color', 'Цвет', rgb(f, '#4472c4')) + numRow('fill.clear', 'Прозрачность, %', clearOf(f), 100);
      else if (f && !('pic' in f)) {
        const a = f.stops[0]?.color, b = f.stops.at(-1)?.color;
        html += colorRow('grad.from', 'Цвет 1', rgb(a, '#4472c4')) + colorRow('grad.to', 'Цвет 2', rgb(b, '#ffffff')) + numRow('grad.angle', 'Угол, °', f.angle, 359) + numRow('grad.clear', 'Прозрачность, %', clearOf(a), 100);
      }
    }
    if (hasLine(o)) {
      const l = o.line;
      html += `<h4>${o.kind === 'pic' ? 'Граница' : 'Контур'}</h4>` + select('line', 'Вид', [['none', 'Нет линии'], ['solid', 'Линия']], l ? 'solid' : 'none');
      if (l) {
        html += colorRow('line.color', 'Цвет', rgb(l.color, '#2f528f')) + numRow('line.clear', 'Прозрачность, %', clearOf(l.color), 100)
          + numRow('line.width', 'Толщина, пт', l.width / EMU_PER_PT, 1584, 0.25) + select('line.dash', 'Штрих', DASHES, l.dash ?? '');
        if (isOpen(o)) for (const [end, label] of [['head', 'начале'], ['tail', 'конце']] as const) {
          html += select(`${end}.t`, `Стрелка в ${label}`, ENDS, l[end]?.t ?? '');
          if (l[end]) html += select(`${end}.size`, 'Размер', SIZES, l[end]!.w ?? 'med');
        }
      }
    }
    const s = o.shdw ?? DEFAULT_SHADOW;
    html += `<h4>Тень</h4><label class="sp-row"><span>Показывать</span><input type="checkbox" data-k="shadow"${o.shadow ? ' checked' : ''}></label>`;
    if (o.shadow) {
      html += colorRow('shadow.color', 'Цвет', rgb(s.color, '#000000')) + numRow('shadow.clear', 'Прозрачность, %', clearOf(s.color), 100)
        + numRow('shadow.blur', 'Размытие, пт', s.blur / EMU_PER_PT, 100, 0.5) + numRow('shadow.dist', 'Расстояние, пт', s.dist / EMU_PER_PT, 200, 0.5) + numRow('shadow.dir', 'Угол, °', s.dir, 359);
    }
  }
  if (first) html += sizeHtml(first);
  pane.innerHTML = `${html}</div>`;
  pane.querySelector<HTMLButtonElement>('.ap-x')!.onclick = () => toggleShapePane(false);
  for (const el of pane.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]')) {
    el.onchange = () => {
      const value = el instanceof HTMLInputElement && el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value;
      if (el instanceof HTMLInputElement && el.type === 'number' && !Number.isFinite(Number(value || NaN))) return;
      el.blur();
      apply(el.dataset.k!, value);
    };
  }
}

const signature = (): string => (host?.top() ?? []).map((o) => o.id).join(',');

const cm = (v: number): number => Math.round((v / CM) * 100) / 100;

/** «Размер и положение» и обрезка рисунка: значения первого выделенного, изменённое поле пишется всем. */
function sizeHtml(o: Obj): string {
  const field = (k: string, label: string, value: number) => `<label class="sp-row"><span>${label}</span><input id="of-${k}" type="number" step="0.1" data-k="size.${k}" value="${value}"></label>`;
  let out = '<h4 id="sp-size">Размер, см</h4>' + field('w', 'Ширина', cm(o.w)) + field('h', 'Высота', cm(o.h)) + field('rot', 'Поворот, °', Math.round((o.rot ?? 0) * 100) / 100)
    + '<h4>Положение, см</h4>' + field('x', 'Слева', cm(o.x)) + field('y', 'Сверху', cm(o.y));
  if (o.kind === 'pic') {
    const [l, t, r, b] = o.crop ?? [0, 0, 0, 0];
    const fw = o.w / Math.max(1 - l - r, 0.01), fh = o.h / Math.max(1 - t - b, 0.01);
    out += '<h4>Обрезка, см</h4>' + field('cl', 'Слева', cm(l * fw)) + field('ct', 'Сверху', cm(t * fh)) + field('cr', 'Справа', cm(r * fw)) + field('cb', 'Снизу', cm(b * fh));
  }
  return out;
}

function applySize(o: Obj, k: string, n: number): void {
  if (k === 'x' || k === 'y') o[k] = Math.round(n * CM);
  else if (k === 'w' || k === 'h') o[k] = Math.max(9525, Math.round(n * CM));
  else if (k === 'rot') { const a = ((n % 360) + 360) % 360; if (a) o.rot = a; else delete o.rot; }
  else if (o.kind === 'pic') {
    const i = ['cl', 'ct', 'cr', 'cb'].indexOf(k);
    const [l, t, r, b] = o.crop ?? [0, 0, 0, 0];
    const full = i % 2 ? o.h / Math.max(1 - t - b, 0.01) : o.w / Math.max(1 - l - r, 0.01);
    const next: Crop = [l, t, r, b];
    next[i] = (n * CM) / full;
    setCrop(o, { ...o }, next);
  }
}

/** Применить одно поле ко всем выделенным. */
function apply(key: string, value: string): void {
  if (!host) return;
  const list = host.objs();
  const n = Number(value.replace(',', '.'));
  const top = host.top();
  host.edit(() => {
    if (key.startsWith('size.')) { if (value.trim() && Number.isFinite(n)) top.forEach((o) => applySize(o, key.slice(5), n)); return; }
    for (const o of list) {
      const [group, field] = key.split('.');
      if (group === 'fill' && hasFill(o)) o.fill = fillWith(o.fill, field, value);
      else if (group === 'grad' && hasFill(o) && o.fill && typeof o.fill === 'object' && !('pic' in o.fill)) {
        const g = { angle: o.fill.angle, stops: o.fill.stops.map((s) => ({ ...s })) };
        if (field === 'angle') g.angle = ((n % 360) + 360) % 360;
        else if (field === 'clear') g.stops.forEach((s) => { s.color = withClear(s.color, n); });
        else { const s = g.stops[field === 'from' ? 0 : g.stops.length - 1]; s.color = withClear(value, clearOf(s.color)); }
        o.fill = g;
      } else if (group === 'line' && hasLine(o)) o.line = lineWith(o.line, field, value);
      else if ((group === 'head' || group === 'tail') && o.line && isOpen(o)) {
        const line = { ...o.line };
        const end: LineEnd | undefined = field === 't' ? (value ? { ...(line[group] ?? { w: 'med', l: 'med' }), t: value } : undefined) : line[group] && { ...line[group]!, w: value, l: value };
        if (end) line[group] = end; else delete line[group];
        o.line = line;
      } else if (group === 'shadow' && hasLine(o)) {
        if (!field) o.shadow = value === '1' || undefined;
        else {
          const s: Shadow = { ...(o.shdw ?? DEFAULT_SHADOW) };
          if (field === 'color') s.color = withClear(value, clearOf(s.color));
          else if (field === 'clear') s.color = withClear(s.color, n);
          else if (field === 'dir') s.dir = ((n % 360) + 360) % 360;
          else s[field as 'blur' | 'dist'] = Math.max(0, Math.round(n * EMU_PER_PT));
          o.shdw = s;
        }
        if (o.shadow) o.shdw ??= { ...DEFAULT_SHADOW };
        if (o.fx) o.fx = patchShadow(o.fx, o.shadow ? o.shdw! : null) || undefined;
      }
    }
  });
}

function fillWith(f: Fill | undefined, field: string | undefined, value: string): Fill | undefined {
  const base = typeof f === 'string' ? f : f && !('pic' in f) ? f.stops[0]?.color ?? '#4472C4' : '#4472C4';
  if (!field) {
    if (value === 'none') return null;
    if (value === 'solid') return base;
    if (value === 'grad') return { angle: 90, stops: [{ pos: 0, color: base }, { pos: 1, color: '#FFFFFF' }] };
    return f;
  }
  return field === 'color' ? withClear(value, clearOf(base)) : withClear(base, Number(value));
}

function lineWith(l: Line | null | undefined, field: string | undefined, value: string): Line | null {
  if (!field) return value === 'none' ? null : l ?? { color: '#2F528F', width: EMU_PER_PT };
  const out: Line = { ...(l ?? { color: '#2F528F', width: EMU_PER_PT }) };
  if (field === 'color') out.color = withClear(value, clearOf(out.color));
  else if (field === 'clear') out.color = withClear(out.color, Number(value));
  else if (field === 'width') out.width = Math.max(0, Math.round(Number(value) * EMU_PER_PT));
  else if (value) out.dash = value;
  else delete out.dash;
  return out;
}
