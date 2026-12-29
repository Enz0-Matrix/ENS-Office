// Чтение и запись .docx (Office Open XML): абзацы, заголовки, начертание, шрифты и цвета,
// списки, таблицы, изображения, гиперссылки, разрывы страниц, размер страницы и поля.
// Чего версия 0.1 не умеет (сноски, примечания, фигуры, формулы, разделы…),
// не пропадает молча: список попадает в DocMeta.lossy, и программа не даёт сохранить поверх
// исходного файла (ADR-005: исходный файл не портим).

import { buildChart, captureChart, chartDataOf, CHART_NS, CHART_REL, OWN_MARK, writeChart, type ChartOrig } from './chart-docx';
import { MAIN_DOCM, readMacroPackage, VBA_REL, writeMacroPackage, type MacroPackage } from './macro/package';
import { Mark, type Node as PMNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { schema } from './schema';
import type { HeadingStyle, HeadingStyles } from './heading-styles';
import { chartAlt, chartSvg, chartToText, type ChartData } from './chart-svg';
import { ommlToTex, parseTex, toOMML } from './math';
import { xrefText } from './xref';

/** Поле REF / PAGEREF → вид перекрёстной ссылки (\\p — «выше/ниже», \\* MERGEFORMAT — текст целиком, иначе номер). */
function xrefFromInstr(instr: string): { target: string; show: string } | null {
  const m = /^\s*(REF|PAGEREF)\s+(\S+)(.*)$/i.exec(instr);
  if (!m) return null;
  const show = m[1].toUpperCase() === 'PAGEREF' ? 'page' : /\\p\b/.test(m[3]) ? 'above' : /MERGEFORMAT/i.test(m[3]) ? 'text' : 'label';
  return { target: m[2], show };
}
import { citeLabel, formatSource, numbering, type Source } from './biblio';
import { tocEntries, tocPage } from './toc';
import type { Scheme } from './numbering';
import type { Float } from './floats';
import type { CellBorders, Edge, FrameLine, ParaBorders } from './schema';

export interface PageSetup {
  w: number; h: number; top: number; bottom: number; left: number; right: number;
  /** Колонки раздела (w:cols): число и промежуток, pt; colW — ширины неравных колонок, pt; colSep — линия между колонками. */
  cols?: number; colSpace?: number; colW?: number[]; colSep?: boolean;
}
export interface DocDefaults { font: string; size: number; line: number; before: number; after: number }
/** Содержимое колонтитула — документ ProseMirror в виде JSON (null — пусто). */
export type HfDoc = Record<string, unknown> | null;
export interface HeaderFooter {
  header: HfDoc;
  footer: HfDoc;
  /** Колонтитулы первой страницы (если differentFirst). */
  firstHeader: HfDoc;
  firstFooter: HfDoc;
  differentFirst: boolean;
  /** Расстояние от края листа до колонтитула, pt. */
  headerDist: number;
  footerDist: number;
}
export const emptyHf = (): HeaderFooter => ({ header: null, footer: null, firstHeader: null, firstFooter: null, differentFirst: false, headerDist: 35.4, footerDist: 35.4 });

export interface DocMeta {
  page: PageSetup;
  defaults: DocDefaults;
  hf: HeaderFooter;
  /** Что при открытии не удалось перенести (человекочитаемо, с количеством). */
  lossy: string[];
  /** Автоматический перенос слов (w:autoHyphenation). */
  hyphenate?: boolean;
  /** Подложка — надпись по диагонали на каждой странице (в DOCX: WordArt в колонтитуле, как у Word). */
  watermark?: string | null;
  /** Шаг табуляции по умолчанию, pt (w:defaultTabStop), если не 36 (1,27 см). */
  tabStep?: number;
  /** Макросы файла (.docm, .dotm) как есть: пишутся обратно только в .docm. */
  macros?: MacroPackage;
  /** Режим «Исправления» включён (w:trackRevisions в settings.xml). */
  trackChanges?: boolean;
  /** Стили заголовков 1–6 из файла (Word, Р7); без них действует наше умолчание (heading-styles.ts). */
  headingStyles?: HeadingStyles;
}

/** A4, поля 2 / 2 / 3 / 1,5 см — привычные для российских документов. */
export const A4: PageSetup = { w: 595.3, h: 841.9, top: 56.7, bottom: 56.7, left: 85, right: 42.5 };
export const DEFAULTS: DocDefaults = { font: 'Times New Roman', size: 12, line: 1, before: 0, after: 0 };

export function newMeta(): DocMeta {
  return { page: { ...A4 }, defaults: { ...DEFAULTS }, hf: emptyHf(), lossy: [] };
}

const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
};
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const REL_HYPERLINK = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';

const HIGHLIGHT: Record<string, string> = {
  yellow: '#FFFF00', green: '#00FF00', cyan: '#00FFFF', magenta: '#FF00FF', blue: '#0000FF', red: '#FF0000',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
  darkYellow: '#808000', darkGray: '#808080', lightGray: '#C0C0C0', black: '#000000', white: '#FFFFFF',
};

// ---------------------------------------------------------------- чтение XML

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Повреждённый XML внутри docx');
  return doc;
}

const kids = (el: Element | null | undefined, name?: string): Element[] =>
  el ? [...el.children].filter((c) => !name || c.localName === name) : [];
const kid = (el: Element | null | undefined, name: string): Element | undefined => kids(el, name)[0];
const attr = (el: Element | null | undefined, name: string): string | null =>
  el ? (el.getAttributeNS(NS.w, name) ?? el.getAttribute(`w:${name}`)) : null;
/** Атрибут DrawingML (без пространства имён). */
const dattr = (el: Element | null | undefined, name: string): string | null => (el ? el.getAttribute(name) : null);
const relAttr = (el: Element, name: string): string | null => el.getAttributeNS(NS.r, name) ?? el.getAttribute(`r:${name}`);
const num = (v: string | null): number | null => (v == null || v === '' || isNaN(+v) ? null : +v);
/** Переключатель Word: <w:b/> — да, <w:b w:val="0"/> — нет. */
const flag = (el: Element | undefined): boolean | undefined => {
  if (!el) return undefined;
  const v = attr(el, 'val');
  return !(v === '0' || v === 'false' || v === 'off');
};
const descendants = (el: Element, name: string): Element[] => [...el.getElementsByTagName('*')].filter((e) => e.localName === name);

// ---------------------------------------------------------------- свойства

/** Шрифты темы документа (word/theme/theme1.xml): в docx шрифт часто задан не именем, а ссылкой на тему. */
let themeFonts: { minor: string; major: string } = { minor: '', major: '' };
/** Цвета темы (word/theme/theme1.xml, a:clrScheme): dk1, lt1, dk2, lt2, accent1…6, hlink, folHlink → #RRGGBB. */
let themeColors: Record<string, string> = {};
/** Алиасы цветов темы в документе (w:themeColor) и в теме. */
const THEME_ALIAS: Record<string, string> = { text1: 'dk1', background1: 'lt1', text2: 'dk2', background2: 'lt2', dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', hyperlink: 'hlink', followedHyperlink: 'folHlink' };

/** Цвет по w:themeColor с учётом w:themeShade (темнее) и w:themeTint (светлее), как считает Word. */
function themeColorOf(name: string | null, shade: string | null, tint: string | null): string | null {
  if (!name) return null;
  const base = themeColors[THEME_ALIAS[name] ?? name];
  if (!base) return null;
  const ch = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
  const sh = shade ? parseInt(shade, 16) / 255 : 1;
  const tn = tint ? parseInt(tint, 16) / 255 : 1;
  const out = ch.map((v) => Math.max(0, Math.min(255, Math.round(shade ? v * sh : tint ? 255 - (255 - v) * tn : v))));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

interface RFmt { b?: boolean; i?: boolean; u?: boolean; s?: boolean; sup?: boolean; sub?: boolean; font?: string; size?: number; color?: string; bg?: string; /** Эффекты символов (caps, smallcaps, shadow, outline, emboss, imprint). */ fx?: string[] }
interface PFmt {
  align?: 'left' | 'center' | 'right' | 'justify'; left?: number; right?: number; first?: number; before?: number; after?: number; line?: number;
  pageBreakBefore?: boolean; numId?: number; ilvl?: number; styleId?: string; tabs?: { p: number; k: string; l: string }[]; borders?: ParaBorders; shade?: string;
}
/** Условное форматирование стиля таблицы (w:tblStylePr): заливка, знаки, абзац. */
interface TblCond { fill: string | null; p: PFmt; r: RFmt }
interface StyleInfo { id: string; name: string; type: string; basedOn?: string; isDefault: boolean; p: PFmt; r: RFmt; /** Поля ячеек стиля таблицы (w:tblPr/w:tblCellMar). */ cellMar?: Element; /** Условия по типам: firstRow, lastRow, firstCol, lastCol, band1Horz, band2Horz. */ cond?: Map<string, TblCond> }

function parseRPr(rPr: Element | undefined): RFmt {
  const f: RFmt = {};
  if (!rPr) return f;
  const set = <K extends keyof RFmt>(k: K, v: RFmt[K] | undefined) => { if (v !== undefined) f[k] = v; };
  set('b', flag(kid(rPr, 'b')));
  set('i', flag(kid(rPr, 'i')));
  set('s', flag(kid(rPr, 'strike')));
  const u = kid(rPr, 'u');
  if (u) set('u', attr(u, 'val') !== 'none');
  const fx: string[] = [];
  for (const [tag, name] of [['caps', 'caps'], ['smallCaps', 'smallcaps'], ['shadow', 'shadow'], ['outline', 'outline'], ['emboss', 'emboss'], ['imprint', 'imprint']] as const) if (flag(kid(rPr, tag)) === true) fx.push(name);
  if (fx.length) f.fx = fx;
  const va = attr(kid(rPr, 'vertAlign'), 'val');
  if (va === 'superscript') f.sup = true;
  else if (va === 'subscript') f.sub = true;
  const fonts = kid(rPr, 'rFonts');
  const themed = (k: string | null) => (k ? (/^major/i.test(k) ? themeFonts.major : themeFonts.minor) : '');
  const font = attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi') ?? (themed(attr(fonts, 'asciiTheme') ?? attr(fonts, 'hAnsiTheme')) || null) ?? attr(fonts, 'cs') ?? attr(fonts, 'eastAsia');
  if (font) f.font = font;
  const sz = num(attr(kid(rPr, 'sz'), 'val'));
  if (sz) f.size = sz / 2;
  const colorEl = kid(rPr, 'color');
  const color = attr(colorEl, 'val');
  if (color && color !== 'auto' && /^[0-9a-f]{6}$/i.test(color)) f.color = `#${color.toUpperCase()}`;
  else {
    // Нет готового значения (или auto), но есть ссылка на цвет темы: считаем сами.
    const tc = themeColorOf(attr(colorEl, 'themeColor'), attr(colorEl, 'themeShade'), attr(colorEl, 'themeTint'));
    if (tc) f.color = tc;
  }
  const hl = attr(kid(rPr, 'highlight'), 'val');
  if (hl && HIGHLIGHT[hl]) f.bg = HIGHLIGHT[hl];
  const fill = attr(kid(rPr, 'shd'), 'fill');
  if (fill && fill !== 'auto' && /^[0-9a-f]{6}$/i.test(fill)) f.bg = `#${fill.toUpperCase()}`;
  return f;
}

/** w:tab w:val → вид стопа; x — «убрать позицию, заданную стилем» (clear), действует только при слиянии. */
const TAB_KINDS: Record<string, string> = { left: 'l', start: 'l', center: 'c', right: 'r', end: 'r', decimal: 'd', bar: 'b', clear: 'x' };
const TAB_VALS: Record<string, string> = { l: 'left', c: 'center', r: 'right', d: 'decimal', b: 'bar' };

/** Свойства абзаца слой поверх слоя (стиль → прямое). Позиции табуляции, как в Word, складываются по месту, а не заменяются. */
function mergeP(...layers: (PFmt | undefined)[]): PFmt {
  const out: PFmt = {};
  const stops = new Map<number, NonNullable<PFmt['tabs']>[number]>();
  for (const l of layers) {
    if (!l) continue;
    Object.assign(out, l);
    for (const t of l.tabs ?? []) if (t.k === 'x') stops.delete(t.p); else stops.set(t.p, t);
  }
  if (stops.size) out.tabs = [...stops.values()].sort((a, b) => a.p - b.p); else delete out.tabs;
  return out;
}

function parsePPr(pPr: Element | undefined): PFmt {
  const f: PFmt = {};
  if (!pPr) return f;
  const jc = attr(kid(pPr, 'jc'), 'val');
  if (jc) f.align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' || jc === 'distribute' ? 'justify' : 'left';
  const ind = kid(pPr, 'ind');
  if (ind) {
    const left = num(attr(ind, 'left') ?? attr(ind, 'start'));
    if (left != null) f.left = left / 20;
    const right = num(attr(ind, 'right') ?? attr(ind, 'end'));
    if (right != null) f.right = right / 20;
    const first = num(attr(ind, 'firstLine'));
    const hang = num(attr(ind, 'hanging'));
    if (hang) f.first = -hang / 20;
    else if (first != null) f.first = first / 20;
  }
  const tb = kid(pPr, 'tabs');
  if (tb) {
    const stops: { p: number; k: string; l: string }[] = [];
    for (const t of kids(tb, 'tab')) {
      const v = attr(t, 'val') ?? 'left';
      const pos = num(attr(t, 'pos'));
      const k = TAB_KINDS[v];
      if (pos == null || !k) continue; // num — позиция нумерации списка, задаётся отступом уровня
      const ld = attr(t, 'leader') ?? 'none';
      stops.push({ p: pos / 20, k, l: ld === 'dot' || ld === 'middleDot' ? 'dot' : ld === 'hyphen' ? 'hy' : ld === 'underscore' || ld === 'heavy' ? 'us' : 'none' });
    }
    if (stops.length) f.tabs = stops;
  }
  const bd = kid(pPr, 'pBdr');
  if (bd) {
    const side = (tag: string): Edge | null => { const e = parseEdge(kid(bd, tag)); return e && e.s !== 'none' ? e : null; };
    const b: ParaBorders = { t: side('top'), r: side('right'), b: side('bottom'), l: side('left') };
    if (b.t || b.r || b.b || b.l) f.borders = b;
  }
  const fill = attr(kid(pPr, 'shd'), 'fill');
  if (fill && fill !== 'auto' && /^[0-9a-f]{6}$/i.test(fill)) f.shade = `#${fill.toUpperCase()}`;
  const sp = kid(pPr, 'spacing');
  if (sp) {
    const before = num(attr(sp, 'before'));
    const after = num(attr(sp, 'after'));
    if (before != null) f.before = before / 20;
    if (after != null) f.after = after / 20;
    const line = num(attr(sp, 'line'));
    const rule = attr(sp, 'lineRule');
    if (line && (!rule || rule === 'auto')) f.line = Math.round((line / 240) * 100) / 100;
  }
  if (flag(kid(pPr, 'pageBreakBefore'))) f.pageBreakBefore = true;
  const np = kid(pPr, 'numPr');
  if (np) {
    f.numId = num(attr(kid(np, 'numId'), 'val')) ?? undefined;
    f.ilvl = num(attr(kid(np, 'ilvl'), 'val')) ?? undefined;
  }
  const st = attr(kid(pPr, 'pStyle'), 'val');
  if (st) f.styleId = st;
  return f;
}

// ---------------------------------------------------------------- импорт

interface ListInfo { kind: 'bullet' | 'ordered'; fmt: string; text?: string; start?: number; hang?: number; /** w:ind уровня, pt: left — положение текста от поля, hanging — расстояние номер → текст. */ left?: number; hanging?: number }

interface Ctx {
  files: Record<string, Uint8Array>;
  rels: Map<string, { target: string; type: string; external: boolean }>;
  styles: Map<string, StyleInfo>;
  defaultPara?: StyleInfo;
  /** Свойства абзаца из стиля таблицы (w:tblStyle/w:pPr): действуют на абзацы ячеек под стилем абзаца и прямым форматированием. */
  tableP?: PFmt;
  cellP?: PFmt;
  /** Знаки из условного форматирования стиля таблицы для текущей ячейки (под стилем знаков абзаца). */
  cellR?: RFmt;
  defaults: DocDefaults;
  /** numId → уровни. */
  nums: Map<number, ListInfo[]>;
  lossy: Map<string, number>;
  /** Форматирование знаков из стиля текущего абзаца: под прямым форматированием прогона. */
  baseR: RFmt;
  /** Стек сложных полей (TOC, PAGE, HYPERLINK…): в какой фазе, и ссылка, если поле — HYPERLINK. */
  fields: { phase: 'instr' | 'result'; instr: string; href?: string; suppress?: boolean }[];
  /** Формула поля { =… } в текущей ячейке таблицы (Word: «Формула»). */
  cellFormula?: string | null;
  /** Свойства разделов (w:sectPr) в порядке следования; последний — из конца w:body. */
  sects: Element[];
  /** Примечания из comments.xml (ветки без ответов-«детей») и открытые сейчас диапазоны примечаний. */
  comments?: { threads: Map<string, CommentThread>; replies: Set<string>; open: string[]; used: Set<string> };
  /** Тексты сносок и концевых сносок из word/footnotes.xml и word/endnotes.xml (по w:id) и связи этих частей. */
  notes?: { foot: Map<string, Element>; end: Map<string, Element>; footRels: Ctx['rels']; endRels: Ctx['rels'] };
  /** Внутри результата поля TOC: глубина вложенности полей; абзацы результата пропускаются (оглавление строится заново). */
  tocDepth?: number;
  /** Текущее исправление (внутри w:ins / w:del) и счётчик номеров исправлений. */
  rev?: { kind: 'ins' | 'del'; id: number; author: string; date: string } | null;
  revSeq: number;
}

interface CommentThread { id: number; author: string; date: string; text: string; replies: { author: string; date: string; text: string }[]; done: boolean }

const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';

/** comments.xml + commentsExtended.xml → ветки: ответы прикреплены к родителю, «решено» — из w15:done. */
function readComments(files: Record<string, Uint8Array>, rels: Ctx['rels']): NonNullable<Ctx['comments']> {
  const out: NonNullable<Ctx['comments']> = { threads: new Map(), replies: new Set(), open: [], used: new Set() };
  const part = [...rels.values()].find((r) => /\/comments$/.test(r.type));
  if (!part || !files[part.target]) return out;
  const ext = [...rels.values()].find((r) => /\/commentsExtended$/.test(r.type));
  const info = new Map<string, { parent: string | null; done: boolean }>();
  if (ext && files[ext.target]) {
    for (const e of parseXml(strFromU8(files[ext.target])).documentElement.getElementsByTagNameNS(W15, 'commentEx')) {
      info.set(e.getAttributeNS(W15, 'paraId') ?? '', { parent: e.getAttributeNS(W15, 'paraIdParent'), done: e.getAttributeNS(W15, 'done') === '1' });
    }
  }
  const byPara = new Map<string, string>();
  const all: { id: string; paraId: string; t: CommentThread }[] = [];
  for (const c of kids(parseXml(strFromU8(files[part.target])).documentElement, 'comment')) {
    const id = attr(c, 'id') ?? '';
    const paras = kids(c, 'p');
    const text = paras.map((p) => descendants(p, 't').map((t) => t.textContent ?? '').join('')).join('\n').trim();
    const paraId = paras.length ? paras[paras.length - 1].getAttributeNS(W14, 'paraId') ?? '' : '';
    if (paraId) byPara.set(paraId, id);
    all.push({ id, paraId, t: { id: Number(id) || 0, author: attr(c, 'author') ?? '', date: attr(c, 'date') ?? '', text, replies: [], done: !!info.get(paraId)?.done } });
  }
  const map = new Map(all.map((x) => [x.id, x.t]));
  for (const x of all) {
    const parent = x.paraId ? info.get(x.paraId)?.parent : null;
    const pid = parent ? byPara.get(parent) : undefined;
    const p = pid ? map.get(pid) : undefined;
    if (p && pid !== x.id) { p.replies.push({ author: x.t.author, date: x.t.date, text: x.t.text }); out.replies.add(x.id); }
  }
  for (const x of all) if (!out.replies.has(x.id)) out.threads.set(x.id, x.t);
  return out;
}

/** Поле TOC в абзаце: число уровней и глубина полей в конце абзаца (0 — поле закрылось в этом же абзаце). */
function tocField(p: Element): { levels: number; depth: number; caption: string | null } | null {
  let depth = 0, levels = 0, seen = false, first = true, caption: string | null = null;
  for (const e of p.getElementsByTagName('*')) {
    if (e.localName === 'fldChar') {
      const t = attr(e, 'fldCharType');
      if (t === 'begin') depth++;
      else if (t === 'end') depth--;
    } else if (e.localName === 'instrText' && first) {
      first = false;
      const m = /^\s*TOC\b(.*)$/i.exec(e.textContent ?? '');
      if (!m) return null;
      seen = true;
      const o = /\\o\s+"(\d)\s*-\s*(\d)"/.exec(m[1]);
      levels = o ? Math.min(6, Math.max(1, +o[2])) : 3;
      // Список иллюстраций Word: TOC \c "Рисунок" — по подписям с этим именем.
      const c = /\\c\s+"([^"]+)"/.exec(m[1]) ?? /\\c\s+(\S+)/.exec(m[1]);
      caption = c ? c[1] : null;
      if (caption) levels = 1;
    }
  }
  return seen ? { levels, depth, caption } : null;
}

