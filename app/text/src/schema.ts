// Схема документа ENS-Text (ProseMirror). Единицы: кегль и отступы — пункты (pt), как в docx;
// размеры изображений и ширины столбцов таблиц — пиксели CSS (96 на дюйм).

import { Schema, type DOMOutputSpec, type MarkSpec, type Node as PMNode, type NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import { fontStack } from '../../shared/src/fonts';
import { FLOAT_CLASS, floatStyle, type Float } from './floats';
import { parseTex, toMathML } from './math';

/** Рамка надписи: линия и поля внутри. */
export interface FrameLine { w: number; c: string; s: 'solid' | 'dashed' | 'dotted' | 'double' }

/** Исправление (рецензирование): вставка или удаление, кто и когда. id связывает части одной правки. */
export interface Revision { kind: 'ins' | 'del'; id: number; author: string; date: string }

export function revTitle(r: Pick<Revision, 'kind' | 'author' | 'date'>): string {
  const when = r.date ? new Date(r.date) : null;
  const at = when && !isNaN(+when) ? ' ' + when.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  return `${r.kind === 'ins' ? 'Вставлено' : 'Удалено'}${r.author ? ': ' + r.author : ''}${at}`;
}

/** Исправление оформления: прежнее — в `before` (метки знаков) или `attrs` (свойства абзаца). */
export interface FmtRevision { id: number; author: string; date: string }
export const fmtTitle = (r: Pick<FmtRevision, 'author' | 'date'>): string => revTitle({ kind: 'ins', ...r }).replace('Вставлено', 'Изменено оформление');

const revMark = (kind: 'ins' | 'del'): MarkSpec => ({
  attrs: { id: {}, author: { default: '' }, date: { default: '' } },
  inclusive: false,
  excludes: 'ins del',
  // Только свои пометки: обычные <ins>/<del> из вставляемого HTML остаются подчёркиванием и зачёркиванием.
  parseDOM: [{ tag: `${kind}[data-rev]`, priority: 60, getAttrs: (d) => {
    const e = d as HTMLElement;
    return { id: Number(e.dataset.rev) || 0, author: e.dataset.author ?? '', date: e.dataset.date ?? '' };
  } }],
  toDOM: (m) => [kind, { class: `rev-${kind}`, 'data-rev': String(m.attrs.id), 'data-author': m.attrs.author, 'data-date': m.attrs.date, title: revTitle({ kind, author: m.attrs.author as string, date: m.attrs.date as string }) }, 0],
});

/** Свойства абзаца: хранятся прямо в узле (как прямое форматирование в docx). */
export interface ParaAttrs {
  align: 'left' | 'center' | 'right' | 'justify' | null;
  /** Отступ слева, pt. */
  indent: number | null;
  /** Отступ первой строки, pt (отрицательный — выступ). */
  first: number | null;
  /** Отступ справа, pt. */
  rindent: number | null;
  before: number | null;
  after: number | null;
  /** Межстрочный интервал: множитель (1, 1.15, 1.5, 2). */
  line: number | null;
  pageBreakBefore: boolean;
  /** Свои позиции табуляции (w:tabs): p — pt от поля, k — l, c, r, d (по разделителю дроби), b (черта), l — заполнитель none, dot, hy, us. */
  tabs?: { p: number; k: string; l: string }[] | null;
  /** Рамка абзаца (w:pBdr): стороны top, right, bottom, left. */
  borders?: ParaBorders | null;
  /** Заливка абзаца (w:shd), #RRGGBB. */
  shade?: string | null;
  /** Разрыв колонки перед абзацем (Ctrl+Shift+Enter): в разделе без колонок действует как разрыв страницы. */
  colBreakBefore?: boolean;
}

const paraAttrs = {
  align: { default: null },
  indent: { default: null },
  first: { default: null },
  rindent: { default: null },
  before: { default: null },
  after: { default: null },
  line: { default: null },
  pageBreakBefore: { default: false },
  colBreakBefore: { default: false },
  tabs: { default: null },
  /** Рамка абзаца { t, r, b, l: Edge | null } и заливка #RRGGBB (w:pBdr, w:shd). */
  borders: { default: null },
  shade: { default: null },
  /** Метка на полях: 'red' — проверить, 'green' — готово. Живёт в документе и версиях, в docx не сохраняется. */
  flag: { default: null },
  /** w:pPrChange: { id, author, date, attrs: прежние свойства абзаца }. */
  fmtRev: { default: null },
  /** Исправление знака абзаца: { kind: 'ins' | 'del', id, author, date } (знак абзаца в docx — w:pPr/w:rPr/w:ins|w:del). */
  rev: { default: null },
};

function paraStyle(a: ParaAttrs): string {
  const s: string[] = [];
  if (a.align) s.push(`text-align:${a.align}`);
  // Начало строки не выходит левее листа: --pl — расстояние от края листа до текста (ставят main.ts и pagination.ts).
  // Без ограничения выступ больше отступа слева (с длинным текстом и табуляциями) уводил первую строку за край бумаги.
  if (a.indent) s.push(a.indent < 0 ? `margin-left:max(${a.indent}pt, calc(-1 * var(--pl, 0pt)))` : `margin-left:${a.indent}pt`);
  if (a.first) s.push(a.first < 0 && a.first + (a.indent ?? 0) < 0 ? `text-indent:max(${a.first}pt, calc(-1 * (var(--pl, 0pt) + ${Math.max(a.indent ?? 0, 0)}pt)))` : `text-indent:${a.first}pt`);
  if (a.rindent) s.push(`margin-right:${a.rindent}pt`);
  if (a.before != null) s.push(`margin-top:${a.before}pt`);
  if (a.after != null) s.push(`margin-bottom:${a.after}pt`);
  // Одинарный интервал Word — естественная высота строки шрифта; остальные кратны ей (~1,15 кегля).
  if (a.line) s.push(`line-height:${a.line === 1 ? 'normal' : (a.line * 1.15).toFixed(3)}`);
  const bd = a.borders;
  if (bd && (bd.t || bd.r || bd.b || bd.l)) {
    for (const [k, side] of [['t', 'top'], ['r', 'right'], ['b', 'bottom'], ['l', 'left']] as const) {
      const e = bd[k];
      if (e && e.s !== 'none') s.push(`border-${side}:${e.w}pt ${e.s} ${e.c}`, `padding-${side}:${k === 't' || k === 'b' ? 1 : 4}pt`);
    }
  }
  if (a.shade) s.push(`background-color:${a.shade}`);
  return s.join(';');
}

/** Список в DOM: свои отступы номера (numIndent) и текста (hang) выводятся стилем, умолчания не трогаем. */
function listDom(tag: 'ul' | 'ol', n: PMNode, defIndent: number, defHang: number, extra: Record<string, unknown>): DOMOutputSpec {
  const ni = n.attrs.numIndent as number | null, h = n.attrs.hang as number | null;
  if (ni == null && h == null) return [tag, extra, 0];
  const indent = ni ?? defIndent;
  const hang = h ?? defHang;
  // ul: текст стоит на indent + hang, маркер рисует CSS по data-hang; ol: колонку номера задаёт --hang (numbering.ts).
  const style = tag === 'ul' ? `margin-left:${indent}pt;padding-left:${hang}pt;--bh:${hang}pt` : `margin-left:${indent}pt`;
  return [tag, { ...extra, style, ...(tag === 'ul' ? { class: 'bl-custom' } : {}) }, 0];
}

function paraDom(tag: string, node: PMNode): DOMOutputSpec {
  const a = node.attrs as ParaAttrs;
  const attrs: Record<string, string> = {};
  const style = paraStyle(a);
  if (style) attrs.style = style;
  if (a.pageBreakBefore) attrs['data-page-break'] = '1';
  if (a.colBreakBefore) attrs['data-col-break'] = '1';
  if ((a as ParaAttrs & { flag?: string | null }).flag) attrs['data-flag'] = String((a as ParaAttrs & { flag?: string }).flag);
  const rev = (node.attrs as { rev?: Revision | null }).rev;
  const fmt = (node.attrs as { fmtRev?: FmtRevision | null }).fmtRev;
  if (fmt) { attrs['data-rev-fmt'] = '1'; attrs.title = fmtTitle(fmt); }
  if (rev) {
    // Весь абзац — та же правка: скрывается целиком в «Было» / «Стало»; иначе изменён только разрыв абзаца (знак ¶).
    let whole = true;
    node.forEach((c) => { if (!c.marks.some((m) => m.type.name === rev.kind)) whole = false; });
    attrs[whole ? 'data-rev-block' : 'data-rev-par'] = rev.kind;
    attrs.title = revTitle(rev);
  }
  return [tag, attrs, 0];
}

/** Разбор свойств абзаца из вставляемого HTML (style="…"). */
function parseParaAttrs(el: HTMLElement): Partial<ParaAttrs> {
  const st = el.style;
  const pt = (v: string) => {
    // max(-36pt, calc(…)) — ограниченный выступ из paraStyle: значение — первый аргумент.
    const m = /^(-?[\d.]+)(pt|px|cm|mm)?$/.exec(v.trim().replace(/^max\(\s*([^,]+),.*$/, '$1'));
    if (!m) return null;
    const n = parseFloat(m[1]);
    return m[2] === 'px' ? n * 0.75 : m[2] === 'cm' ? n * 28.3465 : m[2] === 'mm' ? n * 2.83465 : n;
  };
  const align = st.textAlign as ParaAttrs['align'];
  return {
    align: ['left', 'center', 'right', 'justify'].includes(align as string) ? align : null,
    indent: st.marginLeft ? pt(st.marginLeft) : null,
    first: st.textIndent ? pt(st.textIndent) : null,
    rindent: st.marginRight ? pt(st.marginRight) : null,
  };
}

const nodes: Record<string, NodeSpec> = {
  /** sources — карточки источников для списка литературы (biblio.ts). */
  doc: { content: 'block+', attrs: { sources: { default: [] } } },
  paragraph: {
    content: 'inline*',
    group: 'block',
    attrs: paraAttrs,
    parseDOM: [{ tag: 'p', getAttrs: (d) => parseParaAttrs(d as HTMLElement) }],
    toDOM: (n) => paraDom('p', n),
  },
  heading: {
    content: 'inline*',
    group: 'block',
    defining: true,
    attrs: { ...paraAttrs, level: { default: 1 } },
    // Уровни 7–9 (Заголовок 7–9 в Word) рисуются как h6 с data-lv: в HTML есть только h1–h6.
    parseDOM: [
      { tag: 'h6[data-lv]', priority: 60, getAttrs: (d: HTMLElement | string) => ({ level: Math.min(9, Math.max(7, +((d as HTMLElement).getAttribute('data-lv') ?? 7))), ...parseParaAttrs(d as HTMLElement) }) },
      ...[1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, getAttrs: (d: HTMLElement | string) => ({ level, ...parseParaAttrs(d as HTMLElement) }) })),
    ],
    toDOM: (n) => {
      const lv = n.attrs.level as number;
      const spec = paraDom(`h${Math.min(6, lv)}`, n) as unknown as [string, Record<string, string>, 0];
      if (lv > 6) spec[1] = { ...spec[1], 'data-lv': String(lv) };
      return spec as unknown as DOMOutputSpec;
    },
  },
  bullet_list: {
    content: 'list_item+',
    group: 'block',
    /** numIndent — отступ маркера от начала текста родителя, hang — от маркера до текста (пункты, null — по умолчанию: 18 и 18). */
    attrs: { scheme: { default: null }, numIndent: { default: null }, hang: { default: null } },
    parseDOM: [{ tag: 'ul' }],
    toDOM: (n) => listDom('ul', n, 18, 18, {}),
  },
  ordered_list: {
    content: 'list_item+',
    group: 'block',
    /** fmt: decimal | lowerLetter | upperLetter | lowerRoman | upperRoman. */
    attrs: { order: { default: 1 }, fmt: { default: 'decimal' }, /** Схема многоуровневой нумерации (numbering.ts) — у внешнего списка. */ scheme: { default: null }, /** Отступ номера от начала текста родителя и расстояние номер → текст, пункты (null — 0 и 36 или по схеме). */ numIndent: { default: null }, hang: { default: null } },
    parseDOM: [{ tag: 'ol', getAttrs: (d) => ({ order: +((d as HTMLElement).getAttribute('start') ?? 1) }) }],
    toDOM: (n) => listDom('ol', n, 0, 36, { start: n.attrs.order === 1 ? undefined : n.attrs.order, 'data-fmt': n.attrs.fmt }),
  },
  list_item: {
    content: 'paragraph block*',
    defining: true,
    parseDOM: [{ tag: 'li' }],
    toDOM: () => ['li', 0],
  },
  image: {
    inline: true,
    group: 'inline',
    draggable: true,
    /** `crop` — обрезка рисунка, доли от исходного размера: [слева, сверху, справа, снизу] (как a:srcRect в docx). */
    attrs: { src: {}, alt: { default: '' }, width: { default: null }, height: { default: null }, crop: { default: null }, /** Скругление углов, % от меньшей стороны (0–50, как roundRect adj в docx). */ radius: { default: 0 }, /** Плавающий рисунок (floats.ts); null — в строке. */ float: { default: null },
      /** Поворот по часовой стрелке, градусы (0–359), и отражения (как a:xfrm rot, flipH, flipV в docx). */ rot: { default: 0 }, flipH: { default: false }, flipV: { default: false },
      /** Свойства фигуры (graphics.ts, ShapeSpec): по ним картинка перерисовывается при смене заливки, контура и эффектов; null — обычный рисунок. */ shape: { default: null },
      /** Эффекты обычного рисунка (graphics.ts, ImageFx) и исходная картинка до них: src перерисовывается из orig. */ fx: { default: null }, orig: { default: null },
      /** Диаграмма или схема: исходные данные (graphics.ts, DiagramSpec), по ним рисунок перерисовывается при правке. */ diagram: { default: null } },
    parseDOM: [{
      tag: 'img[src]',
      getAttrs: (d) => {
        const el = d as HTMLElement;
        const crop = (el.getAttribute('data-crop') ?? '').split(',').map(Number);
        let float = null;
        try { float = JSON.parse(el.getAttribute('data-float') ?? 'null'); } catch { float = null; }
        return {
          float,
          src: el.getAttribute('src'), alt: el.getAttribute('alt') ?? '', width: parseFloat(el.getAttribute('width') ?? '') || null, height: parseFloat(el.getAttribute('height') ?? '') || null,
          crop: crop.length === 4 && crop.every((x) => Number.isFinite(x)) ? crop : null,
          radius: Math.max(0, Math.min(50, parseFloat(el.getAttribute('data-radius') ?? '') || 0)),
          shape: (() => { try { return JSON.parse(el.getAttribute('data-shape') ?? 'null'); } catch { return null; } })(),
          diagram: (() => { try { return JSON.parse(el.getAttribute('data-diagram') ?? 'null'); } catch { return null; } })(),
          fx: (() => { try { return JSON.parse(el.getAttribute('data-fx') ?? 'null'); } catch { return null; } })(), orig: el.getAttribute('data-orig') || null,
          rot: parseFloat(el.getAttribute('data-rot') ?? '') || 0, flipH: el.getAttribute('data-flip-h') === '1', flipV: el.getAttribute('data-flip-v') === '1',
        };
      },
    }],
    toDOM: (n) => {
      const a: Record<string, string> = { src: n.attrs.src, alt: n.attrs.alt };
      if (n.attrs.width) a.width = String(Math.round(n.attrs.width));
      if (n.attrs.height) a.height = String(Math.round(n.attrs.height));
      const c = n.attrs.crop as number[] | null;
      // Размер из документа: ширина и пропорции (aspect-ratio) — рисунок можно растянуть, а при сжатии до ширины страницы пропорции остаются.
      const st: string[] = [];
      if (n.attrs.width && n.attrs.height) st.push(`width:${Math.round(n.attrs.width)}px`, `aspect-ratio:${Math.round(n.attrs.width)}/${Math.round(n.attrs.height)}`, 'height:auto');
      if (c && c.some((x) => x > 0)) {
        // Обрезка: окно просмотра по исходной картинке (object-view-box), размер рамки — как в документе.
        const pc = c.map((x) => `${(x * 100).toFixed(3)}%`);
        a['data-crop'] = c.map((x) => x.toFixed(5)).join(',');
        st.push(`object-view-box:inset(${pc[1]} ${pc[2]} ${pc[3]} ${pc[0]})`);
      }
      const rad = Math.max(0, Math.min(50, Number(n.attrs.radius) || 0));
      if (rad) {
        a['data-radius'] = String(rad);
        // Скругление от меньшей стороны, как у roundRect в Word; без размера — в процентах.
        st.push(n.attrs.width && n.attrs.height ? `border-radius:${(Math.min(n.attrs.width, n.attrs.height) * rad / 100).toFixed(1)}px` : `border-radius:${rad}%`);
      }
      if (n.attrs.shape) a['data-shape'] = JSON.stringify(n.attrs.shape);
      if (n.attrs.diagram) a['data-diagram'] = JSON.stringify(n.attrs.diagram);
      if (n.attrs.fx) { a['data-fx'] = JSON.stringify(n.attrs.fx); if (n.attrs.orig) a['data-orig'] = n.attrs.orig; }
      const rot = Number(n.attrs.rot) || 0;
      if (rot || n.attrs.flipH || n.attrs.flipV) {
        if (rot) a['data-rot'] = String(rot);
        if (n.attrs.flipH) a['data-flip-h'] = '1';
        if (n.attrs.flipV) a['data-flip-v'] = '1';
        // Отражение, затем поворот вокруг центра; рамка в потоке остаётся прежней.
        st.push(`transform:rotate(${rot}deg) scale(${n.attrs.flipH ? -1 : 1},${n.attrs.flipV ? -1 : 1})`);
      }
      if (st.length) a.style = st.join(';');
      const fl = n.attrs.float as Float | null;
      if (fl) {
        a['data-float'] = JSON.stringify(fl);
        a.class = FLOAT_CLASS[fl.mode];
        a.style = `${floatStyle(fl, n.attrs.width, n.attrs.height)};${a.style ?? ''}`;
      }
      return ['img', a];
    },
  },
  /**
   * Надпись (текстовое поле), рамка абзацев и плавающая таблица: блок с собственным текстом, который стоит вне потока
   * (за текстом, перед текстом) или обтекается. kind: textbox — надпись, table — плавающая таблица (в docx w:tblpPr).
   */
  frame: {
    group: 'block',
    content: '(paragraph | heading | bullet_list | ordered_list | table)+',
    isolating: true,
    attrs: { float: { default: null }, width: { default: null }, height: { default: null }, border: { default: null }, fill: { default: null }, pad: { default: null }, kind: { default: 'textbox' } },
    parseDOM: [{
      tag: 'div.frame-anchor',
      contentElement: '.frame-box',
      getAttrs: (d) => {
        const b = (d as HTMLElement).querySelector('.frame-box') as HTMLElement | null;
        const j = (k: string) => { try { return JSON.parse(b?.getAttribute(k) ?? 'null'); } catch { return null; } };
        return { float: j('data-float'), width: j('data-w'), height: j('data-h'), border: j('data-border'), fill: b?.getAttribute('data-fill') || null, pad: j('data-pad'), kind: b?.getAttribute('data-kind') ?? 'textbox' };
      },
    }],
    toDOM: (n) => {
      const fl = n.attrs.float as Float | null;
      const bd = n.attrs.border as FrameLine | null;
      const pad = n.attrs.pad as number[] | null;
      const st: string[] = ['box-sizing:border-box'];
      if (n.attrs.width) st.push(`width:${Math.round(n.attrs.width)}px`);
      if (n.attrs.height) st.push(`min-height:${Math.round(n.attrs.height)}px`);
      if (bd) st.push(`border:${bd.w}pt ${bd.s} ${bd.c}`);
      if (n.attrs.fill) st.push(`background:${n.attrs.fill}`);
      if (pad) st.push(`padding:${pad.map((x) => `${Math.round(x)}px`).join(' ')}`);
      if (fl?.mode === 'wrap') st.push(`float:${fl.side === 'right' ? 'right' : 'left'}`, `margin:${fl.dist.map((x) => `${Math.round(x)}px`).join(' ')}`);
      const a: Record<string, string> = { class: `frame-box fr${fl ? ` fr-${fl.mode}` : ''}${n.attrs.kind === 'table' ? ' fr-table' : ''}`, style: st.join(';'), 'data-kind': n.attrs.kind };
      if (fl) a['data-float'] = JSON.stringify(fl);
      if (n.attrs.width) a['data-w'] = String(n.attrs.width);
      if (n.attrs.height) a['data-h'] = String(n.attrs.height);
      if (bd) a['data-border'] = JSON.stringify(bd);
      if (n.attrs.fill) a['data-fill'] = n.attrs.fill;
      if (pad) a['data-pad'] = JSON.stringify(pad);
      return ['div', { class: `frame-anchor ${fl ? 'fa-out' : 'fa-flow'}` }, ['div', a, 0]];
    },
  },
  /**
   * Разрыв раздела: со следующей страницы или (cont) на текущей. `page` — параметры страницы раздела, который начинается после разрыва
   * (размер, ориентация, поля); null — как у предыдущего. Первый раздел описан в DocMeta.page.
   */
  section_break: {
    group: 'block',
    atom: true,
    selectable: true,
    attrs: { page: { default: null }, cont: { default: false } },
    parseDOM: [{ tag: 'div.sect-break', getAttrs: (d) => { const cont = (d as HTMLElement).hasAttribute('data-cont'); try { return { page: JSON.parse((d as HTMLElement).getAttribute('data-page') ?? 'null'), cont }; } catch { return { page: null, cont }; } } }],
    toDOM: (n) => {
      const p = n.attrs.page as { w: number; h: number } | null;
      const name = n.attrs.cont ? 'Разрыв раздела (на текущей странице)' : 'Разрыв раздела';
      const label = p ? `${name} · ${p.w > p.h ? 'альбомная' : 'книжная'}` : name;
      return ['div', { class: 'sect-break', 'data-label': label, 'data-page': JSON.stringify(p), ...(n.attrs.cont ? { 'data-cont': '1' } : {}), contenteditable: 'false' }];
    },
  },
  /** Формула: запись в стиле LaTeX (tex); на листе — MathML, в docx — формула Word (OMML). */
  math: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { tex: { default: '' } },
    parseDOM: [{ tag: 'span.math[data-tex]', getAttrs: (d) => ({ tex: (d as HTMLElement).getAttribute('data-tex') ?? '' }) }],
    toDOM: (n) => {
      const span = document.createElement('span');
      span.className = 'math';
      span.dataset.tex = n.attrs.tex as string;
      span.title = 'Формула — дважды щёлкните, чтобы изменить';
      span.contentEditable = 'false';
      span.innerHTML = toMathML(parseTex(n.attrs.tex as string));
      return span;
    },
  },
  /** Ссылка на источник: «[1, с. 25]». ids — номера карточек, page — страница. Текст ссылки ставит biblio.ts. */
  cite: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { ids: { default: [] }, page: { default: '' } },
    parseDOM: [{ tag: 'span.cite[data-ids]', getAttrs: (d) => {
      const e = d as HTMLElement;
      return { ids: (e.getAttribute('data-ids') ?? '').split(',').map(Number).filter((n) => n > 0), page: e.getAttribute('data-page') ?? '' };
    } }],
    toDOM: (n) => ['span', { class: 'cite', 'data-ids': (n.attrs.ids as number[]).join(','), 'data-page': n.attrs.page }],
  },
  /** Список литературы: строки строит biblio.ts по карточкам источников. */
  biblio: {
    group: 'block',
    atom: true,
    selectable: true,
    parseDOM: [{ tag: 'div.biblio' }],
    toDOM: () => ['div', { class: 'biblio', contenteditable: 'false' }],
  },
  /** Сноска (end: false) или концевая сноска (end: true). Текст — блоки в JSON (content), номер ставит footnotes.ts. */
  footnote: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { content: { default: [] }, end: { default: false } },
    parseDOM: [{ tag: 'sup.fn', getAttrs: (d) => {
      const e = d as HTMLElement;
      try { return { content: JSON.parse(e.getAttribute('data-content') ?? '[]'), end: e.getAttribute('data-end') === '1' }; } catch { return { content: [], end: false }; }
    } }],
    toDOM: (n) => ['sup', { class: 'fn', 'data-end': n.attrs.end ? '1' : '0', 'data-content': JSON.stringify(n.attrs.content) }],
  },
  /** Оглавление (поле TOC Word). Строки строит toc.ts по заголовкам документа и обновляет сами. */
  toc: {
    group: 'block',
    atom: true,
    selectable: true,
    draggable: false,
    /** caption — список иллюстраций по подписям («Рисунок», «Таблица»…) вместо заголовков; null — оглавление. */
    attrs: { levels: { default: 3 }, caption: { default: null } },
    parseDOM: [{ tag: 'div.toc[data-levels]', getAttrs: (d) => ({ levels: Number((d as HTMLElement).getAttribute('data-levels')) || 3, caption: (d as HTMLElement).getAttribute('data-caption') || null }) }],
    toDOM: (n) => ['div', { class: 'toc', 'data-levels': String(n.attrs.levels), ...(n.attrs.caption ? { 'data-caption': n.attrs.caption } : {}), contenteditable: 'false' }],
  },
  /** Номер подписи (поле SEQ Word): «Рисунок 3», «Таблица 2». Число считает плагин captions.ts по порядку в документе. */
  seq: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { name: { default: 'Рисунок' } },
    parseDOM: [{ tag: 'span.seq[data-seq]', getAttrs: (d) => ({ name: (d as HTMLElement).getAttribute('data-seq') }) }],
    toDOM: (n) => ['span', { class: 'seq', 'data-seq': n.attrs.name, title: `Номер: ${n.attrs.name} (обновляется сам)` }],
  },
  /** Закладка (w:bookmarkStart): невидимая точка в тексте с именем; на неё ведут ссылки «#имя». */
  bookmark: {
    inline: true,
    group: 'inline',
    atom: true,
    selectable: false,
    attrs: { name: {} },
    parseDOM: [{ tag: 'span.bm[data-name]', getAttrs: (d) => ({ name: (d as HTMLElement).getAttribute('data-name') }) }],
    toDOM: (n) => ['span', { class: 'bm', 'data-name': n.attrs.name, title: `Закладка «${n.attrs.name}»`, contenteditable: 'false' }],
  },
  /** Перекрёстная ссылка (поле REF/PAGEREF): target — закладка цели, show — что показывать. Текст ставит xref.ts. */
  xref: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { target: { default: '' }, show: { default: 'label' } },
    parseDOM: [{ tag: 'span.xref[data-target]', getAttrs: (d) => ({ target: (d as HTMLElement).getAttribute('data-target'), show: (d as HTMLElement).getAttribute('data-show') ?? 'label' }) }],
    toDOM: (n) => ['span', { class: 'xref', 'data-target': n.attrs.target, 'data-show': n.attrs.show, title: 'Перекрёстная ссылка (обновляется сама). Ctrl+щелчок — к цели.' }],
  },
  /** Поле номера страницы (PAGE) или числа страниц (NUMPAGES): в колонтитулах заменяется числом на каждой странице. */
  field: {
    inline: true,
    group: 'inline',
    atom: true,
    attrs: { kind: { default: 'page' } },
    parseDOM: [{ tag: 'span.fld', getAttrs: (d) => ({ kind: (d as HTMLElement).getAttribute('data-kind') === 'pages' ? 'pages' : 'page' }) }],
    toDOM: (n) => ['span', { class: 'fld', 'data-kind': n.attrs.kind, title: n.attrs.kind === 'pages' ? 'Число страниц' : 'Номер страницы' }, n.attrs.kind === 'pages' ? '‹N›' : '‹№›'],
  },
  hard_break: {
    inline: true,
    group: 'inline',
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM: () => ['br'],
  },
  text: { group: 'inline' },
  ...tableNodes({
    tableGroup: 'block',
    cellContent: 'block+',
    cellAttributes: {
      background: {
        default: null,
        getFromDOM: (d) => (d as HTMLElement).style.backgroundColor || null,
        setDOMAttr: (v, attrs) => { if (v) attrs.style = `${attrs.style ?? ''};background-color:${v}`; },
      },
      /** Формула ячейки (=SUM(B2:B4), =A2*C2, =SUM(ABOVE)): в ячейке виден результат (table-formulas.ts). */
      formula: {
        default: null,
        getFromDOM: (d) => (d as HTMLElement).getAttribute('data-formula') || null,
        setDOMAttr: (v, attrs) => { if (v) { attrs['data-formula'] = v; attrs.title = `Формула: ${v}`; attrs.class = `${attrs.class ?? ''} fx`.trim(); } },
      },
      /** Вертикальное выравнивание текста в ячейке: top, middle, bottom. */
      valign: {
        default: null,
        getFromDOM: (d) => { const v = (d as HTMLElement).style.verticalAlign; return v === 'middle' || v === 'bottom' ? v : null; },
        setDOMAttr: (v, attrs) => { if (v) attrs.style = `${attrs.style ?? ''};vertical-align:${v}`; },
      },
      /** Границы ячейки: { t, r, b, l }, каждая { w (pt), c (цвет), s (solid, dashed, dotted, double, none) } или null — как у таблицы. */
      borders: {
        default: null,
        getFromDOM: (d) => { try { return JSON.parse((d as HTMLElement).getAttribute('data-borders') ?? 'null'); } catch { return null; } },
        setDOMAttr: (v, attrs) => { if (v) { attrs['data-borders'] = JSON.stringify(v); attrs.style = `${attrs.style ?? ''};${cellBorderCss(v as CellBorders)}`; } },
      },
      /** Направление текста: btLr — снизу вверх, tbRl — сверху вниз (w:textDirection). */
      dir: {
        default: null,
        getFromDOM: (d) => { const v = (d as HTMLElement).getAttribute('data-dir'); return v === 'btLr' || v === 'tbRl' ? v : null; },
        setDOMAttr: (v, attrs) => { if (v) { attrs['data-dir'] = v as string; attrs.class = `${attrs.class ?? ''} dir-${v}`.trim(); } },
      },
    },
  }),
};

