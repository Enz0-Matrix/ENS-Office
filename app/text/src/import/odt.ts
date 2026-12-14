// SPDX-License-Identifier: AGPL-3.0-or-later
// Собственный разбор OpenDocument Text (.odt), ADR-036, шаг 2. zip читает `zipscan.ts` (fflate), XML — DOMParser.
// Переносится: абзацы и заголовки с оформлением, текст (жирный, курсив, подчёркнутый, зачёркнутый, индексы, шрифт, размер,
// цвет, фон), ссылки, списки (маркеры, нумерация, вложенность), таблицы (объединение ячеек, ширины, заливка, границы),
// картинки (в строке текста), сноски, поля страницы и колонтитулы, разрывы страниц. Что не перенесено, считается и
// возвращается списком (`lossy`): ничего не теряется молча.

import { strFromU8 } from 'fflate';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { schema } from '../schema';
import { newMeta, type DocMeta, type HfDoc, type PageSetup } from '../docx';
import { findPart, scanZip, type ZipPart } from './zipscan';

const NS = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  xlink: 'http://www.w3.org/1999/xlink',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
};

interface Props {
  align?: string; ml?: number; mt?: number; mb?: number; indent?: number; line?: number; breakBefore?: boolean;
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; fx?: string; color?: string; bg?: string; font?: string; size?: number; pos?: 'sup' | 'sub';
  cellBg?: string; border?: boolean; colW?: number; valign?: string; tableAlign?: string;
  /** Рамка (draw:frame): от чего отсчитывается положение, обтекание, поверх или под текстом. */
  hrel?: string; vrel?: string; hpos?: string; vpos?: string; wrap?: string; behind?: boolean;
}
interface St { name: string; family: string; parent?: string; props: Props; list?: string; master?: string }
interface ListLevel { ordered: boolean; fmt: string; start: number }

const pt = (v: string | null | undefined): number | undefined => {
  if (!v) return undefined;
  const m = /^(-?[\d.]+)\s*(cm|mm|in|pt|px|pc|%)?$/.exec(v.trim());
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  switch (m[2]) { case 'cm': return n * 28.3465; case 'mm': return n * 2.83465; case 'in': return n * 72; case 'px': return n * 0.75; case 'pc': return n * 12; case '%': return undefined; default: return n; }
};
const px = (v: string | null | undefined): number | undefined => { const p = pt(v); return p === undefined ? undefined : Math.round((p * 4) / 3); };
const color = (v: string | null | undefined): string | undefined => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);

