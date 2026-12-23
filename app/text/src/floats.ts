// Плавающие рисунки: «за текстом», «перед текстом» (положение от страницы, поля или абзаца) и с обтеканием справа или слева.
// Они не занимают места в строке, поэтому колонтитулы с логотипом не раздуваются. Положение считается после вёрстки страниц.

import type { Node as PMNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { PageBox } from './pagination';
import { PX } from './pagination';

export interface Float {
  /** behind — за текстом, front — перед текстом, wrap — обтекание (рисунок прижат к краю абзаца). */
  mode: 'behind' | 'front' | 'wrap';
  /** Для wrap: с какой стороны рисунок. */
  side?: 'left' | 'right';
  hRel: 'page' | 'margin' | 'column' | 'character';
  /** Смещение от точки отсчёта, px; null — по выравниванию. */
  hOff: number | null;
  hAlign: 'left' | 'center' | 'right' | null;
  vRel: 'page' | 'margin' | 'paragraph' | 'line';
  vOff: number | null;
  vAlign: 'top' | 'center' | 'bottom' | null;
  /** Отступы текста от рисунка: сверху, снизу, слева, справа, px. */
  dist: [number, number, number, number];
  /** Рисунок шире полосы текста (обтекание некуда): стоит по координатам, а абзац-якорь отодвигает следующий текст и таблицы под себя (в docx «сверху и снизу»). */
  reserve?: boolean;
}

const isFrameBox = (e: HTMLElement) => e.classList.contains('frame-box');

export const FLOAT_CLASS: Record<Float['mode'], string> = { behind: 'fl fl-behind', front: 'fl fl-front', wrap: 'fl fl-wrap' };

/** Начальный CSS рисунка (до расчёта положения). */
export function floatStyle(f: Float, w: number | null, h: number | null): string {
  const s: string[] = ['max-width:none'];
  if (w && h) s.push(`width:${Math.round(w)}px`, `height:${Math.round(h)}px`);
  if (f.mode === 'wrap') {
    const side = f.side === 'right' ? 'right' : 'left';
    s.push(`float:${side}`);
    const [t, b, l, r] = [f.dist[0], f.dist[1], f.dist[2], f.dist[3]];
    // Смещение от абзаца вниз и от левого края полосы вправо (Word): строки выше картинки идут во всю ширину.
    const down = (f.vRel === 'paragraph' || f.vRel === 'line') && !f.vAlign && (f.vOff ?? 0) > 0 ? Math.round(f.vOff as number) : 0;
    const right = side === 'left' && (f.hRel === 'column' || f.hRel === 'margin') && !f.hAlign && (f.hOff ?? 0) > 0 ? Math.round(f.hOff as number) : 0;
    s.push(`margin:${Math.round(t) + down}px ${Math.round(r)}px ${Math.round(b)}px ${Math.round(l) + right}px`);
    if (down) s.push(`shape-outside:inset(${down}px 0 0 0)`);
  }
  return s.join(';');
}

interface Ctx {
  /** Корень, внутри которого лежит рисунок, и у него position: relative/absolute (его границы — начало координат). */
  root: HTMLElement;
  boxes: PageBox[];
  sheetW: number;
  /** Масштаб экрана (zoom листа). */
  scale: number;
  /** Для колонтитулов: страница известна заранее и начало координат — угол листа. */
  fixed?: { box: PageBox; originX: number; originY: number };
}

/** Положение «по умолчанию» для нового рисунка или фигуры: плавающий, перед текстом, у начала абзаца с курсором (его можно сразу перетащить). */
export const FLOAT_FRONT: Float = { mode: 'front', hRel: 'column', hOff: 0, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 8, 8] };

