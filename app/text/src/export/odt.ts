// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись ODT (ADR-036): документ OpenDocument 1.3 без внешних зависимостей, кроме fflate (zip).
// Пишем то, что читают LibreOffice и Р7-Офис: абзацы, заголовки, списки, таблицы, картинки в строке, ссылки, сноски, колонтитулы, колонки.
// Чего нет (плавающие рисунки, надписи, исправления, примечания, формулы ячеек) — в `losses`, окно «Сохранить как» показывает это заранее.

import { zipSync, strToU8 } from 'fflate';
import type { Node as PMNode, Mark } from 'prosemirror-model';
import { schema } from '../schema';
import type { DocMeta, HfDoc, PageSetup } from '../docx';
import type { Float } from '../floats';
import { sectionsOf } from '../sections';
import { citeLabel, formatSource, numbering } from '../biblio';
import { tocEntries } from '../toc';
import { xrefText } from '../xref';
import { registerExporter, type Features } from './index';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pt = (v: number): string => `${+v.toFixed(2)}pt`;
const PX = 0.75;

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"';

const MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', 'svg+xml': 'image/svg+xml', bmp: 'image/bmp' };

interface Ctx {
  doc: PMNode;
  meta: DocMeta;
  /** Автоматические стили абзацев и текста: ключ — содержимое, значение — имя. */
  styles: Map<string, { name: string; xml: string }>;
  lists: Map<string, string>;
  tableN: number;
  pics: { path: string; bytes: Uint8Array; mime: string }[];
  seq: Map<string, number>;
  bib: ReturnType<typeof numbering>;
  noteN: number;
  inNote: boolean;
  /** Страницы разделов (первая — основная), номер следующего разрыва, стиль страницы, который надо повесить на ближайший абзац. */
  secs: PageSetup[];
  secIdx: number;
  pendingMaster: string | null;
  frameN: number;
}

function style(ctx: Ctx, family: 'paragraph' | 'text' | 'table' | 'table-cell' | 'table-column' | 'graphic' | 'section', prefix: string, body: string, extra = ''): string {
  const key = `${family}|${extra}|${body}`;
  let s = ctx.styles.get(key);
  if (!s) {
    const name = `${prefix}${[...ctx.styles.values()].filter((v) => v.name.startsWith(prefix)).length + 1}`;
    s = { name, xml: `<style:style style:name="${name}" style:family="${family}"${extra}>${body}</style:style>` };
    ctx.styles.set(key, s);
  }
  return s.name;
}

/** Автостиль абзаца. Пустое свойство → null (стиль не нужен). */
function paraStyle(ctx: Ctx, n: PMNode, parent: string | null, extraProps = '', master: string | null = null): string | null {
  const a = n.attrs as Record<string, unknown>;
  const p: string[] = [];
  if (a.align) p.push(`fo:text-align="${a.align === 'left' ? 'start' : a.align === 'right' ? 'end' : a.align === 'justify' ? 'justify' : 'center'}"`);
  if (typeof a.indent === 'number') p.push(`fo:margin-left="${pt(a.indent)}"`);
  if (typeof a.first === 'number') p.push(`fo:text-indent="${pt(a.first)}"`);
  if (typeof a.rindent === 'number') p.push(`fo:margin-right="${pt(a.rindent)}"`);
  if (typeof a.before === 'number') p.push(`fo:margin-top="${pt(a.before)}"`);
  if (typeof a.after === 'number') p.push(`fo:margin-bottom="${pt(a.after)}"`);
  if (typeof a.line === 'number' && a.line) p.push(`fo:line-height="${Math.round(a.line * 100)}%"`);
  if (a.pageBreakBefore) p.push('fo:break-before="page"');
  else if (a.colBreakBefore) p.push('fo:break-before="column"');
  if (extraProps) p.push(extraProps);
  if (!p.length && !master) return parent;
  return style(ctx, 'paragraph', 'P', p.length ? `<style:paragraph-properties ${p.join(' ')}/>` : '', (parent ? ` style:parent-style-name="${parent}"` : '') + (master ? ` style:master-page-name="${master}"` : ''));
}