export const tableAlignCss = (a: string): string => (a === 'center' ? 'margin-left:auto;margin-right:auto' : a === 'right' ? 'margin-left:auto;margin-right:0' : 'margin-left:0;margin-right:auto');

/** Граница одной стороны ячейки. */
export interface ParaBorders { t: Edge | null; r: Edge | null; b: Edge | null; l: Edge | null }
export interface Edge { w: number; c: string; s: 'solid' | 'dashed' | 'dotted' | 'double' | 'none' }
export interface CellBorders { t: Edge | null; r: Edge | null; b: Edge | null; l: Edge | null }

const edgeCss = (side: string, e: Edge | null): string => (!e ? '' : e.s === 'none' ? `border-${side}:hidden` : `border-${side}:${e.w}pt ${e.s} ${e.c}`);
/** CSS границ ячейки; «нет границы» — hidden, чтобы сосед не рисовал свою на общей линии. */
export const cellBorderCss = (b: CellBorders): string => [edgeCss('top', b.t), edgeCss('right', b.r), edgeCss('bottom', b.b), edgeCss('left', b.l)].filter(Boolean).join(';');

nodes.table_row = {
  ...nodes.table_row,
  /** header — строка заголовка повторяется на каждой странице (w:tblHeader). */
  attrs: { height: { default: null }, header: { default: false } },
  parseDOM: [{ tag: 'tr', getAttrs: (d) => { const m = /^([\d.]+)pt$/.exec((d as HTMLElement).style.height); return { height: m ? parseFloat(m[1]) : null, header: (d as HTMLElement).hasAttribute('data-header') }; } }],
  toDOM: (n) => ['tr', { ...(n.attrs.height ? { style: `height:${n.attrs.height}pt` } : {}), ...(n.attrs.header ? { 'data-header': '1', title: 'Повторяется на каждой странице' } : {}) }, 0],
};

