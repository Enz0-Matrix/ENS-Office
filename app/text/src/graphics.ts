// SPDX-License-Identifier: AGPL-3.0-or-later
// Вставка → Иллюстрации: фигуры, значки, диаграммы, схемы (вместо SmartArt), видео-ссылка.
//
// Всё рисуется в SVG и вставляется картинкой PNG (вдвое чётче экрана): так документ одинаково выглядит в Word,
// LibreOffice и Р7, а в docx нет ничего, кроме обычного рисунка. Данные диаграммы и текст схемы пишутся в
// замещающий текст рисунка — их видно программам чтения с экрана и в свойствах рисунка в Word.

import { NodeSelection, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { FLOAT_FRONT, type Float } from './floats';
import { ICON_SET } from './icon-set';
import { schema } from './schema';
import { tableAt } from './tables-ui';
import { dialog, el, toast } from './ui';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = 'font-family="Arial, Helvetica, sans-serif"';

/** SVG → PNG (data URL) с двойной плотностью. */
export function svgToPng(svg: string, w: number, h: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Math.round(w * 2); c.height = Math.round(h * 2);
      const g = c.getContext('2d')!;
      g.scale(2, 2);
      g.drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Не удалось нарисовать изображение'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

/** Вставить готовую картинку у курсора; href — ссылка на рисунке (видео). */
/** Исходные данные диаграммы или схемы: по ним рисунок перерисовывается при правке («Изменить диаграмму»). */
export interface DiagramSpec {
  type: 'chart' | 'scheme';
  /** Диаграмма: bar, line, pie; схема: process, hierarchy, list. */
  kind: string;
  /** Название диаграммы (у схемы пусто). */
  title: string;
  /** Данные текстом: у диаграммы таблица с «;» (первая строка названия рядов), у схемы пункты с отступами. */
  text: string;
}


async function insertPicture(view: EditorView, svg: string, w: number, h: number, alt: string, href?: string, floating = true, shape: ShapeSpec | null = null, diagram: DiagramSpec | null = null): Promise<void> {
  const src = await svgToPng(svg, w, h);
  const { from, to } = view.state.selection;
  const img = schema.nodes.image.create({ src, width: Math.round(w), height: Math.round(h), alt, shape, diagram, ...(floating ? { float: FLOAT_FRONT } : {}) }, null, href ? [schema.marks.link.create({ href })] : []);
  view.dispatch(view.state.tr.replaceWith(from, to, img).scrollIntoView());
  view.focus();
}

// --- Фигуры

export const SHAPES: Record<string, { label: string; draw: (w: number, h: number, a: string) => string }> = {
  rect: { label: 'Прямоугольник', draw: (w, h, a) => `<rect x="2" y="2" width="${w - 4}" height="${h - 4}" ${a}/>` },
  round: { label: 'Скруглённый прямоугольник', draw: (w, h, a) => `<rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="${Math.min(w, h) / 6}" ${a}/>` },
  ellipse: { label: 'Овал', draw: (w, h, a) => `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2 - 2}" ry="${h / 2 - 2}" ${a}/>` },
  triangle: { label: 'Треугольник', draw: (w, h, a) => `<polygon points="${w / 2},2 ${w - 2},${h - 2} 2,${h - 2}" ${a}/>` },
  diamond: { label: 'Ромб', draw: (w, h, a) => `<polygon points="${w / 2},2 ${w - 2},${h / 2} ${w / 2},${h - 2} 2,${h / 2}" ${a}/>` },
  arrow: { label: 'Стрелка вправо', draw: (w, h, a) => `<polygon points="2,${h * 0.3} ${w * 0.65},${h * 0.3} ${w * 0.65},2 ${w - 2},${h / 2} ${w * 0.65},${h - 2} ${w * 0.65},${h * 0.7} 2,${h * 0.7}" ${a}/>` },
  star: { label: 'Звезда', draw: (w, h, a) => {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.4 : 1, t = -Math.PI / 2 + i * Math.PI / 5; pts.push(`${w / 2 + Math.cos(t) * (w / 2 - 2) * r},${h / 2 + Math.sin(t) * (h / 2 - 2) * r}`); }
    return `<polygon points="${pts.join(' ')}" ${a}/>`;
  } },
  callout: { label: 'Выноска', draw: (w, h, a) => `<path d="M4 2 H${w - 4} Q${w - 2} 2 ${w - 2} 6 V${h * 0.72} Q${w - 2} ${h * 0.75} ${w - 6} ${h * 0.75} H${w * 0.35} L${w * 0.18} ${h - 2} L${w * 0.22} ${h * 0.75} H6 Q2 ${h * 0.75} 2 ${h * 0.72} V6 Q2 2 6 2 Z" ${a}/>` },
  line: { label: 'Линия', draw: (w, h, a) => `<line x1="2" y1="${h / 2}" x2="${w - 2}" y2="${h / 2}" ${a.replace(/fill="[^"]*"/, '')}/>` },
};

export function shapeSvg(kind: string, w: number, h: number, fill: string, line: string, text: string): string {
  const a = `fill="${kind === 'line' ? 'none' : fill}" stroke="${line}" stroke-width="2"`;
  const t = text.trim() ? `<text x="${w / 2}" y="${(kind === 'callout' ? h * 0.38 : h / 2)}" text-anchor="middle" dominant-baseline="middle" font-size="${Math.max(10, Math.min(18, h / 4))}" ${FONT} fill="${contrast(fill)}">${esc(text.trim())}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${SHAPES[kind].draw(w, h, a)}${t}</svg>`;
}
const contrast = (hex: string) => { const n = parseInt(hex.replace('#', ''), 16); const l = ((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11; return l < 140 ? '#FFFFFF' : '#000000'; };

/** Доля ширины фигуры, доступная под текст (у овала, ромба и звезды углы пустые). */
const TEXT_ROOM: Record<string, number> = { ellipse: 0.74, diamond: 0.56, triangle: 0.56, star: 0.5, callout: 0.92 };

let measureCtx: CanvasRenderingContext2D | null = null;
/** Ширина строки в px для данного размера и начертания (через canvas; запасной расчёт, если canvas недоступен). */
function textWidth(t: string, size: number, bold: boolean, italic: boolean): number {
  measureCtx ??= typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!measureCtx) return t.length * size * 0.56;
  measureCtx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px Arial, Helvetica, sans-serif`;
  return measureCtx.measureText(t).width;
}

/** Строки текста фигуры с переносом по словам под ширину `maxW`; абзацы разделены переводом строки, у списка добавляется маркер или номер. */
export function shapeTextLines(spec: ShapeSpec, size: number, maxW: number): string[] {
  const out: string[] = [];
  const paras = spec.text.replace(/\r/g, '').split('\n').filter((x, i, a) => x.trim() || i < a.length - 1);
  let n = 0;
  for (const raw of paras) {
    const para = raw.trim();
    if (!para) { out.push(''); continue; }
    const mark = spec.list === 'bullet' ? '• ' : spec.list === 'number' ? `${++n}. ` : '';
    const words = para.split(/\s+/);
    let line = mark;
    let first = true;
    for (const w of words) {
      const test = line.trim() === mark.trim() && first ? line + w : `${line} ${w}`;
      if (!first && textWidth(test, size, !!spec.bold, !!spec.italic) > maxW) { out.push(line); line = (mark ? '   ' : '') + w; }
      else line = test;
      first = false;
    }
    out.push(line);
  }
  return out;
}

/** Текст внутри фигуры: цвет, размер, начертание, выравнивание, список, перенос по словам. Размер без указания подбирается (до 18 px). */
function shapeTextSvg(spec: ShapeSpec, kind: string, iw: number, ih: number): string {
  if (!spec.text.trim() || kind === 'line') return '';
  const area = kind === 'callout' ? ih * 0.72 : ih;
  const room = (TEXT_ROOM[kind] ?? 0.92) * iw;
  const padX = Math.max(4, (iw - room) / 2 + 4);
  const maxW = Math.max(10, iw - 2 * padX);
  const manual = Math.max(0, Math.min(200, Number(spec.fontSize) || 0));
  let size = manual || 18;
  let lines = shapeTextLines(spec, size, maxW);
  // Автоподбор: уменьшаем, пока текст не помещается по высоте (не меньше 8 px).
  while (!manual && size > 8 && lines.length * size * 1.2 > area - 6) { size -= 1; lines = shapeTextLines(spec, size, maxW); }
  const lh = size * 1.2;
  const total = lines.length * lh;
  const al = spec.align ?? 'center';
  const x = al === 'left' ? padX : al === 'right' ? iw - padX : iw / 2;
  const anchor = al === 'left' ? 'start' : al === 'right' ? 'end' : 'middle';
  const va = spec.valign ?? 'middle';
  const y0 = va === 'top' ? 3 : va === 'bottom' ? area - total - 3 : (area - total) / 2;
  const color = spec.textColor || (spec.noFill ? '#000000' : contrast(spec.fill));
  const deco = spec.underline ? ' text-decoration="underline"' : '';
  const tspans = lines.map((l, i) => `<tspan x="${x}" y="${(y0 + (i + 0.5) * lh).toFixed(1)}">${esc(l) || ' '}</tspan>`).join('');
  return `<text text-anchor="${anchor}" dominant-baseline="middle" font-size="${size}" ${FONT}${spec.bold ? ' font-weight="bold"' : ''}${spec.italic ? ' font-style="italic"' : ''}${deco} fill="${color}" xml:space="preserve">${tspans}</text>`;
}

/** Свойства фигуры: по ним картинка рисуется заново при любой правке (заливка, контур, эффекты, текст). */
export interface ShapeSpec {
  kind: string;
  fill: string;
  /** Без заливки. */
  noFill: boolean;
  /** Прозрачность заливки, 0 (сплошная) .. 90 (почти прозрачная), проценты. */
  transparency: number;
  line: string;
  /** Толщина контура, px; 0 — без контура. */
  lineW: number;
  shadow: boolean;
  glow: boolean;
  /** Сглаженные края. */
  soft?: boolean;
  /** Отражение под фигурой. */
  reflection?: boolean;
  text: string;
  /** Оформление текста внутри фигуры (всё необязательное: без полей текст чёрный или белый по заливке, размер подбирается). */
  textColor?: string | null;
  /** Размер шрифта, px; 0 или пусто — подбирается по размеру фигуры. */
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  /** Список: у каждой строки маркер или номер. */
  list?: 'none' | 'bullet' | 'number';
}

export const defaultShape = (kind = 'rect'): ShapeSpec => ({ kind, fill: '#4472C4', noFill: false, transparency: 0, line: '#2F528F', lineW: 2, shadow: false, glow: false, soft: false, reflection: false, text: '' });

/** Поля вокруг фигуры под тень и свечение, px. */
const FX_MARGIN = 10;

/** Общие эффекты вокруг содержимого (фигуры или картинки): тень, свечение, сглаживание краёв, отражение. */
export interface FxFlags { shadow: boolean; glow: boolean; soft?: boolean; reflection?: boolean }

/**
 * Собрать SVG размера w на h: содержимое `core(iw, ih)` (рисуется в своей системе координат 0..iw, 0..ih) с эффектами.
 * Поля вокруг оставляются под тень и свечение, нижняя часть высоты уходит под отражение. glowColor: цвет свечения.
 */
export function fxSvg(core: (iw: number, ih: number) => string, fx: FxFlags, w: number, h: number, glowColor: string): string {
  const any = fx.shadow || fx.glow || fx.soft;
  const m = any ? FX_MARGIN : 0;
  const iw = w - 2 * m;
  const total = h - 2 * m;
  // Отражение занимает нижнюю часть высоты: само содержимое ниже, чем без него.
  const ih = fx.reflection ? Math.round(total / 1.4) : total;
  const defs: string[] = [];
  if (fx.soft) defs.push('<filter id="fx-soft" x="-10%" y="-10%" width="120%" height="120%"><feMorphology in="SourceAlpha" operator="erode" radius="3" result="e"/><feGaussianBlur in="e" stdDeviation="3" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>');
  if (fx.glow) defs.push(`<filter id="fx-gl" x="-30%" y="-30%" width="170%" height="170%"><feGaussianBlur in="SourceAlpha" stdDeviation="4" result="b"/><feFlood flood-color="${glowColor}" flood-opacity=".75"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`);
  if (fx.shadow) defs.push('<filter id="fx-sh" x="-25%" y="-25%" width="160%" height="160%"><feDropShadow dx="3" dy="3" stdDeviation="2.6" flood-color="#000000" flood-opacity=".38"/></filter>');
  // Само содержимое: сначала сглаживание краёв, затем свечение.
  let body0 = `<g transform="translate(${m},${m})">${core(iw, ih)}</g>`;
  if (fx.soft) body0 = `<g filter="url(#fx-soft)">${body0}</g>`;
  if (fx.glow) body0 = `<g filter="url(#fx-gl)">${body0}</g>`;
  let body: string;
  if (fx.reflection) {
    // Отражение: перевёрнутая копия под содержимым, исчезающая вниз (маска с градиентом).
    const gap = 3;
    const axis = m + ih + gap / 2;
    defs.push(`<g id="shp">${body0}</g>`);
    defs.push(`<linearGradient id="rf-g" gradientUnits="userSpaceOnUse" x1="0" y1="${m + ih}" x2="0" y2="${m + ih * 0.55}"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`);
    defs.push(`<mask id="rf-m" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><g transform="translate(0,${2 * axis}) scale(1,-1)"><rect x="0" y="0" width="${w}" height="${m + ih}" fill="url(#rf-g)"/></g></mask>`);
    const main = fx.shadow ? '<g filter="url(#fx-sh)"><use href="#shp"/></g>' : '<use href="#shp"/>';
    body = `${main}<g mask="url(#rf-m)"><g transform="translate(0,${2 * axis}) scale(1,-1)"><use href="#shp"/></g></g>`;
  } else {
    body = fx.shadow ? `<g filter="url(#fx-sh)">${body0}</g>` : body0;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}</svg>`;
}

/** SVG фигуры по её свойствам: заливка, контур, текст и общие эффекты (`fxSvg`). */
export function shapeSvgSpec(spec: ShapeSpec, w: number, h: number): string {
  const kind = SHAPES[spec.kind] ? spec.kind : 'rect';
  const fill = kind === 'line' || spec.noFill ? 'none' : spec.fill;
  const op = kind === 'line' || spec.noFill ? '' : ` fill-opacity="${(1 - Math.min(90, Math.max(0, spec.transparency)) / 100).toFixed(2)}"`;
  const lw = Math.max(0, Math.min(20, spec.lineW));
  const a = `fill="${fill}"${op} stroke="${lw ? spec.line : 'none'}" stroke-width="${lw || 0}"`;
  return fxSvg((iw, ih) => {
    const t = shapeTextSvg(spec, kind, iw, ih);
    return SHAPES[kind].draw(iw, ih, a) + t;
  }, spec, w, h, spec.line);
}

export function shapeDialog(view: EditorView): void {
  dialog((box, close) => {
    box.classList.add('graphics-dialog');
    let kind = 'rect';
    const fill = el('input', { type: 'color', value: '#4472C4', ariaLabel: 'Заливка' });
    const line = el('input', { type: 'color', value: '#2F528F', ariaLabel: 'Контур' });
    const wIn = el('input', { type: 'number', value: '4', min: '0.5', max: '17', step: '0.5', ariaLabel: 'Ширина, см' });
    const hIn = el('input', { type: 'number', value: '2.5', min: '0.5', max: '25', step: '0.5', ariaLabel: 'Высота, см' });
    const text = el('input', { type: 'text', placeholder: 'Текст внутри (необязательно)', ariaLabel: 'Текст фигуры' });
    const preview = el('div', { class: 'gfx-preview' });
    const grid = el('div', { class: 'gfx-grid' });
    const size = () => [Math.max(20, Number(wIn.value) * 37.8), Math.max(10, Number(hIn.value) * 37.8)];
    const draw = () => {
      grid.replaceChildren(...Object.entries(SHAPES).map(([k, s]) => el('button', { class: k === kind ? 'on' : '', title: s.label, ariaLabel: s.label,
        innerHTML: shapeSvg(k, 40, 28, fill.value, line.value, ''), onclick: () => { kind = k; draw(); } })));
      const [w, h] = size();
      preview.innerHTML = shapeSvg(kind, w, h, fill.value, line.value, text.value);
    };
    for (const c of [fill, line, wIn, hIn, text]) c.addEventListener('input', draw);
    box.append(el('h2', { textContent: 'Фигура' }), grid,
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Заливка и контур' }), fill, line),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Размер, см' }), wIn, el('span', { textContent: '×' }), hIn),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Текст' }), text), preview,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: 'Вставить', onclick: () => {
        const [w, h] = size();
        close();
        const spec: ShapeSpec = { ...defaultShape(kind), fill: fill.value, line: line.value, text: text.value };
        void insertPicture(view, shapeSvgSpec(spec, w, h), w, h, `Фигура: ${SHAPES[kind].label.toLowerCase()}${text.value.trim() ? ` — ${text.value.trim()}` : ''}`, undefined, true, spec);
      } })));
    draw();
  }, false);
}