function textStyle(ctx: Ctx, marks: readonly Mark[]): string | null {
  const p: string[] = [];
  for (const m of marks) {
    switch (m.type.name) {
      case 'strong': p.push('fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"'); break;
      case 'em': p.push('fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic"'); break;
      case 'underline': p.push('style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"'); break;
      case 'strike': p.push('style:text-line-through-style="solid"'); break;
      case 'sup': p.push('style:text-position="super 58%"'); break;
      case 'sub': p.push('style:text-position="sub 58%"'); break;
      case 'textStyle': {
        const a = m.attrs as { font: string | null; size: number | null; color: string | null; bg: string | null; fx?: string | null };
        for (const k of (a.fx ?? '').split(' ')) {
          if (k === 'caps') p.push('fo:text-transform="uppercase"');
          else if (k === 'smallcaps') p.push('fo:font-variant="small-caps"');
          else if (k === 'shadow') p.push('fo:text-shadow="1pt 1pt"');
          else if (k === 'outline') p.push('style:text-outline="true"');
          else if (k === 'emboss') p.push('style:font-relief="embossed"');
          else if (k === 'imprint') p.push('style:font-relief="engraved"');
        }
        if (a.font) p.push(`style:font-name="${esc(a.font)}" fo:font-family="${esc(a.font)}"`);
        if (a.size) p.push(`fo:font-size="${pt(a.size)}" style:font-size-asian="${pt(a.size)}" style:font-size-complex="${pt(a.size)}"`);
        if (a.color) p.push(`fo:color="${a.color}"`);
        if (a.bg) p.push(`fo:background-color="${a.bg}"`);
        break;
      }
      default: break;
    }
  }
  return p.length ? style(ctx, 'text', 'T', `<style:text-properties ${p.join(' ')}/>`) : null;
}

/** Текст с сохранением пробелов и табуляций: ODF сжимает подряд идущие пробелы. */
function runText(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\t') { out += '<text:tab/>'; i++; continue; }
    if (ch === '\n') { out += '<text:line-break/>'; i++; continue; }
    if (ch === ' ') {
      let j = i;
      while (s[j] === ' ') j++;
      const n = j - i;
      // Первый пробел обычный, остальные — text:s; ведущий пробел тоже кодируем.
      out += i === 0 ? `<text:s text:c="${n}"/>` : n === 1 ? ' ' : ` <text:s text:c="${n - 1}"/>`;
      i = j; continue;
    }
    let j = i;
    while (j < s.length && s[j] !== ' ' && s[j] !== '\t' && s[j] !== '\n') j++;
    out += esc(s.slice(i, j));
    i = j;
  }
  return out;
}

/** Стиль и привязка рамки: положение от страницы, поля, колонки или абзаца; null — в строке (as-char). */
function floatGraphic(ctx: Ctx, fl: Float | null): { style: string; anchor: string; xy: string } {
  if (!fl) return { style: style(ctx, 'graphic', 'fr', '<style:graphic-properties style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline" style:horizontal-pos="center" style:horizontal-rel="paragraph"/>', ' style:parent-style-name="Graphics"'), anchor: 'as-char', xy: '' };
  const hRel = fl.hRel === 'page' ? 'page' : fl.hRel === 'margin' ? 'page-content' : 'paragraph';
  const vRel = fl.vRel === 'page' ? 'page' : fl.vRel === 'margin' ? 'page-content' : fl.vRel === 'line' ? 'baseline' : 'paragraph';
  const hPos = fl.hAlign ?? 'from-left', vPos = fl.vAlign === 'center' ? 'middle' : fl.vAlign ?? 'from-top';
  const wrap = fl.mode === 'wrap' ? (fl.side === 'right' ? 'right' : 'left') : 'none';
  const props = `<style:graphic-properties style:wrap="${wrap}" style:run-through="${fl.mode === 'behind' ? 'background' : 'foreground'}" style:horizontal-pos="${hPos}" style:horizontal-rel="${hRel}" style:vertical-pos="${vPos}" style:vertical-rel="${vRel}" fo:margin-top="${pt(fl.dist[0] * PX)}" fo:margin-bottom="${pt(fl.dist[1] * PX)}" fo:margin-left="${pt(fl.dist[2] * PX)}" fo:margin-right="${pt(fl.dist[3] * PX)}" fo:padding="0pt" fo:border="none" draw:fill="none"/>`;
  const st = style(ctx, 'graphic', 'fr', props, ' style:parent-style-name="Graphics"');
  const anchor = fl.vRel === 'page' && fl.hRel === 'page' ? 'page' : 'paragraph';
  return { style: st, anchor, xy: `${fl.hOff != null ? ` svg:x="${pt(fl.hOff * PX)}"` : ''}${fl.vOff != null ? ` svg:y="${pt(fl.vOff * PX)}"` : ''}` };
}