/** Баланс полей в абзаце (begin − end). */
function fieldBalance(p: Element): number {
  let d = 0;
  for (const e of descendants(p, 'fldChar')) { const t = attr(e, 'fldCharType'); if (t === 'begin') d++; else if (t === 'end') d--; }
  return d;
}

const lose = (ctx: Ctx, what: string, n = 1) => ctx.lossy.set(what, (ctx.lossy.get(what) ?? 0) + n);

function readRels(files: Record<string, Uint8Array>, path: string): Ctx['rels'] {
  const out: Ctx['rels'] = new Map();
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const relsPath = `${dir}_rels/${path.slice(dir.length)}.rels`;
  if (!files[relsPath]) return out;
  for (const r of descendants(parseXml(strFromU8(files[relsPath])).documentElement, 'Relationship')) {
    const external = r.getAttribute('TargetMode') === 'External';
    let target = r.getAttribute('Target') ?? '';
    if (!external) target = target.startsWith('/') ? target.slice(1) : normalizePath(dir + target);
    out.set(r.getAttribute('Id') ?? '', { target, type: r.getAttribute('Type') ?? '', external });
  }
  return out;
}

function normalizePath(p: string): string {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

function readStyles(xml: string | undefined, ctx: Ctx): void {
  if (!xml) return;
  const root = parseXml(xml).documentElement;
  const dd = kid(root, 'docDefaults');
  const rd = parseRPr(kid(kid(dd, 'rPrDefault'), 'rPr'));
  const pd = parsePPr(kid(kid(dd, 'pPrDefault'), 'pPr'));
  if (rd.font) ctx.defaults.font = rd.font;
  if (rd.size) ctx.defaults.size = rd.size;
  if (pd.line) ctx.defaults.line = pd.line;
  if (pd.before != null) ctx.defaults.before = pd.before;
  if (pd.after != null) ctx.defaults.after = pd.after;
  for (const s of kids(root, 'style')) {
    const id = attr(s, 'styleId');
    if (!id) continue;
    ctx.styles.set(id, {
      id, name: attr(kid(s, 'name'), 'val') ?? id, type: attr(s, 'type') ?? 'paragraph',
      basedOn: attr(kid(s, 'basedOn'), 'val') ?? undefined, isDefault: attr(s, 'default') === '1',
      p: parsePPr(kid(s, 'pPr')), r: parseRPr(kid(s, 'rPr')),
      cellMar: kid(kid(s, 'tblPr'), 'tblCellMar'),
      cond: new Map(kids(s, 'tblStylePr').map((x): [string, TblCond] => {
        const f = attr(kid(kid(x, 'tcPr'), 'shd'), 'fill');
        return [attr(x, 'type') ?? '', { fill: f && f !== 'auto' ? hexColor(f) : null, p: parsePPr(kid(x, 'pPr')), r: parseRPr(kid(x, 'rPr')) }];
      })),
    });
  }
  ctx.defaultPara = [...ctx.styles.values()].find((s) => s.type === 'paragraph' && s.isDefault);
  // Обычный стиль («Normal») может переопределять шрифт и размер.
  if (ctx.defaultPara) {
    const n = resolveStyle(ctx, ctx.defaultPara.id);
    if (n.r.font) ctx.defaults.font = n.r.font;
    if (n.r.size) ctx.defaults.size = n.r.size;
    if (n.p.line) ctx.defaults.line = n.p.line;
    if (n.p.before != null) ctx.defaults.before = n.p.before;
    if (n.p.after != null) ctx.defaults.after = n.p.after;
  }
}

function resolveStyle(ctx: Ctx, id: string | undefined, depth = 0): { p: PFmt; r: RFmt } {
  const s = id ? ctx.styles.get(id) : undefined;
  if (!s || depth > 20) return { p: {}, r: {} };
  const base = s.basedOn ? resolveStyle(ctx, s.basedOn, depth + 1) : { p: {}, r: {} };
  // Здесь clear сохраняется: он должен снять позицию и у слоёв выше по цепочке (mergeP в конце).
  const tabs = [...(base.p.tabs ?? []), ...(s.p.tabs ?? [])];
  return { p: { ...base.p, ...s.p, ...(tabs.length ? { tabs } : {}) }, r: { ...base.r, ...s.r } };
}

function readNumbering(xml: string | undefined, ctx: Ctx): void {
  if (!xml) return;
  const root = parseXml(xml).documentElement;
  const abstracts = new Map<number, ListInfo[]>();
  for (const a of kids(root, 'abstractNum')) {
    const levels: ListInfo[] = [];
    for (const l of kids(a, 'lvl')) {
      const fmt = attr(kid(l, 'numFmt'), 'val') ?? 'decimal';
      const ind = kid(kid(l, 'pPr'), 'ind');
      const hang = num(attr(ind, 'hanging'));
      const lt = num(attr(ind, 'left') ?? attr(ind, 'start'));
      const pos = { left: lt != null ? lt / 20 : undefined, hanging: hang != null ? hang / 20 : undefined };
      levels[num(attr(l, 'ilvl')) ?? 0] = fmt === 'bullet' || fmt === 'none'
        ? { kind: 'bullet', fmt, ...pos }
        : { kind: 'ordered', fmt, text: attr(kid(l, 'lvlText'), 'val') ?? undefined, start: num(attr(kid(l, 'start'), 'val')) ?? 1, hang: hang ? hang / 20 : undefined, ...pos };
    }
    abstracts.set(num(attr(a, 'abstractNumId')) ?? 0, levels);
  }
  for (const n of kids(root, 'num')) {
    let levels = abstracts.get(num(attr(kid(n, 'abstractNumId'), 'val')) ?? -1);
    if (levels) {
      // w:lvlOverride/w:startOverride: список начинается не с 1 (нумерация «с продолжением»), копия, чтобы не менять общий abstractNum.
      for (const o of kids(n, 'lvlOverride')) {
        const st = num(attr(kid(o, 'startOverride'), 'val'));
        const i = num(attr(o, 'ilvl')) ?? 0;
        if (st == null || !levels[i] || levels[i].kind !== 'ordered') continue;
        levels = levels === abstracts.get(num(attr(kid(n, 'abstractNumId'), 'val')) ?? -1) ? [...levels] : levels;
        levels[i] = { ...levels[i], start: st };
      }
      ctx.nums.set(num(attr(n, 'numId')) ?? 0, levels);
    }
  }
}

function listInfo(ctx: Ctx, numId: number | undefined, ilvl: number): ListInfo | null {
  if (!numId) return null;
  const levels = ctx.nums.get(numId);
  if (!levels) return { kind: 'bullet', fmt: 'bullet' };
  return levels[ilvl] ?? levels[levels.length - 1] ?? { kind: 'bullet', fmt: 'bullet' };
}

const ORDERED_FMTS = ['decimal', 'decimalZero', 'lowerLetter', 'upperLetter', 'lowerRoman', 'upperRoman', 'russianLower', 'russianUpper'];
const orderedFmt = (fmt: string) => (ORDERED_FMTS.includes(fmt) ? fmt : 'decimal');

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

/** Метки, которые считаются оформлением знаков (их меняет отклонение исправления оформления). */
export const FMT_MARKS = new Set(['strong', 'em', 'underline', 'strike', 'sup', 'sub', 'textStyle']);

/** Состояние разбора одного абзаца: накопленное содержимое и ссылка. */
interface InlineAcc { nodes: PMNode[]; chunks: { nodes: PMNode[]; breakBefore: boolean; colBefore?: boolean }[]; breakNext: boolean; /** Следующий кусок начинается с новой колонки (w:br w:type="column"). */ colNext?: boolean; /** Блоки, вынесенные из абзаца (надписи): встают перед ним. */ blocks: PMNode[] }

function marksFor(ctx: Ctx, fmt: RFmt, href: string | undefined): readonly Mark[] {
  const m: Mark[] = [];
  const d = ctx.defaults;
  if (fmt.b) m.push(schema.marks.strong.create());
  if (fmt.i) m.push(schema.marks.em.create());
  if (fmt.u) m.push(schema.marks.underline.create());
  if (fmt.s) m.push(schema.marks.strike.create());
  if (fmt.sup) m.push(schema.marks.sup.create());
  else if (fmt.sub) m.push(schema.marks.sub.create());
  const font = fmt.font && fmt.font !== d.font ? fmt.font : null;
  const size = fmt.size && fmt.size !== d.size ? fmt.size : null;
  const fx = fmt.fx?.length ? fmt.fx.join(' ') : null;
  if (font || size || fmt.color || fmt.bg || fx) m.push(schema.marks.textStyle.create({ font, size, color: fmt.color ?? null, bg: fmt.bg ?? null, fx }));
  if (href) m.push(schema.marks.link.create({ href }));
  if (ctx.comments?.open.length) for (const id of ctx.comments.open) {
    const t = ctx.comments.threads.get(id);
    if (t) { m.push(schema.marks.comment.create(t)); ctx.comments.used.add(id); }
  }
  if (ctx.rev) m.push(schema.marks[ctx.rev.kind].create({ id: ctx.rev.id, author: ctx.rev.author, date: ctx.rev.date }));
  return Mark.setFrom(m);
}

function addText(acc: InlineAcc, text: string, marks: readonly Mark[]): void {
  if (text) acc.nodes.push(schema.text(text, marks));
}

const EMU = 9525;

/** wp:anchor → плавающий рисунок. «Сверху и снизу» и широкие рисунки с обтеканием: по координатам с резервом места под рисунком (Float.reserve). */
function parseAnchor(a: Element, box = false): Float | null {
  const wrap = [...a.children].map((c) => c.localName).find((n) => /^wrap/.test(n ?? '')) ?? 'wrapNone';
  const dist = (n: string) => (num(a.getAttribute(n)) ?? 0) / EMU;
  const pos = (tag: string) => {
    const e = kid(a, tag);
    const rel = e?.getAttribute('relativeFrom') ?? '';
    const off = kid(e, 'posOffset');
    const al = kid(e, 'align')?.textContent?.trim() ?? null;
    return { rel, off: off ? (num(off.textContent) ?? 0) / EMU : null, align: al };
  };
  const h = pos('positionH');
  const v = pos('positionV');
  const hRel = (['page', 'margin', 'column', 'character'] as const).find((x) => x === h.rel) ?? (/margin/i.test(h.rel) ? 'margin' : 'margin');
  const vRel = (['page', 'margin', 'paragraph', 'line'] as const).find((x) => x === v.rel) ?? (/margin/i.test(v.rel) ? 'margin' : 'paragraph');
  const hAlign = (['left', 'center', 'right'] as const).find((x) => x === h.align) ?? (h.align === 'inside' ? 'left' : h.align === 'outside' ? 'right' : null);
  const vAlign = (['top', 'center', 'bottom'] as const).find((x) => x === v.align) ?? (h.align === 'inside' ? 'top' : null);
  const f: Float = {
    mode: wrap === 'wrapNone' ? (a.getAttribute('behindDoc') === '1' ? 'behind' : 'front') : 'wrap',
    hRel, hOff: h.off, hAlign, vRel, vOff: v.off, vAlign,
    dist: [dist('distT'), dist('distB'), dist('distL'), dist('distR')],
  };
  // Рисунок шире полосы текста (типично «шапка» на всю ширину листа): обтекать нечем. Ставим по координатам, как «перед текстом»,
  // а место под ним оставляет абзац-якорь (Float.reserve); иначе плавающий рисунок ложится поверх таблицы следом.
  const extCx = num(kid(a, 'extent')?.getAttribute('cx') ?? null);
  if (!box && (wrap === 'wrapTopAndBottom' || (f.mode === 'wrap' && extCx != null && extCx / EMU >= 560))) { f.mode = 'front'; f.reserve = true; }
  if (f.mode === 'wrap') {
    // Текст слева от рисунка — рисунок справа; «с обеих сторон» — по выравниванию или положению.
    const wt = kid(a, wrap)?.getAttribute('wrapText');
    f.side = wt === 'left' ? 'right' : wt === 'right' ? 'left' : hAlign === 'right' || (hAlign == null && (h.off ?? 0) > 280) ? 'right' : 'left';
  }
  return f;
}

const FRAME_TYPES = new Set(['paragraph', 'heading', 'bullet_list', 'ordered_list', 'table']);

/** Блоки для содержимого рамки: только допустимые (разрывы разделов и вложенные рамки отбрасываются). */
function frameBlocks(blocks: PMNode[]): PMNode[] {
  const ok = blocks.filter((b) => FRAME_TYPES.has(b.type.name));
  return ok.length ? ok : [schema.nodes.paragraph.create()];
}

const hexColor = (v: string | null | undefined): string | null => (v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toUpperCase()}` : null);

/** Надпись из DrawingML (wps:wsp с wps:txbx): размер, положение, заливка, линия, поля внутри. */
function parseTextBox(ctx: Ctx, el: Element, acc: InlineAcc): boolean {
  const tx = descendants(el, 'txbxContent')[0];
  if (!tx) return false;
  const blocks = frameBlocks(walkBlocks(ctx, tx));
  const extent = descendants(el, 'extent')[0];
  const cx = num(extent?.getAttribute('cx') ?? null), cy = num(extent?.getAttribute('cy') ?? null);
  const anchor = descendants(el, 'anchor')[0];
  const float = anchor ? parseAnchor(anchor, true) : null;
  const sp = descendants(el, 'spPr')[0];
  const solid = sp ? kid(sp, 'solidFill') : undefined;
  const fill = hexColor(dattr(kid(solid, 'srgbClr'), 'val'));
  const ln = sp ? kid(sp, 'ln') : undefined;
  let border: FrameLine | null = null;
  if (ln && !kid(ln, 'noFill')) {
    const w = (num(dattr(ln, 'w')) ?? 9525) / 12700;
    const c = hexColor(dattr(kid(kid(ln, 'solidFill'), 'srgbClr'), 'val')) ?? '#000000';
    const dash = dattr(kid(ln, 'prstDash'), 'val') ?? 'solid';
    border = { w: Math.max(0.25, Math.round(w * 100) / 100), c, s: /dot/i.test(dash) ? 'dotted' : /dash/i.test(dash) ? 'dashed' : 'solid' };
  }
  const body = descendants(el, 'bodyPr')[0];
  const ins = (n: string, d: number) => Math.round((num(body?.getAttribute(n) ?? null) ?? d) / 9525);
  acc.blocks.push(schema.nodes.frame.create({
    float, width: cx ? Math.round(cx / 9525) : null, height: cy ? Math.round(cy / 9525) : null, border, fill,
    pad: [ins('tIns', 45720), ins('rIns', 91440), ins('bIns', 45720), ins('lIns', 91440)], kind: 'textbox',
  }, blocks));
  return true;
}

/** VML-надпись (w:pict → v:shape/v:rect с v:textbox): положение из style. */
function parseVmlTextBox(ctx: Ctx, pict: Element, acc: InlineAcc): boolean {
  const tx = descendants(pict, 'txbxContent')[0];
  if (!tx) return false;
  const shape = [...pict.children].find((c) => c.localName !== 'txbxContent' && c.getAttribute('style')) ?? descendants(pict, 'shape')[0] ?? descendants(pict, 'rect')[0];
  const style = shape?.getAttribute('style') ?? '';
  const st = (k: string) => new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`).exec(style)?.[1]?.trim();
  const pt = (v: string | undefined) => { const m = v ? /^(-?[\d.]+)(pt|in|cm|mm|px)?$/.exec(v) : null; if (!m) return null; const n = parseFloat(m[1]); const u = m[2] ?? 'pt'; return (u === 'pt' ? n : u === 'in' ? n * 72 : u === 'cm' ? n * 28.3465 : u === 'mm' ? n * 2.83465 : n * 0.75) * (4 / 3); };
  const w = pt(st('width')), h = pt(st('height'));
  const hrel = st('mso-position-horizontal-relative') ?? 'margin';
  const vrel = st('mso-position-vertical-relative') ?? 'margin';
  const absolute = /absolute/.test(st('position') ?? '');
  const z = parseInt(st('z-index') ?? '1', 10);
  const hAl = st('mso-position-horizontal');
  const vAl = st('mso-position-vertical');
  const float: Float | null = absolute ? {
    mode: z < 0 ? 'behind' : 'front',
    hRel: hrel === 'page' ? 'page' : hrel === 'text' ? 'column' : 'margin', hOff: hAl && hAl !== 'absolute' ? null : (pt(st('margin-left')) ?? 0),
    hAlign: hAl === 'right' ? 'right' : hAl === 'center' ? 'center' : hAl === 'left' ? 'left' : null,
    vRel: vrel === 'page' ? 'page' : vrel === 'text' ? 'paragraph' : vrel === 'line' ? 'line' : 'margin', vOff: vAl && vAl !== 'absolute' ? null : (pt(st('margin-top')) ?? 0),
    vAlign: vAl === 'bottom' ? 'bottom' : vAl === 'center' ? 'center' : vAl === 'top' ? 'top' : null,
    dist: [0, 0, 8, 8],
  } : null;
  const filled = shape?.getAttribute('filled') !== 'f' ? hexColor((shape?.getAttribute('fillcolor') ?? '').replace('#', '')) : null;
  const stroked = shape?.getAttribute('stroked') !== 'f';
  const weight = shape?.getAttribute('strokeweight');
  const border: FrameLine | null = stroked ? { w: weight ? Math.max(0.25, parseFloat(weight)) || 0.75 : 0.75, c: hexColor((shape?.getAttribute('strokecolor') ?? '').replace('#', '')) ?? '#000000', s: 'solid' } : null;
  const inset = (shape ? descendants(shape, 'textbox')[0]?.getAttribute('inset') : null)?.split(',').map((x) => pt(x.trim())) ?? [];
  acc.blocks.push(schema.nodes.frame.create({
    float, width: w ? Math.round(w) : null, height: h ? Math.round(h) : null, border, fill: filled,
    pad: [inset[1] ?? 4, inset[2] ?? 8, inset[3] ?? 4, inset[0] ?? 8].map((x) => Math.round(x as number)), kind: 'textbox',
  }, frameBlocks(walkBlocks(ctx, tx))));
  return true;
}

/** Скругление углов рисунка: a:prstGeom roundRect с a:gd adj (тысячные доли процента меньшей стороны, максимум 50000). */
function radiusOf(el: Element): number {
  const g = descendants(el, 'prstGeom').find((x) => x.getAttribute('prst') === 'roundRect');
  if (!g) return 0;
  const gd = descendants(g, 'gd').find((x) => x.getAttribute('name') === 'adj');
  const m = /val\s+(-?\d+)/.exec(gd?.getAttribute('fmla') ?? '');
  const adj = m ? Number(m[1]) : 16667; // по умолчанию у roundRect 16667
  return Math.max(0, Math.min(50, Math.round(adj / 100) / 10));
}