const FMT: Record<string, string> = { '1': 'decimal', a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman' };
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

export interface OdtResult { doc: PMNode; meta: DocMeta; lossy: string[] }

class Importer {
  styles = new Map<string, St>();
  listStyles = new Map<string, ListLevel[]>();
  fonts = new Map<string, string>();
  loss = new Map<string, number>();
  defaults: Props = {};
  baseText: Props = {};
  masters = new Set<string>();
  /** Абзацы, с которых начинается другой стиль страницы (master-page-name): из них получаются разделы. */
  masterOf = new Map<PMNode, string>();
  constructor(private zip: Uint8Array, private parts: ZipPart[]) {}

  lose(what: string, n = 1): void { this.loss.set(what, (this.loss.get(what) ?? 0) + n); }

  // ---- стили ----
  readStyles(root: Element): void {
    for (const f of Array.from(root.getElementsByTagNameNS(NS.style, 'font-face'))) {
      const n = f.getAttributeNS(NS.style, 'name'), fam = f.getAttributeNS(NS.svg, 'font-family');
      if (n && fam) this.fonts.set(n, fam.replace(/^'|'$/g, '').replace(/^"|"$/g, ''));
    }
    for (const s of Array.from(root.getElementsByTagNameNS(NS.style, 'style'))) {
      const name = s.getAttributeNS(NS.style, 'name'), family = s.getAttributeNS(NS.style, 'family');
      if (!name || !family) continue;
      this.styles.set(`${family}:${name}`, { name, family, parent: s.getAttributeNS(NS.style, 'parent-style-name') ?? undefined, props: this.props(s), list: s.getAttributeNS(NS.style, 'list-style-name') ?? undefined, master: s.getAttributeNS(NS.style, 'master-page-name') ?? undefined });
    }
    const def = Array.from(root.getElementsByTagNameNS(NS.style, 'default-style')).find((d) => d.getAttributeNS(NS.style, 'family') === 'paragraph');
    if (def) this.defaults = this.props(def);
    for (const l of Array.from(root.getElementsByTagNameNS(NS.text, 'list-style'))) {
      const name = l.getAttributeNS(NS.style, 'name');
      if (!name) continue;
      const levels: ListLevel[] = [];
      for (const lv of Array.from(l.children)) {
        const i = Number(lv.getAttributeNS(NS.text, 'level') ?? levels.length + 1) - 1;
        if (lv.localName === 'list-level-style-number') levels[i] = { ordered: true, fmt: FMT[lv.getAttributeNS(NS.style, 'num-format') ?? '1'] ?? 'decimal', start: Number(lv.getAttributeNS(NS.text, 'start-value') ?? 1) || 1 };
        else if (lv.localName === 'list-level-style-bullet' || lv.localName === 'list-level-style-image') levels[i] = { ordered: false, fmt: 'bullet', start: 1 };
      }
      this.listStyles.set(name, levels);
    }
  }

  props(el: Element): Props {
    const p: Props = {};
    const get = (tag: string) => Array.from(el.children).find((c) => c.localName === tag && c.namespaceURI === NS.style);
    const pp = get('paragraph-properties'), tp = get('text-properties'), cp = get('table-cell-properties'), colp = get('table-column-properties');
    if (pp) {
      const a = pp.getAttributeNS(NS.fo, 'text-align');
      p.align = a === 'center' ? 'center' : a === 'end' || a === 'right' ? 'right' : a === 'justify' ? 'justify' : a === 'start' || a === 'left' ? 'left' : undefined;
      p.ml = pt(pp.getAttributeNS(NS.fo, 'margin-left')); p.mt = pt(pp.getAttributeNS(NS.fo, 'margin-top')); p.mb = pt(pp.getAttributeNS(NS.fo, 'margin-bottom'));
      p.indent = pt(pp.getAttributeNS(NS.fo, 'text-indent'));
      const lh = pp.getAttributeNS(NS.fo, 'line-height');
      if (lh?.endsWith('%')) p.line = parseFloat(lh) / 100;
      p.breakBefore = pp.getAttributeNS(NS.fo, 'break-before') === 'page' ? true : undefined;
    }
    if (tp) {
      const w = tp.getAttributeNS(NS.fo, 'font-weight'), st = tp.getAttributeNS(NS.fo, 'font-style');
      if (w) p.bold = w === 'bold' || Number(w) >= 600;
      if (st) p.italic = st === 'italic' || st === 'oblique';
      const u = tp.getAttributeNS(NS.style, 'text-underline-style');
      if (u) p.underline = u !== 'none';
      const s = tp.getAttributeNS(NS.style, 'text-line-through-style');
      if (s) p.strike = s !== 'none';
      const fxs: string[] = [];
      if (tp.getAttributeNS(NS.fo, 'text-transform') === 'uppercase') fxs.push('caps');
      if (tp.getAttributeNS(NS.fo, 'font-variant') === 'small-caps') fxs.push('smallcaps');
      const tsh = tp.getAttributeNS(NS.fo, 'text-shadow');
      if (tsh && tsh !== 'none') fxs.push('shadow');
      if (tp.getAttributeNS(NS.style, 'text-outline') === 'true') fxs.push('outline');
      const rel = tp.getAttributeNS(NS.style, 'font-relief');
      if (rel === 'embossed') fxs.push('emboss');
      else if (rel === 'engraved') fxs.push('imprint');
      if (fxs.length) p.fx = fxs.join(' ');
      p.color = color(tp.getAttributeNS(NS.fo, 'color'));
      const bg = tp.getAttributeNS(NS.fo, 'background-color');
      if (bg && bg !== 'transparent') p.bg = color(bg);
      const fn = tp.getAttributeNS(NS.style, 'font-name') ?? tp.getAttributeNS(NS.fo, 'font-family');
      if (fn) p.font = this.fonts.get(fn) ?? fn.replace(/^'|'$/g, '');
      p.size = pt(tp.getAttributeNS(NS.fo, 'font-size'));
      const pos = tp.getAttributeNS(NS.style, 'text-position');
      if (pos) p.pos = /^super|^\d/.test(pos) && !/^-/.test(pos) && !/^sub/.test(pos) ? (parseFloat(pos) === 0 ? undefined : 'sup') : /^sub|^-/.test(pos) ? 'sub' : undefined;
    }
    if (cp) {
      const bg = cp.getAttributeNS(NS.fo, 'background-color');
      if (bg && bg !== 'transparent') p.cellBg = color(bg);
      const b = cp.getAttributeNS(NS.fo, 'border') ?? cp.getAttributeNS(NS.fo, 'border-top');
      p.border = !!b && b !== 'none';
      p.valign = cp.getAttributeNS(NS.style, 'vertical-align') ?? undefined;
    }
    const gp = get('graphic-properties');
    if (gp) {
      p.hrel = gp.getAttributeNS(NS.style, 'horizontal-rel') ?? undefined; p.vrel = gp.getAttributeNS(NS.style, 'vertical-rel') ?? undefined;
      p.hpos = gp.getAttributeNS(NS.style, 'horizontal-pos') ?? undefined; p.vpos = gp.getAttributeNS(NS.style, 'vertical-pos') ?? undefined;
      p.wrap = gp.getAttributeNS(NS.style, 'wrap') ?? undefined;
      p.behind = gp.getAttributeNS(NS.style, 'run-through') === 'background';
    }
    const tbp = get('table-properties');
    if (tbp) { const ta = tbp.getAttributeNS(NS.table, 'align'); if (ta === 'center' || ta === 'right') p.tableAlign = ta; }
    if (colp) p.colW = pt(colp.getAttributeNS(NS.style, 'column-width'));
    return p;
  }

  /** Свойства стиля с учётом цепочки родителей. */
  resolve(family: string, name: string | null | undefined): Props {
    const chain: Props[] = [];
    let n = name ?? undefined;
    for (let k = 0; n && k < 12; k++) {
      const s = this.styles.get(`${family}:${n}`);
      if (!s) break;
      chain.unshift(s.props);
      n = s.parent;
    }
    const out: Props = {};
    for (const c of chain) for (const [k, v] of Object.entries(c)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
    return out;
  }

  styleList(name: string | null | undefined): string | undefined {
    let n = name ?? undefined;
    for (let k = 0; n && k < 12; k++) {
      const s = this.styles.get(`paragraph:${n}`);
      if (!s) return undefined;
      if (s.list) return s.list;
      n = s.parent;
    }
    return undefined;
  }

  // ---- разметка текста ----
  marksOf(base: Props, own: Props, heading: boolean): Mark[] {
    const m: Mark[] = [];
    const bold = own.bold ?? (heading ? undefined : base.bold);
    if (bold && !(heading && !own.bold)) m.push(schema.marks.strong.create());
    if (own.italic ?? base.italic) m.push(schema.marks.em.create());
    if (own.underline ?? base.underline) m.push(schema.marks.underline.create());
    if (own.strike ?? base.strike) m.push(schema.marks.strike.create());
    const pos = own.pos ?? base.pos;
    if (pos === 'sup') m.push(schema.marks.sup.create());
    if (pos === 'sub') m.push(schema.marks.sub.create());
    const font = own.font ?? base.font, size = own.size ?? base.size, col = own.color ?? base.color, bg = own.bg ?? base.bg;
    const d = this.baseText;
    const attrs = {
      font: font && font !== d.font ? font : null,
      size: size && Math.abs(size - (d.size ?? 12)) > 0.01 ? Math.round(size * 2) / 2 : null,
      color: col && col !== '#000000' && col !== d.color ? col : null,
      bg: bg ?? null,
      fx: own.fx ?? base.fx ?? null,
    };
    if (attrs.font || attrs.size || attrs.color || attrs.bg || attrs.fx) m.push(schema.marks.textStyle.create(attrs));
    return m;
  }

  inline(el: Element, base: Props, marks: Mark[], out: PMNode[], heading: boolean, st: { start: boolean }): void {
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 3) {
        let t = (n.textContent ?? '').replace(/[ \t\r\n]+/g, ' ');
        if (st.start) t = t.replace(/^ /, '');
        if (!t) continue;
        out.push(schema.text(t, marks));
        st.start = false;
        continue;
      }
      if (n.nodeType !== 1) continue;
      const e = n as Element;
      if (e.namespaceURI === NS.text) {
        switch (e.localName) {
          case 's': { const c = Number(e.getAttributeNS(NS.text, 'c') ?? 1) || 1; out.push(schema.text(' '.repeat(c), marks)); st.start = false; break; }
          case 'tab': out.push(schema.text('\t', marks)); st.start = false; break;
          case 'line-break': out.push(schema.nodes.hard_break.create(null, null, marks)); st.start = true; break;
          case 'span': {
            const own = this.resolve('text', e.getAttributeNS(NS.text, 'style-name'));
            this.inline(e, base, this.mergeMarks(marks, this.marksOf(base, own, heading), base, heading), out, heading, st);
            break;
          }
          case 'a': {
            const href = e.getAttributeNS(NS.xlink, 'href') ?? '';
            const own = this.resolve('text', e.getAttributeNS(NS.text, 'style-name'));
            const mk = href && !href.startsWith('#') ? [schema.marks.link.create({ href })] : [];
            this.inline(e, base, this.mergeMarks(marks, [...this.marksOf(base, own, heading), ...mk], base, heading), out, heading, st);
            break;
          }
          case 'page-number': out.push(schema.nodes.field.create({ kind: 'page' })); st.start = false; break;
          case 'page-count': out.push(schema.nodes.field.create({ kind: 'pages' })); st.start = false; break;
          case 'note': this.note(e, out, marks); st.start = false; break;
          case 'bookmark': case 'bookmark-start': { const nm = e.getAttributeNS(NS.text, 'name'); if (nm) out.push(schema.nodes.bookmark.create({ name: nm })); break; }
          case 'bookmark-end': case 'soft-page-break': case 'reference-mark': case 'reference-mark-start': case 'reference-mark-end': break;
          case 'annotation': this.lose('примечания (комментарии)'); break;
          case 'annotation-end': break;
          case 'tracked-changes': break;
          case 'change': case 'change-start': case 'change-end': this.lose('отметки исправлений (текст взят в итоговом виде)'); break;
          default: this.inline(e, base, marks, out, heading, st); // поля, метки, спец. символы: берём их текст
        }
      } else if (e.namespaceURI === NS.draw) {
        this.frame(e, out);
        st.start = false;
      } else if (e.namespaceURI === NS.office && e.localName === 'annotation') {
        this.lose('примечания (комментарии)');
      }
    }
  }

  mergeMarks(base: readonly Mark[], add: readonly Mark[], _b: Props, _h: boolean): Mark[] {
    let r: readonly Mark[] = base;
    for (const m of add) r = m.addToSet(r);
    return [...r];
  }

  note(e: Element, out: PMNode[], marks: Mark[]): void {
    const end = e.getAttributeNS(NS.text, 'note-class') === 'endnote';
    const body = Array.from(e.children).find((c) => c.localName === 'note-body');
    const blocks = body ? this.blocks(body) : [];
    out.push(schema.nodes.footnote.create({ content: blocks.map((b) => b.toJSON() as Record<string, unknown>), end }, null, marks.filter((m) => m.type !== schema.marks.sup)));
  }

  /** Положение рамки или картинки: привязка к странице, полю, колонке или абзацу и смещение (svg:x, svg:y); `as-char` — в строке. */
  floatOf(e: Element): Record<string, unknown> | null {
    const anchor = e.getAttributeNS(NS.text, 'anchor-type');
    if (!anchor || anchor === 'as-char') return null;
    const gp = this.resolve('graphic', e.getAttributeNS(NS.draw, 'style-name'));
    const x = px(e.getAttributeNS(NS.svg, 'x')), y = px(e.getAttributeNS(NS.svg, 'y'));
    const onPage = anchor === 'page';
    const hRel = gp.hrel === 'page' || gp.hrel === 'page-start-margin' || gp.hrel === 'page-end-margin' ? 'page' : gp.hrel === 'page-content' ? 'margin' : gp.hrel ? 'column' : onPage ? 'page' : 'column';
    const vRel = gp.vrel === 'page' ? 'page' : gp.vrel === 'page-content' ? 'margin' : gp.vrel === 'line' || gp.vrel === 'baseline' ? 'line' : gp.vrel ? 'paragraph' : onPage ? 'page' : 'paragraph';
    const wrapped = !!gp.wrap && gp.wrap !== 'none' && gp.wrap !== 'run-through';
    const hAlign = gp.hpos === 'center' ? 'center' : gp.hpos === 'right' ? 'right' : gp.hpos === 'left' ? 'left' : null;
    const vAlign = gp.vpos === 'middle' ? 'center' : gp.vpos === 'bottom' ? 'bottom' : gp.vpos === 'top' ? 'top' : null;
    return { mode: wrapped ? 'wrap' : gp.behind ? 'behind' : 'front', ...(wrapped ? { side: gp.wrap === 'right' ? 'right' : 'left' } : {}), hRel, hOff: hAlign ? null : x ?? 0, hAlign, vRel, vOff: vAlign ? null : y ?? 0, vAlign, dist: [0, 0, 12, 12] };
  }

  frame(e: Element, out: PMNode[]): void {
    if (e.localName !== 'frame') { this.lose('рисованные объекты и фигуры'); return; }
    const img = Array.from(e.children).find((c) => c.localName === 'image' && c.namespaceURI === NS.draw);
    const anchor = e.getAttributeNS(NS.text, 'anchor-type');
    if (img) {
      const href = img.getAttributeNS(NS.xlink, 'href') ?? '';
      const ext = (/\.([a-z0-9]+)$/i.exec(href)?.[1] ?? '').toLowerCase();
      const data = href && !/^[a-z]+:/i.test(href) ? findPart(this.zip, this.parts, href) : null;
      if (!data || !MIME[ext]) { this.lose(`картинки, которые не удалось встроить (${ext ? `.${ext}` : 'без файла'})`); return; }
      let bin = '';
      for (let i = 0; i < data.length; i += 8192) bin += String.fromCharCode(...data.subarray(i, i + 8192));
      const alt = Array.from(e.children).find((c) => c.localName === 'desc' || c.localName === 'title')?.textContent ?? '';
      out.push(schema.nodes.image.create({ src: `data:${MIME[ext]};base64,${btoa(bin)}`, alt, width: px(e.getAttributeNS(NS.svg, 'width')) ?? null, height: px(e.getAttributeNS(NS.svg, 'height')) ?? null, float: this.floatOf(e) }));
      return;
    }
    const box = Array.from(e.children).find((c) => c.localName === 'text-box');
    if (box) {
      const inner = this.blocks(box);
      if (!inner.length) return;
      // Надпись (и таблица в рамке, как у Р7): плавающая рамка; ставится перед абзацем-носителем.
      const asTable = inner.length === 1 && inner[0].type === schema.nodes.table;
      const w = px(e.getAttributeNS(NS.svg, 'width')), h = px(e.getAttributeNS(NS.svg, 'height')) ?? px(box.getAttributeNS(NS.fo, 'min-height'));
      const float = this.floatOf(e) ?? { mode: 'front', hRel: 'column', hOff: 0, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 12, 12] };
      this.floating.push(schema.nodes.frame.create({ float, width: asTable ? null : w ?? null, height: asTable ? null : h ?? null, border: null, fill: null, pad: asTable ? [0, 0, 0, 0] : null, kind: asTable ? 'table' : 'textbox' }, inner));
      return;
    }
    this.lose('вложенные объекты (диаграммы, формулы, внедрённые документы)');
  }

  // ---- блоки ----
  paraNode(e: Element, tag: 'p' | 'h'): PMNode {
    const sname = e.getAttributeNS(NS.text, 'style-name');
    const p = this.resolve('paragraph', sname);
    const heading = tag === 'h';
    const attrs: Record<string, unknown> = {
      align: p.align && p.align !== 'left' ? p.align : null,
      indent: p.ml ? Math.round(p.ml * 10) / 10 : null,
      first: p.indent ? Math.round(p.indent * 10) / 10 : null,
      // 0 и одинарный интервал нельзя терять: умолчание документа может быть другим (у Р7 отступ после 8 pt и множитель 1,08).
      before: p.mt != null ? Math.round(p.mt * 10) / 10 : null,
      after: p.mb != null ? Math.round(p.mb * 10) / 10 : null,
      line: p.line ? Math.round(p.line * 100) / 100 : null,
      pageBreakBefore: !!p.breakBefore,
    };
    const st = this.styles.get(`paragraph:${sname}`);
    if (st?.master) this.masters.add(st.master);
    const out: PMNode[] = [];
    this.inline(e, p, [], out, heading, { start: true });
    let made: PMNode;
    if (heading) {
      const lvl = Number(e.getAttributeNS(NS.text, 'outline-level') ?? 1) || 1;
      made = schema.nodes.heading.create({ ...attrs, level: Math.max(1, Math.min(6, lvl)) }, out);
    } else made = schema.nodes.paragraph.create(attrs, out);
    if (st?.master) this.masterOf.set(made, st.master);
    return made;
  }

  list(e: Element, styleName: string | null, depth: number): PMNode | null {
    const sname = e.getAttributeNS(NS.text, 'style-name') ?? styleName;
    const lv = (sname ? this.listStyles.get(sname) : undefined)?.[depth] ?? { ordered: false, fmt: 'bullet', start: 1 };
    const items: PMNode[] = [];
    for (const it of Array.from(e.children)) {
      if (it.namespaceURI !== NS.text || (it.localName !== 'list-item' && it.localName !== 'list-header')) continue;
      const kids: PMNode[] = [];
      for (const c of Array.from(it.children)) {
        if (c.namespaceURI === NS.text && c.localName === 'list') { const l = this.list(c, sname, depth + 1); if (l) kids.push(l); }
        else kids.push(...this.block(c, sname, depth));
      }
      if (!kids.length || kids[0].type !== schema.nodes.paragraph) kids.unshift(schema.nodes.paragraph.create());
      items.push(schema.nodes.list_item.create(null, kids));
    }
    if (!items.length) return null;
    return lv.ordered ? schema.nodes.ordered_list.create({ order: lv.start, fmt: lv.fmt }, items) : schema.nodes.bullet_list.create(null, items);
  }

  table(e: Element): PMNode | null {
    const cols: number[] = [];
    const rows: PMNode[] = [];
    let anyBorder = false;
    const readRows = (container: Element, header: boolean) => {
      for (const r of Array.from(container.children)) {
        if (r.namespaceURI !== NS.table) continue;
        if (r.localName === 'table-header-rows') { readRows(r, true); continue; }
        if (r.localName === 'table-row-group') { readRows(r, header); continue; }
        if (r.localName !== 'table-row') continue;
        const cells: PMNode[] = [];
        let col = 0;
        for (const c of Array.from(r.children)) {
          if (c.namespaceURI !== NS.table) continue;
          const rep = Number(c.getAttributeNS(NS.table, 'number-columns-repeated') ?? 1) || 1;
          if (c.localName === 'covered-table-cell') { col += rep; continue; }
          if (c.localName !== 'table-cell') continue;
          const span = Number(c.getAttributeNS(NS.table, 'number-columns-spanned') ?? 1) || 1;
          const rspan = Number(c.getAttributeNS(NS.table, 'number-rows-spanned') ?? 1) || 1;
          const cs = this.resolve('table-cell', c.getAttributeNS(NS.table, 'style-name'));
          if (cs.border) anyBorder = true;
          const kids = this.blocks(c);
          const widths = cols.slice(col, col + span);
          for (let k = 0; k < Math.min(rep, 50); k++) {
            cells.push(schema.nodes.table_cell.create({ colspan: span, rowspan: rspan, colwidth: widths.length === span && widths.every((w) => w > 0) ? widths.map((w) => Math.round((w * 4) / 3)) : null, background: cs.cellBg ?? null, valign: cs.valign === 'middle' ? 'middle' : cs.valign === 'bottom' ? 'bottom' : null }, kids.length ? kids : [schema.nodes.paragraph.create()]));
          }
          col += span * rep;
        }
        if (cells.length) rows.push(schema.nodes.table_row.create({ header }, cells));
      }
    };
    for (const c of Array.from(e.children)) {
      if (c.namespaceURI === NS.table && c.localName === 'table-column') {
        const w = this.resolve('table-column', c.getAttributeNS(NS.table, 'style-name')).colW ?? 0;
        const rep = Number(c.getAttributeNS(NS.table, 'number-columns-repeated') ?? 1) || 1;
        for (let k = 0; k < Math.min(rep, 200); k++) cols.push(w);
      } else if (c.namespaceURI === NS.table && c.localName === 'table-columns') {
        for (const cc of Array.from(c.children)) { const w = this.resolve('table-column', cc.getAttributeNS(NS.table, 'style-name')).colW ?? 0; const rep = Number(cc.getAttributeNS(NS.table, 'number-columns-repeated') ?? 1) || 1; for (let k = 0; k < Math.min(rep, 200); k++) cols.push(w); }
      }
    }
    readRows(e, false);
    if (!rows.length) return null;
    const talign = this.resolve('table', e.getAttributeNS(NS.table, 'style-name')).tableAlign ?? null;
    return schema.nodes.table.create({ borders: anyBorder, align: talign }, rows);
  }

  /** Плавающие рамки, найденные в текущем абзаце: встают перед ним. */
  floating: PMNode[] = [];

  block(c: Element, listStyle: string | null = null, depth = 0): PMNode[] {
    const saved = this.floating;
    this.floating = [];
    const r = this.block0(c, listStyle, depth);
    const fl = this.floating;
    this.floating = saved;
    // Пустой абзац-носитель рамки, который пишет ENS-Text (стиль ENS_Frame_Anchor), после чтения не нужен: остаётся рамка.
    if (fl.length && c.getAttributeNS(NS.text, 'style-name') === 'ENS_Frame_Anchor' && r.length === 1 && r[0].type === schema.nodes.paragraph && r[0].content.size === 0) return fl;
    return fl.length ? [...fl, ...r] : r;
  }

  block0(c: Element, listStyle: string | null = null, depth = 0): PMNode[] {
    if (c.namespaceURI === NS.text) {
      switch (c.localName) {
        case 'p': return [this.paraNode(c, 'p')];
        case 'h': return [this.paraNode(c, 'h')];
        case 'list': { const l = this.list(c, listStyle, depth); return l ? [l] : []; }
        case 'section': return this.blocks(c);
        case 'table-of-content': case 'alphabetical-index': case 'illustration-index': case 'table-index': case 'user-index': case 'bibliography': {
          this.lose('оглавления и указатели (стали обычным текстом на момент сохранения)');
          const body = Array.from(c.children).find((x) => x.localName === 'index-body');
          return body ? this.blocks(body).filter((b) => b.type !== schema.nodes.heading || true) : [];
        }
        case 'index-title': return this.blocks(c);
        case 'tracked-changes': case 'sequence-decls': case 'variable-decls': case 'user-field-decls': case 'dde-connection-decls': case 'alphabetical-index-auto-mark-file': return [];
        case 'numbered-paragraph': return this.blocks(c);
        default: return [];
      }
    }
    if (c.namespaceURI === NS.table && c.localName === 'table') { const t = this.table(c); return t ? [t] : []; }
    if (c.namespaceURI === NS.draw) { this.lose('рисованные объекты вне абзаца'); return []; }
    return [];
  }

  blocks(parent: Element): PMNode[] {
    const out: PMNode[] = [];
    for (const c of Array.from(parent.children)) out.push(...this.block(c));
    return out;
  }
}