function imageXml(ctx: Ctx, n: PMNode): string {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(n.attrs.src as string);
  if (!m) return '';
  const ext = Object.entries(MIME).find(([, v]) => v === m[1])?.[0] ?? 'png';
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  const path = `Pictures/image${ctx.pics.length + 1}.${ext === 'jpeg' ? 'jpg' : ext === 'svg+xml' ? 'svg' : ext}`;
  ctx.pics.push({ path, bytes, mime: m[1] });
  const w = ((n.attrs.width as number | null) || 200) * PX, h = ((n.attrs.height as number | null) || 150) * PX;
  const fl = n.attrs.float as Float | null;
  const fg = floatGraphic(ctx, fl);
  const alt = n.attrs.alt ? `<svg:desc>${esc(n.attrs.alt as string)}</svg:desc>` : '';
  return `<draw:frame draw:style-name="${fg.style}" text:anchor-type="${fg.anchor}"${fg.xy} svg:width="${pt(w)}" svg:height="${pt(h)}"><draw:image xlink:href="${path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>${alt}</draw:frame>`;
}

/** Содержимое абзаца или заголовка. `base` — позиция начала содержимого в документе (для перекрёстных ссылок). */
function inline(ctx: Ctx, parent: PMNode, base: number): string {
  let out = '';
  let link: string | null = null;
  const closeLink = (): void => { if (link !== null) { out += '</text:a>'; link = null; } };
  parent.forEach((child, off) => {
    const pos = base + off;
    const href = child.marks.find((m) => m.type.name === 'link')?.attrs.href as string | undefined;
    if (href !== (link ?? undefined)) {
      closeLink();
      if (href) { out += `<text:a xlink:type="simple" xlink:href="${esc(href)}">`; link = href; }
    }
    const ts = textStyle(ctx, child.marks);
    const wrap = (inner: string): string => (ts ? `<text:span text:style-name="${ts}">${inner}</text:span>` : inner);
    switch (child.type.name) {
      case 'text': out += wrap(runText(child.text ?? '')); break;
      case 'hard_break': out += '<text:line-break/>'; break;
      case 'image': out += imageXml(ctx, child); break;
      case 'bookmark': out += `<text:bookmark text:name="${esc(child.attrs.name as string)}"/>`; break;
      case 'field': out += wrap(child.attrs.kind === 'pages' ? '<text:page-count>1</text:page-count>' : '<text:page-number text:select-page="current">1</text:page-number>'); break;
      case 'seq': {
        const name = child.attrs.name as string;
        const k = (ctx.seq.get(name) ?? 0) + 1;
        ctx.seq.set(name, k);
        out += wrap(`<text:sequence text:name="${esc(name)}" text:formula="ooow:${esc(name)}+1" style:num-format="1">${k}</text:sequence>`);
        break;
      }
      case 'xref': out += wrap(esc(xrefText(ctx.doc, child, pos) ?? '')); break;
      case 'cite': out += wrap(esc(citeLabel(child, ctx.bib.num))); break;
      case 'math': out += wrap(esc(child.attrs.tex as string)); break;
      case 'footnote': {
        if (ctx.inNote) break;
        const id = ++ctx.noteN;
        let body = '';
        try {
          const sub = schema.nodes.doc.create(null, (child.attrs.content as Record<string, unknown>[]).map((j) => schema.nodeFromJSON(j)));
          ctx.inNote = true;
          body = blocks(ctx, sub, 0);
        } catch { body = '<text:p/>'; }
        ctx.inNote = false;
        out += `<text:note text:id="ftn${id}" text:note-class="${child.attrs.end ? 'endnote' : 'footnote'}"><text:note-citation>${id}</text:note-citation><text:note-body>${body}</text:note-body></text:note>`;
        break;
      }
      default: break;
    }
  });
  closeLink();
  return out;
}

function listStyle(ctx: Ctx, kind: 'bullet' | string, start = 1): string {
  const key = `${kind}|${start}`;
  let name = ctx.lists.get(key);
  if (!name) {
    name = `L${ctx.lists.size + 1}`;
    ctx.lists.set(key, name);
  }
  return name;
}

