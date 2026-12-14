// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись RTF (ADR-036): текст с оформлением для старых программ. Всё, что не латиница, пишется как \uN с запасным знаком «?»,
// поэтому файл целиком ASCII и не зависит от кодовой страницы. Картинки png и jpeg; остальные форматы в RTF не идут.

import type { Node as PMNode, Mark } from 'prosemirror-model';
import { schema } from '../schema';
import type { DocMeta, HfDoc, PageSetup } from '../docx';
import { citeLabel, formatSource, numbering } from '../biblio';
import { tocEntries } from '../toc';
import { xrefText } from '../xref';
import type { Float } from '../floats';
import { sectionsOf } from '../sections';
import { registerExporter, type Features } from './index';

const tw = (pt: number): number => Math.round(pt * 20);

interface Ctx {
  doc: PMNode; meta: DocMeta;
  fonts: string[]; colors: string[];
  lists: { fmt: string; start: number; id: number }[];
  seq: Map<string, number>; bib: ReturnType<typeof numbering>;
  bm: number; inNote: boolean; skippedPics: number;
  secs: PageSetup[]; secIdx: number;
}

/** Текст → RTF: управляющие знаки экранируются, не-ASCII идёт как \uN?. */
function txt(s: string): string {
  let o = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), ch = s[i];
    if (ch === '\\' || ch === '{' || ch === '}') o += '\\' + ch;
    else if (ch === '\t') o += '\\tab ';
    else if (ch === '\n') o += '\\line ';
    else if (c > 126 || c < 32) o += `\\u${c > 32767 ? c - 65536 : c}?`;
    else o += ch;
  }
  return o;
}

const fontIdx = (ctx: Ctx, name: string): number => { let i = ctx.fonts.indexOf(name); if (i < 0) { ctx.fonts.push(name); i = ctx.fonts.length - 1; } return i; };
const colorIdx = (ctx: Ctx, hex: string): number => {
  const h = hex.replace('#', '').toLowerCase();
  let i = ctx.colors.indexOf(h);
  if (i < 0) { ctx.colors.push(h); i = ctx.colors.length - 1; }
  return i + 1; // 0 — «авто»
};
const rgb = (h: string): string => `\\red${parseInt(h.slice(0, 2), 16) || 0}\\green${parseInt(h.slice(2, 4), 16) || 0}\\blue${parseInt(h.slice(4, 6), 16) || 0}`;