// --- Значки

export function iconSvg(raw: string, color: string, px: number): string {
  // Свои размер и цвет: у исходного значка уже есть width/height — заменяем, а не дублируем (иначе SVG не разберётся).
  const open = /<svg\b[^>]*>/.exec(raw)?.[0] ?? '<svg>';
  const attrs = open.replace(/\s(width|height|fill)="[^"]*"/g, '').replace(/^<svg/, `<svg width="${px}" height="${px}" fill="${color}"`);
  return raw.replace(open, attrs).replace(/fill="currentColor"/g, `fill="${color}"`);
}

export function iconsDialog(view: EditorView): void {
  dialog((box, close) => {
    box.classList.add('graphics-dialog');
    const search = el('input', { type: 'search', placeholder: 'Поиск: дом, почта, срок, закон…', ariaLabel: 'Поиск значка' });
    const color = el('input', { type: 'color', value: '#2F5496', ariaLabel: 'Цвет значка' });
    const size = el('select', { ariaLabel: 'Размер' }, new Option('Маленький (1 см)', '38'), new Option('Средний (2 см)', '76'), new Option('Крупный (3 см)', '113'));
    size.value = '76';
    const grid = el('div', { class: 'gfx-grid icons' });
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const list = ICON_SET.filter((i) => !q || i.words.includes(q) || i.name.includes(q));
      grid.replaceChildren(...(list.length ? list.map((i) => el('button', { title: i.words, ariaLabel: i.words, innerHTML: iconSvg(i.svg, color.value, 28), onclick: () => {
        const px = Number(size.value);
        close();
        void insertPicture(view, iconSvg(i.svg, color.value, px), px, px, `Значок: ${i.words.split(' ')[0]}`);
      } })) : [el('p', { textContent: 'Ничего не найдено.' })]));
    };
    search.addEventListener('input', draw);
    color.addEventListener('input', draw);
    box.append(el('h2', { textContent: 'Значки' }), search,
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Цвет и размер' }), color, size), grid,
      el('p', { class: 'hint', textContent: 'Щелчок вставляет значок у курсора. Набор Fluent UI (MIT), работает без интернета.' }),
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Закрыть', onclick: close })));
    draw();
  }, false);
}