const NUM_FMT: Record<string, string> = {
  decimal: '1', decimalZero: '01, 02, 03, ...', lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I',
  russianLower: 'а, б, в, ...', russianUpper: 'А, Б, В, ...',
};

function listStyleXml(name: string, kind: string, start: number): string {
  const lv: string[] = [];
  for (let i = 1; i <= 10; i++) {
    const indent = 18 * i;
    const pos = `<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${pt(indent)}" fo:text-indent="-18pt" fo:margin-left="${pt(indent)}"/></style:list-level-properties>`;
    if (kind === 'bullet') lv.push(`<text:list-level-style-bullet text:level="${i}" text:style-name="Bullet_20_Symbols" text:bullet-char="${i % 2 ? '•' : '–'}">${pos}</text:list-level-style-bullet>`);
    else {
      const f = NUM_FMT[kind] ?? '1';
      lv.push(`<text:list-level-style-number text:level="${i}" style:num-suffix="." style:num-format="${esc(f)}"${i === 1 && start !== 1 ? ` text:start-value="${start}"` : ''}>${pos}</text:list-level-style-number>`);
    }
  }
  return `<text:list-style style:name="${name}">${lv.join('')}</text:list-style>`;
}

function listXml(ctx: Ctx, n: PMNode, base: number, kind: 'bullet' | string, start: number, nested: boolean): string {
  const ls = nested ? '' : ` text:style-name="${listStyle(ctx, kind, start)}"`;
  const items: string[] = [];
  n.forEach((li, off) => {
    const lbase = base + off + 1;
    let body = '';
    li.forEach((c, coff) => {
      const cpos = lbase + coff;
      if (c.type.name === 'bullet_list') body += listXml(ctx, c, cpos + 1, 'bullet', 1, true);
      else if (c.type.name === 'ordered_list') body += listXml(ctx, c, cpos + 1, (c.attrs.fmt as string) || 'decimal', (c.attrs.order as number) || 1, true);
      else body += block(ctx, c, cpos);
    });
    items.push(`<text:list-item>${body || '<text:p/>'}</text:list-item>`);
  });
  return `<text:list${ls}>${items.join('')}</text:list>`;
}

function tableXml(ctx: Ctx, t: PMNode, base: number): string {
  const name = `Table${++ctx.tableN}`;
  // Ширины столбцов — из colwidth первой строки (px → pt), иначе поровну по ширине полосы.
  const first = t.firstChild;
  const widths: number[] = [];
  if (first) first.forEach((c) => {
    const cw = c.attrs.colwidth as number[] | null;
    const span = (c.attrs.colspan as number) || 1;
    for (let k = 0; k < span; k++) widths.push(cw && cw[k] ? cw[k] * PX : 0);
  });
  const usable = ctx.meta.page.w - ctx.meta.page.left - ctx.meta.page.right;
  const known = widths.reduce((a, b) => a + b, 0), unknown = widths.filter((w) => !w).length;
  const fill = unknown ? Math.max(30, (usable - known) / unknown) : 0;
  const cols = widths.map((w) => w || fill);
  const total = cols.reduce((a, b) => a + b, 0) || usable;
  const ts = style(ctx, 'table', 'Tbl', `<style:table-properties style:width="${pt(total)}" table:align="${t.attrs.align === 'center' ? 'center' : t.attrs.align === 'right' ? 'right' : 'left'}"/>`);
  void name;
  const colStyles = cols.map((w) => style(ctx, 'table-column', 'Col', `<style:table-column-properties style:column-width="${pt(w)}"/>`));
  let rows = '';
  let headerRows = '';
  let pos = base + 1;
  t.forEach((row, roff) => {
    let cells = '';
    const rpos = base + 1 + roff + 1;
    row.forEach((cell, coff) => {
      const a = cell.attrs as { colspan: number; rowspan: number; background: string | null; valign: string | null; borders: Record<string, { w: number; c: string; s: string } | null> | null };
      const edge = (e: { w: number; c: string; s: string } | null | undefined): string | null => (!e ? null : e.s === 'none' ? 'none' : `${pt(e.w)} ${e.s === 'dashed' || e.s === 'dotted' ? e.s : e.s === 'double' ? 'double' : 'solid'} ${e.c}`);
      const props: string[] = [];
      if (t.attrs.borders) props.push('fo:border="0.5pt solid #000000"');
      if (a.borders) for (const [k, side] of [['t', 'top'], ['r', 'right'], ['b', 'bottom'], ['l', 'left']] as const) { const v = edge(a.borders[k]); if (v) props.push(`fo:border-${side}="${v}"`); }
      props.push('fo:padding="2pt"');
      if (a.background) props.push(`fo:background-color="${a.background}"`);
      if (a.valign) props.push(`style:vertical-align="${a.valign === 'middle' ? 'middle' : a.valign}"`);
      const cs = style(ctx, 'table-cell', 'Cell', `<style:table-cell-properties ${props.join(' ')}/>`);
      const span = (a.colspan > 1 ? ` table:number-columns-spanned="${a.colspan}"` : '') + (a.rowspan > 1 ? ` table:number-rows-spanned="${a.rowspan}"` : '');
      cells += `<table:table-cell table:style-name="${cs}"${span} office:value-type="string">${blocks(ctx, cell, rpos + coff + 1)}</table:table-cell>`;
      // Ячейки, закрытые объединением, пишем пустыми покрытыми, чтобы число столбцов в строке сходилось.
      for (let k = 1; k < a.colspan; k++) cells += '<table:covered-table-cell/>';
    });
    const rowXml = `<table:table-row>${cells}</table:table-row>`;
    if (row.attrs.header && !rows) headerRows += rowXml; else rows += rowXml;
    pos += row.nodeSize;
  });
  void pos;
  return `<table:table table:name="${name}" table:style-name="${ts}">${colStyles.map((c) => `<table:table-column table:style-name="${c}"/>`).join('')}${headerRows ? `<table:table-header-rows>${headerRows}</table:table-header-rows>` : ''}${rows}</table:table>`;
}