/** Прочитать .odt. Бросает ошибку, если это не OpenDocument Text или нет content.xml; вызывающий код тогда берёт запасной путь. */
const sectionsSig2 = (p: PageSetup): string => `${p.w.toFixed(1)}x${p.h.toFixed(1)}:${p.top.toFixed(1)},${p.bottom.toFixed(1)},${p.left.toFixed(1)},${p.right.toFixed(1)}:${p.cols ?? 1}`;

export function importOdt(bytes: Uint8Array): OdtResult {
  const parts = scanZip(bytes);
  const read = (n: string) => { const d = findPart(bytes, parts, n); return d ? strFromU8(d) : null; };
  const contentXml = read('content.xml');
  if (!contentXml) throw new Error('в архиве нет content.xml');
  const parse = (xml: string, what: string): Document => {
    const d = new DOMParser().parseFromString(xml, 'application/xml');
    if (d.getElementsByTagName('parsererror').length) throw new Error(`${what} повреждён`);
    return d;
  };
  const content = parse(contentXml, 'content.xml');
  const stylesXml = read('styles.xml');
  const styles = stylesXml ? parse(stylesXml, 'styles.xml') : null;
  const imp = new Importer(bytes, parts);
  if (styles) imp.readStyles(styles.documentElement);
  imp.readStyles(content.documentElement);
  // Основной текст: свойства стиля «Standard» поверх умолчаний документа; от них отсчитываются отклонения (шрифт, размер, цвет).
  const std = { ...imp.defaults, ...imp.resolve('paragraph', 'Standard') };
  imp.baseText = { font: std.font, size: std.size ?? 12, color: std.color ?? '#000000' };

  const meta: DocMeta = newMeta();
  meta.defaults = { font: std.font ?? meta.defaults.font, size: std.size ?? meta.defaults.size, line: std.line ?? 1, before: std.mt ?? 0, after: std.mb ?? 0 };
  // Страница: стиль страницы, с которого начинается документ (у первого абзаца своё master-page-name, иначе первый в styles.xml).
  const masterEls = styles ? Array.from(styles.getElementsByTagNameNS(NS.style, 'master-page')) : [];
  const masterByName = (n: string | null | undefined): Element | undefined => masterEls.find((m) => m.getAttributeNS(NS.style, 'name') === n);
  const pageOfMaster = (mp: Element | undefined): PageSetup | null => {
    if (!styles) return null;
    const plName = mp?.getAttributeNS(NS.style, 'page-layout-name');
    const pl = Array.from(styles.getElementsByTagNameNS(NS.style, 'page-layout')).find((x) => x.getAttributeNS(NS.style, 'name') === plName) ?? styles.getElementsByTagNameNS(NS.style, 'page-layout')[0];
    const pp = pl ? Array.from(pl.children).find((c) => c.localName === 'page-layout-properties') : undefined;
    if (!pp) return null;
    const g = (n: string) => pt(pp.getAttributeNS(NS.fo, n));
    const page = { ...meta.page };
    page.w = g('page-width') ?? page.w; page.h = g('page-height') ?? page.h;
    page.top = g('margin-top') ?? page.top; page.bottom = g('margin-bottom') ?? page.bottom; page.left = g('margin-left') ?? page.left; page.right = g('margin-right') ?? page.right;
    const colsEl = Array.from(pp.children).find((c) => c.localName === 'columns');
    const cc = Number(colsEl?.getAttributeNS(NS.fo, 'column-count') ?? 1);
    if (cc > 1) { page.cols = cc; page.colSpace = pt(colsEl?.getAttributeNS(NS.fo, 'column-gap')) ?? 36; }
    return page;
  };
  const body0 = content.getElementsByTagNameNS(NS.office, 'text')[0];
  if (!body0) throw new Error('в content.xml нет текста документа');
  const blocks0 = imp.blocks(body0);
  const startMaster = blocks0.length ? imp.masterOf.get(blocks0[0]) : undefined;
  if (styles) {
    const mp = masterByName(startMaster) ?? masterEls[0];
    const pg = pageOfMaster(mp);
    if (pg) meta.page = pg;
    // Колонтитулы: верхний и нижний первого стиля страницы.
    const hf = (tag: string): HfDoc => {
      const el = mp ? Array.from(mp.children).find((c) => c.localName === tag && c.namespaceURI === NS.style) : undefined;
      if (!el) return null;
      const blocks = imp.blocks(el);
      return blocks.length ? (schema.nodes.doc.create(null, blocks).toJSON() as HfDoc) : null;
    };
    meta.hf.header = hf('header');
    meta.hf.footer = hf('footer');
    if (mp && Array.from(mp.children).some((c) => ['header-left', 'footer-left', 'header-first', 'footer-first'].includes(c.localName))) imp.lose('отдельные колонтитулы чётных и первой страницы');
  }
  // Смена стиля страницы посреди документа — новый раздел (как w:sectPr в docx): другой лист или поля — узел section_break,
  // тот же лист — просто начало новой страницы.
  const blocks: PMNode[] = [];
  let curMaster = startMaster ?? masterEls[0]?.getAttributeNS(NS.style, 'name') ?? '';
  let curPage = meta.page;
  blocks0.forEach((n, i) => {
    const m = imp.masterOf.get(n);
    if (m && i > 0 && m !== curMaster) {
      const pg = pageOfMaster(masterByName(m));
      curMaster = m;
      if (pg && sectionsSig2(pg) !== sectionsSig2(curPage)) {
        blocks.push(schema.nodes.section_break.create({ page: pg }));
        curPage = pg;
        // Пустой абзац с новым стилем страницы — носитель разрыва (Word хранит его в конце прошлого раздела, ODT в начале нового): отдельным абзацем не нужен.
        if (!(n.type === schema.nodes.paragraph && n.content.size === 0)) blocks.push(n);
        return;
      }
      blocks.push(n.attrs.pageBreakBefore ? n : n.type.create({ ...n.attrs, pageBreakBefore: true }, n.content, n.marks));
      return;
    }
    blocks.push(n);
  });
  const doc = schema.nodes.doc.create(null, blocks.length ? blocks : [schema.nodes.paragraph.create()]);
  const lossy = [...imp.loss].map(([k, n]) => (n > 1 ? `${k} (${n})` : k));
  return { doc, meta, lossy };
}