// --- Диаграммы

export interface ChartData { labels: string[]; series: { name: string; values: number[] }[] }
const PALETTE = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47', '#264478', '#9E480E'];
const num = (s: string) => { const v = Number(s.replace(/\s/g, '').replace(',', '.').replace(/[%₽$€]/g, '')); return isNaN(v) ? null : v; };

/** Данные из таблицы: первая строка — названия рядов, первый столбец — подписи, остальное — числа. */
export function chartDataFromTable(view: EditorView): ChartData | null {
  const t = tableAt(view.state);
  if (!t) return null;
  const rows: string[][] = [];
  t.node.forEach((r) => { const cells: string[] = []; r.forEach((c) => cells.push(c.textContent.trim())); rows.push(cells); });
  return parseRows(rows);
}
/** Текст «Метка; Ряд1; Ряд2» по строкам (первая строка — заголовки) → данные. */
export function chartDataFromText(text: string): ChartData | null {
  return parseRows(text.split('\n').map((l) => l.split(/\t|;/).map((c) => c.trim())).filter((r) => r.some(Boolean)));
}
function parseRows(rows: string[][]): ChartData | null {
  if (rows.length < 2) return null;
  const head = rows[0];
  const body = rows.slice(1).filter((r) => r.slice(1).some((c) => num(c) != null));
  const cols = head.slice(1).map((_, i) => i + 1).filter((c) => body.some((r) => num(r[c] ?? '') != null));
  if (!body.length || !cols.length) return null;
  return { labels: body.map((r) => r[0] ?? ''), series: cols.map((c) => ({ name: head[c] || `Ряд ${c}`, values: body.map((r) => num(r[c] ?? '') ?? 0) })) };
}