function block(ctx: Ctx, n: PMNode, pos: number): string {
  // После разрыва раздела ближайший абзац (или пустой абзац-носитель перед таблицей и другими блоками) получает новый стиль страницы.
  let carrier = '';
  let master: string | null = null;
  if (ctx.pendingMaster && n.type.name !== 'section_break') {
    if (n.type.name === 'paragraph' || n.type.name === 'heading') master = ctx.pendingMaster;
    else carrier = `<text:p text:style-name="${style(ctx, 'paragraph', 'P', '', ` style:master-page-name="${ctx.pendingMaster}"`)}"/>`;
    ctx.pendingMaster = null;
  }
  return carrier + block0(ctx, n, pos, master);
}

function block0(ctx: Ctx, n: PMNode, pos: number, master: string | null): string {
  switch (n.type.name) {
    case 'paragraph': {
      const ps = paraStyle(ctx, n, null, '', master);
      return `<text:p${ps ? ` text:style-name="${ps}"` : ''}>${inline(ctx, n, pos + 1)}</text:p>`;
    }
    case 'heading': {
      const lvl = Math.min(Math.max(n.attrs.level as number, 1), 6);
      const ps = paraStyle(ctx, n, `Heading_20_${lvl}`, '', master);
      return `<text:h text:style-name="${ps}" text:outline-level="${lvl}">${inline(ctx, n, pos + 1)}</text:h>`;
    }
    case 'bullet_list': return listXml(ctx, n, pos + 1, 'bullet', 1, false);
    case 'ordered_list': return listXml(ctx, n, pos + 1, (n.attrs.fmt as string) || 'decimal', (n.attrs.order as number) || 1, false);
    case 'table': return tableXml(ctx, n, pos);
    case 'toc': {
      const lines = tocEntries(ctx.doc, (n.attrs.levels as number) ?? 3, (n.attrs.caption as string | null) ?? null);
      return lines.map((e) => `<text:p text:style-name="${style(ctx, 'paragraph', 'P', `<style:paragraph-properties fo:margin-left="${pt((e.level - 1) * 14)}"/>`)}">${esc(e.text)}</text:p>`).join('') || '<text:p/>';
    }
    case 'biblio': return ctx.bib.order.map((s, i) => `<text:p text:style-name="${style(ctx, 'paragraph', 'P', '<style:paragraph-properties fo:text-align="justify" fo:text-indent="35.4pt"/>')}">${esc(`${i + 1}. ${formatSource(s)}`)}</text:p>`).join('') || '<text:p/>';
    case 'frame': {
      // Плавающая надпись или таблица в рамке: draw:frame с draw:text-box в пустом абзаце-носителе (стиль ENS_Frame_Anchor: после чтения от него остаётся только рамка).
      const fl = n.attrs.float as Float | null;
      const inner = blocks(ctx, n, pos);
      if (!inner) return '';
      const asTable = n.attrs.kind === 'table' && n.firstChild?.type.name === 'table';
      let w = (n.attrs.width as number | null) ? (n.attrs.width as number) * PX : 0;
      if (!w && asTable) { let sum = 0; n.firstChild!.firstChild?.forEach((c) => { const cw = c.attrs.colwidth as number[] | null; (cw ?? [160]).forEach((x) => { sum += x * PX; }); }); w = sum; }
      if (!w) w = 180;
      const h = (n.attrs.height as number | null) ? (n.attrs.height as number) * PX : 0;
      const fg = floatGraphic(ctx, fl ?? { mode: 'front', hRel: 'column', hOff: 0, hAlign: null, vRel: 'paragraph', vOff: 0, vAlign: null, dist: [0, 0, 0, 0] });
      const nm = `Frame${++ctx.frameN}`;
      const frame = `<draw:frame draw:name="${nm}" draw:style-name="${fg.style}" text:anchor-type="${fg.anchor}"${fg.xy} svg:width="${pt(w)}"${h ? ` svg:height="${pt(h)}"` : ''}><draw:text-box${h ? ` fo:min-height="${pt(h)}"` : ''}>${inner}</draw:text-box></draw:frame>`;
      return `<text:p text:style-name="ENS_Frame_Anchor">${frame}</text:p>`;
    }
    case 'section_break': {
      ctx.secIdx++;
      ctx.pendingMaster = `MP${ctx.secIdx + 1}`;
      return '';
    }
    default: return '';
  }
}