const num = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Расставить плавающие рисунки (за и перед текстом) внутри root по параметрам их страницы. */
/** Возвращает true, если у рамок с обтеканием изменились поля (вёрстку страниц надо пересчитать). */
export function placeFloats(ctx: Ctx): boolean {
  let flow = false;
  const rootRect = ctx.root.getBoundingClientRect();
  for (const img of ctx.root.querySelectorAll<HTMLElement>('img.fl-behind, img.fl-front, .frame-box.fr-behind, .frame-box.fr-front, .frame-box.fr-wrap')) {
    let f: Float;
    try { f = JSON.parse(img.dataset.float ?? 'null') as Float; } catch { continue; }
    if (!f) continue;
    const w = isFrameBox(img) ? img.offsetWidth : parseFloat(img.style.width) || img.offsetWidth;
    const h = isFrameBox(img) ? img.offsetHeight : parseFloat(img.style.height) || img.offsetHeight;
    const isFrame = img.classList.contains('frame-box');
    // Надпись стоит в потоке пустой «якорной» оболочкой нулевой высоты — от неё и считается положение.
    const para = isFrame ? img.parentElement : (img.closest('p, h1, h2, h3, h4, h5, h6, li') as HTMLElement | null);
    const paraRect = (para ?? img).getBoundingClientRect();
    const paraY = (paraRect.top - rootRect.top) / ctx.scale;
    const paraX = (paraRect.left - rootRect.left) / ctx.scale;

    let box = ctx.fixed?.box;
    let ox = ctx.fixed?.originX ?? 0;
    let oy = ctx.fixed?.originY ?? 0;
    if (!box) {
      // Лист абзаца: последний, чей верх выше абзаца (при листах рядами — и левый край левее).
      let idx = 0;
      for (let i = 0; i < ctx.boxes.length; i++) if (ctx.boxes[i].top <= paraY + 1 && (ctx.boxes[i].left ?? 0) <= paraX + 1) idx = i;
      box = ctx.boxes[idx];
      if (!box) continue;
      ox = (box.left ?? 0) + (ctx.sheetW - box.W) / 2;
      oy = box.top;
    }
    const pg = box.page;
    const L = pg.left * PX, R = pg.right * PX, T = pg.top * PX, B = pg.bottom * PX;
    if (img.classList.contains('fr-wrap')) {
      // Обтекание: рамка «прижата» к левому или правому краю полосы текста, положение из файла — отступ от поля или страницы.
      const textW = box.W - L - R;
      let off: number | null = null;
      if (f.hAlign === 'right') off = textW - w;
      else if (f.hAlign === 'center') off = (textW - w) / 2;
      else if (f.hAlign === 'left') off = 0;
      else if (f.hOff != null) off = Math.max(0, f.hRel === 'page' ? f.hOff - L : f.hOff);
      if (off == null) continue;
      const right = off + w / 2 > textW / 2;
      const set = (prop: 'float' | 'marginLeft' | 'marginRight' | 'marginTop', val: string) => { if (img.style[prop] !== val) { img.style[prop] = val; flow = true; } };
      set('float', right ? 'right' : 'left');
      set('marginLeft', right ? `${f.dist[2]}px` : `${Math.round(off + f.dist[2])}px`);
      set('marginRight', right ? `${Math.round(Math.max(0, textW - off - w) + f.dist[3])}px` : `${f.dist[3]}px`);
      if (f.vRel === 'paragraph' && f.vOff) set('marginTop', `${Math.round(f.vOff + f.dist[0])}px`);
      continue;
    }

    // По горизонтали: от страницы, поля (колонки) или от абзаца.
    let b0 = 0, b1 = box.W;
    if (f.hRel === 'margin' || f.hRel === 'column') { b0 = L; b1 = box.W - R; }
    let x: number;
    if (f.hRel === 'character') x = paraX - ox + num(f.hOff);
    else if (f.hAlign === 'left') x = b0;
    else if (f.hAlign === 'center') x = (b0 + b1 - w) / 2;
    else if (f.hAlign === 'right') x = b1 - w;
    else x = b0 + num(f.hOff);

    // По вертикали: от страницы, поля или абзаца.
    let y: number;
    if (f.vRel === 'paragraph' || f.vRel === 'line') y = paraY - oy + num(f.vOff);
    else {
      let c0 = 0, c1 = box.H;
      if (f.vRel === 'margin') { c0 = T; c1 = box.H - B; }
      if (f.vAlign === 'top') y = c0;
      else if (f.vAlign === 'center') y = (c0 + c1 - h) / 2;
      else if (f.vAlign === 'bottom') y = c1 - h;
      else y = c0 + num(f.vOff);
    }
    // Абзац в колонке или на листе в ряду сдвинут (position: relative) — рисунок отсчитывается от него.
    let cx = 0, cy = 0;
    const op = img.offsetParent as HTMLElement | null;
    if (op && op !== ctx.root && ctx.root.contains(op)) {
      const r = op.getBoundingClientRect();
      cx = (r.left - rootRect.left) / ctx.scale + op.clientLeft;
      cy = (r.top - rootRect.top) / ctx.scale + op.clientTop;
    }
    img.style.left = `${ox + x - cx}px`;
    img.style.top = `${oy + y - cy}px`;
  }
  return flow;
}

/** Место под широким плавающим рисунком (Float.reserve): абзац-якорь получает верхний отступ, текст и таблицы дальше встают под рисунком.
 *  Считается из документа (без замеров), поэтому не зацикливает вёрстку. */
export const floatReservePlugin: Plugin<DecorationSet> = new Plugin<DecorationSet>({
  state: {
    init: (_c, s) => reserveDecos(s.doc),
    apply: (tr, prev, _o, s) => (tr.docChanged ? reserveDecos(s.doc) : prev),
  },
  props: { decorations(s): DecorationSet | undefined { return floatReservePlugin.getState(s); } },
});

function reserveDecos(doc: PMNode): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((n, pos) => {
    if (!n.isTextblock) return true;
    let need = 0;
    n.forEach((c) => {
      const f = c.type.name === 'image' ? (c.attrs.float as Float | null) : null;
      if (f?.reserve && !f.vAlign && (f.vRel === 'paragraph' || f.vRel === 'line')) {
        const h = (c.attrs.height as number | null) ?? 0;
        need = Math.max(need, Math.round((f.vOff ?? 0) + h + f.dist[1]));
      }
    });
    if (need > 0) out.push(Decoration.node(pos, pos + n.nodeSize, { style: `padding-top:${need}px` }));
    return false;
  });
  return DecorationSet.create(doc, out);
}