export function chartSvg(kind: 'bar' | 'line' | 'pie', d: ChartData, title: string, W = 520, H = 300): string {
  const t = title.trim() ? `<text x="${W / 2}" y="20" text-anchor="middle" font-size="15" font-weight="bold" ${FONT}>${esc(title.trim())}</text>` : '';
  const top = title.trim() ? 34 : 12;
  if (kind === 'pie') {
    const s = d.series[0], total = s.values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = W * 0.36, cy = top + (H - top) / 2, r = Math.min(W * 0.3, (H - top) / 2 - 8);
    let a0 = -Math.PI / 2, parts = '', legend = '';
    s.values.forEach((v, i) => {
      const a1 = a0 + (Math.max(0, v) / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a: number) => `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
      parts += s.values.length === 1 ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${PALETTE[0]}"/>` : `<path d="M${cx},${cy} L${p(a0)} A${r},${r} 0 ${large} 1 ${p(a1)} Z" fill="${PALETTE[i % PALETTE.length]}" stroke="#fff" stroke-width="1.5"/>`;
      legend += `<rect x="${W * 0.7}" y="${top + 8 + i * 20}" width="12" height="12" fill="${PALETTE[i % PALETTE.length]}"/><text x="${W * 0.7 + 18}" y="${top + 18 + i * 20}" font-size="12" ${FONT}>${esc(d.labels[i])} — ${Math.round((v / total) * 100)}%</text>`;
      a0 = a1;
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${t}${parts}${legend}</svg>`;
  }
  const L = 52, R = d.series.length > 1 ? 130 : 16, B = 40, plotW = W - L - R, plotH = H - top - B;
  const all = d.series.flatMap((s) => s.values);
  const max = Math.max(0, ...all), min = Math.min(0, ...all);
  const step = niceStep((max - min) / 5 || 1);
  const hi = Math.ceil(max / step) * step, lo = Math.floor(min / step) * step;
  const y = (v: number) => top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  let grid = '';
  for (let v = lo; v <= hi + step / 2; v += step) grid += `<line x1="${L}" x2="${L + plotW}" y1="${y(v)}" y2="${y(v)}" stroke="#E0E0E0"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" ${FONT}>${fmt(v)}</text>`;
  const n = d.labels.length, band = plotW / n;
  let marks = '';
  if (kind === 'bar') {
    const bw = (band * 0.7) / d.series.length;
    d.series.forEach((s, k) => s.values.forEach((v, i) => {
      const x = L + i * band + band * 0.15 + k * bw;
      marks += `<rect x="${x}" y="${Math.min(y(v), y(0))}" width="${bw - 1}" height="${Math.abs(y(v) - y(0))}" fill="${PALETTE[k % PALETTE.length]}"/>`;
    }));
  } else {
    d.series.forEach((s, k) => {
      const pts = s.values.map((v, i) => `${L + i * band + band / 2},${y(v)}`);
      marks += `<polyline points="${pts.join(' ')}" fill="none" stroke="${PALETTE[k % PALETTE.length]}" stroke-width="2.5"/>` + pts.map((p) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="3.5" fill="${PALETTE[k % PALETTE.length]}"/>`).join('');
    });
  }
  const labels = d.labels.map((l, i) => `<text x="${L + i * band + band / 2}" y="${top + plotH + 16}" text-anchor="middle" font-size="11" ${FONT}>${esc(l.length > 14 ? l.slice(0, 13) + '…' : l)}</text>`).join('');
  const legend = d.series.length > 1 ? d.series.map((s, k) => `<rect x="${W - R + 10}" y="${top + 8 + k * 20}" width="12" height="12" fill="${PALETTE[k % PALETTE.length]}"/><text x="${W - R + 28}" y="${top + 18 + k * 20}" font-size="12" ${FONT}>${esc(s.name)}</text>`).join('') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${t}${grid}<line x1="${L}" x2="${L + plotW}" y1="${y(0)}" y2="${y(0)}" stroke="#808080"/>${marks}${labels}${legend}</svg>`;
}
function niceStep(raw: number): number { const p = 10 ** Math.floor(Math.log10(raw)); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString('ru-RU') : String(Math.round(v * 100) / 100).replace('.', ','));

/** Замещающий текст диаграммы: вид, заголовок и все данные строками — их видно в Word и программам чтения. */
export const chartAlt = (kind: string, title: string, d: ChartData) =>
  `Диаграмма (${{ bar: 'гистограмма', line: 'график', pie: 'круговая' }[kind]})${title ? `: ${title}` : ''}. ` +
  `${['', ...d.series.map((s) => s.name)].join('; ')}\n` + d.labels.map((l, i) => [l, ...d.series.map((s) => String(s.values[i]))].join('; ')).join('\n');

/** Данные диаграммы текстом (как в окне): первая строка названия рядов, дальше подпись и значения. */
export function chartToText(d: ChartData): string {
  return [['', ...d.series.map((s) => s.name)].join('; '), ...d.labels.map((l, i) => [l, ...d.series.map((s) => String(s.values[i]))].join('; '))].join('\n');
}

/** Выделенная диаграмма или схема с сохранёнными данными. */
function selectedDiagram(view: EditorView): { pos: number; node: import('prosemirror-model').Node; spec: DiagramSpec } | null {
  const sel = view.state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type !== schema.nodes.image) return null;
  const spec = sel.node.attrs.diagram as DiagramSpec | null;
  return spec ? { pos: sel.from, node: sel.node, spec } : null;
}

/** «Изменить диаграмму» / «Изменить схему»: открывает окно вставки с данными выделенного рисунка; «Применить» заменяет рисунок. */
export function editDiagram(view: EditorView): void {
  const cur = selectedDiagram(view);
  if (!cur) { toast('Выделите диаграмму или схему, вставленную через «Вставка». У старых и обычных рисунков данных нет, их можно только заменить.'); return; }
  if (cur.spec.type === 'chart') chartDialog(view, cur); else schemeDialog(view, cur);
}

/** Заменить картинку диаграммы или схемы на новую, сохранив положение, обтекание и поворот. */
async function replaceDiagram(view: EditorView, pos: number, svg: string, w: number, h: number, alt: string, spec: DiagramSpec): Promise<void> {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type !== schema.nodes.image) return;
  const src = await svgToPng(svg, w, h);
  const tr = view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, src, alt, width: Math.round(w), height: Math.round(h), diagram: spec, crop: null, fx: null, orig: null });
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
  view.focus();
}

export function chartDialog(view: EditorView, edit?: { pos: number; node: import('prosemirror-model').Node; spec: DiagramSpec }): void {
  const fromTable = edit ? null : chartDataFromTable(view);
  dialog((box, close) => {
    box.classList.add('graphics-dialog');
    const kind = el('select', { ariaLabel: 'Вид диаграммы' }, new Option('Гистограмма', 'bar'), new Option('График', 'line'), new Option('Круговая', 'pie')) as HTMLSelectElement;
    const title = el('input', { type: 'text', placeholder: 'Название диаграммы', ariaLabel: 'Название диаграммы', value: edit?.spec.title ?? '' });
    const data = el('textarea', { rows: 6, ariaLabel: 'Данные', value: edit ? edit.spec.text : fromTable ? '' : 'Квартал; План; Факт\nI; 100; 92\nII; 120; 131\nIII; 110; 105\nIV; 140; 150' });
    if (edit) kind.value = edit.spec.kind;
    const source = el('p', { class: 'hint' });
    const preview = el('div', { class: 'gfx-preview chart' });
    const current = (): ChartData | null => (data.value.trim() ? chartDataFromText(data.value) : fromTable);
    const draw = () => {
      const d = current();
      source.textContent = data.value.trim() ? 'Данные из поля ниже: первая строка — названия рядов, первый столбец — подписи; разделитель «;» или табуляция.' : 'Данные из таблицы под курсором. Чтобы ввести свои, заполните поле.';
      preview.innerHTML = d ? chartSvg(kind.value as 'bar', d, title.value) : '<p class="hint">Нет чисел для диаграммы.</p>';
    };
    for (const c of [kind, title, data]) { c.addEventListener('input', draw); c.addEventListener('change', draw); }
    box.append(el('h2', { textContent: edit ? 'Изменить диаграмму' : 'Диаграмма' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Вид' }), kind),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Название' }), title), source, data, preview,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: edit ? 'Применить' : 'Вставить', onclick: () => {
        const d = current();
        if (!d) { toast('Нет чисел для диаграммы.'); return; }
        close();
        const spec: DiagramSpec = { type: 'chart', kind: kind.value, title: title.value.trim(), text: chartToText(d) };
        if (edit) {
          // Размер прежний (его могли изменить мышью): диаграмма перерисовывается под него.
          const W = Number(edit.node.attrs.width) || 520, H = Number(edit.node.attrs.height) || 300;
          void replaceDiagram(view, edit.pos, chartSvg(kind.value as 'bar', d, title.value, W, H), W, H, chartAlt(kind.value, title.value.trim(), d), spec);
          return;
        }
        // Из таблицы — диаграмма встаёт сразу под таблицей.
        const t = !data.value.trim() ? tableAt(view.state) : null;
        if (t) {
          const tr = view.state.tr.insert(t.pos + t.node.nodeSize, schema.nodes.paragraph.create({ align: 'center' }));
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, t.pos + t.node.nodeSize + 1)));
        }
        void insertPicture(view, chartSvg(kind.value as 'bar', d, title.value), 520, 300, chartAlt(kind.value, title.value.trim(), d), undefined, true, null, spec);
      } })));
    draw();
  }, false);
}