function blocks(ctx: Ctx, parent: PMNode, base: number): string {
  let out = '';
  parent.forEach((c, off) => { out += block(ctx, c, base + off); });
  return out;
}

/** Блоки колонтитула (JSON документа) → текст ODF. */
function hfXml(ctx: Ctx, hf: HfDoc): string {
  if (!hf) return '';
  try {
    const d = schema.nodeFromJSON(hf);
    return blocks(ctx, d, 0);
  } catch { return ''; }
}

const HEADING_SIZES = [0, 18, 16, 14, 13, 12, 12];

function stylesXml(ctx: Ctx, auto: string, masterAuto: string, header: string, footer: string, firstHeader: string, firstFooter: string): string {
  const { page, defaults, hf } = ctx.meta;
  const colsOf = (pg: PageSetup): string => (pg.cols && pg.cols > 1
    ? `<style:columns fo:column-count="${pg.cols}" fo:column-gap="${pt(pg.colSpace ?? 36)}">${pg.colSep ? '<style:column-sep style:width="0.5pt" style:color="#000000" style:height="100%"/>' : ''}${(pg.colW && pg.colW.length === pg.cols) ? pg.colW.map((w) => `<style:column style:rel-width="${Math.round(w * 100)}*" fo:start-indent="0pt" fo:end-indent="0pt"/>`).join('') : Array.from({ length: pg.cols }, () => '<style:column style:rel-width="1*" fo:start-indent="0pt" fo:end-indent="0pt"/>').join('')}</style:columns>`
    : '');
  const hasH = !!header || !!firstHeader, hasF = !!footer || !!firstFooter;
  const hGap = Math.max(0, page.top - hf.headerDist);
  const fGap = Math.max(0, page.bottom - hf.footerDist);
  const headerStyle = hasH ? `<style:header-style><style:header-footer-properties fo:min-height="0pt" fo:margin-bottom="${pt(hGap)}"/></style:header-style>` : '';
  const footerStyle = hasF ? `<style:footer-style><style:header-footer-properties fo:min-height="0pt" fo:margin-top="${pt(fGap)}"/></style:footer-style>` : '';
  const layoutOf = (name: string, pg: PageSetup): string => `<style:page-layout style:name="${name}"><style:page-layout-properties fo:page-width="${pt(pg.w)}" fo:page-height="${pt(pg.h)}" style:print-orientation="${pg.w > pg.h ? 'landscape' : 'portrait'}" fo:margin-top="${pt(hasH ? hf.headerDist : pg.top)}" fo:margin-bottom="${pt(hasF ? hf.footerDist : pg.bottom)}" fo:margin-left="${pt(pg.left)}" fo:margin-right="${pt(pg.right)}" style:writing-mode="lr-tb">${colsOf(pg)}</style:page-layout-properties>${headerStyle}${footerStyle}</style:page-layout>`;
  const layout = layoutOf('pm1', page) + ctx.secs.slice(1).map((pg, k) => layoutOf(`pm${k + 2}`, pg)).join('');
  const heads = [1, 2, 3, 4, 5, 6].map((i) => `<style:style style:name="Heading_20_${i}" style:display-name="Heading ${i}" style:family="paragraph" style:parent-style-name="Heading" style:next-style-name="Text_20_body" style:default-outline-level="${i}"><style:paragraph-properties fo:margin-top="12pt" fo:margin-bottom="6pt" fo:keep-with-next="always"/><style:text-properties fo:font-size="${HEADING_SIZES[i]}pt" style:font-size-asian="${HEADING_SIZES[i]}pt" style:font-size-complex="${HEADING_SIZES[i]}pt" fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"/></style:style>`).join('');
  const masters = hf.differentFirst && (hasH || hasF)
    ? `<style:master-page style:name="First_20_Page" style:display-name="First Page" style:page-layout-name="pm1" style:next-style-name="Standard">${firstHeader ? `<style:header>${firstHeader}</style:header>` : ''}${firstFooter ? `<style:footer>${firstFooter}</style:footer>` : ''}</style:master-page>`
    : '';
  const standard = `<style:master-page style:name="Standard" style:page-layout-name="pm1">${header ? `<style:header>${header}</style:header>` : ''}${footer ? `<style:footer>${footer}</style:footer>` : ''}</style:master-page>`
    + ctx.secs.slice(1).map((_, k) => `<style:master-page style:name="MP${k + 2}" style:page-layout-name="pm${k + 2}">${header ? `<style:header>${header}</style:header>` : ''}${footer ? `<style:footer>${footer}</style:footer>` : ''}</style:master-page>`).join('');
  const font = esc(defaults.font);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles ${NS} office:version="1.3">`
    + `<office:font-face-decls><style:font-face style:name="${font}" svg:font-family="${font}"/></office:font-face-decls>`
    + `<office:styles><style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-top="${pt(defaults.before)}" fo:margin-bottom="${pt(defaults.after)}" fo:line-height="${Math.round((defaults.line || 1) * 100)}%"/><style:text-properties style:font-name="${font}" fo:font-family="${font}" fo:font-size="${pt(defaults.size)}" style:font-size-asian="${pt(defaults.size)}" style:font-size-complex="${pt(defaults.size)}" fo:language="ru" fo:country="RU"/></style:default-style>`
    + `<style:style style:name="Standard" style:family="paragraph" style:class="text"/>`
    + `<style:style style:name="ENS_Frame_Anchor" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-top="0pt" fo:margin-bottom="0pt" fo:line-height="1pt"/><style:text-properties fo:font-size="1pt"/></style:style>`
    + `<style:style style:name="Text_20_body" style:display-name="Text body" style:family="paragraph" style:parent-style-name="Standard" style:class="text"/>`
    + `<style:style style:name="Heading" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Text_20_body" style:class="text"/>${heads}`
    + `<style:style style:name="Graphics" style:family="graphic"><style:graphic-properties text:anchor-type="paragraph" svg:x="0pt" svg:y="0pt" style:wrap="none" style:vertical-pos="top" style:vertical-rel="paragraph" style:horizontal-pos="center" style:horizontal-rel="paragraph"/></style:style>`
    + `<style:style style:name="Bullet_20_Symbols" style:display-name="Bullet Symbols" style:family="text"/>`
    + `</office:styles><office:automatic-styles>${layout}${masterAuto}</office:automatic-styles><office:master-styles>${standard}${masters}</office:master-styles></office:document-styles>`;
  void auto;
}