/** Прямая линия или стрелка из DrawingML (wps:wsp, prstGeom «straightConnector1»/«line»): рисунок-SVG с плавающим положением, как у фигур программы. */
function parseConnector(el: Element, acc: InlineAcc, marks: readonly Mark[]): boolean {
  const geom = descendants(el, 'prstGeom')[0];
  const prst = dattr(geom, 'prst');
  if (!descendants(el, 'wsp').length || (prst !== 'straightConnector1' && prst !== 'line')) return false;
  const extent = descendants(el, 'extent')[0];
  const w = Math.max(0, (num(extent?.getAttribute('cx') ?? null) ?? 0) / 9525);
  const h = Math.max(0, (num(extent?.getAttribute('cy') ?? null) ?? 0) / 9525);
  const xfrm = descendants(el, 'xfrm')[0];
  const flipH = xfrm?.getAttribute('flipH') === '1' || xfrm?.getAttribute('flipH') === 'true';
  const flipV = xfrm?.getAttribute('flipV') === '1' || xfrm?.getAttribute('flipV') === 'true';
  const ln = descendants(el, 'ln')[0];
  const color = hexColor(dattr(descendants(ln ?? el, 'srgbClr')[0], 'val')) ?? '#000000';
  const sw = Math.max(0.75, ((num(ln?.getAttribute('w') ?? null) ?? 9525) / 9525));
  const arrow = (n: string) => { const t = ln ? dattr(kids(ln, n)[0], 'type') : null; return !!t && t !== 'none'; };
  const P = Math.ceil(Math.max(6, sw * 4)) + 2; // поле вокруг линии: влезает наконечник
  const x1 = P + (flipH ? w : 0), y1 = P + (flipV ? h : 0), x2 = P + (flipH ? 0 : w), y2 = P + (flipV ? 0 : h);
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const head = (x: number, y: number, dx: number, dy: number) => {
    const L = Math.max(6, sw * 4), Wd = L * 0.6;
    return `<polygon points="${x},${y} ${x - dx * L - dy * Wd / 2},${y - dy * L + dx * Wd / 2} ${x - dx * L + dy * Wd / 2},${y - dy * L - dx * Wd / 2}" fill="${color}"/>`;
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 2 * P}" height="${h + 2 * P}" viewBox="0 0 ${w + 2 * P} ${h + 2 * P}">` +
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}"/>` +
    (arrow('headEnd') ? head(x1, y1, -ux, -uy) : '') + (arrow('tailEnd') ? head(x2, y2, ux, uy) : '') + '</svg>';
  const anchor = descendants(el, 'anchor')[0];
  let float: Float | null = null;
  if (anchor) {
    float = parseAnchor(anchor);
    // Поле вокруг линии сдвигает рисунок: возвращаем положение на место.
    if (float) { const d = P * 0.75; if (float.hOff != null) float = { ...float, hOff: float.hOff - d }; if (float.vOff != null) float = { ...float, vOff: float.vOff - d }; }
  }
  acc.nodes.push(schema.nodes.image.create({
    src: `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`,
    alt: dattr(descendants(el, 'docPr')[0], 'name') ?? 'Линия',
    width: Math.round(w + 2 * P), height: Math.round(h + 2 * P), crop: null, float,
  }, null, marks));
  return true;
}

/** Диаграмма Word (c:chart): данные из кэша значений рисуются нашей диаграммой (столбцы, график, круг) и открываются в «Изменить диаграмму». */
function parseChart(ctx: Ctx, el: Element, ref: Element, acc: InlineAcc, marks: readonly Mark[]): void {
  const rid = relAttr(ref, 'id');
  const rel = rid ? ctx.rels.get(rid) : undefined;
  const bytes = rel ? ctx.files[rel.target] : undefined;
  if (!bytes) { lose(ctx, 'диаграммы (файл диаграммы не найден), не показаны'); return; }
  let root: Element;
  try { root = parseXml(new TextDecoder().decode(bytes)).documentElement; } catch { lose(ctx, 'диаграммы (файл повреждён), не показаны'); return; }
  const plot = descendants(root, 'plotArea')[0];
  const types = plot ? [...plot.children].filter((c) => /Chart$/.test(c.localName)) : [];
  const ct = types[0];
  const name = ct?.localName.replace(/^(.*)Chart$/, '$1') ?? '';
  const kind = /^(bar|bar3D)$/.test(name) ? 'bar' : /^(line|line3D|area|area3D)$/.test(name) ? 'line' : /^(pie|pie3D|doughnut|ofPie)$/.test(name) ? 'pie' : null;
  if (!ct || !kind) { lose(ctx, `диаграммы типа «${name || 'неизвестный'}», не показаны`); return; }
  const vals = (e: Element | undefined): string[] => {
    if (!e) return [];
    const out: string[] = [];
    for (const pt of descendants(e, 'pt')) out[num(pt.getAttribute('idx')) ?? out.length] = descendants(pt, 'v')[0]?.textContent ?? '';
    return Array.from(out, (x) => x ?? '');
  };
  const sers = kids(ct, 'ser');
  const series = sers.map((s, i) => ({
    name: vals(kids(s, 'tx')[0])[0] || `Ряд ${i + 1}`,
    values: vals(kids(s, 'val')[0]).map((x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; }),
  })).filter((s) => s.values.length);
  if (!series.length) { lose(ctx, 'диаграммы без данных в кэше, не показаны'); return; }
  const n = Math.max(...series.map((s) => s.values.length));
  const cats = vals(kids(sers[0], 'cat')[0]);
  const labels = Array.from({ length: n }, (_, i) => cats[i] || String(i + 1));
  const data: ChartData = { labels, series: series.map((s) => ({ ...s, values: Array.from({ length: n }, (_, i) => s.values[i] ?? 0) })) };
  const chart = kids(root, 'chart')[0];
  const title = chart ? descendants(kids(chart, 'title')[0] ?? chart.ownerDocument.createElement('x'), 't').map((t) => t.textContent ?? '').join('').trim() : '';
  const extent = descendants(el, 'extent')[0];
  const W = Math.max(120, Math.round((num(extent?.getAttribute('cx') ?? null) ?? 4800000) / 9525));
  const H = Math.max(90, Math.round((num(extent?.getAttribute('cy') ?? null) ?? 2700000) / 9525));
  // Пока данные не меняют, диаграмма пишется обратно теми же частями. Свою (с меткой) строим заново.
  const source = new TextDecoder().decode(bytes);
  let orig: ChartOrig | null = null;
  if (!source.includes(OWN_MARK)) {
    const slash = rel!.target.lastIndexOf('/') + 1;
    const relsBytes = ctx.files[`${rel!.target.slice(0, slash)}_rels/${rel!.target.slice(slash)}.rels`];
    const raw = relsBytes ? descendants(parseXml(strFromU8(relsBytes)).documentElement, 'Relationship').map((r) => ({ id: r.getAttribute('Id') ?? '', type: r.getAttribute('Type') ?? '', target: r.getAttribute('Target') ?? '', external: r.getAttribute('TargetMode') === 'External' })) : [];
    orig = captureChart(ctx.files, rel!.target, raw, new Map([...readRels(ctx.files, rel!.target)].map(([id, r]) => [id, r.target])));
    if (!orig) lose(ctx, 'оформление сложных диаграмм Word (при сохранении они будут построены заново)');
  }
  const svg = chartSvg(kind, data, title, W, H);
  const anchor = descendants(el, 'anchor')[0];
  const float = anchor ? parseAnchor(anchor) : null;
  acc.nodes.push(schema.nodes.image.create({
    src: `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`,
    alt: chartAlt(kind, title, data), width: W, height: H, float,
    diagram: { type: 'chart', kind, title, text: chartToText(data), ...(orig ? { orig } : {}) },
  }, null, marks));
}

function parseDrawing(ctx: Ctx, el: Element, acc: InlineAcc, marks: readonly Mark[]): void {
  const chartRef = descendants(el, 'chart').find((e) => e.namespaceURI === 'http://schemas.openxmlformats.org/drawingml/2006/chart');
  if (chartRef) { parseChart(ctx, el, chartRef, acc, marks); return; }
  if (parseTextBox(ctx, el, acc)) return;
  if (parseConnector(el, acc, marks)) return;
  const blip = descendants(el, 'blip')[0];
  const embed = blip ? relAttr(blip, 'embed') : null;
  const rel = embed ? ctx.rels.get(embed) : undefined;
  const bytes = rel ? ctx.files[rel.target] : undefined;
  const ext = rel?.target.split('.').pop()?.toLowerCase() ?? '';
  if (!bytes || !MIME[ext]) {
    lose(ctx, blip ? 'изображения в неподдерживаемом формате' : 'фигуры и надписи');
    return;
  }
  const extent = descendants(el, 'extent')[0];
  const cx = num(extent?.getAttribute('cx') ?? null);
  const cy = num(extent?.getAttribute('cy') ?? null);
  const docPr = descendants(el, 'docPr')[0];
  // Обрезка рисунка: a:srcRect l/t/r/b — тысячные доли процента от исходной картинки; отрицательные (поля вокруг) не поддерживаем.
  const sr = descendants(el, 'srcRect')[0];
  const crop = sr ? (['l', 't', 'r', 'b'] as const).map((k) => Math.max(0, (num(sr.getAttribute(k)) ?? 0) / 100000)) : null;
  const anchor = descendants(el, 'anchor')[0];
  let float: Float | null = null;
  if (anchor) {
    float = parseAnchor(anchor);
    if (!float) lose(ctx, 'обтекание изображений «сверху и снизу» (изображения стали строчными)');
  }
  acc.nodes.push(schema.nodes.image.create({
    src: bytesToDataUrl(bytes, MIME[ext]),
    alt: docPr?.getAttribute('descr') ?? '',
    width: cx ? Math.round(cx / 9525) : null,
    height: cy ? Math.round(cy / 9525) : null,
    crop: crop && crop.some((x) => x > 0) && crop[0] + crop[2] < 1 && crop[1] + crop[3] < 1 ? crop : null,
    radius: radiusOf(el),
    float,
    ...xfrmOf(el),
    shape: shapeOf(el),
    ...fxOf(el),
    diagram: diagramOf(el),
  }, null, marks));
}

/** Свойства фигуры из расширения рисунка (см. shapeExt); без них рисунок обычный. */
function shapeOf(el: Element): unknown {
  const e = descendants(el, 'shape').find((x) => x.namespaceURI === 'urn:ens-office:text:shape');
  if (!e?.textContent) return null;
  try { const v = JSON.parse(e.textContent); return v && typeof v === 'object' && typeof v.kind === 'string' ? v : null; } catch { return null; }
}

/** Данные диаграммы или схемы из расширения рисунка (см. shapeExt). */
function diagramOf(el: Element): unknown {
  const e = descendants(el, 'diagram').find((x) => x.namespaceURI === 'urn:ens-office:text:shape');
  if (!e?.textContent) return null;
  try { const v = JSON.parse(e.textContent); return v && (v.type === 'chart' || v.type === 'scheme') && typeof v.text === 'string' && typeof v.kind === 'string' ? v : null; } catch { return null; }
}

/** Эффекты обычного рисунка и его исходная картинка (см. shapeExt). */
function fxOf(el: Element): { fx?: unknown; orig?: string } {
  const e = descendants(el, 'fx').find((x) => x.namespaceURI === 'urn:ens-office:text:shape');
  if (!e?.textContent) return {};
  try {
    const v = JSON.parse(e.textContent);
    return v && typeof v.orig === 'string' && v.orig.startsWith('data:image/') && v.fx && typeof v.fx === 'object' ? { fx: v.fx, orig: v.orig } : {};
  } catch { return {}; }
}

/** Поворот и отражения рисунка из pic:spPr/a:xfrm (rot в 60000-х долях градуса). */
function xfrmOf(el: Element): { rot: number; flipH: boolean; flipV: boolean } {
  const x = descendants(el, 'xfrm')[0];
  const rot = ((Math.round((num(dattr(x, 'rot')) ?? 0) / 60000) % 360) + 360) % 360;
  const on = (n: string) => dattr(x, n) === '1' || dattr(x, n) === 'true';
  return { rot, flipH: on('flipH'), flipV: on('flipV') };
}