// --- Схемы (вместо SmartArt): список строк → блоки

interface Item { text: string; level: number; kids: Item[] }
export function parseOutline(text: string): Item[] {
  const root: Item = { text: '', level: -1, kids: [] };
  const stack = [root];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    const level = Math.floor((raw.match(/^\s*/)![0].replace(/\t/g, '  ').length) / 2);
    const item: Item = { text: raw.trim().replace(/^[-•*]\s*/, ''), level, kids: [] };
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    stack[stack.length - 1].kids.push(item);
    stack.push(item);
  }
  return root.kids;
}

const box = (x: number, y: number, w: number, h: number, text: string, fill: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="#2F528F" stroke-width="1.5"/>` +
  wrap(text, w - 10, 12).map((l, i, all) => `<text x="${x + w / 2}" y="${y + h / 2 + (i - (all.length - 1) / 2) * 15 + 4}" text-anchor="middle" font-size="12" ${FONT} fill="${contrast(fill)}">${esc(l)}</text>`).join('');
function wrap(t: string, w: number, size: number): string[] {
  const max = Math.max(4, Math.floor(w / (size * 0.55)));
  const out: string[] = [];
  let line = '';
  for (const word of t.split(/\s+/)) { if ((line + ' ' + word).trim().length > max && line) { out.push(line); line = word; } else line = (line + ' ' + word).trim(); }
  if (line) out.push(line);
  return out.slice(0, 3);
}

export type SchemeKind = 'process' | 'hierarchy' | 'list' | 'cycle' | 'pyramid' | 'matrix' | 'relation';

/** Виды схем для окна: значение и подпись (подпись до « (» идёт в описание рисунка). */
export const SCHEME_KINDS: [SchemeKind, string][] = [
  ['process', 'Процесс (шаги слева направо)'], ['hierarchy', 'Иерархия (оргструктура)'], ['list', 'Список блоков'],
  ['cycle', 'Цикл (по кругу)'], ['pyramid', 'Пирамида (уровни)'], ['matrix', 'Матрица (таблица блоков)'], ['relation', 'Связи (центр и окружение)'],
];

const svgWrap = (w: number, h: number, s: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${s}</svg>`;

export function schemeSvg(kind: SchemeKind, items: Item[]): { svg: string; w: number; h: number } {
  const fills = ['#4472C4', '#8FAADC', '#DAE3F3'];
  const flat = items.map((i) => i.text).filter((t) => t);
  if (kind === 'cycle') {
    const n = Math.max(1, flat.length), bw = 120, bh = 50;
    const R = Math.max(90, n * 26), c = R + bw / 2 + 12, size = 2 * c;
    let s = '';
    // Стрелки между соседними блоками: по дуге, остриё по направлению обхода.
    for (let i = 0; i < n && n > 1; i++) {
      const a = -Math.PI / 2 + ((i + 0.5) / n) * 2 * Math.PI, tx = -Math.sin(a), ty = Math.cos(a);
      const x = c + R * Math.cos(a), y = c + R * Math.sin(a);
      s += `<polygon points="${x + tx * 12},${y + ty * 12} ${x - tx * 8 - ty * 9},${y - ty * 8 + tx * 9} ${x - tx * 8 + ty * 9},${y - ty * 8 - tx * 9}" fill="#7F7F7F"/>`;
    }
    flat.forEach((t, i) => { const a = -Math.PI / 2 + (i / n) * 2 * Math.PI; s += box(c + R * Math.cos(a) - bw / 2, c + R * Math.sin(a) - bh / 2, bw, bh, t, fills[i % 2]); });
    return { svg: svgWrap(size, size, s), w: size, h: size };
  }
  if (kind === 'pyramid') {
    const n = Math.max(1, flat.length), lh = 54, W = 420, h = n * lh + 8;
    // Полуширина на глубине t (0..1): вершина срезана до 40 px, чтобы поместился текст верхнего уровня.
    const hw = (t: number) => 40 + t * (W / 2 - 50);
    let s = '';
    flat.forEach((t, i) => {
      const top = 4 + i * lh, a = hw(i / n), b = hw((i + 1) / n);
      const fill = ['#2F5496', '#4472C4', '#8FAADC', '#B4C7E7', '#DAE3F3'][Math.min(i, 4)];
      s += `<polygon points="${W / 2 - a},${top} ${W / 2 + a},${top} ${W / 2 + b},${top + lh - 3} ${W / 2 - b},${top + lh - 3}" fill="${fill}" stroke="#2F528F" stroke-width="1.5"/>`;
      wrap(t, a * 2 - 16, 12).forEach((l, k, all) => { s += `<text x="${W / 2}" y="${top + lh / 2 + (k - (all.length - 1) / 2) * 15 + 2}" text-anchor="middle" font-size="12" ${FONT} fill="${contrast(fill)}">${esc(l)}</text>`; });
    });
    return { svg: svgWrap(W, h, s), w: W, h };
  }
  if (kind === 'matrix') {
    const n = Math.max(1, flat.length), cols = n <= 2 ? n : n <= 4 ? 2 : Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), bw = 150, bh = 80, g = 8;
    const w = cols * bw + (cols + 1) * g, h = rows * bh + (rows + 1) * g;
    const s = flat.map((t, i) => box(g + (i % cols) * (bw + g), g + Math.floor(i / cols) * (bh + g), bw, bh, t, fills[(Math.floor(i / cols) + (i % cols)) % 2])).join('');
    return { svg: svgWrap(w, h, s), w, h };
  }
  if (kind === 'relation') {
    const [center, ...rest] = flat;
    const n = rest.length, bw = 120, bh = 50, R = Math.max(110, n * 24), c = R + bw / 2 + 12, size = 2 * c;
    let s = '';
    rest.forEach((_, i) => { const a = -Math.PI / 2 + (i / n) * 2 * Math.PI; s += `<line x1="${c}" y1="${c}" x2="${c + R * Math.cos(a)}" y2="${c + R * Math.sin(a)}" stroke="#7F7F7F" stroke-width="1.5"/>`; });
    rest.forEach((t, i) => { const a = -Math.PI / 2 + (i / n) * 2 * Math.PI; s += box(c + R * Math.cos(a) - bw / 2, c + R * Math.sin(a) - bh / 2, bw, bh, t, fills[1]); });
    if (center) s += box(c - 65, c - 30, 130, 60, center, fills[0]);
    return { svg: svgWrap(size, size, s), w: size, h: size };
  }
  if (kind === 'process') {
    const n = items.length, bw = 120, bh = 60, gap = 34, w = n * bw + (n - 1) * gap + 8, h = bh + 8;
    let s = '';
    items.forEach((it, i) => {
      const x = 4 + i * (bw + gap);
      s += box(x, 4, bw, bh, it.text, fills[0]);
      if (i < n - 1) s += `<polygon points="${x + bw + 6},${4 + bh / 2 - 8} ${x + bw + gap - 6},${4 + bh / 2} ${x + bw + 6},${4 + bh / 2 + 8}" fill="#A5A5A5"/>`;
    });
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${s}</svg>`, w, h };
  }
  if (kind === 'list') {
    const rows: { it: Item; depth: number }[] = [];
    const walk = (list: Item[], d: number) => { for (const it of list) { rows.push({ it, depth: d }); walk(it.kids, d + 1); } };
    walk(items, 0);
    const w = 420, rh = 40, h = rows.length * (rh + 6) + 4;
    const s = rows.map((r, i) => box(4 + r.depth * 30, 4 + i * (rh + 6), w - 8 - r.depth * 30, rh, r.it.text, fills[Math.min(r.depth, 2)])).join('');
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${s}</svg>`, w, h };
  }
  // Иерархия (оргструктура): ширина поддерева — по числу листьев.
  const bw = 120, bh = 50, gx = 14, gy = 34;
  const leaves = (it: Item): number => (it.kids.length ? it.kids.reduce((a, k) => a + leaves(k), 0) : 1);
  const depth = (it: Item): number => 1 + Math.max(0, ...it.kids.map(depth));
  const roots = items.length === 1 ? items : [{ text: '', level: -1, kids: items }];
  const total = roots.reduce((a, r) => a + leaves(r), 0), levels = Math.max(...roots.map(depth));
  const w = total * (bw + gx) + gx, h = levels * (bh + gy) + 8;
  let s = '';
  const place = (it: Item, x0: number, d: number, px?: number, py?: number) => {
    const span = leaves(it) * (bw + gx);
    const cx = x0 + span / 2, y = 4 + d * (bh + gy);
    if (it.text) {
      if (px != null) s += `<path d="M${px},${py} V${py! + gy / 2} H${cx} V${y}" fill="none" stroke="#7F7F7F" stroke-width="1.5"/>`;
      s += box(cx - bw / 2, y, bw, bh, it.text, fills[Math.min(d, 2)]);
    }
    let x = x0;
    for (const k of it.kids) { place(k, x, it.text ? d + 1 : d, it.text ? cx : undefined, it.text ? y + bh : undefined); x += leaves(k) * (bw + gx); }
  };
  let x = gx / 2;
  for (const r of roots) { place(r, x, 0); x += leaves(r) * (bw + gx); }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${s}</svg>`, w, h };
}

export function schemeDialog(view: EditorView, edit?: { pos: number; node: import('prosemirror-model').Node; spec: DiagramSpec }): void {
  dialog((box2, close) => {
    box2.classList.add('graphics-dialog');
    const kind = el('select', { ariaLabel: 'Вид схемы' }, ...SCHEME_KINDS.map(([v, t]) => new Option(t, v)));
    const text = el('textarea', { rows: 7, ariaLabel: 'Пункты схемы', value: edit ? edit.spec.text : 'Заявка\nПроверка\nСогласование\nИсполнение' });
    if (edit) kind.value = edit.spec.kind;
    const preview = el('div', { class: 'gfx-preview' });
    const draw = () => { const items = parseOutline(text.value); preview.innerHTML = items.length ? schemeSvg(kind.value as 'process', items).svg : ''; };
    kind.addEventListener('change', () => {
      if (kind.value === 'hierarchy' && !/\n\s+/.test(text.value)) text.value = 'Директор\n  Заместитель по экономике\n    Бухгалтерия\n    Плановый отдел\n  Заместитель по кадрам\n    Отдел кадров';
      draw();
    });
    text.addEventListener('input', draw);
    // Кнопки правки блоков: действуют на строки, затронутые выделением в поле (отступ вручную пробелами больше не нужен).
    const lines = (f: (ls: string[], a: number, b: number) => number | void) => () => {
      const v = text.value, a = v.slice(0, text.selectionStart).split('\n').length - 1, b = v.slice(0, Math.max(text.selectionStart, text.selectionEnd - (text.selectionEnd > text.selectionStart && v[text.selectionEnd - 1] === '\n' ? 1 : 0))).split('\n').length - 1;
      const ls = v.split('\n');
      const at = f(ls, a, Math.max(a, b)) ?? a;
      text.value = ls.join('\n');
      // Курсор идёт за блоком: остаётся на его первой строке.
      let off = 0;
      for (let i = 0; i < Math.min(at, ls.length); i++) off += ls[i].length + 1;
      text.focus();
      text.setSelectionRange(off, off);
      draw();
    };
    const tool = (label: string, title: string, f: (ls: string[], a: number, b: number) => number | void) => el('button', { textContent: label, title, type: 'button', onclick: lines(f) });
    const tools = el('div', { class: 'dlg-row' },
      tool('Понизить уровень', 'Сдвинуть блок вправо: он станет подчинённым', (ls, a, b) => { for (let i = a; i <= b; i++) ls[i] = `  ${ls[i]}`; }),
      tool('Повысить уровень', 'Сдвинуть блок влево', (ls, a, b) => { for (let i = a; i <= b; i++) ls[i] = ls[i].replace(/^ {1,2}/, ''); }),
      tool('Вверх', 'Поднять блок на строку выше', (ls, a, b) => { if (a > 0) { const [x] = ls.splice(a - 1, 1); ls.splice(b, 0, x); return a - 1; } }),
      tool('Вниз', 'Опустить блок на строку ниже', (ls, a, b) => { if (b < ls.length - 1) { const [x] = ls.splice(b + 1, 1); ls.splice(a, 0, x); return a + 1; } }),
      tool('Добавить блок', 'Новый блок после выделенного', (ls, _a, b) => { ls.splice(b + 1, 0, `${/^ */.exec(ls[b] ?? '')?.[0] ?? ''}Новый блок`); return b + 1; }),
      tool('Удалить блок', 'Удалить выделенные блоки', (ls, a, b) => { ls.splice(a, b - a + 1); if (!ls.length) ls.push(''); }));
    box2.append(el('h2', { textContent: edit ? 'Изменить схему' : 'Схема' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Вид' }), kind),
      el('p', { class: 'hint', textContent: 'Один блок — одна строка. Подчинённые блоки: «Понизить уровень» (или отступ в два пробела). Текст блока правится прямо в строке.' }), tools, text, preview,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: edit ? 'Применить' : 'Вставить', onclick: () => {
        const items = parseOutline(text.value);
        if (!items.length) return;
        const spec: DiagramSpec = { type: 'scheme', kind: kind.value, title: '', text: text.value };
        const r = schemeSvg(kind.value as 'process', items);
        // Шире полосы набора — уменьшаем пропорционально (около 17 см).
        const k = Math.min(1, 640 / r.w);
        close();
        const svg2 = r.svg.replace(`width="${r.w}" height="${r.h}"`, `width="${r.w * k}" height="${r.h * k}"`);
        const alt = `Схема (${kind.selectedOptions[0].text.split(' (')[0].toLowerCase()}): ${text.value.trim().replace(/\n\s*/g, '; ')}`;
        if (edit) { void replaceDiagram(view, edit.pos, svg2, r.w * k, r.h * k, alt, spec); return; }
        void insertPicture(view, svg2, r.w * k, r.h * k, alt, undefined, true, null, spec);
      } })));
    draw();
  }, false);
}

// --- Видео: обложка со ссылкой

export function videoSvg(title: string, url: string): string {
  const W = 480, H = 270;
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { host = ''; }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" rx="10" fill="#1F2937"/>` +
    `<circle cx="${W / 2}" cy="${H / 2 - 18}" r="38" fill="#FFFFFF" fill-opacity="0.92"/><polygon points="${W / 2 - 12},${H / 2 - 40} ${W / 2 + 22},${H / 2 - 18} ${W / 2 - 12},${H / 2 + 4}" fill="#C00000"/>` +
    `<text x="${W / 2}" y="${H - 52}" text-anchor="middle" font-size="18" font-weight="bold" fill="#FFFFFF" ${FONT}>${esc(title.slice(0, 48))}</text>` +
    `<text x="${W / 2}" y="${H - 26}" text-anchor="middle" font-size="13" fill="#D1D5DB" ${FONT}>${esc(host || 'видео')}</text></svg>`;
}