function build(doc: PMNode, meta: DocMeta, name: string): Uint8Array {
  const ctx: Ctx = { doc, meta, styles: new Map(), lists: new Map(), tableN: 0, pics: [], seq: new Map(), bib: numbering(doc), noteN: 0, inNote: false, secs: sectionsOf(doc, meta.page).map((x) => x.page), secIdx: 0, pendingMaster: null, frameN: 0 };
  const body = blocks(ctx, doc, 0);
  const hf = meta.hf;
  // Колонтитулы собираем тем же контекстом: их стили попадают в общий список (в ODF автостили content.xml видны и из styles.xml только если лежат в styles.xml,
  // поэтому колонтитулы пишем после тела и их автостили кладём и в content.xml, и в styles.xml).
  ctx.seq = new Map();
  const before = new Set(ctx.styles.keys());
  const header = hfXml(ctx, hf.header), footer = hfXml(ctx, hf.footer);
  const firstHeader = hf.differentFirst ? hfXml(ctx, hf.firstHeader) : '', firstFooter = hf.differentFirst ? hfXml(ctx, hf.firstFooter) : '';
  const hfStyleXml = [...ctx.styles.entries()].filter(([k]) => !before.has(k)).map(([, v]) => v.xml).join('');

  const all = [...ctx.styles.values()].map((s) => s.xml).join('');
  const listXmlAll = [...ctx.lists.entries()].map(([key, n]) => { const [kind, start] = key.split('|'); return listStyleXml(n, kind, +start || 1); }).join('');
  const font = esc(meta.defaults.font);
  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${NS} office:version="1.3">`
    + `<office:font-face-decls><style:font-face style:name="${font}" svg:font-family="${font}"/></office:font-face-decls>`
    + `<office:automatic-styles>${all}${listXmlAll}</office:automatic-styles>`
    + `<office:body><office:text>${body || '<text:p/>'}</office:text></office:body></office:document-content>`;
  const styles = stylesXml(ctx, all, hfStyleXml + listXmlAll, header, footer, firstHeader, firstFooter);

  const title = name.replace(/\.[^.]+$/, '');
  const metaXml = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta ${NS} office:version="1.3"><office:meta><meta:generator>ENS-Text</meta:generator><dc:title>${esc(title)}</dc:title></office:meta></office:document-meta>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.text"/>`
    + ['content.xml', 'styles.xml', 'meta.xml'].map((p) => `<manifest:file-entry manifest:full-path="${p}" manifest:media-type="text/xml"/>`).join('')
    + ctx.pics.map((p) => `<manifest:file-entry manifest:full-path="${p.path}" manifest:media-type="${p.mime}"/>`).join('')
    + '</manifest:manifest>';

  // mimetype — первым и без сжатия (требование ODF).
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
    'META-INF/manifest.xml': [strToU8(manifest), { level: 6 }],
    'content.xml': [strToU8(content), { level: 6 }],
    'styles.xml': [strToU8(styles), { level: 6 }],
    'meta.xml': [strToU8(metaXml), { level: 6 }],
  };
  for (const p of ctx.pics) files[p.path] = [p.bytes, { level: 0 }];
  return zipSync(files);
}