// Таблица: признак «с границами» (стиль «Сетка таблицы» в docx).
nodes.table = {
  ...nodes.table,
  /** align — положение таблицы на странице (left, center, right), если она уже полосы текста. */
  /**
   * look — стиль из «Конструктора»: { style, header, total, banded, firstCol } (цвета уже записаны в ячейки);
   * pad — поля ячеек [верх, право, низ, лево], pt; autofit — столбцы по содержимому (а не фиксированные).
   */
  attrs: { borders: { default: true }, align: { default: null }, look: { default: null }, pad: { default: null }, autofit: { default: false } },
  toDOM: (n) => {
    const style: string[] = [];
    if (n.attrs.align) style.push(tableAlignCss(n.attrs.align as string));
    const pad = n.attrs.pad as number[] | null;
    if (pad) style.push(`--cell-pad:${pad.map((v) => `${v}pt`).join(' ')}`);
    return ['table', { class: `${n.attrs.borders ? 'bordered' : 'plain'}${pad ? ' padded' : ''}${n.attrs.autofit ? ' autofit' : ''}`, ...(style.length ? { style: style.join(';') } : {}) }, ['tbody', 0]];
  },
};

/** Выделение «Основной текст» не нужно: текст без шрифта наследует шрифт документа. */
const marks: Record<string, MarkSpec> = {
  link: {
    attrs: { href: {} },
    inclusive: false,
    parseDOM: [{ tag: 'a[href]', getAttrs: (d) => ({ href: (d as HTMLElement).getAttribute('href') }) }],
    toDOM: (m) => ['a', { href: m.attrs.href, title: `${m.attrs.href}\nCtrl+щелчок — открыть ссылку` }, 0],
  },
  strong: {
    parseDOM: [{ tag: 'strong' }, { tag: 'b' }, { style: 'font-weight', getAttrs: (v) => /^(bold(er)?|[5-9]\d\d)$/.test(v as string) && null }],
    toDOM: () => ['strong', 0],
  },
  em: { parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }], toDOM: () => ['em', 0] },
  underline: { parseDOM: [{ tag: 'u' }, { style: 'text-decoration=underline' }], toDOM: () => ['u', 0] },
  strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, { style: 'text-decoration=line-through' }], toDOM: () => ['s', 0] },
  sup: { excludes: 'sub', parseDOM: [{ tag: 'sup' }], toDOM: () => ['sup', 0] },
  sub: { excludes: 'sup', parseDOM: [{ tag: 'sub' }], toDOM: () => ['sub', 0] },
  /**
   * Примечание (комментарий рецензента) на куске текста. Вся ветка — в атрибутах: автор, время, текст, ответы,
   * «решено». Одинаковые атрибуты на всех кусках одного примечания (id связывает их). Метки разных примечаний
   * могут лежать на одном тексте (excludes: '').
   */
  comment: {
    attrs: { id: {}, author: { default: '' }, date: { default: '' }, text: { default: '' }, replies: { default: [] }, done: { default: false } },
    inclusive: false,
    excludes: '',
    parseDOM: [{ tag: 'span.cmt[data-cmt]', getAttrs: (d) => {
      try { return JSON.parse((d as HTMLElement).getAttribute('data-cmt') ?? ''); } catch { return false; }
    } }],
    toDOM: (m) => ['span', { class: `cmt${m.attrs.done ? ' cmt-done' : ''}`, 'data-cmt-id': String(m.attrs.id), 'data-cmt': JSON.stringify(m.attrs) }, 0],
  },
  ins: revMark('ins'),
  del: revMark('del'),
  /** w:rPrChange: `before` — прежние метки оформления (JSON). Текущее оформление — обычные метки. */
  fmtRev: {
    attrs: { id: {}, author: { default: '' }, date: { default: '' }, before: { default: [] } },
    inclusive: false,
    parseDOM: [{ tag: 'span[data-fmt-rev]', priority: 60, getAttrs: (d) => { try { return JSON.parse((d as HTMLElement).getAttribute('data-fmt-rev') ?? ''); } catch { return false; } } }],
    toDOM: (m) => ['span', { class: 'rev-fmt', 'data-fmt-rev': JSON.stringify(m.attrs), title: fmtTitle(m.attrs as FmtRevision) }, 0],
  },
  /** Шрифт, кегль (pt), цвет текста и заливка (#RRGGBB) — одним слоем. */
  textStyle: {
    // fx — эффекты символов через пробел: caps, smallcaps, shadow, outline, emboss, imprint (docx: w:caps, w:smallCaps, w:shadow, w:outline, w:emboss, w:imprint).
    attrs: { font: { default: null }, size: { default: null }, color: { default: null }, bg: { default: null }, fx: { default: null } },
    parseDOM: [{
      tag: 'span[style]',
      getAttrs: (d) => {
        const st = (d as HTMLElement).style;
        const font = st.fontFamily ? st.fontFamily.split(',')[0].replace(/["']/g, '').trim() : null;
        const px = /([\d.]+)px/.exec(st.fontSize);
        const pt = /([\d.]+)pt/.exec(st.fontSize);
        const size = pt ? parseFloat(pt[1]) : px ? Math.round(parseFloat(px[1]) * 0.75 * 2) / 2 : null;
        const color = st.color || null;
        const bg = st.backgroundColor || null;
        const fx = (d as HTMLElement).getAttribute('data-fx') || null;
        return font || size || color || bg || fx ? { font, size, color, bg, fx } : false;
      },
    }],
    toDOM: (m) => {
      const s: string[] = [];
      if (m.attrs.font) s.push(`font-family:${fontStack(m.attrs.font)}`);
      if (m.attrs.size) s.push(`font-size:${m.attrs.size}pt`);
      if (m.attrs.color) s.push(`color:${m.attrs.color}`);
      if (m.attrs.bg) s.push(`background-color:${m.attrs.bg}`);
      const fx = (m.attrs.fx as string | null) ?? '';
      if (fx) s.push(...fxCss(fx));
      return ['span', { style: s.join(';'), ...(fx ? { 'data-fx': fx } : {}) }, 0];
    },
  },
};

/** CSS эффектов символов. Тень, рельеф и гравировка — text-shadow (рельеф и гравировка зеркальны), контур — обводка без заливки. */
export function fxCss(fx: string): string[] {
  const f = new Set(fx.split(' '));
  const out: string[] = [];
  if (f.has('caps')) out.push('text-transform:uppercase');
  if (f.has('smallcaps')) out.push('font-variant:small-caps');
  if (f.has('outline')) out.push('-webkit-text-stroke:0.7px currentColor', '-webkit-text-fill-color:transparent');
  const sh: string[] = [];
  if (f.has('shadow')) sh.push('1px 1px 1.5px rgba(0,0,0,.5)');
  if (f.has('emboss')) sh.push('1px 1px 0 rgba(255,255,255,.9)', '-1px -1px 0 rgba(0,0,0,.35)');
  if (f.has('imprint')) sh.push('-1px -1px 0 rgba(255,255,255,.9)', '1px 1px 0 rgba(0,0,0,.35)');
  if (sh.length) out.push(`text-shadow:${sh.join(',')}`);
  return out;
}

export const schema = new Schema({ nodes, marks });

/** Нумерация для CSS: list-style-type по формату. */
export const LIST_TYPES: Record<string, string> = {
  decimal: 'decimal', lowerLetter: 'lower-alpha', upperLetter: 'upper-alpha', lowerRoman: 'lower-roman', upperRoman: 'upper-roman',
};