export function videoDialog(view: EditorView): void {
  dialog((box2, close) => {
    const url = el('input', { type: 'url', placeholder: 'https://…', ariaLabel: 'Адрес видео' });
    const title = el('input', { type: 'text', placeholder: 'Название видео', ariaLabel: 'Название видео' });
    const status = el('p', { role: 'status' });
    box2.append(el('h2', { textContent: 'Видео из интернета' }),
      el('p', { class: 'hint', textContent: 'В документ вставляется обложка со ссылкой: Ctrl+щелчок открывает видео. Так файл остаётся небольшим и открывается в любой программе.' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Адрес' }), url),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Название' }), title), status,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: 'Вставить', onclick: () => {
        const u = url.value.trim();
        if (!/^https?:\/\/\S+\.\S+/.test(u)) { status.textContent = 'Введите адрес, начинающийся с http:// или https://'; return; }
        const t = title.value.trim() || 'Видео';
        close();
        void insertPicture(view, videoSvg(t, u), 480, 270, `Видео: ${t} — ${u}`, u);
      } })));
  });
}

// --- Формат фигуры: заливка, контур, прозрачность, тень, свечение, текст

/** Выделенная фигура со сохранёнными свойствами. */
function selectedShape(view: EditorView): { pos: number; node: import('prosemirror-model').Node; spec: ShapeSpec } | null {
  const sel = view.state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type !== schema.nodes.image) return null;
  const spec = sel.node.attrs.shape as ShapeSpec | null;
  return spec && SHAPES[spec.kind] ? { pos: sel.from, node: sel.node, spec } : null;
}