function losses(f: Features): string[] {
  const out: string[] = [];
  if (f.floatImages) out.push(`Положение и обтекание картинок (${f.floatImages}): картинки встанут в строку.`);
  if (f.frames) out.push(`Надписи и рамки (${f.frames}): содержимое останется обычным текстом, без обводки и положения.`);
  if (f.editableObjects) out.push(`Фигуры и диаграммы (${f.editableObjects}): пойдут картинками, править их в другой программе нельзя.`);
  if (f.comments) out.push(`Примечания (${f.comments}) не сохраняются.`);
  if (f.revisions) out.push(`Исправления (${f.revisions}) не сохраняются: останется текущий текст.`);
  if (f.math) out.push(`Формулы (${f.math}): будут записаны как текст на языке TeX.`);
  if (f.formulaCells) out.push(`Формулы в ячейках таблиц (${f.formulaCells}): останутся только значения.`);
  if (f.toc || f.citations) out.push('Оглавление, ссылки на источники и список литературы станут обычным текстом.');
  if (f.sectionBreaks) out.push(`Разделы (${f.sectionBreaks}): поля, колонки и колонтитулы возьмутся от первого раздела.`);
  if (f.watermark) out.push('Подложка не сохраняется.');
  if (f.flags) out.push('Метки на полях не сохраняются.');
  return out;
}

registerExporter({ format: 'odt', build, losses });