function runProps(ctx: Ctx, marks: readonly Mark[]): string {
  let p = '';
  for (const m of marks) {
    switch (m.type.name) {
      case 'strong': p += '\\b'; break;
      case 'em': p += '\\i'; break;
      case 'underline': p += '\\ul'; break;
      case 'strike': p += '\\strike'; break;
      case 'sup': p += '\\super'; break;
      case 'sub': p += '\\sub'; break;
      case 'textStyle': {
        const a = m.attrs as { font: string | null; size: number | null; color: string | null; bg: string | null; fx?: string | null };
        for (const k of (a.fx ?? '').split(' ')) p += ({ caps: '\\caps', smallcaps: '\\scaps', shadow: '\\shad', outline: '\\outl', emboss: '\\embo', imprint: '\\impr' } as Record<string, string>)[k] ?? '';
        if (a.font) p += `\\f${fontIdx(ctx, a.font)}`;
        if (a.size) p += `\\fs${Math.round(a.size * 2)}`;
        if (a.color && /^#?[0-9a-f]{6}$/i.test(a.color)) p += `\\cf${colorIdx(ctx, a.color)}`;
        if (a.bg && /^#?[0-9a-f]{6}$/i.test(a.bg)) p += `\\chcbpat${colorIdx(ctx, a.bg)}`;
        break;
      }
      default: break;
    }
  }
  return p;
}

function image(ctx: Ctx, n: PMNode): string {
  const m = /^data:image\/(png|jpeg);base64,(.*)$/s.exec(n.attrs.src as string);
  if (!m) { ctx.skippedPics++; return ''; }
  const bin = atob(m[2]);
  let hex = '';
  for (let i = 0; i < bin.length; i++) { const b = bin.charCodeAt(i); hex += (b < 16 ? '0' : '') + b.toString(16); if (i % 40 === 39) hex += '\n'; }
  const w = (n.attrs.width as number | null) || 200, h = (n.attrs.height as number | null) || 150;
  // Размер в пикселях → 0,01 мм для \picw/\pich и твипы для \picwgoal/\pichgoal.
  const pict = `{\\pict\\${m[1] === 'png' ? 'pngblip' : 'jpegblip'}\\picw${Math.round(w * 26.46)}\\pich${Math.round(h * 26.46)}\\picwgoal${tw(w * 0.75)}\\pichgoal${tw(h * 0.75)}\n${hex}}`;
  const fl = n.attrs.float as Float | null;
  if (!fl) return pict;
  // Плавающая картинка — фигура \shp с положением и обтеканием; картинка внутри свойства pib.
  const l = Math.round((fl.hOff ?? 0) * 15), t = Math.round((fl.vOff ?? 0) * 15);
  const bx = fl.hRel === 'page' ? 'page' : fl.hRel === 'margin' ? 'margin' : 'column', by = fl.vRel === 'page' ? 'page' : fl.vRel === 'margin' ? 'margin' : 'para';
  return `{\\shp{\\*\\shpinst\\shpleft${l}\\shptop${t}\\shpright${l + tw(w * 0.75)}\\shpbottom${t + tw(h * 0.75)}\\shpbx${bx}\\shpby${by}\\shpwr${fl.mode === 'wrap' ? 2 : 3}\\shpfblwtxt${fl.mode === 'behind' ? 1 : 0}\\shpz0{\\sp{\\sn shapeType}{\\sv 75}}{\\sp{\\sn pib}{\\sv ${pict}}}}}`;
}

function inline(ctx: Ctx, parent: PMNode, base: number): string {
  let out = '';
  parent.forEach((child, off) => {
    const pos = base + off;
    const rp = runProps(ctx, child.marks);
    const wrap = (s: string): string => {
      if (!s) return '';
      const href = child.marks.find((m) => m.type.name === 'link')?.attrs.href as string | undefined;
      const body = rp ? `{${rp} ${s}}` : s;
      return href ? `{\\field{\\*\\fldinst HYPERLINK "${txt(href)}"}{\\fldrslt {\\ul ${rp ? `{${rp} ${s}}` : s}}}}` : body;
    };
    switch (child.type.name) {
      case 'text': out += wrap(txt(child.text ?? '')); break;
      case 'hard_break': out += '\\line '; break;
      case 'image': out += image(ctx, child); break;
      case 'bookmark': { const id = ++ctx.bm; const nm = txt(child.attrs.name as string); out += `{\\*\\bkmkstart ${nm}}{\\*\\bkmkend ${nm}}`; void id; break; }
      case 'field': out += `{\\field{\\*\\fldinst ${child.attrs.kind === 'pages' ? 'NUMPAGES' : 'PAGE'}}{\\fldrslt 1}}`; break;
      case 'seq': { const name = child.attrs.name as string; const k = (ctx.seq.get(name) ?? 0) + 1; ctx.seq.set(name, k); out += wrap(String(k)); break; }
      case 'xref': out += wrap(txt(xrefText(ctx.doc, child, pos) ?? '')); break;
      case 'cite': out += wrap(txt(citeLabel(child, ctx.bib.num))); break;
      case 'math': out += wrap(txt(child.attrs.tex as string)); break;
      case 'footnote': {
        if (ctx.inNote) break;
        let body = '';
        try {
          const sub = schema.nodes.doc.create(null, (child.attrs.content as Record<string, unknown>[]).map((j) => schema.nodeFromJSON(j)));
          ctx.inNote = true;
          body = blocks(ctx, sub, 0, '');
        } catch { body = ''; }
        ctx.inNote = false;
        out += `{\\super\\chftn}{\\footnote${child.attrs.end ? '\\ftnalt' : ''}\\pard\\plain {\\super\\chftn} ${body.replace(/\\par\r?\n?$/, '')}}`;
        break;
      }
      default: break;
    }
  });
  return out;
}

function paraProps(ctx: Ctx, n: PMNode, extra = ''): string {
  const a = n.attrs as Record<string, unknown>;
  const d = ctx.meta.defaults;
  let p = '\\pard' + extra;
  if (a.align) p += a.align === 'center' ? '\\qc' : a.align === 'right' ? '\\qr' : a.align === 'justify' ? '\\qj' : '\\ql';
  if (typeof a.indent === 'number') p += `\\li${tw(a.indent)}`;
  if (typeof a.first === 'number') p += `\\fi${tw(a.first)}`;
  if (typeof a.rindent === 'number') p += `\\ri${tw(a.rindent)}`;
  // Умолчания документа пишем явно: в RTF у абзаца без \\sa и \\sl они были бы нулевыми, а не как в документе.
  p += `\\sb${tw(typeof a.before === 'number' ? a.before : d.before)}\\sa${tw(typeof a.after === 'number' ? a.after : d.after)}\\sl${Math.round((typeof a.line === 'number' && a.line ? a.line : d.line || 1) * 240)}\\slmult1`;
  if (a.pageBreakBefore) p += '\\pagebb';
  return p;
}

const HS = [0, 36, 32, 28, 26, 24, 24];

function listId(ctx: Ctx, fmt: string, start: number): number {
  let l = ctx.lists.find((x) => x.fmt === fmt && x.start === start);
  if (!l) { l = { fmt, start, id: ctx.lists.length + 1 }; ctx.lists.push(l); }
  return l.id;
}

function list(ctx: Ctx, n: PMNode, fmt: string, start: number, level: number, base: number, cell: boolean): string {
  const id = listId(ctx, fmt, start);
  let out = '';
  n.forEach((li, off) => {
    const lbase = base + off + 1;
    li.forEach((c, coff) => {
      const cpos = lbase + coff;
      if (c.type.name === 'bullet_list') out += list(ctx, c, 'bullet', 1, level + 1, cpos + 1, cell);
      else if (c.type.name === 'ordered_list') out += list(ctx, c, (c.attrs.fmt as string) || 'decimal', (c.attrs.order as number) || 1, level + 1, cpos + 1, cell);
      else if (c.type.name === 'paragraph' && coff === 0) {
        out += `${paraProps(ctx, c, `${cell ? '\\intbl' : ''}\\ls${id}\\ilvl${Math.min(level, 8)}`)}\\li${720 * (level + 1)}\\fi-360 ${inline(ctx, c, cpos + 1)}\\par\n`;
      } else out += block(ctx, c, cpos, cell ? '\\intbl' : '');
    });
  });
  return out;
}

function table(ctx: Ctx, t: PMNode, base: number, fl: Float | null = null): string {
  const usable = ctx.meta.page.w - ctx.meta.page.left - ctx.meta.page.right;
  const widths: number[] = [];
  const first = t.firstChild;
  if (first) first.forEach((c) => { const cw = c.attrs.colwidth as number[] | null; for (let k = 0; k < ((c.attrs.colspan as number) || 1); k++) widths.push(cw && cw[k] ? cw[k] * 0.75 : 0); });
  const known = widths.reduce((a, b) => a + b, 0), unknown = widths.filter((w) => !w).length;
  const fill = unknown ? Math.max(30, (usable - known) / unknown) : 0;
  const cols = widths.map((w) => w || fill);
  const edges: number[] = [];
  let acc = 0;
  for (const w of cols) { acc += tw(w); edges.push(acc); }
  // Занятость столбцов строками выше при объединении по вертикали: колонка → сколько строк ещё закрыто.
  const busy: number[] = new Array(cols.length).fill(0);
  let out = '';
  t.forEach((row, roff) => {
    const pos = fl ? `\\tdfrmtxtLeft${tw(fl.dist[2] * 0.75)}\\tdfrmtxtRight${tw(fl.dist[3] * 0.75)}\\tdfrmtxtTop${tw(fl.dist[0] * 0.75)}\\tdfrmtxtBottom${tw(fl.dist[1] * 0.75)}\\${fl.hRel === 'page' ? 'tphpg' : fl.hRel === 'margin' ? 'tphmrg' : 'tphcol'}\\tposx${Math.round((fl.hOff ?? 0) * 15)}\\${fl.vRel === 'page' ? 'tpvpg' : fl.vRel === 'margin' ? 'tpvmrg' : 'tpvpara'}\\tposy${Math.round((fl.vOff ?? 0) * 15)}` : '';
    let def = `\\trowd\\trgaph108\\trleft0${pos}${row.attrs.header ? '\\trhdr' : ''}${row.attrs.height ? `\\trrh${tw(row.attrs.height as number)}` : ''}`;
    let cellsXml = '';
    let col = 0;
    const rpos = base + 1 + roff + 1;
    const spanDefs: string[] = [];
    // Покрытые вертикальным объединением ячейки сверху пишем пустыми, чтобы число ячеек сходилось с \cellx.
    const place = (): void => {
      while (col < cols.length && busy[col] > 0) {
        spanDefs.push(`\\clvmrg\\cellx${edges[col]}`);
        cellsXml += '\\pard\\intbl \\cell';
        busy[col]--;
        col++;
      }
    };
    row.forEach((cell, coff) => {
      place();
      const a = cell.attrs as { colspan: number; rowspan: number; background: string | null; valign: string | null; borders: Record<string, { w: number; c: string; s: string } | null> | null };
      const span = Math.min(a.colspan || 1, cols.length - col) || 1;
      let cd = '';
      if (a.rowspan > 1) cd += '\\clvmgf';
      const b = (side: string, e: { w: number; c: string; s: string } | null | undefined): string => {
        const pick = e ?? (t.attrs.borders ? { w: 0.5, c: '#000000', s: 'solid' } : null);
        if (!pick || pick.s === 'none') return '';
        const kind = pick.s === 'dashed' ? '\\brdrdash' : pick.s === 'dotted' ? '\\brdrdot' : pick.s === 'double' ? '\\brdrdb' : '\\brdrs';
        return `\\clbrdr${side}${kind}\\brdrw${Math.max(2, Math.round(pick.w * 20))}\\brdrcf${colorIdx(ctx, /^#?[0-9a-f]{6}$/i.test(pick.c) ? pick.c : '#000000')}`;
      };
      cd += b('t', a.borders?.t) + b('l', a.borders?.l) + b('b', a.borders?.b) + b('r', a.borders?.r);
      if (a.valign) cd += a.valign === 'middle' ? '\\clvertalc' : a.valign === 'bottom' ? '\\clvertalb' : '\\clvertalt';
      if (a.background && /^#?[0-9a-f]{6}$/i.test(a.background)) cd += `\\clcbpat${colorIdx(ctx, a.background)}`;
      for (let k = 0; k < span; k++) {
        const merge = span > 1 ? (k === 0 ? '\\clmgf' : '\\clmrg') : '';
        spanDefs.push(`${k === 0 ? cd : ''}${merge}\\cellx${edges[col + k]}`);
      }
      if (a.rowspan > 1) for (let k = 0; k < span; k++) busy[col + k] = a.rowspan - 1;
      const inner = blocks(ctx, cell, rpos + coff + 1, '\\intbl');
      // Последний абзац ячейки закрывает сама ячейка: лишний \\par дал бы ещё один пустой абзац.
      cellsXml += (inner.replace(/\\par\n$/, '') || '\\pard\\intbl ') + '\\cell';
      for (let k = 1; k < span; k++) cellsXml += '\\pard\\intbl \\cell';
      col += span;
    });
    place();
    def += spanDefs.join('');
    out += `${def}\n${cellsXml}\\row\n`;
  });
  return out;
}

function block(ctx: Ctx, n: PMNode, pos: number, intbl: string): string {
  switch (n.type.name) {
    case 'paragraph': return `${paraProps(ctx, n, intbl)} ${inline(ctx, n, pos + 1)}\\par\n`;
    case 'heading': {
      const lvl = Math.min(Math.max(n.attrs.level as number, 1), 6);
      return `${paraProps(ctx, n, `${intbl}\\keepn\\outlinelevel${lvl - 1}`)} {\\b\\fs${HS[lvl]} ${inline(ctx, n, pos + 1)}}\\par\n`;
    }
    case 'bullet_list': return list(ctx, n, 'bullet', 1, 0, pos + 1, !!intbl);
    case 'ordered_list': return list(ctx, n, (n.attrs.fmt as string) || 'decimal', (n.attrs.order as number) || 1, 0, pos + 1, !!intbl);
    case 'table': return table(ctx, n, pos);
    case 'toc': return tocEntries(ctx.doc, (n.attrs.levels as number) ?? 3, (n.attrs.caption as string | null) ?? null).map((e) => `\\pard${intbl}\\li${tw((e.level - 1) * 14)} ${txt(e.text)}\\par\n`).join('');
    case 'biblio': return ctx.bib.order.map((s, i) => `\\pard${intbl}\\qj\\fi709 ${txt(`${i + 1}. ${formatSource(s)}`)}\\par\n`).join('');
    case 'frame': {
      // Плавающая таблица — таблица с положением (\\tposx, \\tposy); надпись выводится обычными блоками.
      if (n.attrs.kind === 'table' && n.firstChild?.type.name === 'table' && !intbl) return table(ctx, n.firstChild, pos + 1, n.attrs.float as Float | null);
      return blocks(ctx, n, pos, intbl);
    }
    case 'section_break': {
      const pg = ctx.secs[Math.min(++ctx.secIdx, ctx.secs.length - 1)];
      return `\\sect\\sectd\\sbkpage\\pgwsxn${tw(pg.w)}\\pghsxn${tw(pg.h)}${pg.w > pg.h ? '\\lndscpsxn' : ''}\\marglsxn${tw(pg.left)}\\margrsxn${tw(pg.right)}\\margtsxn${tw(pg.top)}\\margbsxn${tw(pg.bottom)}${pg.cols && pg.cols > 1 ? `\\cols${pg.cols}\\colsx${tw(pg.colSpace ?? 36)}` : ''}\n`;
    }
    default: return '';
  }
}

function blocks(ctx: Ctx, parent: PMNode, base: number, intbl: string): string {
  let out = '';
  parent.forEach((c, off, idx) => {
    out += block(ctx, c, base + off, intbl);
    // Таблицу в RTF должен закрывать абзац: свой, если он идёт следом, иначе пустой.
    if ((c.type.name === 'table' || (c.type.name === 'frame' && c.attrs.kind === 'table' && c.firstChild?.type.name === 'table')) && parent.maybeChild(idx + 1)?.type.name !== 'paragraph' && parent.maybeChild(idx + 1)?.type.name !== 'heading') out += '\\pard\\par\n';
  });
  return out;
}

function hf(ctx: Ctx, h: HfDoc): string {
  if (!h) return '';
  try { return blocks(ctx, schema.nodeFromJSON(h), 0, ''); } catch { return ''; }
}

const NFC: Record<string, number> = { decimal: 0, upperRoman: 1, lowerRoman: 2, upperLetter: 3, lowerLetter: 4, decimalZero: 22, russianLower: 0, russianUpper: 0, bullet: 23 };

function build(doc: PMNode, meta: DocMeta, _name: string): Uint8Array {
  const ctx: Ctx = { doc, meta, fonts: [meta.defaults.font], colors: [], lists: [], seq: new Map(), bib: numbering(doc), bm: 0, inNote: false, skippedPics: 0, secs: sectionsOf(doc, meta.page).map((x) => x.page), secIdx: 0 };
  const body = blocks(ctx, doc, 0, '');
  const h = meta.hf;
  const header = hf(ctx, h.header), footer = hf(ctx, h.footer);
  const hFirst = h.differentFirst ? hf(ctx, h.firstHeader) : '', fFirst = h.differentFirst ? hf(ctx, h.firstFooter) : '';
  const p = meta.page;
  const sect = `\\paperw${tw(p.w)}\\paperh${tw(p.h)}${p.w > p.h ? '\\landscape' : ''}\\margl${tw(p.left)}\\margr${tw(p.right)}\\margt${tw(p.top)}\\margb${tw(p.bottom)}\\headery${tw(h.headerDist)}\\footery${tw(h.footerDist)}`
    + (p.cols && p.cols > 1 ? `\\cols${p.cols}\\colsx${tw(p.colSpace ?? 36)}${p.colSep ? '\\linebetcol' : ''}` : '')
    + (h.differentFirst ? '\\titlepg' : '');
  const fonts = ctx.fonts.map((f, i) => `{\\f${i}\\fnil\\fcharset204 ${txt(f)};}`).join('');
  const colors = '{\\colortbl;' + ctx.colors.map((c) => rgb(c) + ';').join('') + '}';
  let lt = '';
  if (ctx.lists.length) {
    lt = '{\\*\\listtable' + ctx.lists.map((l) => {
      const lv = Array.from({ length: 9 }, (_, i) => {
        const nfc = NFC[l.fmt] ?? 0;
        const text = l.fmt === 'bullet' ? `\\'01\\u${i % 2 ? 8211 : 8226}?` : `\\'02\\'0${i}.`;
        const nums = l.fmt === 'bullet' ? '' : `\\'01`;
        return `{\\listlevel\\levelnfc${nfc}\\leveljc0\\levelfollow0\\levelstartat${i === 0 ? l.start : 1}{\\leveltext${text};}{\\levelnumbers${nums};}\\fi-360\\li${720 * (i + 1)}}`;
      }).join('');
      return `{\\list\\listtemplateid${l.id}\\listsimple0\\listid${l.id}${lv}}`;
    }).join('') + '}' + '{\\*\\listoverridetable' + ctx.lists.map((l) => `{\\listoverride\\listid${l.id}\\listoverridecount0\\ls${l.id}}`).join('') + '}';
  }
  const hfXml = (header ? `{\\header ${header}}` : '') + (footer ? `{\\footer ${footer}}` : '') + (hFirst ? `{\\headerf ${hFirst}}` : '') + (fFirst ? `{\\footerf ${fFirst}}` : '');
  const size = Math.round(meta.defaults.size * 2);
  const rtf = `{\\rtf1\\ansi\\ansicpg1251\\deff0\\deflang1049{\\fonttbl${fonts}}${colors}{\\stylesheet{\\s0\\snext0\\f0\\fs${size} Normal;}}${lt}${sect}\\fs${size}\n${hfXml}${body || '\\pard\\par\n'}}`;
  const out = new Uint8Array(rtf.length);
  // Всё ASCII: недопустимые знаки уже ушли в \uN, но перестрахуемся.
  for (let i = 0; i < rtf.length; i++) { const c = rtf.charCodeAt(i); out[i] = c < 128 ? c : 63; }
  return out;
}

function losses(f: Features): string[] {
  const out: string[] = [];
  if (f.floatImages) out.push(`Положение и обтекание картинок (${f.floatImages}): картинки встанут в строку.`);
  if (f.images) out.push('Картинки не в форматах PNG и JPEG (например SVG и WebP) не сохраняются.');
  if (f.frames) out.push(`Надписи и рамки (${f.frames}): содержимое останется обычным текстом.`);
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

registerExporter({ format: 'rtf', build, losses });