function parseRun(ctx: Ctx, r: Element, acc: InlineAcc, href: string | undefined, charFmt: boolean): void {
  const rPr = kid(r, 'rPr');
  let fmt = parseRPr(rPr);
  const rs = attr(kid(rPr, 'rStyle'), 'val');
  fmt = { ...ctx.baseR, ...(rs && charFmt ? resolveStyle(ctx, rs).r : {}), ...fmt };
  // Исправление оформления (w:rPrChange): прежние свойства знаков рядом с нынешними.
  const change = kid(rPr, 'rPrChange');
  let before: unknown[] | null = null;
  if (change) {
    const old = kid(change, 'rPr');
    const oldStyle = attr(kid(old, 'rStyle'), 'val');
    before = marksFor(ctx, { ...ctx.baseR, ...(oldStyle && charFmt ? resolveStyle(ctx, oldStyle).r : {}), ...parseRPr(old) }, undefined)
      .filter((m) => FMT_MARKS.has(m.type.name)).map((m) => m.toJSON());
  }
  const withChange = (list: readonly Mark[]): readonly Mark[] => {
    if (!change || !before) return list;
    const author = attr(change, 'author') ?? '', date = attr(change, 'date') ?? '';
    const prev = acc.nodes[acc.nodes.length - 1]?.marks.find((m) => m.type === schema.marks.fmtRev && m.attrs.author === author && m.attrs.date === date);
    return schema.marks.fmtRev.create({ id: prev ? prev.attrs.id as number : ++ctx.revSeq, author, date, before }).addToSet(list);
  };
  const marks = withChange(marksFor(ctx, fmt, href));
  for (const c of r.children) {
    // Поле может начинаться и заканчиваться внутри одного фрагмента, поэтому берём его на каждом шаге.
    const field = ctx.fields[ctx.fields.length - 1];
    switch (c.localName) {
      case 'fldChar': {
        const t = attr(c, 'fldCharType');
        if (t === 'begin') ctx.fields.push({ phase: 'instr', instr: '' });
        // Поле без `separate` (без сохранённого результата, так пишут некоторые генераторы) разбирается по `end`.
        // Внутри инструкции другого поля или скрытого результата ничего не показываем.
        else if (field && (t === 'separate' || (t === 'end' && field.phase === 'instr' && ctx.fields.slice(0, -1).every((f) => f.phase === 'result' && !f.suppress)))) {
          field.phase = 'result';
          const m = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(field.instr);
          const pg = /^\s*(PAGE|NUMPAGES)\b/i.exec(field.instr);
          const seq = /^\s*SEQ\s+("[^"]+"|\S+)/i.exec(field.instr);
          const xr = xrefFromInstr(field.instr);
          if (m) field.href = m[1];
          else if (xr) {
            // Перекрёстная ссылка: текст пересчитывается сам, сохранённый результат отбрасываем.
            acc.nodes.push(schema.nodes.xref.create(xr, null, marks));
            field.suppress = true;
          }
          else if (seq) {
            // Номер подписи: число пересчитывается само, сохранённое в файле отбрасываем.
            acc.nodes.push(schema.nodes.seq.create({ name: seq[1].replace(/"/g, '') }, null, marks));
            field.suppress = true;
          }
          else if (/^\s*=/.test(field.instr)) ctx.cellFormula = field.instr.trim(); // формула таблицы: результат — обычный текст
          else if (pg) {
            // Номер страницы и число страниц остаются полями; сохранённое в файле число отбрасываем.
            acc.nodes.push(schema.nodes.field.create({ kind: pg[1].toUpperCase() === 'PAGE' ? 'page' : 'pages' }, null, marks));
            field.suppress = true;
          } else if (!/^\s*HYPERLINK/i.test(field.instr)) lose(ctx, 'поля (оглавление, дата и т. п. стали обычным текстом)');
          if (t === 'end') ctx.fields.pop();
        } else if (t === 'end') ctx.fields.pop();
        break;
      }
      case 'instrText':
        if (field) field.instr += c.textContent ?? '';
        break;
      case 't':
        if (!field || (field.phase === 'result' && !field.suppress)) addText(acc, c.textContent ?? '', field?.href && !href ? withChange(marksFor(ctx, fmt, field.href)) : marks);
        break;
      case 'delText':
        if (ctx.rev?.kind === 'del' && (!field || (field.phase === 'result' && !field.suppress))) addText(acc, c.textContent ?? '', marks);
        break;
      case 'tab':
        if (!field || (field.phase === 'result' && !field.suppress)) addText(acc, '\t', marks);
        break;
      case 'noBreakHyphen':
        addText(acc, '‑', marks);
        break;
      case 'br':
      case 'cr':
        if (c.localName === 'br' && (attr(c, 'type') === 'page' || attr(c, 'type') === 'column')) {
          acc.chunks.push({ nodes: acc.nodes, breakBefore: acc.breakNext, colBefore: acc.colNext });
          acc.nodes = [];
          if (attr(c, 'type') === 'page') { acc.breakNext = true; acc.colNext = false; } else if (!acc.breakNext) acc.colNext = true;
        } else if (!field || (field.phase === 'result' && !field.suppress)) {
          acc.nodes.push(schema.nodes.hard_break.create(null, null, marks));
        }
        break;
      case 'drawing':
        if (!field || (field.phase === 'result' && !field.suppress)) parseDrawing(ctx, c, acc, marks);
        break;
      case 'pict':
      case 'object': {
        if (parseVmlTextBox(ctx, c, acc)) break;
        const img = descendants(c, 'imagedata')[0];
        const id = img ? relAttr(img, 'id') : null;
        const rel = id ? ctx.rels.get(id) : undefined;
        const ext = rel?.target.split('.').pop()?.toLowerCase() ?? '';
        const bytes = rel ? ctx.files[rel.target] : undefined;
        if (bytes && MIME[ext]) {
          const style = descendants(c, 'shape')[0]?.getAttribute('style') ?? '';
          const w = /width:([\d.]+)pt/.exec(style);
          const h = /height:([\d.]+)pt/.exec(style);
          acc.nodes.push(schema.nodes.image.create({
            src: bytesToDataUrl(bytes, MIME[ext]), alt: '',
            width: w ? Math.round(parseFloat(w[1]) * 4 / 3) : null, height: h ? Math.round(parseFloat(h[1]) * 4 / 3) : null,
          }, null, marks));
        } else lose(ctx, 'фигуры, надписи и вложенные объекты');
        break;
      }
      case 'AlternateContent': {
        const choice = kids(c, 'Choice')[0];
        if (choice) for (const d of kids(choice, 'drawing')) parseDrawing(ctx, d, acc, marks);
        break;
      }
      case 'footnoteReference':
      case 'endnoteReference': {
        const end = c.localName === 'endnoteReference';
        const note = ctx.notes?.[end ? 'end' : 'foot'].get(attr(c, 'id') ?? '');
        if (!note) { lose(ctx, 'сноски (текст сноски не найден в файле)'); break; }
        // Текст сноски — свои абзацы; читаем их отдельным контекстом (поля, стиль абзаца, связи части сносок).
        const sub: Ctx = { ...ctx, rels: ctx.notes![end ? 'endRels' : 'footRels'], fields: [], sects: [], baseR: {} };
        const blocks = walkBlocks(sub, note);
        const content = blocks.map((b) => b.toJSON() as Record<string, unknown>);
        // Word ставит пробел после номера в начале текста сноски: убираем его.
        const first = content[0]?.content as { type: string; text?: string }[] | undefined;
        if (first?.[0]?.type === 'text' && first[0].text) { first[0].text = first[0].text.replace(/^\s+/, ''); if (!first[0].text) first.shift(); }
        acc.nodes.push(schema.nodes.footnote.create({ content, end }, null, marks.filter((m) => m.type !== schema.marks.sup)));
        break;
      }
      case 'commentReference':
        // Само примечание прочитано из comments.xml и лежит меткой на отмеченном тексте.
        if (!ctx.comments?.threads.has(attr(c, 'id') ?? '') && !ctx.comments?.replies.has(attr(c, 'id') ?? '')) lose(ctx, 'примечания');
        break;
      default:
        break;
    }
  }
}

function walkInline(ctx: Ctx, el: Element, acc: InlineAcc, href: string | undefined): void {
  for (const c of el.children) {
    switch (c.localName) {
      case 'r':
        parseRun(ctx, c, acc, href, !href);
        break;
      case 'hyperlink': {
        const id = relAttr(c, 'id');
        const anchor = attr(c, 'anchor');
        const target = id ? ctx.rels.get(id)?.target : anchor ? `#${anchor}` : undefined;
        walkInline(ctx, c, acc, target ?? href);
        break;
      }
      case 'fldSimple': {
        const instr = attr(c, 'instr') ?? '';
        const m = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(instr);
        const pg = /^\s*(PAGE|NUMPAGES)\b/i.exec(instr);
        const seq = /^\s*SEQ\s+("[^"]+"|\S+)/i.exec(instr);
        const xr = xrefFromInstr(instr);
        if (xr) { acc.nodes.push(schema.nodes.xref.create(xr)); break; }
        if (seq) {
          const run = kid(c, 'r');
          acc.nodes.push(schema.nodes.seq.create({ name: seq[1].replace(/"/g, '') }, null, marksFor(ctx, { ...ctx.baseR, ...parseRPr(kid(run, 'rPr')) }, href)));
          break;
        }
        if (pg) {
          const run = kid(c, 'r');
          acc.nodes.push(schema.nodes.field.create({ kind: pg[1].toUpperCase() === 'PAGE' ? 'page' : 'pages' }, null, marksFor(ctx, { ...ctx.baseR, ...parseRPr(kid(run, 'rPr')) }, href)));
          break;
        }
        if (/^\s*=/.test(instr)) ctx.cellFormula = instr.trim();
        else if (!m) lose(ctx, 'поля (оглавление, дата и т. п. стали обычным текстом)');
        walkInline(ctx, c, acc, m ? m[1] : href);
        break;
      }
      case 'ins':
      case 'del':
      case 'moveTo':
      case 'moveFrom': {
        // Исправления Word становятся пометками: видны, принимаются и отклоняются, сохраняются обратно.
        const kind = c.localName === 'ins' || c.localName === 'moveTo' ? 'ins' : 'del';
        const author = attr(c, 'author') ?? '', date = attr(c, 'date') ?? '';
        // Соседние куски одной правки (тот же автор и время) — одно исправление, как в Word.
        const prev = acc.nodes[acc.nodes.length - 1]?.marks.find((m) => m.type.name === kind);
        const id = prev && prev.attrs.author === author && prev.attrs.date === date ? prev.attrs.id as number : ++ctx.revSeq;
        const outer = ctx.rev;
        ctx.rev = { kind, id, author, date };
        walkInline(ctx, c, acc, href);
        ctx.rev = outer;
        break;
      }
      case 'sdt': {
        // Ссылка на источник ENS-Text: тег «ens-cite:1,3|25»; текст ссылки внутри пересчитывается сам.
        const tag = attr(kid(kid(c, 'sdtPr'), 'tag'), 'val') ?? '';
        const cite = /^ens-cite:([\d,]*)\|(.*)$/.exec(tag);
        if (cite) { acc.nodes.push(schema.nodes.cite.create({ ids: cite[1].split(',').map(Number).filter((n) => n > 0), page: cite[2] })); break; }
        walkInline(ctx, kid(c, 'sdtContent') ?? c, acc, href);
        break;
      }
      case 'commentRangeStart': {
        const id = attr(c, 'id') ?? '';
        if (ctx.comments?.threads.has(id) && !ctx.comments.open.includes(id)) ctx.comments.open.push(id);
        break;
      }
      case 'commentRangeEnd':
        if (ctx.comments) ctx.comments.open = ctx.comments.open.filter((x) => x !== (attr(c, 'id') ?? ''));
        break;
      case 'bookmarkStart': {
        // Закладки — точки в начале; служебная «_GoBack» (последняя правка в Word) не переносится.
        const name = attr(c, 'name');
        if (name && name !== '_GoBack') acc.nodes.push(schema.nodes.bookmark.create({ name }));
        break;
      }
      case 'smartTag':
      case 'sdtContent':
      case 'customXml':
        walkInline(ctx, c, acc, href);
        break;
      case 'oMath':
        acc.nodes.push(schema.nodes.math.create({ tex: ommlToTex(c) }));
        break;
      case 'oMathPara':
        // Формула отдельной строкой: каждая m:oMath — свой узел (абзац остаётся как в файле).
        for (const m of c.getElementsByTagNameNS('http://schemas.openxmlformats.org/officeDocument/2006/math', 'oMath')) acc.nodes.push(schema.nodes.math.create({ tex: ommlToTex(m) }));
        break;
      default:
        break;
    }
  }
}

interface Entry { node: PMNode; list?: { key: number; level: number; info: ListInfo; levels?: ListInfo[] } }

const HEADING_RE = /^(?:heading|заголовок)\s*(\d)$/i;

function headingLevel(ctx: Ctx, styleId: string | undefined): number | null {
  if (!styleId) return null;
  const s = ctx.styles.get(styleId);
  const m = HEADING_RE.exec(s?.name ?? styleId.replace(/(\d)$/, ' $1'));
  return m ? Math.min(9, Math.max(1, +m[1])) : null;
}

/** Стили «Заголовок 1…6» файла: размер, шрифт, цвет, начертание и интервалы с учётом basedOn и умолчаний документа. Нет ни одного — undefined. */
function headingStylesOf(ctx: Ctx): HeadingStyles | undefined {
  const out: HeadingStyles = {};
  for (const s of ctx.styles.values()) {
    if (s.type !== 'paragraph') continue;
    const m = HEADING_RE.exec(s.name ?? '');
    const n = m ? +m[1] : 0;
    if (n < 1 || n > 9 || out[n]) continue;
    const { p, r } = resolveStyle(ctx, s.id);
    const hs: HeadingStyle = {
      font: r.font && r.font !== ctx.defaults.font ? r.font : null,
      size: r.size ?? ctx.defaults.size,
      color: r.color ?? null,
      bold: r.b === true,
      italic: r.i === true,
      before: p.before ?? ctx.defaults.before,
      after: p.after ?? ctx.defaults.after,
    };
    out[n] = hs;
  }
  return Object.keys(out).length ? out : undefined;
}

function paraEntries(ctx: Ctx, p: Element): Entry[] {
  const pPr = kid(p, 'pPr');
  const direct = parsePPr(pPr);
  const styleId = direct.styleId ?? ctx.defaultPara?.id;
  const level = headingLevel(ctx, direct.styleId);
  // Стиль заголовка рисует сама программа; остальные стили переносятся прямым форматированием.
  const fromStyle = level ? { p: {}, r: {} } : resolveStyle(ctx, styleId);
  // У заголовков оформление стиля рисует программа, но позиции табуляции берём из стиля файла.
  const styleTabs: PFmt | undefined = level ? { tabs: resolveStyle(ctx, styleId).p.tabs } : undefined;
  const para: PFmt = mergeP(ctx.tableP, ctx.cellP, styleTabs, fromStyle.p, direct);
  const info = listInfo(ctx, para.numId, para.ilvl ?? 0);
  const d = ctx.defaults;

  const acc: InlineAcc = { nodes: [], chunks: [], breakNext: false, blocks: [] };
  ctx.baseR = { ...(ctx.cellR ?? {}), ...fromStyle.r };
  walkInline(ctx, p, acc, undefined);
  ctx.baseR = {};
  acc.chunks.push({ nodes: acc.nodes, breakBefore: acc.breakNext, colBefore: acc.colNext });
  // Плавающая картинка с привязкой «от абзаца» (positionV relativeFrom=paragraph) отсчитывается от верха абзаца, где бы ни стоял её якорь в тексте.
  for (const c of acc.chunks) {
    const isFloat = (n: PMNode) => n.type === schema.nodes.image && (n.attrs.float as Float | null)?.vRel === 'paragraph';
    if (c.nodes.some(isFloat) && c.nodes.some((n) => !isFloat(n))) c.nodes = [...c.nodes.filter(isFloat), ...c.nodes.filter((n) => !isFloat(n))];
  }

  /** Свойства расположения абзаца — для нынешнего оформления и для прежнего (w:pPrChange). */
  function layoutAttrs(f: PFmt, own: PFmt) {
    const inlineItem = !!info && (own.first ?? 0) > 0;
    return {
      align: f.align && f.align !== 'left' ? f.align : null,
      // Пункт списка с отступом первой строки (w:ind firstLine > 0, как у «Списка» Р7): номер в первой строке, остальные строки у поля.
      indent: (!info || inlineItem) && f.left ? f.left : null,
      first: (!info || inlineItem) && f.first ? f.first : null,
      rindent: !info && f.right ? f.right : null,
      before: f.before != null && f.before !== d.before ? f.before : null,
      after: f.after != null && f.after !== d.after ? f.after : null,
      line: f.line && f.line !== d.line ? f.line : null,
      tabs: f.tabs ?? null,
      borders: f.borders ?? null,
      shade: f.shade ?? null,
    };
  }
  const change = kid(pPr, 'pPrChange');
  let fmtRev: { id: number; author: string; date: string; attrs: Record<string, unknown> } | null = null;
  if (change) {
    const old = parsePPr(kid(change, 'pPr'));
    const oldStyle = old.styleId ?? ctx.defaultPara?.id;
    const oldLevel = headingLevel(ctx, old.styleId);
    if (oldLevel !== level || (old.numId ?? resolveStyle(ctx, oldStyle).p.numId) !== para.numId) lose(ctx, 'исправления стилей заголовков и списков (остаётся новый вид)');
    const was = mergeP(ctx.tableP, ctx.cellP, oldLevel ? { tabs: resolveStyle(ctx, oldStyle).p.tabs } : resolveStyle(ctx, oldStyle).p, old);
    fmtRev = { id: ++ctx.revSeq, author: attr(change, 'author') ?? '', date: attr(change, 'date') ?? '', attrs: layoutAttrs(was, old) };
  }

  const entries: Entry[] = acc.blocks.map((node) => ({ node }));
  // Знак абзаца вставлен или удалён (w:pPr/w:rPr/w:ins|w:del): отмечаем на абзаце, текст помечен отдельно.
  const markRev = [...(kid(pPr, 'rPr')?.children ?? [])].find((e) => e.localName === 'ins' || e.localName === 'del');
  const blockRev = (nodes: PMNode[]) => {
    if (!markRev) return null;
    const kind = markRev.localName as 'ins' | 'del';
    const author = attr(markRev, 'author') ?? '', date = attr(markRev, 'date') ?? '';
    // Тот же автор и время, что у последнего куска, — одно исправление; иначе отдельное (только знак абзаца).
    const last = nodes[nodes.length - 1]?.marks.find((m) => m.type.name === kind && m.attrs.author === author && m.attrs.date === date);
    return { kind, id: last ? last.attrs.id as number : ++ctx.revSeq, author, date };
  };
  acc.chunks.forEach((chunk, k) => {
    // Абзац, состоящий только из разрыва страницы, не оставляет пустого абзаца до разрыва.
    if (!chunk.nodes.length && !chunk.breakBefore && !chunk.colBefore && k < acc.chunks.length - 1) return;
    // Пустой абзац «в одну точку» (интервал ровно 1 pt), к которому прицеплена плавающая надпись, — носитель, который пишет сам ENS-Text:
    // после чтения от него остаётся только рамка, иначе при каждом круге «открыть → сохранить» появлялся бы лишний абзац.
    if (acc.blocks.length && !chunk.nodes.length && !chunk.breakBefore && !chunk.colBefore && k === acc.chunks.length - 1 && acc.chunks.length === 1) {
      const sp = kid(pPr, 'spacing');
      if (attr(sp, 'line') === '20' && attr(sp, 'lineRule') === 'exact') return;
    }
    const attrs = {
      ...layoutAttrs(para, direct),
      pageBreakBefore: !!(chunk.breakBefore || (k === 0 && para.pageBreakBefore)),
      fmtRev,
      rev: blockRev(chunk.nodes),
      colBreakBefore: !!chunk.colBefore && !chunk.breakBefore && !(k === 0 && para.pageBreakBefore),
      ...(level ? { level } : {}),
    };
    entries.push({
      node: schema.nodes[level ? 'heading' : 'paragraph'].create(attrs, chunk.nodes),
      list: info ? { key: para.numId ?? 0, level: para.ilvl ?? 0, info, levels: ctx.nums.get(para.numId ?? 0) } : undefined,
    });
  });
  return entries;
}

/** Склеивает подряд идущие абзацы-элементы списка во вложенные списки. */
/** Схема многоуровневой нумерации из определения Word; null — обычные «1.», «а.» (схема не нужна). */
function schemeFrom(levels: ListInfo[]): Scheme | null {
  if (levels[0]?.kind !== 'ordered') return null;
  const sch: Scheme = Array.from({ length: 9 }, (_, i) => {
    const l = levels[Math.min(i, levels.length - 1)];
    const ok = l.kind === 'ordered';
    return { fmt: ok ? orderedFmt(l.fmt) : 'decimal', text: ok && l.text && /%\d/.test(l.text) ? l.text : `%${i + 1}.`, start: ok ? l.start ?? 1 : 1, hang: l.hang ?? 36 };
  });
  const simple = sch.every((l, i) => l.text === `%${i + 1}.` && l.start === 1);
  return simple ? null : sch;
}

function assemble(entries: Entry[]): PMNode[] {
  const out: PMNode[] = [];
  interface Open { key: number; level: number; kind: 'bullet' | 'ordered'; fmt: string; items: PMNode[][]; levels?: ListInfo[]; left?: number; hanging?: number }
  const stack: Open[] = [];
  // Нумерация одного w:numId продолжается и после прерывающих абзацев (как в Word): номер, с которого пойдёт следующий список этого numId.
  const nextNo = new Map<number, number>();
  const build = (o: Open): PMNode => {
    const items = o.items.map((c) => schema.nodes.list_item.create(null, c));
    // Отступы уровня: номер стоит на left − hanging от поля, текст родителя — на его left (вложенный список начинается там).
    const parent = stack[stack.length - 1];
    const bullet = o.kind === 'bullet';
    const scheme = !bullet && stack.length === 0 && o.levels ? schemeFrom(o.levels) : null;
    const inScheme = !bullet && (scheme != null || (stack[0]?.levels ? schemeFrom(stack[0].levels) != null : false));
    let numIndent: number | null = null, hang: number | null = null;
    if (o.left != null && o.hanging != null) {
      const n = Math.round((o.left - o.hanging - (parent?.left ?? 0)) * 2) / 2;
      const h = Math.round(o.hanging * 2) / 2;
      const [dn, dh] = bullet ? [18, 18] : [0, 36];
      if (Math.abs(n - dn) > 0.5) numIndent = n;
      if (!inScheme && Math.abs(h - dh) > 0.5) hang = h;
      // Одно из двух отличается от умолчания: храним оба числа, иначе второе потеряется при записи.
      if (numIndent != null && hang == null && !inScheme) hang = h;
      if (hang != null && numIndent == null) numIndent = n;
    }
    // Только верхний уровень: вложенные списки считаются от своего пункта.
    let continued = 1;
    if (!bullet && !parent && o.level === 0) {
      const prev = nextNo.get(o.key);
      if (prev != null) continued = prev;
      const first = prev ?? (o.levels?.[0]?.start ?? 1);
      nextNo.set(o.key, first + items.length);
    }
    return bullet
      ? schema.nodes.bullet_list.create({ numIndent, hang }, items)
      : schema.nodes.ordered_list.create({ order: continued, fmt: orderedFmt(o.fmt), scheme, numIndent, hang }, items);
  };
  const close = () => {
    const o = stack.pop()!;
    const node = build(o);
    const parent = stack[stack.length - 1];
    if (parent) {
      if (!parent.items.length) parent.items.push([schema.nodes.paragraph.create()]);
      parent.items[parent.items.length - 1].push(node);
    } else out.push(node);
  };
  for (const e of entries) {
    if (!e.list) {
      while (stack.length) close();
      out.push(e.node);
      continue;
    }
    const { key, level, info, levels } = e.list;
    while (stack.length && stack[stack.length - 1].level > level) close();
    let top = stack[stack.length - 1];
    if (top && top.level === level && (top.key !== key || top.kind !== info.kind)) {
      close();
      top = stack[stack.length - 1];
    }
    if (!top || top.level < level) {
      stack.push({ key, level, kind: info.kind, fmt: info.fmt, items: [], levels, left: info.left, hanging: info.hanging });
      top = stack[stack.length - 1];
    }
    // Заголовок внутри списка в элемент списка не кладём: список закрывается.
    if (e.node.type === schema.nodes.heading) {
      while (stack.length) close();
      out.push(e.node);
      continue;
    }
    top.items.push([e.node]);
  }
  while (stack.length) close();
  return out;
}


const NO_EDGE: Edge = { w: 0, c: '#000000', s: 'none' };

/** w:top / w:left… → граница; none и nil — «границы нет». */
function parseEdge(e: Element | undefined): Edge | null | undefined {
  if (!e) return undefined;
  const val = attr(e, 'val') ?? 'none';
  if (val === 'none' || val === 'nil') return NO_EDGE;
  const sz = num(attr(e, 'sz')) ?? 4;
  const color = attr(e, 'color');
  const s: Edge['s'] = /dash/i.test(val) ? 'dashed' : /dot/i.test(val) ? 'dotted' : val === 'double' ? 'double' : 'solid';
  return { w: Math.max(0.25, Math.round((sz / 8) * 100) / 100), c: color && color !== 'auto' && /^[0-9a-f]{6}$/i.test(color) ? `#${color.toUpperCase()}` : '#000000', s };
}

const isDefaultEdge = (e: Edge | null | undefined): boolean => !!e && e.s === 'solid' && e.c === '#000000' && e.w >= 0.25 && e.w <= 1;

/** Условия стиля таблицы по цепочке basedOn: ближе к таблице — главнее. */
function tableCond(ctx: Ctx, id: string | undefined, depth = 0): Map<string, TblCond> {
  const s = id ? ctx.styles.get(id) : undefined;
  if (!s || depth > 20) return new Map();
  const m = s.basedOn ? tableCond(ctx, s.basedOn, depth + 1) : new Map<string, TblCond>();
  for (const [k, v] of s.cond ?? []) { const o = m.get(k); m.set(k, o ? { fill: v.fill ?? o.fill, p: { ...o.p, ...v.p }, r: { ...o.r, ...v.r } } : v); }
  return m;
}

function tableCellMar(ctx: Ctx, id: string | undefined, depth = 0): Element | undefined {
  const s = id ? ctx.styles.get(id) : undefined;
  if (!s || depth > 20) return undefined;
  return s.cellMar ?? (s.basedOn ? tableCellMar(ctx, s.basedOn, depth + 1) : undefined);
}

function parseTable(ctx: Ctx, tbl: Element): PMNode {
  // Стиль таблицы задаёт интервалы абзацев в ячейках (например «Сетка таблицы»: после 0, одинарный): иначе они берутся из docDefaults.
  const saved = ctx.tableP;
  const sid = attr(kid(kid(tbl, 'tblPr'), 'tblStyle'), 'val');
  ctx.tableP = sid && ctx.styles.get(sid)?.type === 'table' ? resolveStyle(ctx, sid).p : undefined;
  try { return parseTableCells(ctx, tbl); } finally { ctx.tableP = saved; }
}

function parseTableCells(ctx: Ctx, tbl: Element): PMNode {
  const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => (num(attr(c, 'w')) ?? 0) / 15);
  interface CellB { dir: string | null; formula: string | null; col: number; span: number; rowspan: number; widths: number[] | null; bg: string | null; content: PMNode[]; tc: Element; valign: string | null }
  const sid = attr(kid(kid(tbl, 'tblPr'), 'tblStyle'), 'val');
  const conds = sid && ctx.styles.get(sid)?.type === 'table' ? tableCond(ctx, sid) : new Map<string, TblCond>();
  const lookEl0 = kid(kid(tbl, 'tblPr'), 'tblLook');
  const lookVal = parseInt(attr(lookEl0, 'val') ?? '', 16);
  const flag = (n: string, bit: number): boolean => { const a = attr(lookEl0, n); return a != null ? a === '1' || a === 'true' : Number.isFinite(lookVal) && (lookVal & bit) !== 0; };
  const L = { firstRow: flag('firstRow', 0x20), lastRow: flag('lastRow', 0x40), firstCol: flag('firstColumn', 0x80), lastCol: flag('lastColumn', 0x100), noH: flag('noHBand', 0x200) };
  const trs = kids(tbl, 'tr');
  const rows: CellB[][] = [];
  const rowH: (number | null)[] = [];
  const rowHead: boolean[] = [];
  const active: (CellB | null)[] = [];
  for (const [ri, tr] of trs.entries()) {
    const cells: CellB[] = [];
    let g = 0;
    const th = kid(kid(tr, 'trPr'), 'trHeight');
    const hv = num(attr(th, 'val'));
    rowH.push(hv ? hv / 20 : null);
    rowHead.push(!!kid(kid(tr, 'trPr'), 'tblHeader') && attr(kid(kid(tr, 'trPr'), 'tblHeader'), 'val') !== '0');
    for (const tc of kids(tr, 'tc')) {
      const pr = kid(tc, 'tcPr');
      const span = Math.max(1, num(attr(kid(pr, 'gridSpan'), 'val')) ?? 1);
      const vm = kid(pr, 'vMerge');
      const restart = attr(vm, 'val') === 'restart';
      if (vm && !restart) {
        const origin = active[g];
        if (origin) origin.rowspan++;
        g += span;
        continue;
      }
      // Условное форматирование стиля таблицы: от общего к частному (полосы → столбцы → строки).
      const hit: TblCond[] = [];
      if (conds.size) {
        const body = ri - (L.firstRow ? 1 : 0);
        const get = (k: string) => { const c = conds.get(k); if (c) hit.push(c); };
        if (!L.noH && !(L.firstRow && ri === 0) && !(L.lastRow && ri === trs.length - 1)) get(body % 2 === 0 ? 'band1Horz' : 'band2Horz');
        if (L.firstCol && g === 0) get('firstCol');
        if (L.lastCol && g + span >= grid.length) get('lastCol');
        if (L.firstRow && ri === 0) get('firstRow');
        if (L.lastRow && ri === trs.length - 1) get('lastRow');
      }
      ctx.cellR = hit.length ? Object.assign({}, ...hit.map((c) => c.r)) : undefined;
      ctx.cellP = hit.length ? mergeP(...hit.map((c) => c.p)) : undefined;
      const condFill = [...hit].reverse().find((c) => c.fill)?.fill ?? null;
      ctx.cellFormula = null;
      let content = walkBlocks(ctx, tc);
      ctx.cellR = undefined;
      ctx.cellP = undefined;
      const formula = ctx.cellFormula;
      ctx.cellFormula = null;
      if (!content.length) content = [schema.nodes.paragraph.create()];
      const widths = grid.length >= g + span ? grid.slice(g, g + span).map((w) => Math.round(w)) : null;
      const fill = attr(kid(pr, 'shd'), 'fill');
      const va = attr(kid(pr, 'vAlign'), 'val');
      const td = attr(kid(pr, 'textDirection'), 'val');
      const cb: CellB = { dir: td === 'btLr' || td === 'tbRl' ? td : null, formula, col: g, span, rowspan: 1, widths: widths && widths.every((w) => w > 0) ? widths : null, bg: fill && fill !== 'auto' && /^[0-9a-f]{6}$/i.test(fill) ? `#${fill}` : condFill, content, tc, valign: va === 'center' ? 'middle' : va === 'bottom' ? 'bottom' : null };
      cells.push(cb);
      for (let k = 0; k < span; k++) active[g + k] = restart ? cb : null;
      g += span;
    }
    rows.push(cells);
  }

  // Границы: из таблицы (w:tblBorders или стиль «Сетка») и из ячеек (w:tcBorders) — итог для каждой стороны каждой ячейки.
  const pr = kid(tbl, 'tblPr');
  const tb = kid(pr, 'tblBorders');
  const style = attr(kid(pr, 'tblStyle'), 'val');
  const styleName = style ? ctx.styles.get(style)?.name ?? style : '';
  const gridStyle = /grid|сетка/i.test(styleName) || /grid|сетка/i.test(style ?? '');
  const DEF: Edge = { w: 0.5, c: '#000000', s: 'solid' };
  const tside = (n: string): Edge | null => { const e = parseEdge(tb ? kid(tb, n) : undefined); return e === undefined ? (tb ? null : gridStyle ? DEF : null) : e; };
  const T = { top: tside('top'), left: tside('left') ?? tside('start'), bottom: tside('bottom'), right: tside('right') ?? tside('end'), insideH: tside('insideH'), insideV: tside('insideV') };
  const cols = Math.max(...rows.map((r) => r.reduce((m, c) => Math.max(m, c.col + c.span), 0)), 1);
  const eff = (c: CellB, r: number): CellBorders => {
    const bo = kid(kid(c.tc, 'tcPr'), 'tcBorders');
    const own = (n: string, alt: string): Edge | null | undefined => parseEdge(bo ? kid(bo, n) ?? kid(bo, alt) : undefined);
    const norm = (e: Edge | null) => (!e || e.s === 'none' ? null : e);
    const pick = (o: Edge | null | undefined, t: Edge | null) => (o === undefined ? norm(t) : norm(o));
    return {
      t: pick(own('top', 'top'), r === 0 ? T.top : T.insideH),
      b: pick(own('bottom', 'bottom'), r + c.rowspan >= rows.length ? T.bottom : T.insideH),
      l: pick(own('left', 'start'), c.col === 0 ? T.left : T.insideV),
      r: pick(own('right', 'end'), c.col + c.span >= cols ? T.right : T.insideV),
    };
  };
  const computed = rows.map((cells, r) => cells.map((c) => eff(c, r)));
  const flat = computed.flat();
  const allSides = flat.flatMap((b) => [b.t, b.b, b.l, b.r]);
  const uniformDefault = allSides.length > 0 && allSides.every((e) => isDefaultEdge(e));
  const none = allSides.every((e) => !e);
  const jc = attr(kid(pr, 'jc'), 'val');
  const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : null;
  const edgeOrNone = (e: Edge | null): Edge => e ?? NO_EDGE;
  // Стиль ENS-… и параметры w:tblLook, поля ячеек, автоподбор.
  const lookEl = kid(pr, 'tblLook');
  const lookOn = (n: string) => attr(lookEl, n) === '1' || attr(lookEl, n) === 'true';
  const look = style && /^ENS-/.test(style) ? { style: style.slice(4), header: lookOn('firstRow'), total: lookOn('lastRow'), banded: !lookOn('noHBand'), firstCol: lookOn('firstColumn') } : null;
  const mar = kid(pr, 'tblCellMar') ?? (style && !/^ENS-/.test(style) ? tableCellMar(ctx, style) : undefined);
  const m = (n: string, alt: string) => { const v = num(attr(kid(mar, n) ?? kid(mar, alt), 'w')); return v == null ? null : v / 20; };
  const padRaw = mar ? [m('top', 'top'), m('right', 'end'), m('bottom', 'bottom'), m('left', 'start')] : null;
  const pad = padRaw && padRaw.some((v) => v != null) ? [padRaw[0] ?? 0, padRaw[1] ?? 5.4, padRaw[2] ?? 0, padRaw[3] ?? 5.4] : null;
  const autofit = attr(kid(pr, 'tblLayout'), 'type') === 'autofit' && !!look;
  const mk = () => schema.nodes.table.create({ borders: uniformDefault || (!!look && !none), align, look, pad, autofit },
    rows.map((cells, r) => schema.nodes.table_row.create({ height: rowH[r], header: rowHead[r] }, cells.map((c, k) => {
      const b = computed[r][k];
      const explicit = !uniformDefault && !none ? { t: edgeOrNone(b.t), r: edgeOrNone(b.r), b: edgeOrNone(b.b), l: edgeOrNone(b.l) } : null;
      return schema.nodes.table_cell.create({ colspan: c.span, rowspan: c.rowspan, colwidth: autofit ? null : c.widths, background: c.bg, valign: c.valign, borders: explicit, formula: c.formula ?? null, dir: c.dir }, c.content);
    }))));
  const t = mk();
  t.check();
  return t;
}

/** Положение рамки абзацев (w:framePr) или плавающей таблицы (w:tblpPr) → плавающий блок. Размеры — в px (1 px = 15 twips). */
function framePosition(el: Element, table: boolean): { float: Float | null; width: number | null; height: number | null } {
  const A = (n: string) => attr(el, n);
  const N = (n: string) => { const v = num(A(n)); return v == null ? null : v / 15; };
  const hAnchor = A(table ? 'horzAnchor' : 'hAnchor') ?? 'text';
  const vAnchor = A(table ? 'vertAnchor' : 'vAnchor') ?? 'text';
  const x = N(table ? 'tblpX' : 'x'), y = N(table ? 'tblpY' : 'y');
  const xSpec = A(table ? 'tblpXSpec' : 'xAlign'), ySpec = A(table ? 'tblpYSpec' : 'yAlign');
  const wrap = table ? 'around' : (A('wrap') ?? 'auto');
  const al = (v: string | null | undefined) => (v === 'right' || v === 'outside' ? 'right' : v === 'center' ? 'center' : v === 'left' || v === 'inside' ? 'left' : null);
  const vAl = (v: string | null | undefined) => (v === 'bottom' || v === 'outside' ? 'bottom' : v === 'center' ? 'center' : v === 'top' || v === 'inside' ? 'top' : null);
  const dist: [number, number, number, number] = table
    ? [N('topFromText') ?? 0, N('bottomFromText') ?? 0, N('leftFromText') ?? 0, N('rightFromText') ?? 0]
    : [N('vSpace') ?? 0, N('vSpace') ?? 0, N('hSpace') ?? 0, N('hSpace') ?? 0];
  const pinned = (vAnchor === 'page' || vAnchor === 'margin') && (y != null || !!ySpec);
  const mode: Float['mode'] = pinned || wrap === 'none' ? 'front' : 'wrap';
  const float: Float | null = wrap === 'notBeside' && !pinned ? null : {
    mode, side: al(xSpec) === 'right' ? 'right' : 'left',
    hRel: hAnchor === 'page' ? 'page' : hAnchor === 'margin' ? 'margin' : 'column', hOff: al(xSpec) ? null : (x ?? 0), hAlign: al(xSpec),
    vRel: vAnchor === 'page' ? 'page' : vAnchor === 'margin' ? 'margin' : 'paragraph', vOff: vAl(ySpec) ? null : (y ?? 0), vAlign: vAl(ySpec),
    dist,
  };
  return { float, width: table ? null : N('w'), height: table ? null : N('h') };
}

function walkBlocks(ctx: Ctx, parent: Element): PMNode[] {
  const entries: Entry[] = [];
  // Подряд идущие абзацы с одинаковым w:framePr — одна рамка.
  let frame: { key: string; fp: Element; entries: Entry[] } | null = null;
  const flushFrame = () => {
    if (!frame) return;
    const pos = framePosition(frame.fp, false);
    entries.push({ node: schema.nodes.frame.create({ float: pos.float, width: pos.width, height: pos.height, border: null, fill: null, pad: null, kind: 'textbox' }, frameBlocks(assemble(frame.entries))) });
    frame = null;
  };
  const visit = (el: Element) => {
    for (const c of el.children) {
      switch (c.localName) {
        case 'p': {
          // Результат поля TOC (строки старого оглавления) пропускаем: оглавление построится по заголовкам.
          if (ctx.tocDepth) { ctx.tocDepth += fieldBalance(c); if (ctx.tocDepth <= 0) ctx.tocDepth = 0; break; }
          const toc = tocField(c);
          if (toc) { flushFrame(); entries.push({ node: schema.nodes.toc.create({ levels: toc.levels, caption: toc.caption }) }); ctx.tocDepth = Math.max(0, toc.depth); break; }
          const es = paraEntries(ctx, c);
          const fp = kid(kid(c, 'pPr'), 'framePr');
          const sp = kid(kid(c, 'pPr'), 'sectPr');
          if (fp && !sp && attr(fp, 'dropCap') == null) {
            const key = [...fp.attributes].map((a) => `${a.name}=${a.value}`).sort().join('|');
            if (frame && frame.key !== key) flushFrame();
            if (!frame) frame = { key, fp, entries: [] };
            frame.entries.push(...es);
            break;
          }
          flushFrame();
          if (!sp || !ctx.sects) { entries.push(...es); break; }
          // Абзац с w:sectPr закрывает раздел. Пустой абзац-носитель не нужен: разрыв раздела — отдельный блок.
          const carrier = es.length === 1 && !es[0].list && es[0].node.type === schema.nodes.paragraph && es[0].node.content.size === 0;
          if (!carrier) entries.push(...es);
          entries.push({ node: schema.nodes.section_break.create({ page: null }) });
          ctx.sects.push(sp);
          break;
        }
        case 'tbl':
          flushFrame();
          try {
            const t = parseTable(ctx, c);
            const tp = kid(kid(c, 'tblPr'), 'tblpPr');
            if (tp) {
              const pos = framePosition(tp, true);
              entries.push({ node: schema.nodes.frame.create({ float: pos.float, width: null, height: null, border: null, fill: null, pad: [0, 0, 0, 0], kind: 'table' }, [t]) });
            } else entries.push({ node: t });
          } catch {
            lose(ctx, 'таблицы сложной структуры (преобразованы в текст)');
            for (const tr of descendants(c, 'tr')) {
              const text = kids(tr, 'tc').map((tc) => tc.textContent ?? '').join('\t');
              entries.push({ node: schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined) });
            }
          }
          break;
        case 'sdt':
          // Список литературы ENS-Text: строки строятся заново по карточкам.
          if (attr(kid(kid(c, 'sdtPr'), 'tag'), 'val') === 'ens-biblio') { flushFrame(); entries.push({ node: schema.nodes.biblio.create() }); break; }
          visit(kid(c, 'sdtContent') ?? c);
          break;
        case 'customXml':
        case 'sdtContent':
          visit(c);
          break;
        default:
          break;
      }
    }
  };
  visit(parent);
  flushFrame();
  return assemble(entries);
}

export interface Imported { doc: PMNode; meta: DocMeta; /** История версий ENS-Text из файла (сжатая строка) или ''. */ history: string }

export function importDocx(bytes: Uint8Array): Imported {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('Файл не похож на документ docx (это не ZIP-архив)');
  }
  const ct = files['[Content_Types].xml'];
  if (!ct) throw new Error('Файл не похож на документ docx (нет [Content_Types].xml)');
  let main = 'word/document.xml';
  const rootRels = files['_rels/.rels'] ? strFromU8(files['_rels/.rels']) : '';
  const m = /Type="[^"]*\/officeDocument"[^>]*Target="\/?([^"]+)"|Target="\/?([^"]+)"[^>]*Type="[^"]*\/officeDocument"/.exec(rootRels);
  if (m) main = m[1] ?? m[2];
  if (!files[main]) throw new Error('В файле нет основного документа Word (word/document.xml)');
  if (/spreadsheetml|presentationml/.test(strFromU8(ct)) && !/wordprocessingml/.test(strFromU8(ct))) {
    throw new Error('Это не документ Word: файл содержит таблицу или презентацию');
  }

  const dir = main.slice(0, main.lastIndexOf('/') + 1);
  const ctx: Ctx = {
    files, rels: readRels(files, main), styles: new Map(), defaults: { ...DEFAULTS }, nums: new Map(),
    lossy: new Map(), baseR: {}, fields: [], sects: [], revSeq: 0,
  };
  for (const [, rel] of ctx.rels) {
    if (/\/(footnotes|endnotes)$/.test(rel.type)) { /* считаем по ссылкам в тексте */ }
  }
  ctx.comments = readComments(files, ctx.rels);
  // Сноски: тексты по номерам (служебные разделители separator/continuationSeparator не нужны).
  const notePart = (kind: 'footnotes' | 'endnotes') => {
    const rel = [...ctx.rels.values()].find((r) => new RegExp(`/${kind}$`).test(r.type));
    const map = new Map<string, Element>();
    if (!rel || !files[rel.target]) return { map, rels: new Map() as Ctx['rels'] };
    const tag = kind === 'footnotes' ? 'footnote' : 'endnote';
    for (const n of kids(parseXml(strFromU8(files[rel.target])).documentElement, tag)) {
      const type = attr(n, 'type');
      if (!type || type === 'normal') map.set(attr(n, 'id') ?? '', n);
    }
    return { map, rels: readRels(files, rel.target) };
  };
  const fn = notePart('footnotes'), en = notePart('endnotes');
  ctx.notes = { foot: fn.map, end: en.map, footRels: fn.rels, endRels: en.rels };
  themeFonts = { minor: '', major: '' };
  themeColors = {};
  const themePath = [...ctx.rels.values()].find((r) => /\/theme$/.test(r.type))?.target;
  if (themePath && files[themePath]) {
    const th = parseXml(strFromU8(files[themePath])).documentElement;
    const face = (n: string) => descendants(th, n)[0] ? descendants(descendants(th, n)[0], 'latin')[0]?.getAttribute('typeface') ?? '' : '';
    themeFonts = { minor: face('minorFont'), major: face('majorFont') };
    const scheme = descendants(th, 'clrScheme')[0];
    if (scheme) for (const c of [...scheme.children]) {
      const v = c.firstElementChild;
      const hex = v?.getAttribute('val') === null || v?.localName === 'sysClr' ? v?.getAttribute('lastClr') : v?.getAttribute('val');
      if (hex && /^[0-9a-f]{6}$/i.test(hex)) themeColors[c.localName] = `#${hex.toUpperCase()}`;
    }
  }
  const stylesPath = [...ctx.rels.values()].find((r) => /\/styles$/.test(r.type))?.target ?? `${dir}styles.xml`;
  const numPath = [...ctx.rels.values()].find((r) => /\/numbering$/.test(r.type))?.target ?? `${dir}numbering.xml`;
  // Двойной сброс: у Normal может не быть своих значений — берём значения по умолчанию программы.
  readStyles(files[stylesPath] ? strFromU8(files[stylesPath]) : undefined, ctx);
  readNumbering(files[numPath] ? strFromU8(files[numPath]) : undefined, ctx);

  const root = parseXml(strFromU8(files[main])).documentElement;
  const body = kid(root, 'body');
  if (!body) throw new Error('Документ Word пуст или повреждён (нет w:body)');
  let blocks = walkBlocks(ctx, body);
  if (!blocks.length) blocks = [schema.nodes.paragraph.create()];
  const last = blocks[blocks.length - 1];
  if (last.type === schema.nodes.table) blocks.push(schema.nodes.paragraph.create());

  const hf = emptyHf();
  let watermark: string | null = null;
  const finalSect = kid(body, 'sectPr');
  const allSects = [...ctx.sects, ...(finalSect ? [finalSect] : [])];
  const pageOf = (sect: Element | null | undefined): PageSetup => {
    const page = { ...A4 };
    if (!sect) return page;
    const sz = kid(sect, 'pgSz');
    const mar = kid(sect, 'pgMar');
    let w = (num(attr(sz, 'w')) ?? 0) / 20;
    let h = (num(attr(sz, 'h')) ?? 0) / 20;
    if (w > 100 && h > 100) {
      if (attr(sz, 'orient') === 'landscape' && w < h) [w, h] = [h, w];
      page.w = w;
      page.h = h;
    }
    const mv = (n: string, fallback: number) => { const v = num(attr(mar, n)); return v != null && v >= 0 ? v / 20 : fallback; };
    page.top = mv('top', page.top);
    page.bottom = mv('bottom', page.bottom);
    page.left = mv('left', page.left);
    page.right = mv('right', page.right);
    // Элемент должен быть один; в файлах с дублями (так делают некоторые генераторы) действует последний, как у LibreOffice.
    const cols = kids(sect, 'cols').pop();
    const n = num(attr(cols, 'num')) ?? 1;
    const own = kids(cols, 'col');
    const count = Math.max(n, attr(cols, 'equalWidth') === '0' || attr(cols, 'equalWidth') === 'false' ? own.length : 0);
    if (count > 1) {
      page.cols = Math.min(count, 12);
      const sp = num(attr(cols, 'space')) ?? num(attr(own[0], 'space'));
      if (sp != null) page.colSpace = sp / 20;
      const ws = own.map((c) => (num(attr(c, 'w')) ?? 0) / 20);
      if ((attr(cols, 'equalWidth') === '0' || attr(cols, 'equalWidth') === 'false') && ws.length === page.cols && ws.every((x) => x > 0)) page.colW = ws;
      const sep = attr(cols, 'sep');
      if (sep === '1' || sep === 'true' || sep === 'on') page.colSep = true;
    }
    return page;
  };
  // Разделы: у каждого свои размер и поля. Разрыв ставится между разделами и хранит страницу следующего за ним.
  const pages = allSects.map(pageOf);
  const page = pages[0] ?? { ...A4 };
  const breaks: PMNode[] = [];
  blocks.forEach((b) => { if (b.type === schema.nodes.section_break) breaks.push(b); });
  if (breaks.length) {
    blocks = blocks.map((b) => {
      if (b.type !== schema.nodes.section_break) return b;
      const k = breaks.indexOf(b);
      // Как начинается раздел, сказано в его собственном w:sectPr (следующем за разрывом).
      const cont = attr(kid(allSects[k + 1], 'type'), 'val') === 'continuous';
      return schema.nodes.section_break.create({ page: pages[k + 1] ?? pages[pages.length - 1] ?? page, cont });
    });
    // Разрыв раздела в самом конце документа не нужен: после него должен быть абзац.
    while (blocks.length && blocks[blocks.length - 1].type === schema.nodes.section_break) blocks.pop();
    if (!blocks.length) blocks = [schema.nodes.paragraph.create()];
    if (allSects.slice(1).some((x) => ['nextColumn', 'evenPage', 'oddPage'].includes(attr(kid(x, 'type'), 'val') ?? 'nextPage'))) lose(ctx, 'разделы «с чётной», «с нечётной» или «со следующей колонки» (начинаются с новой страницы)');
  }
  // Колонтитулы берём у первого раздела, где они заданы (у остальных Word наследует их).
  const sect = allSects.find((x) => kids(x, 'headerReference').length || kids(x, 'footerReference').length) ?? finalSect;
  if (sect) {
    const mar = kid(sect, 'pgMar');
    const dist = (n: string, fallback: number) => { const v = num(attr(mar, n)); return v != null && v >= 0 ? v / 20 : fallback; };
    hf.headerDist = dist('header', hf.headerDist);
    hf.footerDist = dist('footer', hf.footerDist);
    const part = (tag: string, type: string): HfDoc => {
      const ref = kids(sect, tag).find((r) => (attr(r, 'type') ?? 'default') === type);
      const rel = ref ? ctx.rels.get(relAttr(ref, 'id') ?? '') : undefined;
      if (!rel || !files[rel.target]) return null;
      const sub: Ctx = { ...ctx, rels: readRels(files, rel.target), fields: [], sects: [] };
      let xml = strFromU8(files[rel.target]);
      // Подложка Word: WordArt (v:textpath) с id «PowerPlusWaterMarkObject…» в колонтитуле — читаем текст и убираем рисунок.
      const wm = /<w:pict\b(?:(?!<\/w:pict>)[\s\S])*?PowerPlusWaterMarkObject(?:(?!<\/w:pict>)[\s\S])*?<\/w:pict>/.exec(xml);
      if (wm) {
        const text = /<v:textpath\b[^>]*\bstring="([^"]*)"/.exec(wm[0])?.[1];
        if (text) watermark = text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        xml = xml.replace(wm[0], '');
      }
      const blocks = walkBlocks(sub, parseXml(xml).documentElement);
      if (!blocks.length) return null;
      if (blocks[blocks.length - 1].type === schema.nodes.table) blocks.push(schema.nodes.paragraph.create());
      const d = schema.nodes.doc.create(null, blocks);
      // Колонтитул из одних пустых абзацев (например, остался только носитель подложки) — пустой.
      let empty = true;
      d.forEach((b) => { if (b.type !== schema.nodes.paragraph || b.content.size > 0) empty = false; });
      return empty ? null : (d.toJSON() as HfDoc);
    };
    hf.header = part('headerReference', 'default');
    hf.footer = part('footerReference', 'default');
    hf.differentFirst = flag(kid(sect, 'titlePg')) === true;
    hf.firstHeader = part('headerReference', 'first');
    hf.firstFooter = part('footerReference', 'first');
    if (part('headerReference', 'even') || part('footerReference', 'even')) lose(ctx, 'колонтитулы чётных страниц (используются обычные)');
    if (allSects.some((x) => x !== sect && (kids(x, 'headerReference').length || kids(x, 'footerReference').length) && kids(x, 'headerReference').map((r) => relAttr(r, 'id')).join() !== kids(sect, 'headerReference').map((r) => relAttr(r, 'id')).join())) lose(ctx, 'колонтитулы разных разделов (всюду — колонтитулы первого раздела)');
  }
  // Примечание, у которого в тексте не нашлось отмеченного куска, не переносится — предупреждаем.
  if (ctx.comments) for (const id of ctx.comments.threads.keys()) if (!ctx.comments.used.has(id)) lose(ctx, 'примечания без отмеченного текста');
  // Исправления оформления таблиц и разделов не переносятся: об этом сказано, поверх файла не пишем.
  if (/<w:(tblPrChange|trPrChange|tcPrChange|tblGridChange|sectPrChange|numberingChange|cellIns|cellDel)\b/.test(strFromU8(files[main]))) lose(ctx, 'исправления оформления таблиц и разделов');
  const lossy = [...ctx.lossy].map(([what, n]) => (n > 1 ? `${what}: ${n}` : what));
  const settingsXml = files['word/settings.xml'] ? strFromU8(files['word/settings.xml']) : '';
  const hy = /<w:autoHyphenation\b([^>]*)\/?>/.exec(settingsXml);
  const hyphenate = !!hy && !/w:val="(false|0|off)"/.test(hy[1]);
  const headingStyles = headingStylesOf(ctx);
  const meta: DocMeta = { page, defaults: ctx.defaults, hf, lossy, ...(headingStyles ? { headingStyles } : {}) };
  if (hyphenate) meta.hyphenate = true;
  const macros = readMacroPackage(files);
  if (macros && macros !== 'large') meta.macros = macros;
  // Свои кнопки ленты и сочетания клавиш макросов не переносятся: поверх такого файла не пишем.
  if (macros && Object.keys(files).some((n) => /^customUI\/|^word\/customizations\.xml$/i.test(n))) meta.lossy.push('свои кнопки ленты и сочетания клавиш макросов');
  const tabStep = Number(/<w:defaultTabStop\b[^>]*w:val="(\d+)"/.exec(settingsXml)?.[1]) / 20;
  if (tabStep > 0 && tabStep !== 36) meta.tabStep = tabStep;
  const tr = /<w:trackRevisions\b([^>]*)\/?>/.exec(settingsXml);
  if (tr && !/w:val="(false|0|off)"/.test(tr[1])) meta.trackChanges = true;
  if (watermark) meta.watermark = watermark;
  return { doc: schema.nodes.doc.create({ sources: readSourcesPart(files) }, blocks), meta, history: readHistoryPart(files) };
}

const HISTORY_NS = 'urn:ens-office:text:history';
const SOURCES_NS = 'urn:ens-office:text:sources';

/** Карточки источников (customXml с нашим пространством имён, JSON внутри). */
function readSourcesPart(files: Record<string, Uint8Array>): Source[] {
  for (const [name, bytes] of Object.entries(files)) {
    if (!/^customXml\/item\d+\.xml$/.test(name)) continue;
    try {
      const root = parseXml(strFromU8(bytes)).documentElement;
      if (root.localName === 'sources' && root.namespaceURI === SOURCES_NS) {
        const list = JSON.parse(root.textContent ?? '[]');
        return Array.isArray(list) ? list as Source[] : [];
      }
    } catch { /* чужая или повреждённая часть — пропускаем */ }
  }
  return [];
}
const HISTORY_NS_OLD = 'urn:ens-office:tekst:history';

/** История версий лежит в customXml: Word такие части при сохранении оставляет. */
function readHistoryPart(files: Record<string, Uint8Array>): string {
  for (const [path, bytes] of Object.entries(files)) {
    if (!/^customXml\/item\d+\.xml$/.test(path) || bytes.length < 40) continue;
    try {
      const root = parseXml(strFromU8(bytes)).documentElement;
      if (root.localName === 'history' && (root.namespaceURI === HISTORY_NS || root.namespaceURI === HISTORY_NS_OLD)) return root.textContent ?? '';
    } catch { /* чужая часть — пропускаем */ }
  }
  return '';
}

// ---------------------------------------------------------------- экспорт

/** Подложка, как её пишет Word: WordArt (VML textpath) по центру страницы под углом 45°, серый, полупрозрачный. */
function watermarkXml(text: string, n: number): string {
  const t = esc(text);
  // WordArt растягивает надпись на рамку: ширина рамки ≈ 0,62 высоты буквы на символ, иначе буквы вытягиваются.
  const len = Math.max(3, [...text].length);
  const width = Math.min(460, 0.62 * 80 * len);
  const height = Math.round(width / (0.62 * len));
  return '<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:rPr><w:noProof/></w:rPr><w:pict>' +
    '<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas>' +
    ['sum #0 0 10800', 'prod #0 2 1', 'sum 21600 0 @1', 'sum 0 0 @2', 'sum 21600 0 @3', 'if @0 @3 0', 'if @0 21600 @1', 'if @0 0 @2', 'if @0 @4 21600', 'mid @5 @6', 'mid @8 @5', 'mid @7 @8', 'mid @6 @7', 'sum @6 0 @5']
      .map((f) => `<v:f eqn="${f}"/>`).join('') +
    '</v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/>' +
    '<v:textpath on="t" fitshape="t"/><v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype>' +
    `<v:shape id="PowerPlusWaterMarkObject${1000 + n}" o:spid="_x0000_s${2049 + n}" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:${Math.round(width)}pt;height:${height}pt;rotation:315;z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="silver" stroked="f">` +
    `<v:fill opacity=".5"/><v:textpath style="font-family:&quot;Times New Roman&quot;;font-size:1pt" string="${t}"/><w10:wrap anchorx="margin" anchory="margin"/></v:shape></w:pict></w:r></w:p>`;
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tw = (pt: number) => Math.round(pt * 20);

interface ExportCtx {
  meta: DocMeta;
  rels: { id: string; type: string; target: string; external: boolean }[];
  media: { name: string; bytes: Uint8Array; ext: string }[];
  /** Диаграммы Word по порядку (общие для текста и колонтитулов). */
  charts: ChartOrig[];
  nums: { abstract: string; num: string }[];
  nextRel: number;
  /** Номера рисунков в документе: общие для основного текста и колонтитулов. */
  docIds: { n: number };
  linkIds: Map<string, string>;
  /** Номера источников по первому упоминанию (для ссылок и списка литературы). */
  biblio: ReturnType<typeof numbering>;
  /** Сноски и концевые сноски по порядку: номер в файле и текст. */
  notes: { foot: PMNode[]; end: PMNode[] };
  /** Весь документ (для оглавления). */
  root?: PMNode;
  /** Счётчики полей SEQ по имени (Рисунок, Таблица…). */
  seq: Map<string, number>;
  /** Номера закладок (w:id): общие для всего файла. */
  bookmarkId: { n: number };
  /** Готовые тексты перекрёстных ссылок (для полей REF). */
  xrefs: Map<PMNode, string>;
  /** Примечания: номера w:id ветки и ответов, сколько отмеченных кусков осталось записать, начат ли диапазон. */
  cmt: Map<number, { ids: number[]; left: number; started: boolean; thread: CommentThread }>;
}

/** Примечания документа по порядку: номера w:id (ветка, затем ответы) и число отмеченных кусков. */
function collectComments(doc: PMNode): ExportCtx['cmt'] {
  const out: ExportCtx['cmt'] = new Map();
  let next = 0;
  doc.descendants((node) => {
    if (!node.isInline) return true;
    for (const m of node.marks) {
      if (m.type.name !== 'comment') continue;
      const t = m.attrs as CommentThread;
      let c = out.get(t.id);
      if (!c) { c = { ids: [next++, ...(t.replies ?? []).map(() => next++)], left: 0, started: false, thread: t }; out.set(t.id, c); }
      c.left++;
    }
    return false;
  });
  return out;
}

/** comments.xml и commentsExtended.xml: тексты, авторы, ответы (paraIdParent) и «решено» (done). */
function commentsParts(ctx: ExportCtx): { comments: string; ext: string } | null {
  if (!ctx.cmt.size) return null;
  const para = (n: number) => (0x10000000 + n).toString(16).toUpperCase();
  let comments = '', ext = '';
  const one = (id: number, author: string, date: string, text: string) => {
    const lines = (text || ' ').split('\n');
    const initials = author.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 3);
    comments += `<w:comment w:id="${id}" w:author="${esc(author || 'ENS-Text')}"${date ? ` w:date="${esc(date)}"` : ''} w:initials="${esc(initials)}">` +
      lines.map((l, i) => `<w:p${i === lines.length - 1 ? ` w14:paraId="${para(id)}" w14:textId="77777777"` : ''}>${i === 0 ? '<w:r><w:annotationRef/></w:r>' : ''}<w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`).join('') +
      '</w:comment>';
  };
  for (const c of ctx.cmt.values()) {
    const [main, ...rest] = c.ids;
    one(main, c.thread.author, c.thread.date, c.thread.text);
    ext += `<w15:commentEx w15:paraId="${para(main)}" w15:done="${c.thread.done ? 1 : 0}"/>`;
    (c.thread.replies ?? []).forEach((r, i) => {
      one(rest[i], r.author, r.date, r.text);
      ext += `<w15:commentEx w15:paraId="${para(rest[i])}" w15:paraIdParent="${para(main)}" w15:done="${c.thread.done ? 1 : 0}"/>`;
    });
  }
  const mc = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
  return {
    comments: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${NS.w}" xmlns:w14="${W14}" ${mc} mc:Ignorable="w14">${comments}</w:comments>`,
    ext: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="${W15}" ${mc} mc:Ignorable="w15">${ext}</w15:commentsEx>`,
  };
}

/** Номера w:id исправлений при записи: уникальны в пределах файла. */
let exportRevId = 0;
const revOpen = (kind: string, a: Record<string, unknown>) =>
  `<w:${kind} w:id="${++exportRevId}" w:author="${esc(String(a.author || 'ENS-Text'))}"${a.date ? ` w:date="${esc(String(a.date))}"` : ''}>`;

function relId(ctx: ExportCtx, type: string, target: string, external = false): string {
  const id = `rId${ctx.nextRel++}`;
  ctx.rels.push({ id, type, target, external });
  return id;
}

function rPrXml(marks: readonly Mark[], link: boolean): string {
  const x = rPrBody(marks, link);
  const change = marks.find((m) => m.type.name === 'fmtRev');
  if (!change) return x ? `<w:rPr>${x}</w:rPr>` : '';
  const before = (change.attrs.before as Record<string, unknown>[]).map((j) => schema.markFromJSON(j));
  return `<w:rPr>${x}${revOpen('rPrChange', change.attrs)}<w:rPr>${rPrBody(before, link)}</w:rPr></w:rPrChange></w:rPr>`;
}

function rPrBody(marks: readonly Mark[], link: boolean): string {
  let font: string | null = null, size: number | null = null, color: string | null = null, bg: string | null = null;
  let fx = '';
  let b = false, i = false, u = false, s = false, sup = false, sub = false;
  for (const m of marks) {
    switch (m.type.name) {
      case 'strong': b = true; break;
      case 'em': i = true; break;
      case 'underline': u = true; break;
      case 'strike': s = true; break;
      case 'sup': sup = true; break;
      case 'sub': sub = true; break;
      case 'textStyle': ({ font, size, color, bg } = m.attrs as { font: string | null; size: number | null; color: string | null; bg: string | null }); fx = (m.attrs.fx as string | null) ?? ''; break;
      default: break;
    }
  }
  let x = link ? '<w:rStyle w:val="Hyperlink"/>' : '';
  if (font) x += `<w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}" w:cs="${esc(font)}"/>`;
  if (b) x += '<w:b/><w:bCs/>';
  if (i) x += '<w:i/><w:iCs/>';
  const fxs = new Set(fx.split(' '));
  if (fxs.has('caps')) x += '<w:caps/>';
  if (fxs.has('smallcaps')) x += '<w:smallCaps/>';
  if (s) x += '<w:strike/>';
  if (fxs.has('outline')) x += '<w:outline/>';
  if (fxs.has('shadow')) x += '<w:shadow/>';
  if (fxs.has('emboss')) x += '<w:emboss/>';
  if (fxs.has('imprint')) x += '<w:imprint/>';
  if (color) x += `<w:color w:val="${color.replace('#', '').toUpperCase()}"/>`;
  if (size) x += `<w:sz w:val="${Math.round(size * 2)}"/><w:szCs w:val="${Math.round(size * 2)}"/>`;
  if (u) x += '<w:u w:val="single"/>';
  if (bg) x += `<w:shd w:val="clear" w:color="auto" w:fill="${bg.replace('#', '').toUpperCase()}"/>`;
  if (sup) x += '<w:vertAlign w:val="superscript"/>';
  if (sub) x += '<w:vertAlign w:val="subscript"/>';
  return x;
}

function cropXml(c: number[] | null): string {
  if (!c || !c.some((x) => x > 0)) return '';
  const [l, t, r, b] = c.map((x) => Math.round(x * 100000));
  return `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
}

const emuOf = (px: number) => Math.round(px * 9525);
const posXml = (tag: 'positionH' | 'positionV', rel: string, off: number | null, align: string | null) =>
  `<wp:${tag} relativeFrom="${rel}">${align ? `<wp:align>${align}</wp:align>` : `<wp:posOffset>${emuOf(off ?? 0)}</wp:posOffset>`}</wp:${tag}>`;

/** Начало wp:anchor до обтекания включительно: положение, размер, обтекание. */
function anchorOpen(fl: Float, cx: number, cy: number): string {
  return `<wp:anchor distT="${emuOf(fl.dist[0])}" distB="${emuOf(fl.dist[1])}" distL="${emuOf(fl.dist[2])}" distR="${emuOf(fl.dist[3])}" simplePos="0" relativeHeight="251658240" behindDoc="${fl.mode === 'behind' ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>` +
    posXml('positionH', fl.hRel, fl.hOff, fl.hAlign) + posXml('positionV', fl.vRel, fl.vOff, fl.vAlign) +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    (fl.mode === 'wrap' ? `<wp:wrapSquare wrapText="${fl.side === 'right' ? 'left' : 'right'}"/>` : fl.reserve ? '<wp:wrapTopAndBottom/>' : '<wp:wrapNone/>');
}

/** Надпись: wps-фигура с текстом внутри; Word 2010+ и LibreOffice читают её как «Надпись». Рамка, заливка и поля сохраняются. */
function frameXml(ctx: ExportCtx, node: PMNode): string {
  if (node.attrs.kind === 'table' && node.firstChild?.type.name === 'table') return tableXml(ctx, node.firstChild, node.attrs.float as Float | null);
  const fl = node.attrs.float as Float | null;
  const cx = emuOf((node.attrs.width as number | null) ?? 240), cy = emuOf((node.attrs.height as number | null) ?? 60);
  const n = ctx.docIds.n++;
  const bd = node.attrs.border as FrameLine | null;
  const fill = node.attrs.fill as string | null;
  const pad = ((node.attrs.pad as number[] | null) ?? [5, 10, 5, 10]).map(emuOf);
  let inner = blocksXml(ctx, node);
  if (!inner.endsWith('</w:p>')) inner += '<w:p/>';
  const open = fl ? anchorOpen(fl, cx, cy) : `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`;
  const dash = bd ? (bd.s === 'dashed' ? 'dash' : bd.s === 'dotted' ? 'sysDot' : 'solid') : 'solid';
  const sp = `<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    (fill ? `<a:solidFill><a:srgbClr val="${fill.replace('#', '')}"/></a:solidFill>` : '<a:noFill/>') +
    (bd ? `<a:ln w="${Math.round(bd.w * 12700)}"><a:solidFill><a:srgbClr val="${bd.c.replace('#', '')}"/></a:solidFill><a:prstDash val="${dash}"/></a:ln>` : '<a:ln><a:noFill/></a:ln>') + '</wps:spPr>';
  const drawing = `<w:drawing>${open}<wp:docPr id="${n}" name="Надпись ${n}"/><wp:cNvGraphicFramePr/>` +
    '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>' + sp +
    `<wps:txbx><w:txbxContent>${inner}</w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="${pad[3]}" tIns="${pad[0]}" rIns="${pad[1]}" bIns="${pad[2]}" anchor="t"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>` +
    `</${fl ? 'wp:anchor' : 'wp:inline'}></w:drawing>`;
  // Плавающая надпись цепляется за пустой абзац «в одну точку», чтобы не сдвигать текст.
  const ppr = fl ? '<w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr>' : '';
  return `<w:p>${ppr}<w:r><mc:AlternateContent><mc:Choice Requires="wps">${drawing}</mc:Choice></mc:AlternateContent></w:r></w:p>`;
}

/** Диаграмма настоящей диаграммой Word; '' — это не диаграмма или к ней применено оформление рисунка. */
function chartXml(ctx: ExportCtx, node: PMNode): string {
  const a = node.attrs, dg = a.diagram as { type: string; kind: string; title: string; text: string; orig?: ChartOrig } | null;
  if (dg?.type !== 'chart' || a.crop || a.radius || a.rot || a.flipH || a.flipV || a.fx) return '';
  const data = dg.orig ? null : chartDataOf(dg.text);
  const chart = dg.orig ?? (data ? buildChart(dg.kind, dg.title, data) : null);
  if (!chart) return '';
  ctx.charts.push(chart);
  const id = relId(ctx, CHART_REL, `charts/chart${ctx.charts.length}.xml`);
  const cx = Math.round((a.width || 520) * 9525), cy = Math.round((a.height || 300) * 9525);
  const n = ctx.docIds.n++;
  const fl = a.float as Float | null;
  const open = fl ? anchorOpen(fl, cx, cy) : `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`;
  return `<w:r><w:drawing>${open}<wp:docPr id="${n}" name="Диаграмма ${n}" descr="${esc(a.alt || '')}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic><a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" r:id="${id}"/></a:graphicData></a:graphic></${fl ? 'wp:anchor' : 'wp:inline'}></w:drawing></w:r>`;
}

function imageXml(ctx: ExportCtx, node: PMNode): string {
  const chart = chartXml(ctx, node);
  if (chart) return chart;
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(node.attrs.src as string);
  if (!m) return '';
  const ext = Object.entries(MIME).find(([, v]) => v === m[1])?.[0] ?? 'png';
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  const name = `image${ctx.media.length + 1}.${ext === 'jpeg' ? 'jpg' : ext}`;
  ctx.media.push({ name, bytes, ext: ext === 'jpeg' ? 'jpg' : ext });
  const id = relId(ctx, REL_IMAGE, `media/${name}`);
  const cx = Math.round((node.attrs.width || 200) * 9525);
  const cy = Math.round((node.attrs.height || 150) * 9525);
  const n = ctx.docIds.n++;
  const fl = node.attrs.float as Float | null;
  const open = fl
    ? anchorOpen(fl, cx, cy)
    : `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`;
  return `<w:r><w:drawing>${open}` +
    `<wp:docPr id="${n}" name="Рисунок ${n}" descr="${esc(node.attrs.alt || '')}"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
    `<pic:nvPicPr><pic:cNvPr id="${n}" name="${name}">${shapeExt(node)}</pic:cNvPr><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${id}"/>${cropXml(node.attrs.crop as number[] | null)}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm${xfrmAttrs(node)}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>${Number(node.attrs.radius) > 0 ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(Math.min(50, Number(node.attrs.radius)) * 1000)}"/></a:avLst></a:prstGeom>` : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'}</pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></${fl ? 'wp:anchor' : 'wp:inline'}></w:drawing></w:r>`;
}

/** Свойства фигуры (заливка, контур, эффекты) в расширении рисунка: Word его пропускает, ENS-Text по нему снова даёт править фигуру. */
const SHAPE_EXT = 'urn:ens-office:text:shape';
function shapeExt(node: PMNode): string {
  const dg = node.attrs.diagram;
  if (dg) return `<a:extLst><a:ext uri="${SHAPE_EXT}"><ens:diagram xmlns:ens="${SHAPE_EXT}">${esc(JSON.stringify(dg))}</ens:diagram></a:ext></a:extLst>`;
  const sh = node.attrs.shape;
  if (sh) return `<a:extLst><a:ext uri="${SHAPE_EXT}"><ens:shape xmlns:ens="${SHAPE_EXT}">${esc(JSON.stringify(sh))}</ens:shape></a:ext></a:extLst>`;
  // Эффекты обычного рисунка: сами эффекты и исходная картинка (в файле лежит уже готовый рисунок, исходник нужен, чтобы править эффекты).
  const fx = node.attrs.fx;
  return fx && node.attrs.orig ? `<a:extLst><a:ext uri="${SHAPE_EXT}"><ens:fx xmlns:ens="${SHAPE_EXT}">${esc(JSON.stringify({ fx, orig: node.attrs.orig }))}</ens:fx></a:ext></a:extLst>` : '';
}

/** Атрибуты a:xfrm рисунка: поворот (в 60000-х долях градуса) и отражения. */
function xfrmAttrs(node: PMNode): string {
  const rot = ((Math.round(Number(node.attrs.rot) || 0) % 360) + 360) % 360;
  return (rot ? ` rot="${rot * 60000}"` : '') + (node.attrs.flipH ? ' flipH="1"' : '') + (node.attrs.flipV ? ' flipV="1"' : '');
}

function runsXml(ctx: ExportCtx, para: PMNode): string {
  let out = '';
  let openHref: string | null = null;
  const closeLink = () => { if (openHref !== null) { out += '</w:hyperlink>'; openHref = null; } };
  para.forEach((child) => {
    // Начало диапазона примечания (и его ответов: в Word у ответа тот же диапазон).
    const cmts = child.marks.filter((m) => m.type.name === 'comment').map((m) => ctx.cmt.get(m.attrs.id as number)).filter((c) => !!c);
    for (const c of cmts) if (!c.started) { c.started = true; for (const id of c.ids) out += `<w:commentRangeStart w:id="${id}"/>`; }
    const link = child.marks.find((m) => m.type.name === 'link');
    const href = link ? (link.attrs.href as string) : null;
    if (href !== openHref) {
      closeLink();
      if (href !== null) {
        if (href.startsWith('#')) out += `<w:hyperlink w:anchor="${esc(href.slice(1))}" w:history="1">`;
        else {
          let id = ctx.linkIds.get(href);
          if (!id) { id = relId(ctx, REL_HYPERLINK, href, true); ctx.linkIds.set(href, id); }
          out += `<w:hyperlink r:id="${id}" w:history="1">`;
        }
        openHref = href;
      }
    }
    const rPr = rPrXml(child.marks, !!link);
    const rev = child.marks.find((m) => m.type.name === 'ins' || m.type.name === 'del');
    const start = out.length;
    if (child.type.name === 'field') {
      closeLink();
      const kind = child.attrs.kind === 'pages' ? 'NUMPAGES' : 'PAGE';
      out += `<w:fldSimple w:instr=" ${kind} "><w:r>${rPr}<w:t>1</w:t></w:r></w:fldSimple>`;
    } else if (child.type.name === 'text') {
      // Табуляции и переводы строк внутри текста — отдельные элементы.
      let buf = '';
      const flush = () => { if (buf) { out += `<w:r>${rPr}<w:t xml:space="preserve">${esc(buf)}</w:t></w:r>`; buf = ''; } };
      for (const ch of child.text ?? '') {
        if (ch === '\t') { flush(); out += `<w:r>${rPr}<w:tab/></w:r>`; }
        else if (ch === '\n') { flush(); out += `<w:r>${rPr}<w:br/></w:r>`; }
        else buf += ch;
      }
      flush();
    } else if (child.type.name === 'hard_break') {
      out += `<w:r>${rPr}<w:br/></w:r>`;
    } else if (child.type.name === 'image') {
      out += imageXml(ctx, child);
    } else if (child.type.name === 'xref') {
      // Перекрёстная ссылка — поле REF/PAGEREF с готовым текстом (Word обновит его по F9).
      closeLink();
      const show = child.attrs.show as string, target = esc(child.attrs.target as string);
      const instr = show === 'page' ? `PAGEREF ${target} \\h` : show === 'above' ? `REF ${target} \\p \\h` : show === 'text' ? `REF ${target} \\h \\* MERGEFORMAT` : `REF ${target} \\h`;
      const text = ctx.xrefs.get(child) ?? '';
      out += `<w:fldSimple w:instr=" ${instr} "><w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:fldSimple>`;
    } else if (child.type.name === 'math') {
      closeLink();
      out += toOMML(parseTex(child.attrs.tex as string));
    } else if (child.type.name === 'cite') {
      // Ссылка на источник: элемент управления содержимым с тегом (номера карточек и страница) и готовым текстом.
      const tag = `ens-cite:${(child.attrs.ids as number[]).join(',')}|${child.attrs.page as string}`;
      out += `<w:sdt><w:sdtPr><w:tag w:val="${esc(tag)}"/></w:sdtPr><w:sdtContent><w:r>${rPr}<w:t xml:space="preserve">${esc(citeLabel(child, ctx.biblio.num))}</w:t></w:r></w:sdtContent></w:sdt>`;
    } else if (child.type.name === 'footnote') {
      // Номер в файле: 1, 2… (0 и −1 — служебные разделители Word).
      const end = !!child.attrs.end;
      const list = ctx.notes[end ? 'end' : 'foot'];
      list.push(child);
      const tag = end ? 'endnoteReference' : 'footnoteReference';
      out += `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:${tag} w:id="${list.length}"/></w:r>`;
    } else if (child.type.name === 'seq') {
      // Поле SEQ с текущим числом: Word показывает его сразу, обновит при F9.
      const name = child.attrs.name as string;
      const n = (ctx.seq.get(name) ?? 0) + 1;
      ctx.seq.set(name, n);
      out += `<w:fldSimple w:instr=" SEQ ${esc(/\s/.test(name) ? `"${name}"` : name)} \\* ARABIC "><w:r>${rPr}<w:t>${n}</w:t></w:r></w:fldSimple>`;
    } else if (child.type.name === 'bookmark') {
      const id = ctx.bookmarkId.n++;
      out += `<w:bookmarkStart w:id="${id}" w:name="${esc(child.attrs.name as string)}"/><w:bookmarkEnd w:id="${id}"/>`;
    }
    // Исправление: прогоны в w:ins или w:del (удалённый текст — w:delText). Поле в исправление не оборачиваем: Word так не умеет.
    if (rev && child.type.name !== 'field') {
      let runs = out.slice(start);
      if (rev.type.name === 'del') runs = runs.replace(/<w:t( [^>]*)?>/g, '<w:delText$1>').replace(/<\/w:t>/g, '</w:delText>');
      out = out.slice(0, start) + revOpen(rev.type.name, rev.attrs) + runs + `</w:${rev.type.name}>`;
    }
    // Последний отмеченный кусок: конец диапазона и знак примечания.
    for (const c of cmts) if (--c.left === 0) {
      closeLink();
      for (const id of c.ids) out += `<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`;
    }
  });
  closeLink();
  return out;
}

/** Колонки раздела (w:cols): равные — числом, неравные — списком w:col; линия между колонками — w:sep. */
function colsXml(p: PageSetup): string {
  if (!p.cols || p.cols < 2) return '';
  const sp = tw(p.colSpace ?? 35.4);
  const sep = p.colSep ? ' w:sep="1"' : '';
  if (p.colW && p.colW.length === p.cols) {
    return `<w:cols w:num="${p.cols}" w:space="${sp}"${sep} w:equalWidth="0">` +
      p.colW.map((w, k) => `<w:col w:w="${tw(w)}"${k + 1 < p.cols! ? ` w:space="${sp}"` : ''}/>`).join('') + '</w:cols>';
  }
  return `<w:cols w:num="${p.cols}" w:space="${sp}"${sep}/>`;
}

function pPrXml(node: PMNode, extra: { num?: { id: number; level: number }; indentLeft?: number } = {}): string {
  const a = node.attrs;
  let x = '';
  if (node.type.name === 'heading') x += `<w:pStyle w:val="Heading${a.level}"/>`;
  if (a.pageBreakBefore) x += '<w:pageBreakBefore/>';
  if (extra.num) x += `<w:numPr><w:ilvl w:val="${extra.num.level}"/><w:numId w:val="${extra.num.id}"/></w:numPr>`;
  const pb = a.borders as ParaBorders | null | undefined;
  if (pb && (pb.t || pb.r || pb.b || pb.l)) {
    const pe = (tag: string, e: Edge | null) => (e && e.s !== 'none' ? `<w:${tag} w:val="${e.s === 'solid' ? 'single' : e.s}" w:sz="${Math.max(2, Math.round(e.w * 8))}" w:space="${tag === 'top' || tag === 'bottom' ? 1 : 4}" w:color="${e.c.replace('#', '')}"/>` : '');
    x += `<w:pBdr>${pe('top', pb.t)}${pe('left', pb.l)}${pe('bottom', pb.b)}${pe('right', pb.r)}</w:pBdr>`;
  }
  if (a.shade) x += `<w:shd w:val="clear" w:color="auto" w:fill="${(a.shade as string).replace('#', '')}"/>`;
  const ts = a.tabs as { p: number; k: string; l: string }[] | null | undefined;
  if (ts?.length) x += '<w:tabs>' + ts.map((t) => `<w:tab w:val="${TAB_VALS[t.k] ?? 'left'}"${t.l !== 'none' ? ` w:leader="${t.l === 'dot' ? 'dot' : t.l === 'hy' ? 'hyphen' : 'underscore'}"` : ''} w:pos="${tw(t.p)}"/>`).join('') + '</w:tabs>';
  if (a.before != null || a.after != null || a.line) {
    x += '<w:spacing' + (a.before != null ? ` w:before="${tw(a.before)}"` : '') + (a.after != null ? ` w:after="${tw(a.after)}"` : '') +
      (a.line ? ` w:line="${Math.round(a.line * 240)}" w:lineRule="auto"` : '') + '/>';
  }
  const left = (a.indent ?? 0) + (extra.indentLeft ?? 0);
  if (left || a.first || a.rindent) x += `<w:ind w:left="${tw(left)}"` + (a.rindent ? ` w:right="${tw(a.rindent)}"` : '') + (a.first ? (a.first < 0 ? ` w:hanging="${tw(-a.first)}"` : ` w:firstLine="${tw(a.first)}"`) : '') + '/>';
  if (a.align) x += `<w:jc w:val="${a.align === 'justify' ? 'both' : a.align}"/>`;
  const rev = a.rev as { kind: string; author: string; date: string } | null | undefined;
  if (rev) x += `<w:rPr>${revOpen(rev.kind, rev).replace(/>$/, '/>')}</w:rPr>`;
  const change = a.fmtRev as { author: string; date: string; attrs: Record<string, unknown> } | null | undefined;
  if (change) {
    const old = pPrXml(node.type.create({ ...a, ...change.attrs, rev: null, fmtRev: null }), extra);
    x += `${revOpen('pPrChange', change)}${old || '<w:pPr/>'}</w:pPrChange>`;
  }
  return x ? `<w:pPr>${x}</w:pPr>` : '';
}

function paragraphXml(ctx: ExportCtx, node: PMNode, extra?: Parameters<typeof pPrXml>[1]): string {
  // Разрыв колонки перед абзацем: в Word это знак w:br w:type="column" в начале абзаца.
  const col = node.attrs.colBreakBefore && !node.attrs.pageBreakBefore ? '<w:r><w:br w:type="column"/></w:r>' : '';
  return `<w:p>${pPrXml(node, extra)}${col}${runsXml(ctx, node)}</w:p>`;
}

/** Определения нумерации одного верхнего списка: уровни со своим форматом. */
function numberingFor(ctx: ExportCtx, list: PMNode): number {
  const levels: { kind: string; fmt: string }[] = [];
  const lnodes: PMNode[] = [];
  const scan = (l: PMNode, level: number) => {
    lnodes[level] ??= l;
    levels[level] ??= l.type.name === 'bullet_list' ? { kind: 'bullet', fmt: 'bullet' } : { kind: 'ordered', fmt: orderedFmt(l.attrs.fmt as string) };
    l.forEach((item) => item.forEach((c) => { if (c.type.name === 'bullet_list' || c.type.name === 'ordered_list') scan(c, level + 1); }));
  };
  scan(list, 0);
  const scheme = (list.attrs.scheme as Scheme | null) ?? null;
  const id = ctx.nums.length + 1;
  const bullets = ['•', '◦', '▪'];
  let lvls = '';
  let leftSum = 0;
  for (let k = 0; k < 9; k++) {
    if (scheme) {
      // Многоуровневая схема: шаблон, формат, начало и отступ каждого уровня — как задал пользователь.
      const l = scheme[Math.min(k, scheme.length - 1)];
      const ln = lnodes[k];
      const lh = (ln?.attrs.hang as number | null) ?? l.hang;
      leftSum += Math.round((((ln?.attrs.numIndent as number | null) ?? 0) + lh) * 20);
      lvls += `<w:lvl w:ilvl="${k}"><w:start w:val="${(ln?.attrs.order as number | undefined) && (ln?.attrs.order as number) !== 1 ? ln!.attrs.order : l.start}"/><w:numFmt w:val="${orderedFmt(l.fmt)}"/><w:lvlText w:val="${esc(l.text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${leftSum}" w:hanging="${Math.round(lh * 20)}"/></w:pPr></w:lvl>`;
      continue;
    }
    const l = levels[k] ?? levels[levels.length - 1] ?? { kind: 'bullet', fmt: 'bullet' };
    // Номер на numIndent от текста родителя, текст на hang правее номера (по умолчанию: маркер 18+18 pt, номер 0+36 pt).
    const ln = lnodes[k];
    const isB = l.kind === 'bullet';
    const hangPt = (ln?.attrs.hang as number | null) ?? (isB ? 18 : 36);
    leftSum += Math.round((((ln?.attrs.numIndent as number | null) ?? (isB ? 18 : 0)) + hangPt) * 20);
    const left = leftSum;
    const hanging = Math.round(hangPt * 20);
    if (l.kind === 'bullet') {
      lvls += `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${bullets[k % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="${hanging}"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:hint="default"/></w:rPr></w:lvl>`;
    } else {
      lvls += `<w:lvl w:ilvl="${k}"><w:start w:val="${(ln?.attrs.order as number | undefined) ?? 1}"/><w:numFmt w:val="${l.fmt}"/><w:lvlText w:val="%${k + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="${hanging}"/></w:pPr></w:lvl>`;
    }
  }
  ctx.nums.push({
    abstract: `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="${scheme ? 'multilevel' : 'hybridMultilevel'}"/>${lvls}</w:abstractNum>`,
    num: `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`,
  });
  return id;
}

function listXml(ctx: ExportCtx, list: PMNode, numId: number, level: number): string {
  let out = '';
  list.forEach((item) => {
    let firstPara = true;
    item.forEach((c) => {
      if (c.type.name === 'paragraph' || c.type.name === 'heading') {
        out += paragraphXml(ctx, c, firstPara ? { num: { id: numId, level } } : { indentLeft: 36 * (level + 1) });
        firstPara = false;
      } else if (c.type.name === 'bullet_list' || c.type.name === 'ordered_list') {
        out += listXml(ctx, c, numId, level + 1);
      } else if (c.type.name === 'table') {
        out += tableXml(ctx, c);
      }
    });
  });
  return out;
}

function tableXml(ctx: ExportCtx, table: PMNode, pos: Float | null = null): string {
  const map = TableMap.get(table);
  const usable = (ctx.meta.page.w - ctx.meta.page.left - ctx.meta.page.right) * 20;
  const widths: number[] = new Array(map.width).fill(0);
  // Ширины столбцов: из colwidth любой ячейки, иначе поровну.
  for (let r = 0; r < map.height; r++) {
    for (let c = 0; c < map.width; c++) {
      const pos = map.map[r * map.width + c];
      const cell = table.nodeAt(pos);
      const cw = cell?.attrs.colwidth as number[] | null;
      if (cw && !widths[c]) {
        const start = map.colCount(pos);
        widths[c] = (cw[c - start] ?? 0) * 15;
      }
    }
  }
  const known = widths.filter((w) => w > 0).reduce((a, b) => a + b, 0);
  const unknown = widths.filter((w) => !w).length;
  const fill = unknown ? Math.max(720, Math.round((usable - known) / unknown)) : 0;
  for (let c = 0; c < widths.length; c++) if (!widths[c]) widths[c] = fill || Math.round(usable / map.width);
  const total = widths.reduce((a, b) => a + b, 0);

  const borders = table.attrs.borders
    ? '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('') + '</w:tblBorders>'
    : '';
  const jcT = table.attrs.align ? `<w:jc w:val="${table.attrs.align}"/>` : '';
  const tw15 = (px: number) => Math.round(px * 15);
  // Плавающая таблица: w:tblpPr — положение от страницы, поля или абзаца и отступы от текста.
  const tblp = pos
    ? `<w:tblpPr w:leftFromText="${tw15(pos.dist[2])}" w:rightFromText="${tw15(pos.dist[3])}" w:topFromText="${tw15(pos.dist[0])}" w:bottomFromText="${tw15(pos.dist[1])}" ` +
      `w:vertAnchor="${pos.vRel === 'page' ? 'page' : pos.vRel === 'margin' ? 'margin' : 'text'}" w:horzAnchor="${pos.hRel === 'page' ? 'page' : pos.hRel === 'margin' ? 'margin' : 'text'}" ` +
      (pos.hAlign ? `w:tblpXSpec="${pos.hAlign}"` : `w:tblpX="${tw15(pos.hOff ?? 0)}"`) + ' ' + (pos.vAlign ? `w:tblpYSpec="${pos.vAlign}"` : `w:tblpY="${tw15(pos.vOff ?? 0)}"`) + '/>'
    : '';
  // Стиль из «Конструктора»: имя ENS-… (Word его не знает и берёт прямое оформление ячеек) и параметры в w:tblLook.
  const look = table.attrs.look as { style: string; header: boolean; total: boolean; banded: boolean; firstCol: boolean } | null;
  const lookXml = look ? `<w:tblStyle w:val="ENS-${esc(look.style)}"/>` : '';
  const lookFlags = look ? `<w:tblLook w:firstRow="${+look.header}" w:lastRow="${+look.total}" w:firstColumn="${+look.firstCol}" w:lastColumn="0" w:noHBand="${+!look.banded}" w:noVBand="1"/>` : '';
  const pad = table.attrs.pad as number[] | null;
  const padXml = pad ? `<w:tblCellMar><w:top w:w="${tw(pad[0])}" w:type="dxa"/><w:left w:w="${tw(pad[3])}" w:type="dxa"/><w:bottom w:w="${tw(pad[2])}" w:type="dxa"/><w:right w:w="${tw(pad[1])}" w:type="dxa"/></w:tblCellMar>` : '';
  let out = `<w:tbl><w:tblPr>${lookXml}${tblp}<w:tblW w:w="${total}" w:type="dxa"/>${jcT}${borders}<w:tblLayout w:type="${table.attrs.autofit ? 'autofit' : 'fixed'}"/>${padXml}${lookFlags}</w:tblPr><w:tblGrid>` +
    widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('') + '</w:tblGrid>';
  const edgeXml = (tag: string, e: Edge | null): string => (!e ? '' : e.s === 'none'
    ? `<w:${tag} w:val="nil"/>`
    : `<w:${tag} w:val="${e.s === 'solid' ? 'single' : e.s}" w:sz="${Math.max(2, Math.round(e.w * 8))}" w:space="0" w:color="${e.c.replace('#', '')}"/>`);
  for (let r = 0; r < map.height; r++) {
    const rowNode = table.child(r);
    const trPr = (rowNode.attrs.height ? `<w:trHeight w:val="${tw(rowNode.attrs.height as number)}" w:hRule="atLeast"/>` : '') + (rowNode.attrs.header ? '<w:tblHeader/>' : '');
    out += trPr ? `<w:tr><w:trPr>${trPr}</w:trPr>` : '<w:tr>';
    for (let c = 0; c < map.width; c++) {
      const pos = map.map[r * map.width + c];
      const rect = map.findCell(pos);
      if (rect.left !== c) continue; // середина объединённой ячейки
      const cell = table.nodeAt(pos)!;
      const span = rect.right - rect.left;
      const cont = rect.top !== r;
      const w = widths.slice(rect.left, rect.right).reduce((a, b) => a + b, 0);
      let pr = `<w:tcW w:w="${w}" w:type="dxa"/>`;
      if (span > 1) pr += `<w:gridSpan w:val="${span}"/>`;
      if (rect.bottom - rect.top > 1) pr += cont ? '<w:vMerge/>' : '<w:vMerge w:val="restart"/>';
      const cb = cell.attrs.borders as CellBorders | null;
      if (cb) pr += `<w:tcBorders>${edgeXml('top', cb.t)}${edgeXml('left', cb.l)}${edgeXml('bottom', cb.b)}${edgeXml('right', cb.r)}</w:tcBorders>`;
      if (cell.attrs.background && !cont) pr += `<w:shd w:val="clear" w:color="auto" w:fill="${(cell.attrs.background as string).replace('#', '')}"/>`;
      if (cell.attrs.dir) pr += `<w:textDirection w:val="${cell.attrs.dir}"/>`;
      if (cell.attrs.valign) pr += `<w:vAlign w:val="${cell.attrs.valign === 'middle' ? 'center' : cell.attrs.valign}"/>`;
      let inner = '';
      if (!cont) inner = blocksXml(ctx, cell);
      // Формула: первый абзац ячейки — поле { =формула } с результатом (оформление абзаца и текста сохраняется).
      if (!cont && cell.attrs.formula) {
        const pPr = /^<w:p>(<w:pPr>.*?<\/w:pPr>)?/.exec(inner)?.[1] ?? '';
        const rPr = /<w:r>(<w:rPr>.*?<\/w:rPr>)/.exec(inner)?.[1] ?? '';
        const rest = inner.replace(/^<w:p>.*?<\/w:p>/, '');
        inner = `<w:p>${pPr}<w:fldSimple w:instr=" ${esc(cell.attrs.formula as string)} "><w:r>${rPr}<w:t xml:space="preserve">${esc(cell.firstChild?.textContent ?? '')}</w:t></w:r></w:fldSimple></w:p>${rest}`;
      }
      if (!inner || !inner.endsWith('</w:p>')) inner += '<w:p/>';
      out += `<w:tc><w:tcPr>${pr}</w:tcPr>${inner}</w:tc>`;
    }
    out += '</w:tr>';
  }
  return out + '</w:tbl>';
}

function blocksXml(ctx: ExportCtx, parent: PMNode): string {
  let out = '';
  parent.forEach((n) => {
    switch (n.type.name) {
      case 'paragraph':
      case 'heading':
        out += paragraphXml(ctx, n);
        break;
      case 'bullet_list':
      case 'ordered_list':
        out += listXml(ctx, n, numberingFor(ctx, n), 0);
        break;
      case 'table':
        out += tableXml(ctx, n);
        break;
      case 'frame':
        out += frameXml(ctx, n);
        break;
      case 'biblio': {
        const rows = ctx.biblio.order.map((s, i) => `<w:p><w:pPr><w:ind w:firstLine="709"/><w:jc w:val="both"/></w:pPr><w:r><w:t xml:space="preserve">${esc(`${i + 1}. ${formatSource(s)}`)}</w:t></w:r></w:p>`);
        out += `<w:sdt><w:sdtPr><w:tag w:val="ens-biblio"/></w:sdtPr><w:sdtContent>${rows.join('') || '<w:p/>'}</w:sdtContent></w:sdt>`;
        break;
      }
      case 'toc':
        out += tocXml(ctx, n);
        break;
      default:
        break;
    }
  });
  return out;
}

/** Оглавление: поле TOC в блоке «Table of Contents» с готовыми строками (текст, точки до правого края, номер страницы). */
function tocXml(ctx: ExportCtx, node: PMNode): string {
  const levels = node.attrs.levels as number;
  const caption = node.attrs.caption as string | null;
  const entries = ctx.root ? tocEntries(ctx.root, levels, caption) : [];
  const p = ctx.meta.page;
  const right = tw(p.w - p.left - p.right);
  const begin = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${caption ? `TOC \\h \\z \\c "${esc(caption)}"` : `TOC \\o "1-${levels}" \\u`} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
  const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  const paras = entries.map((e, i) => {
    const page = ctx.root ? tocPage(ctx.root, e.pos) : undefined;
    return `<w:p><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${right}"/></w:tabs><w:spacing w:after="60"/><w:ind w:left="${(e.level - 1) * 240}"/></w:pPr>` +
      (i === 0 ? begin : '') + `<w:r><w:t xml:space="preserve">${esc(e.text)}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>${page ?? ''}</w:t></w:r>` +
      (i === entries.length - 1 ? end : '') + '</w:p>';
  });
  const body = paras.length ? paras.join('') : `<w:p>${begin}<w:r><w:t>Нет элементов оглавления.</w:t></w:r>${end}</w:p>`;
  return `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>${body}</w:sdtContent></w:sdt>`;
}

function stylesXml(meta: DocMeta): string {
  const d = meta.defaults;
  const f = esc(d.font);
  // Стили заголовков: свои из документа (читались из Word или Р7), иначе наше умолчание.
  const heading = (n: number, size: number) => {
    const h = meta.headingStyles?.[n];
    const fnt = h?.font ? `<w:rFonts w:ascii="${esc(h.font)}" w:hAnsi="${esc(h.font)}" w:cs="${esc(h.font)}"/>` : '';
    const bold = h ? h.bold : true;
    const sz = h ? h.size : size;
    const before = h ? h.before : n === 1 ? 12 : 10;
    const after = h ? h.after : 6;
    return `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
      `<w:pPr><w:keepNext/><w:spacing w:before="${tw(before)}" w:after="${tw(after)}"/><w:outlineLvl w:val="${n - 1}"/></w:pPr>` +
      `<w:rPr>${fnt}${bold ? '<w:b/><w:bCs/>' : ''}${h?.italic ? '<w:i/><w:iCs/>' : ''}${h?.color ? `<w:color w:val="${h.color.replace('#', '').toUpperCase()}"/>` : ''}<w:sz w:val="${Math.round(sz * 2)}"/><w:szCs w:val="${Math.round(sz * 2)}"/></w:rPr></w:style>`;
  };
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:styles xmlns:w="${NS.w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>` +
    `<w:sz w:val="${Math.round(d.size * 2)}"/><w:szCs w:val="${Math.round(d.size * 2)}"/><w:lang w:val="ru-RU" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="${tw(d.after)}" w:line="${Math.round(d.line * 240)}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>' +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>' +
    heading(1, 18) + heading(2, 16) + heading(3, 14) + heading(4, 13) + heading(5, 12) + heading(6, 12) + heading(7, 12) + heading(8, 12) + heading(9, 12) +
    '</w:styles>';
}

export function exportDocx(doc: PMNode, meta: DocMeta, title = '', history = '', /** Писать .docm: с макросами файла. */ docm = false): Uint8Array {
  const ctx: ExportCtx = { meta, rels: [], media: [], charts: [], nums: [], nextRel: 10, docIds: { n: 1 }, linkIds: new Map(), biblio: numbering(doc), seq: new Map(), bookmarkId: { n: 0 }, root: doc, notes: { foot: [], end: [] }, cmt: collectComments(doc), xrefs: new Map() };
  doc.descendants((n, pos) => { if (n.type === schema.nodes.xref) ctx.xrefs.set(n, xrefText(doc, n, pos) ?? ''); return true; });
  exportRevId = 0;
  // Разделы: куски документа между узлами section_break; каждый (кроме последнего) закрывается абзацем с w:sectPr.
  const chunks: PMNode[][] = [[]];
  const pagesOf: PageSetup[] = [meta.page];
  const contOf = [false];
  doc.forEach((node) => {
    if (node.type === schema.nodes.section_break) { chunks.push([]); contOf.push(!!node.attrs.cont); pagesOf.push((node.attrs.page as PageSetup | null) ?? pagesOf[pagesOf.length - 1]); } else chunks[chunks.length - 1].push(node);
  });
  const chunkXml = chunks.map((blocks) => {
    const inner = blocksXml(ctx, schema.nodes.doc.create(null, blocks.length ? blocks : [schema.nodes.paragraph.create()]));
    return inner;
  });
  const lastChunk = chunkXml.length - 1;
  if (chunkXml[lastChunk].endsWith('</w:tbl>')) chunkXml[lastChunk] += '<w:p/>';
  const hf = meta.hf ?? emptyHf();
  // Колонтитулы — отдельные части docx со своими связями (рисунки, ссылки).
  const parts: { path: string; tag: string; xml: string; rels: ExportCtx['rels']; kind: 'header' | 'footer' | 'footnotes' | 'endnotes' | 'comments' | 'commentsExtended' }[] = [];
  const wmText = meta.watermark?.trim() || '';
  const emptyHfDoc = (): HfDoc => schema.nodes.doc.create(null, [schema.nodes.paragraph.create()]).toJSON() as HfDoc;
  const hfRef = (json: HfDoc, kind: 'header' | 'footer', type: 'default' | 'first'): string => {
    // Подложка живёт в верхнем колонтитуле: если его нет, создаём пустой.
    if (!json && kind === 'header' && wmText) json = emptyHfDoc();
    if (!json) return '';
    const node = schema.nodeFromJSON(json);
    const sub: ExportCtx = { ...ctx, rels: [], linkIds: new Map(), nextRel: 1, seq: new Map() };
    let inner = blocksXml(sub, node);
    if (!inner.endsWith('</w:p>')) inner += '<w:p/>';
    if (kind === 'header' && wmText) inner = watermarkXml(wmText, parts.length + 1) + inner;
    const tag = kind === 'header' ? 'hdr' : 'ftr';
    const n = parts.filter((x) => x.kind === kind).length + 1;
    const path = `word/${kind}${n}.xml`;
    parts.push({
      path, tag, kind, rels: sub.rels,
      xml: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        `<w:${tag} xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" ' +
        'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word">' +
        `${inner}</w:${tag}>`,
    });
    const id = relId(ctx, `${REL_BASE}/${kind}`, `${kind}${n}.xml`);
    return `<w:${kind}Reference w:type="${type}" r:id="${id}"/>`;
  };
  const refs = hfRef(hf.header, 'header', 'default') + hfRef(hf.footer, 'footer', 'default') +
    (hf.differentFirst ? hfRef(hf.firstHeader, 'header', 'first') + hfRef(hf.firstFooter, 'footer', 'first') : '');
  const sectOf = (p: PageSetup, first: boolean, cont = false): string => `<w:sectPr>${first ? refs : ''}<w:type w:val="${cont ? 'continuous' : 'nextPage'}"/><w:pgSz w:w="${tw(p.w)}" w:h="${tw(p.h)}"${p.w > p.h ? ' w:orient="landscape"' : ''}/>` +
    `<w:pgMar w:top="${tw(p.top)}" w:right="${tw(p.right)}" w:bottom="${tw(p.bottom)}" w:left="${tw(p.left)}" w:header="${tw(hf.headerDist)}" w:footer="${tw(hf.footerDist)}" w:gutter="0"/>` +
    colsXml(p) +
    `${first && hf.differentFirst ? '<w:titlePg/>' : ''}</w:sectPr>`;
  // Колонтитулы описаны в первом разделе, остальные их наследуют (так делает и Word).
  const body = chunkXml.map((x, i) => (i < lastChunk ? `${x}<w:p><w:pPr>${sectOf(pagesOf[i], i === 0, contOf[i])}</w:pPr></w:p>` : x)).join('');
  const sect = sectOf(pagesOf[lastChunk], lastChunk === 0, contOf[lastChunk]);
  const docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:document xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
    `<w:body>${body}${sect}</w:body></w:document>`;

  const sources = (doc.attrs.sources as Source[] | undefined) ?? [];
  const sourcesJson = sources.length ? JSON.stringify(sources) : '';
  const cp = commentsParts(ctx);
  if (cp) {
    parts.push({ path: 'word/comments.xml', tag: 'comments', kind: 'comments', rels: [], xml: cp.comments });
    parts.push({ path: 'word/commentsExtended.xml', tag: 'commentsEx', kind: 'commentsExtended', rels: [], xml: cp.ext });
    relId(ctx, `${REL_BASE}/comments`, 'comments.xml');
    relId(ctx, 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', 'commentsExtended.xml');
  }
  // Сноски: свои части с разделителями Word и текстами (абзацы — как в основном тексте, со своими связями).
  for (const end of [false, true]) {
    const list = ctx.notes[end ? 'end' : 'foot'];
    if (!list.length) continue;
    const kind = end ? 'endnotes' : 'footnotes', tag = end ? 'endnote' : 'footnote', ref = end ? 'endnoteRef' : 'footnoteRef';
    const sub: ExportCtx = { ...ctx, rels: [], linkIds: new Map(), nextRel: 1, notes: { foot: [], end: [] } };
    const notes = list.map((n, i) => {
      let inner = '';
      try { inner = blocksXml(sub, schema.nodes.doc.create(null, (n.attrs.content as Record<string, unknown>[]).map((j) => schema.nodeFromJSON(j)))); } catch { inner = ''; }
      const mark = `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:${ref}/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>`;
      // Номер сноски — в начало первого абзаца.
      inner = inner.startsWith('<w:p>') || inner.startsWith('<w:p ')
        ? inner.replace(/^(<w:p\b[^>]*>(?:<w:pPr>.*?<\/w:pPr>)?)/, `$1${mark}`)
        : `<w:p>${mark}</w:p>${inner}`;
      return `<w:${tag} w:id="${i + 1}">${inner}</w:${tag}>`;
    }).join('');
    parts.push({
      path: `word/${kind}.xml`, tag: kind, kind, rels: sub.rels,
      xml: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        `<w:${kind} xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
        `<w:${tag} w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:${tag}>` +
        `<w:${tag} w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:${tag}>` +
        `${notes}</w:${kind}>`,
    });
    relId(ctx, `${REL_BASE}/${kind}`, `${kind}.xml`);
  }

  const base = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const fixed = [
    { id: 'rId1', type: `${base}/styles`, target: 'styles.xml', external: false },
    { id: 'rId2', type: `${base}/settings`, target: 'settings.xml', external: false },
    ...(ctx.nums.length ? [{ id: 'rId3', type: `${base}/numbering`, target: 'numbering.xml', external: false }] : []),
    ...(history ? [{ id: 'rId4', type: `${base}/customXml`, target: '../customXml/item1.xml', external: false }] : []),
    ...(sourcesJson ? [{ id: 'rId5', type: `${base}/customXml`, target: '../customXml/item2.xml', external: false }] : []),
    ...(docm && meta.macros ? [{ id: 'rId6', type: VBA_REL, target: 'vbaProject.bin', external: false }] : []),
  ];
  const relsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    [...fixed, ...ctx.rels].map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('') + '</Relationships>';

  const exts = new Set(ctx.media.map((m) => m.ext));
  const ctypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    [...exts].map((e) => `<Default Extension="${e}" ContentType="${MIME[e] ?? 'application/octet-stream'}"/>`).join('') +
    `<Override PartName="/word/document.xml" ContentType="${docm ? MAIN_DOCM : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'}"/>` +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
    (history ? '<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>' : '') +
    (sourcesJson ? '<Override PartName="/customXml/itemProps2.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>' : '') +
    parts.map((x) => `<Override PartName="/${x.path}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${x.kind}+xml"/>`).join('') +
    (ctx.nums.length ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : '') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files: Zippable = {
    '[Content_Types].xml': strToU8(ctypes),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${base}/officeDocument" Target="word/document.xml"/>` +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      `<Relationship Id="rId3" Type="${base}/extended-properties" Target="docProps/app.xml"/></Relationships>`),
    'word/document.xml': strToU8(docXml),
    'word/_rels/document.xml.rels': strToU8(relsXml),
    'word/styles.xml': strToU8(stylesXml(meta)),
    'word/settings.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="${NS.w}">${meta.trackChanges ? '<w:trackRevisions/>' : ''}${meta.hyphenate ? '<w:autoHyphenation/>' : ''}<w:defaultTabStop w:val="${tw(meta.tabStep ?? 36)}"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`),
    'docProps/core.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(title)}</dc:title><dc:creator>ENS-Text</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`),
    'docProps/app.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>ENS-Text</Application></Properties>'),
  };
  if (ctx.nums.length) {
    files['word/numbering.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${NS.w}">${ctx.nums.map((n) => n.abstract).join('')}${ctx.nums.map((n) => n.num).join('')}</w:numbering>`);
  }
  if (history) {
    files['customXml/item1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ens:history xmlns:ens="${HISTORY_NS}">${history}</ens:history>`);
    files['customXml/itemProps1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ds:datastoreItem ds:itemID="{3B2A4B7E-5C1D-4E8F-9A10-0E15F1CE0001}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${HISTORY_NS}"/></ds:schemaRefs></ds:datastoreItem>`);
    files['customXml/_rels/item1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${base}/customXmlProps" Target="itemProps1.xml"/></Relationships>`);
  }
  if (sourcesJson) {
    files['customXml/item2.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ens:sources xmlns:ens="${SOURCES_NS}">${esc(sourcesJson)}</ens:sources>`);
    files['customXml/itemProps2.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ds:datastoreItem ds:itemID="{3B2A4B7E-5C1D-4E8F-9A10-0E15F1CE0002}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${SOURCES_NS}"/></ds:schemaRefs></ds:datastoreItem>`);
    files['customXml/_rels/item2.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${base}/customXmlProps" Target="itemProps2.xml"/></Relationships>`);
  }
  for (const x of parts) {
    files[x.path] = strToU8(x.xml);
    if (x.rels.length) {
      files[`word/_rels/${x.path.split('/').pop()}.rels`] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        x.rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('') + '</Relationships>');
    }
  }
  for (const m of ctx.media) files[`word/media/${m.name}`] = [m.bytes, { level: 0 }];
  let overrides = ctx.charts.map((c, i) => writeChart(c, i + 1, files)).join('');
  if (docm && meta.macros) overrides += writeMacroPackage(meta.macros, files);
  if (overrides) files['[Content_Types].xml'] = strToU8(ctypes.replace('</Types>', `${overrides}</Types>`));
  return zipSync(files, { level: 6 });
}