/** Применить новые свойства: картинка перерисовывается в том же размере, положение и поворот сохраняются. */
export async function applyShape(view: EditorView, pos: number, spec: ShapeSpec): Promise<void> {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type !== schema.nodes.image) return;
  const w = Number(node.attrs.width) || 150, h = Number(node.attrs.height) || 95;
  const src = await svgToPng(shapeSvgSpec(spec, w, h), w, h);
  const alt = `Фигура: ${SHAPES[spec.kind].label.toLowerCase()}${spec.text.trim() ? ` — ${spec.text.trim()}` : ''}`;
  const tr = view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, src, alt, shape: spec });
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
  view.focus();
}

export function shapeFormatDialog(view: EditorView): void {
  const cur = selectedShape(view);
  if (!cur) { toast('Выделите фигуру, вставленную через «Вставка, Фигура». У обычных рисунков заливки и эффектов нет.'); return; }
  const { pos, spec: s0 } = cur;
  dialog((box, close) => {
    box.classList.add('graphics-dialog');
    const spec: ShapeSpec = { ...s0 };
    const fill = el('input', { type: 'color', value: spec.fill, ariaLabel: 'Заливка' });
    const noFill = el('input', { type: 'checkbox', checked: spec.noFill, ariaLabel: 'Без заливки' });
    const tr = el('input', { type: 'range', min: '0', max: '90', step: '5', value: String(spec.transparency), ariaLabel: 'Прозрачность заливки, %' });
    const line = el('input', { type: 'color', value: spec.line, ariaLabel: 'Контур' });
    const lw = el('input', { type: 'number', min: '0', max: '20', step: '0.5', value: String(spec.lineW), ariaLabel: 'Толщина контура, px' });
    const shadow = el('input', { type: 'checkbox', checked: spec.shadow, ariaLabel: 'Тень' });
    const glow = el('input', { type: 'checkbox', checked: spec.glow, ariaLabel: 'Свечение' });
    const soft = el('input', { type: 'checkbox', checked: !!spec.soft, ariaLabel: 'Сглаживание краёв' });
    const refl = el('input', { type: 'checkbox', checked: !!spec.reflection, ariaLabel: 'Отражение' });
    const text = el('textarea', { rows: 4, value: spec.text, placeholder: 'Текст внутри (Enter — новый абзац)', ariaLabel: 'Текст фигуры' }) as HTMLTextAreaElement;
    text.style.width = '100%';
    const autoColor = el('input', { type: 'checkbox', checked: !spec.textColor, ariaLabel: 'Цвет текста: автоматически' });
    const tcol = el('input', { type: 'color', value: spec.textColor || '#000000', ariaLabel: 'Цвет текста' });
    const fsz = el('input', { type: 'number', min: '0', max: '200', step: '1', value: String(spec.fontSize || 0), ariaLabel: 'Размер текста, px (0 — автоматически)' });
    const toggle = (label: string, on: boolean, title: string) => el('label', { title }, el('input', { type: 'checkbox', checked: on, ariaLabel: title }), ` ${label}`);
    const bold = toggle('Ж', !!spec.bold, 'Полужирный'), italic = toggle('К', !!spec.italic, 'Курсив'), underline = toggle('Ч', !!spec.underline, 'Подчёркнутый');
    const sel = (label: string, opts: [string, string][], v: string) => { const x = el('select', { ariaLabel: label }) as HTMLSelectElement; for (const [k, t] of opts) x.add(new Option(t, k)); x.value = v; return x; };
    const al = sel('Выравнивание текста', [['left', 'по левому краю'], ['center', 'по центру'], ['right', 'по правому краю']], spec.align ?? 'center');
    const va = sel('Положение текста по вертикали', [['top', 'вверху'], ['middle', 'посередине'], ['bottom', 'внизу']], spec.valign ?? 'middle');
    const lst = sel('Список', [['none', 'без списка'], ['bullet', 'маркеры'], ['number', 'нумерация']], spec.list ?? 'none');
    const preview = el('div', { class: 'gfx-preview' });
    const node = view.state.doc.nodeAt(pos)!;
    const w = Number(node.attrs.width) || 150, h = Number(node.attrs.height) || 95;
    const read = () => {
      spec.fill = fill.value; spec.noFill = noFill.checked; spec.transparency = Number(tr.value) || 0;
      spec.line = line.value; spec.lineW = Math.max(0, Math.min(20, Number(lw.value) || 0));
      spec.shadow = shadow.checked; spec.glow = glow.checked; spec.soft = soft.checked; spec.reflection = refl.checked; spec.text = text.value;
      spec.textColor = autoColor.checked ? null : tcol.value; spec.fontSize = Math.max(0, Math.min(200, Number(fsz.value) || 0));
      const on = (l: HTMLElement) => (l.querySelector('input') as HTMLInputElement).checked;
      spec.bold = on(bold); spec.italic = on(italic); spec.underline = on(underline);
      spec.align = al.value as ShapeSpec['align']; spec.valign = va.value as ShapeSpec['valign']; spec.list = lst.value as ShapeSpec['list'];
    };
    const draw = () => { read(); preview.innerHTML = shapeSvgSpec(spec, w, h); };
    for (const c of [fill, noFill, tr, line, lw, shadow, glow, soft, refl, text, autoColor, tcol, fsz, bold, italic, underline, al, va, lst]) c.addEventListener('input', draw);
    box.append(el('h2', { textContent: 'Формат фигуры' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Заливка' }), fill, el('label', {}, noFill, ' без заливки')),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Прозрачность' }), tr),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Контур' }), line, lw, el('span', { textContent: 'px' })),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Эффекты' }), el('label', {}, shadow, ' тень'), el('label', {}, glow, ' свечение'), el('label', {}, soft, ' сглаживание краёв'), el('label', {}, refl, ' отражение')),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Текст' })), el('div', { class: 'dlg-row' }, text),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Цвет текста' }), tcol, el('label', {}, autoColor, ' автоматически'), el('label', { textContent: 'Размер' }), fsz, el('span', { textContent: 'px (0 — авто)' })),
      el('div', { class: 'dlg-row' }, bold, italic, underline, al, va, lst),
      preview,
      el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: close }), el('button', { class: 'primary', textContent: 'Применить', onclick: () => {
        read();
        close();
        void applyShape(view, pos, { ...spec });
      } })));
    draw();
  }, false);
}

// --- Эффекты обычного рисунка: яркость, контраст, обрезка по фигуре, рамка, тень, свечение, сглаживание краёв, отражение

export interface ImageFx extends FxFlags {
  /** Вид фигуры, по которой обрезан рисунок (ключ SHAPES), пусто — без обрезки. */
  clip: string;
  /** Яркость и контраст, -60..60. */
  bright: number;
  contrast: number;
  border: boolean;
  borderColor: string;
  borderW: number;
}

export const defaultImageFx = (): ImageFx => ({ clip: '', bright: 0, contrast: 0, border: false, borderColor: '#2F528F', borderW: 2, shadow: false, glow: false, soft: false, reflection: false });

/** Есть ли у рисунка хоть один включённый эффект. */
export const hasImageFx = (fx: ImageFx): boolean => !!(fx.clip || fx.bright || fx.contrast || fx.border || fx.shadow || fx.glow || fx.soft || fx.reflection);

/** SVG рисунка с эффектами: исходная картинка `orig` (адрес data:) внутри `fxSvg`. */
export function pictureSvgFx(orig: string, fx: ImageFx, w: number, h: number): string {
  const clip = fx.clip && SHAPES[fx.clip] && fx.clip !== 'line' ? fx.clip : '';
  const bw = Math.max(0.5, Math.min(20, fx.borderW));
  return fxSvg((iw, ih) => {
    const slope = 1 + Math.max(-60, Math.min(60, fx.contrast)) / 100;
    const icpt = 0.5 * (1 - slope) + Math.max(-60, Math.min(60, fx.bright)) / 200;
    const f = fx.bright || fx.contrast
      ? `<filter id="im-bc" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="linear" slope="${slope}" intercept="${icpt}"/><feFuncG type="linear" slope="${slope}" intercept="${icpt}"/><feFuncB type="linear" slope="${slope}" intercept="${icpt}"/></feComponentTransfer></filter>`
      : '';
    const cp = clip ? `<clipPath id="im-cp">${SHAPES[clip].draw(iw, ih, 'fill="#000" stroke="none"')}</clipPath>` : '';
    const img = `<image href="${orig}" xlink:href="${orig}" x="0" y="0" width="${iw}" height="${ih}" preserveAspectRatio="xMidYMid meet"${f ? ' filter="url(#im-bc)"' : ''}/>`;
    const body = clip ? `<g clip-path="url(#im-cp)">${img}</g>` : img;
    const border = fx.border
      ? (clip ? SHAPES[clip].draw(iw, ih, `fill="none" stroke="${fx.borderColor}" stroke-width="${bw}"`) : `<rect x="${bw / 2}" y="${bw / 2}" width="${iw - bw}" height="${ih - bw}" fill="none" stroke="${fx.borderColor}" stroke-width="${bw}"/>`)
      : '';
    return `${f || cp ? `<defs>${f}${cp}</defs>` : ''}${body}${border}`;
  }, fx, w, h, fx.borderColor);
}

/** Выделенный обычный рисунок (не фигура и не надпись) в документе. */
function selectedPlainImage(view: EditorView): { pos: number; node: import('prosemirror-model').Node } | null {
  const sel = view.state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type !== schema.nodes.image || sel.node.attrs.shape) return null;
  return { pos: sel.from, node: sel.node };
}

/** Применить эффекты: картинка перерисовывается из исходной в прежнем размере; пустой набор эффектов возвращает исходную. */
export async function applyImageFx(view: EditorView, pos: number, fx: ImageFx): Promise<void> {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type !== schema.nodes.image) return;
  const orig = (node.attrs.orig as string | null) ?? (node.attrs.src as string);
  const w = Number(node.attrs.width) || 200, h = Number(node.attrs.height) || 150;
  const on = hasImageFx(fx);
  const src = on ? await svgToPng(pictureSvgFx(orig, fx, w, h), w, h) : orig;
  const tr = view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, src, orig: on ? orig : null, fx: on ? fx : null });
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
  view.focus();
}

export function imageFxDialog(view: EditorView): void {
  const cur = selectedPlainImage(view);
  if (!cur) { toast('Выделите рисунок (щёлкните по нему). У фигур свои свойства: «Формат фигуры».'); return; }
  const { pos, node } = cur;
  dialog((box, close) => {
    box.classList.add('graphics-dialog');
    const fx: ImageFx = { ...defaultImageFx(), ...(node.attrs.fx as Partial<ImageFx> | null) };
    const orig = (node.attrs.orig as string | null) ?? (node.attrs.src as string);
    const clip = el('select', { ariaLabel: 'Обрезка по фигуре' }) as HTMLSelectElement;
    clip.add(new Option('без обрезки', ''));
    for (const [k, v] of Object.entries(SHAPES)) if (k !== 'line') clip.add(new Option(v.label, k));
    clip.value = fx.clip;
    const range = (label: string, v: number) => el('input', { type: 'range', min: '-60', max: '60', step: '5', value: String(v), ariaLabel: label });
    const bright = range('Яркость', fx.bright), contrast = range('Контраст', fx.contrast);
    const border = el('input', { type: 'checkbox', checked: fx.border, ariaLabel: 'Рамка' });
    const bc = el('input', { type: 'color', value: fx.borderColor, ariaLabel: 'Цвет рамки' });
    const bwI = el('input', { type: 'number', min: '0.5', max: '20', step: '0.5', value: String(fx.borderW), ariaLabel: 'Толщина рамки, px' });
    const flag = (label: string, on: boolean) => el('input', { type: 'checkbox', checked: on, ariaLabel: label });
    const shadow = flag('Тень', fx.shadow), glow = flag('Свечение', fx.glow), soft = flag('Сглаживание краёв', !!fx.soft), refl = flag('Отражение', !!fx.reflection);
    const preview = el('div', { class: 'gfx-preview' });
    const W = Number(node.attrs.width) || 200, H = Number(node.attrs.height) || 150;
    const k = Math.min(1, 260 / W);
    const read = () => {
      fx.clip = clip.value; fx.bright = Number(bright.value) || 0; fx.contrast = Number(contrast.value) || 0;
      fx.border = border.checked; fx.borderColor = bc.value; fx.borderW = Math.max(0.5, Math.min(20, Number(bwI.value) || 2));
      fx.shadow = shadow.checked; fx.glow = glow.checked; fx.soft = soft.checked; fx.reflection = refl.checked;
    };
    const draw = () => { read(); preview.innerHTML = pictureSvgFx(orig, fx, Math.round(W * k), Math.round(H * k)); };
    for (const c of [clip, bright, contrast, border, bc, bwI, shadow, glow, soft, refl]) c.addEventListener('input', draw);
    box.append(el('h2', { textContent: 'Эффекты рисунка' }),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Яркость' }), bright),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Контраст' }), contrast),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Обрезка по фигуре' }), clip),
      el('div', { class: 'dlg-row' }, el('label', {}, border, ' рамка'), bc, bwI, el('span', { textContent: 'px' })),
      el('div', { class: 'dlg-row' }, el('label', { textContent: 'Эффекты' }), el('label', {}, shadow, ' тень'), el('label', {}, glow, ' свечение'), el('label', {}, soft, ' сглаживание краёв'), el('label', {}, refl, ' отражение')),
      preview,
      el('div', { class: 'dlg-actions' },
        el('button', { textContent: 'Отмена', onclick: close }),
        el('button', { textContent: 'Сбросить', onclick: () => { close(); void applyImageFx(view, pos, defaultImageFx()); } }),
        el('button', { class: 'primary', textContent: 'Применить', onclick: () => { read(); close(); void applyImageFx(view, pos, { ...fx }); } })));
    draw();
  }, false);
}
